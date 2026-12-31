"""Phase 309 FLOWCARRY: history that has aged out of a venue's read window stays correct in the book.

What these pin
--------------
Each nightly derive reads a fixed window and REPLACES the key's stored flows with what that window
returned, while the returns older than the window stay stored. Before this phase a deposit that aged
out therefore rewrote every book level before it, and on Bybit the oldest day of the walk was
recomputed from part of a day and then frozen wrong.

``World`` states one account FORWARD, in timed events, and the fake venue serves exactly what the
real one would at the frozen clock: closed P&L from the wall-clock start of the walk, transfers from
the start of the retention day (Bybit) or from the bills archive's instant (OKX). The REAL derive
then runs night after night over one persistent store, and the stored rows and flows go through the
REAL ``replay_key_equity``. Every expected number comes from ``World``, never from the derive.

Neuters (each RED, restored from a byte backup; lines in 309-01-SUMMARY.md):
  N1 ``elif venue == "bybit"`` floor arm off            -> test_bybit_edge_day_is_not_rewritten
  N2 ``_carried_flows`` left out of ``_flows_payload``  -> test_the_book_is_the_same_every_night
  N3 ``own_day`` replaced by the stored day             -> test_a_flow_moved_across_the_floor_counts_once
  N4 ``_carried_flows`` left out of the marks apply     -> test_a_gap_across_the_floor_keeps_its_deposit
  N5 the marks carve-out back in the OKX floor          -> test_okx_marked_day_older_than_the_floor_is_frozen
  N6 the empty combine back on an integer index         -> test_a_funded_key_with_no_trades_derives
  N7 the first-row rule off in ``_flows_to_carry``      -> test_a_flow_before_the_stored_series_is_not_kept
  N9 ``_base_aged_out`` only from the floor            -> test_a_quiet_stretch_before_the_first_mark_keeps_its_row
  N10 the short exit without the floor                  -> test_a_key_whose_marks_stopped_keeps_its_last_rows
  N12 ``_base_aged_out`` with ``<`` for ``<=``          -> the same test, since-opening-okx
  N13 ``_apart_flows`` left out of the marks apply     -> the two deposit-before-a-return tests
  N11 ``held_out_flows`` not read back                  -> test_a_deposit_made_while_marks_were_refused_is_never_a_return
"""
from __future__ import annotations

from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest

from services.allocator_equity_derive import replay_key_equity
from services.external_flows import ExternalFlow
from services.job_worker import (
    DispatchOutcome,
    _bybit_write_floor_day,
    _flows_to_carry,
    _parse_stored_flows,
    run_derive_broker_dailies_job,
)
from services.nav_twr import NavReconstructionError
from tests.test_derive_broker_dailies_dualmode import _build_ctx
from tests.test_nav_marks_derive_apply import seed_mark
from tests.test_nav_marks_writer import FakeDb, _real_marks_writer, route_marks  # noqa: F401

KEY, USER, STRATEGY = "key-fc", "user-fc", "strat-fc"
DAY = timedelta(days=1)


def _iso(day: date) -> str:
    return day.isoformat()


def _at(day: str, hour: int, minute: int = 0) -> datetime:
    d = date.fromisoformat(day)
    return datetime(d.year, d.month, d.day, hour, minute, tzinfo=timezone.utc)


def _span(first: str, last: str) -> list[str]:
    a, b = date.fromisoformat(first), date.fromisoformat(last)
    return [_iso(a + timedelta(days=i)) for i in range((b - a).days + 1)]


def _next(day: str, n: int = 1) -> str:
    return _iso(date.fromisoformat(day) + timedelta(days=n))


