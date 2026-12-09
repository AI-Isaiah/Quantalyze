"""Phase 274 BINANCEINCOME: the one Binance ``/fapi/v1/income`` window walk.

Realized P&L (``REALIZED_PNL`` and ``COMMISSION``) and funding (``FUNDING_FEE``) both read
Binance's income history. This module is the one place that decides how far back that read
reaches, where it starts, and how it pages, so the two reads start on the same UTC day by
construction and neither can return a short read silently.

DOCUMENTED venue rules (developers.binance.com, USD-M Futures "Get Income History"):
  - ``startTime`` and ``endTime`` are both inclusive.
  - ``limit`` defaults to 100 with a maximum of 1000.
  - A request with neither bound returns the last 7 days only.
  - Income history covers the last three months.
  - ``tranId`` is unique within one ``incomeType``.
UNMEASURED (no Binance key exists to measure them; none may be entered):
  - the order the venue returns rows in;
  - what the venue does with a ``startTime`` older than three months;
  - any per-request span limit between ``startTime`` and ``endTime``.

The walk depends on none of the unmeasured rules. Every request carries ``incomeType``,
``startTime``, ``endTime`` and ``limit``. A window is complete only when its reply holds fewer
raw rows than ``limit``, counted before any filtering. A full reply says nothing about which end
the venue dropped, so the window is split in two at the midpoint and each half is read again;
the walk never asks which end of a page was kept. A full window one millisecond wide cannot be
split, so it raises. A walk that spends its per-window request cap raises too. Neither returns
a short read.

The two stop exceptions carry ``completed_rows``: the rows of the contiguous oldest prefix of
WHOLE completed windows, deduplicated and sorted by time. The walk is window-major across
income types (window 1 for every type, then window 2, ...), so a window joins the prefix only
when every income type of that window finished (parity with the OKX daily-P&L read, VREAD-07).

PROOF-01 NEUTER (each recorded verbatim in the 274-01 SUMMARY, restored from a byte backup of
this file with ``cp`` and checked with ``cmp``):
  N4  replace the midpoint split with a re-request from the largest ``time`` of the full reply
      to the window end: ``test_order_does_not_change_the_rows`` (descending and shuffled) goes RED.
  N5  on a full one-millisecond window return the reply's rows instead of raising:
      ``test_a_full_one_millisecond_window_raises_the_ceiling_with_the_prefix`` goes RED.
  N6  return the rows without the dedupe pass: ``test_a_repeated_row_is_kept_once`` goes RED.
  N7  in ``binance_income_walk_start_ms`` keep any ``since_ms`` (drop the older-than-reach branch):
      ``test_a_since_older_than_the_reach_is_clamped`` goes RED.
  N14 delete the deadline check: ``test_the_deadline_stops_window_major_with_whole_windows_only``
      goes RED.
  N15 delete the request-cap check: ``test_a_spent_request_cap_raises_the_ceiling_with_the_prefix``
      goes RED.
  N24 treat a non-list reply as an empty list: ``test_a_reply_that_is_not_a_list_of_dicts_raises``
      goes RED.

Allowed imports: the standard library and ``services.exchange_pagination`` only. The module must
not import ``services.exchange``, ``services.funding_fetch`` or ``services.nav_twr``:
``services/nav_twr.py`` imports the reach constant from here.
"""
from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from typing import Any, Final, Literal

from services.exchange_pagination import PaginationCeilingExceeded

_DAY_MS: Final[int] = 86_400_000

# Module constants, deliberately not Final: read at call time so a test can lower them by
# monkeypatch (the OKX_BILLS_PAGE_CAP precedent).

#: 85 days = 4 days under the shortest three calendar months (89 days: February, March and
#: April of a common year, 28 + 31 + 30). The venue's exact reach rule is UNMEASURED, so the
#: margin is an assumption. This is its own constant for a different endpoint
#: (``/fapi/v1/income``, not the fills endpoint's BINANCE_FILLS_REACH_DAYS), and OKX's 93 is
#: deliberately not reused: it is wider than Binance's three months.
BINANCE_INCOME_REACH_DAYS: int = 85
#: One window is 7 days, the span the venue's default read uses.
BINANCE_INCOME_WINDOW_DAYS: int = 7
#: The venue's documented maximum page size.
BINANCE_INCOME_LIMIT: int = 1000
#: Requests per (window, income type), not per walk. Exhaustion is a permanent refusal in the
#: derive, so the cap must not refuse an ordinary account: 200 requests cover roughly 50,000
#: rows of one income type in one 7-day window. A single budget for the whole walk would refuse
#: an account with about 600 fills a day. The caller's deadline still bounds the whole walk.
BINANCE_INCOME_WINDOW_REQUEST_CAP: int = 200
#: The share of a page (percent) the next chunk is sized to hold, from the last completed chunk's
#: row density. Under 100 so ordinary density noise does not turn into a full reply (a bisection
#: costs two more requests); close to it so a chunk is mostly page, not air.
BINANCE_INCOME_TARGET_FILL_PCT: int = 90


