"""Referee and night tests. No network: brains are the rule-based stand-in, the vault is in memory.

    python3 -m unittest discover -s tests
"""
import asyncio
import unittest

from server.brain import Brain, tidy
from server.cards import best_rank, describe, describe_hand, shuffled
from server.characters import KEYS
from server.game import Night
from server.odds import call_price, showdown_equity, win_chance
from server.table import Hand, Seat, side_pots
from server.vault import MemoryVault


def rank(text):
    return best_rank(text.split())


class Cards(unittest.TestCase):
    def test_ladder(self):
        ladder = [rank(hand) for hand in (
            "As Kd 9h 7c 4s 3d 2h", "As Ad 9h 7c 4s 3d 2h", "As Ad 9h 9c 4s 3d 2h", "As Ad Ah 9c 4s 3d 2h",
            "5s 6d 7h 8c 9s Kd 2h", "As Ks 9s 7s 4s 3d 2h", "As Ad Ah 9c 9s 3d 2h", "As Ad Ah Ac 9s 3d 2h",
            "5s 6s 7s 8s 9s Kd 2h")]
        self.assertEqual(ladder, sorted(ladder))
        self.assertEqual([entry[0] for entry in ladder], list(range(9)))

    def test_edges(self):
        self.assertEqual(rank("As 2d 3h 4c 5s Kd Kh"), (4, 5))
        self.assertEqual(rank("As Ad Ah Ks Kd Kh 2c"), (6, 14, 13))
        self.assertEqual(rank("2s 3s 4s 5d 6s 9s Kh")[0], 5)
        self.assertEqual(describe(rank("Ks Kd 9h 7c 4s")), "a pair of kings")
        self.assertEqual(describe_hand(["As", "Ks"], []), "ace-king suited")
        self.assertEqual(describe_hand(["7d", "7s"], []), "pocket sevens")

    def test_deck_repeats(self):
        self.assertEqual(shuffled("a"), shuffled("a"))
        self.assertNotEqual(shuffled("a"), shuffled("b"))
        self.assertEqual(len(set(shuffled("a"))), 52)


class Odds(unittest.TestCase):
    def test_aces(self):
        self.assertAlmostEqual(win_chance(["As", "Ad"], [], 1, 3000), 0.85, delta=0.03)
        self.assertAlmostEqual(win_chance(["As", "Ad"], [], 3, 3000), 0.64, delta=0.04)

    def test_same_question_same_answer(self):
        self.assertEqual(win_chance(["Ks", "Jh"], ["Kh", "7c", "2c"]), win_chance(["Ks", "Jh"], ["Kh", "7c", "2c"]))

    def test_face_up_shares_add_to_one(self):
        shares = showdown_equity({"a": ["Ks", "Jh"], "b": ["9c", "4c"], "c": ["Ad", "Qd"]}, ["Kh", "7c", "2c"])
        self.assertAlmostEqual(sum(shares.values()), 1.0, places=6)
        self.assertGreater(shares["a"], shares["c"])

    def test_price(self):
        self.assertAlmostEqual(call_price(2, 4), 1 / 3)


class Scripted:
    """Plays a fixed list of actions, then checks or folds."""

    def __init__(self, script):
        self.script, self.events = dict(script), []

    async def emit(self, kind, **data):
        self.events.append((kind, data))

    async def deal(self, hand):
        pass

    async def act(self, seat, view):
        moves = self.script.get(seat.id, [])
        if moves:
            return moves.pop(0)
        return ("check", 0) if "check" in view["options"] else ("fold", 0)


def play(stacks, script, deck, button="d"):
    seats = [Seat(name, name, stack) for name, stack in stacks.items()]
    io = Scripted(script)
    result = asyncio.run(Hand(seats, button, (1, 2), deck, io).run())
    return seats, result, io


