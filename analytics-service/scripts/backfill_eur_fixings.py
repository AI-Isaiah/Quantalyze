"""Phase 290 FXRATES / FX-01: write the whole ECB EUR/USD fixing history ONCE.

The nightly job (``POST /api/fx-refresh``) only fetches a short recent window. The
Phase 291 and 296 conversions read the full history, so this operator script writes
the ECB series ``EXR.D.USD.EUR.SP00.A`` from its first fixing (1999-01-04, about
7.2k rows) into ``benchmark_prices`` as ``symbol = 'EUR'`` rows. It is never a
migration seed: the rows are data, written through the product's own path.

It goes through the same code the nightly job uses, not a private one:

    fx_rates.fetch_ecb_fixings / fetch_frankfurter_fixings   (the strict parsers)
    fx_rates.write_eur_fixings                               (upsert, 1000-row chunks)
    fx_rates.read_stored_eur_rows                            (the paged raw read-back)

An ECB window's value overwrites a stored one, so a rerun writes the same values
again and the table does not change. A Frankfurter window is insert-only: it never
replaces a stored row, and a stored row it disagrees with is reported by the proof.

Why one window per calendar year: a single full-history ECB request timed out at
90 s from Railway, while one year took about 22 s uncached. Each window asks the
ECB first (two attempts, 120 s each) and falls back to Frankfurter
(``providers=ecb``) for that window only.

After writing, EVERY fetched fixing is compared as a Decimal to its stored value,
and every day the ECB answered with an empty observation is checked to be absent
(an empty day stored as 0 would read as "EUR is worth nothing" to every consumer).
Frankfurter omits empty observations, so a window only Frankfurter answered cannot
prove that: the run prints ``empty-observation check: NOT PROVEN`` for it and exits
1, keeping the rows it wrote, so a rerun can prove them.

Exit 1 on: a window no source answered, a failed write, a fetched fixing stored
with another value, a fetched fixing not stored (a short write), a stored EUR row
no source returned, an ECB empty day with a stored row, a window the ECB did not
answer, or a date fetched twice with different values (that one exits BEFORE any
write: nothing is stored).

Usage (the service environment supplies SUPABASE_URL / SUPABASE_SERVICE_KEY):
    railway ssh "cd /app && python -m scripts.backfill_eur_fixings --dry-run"
    railway ssh "cd /app && python -m scripts.backfill_eur_fixings"

⛔ A PROD write: run it only after this phase ships and Railway deploys it, by the
main session. A run on 1 or 2 January may see an empty current-year window and
exit 1; rerun after the first fixing of the year.

Output is dates and counts only: never a URL, a key or a rate value.
"""
from __future__ import annotations

import argparse
import asyncio
import sys
from datetime import date
from decimal import Decimal
from typing import NamedTuple

import httpx
from postgrest.types import CountMethod

from services import fx_rates
from services.db import db_execute, get_supabase, rows

FIRST_YEAR = 1999
_ECB_ATTEMPTS = 2
_ECB_TIMEOUT_S = 120.0
_FRANKFURTER_TIMEOUT_S = 30.0

# The failures that move a window to its next attempt or source. Anything else is
# a programming error and must surface, not be masked by a second source.
_SOURCE_FAILURES = (fx_rates.FxSourceError, httpx.HTTPError, TimeoutError)


class EurRange(NamedTuple):
    oldest: date | None
    newest: date | None
    n_rows: int


def _iso(value: object) -> date:
    return date.fromisoformat(str(value)[:10])