class BinanceIncomeCeilingExceeded(PaginationCeilingExceeded):
    """The walk could not read a window completely, so it raises instead of returning less.

    ``reason`` is closed: ``one_ms_window_full`` (a one-millisecond window still returns a full
    page, so it cannot be split) or ``window_request_cap`` (a (window, income type) spent its
    request cap). ``completed_rows`` is the contiguous oldest prefix of whole completed windows.

    The text is static per reason, with no digit and no venue text.
    """

    _TEXTS: Final[dict[str, str]] = {
        "one_ms_window_full": "Binance income window of one millisecond is still a full page",
        "window_request_cap": "Binance income window spent its request cap",
    }

    def __init__(
        self,
        reason: Literal["one_ms_window_full", "window_request_cap"],
        completed_rows: list[dict[str, Any]] | None = None,
    ) -> None:
        super().__init__(self._TEXTS[reason])
        self.reason: Literal["one_ms_window_full", "window_request_cap"] = reason
        self.completed_rows: list[dict[str, Any]] = completed_rows if completed_rows is not None else []


class BinanceIncomeDeadlineReached(RuntimeError):
    """The read deadline passed before a request. ``completed_rows`` is the same kind of prefix."""

    def __init__(self, completed_rows: list[dict[str, Any]] | None = None) -> None:
        super().__init__("Binance income read deadline reached")
        self.completed_rows: list[dict[str, Any]] = completed_rows if completed_rows is not None else []


class BinanceIncomeReplyMalformed(RuntimeError):
    """A reply that is not a list of dicts. Never read as an empty window. Static text."""

    def __init__(self) -> None:
        super().__init__("Binance income reply is not a list of rows")


def binance_income_walk_start_ms(now_ms: int, since_ms: int | None) -> int:
    """The walk's first instant: a UTC midnight, never later than ``now_ms``.

    ``since_ms`` None, or older than the reach, starts at the reach (``now_ms`` minus
    ``BINANCE_INCOME_REACH_DAYS``); a newer ``since_ms`` is kept. Either is aligned down to its
    UTC day, so realized P&L and funding start on the same day.
    """
    reach = now_ms - BINANCE_INCOME_REACH_DAYS * _DAY_MS
    start = reach if since_ms is None or since_ms < reach else since_ms
    start -= start % _DAY_MS
    return min(start, now_ms)


def _parse_time_ms(value: Any) -> int | None:
    """An int (not a bool) or an ASCII digit string is a millisecond instant; else None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isascii() and value.isdigit():
        return int(value)
    return None


def _dedupe_key(row: dict[str, Any]) -> tuple[str, ...]:
    """The whole row payload, so only byte-identical rows merge.

    Windows are disjoint and every kept row passes ``lo <= t <= hi``, so the only rows a walk can
    see twice are those whose ``time`` does not parse, which the venue serves in every window and
    which are identical each time. A narrower key (``tranId``) would silently collapse two real
    rows that share it but differ in symbol or income (SF-M3).
    """
    return tuple(sorted(f"{k!r}:{v!r}" for k, v in row.items()))


def _tidy(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Sorted by time (stable), rows whose time does not parse after the timed rows."""

    def key(row: dict[str, Any]) -> tuple[int, int]:
        t = _parse_time_ms(row.get("time"))
        return (1, 0) if t is None else (0, t)

    return sorted(rows, key=key)


