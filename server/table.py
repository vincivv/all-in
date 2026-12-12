"""Texas Hold'em for two to four seats, with side pots. The referee: plain code, no AI.

The table never decides for a player. It asks `io.act(seat, view)` and applies what comes
back, after checking it against the rules.
"""
from dataclasses import dataclass, field

from .cards import best_rank, describe


@dataclass
class Seat:
    id: str
    name: str
    stack: int
    hole: list = field(default_factory=list)
    bet: int = 0          # coins put in during this betting round
    total: int = 0        # coins put in during this hand
    folded: bool = False
    all_in: bool = False
    out: bool = False     # out of the night


def side_pots(seats):
    """Split what everyone put in into pots: [{'amount', 'eligible': [seat ids]}]."""
    pots, previous = [], 0
    for level in sorted({seat.total for seat in seats if seat.total > 0}):
        amount = sum(min(seat.total, level) - min(seat.total, previous) for seat in seats)
        eligible = [seat.id for seat in seats if not seat.folded and seat.total >= level]
        previous = level
        if amount <= 0:
            continue
        if not eligible or (pots and pots[-1]["eligible"] == eligible):
            if pots:
                pots[-1]["amount"] += amount
                continue
            eligible = [seat.id for seat in seats if not seat.folded]
        pots.append({"amount": amount, "eligible": eligible})
    return pots