async def _read_range() -> EurRange:
    """Exact count, oldest and newest of the stored EUR fixings.

    A count of 0 is the expected first state and is printed, not refused. A count
    that comes back None cannot be told from it, so it raises (Rule 12).
    """
    supabase = get_supabase()
    counted = await db_execute(
        lambda: supabase.table("benchmark_prices")
        .select("date", count=CountMethod.exact)
        .eq("symbol", fx_rates.FX_SYMBOL)
        .limit(1)
        .execute()
    )
    if counted.count is None:
        raise RuntimeError(
            "backfill_eur_fixings: benchmark_prices count came back None "
            "(count header absent); refusing to print an unverified row count."
        )
    n_rows = int(counted.count)
    if n_rows == 0:
        return EurRange(None, None, 0)
    oldest_rows = rows(
        await db_execute(
            lambda: supabase.table("benchmark_prices")
            .select("date")
            .eq("symbol", fx_rates.FX_SYMBOL)
            .order("date", desc=False)
            .limit(1)
            .execute()
        )
    )
    newest_rows = rows(
        await db_execute(
            lambda: supabase.table("benchmark_prices")
            .select("date")
            .eq("symbol", fx_rates.FX_SYMBOL)
            .order("date", desc=True)
            .limit(1)
            .execute()
        )
    )
    if not oldest_rows or not newest_rows:
        raise RuntimeError(
            "backfill_eur_fixings: benchmark_prices reports EUR rows but the "
            "oldest/newest read came back empty; refusing to print a partial range."
        )
    return EurRange(_iso(oldest_rows[0]["date"]), _iso(newest_rows[0]["date"]), n_rows)


def _fmt(label: str, rng: EurRange) -> str:
    oldest = rng.oldest.isoformat() if rng.oldest else "none"
    newest = rng.newest.isoformat() if rng.newest else "none"
    return f"{label}: oldest={oldest} newest={newest} rows={rng.n_rows}"


def _windows(today: date) -> list[tuple[date, date]]:
    """One ``(Jan 1, Dec 31 or today)`` window per year from ``FIRST_YEAR``."""
    return [
        (date(year, 1, 1), min(date(year, 12, 31), today))
        for year in range(FIRST_YEAR, today.year + 1)
    ]


async def _fetch_window(start: date, end: date) -> fx_rates.SourceFixings | None:
    """The ECB (``_ECB_ATTEMPTS`` tries), then Frankfurter once; None if neither
    answered. Only the exception TYPE NAME is printed: an upstream message can
    carry a URL."""
    year = start.year
    for attempt in range(1, _ECB_ATTEMPTS + 1):
        try:
            return await fx_rates.fetch_ecb_fixings(
                start, end, timeout_s=_ECB_TIMEOUT_S
            )
        except _SOURCE_FAILURES as exc:
            print(f"window={year} ecb attempt {attempt} failed {type(exc).__name__}")
    try:
        return await fx_rates.fetch_frankfurter_fixings(
            start, end, timeout_s=_FRANKFURTER_TIMEOUT_S
        )
    except _SOURCE_FAILURES as exc:
        print(f"window={year} frankfurter failed {type(exc).__name__}")
    return None


def _parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="backfill_eur_fixings",
        description="One-time backfill of the ECB EUR/USD fixing history.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="read and print the plan; no request, no write",
    )
    return parser.parse_args(argv)


def _years(days: list[int]) -> str:
    return ",".join(str(y) for y in days)


