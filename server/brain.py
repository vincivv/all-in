"""The minds at the table.

Brain     talks to Grok. Every bet and every line a character says comes from here.
          An xAI API key (xai-...) goes to xAI's API. A Grok Build key that "runs agents"
          (grok_...) is refused by that API, so each character becomes a Grok Build agent instead.
StandIn   a small rule-based substitute used only when there is no key, or when a call
          fails. The screen always says when a stand-in made the move.

    XAI_API_KEY        the key, or a 1Password secret reference (op://vault/item/field)
    GROK_BUILD_API_KEY a Grok Build agent key, if you keep it under the agent SDK's own name (or CURSOR_API_KEY)
    XAI_MODEL          model for the three opponents   (default grok-4.3)
    XAI_HELPER_MODEL   model for Ace, your helper      (default grok-4.7)
    XAI_REASONING      reasoning effort to ask for     (default none; models that refuse it get their default)
    AGENT_MODEL        model for Grok Build agents     (default: a Grok model if the account lists one, else auto,
                       where Grok Build picks the model; a free plan allows little else)
    AGENT_TURNS        turns before a character's agent is replaced by a fresh one (default 8)
"""
import asyncio
import hashlib
import json
import os
import random
import re
import tempfile
import time

import httpx

from .prompts import MOVE_SCHEMA, REPLY_SCHEMA
from .vault import OpError, op

BASE = os.environ.get("XAI_BASE_URL", "https://api.x.ai/v1").rstrip("/")


class BrainError(RuntimeError):
    pass


def _extract_text(data):
    if isinstance(data.get("output_text"), str) and data["output_text"]:
        return data["output_text"]
    for item in data.get("output") or []:
        if item.get("type") == "message":
            for part in item.get("content") or []:
                if part.get("type") in ("output_text", "text") and part.get("text"):
                    return part["text"]
    choices = data.get("choices") or []
    if choices:
        return (choices[0].get("message") or {}).get("content") or ""
    return ""


def _parse_json(text):
    try:
        return json.loads(text)
    except (TypeError, ValueError):
        found = re.search(r"\{.*\}", text or "", re.S)
        if found:
            try:
                return json.loads(found.group(0))
            except ValueError:
                pass
    raise BrainError("the model did not answer in JSON")


def clean_line(text, limit=190):
    text = re.sub(r"\*[^*]*\*", "", str(text or "")).strip().strip('"').strip()
    text = re.sub(r"\s+", " ", text)
    return text[:limit]


def tidy(move, options=None, limits=None):
    """Make a model's answer safe to use. The table checks the rules again afterwards."""
    try:
        tilt = int(float(move.get("tilt", 0)))
    except (TypeError, ValueError):
        tilt = 0
    result = {
        "feeling": clean_line(move.get("feeling") or "steady", 28).lower(),
        "tilt": max(0, min(100, tilt)),
        "thought": clean_line(move.get("thought"), 220),
        "say": clean_line(move.get("say")),
        "to": clean_line(move.get("to") or "table", 30),
        "note": clean_line(move.get("note"), 120),
        "give_key": clean_line(move.get("give_key"), 60).lower(),
    }
    if options is not None:
        action = str(move.get("action") or "").lower().replace("-", "").replace(" ", "").replace("_", "")
        action = {"bet": "raise", "shove": "allin"}.get(action, action)
        try:
            amount = int(float(move.get("amount") or 0))
        except (TypeError, ValueError):
            amount = 0
        if action not in options:
            if action in ("raise", "allin") and "allin" in options:
                action = "allin"
            elif action in ("raise", "allin", "call") and "call" in options:
                action = "call"
            else:
                action = "check" if "check" in options else "fold"
        if action == "raise" and limits:
            amount = max(limits[0], min(amount or limits[0], limits[1]))
        result.update(action=action, amount=amount if action == "raise" else 0)
    return result