class Hand:
    def __init__(self, seats, button, blinds, deck, io, number=1):
        self.seats = [seat for seat in seats if not seat.out]
        self.button = button
        self.small, self.big = blinds
        self.deck = deck
        self.io = io
        self.number = number
        self.board = []
        self.board_all = []
        self.street = "preflop"
        self.revealed = False
        self.log = []                 # what happened, in words, for prompts and the screen
        self.by_id = {seat.id: seat for seat in self.seats}

    # -- helpers -----------------------------------------------------------------
    def _after(self, seat_id):
        """Seats clockwise, starting with the one after `seat_id` and ending with it."""
        index = [seat.id for seat in self.seats].index(seat_id)
        return self.seats[index + 1:] + self.seats[:index + 1]

    def _from(self, seat):
        index = self.seats.index(seat)
        return self.seats[index:] + self.seats[:index]

    @staticmethod
    def _can_act(seat):
        return not seat.folded and not seat.all_in

    def _in_hand(self):
        return [seat for seat in self.seats if not seat.folded]

    def pot(self):
        return sum(seat.total for seat in self.seats)

    def _pay(self, seat, amount):
        amount = max(0, min(int(amount), seat.stack))
        seat.stack -= amount
        seat.bet += amount
        seat.total += amount
        if seat.stack == 0:
            seat.all_in = True
        return amount

    def public(self):
        return {
            "pot": self.pot(), "board": list(self.board), "street": self.street,
            "stacks": {seat.id: seat.stack for seat in self.seats},
            "bets": {seat.id: seat.bet for seat in self.seats},
            "folded": [seat.id for seat in self.seats if seat.folded],
            "all_in": [seat.id for seat in self.seats if seat.all_in],
        }

    # -- the hand ----------------------------------------------------------------
    async def run(self):
        io, count = self.io, len(self.seats)
        for seat in self.seats:
            seat.hole, seat.bet, seat.total, seat.folded, seat.all_in = [], 0, 0, False, False
        order = self._after(self.button)
        small_seat, big_seat = (order[1], order[0]) if count == 2 else (order[0], order[1])
        await io.emit("hand_start", number=self.number, button=self.button, small=small_seat.id,
                      big=big_seat.id, blinds=[self.small, self.big], **self.public())
        for seat, amount, kind in ((small_seat, self.small, "small blind"), (big_seat, self.big, "big blind")):
            paid = self._pay(seat, amount)
            self.log.append(f"{seat.name} posted the {kind} ({paid})")
            await io.emit("blind", seat=seat.id, amount=paid, label=kind, **self.public())
        for index, seat in enumerate(order):
            seat.hole = [self.deck[index], self.deck[index + count]]
        self.board_all = self.deck[2 * count:2 * count + 5]
        await io.deal(self)

        first = small_seat if count == 2 else order[2 % count]
        await self._betting(first)
        for street, shown in (("flop", 3), ("turn", 4), ("river", 5)):
            if len(self._in_hand()) < 2:
                break
            closed = sum(self._can_act(seat) for seat in self.seats) < 2
            if closed and not self.revealed:
                self.revealed = True
                await io.emit("reveal", holes={seat.id: seat.hole for seat in self._in_hand()}, **self.public())
            self.street, self.board = street, self.board_all[:shown]
            self.log.append(f"The {street}: {' '.join(self.board[-(3 if street == 'flop' else 1):])}")
            await io.emit("street", name=street, **self.public())
            if not closed:
                await self._betting(order[0])
        return await self._finish()

    async def _betting(self, first):
        current = max(seat.bet for seat in self.seats)
        min_raise = self.big
        pending = [seat for seat in self._from(first) if self._can_act(seat)]
        while pending:
            seat = pending.pop(0)
            if not self._can_act(seat):
                continue
            if len(self._in_hand()) < 2:
                break
            others = [other for other in self.seats if other is not seat and self._can_act(other)]
            to_call = current - seat.bet
            if to_call <= 0 and not others:
                break
            max_to = seat.bet + seat.stack
            min_to = current + min_raise
            options = ["check"] if to_call <= 0 else ["fold", "call"]
            if others and seat.stack > to_call:
                if max_to > min_to:
                    options.append("raise")
                options.append("allin")
            view = {
                "seat": seat.id, "options": options, "to_call": max(0, min(to_call, seat.stack)),
                "min_raise_to": min_to, "max_raise_to": max_to, "current_bet": current,
                "stack": seat.stack, "in_hand": [other.id for other in self._in_hand()],
                **self.public(),
            }
            action, amount = await self.io.act(seat, view)
            if action not in options:
                if action in ("allin", "raise") and "allin" in options:
                    action = "allin"
                elif action in ("allin", "raise", "call") and "call" in options:
                    action = "call"       # calling already takes every coin, or raising is closed
                else:
                    action = "check" if "check" in options else "fold"
            target = 0
            if action == "raise":
                target = max(min_to, min(int(amount or 0), max_to))
                if target >= max_to:
                    action = "allin"
            paid = 0
            if action == "fold":
                seat.folded = True
                self.log.append(f"{seat.name} folded")
            elif action == "check":
                self.log.append(f"{seat.name} checked")
            elif action == "call":
                paid = self._pay(seat, to_call)
                self.log.append(f"{seat.name} called {paid}" + (" and is all in" if seat.all_in else ""))
            else:
                target = max_to if action == "allin" else target
                paid = self._pay(seat, target - seat.bet)
                if action == "allin":
                    self.log.append(f"{seat.name} went ALL IN for {seat.bet}")
                else:
                    self.log.append(f"{seat.name} raised to {target}")
                if target > current:
                    if target - current >= min_raise:
                        min_raise = target - current
                    current = target
                    pending = [other for other in self._after(seat.id) if other is not seat and self._can_act(other)]
            await self.io.emit("action", seat=seat.id, action=action, paid=paid, **self.public())
        for seat in self.seats:
            seat.bet = 0
        await self.io.emit("collect", **self.public())

    async def _finish(self):
        io = self.io
        in_hand = self._in_hand()
        won = {seat.id: 0 for seat in self.seats}
        pots = side_pots(self.seats)
        shown, hands = {}, {}
        if len(in_hand) == 1:
            winner = in_hand[0]
            won[winner.id] = self.pot()
            for pot in pots:
                pot["winners"] = [winner.id]
            self.log.append(f"{winner.name} took the pot ({self.pot()}) without showing")
        else:
            ranks = {seat.id: best_rank(seat.hole + self.board_all) for seat in in_hand}
            shown = {seat.id: seat.hole for seat in in_hand}
            hands = {seat_id: describe(rank) for seat_id, rank in ranks.items()}
            turn_order = [seat.id for seat in self._after(self.button)]
            for pot in pots:
                best = max(ranks[seat_id] for seat_id in pot["eligible"])
                winners = [seat_id for seat_id in turn_order if seat_id in pot["eligible"] and ranks[seat_id] == best]
                pot["winners"] = winners
                share, extra = divmod(pot["amount"], len(winners))
                for position, seat_id in enumerate(winners):
                    won[seat_id] += share + (1 if position < extra else 0)
            for seat in in_hand:
                self.log.append(f"{seat.name} showed {' '.join(seat.hole)}: {hands[seat.id]}")
            names = ", ".join(self.by_id[seat_id].name for seat_id in pots[0]["winners"])
            self.log.append(f"{names} won the pot")
        for seat in self.seats:
            seat.stack += won[seat.id]
        net = {seat.id: won[seat.id] - seat.total for seat in self.seats}
        busted = []
        for seat in self.seats:
            if seat.stack == 0:
                mine = [pot for pot in pots if seat.id in pot["eligible"]]
                taker = (mine[-1] if mine else pots[-1])["winners"][0]
                busted.append({"seat": seat.id, "taker": taker})
        result = {
            "won": won, "net": net, "pots": pots, "shown": shown, "hands": hands,
            "board": list(self.board_all if shown else self.board), "busted": busted,
            "uncontested": len(in_hand) == 1,
            "stacks": {seat.id: seat.stack for seat in self.seats},
        }
        await io.emit("showdown", **result)
        return result
