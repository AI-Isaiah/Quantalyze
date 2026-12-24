"""Phase 262 OKXREACHGUARD part 1 - a nightly OKX derive never overwrites a stored row older than the bills reach.

Founder ruling 2026-11-28, verbatim choice: "Urgent phase now (Recommended)". Part 1 ships first as
its own small PR: stop the nightly overwrite. Parts 2 (restore) and 3 (lost mark) are later plans.

The defect, D-01..D-03 by id
----------------------------
OKX funding reaches back further than the 93-day bills walk (``OKX_BILLS_REACH_DAYS`` in
``services/exchange.py``). ``combine_realized_and_funding`` holds a guard (``realized_reach_start``)
that drops funding dated before the realized fetch's reach, but no production caller passed it, so
every nightly derive opened the series at the oldest funding day and the authoritative reconcile
overwrote the realized rows earlier derives had stored between that day and the bills reach.

* D-01: the reach is the UTC day of ``now - OKX_BILLS_REACH_DAYS``, from ONE helper
  (``job_worker._okx_bills_reach_day``), read from the derive's own clock taken after the bills fetch.
* D-02: the non-switched derive passes it on OKX only; ``build_switched_series`` bounds its USD-side
  funding by ``bills_from_day`` (the same helper's value), so the whole USD run, the R2-02 early run
  and the ``usd_has_history`` verdict see one bounded funding.
* D-03: the proof drives the REAL derive with the REAL combiner (never a mock of it) over a stateful
  ``csv_daily_returns`` fake, so an overwritten row is observable as a changed value.

What each class pins, and why it can fail
-----------------------------------------
``TestNonSwitchedDeriveKeepsPreReachRows`` (T-262-01): a stored row dated between the oldest funding
day and the reach is byte-unchanged after a DONE derive, nothing before the reach is written, and the
in-reach funding-only day still is (the guard drops by the fetch's reach, never by the first realized
record). Fails if the non-switched call stops passing the reach, or passes a reach that is too late.
``TestOtherVenuesPassNoReach`` (SC-2, T-262-04): Bybit still opens on its old funding.
Fails if the reach is passed to a venue whose realized read reaches 365 days or inception.
``TestBinanceFlowsAreClippedAtTheSeriesStart`` (Phase 274 gap closure, T-274-30): the Binance
hazard is FLOWS, not funding. Binance deposits and withdrawals are fetched from the epoch again
(``BINANCE_DEPOSIT_TERMINUS_DAYS`` is None), and ``job_worker._drop_binance_flows_before_the_series``
drops every flow dated before the earlier of the first P&L day and the first applied mark day before
the combine, so one 200-day-old deposit cannot open the series 120 days before the first income day
with flat 0.0 days (RESEARCH section 4). These arms run the REAL transfer converter and the REAL
combiner over a transfer fake that honours ``since``, as the real fetch does. CORRECTED 2026-12-10
(274 gap closure): plan 274-05 bounded the fetch at the 85-day reach instead (the class was
``TestBinanceFlowsAreBoundedByTheIncomeReach``); that bound is reversed.
``TestBinanceMarksGapAcrossTheIncomeReach`` (review round 3, R3-H1, T-274-28): after a marks gap that
straddles the 85-day line, the first mark nets a deposit made on a gap day older than the line.
Fails if Binance flows are bounded at the reach again, or the clip drops the deposit.
``TestDropBinanceFlowsBeforeTheSeries`` (plan check revision 1, W2): one direct case per arm of the
pure clip helper (funding days count, a flow on the clip day is kept, no P&L day and no mark clips
nothing, the instants list is filtered in place).
``TestSwitchedBuilderBoundsUsdFunding`` (T-262-02): the builder drops USD-side funding older than
``bills_from_day`` for both USD runs and for the history verdict, and keeps funding ON that day.
``TestSwitchedDeriveKeepsPreReachRows`` (T-262-02): the real switched derive issues no
``csv_daily_returns`` write naming a day before the reach (that harness holds no rows, so the claim is
about writes, which is what can change a stored row).

Oracle rule: dates and the reach are typed from today minus a LITERAL 93 (the value of
``OKX_BILLS_REACH_DAYS``), never read back from the helper under test. Every expected in-reach day
sits at least 5 days inside the reach and every reach comparison is ``>=``. A UTC midnight between
test start and the derive's own clock moves the derive's reach one day LATER (D-01), so no assertion
can flip.

PROOF-01 (each guard neutered ALONE from a byte backup, its own class goes RED, restored, GREEN)
-----------------------------------------------------------------------------------------------
| id | guard | neuter | class that goes RED |
|----|-------|--------|---------------------|
| N1 | the non-switched ``realized_reach_start=`` kwarg | delete the kwarg line | TestNonSwitchedDeriveKeepsPreReachRows |
| N2 | the builder's USD-side bound | delete the bound | TestSwitchedBuilderBoundsUsdFunding + TestSwitchedDeriveKeepsPreReachRows |
| N4 | the OKX-only condition | pass the reach on every venue | TestOtherVenuesPassNoReach |
| N10 | the Binance flow bound | ``BINANCE_DEPOSIT_TERMINUS_DAYS = None`` | RETIRED 2026-12-10 (274 gap closure): None is now the production value, and the 85-day bound it neutered is reversed |
| N10c | Binance passes no realized reach | pass ``_okx_bills_reach_day`` on Binance too | test_binance_passes_no_realized_reach |
| N32 to N34 | R3-H1, R3-H2 and the epoch premise, RED on the plan-05 code | none (RED on HEAD before the fix) | TestBinanceMarksGapAcrossTheIncomeReach, the epoch arm |
| N35 | the derive clip | delete the derive call-site block | TestBinanceFlowsAreClippedAtTheSeriesStart (a deposit older than the first income day) |
| N36 | the derive clip's mark half | pass ``first_mark_day=None`` at the derive call site | TestBinanceMarksGapAcrossTheIncomeReach (both arms) |
| N37 | the write floor under flows from history | ``_binance_write_floor_day`` returns ``"1970-01-01"`` | TestBinanceMarksOwnedDayOlderThanTheFlowFloor (a deposit day older than the floor keeps its stored row) |
| N41 to N44 | the pure helper's arms | one neuter each (funding term, boundary, empty case, in-place) | TestDropBinanceFlowsBeforeTheSeries, one case each |

(N3, the stitched member, is out of plan 01 by decision D-05: the composite stitch owns its series
wholesale, so the same kwarg there would delete rows instead of keeping them.)
"""
from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from contextlib import ExitStack
from datetime import date, datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest

from services.job_worker import DispatchOutcome, _okx_bills_reach_day, run_derive_broker_dailies_job
from tests.test_derive_broker_dailies_dualmode import _build_ctx
from tests.test_nav_marks_derive_apply import (
    KEY,
    STRATEGY,
    USER,
    StrategyDb,
    _CsvDelete,
    route_csv,
    seed_mark,
)
from tests.fixtures.okx_unit_switch_derive_harness import Calendar, founder_closes, run_switched_derive
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    _real_marks_writer,
    route_marks,
)
from tests.test_unit_switch_series import (
    _R2_FIRST_COIN_BILL,
    _build,
    _by_day,
    _iso,
    _ok,
    _r2_build,
    _r2_marks,
)
from services.unit_switch import SplitPnl

# The value of ``OKX_BILLS_REACH_DAYS``. Typed here, never read back from the code under test.
REACH_DAYS = 93
# The value of ``BINANCE_INCOME_REACH_DAYS``. Typed here, never read back from the code under test.
INCOME_REACH_DAYS = 85


def _day(today: date, back: int) -> str:
    return (today - timedelta(days=back)).isoformat()


def _funding(day: str, amount: float) -> dict[str, Any]:
    return {"amount": amount, "timestamp": datetime.fromisoformat(f"{day}T08:00:00+00:00")}


def _realized(venue: str, day: str, pnl: float) -> dict[str, Any]:
    """A daily-pnl realized record, the shape ``fetch_daily_pnl`` returns."""
    return {
        "exchange": venue,
        "symbol": "PORTFOLIO",
        "side": "buy" if pnl >= 0 else "sell",
        "price": abs(pnl),
        "quantity": 1,
        "fee": 0,
        "fee_currency": "USDT",
        "timestamp": f"{day}T00:00:00+00:00",
        "order_type": "daily_pnl",
    }


# --------------------------------------------------------------------------------------
# The non-switched derive harness: the REAL combiner over a stateful csv_daily_returns
# --------------------------------------------------------------------------------------


class _BoundsDb(StrategyDb):
    """``StrategyDb`` plus the ``gte``/``lte``/``in`` bound of every delete the derive issues."""

    def __init__(self) -> None:
        super().__init__()
        self.delete_bounds: list[dict[str, Any]] = []


class _RecordingCsvDelete(_CsvDelete):
    def execute(self) -> Any:
        db = self._db
        assert isinstance(db, _BoundsDb)
        db.delete_bounds.append({"gte": self._gte, "lte": self._lte, "in": self._in})
        return super().execute()


class _RecordingCsvQuery:
    """``route_csv``'s query class, with the recording delete."""

    def __init__(self, db: _BoundsDb) -> None:
        from tests.test_nav_marks_derive_apply import _CsvQuery

        self._inner = _CsvQuery(db)
        self._db = db

    def select(self, cols: str) -> Any:
        return self._inner.select(cols)

    def upsert(self, *args: Any, **kwargs: Any) -> Any:
        return self._inner.upsert(*args, **kwargs)

    def delete(self, **_kw: Any) -> _RecordingCsvDelete:
        return _RecordingCsvDelete(self._db)


async def _derive_with_real_combine(
    db: _BoundsDb,
    *,
    venue: str,
    realized: Sequence[dict[str, Any]],
    funding: Sequence[dict[str, Any]],
    now: datetime,
    equity: float = 100000.0,
    stored_marks: bool = False,
    transfers: Callable[..., Awaitable[list[dict[str, Any]]]] | None = None,
    real_flow_rows: bool = False,
) -> Any:
    """A private copy of ``derive_ccxt_strategy``'s patch list with three changes: the REAL
    ``combine_realized_and_funding`` runs (D-03); the realized and funding fetches return the given
    records (the funding patch of ``venue`` only, the other two return nothing); no stored mark is
    read (unless ``stored_marks``, which lets the derive read the marks seeded in ``db``) and the
    derive's clock is ``now``.

    Phase 274 adds two optional keywords whose defaults keep every patch above exactly as it was:
    ``transfers`` replaces the ``fetch_ccxt_transfers`` mock with the given callable (called as the
    real fetch is: ``(exchange, kind, since_ms, until_ms)``), and ``real_flow_rows=True`` drops the
    ``ccxt_rows_to_dated_flows`` patch so the REAL converter turns those rows into flows. Without
    both, no deposit could ever reach the combiner."""
    ctx, _capture = _build_ctx(
        key_row={"id": KEY, "exchange": venue, "user_id": USER},
        strategy_row={"id": STRATEGY, "user_id": USER},
    )
    route_csv(route_marks(ctx, db), db)
    inner = ctx.supabase.table.side_effect

    def _routed(name: str) -> Any:
        return _RecordingCsvQuery(db) if name == "csv_daily_returns" else inner(name)

    ctx.supabase.table.side_effect = _routed

    import services.exchange as ex

    ex.get_and_clear_last_dq_flags()
    ex.get_and_clear_last_unit_switch_read()
    ex.get_and_clear_last_okx_ccy_share()

    def _funding_for(name: str) -> AsyncMock:
        return AsyncMock(return_value=[dict(r) for r in funding] if name == venue else [])

    patches = [
        patch("services.job_worker._exchange_preflight", new=AsyncMock(return_value=ctx)),
        patch(
            "services.job_worker.fetch_all_trades",
            new=AsyncMock(return_value=[dict(r) for r in realized]),
        ),
        # Review 264 M4: the channel the real walk fills (empty when no transfer bill); an unset
        # channel on OKX is refused by the derive.
        patch("services.job_worker.get_and_clear_last_okx_transfer_read", new=lambda: ()),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch(
            "services.exchange.fetch_account_equity_and_upnl_usd",
            new=AsyncMock(return_value=(equity, False, 0.0, False)),
        ),
        patch("services.funding_fetch.fetch_funding_okx", new=_funding_for("okx")),
        patch("services.funding_fetch.fetch_funding_binance", new=_funding_for("binance")),
        patch("services.funding_fetch.fetch_funding_bybit", new=_funding_for("bybit")),
        patch(
            "services.ccxt_flow_fetch.fetch_ccxt_transfers",
            new=transfers if transfers is not None else AsyncMock(return_value=[]),
        ),
        patch("services.job_worker.fetch_bybit_unified_flows", new=AsyncMock(return_value=([], []))),
        patch("services.job_worker._resolve_ccxt_flow_price_index", new=AsyncMock(return_value={})),
        patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        patch("services.job_worker._utc_now", new=MagicMock(return_value=now)),
    ]
    if not real_flow_rows:
        patches.append(
            patch(
                "services.ccxt_flows.ccxt_rows_to_dated_flows",
                new=MagicMock(side_effect=lambda *_a, **_k: []),
            )
        )
    if not stored_marks:
        patches.append(patch("services.job_worker.read_key_marks", new=MagicMock(return_value=[])))
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        return await run_derive_broker_dailies_job(
            {"id": "j", "kind": "derive_broker_dailies", "strategy_id": STRATEGY}
        )