@dataclass(frozen=True)
class World:
    """An account that closes P&L at 00:30Z and at 14:00Z every day from ``opened`` on.

    The 00:30Z close is the one a derive running at 00:45Z no longer sees on the walk's first day.
    A mark of day ``d`` is read at 00:10Z on ``d + 1``, so a flow at 00:05Z on ``d + 1`` is inside it."""

    opened: str
    flows: tuple[tuple[datetime, float], ...]
    first_mark: str | None = None
    unmarked: frozenset[str] = frozenset()
    quiet: frozenset[str] = frozenset()

    def closes(self, day: str) -> list[tuple[datetime, float]]:
        if day in self.quiet:
            return []
        n = date.fromisoformat(day).toordinal()
        return [(_at(day, 0, 30), 300.0 + n % 7), (_at(day, 14), 90.0 - 20 * (n % 5))]

    def marked(self, day: str) -> bool:
        return self.first_mark is not None and day >= self.first_mark and day not in self.unmarked

    def placed(self) -> dict[str, float]:
        """Each flow on the day the book counts it."""
        out: dict[str, float] = {}
        for at, amount in self.flows:
            day = _iso(at.date())
            if at.hour == 0 and at.minute <= 10 and self.marked(_next(day, -1)):
                day = _next(day, -1)
            out[day] = out.get(day, 0.0) + amount
        return out

    def levels(self, through: str) -> dict[str, float]:
        level, out, flows = 0.0, {}, self.placed()
        for day in _span(self.opened, through):
            level += sum(p for _, p in self.closes(day)) + flows.get(day, 0.0)
            out[day] = level
        return out

    def rows(self, through: str) -> dict[str, float]:
        """The daily returns: one per realized day, then one per mark over the days since the last."""
        lv, flows, out = self.levels(through), self.placed(), {}
        prev = self.opened
        for day in _span(_next(self.opened), through):
            if self.first_mark is not None and day >= self.first_mark and not self.marked(day):
                continue
            base = lv[prev] + sum(flows.get(g, 0.0) for g in _span(prev, day)[1:-1])
            out[day] = (lv[day] - base - flows.get(day, 0.0)) / base
            prev = day
        return out


@dataclass
class Book:
    """What persists between nights: both csv axes, the key's inputs row and the marks."""

    world: World
    venue: str = "bybit"
    marks: FakeDb = field(default_factory=FakeDb)
    csv: dict[tuple[str, str], float] = field(default_factory=dict)
    inputs: dict[str, Any] | None = None
    #: Overrides what the venue serves for a flow, by its instant.
    corrected: dict[datetime, float] = field(default_factory=dict)

    def rows(self, axis: str = KEY) -> dict[str, float]:
        return {d: v for (a, d), v in sorted(self.csv.items()) if a == axis}

    def levels(self) -> dict[str, float]:
        """The stored book, rolled back by the compose's own replay."""
        assert self.inputs is not None
        rows = self.rows()
        flows = [ExternalFlow(f["utc_day_iso"], f["usd_signed"]) for f in self.inputs["flows"]]
        replay = replay_key_equity(
            pd.Series(list(rows.values()), index=list(rows)),
            flows,
            self.inputs["anchor_usd"],
            realized_terminal=(
                (self.inputs["realized_terminal_day"], self.inputs["realized_terminal_usd"])
                if "realized_terminal_day" in self.inputs else None
            ),
        )
        assert replay.equity is not None
        assert replay.is_trustworthy, replay.degrade_reasons
        return {str(d): float(v) for d, v in replay.equity.items()}

    def net_flows(self) -> dict[str, float]:
        assert self.inputs is not None
        out: dict[str, float] = {}
        for f in self.inputs["flows"]:
            out[f["utc_day_iso"]] = out.get(f["utc_day_iso"], 0.0) + f["usd_signed"]
        return {d: v for d, v in sorted(out.items()) if abs(v) > 1e-9}


