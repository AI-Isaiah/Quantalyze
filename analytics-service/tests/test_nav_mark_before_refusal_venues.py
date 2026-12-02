"""Phase 263 OKXREACHEDGES SC-4 - a refused Deribit derive keeps the balance reading it already made.

CONTEXT decision (SC-4): "Measure first, per venue ... Any confirmed loss is fixed the way 262 plan 03
fixed the ccxt venues: write the mark right after the equity read succeeds, once per derive, the tail
write skipped when the early one ran. One driven test per reachable refusal site, RED on the 262 code."

Why the mark must be stored BEFORE a refusal
--------------------------------------------
The NAV mark of the UTC day that just closed is write-once and is built from the equity read already
made. A CLOSED day can never be re-marked from a live balance (``api_key_nav_marks_label_chk`` ties
``mark_day`` to ``marked_at`` minus one day), and a Deribit equity snapshot cannot be re-read: the
account-summary call takes no date. Until this plan the Deribit branch wrote its mark only at the shared
tail, after the empty-ledger refusal, the cash-pass crawl, the completeness and scope gates, the ledger
valuation, the NAV reconstruction and the dormant kill-switch, so each refusal after a good summaries read
left a permanent hole. The Deribit branch now calls the writer once, right after its four equity
assignments, and the tail skips its own call when that ran.

Per-venue verdicts of the SC-4 measurement (one line each; the tables are in 263-04-SUMMARY.md)
-----------------------------------------------------------------------------------------------
* Deribit: confirmed loss on five reachable sites plus one dormant config site. FIXED HERE.
* MT5: confirmed loss on three reachable sites. Fixed in 263-05. Its two server-clock refusals keep
  refusing before any write: the founder's 155.1 D-01 rule, kept by the founder's ruling of 2026-12-01
  ("Keep refusing (Recommended)").
* sFOX: a confirmed loss on every reachable post-read site (CONTEXT's CORRECTED "SC-4 sFOX" bullet:
  nothing in the product re-marks a missed day). Fixed in 263-07.

sFOX (Phase 263 SC-4, plan 263-07)
----------------------------------
CONTEXT's CORRECTED "SC-4 sFOX" bullet (2026-12-01): "Recoverable" is true of the venue's data, not of the
product. Nothing re-marks a missed day, and ``apply_marks`` with a missing sFOX mark returns that day in
``mark_gap_days``, so sFOX is a confirmed loss wherever a refusal sits after its equity read. sFOX's mark nav
is the last observed ``usd_value``, which exists only once ``_sfox_rows_to_usd_value_series`` has parsed the
balance-history rows, so the early write sits AFTER that parse and BEFORE the transactions crawl. It sits
OUTSIDE every crawl ``try:`` on purpose: a ``TimeoutError`` raised by the write would otherwise be reported as
a crawl timeout (a transient retry with a misleading message). With no observed NAV (a failed or unparseable
balance-history read, or an empty history whose terminal is a 0.0 default, not a reading) nothing is written
early. The oracle rule is this module's own: the clock is ``T_0010`` (2026-03-02 00:10:30Z), the expected mark
day is typed as the literal 2026-03-01, and the mark's nav is the fixture's last balance-history literal 1030.0.

What each class pins, and how it can fail
-----------------------------------------
``TestADeribitRefusalKeepsItsMark``: for the empty-ledger refusal, the cash-pass crawl timeout, the ledger
incomplete and scope refusals, the ledger valuation refusal, the NAV reconstruction refusal and the
kill-switch refusal, the derive ends in its usual refusal outcome AND exactly one mark was handed to
``write_nav_mark`` for the closed day, with the summaries read's nav. Fails (0 writes) if the writer is
only called at the tail, or if the early call is dropped. Every refusal arm also asserts the series
tables were neither written nor deleted, so the early write can never be mistaken for a derive that
persisted something.
``TestOneWritePerDeriveOnDeribit``: a clean derive writes the mark once and records no refusal; a derive
whose read the builder refuses (an unreadable session uPnL) ends DONE, writes nothing and records the
refusal exactly once. Fails (2 writes, 2 refusal records) if the tail call also runs after the early one.

Oracle rule: the clock is a literal instant (2026-03-09 00:10:30Z) and the expected mark day is typed as the
literal ``2026-03-08``, never computed by ``mark_day_for``. The mark's nav is the literal ``100000.0``, the
collapsed equity of this module's own account state. The write spy is a function-scoped recorder on
``services.job_worker.write_nav_mark``, so the tests see what the derive hands the writer and need no
database.

PROOF-01 (each guard neutered ALONE from a byte backup, its named arms go RED, restored, GREEN)
------------------------------------------------------------------------------------------------
| id | guard | neuter | arms that go RED |
|----|-------|--------|------------------|
| N1 | the early call in the Deribit branch | delete its two statements | every ``TestADeribitRefusalKeepsItsMark`` arm; the once-per-derive arms stay GREEN (measured 2026-12-01: 8 failed, 14 passed) |
| N2 | the ``_nav_mark_written_early`` tail guard | make the guard's condition ``True`` | both ``TestOneWritePerDeriveOnDeribit`` arms, 262's two ``TestOneWritePerDerive`` arms and 262's good-retry arm (measured 2026-12-01: 5 failed, 17 passed) |

sFOX (plan 263-07, measured 2026-12-01 on the five sFOX classes plus tests/test_nav_mark_before_refusal.py: 25 tests)
| id | guard | neuter | arms that go RED |
|----|-------|--------|------------------|
| N1 | the sFOX early call | the guard's condition ``False`` | the five ``TestAnSfoxRefusalKeepsItsMark`` arms (5 failed, 20 passed); the tail still writes, so every other arm stays GREEN |
| N2 | the writer's stored-mark condition | remove ``"sfox"`` | ``test_an_untrustworthy_retry_records_no_refusal`` (1 failed, 24 passed) |
| N3 | the observed-NAV guard | the guard's condition ``True`` | ``test_an_empty_history_writes_no_early_mark`` (1 failed, 24 passed) |
| N4 | the ``_nav_mark_written_early`` tail guard | the guard's condition ``True`` | both clean-derive cases, the refused-read arm, both sFOX retry arms and 262's three arms ``TestOneWritePerDerive`` x2 and the good-retry arm (8 failed, 17 passed) |
| N5 | the call's placement | move the whole early block into the transactions ``try:`` | ``test_a_timeout_on_the_mark_write_is_not_a_crawl_timeout`` (1 failed, 24 passed) |
No code neuter reaches ``test_an_unparseable_nav_writes_no_mark`` (the parse refusal returns before the early call), so its assertions were proven by a fixture variant with finite rows: the derive completes and writes, and the write and crawl assertions both fail. On the pre-plan code seven of the thirteen arms are RED: the five refusal arms (0 writes), the untrustworthy retry, and the unparseable-NAV arm (the transactions crawl was awaited before the parse).
"""
from __future__ import annotations

