"""A fake of Binance ``GET /fapi/v1/income`` that answers like the venue.

A helper module, never collected as tests (no ``test_`` functions). Phase 274 BINANCEINCOME
plan 01. WHY it exists: a mock that returned every row for any request would go GREEN on a
walker that sends no ``startTime`` and reads one page. ``BinanceIncomeVenue`` honours the
window and the limit the way the venue documents them, so a walk that forgets a bound, or
reads a full page as a complete window, is visible.

``BinanceIncomeVenue`` models the VENUE, never the caller's convenience. It is an async
callable taking the request params dict (the shape of ccxt's implicit
``fapiPrivateGetIncome``), so the walker is driven by it directly.

DOCUMENTED venue rules (developers.binance.com, USD-M Futures "Get Income History"):
  - ``startTime`` and ``endTime`` are inclusive;
  - ``limit`` defaults to 100, maximum 1000;
  - neither bound sent: the last 7 days;
  - income history covers the last three months.
UNMEASURED (no Binance key exists; each is an assumption the fake makes, and a switch):
  - result order: ``order`` is ``"ascending"`` (default), ``"descending"`` or ``"shuffled"``
    (one ``random.Random(seed)`` held by the instance, so the sequence is deterministic). The
    walk assumes NO single order; the order-independence arms run all three. The fake
    truncates to ``limit`` AFTER ordering, so a different order drops a different end;
  - what the venue does with a ``startTime`` older than ``reach_days``: ``out_of_reach``
    ``"raise"`` (a ``ccxt.BadRequest``) or ``"empty"``; off unless ``reach_days`` is set;
  - how ``time`` is typed: ``time_as`` ``"int"`` (default) or ``"str"``;
  - a request with only one bound: the other bound is open.
``effect`` makes the ``effect_on_call``-th and every later call raise that exception.
Every row is a copy, so a caller mutating a reply never changes the venue.
"""
from __future__ import annotations

import random
from collections.abc import Iterable
from typing import Any

import ccxt

from tests._binance_fills import DAY_MS, NOW_MS

__all__ = ["BinanceIncomeVenue", "income_row"]

_VENUE_MAX_LIMIT = 1000


def _at(row: dict[str, Any]) -> int | None:
    """The row's instant; None for a ``time`` that is not an int or digit string (a malformed
    row the venue is modelled as serving in every window)."""
    t = row.get("time")
    if isinstance(t, int) and not isinstance(t, bool):
        return t
    if isinstance(t, str) and t.isdigit():
        return int(t)
    return None


def _in_window(row: dict[str, Any], start: int | None, end: int | None) -> bool:
    t = _at(row)
    if t is None:
        return True
    return (start is None or t >= start) and (end is None or t <= end)


def income_row(
    income_type: str,
    income: str,
    symbol: str,
    time_ms: int,
    tran_id: str | int | None,
    *,
    asset: str = "USDT",
    trade_id: str = "",
) -> dict[str, Any]:
    """One income row in the venue's own field names. A ``tran_id`` of None leaves the key out."""
    row: dict[str, Any] = {
        "symbol": symbol,
        "incomeType": income_type,
        "income": income,
        "asset": asset,
        "info": "",
        "time": time_ms,
        "tradeId": trade_id,
    }
    if tran_id is not None:
        row["tranId"] = tran_id
    return row


class BinanceIncomeVenue:
    """``GET /fapi/v1/income`` over a fixed list of rows. See the module docstring."""

    def __init__(
        self,
        rows: Iterable[dict[str, Any]],
        *,
        order: str = "ascending",
        seed: int = 0,
        time_as: str = "int",
        effect: BaseException | None = None,
        effect_on_call: int = 1,
        now_ms: int = NOW_MS,
        reach_days: int | None = None,
        out_of_reach: str = "raise",
    ) -> None:
        assert order in ("ascending", "descending", "shuffled"), order
        assert time_as in ("int", "str"), time_as
        assert out_of_reach in ("raise", "empty"), out_of_reach
        self.rows: list[dict[str, Any]] = [dict(r) for r in rows]
        self.calls: list[dict[str, Any]] = []
        self._order = order
        self._rng = random.Random(seed)
        self._time_as = time_as
        self._effect = effect
        self._effect_on_call = effect_on_call
        self._now_ms = now_ms
        self._reach_days = reach_days
        self._out_of_reach = out_of_reach

    async def __call__(self, params: dict[str, Any]) -> list[dict[str, Any]]:
        self.calls.append(dict(params))
        if self._effect is not None and len(self.calls) >= self._effect_on_call:
            raise self._effect
        start = params.get("startTime")
        end = params.get("endTime")
        if start is None and end is None:
            start, end = self._now_ms - 7 * DAY_MS, self._now_ms
        if (
            self._reach_days is not None
            and start is not None
            and start < self._now_ms - self._reach_days * DAY_MS
        ):
            if self._out_of_reach == "raise":
                raise ccxt.BadRequest("binance startTime is older than the income history reach")
            return []
        served = [
            r
            for r in self.rows
            if ("incomeType" not in params or r.get("incomeType") == params["incomeType"])
            and _in_window(r, start, end)
        ]
        served.sort(key=lambda r: (_at(r) is None, _at(r) or 0))
        if self._order == "descending":
            served.reverse()
        elif self._order == "shuffled":
            self._rng.shuffle(served)
        limit = min(int(params.get("limit", 100)), _VENUE_MAX_LIMIT)
        out: list[dict[str, Any]] = []
        for r in served[:limit]:
            c = dict(r)
            if self._time_as == "str" and _at(c) is not None:
                c["time"] = str(c["time"])
            out.append(c)
        return out
