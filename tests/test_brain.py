"""The Grok client and the gift rule, tested against a fake xAI server (no network, no key)."""
import asyncio
import json
import unittest

import httpx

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