import asyncio
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from services import job_worker, nav_marks
from services.deribit_ingest import (
    DeribitNativeAccountState,
    LedgerCompletenessError,
    ScopeAuthError,
)
from services.deribit_txn import LedgerValuationError
from services.job_worker import DispatchOutcome, run_derive_broker_dailies_job
from services.native_nav import InceptionReconciliationError, UnmarkableCurrencyError
from services.nav_twr import NavReconstructionError
from services.sfox_read import SfoxCrawlTruncatedError
from tests.test_mtm_single_key import (
    _SMOOTHED_HEADLINE_CONFIG,
    _apply,
    _base_patches,
    _cash_series,
    _ctx,
    _ledger_meta,
    _report,
    _stub_native_ledger,
)
from tests.test_mt5_derive_branch import (
    _BTC_SCALE,
    _CLOCK_NOW,
    _CLOSE_DAY,
    _FROZEN_NOW,
    _FakeMt5Transport,
    _btc_closes_on,
    _canonical_deals,
    _clock_derive_env,
    _clock_transport,
    _epoch,
    _planted_server_hash,
    _recording_page,
    _scaled_deals,
)
from tests.test_mt5_derive_branch import _build_ctx as _mt5_build_ctx
from tests.test_mt5_derive_branch import _job as _mt5_job
from tests.test_mt5_derive_branch import _patches as _mt5_patches
from tests.test_mt5_derive_branch import _reset_mt5_terminal_locks  # noqa: F401  (autouse: clears the terminal registry)
from tests.test_nav_marks_derive_apply import KEY, STRATEGY, USER, StrategyDb, route_csv, seed_mark
from tests.test_nav_marks_writer import T_0010, _key_inputs, route_marks
from tests.test_sfox_reconstruct import _apply as _sfox_apply
from tests.test_sfox_reconstruct import _bh_row, _ms, _sfox_branch_patches, _sfox_ctx
from tests.test_flow_price_store import FlowPricesTable, route_flow_prices

#: The derive's clock: 00:10:30Z on the 9th, so the closed (labelled) day is the literal 8th.
NOW = datetime(2026, 3, 9, 0, 10, 30, tzinfo=timezone.utc)
MARK_DAY = "2026-03-08"
#: The collapsed USD equity of ``_account_state`` below, and so the mark's nav.
NAV = 100000.0


@dataclass
class Run:
    """What one derive did: its result, every capture, both spies."""

    result: Any = None
    capture: dict[str, Any] = field(default_factory=dict)
    db: StrategyDb = field(default_factory=StrategyDb)
    writes: list[dict[str, Any]] = field(default_factory=list)
    refusal_record: AsyncMock = field(default_factory=AsyncMock)
    clear_record: AsyncMock = field(default_factory=AsyncMock)


def _account_state(*, upnl_unreadable: bool = False) -> DeribitNativeAccountState:
    """One BTC at an index of 100000 and a wallet equal to the equity, so the open profit is exactly 0.0
    and the collapsed USD equity (the mark's nav) is the literal ``NAV``."""
    return DeribitNativeAccountState(
        native_equity={"BTC": 1.0},
        native_upnl={},
        collapsed_equity_usd=NAV,
        collapsed_upnl_usd=0.0,
        balance_error=False,
        upnl_unreadable=upnl_unreadable,
        native_options_value={},
        native_balance={"BTC": 1.0},
        index_usd_snapshot={"BTC": 100000.0},
    )