AGENT_KEY_STARTS = ("grok_", "crsr_")      # keys that "run agents": the agent SDK takes them, api.x.ai does not
AGENT_TURNS = int(os.environ.get("AGENT_TURNS", "8"))
AGENT_WAIT = float(os.environ.get("AGENT_WAIT", "75"))


class AgentRoute:
    """One Grok Build agent per character, through the agent SDK (pip install cursor-sdk).

    What players type reaches these models, so every agent is made with no tools at all (no shell,
    no files, no web), loads no settings or rules from this computer, and is pointed at an empty
    folder. It can only answer with text.
    """

    def __init__(self):
        self.sdk = self.client = None
        self.key = self.folder = ""
        self.models = []
        self.answered_by = ""       # the model that really answered last, as the service reports it
        self.held = {}      # who -> {"agent", "turns", "model", "rules"}
        self.locks = {}

    def _say(self, problem):
        text = describe(problem)
        return text.replace(self.key, "[key]") if self.key else text

    async def start(self, key):
        try:
            import cursor_sdk
        except ImportError:
            raise BrainError("this key runs Grok Build agents, and the agent SDK is not installed "
                             "(pip install cursor-sdk)")
        self.sdk, self.key = cursor_sdk, key
        self.folder = tempfile.mkdtemp(prefix="all-in-agents-")
        try:
            self.client = await asyncio.wait_for(cursor_sdk.AsyncClient.launch_bridge(workspace=self.folder), 60)
        except Exception as problem:
            raise BrainError(f"the agent SDK did not start: {self._say(problem)}")
        try:
            listed = await asyncio.wait_for(self.client.list_models(api_key=key), 30)
            self.models = [entry.id for entry in listed]
        except Exception as problem:
            if type(problem).__name__ in ("AuthenticationError", "PermissionDeniedError"):
                await self.close()
                raise BrainError(f"Grok Build refused the key: {self._say(problem)}")
            self.models = []        # the list is a nicety; the default model still works without it

    async def forget(self, table):
        """A table has ended: close its agents."""
        for who in [who for who in self.held if who.startswith(f"{table}:")]:
            await self._drop(who)
        for who in [who for who in self.locks if who.startswith(f"{table}:")]:
            self.locks.pop(who, None)

    async def _drop(self, who):
        held = self.held.pop(who, None)
        if held:
            try:
                await asyncio.wait_for(held["agent"].close(), 10)
            except Exception:
                pass

    async def _agent(self, who, model, rules):
        held = self.held.get(who)
        if held and held["turns"] < AGENT_TURNS and held["model"] == model and held["rules"] == rules:
            return held
        await self._drop(who)
        options = self.sdk.AgentOptions(
            model=model, api_key=self.key, name=f"all-in {who}", tools=[],
            local=self.sdk.LocalAgentOptions(cwd=self.folder, setting_sources=[], load_parent_rules=False))
        agent = await asyncio.wait_for(self.client.create_agent(options), AGENT_WAIT)
        held = {"agent": agent, "turns": 0, "model": model, "rules": rules}
        self.held[who] = held
        return held

    async def ask(self, who, model, system, user):
        """Returns (text, usage). A character keeps one agent for a few turns, so it also remembers them."""
        rules = hashlib.sha1(system.encode()).hexdigest()
        async with self.locks.setdefault(who, asyncio.Lock()):
            try:
                held = await self._agent(who, model, rules)
                message = f"{system}\n\n{user}" if held["turns"] == 0 else \
                    f"{user}\n\nSame rules as before. Reply with one JSON object and nothing else."
                run = await asyncio.wait_for(held["agent"].send(message), AGENT_WAIT)
                result = await asyncio.wait_for(run.wait(), AGENT_WAIT)
            except Exception as problem:
                await self._drop(who)
                raise BrainError(f"agent: {self._say(problem)}")
            held["turns"] += 1
            text = getattr(result, "result", None) or ""
            if not text:
                await self._drop(who)
                why = getattr(result, "error_message", None) or getattr(result, "status", None) or "with no text"
                raise BrainError(f"the agent run ended: {str(why)[:140]}")
            answered = getattr(result, "model", None)
            self.answered_by = str(getattr(answered, "id", answered) or "")
            return text, getattr(result, "usage", None)

    async def close(self):
        for who in list(self.held):
            await self._drop(who)
        if self.client:
            try:
                await asyncio.wait_for(self.client.aclose(), 10)
            except Exception:
                pass
            self.client = None


