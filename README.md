# All In

A Christmas Eve card game for the keys to Santa's workshop. Built for Santa's Agenthon (1Password x Grok Bot).

![The table](docs/table.jpg)

The elves gambled away five of the six enchanted keys that run the workshop. You take the last chair in the back room of the Frozen Antler and try to win them back from the Yeti, Krampus and Count Dracula before dawn. Play the hands yourself, or brief Ace the elf and send him in.

Challenge: **Santa's Chief of Staff** ("Coordinate a team of agents to get the whole workshop running again"). Every key that comes home switches one workshop machine back on.

## What is real

- **The opponents are Grok.** Each one has a personality, a reason to be at the table, a secret want and things that get under its skin ([server/characters.py](server/characters.py)). Every bet and every line comes from the model. Nothing they say or do is scripted, so the same cards give a different night each time. With a Grok Build agent key each character is its own agent, made with no tools and an empty folder: players type things that reach these models, so the models get nothing to run.
- **Talk changes the game.** What you or Ace say reaches the model you say it to. It reports how it feels and how far on tilt it is, and that carries into its next decision.
- **The referee is plain code.** Texas Hold'em rules, side pots and the odds tool are ordinary Python ([server/table.py](server/table.py), [server/odds.py](server/odds.py)). Models are told their hand and their win chance; they decide what to do with it.
- **Keys live in 1Password.** Each player has a vault. A key is an item whose value is generated inside 1Password and never read by the game. A player who loses every coin pays with a key: the item moves to the winner's vault. A workshop machine runs only while it can read its key from the workshop vault ([scripts/workshop_service.py](scripts/workshop_service.py)).
- **Cards are sealed in 1Password.** Each player's two cards go into that player's own vault, and a character's prompt is built only from what its own vault returns. No model ever holds another player's cards, so none can leak them. Cards are written through a pipe, so they never appear in the process list, and the first write of a night is read back to prove it landed.
- **Santa stays in charge.** In helper mode Ace has to ask before going all in, and code enforces it.
- **A key can be given, not only won.** Each character secretly wants something. If you or Ace find out what and truly give it, the model may hand a key over freely. Code only keeps it rare (once per character, never while angry, never to a stranger).
- **Keys put agents back to work.** When the wrapping-line key comes home, the shopping elf from the starter doc runs again with secrets from the same 1Password Environment.

## Run it

```bash
pip install -r requirements.txt
```

With a 1Password Environment that holds `XAI_API_KEY` (the starter doc's `santa-elf` Environment works):

```bash
./run.sh <environmentID>
```

Then open http://localhost:8765.

Without an Environment ID, `./run.sh` still starts the game. With no xAI key the opponents are rule-based stand-ins, and with no 1Password sign-in the vault is kept in memory. The screen says so in both cases.

Check the 1Password side on your own account (creates five `allin-` vaults, moves a key and moves it back):

```bash
python3 -m server.vault check
```

Does the talking matter? Play the same nights twice, Ace silent and Ace talking, and count keys (needs a Grok key):

```bash
op run --environment <environmentID> -- python3 -m scripts.compare --nights 8 --hands 8
```

Every night played on screen is recorded in `runs/` and can be replayed from the title screen, which is the backup if the network drops on stage.

Tests (no network needed):

```bash
python3 -m unittest discover -s tests
```

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `XAI_API_KEY` | none | Grok key, or an `op://vault/item/field` reference. An xAI API key (`xai-...`) goes to xAI's API. A Grok Build key that runs agents (`grok_...`) makes each character a Grok Build agent instead (needs `pip install cursor-sdk`) |
| `XAI_MODEL` | `grok-4.3` | model for the three opponents |
| `XAI_HELPER_MODEL` | `grok-4.7` | model for Ace |
| `AGENT_MODEL` | a Grok model if listed | model for Grok Build agents |
| `ALLIN_VAULT` | `auto` | `memory` forces the stand-in vault |
| `ALLIN_SEAL_CARDS` | `1` | `0` keeps keys in 1Password but not cards (fewer calls) |
| `TABLE_USERNAME`, `TABLE_PASSWORD` | none | set both and the table asks for a sign-in at `/login` |

## Also in this repo

`santa-elf/` is the starter project from the hackathon doc: a shopping elf that reads every secret from a 1Password Environment.

## Credits

3D with [three.js](https://threejs.org) (MIT). All models, textures and sounds are made in code. The music-box tune is "God Rest Ye Merry, Gentlemen" (traditional).