async def _derive_deribit(
    monkeypatch: pytest.MonkeyPatch,
    *,
    state: DeribitNativeAccountState | None = None,
    empty_ledger: bool = False,
    ledger_raises: BaseException | None = None,
    complete_raises: BaseException | None = None,
    combine_raises: BaseException | None = None,
    config: dict[str, Any] | None = None,
    stored_nav: float | None = None,
) -> Run:
    """Run the real Deribit derive (strategy mode, NAV path) past the summaries read.

    A private COPY of ``run_deribit``'s patch list (tests/test_nav_marks_derive_apply.py), with no marks
    seeded: ``ledger_raises`` makes the cash-pass ledger build raise (a crawl timeout or a valuation
    error), ``complete_raises`` makes the completeness gate raise, ``combine_raises`` makes the native
    combine raise, ``empty_ledger`` returns a complete report with ZERO return rows, ``config`` pins the
    strategy's ``returns_denominator_config``. ``_utc_now`` is ``NOW``. The writer is a recording spy that
    returns the row it was handed, like conftest's default, except that ``stored_nav`` (plan 263-05) seeds the
    closed day's already-stored mark and the spy is then write-once like the real writer: it returns that row."""
    monkeypatch.delenv("SMOOTHED_MTM_ENABLED", raising=False)
    run = Run()
    strategy_row: dict[str, Any] = {"id": STRATEGY, "user_id": USER, "asset_class": "crypto"}
    if config is not None:
        strategy_row["returns_denominator_config"] = config
    ctx, run.capture = _ctx(strategy_row=strategy_row)
    ctx.key_row = {"id": KEY, "user_id": USER, "exchange": "deribit"}
    route_flow_prices(route_csv(route_marks(ctx, run.db), run.db), FlowPricesTable())
    if stored_nav is not None:
        seed_mark(run.db, MARK_DAY, stored_nav, key=KEY, venue="deribit", open_pnl=0.0, native_unit=None)

    def _write_recorder(
        _supabase: Any, read: nav_marks.MarkRead, *, api_key_id: str, allocator_id: str
    ) -> nav_marks.StoredMark:
        run.writes.append({"read": read, "api_key_id": api_key_id, "allocator_id": allocator_id})
        if (api_key_id, read.mark_day.isoformat()) in run.db.marks:
            return nav_marks._parse_stored(run.db.marks[(api_key_id, read.mark_day.isoformat())])
        return nav_marks.StoredMark(
            mark_day=read.mark_day.isoformat(),
            marked_at=read.marked_at.isoformat(),
            venue=read.venue,
            nav_usd=read.nav_usd,
            open_pnl_usd=read.open_pnl_usd,
            nav_native=read.nav_native,
            native_unit=read.native_unit,
        )

    monkeypatch.setattr(job_worker, "write_nav_mark", _write_recorder)
    run.refusal_record = AsyncMock(wraps=job_worker._record_nav_mark_refusal)

    report = _report(has_option_activity=False)
    if empty_ledger:
        report = replace(report, total_return_rows=0)
    ledger_mock: AsyncMock = (
        AsyncMock(side_effect=ledger_raises)
        if ledger_raises is not None
        else AsyncMock(return_value=(_stub_native_ledger(), report))
    )
    combine_mock: MagicMock = (
        MagicMock(side_effect=combine_raises)
        if combine_raises is not None
        else MagicMock(return_value=(_cash_series(), _ledger_meta()))
    )
    patches = _base_patches(
        ctx,
        key_mode=False,
        ledger_mock=ledger_mock,
        combine_mock=combine_mock,
        state_spy=AsyncMock(return_value=state or _account_state()),
    ) + [
        patch("services.job_worker._utc_now", new=MagicMock(return_value=NOW)),
        patch(
            "services.deribit_flow_prices.db_execute",
            new=AsyncMock(side_effect=lambda fn: fn()),
        ),
        patch("services.job_worker._record_nav_mark_refusal", new=run.refusal_record),
    ]
    if complete_raises is not None:
        patches.append(
            patch(
                "services.deribit_ingest.assert_ledger_complete",
                new=MagicMock(side_effect=complete_raises),
            )
        )
    with _apply(patches):
        run.result = await run_derive_broker_dailies_job(
            {"id": "j-drb", "kind": "derive_broker_dailies", "strategy_id": STRATEGY}
        )
    return run


def _assert_one_mark(run: Run, *, venue: str, mark_day: str, nav: float) -> None:
    """Exactly one write, for the literal closed day, with the literal nav, read at the summaries read."""
    assert len(run.writes) == 1, (
        f"expected exactly one mark written before the refusal, saw {len(run.writes)}"
    )
    (write,) = run.writes
    assert write["read"].venue == venue
    assert write["read"].mark_day.isoformat() == mark_day
    assert write["read"].nav_usd == nav
    assert write["read"].marked_at == NOW
    assert write["api_key_id"] == KEY
    assert write["allocator_id"] == USER


def _assert_no_series_written(run: Run) -> None:
    assert run.db.csv_upserts == [] and run.db.csv_deletes == [], (
        "a refused derive writes and deletes no csv_daily_returns row"
    )


class TestADeribitRefusalKeepsItsMark:
    @pytest.mark.asyncio
    async def test_an_empty_ledger_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_deribit(monkeypatch, empty_ledger=True)
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "ZERO return-bearing rows" in run.result.error_message
        _assert_one_mark(run, venue="deribit", mark_day=MARK_DAY, nav=NAV)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    async def test_a_cash_pass_crawl_timeout_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_deribit(monkeypatch, ledger_raises=asyncio.TimeoutError())
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "transient"
        assert "per-crawl wall-clock bound" in run.result.error_message
        _assert_one_mark(run, venue="deribit", mark_day=MARK_DAY, nav=NAV)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "exc",
        [LedgerCompletenessError("main x BTC incomplete"), ScopeAuthError("no subaccount token")],
        ids=["ledger-incomplete", "scope-auth"],
    )
    async def test_a_ledger_incomplete_or_scope_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch, exc: Exception
    ) -> None:
        run = await _derive_deribit(monkeypatch, complete_raises=exc)
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "ledger incomplete or unenumerable" in run.result.error_message
        _assert_one_mark(run, venue="deribit", mark_day=MARK_DAY, nav=NAV)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    async def test_a_ledger_valuation_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_deribit(
            monkeypatch, ledger_raises=LedgerValuationError("a coin cash row with no index")
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "ledger row unvaluable" in run.result.error_message
        _assert_one_mark(run, venue="deribit", mark_day=MARK_DAY, nav=NAV)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "exc",
        [
            UnmarkableCurrencyError(
                currency="BUIDL", venue="deribit", reason="no_usd_index", missing_day_count=4
            ),
            InceptionReconciliationError(currencies=["BTC"], venue="deribit", breach_ratio=3.2),
        ],
        ids=["unmarkable", "inception"],
    )
    async def test_a_nav_reconstruction_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch, exc: Exception
    ) -> None:
        run = await _derive_deribit(monkeypatch, combine_raises=exc)
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "NAV reconstruction refused structurally" in run.result.error_message
        _assert_one_mark(run, venue="deribit", mark_day=MARK_DAY, nav=NAV)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    async def test_the_dormant_smoothed_basis_kill_switch_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Reachable only by config (``pnl_basis`` pinned to ``smoothed_mtm`` with the flag off), but
        the equity was readable, so the mark is stored like every other site's."""
        run = await _derive_deribit(monkeypatch, config=_SMOOTHED_HEADLINE_CONFIG)
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "SMOOTHED_MTM_ENABLED" in run.result.error_message
        _assert_one_mark(run, venue="deribit", mark_day=MARK_DAY, nav=NAV)
        _assert_no_series_written(run)