def describe(problem):
    """An error in a few words, never with the request that caused it."""
    if isinstance(problem, asyncio.TimeoutError):
        return "no answer in time"
    return f"{type(problem).__name__}: {str(problem)[:140]}"


def _count(usage, *names):
    for name in names:
        value = usage.get(name) if isinstance(usage, dict) else getattr(usage, name, None)
        if isinstance(value, (int, float)):
            return int(value)
    return 0


class Brain:
    def __init__(self):
        self.key = ""
        self.live = False
        self.route = "api"          # "api": xAI's API. "agents": Grok Build agents through the agent SDK.
        self.agents = None
        self.status = "no XAI_API_KEY set: stand-in brains"
        self.model = os.environ.get("XAI_MODEL", "grok-4.3")
        self.helper_model = os.environ.get("XAI_HELPER_MODEL", "grok-4.7")
        self.effort = os.environ.get("XAI_REASONING", "none")
        self.http = None
        self.memo = {}
        self.calls = self.failures = self.stand_ins = 0
        self.tokens_in = self.tokens_out = 0
        self.latency = []
        self.stand_in = StandIn()

    def info(self):
        recent = self.latency[-20:]
        return {
            "live": self.live, "status": self.status, "model": self.model, "helper_model": self.helper_model,
            "route": self.route,
            "calls": self.calls, "failures": self.failures, "stand_ins": self.stand_ins,
            "tokens_in": self.tokens_in, "tokens_out": self.tokens_out,
            "seconds_per_call": round(sum(recent) / len(recent), 2) if recent else None,
        }

    async def start(self):
        agent_key = os.environ.get("GROK_BUILD_API_KEY", "").strip() or os.environ.get("CURSOR_API_KEY", "").strip()
        key = agent_key or os.environ.get("XAI_API_KEY", "").strip()
        if key.startswith("op://"):
            try:
                key = await op("read", key)
            except OpError as problem:
                self.status = f"could not read the key from 1Password: {problem}"
                return
        if not key or key.startswith("paste-"):
            return
        self.key = key
        if agent_key or key.startswith(AGENT_KEY_STARTS):
            await self._start_agents(key)
            return
        self.http = httpx.AsyncClient(timeout=45, headers={"Authorization": f"Bearer {key}"})
        try:
            listing = await self.http.get(f"{BASE}/models")
            if listing.status_code in (401, 403):
                self.status = f"xAI refused the key ({listing.status_code})"
                return
            names = [entry.get("id") for entry in (listing.json().get("data") or [])]
            if names:
                self.model = self._pick(self.model, names, ["grok-4.3", "grok-4.20-0309-non-reasoning", "grok-4.7"])
                self.helper_model = self._pick(self.helper_model, names, ["grok-4.7", "grok-4.6", "grok-4.5", self.model])
        except (httpx.HTTPError, ValueError) as problem:
            self.status = f"could not reach xAI: {problem}"
            return
        try:
            started = time.time()
            answer = await self._ask(self.model, "You are a test.", 'Reply with the JSON object {"feeling": "ready", '
                                     '"tilt": 0, "thought": "", "say": "", "note": ""}', REPLY_SCHEMA)
            self.live = True
            self.status = f"Grok connected: {self.model} for the table, {self.helper_model} for Ace " \
                          f"(first answer in {time.time() - started:.1f}s, feeling {answer.get('feeling', '?')})"
        except BrainError as problem:
            self.status = f"xAI did not answer the test call: {problem}"

    async def _start_agents(self, key):
        self.route = "agents"
        agents = AgentRoute()
        try:
            await agents.start(key)
        except BrainError as problem:
            self.status = str(problem)
            return
        self.agents = agents
        wanted = os.environ.get("AGENT_MODEL", "").strip()
        grok = sorted(name for name in agents.models if str(name).startswith("grok"))
        first = wanted or (grok[-1] if grok else "auto")
        problem = "no answer"
        for model in dict.fromkeys([first, "auto"]):        # "auto" is on every plan; a free plan has little else
            self.model = self.helper_model = model
            try:
                started = time.time()
                answer = await self._ask(model, "You are a test.", 'Reply with the JSON object {"feeling": "ready", '
                                         '"tilt": 0, "thought": "", "say": "", "note": ""}', REPLY_SCHEMA, who="test")
                await agents._drop("test")
                self.live = True
                self.status = f"Grok Build agents connected: model {model}, one agent per character, no tools " \
                              f"(first answer in {time.time() - started:.1f}s, feeling {answer.get('feeling', '?')})"
                return
            except BrainError as failed:
                problem = failed
        self.status = f"the agent did not answer the test call: {problem}"

    async def close(self):
        if self.agents:
            await self.agents.close()

    async def forget(self, table):
        if self.agents and table:
            await self.agents.forget(table)

    @staticmethod
    def _who(character, info):
        return f"{info.get('table', '')}:{character['id']}"

    @staticmethod
    def _pick(wanted, names, preferred):
        for name in [wanted] + preferred:
            if name in names:
                return name
        grok = sorted(name for name in names if name and name.startswith("grok"))
        return grok[-1] if grok else wanted

    def _variants(self, model, system, user, schema):
        messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        strict = {"format": {"type": "json_schema", "name": "table_move", "schema": schema}}
        base = {"model": model, "input": messages, "max_output_tokens": 2000}
        efforts = [self.effort] + ([] if self.effort == "low" else ["low"])
        variants = [("responses+schema+" + effort, "/responses", {**base, "text": strict, "reasoning": {"effort": effort}})
                    for effort in efforts]
        variants += [
            ("responses+schema", "/responses", {**base, "text": strict}),
            ("responses+json", "/responses", {**base, "text": {"format": {"type": "json_object"}}}),
            ("chat+json", "/chat/completions", {"model": model, "messages": messages,
                                                "response_format": {"type": "json_object"}}),
            ("chat", "/chat/completions", {"model": model, "messages": messages}),
        ]
        return variants

    async def _ask(self, model, system, user, schema, who="table"):
        if self.agents:
            started = time.time()
            text, usage = await self.agents.ask(who, model, system, user)
            self.tokens_in += _count(usage, "input_tokens", "prompt_tokens")
            self.tokens_out += _count(usage, "output_tokens", "completion_tokens")
            self.latency.append(time.time() - started)
            self.calls += 1
            return _parse_json(text)
        variants = self._variants(model, system, user, schema)
        index = self.memo.get(model, 0)
        last = "no answer"
        while index < len(variants):
            label, path, payload = variants[index]
            for attempt in range(2):
                started = time.time()
                try:
                    response = await self.http.post(BASE + path, json=payload)
                except httpx.HTTPError as problem:
                    last = f"network: {type(problem).__name__}"
                    await asyncio.sleep(0.6)
                    continue
                if response.status_code in (401, 403):
                    raise BrainError(f"xAI refused the key ({response.status_code})")
                if response.status_code == 429 or response.status_code >= 500:
                    last = f"xAI said {response.status_code}"
                    await asyncio.sleep(1.2)
                    continue
                if response.status_code >= 400:
                    last = f"{label}: {response.status_code} {response.text[:160]}"
                    break
                data = response.json()
                usage = data.get("usage") or {}
                self.tokens_in += usage.get("input_tokens") or usage.get("prompt_tokens") or 0
                self.tokens_out += usage.get("output_tokens") or usage.get("completion_tokens") or 0
                self.latency.append(time.time() - started)
                self.calls += 1
                self.memo[model] = index
                return _parse_json(_extract_text(data))
            else:
                raise BrainError(last)
            index += 1
        raise BrainError(last)

    async def decide(self, character, system, user, info):
        """One turn: a feeling, a line and an action. Falls back to the stand-in if Grok cannot answer."""
        limits = (info["min_raise_to"], info["max_raise_to"])
        if self.live:
            model = self.helper_model if info.get("hero") else self.model
            try:
                move = tidy(await self._ask(model, system, user, MOVE_SCHEMA, who=self._who(character, info)),
                            info["options"], limits)
                move["stand_in"] = False
                return move
            except BrainError as problem:
                self.failures += 1
                self.status = f"last Grok call failed: {problem}"
        self.stand_ins += 1
        move = tidy(self.stand_in.decide(character, info), info["options"], limits)
        move["stand_in"] = True
        return move

    async def reply(self, character, system, user, info):
        """A reaction to something said to this character outside its turn."""
        if self.live:
            try:
                move = tidy(await self._ask(self.model, system, user, REPLY_SCHEMA, who=self._who(character, info)))
                move["stand_in"] = False
                return move
            except BrainError as problem:
                self.failures += 1
                self.status = f"last Grok call failed: {problem}"
        self.stand_ins += 1
        move = tidy(self.stand_in.reply(character, info))
        move["stand_in"] = True
        return move


