"""The public website: the landing at /, the game at /play, and practice tables for visitors from the internet."""
import asyncio
import os
import time
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from server import main
from server.brain import Brain
from server.game import Night
from server.vault import MemoryVault

OUTSIDE = {"cf-connecting-ip": "203.0.113.7"}      # what the tunnel adds to every visitor's request


def until(socket, kind, limit=60):
    for _ in range(limit):
        event = socket.receive_json()
        if event["type"] == kind:
            return event
    raise AssertionError(f"no {kind} event")


class Website(unittest.TestCase):
    def setUp(self):
        quiet = {name: value for name, value in os.environ.items()
                 if name not in ("XAI_API_KEY", "CURSOR_API_KEY", "GROK_BUILD_API_KEY", "INWORLD_API_KEY")}
        quiet["ALLIN_VAULT"] = "memory"                # never touch the real vaults from a test
        patcher = mock.patch.dict(os.environ, quiet, clear=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.client = TestClient(main.app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)

    def test_the_landing_is_at_the_root_and_the_game_at_play(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        game = self.client.get("/play")
        self.assertEqual(game.status_code, 200)
        self.assertIn("js/main.js", game.text)
        self.assertEqual(self.client.get("/play/", follow_redirects=False).status_code, 308)
        self.assertEqual(self.client.get("/js/main.js").status_code, 200)

    def test_a_visitor_gets_a_short_practice_table(self):
        with self.client.websocket_connect("/ws", headers=OUTSIDE) as socket:
            hello = until(socket, "hello")
            self.assertTrue(hello["public"])
            self.assertTrue(hello["vault"]["public"])
            socket.send_json({"type": "start", "mode": "helper", "hands": 20, "pace": 0, "ask_all_in": False})
            start = until(socket, "night_start")
            self.assertEqual(start["hands"], main.PUBLIC_HANDS)
            self.assertEqual(start["vault"], "memory")
            self.assertIn("practice", start["vault_label"])

    def test_a_named_visitor_shows_on_the_board(self):
        main.BOARD.clear()
        with self.client.websocket_connect("/ws", headers=OUTSIDE) as socket:
            until(socket, "hello")
            socket.send_json({"type": "start", "mode": "helper", "hands": 6, "pace": 0.3, "ask_all_in": False,
                              "name": "  Dias \u0007 the  elf, winner of everything  "})
            until(socket, "hand_start")
            rows = self.client.get("/api/board").json()["rows"]
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["name"], "Dias the elf, wi")       # controls dropped, spaces squeezed, 16 chars
            self.assertEqual(rows[0]["keys"], ["cookie_oven"])
            self.assertTrue(rows[0]["live"])
        for _ in range(100):          # the server notices the visitor left a moment later
            if not self.client.get("/api/board").json()["rows"][0]["live"]:
                break
            time.sleep(0.05)
        self.assertFalse(self.client.get("/api/board").json()["rows"][0]["live"])

    def test_only_the_stage_table_gets_voices(self):
        voiced = lambda event, table="", mode="human": {**event, "voice": "/voice/test"}
        with mock.patch.object(main.voices, "attach", side_effect=voiced):
            with self.client.websocket_connect("/ws", headers=OUTSIDE) as visitor:
                until(visitor, "hello")
                visitor.send_json({"type": "start", "mode": "helper", "hands": 6, "pace": 0.3, "ask_all_in": False, "name": "V"})
                self.assertNotIn("voice", until(visitor, "hand_start"))
            with self.client.websocket_connect("/ws") as stage:
                until(stage, "hello")
                stage.send_json({"type": "start", "mode": "helper", "hands": 6, "pace": 0.3, "ask_all_in": False})
                self.assertIn("voice", until(stage, "hand_start"))

    def test_a_visitor_never_stops_the_stage_table(self):
        with self.client.websocket_connect("/ws") as stage:
            self.assertFalse(until(stage, "hello")["public"])
            stage.send_json({"type": "start", "mode": "helper", "hands": 6, "pace": 1, "ask_all_in": False})
            until(stage, "night_start")
            running = main.table["now"]
            with self.client.websocket_connect("/ws", headers=OUTSIDE) as visitor:
                until(visitor, "hello")
                visitor.send_json({"type": "start", "mode": "human", "hands": 6, "pace": 1})
                until(visitor, "night_start")
                self.assertIs(main.table["now"], running)
                self.assertFalse(running["task"].done())

    def test_chairs_run_out(self):
        with mock.patch.object(main, "PUBLIC_TABLES", 1):
            with self.client.websocket_connect("/ws", headers=OUTSIDE) as first:
                until(first, "hello")
                first.send_json({"type": "start", "mode": "human", "hands": 6, "pace": 1})
                until(first, "night_start")
                with self.client.websocket_connect("/ws", headers=OUTSIDE) as second:
                    until(second, "hello")
                    second.send_json({"type": "start", "mode": "human", "hands": 6, "pace": 1})
                    self.assertIn("taken", until(second, "notice")["text"])
            with self.client.websocket_connect("/ws", headers=OUTSIDE) as later:     # the chair came free
                until(later, "hello")
                later.send_json({"type": "start", "mode": "human", "hands": 6, "pace": 1})
                until(later, "night_start")

    def test_who_counts_as_outside(self):
        self.assertFalse(main.from_outside({"host": "localhost:8765"}))
        self.assertFalse(main.from_outside({"host": "127.0.0.1:8765"}))
        self.assertTrue(main.from_outside({"host": "some-words.trycloudflare.com"}))
        self.assertTrue(main.from_outside({"host": "localhost:8765", "cf-connecting-ip": "203.0.113.7"}))


class TalkGap(unittest.TestCase):
    def test_a_public_table_slows_down_chat(self):
        sent = []

        async def send(event):
            sent.append(event)

        async def go():
            night = Night(send, Brain(), MemoryVault(), mode="human", pace=0, talk_gap=4.0)
            await night.handle({"type": "say", "text": "Nice jumper, Count.", "to": "dracula"})
            await night.handle({"type": "say", "text": "And another thing.", "to": "dracula"})
            for task in list(night.side_tasks):
                task.cancel()
            await asyncio.gather(*night.side_tasks, return_exceptions=True)
        asyncio.run(go())
        notices = [event for event in sent if event["type"] == "notice"]
        self.assertEqual(len(notices), 1)
        self.assertIn("4 seconds", notices[0]["text"])

    def test_tables_keep_their_agents_apart(self):
        self.assertNotEqual(Brain._who({"id": "yeti"}, {"table": "a"}), Brain._who({"id": "yeti"}, {"table": "b"}))


if __name__ == "__main__":
    unittest.main()