class _Table:
    """The two tables the derive reads back, filtered on whatever axis the call names."""

    def __init__(self, book: Book, name: str) -> None:
        self.book, self.name = book, name
        self.op, self.payload = "select", None
        self.eqs: dict[str, Any] = {}
        self.days: list[str] | None = None

    def _chain(self, *_a: Any, **_k: Any) -> "_Table":
        return self

    select = order = limit = maybe_single = gte = lte = like = _chain

    def eq(self, col: str, val: Any) -> "_Table":
        self.eqs[col] = val
        return self

    def in_(self, _col: str, val: Any) -> "_Table":
        self.days = list(val)
        return self

    def upsert(self, payload: Any, **_k: Any) -> "_Table":
        self.op, self.payload = "upsert", payload
        return self

    def delete(self, **_k: Any) -> "_Table":
        self.op = "delete"
        return self

    def execute(self) -> Any:
        book = self.book
        if self.name == "allocator_equity_derived":
            if self.op == "upsert" and self.payload["kind"] == f"key_inputs:{KEY}":
                assert self.payload["allocator_id"] == USER
                book.inputs = self.payload["payload"]
            mine = self.eqs.get("kind") == f"key_inputs:{KEY}" and self.eqs["allocator_id"] == USER
            stored = book.inputs if self.op == "select" and mine else None
            return MagicMock(data=None if stored is None else {"payload": stored})
        axis = self.eqs.get("api_key_id") or self.eqs.get("strategy_id")
        if self.op == "upsert":
            for row in self.payload:
                book.csv[(row.get("api_key_id") or row["strategy_id"], row["date"])] = row["daily_return"]
        elif self.op == "delete":
            for day in self.days or []:
                book.csv.pop((axis, day), None)
        else:
            return MagicMock(data=[{"date": d} for d in book.rows(axis)][:1])
        return MagicMock(data=[])


def _record(day: str, amount: float) -> dict[str, Any]:
    return {
        "exchange": "", "symbol": "PORTFOLIO", "side": "buy" if amount >= 0 else "sell",
        "price": abs(amount), "quantity": 1, "fee": 0, "fee_currency": "USDT",
        "timestamp": f"{day}T00:00:00+00:00", "order_type": "daily_pnl",
    }