async def main(argv: list[str] | None = None) -> int:
    args = _parse_args(sys.argv[1:] if argv is None else argv)

    today = fx_rates._utc_now().date()
    windows = _windows(today)

    before = await _read_range()
    print(_fmt("before", before))
    print(
        f"plan: windows={len(windows)} first={windows[0][0].year} "
        f"last={windows[-1][0].year}"
    )
    if args.dry_run:
        print("plan: dry-run, no fetch and no write")
        return 0

    merged: dict[date, Decimal] = {}
    ecb_rows: dict[date, Decimal] = {}
    frankfurter_rows: dict[date, Decimal] = {}
    conflicts: list[date] = []
    ecb_empty: set[date] = set()
    no_source_years: list[int] = []
    unproven_years: list[int] = []
    for start, end in windows:
        got = await _fetch_window(start, end)
        if got is None:
            print(f"window={start.year} source=none rows=0 empty=0")
            no_source_years.append(start.year)
            unproven_years.append(start.year)
            continue
        print(
            f"window={start.year} source={got.source} rows={len(got.fixings)} "
            f"empty={len(got.empty_days)}"
        )
        if got.source != "ecb":
            unproven_years.append(start.year)
        ecb_empty |= got.empty_days
        for day, value in got.fixings.items():
            if merged.setdefault(day, value) != value:
                conflicts.append(day)
        (ecb_rows if got.source == "ecb" else frankfurter_rows).update(got.fixings)

    # Two windows that return one date at different values cannot both be the
    # fixing: refuse BEFORE writing, so no unproven value is ever stored.
    if conflicts:
        print(
            f"FAIL: {len(conflicts)} date(s) fetched twice with different values "
            f"(first {min(conflicts).isoformat()}); nothing written"
        )
        return 1

    try:
        # Only the ECB overwrites; a Frankfurter window never replaces a stored row.
        await fx_rates.write_eur_fixings(ecb_rows, overwrite=True)
        await fx_rates.write_eur_fixings(frankfurter_rows, overwrite=False)
    except Exception as exc:  # noqa: BLE001 - named by type, never by message
        print(f"FAIL: write raised {type(exc).__name__}")
        return 1

    after = await _read_range()
    print(_fmt("after", after))

    try:
        stored = await fx_rates.read_stored_eur_rows(since=date(FIRST_YEAR, 1, 1))
    except fx_rates.FxFixingsReadError as exc:
        cause = exc.__cause__ if exc.__cause__ is not None else exc
        print(f"FAIL: read-back raised {type(cause).__name__}")
        return 1

    mismatched = sorted(d for d, v in merged.items() if d in stored and stored[d] != v)
    missing = sorted(d for d in merged if d not in stored)
    stored_on_empty = sorted(d for d in ecb_empty if d in stored)
    # The reverse direction: a stored row in the backfilled range that no source
    # returned (a Saturday row, say) is served as a real fixing. A window no source
    # answered is excluded: its stored rows are not "extra", they are unproven.
    extra = sorted(
        d
        for d in stored
        if d <= today and d.year not in no_source_years and d not in merged
    )
    print(
        f"compared={len(merged)} mismatched={len(mismatched)} missing={len(missing)} "
        f"ecb_empty_days={len(ecb_empty)} stored_on_empty_days={len(stored_on_empty)}"
    )
    if merged:
        ordered = sorted(merged)
        for day in (ordered[0], ordered[-1]):
            print(f"sample: {day.isoformat()} {'stored' if day in stored else 'absent'}")

    failed = False
    if no_source_years:
        failed = True
        print(
            f"FAIL: {len(no_source_years)} window(s) answered by no source "
            f"({_years(no_source_years)})"
        )
    if mismatched:
        failed = True
        print(
            f"FAIL: {len(mismatched)} fetched fixing(s) are stored with another "
            f"value (first {mismatched[0].isoformat()})"
        )
    if missing:
        failed = True
        print(
            f"FAIL: {len(missing)} fetched fixing(s) are not stored "
            f"(first {missing[0].isoformat()})"
        )
    if extra:
        failed = True
        print(
            f"FAIL: {len(extra)} stored EUR row(s) no source returned "
            f"(first {extra[0].isoformat()})"
        )
    if stored_on_empty:
        failed = True
        print(
            f"FAIL: {len(stored_on_empty)} ECB empty-observation day(s) have a "
            f"stored row (first {stored_on_empty[0].isoformat()})"
        )
    if unproven_years:
        failed = True
        print(
            "empty-observation check: NOT PROVEN for windows "
            f"{_years(unproven_years)}"
        )
    if failed:
        return 1
    print(
        f"ok: {len(merged)} fixings stored and equal to the ECB; "
        f"{len(ecb_empty)} ECB empty day(s) absent."
    )
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
