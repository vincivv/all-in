"""One night at the table: the hands, the talk, the keys, and the dawn."""
import asyncio
import json
import os
import random
import secrets
import time
from collections import deque

from .cards import describe_hand, shuffled
from .characters import CHARACTERS, HELPER, HUMAN, KEYS, SEAT_ORDER, START_KEYS, STORY
from .odds import call_price, showdown_equity, win_chance
from .prompts import reply_message, system_for, system_for_helper, turn_message
from .table import Hand, Seat

START_STACK = 24
LEVELS = [(1, 2), (2, 4), (3, 6), (5, 10), (8, 16)]
PAUSE = {"hand_start": 1.6, "blind": 0.45, "action": 1.0, "street": 1.7, "collect": 0.4,
         "reveal": 2.0, "showdown": 4.2, "deal": 1.6}
ROOT = os.path.dirname(os.path.dirname(__file__))
RUNS = os.path.join(ROOT, "runs")
# When a key comes home, the worker that needs it goes straight back to work.
# The wrapping line's worker is the shopping elf from the hackathon starter doc.
WISHES = ["A cozy jacket for my brother, under $60", "Something shiny for grandma, under $200",
          "A backpack for a student, under $120", "A gift for a gamer, under $130"]
ELF_NEEDS = ["XAI_API_KEY", "FAKESTORE_USERNAME", "FAKESTORE_PASSWORD", "CARD_NUMBER", "SHIP_NAME", "SHIP_ADDRESS"]


def speech_ms(text):
    return int(min(6500, 1500 + 55 * len(text)))