class TestOneWritePerDeriveOnDeribit:
    @pytest.mark.asyncio
    async def test_a_clean_derive_writes_the_mark_once(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_deribit(monkeypatch)
        assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
        _assert_one_mark(run, venue="deribit", mark_day=MARK_DAY, nav=NAV)
        run.refusal_record.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_a_refused_mark_is_recorded_once_and_never_fails_the_derive(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """An unreadable session uPnL refuses the MARK (``upnl_unreadable``), never the derive, and the
        refusal is recorded once, not once by the early call and again by the tail."""
        clean = await _derive_deribit(monkeypatch)
        run = await _derive_deribit(monkeypatch, state=_account_state(upnl_unreadable=True))
        assert run.result.outcome == clean.result.outcome, run.result.error_message
        assert run.writes == []
        assert run.refusal_record.await_count == 1


# --------------------------------------------------------------------------------------------------
# MT5 (plan 263-05)
# --------------------------------------------------------------------------------------------------

#: The MT5 derive's clock is ``_FROZEN_NOW`` (2026-10-09 10:00Z), so the closed (labelled) day is the
#: literal 8th. Typed as a literal here, never computed by ``mark_day_for``.
MT5_NOW = _FROZEN_NOW
MT5_DAY = "2026-10-08"
MT5_KEY = "key-mt5"
MT5_OWNER = "u1"
#: The USD scaffold's account: equity 110_600 over a balance of 110_500, so the mark's nav is the literal
#: 110_600.0 and its open profit (equity minus balance) the literal 100.0.
MT5_USD_NAV = 110_600.0
MT5_USD_OPEN = 100.0
#: The BTC scaffold's account, in BTC: equity 0.4215 over a balance of 0.4213, priced at a close of 60000.0
#: on the closed day, so the native mark is 0.4215 BTC and 25290.0 USD, its open profit 0.0002 BTC.
MT5_BTC_NAV_NATIVE = 0.4215
MT5_BTC_CLOSE = 60000.0
MT5_BTC_NAV_USD = 25290.0
#: The BTC mark the first attempt of the day already stored: 0.40 BTC, so its nav differs from every read.
MT5_STORED_NAV_NATIVE = 0.40
MT5_STORED_NAV_USD = 24000.0


def _mt5_transport(*, btc: bool, extra_deals: list[dict[str, Any]] | None = None) -> _FakeMt5Transport:
    """The canonical deal ledger on a USD account (or its millionth-scaled copy on a BTC one), with
    ``extra_deals`` appended. The account read is the literal one the mark must be built from."""
    if btc:
        account: dict[str, Any] = {
            "equity": MT5_BTC_NAV_NATIVE, "balance": 0.4213, "currency": "BTC", "login": 123456
        }
        deals = _scaled_deals(_BTC_SCALE)
    else:
        account = {
            "equity": MT5_USD_NAV, "balance": 110_500.0, "currency": "USD", "login": 123456
        }
        deals = _canonical_deals()
    return _FakeMt5Transport(account=account, deals=deals + list(extra_deals or []))


async def _derive_mt5(
    monkeypatch: pytest.MonkeyPatch,
    *,
    btc: bool = False,
    extra_deals: list[dict[str, Any]] | None = None,
    deals: list[dict[str, Any]] | None = None,
    combine_raises: BaseException | None = None,
    closes_present: bool = True,
    stored_mark: bool = False,
) -> Run:
    """Run the real MT5 derive (strategy mode) past the account read.

    A private COPY of ``run_mt5``'s patch list (tests/test_nav_marks_derive_apply.py) on
    ``tests/test_mt5_derive_branch.py``'s ``_FakeMt5Transport`` and ``_build_ctx``: ``extra_deals`` are
    appended to the ledger, ``deals`` replaces it, ``combine_raises`` makes the deal-ledger combine raise,
    ``closes_present=False`` leaves the BTC closes empty (a BTC mark has nothing to price at, so the
    builder refuses it), ``stored_mark`` seeds the closed day's already-stored BTC row. The writer is a
    recording spy that is write-once like the real one: a seeded row is what it returns. ``_utc_now`` is
    ``MT5_NOW``."""
    monkeypatch.setenv("MT5_ENABLED", "true")
    run = Run()
    transport = _mt5_transport(btc=btc, extra_deals=extra_deals)
    if deals is not None:
        transport._deals = deals
    ctx, run.capture = _mt5_build_ctx(transport, asset_class="traditional")
    route_csv(route_marks(ctx, run.db), run.db)
    if stored_mark:
        seed_mark(
            run.db, MT5_DAY, MT5_STORED_NAV_USD, key=MT5_KEY, venue="mt5", open_pnl=0.0,
            native_unit="BTC", nav_native=MT5_STORED_NAV_NATIVE, open_pnl_native=0.0,
        )

    def _write_recorder(
        _supabase: Any, read: nav_marks.MarkRead, *, api_key_id: str, allocator_id: str
    ) -> nav_marks.StoredMark:
        run.writes.append({"read": read, "api_key_id": api_key_id, "allocator_id": allocator_id})
        if (api_key_id, read.mark_day.isoformat()) in run.db.marks:
            return nav_marks._parse_stored(run.db.marks[(api_key_id, read.mark_day.isoformat())])
        return nav_marks.StoredMark(
            mark_day=read.mark_day.isoformat(),
            marked_at=read.marked_at.isoformat(),
            venue=read.venue,
            nav_usd=read.nav_usd,
            open_pnl_usd=read.open_pnl_usd,
            nav_native=read.nav_native,
            native_unit=read.native_unit,
        )

    monkeypatch.setattr(job_worker, "write_nav_mark", _write_recorder)
    run.refusal_record = AsyncMock(wraps=job_worker._record_nav_mark_refusal)
    closes = _btc_closes_on((_CLOSE_DAY, MT5_BTC_CLOSE)) if (btc and closes_present) else None
    patches = _mt5_patches(ctx) + [
        patch("services.benchmark.read_btc_closes", new=AsyncMock(return_value=closes)),
        patch("services.job_worker._utc_now", new=MagicMock(return_value=MT5_NOW)),
        patch("services.job_worker._record_nav_mark_refusal", new=run.refusal_record),
    ]
    if combine_raises is not None:
        patches.append(
            patch(
                "services.broker_dailies.combine_mt5_deal_ledger",
                new=MagicMock(side_effect=combine_raises),
            )
        )
    with _apply(patches):
        run.result = await run_derive_broker_dailies_job(_mt5_job())
    return run


def _assert_one_mt5_mark(run: Run, *, btc: bool = False) -> None:
    """Exactly one write, for the literal closed day, built from the account read's literal figures."""
    assert len(run.writes) == 1, (
        f"expected exactly one mark written before the refusal, saw {len(run.writes)}"
    )
    (write,) = run.writes
    read = write["read"]
    assert read.venue == "mt5"
    assert read.mark_day.isoformat() == MT5_DAY
    assert read.marked_at == MT5_NOW
    assert write["api_key_id"] == MT5_KEY
    assert write["allocator_id"] == MT5_OWNER
    if btc:
        assert read.native_unit == "BTC"
        assert read.nav_native == pytest.approx(MT5_BTC_NAV_NATIVE, abs=1e-12)
        assert read.nav_usd == pytest.approx(MT5_BTC_NAV_USD, abs=1e-6)
    else:
        assert read.nav_usd == MT5_USD_NAV
        assert read.open_pnl_usd == MT5_USD_OPEN


def _unclassifiable_deal() -> dict[str, Any]:
    """A CORRECTION deal (type 5): the ledger refuses to guess what it is."""
    return {
        "type": 5, "profit": 42.0, "swap": 0.0, "commission": 0.0, "fee": 0.0,
        "time": _epoch(2025, 6, 5),
    }


class TestAnMt5RefusalKeepsItsMark:
    @pytest.mark.asyncio
    async def test_an_unclassifiable_deal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_mt5(monkeypatch, extra_deals=[_unclassifiable_deal()])
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "mt5 deal unclassifiable" in run.result.error_message
        _assert_one_mt5_mark(run)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    async def test_a_clock_mismatch_still_writes_nothing(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The founder's 155.1 D-01 rule, kept by his ruling of 2026-12-01 ("Keep refusing"): a MAPPED
        server whose measured clock does not match its rule refuses the derive BEFORE any write, so that
        night's mark is lost as an accepted cost. The early call sits below the gate, never above it."""
        _clock_derive_env(monkeypatch, rule="us")
        monkeypatch.setenv("MT5_SERVER_TIME_RULES", f"{_planted_server_hash()}=us")
        _recording_page(monkeypatch)
        monkeypatch.setattr(job_worker, "_utc_now", MagicMock(return_value=_CLOCK_NOW))
        run = Run()
        newest_tick_ms = int(_CLOCK_NOW.timestamp() * 1000) + 7_200_000 - 100
        transport = _clock_transport(("answered", 1416, 14, 14, newest_tick_ms))
        ctx, run.capture = _mt5_build_ctx(transport, server="Planted-Server-Value")
        route_csv(route_marks(ctx, run.db), run.db)

        def _write_recorder(
            _supabase: Any, read: nav_marks.MarkRead, *, api_key_id: str, allocator_id: str
        ) -> nav_marks.StoredMark:
            run.writes.append({"read": read})
            raise AssertionError("the clock gate must refuse before the mark is written")

        monkeypatch.setattr(job_worker, "write_nav_mark", _write_recorder)
        run.refusal_record = AsyncMock(wraps=job_worker._record_nav_mark_refusal)
        with _apply(
            _mt5_patches(ctx)
            + [patch("services.job_worker._record_nav_mark_refusal", new=run.refusal_record)]
        ):
            run.result = await run_derive_broker_dailies_job(_mt5_job())
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "transient"
        assert "rule=us expected=+3h measured=+2h" in run.result.error_message
        assert run.writes == [], "the clock gate refuses before any mark is written"
        run.refusal_record.assert_not_awaited()
        assert run.db.marks == {}
        assert run.capture["upserts"] == [], "and before any analytics or series write"

    @pytest.mark.asyncio
    async def test_a_nav_reconstruction_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The shared disposition: ``combine_mt5_deal_ledger`` raising ``NavReconstructionError`` is a
        permanent refusal, and the mark the account read made is stored before it."""
        run = await _derive_mt5(
            monkeypatch, combine_raises=NavReconstructionError("an undatable deal")
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "mt5 NAV/TWR reconstruction failed structurally" in run.result.error_message
        _assert_one_mt5_mark(run)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    async def test_material_equity_over_fewer_than_two_days_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Material equity (110_600 USD) whose deals sit on ONE day leaves fewer than two usable daily
        returns, which the branch refuses as an empty-but-green track record; the mark is stored first."""
        one_day = [
            {"type": 0, "entry": 1, "profit": 500.0, "swap": 0.0, "commission": -100.0, "fee": 0.0,
             "time": _epoch(2025, 6, 2)}
        ]
        run = await _derive_mt5(monkeypatch, deals=one_day)
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "<2 usable daily-return days" in run.result.error_message
        _assert_one_mt5_mark(run)
        _assert_no_series_written(run)


class TestOneWritePerDeriveOnMt5:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("btc", [False, True], ids=["usd", "btc"])
    async def test_a_clean_derive_writes_the_mark_once(
        self, monkeypatch: pytest.MonkeyPatch, btc: bool
    ) -> None:
        run = await _derive_mt5(monkeypatch, btc=btc)
        assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
        _assert_one_mt5_mark(run, btc=btc)
        run.refusal_record.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_a_refused_mark_is_recorded_once_and_never_fails_the_derive(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A BTC account whose closed day has no stored close cannot be priced, so the MARK is refused
        (``native_unpriced``), never the derive; the refusal is recorded once, not by the early call and
        again by the tail."""
        clean = await _derive_mt5(monkeypatch, btc=True)
        run = await _derive_mt5(monkeypatch, btc=True, closes_present=False)
        assert run.result.outcome == clean.result.outcome, run.result.error_message
        assert run.writes == []
        assert run.refusal_record.await_count == 1


def _assert_retry_keeps_the_stored_mark(run: Run, *, key: str, untrustworthy: bool) -> None:
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    run.refusal_record.assert_not_awaited()
    # Either path ends by clearing the key's refusal row once: the widened check (the stored row is the
    # day's mark) or the writer after a good write.
    assert run.clear_record.await_count == 1
    assert run.clear_record.await_args.kwargs["api_key_id"] == key
    if untrustworthy:
        assert run.writes == [], "a refused read hands the writer nothing"
    else:
        assert len(run.writes) == 1, "the early call writes once; the tail does not write again"


class TestASameDayRetryKeepsTheStoredMark:
    """The early write of attempt 1 stored the day's mark; attempt 2 is a retry the same UTC day (CONTEXT
    "SC-4 same-day retry": the stored-mark check covers Deribit and MT5, as it covers OKX)."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("untrustworthy", [True, False], ids=["untrustworthy-read", "good-read"])
    async def test_deribit(self, monkeypatch: pytest.MonkeyPatch, untrustworthy: bool) -> None:
        clear = AsyncMock(wraps=job_worker._clear_nav_mark_refusal)
        monkeypatch.setattr(job_worker, "_clear_nav_mark_refusal", clear)
        run = await _derive_deribit(
            monkeypatch,
            state=_account_state(upnl_unreadable=untrustworthy),
            stored_nav=MT5_STORED_NAV_USD,
        )
        run.clear_record = clear
        _assert_retry_keeps_the_stored_mark(run, key=KEY, untrustworthy=untrustworthy)
        assert run.db.marks[(KEY, MARK_DAY)]["nav_usd"] == MT5_STORED_NAV_USD

    @pytest.mark.asyncio
    @pytest.mark.parametrize("untrustworthy", [True, False], ids=["untrustworthy-read", "good-read"])
    async def test_mt5(self, monkeypatch: pytest.MonkeyPatch, untrustworthy: bool) -> None:
        clear = AsyncMock(wraps=job_worker._clear_nav_mark_refusal)
        monkeypatch.setattr(job_worker, "_clear_nav_mark_refusal", clear)
        run = await _derive_mt5(
            monkeypatch, btc=True, closes_present=not untrustworthy, stored_mark=True
        )
        run.clear_record = clear
        _assert_retry_keeps_the_stored_mark(run, key=MT5_KEY, untrustworthy=untrustworthy)
        assert run.db.marks[(MT5_KEY, MT5_DAY)]["nav_usd"] == MT5_STORED_NAV_USD


# ---------------------------------------------------------------------------------------------------
# sFOX (plan 263-07)
# ---------------------------------------------------------------------------------------------------

SFOX_KEY = "key-sfox"
SFOX_OWNER = "alloc-1"
#: ``T_0010`` is 2026-03-02 00:10:30Z, so the closed (labelled) day is the literal 1 March.
SFOX_DAY = "2026-03-01"
#: The last balance-history literal of ``_SFOX_ROWS``, and so the mark's nav.
SFOX_NAV = 1030.0
#: A nav the first attempt of the day already stored: it differs from every read.
SFOX_STORED_NAV = 900.0


def _sfox_rows() -> list[dict[str, Any]]:
    return [
        _bh_row(d, v)
        for d, v in (
            ("2026-01-01", "1000"), ("2026-01-02", "1010"), ("2026-01-03", "1020"), ("2026-01-04", "1030"),
        )
    ]


async def _hang(*_a: Any, **_k: Any) -> None:
    await asyncio.sleep(5)


async def _derive_sfox(
    monkeypatch: pytest.MonkeyPatch,
    *,
    bh_rows: list[dict[str, Any]] | None = None,
    bh_side_effect: BaseException | None = None,
    txn_rows: list[dict[str, Any]] | None = None,
    txn_side_effect: Any = None,
    combine_side_effect: BaseException | None = None,
    key_mode: bool = False,
    stored_mark: bool = False,
    write_raises: BaseException | None = None,
    builder_token: str | None = None,
) -> Run:
    """Run the real sFOX derive past its balance-history read.

    A private COPY of the sFOX derive in tests/test_nav_marks_reads.py: ``_sfox_ctx`` / ``_bh_row`` /
    ``_sfox_branch_patches`` / ``_apply`` from tests/test_sfox_reconstruct.py (never edited), on a
    ``StrategyDb`` so a refused derive's series tables are observable. ``bh_rows`` defaults to the four
    fixture rows ending at the literal 1030 and ``[]`` is an empty history. ``bh_side_effect`` makes the
    balance-history crawl raise, ``txn_rows`` / ``txn_side_effect`` set the transactions crawl (this scaffold
    patches ``services.sfox_read.crawl_sfox_transactions`` itself), ``combine_side_effect`` makes the sFOX
    combine raise, ``stored_mark`` seeds the closed day's already-stored row, ``write_raises`` makes the
    writer raise after recording the call, ``builder_token`` makes ``build_mark_read`` refuse with that
    token. ``_utc_now`` is ``T_0010``. The writer is a recording spy that is write-once like the real one."""
    monkeypatch.setenv("SFOX_ENABLED", "true")
    run = Run()
    ctx, run.capture = _sfox_ctx()
    route_marks(ctx, run.db)
    if not key_mode:
        # Key mode writes ``api_key_id``-keyed series rows, which ``route_csv`` (strategy-keyed) refuses;
        # the series-table checks are strategy-mode checks, so key mode keeps ``_sfox_ctx``'s own capture.
        route_csv(ctx, run.db)
    if stored_mark:
        seed_mark(
            run.db, SFOX_DAY, SFOX_STORED_NAV, key=SFOX_KEY, venue="sfox", open_pnl=0.0, native_unit="USD"
        )

    def _write_recorder(
        _supabase: Any, read: nav_marks.MarkRead, *, api_key_id: str, allocator_id: str
    ) -> nav_marks.StoredMark:
        run.writes.append({"read": read, "api_key_id": api_key_id, "allocator_id": allocator_id})
        if write_raises is not None:
            raise write_raises
        if (api_key_id, read.mark_day.isoformat()) in run.db.marks:
            return nav_marks._parse_stored(run.db.marks[(api_key_id, read.mark_day.isoformat())])
        return nav_marks.StoredMark(
            mark_day=read.mark_day.isoformat(),
            marked_at=read.marked_at.isoformat(),
            venue=read.venue,
            nav_usd=read.nav_usd,
            open_pnl_usd=read.open_pnl_usd,
            nav_native=read.nav_native,
            native_unit=read.native_unit,
        )

    monkeypatch.setattr(job_worker, "write_nav_mark", _write_recorder)
    run.refusal_record = AsyncMock(wraps=job_worker._record_nav_mark_refusal)
    txn_mock = (
        AsyncMock(side_effect=txn_side_effect)
        if txn_side_effect is not None
        else AsyncMock(return_value=txn_rows or [])
    )
    run.capture["txn_mock"] = txn_mock
    patches = _sfox_branch_patches(
        ctx,
        bh_return=_sfox_rows() if bh_rows is None else bh_rows,
        bh_side_effect=bh_side_effect,
        key_mode=key_mode,
    ) + [
        patch("services.sfox_read.crawl_sfox_transactions", new=txn_mock),
        patch("services.job_worker._utc_now", new=MagicMock(return_value=T_0010)),
        patch("services.job_worker._record_nav_mark_refusal", new=run.refusal_record),
        patch("services.basis_series.persist_basis_series", new=MagicMock()),
    ]
    if combine_side_effect is not None:
        patches.append(
            patch(
                "services.broker_dailies.combine_sfox_balance_history",
                new=MagicMock(side_effect=combine_side_effect),
            )
        )
    if builder_token is not None:
        patches.append(patch("services.job_worker.build_mark_read", new=MagicMock(return_value=builder_token)))
    job = {"api_key_id": SFOX_KEY} if key_mode else {"strategy_id": "s-sfox"}
    with _sfox_apply(patches):
        run.result = await run_derive_broker_dailies_job(job)
    return run


def _assert_one_sfox_mark(run: Run, *, nav: float = SFOX_NAV) -> None:
    """Exactly one write, for the literal closed day, with the literal nav, read at the history read."""
    assert len(run.writes) == 1, (
        f"expected exactly one mark written before the refusal, saw {len(run.writes)}"
    )
    (write,) = run.writes
    assert write["read"].venue == "sfox"
    assert write["read"].mark_day.isoformat() == SFOX_DAY
    assert write["read"].nav_usd == nav
    assert write["read"].open_pnl_usd == 0.0
    assert write["read"].marked_at == T_0010
    assert write["api_key_id"] == SFOX_KEY
    assert write["allocator_id"] == SFOX_OWNER


class TestAnSfoxRefusalKeepsItsMark:
    @pytest.mark.asyncio
    async def test_a_truncated_transactions_crawl_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_sfox(
            monkeypatch, txn_side_effect=SfoxCrawlTruncatedError("stopped short at a page boundary")
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "sfox crawl truncated/under-fetched" in run.result.error_message
        stamps = [u for u in run.capture["upserts"] if u[0] == "strategy_analytics"]
        assert stamps and stamps[0][1]["computation_status"] == "failed"
        _assert_one_sfox_mark(run)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    async def test_a_transactions_crawl_hang_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The transactions crawl hanging past its own (here tiny) bound is the transient crawl-timeout
        result, with no terminal stamp, and the mark the history read made is already stored."""
        monkeypatch.setattr(job_worker, "_SFOX_TXN_CRAWL_TIMEOUT_S", 0.05)
        run = await _derive_sfox(monkeypatch, txn_side_effect=_hang)
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "transient"
        assert "sfox crawl exceeded its per-crawl" in run.result.error_message
        assert not [u for u in run.capture["upserts"] if u[0] == "strategy_analytics"]
        _assert_one_sfox_mark(run)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    async def test_an_unvaluable_flow_stores_the_mark(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """A non-USD-family deposit through the REAL ``sfox_flows_by_day``: the NAV was observed, the flow
        cannot be valued, the derive refuses permanently, and the mark is stored first."""
        run = await _derive_sfox(
            monkeypatch,
            txn_rows=[
                {"id": 1, "action": "deposit", "currency": "BTC", "amount": "0.5",
                 "timestamp": _ms("2026-01-02")},
            ],
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "sfox ledger value unvaluable" in run.result.error_message
        stamps = [u for u in run.capture["upserts"] if u[0] == "strategy_analytics"]
        assert stamps and stamps[0][1]["computation_status"] == "failed"
        _assert_one_sfox_mark(run)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    async def test_material_equity_over_one_nav_day_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A single material point (50000) is fewer than two usable NAV days, which the branch refuses as an
        empty-but-green track record; the mark is the point's literal."""
        run = await _derive_sfox(monkeypatch, bh_rows=[_bh_row("2026-01-01", "50000")])
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "material equity" in run.result.error_message
        _assert_one_sfox_mark(run, nav=50000.0)
        _assert_no_series_written(run)

    @pytest.mark.asyncio
    async def test_a_nav_reconstruction_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """``combine_sfox_balance_history`` raising a ``NavReconstructionError`` is a permanent refusal via
        ``_dispose_broker_nav_error``, and the mark the history read made is stored before it."""
        run = await _derive_sfox(
            monkeypatch, combine_side_effect=NavReconstructionError("an orphan flow outside the window")
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "sfox NAV/TWR reconstruction failed structurally" in run.result.error_message
        _assert_one_sfox_mark(run)
        _assert_no_series_written(run)


class TestNoSfoxMarkWithoutAnObservedNav:
    """An early mark needs an observed NAV point. T-263-28: no mark from a refused parse, no mark from the
    empty history's 0.0 default."""

    @pytest.mark.asyncio
    async def test_an_unparseable_nav_writes_no_mark(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """A non-finite ``usd_value`` is refused by the NAV parse BEFORE the transactions crawl is attempted
        (the one order change of the split), and nothing is written."""
        run = await _derive_sfox(
            monkeypatch,
            bh_rows=[_bh_row("2026-01-01", "1000"), _bh_row("2026-01-02", "nan")],
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "sfox ledger value unvaluable" in run.result.error_message
        assert run.writes == []
        run.capture["txn_mock"].assert_not_awaited()

    @pytest.mark.asyncio
    async def test_an_empty_history_writes_no_early_mark(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """No balance-history rows leave ``_sfox_terminal_usd`` at its 0.0 default, which is not a reading:
        a refusal after it writes no mark and records none."""
        run = await _derive_sfox(
            monkeypatch, bh_rows=[], txn_side_effect=SfoxCrawlTruncatedError("stopped short")
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert run.writes == []
        run.refusal_record.assert_not_awaited()


class TestOneWritePerDeriveOnSfox:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("key_mode", [True, False], ids=["key-mode", "strategy-mode"])
    async def test_a_clean_derive_writes_once(self, monkeypatch: pytest.MonkeyPatch, key_mode: bool) -> None:
        run = await _derive_sfox(monkeypatch, key_mode=key_mode)
        assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
        _assert_one_sfox_mark(run)
        run.refusal_record.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_a_refused_read_records_one_refusal(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """A read the builder refuses (a stubbed token: no real sFOX read reaches one today) stores nothing,
        never fails the derive, and records the refusal once, not by the early call and again by the tail."""
        clean = await _derive_sfox(monkeypatch)
        run = await _derive_sfox(monkeypatch, builder_token="balance_error")
        assert run.result.outcome == clean.result.outcome, run.result.error_message
        assert run.writes == []
        assert run.refusal_record.await_count == 1


class TestASameDayRetryKeepsTheStoredMarkOnSfox:
    """The early write of attempt 1 stored the day's mark (a nav that differs from the retry's read);
    attempt 2 is a retry the same UTC day (CONTEXT "SC-4 same-day retry", extended to sFOX at the
    coordinator's request of 2026-12-01)."""

    @pytest.mark.asyncio
    async def test_an_untrustworthy_retry_records_no_refusal(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """The stubbed builder token stands for a read the builder refuses; the stored row is the day's
        mark, so no refusal is recorded and the derive carries that row."""
        clear = AsyncMock(wraps=job_worker._clear_nav_mark_refusal)
        monkeypatch.setattr(job_worker, "_clear_nav_mark_refusal", clear)
        run = await _derive_sfox(
            monkeypatch, key_mode=True, stored_mark=True, builder_token="balance_error"
        )
        run.clear_record = clear
        _assert_retry_keeps_the_stored_mark(run, key=SFOX_KEY, untrustworthy=True)
        assert run.db.marks[(SFOX_KEY, SFOX_DAY)]["nav_usd"] == SFOX_STORED_NAV
        assert _key_inputs(run.capture)["nav_mark"]["nav_usd"] == SFOX_STORED_NAV

    @pytest.mark.asyncio
    async def test_a_good_retry_keeps_the_stored_row(self, monkeypatch: pytest.MonkeyPatch) -> None:
        clear = AsyncMock(wraps=job_worker._clear_nav_mark_refusal)
        monkeypatch.setattr(job_worker, "_clear_nav_mark_refusal", clear)
        run = await _derive_sfox(monkeypatch, key_mode=True, stored_mark=True)
        run.clear_record = clear
        _assert_retry_keeps_the_stored_mark(run, key=SFOX_KEY, untrustworthy=False)
        assert run.db.marks[(SFOX_KEY, SFOX_DAY)]["nav_usd"] == SFOX_STORED_NAV
        assert _key_inputs(run.capture)["nav_mark"]["nav_usd"] == SFOX_STORED_NAV


class TestAnSfoxEarlyWriteErrorBubbles:
    @pytest.mark.asyncio
    async def test_a_timeout_on_the_mark_write_is_not_a_crawl_timeout(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A database error on the early write, here a builtin ``TimeoutError``, bubbles out of the job like
        the tail's does. It is never swallowed into the transient crawl-timeout result (T-263-30)."""
        boom = TimeoutError("the mark write timed out")
        with pytest.raises(TimeoutError) as raised:
            await _derive_sfox(monkeypatch, write_raises=boom)
        assert raised.value is boom
