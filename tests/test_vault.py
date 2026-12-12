"""The 1Password vault layer, run against a pretend `op` (tests/fake_op/op)."""
import asyncio
import json
import os
import tempfile
import unittest

from server.characters import KEYS, START_KEYS
from server.vault import OnePasswordVault, VAULT_NAME, op_ready

HERE = os.path.dirname(__file__)


class OnePassword(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.store = os.path.join(self.folder.name, "store.json")
        self.old = {name: os.environ.get(name) for name in ("PATH", "FAKE_OP_STORE", "FAKE_OP_NO_PIPE", "FAKE_OP_FLAKY", "FAKE_OP_IGNORE_PIPE")}
        os.environ["PATH"] = os.path.join(HERE, "fake_op") + os.pathsep + os.environ["PATH"]
        os.environ["FAKE_OP_STORE"] = self.store
        os.environ.pop("FAKE_OP_NO_PIPE", None)
        OnePasswordVault.forget()
        os.environ.pop("FAKE_OP_FLAKY", None)
        os.environ.pop("FAKE_OP_IGNORE_PIPE", None)

    def tearDown(self):
        for name, value in self.old.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value
        self.folder.cleanup()

    def stored(self):
        with open(self.store) as file:
            return json.load(file)

    def test_a_whole_night_of_vault_work(self):
        async def night():
            self.assertEqual(await op_ready(), (True, "connected"))
            vault = OnePasswordVault()
            await vault.reset()
            state = self.stored()["vaults"]
            self.assertEqual(set(state), set(VAULT_NAME.values()))
            for owner, keys in START_KEYS.items():
                for key in keys:
                    self.assertIn(key, state[VAULT_NAME[owner]])
            real = await vault.real_holders()
            for owner in ("hero", "yeti", "krampus", "dracula"):
                self.assertEqual(sorted(real[owner]), sorted(START_KEYS.get(owner, [])), "keys start where the story says")

            await vault.seal_all({"hero": ["As", "Kd"], "yeti": ["2c", "7h"]}, ["9s", "Td"])
            self.assertTrue(vault.piped)
            self.assertEqual(await vault.read_hand("yeti"), ["2c", "7h"])
            self.assertEqual(await vault.read_hand("hero"), ["As", "Kd"])
            await vault.seal_all({"hero": ["3s", "3d"], "yeti": ["Qc", "Jh"]}, ["9s", "Td"])   # second hand reuses the cached item
            self.assertEqual(await vault.read_hand("yeti"), ["Qc", "Jh"])

            await vault.move("sleigh", "krampus", "hero")
            self.assertIn("sleigh", self.stored()["vaults"][VAULT_NAME["hero"]])
            self.assertIn("sleigh", vault.holders()["hero"])
            self.assertEqual(vault.failed, 0)

            again = OnePasswordVault()                  # a new night puts every key back
            await again.reset()
            self.assertIn("sleigh", self.stored()["vaults"][VAULT_NAME["krampus"]])
        asyncio.run(night())

    def test_cards_never_ride_on_the_command_line_when_piping_works(self):
        async def night():
            vault = OnePasswordVault()
            await vault.reset()
            await vault.seal_all({"hero": ["As", "Kd"]}, ["9s"])
        asyncio.run(night())
        for argv in self.stored()["argv"]:
            self.assertNotIn("password=As Kd", argv)

    def test_falls_back_to_arguments_if_piping_is_refused(self):
        os.environ["FAKE_OP_NO_PIPE"] = "1"

        async def night():
            vault = OnePasswordVault()
            await vault.reset()
            await vault.seal_all({"hero": ["As", "Kd"]}, ["9s"])
            self.assertIs(vault.piped, False)
            self.assertEqual(await vault.read_hand("hero"), ["As", "Kd"])
            self.assertEqual(vault.failed, 0)
        asyncio.run(night())

    def test_passing_sign_in_errors_are_retried(self):
        os.environ["FAKE_OP_FLAKY"] = "4"           # every fourth call fails the way the real app did

        async def night():
            vault = OnePasswordVault()
            await vault.reset()
            hands = {"hero": ["As", "Kd"], "yeti": ["2c", "7h"], "krampus": ["9s", "9d"], "dracula": ["Qh", "Jh"]}
            await vault.seal_all(hands, ["4c", "5d"])
            for owner, cards in hands.items():
                self.assertEqual(await vault.read_hand(owner), cards)
            await vault.move("sleigh", "krampus", "hero")
            self.assertEqual(vault.failed, 0)
        asyncio.run(night())
        self.assertIn("sleigh", self.stored()["vaults"][VAULT_NAME["hero"]])

    def test_a_stale_hand_in_the_vault_is_never_played(self):
        async def night():
            vault = OnePasswordVault()
            await vault.reset()
            await vault.seal_all({"hero": ["As", "Kd"]}, ["4c"])
            state = self.stored()
            state["vaults"][VAULT_NAME["hero"]]["hand"] = "-"       # as if the seal never landed
            with open(self.store, "w") as file:
                json.dump(state, file)
            self.assertEqual(await vault.read_hand("hero"), ["As", "Kd"])
            self.assertEqual(vault.failed, 1)                       # and the feed says so
        asyncio.run(night())

    def test_a_pipe_that_is_silently_ignored_is_caught(self):
        os.environ["FAKE_OP_IGNORE_PIPE"] = "1"         # found live: under uvloop the CLI saved and changed nothing

        async def night():
            vault = OnePasswordVault()
            await vault.reset()
            hands = {"hero": ["As", "Kd"], "yeti": ["2c", "7h"], "krampus": ["9s", "9d"], "dracula": ["Qh", "Jh"]}
            await vault.seal_all(hands, ["4c", "5d"])
            self.assertIs(vault.piped, False)
            for owner, cards in hands.items():
                self.assertEqual(await vault.read_hand(owner), cards)
            self.assertEqual(vault.failed, 0)
            self.assertEqual(self.stored()["vaults"][VAULT_NAME["yeti"]]["hand"], "2c 7h")
        asyncio.run(night())

    def test_piping_works_on_uvloop_too(self):
        try:
            import uvloop
        except ImportError:
            self.skipTest("uvloop is not installed")

        async def night():
            vault = OnePasswordVault()
            await vault.reset()
            await vault.seal_all({"hero": ["As", "Kd"]}, ["4c"])
            self.assertTrue(vault.piped)
            self.assertEqual(await vault.read_hand("hero"), ["As", "Kd"])
            self.assertEqual(vault.failed, 0)
        uvloop.run(night())

    def test_key_values_are_made_inside_the_vault(self):
        async def night():
            await OnePasswordVault().reset()
        asyncio.run(night())
        made = [argv for argv in self.stored()["argv"] if argv[:2] == ["item", "create"] and argv[argv.index("--title") + 1] in KEYS]
        self.assertEqual(len(made), len(KEYS))
        for argv in made:
            self.assertTrue(any(part.startswith("--generate-password") for part in argv))
            self.assertFalse(any(part.startswith("password=") for part in argv))


if __name__ == "__main__":
    unittest.main()