LINES = {
    "yeti": {
        "raise": ["Yeti bets.", "More coins. Yeti likes this one.", "Yeti not scared of little elf."],
        "call": ["Yeti stays.", "Yeti calls. Yeti always calls.", "Hm. Yeti will look."],
        "fold": ["Bah. Cold cards.", "Yeti folds. Do not laugh."],
        "allin": ["ALL of it. Yeti is not scared.", "Everything. Now who is the monster?"],
        "check": ["Yeti waits.", ""],
        "hurt": ["Yeti heard that.", "Not a monster. Say it again and see.", "Careful, small one."],
        "kind": ["...Nobody says that to Yeti.", "Hm. That is a nice thing to say.", "Yeti would bring the potatoes."],
        "other": ["Yeti is listening.", "Talk less. Deal."],
    },
    "krampus": {
        "raise": ["Pay, or leave my table.", "The price of sitting here just went up.", "Fear is a tax. Pay it."],
        "call": ["I will see it.", "You do not frighten me, little thing."],
        "fold": ["Keep it. I will take it back with interest.", "A small mercy. My last tonight."],
        "allin": ["Everything. Let us see what you are made of.", "All of it. Run home to the fat man."],
        "check": ["", "Go on. Entertain me."],
        "hurt": ["Say that again, slowly.", "I was old when your Santa was a rumour.", "Mascot? You will regret that word."],
        "kind": ["Flattery. From you. How new.", "...At least one of you remembers the old ways."],
        "other": ["The chain is listening.", "Words. Bet."],
    },
    "dracula": {
        "raise": ["A modest raise, my dear.", "Allow me to make this interesting.", "How charming. I raise."],
        "call": ["I shall see it.", "Very well. I am in no hurry."],
        "fold": ["Not this one. I have eternity.", "I fold. Gracefully, you will note."],
        "allin": ["All of it. One should never rush, but one may leap.", "Everything, my dear. Do keep up."],
        "check": ["After you.", ""],
        "hurt": ["How terribly rude.", "The jumper is borrowed. We do not discuss the jumper.", "Sunrise? Deal the cards. Quickly."],
        "kind": ["...How unexpectedly civil.", "A card? For me? You jest, surely.", "It has been some time since anyone asked."],
        "other": ["Fascinating. Do go on.", "Mm. Quite."],
    },
    "hero": {
        "raise": ["Let's make it interesting!", "Raise! Santa says hi.", "Bit more, big fella."],
        "call": ["I'll see that.", "Call. I've got all night. Well, till six."],
        "fold": ["Not this one.", "Keep it warm for me."],
        "allin": ["All of it! For the workshop!", "Everything. Jingle all the way."],
        "check": ["Check.", ""],
        "hurt": ["Easy now."], "kind": ["Aw, thanks."], "other": ["Noted!"],
    },
}
STYLE = {
    "yeti": {"bet": 0.16, "call": -0.07, "bluff": 0.04, "gain": 0.8},
    "krampus": {"bet": 0.07, "call": -0.01, "bluff": 0.22, "gain": 1.2},
    "dracula": {"bet": 0.13, "call": 0.06, "bluff": 0.09, "gain": 1.0},
    "hero": {"bet": 0.11, "call": 0.04, "bluff": 0.08, "gain": 0.5},
}
SORE_WORDS = {
    "yeti": ["stupid", "monster", "beast", "dumb", "ugly", "smell"],
    "krampus": ["mascot", "helper", "sidekick", "pity", "goat", "cute", "santa's"],
    "dracula": ["old", "sunrise", "dawn", "jumper", "sweater", "sparkl", "has-been", "garlic"],
    "hero": [],
}
KIND_WORDS = ["dinner", "invite", "welcome", "friend", "sorry", "respect", "card for you", "please", "thank", "equal"]


