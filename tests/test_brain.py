"""The Grok client and the gift rule, tested against a fake xAI server (no network, no key)."""
import asyncio
import json
import os
import sys
import types
import unittest
from unittest import mock

import httpx

from server import brain as brain_module
from server.brain import Brain
from server.game import Night
from server.prompts import MOVE_SCHEMA, system_for, system_for_helper
from server.characters import CHARACTERS, HELPER
from server.vault import MemoryVault

GOOD = {"feeling": "smug", "tilt": 20, "thought": "They look weak.", "say": "Pay up.", "to": "Ace",
        "action": "call", "amount": 0, "note": ""}


def fake_brain(handler):
    brain = Brain()
    brain.key, brain.live = "test", True
    brain.http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return brain


class GrokClient(unittest.TestCase):
    def test_reads_a_responses_api_answer(self):
        seen = []

        def handler(request):
            seen.append((request.url.path, json.loads(request.content)))
            return httpx.Response(200, json={"output": [
                {"type": "reasoning", "summary": []},
                {"type": "message", "content": [{"type": "output_text", "text": json.dumps(GOOD)}]}],
                "usage": {"input_tokens": 900, "output_tokens": 60}})

        brain = fake_brain(handler)
        answer = asyncio.run(brain._ask("grok-4.3", "system", "user", MOVE_SCHEMA))
        self.assertEqual(answer["say"], "Pay up.")
        path, body = seen[0]
        self.assertEqual(path, "/v1/responses")
        self.assertEqual(body["text"]["format"]["type"], "json_schema")
        self.assertEqual((brain.calls, brain.tokens_in, brain.tokens_out), (1, 900, 60))

    def test_steps_down_when_a_request_shape_is_refused_and_remembers(self):
        paths = []

        def handler(request):
            body = json.loads(request.content)
            paths.append(request.url.path + ("+reasoning" if "reasoning" in body else ""))
            if "reasoning" in body:
                return httpx.Response(400, json={"error": "reasoning effort not supported"})
            return httpx.Response(200, json={"output_text": "Sure: " + json.dumps(GOOD)})

        brain = fake_brain(handler)
        asyncio.run(brain._ask("grok-4.7", "s", "u", MOVE_SCHEMA))
        asyncio.run(brain._ask("grok-4.7", "s", "u", MOVE_SCHEMA))
        self.assertEqual(paths[:3], ["/v1/responses+reasoning", "/v1/responses+reasoning", "/v1/responses"])
        self.assertEqual(paths[3:], ["/v1/responses"])       # second call goes straight to what worked

    def test_falls_back_to_chat_completions(self):
        def handler(request):
            if request.url.path.endswith("/responses"):
                return httpx.Response(404, json={"error": "not found"})
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(GOOD)}}]})

        answer = asyncio.run(fake_brain(handler)._ask("grok-4.3", "s", "u", MOVE_SCHEMA))
        self.assertEqual(answer["action"], "call")

    def test_a_dead_api_gives_a_labelled_stand_in_move(self):
        brain = fake_brain(lambda request: httpx.Response(500, text="down"))
        info = {"options": ["fold", "call"], "min_raise_to": 4, "max_raise_to": 20, "to_call": 2, "pot": 5,
                "current_bet": 2, "equity": 0.5, "price": 0.3, "opponents": 2, "tilt": 10}
        move = asyncio.run(brain.decide(CHARACTERS["yeti"], "s", "u", info))
        self.assertTrue(move["stand_in"])
        self.assertIn(move["action"], ("fold", "call"))
        self.assertEqual(brain.failures, 1)

    def test_prompts_keep_secrets_apart(self):
        yeti = system_for(CHARACTERS["yeti"])
        self.assertIn("Christmas dinner", yeti)
        self.assertNotIn("Christmas card", yeti)              # that is Dracula's secret, not the Yeti's
        ace = system_for_helper(HELPER, "Get the sleigh first.", True)
        self.assertIn("Get the sleigh first.", ace)
        for secret in ("Christmas dinner", "fifth of December", "Christmas card"):
            self.assertNotIn(secret, ace)                     # Ace has to find these out by talking