def _upserted_days(db: StrategyDb) -> list[str]:
    return sorted(r["date"] for payload in db.csv_upserts for r in payload)


# The distinctive stored value no derive can produce.
_STORED = 0.0123


def _old_funding_inputs(venue: str, today: date) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Funding at today-113, today-103 and today-94 (all before the reach; today-94 is the day
    just before it, and a UTC midnight can only move the derive's reach later, so it stays
    pre-reach) and today-88 (inside it, a funding-only day), realized records from today-85 to
    today-2."""
    funding = [
        _funding(_day(today, 113), -2.0),
        _funding(_day(today, 103), -3.0),
        _funding(_day(today, REACH_DAYS + 1), -1.0),
        _funding(_day(today, 88), -4.0),
    ]
    realized = [
        _realized(venue, _day(today, back), pnl)
        for back, pnl in ((85, 120.0), (70, -60.0), (50, 90.0), (30, 40.0), (10, -20.0), (2, 30.0))
    ]
    return realized, funding


class TestNonSwitchedDeriveKeepsPreReachRows:
    @pytest.mark.asyncio
    async def test_a_stored_row_older_than_the_bills_reach_survives_an_okx_derive(self) -> None:
        now = datetime.now(timezone.utc)
        today = now.date()
        reach = _day(today, REACH_DAYS)
        realized, funding = _old_funding_inputs("okx", today)
        stored_day = _day(today, 103)
        day_before_reach = _day(today, REACH_DAYS + 1)
        db = _BoundsDb()
        db.csv[(STRATEGY, stored_day)] = _STORED
        db.csv[(STRATEGY, day_before_reach)] = _STORED + 1

        result = await _derive_with_real_combine(
            db, venue="okx", realized=realized, funding=funding, now=now
        )

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        # The stored row older than the reach is byte-unchanged: an OKX derive can not see that day's
        # realized P&L, so it must not state a funding-only figure over it.
        assert db.csv.get((STRATEGY, stored_day)) == _STORED
        # The day just before the reach is the boundary pin: a reach one day early would rebuild it
        # from funding alone and overwrite this row.
        assert db.csv.get((STRATEGY, day_before_reach)) == _STORED + 1
        upserted = _upserted_days(db)
        assert upserted, "the derive wrote no row"
        assert all(d >= reach for d in upserted), [d for d in upserted if d < reach]
        # The in-reach funding-only day is still written: the guard drops by the fetch's reach, never
        # by the first realized record (a funding-only day inside the reach is a real day).
        assert upserted[0] == _day(today, 88)
        persisted = {d for (s, d) in db.csv if s == STRATEGY}
        assert {r["timestamp"][:10] for r in realized} <= persisted
        # This series is dense, so the reconcile issues no delete here; the delete bounds are pinned
        # where a delete is forced (TestMarkedDeriveKeepsTheFirstMarkRow, the switched derive arm).


class TestOtherVenuesPassNoReach:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("venue", ["bybit"])
    async def test_old_funding_still_opens_the_series_off_okx(self, venue: str) -> None:
        now = datetime.now(timezone.utc)
        today = now.date()
        realized, funding = _old_funding_inputs(venue, today)
        db = _BoundsDb()

        result = await _derive_with_real_combine(
            db, venue=venue, realized=realized, funding=funding, now=now
        )

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        # Bybit's realized read reaches 365 days, so its old funding is a real day and still opens
        # the series. (Binance moved to TestBinanceFlowsAreClippedAtTheSeriesStart, Phase 274.)
        assert _upserted_days(db)[0] == _day(today, 113)


def _deposit_row(back: int, today: date) -> dict[str, Any]:
    """A USDT deposit at noon UTC ``back`` days before ``today``, valued 1.0 (the
    ``_stable_deposit`` row shape of the dualmode module)."""
    return {
        "id": f"dep-{back}",
        "type": "deposit",
        "currency": "USDT",
        "amount": 5000.0,
        "timestamp": _day(today, back) + "T12:00:00+00:00",
        "internal": None,
        "info": {},
    }


class TestBinanceFlowsAreClippedAtTheSeriesStart:
    """Phase 274 gap closure (CONTEXT [Gap closure, 2026-12-10]): a Binance derive fetches deposits and
    withdrawals from the beginning of history (``since`` 0) and drops every flow dated before the
    earlier of its first P&L day and its first applied mark day, BEFORE the combine, so a 200-day-old
    deposit cannot open the series with invented flat 0.0 days (RESEARCH section 4). The transfers fake
    honours ``since`` as the real fetch does.

    CORRECTED 2026-12-10 (274 gap closure): this class was
    ``TestBinanceFlowsAreBoundedByTheIncomeReach`` (plan 274-05), which fetched flows from the 85-day
    floor. That bound made a mark older than it read a pre-bound deposit as P&L (review R3-H1, R3-H2),
    so it is reversed and the clip replaces it."""

    _REALIZED_BACKS = (80, 60, 40, 20, 5, 2)

    async def _run(
        self, db: _BoundsDb, now: datetime, *, spy: Any = None
    ) -> tuple[Any, list[tuple[str, int]]]:
        today = now.date()
        calls: list[tuple[str, int]] = []
        old = _deposit_row(200, today)
        old_instant_ms = int(datetime.fromisoformat(str(old["timestamp"])).timestamp() * 1000)

        async def _transfers(
            _exchange: Any, kind: str, since_ms: int, _until_ms: int
        ) -> list[dict[str, Any]]:
            calls.append((kind, since_ms))
            if kind == "deposits" and old_instant_ms >= since_ms:
                return [dict(old)]
            return []

        realized = [
            _realized("binance", _day(today, back), 50.0 if back % 40 else -30.0)
            for back in self._REALIZED_BACKS
        ]
        with ExitStack() as stack:
            if spy is not None:
                stack.enter_context(patch("services.broker_dailies.combine_realized_and_funding", new=spy))
            result = await _derive_with_real_combine(
                db,
                venue="binance",
                realized=realized,
                funding=[],
                now=now,
                transfers=_transfers,
                real_flow_rows=True,
            )
        return result, calls

    @pytest.mark.asyncio
    async def test_the_binance_flow_fetch_starts_at_the_epoch(self) -> None:
        now = datetime.now(timezone.utc)
        db = _BoundsDb()

        result, calls = await self._run(db, now)

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert {kind for kind, _ in calls} == {"deposits", "withdrawals"}, calls
        # Binance has no known flow cap: the derive asks for the whole history.
        for kind, since_ms in calls:
            assert since_ms == 0, (kind, since_ms)

    @pytest.mark.asyncio
    async def test_a_deposit_older_than_the_first_income_day_reaches_no_combine_and_opens_no_day(
        self,
    ) -> None:
        import services.broker_dailies as broker_dailies

        now = datetime.now(timezone.utc)
        today = now.date()
        first_income_day = _day(today, 80)
        real_combine = broker_dailies.combine_realized_and_funding
        seen: list[tuple[dict[str, Any], pd.Series]] = []

        def _spy(*args: Any, **kwargs: Any) -> Any:
            out = real_combine(*args, **kwargs)
            seen.append((kwargs, out[0]))
            return out

        db = _BoundsDb()

        result, _calls = await self._run(db, now, spy=_spy)

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert len(seen) == 1
        kwargs, combined = seen[0]
        # The 200-day-old deposit never reaches the combiner (the clip day is the first income day,
        # and no mark exists), so it cannot open the series.
        flow_days = [str(f[0])[:10] for f in kwargs.get("external_flows") or []]
        assert all(d >= first_income_day for d in flow_days), flow_days
        assert combined.index[0].date().isoformat() == first_income_day
        upserted = _upserted_days(db)
        assert upserted, "the derive wrote no row"
        assert upserted[0] == first_income_day

    @staticmethod
    async def _run_with_unpriced_coin_deposit(deposit_back: int) -> Any:
        """A Binance derive (real converter, empty price index) whose only transfer is a deposit of a
        non-stable coin ``deposit_back`` days back. The coin has no same-day close, so the converter
        refuses it if it is ever asked to value the row. The first income day is 80 days back."""
        now = datetime.now(timezone.utc)
        today = now.date()
        row = {**_deposit_row(deposit_back, today), "currency": "OBSCURECOIN", "amount": 12.0}

        async def _transfers(
            _exchange: Any, kind: str, _since_ms: int, _until_ms: int
        ) -> list[dict[str, Any]]:
            return [dict(row)] if kind == "deposits" else []

        realized = [
            _realized("binance", _day(today, back), 50.0 if back % 40 else -30.0)
            for back in TestBinanceFlowsAreClippedAtTheSeriesStart._REALIZED_BACKS
        ]
        return await _derive_with_real_combine(
            _BoundsDb(),
            venue="binance",
            realized=realized,
            funding=[],
            now=now,
            transfers=_transfers,
            real_flow_rows=True,
        )

    @pytest.mark.asyncio
    async def test_a_pre_series_deposit_with_no_resolvable_price_does_not_refuse_the_derive(self) -> None:
        """SF-M1: the clip drops a flow dated before the series, so a pre-series non-stable deposit
        whose close cannot be resolved must not refuse the derive first (the converter raises
        ``NavReconstructionError`` on it). RED before the fix: the derive ended FAILED, permanent."""
        result = await self._run_with_unpriced_coin_deposit(deposit_back=200)

        assert result.outcome == DispatchOutcome.DONE, result.error_message

    @pytest.mark.asyncio
    async def test_an_in_series_deposit_with_no_resolvable_price_still_refuses_the_derive(self) -> None:
        """SF-M1 control: a non-stable flow dated INSIDE the series (day 40, after the first income day
        at day 80) with no close is still refused by name; the pre-filter must not widen into a silent
        drop of a flow the series needs."""
        result = await self._run_with_unpriced_coin_deposit(deposit_back=40)

        assert result.outcome == DispatchOutcome.FAILED
        assert result.error_kind == "permanent"
        assert "flow valuation failed structurally" in (result.error_message or "")

    @pytest.mark.asyncio
    async def test_a_stored_row_older_than_the_reach_survives_a_binance_derive(self) -> None:
        now = datetime.now(timezone.utc)
        today = now.date()
        stored_day = _day(today, 100)
        db = _BoundsDb()
        db.csv[(STRATEGY, stored_day)] = _STORED

        result, _calls = await self._run(db, now)

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert db.csv.get((STRATEGY, stored_day)) == _STORED

    @pytest.mark.asyncio
    async def test_binance_passes_no_realized_reach(self) -> None:
        """Both Binance streams share one start, so the OKX realized-reach trim is not reused: old
        funding (a shape the shared walk start keeps a real Binance read from producing) still opens
        the series. Fails if ``realized_reach_start`` is passed on Binance.

        Phase 274 review round 2 (R2-H1): a Binance derive writes no day older than its 85-day write
        floor, so the series the combiner returns is read through a spy on the real combiner, not
        off the stored rows (the rows older than the floor are, by design, never written)."""
        import services.broker_dailies as broker_dailies

        now = datetime.now(timezone.utc)
        today = now.date()
        realized, funding = _old_funding_inputs("binance", today)
        db = _BoundsDb()
        real_combine = broker_dailies.combine_realized_and_funding
        seen: list[tuple[dict[str, Any], pd.Series]] = []

        def _spy(*args: Any, **kwargs: Any) -> Any:
            out = real_combine(*args, **kwargs)
            seen.append((kwargs, out[0]))
            return out

        with patch("services.broker_dailies.combine_realized_and_funding", new=_spy):
            result = await _derive_with_real_combine(
                db, venue="binance", realized=realized, funding=funding, now=now
            )

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert len(seen) == 1
        kwargs, combined = seen[0]
        assert kwargs.get("realized_reach_start") is None
        assert combined.index[0].date().isoformat() == _day(today, 113)
        assert all(d >= _day(today, INCOME_REACH_DAYS) for d in _upserted_days(db))


class TestDropBinanceFlowsBeforeTheSeries:
    """Phase 274 gap closure (plan check revision 1, W2): each arm of the pure clip helper
    ``job_worker._drop_binance_flows_before_the_series`` has a direct case, on fixed ISO dates with no
    clock, and every expected day is a literal. The derive and composite gates prove the helper is
    WIRED; these prove each arm of it can fail on its own."""

    @staticmethod
    def _flow(day: str, amount: float = 5000.0) -> Any:
        from services.external_flows import ExternalFlow

        return ExternalFlow(day, amount)

    @staticmethod
    def _instant(day: str, amount: float = 5000.0) -> Any:
        from services.external_flows import FlowInstant

        return FlowInstant(int(datetime.fromisoformat(f"{day}T12:00:00+00:00").timestamp() * 1000), day, amount)

    def test_a_funding_day_before_the_first_realized_day_opens_the_series(self) -> None:
        from services.job_worker import _drop_binance_flows_before_the_series

        flows = [self._flow("2026-09-03")]
        instants = [self._instant("2026-09-03")]

        kept = _drop_binance_flows_before_the_series(
            flows,
            instants,
            realized=[_realized("binance", "2026-09-05", 10.0)],
            funding=[_funding("2026-09-01", -1.0)],
            first_mark_day=None,
        )

        # The clip day is 2026-09-01 (the funding-only day opens a Binance series), so the flow on
        # 2026-09-03 and its instant stay.
        assert [f.utc_day_iso for f in kept or []] == ["2026-09-03"]
        assert [i.day for i in instants] == ["2026-09-03"]

    def test_a_flow_on_the_clip_day_is_kept(self) -> None:
        from services.job_worker import _drop_binance_flows_before_the_series

        flows = [self._flow("2026-09-04"), self._flow("2026-09-05")]
        instants = [self._instant("2026-09-04"), self._instant("2026-09-05")]

        kept = _drop_binance_flows_before_the_series(
            flows,
            instants,
            realized=[_realized("binance", "2026-09-05", 10.0)],
            funding=[],
            first_mark_day=None,
        )

        assert [f.utc_day_iso for f in kept or []] == ["2026-09-05"]
        assert [i.day for i in instants] == ["2026-09-05"]

    def test_no_pnl_day_and_no_mark_clips_nothing(self) -> None:
        from services.job_worker import _drop_binance_flows_before_the_series

        flows = [self._flow("2026-03-01"), self._flow("2026-09-01")]
        instants = [self._instant("2026-03-01"), self._instant("2026-09-01")]

        kept = _drop_binance_flows_before_the_series(
            flows, instants, realized=[], funding=[], first_mark_day=None
        )

        assert kept == flows
        assert [i.day for i in instants] == ["2026-03-01", "2026-09-01"]

    def test_the_instants_list_is_filtered_in_place_and_stays_the_same_object(self) -> None:
        from services.job_worker import _drop_binance_flows_before_the_series

        flows = [self._flow("2026-09-01"), self._flow("2026-09-03"), self._flow("2026-09-06")]
        instants = [self._instant("2026-09-01"), self._instant("2026-09-03"), self._instant("2026-09-06")]
        caller_list = instants

        kept = _drop_binance_flows_before_the_series(
            flows,
            instants,
            realized=[_realized("binance", "2026-09-05", 10.0)],
            funding=[],
            first_mark_day="2026-09-02",
        )

        # The mark half: 2026-09-03 is before the first P&L day (2026-09-05) and is kept because the
        # first mark (2026-09-02) is earlier. 2026-09-01 is before both and is dropped.
        assert instants is caller_list
        assert [i.day for i in caller_list] == ["2026-09-03", "2026-09-06"]
        assert [f.utc_day_iso for f in kept or []] == ["2026-09-03", "2026-09-06"]


# --------------------------------------------------------------------------------------
# The switched path: build_switched_series bounds its USD-side funding by bills_from_day
# --------------------------------------------------------------------------------------


def _nov(day: int, amount: float = -5.0) -> dict[str, Any]:
    """A USD funding row at 08:00 UTC on 2026-11-``day``."""
    return {"amount": amount, "timestamp": datetime(2026, 11, day, 8, 0, tzinfo=timezone.utc)}


class TestSwitchedBuilderBoundsUsdFunding:
    """Each arm keeps S inside the window (``bills_from_day`` at or before S and at or before the
    first USD P&L day, as a real bills read guarantees); otherwise the USD segment is skipped both
    before and after the fix and the arm is vacuous."""

    def test_pre_reach_usd_funding_does_not_open_the_usd_run(self) -> None:
        bounded = _ok(_build(bills_from_day="2026-11-09", funding_rows=[_nov(3), _nov(8)]))
        never_had_it = _ok(_build(bills_from_day="2026-11-09", funding_rows=[]))
        usd_days = _iso(bounded.usd_returns.index)
        assert usd_days, "no USD run"
        assert usd_days[0] >= "2026-11-09", usd_days[0]
        # Dropping the rows is the same as never having them (usd_full_history is fixed here).
        assert _by_day(bounded.headline) == _by_day(never_had_it.headline)

    def test_the_r2_02_early_run_is_bounded_too(self) -> None:
        kwargs: dict[str, Any] = {
            "usd_marks": _r2_marks(13),
            "mixed_from_day": _R2_FIRST_COIN_BILL,
            "bills_from_day": "2026-11-05",
        }
        bounded = _ok(_r2_build(**kwargs, funding_rows=[_nov(2)]))
        never_had_it = _ok(_r2_build(**kwargs, funding_rows=[]))
        usd_days = _iso(bounded.usd_returns.index)
        assert usd_days, "no USD run"
        assert usd_days[0] >= "2026-11-05", usd_days[0]
        assert _by_day(bounded.headline) == _by_day(never_had_it.headline)

    def test_only_pre_reach_usd_funding_leaves_no_usd_history(self) -> None:
        result = _ok(
            _build(
                split=SplitPnl(usd_by_day={}, coin_by_day={"2026-11-20": -0.0009}),
                bills_from_day="2026-11-10",
                funding_rows=[_nov(5)],
            )
        )
        assert len(result.usd_returns) == 0
        assert _iso(result.headline.index)[0] == "2026-11-15"

    def test_funding_on_the_reach_day_stays(self) -> None:
        """A pin against an off-by-one: funding ON ``bills_from_day`` is inside the reach."""
        result = _ok(_build(bills_from_day="2026-11-09", funding_rows=[_nov(9)]))
        assert _iso(result.usd_returns.index)[0] == "2026-11-09"


class TestSwitchedDeriveKeepsPreReachRows:
    @pytest.mark.asyncio
    async def test_pre_reach_usd_funding_writes_no_row_before_the_reach(self) -> None:
        cal = Calendar.now()
        reach = cal.day(REACH_DAYS)
        old = datetime.combine(
            cal.today - timedelta(days=100), datetime.min.time(), tzinfo=timezone.utc
        ) + timedelta(hours=8)
        day_before_reach = datetime.combine(
            cal.today - timedelta(days=REACH_DAYS + 1), datetime.min.time(), tzinfo=timezone.utc
        ) + timedelta(hours=8)
        # Day -10 has no stored BTC close, so it is withheld: the reconcile must delete it, which
        # forces a delete and makes the delete-bound assertions below run.
        closes = founder_closes(cal).drop(pd.Timestamp(cal.day(10)))
        capture = await run_switched_derive(
            cal=cal,
            funding=[
                {"timestamp": old, "amount": -3.0},
                {"timestamp": day_before_reach, "amount": -1.0},
            ],
            closes=closes,
        )

        assert capture.result is not None
        assert capture.result.outcome == DispatchOutcome.DONE, capture.result.error_message
        written = [r["date"] for r in capture.csv_rows]
        assert written, "the derive wrote no csv_daily_returns row"
        assert all(d >= reach for d in written), [d for d in written if d < reach]
        csv_deletes = [d for d in capture.deletes if d["table"] == "csv_daily_returns"]
        assert csv_deletes, "no reconcile delete was issued"
        for record in csv_deletes:
            filters = record["filters"]
            assert filters["gte:date"] >= reach, filters
            assert filters["in:date"] and all(d >= reach for d in filters["in:date"]), filters


class TestMarkedDeriveKeepsTheFirstMarkRow:
    """WR-01: once the reach passes a strategy's first NAV mark, ``apply_marks`` gives that day no
    return row and names it ``covered_from``, so the reconcile span reached it and deleted its stored
    row, which is older than the reach.

    The marks hold 100,000 from today-100 and collapse to 100 from today-50, so the days after the
    collapse are tiny-base: absent from the payload, so the reconcile MUST delete their stored rows.
    That forces a delete, which makes every delete-bound assertion below actually run."""

    @pytest.mark.asyncio
    async def test_a_stored_first_mark_row_older_than_the_reach_survives(self) -> None:
        now = datetime.now(timezone.utc)
        today = now.date()
        reach = _day(today, REACH_DAYS)
        realized, funding = _old_funding_inputs("okx", today)
        first_mark_day = _day(today, 100)
        tiny_day = _day(today, 30)
        db = _BoundsDb()
        db.csv[(STRATEGY, first_mark_day)] = _STORED
        db.csv[(STRATEGY, tiny_day)] = _STORED + 1
        nav = 100000.0
        for back in range(100, 0, -1):
            seed_mark(db, _day(today, back), nav if back > 50 else 100.0)
            nav += 10.0

        result = await _derive_with_real_combine(
            db, venue="okx", realized=realized, funding=funding, now=now, stored_marks=True
        )

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert db.csv.get((STRATEGY, first_mark_day)) == _STORED
        # The forced delete ran: the in-span tiny-base day's stored row is gone.
        assert (STRATEGY, tiny_day) not in db.csv
        # No delete names the first mark day. The marks state every day after it, including the
        # ones older than the reach, so the span may start the day after it but never on it.
        assert db.delete_bounds, "no reconcile delete was issued"
        assert reach > first_mark_day
        for bound in db.delete_bounds:
            assert bound["gte"] is not None and bound["gte"] > first_mark_day, bound
            assert bound["in"] and all(d > first_mark_day for d in bound["in"]), bound
        assert db.csv_deletes
        for record in db.csv_deletes:
            assert first_mark_day not in record["days"], record


class TestOkxBillsReachDay:
    """WR-02: the reach day pinned on literal instants, so a helper that is a day early or late
    fails here. The oracle is typed from the calendar, never read back from the helper."""

    @pytest.mark.parametrize(
        ("now", "expected"),
        [
            (datetime(2026, 11, 28, 5, 30, tzinfo=timezone.utc), "2026-08-27"),
            (datetime(2026, 11, 28, 23, 59, 59, tzinfo=timezone.utc), "2026-08-27"),
            (datetime(2026, 11, 29, 0, 0, 0, tzinfo=timezone.utc), "2026-08-28"),
        ],
    )
    def test_the_reach_is_the_utc_day_93_days_back(self, now: datetime, expected: str) -> None:
        assert _okx_bills_reach_day(now) == expected


async def _derive_nightly_marked(
    first_back: int, *, gap_after_first: int = 0, stale_back: int | None = None
) -> tuple[_BoundsDb, date]:
    """Round 2 (R2-01, R2-02): the state a NIGHTLY derive meets. A funding record sits ON the reach
    day, the first mark is ``first_back`` days back with a stored row on it, and the marks then run
    daily to yesterday, after an optional gap of ``gap_after_first`` unmarked days."""
    now = datetime.now(timezone.utc)
    today = now.date()
    realized, funding = _old_funding_inputs("okx", today)
    funding.append(_funding(_day(today, REACH_DAYS), -0.5))
    db = _BoundsDb()
    first = _day(today, first_back)
    db.csv[(STRATEGY, first)] = _STORED
    if stale_back is not None:
        db.csv[(STRATEGY, _day(today, stale_back))] = 0.5
    nav = 100000.0
    seed_mark(db, first, nav)
    for back in range(first_back - 1 - gap_after_first, 0, -1):
        nav += 10.0
        seed_mark(db, _day(today, back), nav)
    result = await _derive_with_real_combine(
        db, venue="okx", realized=realized, funding=funding, now=now, stored_marks=True
    )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return db, today


class TestNightlyFirstMarkRow:
    """R2-01: the night the reach day EQUALS the first mark day is the night a nightly derive meets
    first, so the first mark's stored row must survive it (and every later night). Phase 309 D-02: a
    row on a gap day older than the archive floor is frozen too. The next mark's return owns that gap
    (D-05), and the reconcile cleared it on the nights the day was inside the window (pinned by
    ``test_nav_marks_derive_apply`` ``test_a_stale_realized_row_inside_the_marked_span_is_deleted``)."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("first_back", [REACH_DAYS + 7, REACH_DAYS + 1, REACH_DAYS])
    async def test_the_first_mark_row_survives_the_reach_reaching_it(self, first_back: int) -> None:
        db, today = await _derive_nightly_marked(first_back)
        assert db.csv.get((STRATEGY, _day(today, first_back))) == _STORED

    @pytest.mark.asyncio
    async def test_a_gap_row_older_than_the_floor_after_an_old_first_mark_is_frozen(self) -> None:
        db, today = await _derive_nightly_marked(REACH_DAYS + 7, gap_after_first=3, stale_back=REACH_DAYS + 5)
        assert db.csv.get((STRATEGY, _day(today, REACH_DAYS + 5))) == 0.5
        assert db.csv.get((STRATEGY, _day(today, REACH_DAYS + 7))) == _STORED


