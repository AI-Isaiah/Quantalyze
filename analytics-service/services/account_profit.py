"""What an account earned in dollars, day by day (Phase 308, founder 2026-12-30: the profit in dollars
beside the total return).

Deribit and MT5 rows state it as their writer basis (``composed_day_pnl`` / ``composed_flows``). An OKX row
cannot use those two names: the compose rolls a key on them and would move existing figures. So its
record sits apart, as ``key_inputs.account_profit``, in the same two lists, and no compose reads it.

The profit of a day is the level at its end, less the level at the end of the day before, less what was
paid in (or plus what was taken out). The price change of coins held in the account counts (founder
2026-12-30), as it does in the return beside it. The levels are the ones the book itself uses: the stored
marks from the first one on, and before it the first mark rolled back through the stored returns and
flows. So opening + every flow + every profit = closing.

OKX serves three months of bills. Before the first mark the record therefore starts on the first day a
derive read whole, never earlier and never estimated (``since``), and each later derive keeps the days
that have aged out.
"""
from __future__ import annotations

import math
from collections.abc import Collection, Mapping, Sequence
from datetime import date, timedelta
from typing import Any

import pandas as pd

from services.allocator_equity_compose import hole_segment_ends
from services.allocator_equity_derive import read_writer_basis, writer_basis_payload

# Two nights may read a level this far apart (rounding); it goes into the first day read again.
_JOIN_TOLERANCE_USD = 1.0
_JOIN_TOLERANCE_SHARE = 0.001


def _day_before(day: str) -> str:
    return (date.fromisoformat(day) - timedelta(days=1)).isoformat()


def _day_after(day: str) -> str:
    return (date.fromisoformat(day) + timedelta(days=1)).isoformat()


def _amounts(values: Mapping[str, float]) -> pd.Series:
    return pd.Series(
        [values[d] for d in sorted(values)], index=pd.DatetimeIndex(sorted(values)), dtype="float64"
    )


def _record(
    since: str, opening: float, closing_day: str, pnl: Mapping[str, float], flows: Mapping[str, float]
) -> dict[str, Any]:
    return {
        "since": since,
        "opening_usd": opening,
        "closing_day": closing_day,
        "closing_usd": math.fsum([opening, *pnl.values(), *flows.values()]),
        **writer_basis_payload(_amounts(pnl), _amounts(flows)),
    }


def account_profit(
    returns: pd.Series,
    flows: Sequence[Mapping[str, Any]],
    *,
    terminal: tuple[str, float],
    dropped_day_pnl: Sequence[Mapping[str, Any]],
    unpriced_days: Collection[str],
    segment_terminals: Sequence[Mapping[str, Any]],
    marked_levels: Mapping[str, float],
    from_day: str,
) -> dict[str, Any] | None:
    """The record from this derive's own series; ``None`` when it has no day to state.

    ``flows`` are the key_inputs fields ``flows`` and ``held_out_flows`` together (one after
    ``terminal`` is ignored); ``dropped_day_pnl``, ``unpriced_days`` and ``segment_terminals`` are
    theirs; ``marked_levels`` is the level on every marked day. Read backward from ``terminal`` (the
    last day and its level). A marked day earned its level less the mark before it, less the flows
    since: a return is not needed, so a day without one (an account emptied and refilled) or of -100%
    counts.
    From the first mark back, the levels are rolled through the returns to ``from_day``, the first day the
    venue serves whole. That stops, and starts the day after, where the level before cannot be known: a
    day without a return, a return of -100%, a stretch without a price whose level is not stored, or a
    level below zero. What was earned across days without a level is booked on the first day after."""
    closing_day, level = terminal
    r = {ts.date().isoformat(): float(v) for ts, v in returns.items()}
    dropped = {str(x["utc_day_iso"]): float(x["pnl_usd"]) for x in dropped_day_pnl}
    unread = {d for d, v in r.items() if not math.isfinite(v) and d not in dropped}
    r = {d: v for d, v in r.items() if math.isfinite(v)}
    flow_by_day: dict[str, float] = {}
    for f in flows:
        day = str(f["utc_day_iso"])
        flow_by_day[day] = flow_by_day.get(day, 0.0) + float(f["usd_signed"])
    marks = sorted(d for d in marked_levels if d <= closing_day)
    pnl: dict[str, float] = {}
    since = closing_day
    for before, day in reversed(list(zip(marks, marks[1:]))):
        paid = math.fsum(a for d, a in flow_by_day.items() if before < d <= day)
        pnl[day] = marked_levels[day] - marked_levels[before] - paid
        level, since = marked_levels[before], _day_after(before)
    last = marks[0] if marks else closing_day
    if marks and marks[0] not in r and marks[0] not in dropped:
        unread.add(marks[0])
    days = sorted(d for d in {*r, *dropped, *flow_by_day, *marks[:1]} if from_day <= d <= last)
    if not marks and closing_day not in days:
        return None
    hole_ends = set(hole_segment_ends(days, {*unpriced_days, *unread}))
    stated = {str(x["utc_day_iso"]): float(x["level_usd"]) for x in segment_terminals}
    for day in reversed(days):
        if day in unread:
            break
        if day in hole_ends:
            if day not in stated:
                break
            pnl[min(pnl)] += level - stated[day]
            level = stated[day]
        growth = 1.0 + r.get(day, 0.0)
        flow = flow_by_day.get(day, 0.0)
        opening = (level - flow - dropped.get(day, 0.0)) / growth if growth > 0.0 else -math.inf
        if opening < -_JOIN_TOLERANCE_USD:
            break
        pnl[day] = level - opening - flow
        level, since = opening, day
    if not pnl:
        return None
    return _record(
        since, level, closing_day, pnl,
        {d: a for d, a in flow_by_day.items() if since <= d <= closing_day},
    )


def join_account_profit(stored: Any, new: dict[str, Any] | None) -> tuple[Any, str | None]:
    """``(record, refusal)``: ``new`` with the stored days before it. The stored record is kept as it is,
    with the reason, when the two do not meet; it is never replaced by a shorter one in silence."""
    if new is None:
        return stored, "not_computed"
    if stored is None:
        return new, None
    try:
        basis = read_writer_basis(stored)
        since, last = str(stored["since"]), str(stored["closing_day"])
        opening = float(stored["opening_usd"])
        if basis is None or not math.isfinite(opening):
            raise ValueError("account profit: incomplete record")
    except (AttributeError, KeyError, TypeError, ValueError):
        return stored, "stored_record_unreadable"
    first = str(new["since"])
    if since >= first:
        return new, None
    if last < _day_before(first):
        return stored, "days_missing_between"
    flows, pnl = ({d: a for d, a in part.items() if d < first} for part in basis)
    level = math.fsum([opening, *flows.values(), *pnl.values()])
    step = float(new["opening_usd"]) - level
    if abs(step) > max(_JOIN_TOLERANCE_USD, _JOIN_TOLERANCE_SHARE * abs(level)):
        return stored, "stored_level_moved"
    new_basis = read_writer_basis(new)
    assert new_basis is not None  # ``account_profit`` always writes both lists
    pnl.update(new_basis[1])
    pnl[first] = pnl.get(first, 0.0) + step
    return _record(since, opening, str(new["closing_day"]), pnl, {**flows, **new_basis[0]}), None


__all__ = ["account_profit", "join_account_profit"]
