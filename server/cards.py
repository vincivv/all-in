"""Cards, seeded decks and hand ranking. Plain code: this is the referee, not a player.

Cards travel as two-character codes: rank 23456789TJQKA, suit s h d c ("Ks", "Th").
"""
import random

RANKS = "23456789TJQKA"
SUITS = "shdc"
DECK = [rank + suit for rank in RANKS for suit in SUITS]

_ONE = {2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight",
        9: "nine", 10: "ten", 11: "jack", 12: "queen", 13: "king", 14: "ace"}
_MANY = {2: "twos", 3: "threes", 4: "fours", 5: "fives", 6: "sixes", 7: "sevens", 8: "eights",
         9: "nines", 10: "tens", 11: "jacks", 12: "queens", 13: "kings", 14: "aces"}


def parse(code):
    return RANKS.index(code[0].upper()) + 2, SUITS.index(code[1].lower())


def shuffled(seed):
    """The same seed always gives the same deck order."""
    deck = DECK[:]
    random.Random(str(seed)).shuffle(deck)
    return deck


def _straight_high(present):
    if 14 in present:
        present = present | {1}
    for high in range(14, 4, -1):
        if all((high - step) in present for step in range(5)):
            return high
    return 0


def rank_tuples(cards):
    """Best five-card hand from 5 to 7 (rank, suit) tuples, as a tuple that compares correctly."""
    ranks = sorted((card[0] for card in cards), reverse=True)
    suited = [[], [], [], []]
    for rank, suit in cards:
        suited[suit].append(rank)
    flush = next((sorted(group, reverse=True) for group in suited if len(group) >= 5), None)
    if flush:
        high = _straight_high(set(flush))
        if high:
            return (8, high)
    counts = {}
    for rank in ranks:
        counts[rank] = counts.get(rank, 0) + 1
    groups = sorted(counts.items(), key=lambda group: (group[1], group[0]), reverse=True)
    top, size = groups[0]
    if size == 4:
        return (7, top, max(rank for rank in ranks if rank != top))
    if size == 3:
        pair = next((rank for rank, count in groups[1:] if count >= 2), None)
        if pair:
            return (6, top, pair)
    if flush:
        return (5, *flush[:5])
    high = _straight_high(set(ranks))
    if high:
        return (4, high)
    if size == 3:
        return (3, top, *[rank for rank in ranks if rank != top][:2])
    if size == 2:
        second, second_size = groups[1]
        if second_size == 2:
            kicker = max(rank for rank in ranks if rank not in (top, second))
            return (2, top, second, kicker)
        return (1, top, *[rank for rank in ranks if rank != top][:3])
    return (0, *ranks[:5])


def best_rank(codes):
    return rank_tuples([parse(code) for code in codes])


def describe(rank):
    """A rank tuple in words: 'a pair of kings'."""
    kind = rank[0]
    if kind == 8:
        return "a royal flush" if rank[1] == 14 else f"a straight flush to the {_ONE[rank[1]]}"
    if kind == 7:
        return f"four {_MANY[rank[1]]}"
    if kind == 6:
        return f"a full house, {_MANY[rank[1]]} over {_MANY[rank[2]]}"
    if kind == 5:
        return f"a flush, {_ONE[rank[1]]} high"
    if kind == 4:
        return f"a straight to the {_ONE[rank[1]]}"
    if kind == 3:
        return f"three {_MANY[rank[1]]}"
    if kind == 2:
        return f"two pair, {_MANY[rank[1]]} and {_MANY[rank[2]]}"
    if kind == 1:
        return f"a pair of {_MANY[rank[1]]}"
    return f"{_ONE[rank[1]]} high"


def describe_hand(hole, board):
    """What a player holds right now, in words, for people and for models."""
    if len(board) >= 3:
        return describe(best_rank(list(hole) + list(board)))
    (rank_a, suit_a), (rank_b, suit_b) = sorted((parse(code) for code in hole), reverse=True)
    if rank_a == rank_b:
        return f"pocket {_MANY[rank_a]}"
    return f"{_ONE[rank_a]}-{_ONE[rank_b]} {'suited' if suit_a == suit_b else 'offsuit'}"