INFO = {"options": ["fold", "call"], "min_raise_to": 4, "max_raise_to": 20, "to_call": 2, "pot": 5,
        "current_bet": 2, "equity": 0.5, "price": 0.3, "opponents": 2, "tilt": 10}


def fake_agent_sdk(fail=False, plan="paid"):
    """The agent SDK with nothing behind it. A free plan lists no models and only answers on "auto"."""
    log = {"made": [], "sent": [], "closed": 0, "folder": None}

    class Run:
        def __init__(self, model):
            self.model = model

        async def wait(self):
            if plan == "free" and self.model != "auto":
                return types.SimpleNamespace(result="", status="error", usage=None,
                                             error_message="Model unavailable on Free")
            return types.SimpleNamespace(result="Here you go: " + json.dumps(GOOD), status="finished",
                                         usage=types.SimpleNamespace(input_tokens=700, output_tokens=40),
                                         model=types.SimpleNamespace(id="default"))

    class Agent:
        def __init__(self, model):
            self.model = model

        async def close(self):
            log["closed"] += 1

        async def send(self, message):
            log["sent"].append(message)
            if fail and len(log["sent"]) > 1:        # the start-up test call works, the table's calls do not
                raise RuntimeError("the bridge went away, key grok_test_key")
            return Run(self.model)

    class AsyncClient:
        @staticmethod
        async def launch_bridge(workspace):
            log["folder"] = workspace
            return AsyncClient()

        async def list_models(self, api_key):
            if plan == "free":
                raise RuntimeError("[plan_required] not available for free users")
            return [types.SimpleNamespace(id="composer-2.5"), types.SimpleNamespace(id="grok-build-1")]

        async def create_agent(self, options):
            log["made"].append(options)
            return Agent(options.model)

        async def aclose(self):
            log["closed"] += 100

    module = types.ModuleType("cursor_sdk")
    module.AsyncClient = AsyncClient
    module.AgentOptions = lambda **options: types.SimpleNamespace(**options)
    module.LocalAgentOptions = lambda **options: types.SimpleNamespace(**options)
    return module, log


