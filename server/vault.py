"""Where the keys and the cards live.

Two vaults with the same methods:

MemoryVault        a stand-in kept in memory, used when 1Password is not connected.
OnePasswordVault   real 1Password vaults, driven through the `op` command-line tool.

In 1Password each player has a vault of their own. A key is an item whose secret value
is generated inside 1Password and is never read by the game. Winning a key moves the item
to the winner's vault. Each player's two cards are sealed in a `hand` item in that
player's vault, and a character's prompt is built only from what its own vault returns.

    python3 -m server.vault check     # try every operation on your account and report
"""
import asyncio
import json
import shutil
import subprocess
import sys
import time

from .characters import KEYS, START_KEYS

OWNERS = ["hero", "yeti", "krampus", "dracula", "dealer"]
VAULT_NAME = {
    "hero": "allin-workshop", "yeti": "allin-yeti", "krampus": "allin-krampus",
    "dracula": "allin-dracula", "dealer": "allin-dealer",
}


class MemoryVault:
    kind = "memory"
    label = "stand-in vault (1Password not connected)"

    def __init__(self, on_event=None):
        self.on_event = on_event
        self.holdings = {owner: [] for owner in OWNERS}
        self.hands = {}
        self.deck = []

    async def _note(self, text, started=None, real=False, ok=True):
        if self.on_event:
            ms = int((time.time() - started) * 1000) if started else 0
            await self.on_event({"text": text, "ms": ms, "real": real, "ok": ok})

    async def reset(self, start=START_KEYS):
        self.holdings = {owner: list(start.get(owner, [])) for owner in OWNERS}
        self.hands, self.deck = {}, []
        await self._note("Keys placed in their starting vaults")

    def holders(self):
        return {owner: list(keys) for owner, keys in self.holdings.items() if owner != "dealer"}

    def holder_of(self, key):
        return next((owner for owner, keys in self.holdings.items() if key in keys), None)

    async def move(self, key, source, target):
        if key not in self.holdings.get(source, []):
            raise ValueError(f"{source} does not hold {key}")
        self.holdings[source].remove(key)
        self.holdings[target].append(key)
        await self._note(f"{key}: {VAULT_NAME[source]} -> {VAULT_NAME[target]}")

    async def seal_hand(self, owner, cards):
        self.hands[owner] = list(cards)

    async def read_hand(self, owner):
        return list(self.hands.get(owner, []))

    async def seal_deck(self, cards):
        self.deck = list(cards)

    async def seal_all(self, hands, deck):
        """Seal every player's cards and the undealt deck."""
        for owner, cards in hands.items():
            await self.seal_hand(owner, cards)
        await self.seal_deck(deck)
        await self._note(f"Sealed {len(hands)} hands and the deck")


class OpError(RuntimeError):
    pass


# The desktop app answers a few `op` at a time; more than that and some come back
# "account is not signed in" for a moment. So calls take turns, and those errors are retried.
OP_AT_ONCE = 3
PASSING = ("not signed in", "isn't signed in", "connection reset", "connecting to desktop app", "timed out", "too many requests")
_turns = {}


def _turn():
    loop = asyncio.get_running_loop()
    if loop not in _turns:
        _turns.clear()
        _turns[loop] = asyncio.Semaphore(OP_AT_ONCE)
    return _turns[loop]


async def op(*args, timeout=40, stdin=None, tries=3):
    """Run one `op` command and return what it printed.

    `stdin` text is piped in (used for item templates, so values never appear in the process
    list). Without it stdin is closed off, because `op item edit` reads a template from any pipe.
    """
    problem = None
    for attempt in range(tries):
        if attempt:
            await asyncio.sleep(0.5 * attempt)
        async with _turn():
            try:
                return await _op_once(args, timeout, stdin)
            except OpError as error:
                problem = error
                if not any(sign in str(error).lower() for sign in PASSING):
                    raise
    raise problem


