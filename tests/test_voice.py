"""Character voices, tested against a fake Inworld (no network, no key)."""
import asyncio
import base64
import json
import os
import time
import unittest
from unittest import mock

import httpx

from server import voice as voice_module
from server.voice import Voices, acting, tidy_line, voice_clip

KEY = "dGVzdC1rZXktaWQ6dGVzdC1zZWNyZXQ="       # base64("test-key-id:test-secret"), not a real key
AUDIO = b"ID3fake-mp3-bytes"
LISTING = {"voices": [
    {"voiceId": "workspace__allin_yeti_1", "displayName": "allin-yeti", "source": "TVD"},
    {"voiceId": "workspace__allin_krampus_1", "displayName": "allin-krampus", "source": "TVD"},
    {"voiceId": "Dennis", "displayName": "Dennis", "source": "SYSTEM"},
    {"voiceId": "Edward", "displayName": "Edward", "source": "SYSTEM"},
    {"voiceId": "Alex", "displayName": "Alex", "source": "SYSTEM"},
]}


def fake_inworld(seen, listing=LISTING, speak_status=200, speak_body=None):
    def handler(request):
        if request.url.path == "/voices/v1/voices":
            return httpx.Response(200, json=listing)
        if request.url.path == "/tts/v1/voice":
            body = json.loads(request.content)
            seen.append((request.headers.get("authorization"), body))
            if speak_status != 200:
                return httpx.Response(speak_status, text=speak_body or "nope")
            return httpx.Response(200, json={"audioContent": base64.b64encode(AUDIO).decode(),
                                             "usage": {"processedCharactersCount": len(body["text"]), "modelId": body["modelId"]}})
        return httpx.Response(404)
    return handler


def started(handler, **settings):
    """A Voices that has run start() against the fake Inworld, inside the given event loop."""
    env = {name: value for name, value in os.environ.items() if not name.startswith("INWORLD_")}
    env.update({"INWORLD_API_KEY": KEY, **settings})

    async def go():
        with mock.patch.dict(os.environ, env, clear=True):
            voices = Voices(http=httpx.AsyncClient(transport=httpx.MockTransport(handler)))
            await voices.start()
        return voices
    return go


def run(go, then):
    async def both():
        voices = await go()
        try:
            return await then(voices)
        finally:
            await voices.close()
    return asyncio.run(both())


async def fetch(voices, event):
    """The body and status the browser would get for this event's clip."""
    url = event.get("voice")
    if not url:
        return None, None
    response = await voice_clip(url.rsplit("/", 1)[-1])
    return response.status_code, response.body