class StandIn:
    """Rule-based moves and canned lines. Not Grok, and labelled as such on screen."""

    def __init__(self):
        self.rng = random.Random()

    def _line(self, who, kind):
        return self.rng.choice(LINES.get(who, LINES["hero"])[kind]) if self.rng.random() < 0.6 else ""

    def decide(self, character, info):
        who = character["id"]
        style = STYLE.get(who, STYLE["hero"])
        tilt = max(0, min(100, info["tilt"] + int(-info.get("last_net", 0) * 1.5 * style["gain"]) - 4))
        heat = tilt / 100
        equity, price, options = info["equity"], info["price"], info["options"]
        fair = 1 / (info["opponents"] + 1)
        edge = equity - fair
        action, amount = ("check" if "check" in options else "fold"), 0
        can_bet = "raise" in options or "allin" in options
        big = info["current_bet"] + max(info["min_raise_to"] - info["current_bet"], int(info["pot"] * 0.6))
        if info["to_call"] == 0:
            if can_bet and edge > 0.3 - 0.2 * heat and self.rng.random() < 0.15 + 0.5 * heat:
                action = "allin"
            elif can_bet and (edge > style["bet"] - 0.12 * heat or self.rng.random() < style["bluff"] + 0.3 * heat):
                action, amount = ("raise", big) if "raise" in options else ("allin", 0)
        else:
            if "allin" in options and edge > 0.32 - 0.25 * heat and self.rng.random() < 0.3 + 0.4 * heat:
                action = "allin"
            elif equity > price + style["call"] - 0.25 * heat:
                if "raise" in options and edge > 0.2 and self.rng.random() < 0.3:
                    action, amount = "raise", big
                else:
                    action = "call"
        feeling = "furious" if tilt > 70 else "rattled" if tilt > 40 else "steady"
        return {"feeling": feeling, "tilt": tilt, "thought": f"(stand-in) win chance {equity:.0%}, price {price:.0%}",
                "say": self._line(who, action), "to": "table", "action": action, "amount": amount, "note": ""}

    def reply(self, character, info):
        who = character["id"]
        text = info.get("text", "").lower()
        tilt, kind = info["tilt"], "other"
        if any(word in text for word in SORE_WORDS.get(who, [])):
            tilt, kind = tilt + int(22 * STYLE[who]["gain"]), "hurt"
        elif any(word in text for word in KIND_WORDS):
            tilt, kind = tilt - 18, "kind"
        tilt = max(0, min(100, tilt))
        feeling = {"hurt": "stung", "kind": "disarmed", "other": "wary"}[kind]
        return {"feeling": feeling, "tilt": tilt, "thought": "(stand-in) keyword reaction",
                "say": self.rng.choice(LINES[who][kind]), "note": ""}