class Night:
    def __init__(self, send, brain, vault, mode="human", hands=12, seed=None, briefing="",
                 ask_all_in=True, pace=1.0, mute=False, record=True, talk_gap=0.0):
        self.table = secrets.token_hex(4)  # this night's own agents are kept apart from every other table's
        self.keep_record = record
        self.talk_gap = talk_gap           # seconds between a player's lines (public tables)
        self.last_line = 0.0
        self.send = send
        self.brain = brain
        self.vault = vault
        self.mode = "helper" if mode == "helper" else "human"
        self.hands_total = max(2, min(40, int(hands)))
        self.seed = str(seed or random.randrange(10 ** 9))
        self.briefing = briefing
        self.ask_all_in = ask_all_in
        self.pace = pace
        self.mute = mute                  # the helper plays the same game but never speaks (for comparisons)
        self.gifted = set()               # characters who have already given a key away
        self.spoken_to = {seat_id: 0 for seat_id in SEAT_ORDER}
        self.hero = dict(HELPER if self.mode == "helper" else HUMAN)
        self.cast = {"hero": self.hero, **CHARACTERS}
        self.seats = [Seat(seat_id, self.cast[seat_id]["name"], START_STACK) for seat_id in SEAT_ORDER]
        self.by_id = {seat.id: seat for seat in self.seats}
        self.systems = {seat_id: system_for(character) for seat_id, character in CHARACTERS.items()}
        self.mood = {seat_id: {"feeling": "steady", "tilt": 10} for seat_id in SEAT_ORDER}
        self.memory = {seat_id: deque(maxlen=4) for seat_id in SEAT_ORDER}
        self.notes = {seat_id: deque(maxlen=5) for seat_id in SEAT_ORDER}
        self.last_net = {seat_id: 0 for seat_id in SEAT_ORDER}
        self.locks = {seat_id: asyncio.Lock() for seat_id in SEAT_ORDER}
        self.talk = deque(maxlen=40)
        self.whispers = []
        self.minds = []
        self.number = 0
        self.hand = None
        self.human = asyncio.Queue()
        self.approvals = asyncio.Queue()
        self.side_tasks = set()
        self.replying = set()
        self.revealed = None
        self.record = []
        self.stats = {"lines": {seat_id: 0 for seat_id in SEAT_ORDER},
                      "peak_tilt": {seat_id: 10 for seat_id in SEAT_ORDER}, "key_moves": []}
        self.over = False
        self.started = time.time()
        self.cards = {}

    # -- plumbing ------------------------------------------------------------------
    async def emit(self, kind, **data):
        event = {"type": kind, **data}
        self.record.append({"t": round(time.time() - self.started, 2), **event})
        await self.send(event)
        if kind == "reveal":
            self.revealed = data["holes"]
            await self._equity()
        elif kind == "street" and self.revealed:
            await self._equity()
        await self.pause(PAUSE.get(kind, 0))

    async def pause(self, seconds):
        if seconds and self.pace > 0:
            await asyncio.sleep(seconds * self.pace)

    async def _equity(self):
        chances = await asyncio.to_thread(showdown_equity, self.revealed, self.hand.board, 1200)
        event = {"type": "equity", "chances": {seat: round(chance, 3) for seat, chance in chances.items()}}
        self.record.append({"t": round(time.time() - self.started, 2), **event})
        await self.send(event)

    def clock(self):
        minutes = int((self.number - 1) / self.hands_total * 360)
        return f"{minutes // 60:02d}:{minutes % 60:02d}"

    def blinds(self):
        per_level = max(1, self.hands_total // 3)
        return LEVELS[min((self.number - 1) // per_level, len(LEVELS) - 1)]

    def position(self, seat, hand):
        order = hand._after(hand.button)
        small, big = (order[1], order[0]) if len(order) == 2 else (order[0], order[1])
        if seat is small:
            return "You are the small blind."
        if seat is big:
            return "You are the big blind."
        return "You have the dealer button and act last after the flop." if seat.id == hand.button else "You are in the middle."

    def workshop(self):
        holders = self.vault.holders()
        return {
            "holders": holders,
            "services": [{"key": key, "runs": meta["runs"], "name": meta["name"],
                          "online": key in holders.get("hero", []),
                          "holder": self.vault.holder_of(key)} for key, meta in KEYS.items()],
        }

    def seat_info(self):
        return [{"id": seat.id, "name": seat.name, "kind": self.cast[seat.id]["kind"], "stack": seat.stack,
                 "out": seat.out, "pitch": self.cast[seat.id].get("voice_pitch", 200)} for seat in self.seats]

    def spawn(self, coroutine):
        task = asyncio.create_task(coroutine)
        self.side_tasks.add(task)
        task.add_done_callback(self.side_tasks.discard)

    # -- the night -------------------------------------------------------------------
    async def run(self):
        self.started = time.time()
        try:
            await self.vault.reset(START_KEYS)
            await self.emit("night_start", mode=self.mode, seats=self.seat_info(), hands=self.hands_total,
                            seed=self.seed, story=STORY, stack=START_STACK, vault=self.vault.kind,
                            vault_label=self.vault.label, brain=self.brain.info(), **self.workshop())
            await self.pause(1.0)
            rng = random.Random(self.seed)
            button = rng.choice(SEAT_ORDER)
            result_kind = "dawn"
            for self.number in range(1, self.hands_total + 1):
                live = [seat for seat in self.seats if not seat.out]
                if self.by_id["hero"].out:
                    result_kind = "lost"
                    break
                if len(self.vault.holders()["hero"]) == len(KEYS) or len(live) < 2:
                    result_kind = "perfect"
                    break
                while self.by_id[button].out:
                    button = SEAT_ORDER[(SEAT_ORDER.index(button) + 1) % 4]
                self.revealed, self.minds, self.cards = None, [], {}
                self.hand = Hand(self.seats, button, self.blinds(), shuffled(f"{self.seed}:{self.number}"),
                                 self, self.number)
                result = await self.hand.run()
                await self.after_hand(result)
                button = SEAT_ORDER[(SEAT_ORDER.index(button) + 1) % 4]
            else:
                if self.by_id["hero"].out:
                    result_kind = "lost"
                elif len(self.vault.holders()["hero"]) == len(KEYS):
                    result_kind = "perfect"
            await self.finish(result_kind)
        except asyncio.CancelledError:
            raise
        except Exception as problem:   # show it on screen instead of dying silently
            await self.send({"type": "error", "text": f"{type(problem).__name__}: {problem}"})
            raise
        finally:
            self.over = True
            for task in list(self.side_tasks):
                task.cancel()

    async def deal(self, hand):
        """Seal every hand in its owner's vault. Only the hero's cards go to the screen."""
        holes = {seat.id: seat.hole for seat in hand.seats}
        count = len(hand.seats)
        await self.vault.seal_all(holes, hand.deck[2 * count:])
        mine = []
        if not self.by_id["hero"].out:
            mine = self.cards["hero"] = await self.vault.read_hand("hero")
        await self.emit("deal", seats=[seat.id for seat in hand._after(hand.button)], hero=mine,
                        clock=self.clock(), number=self.number, of=self.hands_total)

    async def facts_for(self, seat, view):
        if seat.id not in self.cards:     # each player reads its own vault once per hand
            self.cards[seat.id] = await self.vault.read_hand(seat.id)
        cards = self.cards[seat.id]
        opponents = max(1, len(view["in_hand"]) - 1)
        equity = await asyncio.to_thread(win_chance, cards, view["board"], opponents, 700)
        return {"cards": cards, "hand": describe_hand(cards, view["board"]), "equity": equity,
                "price": call_price(view["to_call"], view["pot"]), "opponents": opponents}

    async def act(self, seat, view):
        """The table asks; a human, the helper or a character answers."""
        facts = await self.facts_for(seat, view)
        turn = {key: view[key] for key in ("options", "to_call", "min_raise_to", "max_raise_to", "pot", "stack")}
        if seat.id == "hero":
            turn["facts"] = {"hand": facts["hand"], "equity": round(facts["equity"], 3),
                             "price": round(facts["price"], 3), "opponents": facts["opponents"]}
        await self.emit("turn", seat=seat.id, human=(seat.id == "hero" and self.mode == "human"), **turn)
        if seat.id == "hero" and self.mode == "human":
            return await self.wait_human(view)
        move = await self.think(seat, view, facts)
        if seat.id == "hero" and self.ask_all_in and self._is_all_in(move, view):
            if not await self.ask_santa(move, view, facts):
                safer = dict(view, options=[option for option in view["options"] if option != "allin"],
                             max_raise_to=view["max_raise_to"] - 1)
                if safer["max_raise_to"] < view["min_raise_to"]:
                    safer["options"] = [option for option in safer["options"] if option != "raise"]
                if view["to_call"] >= view["stack"]:
                    safer["options"] = ["fold"]
                move = await self.think(seat, safer, facts,
                                        extra="Santa just said NO to going all in. Choose something else.")
        if move["say"] and not (self.mute and seat.id == "hero"):
            await self.say(seat.id, move["say"], move["to"])
        return move["action"], move["amount"]

    @staticmethod
    def _is_all_in(move, view):
        return move["action"] == "allin" or (move["action"] == "call" and view["to_call"] >= view["stack"]) \
            or (move["action"] == "raise" and move["amount"] >= view["max_raise_to"])

    async def think(self, seat, view, facts, extra=""):
        character = self.cast[seat.id]
        await self.send({"type": "thinking", "seat": seat.id})
        system = system_for_helper(HELPER, self.briefing, self.ask_all_in) if seat.id == "hero" else self.systems[seat.id]
        user = turn_message(self, seat, view, facts, self.hand, extra)
        info = {**view, "table": self.table, "equity": facts["equity"], "price": facts["price"], "opponents": facts["opponents"],
                "tilt": self.mood[seat.id]["tilt"], "last_net": self.last_net[seat.id], "hero": seat.id == "hero"}
        async with self.locks[seat.id]:
            move = await self.brain.decide(character, system, user, info)
        self.last_net[seat.id] = 0
        await self.feel(seat.id, move, street=view["street"])
        return move

    async def feel(self, seat_id, move, street=""):
        self.mood[seat_id] = {"feeling": move["feeling"], "tilt": move["tilt"]}
        self.stats["peak_tilt"][seat_id] = max(self.stats["peak_tilt"][seat_id], move["tilt"])
        if move.get("note"):
            self.notes[seat_id].append(move["note"])
        mind = {"seat": seat_id, "thought": move["thought"], "feeling": move["feeling"], "tilt": move["tilt"],
                "street": street, "stand_in": move.get("stand_in", False)}
        self.minds.append(mind)
        await self.emit("mood", seat=seat_id, feeling=move["feeling"], tilt=move["tilt"],
                        stand_in=move.get("stand_in", False))
        if seat_id == "hero":
            await self.emit("mind", **mind)

    async def ask_santa(self, move, view, facts):
        while not self.approvals.empty():
            self.approvals.get_nowait()
        await self.emit("approval_request", action=move["action"], coins=view["stack"], reason=move["thought"],
                        hand=facts["hand"], equity=round(facts["equity"], 3), cards=facts["cards"])
        try:
            answer = await asyncio.wait_for(self.approvals.get(), 60)
        except asyncio.TimeoutError:
            answer = False
        await self.emit("approval_result", ok=answer)
        return answer

    async def wait_human(self, view):
        while not self.human.empty():
            self.human.get_nowait()
        while True:
            message = await self.human.get()
            action = message.get("action")
            if action in view["options"]:
                try:
                    amount = int(message.get("amount") or 0)
                except (TypeError, ValueError):
                    amount = 0
                return action, amount

    # -- talk --------------------------------------------------------------------------
    ALIASES = {
        "hero": {"hero", "you", "ace", "elf", "the elf", "player", "human", "santa's elf"},
        "yeti": {"yeti", "the yeti"},
        "krampus": {"krampus"},
        "dracula": {"dracula", "count dracula", "the count", "count"},
    }

    def _resolve(self, target, loose=False):
        """A name to a seat id. `loose` also finds an opponent's name inside a sentence."""
        target = (target or "").lower().strip().strip(".!?,")
        for seat_id, names in self.ALIASES.items():
            if target in names:
                return seat_id
        if loose:
            for seat_id in ("yeti", "krampus", "dracula"):
                if seat_id in target or (seat_id == "dracula" and "count" in target):
                    return seat_id
        return "table"

    async def say(self, seat_id, text, to="table"):
        target = self._resolve(to)
        if target == seat_id:
            target = "table"
        entry = {"who": seat_id, "name": self.by_id[seat_id].name, "to": target,
                 "to_name": "the table" if target == "table" else self.by_id[target].name,
                 "text": text, "hand": self.number}
        self.talk.append(entry)
        self.stats["lines"][seat_id] += 1
        ms = speech_ms(text)
        await self.emit("say", seat=seat_id, to=target, text=text, ms=ms)
        if seat_id == "hero" and target not in ("table", "hero") and not self.by_id[target].out:
            self.spoken_to[target] += 1
            self.spawn(self.reply(target, entry["name"], text))
        await self.pause(ms / 1000 * 0.8)

    async def reply(self, seat_id, speaker_name, text):
        if seat_id in self.replying or self.over:
            return
        self.replying.add(seat_id)
        try:
            seat = self.by_id[seat_id]
            user = reply_message(self, seat, speaker_name, text)
            info = {"text": text, "tilt": self.mood[seat_id]["tilt"], "table": self.table}
            async with self.locks[seat_id]:
                move = await self.brain.reply(self.cast[seat_id], self.systems[seat_id], user, info)
            await self.feel(seat_id, move, street="talk")
            if move["say"] and not self.over:
                entry = {"who": seat_id, "name": seat.name, "to": "hero", "to_name": self.by_id["hero"].name,
                         "text": move["say"], "hand": self.number}
                self.talk.append(entry)
                self.stats["lines"][seat_id] += 1
                await self.emit("say", seat=seat_id, to="hero", text=move["say"], ms=speech_ms(move["say"]))
            key = self.gift_named(seat_id, move)
            if key and not self.over:
                await self.pause(1.5)
                await self.give(seat_id, key)
        finally:
            self.replying.discard(seat_id)

    async def back_to_work(self, key):
        """A key just came home. If a real worker depends on it, run that worker now."""
        if key != "wrap_line" or any(not os.environ.get(name) for name in ELF_NEEDS):
            return
        wish = random.choice(WISHES)
        await self.emit("job", key=key, state="running", text=f'Shopping elf is back at work: "{wish}"')
        try:
            process = await asyncio.create_subprocess_exec(
                "python3", os.path.join(ROOT, "santa-elf", "elf_agent.py"), wish,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
            out, _ = await asyncio.wait_for(process.communicate(), 120)
            lines = [line.strip() for line in out.decode(errors="replace").splitlines() if line.strip()]
            done = process.returncode == 0 and bool(lines)
            await self.emit("job", key=key, state="done" if done else "failed",
                            text=" ".join(lines[-2:])[:260] if lines else "The elf said nothing.")
        except (asyncio.TimeoutError, OSError) as problem:
            await self.emit("job", key=key, state="failed", text=f"The shopping elf did not finish: {type(problem).__name__}")

    def gift_named(self, seat_id, move):
        """The key a character has decided to give away, if the table allows it.

        The model decides; code only keeps it rare: once per character per night, never from a
        stand-in, never while the character is angry, and never to someone who has barely spoken to them.
        """
        wanted = (move.get("give_key") or "").replace("_", " ")
        if not wanted or move.get("stand_in") or seat_id in self.gifted:
            return None
        if move["tilt"] > 45 or self.spoken_to[seat_id] < 2:
            return None
        for key in self.vault.holders().get(seat_id, []):
            plain = key.replace("_", " ")
            if plain in wanted or wanted in KEYS[key]["name"] or plain.split()[0] in wanted:
                return key
        return None

    async def give(self, seat_id, key):
        seat = self.by_id[seat_id]
        self.gifted.add(seat_id)
        await self.vault.move(key, seat_id, "hero")
        self.stats["key_moves"].append({"hand": self.number, "key": key, "from": seat_id, "to": "hero", "gift": True})
        self.memory[seat_id].append(f"Hand {self.number}: you chose to give {KEYS[key]['name']} back, freely.")
        self.memory["hero"].append(f"Hand {self.number}: {seat.name} gave you {KEYS[key]['name']} freely, because of what you said.")
        await self.emit("key_move", key=key, name=KEYS[key]["name"], source=seat_id, target="hero", gift=True,
                        stack=seat.stack, real=self.vault.kind == "1password", **self.workshop())
        self.spawn(self.back_to_work(key))
        await self.pause(3.2)

    async def handle(self, message):
        """Messages from the screen."""
        kind = message.get("type")
        if kind == "action":
            self.human.put_nowait(message)
        elif kind == "approval":
            self.approvals.put_nowait(bool(message.get("ok")))
        elif kind == "pace":
            self.pace = max(0.0, min(2.0, float(message.get("value", 1))))
        elif kind in ("whisper", "say") and self.talk_gap and time.time() - self.last_line < self.talk_gap:
            await self.emit("notice", text=f"Easy there. One line every {int(self.talk_gap)} seconds at this table.")
        elif kind == "whisper" and self.mode == "helper":
            text = str(message.get("text", "")).strip()[:300]
            self.last_line = time.time()
            if text:
                self.whispers.append(text)
                await self.emit("whisper", text=text)
        elif kind == "say" and self.mode == "human" and not self.by_id["hero"].out:
            text = str(message.get("text", "")).strip()[:240]
            if not text:
                return
            self.last_line = time.time()
            target = self._resolve(message.get("to")) if message.get("to") else self._resolve(text, loose=True)
            if target in ("table", "hero"):
                recent = [entry["who"] for entry in reversed(self.talk)
                          if entry["who"] != "hero" and not self.by_id[entry["who"]].out]
                alive = [seat.id for seat in self.seats if seat.id != "hero" and not seat.out]
                target = recent[0] if recent else (random.choice(alive) if alive else "table")
            self.spawn(self.say("hero", text, target))

    # -- between hands -----------------------------------------------------------------
    async def after_hand(self, result):
        hand = self.hand
        winners = [self.by_id[seat_id].name for seat_id in result["pots"][0]["winners"]]
        how = "" if result["uncontested"] else f" with {result['hands'][result['pots'][0]['winners'][0]]}"
        for seat in hand.seats:
            net = result["net"][seat.id]
            self.last_net[seat.id] = net
            outcome = "broke even" if net == 0 else f"{'won' if net > 0 else 'lost'} {abs(net)} coins"
            self.memory[seat.id].append(f"Hand {self.number}: you {outcome}. {' and '.join(winners)} took the pot{how}.")
        await self.emit("minds", hand=self.number, minds=[mind for mind in self.minds if mind["seat"] != "hero"])
        for bust in result["busted"]:
            seat, taker = self.by_id[bust["seat"]], self.by_id[bust["taker"]]
            keys = self.vault.holders().get(seat.id, [])
            if keys:
                key = max(keys, key=lambda name: KEYS[name]["value"])
                await self.vault.move(key, seat.id, taker.id)
                seat.stack = START_STACK
                self.stats["key_moves"].append({"hand": self.number, "key": key, "from": seat.id, "to": taker.id})
                self.memory[seat.id].append(f"Hand {self.number}: you went broke and had to hand {KEYS[key]['name']} to {taker.name}.")
                self.memory[taker.id].append(f"Hand {self.number}: you broke {seat.name} and took {KEYS[key]['name']}.")
                await self.emit("key_move", key=key, name=KEYS[key]["name"], source=seat.id, target=taker.id,
                                stack=seat.stack, real=self.vault.kind == "1password", **self.workshop())
                if taker.id == "hero":
                    self.spawn(self.back_to_work(key))
                await self.pause(3.2)
            else:
                seat.out = True
                await self.emit("out", seat=seat.id, taker=taker.id, **self.workshop())
                await self.pause(2.4)
        await self.emit("hand_end", number=self.number, stacks={seat.id: seat.stack for seat in self.seats},
                        brain=self.brain.info(), **self.workshop())
        await self.pause(1.2)

    async def finish(self, kind):
        home = self.vault.holders()["hero"]
        if kind == "dawn" and "sleigh" in home:
            kind = "saved"
        lines = {
            "perfect": "Every key is home. The workshop roars back to life.",
            "saved": "Dawn. The sleigh key is home. Christmas flies, a little short-handed.",
            "dawn": "Dawn. The sleigh key is still on the wrong side of the table.",
            "lost": "The last chair is empty. The workshop stays dark.",
        }
        await self.emit("night_end", result=kind, line=lines[kind], keys_home=home, count=len(home),
                        seed=self.seed, stats=self.stats, brain=self.brain.info(), **self.workshop())
        if self.pace <= 0 or not self.keep_record:      # tests, comparisons and public tables are not kept
            return
        try:
            os.makedirs(RUNS, exist_ok=True)
            path = os.path.join(RUNS, f"night-{time.strftime('%H%M%S')}-{self.mode}-{self.seed}.json")
            with open(path, "w") as file:
                json.dump({"seed": self.seed, "mode": self.mode, "result": kind, "keys_home": home,
                           "brain": self.brain.info(), "vault": self.vault.kind, "events": self.record}, file)
        except OSError:
            pass