class Voicing(unittest.TestCase):
    def setUp(self):
        self.real = voice_module.voices

    def tearDown(self):
        voice_module.voices = self.real

    def use(self, voices):
        voice_module.voices = voices        # the route reads the module's instance

    def test_a_model_line_gets_its_own_voice_and_the_audio_comes_back(self):
        seen = []

        async def then(voices):
            self.use(voices)
            self.assertTrue(voices.live, voices.status)
            event = voices.attach({"type": "say", "seat": "yeti", "to": "hero", "text": "Yeti stays.", "ms": 2000},
                                  table="t1", mode="human")
            self.assertTrue(event["voice"].startswith("/api/voice/"))
            self.assertEqual(event["text"], "Yeti stays.")             # the line itself is unchanged
            return await fetch(voices, event)

        status, body = run(started(fake_inworld(seen)), then)
        self.assertEqual((status, body), (200, AUDIO))
        auth, sent = seen[0]
        self.assertEqual(auth, f"Basic {KEY}")
        self.assertEqual(sent["voiceId"], "workspace__allin_yeti_1")   # the voice designed for the Yeti
        self.assertEqual(sent["modelId"], "inworld-tts-2")
        self.assertTrue(sent["text"].startswith("[") and sent["text"].endswith("Yeti stays."))

    def test_a_line_typed_by_a_visitor_is_never_voiced(self):
        seen = []

        async def then(voices):
            typed = voices.attach({"type": "say", "seat": "hero", "to": "yeti", "text": "anything at all"}, "t1", "human")
            ace = voices.attach({"type": "say", "seat": "hero", "to": "yeti", "text": "Your move, big fella."}, "t1", "helper")
            await asyncio.sleep(0.05)
            return typed, ace

        typed, ace = run(started(fake_inworld(seen)), then)
        self.assertNotIn("voice", typed)
        self.assertIn("voice", ace)                                    # Ace is a model in helper mode
        self.assertEqual([body["text"].endswith("Your move, big fella.") for _, body in seen], [True])

    def test_mood_becomes_the_acting_instruction(self):
        seen = []

        async def then(voices):
            voices.attach({"type": "mood", "seat": "krampus", "feeling": "furious", "tilt": 85}, "t1", "human")
            voices.attach({"type": "say", "seat": "krampus", "text": "Pay, or leave."}, "t1", "human")
            voices.attach({"type": "mood", "seat": "krampus", "feeling": "steady", "tilt": 5}, "t2", "human")
            voices.attach({"type": "say", "seat": "krampus", "text": "Pay, or leave."}, "t2", "human")
            await asyncio.sleep(0.05)

        run(started(fake_inworld(seen)), then)
        angry, calm = seen[0][1]["text"], seen[1][1]["text"]
        self.assertIn("furious", angry)
        self.assertIn("fury", angry)
        self.assertIn("calm", calm)                                    # another table's mood does not leak in
        self.assertEqual(acting("dracula"), "[unhurried, theatrical old-world courtesy, calm and in control]")

    def test_the_daily_budget_stops_voicing(self):
        seen = []

        async def then(voices):
            first = voices.attach({"type": "say", "seat": "dracula", "text": "How charming."}, "t1", "human")
            second = voices.attach({"type": "say", "seat": "dracula", "text": "How charming indeed."}, "t1", "human")
            await asyncio.sleep(0.05)
            return first, second, voices.info()

        first, second, info = run(started(fake_inworld(seen), INWORLD_DAILY_CHARS="90"), then)
        self.assertIn("voice", first)
        self.assertNotIn("voice", second)
        self.assertIn("budget", info["status"])
        self.assertEqual(info["skipped"], 1)
        self.assertEqual(info["voices"]["dracula"], "Edward (built-in)")   # no designed voice: a built-in one

    def test_out_of_credit_turns_voices_into_text_and_tries_again_later(self):
        seen = []

        async def then(voices):
            self.use(voices)
            first = voices.attach({"type": "say", "seat": "yeti", "text": "Yeti stays."}, "t1", "human")
            status, _ = await fetch(voices, first)        # the browser gets an error and shows the text
            later = voices.attach({"type": "say", "seat": "yeti", "text": "Yeti raises."}, "t1", "human")
            paused = voices.info()["status"]
            voices.paused_until = time.time() - 1          # five minutes pass
            retry = voices.attach({"type": "say", "seat": "yeti", "text": "Yeti folds."}, "t1", "human")
            await asyncio.sleep(0.05)
            return status, later, paused, retry

        status, later, paused, retry = run(started(fake_inworld(seen, speak_status=402, speak_body="out of credits")), then)
        self.assertEqual(status, 503)
        self.assertNotIn("voice", later)                   # paused: no waiting on Inworld, straight to text
        self.assertIn("paused", paused)
        self.assertIn("voice", retry)                      # one line tries Inworld again
        self.assertEqual(len(seen), 2)

    def test_three_failures_in_a_row_pause_voices(self):
        seen = []

        async def then(voices):
            self.use(voices)
            for text in ("One.", "Two.", "Three."):
                await fetch(voices, voices.attach({"type": "say", "seat": "yeti", "text": text}, "t1", "human"))
            return voices.attach({"type": "say", "seat": "yeti", "text": "Four."}, "t1", "human")

        fourth = run(started(fake_inworld(seen, speak_status=400, speak_body="bad request")), then)
        self.assertNotIn("voice", fourth)
        self.assertEqual(len(seen), 3)

    def test_a_line_that_waited_too_long_costs_nothing(self):
        seen = []

        async def then(voices):
            with self.assertRaises(voice_module.Late):
                await voices.synthesize("Dennis", "[calm] Too late.", made=time.time() - 60)

        run(started(fake_inworld(seen)), then)
        self.assertEqual(seen, [])

    def test_errors_never_repeat_the_key(self):
        seen = []

        async def then(voices):
            self.use(voices)
            event = voices.attach({"type": "say", "seat": "yeti", "text": "Yeti stays."}, "t1", "human")
            status, _ = await fetch(voices, event)
            return status, voices.info()

        status, info = run(started(fake_inworld(seen, speak_status=400, speak_body=f"bad request for key {KEY}")), then)
        self.assertEqual(status, 503)
        self.assertNotIn(KEY, json.dumps(info))
        self.assertIn("[key]", info["status"])

        refused = Voices(http=httpx.AsyncClient(transport=httpx.MockTransport(lambda request: httpx.Response(403))))
        env = {name: value for name, value in os.environ.items() if not name.startswith("INWORLD_")}
        env["INWORLD_API_KEY"] = KEY
        with mock.patch.dict(os.environ, env, clear=True):
            asyncio.run(refused.start())
        self.assertFalse(refused.live)
        self.assertIn("refused", refused.status)
        self.assertNotIn(KEY, refused.status)

    def test_without_a_key_nothing_changes(self):
        env = {name: value for name, value in os.environ.items() if not name.startswith("INWORLD_")}
        with mock.patch.dict(os.environ, env, clear=True):
            voices = Voices()
            asyncio.run(voices.start())
        event = {"type": "say", "seat": "yeti", "text": "Yeti stays."}
        self.assertIs(voices.attach(event, "t1", "human"), event)
        self.assertFalse(voices.live)

    def test_unknown_clips_and_tags_in_lines(self):
        seen = []

        async def then(voices):
            self.use(voices)
            missing = await voice_clip("no-such-clip")
            voices.attach({"type": "say", "seat": "yeti", "text": "[shouting] Yeti <break time='9s'/> wins"}, "t1", "human")
            await asyncio.sleep(0.05)
            return missing.status_code

        self.assertEqual(run(started(fake_inworld(seen)), then), 404)
        sent = seen[0][1]["text"]
        self.assertEqual(sent.count("["), 1)                           # only our own instruction steers the voice
        self.assertNotIn("<", sent)
        self.assertEqual(tidy_line("x" * 300)[-3:], "...")


if __name__ == "__main__":
    unittest.main()
