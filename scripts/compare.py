"""Does talking change anything? Play the same nights twice and count keys.

Every pair of nights has the same cards and the same odds tool. In one, Ace plays in
silence. In the other he talks. The difference in keys brought home is what the talk adds.
Needs XAI_API_KEY (stand-in brains would only measure the stand-in).

    op run --environment <environmentID> -- python3 -m scripts.compare --nights 8 --hands 8
"""
import argparse
import asyncio
import json
import os
import time

from server.brain import Brain
from server.game import Night
from server.vault import MemoryVault


async def play(brain, seed, hands, mute, briefing):
    async def nowhere(event):
        pass
    night = Night(nowhere, brain, MemoryVault(), mode="helper", hands=hands, seed=seed,
                  briefing=briefing, ask_all_in=False, pace=0, mute=mute)
    await night.run()
    home = night.vault.holders()["hero"]
    return {"seed": seed, "mute": mute, "keys": len(home), "home": home, "hands": night.number,
            "lines": night.stats["lines"]["hero"], "peak_tilt": night.stats["peak_tilt"],
            "gifts": sum(1 for move in night.stats["key_moves"] if move.get("gift"))}


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--nights", type=int, default=6)
    parser.add_argument("--hands", type=int, default=8)
    parser.add_argument("--seed", default="xmas")
    parser.add_argument("--briefing", default="Win back as many keys as you can. The sleigh key matters most.")
    parser.add_argument("--allow-stand-in", action="store_true")
    args = parser.parse_args()

    brain = Brain()
    await brain.start()
    print(brain.status)
    if not brain.live and not args.allow_stand_in:
        print("No Grok connection, so there is nothing real to compare. Set XAI_API_KEY (or pass --allow-stand-in to test the script).")
        return
    started = time.time()
    seeds = [f"{args.seed}-{index}" for index in range(args.nights)]
    jobs = [play(brain, seed, args.hands, mute, args.briefing) for seed in seeds for mute in (True, False)]
    results = await asyncio.gather(*jobs)
    silent = [result for result in results if result["mute"]]
    talking = [result for result in results if not result["mute"]]
    print(f"\n{'cards':12} {'silent':>7} {'talking':>8}   lines  gifts")
    for quiet, loud in zip(silent, talking):
        print(f"{quiet['seed']:12} {quiet['keys']:>7} {loud['keys']:>8}   {loud['lines']:>5}  {loud['gifts']:>5}")
    mean = lambda rows: sum(row["keys"] for row in rows) / len(rows)
    print(f"\nAverage keys home at dawn over {args.nights} nights of {args.hands} hands:")
    print(f"  Ace silent:  {mean(silent):.2f}")
    print(f"  Ace talking: {mean(talking):.2f}")
    print(f"  {len(results)} nights, {brain.calls} Grok calls, {brain.stand_ins} stand-in moves, {time.time() - started:.0f}s")
    print("  With this few nights the difference can be luck. Run more nights before quoting it.")
    os.makedirs("runs", exist_ok=True)
    with open("runs/compare.json", "w") as file:
        json.dump({"args": vars(args), "brain": brain.info(), "results": results}, file, indent=1)


if __name__ == "__main__":
    asyncio.run(main())