async def _op_once(args, timeout, stdin):
    # A plain subprocess in a thread, not the event loop's own. uvloop (what uvicorn runs on) gives a
    # child a socket for stdin, and `op` only reads a template from a real pipe: it would ignore ours.
    process = subprocess.Popen(["op", *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL)
    try:
        out, err = await asyncio.wait_for(
            asyncio.to_thread(process.communicate, stdin.encode() if stdin is not None else None), timeout)
    except asyncio.TimeoutError:
        process.kill()
        raise OpError(f"op {args[0]} {args[1] if len(args) > 1 else ''} timed out")
    except asyncio.CancelledError:      # the night was stopped: do not let this write land later
        process.kill()
        raise
    if process.returncode != 0:
        raise OpError(err.decode().strip().splitlines()[-1] if err.strip() else f"op exited {process.returncode}")
    return out.decode().strip()


async def op_ready(timeout=25):
    """True when the CLI is installed and can list vaults (signed in, app integration on)."""
    if not shutil.which("op"):
        return False, "1Password CLI not installed"
    try:
        await op("vault", "list", "--format", "json", timeout=timeout, tries=2)
        return True, "connected"
    except OpError as problem:
        text = str(problem).lower()
        if "connect server" in text or "no account" in text or "sign in" in text or "signin" in text:
            return False, "not signed in: open the 1Password app and turn on Settings > Developer > Integrate with 1Password CLI"
        if "timed out" in text:
            return False, "no answer: approve the 1Password prompt, then start a new night"
        return False, str(problem)[:140]


class OnePasswordVault(MemoryVault):
    """Real vaults. Memory keeps a mirror so the game can go on if a call fails."""

    kind = "1password"
    label = "1Password vaults"
    known_items = {}        # kept between nights, so only the first deal after start-up pays for the look-ups
    known_piped = None

    @classmethod
    def forget(cls):
        cls.known_items, cls.known_piped = {}, None

    def __init__(self, on_event=None, seal_cards=True):
        super().__init__(on_event)
        self.seal_cards = seal_cards
        self.failed = 0
        self.templates = OnePasswordVault.known_items     # (owner, title) -> the item as 1Password describes it
        self.piped = OnePasswordVault.known_piped          # True once sealing through a pipe has worked, False once it has not

    async def _run(self, text, *args):
        started = time.time()
        try:
            out = await op(*args)
            await self._note(text, started, real=True)
            return out
        except OpError as problem:
            self.failed += 1
            await self._note(f"{text} FAILED: {problem}", started, real=True, ok=False)
            raise

    async def _titles(self, owner):
        out = await op("item", "list", "--vault", VAULT_NAME[owner], "--format", "json")
        return [item["title"] for item in json.loads(out or "[]")]

    async def reset(self, start=START_KEYS):
        """Create anything missing and put every key back in its starting vault."""
        started = time.time()
        existing = {vault["name"] for vault in json.loads(await op("vault", "list", "--format", "json"))}
        for owner in OWNERS:
            if VAULT_NAME[owner] not in existing:
                await self._run(f"Created vault {VAULT_NAME[owner]}", "vault", "create", VAULT_NAME[owner],
                                "--description", "All In: " + owner)
        titles = dict(zip(OWNERS, await asyncio.gather(*(self._titles(owner) for owner in OWNERS))))
        for owner, keys in start.items():
            for key in keys:
                where = next((other for other in OWNERS if key in titles[other]), None)
                if where is None:
                    await self._run(f"Made {key} in {VAULT_NAME[owner]} (value generated inside 1Password)",
                                    "item", "create", "--category", "password", "--title", key,
                                    "--vault", VAULT_NAME[owner], "--tags", "all-in,key",
                                    "--generate-password=letters,digits,32")
                elif where != owner:
                    await self._run(f"{key}: back to {VAULT_NAME[owner]}", "item", "move", key,
                                    "--current-vault", VAULT_NAME[where], "--destination-vault", VAULT_NAME[owner])
        for owner in OWNERS:
            title = "deck" if owner == "dealer" else "hand"
            if title not in titles[owner]:
                await self._run(f"Made the sealed {title} in {VAULT_NAME[owner]}", "item", "create",
                                "--category", "password", "--title", title, "--vault", VAULT_NAME[owner],
                                "--tags", "all-in,cards", "password=-")
        self.holdings = {owner: list(start.get(owner, [])) for owner in OWNERS}
        self.hands, self.deck = {}, []
        await self._note("1Password vaults ready", started, real=True)

    async def move(self, key, source, target):
        if key in self.holdings.get(source, []):
            await super().move(key, source, target)
        try:
            await self._run(f"MOVED {key}: {VAULT_NAME[source]} -> {VAULT_NAME[target]}", "item", "move", key,
                            "--current-vault", VAULT_NAME[source], "--destination-vault", VAULT_NAME[target])
        except OpError:
            pass   # the mirror already moved it; the feed shows the failure

    async def _seal(self, owner, title, cards):
        """Write cards into an item. Piped in where possible, so they never show in the process list."""
        vault, value = VAULT_NAME[owner], " ".join(cards)
        if self.piped is not False:
            try:
                item = self.templates.get((owner, title))
                if item is None:
                    item = json.loads(await op("item", "get", title, "--vault", vault, "--format", "json"))
                    self.templates[(owner, title)] = item
                fields = [field for field in item.get("fields", []) if field.get("id") == "password"]
                if not fields:
                    raise OpError("item has no password field")
                fields[0]["value"] = value
                await op("item", "edit", title, "--vault", vault, stdin=json.dumps(item))
                if self.piped is None:       # the first time, make sure the value really landed
                    landed = (await op("read", f"op://{vault}/{title}/password")).split()
                    if landed != list(cards):
                        raise OpError("the piped value did not land")
                self.piped = OnePasswordVault.known_piped = True
                return
            except (OpError, ValueError) as problem:
                self.templates.pop((owner, title), None)
                if self.piped:
                    raise OpError(str(problem))
                self.piped = OnePasswordVault.known_piped = False
        await op("item", "edit", title, "--vault", vault, "password=" + value)

    async def seal_hand(self, owner, cards):
        await super().seal_hand(owner, cards)
        if self.seal_cards:
            await self._seal(owner, "hand", cards)

    async def seal_deck(self, cards):
        await super().seal_deck(cards)
        if self.seal_cards:
            await self._seal("dealer", "deck", cards)

    async def seal_all(self, hands, deck):
        started = time.time()
        work = [(self.seal_hand, (owner, cards)) for owner, cards in hands.items()] + [(self.seal_deck, (deck,))]
        jobs = work
        first = []
        if self.piped is None and self.seal_cards:      # settle how to seal with one item, then do the rest together
            first = await asyncio.gather(work[0][0](*work[0][1]), return_exceptions=True)
        results = first + list(await asyncio.gather(*(job(*args) for job, args in work[len(first):]), return_exceptions=True))
        again = [pair for pair, result in zip(work, results) if isinstance(result, Exception)]
        failures = []
        for job, args in again:                      # one more go, one at a time
            try:
                await job(*args)
            except OpError as problem:
                failures.append(problem)
        if not self.seal_cards:
            await self._note("Card sealing is switched off; keys only")
        elif failures:
            self.failed += len(failures)
            await self._note(f"Sealing FAILED for {len(failures)} of {len(jobs)}: {failures[0]}", started, True, False)
        else:
            await self._note(f"Sealed {len(hands)} hands and the deck, one vault each", started, real=True)

    async def read_hand(self, owner):
        if not self.seal_cards:
            return await super().read_hand(owner)
        started = time.time()
        try:
            out = await op("read", f"op://{VAULT_NAME[owner]}/hand/password")
            cards = out.split()
            if cards != self.hands.get(owner):
                raise OpError("the vault held an old hand")
            await self._note(f"{owner} read its own cards from op://{VAULT_NAME[owner]}/hand", started, real=True)
            return cards
        except OpError as problem:
            self.failed += 1
            await self._note(f"{owner} could not read its cards ({problem}); used the mirror", started, True, False)
            return await super().read_hand(owner)

    async def real_holders(self):
        titles = await asyncio.gather(*(self._titles(owner) for owner in OWNERS[:4]))
        return {owner: [title for title in found if title in KEYS] for owner, found in zip(OWNERS, titles)}


async def make_vault(on_event=None, want="auto", seal_cards=True):
    """The best vault available: 1Password if it answers, else the stand-in."""
    if want != "memory":
        ready, why = await op_ready()
        if ready:
            return OnePasswordVault(on_event, seal_cards), "connected"
        return MemoryVault(on_event), why
    return MemoryVault(on_event), "switched off"


async def _check():
    async def show(event):
        mark = "ok  " if event["ok"] else "FAIL"
        print(f"  [{mark}] {event['text']} ({event['ms']} ms)")

    ready, why = await op_ready(timeout=90)
    print(f"1Password CLI: {why}")
    if not ready:
        print("Open the 1Password app, sign in, and turn on Settings > Developer > Integrate with 1Password CLI.")
        return 1
    vault = OnePasswordVault(show)
    print("Setting up vaults and keys:")
    await vault.reset()
    print("Sealing and reading a hand:")
    await vault.seal_all({"yeti": ["Ks", "Jh"]}, ["2c", "3d"])
    cards = await vault.read_hand("yeti")
    print(f"  read back: {cards} {'(ok)' if cards == ['Ks', 'Jh'] else '(MISMATCH)'}")
    print("  sealed through a pipe (not visible in the process list)" if vault.piped
          else "  NOTE: piping was refused, so cards were passed as command arguments")
    await vault.seal_all({"yeti": ["2h", "7d"]}, ["4c", "5d"])
    again = await vault.read_hand("yeti")
    print(f"  second hand read back: {again} {'(ok)' if again == ['2h', '7d'] else '(MISMATCH)'}")
    print("Moving a key and moving it back:")
    await vault.move("chimney_map", "dracula", "hero")
    print("  1Password now says:", await vault.real_holders())
    await vault.move("chimney_map", "hero", "dracula")
    print(f"Done. Failed calls: {vault.failed}")
    return 1 if vault.failed else 0


if __name__ == "__main__":
    if sys.argv[1:] == ["check"]:
        sys.exit(asyncio.run(_check()))
    print(__doc__)