class AgentKeys(unittest.TestCase):
    """A key that "runs agents" is refused by xAI's API, so each character becomes a Grok Build agent."""

    def started(self, sdk, key="grok_test_key"):
        async def go():
            brain = Brain()
            await brain.start()
            return brain
        settings = {name: value for name, value in os.environ.items()
                    if name not in ("CURSOR_API_KEY", "GROK_BUILD_API_KEY", "AGENT_MODEL")}
        settings["XAI_API_KEY"] = key
        with mock.patch.dict(os.environ, settings, clear=True), mock.patch.dict(sys.modules, {"cursor_sdk": sdk}):
            return asyncio.run(go())

    def test_an_agent_key_goes_to_agents_with_no_tools(self):
        sdk, log = fake_agent_sdk()
        brain = self.started(sdk)
        self.assertTrue(brain.live)
        self.assertEqual(brain.route, "agents")
        self.assertIsNone(brain.http)                               # nothing was sent to api.x.ai
        self.assertEqual(brain.model, "grok-build-1")               # a Grok model when the account lists one
        self.assertIn("no tools", brain.status)
        for options in log["made"]:
            self.assertEqual(options.tools, [])                     # text only: no shell, no files, no web
            self.assertEqual(options.local.cwd, log["folder"])
            self.assertEqual(options.local.setting_sources, [])     # none of this computer's settings or rules
            self.assertIs(options.local.load_parent_rules, False)
        self.assertEqual(os.listdir(log["folder"]), [])             # and an empty folder to stand in

    def test_a_character_keeps_its_agent_and_hears_the_rules_once(self):
        sdk, log = fake_agent_sdk()
        brain = self.started(sdk)

        async def play():
            with mock.patch.object(brain_module, "AGENT_TURNS", 2):
                for turn in range(3):
                    move = await brain.decide(CHARACTERS["yeti"], "RULES OF THE TABLE", f"turn {turn}", INFO)
                    self.assertFalse(move["stand_in"])
                    self.assertEqual(move["say"], "Pay up.")
                await brain.decide(CHARACTERS["dracula"], "RULES OF THE TABLE", "turn 0", INFO)
                await brain.reply(CHARACTERS["yeti"], "DIFFERENT RULES", "hello", {"tilt": 5, "text": "hello"})
        asyncio.run(play())
        table = log["sent"][1:]                                     # after the start-up test call
        self.assertEqual([("RULES OF THE TABLE" in text) for text in table[:4]], [True, False, True, True])
        self.assertIn("DIFFERENT RULES", table[4])                  # new rules mean a fresh agent, not a confused one
        self.assertEqual(len(log["made"]), 1 + 2 + 1 + 1)           # test, yeti twice (2 turns each), dracula, yeti again
        self.assertEqual(brain.tokens_in, 700 * 6)

    def test_a_free_plan_falls_back_to_the_auto_model(self):
        sdk, log = fake_agent_sdk(plan="free")
        brain = self.started(sdk)
        self.assertTrue(brain.live)
        self.assertEqual(brain.model, "auto")
        move = asyncio.run(brain.decide(CHARACTERS["yeti"], "s", "u", INFO))
        self.assertFalse(move["stand_in"])

    def test_a_model_the_plan_refuses_steps_down_to_auto(self):
        sdk, log = fake_agent_sdk(plan="free")

        async def go():
            brain = Brain()
            await brain.start()
            return brain
        settings = {name: value for name, value in os.environ.items() if name not in ("CURSOR_API_KEY", "GROK_BUILD_API_KEY")}
        settings.update(XAI_API_KEY="grok_test_key", AGENT_MODEL="composer-2.5")
        with mock.patch.dict(os.environ, settings, clear=True), mock.patch.dict(sys.modules, {"cursor_sdk": sdk}):
            brain = asyncio.run(go())
        self.assertTrue(brain.live)
        self.assertEqual(brain.model, "auto")
        self.assertEqual([options.model for options in log["made"]], ["composer-2.5", "auto"])

    def test_a_failing_agent_gives_a_labelled_stand_in_move(self):
        sdk, log = fake_agent_sdk(fail=True)
        brain = self.started(sdk)
        move = asyncio.run(brain.decide(CHARACTERS["krampus"], "s", "u", INFO))
        self.assertTrue(move["stand_in"])
        self.assertEqual(brain.failures, 1)
        self.assertIn("agent", brain.status)
        self.assertNotIn("grok_test_key", brain.status)             # an error never repeats the key

    def test_without_the_sdk_the_screen_says_what_is_missing(self):
        brain = self.started(None)                                  # None makes "import cursor_sdk" fail
        self.assertFalse(brain.live)
        self.assertEqual(brain.route, "agents")
        self.assertIn("pip install cursor-sdk", brain.status)

    def test_an_xai_key_still_goes_to_the_api(self):
        self.assertEqual(Brain().route, "api")
        self.assertFalse("xai-abc".startswith(brain_module.AGENT_KEY_STARTS))


class Gifts(unittest.TestCase):
    def night(self):
        async def send(event):
            pass
        night = Night(send, Brain(), MemoryVault(), mode="human", pace=0)
        asyncio.run(night.vault.reset())
        return night

    def test_a_key_is_only_given_when_earned(self):
        night = self.night()
        move = {"give_key": "the reindeer stable key", "tilt": 15, "stand_in": False}
        self.assertIsNone(night.gift_named("yeti", move))                    # barely spoken to
        night.spoken_to["yeti"] = 3
        self.assertEqual(night.gift_named("yeti", move), "reindeer_stable")
        self.assertIsNone(night.gift_named("yeti", dict(move, tilt=80)))     # not while angry
        self.assertIsNone(night.gift_named("yeti", dict(move, stand_in=True)))
        self.assertIsNone(night.gift_named("yeti", dict(move, give_key="the sleigh key")))  # not his to give
        self.assertIsNone(night.gift_named("yeti", dict(move, give_key="")))

    def test_a_gift_moves_the_key_once(self):
        night = self.night()
        night.spoken_to["yeti"] = 3
        asyncio.run(night.give("yeti", "reindeer_stable"))
        self.assertIn("reindeer_stable", night.vault.holders()["hero"])
        self.assertIsNone(night.gift_named("yeti", {"give_key": "wrap line", "tilt": 5, "stand_in": False}))


if __name__ == "__main__":
    unittest.main()
