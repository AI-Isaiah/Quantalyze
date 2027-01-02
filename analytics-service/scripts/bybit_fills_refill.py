"""Read one fixed window of a Bybit strategy's trades again and insert the ones not stored (Phase 308).

Every regular read starts at the newest stored trade, so a hole behind it is never read again.
This operator script closes one. It uses the worker's own reader (``_fetch_raw_trades_bybit``,
which refuses an incomplete read) and its own storing step (``_store_fills_since_last``: oldest
first, insert only, a stored trade id is ignored). It writes ``trades`` and nothing else.

Usage (dry run unless ``--store``; both bounds are inclusive):
    railway ssh "cd /app && python -m scripts.bybit_fills_refill --project-ref <ref> \\
        --strategy-id <uuid> --start <iso> --end <iso> [--store --expect <trades read>]"

The service key cannot read the database marker (PostgREST does not serve ``pg_database``), so run
the marker query on the same project first; ``--project-ref`` must name the project this process
writes to. Choose bounds that hold no stored trade: then every stored row inside them afterwards is
this script's, and the window is the undo.

Output is counts and times only. Exit 0: done. Exit 1: refused or failed, the last line says which.
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import os
import sys
from collections import Counter
from collections.abc import Sequence
from datetime import datetime, time, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

from services.db import db_execute, paginated_select
from services.exchange import (
    BYBIT_EXECUTION_HISTORY_DAYS,
    BybitTradeWindowIncomplete,
    _fetch_raw_trades_bybit,
    aclose_exchange,
    get_and_clear_last_dq_flags,
)
from services.job_worker import DispatchResult, _exchange_preflight, _store_fills_since_last

#: The nightly derives and the nightly trade read, UTC.
_QUIET = ((time(23, 45), time(2, 45)), (time(3, 25), time(4, 30)))
#: The read ends this long before the next quiet period, which leaves room to store.
_STORE_MARGIN = timedelta(minutes=5)


class Refused(Exception):
    """A static text that is safe to print."""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _seconds_left(now: datetime) -> float:
    """Seconds until the next quiet period starts; refuses inside one."""
    at = now.time()
    for begin, end in _QUIET:
        if (begin <= at < end) if begin < end else (at >= begin or at < end):
            raise Refused("not allowed between 23:45-02:45 and 03:25-04:30 UTC")
    starts = (datetime.combine(now.date(), begin, timezone.utc) for begin, _ in _QUIET)
    return min((s - now).total_seconds() for s in starts if s > now)


def _instant(text: str) -> datetime:
    value = datetime.fromisoformat(text)
    if value.tzinfo is None:
        raise argparse.ArgumentTypeError("the time needs a zone, e.g. 2026-10-01T00:00:00Z")
    return value.astimezone(timezone.utc)


def _ms(value: datetime) -> int:
    return (value - datetime(1970, 1, 1, tzinfo=timezone.utc)) // timedelta(milliseconds=1)


async def _stored_ids(supabase: Any, args: argparse.Namespace) -> list[str]:
    def _read() -> list[dict[str, Any]]:
        return paginated_select(
            supabase.table("trades")
            .select("id, exchange_fill_id")
            .eq("strategy_id", args.strategy_id)
            .eq("exchange", "bybit")
            .eq("is_fill", True)
            .gte("timestamp", args.start.isoformat())
            .lte("timestamp", args.end.isoformat()),
            order_by=(("id", False),),
        )

    return [str(row["exchange_fill_id"]) for row in await db_execute(_read)]


async def refill(args: argparse.Namespace) -> None:
    now = _now()
    _seconds_left(now)
    if urlparse(os.getenv("SUPABASE_URL", "")).hostname != f"{args.project_ref}.supabase.co":
        raise Refused("this process is not connected to the named project")
    if not args.start < args.end <= now:
        raise Refused("the window must end after its start and not in the future")
    if args.start < now - timedelta(days=BYBIT_EXECUTION_HISTORY_DAYS):
        raise Refused("the window starts before the oldest day the reader serves")

    ctx = await _exchange_preflight({"strategy_id": args.strategy_id}, "bybit_fills_refill")
    if isinstance(ctx, DispatchResult):
        raise Refused("the strategy or its key is not usable now (missing, or in a rate-limit pause)")
    try:
        if ctx.key_row["exchange"] != "bybit":
            raise Refused("not a Bybit strategy")
        get_and_clear_last_dq_flags()
        fills = await _fetch_raw_trades_bybit(
            ctx.exchange,
            _ms(args.start),
            now_ms=_ms(args.end),
            read_deadline_s=_seconds_left(_now()) - _STORE_MARGIN.total_seconds(),
        )
        flags = get_and_clear_last_dq_flags()
    finally:
        await aclose_exchange(ctx.exchange)

    times = sorted(datetime.fromisoformat(f["timestamp"]) for f in fills)
    if times and not args.start <= times[0] <= times[-1] <= args.end:
        raise Refused("the venue returned a trade outside the window")
    ids = {f["exchange_fill_id"] for f in fills}
    if len(ids) != len(fills) or not all(ids):
        raise Refused("a trade has no id of its own, so a second run could store it twice")
    before = await _stored_ids(ctx.supabase, args)
    print(f"trades read: {len(fills)}")
    for month, count in sorted(Counter(f"{t:%Y-%m}" for t in times).items()):
        print(f"  {month}: {count}")
    if times:
        print(f"first: {times[0].isoformat()}\nlast: {times[-1].isoformat()}")
    print(f"already stored in the window: {len(before)}\nnot stored: {len(ids - set(before))}")
    if set(before) - ids:
        raise Refused("the window holds stored trades the venue did not return")

    if not args.store:
        print("DRY RUN: nothing stored")
        return
    if len(fills) != args.expect:
        raise Refused(f"read {len(fills)} trades, expected {args.expect}: nothing stored")
    _seconds_left(_now())
    await _store_fills_since_last(ctx.supabase, args.strategy_id, fills, flags)
    after = await _stored_ids(ctx.supabase, args)
    print(f"added: {len(after) - len(before)}\nstored in the window now: {len(after)}")
    if sorted(after) != sorted(ids):
        raise Refused("the stored trades do not match the trades read")
    print("DONE: every trade read is stored once")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Refill one window of Bybit trades.")
    parser.add_argument("--project-ref", required=True)
    parser.add_argument("--strategy-id", required=True)
    parser.add_argument("--start", required=True, type=_instant)
    parser.add_argument("--end", required=True, type=_instant)
    parser.add_argument("--store", action="store_true")
    parser.add_argument("--expect", type=int)
    args = parser.parse_args(argv)
    if args.store != (args.expect is not None):
        parser.error("--store and --expect go together")
    # The reader and the client library name order ids, symbols and URLs in their log lines.
    logging.disable(logging.CRITICAL)
    try:
        asyncio.run(refill(args))
    except (Refused, BybitTradeWindowIncomplete) as exc:
        print(f"REFUSED: {exc}")
        return 1
    except Exception as exc:  # noqa: BLE001 - its text may carry a signed URL
        print(f"FAILED: {type(exc).__name__}. Trades may be partly stored; a second run is safe.")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