class Table(unittest.TestCase):
    def test_side_pots(self):
        seats = [Seat("a", "a", 0), Seat("b", "b", 0), Seat("c", "c", 0)]
        seats[0].total, seats[1].total, seats[2].total = 10, 30, 30
        pots = side_pots(seats)
        self.assertEqual([pot["amount"] for pot in pots], [30, 40])
        self.assertEqual(pots[0]["eligible"], ["a", "b", "c"])
        self.assertEqual(pots[1]["eligible"], ["b", "c"])

    def test_everyone_folds_to_big_blind(self):
        seats, result, _ = play({"a": 20, "b": 20, "c": 20, "d": 20},
                                {"c": [("fold", 0)], "d": [("fold", 0)], "a": [("fold", 0)]}, shuffled(1))
        self.assertTrue(result["uncontested"])
        self.assertEqual({seat.id: seat.stack for seat in seats}, {"a": 19, "b": 21, "c": 20, "d": 20})

    def test_short_all_in_makes_a_side_pot(self):
        # a (small blind) has 5 and the best hand; b and c have 20 and play on.
        deck = ["As", "2c", "7d", "Ah", "3d", "8s", "Kc", "Qd", "9h", "4s", "5c"] + shuffled(9)
        seats, result, _ = play({"a": 5, "b": 20, "c": 20},
                                {"c": [("raise", 6)], "a": [("allin", 0)], "b": [("call", 0)]}, deck, button="c")
        self.assertEqual(sum(seat.stack for seat in seats), 45)
        self.assertEqual(result["pots"][0]["amount"], 15)
        self.assertEqual(result["pots"][0]["winners"], ["a"])
        self.assertEqual(seats[0].stack, 15)

    def test_chips_are_conserved_and_bust_names_the_taker(self):
        for seed in range(30):
            seats, result, _ = play({"a": 6, "b": 20, "c": 9, "d": 20},
                                    {name: [("allin", 0)] for name in "abcd"}, shuffled(seed))
            self.assertEqual(sum(seat.stack for seat in seats), 55, seed)
            for bust in result["busted"]:
                self.assertEqual(seats["abcd".index(bust["seat"])].stack, 0)
                self.assertGreater(result["won"][bust["taker"]], 0)

    def test_heads_up_order(self):
        _, _, io = play({"a": 20, "b": 20}, {}, shuffled(3), button="a")
        blinds = [(data["seat"], data["label"]) for kind, data in io.events if kind == "blind"]
        self.assertEqual(blinds, [("a", "small blind"), ("b", "big blind")])


class Minds(unittest.TestCase):
    def test_tidy_repairs_a_bad_answer(self):
        move = tidy({"action": "RAISE", "amount": "999", "tilt": "140", "say": '*growls* "Pay up."'},
                    ["fold", "call", "raise", "allin"], (8, 24))
        self.assertEqual((move["action"], move["amount"], move["tilt"], move["say"]), ("raise", 24, 100, "Pay up."))
        self.assertEqual(tidy({"action": "dance"}, ["check", "raise"], (4, 9))["action"], "check")
        self.assertEqual(tidy({"action": "raise"}, ["fold", "call"], (4, 9))["action"], "call")


class Nights(unittest.TestCase):
    def night(self, seed, mode="helper"):
        events = []

        async def send(event):
            events.append(event)

        async def go():
            night = Night(send, Brain(), MemoryVault(), mode=mode, hands=10, seed=seed, ask_all_in=False, pace=0)
            await night.run()
            return night

        return asyncio.run(go()), events

    def test_a_night_finishes_and_keeps_every_key(self):
        for seed in range(6):
            night, events = self.night(seed)
            kinds = [event["type"] for event in events]
            self.assertEqual(kinds[-1], "night_end", seed)
            self.assertNotIn("error", kinds, seed)
            held = sorted(key for keys in night.vault.holders().values() for key in keys)
            self.assertEqual(held, sorted(KEYS), seed)

    def test_same_seed_deals_the_same_cards(self):
        _, first = self.night("xmas")
        _, again = self.night("xmas")
        cards = lambda events: [event["hero"] for event in events if event["type"] == "deal"][:1]
        self.assertEqual(cards(first), cards(again))

    def test_no_opponent_cards_reach_the_screen_before_they_are_shown(self):
        _, events = self.night(4)
        for event in events:
            if event["type"] in ("deal", "turn", "action", "hand_start", "blind", "street", "collect"):
                self.assertNotIn("holes", event)
                self.assertNotIn("shown", event)


if __name__ == "__main__":
    unittest.main()
