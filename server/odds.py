"""The odds tool. Plain code, no AI.

It deals the cards nobody has seen, many times, and counts how often a hand wins.
The same question always gets the same answer, because the random draws are
seeded from the cards in the question.
"""
import itertools
import random

from .cards import DECK, parse, rank_tuples


def win_chance(hole, board, opponents=1, sims=1200, seed=None):
    """Chance this hand wins at showdown against `opponents` unknown hands.

    This is what a player at the table can know: their own two cards and the board.
    A tie counts as a share of a win.
    """
    hole_t = [parse(code) for code in hole]
    board_t = [parse(code) for code in board]
    known = set(hole) | set(board)
    rest = [parse(code) for code in DECK if code not in known]
    to_come = 5 - len(board_t)
    need = 2 * opponents + to_come
    rng = random.Random(repr((sorted(hole), list(board), opponents, sims)) if seed is None else str(seed))
    total = 0.0
    for _ in range(sims):
        draw = rng.sample(rest, need)
        full = board_t + draw[2 * opponents:]
        mine = rank_tuples(hole_t + full)
        best_other, ties = None, 0
        for index in range(opponents):
            theirs = rank_tuples(draw[2 * index:2 * index + 2] + full)
            if best_other is None or theirs > best_other:
                best_other = theirs
        if mine > best_other:
            total += 1.0
        elif mine == best_other:
            for index in range(opponents):
                if rank_tuples(draw[2 * index:2 * index + 2] + full) == mine:
                    ties += 1
            total += 1.0 / (ties + 1)
    return total / sims


def showdown_equity(holes, board, sims=1500, seed=None):
    """Each player's share of the pot when every hand is face up: {seat: chance}.

    Exact once the flop is out (every possible finish is counted); sampled before it.
    """
    seats = list(holes)
    hole_t = {seat: [parse(code) for code in holes[seat]] for seat in seats}
    board_t = [parse(code) for code in board]
    known = set(board)
    for seat in seats:
        known |= set(holes[seat])
    rest = [parse(code) for code in DECK if code not in known]
    to_come = 5 - len(board_t)
    if to_come == 0:
        runs = [()]
    elif to_come <= 2:
        runs = list(itertools.combinations(rest, to_come))
    else:
        rng = random.Random(repr((sorted(holes.items()), list(board), sims)) if seed is None else str(seed))
        runs = [rng.sample(rest, to_come) for _ in range(sims)]
    share = {seat: 0.0 for seat in seats}
    for run in runs:
        full = board_t + list(run)
        ranks = {seat: rank_tuples(hole_t[seat] + full) for seat in seats}
        best = max(ranks.values())
        winners = [seat for seat in seats if ranks[seat] == best]
        for seat in winners:
            share[seat] += 1.0 / len(winners)
    return {seat: share[seat] / len(runs) for seat in seats}


def call_price(to_call, pot):
    """Share of the final pot you pay to call. A call pays when your win chance is higher."""
    return to_call / (pot + to_call) if to_call > 0 else 0.0