async def _read_window_type(
    call: Callable[[dict[str, Any]], Awaitable[Any]],
    income_type: str,
    start: int,
    end: int,
    *,
    span: int,
    window_span: int,
    deadline: float,
    monotonic: Callable[[], float],
) -> tuple[list[dict[str, Any]], int]:
    """Every row of ``income_type`` in [start, end], bisecting any full reply.

    The window is read as consecutive chunks of ``span`` milliseconds. A full reply is split in
    two and each half read again, so the rows never depend on which end the venue dropped.
    Returns the rows and the span for the next read, sized from the observed row density of the
    last request that completed (fewer than ``limit`` rows): the width that would hold
    ``BINANCE_INCOME_TARGET_FILL_PCT`` percent of a page at that density, up to ``window_span``.
    Sizing by density, not by doubling and halving, keeps every chunk close to a page, so the
    request count grows smoothly with the load (WR-01-R). A chunk the window end clipped does not
    update the span: its width is the tail, not the account's rhythm.
    """
    limit = BINANCE_INCOME_LIMIT
    cap = BINANCE_INCOME_WINDOW_REQUEST_CAP
    requests = 0
    out: list[dict[str, Any]] = []
    cursor = start
    while cursor <= end:
        chunk_end = min(cursor + span - 1, end)
        clipped = chunk_end - cursor + 1 < span
        stack: list[tuple[int, int]] = [(cursor, chunk_end)]
        while stack:
            lo, hi = stack.pop()
            if monotonic() >= deadline:
                raise BinanceIncomeDeadlineReached()
            if requests >= cap:
                raise BinanceIncomeCeilingExceeded("window_request_cap")
            requests += 1
            reply = await call(
                {"incomeType": income_type, "startTime": lo, "endTime": hi, "limit": limit}
            )
            if not isinstance(reply, list) or any(not isinstance(r, dict) for r in reply):
                raise BinanceIncomeReplyMalformed()
            if len(reply) < limit:
                for row in reply:
                    t = _parse_time_ms(row.get("time"))
                    if t is None or lo <= t <= hi:
                        out.append(row)
                if not clipped:
                    # Density = rows / width; the next chunk targets a fixed share of a page.
                    # ``max(.., 1)`` reads an empty reply as one row, so the span widens to at
                    # most ``width * target`` and is clamped to the window.
                    span = max(
                        1,
                        min(
                            window_span,
                            (hi - lo + 1) * (limit * BINANCE_INCOME_TARGET_FILL_PCT // 100)
                            // max(len(reply), 1),
                        ),
                    )
                continue
            if lo == hi:
                raise BinanceIncomeCeilingExceeded("one_ms_window_full")
            mid = (lo + hi) // 2
            stack.append((mid + 1, hi))
            stack.append((lo, mid))
        cursor = chunk_end + 1
    return out, span


async def walk_binance_income(
    call: Callable[[dict[str, Any]], Awaitable[Any]],
    *,
    income_types: Sequence[str],
    start_ms: int,
    now_ms: int,
    deadline: float,
    monotonic: Callable[[], float],
) -> list[dict[str, Any]]:
    """Every income row of ``income_types`` from ``start_ms`` to ``now_ms``, or a named raise.

    Windows run oldest first, ``BINANCE_INCOME_WINDOW_DAYS`` wide; each window reads every income
    type before the next window starts, starting at the span the last completed request of the
    same income type had (WR-01). Byte-identical rows are kept once and rows are sorted
    by time. A failure raised by ``call`` propagates unchanged and is not logged here.
    """
    span = BINANCE_INCOME_WINDOW_DAYS * _DAY_MS
    joined: list[dict[str, Any]] = []
    seen: set[tuple[str, ...]] = set()
    window_start = start_ms
    read_spans: dict[str, int] = {}
    while window_start < now_ms:
        window_end = min(window_start + span - 1, now_ms)
        window_rows: list[dict[str, Any]] = []
        try:
            for income_type in income_types:
                rows, read_spans[income_type] = await _read_window_type(
                    call,
                    income_type,
                    window_start,
                    window_end,
                    span=read_spans.get(income_type, span),
                    window_span=span,
                    deadline=deadline,
                    monotonic=monotonic,
                )
                window_rows.extend(rows)
        except (BinanceIncomeCeilingExceeded, BinanceIncomeDeadlineReached) as exc:
            exc.completed_rows = _tidy(joined)
            raise
        for row in window_rows:
            key = _dedupe_key(row)
            if key not in seen:
                seen.add(key)
                joined.append(row)
        window_start += span
    return _tidy(joined)