async def night(
    book: Book, today: str, *, key_mode: bool = True, clock: tuple[int, int] = (0, 45),
    trades: bool = True, analytics: dict[str, Any] | None = None,
) -> Any:
    """One nightly derive with every clock the derive reads frozen at ``today`` 00:45Z. ``analytics`` is
    the strategy's stored ``strategy_analytics`` row, read and updated in place."""
    now, world = _at(today, *clock), book.world
    last = _next(today, -1)
    if world.first_mark is not None:
        for day, level in world.levels(last).items():
            if world.marked(day):
                seed_mark(book.marks, day, level, key=KEY, venue=book.venue)

    if book.venue == "bybit":
        walk_start = now - timedelta(days=365)
        flows_from = _at(_iso(walk_start.date()), 0)
    else:
        walk_start = flows_from = (pd.Timestamp(now) - pd.DateOffset(months=3)).to_pydatetime()
    by_day: dict[str, float] = {}
    if trades:
        for day in _span(max(world.opened, _iso(walk_start.date())), today):
            for at, amount in world.closes(day):
                if walk_start <= at <= now:
                    by_day[day] = by_day.get(day, 0.0) + amount
    served = [
        {
            "id": str(i), "type": "deposit" if amount >= 0 else "withdrawal", "currency": "USDT",
            "amount": abs(amount), "timestamp": int(at.timestamp() * 1000), "fee": None,
        }
        for i, (at, base) in enumerate(world.flows)
        if flows_from <= at <= now
        for amount in [book.corrected.get(at, base)]
    ]
    deposits = [r for r in served if r["type"] == "deposit"]
    withdrawals = [r for r in served if r["type"] == "withdrawal"]

    class _Clock(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:  # type: ignore[override]
            return now if tz is not None else now.replace(tzinfo=None)

    ctx, _capture = _build_ctx(
        key_row={"id": KEY, "exchange": book.venue, "user_id": USER},
        strategy_row=None if key_mode else {"id": STRATEGY, "user_id": USER},
    )
    route_marks(ctx, book.marks)
    inner = ctx.supabase.table.side_effect
    ctx.supabase.table.side_effect = lambda name: (
        _Table(book, name) if name in ("csv_daily_returns", "allocator_equity_derived") else inner(name)
    )
    if analytics is not None:
        stored = inner("strategy_analytics")
        chain = stored.select.return_value.eq.return_value.maybe_single.return_value
        chain.execute.return_value = MagicMock(data=analytics)
        stored.upsert.side_effect = lambda payload, **_k: (analytics.update(payload), MagicMock())[1]
        route = ctx.supabase.table.side_effect
        ctx.supabase.table.side_effect = lambda name: (
            stored if name == "strategy_analytics" else route(name)
        )
    # The live wallet, with the P&L and flows since the last closed day.
    wallet = world.levels(last)[last] + by_day.get(today, 0.0) + sum(
        a for at, a in world.flows if at.date() == now.date() and at <= now and not world.marked(last)
    )
    preflight = "_allocator_key_preflight" if key_mode else "_exchange_preflight"
    patches = [
        patch(f"services.job_worker.{preflight}", new=AsyncMock(return_value=ctx)),
        patch("services.job_worker.datetime", new=_Clock),
        patch("services.job_worker._utc_now", new=lambda: now),
        patch(
            "services.job_worker.fetch_all_trades",
            new=AsyncMock(return_value=[_record(d, v) for d, v in sorted(by_day.items())]),
        ),
        patch("services.job_worker.get_and_clear_last_okx_transfer_read", new=lambda: ()),
        patch(
            "services.job_worker.okx_transfer_flow_rows",
            new=lambda _bills: MagicMock(
                coin_rows=[], stable_deposits=deposits, stable_withdrawals=withdrawals
            ),
        ),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch(
            "services.exchange.fetch_account_equity_and_upnl_usd",
            # On an OKX night with no mark the open profit is unreadable, so the derive refuses its own.
            new=AsyncMock(return_value=(
                wallet, False, 0.0,
                book.venue == "okx" and world.first_mark is not None and not world.marked(last),
            )),
        ),
        patch("services.funding_fetch.fetch_funding_okx", new=AsyncMock(return_value=[])),
        patch("services.funding_fetch.fetch_funding_bybit", new=AsyncMock(return_value=[])),
        patch(
            "services.job_worker.fetch_bybit_unified_flows",
            new=AsyncMock(return_value=(deposits, withdrawals)),
        ),
        patch("services.job_worker._resolve_ccxt_flow_price_index", new=AsyncMock(return_value={})),
        patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
    ]
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        result = await run_derive_broker_dailies_job(
            {"id": "j", "kind": "derive_broker_dailies",
             **({"api_key_id": KEY} if key_mode else {"strategy_id": STRATEGY})}
        )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return result


#: The connected Bybit key's shape, with synthetic P&L: three January deposits and a late withdrawal.
#: Then a deposit five minutes into a day (inside the previous day's mark) and one on an unmarked day.
BYBIT = World(
    opened="2026-01-22",
    flows=(
        (_at("2026-01-22", 0, 20), 50_000.0),
        (_at("2026-01-25", 9), 101_100.0),
        (_at("2026-01-28", 9), 40_000.0),
        (_at("2026-02-09", 0, 5), 5_000.0),
        (_at("2026-02-15", 9), 10_000.0),
        (_at("2026-08-20", 9), -56_000.0),
    ),
    first_mark="2026-02-05",
    unmarked=frozenset({"2026-02-14", "2026-02-15", "2026-02-16"}),
)
#: The same account on OKX, where the archive reaches three calendar months.
OKX = World(
    opened="2026-09-20",
    flows=(
        (_at("2026-09-20", 0, 20), 50_000.0),
        (_at("2026-09-25", 9), 101_100.0),
        (_at("2026-10-09", 0, 5), 5_000.0),
        (_at("2026-10-15", 9), 10_000.0),
        (_at("2026-10-22", 0, 20), 3_000.0),
        (_at("2026-10-22", 9), 2_000.0),
    ),
    first_mark="2026-10-05",
    unmarked=frozenset({"2026-10-14", "2026-10-15", "2026-10-16"}),
)
WORLDS = [
    # (venue, world, the last night that reads everything, the last night of the replay)
    pytest.param("bybit", BYBIT, "2027-01-21", "2027-02-20", id="bybit"),
    pytest.param("okx", OKX, "2026-12-19", "2027-01-25", id="okx"),
]


def _close(got: dict[str, float], want: dict[str, float]) -> None:
    assert list(got) == list(want)
    off = {d: (got[d], want[d]) for d in want if got[d] != pytest.approx(want[d], rel=1e-9, abs=1e-12)}
    assert not off, dict(list(off.items())[:5])


async def _seeded(venue: str, world: World, today: str, *, strategy: bool = False) -> Book:
    book = Book(world, venue)
    await night(book, today)
    if strategy:
        await night(book, today, key_mode=False)
    _close(book.rows(), world.rows(_next(today, -1)))
    return book


# --------------------------------------------------------------------------------------
# The replay: many consecutive nights across the edge
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize(("venue", "world", "first", "last"), WORLDS)
async def test_the_book_is_the_same_every_night(
    venue: str, world: World, first: str, last: str
) -> None:
    """Every flow of the account ages out, one by one, and nothing already stored may move: not a
    return, not a flow, not a book level. Each night is derived twice: the second is a no-op."""
    book = await _seeded(venue, world, first)
    for today in _span(_next(first), last):
        await night(book, today)
        once = (dict(book.csv), book.net_flows(), list(book.inputs["flows"]))  # type: ignore[index]
        await night(book, today)
        assert once == (dict(book.csv), book.net_flows(), book.inputs["flows"]), today  # type: ignore[index]

        through = _next(today, -1)
        _close(book.rows(), world.rows(through))
        assert book.net_flows() == pytest.approx(
            {d: v for d, v in sorted(world.placed().items()) if d <= through}
        ), today
        truth, drawn = world.levels(through), book.levels()
        # An unmarked day has no level of its own: the next mark's return covers it.
        days = [d for d in truth if world.first_mark is None or d < world.first_mark or world.marked(d)]
        _close({d: drawn[d] for d in days}, {d: truth[d] for d in days})
    # Non-vacuity: by the last night the venue serves none of the first two flows.
    assert _iso(date.fromisoformat(last) - timedelta(days=95 if venue == "okx" else 365)) > _iso(
        world.flows[1][0].date()
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(("venue", "world", "first", "last"), WORLDS)
async def test_a_strategy_series_is_the_same_every_night(
    venue: str, world: World, first: str, last: str
) -> None:
    """The strategy's own rows cross the same edge, on the key's stored flows."""
    book = await _seeded(venue, world, first, strategy=True)
    for today in _span(_next(first), last):
        await night(book, today)
        await night(book, today, key_mode=False)
        _close(book.rows(STRATEGY), world.rows(_next(today, -1)))


# --------------------------------------------------------------------------------------
# The dated scenarios
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
async def test_bybit_edge_day_is_not_rewritten(key_mode: bool) -> None:
    """2027-01-23T00:45Z: the walk starts at 2026-01-23T00:45Z, so that day's 00:30Z close is gone."""
    book = await _seeded("bybit", BYBIT, "2027-01-22", strategy=True)
    axis = KEY if key_mode else STRATEGY
    before = book.rows(axis)["2026-01-23"]
    await night(book, "2027-01-23", key_mode=key_mode)
    assert book.rows(axis)["2026-01-23"] == before
    assert before == pytest.approx(BYBIT.rows("2026-01-23")["2026-01-23"])


@pytest.mark.asyncio
async def test_an_aged_out_deposit_keeps_the_levels_before_it() -> None:
    """2027-01-30: the 01-25 and 01-28 deposits are out of the 365-day read."""
    book = await _seeded("bybit", BYBIT, "2027-01-21")
    await night(book, "2027-01-30")
    assert {"utc_day_iso": "2026-01-25", "usd_signed": 101_100.0} in book.inputs["flows"]  # type: ignore[index]
    truth = BYBIT.levels("2027-01-29")
    assert book.levels()["2026-01-24"] == pytest.approx(truth["2026-01-24"])
    assert truth["2026-01-24"] < 60_000  # and not the 160,000 a missing deposit would leave


@pytest.mark.asyncio
async def test_a_flow_moved_across_the_floor_counts_once() -> None:
    """The deposit of 02-09T00:05Z is stored on 02-08, inside that day's mark. On the night the
    floor is 02-09 the venue still serves it, so the stored copy must not be added to it."""
    book = await _seeded("bybit", BYBIT, "2027-01-21")
    for today in ("2027-02-07", "2027-02-08", "2027-02-09", "2027-02-10"):
        await night(book, today)
        assert book.net_flows()["2026-02-08"] == pytest.approx(5_000.0), (today, book.net_flows())
        assert "2026-02-09" not in book.net_flows()
    assert _bybit_write_floor_day(_at("2027-02-08", 0, 45)) == "2026-02-09"


@pytest.mark.asyncio
@pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
async def test_a_gap_across_the_floor_keeps_its_deposit(key_mode: bool) -> None:
    """Marks are missing 02-14 to 02-16 and 10,000 arrived on 02-15. The mark of 02-17 is measured
    from the one of 02-13, so while 02-17 is still rewritten it needs a deposit already below the floor."""
    book = await _seeded("bybit", BYBIT, "2027-01-21", strategy=True)
    await night(book, "2027-02-16", key_mode=key_mode)
    assert _bybit_write_floor_day(_at("2027-02-16", 0, 45)) == "2026-02-17"
    row = book.rows(KEY if key_mode else STRATEGY)["2026-02-17"]
    assert row == pytest.approx(BYBIT.rows("2026-02-17")["2026-02-17"])
    assert abs(row) < 0.02


@pytest.mark.asyncio
async def test_a_correction_the_venue_still_serves_wins() -> None:
    """A stored amount never outlives a different one the venue serves inside the window."""
    book = await _seeded("bybit", BYBIT, "2027-01-21")
    book.corrected[BYBIT.flows[5][0]] = -55_000.0
    await night(book, "2027-01-30")
    assert book.net_flows()["2026-08-20"] == -55_000.0
    assert book.net_flows()["2026-01-25"] == 101_100.0


@pytest.mark.asyncio
async def test_a_day_the_venue_serves_in_part_keeps_all_its_flows() -> None:
    """OKX serves 2026-10-22 only from 00:45Z on 2027-01-22: 3,000 at 00:20Z is gone, 2,000 at 09:00Z
    is not. The stored day holds both."""
    book = await _seeded("okx", OKX, "2026-12-19")
    await night(book, "2027-01-22")
    assert book.net_flows()["2026-10-22"] == 5_000.0


@pytest.mark.asyncio
async def test_okx_marked_day_older_than_the_floor_is_frozen() -> None:
    """A stored marked row older than the archive floor is neither rewritten nor deleted."""
    book = await _seeded("okx", OKX, "2026-12-19", strategy=True)
    for axis in (KEY, STRATEGY):
        book.csv[(axis, "2026-10-10")] = 0.5
    await night(book, "2027-01-25")
    await night(book, "2027-01-25", key_mode=False)
    assert (book.csv[(KEY, "2026-10-10")], book.csv[(STRATEGY, "2026-10-10")]) == (0.5, 0.5)


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["bybit", "okx"])
async def test_a_funded_key_with_no_trades_derives(venue: str) -> None:
    """Marks on several days and no P&L: a mark-only series, the deposit netted out of it."""
    world = World(
        opened="2026-10-05", first_mark="2026-10-05",
        flows=((_at("2026-10-05", 0, 20), 50_000.0), (_at("2026-10-07", 9), 1_000.0)),
    )
    book = Book(world, venue)
    await night(book, "2026-10-11", trades=False)
    _close(book.rows(), world.rows("2026-10-10"))


@pytest.mark.asyncio
@pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
@pytest.mark.parametrize("quiet_from", ["2026-01-29", "2026-01-10"], ids=["a-week", "since-opening"])
@pytest.mark.parametrize(
    ("venue", "first", "last"), [("bybit", "2027-01-09", "2027-02-20"), ("okx", "2026-04-09", "2026-05-20")]
)
async def test_a_quiet_stretch_before_the_first_mark_keeps_its_row(
    venue: str, first: str, last: str, quiet_from: str, key_mode: bool
) -> None:
    """Nothing closed for a week before the first mark. Once the last older close leaves the window
    the first mark has no base in the read, days before the floor reaches it. Its row holds. With
    nothing closed since the opening deposit, the oldest stored row is the floor day itself on the
    night that deposit leaves OKX's window."""
    world = World(
        opened="2026-01-10", flows=((_at("2026-01-10", 0, 20), 50_000.0),), first_mark="2026-02-05",
        quiet=frozenset(_span(quiet_from, "2026-02-04")),
    )
    book = await _seeded(venue, world, first, strategy=True)
    axis = KEY if key_mode else STRATEGY
    assert abs(book.rows(axis)["2026-02-05"]) > 0.001
    for today in _span(_next(first), last):
        await night(book, today, key_mode=key_mode)
        _close(book.rows(axis), world.rows(_next(today, -1)))


@pytest.mark.asyncio
@pytest.mark.parametrize("marks", [1, 2])
@pytest.mark.parametrize(
    ("venue", "first", "last"), [("bybit", "2027-01-09", "2027-02-20"), ("okx", "2026-04-09", "2026-05-20")]
)
async def test_a_key_whose_marks_stopped_keeps_its_last_rows(
    venue: str, first: str, last: str, marks: int
) -> None:
    """One or two marks, then every later one refused. When the days before them age out the derive
    is left with fewer than two returns and leaves by its short exit, which keeps the same floor."""
    world = World(
        opened="2026-01-10", flows=((_at("2026-01-10", 0, 20), 50_000.0),), first_mark="2026-02-05",
        unmarked=frozenset(_span(_next("2026-02-05", marks), "2027-12-31")),
    )
    book = Book(world, venue)
    await night(book, first)
    want = world.rows(_next(first, -1))
    _close(book.rows(), want)
    for today in _span(_next(first), last):
        await night(book, today)
        _close(book.rows(), want)


@pytest.mark.asyncio
async def test_a_deposit_made_while_marks_were_refused_is_never_a_return() -> None:
    """Marks stop for longer than OKX's three months and a deposit arrives meanwhile. The venue no
    longer serves it when the marks resume; the first new mark must still net it out."""
    world = World(
        opened="2026-01-10",
        flows=((_at("2026-01-10", 0, 20), 50_000.0), (_at("2026-02-20", 9), 100_000.0)),
        first_mark="2026-02-05", unmarked=frozenset(_span("2026-02-15", "2026-06-14")),
    )
    book = await _seeded("okx", world, "2026-02-14")
    for today in _span("2026-02-15", "2026-06-16"):
        await night(book, today)
    row = book.rows()["2026-06-15"]
    assert row == pytest.approx(world.rows("2026-06-15")["2026-06-15"])
    assert row < 1.0
    assert book.net_flows()["2026-02-20"] == 100_000.0


@pytest.mark.asyncio
@pytest.mark.parametrize("key_mode", [True, False], ids=["key", "strategy"])
@pytest.mark.parametrize(
    ("venue", "first", "last"), [("bybit", "2027-01-08", "2027-01-20"), ("okx", "2026-04-08", "2026-04-20")]
)
async def test_a_deposit_before_the_first_return_stays_in_its_base(
    venue: str, first: str, last: str, key_mode: bool
) -> None:
    """The account opens on its first mark day, the next two marks are refused and 100,000 arrives
    between them. The first return is the third day's, measured from the first mark plus that
    deposit. The compose may not see the deposit (it is before the first return); the base must."""
    world = World(
        opened="2026-01-10", first_mark="2026-01-10",
        unmarked=frozenset({"2026-01-11", "2026-01-12"}),
        flows=((_at("2026-01-10", 0, 20), 50_000.0), (_at("2026-01-11", 9), 100_000.0)),
    )
    book = await _seeded(venue, world, first, strategy=True)
    axis = KEY if key_mode else STRATEGY
    assert abs(book.rows(axis)["2026-01-13"]) < 0.02
    for today in _span(_next(first), last):
        await night(book, today)
        await night(book, today, key_mode=False)
        _close(book.rows(axis), world.rows(_next(today, -1)))
    assert "2026-01-11" not in book.net_flows()


@pytest.mark.asyncio
async def test_a_deposit_after_the_only_mark_is_never_a_return() -> None:
    """The same with a single mark, no stored return at all, and marks refused for four months."""
    world = World(
        opened="2026-01-10", first_mark="2026-01-10",
        unmarked=frozenset(_span("2026-01-11", "2026-05-14")),
        flows=((_at("2026-01-10", 0, 20), 50_000.0), (_at("2026-01-20", 9), 100_000.0)),
    )
    book = await _seeded("okx", world, "2026-01-12")
    assert book.rows() == {}
    for today in _span("2026-01-13", "2026-05-17"):
        await night(book, today)
    _close(book.rows(), world.rows("2026-05-16"))
    assert book.rows()["2026-05-15"] < 1.0


# --------------------------------------------------------------------------------------
# The rule's own edges
# --------------------------------------------------------------------------------------


def _flow(day: str, usd: float, own: str | None = None) -> dict[str, Any]:
    return {"utc_day_iso": day, "usd_signed": usd, **({"placed_from": own} if own else {})}


def _carried(flows: list[dict[str, Any]], floor: str, first_row: str | None) -> list[tuple[str, float]]:
    stored = _parse_stored_flows({"flows": flows})
    stated, _apart = _flows_to_carry(stored, floor, first_row, None)
    return [(s.flow.utc_day_iso, s.flow.usd_signed) for s in stated]


def test_a_flow_before_the_stored_series_is_not_kept() -> None:
    """The compose blocks a book on a flow outside the return window. Only the opening deposit, the
    day before the first row, is exempt there, so only it is kept here."""
    flows = [_flow("2026-01-20", 1.0), _flow("2026-01-22", 50.0), _flow("2026-01-25", -7.0)]
    assert _carried(flows, "2026-02-01", "2026-01-23") == [("2026-01-22", 50.0), ("2026-01-25", -7.0)]
    assert _carried([_flow("2026-01-22", -5.0)], "2026-02-01", "2026-01-23") == []
    assert _carried(flows, "2026-02-01", None) == []


def test_a_moved_flow_is_kept_whole_or_not_at_all() -> None:
    moved = [_flow("2026-02-09", 5.0), _flow("2026-02-08", 5.0, "2026-02-09"),
             _flow("2026-02-09", -5.0, "2026-02-09")]
    assert _carried(moved, "2026-02-09", "2026-01-23") == []
    assert len(_carried(moved, "2026-02-10", "2026-01-23")) == 3


@pytest.mark.parametrize("bad", [{"utc_day_iso": "2026-01-22"}, _flow("nope", 1.0), _flow("2026-01-22", float("nan")), 3])
def test_an_unreadable_stored_flow_is_refused_not_dropped(bad: Any) -> None:
    with pytest.raises(NavReconstructionError):
        _parse_stored_flows({"flows": [bad]})


@pytest.mark.parametrize(
    ("now", "floor"),
    [
        (_at("2027-01-22", 0, 45), "2026-01-23"),
        (_at("2027-01-22", 23, 59), "2026-01-23"),
        (_at("2027-01-23", 0, 45), "2026-01-24"),
        (_at("2028-02-29", 0, 45), "2027-03-02"),
    ],
)
def test_the_bybit_floor_is_the_first_whole_day(now: datetime, floor: str) -> None:
    assert _bybit_write_floor_day(now) == floor