class TestBinanceNightlyFirstMarkRow:
    """Phase 274 review CR-01: the OKX first-mark guard (R2-01) is OKX-only, so a Binance key's
    stored first-mark row was deleted the night the 85-day income reach passed it, and no later
    night can restore it (the venue no longer serves that day's income). The write floor and the
    span are bounded by the walk's first UTC day for Binance, exactly as OKX bounds them by the
    archive floor. The reach is typed here as a literal 85, never read back from the code."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("first_back", [INCOME_REACH_DAYS + 7, INCOME_REACH_DAYS + 1, INCOME_REACH_DAYS])
    async def test_the_first_mark_row_survives_the_income_reach_reaching_it(self, first_back: int) -> None:
        now = datetime.now(timezone.utc)
        today = now.date()
        realized = [
            _realized("binance", _day(today, back), pnl)
            for back, pnl in ((INCOME_REACH_DAYS, 120.0), (70, -60.0), (50, 90.0), (30, 40.0), (10, -20.0), (2, 30.0))
        ]
        funding = [_funding(_day(today, INCOME_REACH_DAYS), -0.5), _funding(_day(today, 60), -1.0)]
        db = _BoundsDb()
        first = _day(today, first_back)
        db.csv[(STRATEGY, first)] = _STORED
        nav = 100000.0
        seed_mark(db, first, nav)
        for back in range(first_back - 1, 0, -1):
            nav += 10.0
            seed_mark(db, _day(today, back), nav)

        result = await _derive_with_real_combine(
            db, venue="binance", realized=realized, funding=funding, now=now, stored_marks=True
        )

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        assert db.csv.get((STRATEGY, first)) == _STORED
        for record in db.csv_deletes:
            assert first not in record["days"], record


def _nav_by_back(first_mark_back: int, deposit_back: int) -> dict[int, float]:
    """The NAV the fixture seeds for each marked day, keyed by days back: 100000 rising 10 a day from
    ``first_mark_back``, stepping a further 5000 on ``deposit_back``. The expected rows below are
    computed from this dict, never read back from the code under test."""
    nav = 100000.0
    out: dict[int, float] = {}
    for back in range(first_mark_back, 0, -1):
        nav += 10.0 + (5000.0 if back == deposit_back else 0.0)
        out[back] = nav
    return out


class TestBinanceMarksOwnedDayOlderThanTheFlowFloor:
    """Phase 274 review round 2, R2-H1 (lineage name: ``flow floor`` is no longer a flow bound).
    A Binance derive never rewrites or names a marks-owned day older than the income walk's first
    day (the 85-day reach), because the realized read cannot see a day older than it. The stored row
    survives through the write floor (``_binance_write_floor_day``) alone.

    CORRECTED 2026-12-10 (274 gap closure): flows are fetched from the beginning of history again, so
    the deposit IS fetched and netted on the day it falls on; the row is protected by the write floor,
    not by a missing flow. The class name is kept as lineage. A deposit inside the reach is still
    netted out of the day's return. The reach is typed here as a literal 85, never read back from the
    code."""

    @staticmethod
    async def _run(
        deposit_back: int, first_mark_back: int, unmarked: Sequence[int] = ()
    ) -> tuple[Any, _BoundsDb, str]:
        now = datetime.now(timezone.utc)
        today = now.date()
        deposit_day = _day(today, deposit_back)
        deposit = _deposit_row(deposit_back, today)
        deposit_instant_ms = int(datetime.fromisoformat(str(deposit["timestamp"])).timestamp() * 1000)

        async def _transfers(
            _exchange: Any, kind: str, since_ms: int, _until_ms: int
        ) -> list[dict[str, Any]]:
            # Honours ``since`` exactly as the real fetch does.
            if kind == "deposits" and deposit_instant_ms >= since_ms:
                return [dict(deposit)]
            return []

        realized = [
            _realized("binance", _day(today, back), pnl)
            for back, pnl in ((INCOME_REACH_DAYS, 120.0), (70, -60.0), (50, 90.0), (30, 40.0), (2, 30.0))
        ]
        db = _BoundsDb()
        db.csv[(STRATEGY, deposit_day)] = _STORED
        for back, nav in _nav_by_back(first_mark_back, deposit_back).items():
            if back not in unmarked:
                seed_mark(db, _day(today, back), nav, venue="binance")
        result = await _derive_with_real_combine(
            db,
            venue="binance",
            realized=realized,
            funding=[],
            now=now,
            stored_marks=True,
            transfers=_transfers,
            real_flow_rows=True,
        )
        return result, db, deposit_day

    @pytest.mark.asyncio
    async def test_a_deposit_day_older_than_the_flow_floor_keeps_its_stored_row(self) -> None:
        result, db, deposit_day = await self._run(deposit_back=88, first_mark_back=92)

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        # Without the write floor the derive rewrites this stored row (the realized read cannot see it).
        assert db.csv.get((STRATEGY, deposit_day)) == _STORED
        floor = _day(datetime.now(timezone.utc).date(), INCOME_REACH_DAYS)
        assert all(d >= floor for d in _upserted_days(db)), _upserted_days(db)
        for record in db.csv_deletes:
            assert deposit_day not in record["days"], record

    @pytest.mark.asyncio
    async def test_a_deposit_day_inside_the_flow_floor_is_netted_out_of_the_return(self) -> None:
        result, db, deposit_day = await self._run(deposit_back=70, first_mark_back=92)

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        stored = db.csv.get((STRATEGY, deposit_day))
        assert stored is not None
        # NAV rose by 10 on a base of about 1.0e5, the 5000 deposit is a flow: about 1e-4, not 5e-2.
        assert abs(stored - 1.0e-4) < 5.0e-5, stored


class TestBinanceMarksGapAcrossTheIncomeReach:
    """Phase 274 review round 3, R3-H1 (VERIFICATION gap 1, SECURITY W-1). A Binance key whose marks
    skip nights across the 85-day line: the first mark after the gap spans a deposit made on a gap day
    older than the line. That deposit must be netted out of the row (the row is the NAV step net of
    the deposit), never booked as P&L. Expected values come from the fixture's own NAV dict
    (``_nav_by_back``), never from the code under test."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("gap", "deposit_back", "probe_back"),
        [
            pytest.param((88, 87, 86, 85, 84), 87, 83, id="five-night-gap"),
            pytest.param((86,), 86, 85, id="one-missed-night"),
        ],
    )
    async def test_the_first_mark_after_a_gap_does_not_book_a_gap_day_deposit_as_pnl(
        self, gap: tuple[int, ...], deposit_back: int, probe_back: int
    ) -> None:
        first_mark_back = 92
        result, db, _deposit_day = await TestBinanceMarksOwnedDayOlderThanTheFlowFloor._run(
            deposit_back, first_mark_back, unmarked=gap
        )

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        nav = _nav_by_back(first_mark_back, deposit_back)
        base = max(gap) + 1  # the last mark before the gap
        # nav_marks_apply rule 5: a flow on a gap day sits in the BASE (``base = level(p) + F_gap``)
        # and ``r = (M_d - base - F_d) / base``, so the deposit nets out of the numerator and is
        # added to the denominator.
        expected = (nav[probe_back] - nav[base] - 5000.0) / (nav[base] + 5000.0)
        row = db.csv.get((STRATEGY, _day(datetime.now(timezone.utc).date(), probe_back)))
        assert row is not None, "the first mark after the gap wrote no row"
        assert row == pytest.approx(expected, rel=1e-3)
        assert abs(row) < 1e-3, row

    @pytest.mark.asyncio
    async def test_control_a_deposit_inside_the_reach_on_a_gap_day_is_netted(self) -> None:
        """GREEN on HEAD by design: the deposit is on day 84, inside the old 85-day fetch bound, so
        the harness nets a fetched flow. It shows the RED arms above are not vacuous."""
        first_mark_back, deposit_back, probe_back = 92, 84, 83
        gap = (88, 87, 86, 85, 84)
        result, db, _deposit_day = await TestBinanceMarksOwnedDayOlderThanTheFlowFloor._run(
            deposit_back, first_mark_back, unmarked=gap
        )

        assert result.outcome == DispatchOutcome.DONE, result.error_message
        nav = _nav_by_back(first_mark_back, deposit_back)
        base = max(gap) + 1
        expected = (nav[probe_back] - nav[base] - 5000.0) / (nav[base] + 5000.0)  # rule 5, as above
        row = db.csv.get((STRATEGY, _day(datetime.now(timezone.utc).date(), probe_back)))
        assert row is not None
        assert row == pytest.approx(expected, rel=1e-3)
        assert abs(row) < 1e-3, row
