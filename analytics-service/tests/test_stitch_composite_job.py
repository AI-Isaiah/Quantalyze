"""Phase 86 Plan 03 — the production stitch path.

Task 1: the additive ``has_option_activity`` crawl signal on
``CompletenessReport`` — the MTM-gate input ``services.stitch_composite.
mark_to_market_available`` reads (threaded per member by the worker). The
signal reads RAW ROW evidence (a ``options_settlement_summary``-typed row OR an
option-instrument row) so it fires under BOTH ``pnl_basis`` values — the gate is
about the BOOK, not the accrual basis (deribit_txn.py:603 semantics).

Task 2/3: ``run_stitch_composite_job`` fan-out → clip → fail-loud overlap →
arithmetic stitch → both-basis persist, and the dispatch branch. Pure-stub
supabase / exchange mocks (no live DB / creds); run with
``--no-file-parallelism`` if local contention flakes.
"""
from __future__ import annotations

import asyncio
import logging
import threading
from collections.abc import Awaitable, Callable
from contextlib import ExitStack
from datetime import datetime
from types import SimpleNamespace
from typing import Any, NamedTuple
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest

from services.deribit_ingest import (
    CompletenessReport,
    DeribitTransientReadError,
    deribit_raw_rows_have_option_activity,
)
from services.native_nav import NativeLedger
from services.nav_twr import NavReconstructionError
import services.job_worker as _jw
from services.job_worker import DispatchOutcome, run_stitch_composite_job
from services.metrics import (
    DEFAULT_PERIODS_PER_YEAR,
    PERIODS_PER_YEAR_CRYPTO,
    periods_per_year_for_asset_class,
)
from services.stitch_composite import MTM_REASON_OPTIONS
from services.deribit_txn import LedgerValuationError
import services.deribit_ingest as _di
from tests.test_deribit_options_basis_ledger import _assert_ledgers_equal, _install_stubs
from tests.test_smoothed_mtm_core import (
    _IN_RET_CHARTS,
    _IN_RET_ROWS,
    _IN_RET_SUMMARIES,
    _OptionsAdapterStub,
)

# Plan 252-11: the REAL ingest entry points, captured before any harness patches them, so a
# pass-through spy can run the real code while recording what the stitch asked of it (the
# `_REAL_OPTIONS_BUILD` idiom of test_deribit_key_mode_options_basis).
_REAL_FETCH_STATE = _di.fetch_deribit_native_account_state
_REAL_NATIVE_BUILD = _di.build_deribit_native_ledger
_REAL_OPTIONS_BUILD = _di.build_deribit_options_basis_ledger


# Phase 134 (smoothed_mtm kill-switch): the composite smoothed THIRD pass shipped DARK
# behind SMOOTHED_MTM_ENABLED (default OFF), and the smoothed-assuming tests in this
# module opt the flag ON. Phase 252 (G252-MTM-PROMOTION) made the COMPOSITE pass
# flag-independent (the flag still gates the single-key pass), so this opt-in is now
# inert for the composite route; it is kept so these cases stay as written, and the
# flag-unset cases (the G252 block at the end) override it with `monkeypatch.delenv`.
pytestmark = pytest.mark.usefixtures("smoothed_mtm_enabled")


# ---------------------------------------------------------------------------
# Task 1 — has_option_activity additive crawl signal
# ---------------------------------------------------------------------------

def test_option_activity_true_on_options_settlement_summary_type() -> None:
    """A ``options_settlement_summary``-typed row (Deribit's MTM channel) is
    option-book evidence regardless of instrument parsing — True."""
    rows = [
        {"type": "settlement", "instrument_name": "BTC-PERPETUAL", "change": 1.0},
        {"type": "options_settlement_summary", "instrument_name": "", "change": 0.0},
    ]
    assert deribit_raw_rows_have_option_activity(rows) is True


def test_option_activity_true_on_option_instrument_row_cash_basis() -> None:
    """The cash-basis fallback: under cash_settlement there is NO summary row,
    so an option is evidenced ONLY by its instrument name (``-C``/``-P``). A
    plain option ``trade`` row must still trip the signal."""
    rows = [
        {"type": "trade", "instrument_name": "BTC-27DEC24-100000-C", "change": 5.0},
    ]
    assert deribit_raw_rows_have_option_activity(rows) is True


def test_option_activity_false_for_perp_only() -> None:
    """A perp-only book (no option instruments, no summary rows) → False (the
    default) — MTM is admissible for such a member."""
    rows = [
        {"type": "trade", "instrument_name": "BTC-PERPETUAL", "change": 1.0},
        {"type": "settlement", "instrument_name": "ETH_USDC-PERPETUAL", "change": -2.0},
        {"type": "transfer", "instrument_name": "", "change": 10.0},
    ]
    assert deribit_raw_rows_have_option_activity(rows) is False


def test_option_activity_false_on_empty_crawl() -> None:
    assert deribit_raw_rows_have_option_activity([]) is False


def test_completeness_report_defaults_has_option_activity_false() -> None:
    """Additive field with a False default — every existing constructor call
    site (no kwarg) is byte-unaffected."""
    assert CompletenessReport().has_option_activity is False


# ---------------------------------------------------------------------------
# Task 2 — run_stitch_composite_job harness (pure-stub supabase / exchange)
# ---------------------------------------------------------------------------

_STRATEGY_ID = "s-composite-1"

# A minimal VALID allocated-capital config so the by-basis metrics ride the
# arithmetic (simple) + active-day convention the composite reports on. The
# per-key reconstruction (combine_native_ledger) is MOCKED, so the schedule is
# never actually consulted — it only has to parse.
_TEST_CONFIG = {
    "denominator": "allocated_capital",
    "pnl_basis": "cash_settlement",
    "capital_schedule": [{"effective_from": "2024-01-01", "capital_usd": 1_000_000}],
    "metrics_basis": "active_day",
    "cumulative_method": "simple",
}


class _FakeQuery:
    def __init__(self, fake: "_FakeSupabase", table: str) -> None:
        self.fake = fake
        self.table = table
        self._op = "select"
        self._eqs: list[tuple[str, Any]] = []
        self._single = False
        self._maybe = False
        self._payload: Any = None
        self._conflict: str | None = None

    def select(self, *a: Any, **k: Any) -> "_FakeQuery":
        self._op = "select"
        return self

    def eq(self, col: str, val: Any) -> "_FakeQuery":
        self._eqs.append((col, val))
        return self

    def order(self, *a: Any, **k: Any) -> "_FakeQuery":
        return self

    def gte(self, *a: Any, **k: Any) -> "_FakeQuery":
        return self

    def lte(self, *a: Any, **k: Any) -> "_FakeQuery":
        return self

    # C3 topic H: the composite writer's reconcile deletes now bound by
    # lt/gt/in_ on `date` (upsert first, then delete what the payload lacks).
    def lt(self, *a: Any, **k: Any) -> "_FakeQuery":
        return self

    def gt(self, *a: Any, **k: Any) -> "_FakeQuery":
        return self

    def in_(self, *a: Any, **k: Any) -> "_FakeQuery":
        return self

    def single(self) -> "_FakeQuery":
        self._single = True
        return self

    def maybe_single(self) -> "_FakeQuery":
        self._maybe = True
        return self

    def delete(self) -> "_FakeQuery":
        self._op = "delete"
        return self

    def upsert(
        self, payload: Any, on_conflict: str | None = None, ignore_duplicates: bool = False
    ) -> "_FakeQuery":
        self._op = "upsert"
        self._payload = payload
        self._conflict = on_conflict
        return self

    def execute(self) -> SimpleNamespace | None:
        if self._op == "upsert":
            self.fake.upserts.append((self.table, self._payload, self._conflict))
            self.fake.call_order.append(("upsert", self.table, self._payload))
            return SimpleNamespace(data=self._payload)
        if self._op == "delete":
            self.fake.deletes.append((self.table, list(self._eqs)))
            return SimpleNamespace(data=[])
        # select
        if self.table == "strategy_keys":
            return SimpleNamespace(data=list(self.fake.members))
        if self.table == "strategies":
            return SimpleNamespace(data=dict(self.fake.strategy_row))
        if self.table == "strategy_analytics":
            # Phase 164.6.7 (SFH-R2-02 sibling): each queued exception is raised
            # by one select, in order, before the row is served, so a test can
            # drive a gateway 504 through `_stamp_failed`'s flags/status read.
            self.fake.analytics_reads += 1
            if self.fake.analytics_read_raises:
                _queued = self.fake.analytics_read_raises.pop(0)
                # A ``None`` entry means "answer THIS read": it is consumed and
                # the read falls through to the answer below.
                if _queued is not None:
                    raise _queued
            # Phase 211 D5: the status each answering read serves, in order, so a
            # test can move the column between the entry read and the stamp read
            # (the F2 shape). Once the list is empty the fixed ``existing_status``
            # answers, as it always did.
            _status = (
                self.fake.existing_status_by_read.pop(0)
                if self.fake.existing_status_by_read
                else self.fake.existing_status
            )
            # `computation_status` is served alongside the flags because
            # `_stamp_failed` reads both columns in ONE select. It defaults to
            # None, which is NOT in the terminal-success set, so every
            # pre-existing test keeps taking the loud destructive branch exactly
            # as before — see tests/test_ledger_refresh_composite_nondestructive.py.
            return SimpleNamespace(
                data={
                    "data_quality_flags": dict(self.fake.existing_flags),
                    "computation_status": _status,
                }
            )
        if self.table == "compute_jobs":
            # Counted so a test can prove the live re-read never ran (IN-05: the
            # read may only NARROW a protection the snapshot already granted).
            self.fake.compute_jobs_reads += 1
        if self.table == "compute_jobs" and self.fake.live_job_read_raises:
            # D-05 fail-safe arm: the live re-read itself errors.
            raise RuntimeError("simulated compute_jobs read failure")
        if (
            self.table == "compute_jobs"
            and self.fake.live_job_metadata is not _LIVE_JOB_ABSENT
            and self.fake.live_job_id is not None
            and ("id", self.fake.live_job_id) in self._eqs
        ):
            # Phase 164.6.7 / D-05: the LIVE job row, as `_stamp_failed` re-reads
            # it before honouring a refresh marker. Served only for the seeded
            # id, so a fix that re-reads the wrong row gets no row and takes
            # the loud path, which the post-claim tests then catch.
            return SimpleNamespace(data={"metadata": self.fake.live_job_metadata})
        if self.table == "compute_jobs" and self._maybe:
            # postgrest 2.31's `maybe_single().execute()` returns None ITSELF for
            # zero rows, not a response carrying `data=None`. Served in that real
            # shape so a helper that reads `res.data` directly fails here too.
            return None
        return SimpleNamespace(data=None)


class _LiveJobAbsent:
    """Sentinel: the fake has NO live ``compute_jobs`` row to serve."""


_LIVE_JOB_ABSENT = _LiveJobAbsent()


class _FakeSupabase:
    def __init__(
        self,
        *,
        members: list[dict[str, Any]],
        strategy_row: dict[str, Any] | None = None,
        existing_flags: dict[str, Any] | None = None,
        existing_status: str | None = None,
        raise_on_rpc: str | None = None,
        live_job_metadata: object = _LIVE_JOB_ABSENT,
        live_job_id: str | None = None,
        live_job_read_raises: bool = False,
        analytics_read_raises: list[BaseException | None] | None = None,
        existing_status_by_read: list[str | None] | None = None,
    ) -> None:
        self.members = members
        # Exceptions the `strategy_analytics` select raises, one per read, before
        # it answers. A ``None`` entry answers that read instead of raising.
        # Default empty keeps every other construction unchanged.
        self.analytics_read_raises: list[BaseException | None] = list(
            analytics_read_raises or []
        )
        # Phase 211 D5: the `computation_status` each ANSWERING `strategy_analytics`
        # select serves, one per read in order, then `existing_status` once the
        # list is empty. A marked composite job's first select is the entry read
        # and its second is the stamp-time flags read, so two entries model a
        # sibling bridge call moving the column between them. Default empty keeps
        # every other construction unchanged.
        self.existing_status_by_read: list[str | None] = list(
            existing_status_by_read or []
        )
        # How many `strategy_analytics` selects the handler issued.
        self.analytics_reads = 0
        # Phase 164.6.7 / D-05: the live `compute_jobs.metadata` for
        # `live_job_id`, which `_stamp_failed` re-reads before it honours a
        # refresh marker (the claim-time snapshot cannot see a retraction that
        # lands after the claim). The default is ABSENT: a `compute_jobs`
        # `maybe_single` select then answers "no row", in postgrest's own shape
        # (None), so every construction that does not pass it takes the no-row
        # arm.
        self.live_job_metadata = live_job_metadata
        self.live_job_id = live_job_id
        # When True, the `compute_jobs` select raises instead of answering, so a
        # test can prove an unreadable live row fails toward the LOUD path.
        # Default False keeps every other construction unchanged.
        self.live_job_read_raises = live_job_read_raises
        # How many `compute_jobs` selects the handler issued.
        self.compute_jobs_reads = 0
        # The strategy_analytics row's CURRENT computation_status, as
        # `_stamp_failed`'s non-destructive guard reads it. Defaults to None —
        # i.e. no prior row — which routes to the LOUD destructive stamp, so
        # every test written before that guard existed is unaffected.
        self.existing_status = existing_status
        self.strategy_row = strategy_row if strategy_row is not None else {
            "id": _STRATEGY_ID, "asset_class": "crypto",
            "returns_denominator_config": _TEST_CONFIG,
        }
        self.existing_flags = existing_flags or {}
        self.upserts: list[tuple[str, Any, str | None]] = []
        self.deletes: list[tuple[str, list[tuple[str, Any]]]] = []
        self.rpc_calls: list[tuple[str, dict[str, Any]]] = []
        # Unified, monotonically-ordered write log across BOTH upserts and rpc
        # calls, so a test can assert cross-op ordering (e.g. the MTM series write
        # precedes the DONE-bearing headline scalar upsert — BACKEND FIX 2). Each
        # entry is ("upsert", table, payload) or ("rpc", name, args).
        self.call_order: list[tuple[str, str, Any]] = []
        # PROG-02 fail-open harness: when set, .execute() on the named RPC raises
        # so a test can prove the progress side-channel never kills the stitch.
        self.raise_on_rpc = raise_on_rpc

    def table(self, name: str) -> _FakeQuery:
        return _FakeQuery(self, name)

    def rpc(self, name: str, args: dict[str, Any]) -> SimpleNamespace:
        self.rpc_calls.append((name, args))
        self.call_order.append(("rpc", name, args))
        if self.raise_on_rpc is not None and name == self.raise_on_rpc:
            def _boom() -> SimpleNamespace:
                raise RuntimeError(f"simulated {name} failure")
            return SimpleNamespace(execute=_boom)
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=None))


def _member(seq: int, window_start: str, window_end: str | None) -> dict[str, Any]:
    return {
        "api_key_id": f"key-{seq}",
        "owner_id": "owner-1",
        "window_start": window_start,
        "window_end": window_end,
        "seq": seq,
    }


def _ctx(exchange_id: str = "deribit") -> MagicMock:
    ctx = MagicMock()
    ctx.exchange = AsyncMock()
    ctx.supabase = MagicMock()
    ctx.strategy_row = None
    ctx.key_row = {"id": "key-x", "user_id": "owner-1", "exchange": exchange_id}
    return ctx


def _stub_ledger() -> NativeLedger:
    return NativeLedger(
        native_pnl={"BTC": pd.Series([1.0], index=pd.DatetimeIndex(["2024-01-01"]))},
        terminal_native_equity={"BTC": 1.0},
        marks={},
        native_flows=[],
        terminal_upnl_native={},
        full_history=True,
    )


def _returns(pairs: list[tuple[str, float]]) -> pd.Series:
    idx = pd.DatetimeIndex([d for d, _ in pairs]).as_unit("us")
    return pd.Series([v for _, v in pairs], index=idx, dtype="float64")


def _apply(patchers: list) -> ExitStack:
    stack = ExitStack()
    for p in patchers:
        stack.enter_context(p)
    return stack


# --- Plan 93-04: ccxt member reconstruction fixtures --------------------------
# The FETCH primitives are mocked at their SOURCE modules (the helper imports them
# function-locally, so patching the job_worker namespace would miss); the
# valuation/combine/terminus MATH runs REAL (the 92-02 Layer-3 pattern).


def _ccxt_realized(day: str, pnl: float) -> dict[str, Any]:
    """A daily-pnl realized record (mirrors services.exchange.fetch_daily_pnl /
    the test_broker_dailies fixture shape) — fed REAL to combine_realized_and_
    funding."""
    return {
        "exchange": "bybit",
        "symbol": "PORTFOLIO",
        "side": "buy" if pnl >= 0 else "sell",
        "price": abs(pnl),
        "quantity": 1,
        "fee": 0,
        "fee_currency": "USDT",
        "timestamp": f"{day}T00:00:00+00:00",
        "order_type": "daily_pnl",
    }


def _ccxt_funding(day: str, amount: float) -> dict[str, Any]:
    return {
        "amount": amount,
        "timestamp": datetime.fromisoformat(f"{day}T08:00:00+00:00"),
    }


def _ccxt_fetch_patches(
    *,
    equity: tuple[Any, bool, float, bool] = (10_000.0, False, 0.0, False),
    realized: list[dict[str, Any]] | None = None,
    funding: list[dict[str, Any]] | None = None,
    deposits: list[dict[str, Any]] | None = None,
    withdrawals: list[dict[str, Any]] | None = None,
    price_index: dict[Any, float] | None = None,
    flows_raise: BaseException | None = None,
    fetch_raise: BaseException | None = None,
    realized_dq_flags: dict[str, Any] | None = None,
    transfers: Callable[..., Awaitable[list[dict[str, Any]]]] | None = None,
) -> list:
    """Patch the ccxt member reconstruction FETCH layer (Plan 93-04, Plan-checker
    Note 2 — SOURCE-module sites). ``flows_raise`` makes the REAL-math seam
    (``ccxt_rows_to_dated_flows``) raise a structural error → the member degrades;
    ``fetch_raise`` makes the equity fetch raise (e.g. a 429 / geo transient).

    Phase 274 gap closure: ``transfers`` replaces the inner transfer fake with the given callable,
    called as the real fetch is, ``(exchange, kind, since_ms, until_ms)``, so a test can give the
    member a fake that honours ``since``. The default (None) leaves every existing patch unchanged."""
    _deposits = list(deposits or [])
    _withdrawals = list(withdrawals or [])

    async def _realized_read(*_a: Any, **_k: Any) -> list[dict[str, Any]]:
        # Phase 274 WR-03: stamp the realized read's DQ flags in the buffer the real
        # ``fetch_all_trades`` fills, so the member's drain has something to read.
        import services.exchange as _ex

        for _key, _val in (realized_dq_flags or {}).items():
            _ex._record_dq_flag(_key, _val)
        return list(realized or [])

    async def _transfers(_exchange: Any, kind: str, _since: int, _now: int) -> list:
        return _deposits if kind == "deposits" else _withdrawals

    equity_mock = (
        AsyncMock(side_effect=fetch_raise)
        if fetch_raise is not None
        else AsyncMock(return_value=equity)
    )
    patches = [
        patch(
            "services.exchange.fetch_account_equity_and_upnl_usd", new=equity_mock
        ),
        patch(
            "services.job_worker.fetch_all_trades",
            new=AsyncMock(side_effect=_realized_read),
        ),
        patch(
            "services.funding_fetch.fetch_funding_bybit",
            new=AsyncMock(return_value=list(funding or [])),
        ),
        patch(
            "services.funding_fetch.fetch_funding_binance",
            new=AsyncMock(return_value=list(funding or [])),
        ),
        patch(
            "services.funding_fetch.fetch_funding_okx",
            new=AsyncMock(return_value=list(funding or [])),
        ),
        patch(
            "services.ccxt_flow_fetch.fetch_ccxt_transfers",
            new=AsyncMock(side_effect=transfers if transfers is not None else _transfers),
        ),
        patch(
            "services.job_worker._resolve_ccxt_flow_price_index",
            new=AsyncMock(return_value=dict(price_index or {})),
        ),
    ]
    if flows_raise is not None:
        patches.append(
            patch(
                "services.ccxt_flows.ccxt_rows_to_dated_flows",
                new=MagicMock(side_effect=flows_raise),
            )
        )
    return patches


def _deribit_patches(
    fake: _FakeSupabase,
    *,
    combine_returns: list[tuple[pd.Series, dict[str, Any]]],
    has_option_activity: bool,
    ctx_exchange: str = "deribit",
    csv_analytics: AsyncMock | None = None,
    preflight_side_effect: object = None,
) -> list:
    """Patch set driving run_stitch_composite_job over stubbed per-key ledgers.
    ``combine_returns`` is the (returns, meta) each combine_native_ledger call
    yields in seq order (cash pass, then MTM pass if the gate opens).

    Phase 132: an options book (``has_option_activity=True``) additionally runs the
    smoothed_mtm THIRD pass, which visits the SAME Deribit members in the same order
    (combine is fully mocked here, so its stub output is basis-independent). Plan 252-11:
    that pass builds each member's ledger from the cash pass's retained crawl, so it calls
    ``build_deribit_options_basis_ledger`` (patched here, by default to the same stub ledger
    and report) and no longer ``build_deribit_native_ledger``. Rather than
    force every options-composite caller to hand-double its ``combine_returns``, the
    harness REPEATS the provided sequence for the smoothed fan-out — deterministic and
    order-preserving within each pass. Callers still size ``combine_returns`` for ONE
    Deribit fan-out; the doubling is transparent. (Perp-only composites run cash + MTM
    and are unchanged — their callers already provide both passes explicitly.)"""
    report = CompletenessReport(
        total_return_rows=2,
        indexable_currencies=frozenset({"BTC"}),
        has_option_activity=has_option_activity,
    )
    _combine_side_effects = (
        list(combine_returns) + list(combine_returns)
        if has_option_activity
        else list(combine_returns)
    )
    if preflight_side_effect is not None:
        # Phase 132: the smoothed_mtm THIRD pass visits the SAME members (its own
        # per-member preflight fan-out), so an options composite consumes the preflight
        # side-effect list TWICE. Repeat it for has_option_activity so a per-member
        # preflight list sized for one fan-out still resolves the smoothed pass.
        _preflight_effects = (
            list(preflight_side_effect) + list(preflight_side_effect)
            if has_option_activity and isinstance(preflight_side_effect, list)
            else preflight_side_effect
        )
        preflight = AsyncMock(side_effect=_preflight_effects)
    else:
        preflight = AsyncMock(return_value=_ctx(ctx_exchange))
    return [
        patch("services.job_worker.get_supabase", new=MagicMock(return_value=fake)),
        patch(
            "services.job_worker.db_execute",
            new=AsyncMock(side_effect=lambda fn: fn()),
        ),
        patch("services.job_worker._allocator_key_preflight", new=preflight),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch(
            "services.deribit_ingest.fetch_deribit_native_account_state",
            new=AsyncMock(return_value=MagicMock(
                balance_error=False, native_equity={"BTC": 1.0},
            )),
        ),
        patch(
            "services.deribit_ingest.build_deribit_native_ledger",
            new=AsyncMock(return_value=(_stub_ledger(), report)),
        ),
        patch(
            "services.deribit_ingest.build_deribit_options_basis_ledger",
            new=AsyncMock(return_value=(_stub_ledger(), report)),
        ),
        patch("services.deribit_ingest.assert_ledger_complete", new=MagicMock()),
        patch(
            "services.broker_dailies.combine_native_ledger",
            new=MagicMock(side_effect=_combine_side_effects),
        ),
        patch(
            "services.analytics_runner.run_csv_strategy_analytics",
            new=csv_analytics or AsyncMock(return_value={"status": "complete"}),
        ),
        # F-2: run_stitch_composite_job fetches the BTC benchmark via a LOCAL
        # `from services.benchmark import get_benchmark_returns` — patch that so the
        # unit harness stays offline (default: unavailable; the asserted scalars are
        # benchmark-invariant).
        patch(
            "services.benchmark.get_benchmark_returns",
            new=AsyncMock(return_value=(None, True)),
        ),
    ]


_NATIVE_BUILD = "services.deribit_ingest.build_deribit_native_ledger"
_OPTIONS_BUILD = "services.deribit_ingest.build_deribit_options_basis_ledger"


def _dual_patches(native: AsyncMock, options: AsyncMock) -> ExitStack:
    """Plan 252-11: patch BOTH ledger builders. The cash pass reaches the native builder
    (its crawl, rows retained) and the smoothed pass reaches the options builder (the same
    rows, no second crawl), so a case that injects into, or asserts on, a smoothed build
    now reads the OPTIONS spy. A per-basis injector is given to both spies: the native one
    only ever sees the cash basis."""
    return _apply([patch(_NATIVE_BUILD, new=native), patch(_OPTIONS_BUILD, new=options)])


def _by_basis(fake: _FakeSupabase) -> dict[str, Any] | None:
    """The metrics_json_by_basis object from the last strategy_analytics upsert
    that carried it (the additive by-basis write)."""
    for table, payload, _ in reversed(fake.upserts):
        if table == "strategy_analytics" and isinstance(payload, dict) \
                and "metrics_json_by_basis" in payload:
            return payload["metrics_json_by_basis"]
    return None


# ---------------------------------------------------------------------------
# Collapse #5 (D4) — asset_class is THE annualization clock selector; the #597
# venue blend survives only as the retained fail-loud sanity cross-check.
# ---------------------------------------------------------------------------


def _venue_blend_periods(venues: list[str]) -> int:
    """The legacy #597 venue-blend rule (365 if ANY member venue crypto else 252),
    reconstructed here from the module's canonical crypto-venue set so the equality
    assertion below pins THE rule the worker cross-checks, not a duplicate literal."""
    return (
        PERIODS_PER_YEAR_CRYPTO
        if any(v in _jw._COMPOSITE_CRYPTO_VENUES for v in venues)
        else DEFAULT_PERIODS_PER_YEAR
    )


@pytest.mark.parametrize(
    "asset_class, venues",
    [
        # Every VALID composite fixture in this suite + the parity suite is a
        # crypto-asset_class book over crypto venues (deribit and/or a ccxt member
        # like bybit). Enumerate the venue shapes those fixtures exercise.
        ("crypto", ["deribit"]),               # the dominant Deribit-only fixtures
        ("crypto", ["deribit", "deribit"]),    # two-Deribit-member fixtures
        ("crypto", ["deribit", "bybit"]),      # ccxt-member-joins-stitch fixtures
        ("crypto", ["bybit", "deribit"]),
    ],
)
def test_periods_per_year_two_rules_resolve_equal_across_valid_fixtures(
    asset_class: str, venues: list[str]
) -> None:
    """#5 SAFETY ASSERTION (D4): across every VALID composite fixture shape in this
    suite, the ONE selector — periods_per_year_for_asset_class(asset_class) — resolves
    EQUAL to the legacy #597 venue blend. This is exactly why collapsing the selector
    changes NO live scalar (no shipping composite ever carried a divergent clock: the
    F-1 backstop landed in the SAME commit as composite GA). The DELIBERATE inequality
    — a wrong-asset_class composite — is the retained fail-loud arm's job, pinned by
    test_traditional_asset_class_composite_fails_loud_retained_check below."""
    selector = periods_per_year_for_asset_class(asset_class)
    assert selector == _venue_blend_periods(venues), (
        "the asset_class selector and the #597 venue blend must agree on every "
        "shipping composite fixture — otherwise the #5 collapse would move a live "
        f"scalar (asset_class={asset_class!r} venues={venues})"
    )


@pytest.mark.asyncio
async def test_traditional_asset_class_composite_fails_loud_retained_check() -> None:
    """D4 retained fail-loud sanity assert: with asset_class now THE selector, a
    composite left at asset_class='traditional' (√252) over a crypto venue (deribit →
    venue blend √365) must STILL fail PERMANENT — the venue blend is the cross-check
    and disagreement is a hard stop, never a silent √252 annualization. The compute
    is NEVER reached (no csv_daily_returns write, no by-basis object). Neuter (delete
    the retained cross-check arm) → the job proceeds to DONE with √252 scalars → RED."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        strategy_row={
            "id": _STRATEGY_ID,
            "asset_class": "traditional",  # √252 ≠ deribit venue blend √365
            "returns_denominator_config": _TEST_CONFIG,
        },
    )
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    # Terminal 'failed' stamp so the wizard poller reaches a gate.
    assert any(
        isinstance(p, dict) and p.get("computation_status") == "failed"
        for _t, p, _c in fake.upserts
    ), "asset_class/venue-blend disagreement must stamp a terminal failed row"
    # The compute path must NOT have been reached — fail-loud is BEFORE any persist.
    assert not any(t == "csv_daily_returns" for t, _, _ in fake.upserts)
    assert not any(
        isinstance(p, dict) and "metrics_json_by_basis" in p
        for _t, p, _c in fake.upserts
    ), "no by-basis object may ship for a clock-disagreement composite"


@pytest.mark.asyncio
async def test_clock_disagreement_user_copy_carries_no_internals() -> None:
    """WR-01 (162-REVIEW) — HONEST-01's message/detail split at THIS refusal.

    ``strategy_analytics.computation_error`` renders VERBATIM to the account
    holder. This stamp used to write the developer sentence there: both
    annualization clocks interpolated as ``(252/yr)`` / ``(365/yr)``, the
    internal column name ``asset_class``, an issue number, and a remedy —
    "Re-derive asset_class (crypto for a crypto-venue composite)." — that only an
    engineer with repo access can act on. An account holder cannot re-derive
    anything, so the sentence prescribed a step that could not work.

    ⭐ The claim pinned here is the SENTENCE, not a word: the user-visible copy
    carries NO numeric internal (neither clock), no internal identifier, and no
    engineer-addressed remedy — while ``DispatchResult.error_message``
    (→ ``compute_jobs.last_error``, admin-only) still names BOTH clocks, so the
    operator can still tell which two disagreed. Part (3) of the same invariant
    ``test_allocator_positions.py`` holds over ``api_keys.sync_error``.

    Neuter to redden: collapse the ``detail=`` argument back into the positional
    ``message`` (the pre-fix single-string call).
    """
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        strategy_row={
            "id": _STRATEGY_ID,
            "asset_class": "traditional",  # √252 ≠ deribit venue blend √365
            "returns_denominator_config": _TEST_CONFIG,
        },
    )
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.FAILED
    stamps = [
        p for t, p, _c in fake.upserts
        if t == "strategy_analytics"
        and isinstance(p, dict)
        and "computation_error" in p
    ]
    assert len(stamps) == 1, (
        "the refusal must stamp exactly one terminal row carrying the user "
        f"sentence, or nothing below is reading the user column; got {fake.upserts!r}"
    )
    copy = stamps[0]["computation_error"]
    assert isinstance(copy, str) and copy, (
        "the refusal must still write a user-visible sentence — this test is "
        f"about WHAT it says, not about softening it: {copy!r}"
    )

    # (1) No numeric internal. Both annualization clocks used to be interpolated
    # here; a digit in this sentence can only have come from one of them.
    assert not any(ch.isdigit() for ch in copy), (
        "a number reached strategy_analytics.computation_error — the only "
        "numbers at this site are the two annualization clocks, which mean "
        f"nothing to the account holder who reads this verbatim: {copy!r}"
    )
    # (2) No internal identifier and no remedy addressed to an engineer.
    for token in ("asset_class", "Re-derive", "venue blend", "#597"):
        assert token not in copy, (
            f"{token!r} reached the sentence the account holder reads: {copy!r}"
        )

    # (3) The DIAGNOSIS survives where an engineer reads it. Hand-typed clock
    # literals: √252 traditional / √365 crypto (services/metrics.py) — the point
    # is that the operator can still tell WHICH two clocks disagreed.
    assert result.error_message is not None
    for clock in ("252", "365"):
        assert clock in result.error_message, (
            "the operator string must still name both annualization clocks — "
            "curating the user column must not blind the operator: "
            f"{result.error_message!r}"
        )


@pytest.mark.asyncio
async def test_zero_members_permanent_failed() -> None:
    """A composite with no strategy_keys members is structurally broken —
    permanent FAILED (never enqueued-forever), and a terminal analytics stamp."""
    fake = _FakeSupabase(members=[])
    with _apply(_deribit_patches(fake, combine_returns=[], has_option_activity=False)):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    assert any(u[0] == "strategy_analytics" for u in fake.upserts)


@pytest.mark.asyncio
async def test_declared_window_overlap_permanent_before_any_crawl() -> None:
    """Overlapping DECLARED windows fail loud BEFORE any exchange crawl —
    permanent, and build_deribit_native_ledger is never reached."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-15"),
        _member(2, "2024-02-01", None),  # overlaps seq 1
    ])
    ledger_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport()))
    patches = _deribit_patches(fake, combine_returns=[], has_option_activity=False)
    with _apply(patches), patch(
        "services.deribit_ingest.build_deribit_native_ledger", new=ledger_spy
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    ledger_spy.assert_not_called()


@pytest.mark.asyncio
async def test_happy_path_two_member_fanout_combined_scalars() -> None:
    """W-1 worker↔acceptance seam: drive run_stitch_composite_job end-to-end over
    two stubbed per-key ledgers through the REAL clip→overlap→arithmetic-stitch→
    gap-fill→compute_all_metrics orchestration and assert the combined scalars —
    arithmetic-sum cumulative (Σr) + inception-seeded maxDD. Option-active members
    keep the MTM gate CLOSED (cash-only)."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    meta: dict[str, Any] = {}
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, meta), (m2, meta)],
        has_option_activity=True,  # gate CLOSED → cash-only
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert "cash_settlement" in by_basis
    assert "mark_to_market" not in by_basis  # gated off (option-active)
    cash = by_basis["cash_settlement"]
    assert cash["cumulative_return"] == pytest.approx(0.05)
    assert cash["max_drawdown"] == pytest.approx(-0.10)


@pytest.mark.asyncio
async def test_deribit_member_reconstruction_runs_off_event_loop() -> None:
    """WEDGE-01 regression (Eclipse incident 2026-07-19): the SYNCHRONOUS CPU-bound
    combine_native_ledger MUST run OFF the shared event-loop thread via
    asyncio.to_thread, so a heavy multi-key Deribit stitch can never block the
    FLIPRETRY-04 healthz heartbeat (main_worker.py:642 — it advances LAST_TICK_AT
    only when the loop is SERVICING it). A blocked loop → healthz false-stale →
    Railway 503-restart ~90s later → the job is orphaned 'running' under the dead
    worker BEFORE the 1200s outer wait_for can fire (the exact Eclipse failure).

    Intent (Rule 9), not incidental behaviour: proven by THREAD IDENTITY — the
    combine executes in a worker thread (ident != the event-loop thread). Run
    inline on the loop (the pre-fix code) the idents MATCH and this fails."""
    loop_thread_id = threading.get_ident()
    seen_threads: list[int] = []
    _series = [
        _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)]),
        _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)]),
    ]

    def _combine(*_a: Any, **_k: Any) -> tuple[pd.Series, dict[str, Any]]:
        seen_threads.append(threading.get_ident())
        # Phase 132: an options composite runs cash + smoothed passes → the two members
        # are combined twice each; cycle the 2-series fixture across the 4 calls.
        return _series[(len(seen_threads) - 1) % len(_series)], {}

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    # Override the harness's combine MagicMock (innermost patch wins; the
    # function-local `from services.broker_dailies import combine_native_ledger`
    # resolves it at call time) with our thread-capturing sync stub.
    with _apply(_deribit_patches(
        fake, combine_returns=[], has_option_activity=True,
    )), patch(
        "services.broker_dailies.combine_native_ledger",
        new=MagicMock(side_effect=_combine),
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.DONE
    # Phase 132: 2 members × (cash pass + smoothed pass) = 4 off-loop combines.
    assert len(seen_threads) == 4, "both members' cash + smoothed combines must run"
    assert all(t != loop_thread_id for t in seen_threads), (
        "combine_native_ledger ran on the event-loop thread — it MUST be offloaded "
        "via asyncio.to_thread (WEDGE-01) so CPU-bound pandas cannot starve the "
        "healthz heartbeat and trip a Railway restart"
    )


@pytest.mark.asyncio
async def test_gap_days_absent_from_csv_upsert_but_dense_for_metrics() -> None:
    """Pitfall 2: the calendar gap between the two member windows is ABSENT from
    the csv_daily_returns payload (never 0.0-written as flat performance), yet the
    metrics see a dense gap-filled series (cumulative still computes)."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-01-03"),
        _member(2, "2024-01-10", None),  # 6-day gap Jan-04..Jan-09
    ])
    m1 = _returns([("2024-01-01", 0.02), ("2024-01-02", 0.01)])
    m2 = _returns([("2024-01-10", 0.03), ("2024-01-11", -0.01)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    # The csv_daily_returns upsert payload carries ONLY the 4 real days.
    csv_rows = [
        row
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for row in payload
    ]
    written_dates = {r["date"] for r in csv_rows}
    assert written_dates == {"2024-01-01", "2024-01-02", "2024-01-10", "2024-01-11"}
    assert "2024-01-05" not in written_dates  # gap day never written


@pytest.mark.asyncio
async def test_composite_benchmark_read_starts_at_the_first_stitched_date() -> None:
    """Phase 170.2 (SC-5): the composite's BTC benchmark is read from the FIRST date
    of the series it pairs, not from a fixed trailing window. A trailing window
    silently drops the alpha/beta/correlation history of any composite older than
    the window. The oracle is independent of the worker's own index: the earliest
    date the worker PERSISTED to csv_daily_returns for this stitched series.

    Neuter (drop ``since=`` at the stitched site) -> ``since`` is absent and this
    reddens."""
    from datetime import date

    fake = _FakeSupabase(members=[
        _member(1, "2024-03-05", "2024-03-20"),
        _member(2, "2024-03-20", None),
    ])
    m1 = _returns([("2024-03-05", 0.02), ("2024-03-06", 0.01)])
    m2 = _returns([("2024-03-20", 0.03), ("2024-03-21", -0.01)])
    bench_spy = AsyncMock(return_value=(None, True))
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )), patch("services.benchmark.get_benchmark_returns", new=bench_spy):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE

    persisted = sorted(
        row["date"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for row in payload
    )
    assert persisted[0] == "2024-03-05"

    bench_spy.assert_awaited_once()
    assert bench_spy.await_args.args == ("BTC",)
    assert bench_spy.await_args.kwargs.get("since") == date.fromisoformat(persisted[0])


@pytest.mark.asyncio
async def test_degenerate_under_two_day_composite_permanent_not_raised() -> None:
    """F2 (Phase 86): a near-fully-clipped / ≤1-day-history composite yields a
    stitched series with <2 PRESENT days. The <2-day guard must fire BEFORE
    _metrics_json_for → compute_all_metrics (which raises a BARE ValueError that
    classify_exception maps to RETRYABLE → retry-forever, wizard poller spins).

    Post-fix: the job RETURNS a permanent FAILED with a terminal 'failed' stamp,
    never raising. Neuter (drop the hoisted guard) → compute_all_metrics raises
    ValueError uncaught → this test reddens (the raise escapes)."""
    fake = _FakeSupabase(members=[_member(1, "2024-01-01", None)])
    m1 = _returns([("2024-01-01", 0.05)])  # exactly ONE present day
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {})], has_option_activity=True,
    )):
        # Must NOT raise — a degenerate composite is a classified permanent, not
        # an unclassified ValueError.
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    # Terminal 'failed' analytics stamp so the wizard poller reaches a gate.
    failed_stamps = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
    ]
    assert failed_stamps, "degenerate composite must stamp a terminal failed row"
    # The compute path must NOT have been reached — no csv_daily_returns write.
    assert not any(t == "csv_daily_returns" for t, _, _ in fake.upserts)


@pytest.mark.asyncio
async def test_mtm_admitted_perp_only_second_pass_writes_both_bases() -> None:
    """Perp-only members (no option activity, all deribit) → MTM gate OPEN → a
    SECOND ledger pass with pnl_basis='mark_to_market' → metrics_json_by_basis
    carries BOTH bases."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    # cash pass (m1, m2) then MTM pass (m1, m2) → 4 combine calls.
    build_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )))
    patches = _deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=False,  # gate OPEN
    )
    with _apply(patches), patch(
        "services.deribit_ingest.build_deribit_native_ledger", new=build_spy
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement", "mark_to_market"}
    # The second pass built the ledger with the MTM basis.
    mtm_calls = [
        c for c in build_spy.await_args_list
        if c.kwargs.get("pnl_basis") == "mark_to_market"
    ]
    assert mtm_calls, "MTM-admitted composite must run a mark_to_market ledger pass"


@pytest.mark.asyncio
async def test_mtm_series_persists_before_done_scalar_write() -> None:
    """BACKEND FIX 2 — the mark_to_market daily-return SERIES row must be written
    BEFORE the DONE-bearing headline/by-basis SCALAR upsert. The by-basis MTM scalar
    is the F-4 read gate; if it landed first and a transient series upsert then failed
    on a re-stitch, the gate would render fresh scalars over a stale/missing series.
    Falsifiable: revert the persist order → series index > headline index → RED."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=False,  # gate OPEN → MTM series is actually written
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE

    # Index of the MTM series write (rpc upsert_strategy_analytics_series_batch whose
    # p_kinds carries the mtm_daily_returns kind — distinct from the cash sibling RPC).
    series_idx = next(
        i for i, c in enumerate(fake.call_order)
        if c[0] == "rpc"
        and c[1] == "upsert_strategy_analytics_series_batch"
        and "mtm_daily_returns" in (c[2].get("p_kinds") or {})
    )
    # Index of the DONE-bearing headline/by-basis scalar upsert (carries
    # metrics_json_by_basis — the F-4 read gate).
    headline_idx = next(
        i for i, c in enumerate(fake.call_order)
        if c[0] == "upsert"
        and c[1] == "strategy_analytics"
        and isinstance(c[2], dict)
        and "metrics_json_by_basis" in c[2]
    )
    assert series_idx < headline_idx, (
        "MTM series must persist BEFORE the DONE-bearing scalar write "
        f"(series@{series_idx} vs headline@{headline_idx})"
    )


@pytest.mark.asyncio
async def test_cash_series_persists_before_done_scalar_write() -> None:
    """SC-5 (D5) — the cash twin of the MTM ordering guard: the cash_settlement
    daily-return SERIES row must be written BEFORE the DONE-bearing headline/by-basis
    SCALAR upsert, so a worker death before the flip never leaves a complete scalar
    without its series (MED-1's read gate un-trusts a scalar whose series is absent).
    Falsifiable: move the cash persist AFTER the headline → series index > headline
    index → RED."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {})],
        has_option_activity=True,  # gate CLOSED → cash-only (cash series RPC written)
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE

    # Index of the cash series write (rpc upsert_strategy_analytics_series_batch whose
    # p_kinds carries the cash_settlement kind — distinct from the sibling-metric RPC).
    series_idx = next(
        i for i, c in enumerate(fake.call_order)
        if c[0] == "rpc"
        and c[1] == "upsert_strategy_analytics_series_batch"
        and "cash_settlement" in (c[2].get("p_kinds") or {})
    )
    headline_idx = next(
        i for i, c in enumerate(fake.call_order)
        if c[0] == "upsert"
        and c[1] == "strategy_analytics"
        and isinstance(c[2], dict)
        and "metrics_json_by_basis" in c[2]
    )
    assert series_idx < headline_idx, (
        "cash series must persist BEFORE the DONE-bearing scalar write "
        f"(series@{series_idx} vs headline@{headline_idx})"
    )
    # The persisted cash payload carries the schema-2 shape + the D1/LOW-2 conventions.
    cash_payload = fake.call_order[series_idx][2]["p_kinds"]["cash_settlement"]
    assert cash_payload["schema"] == 2
    assert cash_payload["conventions"]["densify"] == "sparse"
    assert cash_payload["conventions"]["benchmark"] == "BTC"


@pytest.mark.asyncio
async def test_cash_series_persist_failure_aborts_before_any_done_headline() -> None:
    """SC-5 (D5) KILL-POINT: a raising cash-series persist aborts the job BEFORE any
    DONE-bearing headline write — the capture contains NO strategy_analytics upsert with
    computation_status complete/complete_with_warnings, so the read gate can never see a
    complete scalar without its series. A fresh re-run (no fault) completes cleanly,
    proving idempotence via _reconcile_full_delete + single-row series upserts. Neuter
    (swallow the persist failure, or write the headline first) → a complete headline
    lands despite the failed series → RED."""
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])

    # Fault run: the cash-series RPC raises. db_execute is fail-loud (re-raises), so the
    # job aborts at the cash persist — BEFORE the headline flip.
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        raise_on_rpc="upsert_strategy_analytics_series_batch",
    )
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        with pytest.raises(RuntimeError):
            await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    # The abort happened AT the cash series persist (it was attempted)…
    assert any(
        name == "upsert_strategy_analytics_series_batch"
        and "cash_settlement" in (args.get("p_kinds") or {})
        for name, args in fake.rpc_calls
    ), "the cash series persist must have been attempted"
    # …and NO complete headline landed.
    assert not any(
        isinstance(p, dict)
        and str(p.get("computation_status", "")).startswith("complete")
        for _t, p, _c in fake.upserts
    ), "no complete headline may land when the cash series persist failed"

    # Re-run cleanly (fresh capture, no fault) → DONE with a complete headline.
    fake2 = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    with _apply(_deribit_patches(
        fake2, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    assert any(
        isinstance(p, dict)
        and str(p.get("computation_status", "")).startswith("complete")
        for _t, p, _c in fake2.upserts
    ), "a clean re-run must complete (idempotent heal)"


@pytest.mark.asyncio
async def test_mtm_degenerate_length_gets_dedicated_message_not_chain_break() -> None:
    """BACKEND FIX 3 — a gate-OPEN composite whose CASH pass has ≥2 days but whose
    MTM second pass stitches to < 2 interpretable days must fail with an ACCURATE
    degenerate-length message, NOT the misattributed 'interior chain-break under the
    arithmetic convention' the generic ValueError arm would stamp. Falsifiable: drop
    the < 2 guard → compute_all_metrics raises → the chain-break wording is stamped."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    # Cash pass: 2 finite days per member → cash succeeds and we reach the MTM pass.
    cash_m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    cash_m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    # MTM pass: member 1 has ONE finite day; member 2 is a single NaN day, so the
    # stitched MTM series carries < 2 interpretable days (degenerate length).
    mtm_m1 = _returns([("2024-01-01", 0.10)])
    mtm_m2 = pd.Series(
        [float("nan")], index=pd.DatetimeIndex(["2024-02-01"]).as_unit("us"),
        dtype="float64",
    )
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(cash_m1, {}), (cash_m2, {}), (mtm_m1, {}), (mtm_m2, {})],
        has_option_activity=False,  # gate OPEN → the MTM second pass runs
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    assert "degenerate-length" in (result.error_message or "")
    # The accurate dedicated message is stamped, NOT the chain-break misattribution.
    failed_msgs = [
        payload.get("computation_error")
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
    ]
    assert any(
        m and "fewer than two interpretable days" in m for m in failed_msgs
    ), failed_msgs
    assert not any(
        m and "interior chain-break" in m for m in failed_msgs
    ), "degenerate length must NOT be misattributed to a chain-break"


@pytest.mark.asyncio
async def test_mtm_gated_reason_in_dq_flags_when_option_active() -> None:
    """An option-active member gates MTM off; the reason is carried in
    data_quality_flags for Phase 90 (never JSON null in the by-basis object).

    Phase 252 (G252-MTM-PROMOTION) intent change: the reason is carried on an
    option-active composite whose smoothed headline is NOT promoted. With the smoothed
    build computing, the headline is promoted and the reason is dropped (pinned in the
    G252 block below), so this case forces a smoothed STRUCTURAL degrade: the cash
    headline ships and the named withhold stays, which is what it always protected."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    _opt_report = CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=True,
    )

    async def _build(exchange: Any, *, account_state: Any, pnl_basis: str,
                     exclude_spot_extraction: bool, nav_twin: bool = False,
                     retain_raw_rows: bool = False, report: Any = None) -> Any:
        if pnl_basis == "smoothed_mtm":
            raise LedgerValuationError("no smoothed mark at book-channel boundary")
        return (_stub_ledger(), _opt_report)

    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )), _dual_patches(AsyncMock(side_effect=_build), AsyncMock(side_effect=_build)):
        await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    by_basis = _by_basis(fake)
    assert by_basis is not None
    # A degraded smoothed pass omits the smoothed key; MTM stays gated off.
    assert set(by_basis) == {"cash_settlement"}
    # Phase 102 MTM-02 (Option A, COMPOSE-2): an options-member composite persists
    # NO mark_to_market key (never a JSON null in the by-basis object) — the honest-
    # disabled contract, tied to the value-imported constant (rename-decouple guard).
    assert "mark_to_market" not in by_basis
    # mtm_gated_reason surfaced in the merged DQ flags.
    dq = None
    for table, payload, _ in reversed(fake.upserts):
        if table == "strategy_analytics" and isinstance(payload, dict) \
                and "data_quality_flags" in payload \
                and "metrics_json_by_basis" in payload:
            dq = payload["data_quality_flags"]
            break
    assert dq is not None
    assert dq.get("mtm_gated_reason") == MTM_REASON_OPTIONS == "unsmoothed_options_book"


# ── Phase 132 (SMTM-01): the composite smoothed_mtm THIRD pass OPENS the gate ────


@pytest.mark.asyncio
async def test_options_composite_persists_smoothed_while_mtm_gated() -> None:
    """THE PHASE POINT (composite): an options-member composite keeps mark_to_market
    honestly GATED OFF (reason unsmoothed_options_book, key ABSENT) YET persists a
    smoothed_mtm basis — smoothed OPENS what the MTM gate keeps closed. The by-basis
    object is {cash_settlement, smoothed_mtm}; the mtm gate reason is UNCHANGED. Neuter
    (skip the smoothed pass / let smoothed 'fix' the mtm reason) → RED."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    # cash pass (m1, m2) then SMOOTHED pass (m1, m2) → 4 combine calls (MTM gated off).
    _rep = CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=True,
    )
    build_spy = AsyncMock(return_value=(_stub_ledger(), _rep))
    options_spy = AsyncMock(return_value=(_stub_ledger(), _rep))
    patches = _deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=True,  # MTM gate CLOSED; smoothed gate OPEN
    )
    with _apply(patches), _dual_patches(build_spy, options_spy):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
        # LOW-02 (132 review): grab the ACTIVE harness combine mock while the patch
        # is still applied — the exact-count assertion below is the load-bearing
        # pass-arity oracle.
        import services.broker_dailies as _bd

        _combine_mock = _bd.combine_native_ledger
    assert result.outcome == DispatchOutcome.DONE
    # LOW-02 (132 review): the harness DOUBLES combine_returns for options
    # composites, so a finite-list StopIteration no longer catches every extra
    # fan-out (this caller sizes for both passes → 4 spare doubled entries would
    # silently absorb a duplicate smoothed fan-out: same persisted output, doubled
    # live crawls in production). Pin the EXACT arity: 2 members × (cash pass +
    # smoothed pass) = 4 combines, MTM gated off. A duplicate smoothed fan-out (6)
    # OR a silently-skipped pass (2) reddens here.
    assert _combine_mock.call_count == 4, (
        "an options composite runs EXACTLY one cash + one smoothed combine per "
        "member (MTM gated off) — any extra/missing fan-out is a live-crawl bug"
    )
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement", "smoothed_mtm"}, (
        "an options composite persists cash + smoothed_mtm; MTM stays gated off"
    )
    assert "mark_to_market" not in by_basis  # never JSON null; honestly gated off
    # The MTM gate decision is BYTE-UNCHANGED: mark_to_market is absent from the by-basis
    # object above. Phase 252 (G252-MTM-PROMOTION) intent change: the stored REASON is no
    # longer asserted here, because a composite whose smoothed build computes is PROMOTED
    # and drops the named withhold (marker headline_basis instead); the unpromoted forms
    # that keep the reason are pinned in the G252 block below.
    dq = None
    for table, payload, _ in reversed(fake.upserts):
        if table == "strategy_analytics" and isinstance(payload, dict) \
                and "data_quality_flags" in payload \
                and "metrics_json_by_basis" in payload:
            dq = payload["data_quality_flags"]
            break
    assert dq is not None
    assert MTM_REASON_OPTIONS == "unsmoothed_options_book"
    assert dq.get("headline_basis") == "smoothed_mtm"
    assert "mtm_gated_reason" not in dq
    # The smoothed pass built the ledger with the smoothed_mtm basis (Plan 252-11: through
    # the options builder, from the cash pass's retained crawl).
    smoothed_calls = [
        c for c in options_spy.await_args_list
        if c.kwargs.get("pnl_basis") == "smoothed_mtm"
    ]
    assert smoothed_calls, "options composite must run a smoothed_mtm ledger pass"
    assert not any(
        c.kwargs.get("pnl_basis") == "smoothed_mtm" for c in build_spy.await_args_list
    ), "the smoothed ledger must NOT come from a second crawl (the native builder)"


# ── Phase 252: SMOOTHED_MTM_ENABLED no longer gates the COMPOSITE smoothed pass ─────

@pytest.mark.asyncio
async def test_smoothed_flag_off_composite_still_runs_smoothed_pass(monkeypatch) -> None:
    """Phase 134 kill-switch intent, CHANGED by Phase 252 (G252-MTM-PROMOTION). It was
    ``test_smoothed_dark_launch_composite_skips_smoothed_pass``: with the flag off the
    composite ran NO smoothed pass. The founder's 2026-11-25 ruling makes the smoothed
    basis the headline candidate for an option-active composite, so the composite pass
    runs whatever the flag says (GLB-3 still degrades every structural, budget and
    timeout failure). With the flag off an options composite therefore runs cash +
    smoothed (2 members x 2 passes = 4 combines, MTM honestly gated off) and persists
    {cash_settlement, smoothed_mtm}. The flag keeps gating the single-key pass
    (tests/test_mtm_single_key.py, unedited). The no-option half is pinned by
    test_g252_no_option_composite_is_byte_identical_with_the_flag_unset_and_set."""
    monkeypatch.delenv("SMOOTHED_MTM_ENABLED", raising=False)
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    _rep = CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=True,
    )
    build_spy = AsyncMock(return_value=(_stub_ledger(), _rep))
    options_spy = AsyncMock(return_value=(_stub_ledger(), _rep))
    patches = _deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=True,
    )
    with _apply(patches), _dual_patches(build_spy, options_spy):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
        import services.broker_dailies as _bd

        _combine_mock = _bd.combine_native_ledger
    assert result.outcome == DispatchOutcome.DONE
    assert _combine_mock.call_count == 4, (
        "flag off: an options composite still runs cash + smoothed (2 members x 2 passes)"
    )
    assert any(
        c.kwargs.get("pnl_basis") == "smoothed_mtm" for c in options_spy.await_args_list
    ), "flag off: the composite smoothed_mtm ledger pass must run (Phase 252)"
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement", "smoothed_mtm"}


# ── GLB-3: the composite smoothed THIRD pass DEGRADES (structural + budget) ──────

def _no_failed_stamp(fake: _FakeSupabase) -> bool:
    """True iff no strategy_analytics upsert stamped computation_status='failed' — a
    smoothed degrade must leave the healthy cash composite terminal-clean."""
    return not any(
        table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
        for table, payload, _ in fake.upserts
    )


@pytest.mark.asyncio
async def test_smoothed_composite_structural_failure_degrades() -> None:
    """GLB-3(a): a per-member LedgerValuationError on the SMOOTHED fan-out (holed
    option marks) DEGRADES the whole smoothed basis — the composite still completes
    DONE with the cash headline, the smoothed_mtm by-basis key is OMITTED, and NO
    terminal failed stamp lands. This proves flipping SMOOTHED_MTM_ENABLED ON can never
    sink a healthy options composite. Neuter (drop the structural_degrade re-raise so
    _reconstruct_all _stamp_failed + returns a permanent DispatchResult) → RED: the job
    FAILS permanent and stamps the composite failed."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    _options_report = CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=True,
    )

    async def _build(exchange: Any, *, account_state: Any, pnl_basis: str,
                     exclude_spot_extraction: bool, nav_twin: bool = False,
                     retain_raw_rows: bool = False, report: Any = None) -> Any:
        # The cash fan-out builds cleanly; the smoothed re-crawl hits a structural
        # mark-hole on the first member.
        if pnl_basis == "smoothed_mtm":
            raise LedgerValuationError(
                "member BTC-27JUN25-100000-C: no smoothed mark at book-channel boundary"
            )
        return (_stub_ledger(), _options_report)

    build_spy = AsyncMock(side_effect=_build)
    options_spy = AsyncMock(side_effect=_build)
    patches = _deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=True,  # MTM gated off; smoothed gate open
    )
    with _apply(patches), _dual_patches(build_spy, options_spy):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, (
        "a structural smoothed member failure must DEGRADE — the cash composite ships, "
        "never a whole-job FAILED"
    )
    # The smoothed fan-out WAS attempted (proves the degrade path, not a silent skip).
    assert any(
        c.kwargs.get("pnl_basis") == "smoothed_mtm"
        for c in options_spy.await_args_list
    ), "the smoothed_mtm build must be attempted before the structural degrade"
    assert _no_failed_stamp(fake), (
        "a smoothed structural degrade must NOT stamp the composite analytics failed"
    )
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement"}, (
        "the smoothed_mtm key is OMITTED on a structural degrade; MTM stays gated off "
        "for the options book → cash_settlement only"
    )


async def _overrun_the_smoothed_bound() -> None:
    """Called once the smoothed build has started: move the event loop's clock past the
    real bound, so the wait_for around the build fires at the next step. A small real
    budget would not do: a slow runner can use it up before the smoothed pass starts,
    and the pass is then skipped instead of cut off. Without the wait_for this sleeps
    five real seconds and returns, so the build completes and the caller's test fails."""
    loop = asyncio.get_running_loop()
    real_time = loop.time
    loop.time = lambda: real_time() + _jw.TIMEOUT_PER_KIND["stitch_composite"]  # type: ignore[method-assign]
    await asyncio.sleep(5)


@pytest.mark.asyncio
async def test_smoothed_composite_budget_overrun_degrades() -> None:
    """GLB-3(b): when the smoothed fan-out overruns its slice of the stitch_composite
    budget the bounded asyncio.wait_for fires and the pass DEGRADES — the composite
    completes DONE (cash headline, smoothed_mtm OMITTED), never a whole-job transient
    that retries to failed_final and sinks the healthy cash headline. Neuter (drop the
    wait_for bound on the smoothed fan-out) → RED: the 5s sleep runs to completion (or
    the OUTER dispatch wait_for fires instead → transient), never a clean DONE."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    _options_report = CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=True,
    )

    async def _build(exchange: Any, *, account_state: Any, pnl_basis: str,
                     exclude_spot_extraction: bool, nav_twin: bool = False,
                     retain_raw_rows: bool = False, report: Any = None) -> Any:
        # The cash fan-out returns instantly; the smoothed re-crawl overruns its
        # bounded slice so the outer wait_for fires and degrades.
        if pnl_basis == "smoothed_mtm":
            await _overrun_the_smoothed_bound()
        return (_stub_ledger(), _options_report)

    build_spy = AsyncMock(side_effect=_build)
    options_spy = AsyncMock(side_effect=_build)
    patches = _deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=True,
    )
    with _apply(patches), _dual_patches(build_spy, options_spy):
        # Founder 2026-12-30: earlier attempts retry (the charts come from this pass); the last degrades.
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID, **_LAST_ATTEMPT})
    assert result.outcome == DispatchOutcome.DONE, (
        "a smoothed budget overrun must DEGRADE (cash composite ships DONE), never a "
        "transient that retries to failed_final"
    )
    # The smoothed crawl WAS started (proves the wait_for path fired, not a floor-skip).
    assert any(
        c.kwargs.get("pnl_basis") == "smoothed_mtm"
        for c in options_spy.await_args_list
    ), "the smoothed_mtm build must be started before the bounded wait_for degrades it"
    assert _no_failed_stamp(fake), (
        "a smoothed budget-overrun degrade must NOT stamp the composite failed"
    )
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement"}, (
        "the smoothed_mtm key is OMITTED on a budget-overrun degrade; cash ships"
    )


@pytest.mark.asyncio
async def test_perp_only_composite_persists_no_smoothed_artifacts() -> None:
    """SC-4 (composite): a perp-only (no option activity) composite persists NO
    smoothed_mtm artifacts — the by-basis object is {cash_settlement, mark_to_market}
    (MTM gate OPEN), smoothed_mtm ABSENT, and NO smoothed_mtm series row is written.
    Neuter (run the smoothed pass unconditionally) → RED."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    _rep = CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )
    build_spy = AsyncMock(return_value=(_stub_ledger(), _rep))
    options_spy = AsyncMock(return_value=(_stub_ledger(), _rep))
    patches = _deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=False,  # MTM gate OPEN; smoothed gate CLOSED (no options)
    )
    with _apply(patches), _dual_patches(build_spy, options_spy):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement", "mark_to_market"}, (
        "a perp-only composite persists NO smoothed_mtm (SC-4)"
    )
    assert "smoothed_mtm" not in by_basis
    # No smoothed_mtm ledger pass was run. Plan 252-11: the smoothed pass is an options-
    # builder call now, so the negative assertion reads that spy (the native one never
    # sees the smoothed basis, which would leave this vacuous).
    assert options_spy.await_count == 0, "a no-option composite must NOT run a smoothed pass"
    assert not any(
        c.kwargs.get("pnl_basis") == "smoothed_mtm"
        for c in build_spy.await_args_list
    ), "a no-option composite must NOT run a smoothed_mtm ledger pass"


@pytest.mark.asyncio
async def test_smoothed_cash_degraded_member_divergence_fails_transient() -> None:
    """Phase 133 (SMTM-01) — the smoothed sibling of
    test_mtm_cash_degraded_member_divergence_fails_transient. The smoothed THIRD pass
    re-crawls every member LIVE, so a ccxt member can degrade in the cash pass yet
    momentarily RECONSTRUCT in the smoothed re-crawl (a same-UTC-day price now cached).
    If that happens the smoothed basis would be computed over a DIFFERENT member set
    than the cash headline while the factsheet says "Key N excluded" — mismatched bases.
    The job must FAIL LOUD TRANSIENT on the divergence (a re-run re-crawls both passes
    consistently), stamping NOTHING and persisting NO smoothed by-basis key. RED before
    the guard: the job returns DONE with a smoothed basis over a divergent member set.

    The divergence is injected at the REAL-math flow seam (`_reconstruct_ccxt_member` is
    a closure, not module-patchable): `ccxt_rows_to_dated_flows` raises on the FIRST
    (cash-pass seq-2) call and succeeds on the SECOND (smoothed-pass seq-2) call, so seq
    2 degrades in cash but reconstructs in smoothed. The deribit member (seq 1) is an
    OPTIONS book so MTM stays gated (no MTM pass) and the smoothed gate OPENS — the
    smoothed pass compares its degraded set against the cash pass's `degraded_members`
    (NOT the mtm-arm-scoped `_cash_degraded_seqs`)."""
    from services.ccxt_flows import ccxt_rows_to_dated_flows as _real_flows

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),   # deribit, OPTIONS → MTM gated, smoothed OPEN
        _member(2, "2024-02-01", None),           # bybit — degrades cash, reconstructs smoothed
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    _flows_calls = {"n": 0}

    def _flows_side_effect(rows: Any, *, venue: str, price_index: Any, **kw: Any) -> Any:
        _flows_calls["n"] += 1
        if _flows_calls["n"] == 1:
            # Cash pass seq-2: a transient live-read failure → seq 2 degrades.
            raise NavReconstructionError("cash-pass transient unpriceable flow")
        # Smoothed pass seq-2: the re-crawl now succeeds → seq 2 reconstructs.
        return _real_flows(rows, venue=venue, price_index=price_index, **kw)

    patches = _deribit_patches(
        fake,
        # deribit seq1 only (seq2 is a ccxt member); the harness DOUBLES this for the
        # cash + smoothed fan-outs when has_option_activity is True.
        combine_returns=[(m1, {})],
        has_option_activity=True,               # options → MTM gated off, smoothed gate OPEN
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],  # harness DOUBLES both passes
    ) + _ccxt_fetch_patches(
        realized=_CCXT_REALIZED,
        funding=_CCXT_FUNDING,
    ) + [
        patch(
            "services.ccxt_flows.ccxt_rows_to_dated_flows",
            new=MagicMock(side_effect=_flows_side_effect),
        ),
    ]
    with _apply(patches):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"    # retryable — re-crawl re-converges
    assert result.error_message is not None
    assert "diverge" in result.error_message
    assert "smoothed_mtm" in result.error_message
    # Both flow seams were hit exactly once per pass (cash raised, smoothed succeeded).
    assert _flows_calls["n"] == 2
    # Fail-loud is TERMINAL-STAMP-FREE (transient): no headline / degrade persisted…
    assert _headline_row(fake) is None
    assert not any(
        isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
    )
    # …and NO smoothed by-basis object shipped (divergence returns BEFORE any persist).
    assert _by_basis(fake) is None


@pytest.mark.asyncio
async def test_smoothed_degenerate_length_degrades() -> None:
    """GLB-3(a): an options composite whose CASH pass has ≥2 days but whose SMOOTHED
    third pass stitches to < 2 interpretable days DEGRADES (single-key parity :3972) —
    the composite still ships DONE with the cash headline, the smoothed_mtm key is
    OMITTED, and NO failed stamp lands. Neuter (make the < 2 guard fail-loud again) →
    RED (the job FAILS)."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    # Cash pass: 2 finite days per member → cash succeeds and we reach the smoothed pass.
    cash_m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    cash_m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    # Smoothed pass: member 1 has ONE finite day; member 2 is a single NaN day, so the
    # stitched smoothed series carries < 2 interpretable days (degenerate length).
    smoothed_m1 = _returns([("2024-01-01", 0.10)])
    smoothed_m2 = pd.Series(
        [float("nan")], index=pd.DatetimeIndex(["2024-02-01"]).as_unit("us"),
        dtype="float64",
    )
    # The harness would DOUBLE combine_returns (same series both passes); here the passes
    # need DISTINCT series, so drive combine_native_ledger directly in call order
    # (cash-seq1, cash-seq2, smoothed-seq1, smoothed-seq2) and let _deribit_patches' own
    # combine mock be overridden by the inner patch (innermost wins).
    _combine_seq = [
        (cash_m1, {}), (cash_m2, {}), (smoothed_m1, {}), (smoothed_m2, {}),
    ]
    _combine_calls = {"i": 0}

    def _combine(*_a: Any, **_k: Any) -> tuple[pd.Series, dict[str, Any]]:
        out = _combine_seq[_combine_calls["i"]]
        _combine_calls["i"] += 1
        return out

    patches = _deribit_patches(
        fake, combine_returns=[], has_option_activity=True,  # options → cash + smoothed
    )
    with _apply(patches), patch(
        "services.broker_dailies.combine_native_ledger",
        new=MagicMock(side_effect=_combine),
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, (
        "a degenerate-length smoothed series DEGRADES — the cash composite ships DONE"
    )
    assert _no_failed_stamp(fake), (
        "a degenerate-length smoothed degrade must NOT stamp the composite failed"
    )
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement"}, (
        "the smoothed_mtm key is OMITTED when the smoothed series is degenerate-length; "
        "cash ships"
    )


@pytest.mark.asyncio
async def test_composite_smoothed_overlap_error_degrades() -> None:
    """GLB-3(a): a CompositeOverlapError from the SMOOTHED stitch_clipped_series hits
    the smoothed CompositeOverlapError arm → DEGRADE (omit the smoothed_mtm key, keep
    the cash composite DONE), never a whole-job permanent failure. An options composite
    runs cash + smoothed (MTM gated off); the cash stitch is call 1, the smoothed stitch
    is call 2 (raise there). Neuter (re-raise / _stamp_failed in the smoothed except arm)
    → RED (the job FAILS)."""
    from services.stitch_composite import (
        CompositeOverlapError,
        stitch_clipped_series as _real_stitch,
    )

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    _n = {"i": 0}

    def _stitch_side(clipped: Any) -> Any:
        _n["i"] += 1
        if _n["i"] >= 2:  # the smoothed stitch (cash consumed only call 1)
            raise CompositeOverlapError("smoothed post-clip day collision")
        return _real_stitch(clipped)

    patches = _deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})],
        has_option_activity=True,  # options → cash + smoothed (MTM gated off)
    )
    with _apply(patches), patch(
        "services.stitch_composite.stitch_clipped_series",
        new=MagicMock(side_effect=_stitch_side),
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, (
        "a smoothed post-clip day collision DEGRADES — the cash composite ships DONE"
    )
    assert _no_failed_stamp(fake), (
        "a smoothed overlap degrade must NOT stamp the composite failed"
    )
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement"}, (
        "the smoothed_mtm key is OMITTED on a smoothed overlap degrade; cash ships"
    )


@pytest.mark.asyncio
async def test_composite_smoothed_helper_valueerror_degrades() -> None:
    """GLB-3(a): a ValueError (interior chain-break) from the shared derive_basis_series
    on the SMOOTHED call hits the smoothed ValueError arm → DEGRADE (omit the smoothed_mtm
    key, keep the cash composite DONE), single-key parity (:3972). The cash derive
    succeeds (call 1); ONLY the smoothed derive (call 2) raises, isolating the smoothed arm. Neuter (re-raise /
    _stamp_failed in the smoothed except ValueError arm) → RED (the job FAILS)."""
    import services.basis_series as _bs

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    _real_derive = _bs.derive_basis_series
    _derive_calls = {"n": 0}

    def _derive_side(*a: Any, **k: Any) -> Any:
        # Phase 252 intent-preserving edit: the smoothed derive now carries
        # densify_policy too (honest derive), so it can no longer be told apart by
        # kwarg. The cash derive is call 1 and the smoothed derive call 2 (MTM is gated
        # off for an options composite) → raise only on call 2.
        _derive_calls["n"] += 1
        if _derive_calls["n"] >= 2:
            raise ValueError("interior chain-break")
        return _real_derive(*a, **k)

    patches = _deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})],
        has_option_activity=True,  # options → cash + smoothed (MTM gated off)
    )
    with _apply(patches), patch(
        "services.basis_series.derive_basis_series",
        new=MagicMock(side_effect=_derive_side),
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, (
        "a smoothed helper ValueError DEGRADES — the cash composite ships DONE"
    )
    assert _no_failed_stamp(fake), (
        "a smoothed ValueError degrade must NOT stamp the composite failed"
    )
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement"}, (
        "the smoothed_mtm key is OMITTED on a smoothed compute chain-break; cash ships"
    )


@pytest.mark.asyncio
async def test_composite_pre_mark_retention_stamps_complete_with_warnings() -> None:
    """MED-01 (132 review) — composite sibling of the single-key
    test_pre_mark_retention_stamps_complete_with_warnings: a composite whose options
    leg's SMOOTHED completeness report carries pre_mark_retention_option_days (marks
    aged past the ~2.5yr retention horizon → those (day, ccy) buckets fell back to
    cash-basis) must stamp the pre_mark_retention_option_dailies warn flag →
    complete_with_warnings. Previously the composite discarded the smoothed metas and
    the Finding-3 union ran over cash-pass metas only, so the identical book got the
    honesty caveat as a single key but NOT as a composite leg — two disclosure levels
    on the same public factsheet surface. The bucket rides ONLY the smoothed-basis
    report (production: marks are fetched only in the smoothed pass) — an
    implementation reading the cash-pass report finds no bucket → RED. The smoothed
    metas' OTHER guard flags stay discarded (cash-pass metas remain authoritative) —
    pinned by the smoothed-only twr_chain_broken NOT stamping."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    _report_plain = CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=True,
    )
    _report_retention = CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=True,
        pre_mark_retention_option_days=[("BTC", "2022-01-03")],
    )

    async def _build(*_a: Any, **k: Any) -> Any:
        # ONLY the smoothed pass surfaces the pre-retention bucket (the cash pass
        # never fetches marks) — mirrors production, keeps the stamp basis-gated.
        if k.get("pnl_basis") == "smoothed_mtm":
            return (_stub_ledger(), _report_retention)
        return (_stub_ledger(), _report_plain)

    patches = _deribit_patches(
        fake,
        # cash pass (m1, m2) then smoothed pass (m1, m2); the smoothed metas' other
        # guard flags (twr_chain_broken) must stay DISCARDED (cash authoritative).
        combine_returns=[
            (m1, {}), (m2, {}),
            (m1, {"twr_chain_broken": True}), (m2, {}),
        ],
        has_option_activity=True,
    )
    with _apply(patches), _dual_patches(
        AsyncMock(side_effect=_build), AsyncMock(side_effect=_build)
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    headline = None
    for table, payload, _ in reversed(fake.upserts):
        if (
            table == "strategy_analytics"
            and isinstance(payload, dict)
            and "metrics_json_by_basis" in payload
        ):
            headline = payload
            break
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert dq.get("pre_mark_retention_option_dailies") is True, (
        "the smoothed pass's pre-retention bucket must stamp the warn flag on the "
        "composite (single-key parity — same data, same disclosure)"
    )
    assert headline["computation_status"] == "complete_with_warnings"
    assert headline["computation_warned"] is True
    # Narrow union: ONLY the retention caveat crosses over from the smoothed metas.
    assert dq.get("twr_chain_broken") is None, (
        "smoothed-pass guard flags other than the retention caveat must stay "
        "discarded — the cash-pass metas are authoritative"
    )


@pytest.mark.asyncio
async def test_dq_flags_merge_preserves_existing_key() -> None:
    """The additive DQ-flag write MERGES (read-modify-write) — a pre-existing
    flag key set by the headline CSV run survives the composite coverage-mask
    merge, never replaced wholesale."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        existing_flags={"csv_source": True, "benchmark_unavailable": True},
    )
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    dq = None
    for table, payload, _ in reversed(fake.upserts):
        if table == "strategy_analytics" and isinstance(payload, dict) \
                and "metrics_json_by_basis" in payload:
            dq = payload["data_quality_flags"]
            break
    assert dq is not None
    assert dq.get("benchmark_unavailable") is True  # preserved
    assert "per_key" in dq and "gap_day_count" in dq  # composite mask merged in


def _headline_row(fake: _FakeSupabase) -> dict[str, Any] | None:
    for table, payload, _ in reversed(fake.upserts):
        if (
            table == "strategy_analytics"
            and isinstance(payload, dict)
            and "metrics_json_by_basis" in payload
        ):
            return payload
    return None


@pytest.mark.asyncio
async def test_insufficient_window_short_composite_stamps_flag_status_unchanged() -> None:
    """HARD-04 (#67): a short-window composite (stitched span < 90 calendar days)
    persists data_quality_flags.insufficient_window == True, while the CAGR-site
    flag does NOT change computation_status — a clean short-window composite stays
    exact-string 'complete' (the flag is deliberately NOT a NAV_TWR_GUARD_KEYS
    member). Neuter the lift (drop the merged_flags set) → the flag is absent →
    this reddens."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    # ~32-calendar-day stitched span → under MIN_ANNUALIZATION_DAYS (90).
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["data_quality_flags"].get("insufficient_window") is True
    # Status invariant: the annotation flag never promotes computation_status.
    assert headline["computation_status"] == "complete"
    assert headline["computation_warned"] is False


@pytest.mark.asyncio
async def test_insufficient_window_drop_stale_on_long_restitch() -> None:
    """HARD-04 heal-on-re-stitch: a composite that GROWS past MIN_ANNUALIZATION_DAYS
    (stitched span >= 90 days) DROPS a pre-existing stale insufficient_window
    (mtm_gated_reason drop-stale mirror), while an unrelated seeded flag survives
    the merge. Neuter the else-branch pop → the stale flag lingers → this reddens."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-04-14"),
            _member(2, "2024-04-15", None),
        ],
        existing_flags={
            "csv_source": True,
            "insufficient_window": True,   # stale from a prior short-window derive
            "benchmark_unavailable": True,  # unrelated — must survive the merge
        },
    )
    # ~106-calendar-day stitched span (2024-01-01 .. 2024-04-16) → >= 90.
    m1 = _returns([("2024-01-01", 0.02), ("2024-01-02", 0.01)])
    m2 = _returns([("2024-04-15", -0.01), ("2024-04-16", 0.015)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert "insufficient_window" not in dq  # healed (drop-stale)
    assert dq.get("benchmark_unavailable") is True  # unrelated key preserved


@pytest.mark.asyncio
async def test_headline_since_stamped_on_a_broken_stitch_and_flag_agrees() -> None:
    """FACTSHEETTRUTH D-01: a member series with an INTERIOR guard NaN breaks the
    chain, so the composite stores data_quality_flags.headline_since (the first
    day of the suffix every headline stat is measured on). D-13: the composite's
    `twr_chain_broken` is derived from that SAME stitched series, so the two keys
    agree even when the member meta carries no flag, and the flag promotes the row
    to complete_with_warnings exactly like the single-key path (`headline_since`
    alone is an annotation and promotes nothing). Neuter the lift → the key is
    absent → this reddens."""
    # No returns_denominator_config → geometric/calendar (the default fake row is
    # the allocated-capital 'simple' convention, which refuses an interior NaN).
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        strategy_row={"id": _STRATEGY_ID, "asset_class": "crypto"},
    )
    # m1 carries an interior guard NaN on 01-02: the suffix starts on 01-03.
    m1 = _returns([
        ("2024-01-01", 0.02), ("2024-01-02", float("nan")),
        ("2024-01-03", 0.01), ("2024-01-04", 0.015),
    ])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", 0.03)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["data_quality_flags"].get("headline_since") == "2024-01-03"
    assert headline["data_quality_flags"].get("twr_chain_broken") is True
    assert headline["computation_status"] == "complete_with_warnings"
    assert headline["computation_warned"] is True


@pytest.mark.asyncio
async def test_headline_since_dropped_on_a_clean_restitch() -> None:
    """Heal-on-re-stitch (T-164.6.6.3.3-02): the composite path MERGES into the
    existing flags, so a clean re-stitch must POP a stale headline_since while an
    unrelated seeded flag survives. Neuter the pop → the stale date lingers."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        existing_flags={
            "headline_since": "2020-01-01",   # stale from a prior broken stitch
            "twr_chain_broken": True,          # stale too: D-13 drops it with the date
            "benchmark_unavailable": True,     # unrelated — must survive the merge
        },
    )
    m1 = _returns([("2024-01-01", 0.02), ("2024-01-02", 0.01)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", 0.03)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert "headline_since" not in dq  # healed (drop-stale)
    assert "twr_chain_broken" not in dq  # D-13: the flag may not outlive its date
    assert dq.get("benchmark_unavailable") is True  # unrelated key preserved


@pytest.mark.asyncio
async def test_d13_member_break_outside_its_window_does_not_mark_the_composite() -> None:
    """FACTSHEETTRUTH D-13 (a): a member's guard meta is judged on its full,
    unclipped reconstruction. Its interior NaN lies AFTER its window end, so the
    clip drops it and the stitched series the factsheet shows has no interior
    break. The composite must not carry `twr_chain_broken` (it would have no
    `headline_since`, and the read path would withhold a clean headline forever).
    Neuter the member union back in → the flag reappears → this reddens."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        strategy_row={"id": _STRATEGY_ID, "asset_class": "crypto"},
    )
    # NaN on 02-05 is flanked by valid days but lies outside seq 1's [01-01, 02-01).
    m1 = _returns([
        ("2024-01-01", 0.02), ("2024-01-02", 0.01),
        ("2024-02-04", 0.01), ("2024-02-05", float("nan")), ("2024-02-06", 0.01),
    ])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", 0.03)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {"twr_chain_broken": True}), (m2, {})],
        has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert "twr_chain_broken" not in dq
    assert "headline_since" not in dq
    assert headline["computation_status"] == "complete"
    assert headline["computation_warned"] is False


@pytest.mark.asyncio
async def test_d13_break_inside_the_window_marks_flag_and_date_together() -> None:
    """FACTSHEETTRUTH D-13 (b): a break INSIDE the stitched window keeps
    `twr_chain_broken` true WITH a valid ISO `headline_since`, from the one series,
    and still promotes complete_with_warnings (single-key parity). Neuter the
    series-derived flag → the flag is absent while the date is present → reddens."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        strategy_row={"id": _STRATEGY_ID, "asset_class": "crypto"},
    )
    m1 = _returns([
        ("2024-01-01", 0.02), ("2024-01-02", float("nan")),
        ("2024-01-03", 0.01), ("2024-01-04", 0.015),
    ])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", 0.03)])
    # The member meta carries no flag at all: the composite must not need it.
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert dq.get("twr_chain_broken") is True
    assert dq.get("headline_since") == "2024-01-03"
    assert headline["computation_status"] == "complete_with_warnings"
    assert headline["computation_warned"] is True


@pytest.mark.asyncio
async def test_d13_other_guard_keys_still_union_from_members() -> None:
    """FACTSHEETTRUTH D-13 (c): only `twr_chain_broken` left the member union. A
    clean stitched series with members carrying other NAV_TWR_GUARD_KEYS flags
    keeps every one of them and the status promotion."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[
            (m1, {"negative_nav_guard": True, "dust_nav_guard": True}),
            (m2, {"pnl_dominated_guard": True}),
        ],
        has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    for k in ("negative_nav_guard", "dust_nav_guard", "pnl_dominated_guard"):
        assert dq.get(k) is True, k
    assert "twr_chain_broken" not in dq
    assert headline["computation_status"] == "complete_with_warnings"


@pytest.mark.asyncio
async def test_wr02_stale_guard_flags_dropped_on_a_clean_restitch() -> None:
    """FACTSHEETTRUTH WR-02 (the D-13 class, applied to the public reason keys): the
    composite path MERGES into the existing flags, and the four reason keys become
    PUBLIC text ("it includes {R}"). A guard flag an earlier stitch set, or a member
    since removed, must not outlive its cause: every NAV_TWR_GUARD_KEYS member is
    cleared before this stitch's verdict is re-applied. An unrelated seeded flag
    survives. Neuter the clear → the stale keys linger → this reddens."""
    from services.nav_twr import NAV_TWR_GUARD_KEYS

    stale = {k: True for k in NAV_TWR_GUARD_KEYS}
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        existing_flags={**stale, "benchmark_unavailable": True},
    )
    m1 = _returns([("2024-01-01", 0.02), ("2024-01-02", 0.01)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", 0.03)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    for k in NAV_TWR_GUARD_KEYS:
        assert k not in dq, f"stale guard flag {k} outlived the stitch that set it"
    assert dq.get("benchmark_unavailable") is True  # unrelated key preserved
    assert headline["computation_status"] == "complete"


@pytest.mark.asyncio
async def test_a_composite_recompute_drops_the_retired_flow_dominated_flag() -> None:
    """164.6.6.2.3 D-14. The flow-dominance guard is retired (D-05): it is carry-only in
    NAV_TWR_LEGACY_GUARD_KEYS and not in NAV_TWR_GUARD_KEYS, so the WR-02 drop-stale loop
    alone would let a stale composite keep it forever. A composite recompute is a fresh
    computation from its members, so the stored legacy key is popped, and a member meta that
    still names it (stored input) is NOT unioned back, so the composite returns to `complete`.
    A genuine guard beside it survives. Neuter the legacy pop → the stale key lingers → RED."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        existing_flags={"flow_dominated_guard": True, "benchmark_unavailable": True},
    )
    m1 = _returns([("2024-01-01", 0.02), ("2024-01-02", 0.01)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", 0.03)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {"flow_dominated_guard": True}), (m2, {})],
        has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert "flow_dominated_guard" not in dq, "the retired flag outlived the recompute"
    assert dq.get("benchmark_unavailable") is True  # unrelated key preserved
    assert headline["computation_status"] == "complete"
    assert headline["computation_warned"] is False


@pytest.mark.asyncio
async def test_wr02_restitch_that_still_has_the_condition_keeps_its_guard_flag() -> None:
    """FACTSHEETTRUTH WR-02: the clear is not a blanket delete. A re-stitch whose
    members STILL carry a guard condition re-applies it, while a stale reason the
    members no longer carry is dropped in the same write. The residual (a member
    flag computed on its unclipped history cannot be scoped to the shown window; meta
    carries no dates) is documented at the union site, not asserted away here."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        existing_flags={
            "negative_nav_guard": True,      # stale: no member carries it any more
            "dust_nav_guard": True,          # still present on a member below
        },
    )
    m1 = _returns([("2024-01-01", 0.02), ("2024-01-02", 0.01)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", 0.03)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {"dust_nav_guard": True}), (m2, {})],
        has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert dq.get("dust_nav_guard") is True
    assert "negative_nav_guard" not in dq
    assert headline["computation_status"] == "complete_with_warnings"


@pytest.mark.asyncio
async def test_member_guard_meta_promotes_complete_with_warnings() -> None:
    """Finding 3: run_stitch_composite_job previously DISCARDED each member's
    NavTWRMeta (`returns, _meta = combine_native_ledger(...)`). A composite built
    from a guard-day / heuristic-capital member must union those
    flags into the composite DQ flags and promote status to
    complete_with_warnings (mirror the single-key bridge). Neuter (drop the meta
    union) → the row stamps a clean 'complete' with no caveat → this reddens."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    # seq-1 member reconstructed with a dust-NAV guard day + heuristic capital.
    with _apply(_deribit_patches(
        fake,
        combine_returns=[
            (m1, {"dust_nav_guard": True, "used_heuristic_capital": True}),
            (m2, {}),
        ],
        has_option_activity=True,  # gate CLOSED → single cash pass, metas honored
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    # The headline row carries complete_with_warnings + the unioned flags.
    headline = None
    for table, payload, _ in reversed(fake.upserts):
        if (
            table == "strategy_analytics"
            and isinstance(payload, dict)
            and "metrics_json_by_basis" in payload
        ):
            headline = payload
            break
    assert headline is not None
    assert headline["computation_status"] == "complete_with_warnings"
    assert headline["computation_warned"] is True
    dq = headline["data_quality_flags"]
    # D-13: the OTHER guard keys still union from members; twr_chain_broken does
    # not (it is judged on the stitched series, pinned by the D-13 tests below).
    assert dq.get("dust_nav_guard") is True
    assert dq.get("used_heuristic_capital") is True
    assert "twr_chain_broken" not in dq


# ---------------------------------------------------------------------------
# HARD-05 (Phase 93) — remove the PERMANENT ccxt rejection; ccxt members DEGRADE
# ---------------------------------------------------------------------------


def _degraded_members(fake: _FakeSupabase) -> Any:
    """The degraded_members list from the persisted headline data_quality_flags
    (None if the key is absent)."""
    headline = _headline_row(fake)
    assert headline is not None
    return headline["data_quality_flags"].get("degraded_members")


@pytest.mark.asyncio
async def test_ccxt_member_degrades_not_permanent_fail() -> None:
    """HARD-05: a 2-member composite (seq 1 Deribit + seq 2 Bybit) NO LONGER fails
    PERMANENT on the venue check. The Deribit member stitches; the Bybit member whose
    honest reconstruction fails STRUCTURALLY DEGRADES out of the stitch with a
    machine-readable DQ reason, computation_status promotes to complete_with_warnings,
    and the ccxt member appears in per_key with n_days 0 (honest zero coverage). The
    stitched csv equals the Deribit-only stitch.

    Plan 93-04 contract update: the reason is now `reconstruction_failed` (the member
    ATTEMPTS reconstruction first — here the flow valuation raises structurally — and
    falls back to the 93-03 degrade channel), not the old unconditional
    `venue_reconstruction_unavailable`."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),   # deribit
        _member(2, "2024-02-01", None),           # bybit — reconstruction fails → degrades
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],   # ONLY the Deribit member reconstructs
        has_option_activity=True,     # gate CLOSED → single cash pass
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        flows_raise=NavReconstructionError("unpriceable non-stable flow"),
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["computation_status"] == "complete_with_warnings"
    assert headline["computation_warned"] is True
    # The degrade record: fixed enum reason, closed keys.
    assert _degraded_members(fake) == [
        {"seq": 2, "venue": "bybit", "reason": "reconstruction_failed"},
    ]
    # per_key visibility: the degraded member is present with honest zero coverage.
    per_key = headline["data_quality_flags"]["per_key"]
    seq2 = next(e for e in per_key if e["seq"] == 2)
    assert seq2["n_days"] == 0
    assert seq2["first_day"] is None and seq2["last_day"] is None
    # The stitched csv is the Deribit-only stitch — the Bybit member contributes
    # zero rows.
    written_dates = {
        r["date"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
    }
    assert written_dates == {"2024-01-01", "2024-01-02"}


@pytest.mark.asyncio
async def test_all_ccxt_composite_permanent_no_member_reconstructed() -> None:
    """HARD-05 honest floor: a 1-member all-ccxt composite (single OKX member) has
    ZERO reconstructable members → PERMANENT FAILED with a scrubbed 'no member could
    be reconstructed' stamp (never an empty invented 'complete' track record). The
    zero-member floor stays fail-loud."""
    fake = _FakeSupabase(members=[_member(1, "2024-01-01", None)])  # okx
    with _apply(_deribit_patches(
        fake,
        combine_returns=[],           # nothing reconstructs
        has_option_activity=True,
        preflight_side_effect=[_ctx("okx")],
    ) + _ccxt_fetch_patches(
        # The single okx member ATTEMPTS reconstruction and fails structurally →
        # degrades → clipped_cash empty → the zero-reconstructed floor fails PERMANENT.
        flows_raise=NavReconstructionError("unpriceable non-stable flow"),
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    # Terminal 'failed' analytics stamp (poller reaches a gate); the compute path
    # (csv_daily_returns) is never reached.
    failed_stamps = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
    ]
    assert failed_stamps, "all-ccxt composite must stamp a terminal failed row"
    assert not any(t == "csv_daily_returns" for t, _, _ in fake.upserts)


@pytest.mark.asyncio
async def test_degraded_members_drop_stale_on_all_deribit_restitch() -> None:
    """HARD-05 drop-stale heal (insufficient_window / mtm_gated_reason mirror): a
    stale degraded_members list seeded from a prior derive is POPPED when an
    all-Deribit re-stitch produces zero degraded members, while an unrelated seeded
    flag survives the merge. Neuter the else-branch pop → the stale list lingers."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        existing_flags={
            "csv_source": True,
            "degraded_members": [   # stale from a prior mixed derive
                {"seq": 2, "venue": "bybit", "reason": "venue_reconstruction_unavailable"},
            ],
            "benchmark_unavailable": True,  # unrelated — must survive
        },
    )
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert "degraded_members" not in dq  # healed (drop-stale)
    assert dq.get("benchmark_unavailable") is True  # unrelated key preserved


@pytest.mark.asyncio
async def test_degraded_member_leak_discipline_closed_keys_no_magnitude() -> None:
    """HARD-05 leak discipline (T-93-03-01): the persisted degrade entry contains
    EXACTLY {seq, venue, reason} with reason the fixed literal code — no '$', no
    USD-looking magnitude, no exception text. Pins the closed-key contract so a
    future edit can't smuggle account-size or raw error text into the flag."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),   # deribit
        _member(2, "2024-02-01", None),           # binance — degrades
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("binance")],
    ) + _ccxt_fetch_patches(
        flows_raise=NavReconstructionError("unpriceable non-stable flow"),
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    entries = _degraded_members(fake)
    assert entries == [
        {"seq": 2, "venue": "binance", "reason": "reconstruction_failed"},
    ]
    for entry in entries:
        assert set(entry) == {"seq", "venue", "reason"}  # EXACTLY these keys
        assert entry["reason"] == "reconstruction_failed"  # fixed literal
        # No account-size / exception text anywhere in the entry values.
        blob = repr(entry)
        assert "$" not in blob
        # No stray digits beyond the seq int (venue/reason are alpha-only).
        assert not any(ch.isdigit() for ch in str(entry["venue"]))
        assert not any(ch.isdigit() for ch in str(entry["reason"]))


@pytest.mark.asyncio
async def test_mtm_runs_on_deribit_remainder_with_degraded_ccxt_member() -> None:
    """Plan-checker Note 1: the MTM pass DOES run when a composite mixes a perp-only
    Deribit member with a degraded ccxt member. The ccxt member is `continue`d before
    its signal is appended, so member_signals is Deribit-only → mark_to_market_available
    can return True → the MTM second pass reconstructs the Deribit-only remainder and
    both bases are written. (This falsifies the naive rationale that MTM never runs for
    a composite containing a ccxt member.)"""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),   # deribit, perp-only
        _member(2, "2024-02-01", None),           # bybit — degrades
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    # cash pass reconstructs seq1 (1 combine) then MTM pass reconstructs seq1 (1
    # combine) = 2 combine calls; seq2 degrades both passes (no combine).
    build_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )))
    patches = _deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m1, {})],
        has_option_activity=False,   # gate OPEN on the Deribit remainder
        preflight_side_effect=[
            _ctx("deribit"), _ctx("bybit"),   # cash pass
            _ctx("deribit"), _ctx("bybit"),   # MTM pass
        ],
    ) + _ccxt_fetch_patches(
        # bybit reconstruction fails structurally on BOTH passes → degrades both →
        # member_signals stays Deribit-only → MTM admits the perp-only remainder.
        flows_raise=NavReconstructionError("unpriceable non-stable flow"),
    )
    with _apply(patches), patch(
        "services.deribit_ingest.build_deribit_native_ledger", new=build_spy
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis) == {"cash_settlement", "mark_to_market"}
    # The degrade record still rides through (from the authoritative cash pass).
    assert _degraded_members(fake) == [
        {"seq": 2, "venue": "bybit", "reason": "reconstruction_failed"},
    ]


@pytest.mark.asyncio
async def test_unknown_venue_member_still_permanent_fail() -> None:
    """A member on a venue OUTSIDE _COMPOSITE_CRYPTO_VENUES (a truly unknown
    exchange) is a STRUCTURAL error, not a degradable one — it stays PERMANENT
    FAILED with a terminal stamp (the degrade channel is scoped to the known ccxt
    crypto venues)."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),   # deribit
        _member(2, "2024-02-01", None),           # kraken — unknown, structural fail
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("kraken")],
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    failed_stamps = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
    ]
    assert failed_stamps, "unknown-venue member must stamp a terminal failed row"


# --- Plan 93-04: honest ccxt member reconstruction (Option A) ------------------
# The FETCH primitives are mocked (offline, no live keys / network); the
# valuation/combine/terminus MATH runs REAL. Recent (within-retention) member
# windows keep the DQ-02 flow-coverage terminus a no-op so the byte-consistency
# reference is combine+clip exactly.

_CCXT_REALIZED = [
    _ccxt_realized("2026-06-01", 120.0),
    _ccxt_realized("2026-06-02", -60.0),
    _ccxt_realized("2026-06-03", 90.0),
]
_CCXT_FUNDING = [_ccxt_funding("2026-06-01", 20.0)]


@pytest.mark.asyncio
async def test_ccxt_member_reconstructs_and_joins_stitch() -> None:
    """Plan 93-04 Test 1 (Option A happy path): a 2-member composite (seq 1 Deribit
    + seq 2 Bybit) where the Bybit member RECONSTRUCTS honestly through the shared
    derive primitives (combine_realized_and_funding runs REAL over mocked fetches)
    joins the stitch: NO degraded_members flag, seq-2 per_key n_days > 0, and the
    persisted csv carries rows inside the Bybit member's window.

    RED on pre-Task-1 code: the ccxt arm degraded the member unconditionally →
    degraded_members present + seq-2 n_days == 0 + no 2026-06 csv rows."""
    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),   # deribit
        _member(2, "2026-06-01", None),           # bybit — reconstructs
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],   # ONLY the deribit combine is mocked
        has_option_activity=True,     # gate CLOSED → single cash pass
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        realized=_CCXT_REALIZED,
        funding=_CCXT_FUNDING,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    # The reconstructed member is NOT degraded — the empty degrade list is popped.
    assert "degraded_members" not in dq
    # seq-2 contributes real coverage (n_days > 0).
    seq2 = next(e for e in dq["per_key"] if e["seq"] == 2)
    assert seq2["n_days"] > 0
    # The persisted csv carries rows inside the Bybit window (2026-06).
    written_dates = {
        r["date"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
    }
    assert any(d.startswith("2026-06") for d in written_dates)


@pytest.mark.asyncio
async def test_ccxt_reconstructed_series_byte_consistent_with_primitives() -> None:
    """Plan 93-04 Test 2 (research A3 / SC-4 byte-consistency pin): the seq-2 rows
    persisted THROUGH the stitch equal, at rtol 1e-12, a reference series computed
    in-test by calling combine_realized_and_funding DIRECTLY on the SAME fixture
    inputs then clipping with clip_to_window. A forked / silently-divergent
    orchestration goes RED here."""
    from datetime import timezone

    from services.broker_dailies import combine_realized_and_funding
    from services.ccxt_flows import ccxt_rows_to_dated_flows
    from services.stitch_composite import clip_to_window

    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),   # deribit
        _member(2, "2026-06-01", None),           # bybit — reconstructs
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        realized=_CCXT_REALIZED,
        funding=_CCXT_FUNDING,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE

    # Reference: the derive primitives called DIRECTLY on the SAME inputs the helper
    # composed (mirroring _reconstruct_ccxt_member — terminus is a no-op for a
    # within-retention window, so combine+clip is the exact reference).
    ref_flows = ccxt_rows_to_dated_flows([], venue="bybit", price_index={})
    ref_returns, _ = combine_realized_and_funding(
        list(_CCXT_REALIZED),
        list(_CCXT_FUNDING),
        account_balance=10_000.0,
        balance_error=False,
        external_flows=ref_flows,
        open_unrealized_usd=0.0,
        # 164.6.6.2.3 D-11: the member passes the full-history verdict; the hand-composed
        # reference mirrors the exact keyword (same helper, same inputs, same clock).
        full_history=_jw._ccxt_full_history_verdict(
            "bybit", list(_CCXT_REALIZED), list(_CCXT_FUNDING), datetime.now(timezone.utc)
        ),
    )
    ref_clipped = clip_to_window(ref_returns, "2026-06-01", None)
    ref_map = {
        ts.date().isoformat(): float(v)
        for ts, v in ref_clipped.items()
        if pd.notna(v)
    }
    assert ref_map, "reference must contribute at least one seq-2 day"

    persisted = {
        r["date"]: r["daily_return"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
        if r["date"] >= "2026-06-01"
    }
    assert set(persisted) == set(ref_map), (
        f"seq-2 persisted days {sorted(persisted)} != reference {sorted(ref_map)}"
    )
    for day, ref_val in ref_map.items():
        assert persisted[day] == pytest.approx(ref_val, rel=1e-12, abs=0.0), (
            f"byte-consistency broke on {day}: {persisted[day]} != {ref_val}"
        )


def _combine_spy(seen: dict[str, Any]) -> Any:
    """Patch ``services.broker_dailies.combine_realized_and_funding`` with a spy that runs
    the REAL combine and records what the stitched member handed it (the member imports it
    function-locally, so the source module is the patch site)."""
    import services.broker_dailies as _bd

    real = _bd.combine_realized_and_funding

    def _spy(*args: Any, **kwargs: Any) -> Any:
        returns, meta = real(*args, **kwargs)
        seen["full_history"] = kwargs.get("full_history", "ABSENT")
        seen["account_balance"] = kwargs.get("account_balance")
        seen["external_flows"] = list(kwargs.get("external_flows") or [])
        seen["returns"] = returns
        seen["meta"] = meta
        return returns, meta

    return patch("services.broker_dailies.combine_realized_and_funding", new=_spy)


@pytest.mark.asyncio
async def test_ccxt_member_binance_day_zero_deposit_is_inception_like_the_single_key_derive() -> None:
    """164.6.6.2.3 D-11 on the stitched member: a Binance member (no deposit cap, full
    history) whose first deposit is day 0 onto a reconstructed zero base reconstructs with
    NO dust/negative guard on day 0, in its member series AND its merged flags. The verdict
    is the one the single-key derive computes on the same inputs.

    Neuter (drop the keyword at the member's combine call) and the zero-base guard comes
    back on day 0."""
    from datetime import timedelta, timezone

    # Phase 274: the Binance member's days moved to 10, 9 and 8 days back (relative to the live
    # clock); it was fixed 2026-06 days before.
    # CORRECTED 2026-12-10 (274 gap closure): the plan-05 bound on Binance flows that this comment
    # named as the reason was reversed (Binance flows are fetched from history again). The days stay
    # re-dated, which is harmless after the gap closure.
    day = lambda n: (datetime.now(timezone.utc) - timedelta(days=n)).date().isoformat()  # noqa: E731
    realized = [
        _ccxt_realized(day(10), 0.0),
        _ccxt_realized(day(9), 100.0),
        _ccxt_realized(day(8), 50.0),
    ]
    deposit_row = {
        "id": "dep-day0", "type": "deposit", "currency": "USDT", "amount": 5000.0,
        "timestamp": day(10) + "T12:00:00+00:00", "internal": None, "info": {},
    }
    fake = _FakeSupabase(
        members=[
            _member(1, "2026-05-01", "2026-05-10"),   # deribit
            _member(2, day(10), None),                # binance — reconstructs
        ],
        # Geometric/calendar convention: the inception day's NaN is a chain-break, which
        # the geometric compute honours (the simple/arithmetic path refuses interior NaNs).
        strategy_row={
            "id": _STRATEGY_ID, "asset_class": "crypto",
            "returns_denominator_config": None,
        },
    )
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    seen: dict[str, Any] = {}
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("binance")],
    ) + _ccxt_fetch_patches(
        equity=(5150.0, False, 0.0, False), realized=realized, deposits=[deposit_row],
    ) + [_combine_spy(seen)]):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    # The member passed the verdict, and it is the single-key derive's verdict.
    assert seen["full_history"] is True
    assert seen["full_history"] == _jw._ccxt_full_history_verdict(
        "binance", realized, [], datetime.now(timezone.utc)
    )
    returns = seen["returns"]
    assert returns.index[0] == pd.Timestamp(day(10))
    assert pd.isna(returns.iloc[0])
    assert not (seen["meta"].get("dust_nav_guard") or seen["meta"].get("negative_nav_guard"))
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert "degraded_members" not in dq
    assert "dust_nav_guard" not in dq and "negative_nav_guard" not in dq


def _marks_patch_for(key_id: str, marks: list[Any]) -> Any:
    """Patch ``services.job_worker.read_key_marks`` to serve ``marks`` for ``key_id`` and nothing for
    any other key (the harness gives every member's ctx its own key id)."""

    def _read(_supabase: Any, api_key_id: str) -> list[Any]:
        return list(marks) if api_key_id == key_id else []

    return patch("services.job_worker.read_key_marks", new=MagicMock(side_effect=_read))


def _stored_mark(day: str, nav: float) -> Any:
    """A stored mark exactly as the table holds it: ``marked_at`` is 00:10Z of the NEXT day (the label
    CHECK), open P&L zero. Built inline, because importing the marks-composite test module from here
    would be circular."""
    from datetime import timedelta, timezone

    from services.nav_marks import StoredMark

    d = datetime.fromisoformat(day)
    at = datetime(d.year, d.month, d.day, 0, 10, tzinfo=timezone.utc) + timedelta(days=1)
    return StoredMark(day, at.isoformat(), "binance", nav, 0.0, nav, "USD", 0.0)


@pytest.mark.asyncio
async def test_ccxt_member_binance_deposit_older_than_85_days_is_not_published_as_pnl() -> None:
    """Phase 274 review round 3, R3-H2 (VERIFICATION gap 1, SECURITY W-2): a Binance composite member
    with marks from 100 days back and a 5000 deposit 95 days back. The deposit is older than the
    old 85-day flow bound but newer than the first mark, so the marks span it and it must be netted:
    the published day-95 row is the NAV step net of the deposit (10 on a base of about 1040), never
    the deposit as a return of about 4.8. The transfer fake honours ``since`` as the real fetch does.

    RED on the plan-05 code: the member's deposit fetch started at the 85-day floor, the deposit was
    never fetched, and the marks read it as P&L."""
    from datetime import timedelta, timezone

    now = datetime.now(timezone.utc)
    day = lambda n: (now - timedelta(days=n)).date().isoformat()  # noqa: E731
    realized = [
        _ccxt_realized(day(back), pnl)
        for back, pnl in ((85, 4.0), (70, -3.0), (50, 5.0), (30, 2.0), (2, 3.0))
    ]
    deposit_row = {
        "id": "dep-95", "type": "deposit", "currency": "USDT", "amount": 5000.0,
        "timestamp": day(95) + "T12:00:00+00:00", "internal": None, "info": {},
    }
    deposit_ms = int(datetime.fromisoformat(deposit_row["timestamp"]).timestamp() * 1000)
    fetch_calls: list[tuple[str, int]] = []

    async def _transfers(_exchange: Any, kind: str, since_ms: int, _until_ms: int) -> list:
        fetch_calls.append((kind, since_ms))
        if kind == "deposits" and deposit_ms >= since_ms:
            return [dict(deposit_row)]
        return []

    # NAV 1000 on day 100, +10 a day, +5000 on day 95 (the deposit lands in the mark of its own day).
    nav = {
        back: 1000.0 + 10.0 * (100 - back) + (5000.0 if back <= 95 else 0.0)
        for back in range(100, 1, -1)
    }
    marks = [_stored_mark(day(back), nav[back]) for back in range(100, 1, -1)]
    fake = _FakeSupabase(
        members=[
            _member(1, "2026-05-01", "2026-05-10"),   # deribit
            _member(2, day(110), None),               # binance, marks from 100 days back
        ],
        strategy_row={
            "id": _STRATEGY_ID, "asset_class": "crypto",
            "returns_denominator_config": None,
        },
    )
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    binance_ctx = _ctx("binance")
    binance_ctx.key_row = {**binance_ctx.key_row, "id": "key-2"}
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), binance_ctx],
    ) + _ccxt_fetch_patches(
        equity=(nav[2], False, 0.0, False), realized=realized, transfers=_transfers,
    ) + [_marks_patch_for("key-2", marks)]):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    published = {
        r["date"]: r["daily_return"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
    }
    row = published.get(day(95))
    assert row is not None, sorted(published)[:5]
    assert row == pytest.approx(10.0 / nav[96], rel=1e-3)
    assert abs(row) < 0.05, row
    # The member asks the venue for the whole history, so the deposit is fetched.
    assert fetch_calls and all(since == 0 for _kind, since in fetch_calls), fetch_calls


@pytest.mark.asyncio
async def test_ccxt_member_binance_pre_history_deposit_opens_no_day() -> None:
    """Phase 274 gap closure (CONTEXT [Gap closure, 2026-12-10], RESEARCH section 4, T-274-30): a
    Binance member whose window opens 200 days back, with realized P&L from 80 days back and a 5000
    deposit 200 days back. Binance flows are fetched from history, so the deposit is returned; the
    member's own clip drops it (and its instant) BEFORE the combine, so the real combiner never sees
    a flow older than the first income day and the member's series opens on day 80, not 120 days
    earlier with invented flat 0.0 days.

    RED with the composite call-site block removed: the combiner gets the deposit and the series
    opens 200 days back."""
    from datetime import timedelta, timezone

    now = datetime.now(timezone.utc)
    day = lambda n: (now - timedelta(days=n)).date().isoformat()  # noqa: E731
    realized = [
        _ccxt_realized(day(back), 50.0 if back % 40 else -30.0)
        for back in (80, 60, 40, 20, 5, 2)
    ]
    deposit_row = {
        "id": "dep-200", "type": "deposit", "currency": "USDT", "amount": 5000.0,
        "timestamp": day(200) + "T12:00:00+00:00", "internal": None, "info": {},
    }
    fake = _FakeSupabase(
        members=[
            _member(1, "2026-05-01", "2026-05-10"),   # deribit
            _member(2, day(200), None),               # binance, window opens 200 days back
        ],
        strategy_row={
            "id": _STRATEGY_ID, "asset_class": "crypto",
            "returns_denominator_config": None,
        },
    )
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    seen: dict[str, Any] = {}
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("binance")],
    ) + _ccxt_fetch_patches(
        equity=(10_150.0, False, 0.0, False), realized=realized, deposits=[deposit_row],
    ) + [_combine_spy(seen)]):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    flow_days = [str(f[0])[:10] for f in seen["external_flows"]]
    assert all(d >= day(80) for d in flow_days), flow_days
    assert seen["returns"].index[0] == pd.Timestamp(day(80))
    published = sorted(
        r["date"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
    )
    assert not [d for d in published if day(200) <= d < day(80)], published


async def _run_binance_member_with_unpriced_coin_deposit(deposit_back: int) -> tuple[Any, _FakeSupabase, AsyncMock]:
    """A Binance composite member (empty price index) whose only transfer is a deposit of a
    non-stable coin ``deposit_back`` days back. Its first realized day is 80 days back. Returns the
    run result, the fake db and the price-index spy (the rows it was asked to price)."""
    from datetime import timedelta, timezone

    now = datetime.now(timezone.utc)
    day = lambda n: (now - timedelta(days=n)).date().isoformat()  # noqa: E731
    realized = [
        _ccxt_realized(day(back), 50.0 if back % 40 else -30.0)
        for back in (80, 60, 40, 20, 5, 2)
    ]
    deposit_row = {
        "id": f"dep-{deposit_back}", "type": "deposit", "currency": "OBSCURECOIN", "amount": 12.0,
        "timestamp": day(deposit_back) + "T12:00:00+00:00", "internal": None, "info": {},
    }
    fake = _FakeSupabase(
        members=[
            _member(1, "2026-05-01", "2026-05-10"),   # deribit
            _member(2, day(200), None),               # binance, window opens 200 days back
        ],
        strategy_row={
            "id": _STRATEGY_ID, "asset_class": "crypto",
            "returns_denominator_config": None,
        },
    )
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    price_spy = AsyncMock(return_value={})
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("binance")],
    ) + _ccxt_fetch_patches(
        equity=(10_150.0, False, 0.0, False), realized=realized, deposits=[deposit_row],
    ) + [patch("services.job_worker._resolve_ccxt_flow_price_index", new=price_spy)]):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    return result, fake, price_spy


@pytest.mark.asyncio
async def test_ccxt_member_binance_pre_series_unpriced_coin_deposit_does_not_degrade_the_member() -> None:
    """SF-M1: the member's clip drops a Binance flow dated before its series, so a pre-series
    non-stable deposit with no resolvable close must not degrade the member first (the converter
    raises on it). The raw row is cut BEFORE pricing, so the resolver is never asked to price it.

    RED before the fix: the member degraded with ``reconstruction_failed``."""
    result, fake, price_spy = await _run_binance_member_with_unpriced_coin_deposit(deposit_back=200)

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert not _persisted_degrades(fake)
    priced_rows = [row for call in price_spy.await_args_list for row in call.args[3]]
    assert priced_rows == []


@pytest.mark.asyncio
async def test_ccxt_member_binance_in_series_unpriced_coin_deposit_still_degrades_the_member() -> None:
    """SF-M1 control: a non-stable flow dated inside the member's series (day 40, after its first
    realized day at 80) with no close is still a structural refusal that degrades the member."""
    result, fake, price_spy = await _run_binance_member_with_unpriced_coin_deposit(deposit_back=40)

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    degraded = _degraded_members(fake)
    assert degraded is not None and [d["reason"] for d in degraded] == ["reconstruction_failed"]
    # One member read per pass (cash and mark-to-market): the in-series row is priced, never cut.
    assert {row["id"] for call in price_spy.await_args_list for row in call.args[3]} == {"dep-40"}


@pytest.mark.asyncio
async def test_ccxt_member_okx_history_older_than_the_floor_keeps_todays_day_zero() -> None:
    """164.6.6.2.3 D-11 on the stitched member, the production-reachable False case: an OKX
    member whose realized P&L starts 120 days ago (bills archive, before the 90-day floor)
    while its only fetched flow sits inside the floor is NOT full history. Same verdict as
    the single-key OKX 120-day case; a verdict on fetched flows would say True."""
    from datetime import timedelta, timezone

    from services.nav_twr import flow_retention_floor

    now = datetime.now(timezone.utc)
    day = lambda n: (now - timedelta(days=n)).date().isoformat()  # noqa: E731
    realized = [_ccxt_realized(day(120 - i), 10.0) for i in range(0, 118)]
    deposit_row = {
        "id": "dep-30", "type": "deposit", "currency": "USDT", "amount": 1000.0,
        "timestamp": day(30) + "T12:00:00+00:00", "internal": None, "info": {},
    }
    fake = _FakeSupabase(members=[
        _member(1, "2020-01-01", "2020-02-01"),   # deribit, far-past disjoint window
        _member(2, day(120), None),               # okx — reconstructs
    ])
    m1 = _returns([("2020-01-01", 0.02), ("2020-01-02", 0.01)])
    seen: dict[str, Any] = {}
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("okx")],
    ) + _ccxt_fetch_patches(
        equity=(20_000.0, False, 0.0, False), realized=realized, deposits=[deposit_row],
    ) + [_combine_spy(seen)]):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    floor_iso = flow_retention_floor("okx", now).date().isoformat()
    assert seen["external_flows"]
    assert all(f.utc_day_iso >= floor_iso for f in seen["external_flows"])
    assert seen["full_history"] is False
    assert seen["full_history"] == _jw._ccxt_full_history_verdict("okx", realized, [], now)
    returns = seen["returns"]
    assert returns.index[0] == pd.Timestamp(day(120))
    assert not pd.isna(returns.iloc[0])   # day 0 is a measured real-capital day, as today


@pytest.mark.asyncio
async def test_ccxt_structural_failure_degrades_stitch_is_deribit_only() -> None:
    """Plan 93-04 Test 3 (structural failure → degrade): the Bybit member's flow
    valuation raises NavReconstructionError → the composite completes
    complete_with_warnings, the degrade record carries reason `reconstruction_failed`,
    and the stitched csv is the Deribit-only series (the Bybit member contributes
    zero rows)."""
    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),   # deribit
        _member(2, "2026-06-01", None),           # bybit — reconstruction raises
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        realized=_CCXT_REALIZED,
        flows_raise=NavReconstructionError("unpriceable non-stable flow"),
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["computation_status"] == "complete_with_warnings"
    assert _degraded_members(fake) == [
        {"seq": 2, "venue": "bybit", "reason": "reconstruction_failed"},
    ]
    written_dates = {
        r["date"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
    }
    assert written_dates == {"2026-05-01", "2026-05-02"}  # deribit-only


@pytest.mark.asyncio
async def test_ccxt_rate_limit_is_transient_not_a_degrade() -> None:
    """Plan 93-04 Test 4 (transient passthrough): a 429 on the Bybit member crawl is
    a whole-job TRANSIENT retry (mirroring the deribit arm) — _stamp_429 is called and
    NO degrade record is persisted (a rate limit is not a member defect)."""
    import ccxt

    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),   # deribit
        _member(2, "2026-06-01", None),           # bybit — 429 during crawl
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    stamp_429 = AsyncMock()
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        fetch_raise=ccxt.RateLimitExceeded("429 too many requests"),
    ) + [patch("services.job_worker._stamp_429", new=stamp_429)]):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"   # whole-job retry
    stamp_429.assert_awaited_once()
    # No terminal degrade / failed stamp persisted for a transient.
    assert not any(
        isinstance(payload, dict)
        and payload.get("data_quality_flags", {}).get("degraded_members")
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
    )


@pytest.mark.asyncio
async def test_ccxt_member_guard_flag_unions_into_merged_flags() -> None:
    """Plan 93-04 Test 5 (guard-flag union): the reconstructed Bybit member carries a
    NAV_TWR_GUARD_KEYS flag (unrealized_pnl_unreadable — MUST-2, stamped by the helper
    on an unreadable wedge over a trustworthy anchor) → the flag unions into
    merged_flags via the EXISTING per-member meta loop and the status is
    complete_with_warnings (no new wiring)."""
    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),   # deribit
        _member(2, "2026-06-01", None),           # bybit — reconstructs with a guard
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        # Healthy anchor ($10k, no balance_error, above dust) with an UNREADABLE
        # open-uPnL field → the helper's MUST-2 stamp fires unrealized_pnl_unreadable.
        equity=(10_000.0, False, 0.0, True),
        realized=_CCXT_REALIZED,
        funding=_CCXT_FUNDING,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["computation_status"] == "complete_with_warnings"
    # The member's guard flag surfaced in merged_flags by construction.
    assert headline["data_quality_flags"].get("unrealized_pnl_unreadable") is True
    # It reconstructed (joined the stitch), not degraded.
    assert "degraded_members" not in headline["data_quality_flags"]


# --- Phase 93.1 hardening: MTM/cash degraded-set divergence + seam pins ---------


@pytest.mark.asyncio
async def test_mtm_cash_degraded_member_divergence_fails_transient() -> None:
    """Phase 93.1 FIX 1 (MTM/cash degraded-set invariant ENFORCED, not assumed):
    each of the cash and MTM passes re-crawls every member LIVE, so a ccxt member can
    degrade in the cash pass but momentarily RECONSTRUCT in the MTM re-crawl (a
    same-UTC-day price now cached). If that happens the MTM basis would be computed
    over a DIFFERENT member set than the cash headline while the factsheet says
    "Key N excluded" — mismatched bases. The job must now FAIL LOUD TRANSIENT on the
    divergence rather than ship the mismatch (a re-run re-crawls both passes
    consistently). RED before the fix: the job returned DONE with both bases written
    over divergent member sets.

    `_reconstruct_ccxt_member` is a closure (not module-patchable), so the divergence
    is injected at the REAL-math flow seam: `ccxt_rows_to_dated_flows` raises on the
    FIRST (cash-pass seq-2) call and succeeds on the SECOND (MTM-pass seq-2) call, so
    seq 2 degrades in cash but reconstructs in MTM."""
    from services.ccxt_flows import ccxt_rows_to_dated_flows as _real_flows

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),   # deribit, perp-only → MTM gate OPEN
        _member(2, "2024-02-01", None),           # bybit — degrades cash, reconstructs MTM
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    _flows_calls = {"n": 0}

    def _flows_side_effect(rows: Any, *, venue: str, price_index: Any, **kw: Any) -> Any:
        _flows_calls["n"] += 1
        if _flows_calls["n"] == 1:
            # Cash pass seq-2: a transient live-read failure → seq 2 degrades.
            raise NavReconstructionError("cash-pass transient unpriceable flow")
        # MTM pass seq-2: the re-crawl now succeeds → seq 2 reconstructs.
        return _real_flows(rows, venue=venue, price_index=price_index, **kw)

    patches = _deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m1, {})],   # cash seq1 + MTM seq1
        has_option_activity=False,              # perp-only → MTM gate OPEN
        preflight_side_effect=[
            _ctx("deribit"), _ctx("bybit"),     # cash pass
            _ctx("deribit"), _ctx("bybit"),     # MTM pass
        ],
    ) + _ccxt_fetch_patches(
        realized=_CCXT_REALIZED,
        funding=_CCXT_FUNDING,
    ) + [
        patch(
            "services.ccxt_flows.ccxt_rows_to_dated_flows",
            new=MagicMock(side_effect=_flows_side_effect),
        ),
    ]
    with _apply(patches):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"    # retryable — re-crawl re-converges
    assert result.error_message is not None and "diverge" in result.error_message
    # Both flow seams were hit exactly once per pass (cash raised, MTM succeeded).
    assert _flows_calls["n"] == 2
    # Fail-loud is TERMINAL-STAMP-FREE (transient): no headline / degrade persisted.
    assert _headline_row(fake) is None
    assert not any(
        isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
    )


@pytest.mark.asyncio
async def test_ccxt_byte_consistent_with_real_flows_and_terminus_segmentation() -> None:
    """Phase 93.1 FIX 3 (byte-consistency at the two bug-prone seams): the existing
    byte-consistency pin used ZERO external flows and a within-retention window
    (terminus no-op), so the `ccxt_rows_to_dated_flows → combine_realized_and_funding
    (external_flows=...)` seam and the DQ-02 flow-coverage terminus segmentation were
    NOT byte-pinned in the reconstruct direction. This case drives BOTH: a REAL priced
    (stablecoin) deposit near the retention floor (non-empty external flows) AND a
    past-retention window that actually triggers terminus segmentation, asserting the
    reconstructed member series persisted THROUGH the stitch equals a direct-primitive
    reference (combine → terminus → clip) at rtol 1e-12.

    Dates are computed RELATIVE to the live retention floor so the segmentation fires
    deterministically regardless of the wall-clock date (the reference and the
    production path both call the real `datetime.now`, so they agree by construction)."""
    from datetime import timezone
    from services.broker_dailies import combine_realized_and_funding
    from services.ccxt_flows import ccxt_rows_to_dated_flows
    from services.stitch_composite import clip_to_window
    from services.nav_twr import (
        apply_flow_coverage_terminus,
        flow_coverage_gap_evidence,
        flow_coverage_terminus_day,
        flow_retention_floor,
        negative_nav_guard_pre_terminus,
    )

    now_utc = datetime.now(timezone.utc)
    floor = flow_retention_floor("bybit", now_utc)   # tz-aware midnight, now − 365d
    assert floor is not None
    _iso = lambda ts: ts.date().isoformat()  # noqa: E731
    pre1 = floor - pd.Timedelta(days=40)   # past-retention → segmented away
    pre2 = floor - pd.Timedelta(days=30)
    post1 = floor + pd.Timedelta(days=20)  # within retention → survives
    post2 = floor + pd.Timedelta(days=40)
    dep_day = floor + pd.Timedelta(days=3)  # boundary flow (≤ floor+7) → gap evidence
    floor_iso = _iso(floor)

    my_realized = [
        _ccxt_realized(_iso(pre1), 120.0),
        _ccxt_realized(_iso(pre2), -60.0),
        _ccxt_realized(_iso(post1), 90.0),
        _ccxt_realized(_iso(post2), 30.0),
    ]
    deposit_row = {
        "id": "dep-boundary",
        "type": "deposit",
        "currency": "USDT",              # stablecoin → valued 1.0, no price index needed
        "amount": 500.0,
        "timestamp": _iso(dep_day) + "T12:00:00+00:00",
        "internal": None,
        "info": {},
    }
    window_start = _iso(pre1)

    fake = _FakeSupabase(
        members=[
            _member(1, "2020-01-01", "2020-02-01"),   # deribit, disjoint far-past window
            _member(2, window_start, None),           # bybit — reconstructs w/ segmentation
        ],
        # GEOMETRIC/calendar convention (no allocated-capital override): the terminus
        # segmentation introduces interior NaN chain-breaks, which the geometric compute
        # honours (the simple/arithmetic Zavara path correctly REFUSES them — F-5).
        strategy_row={
            "id": _STRATEGY_ID, "asset_class": "crypto",
            "returns_denominator_config": None,
        },
    )
    m1 = _returns([("2020-01-01", 0.02), ("2020-01-02", 0.01)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,          # gate CLOSED → single cash pass
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        realized=my_realized,
        deposits=[deposit_row],
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE

    # Reference: the derive primitives called DIRECTLY on the SAME inputs the helper
    # composed — combine (with REAL external flows) → the evidence-gated terminus →
    # clip — mirroring _reconstruct_ccxt_member's exact sequence.
    ref_flows = ccxt_rows_to_dated_flows([deposit_row], venue="bybit", price_index={})
    assert ref_flows, "the external-flows seam must carry a real priced deposit"
    ref_returns, ref_meta = combine_realized_and_funding(
        list(my_realized), [],
        account_balance=10_000.0, balance_error=False,
        external_flows=ref_flows, open_unrealized_usd=0.0,
        # 164.6.6.2.3 D-11: mirror the member's full-history keyword (its window starts
        # before the floor, so the verdict is False here; the same helper decides).
        full_history=_jw._ccxt_full_history_verdict(
            "bybit", list(my_realized), [], now_utc
        ),
    )
    _pre_seg_present = int(ref_returns.notna().sum())
    now_naive = now_utc.replace(tzinfo=None)
    start = flow_coverage_terminus_day(
        "bybit", first_return_day=ref_returns.index[0], now_utc=now_naive
    )
    assert start is not None, "window must extend before retention → terminus candidate"
    guard_pre = negative_nav_guard_pre_terminus(
        ref_returns, terminus=start,
        negative_nav_guard_fired=bool(ref_meta.get("negative_nav_guard")),
    )
    assert flow_coverage_gap_evidence(
        external_flows=ref_flows, retention_floor=floor,
        pre_terminus_nav_guard_fired=guard_pre,
    ), "boundary flow near the retention floor must be gap-coverage evidence"
    ref_seg, ref_flags = apply_flow_coverage_terminus(ref_returns, start)
    assert ref_flags.get("flow_coverage_incomplete"), "terminus must actually segment"
    assert int(ref_seg.notna().sum()) < _pre_seg_present, "segmentation must drop days"
    ref_clipped = clip_to_window(ref_seg, window_start, None)
    ref_map = {
        ts.date().isoformat(): float(v)
        for ts, v in ref_clipped.items()
        if pd.notna(v)
    }
    assert ref_map, "reference must contribute at least one post-terminus day"
    assert all(day >= floor_iso for day in ref_map), "pre-terminus days must be NaN'd"

    persisted = {
        r["date"]: r["daily_return"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
        if r["date"] >= floor_iso   # isolate the seq-2 post-terminus region
    }
    assert set(persisted) == set(ref_map), (
        f"seq-2 persisted days {sorted(persisted)} != reference {sorted(ref_map)}"
    )
    for day, ref_val in ref_map.items():
        assert persisted[day] == pytest.approx(ref_val, rel=1e-12, abs=0.0), (
            f"byte-consistency broke on {day}: {persisted[day]} != {ref_val}"
        )


@pytest.mark.asyncio
async def test_ccxt_non_typed_reconstruction_bug_reraises_not_laundered_to_degrade() -> None:
    """Phase 93.1 FIX 4 (Rule 9 — the load-bearing anti-laundering guarantee): a
    GENUINE non-typed bug from `_reconstruct_ccxt_member` (a KeyError / AttributeError /
    generic ValueError — NOT a `_PERMANENT_LEDGER_ERRORS` member and NOT a 429/geo
    transient) must RE-RAISE (surface for classification), NEVER be laundered into a
    silent `reconstruction_failed` degrade that ships a wrong-but-quiet composite.

    `_reconstruct_ccxt_member` is a closure, so the non-typed bug is injected at a
    fetch primitive (the equity read raises `KeyError`); it propagates through the
    helper into the degrade routing, which catches ONLY the typed structural set and
    the 429/geo transients — a KeyError falls through `is_geo_blocked` (False) to the
    bare `raise`. RED-if-neutered: broadening the degrade `except` to `Exception`
    would launder this into a degrade → the job would return DONE and this
    `pytest.raises(KeyError)` would fail."""
    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),   # deribit
        _member(2, "2026-06-01", None),           # bybit — equity read raises KeyError
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        fetch_raise=KeyError("genuine non-typed reconstruction bug"),
    )):
        with pytest.raises(KeyError):
            await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    # NOT laundered: no reconstruction_failed degrade, no terminal failed stamp.
    assert not any(
        isinstance(payload, dict)
        and (
            payload.get("data_quality_flags", {}).get("degraded_members")
            or payload.get("computation_status") == "failed"
        )
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
    )


@pytest.mark.asyncio
async def test_ccxt_empty_reconstruction_degrades_insufficient_history_no_crash() -> None:
    """Phase 93.1 red-team HIGH FIX A: a ccxt member whose honest reconstruction
    yields an EMPTY series (brand-new / inactive account: no realized, no funding, no
    flows) must DEGRADE with reason `insufficient_history` — NOT crash the whole
    (healthy Deribit) composite, and NOT join the stitch as a silent 0-day 'complete'
    member. Mirrors the single-key derive short-circuit (run_derive_broker_dailies_job
    :2558) the composite ccxt arm previously omitted.

    RED before the fix: the empty series (a RangeIndex, not a DatetimeIndex) reaches
    `clip_to_window` at the append site (OUTSIDE the try), whose `>=` against a
    Timestamp raises `TypeError` → the whole composite fails ('unknown' → retried to
    failed_final). GREEN after: the guard raises `_CcxtMemberDegrade` inside the
    helper so the empty series never reaches clip_to_window."""
    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),   # deribit, healthy
        _member(2, "2026-06-01", None),           # bybit — empty reconstruction
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,          # gate CLOSED → single cash pass
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        realized=[],   # brand-new account: no trades, no funding, no flows
        funding=[],
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    # Did NOT crash / fail the whole composite — it completed with a warning.
    assert result.outcome == DispatchOutcome.DONE
    assert _degraded_members(fake) == [
        {"seq": 2, "venue": "bybit", "reason": "insufficient_history"},
    ]
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["computation_status"] == "complete_with_warnings"
    # The degraded member shows honest zero coverage (not a silent 0-day 'complete').
    seq2 = next(e for e in headline["data_quality_flags"]["per_key"] if e["seq"] == 2)
    assert seq2["n_days"] == 0
    # Only the Deribit member contributed persisted rows.
    written_dates = {
        r["date"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
    }
    assert written_dates == {"2026-05-01", "2026-05-02"}


@pytest.mark.asyncio
async def test_ccxt_realized_empty_funding_present_degrades_not_fabricated() -> None:
    """Phase 93.1 red-team HIGH FIX B: a ccxt member with an EMPTY realized/closed-PnL
    trade stream but PRESENT funding rows (the Bybit-INVERSE gap — closed PnL is fetched
    category='linear' only, so inverse realized is invisible) must DEGRADE with reason
    `realized_stream_unavailable` — NOT reconstruct a fabricated funding-only track that
    joins the stitch as a 'covered' member while 100% of its trading PnL is absent.

    The funding spans 3 days so the fabricated series would PASS the FIX-A `< 2 days`
    guard (isolating FIX B). RED before the fix: realized-empty + funding-present
    reconstructed a funding-only series that JOINED (seq-2 n_days > 0, no degrade,
    status complete_with_warnings via `used_heuristic_capital` — which misdescribes a
    100%-missing-PnL member). GREEN after: it degrades visibly instead."""
    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),   # deribit, healthy
        _member(2, "2026-06-01", None),           # bybit inverse — realized invisible
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    funding_only = [
        _ccxt_funding("2026-06-01", 20.0),
        _ccxt_funding("2026-06-02", -8.0),
        _ccxt_funding("2026-06-03", 12.0),
    ]
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        realized=[],              # inverse closed-PnL invisible (category='linear' gap)
        funding=funding_only,     # 3 funding days → would clear the FIX-A <2 guard
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    assert _degraded_members(fake) == [
        {"seq": 2, "venue": "bybit", "reason": "realized_stream_unavailable"},
    ]
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["computation_status"] == "complete_with_warnings"
    # The fabricated funding-only member did NOT join the stitch: zero coverage, and
    # NO 2026-06 rows fabricated into csv_daily_returns.
    seq2 = next(e for e in headline["data_quality_flags"]["per_key"] if e["seq"] == 2)
    assert seq2["n_days"] == 0
    written_dates = {
        r["date"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
    }
    assert not any(d.startswith("2026-06") for d in written_dates)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "flag",
    ["daily_pnl_truncated_binance", "daily_pnl_non_usd_binance", "daily_pnl_binance_income_fallback"],
)
async def test_ccxt_member_degrades_on_a_refused_or_incomplete_realized_read(flag: str) -> None:
    """Phase 274 WR-03 / SF-M1: the composite member drains the realized read's DQ flags like the
    single-key derive does. A Binance ceiling prefix, a non-USD refusal or the spot fallback is NOT a
    complete realized stream, so the member degrades with the named read refusal as its reason and
    never joins the stitch (its funding must not be combined with a short or substituted stream).
    RED before the fix: the flags were never read, so the member joined with no degrade."""
    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),
        _member(2, "2026-06-01", None),
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    realized = [_ccxt_realized("2026-06-01", 50.0), _ccxt_realized("2026-06-03", -20.0)]
    funding = [_ccxt_funding("2026-06-01", -1.0), _ccxt_funding("2026-06-02", -2.0)]
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("binance")],
    ) + _ccxt_fetch_patches(realized=realized, funding=funding, realized_dq_flags={flag: True})):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    assert _degraded_members(fake) == [{"seq": 2, "venue": "binance", "reason": flag}]


def _persisted_degrades(fake: _FakeSupabase) -> list[Any]:
    """Every degraded_members list any strategy_analytics write carried (none for a transient)."""
    return [
        payload["data_quality_flags"]["degraded_members"]
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and isinstance(payload.get("data_quality_flags"), dict)
        and payload["data_quality_flags"].get("degraded_members")
    ]


async def _run_ccxt_member_with_realized_flags(
    venue: str, flags: dict[str, Any]
) -> tuple[Any, _FakeSupabase]:
    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),
        _member(2, "2026-06-01", None),
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    realized = [_ccxt_realized("2026-06-01", 50.0), _ccxt_realized("2026-06-03", -20.0)]
    funding = [_ccxt_funding("2026-06-01", -1.0), _ccxt_funding("2026-06-02", -2.0)]
    stamp_429 = AsyncMock()
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx(venue)],
    ) + _ccxt_fetch_patches(realized=realized, funding=funding, realized_dq_flags=flags)
        + [patch("services.job_worker._stamp_429", new=stamp_429)]):
        try:
            result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
        except Exception as exc:  # the generic arm re-raises; the dispatcher classifies it
            result = exc
    return result, fake


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["binance", "okx", "bybit"])
@pytest.mark.parametrize(
    "error_class",
    # SF-M2: ccxt's retryable base is OperationFailed (NetworkError is one child). Binance's -1000,
    # -1001 and -1006 codes map to OperationFailed itself; BadResponse and NullResponse subclass it
    # beside NetworkError (ccxt 4.5.89).
    ["RequestTimeout", "ExchangeNotAvailable", "InvalidNonce", "OperationFailed", "BadResponse", "NullResponse"],
)
async def test_ccxt_member_transient_realized_read_failure_retries_the_job(
    venue: str, error_class: str
) -> None:
    """Phase 274 review round 2, R2-M1 / N1. A realized read that failed on a transient ccxt error
    stamps ``daily_pnl_fetch_error`` (the single-key derive retries that token). The composite member
    must end the WHOLE job as transient, never publish a composite with that leg removed. The same
    error class raised one call later, from a funding read, reaches the generic arm and is transient;
    the two reads must not disagree. RED before the fix: the member degraded with
    ``daily_pnl_fetch_error`` and the job ended DONE."""
    import ccxt
    from services.job_worker import classify_exception

    outcome, fake = await _run_ccxt_member_with_realized_flags(
        venue, {"daily_pnl_fetch_error": True, "daily_pnl_fetch_error_class": error_class}
    )

    assert isinstance(outcome, ccxt.NetworkError), outcome
    assert classify_exception(outcome)[0] == "transient"
    assert not _persisted_degrades(fake)


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["binance", "okx", "bybit"])
async def test_ccxt_member_rate_limited_realized_read_is_the_stitch_429_arm(venue: str) -> None:
    """Phase 274 review round 2, R2-M1: a swallowed venue rate limit on the realized read is
    re-raised for the stitch's own 429 arm (whole-job transient, no degrade)."""
    outcome, fake = await _run_ccxt_member_with_realized_flags(
        venue, {"daily_pnl_fetch_error": True, "daily_pnl_fetch_error_class": "RateLimitExceeded"}
    )

    assert getattr(outcome, "outcome", None) == DispatchOutcome.FAILED, outcome
    assert outcome.error_kind == "transient"
    assert not _persisted_degrades(fake)


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["binance", "okx", "bybit"])
@pytest.mark.parametrize(
    "flag",
    ["daily_pnl_truncated_binance", "daily_pnl_non_usd_okx", "daily_pnl_truncated_okx", "daily_pnl_truncated_bybit"],
)
@pytest.mark.parametrize("with_transient", [False, True], ids=["alone", "beside-a-fetch-error"])
async def test_ccxt_member_permanent_realized_refusals_still_degrade(
    venue: str, flag: str, with_transient: bool
) -> None:
    """Phase 274 review round 2, R2-M1: only a verdict whose reasons are ALL transient retries the
    job. A permanent token (the same history fails the same way) still degrades the member, and a
    transient token beside a permanent one is a permanent verdict, as the derive's ordering names it."""
    flags: dict[str, Any] = {flag: True}
    if with_transient:
        flags.update({"daily_pnl_fetch_error": True, "daily_pnl_fetch_error_class": "RequestTimeout"})
    outcome, fake = await _run_ccxt_member_with_realized_flags(venue, flags)

    assert getattr(outcome, "outcome", None) == DispatchOutcome.DONE, outcome
    degraded = _degraded_members(fake)
    assert degraded is not None and len(degraded) == 1
    assert degraded[0]["seq"] == 2 and degraded[0]["reason"] == flag


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["binance", "okx", "bybit"])
@pytest.mark.parametrize(
    "error_class",
    ["AuthenticationError", "PermissionDenied", "ExchangeError", "OperationRejected", "KeyError", None],
    ids=["AuthenticationError", "PermissionDenied", "ExchangeError", "OperationRejected", "KeyError", "no-class"],
)
async def test_ccxt_member_non_network_realized_failure_degrades_only_that_member(
    venue: str, error_class: str | None, caplog: pytest.LogCaptureFixture
) -> None:
    """Phase 274 review round 3, F1 (CONTEXT [Gap closure, F1], founder standing rule: a dead key
    affects only itself; T-274-33). A realized read that failed with ``daily_pnl_fetch_error`` whose
    validated class is not a ccxt NetworkError subclass (a revoked or permission-less key, an
    ExchangeError, a code-bug name such as KeyError, or no class at all) degrades ONLY that member,
    with the closed reason ``daily_pnl_fetch_error``, and the composite completes with the deribit
    leg. Only a network class (``test_ccxt_member_transient_realized_read_failure_retries_the_job``)
    still fails the whole job as transient.

    RED before the fix: every arm ended as a raised ``ccxt.NetworkError``.

    SF-M2: the degrade is also logged at warning level with the venue and the validated class."""
    import logging

    flags: dict[str, Any] = {"daily_pnl_fetch_error": True}
    if error_class is not None:
        flags["daily_pnl_fetch_error_class"] = error_class

    with caplog.at_level(logging.WARNING):
        outcome, fake = await _run_ccxt_member_with_realized_flags(venue, flags)

    degrade_logs = [
        r for r in caplog.records
        if r.levelno == logging.WARNING and "member realized read failed" in r.getMessage()
    ]
    # The member is reconstructed once per pass (cash and mark-to-market), so one log per pass.
    assert degrade_logs, [r.getMessage() for r in caplog.records]
    for rec in degrade_logs:
        assert f"venue={venue}" in rec.getMessage()
        assert f"error_class={error_class}" in rec.getMessage()

    assert getattr(outcome, "outcome", None) == DispatchOutcome.DONE, repr(outcome)
    assert _degraded_members(fake) == [
        {"seq": 2, "venue": venue, "reason": "daily_pnl_fetch_error"}
    ]
    assert _headline_row(fake) is not None


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["binance", "okx", "bybit"])
async def test_ccxt_member_funding_rows_malformed_degrades_the_member(venue: str) -> None:
    """Phase 274 review round 2, N2: the composite member reads funding in ``on_malformed="raise"``
    mode like the single-key derive, so a funding row that cannot be read (a non-stable or blank asset
    fee, for Binance) degrades the member with the derive's own token instead of vanishing from a
    published composite return. RED before the fix: the member joined the stitch with the row dropped."""
    from services.funding_fetch import FundingRowsMalformed

    fake = _FakeSupabase(members=[
        _member(1, "2026-05-01", "2026-05-10"),
        _member(2, "2026-06-01", None),
    ])
    m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
    realized = [_ccxt_realized("2026-06-01", 50.0), _ccxt_realized("2026-06-03", -20.0)]
    funding_mock = AsyncMock(side_effect=FundingRowsMalformed(f"{venue} funding read dropped 1 malformed row(s)"))
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx(venue)],
    ) + _ccxt_fetch_patches(realized=realized, funding=[]) + [
        patch(f"services.funding_fetch.fetch_funding_{venue}", new=funding_mock)
    ]):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.DONE
    assert _degraded_members(fake) == [{"seq": 2, "venue": venue, "reason": "funding_rows_malformed"}]
    assert funding_mock.await_args.kwargs.get("on_malformed") == "raise"


@pytest.mark.asyncio
async def test_ccxt_insufficient_history_degrade_consistent_across_mtm_passes() -> None:
    """Phase 93.1 FIX A/B x FIX 1 interaction: a FIX-A `insufficient_history` degrade
    must be CONSISTENT across the cash AND MTM passes so it does NOT trip the FIX-1
    MTM/cash degraded-set divergence fail-loud. The ccxt reconstruction is
    basis-independent (both passes run the SAME fetches + combine + terminus), so a
    member that degrades in cash degrades identically in MTM → the seq-sets match →
    the divergence check passes and the composite completes complete_with_warnings.

    Perp-only Deribit remainder keeps the MTM gate OPEN (mark_to_market_available true
    on the Deribit-only member_signals), so the MTM second pass actually runs."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),   # deribit, perp-only → MTM gate OPEN
        _member(2, "2024-02-01", None),           # bybit — empty reconstruction (FIX A)
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m1, {})],   # cash seq1 + MTM seq1
        has_option_activity=False,              # perp-only → gate OPEN
        preflight_side_effect=[
            _ctx("deribit"), _ctx("bybit"),     # cash pass
            _ctx("deribit"), _ctx("bybit"),     # MTM pass
        ],
    ) + _ccxt_fetch_patches(realized=[], funding=[])):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    # Consistent degrade across both passes → NO divergence fail-loud (would be
    # error_kind='transient' with 'diverge' in the message).
    assert result.outcome == DispatchOutcome.DONE
    by_basis = _by_basis(fake)
    assert by_basis is not None and set(by_basis) == {"cash_settlement", "mark_to_market"}
    assert _degraded_members(fake) == [
        {"seq": 2, "venue": "bybit", "reason": "insufficient_history"},
    ]


@pytest.mark.asyncio
async def test_permanent_preflight_failure_stamps_terminal_failed() -> None:
    """Finding 4: a PERMANENT member-key preflight failure (missing / inactive key)
    used to `return ctx` WITHOUT stamping strategy_analytics — the wizard poller
    then spins on 'pending' forever. Post-fix a terminal 'failed' is stamped so the
    poller reaches a gate. Neuter (drop the stamp) → no failed row → this reddens."""
    from services.job_worker import DispatchResult

    fake = _FakeSupabase(members=[_member(1, "2024-01-01", None)])
    inactive = DispatchResult(
        outcome=DispatchOutcome.FAILED,
        error_message="run_stitch_composite_job: api_key key-1 is inactive",
        error_kind="permanent",
    )
    with _apply(_deribit_patches(
        fake,
        combine_returns=[],
        has_option_activity=True,
        preflight_side_effect=[inactive],
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    failed_stamps = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
    ]
    assert failed_stamps, (
        "permanent preflight failure must stamp a terminal 'failed' analytics row"
    )


@pytest.mark.asyncio
async def test_member_permanent_failure_blocks_publish_terminal_failed() -> None:
    """PUB-01 (Phase 87) — the publish-blocking contract, made EXPLICIT.

    A >=2-member composite where an EARLIER member reconstructs cleanly but a
    LATER member fails PERMANENTLY mid-fan-out (missing / inactive key) must fail
    the WHOLE stitch_composite job loud-permanent and stamp a terminal
    computation_status='failed' — NEVER a partial 'complete' that would let the
    composite publish with a silently-holed member ("all-N complete or nothing").

    That 'failed' stamp IS what blocks publish: it is the terminal state
    isComputedAnalytics (src/lib/closed-sets.ts:263-266) REJECTS, so the admin
    approve gate (src/app/api/admin/strategy-review/route.ts) returns 400/409 and
    the composite can never reach strategies.status='published'. A HARD member
    failure resolves to 'failed' (computation_warned False), NOT
    'complete_with_warnings' (which is a terminal SUCCESS the gate admits).

    Distinct from test_permanent_preflight_failure_stamps_terminal_failed (a
    SINGLE-member preflight failure): here member seq-1 is fully reconstructed
    BEFORE the seq-2 failure, proving the fail-loud fires MID-fan-out — not only
    on an empty / first-member composite.

    Neuter (executed once in development, recorded in 87-03-SUMMARY): removing the
    `await _stamp_failed(...)` in the preflight-FAILED permanent branch
    (job_worker.py:3105-3108) drops the terminal 'failed' row → the failed_stamps
    scan finds nothing → this reddens, proving the WIRING, not just the helper."""
    from services.job_worker import DispatchResult

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    # seq-2 preflight fails PERMANENT mid-fan-out (missing / inactive member key),
    # AFTER seq-1 has already preflighted + reconstructed successfully.
    inactive = DispatchResult(
        outcome=DispatchOutcome.FAILED,
        error_message="run_stitch_composite_job: api_key key-2 is inactive",
        error_kind="permanent",
    )
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],  # only the seq-1 member reconstructs
        has_option_activity=True,     # gate CLOSED → single cash pass
        preflight_side_effect=[_ctx("deribit"), inactive],
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    # The WHOLE job fails loud-permanent — never a partial success.
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"

    # Exactly the terminal-failed publish-blocking stamp (the failed_stamps scan).
    failed_stamps = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
    ]
    assert failed_stamps, (
        "member permanent-failure must stamp a terminal 'failed' analytics row "
        "(the state isComputedAnalytics rejects — this blocks publish)"
    )
    stamp = failed_stamps[-1]
    # A HARD failure is 'failed', not warnings — computation_warned must be False,
    # else the gate would admit it as a terminal success.
    assert stamp.get("computation_warned") is False
    # The composite marker the worker writes onto the terminal stamp.
    assert stamp.get("data_quality_flags", {}).get("composite") is True

    # The compute / publish-eligible path was NEVER reached — no csv_daily_returns
    # write, so no 'complete' could ever be stamped for this holed composite.
    assert not any(t == "csv_daily_returns" for t, _, _ in fake.upserts)


@pytest.mark.asyncio
async def test_deferred_preflight_does_not_stamp_failed() -> None:
    """Finding 4 (converse): a DEFERRED preflight (circuit-breaker cooldown) is
    legitimately retryable and must NOT be stamped 'failed' — a premature terminal
    stamp would mask a recoverable condition and abort a re-runnable job."""
    from services.job_worker import DispatchResult

    fake = _FakeSupabase(members=[_member(1, "2024-01-01", None)])
    deferred = DispatchResult(outcome=DispatchOutcome.DEFERRED)
    with _apply(_deribit_patches(
        fake,
        combine_returns=[],
        has_option_activity=True,
        preflight_side_effect=[deferred],
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DEFERRED
    assert not any(
        isinstance(payload, dict) and payload.get("computation_status") == "failed"
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
    ), "a DEFERRED (retryable) preflight must not stamp a terminal failed row"


@pytest.mark.asyncio
async def test_simple_basis_interior_nan_guard_permanent_not_unclassified() -> None:
    """F-5 (re-homed onto derive_basis_series, collapse #1): under the
    allocated-capital ('simple') convention, an interior NaN guard day makes the
    shared derive's compute_all_metrics raise a BARE ValueError (arithmetic Σr cannot
    honour a chain-break). classify_exception would bucket that 'unknown' → retries
    burn the attempt budget before the terminal gate. The composite must catch it,
    stamp PERMANENT failed, AND (M1, Fable red team) PRESERVE any existing
    cash_settlement series row — because `_stamp_failed` preserves the paired scalars
    (M-2: a live composite keeps rendering the published factsheet after a failed
    re-derive), so deleting the series would leave scalar-live/series-absent.
    Neuter (drop the ValueError catch) → the ValueError escapes uncaught → reddens;
    neuter (re-add the F-5 heal-delete) → a cash_settlement series delete appears →
    the preserve assert RED."""
    # _FakeSupabase default strategy_row carries _TEST_CONFIG (simple / active_day).
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-01-05"),
        _member(2, "2024-01-10", None),
    ])
    # m1 has an interior guard day (Jan-02 = NaN) that survives gap_fill as a
    # chain break; the simple-basis compute rejects it.
    m1 = _returns([("2024-01-01", 0.02), ("2024-01-02", float("nan")), ("2024-01-03", 0.01)])
    m2 = _returns([("2024-01-10", 0.03), ("2024-01-11", -0.01)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        # Must NOT raise — a bare ValueError becomes a classified permanent.
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    assert any(
        isinstance(p, dict) and p.get("computation_status") == "failed"
        for _t, p, _c in fake.upserts
    ), "simple-basis interior-NaN composite must stamp a terminal failed row"
    # M1: the rejected derive must PRESERVE the cash_settlement series row (its paired
    # scalars survive in metrics_json_by_basis via _stamp_failed's preserve-on-fail), so
    # no cash_settlement delete may be issued on this path.
    assert not any(
        table == "strategy_analytics_series"
        and ("strategy_id", _STRATEGY_ID) in eqs
        and ("kind", "cash_settlement") in eqs
        for table, eqs in fake.deletes
    ), "F-5 must PRESERVE the paired cash_settlement series row (M1: no heal-delete)"


@pytest.mark.asyncio
async def test_member_count_above_cap_permanent_before_any_crawl() -> None:
    """Finding 8: a composite whose member count exceeds the derive-timeout cap
    (4 for the default 20-min budget) would deterministically exceed the FIXED
    stitch_composite timeout and be retried FOREVER as 'transient'. It must fail
    LOUD PERMANENT with a terminal stamp BEFORE any exchange crawl. Neuter (drop
    the cap) → the job proceeds to crawl N members → this reddens (build called)."""
    from services.job_worker import _composite_max_members

    cap = _composite_max_members()
    fake = _FakeSupabase(members=[
        _member(i, f"2024-{i:02d}-01", f"2024-{i:02d}-15")
        for i in range(1, cap + 2)  # cap + 1 members (disjoint monthly windows)
    ])
    build_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport()))
    patches = _deribit_patches(fake, combine_returns=[], has_option_activity=False)
    with _apply(patches), patch(
        "services.deribit_ingest.build_deribit_native_ledger", new=build_spy
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    build_spy.assert_not_called()  # capped BEFORE any crawl
    failed_stamps = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
    ]
    assert failed_stamps, "over-cap composite must stamp a terminal failed row"


@pytest.mark.asyncio
async def test_dispatch_routes_stitch_composite_kind() -> None:
    """dispatch(kind='stitch_composite') routes to run_stitch_composite_job."""
    from services.job_worker import DispatchResult, dispatch

    handler = AsyncMock(
        return_value=DispatchResult(outcome=DispatchOutcome.DONE)
    )
    with patch("services.job_worker.run_stitch_composite_job", new=handler):
        result = await dispatch(
            {"kind": "stitch_composite", "strategy_id": _STRATEGY_ID}
        )
    handler.assert_awaited_once()
    assert result.outcome == DispatchOutcome.DONE


def test_no_verification_or_publish_status_write_source_scan() -> None:
    """M-3: run_stitch_composite_job must NEVER advance verification/publish
    status (no composite GA before Phase 87's gate). Source scan of the function
    body — reintroducing a verification_status / published write reddens."""
    import inspect

    src = inspect.getsource(run_stitch_composite_job)
    assert "verification_status" not in src
    assert "published" not in src


# ---------------------------------------------------------------------------
# M-2 — _stamp_failed read-modify-write preserves a published composite's mask
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_stamp_failed_preserves_published_composite_coverage_mask() -> None:
    """M-2: keys/sync re-enqueues stitch_composite for an ALREADY-published
    composite on owner resync. A re-derive FAILURE stamps computation_status=
    'failed' but the live metrics_json_by_basis survives and keeps rendering the
    public factsheet. The old _stamp_failed wrote {csv_source, composite}
    WHOLESALE — dropping the live coverage-mask keys (per_key / gap_spans /
    gap_day_count / overlap_days / mtm_gated_reason) → deriveSegmentMarkers
    returns empty → real gap days render with NO FS-02 missing-segment
    annotation (no-invented-data regression). Post-fix _stamp_failed is
    read-modify-write: it MERGES the composite markers over the existing flags,
    preserving the mask. Neuter (restore the wholesale replace) → the mask keys
    vanish from the failed stamp → this reddens."""
    from services.job_worker import DispatchResult

    # A published composite's live coverage mask (what a prior successful derive
    # persisted onto data_quality_flags).
    live_mask = {
        "csv_source": True,
        "composite": True,
        "per_key": {"key-1": {"present": 40, "gap": 3}},
        "gap_spans": [["2024-01-10", "2024-01-12"]],
        "gap_day_count": 3,
        "overlap_days": 0,
        "mtm_gated_reason": "option_activity",
    }
    fake = _FakeSupabase(
        members=[_member(1, "2024-01-01", None)],
        existing_flags=live_mask,
    )
    # A PERMANENT re-derive failure (missing / inactive member key) drives
    # _stamp_failed on this published-composite row.
    inactive = DispatchResult(
        outcome=DispatchOutcome.FAILED,
        error_message="run_stitch_composite_job: api_key key-1 is inactive",
        error_kind="permanent",
    )
    with _apply(_deribit_patches(
        fake,
        combine_returns=[],
        has_option_activity=True,
        preflight_side_effect=[inactive],
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.FAILED
    failed_stamps = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
    ]
    assert failed_stamps, "re-derive failure must stamp a terminal 'failed' row"
    dq = failed_stamps[-1]["data_quality_flags"]
    # The coverage mask survives the failure stamp (the whole point of M-2).
    assert dq.get("per_key") == {"key-1": {"present": 40, "gap": 3}}
    assert dq.get("gap_spans") == [["2024-01-10", "2024-01-12"]]
    assert dq.get("gap_day_count") == 3
    assert dq.get("overlap_days") == 0
    assert dq.get("mtm_gated_reason") == "option_activity"
    # The composite markers are still present too.
    assert dq.get("csv_source") is True
    assert dq.get("composite") is True


@pytest.mark.asyncio
async def test_stitch_inception_breach_failure_stamp_carries_no_computed_at() -> None:
    """D-04 (Phase 166.3.1 NAVBREACH): a member ledger whose native_nav inception
    reconciliation breaches fails the composite PERMANENT, and the terminal
    ``failed`` stamp this module writes carries NO ``computed_at`` key.

    WHY (Rule 9). ``strategy_analytics.computed_at`` is the freshness date the
    factsheet FreshnessChip and the portfolio PDF vintage read. A failed
    recompute must not move it. The only writer that moves it on a failure is the
    SQL status bridge (branch (b), reached from ``mark_compute_job_failed``), and
    migration 20261013120000 holds the column at the table for it. This test pins
    the OTHER half of that contract: Python is not a second failure-path writer of
    the column. A ``computed_at`` added to ``_stamp_failed``'s payload would be a
    write the trigger restores on a ``failed`` row, so it would do nothing, and it
    would also be a second writer someone has to reason about. Neuter (add a
    ``computed_at`` key to the loud payload) -> this reddens.

    The InceptionReconciliationError is built exactly as native_nav.py raises it
    (codes, venue and the RELATIVE breach ratio only), so the test drives the
    permanent-ledger-error arm that the NAVBREACH composite actually took."""
    from services.native_nav import InceptionReconciliationError

    fake = _FakeSupabase(members=[_member(1, "2024-01-01", None)])
    breach = InceptionReconciliationError(
        currencies=["BTC"], venue="deribit", breach_ratio=26.1,
    )
    with _apply(_deribit_patches(
        fake,
        combine_returns=[breach],
        has_option_activity=False,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    analytics_upserts = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics" and isinstance(payload, dict)
    ]
    assert analytics_upserts, "the breach must stamp a terminal 'failed' row"
    assert analytics_upserts[-1].get("computation_status") == "failed"
    carrying = [p for p in analytics_upserts if "computed_at" in p]
    assert not carrying, (
        "a failure stamp must not name computed_at: the SQL bridge is the "
        f"column's only failure-path writer, and it is held at the table. Got {carrying}"
    )


@pytest.mark.asyncio
async def test_stamp_failed_first_derive_no_existing_row_falls_back() -> None:
    """M-2 converse: a FIRST-derive failure (no existing strategy_analytics row /
    no flags) stamps just {csv_source, composite} — the read-modify-write falls
    back to the current behavior, byte-unchanged for the never-published case."""
    from services.job_worker import DispatchResult

    fake = _FakeSupabase(
        members=[_member(1, "2024-01-01", None)],
        existing_flags={},  # no prior derive
    )
    inactive = DispatchResult(
        outcome=DispatchOutcome.FAILED,
        error_message="run_stitch_composite_job: api_key key-1 is inactive",
        error_kind="permanent",
    )
    with _apply(_deribit_patches(
        fake,
        combine_returns=[],
        has_option_activity=True,
        preflight_side_effect=[inactive],
    )):
        await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    failed_stamps = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and payload.get("computation_status") == "failed"
    ]
    assert failed_stamps
    dq = failed_stamps[-1]["data_quality_flags"]
    assert dq == {"csv_source": True, "composite": True}


# ---------------------------------------------------------------------------
# M-1 — composite member 429 handling (defer parent job + stamp rate-limit)
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_member_cooldown_defers_parent_job_no_keyerror() -> None:
    """M-1 part 1: member_job must carry the PARENT job's `id` + `claim_token`.
    _allocator_key_preflight → _check_circuit_breaker → _defer reads job["id"] /
    job.get("claim_token"). A member key with a live last_429_at cooldown drives
    the REAL circuit-breaker defer; pre-fix member_job lacked `id`, so _defer
    raised KeyError('id') → the 429 was misclassified and RETRIED instead of
    DEFERRED. Post-fix the parent stitch job is deferred cleanly. Neuter (drop
    id/claim_token from member_job) → _defer raises KeyError → this reddens (the
    job raises instead of returning DEFERRED)."""
    from services.job_worker import _check_circuit_breaker

    fake = _FakeSupabase(members=[_member(1, "2024-01-01", None)])
    defer_calls: list[dict[str, Any]] = []

    def _rpc(name: str, args: dict[str, Any]) -> SimpleNamespace:
        fake.rpc_calls.append((name, args))
        data: Any = None
        if name == "api_key_cooldown_remaining":
            data = 30  # live cooldown → circuit breaker trips
        elif name == "defer_compute_job":
            defer_calls.append(args)
        return SimpleNamespace(execute=lambda d=data: SimpleNamespace(data=d))

    fake.rpc = _rpc  # type: ignore[assignment]

    captured_jobs: list[dict[str, Any]] = []

    async def _preflight(job: dict[str, Any], handler_name: str) -> Any:
        # Exercise the REAL circuit-breaker path with the member_job the composite
        # built. A member key row carrying a live last_429_at trips the breaker.
        captured_jobs.append(job)
        key_row = {
            "id": "key-1",
            "exchange": "deribit",
            "last_429_at": "2024-01-01T00:00:00Z",
        }
        result = await _check_circuit_breaker(fake, job, key_row)
        return result if result is not None else _ctx("deribit")

    with _apply([
        patch("services.job_worker.get_supabase", new=MagicMock(return_value=fake)),
        patch(
            "services.job_worker.db_execute",
            new=AsyncMock(side_effect=lambda fn: fn()),
        ),
        patch("services.job_worker._allocator_key_preflight", new=_preflight),
    ]):
        # No KeyError: the parent stitch job is deferred cleanly.
        result = await run_stitch_composite_job({
            "strategy_id": _STRATEGY_ID,
            "id": "job-parent-1",
            "claim_token": "tok-abc",
        })

    assert result.outcome == DispatchOutcome.DEFERRED
    # member_job carried the PARENT job's id + claim_token.
    assert captured_jobs, "preflight must have been invoked for the member"
    member_job = captured_jobs[0]
    assert member_job.get("id") == "job-parent-1"
    assert member_job.get("claim_token") == "tok-abc"
    # _defer fired against the PARENT job id (no KeyError, correct fencing).
    assert defer_calls, "the circuit breaker must have deferred the parent job"
    assert defer_calls[0]["p_job_id"] == "job-parent-1"
    assert defer_calls[0]["p_claim_token"] == "tok-abc"


@pytest.mark.asyncio
async def test_member_crawl_rate_limited_stamps_429_and_transient() -> None:
    """M-1 part 2: a member crawl raising ccxt.RateLimitExceeded must stamp
    api_keys.last_429_at for the MEMBER key (so the circuit breaker defers
    sibling jobs during the exchange cooldown) and classify the failure
    TRANSIENT. Pre-fix the member `except Exception` had NO RateLimitExceeded arm,
    so _stamp_429 was NEVER called on a member crawl (every other exchange-
    touching handler stamps it). Neuter (drop the new arm) → _stamp_429 uncalled
    (and the 429 re-raises unstamped) → this reddens."""
    import ccxt

    fake = _FakeSupabase(members=[_member(1, "2024-01-01", None)])
    stamp_spy = AsyncMock()
    with _apply(_deribit_patches(
        fake, combine_returns=[], has_option_activity=True,
    )), patch(
        "services.deribit_ingest.build_deribit_native_ledger",
        new=AsyncMock(side_effect=ccxt.RateLimitExceeded("429 too many requests")),
    ), patch(
        "services.job_worker._stamp_429", new=stamp_spy,
    ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    # The 429 is classified TRANSIENT (retryable), not raised uncaught.
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"
    # _stamp_429 was invoked for the MEMBER key (default _ctx key_row id=key-x).
    stamp_spy.assert_awaited_once()
    stamped_key_row = stamp_spy.await_args.args[1]
    assert stamped_key_row["id"] == "key-x"


# ---------------------------------------------------------------------------
# Phase 92 HARD-01 (Layer 3) — worker persist on the P&L-dominated blow-up
# ledger, through the REAL native reconstruction (combine_native_ledger is NOT
# mocked here, unlike the other tests) so the pnl_dominated_guard source fix
# actually FIRES and its effect reaches persistence. denominator_config is None
# (returns_denominator_config=None) → the native path
# reconstruct_native_nav_and_twr → the guard. All quantities synthetic (T-92-01);
# fully offline (_FakeSupabase + patched crawl, no live DB / creds — Pitfall 6).
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_blowup_member_persists_finite_series_and_plausible_contribution() -> None:
    """The blow-up NativeLedger, driven through the worker's REAL native
    reconstruction (no combine_native_ledger mock), persists ONLY finite
    csv_daily_returns (the guarded ~17x/day day is ABSENT), a plausible per-key
    contribution compound, finite by-basis headline scalars, and lifts
    pnl_dominated_guard into data_quality_flags with a complete_with_warnings
    status.

    Mutation-honest: reverting the source guard re-admits day 3 (r ≈ 17.33) →
    the persisted rows carry it (reddens the |r| < PNL_DOM_RATIO and the < 5.0
    asserts), the contribution compound jumps from ~0.15 to ~21 (reddens < 10),
    and pnl_dominated_guard never lifts (reddens the flag/status asserts)."""
    import math

    from services.deribit_ingest import CompletenessReport
    from services.nav_twr import PNL_DOM_RATIO
    from tests.test_native_nav import _pnl_dominated_blowup_ledger

    fake = _FakeSupabase(
        members=[_member(1, "2024-01-01", None)],
        strategy_row={
            "id": _STRATEGY_ID,
            "asset_class": "crypto",
            # None → combine_native_ledger takes the NAV reconstruction path (the
            # blow-up path, research §a), NOT the allocated-capital branch.
            "returns_denominator_config": None,
        },
    )
    report = CompletenessReport(
        total_return_rows=7,
        indexable_currencies=frozenset({"BTC"}),
        has_option_activity=True,  # gate CLOSED → a single cash pass
    )
    # NOTE: combine_native_ledger is deliberately NOT patched — the REAL native
    # core runs so the pnl_dominated_guard actually fires on the blow-up ledger.
    patches = [
        patch("services.job_worker.get_supabase", new=MagicMock(return_value=fake)),
        patch(
            "services.job_worker.db_execute",
            new=AsyncMock(side_effect=lambda fn: fn()),
        ),
        patch(
            "services.job_worker._allocator_key_preflight",
            new=AsyncMock(return_value=_ctx("deribit")),
        ),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch(
            "services.deribit_ingest.fetch_deribit_native_account_state",
            new=AsyncMock(return_value=MagicMock(
                balance_error=False, native_equity={"BTC": 0.567},
            )),
        ),
        patch(
            "services.deribit_ingest.build_deribit_native_ledger",
            new=AsyncMock(return_value=(_pnl_dominated_blowup_ledger(), report)),
        ),
        patch(
            "services.deribit_ingest.build_deribit_options_basis_ledger",
            new=AsyncMock(return_value=(_pnl_dominated_blowup_ledger(), report)),
        ),
        patch("services.deribit_ingest.assert_ledger_complete", new=MagicMock()),
        patch(
            "services.analytics_runner.run_csv_strategy_analytics",
            new=AsyncMock(return_value={"status": "complete"}),
        ),
        patch(
            "services.benchmark.get_benchmark_returns",
            new=AsyncMock(return_value=(None, True)),
        ),
    ]
    with _apply(patches):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE

    # (a) every persisted csv_daily_returns row is finite with |r| < PNL_DOM_RATIO
    # — the guarded ~17x/day day is NaN → honestly ABSENT, never written.
    csv_rows = [
        row
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for row in payload
    ]
    assert csv_rows, "the stitched series must reach csv_daily_returns persistence"
    persisted = [float(r["daily_return"]) for r in csv_rows]
    assert all(math.isfinite(r) for r in persisted)
    assert all(abs(r) < PNL_DOM_RATIO for r in persisted)
    assert not any(abs(r) >= 5.0 for r in persisted)  # the exploded day is gone

    # (b) the geometric compound Π(1+r)−1 of the persisted rows — the exact
    # compositeAttribution per-key contribution basis (research §a) — is plausible
    # (< 10, i.e. < 1,000%), versus the live +1,489,363.8%. Pre-fix ≈ 21.
    compound = 1.0
    for r in persisted:
        compound *= 1.0 + r
    compound -= 1.0
    assert compound < 10.0

    # (c) metrics_json_by_basis["cash_settlement"] headline scalars are finite.
    by_basis = _by_basis(fake)
    assert by_basis is not None and "cash_settlement" in by_basis
    cash = by_basis["cash_settlement"]
    assert cash["cumulative_return"] is not None and math.isfinite(
        cash["cumulative_return"]
    )
    assert cash["cagr"] is not None and math.isfinite(cash["cagr"])

    # (d) data_quality_flags carries pnl_dominated_guard (the NAV_TWR_GUARD_KEYS
    # member lift) and computation_status is complete_with_warnings.
    analytics = [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics"
        and isinstance(payload, dict)
        and "data_quality_flags" in payload
    ]
    assert analytics, "a strategy_analytics headline row must be upserted"
    final = analytics[-1]
    assert final["data_quality_flags"].get("pnl_dominated_guard") is True
    assert final["computation_status"] == "complete_with_warnings"


# ---------------------------------------------------------------------------
# HARD-03 (#69 / Phase-90 LOW-2) — persist the RAW cumulative_method into
# data_quality_flags at stitch so the factsheet read-path can PREFER the frozen
# method over a live re-derive (chart↔headline drift kill). The persisted value
# is the WORKER vocabulary ("geometric"|"simple"), NEVER the resolved read-path
# basis ("arithmetic"/"geometric") — the "simple"→"arithmetic" map lives in
# exactly ONE place (the read side), so persisted and live-fallback share one
# rule and cannot diverge (research Pitfall 1).
# ---------------------------------------------------------------------------

def _persisted_dqf(fake: "_FakeSupabase") -> dict[str, Any]:
    """The data_quality_flags from the last strategy_analytics headline upsert."""
    for table, payload, _ in reversed(fake.upserts):
        if (
            table == "strategy_analytics"
            and isinstance(payload, dict)
            and "data_quality_flags" in payload
        ):
            return dict(payload["data_quality_flags"])
    raise AssertionError("no strategy_analytics headline upsert with DQ flags")


@pytest.mark.asyncio
async def test_persists_cumulative_method_geometric_for_null_config() -> None:
    """HARD-03: a default stitch (returns_denominator_config None → method
    "geometric") persists data_quality_flags["cumulative_method"] == "geometric".
    RED without the merged_flags["cumulative_method"] line (key absent)."""
    fake = _FakeSupabase(
        members=[
            _member(1, "2024-01-01", "2024-02-01"),
            _member(2, "2024-02-01", None),
        ],
        strategy_row={
            "id": _STRATEGY_ID,
            "asset_class": "crypto",
            "returns_denominator_config": None,  # → cumulative_method "geometric"
        },
    )
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    assert _persisted_dqf(fake)["cumulative_method"] == "geometric"


@pytest.mark.asyncio
async def test_persists_cumulative_method_simple_for_allocated_config() -> None:
    """HARD-03: a stitch whose strategies row carries returns_denominator_config
    with cumulative_method "simple" (the allocated-capital / Zavara override)
    persists data_quality_flags["cumulative_method"] == "simple" — the RAW worker
    string, NOT the resolved "arithmetic" read-path basis."""
    # Default _FakeSupabase strategy_row uses _TEST_CONFIG (cumulative_method
    # "simple"), so no override is needed.
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    assert _persisted_dqf(fake)["cumulative_method"] == "simple"


@pytest.mark.asyncio
async def test_persisted_cumulative_method_is_raw_worker_vocabulary() -> None:
    """HARD-03 Pitfall-1 vocabulary pin: whatever the config, the persisted value
    is the RAW worker enum ∈ {"geometric","simple"} and is NEVER the resolved
    read-path basis "arithmetic" — the translation belongs to the read side alone."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    persisted = _persisted_dqf(fake)["cumulative_method"]
    assert persisted in {"geometric", "simple"}
    assert persisted != "arithmetic"


# ---------------------------------------------------------------------------
# PROG-02 (plan 95-02) — TestMemberProgress: the worker publishes per-member
# stitch progress into compute_jobs.metadata via the claim-token-fenced
# set_compute_job_progress RPC, cash-pass-only, fail-open, secretless.
# ---------------------------------------------------------------------------

_PROG_JOB = {"strategy_id": _STRATEGY_ID, "id": "job-prog-1", "claim_token": "tok-prog-1"}

# The five ciphertext key names that must NEVER reach a progress payload (WIZ-01).
_FORBIDDEN_KEYS = frozenset({
    "api_key_encrypted", "api_secret_encrypted", "passphrase_encrypted",
    "dek_encrypted", "nonce",
})


def _ctx_secretful(exchange: str = "deribit", label: str | None = None) -> MagicMock:
    """A preflight ctx whose key_row mirrors the REAL api_keys row shape — it
    carries every ciphertext field. The worker must build progress entries
    FIELD-BY-FIELD and never spread this row (Test 5 proves no leak)."""
    ctx = MagicMock()
    ctx.exchange = AsyncMock()
    ctx.supabase = MagicMock()
    ctx.strategy_row = None
    key_row: dict[str, Any] = {
        "id": f"key-{exchange}",
        "user_id": "owner-1",
        "exchange": exchange,
        "api_key_encrypted": "CIPHERTEXT_KEY",
        "api_secret_encrypted": "CIPHERTEXT_SECRET",
        "passphrase_encrypted": "CIPHERTEXT_PASS",
        "dek_encrypted": "CIPHERTEXT_DEK",
        "nonce": "CIPHERTEXT_NONCE",
    }
    if label is not None:
        key_row["label"] = label
    ctx.key_row = key_row
    return ctx


def _progress_payloads(fake: _FakeSupabase) -> list[list[dict[str, Any]]]:
    """The p_progress array of every set_compute_job_progress RPC, in order."""
    return [
        args["p_progress"]
        for name, args in fake.rpc_calls
        if name == "set_compute_job_progress"
    ]


def _progress_calls(fake: _FakeSupabase) -> list[tuple[str, dict[str, Any]]]:
    return [(n, a) for n, a in fake.rpc_calls if n == "set_compute_job_progress"]


def _status_track(payloads: list[list[dict[str, Any]]], seq: int) -> list[str]:
    return [next(e for e in p if e["seq"] == seq)["status"] for p in payloads]


def _walk_keys(obj: Any) -> set[str]:
    """Every dict key appearing at ANY depth in a JSON-ish structure."""
    keys: set[str] = set()
    if isinstance(obj, dict):
        for k, v in obj.items():
            keys.add(str(k))
            keys |= _walk_keys(v)
    elif isinstance(obj, (list, tuple)):
        for it in obj:
            keys |= _walk_keys(it)
    return keys


@pytest.mark.asyncio
async def test_member_progress_writes_are_fenced_with_job_id_and_token() -> None:
    """Test 1: every set_compute_job_progress RPC carries p_job_id == job['id']
    and p_claim_token == job['claim_token'] (the fence the RPC enforces)."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job(dict(_PROG_JOB))
    assert result.outcome == DispatchOutcome.DONE
    calls = _progress_calls(fake)
    assert calls, "expected the worker to publish member progress"
    for _name, args in calls:
        assert args["p_job_id"] == _PROG_JOB["id"]
        assert args["p_claim_token"] == _PROG_JOB["claim_token"]


@pytest.mark.asyncio
async def test_member_progress_payload_sequence_waiting_to_successful() -> None:
    """Test 2: first write is all-waiting; then per seq ascending an in_process
    then a successful write; the final payload is all-successful and the
    successful entry carries the resolved exchange + label."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {})],
        has_option_activity=True,  # gate CLOSED → single cash pass
        preflight_side_effect=[
            _ctx_secretful("deribit", label="Main account"),
            _ctx_secretful("deribit", label=None),
        ],
    )):
        result = await run_stitch_composite_job(dict(_PROG_JOB))
    assert result.outcome == DispatchOutcome.DONE
    payloads = _progress_payloads(fake)
    # First write: every member waiting, exchange/label still null.
    assert payloads[0] == [
        {"seq": 1, "exchange": None, "label": None, "status": "waiting"},
        {"seq": 2, "exchange": None, "label": None, "status": "waiting"},
    ]
    # seq 1 advances waiting → in_process → successful, then stays successful.
    assert _status_track(payloads, 1) == [
        "waiting", "in_process", "successful", "successful", "successful",
    ]
    # seq 2 stays waiting until its turn, then in_process → successful.
    assert _status_track(payloads, 2) == [
        "waiting", "waiting", "waiting", "in_process", "successful",
    ]
    # Final payload: all successful, with resolved exchange + label backfilled.
    final = payloads[-1]
    assert all(e["status"] == "successful" for e in final)
    seq1 = next(e for e in final if e["seq"] == 1)
    assert seq1["exchange"] == "deribit"
    assert seq1["label"] == "Main account"
    seq2 = next(e for e in final if e["seq"] == 2)
    assert seq2["exchange"] == "deribit"
    assert seq2["label"] is None  # no label on the api_keys row → stays null


@pytest.mark.asyncio
async def test_member_progress_degraded_member_marked_degraded() -> None:
    """Test 3: a degraded ccxt member ends status 'degraded' for its seq while
    the reconstructable Deribit member ends 'successful'."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),   # deribit — reconstructs
        _member(2, "2024-02-01", None),           # bybit — degrades
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],   # only the Deribit member reconstructs
        has_option_activity=True,     # single cash pass
        preflight_side_effect=[_ctx_secretful("deribit"), _ctx_secretful("bybit")],
    ) + _ccxt_fetch_patches(
        flows_raise=NavReconstructionError("unpriceable non-stable flow"),
    )):
        result = await run_stitch_composite_job(dict(_PROG_JOB))
    assert result.outcome == DispatchOutcome.DONE
    final = _progress_payloads(fake)[-1]
    seq1 = next(e for e in final if e["seq"] == 1)
    seq2 = next(e for e in final if e["seq"] == 2)
    assert seq1["status"] == "successful"
    assert seq2["status"] == "degraded"
    assert seq2["exchange"] == "bybit"


@pytest.mark.asyncio
async def test_member_progress_not_written_on_mtm_second_pass() -> None:
    """Test 4 (SC-4 pass-scoping / Pitfall 1): with the MTM second pass
    admissible, progress is written ONLY on the cash pass — the per-member
    counter never restarts. For a 2-member run: 1 all-waiting + 2×(in_process,
    successful) = 5 writes, and the MTM pass adds ZERO."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    build_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )))
    patches = _deribit_patches(
        fake,
        # cash pass (m1, m2) THEN MTM pass (m1, m2) → 4 combine calls.
        combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=False,  # gate OPEN → MTM second pass runs
    )
    with _apply(patches), patch(
        "services.deribit_ingest.build_deribit_native_ledger", new=build_spy
    ):
        result = await run_stitch_composite_job(dict(_PROG_JOB))
    assert result.outcome == DispatchOutcome.DONE
    payloads = _progress_payloads(fake)
    # Exactly the cash-pass write count — the MTM pass is report_progress=False.
    assert len(payloads) == 5, (
        f"expected 5 cash-pass-only progress writes, got {len(payloads)} — the "
        "MTM pass leaked progress writes (counter restart, Pitfall 1)"
    )
    assert all(e["status"] == "successful" for e in payloads[-1])


@pytest.mark.asyncio
async def test_member_progress_never_leaks_ciphertext() -> None:
    """Test 5 (WIZ-01 secretless boundary): no progress payload contains any of
    the five ciphertext key names at ANY depth, even though the preflight ctx
    key_row carries all of them."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {}), (m2, {})],
        has_option_activity=True,
        preflight_side_effect=[
            _ctx_secretful("deribit", label="k1"),
            _ctx_secretful("deribit", label="k2"),
        ],
    )):
        result = await run_stitch_composite_job(dict(_PROG_JOB))
    assert result.outcome == DispatchOutcome.DONE
    payloads = _progress_payloads(fake)
    assert payloads, "expected progress writes to assert secretlessness against"
    for payload in payloads:
        leaked = _FORBIDDEN_KEYS & _walk_keys(payload)
        assert not leaked, f"progress payload leaked ciphertext keys: {leaked}"


@pytest.mark.asyncio
async def test_member_progress_write_failure_is_fail_open() -> None:
    """Test 6 (fail-open): when set_compute_job_progress raises, the stitch still
    completes with the SAME DispatchResult and the SAME by-basis metrics as the
    happy path — a progress-write blip must never kill a 20-minute stitch."""
    members = [
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ]
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])

    # Baseline: progress writes succeed.
    fake_ok = _FakeSupabase(members=[dict(m) for m in members])
    with _apply(_deribit_patches(
        fake_ok, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result_ok = await run_stitch_composite_job(dict(_PROG_JOB))

    # Fault-injected: every set_compute_job_progress .execute() raises.
    fake_fail = _FakeSupabase(
        members=[dict(m) for m in members],
        raise_on_rpc="set_compute_job_progress",
    )
    with _apply(_deribit_patches(
        fake_fail, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result_fail = await run_stitch_composite_job(dict(_PROG_JOB))

    assert result_ok.outcome == DispatchOutcome.DONE
    assert result_fail.outcome == result_ok.outcome
    # The progress RPC WAS attempted (and raised) — proving the fail-open path ran.
    assert _progress_calls(fake_fail), "expected the worker to attempt a progress write"
    # The authoritative output is byte-identical to the happy path.
    assert _by_basis(fake_fail) == _by_basis(fake_ok)


class _FailFirstNProgress(_FakeSupabase):
    """A fake that raises on the FIRST ``fail_n`` set_compute_job_progress writes
    then succeeds — so a test can exercise a SINGLE transient blip (streak resets)
    vs a persistent outage. All other RPCs succeed."""

    def __init__(self, *, members: list[dict[str, Any]], fail_n: int) -> None:
        super().__init__(members=members)
        self._fail_n = fail_n
        self._prog_attempts = 0

    def rpc(self, name: str, args: dict[str, Any]) -> SimpleNamespace:
        self.rpc_calls.append((name, args))
        if name == "set_compute_job_progress":
            self._prog_attempts += 1
            if self._prog_attempts <= self._fail_n:
                def _boom() -> SimpleNamespace:
                    raise RuntimeError("simulated transient progress failure")
                return SimpleNamespace(execute=_boom)
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=None))


@pytest.mark.asyncio
async def test_member_progress_persistent_outage_escalates_to_error(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """SF-2b: N CONSECUTIVE set_compute_job_progress failures within one stitch
    escalate from warning to error-level (a systemic frozen-heartbeat outage is
    visible, not buried). Stays fail-open — the stitch still completes."""
    from services.job_worker import _MEMBER_PROGRESS_MAX_CONSECUTIVE_FAILURES

    members = [
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ]
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    # Every progress write raises → the consecutive streak climbs past the cap.
    fake = _FakeSupabase(
        members=[dict(m) for m in members],
        raise_on_rpc="set_compute_job_progress",
    )
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.job_worker"):
        with _apply(_deribit_patches(
            fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
        )):
            result = await run_stitch_composite_job(dict(_PROG_JOB))

    # Fail-open: the stitch still completed despite every heartbeat write failing.
    assert result.outcome == DispatchOutcome.DONE
    # There ARE enough writes to cross the threshold (5 cash-pass writes ≥ 3).
    assert len(_progress_calls(fake)) >= _MEMBER_PROGRESS_MAX_CONSECUTIVE_FAILURES
    error_records = [
        r for r in caplog.records
        if r.name == "quantalyze.analytics.job_worker"
        and r.levelno == logging.ERROR
    ]
    assert error_records, "expected an error-level escalation on a persistent outage"
    assert any("CONSECUTIVELY" in r.getMessage() for r in error_records)


@pytest.mark.asyncio
async def test_member_progress_single_blip_stays_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """SF-2b: a SINGLE transient set_compute_job_progress failure self-heals on the
    next boundary (streak resets) and stays at warning — it must NOT escalate to
    error-level."""
    members = [
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ]
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    # Only the FIRST progress write fails; the rest succeed → streak never ≥ 3.
    fake = _FailFirstNProgress(members=[dict(m) for m in members], fail_n=1)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.job_worker"):
        with _apply(_deribit_patches(
            fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
        )):
            result = await run_stitch_composite_job(dict(_PROG_JOB))

    assert result.outcome == DispatchOutcome.DONE
    jw_records = [
        r for r in caplog.records if r.name == "quantalyze.analytics.job_worker"
    ]
    warnings = [r for r in jw_records if r.levelno == logging.WARNING]
    errors = [r for r in jw_records if r.levelno == logging.ERROR]
    # The single blip logged a warning …
    assert warnings, "expected a warning for the single transient failure"
    # … and did NOT escalate to error.
    assert not errors, "a single transient blip must not escalate to error-level"


class _FenceFalseProgress(_FakeSupabase):
    """A fake whose set_compute_job_progress RETURNS false (a fenced NO-OP: this
    run lost its claim token — a watchdog reclaim + re-claim rotated/NULLed the
    token) on EVERY call, and NEVER raises. Models mid-stitch preemption. All
    other RPCs succeed (data=None) exactly like the base fake."""

    def rpc(self, name: str, args: dict[str, Any]) -> SimpleNamespace:
        self.rpc_calls.append((name, args))
        if name == "set_compute_job_progress":
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=False))
        return SimpleNamespace(execute=lambda: SimpleNamespace(data=None))


@pytest.mark.asyncio
async def test_member_progress_fence_false_latches_off_and_logs_once(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """SF-2b claim-token drift: set_compute_job_progress RETURNS false (fenced
    no-op = this run lost its claim token). The worker must HONOUR the RPC's
    documented 'false => stop writing' contract: (1) it does NOT treat the false
    as a successful write and keep going, (2) it STOPS issuing further progress
    writes for the rest of the run (a re-claimed worker owns the heartbeat), and
    (3) it logs the preemption EXACTLY ONCE — WITHOUT escalating to the SF-2b
    outage error (false is expected preemption, not a write outage). The stitch
    stays authoritative and completes.

    RED before the fix: the returned boolean was discarded, so a fenced false
    counted as a clean write — the worker kept writing (many RPC calls) and
    never logged the preemption."""
    members = [
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ]
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    fake = _FenceFalseProgress(members=[dict(m) for m in members])
    with caplog.at_level(logging.INFO, logger="quantalyze.analytics.job_worker"):
        with _apply(_deribit_patches(
            fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
        )):
            result = await run_stitch_composite_job(dict(_PROG_JOB))

    # Fail-open + authoritative: the stitch still completed.
    assert result.outcome == DispatchOutcome.DONE
    # (2) STOPPED after the first fenced write — the latch short-circuits every
    # subsequent _write_member_progress. Without the fix the worker would keep
    # writing (>= 5 cash-pass calls, as the happy-path sequence test shows).
    prog_calls = _progress_calls(fake)
    assert len(prog_calls) == 1, (
        "a fenced false must latch OFF further progress writes; got "
        f"{len(prog_calls)} calls"
    )
    jw_records = [
        r for r in caplog.records if r.name == "quantalyze.analytics.job_worker"
    ]
    # (3) Logged the preemption EXACTLY ONCE, at info-level …
    preemption_logs = [
        r for r in jw_records
        if r.levelno == logging.INFO and "returned false" in r.getMessage()
    ]
    assert len(preemption_logs) == 1, (
        "expected exactly one info-level preemption log for the fenced false; "
        f"got {len(preemption_logs)}"
    )
    # (1) … and did NOT escalate to the SF-2b outage error (expected preemption,
    # not a write outage — the failure counter must not be driven by a false).
    errors = [r for r in jw_records if r.levelno == logging.ERROR]
    assert not errors, "a fenced false is preemption, not an outage — must not escalate"


# ── Phase 105 (collapse #1): BOTH composite bases route through the shared derive ─
# The composite mark_to_market basis derives via the ONE shared
# services.basis_series.derive_basis_series (Plan 103-01), and as of Plan 105-05 the
# composite CASH basis routes through the SAME helper too — the bespoke composite
# closure is GONE (grep gate). These tests pin the MTM wiring, the persist/heal
# matrix, scalar parity across the two bases, and the inter-member gap mask.


@pytest.mark.asyncio
async def test_composite_mtm_routes_through_shared_derive_and_persists() -> None:
    """WIRING: an MTM-admitted composite derives its mark_to_market scalars via
    derive_basis_series (the MTM call — cash also routes through the helper now, so we
    isolate the MTM call by its position, the second) with the
    stitched MTM series, benchmark_rets=None, and the composite conventions
    (√365 blend / simple / active) — and persists the SAME BasisSeriesResult via
    persist_basis_series(basis='mark_to_market'). Neuter (revert MTM to a bespoke
    compute) leaves the MTM derive uncalled → reddens."""
    import services.basis_series as _bs

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    build_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )))
    _real_derive = _bs.derive_basis_series
    _captured: dict[str, Any] = {}

    def _derive_spy(*a: Any, **k: Any) -> Any:
        r = _real_derive(*a, **k)
        _captured["result"] = r
        return r

    derive_spy = MagicMock(side_effect=_derive_spy)
    persist_spy = MagicMock()
    patches = _deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=False,  # gate OPEN
    )
    with _apply(patches), \
            patch("services.deribit_ingest.build_deribit_native_ledger", new=build_spy), \
            patch("services.basis_series.derive_basis_series", new=derive_spy), \
            patch("services.basis_series.persist_basis_series", new=persist_spy):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    # Collapse #1: cash ALSO routes through derive_basis_series now, so the helper is
    # called TWICE (cash then MTM).
    assert len(derive_spy.call_args_list) == 2, "MTM derive must be called exactly once"
    _args, _kw = derive_spy.call_args_list[1]
    assert isinstance(_args[0], pd.Series), "derive must receive the stitched MTM series"
    assert _args[1] is None, "benchmark_rets is None in this offline harness"
    assert _kw["periods_per_year"] == 365, "crypto/Deribit composite blends on √365"
    assert _kw["cumulative_method"] == "simple"
    assert _kw["day_basis"] == "active"
    # Isolate the mark_to_market persist among the (cash + MTM) series persists.
    mtm_persists = [
        c for c in persist_spy.call_args_list
        if c.kwargs.get("basis") == "mark_to_market"
    ]
    assert len(mtm_persists) == 1
    _pkw = mtm_persists[0].kwargs
    assert _pkw["result"] is _captured["result"], (
        "persist must receive the EXACT BasisSeriesResult derive produced — never a "
        "separately-computed object (that bypasses the anti-divergence guard)"
    )


@pytest.mark.asyncio
async def test_composite_mtm_scalar_parity_matches_cash_over_identical_inputs() -> None:
    """SCALAR PARITY: over IDENTICAL NaN-free members for both passes, the MTM scalars
    (stitch → derive_basis_series) equal the cash scalars byte-for-byte (cash → the
    SAME shared derive_basis_series). Proves both bases resolve to one compute for the
    common (clean-book) case."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    build_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )))
    patches = _deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=False,
    )
    with _apply(patches), \
            patch("services.deribit_ingest.build_deribit_native_ledger", new=build_spy):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    by_basis = _by_basis(fake)
    assert by_basis is not None and set(by_basis) == {"cash_settlement", "mark_to_market"}
    assert by_basis["mark_to_market"] == by_basis["cash_settlement"], (
        "over identical clean inputs the shared-helper MTM scalars must match the "
        "untouched cash compute byte-for-byte"
    )


@pytest.mark.asyncio
async def test_composite_mtm_inter_member_gap_span() -> None:
    """INTER-MEMBER GAP (probe): a two-member composite with a window HOLE persists
    an MTM series whose gap_spans cover EXACTLY the hole. Members span
    Jan-01..Jan-02 and Jan-10..Jan-11 → the absent interior Jan-03..Jan-09 is one
    gap_span. The composite interior mask exists by construction (103-PROBE-OQ1)."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-01-05"),
        _member(2, "2024-01-10", None),
    ])
    m1 = _returns([("2024-01-01", 0.02), ("2024-01-02", 0.01)])
    m2 = _returns([("2024-01-10", 0.03), ("2024-01-11", -0.01)])
    build_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )))
    persist_spy = MagicMock()
    patches = _deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=False,
    )
    with _apply(patches), \
            patch("services.deribit_ingest.build_deribit_native_ledger", new=build_spy), \
            patch("services.basis_series.persist_basis_series", new=persist_spy):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    # Isolate the mark_to_market persist among the (cash + MTM) series persists.
    mtm_persists = [
        c for c in persist_spy.call_args_list
        if c.kwargs.get("basis") == "mark_to_market"
    ]
    assert len(mtm_persists) == 1
    _result = mtm_persists[0].kwargs["result"]
    assert _result is not None, "an admitted composite must persist the MTM series row"
    assert _result.gap_spans == [{"start": "2024-01-03", "end": "2024-01-09"}], (
        f"inter-member hole must be one gap_span Jan-03..Jan-09; got {_result.gap_spans}"
    )


@pytest.mark.asyncio
async def test_composite_mtm_gated_heals_series_row() -> None:
    """HEAL (gated): an option-active composite gates MTM off (mtm_ok False) — the
    persist phase still calls persist_basis_series(result=None) to DELETE any stale
    mtm_daily_returns row from a prior admitted derive. Neuter (gate the persist
    behind mtm_ok) → the heal is skipped → reddens."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    persist_spy = MagicMock()
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )), patch("services.basis_series.persist_basis_series", new=persist_spy):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
    # Isolate the mark_to_market persist (cash also persists its series now).
    mtm_persists = [
        c for c in persist_spy.call_args_list
        if c.kwargs.get("basis") == "mark_to_market"
    ]
    assert len(mtm_persists) == 1
    assert mtm_persists[0].kwargs["result"] is None, (
        "a gated composite must HEAL the stale MTM series row (result=None)"
    )


@pytest.mark.asyncio
async def test_composite_mtm_helper_valueerror_permanent() -> None:
    """EXCEPTION PARITY: a ValueError from the shared helper still hits the EXISTING
    MTM ValueError arm → permanent _stamp_failed (unchanged stamp/DispatchResult). The
    cash derive (the first call) succeeds; ONLY the MTM derive raises,
    isolating the MTM arm now that cash also routes through the helper. Neuter (drop
    the MTM except ValueError arm) → the ValueError escapes → reddens."""
    import services.basis_series as _bs

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    build_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )))
    _real_derive = _bs.derive_basis_series

    _calls: list[int] = []

    def _derive_side(*a: Any, **k: Any) -> Any:
        # Only the MTM call (the second; cash is the first) raises.
        _calls.append(1)
        if len(_calls) == 2:
            raise ValueError("interior chain-break")
        return _real_derive(*a, **k)

    patches = _deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=False,
    )
    with _apply(patches), \
            patch("services.deribit_ingest.build_deribit_native_ledger", new=build_spy), \
            patch(
                "services.basis_series.derive_basis_series",
                new=MagicMock(side_effect=_derive_side),
            ):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    assert any(
        isinstance(p, dict) and p.get("computation_status") == "failed"
        for _t, p, _c in fake.upserts
    ), "an MTM helper ValueError must stamp a terminal failed row"


@pytest.mark.asyncio
async def test_composite_mtm_overlap_error_permanent() -> None:
    """EXCEPTION PARITY: a CompositeOverlapError from the MTM stitch_clipped_series
    still hits the EXISTING CompositeOverlapError arm → permanent _stamp_failed. As of
    collapse #1 the cash derive no longer re-stitches (it reuses `stitched_cash`), so
    cash consumes exactly ONE stitch call and the MTM stitch is the 2nd; raise there.
    Neuter (drop the except arm) → reddens."""
    from services.stitch_composite import (
        CompositeOverlapError,
        stitch_clipped_series as _real_stitch,
    )

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    build_spy = AsyncMock(return_value=(_stub_ledger(), CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )))
    _n = {"i": 0}

    def _stitch_side(clipped: Any) -> Any:
        _n["i"] += 1
        if _n["i"] >= 2:  # the MTM stitch (cash consumed only call 1)
            raise CompositeOverlapError("MTM post-clip day collision")
        return _real_stitch(clipped)

    patches = _deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {}), (m1, {}), (m2, {})],
        has_option_activity=False,
    )
    with _apply(patches), \
            patch("services.deribit_ingest.build_deribit_native_ledger", new=build_spy), \
            patch("services.stitch_composite.stitch_clipped_series",
                  new=MagicMock(side_effect=_stitch_side)):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    assert any(
        isinstance(p, dict) and p.get("computation_status") == "failed"
        for _t, p, _c in fake.upserts
    ), "an MTM post-clip day collision must stamp a terminal failed row"


# ── MT5-12 (Phase 142.2 plan 05): producer 2's verdict of record ─────────────
# `run_stitch_composite_job` is the SECOND `csv_daily_returns` producer. The
# publish gate is moving off the `!apiKeyId` term and onto a positive
# `series_completeness` allow-list, and a composite carries `api_key_id = NULL`
# with zero fills. If the stitch does not stamp a verdict, every composite reads
# NULL → falls to the trade branch → INSUFFICIENT_TRADES → NO COMPOSITE CAN EVER
# BE APPROVED AGAIN. (The admin approve path DOES gate composites — see
# `strategy-review/route.test.ts:1073`, "Composites (apiKeyId null) source
# history"; only SyncPreviewStep skips them.)
#
# Two things are pinned below and neither is redundant:
#   1. the LITERAL on the headline payload — the regression that would ship an
#      un-approvable composite class;
#   2. its ABSENCE from that payload's data_quality_flags — because
#      analytics_runner.py:1439 rebuilds data_quality_flags wholesale, and
#      guard-key membership auto-promotes computation_status to
#      `complete_with_warnings`, which the gate PASSES. Carrying the verdict
#      inside that dict would be a fail-open (D-16), not merely a wrong home.


def _sa_upserts(fake: _FakeSupabase) -> list[dict[str, Any]]:
    """Every strategy_analytics upsert payload of the run, in order."""
    return [
        payload
        for table, payload, _ in fake.upserts
        if table == "strategy_analytics" and isinstance(payload, dict)
    ]


@pytest.mark.asyncio
async def test_composite_headline_stamps_composite_stitched_verdict() -> None:
    """The stitch headline write carries series_completeness == 'composite_stitched'
    as a TOP-LEVEL column, and no later write in the same job clears it.

    Neuter: drop the key from `headline_payload` → assertion 1 reddens. Move it
    into `merged_flags` instead → assertions 1 AND 2 redden together."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None

    # 1 — the literal, hand-typed here (nothing imports SERIES_COMPLETENESS_VALUES:
    # what a producer may EMIT and what the gate may TRUST are different questions).
    assert headline["series_completeness"] == "composite_stitched", (
        "without this stamp every composite reads NULL at the gate → trade branch "
        "→ INSUFFICIENT_TRADES → permanently un-approvable"
    )

    # 2 — and NOT inside data_quality_flags, the wholesale-rebuilt / auto-promoting
    # channel. This is the fail-open guard, not a style preference.
    assert "series_completeness" not in headline["data_quality_flags"], (
        "the verdict must be a SIBLING of data_quality_flags — that dict is "
        "rebuilt wholesale by analytics_runner and its guard keys auto-promote "
        "computation_status to complete_with_warnings, which the gate PASSES"
    )

    # 3 — no LATER strategy_analytics write in the same job clears or overwrites it.
    # `headline_payload.update(cash_metrics_json)` spreads metric scalars, and the
    # by-basis object rides the same single upsert; a future second write that
    # omitted the column would preserve it (A1) but one that set it to NULL would
    # not. Scan every payload, not just the headline.
    payloads = _sa_upserts(fake)
    headline_idx = payloads.index(headline)
    for later in payloads[headline_idx + 1:]:
        assert later.get("series_completeness", "composite_stitched") == (
            "composite_stitched"
        ), f"a later write clobbered the composite verdict: {later!r}"


@pytest.mark.asyncio
async def test_composite_failure_stamp_omits_the_verdict_column() -> None:
    """The terminal 'failed' arm must NOT write series_completeness.

    Omission is deliberate and load-bearing: a PostgREST upsert projects only the
    payload's keys, so a previously-stamped verdict SURVIVES a failed re-stitch
    (A1, executed against TEST in plan 142.2-04). Writing NULL here would erase a
    healthy composite's verdict on any transient failure; writing
    'composite_stitched' would certify a stitch that never completed. Neither —
    `computation_status='failed'` already blocks the gate."""
    fake = _FakeSupabase(members=[_member(1, "2024-01-01", None)])
    m1 = _returns([("2024-01-01", 0.05)])  # exactly ONE present day → degenerate
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.FAILED
    failed_stamps = [
        p for p in _sa_upserts(fake) if p.get("computation_status") == "failed"
    ]
    assert failed_stamps, "the degenerate composite must stamp a terminal failed row"
    for stamp in failed_stamps:
        assert "series_completeness" not in stamp, (
            "the failure stamp must omit the column so a prior verdict survives "
            f"by omission (A1); got {stamp!r}"
        )


@pytest.mark.asyncio
async def test_headline_payload_stamps_computed_at_with_db_clock_literal() -> None:
    """Phase 166.5 (D-01, D-02, R-01) - the composite success write names
    ``computed_at`` with the literal ``"now"``; no other write of the job does.

    WHY the key must be present: once the status bridge stops stamping the date
    (plan 02), a composite recompute that omits it leaves ``computed_at`` at the
    last compute, so the freshness chip, factsheet cache key and PDF ETag would
    treat a finished recompute as stale.

    WHY ``"now"`` and nothing else: Postgres reads that special timestamptz input
    as the transaction start on the DATABASE clock (D-02). A Python datetime or
    isoformat string is the Python clock D-02 forbids.

    WHY no failure/error-only/pre-stamp write may carry it: those are not a
    finished compute. A stamp there would present a failure as fresh, and
    166.3.1's hold trigger would silently discard it while the row is
    ``failed`` or ``computing``.

    Neuter: drop the key from ``headline_payload`` -> the success half reddens;
    add it to any failure writer -> the exclusivity half reddens."""
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.DONE
    payloads = _sa_upserts(fake)
    finishes = [
        p for p in payloads
        if p.get("computation_status") in ("complete", "complete_with_warnings")
    ]
    assert len(finishes) == 1, (
        f"expected exactly one terminal-success strategy_analytics write, got {len(finishes)}"
    )
    assert finishes[0].get("computed_at") == "now", (
        "the composite success write must carry computed_at == 'now' (the database "
        f"clock, D-02); got {finishes[0].get('computed_at', '<missing>')!r}"
    )
    stamped = [p for p in payloads if p is not finishes[0] and "computed_at" in p]
    assert not stamped, (
        "only the terminal-success write may name computed_at (D-01); "
        f"these did too: {[p.get('computation_status') for p in stamped]}"
    )

    # The failure run: a degenerate one-day composite stamps a terminal failed row.
    # Nothing in it may name the column (a failure leaves the date at the last good
    # compute, D-04).
    failed_fake = _FakeSupabase(members=[_member(1, "2024-01-01", None)])
    f1 = _returns([("2024-01-01", 0.05)])
    with _apply(_deribit_patches(
        failed_fake, combine_returns=[(f1, {})], has_option_activity=True,
    )):
        failed = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert failed.outcome == DispatchOutcome.FAILED
    failed_payloads = _sa_upserts(failed_fake)
    assert any(p.get("computation_status") == "failed" for p in failed_payloads), (
        "the degenerate composite must stamp a failed row, else the exclusivity half is vacuous"
    )
    assert not [p for p in failed_payloads if "computed_at" in p], (
        "a failed composite run must not name computed_at on any write (D-04)"
    )


# ── 142.2 code review FIX 2 — COMPOSITE LAUNDERING ──────────────────────────
#
# The stamp above was a BARE LITERAL: it never consulted `member_metas`, even
# though that list is already in hand at the site (the guard-flag union loop
# reads it twenty lines earlier). A member whose combiner MEASURED a hole was
# therefore laundered into a composite verdict the publish gate TRUSTS.
#
# The two tests below are a matched pair and neither is sufficient alone. They
# pin the two halves of a fix that is easy to get wrong in OPPOSITE directions:
#
#   · propagate too little (the pre-fix bare literal)  → laundering, test A reds;
#   · propagate too much  (any non-trusted member verdict) → essentially every
#     ccxt composite becomes permanently un-approvable, test B reds.
#
# THE ECONOMIC INVARIANT, stated so these are not just string comparisons:
# a composite's daily series is the arithmetic stitch of its members' series.
# A day missing from a member is a day missing from the composite. So a MEASURED
# hole must survive the stitch. But `fill_derived_unproven` is not a measurement
# of a hole — `combine_realized_and_funding` stamps it for every ccxt venue
# unconditionally — so it says nothing about THIS composite and must not refuse
# it. Composites have zero trades by construction, so the daily branch is their
# only route to publication; a refusal there is terminal, not a detour.

# HAND-TYPED, and deliberately NOT imported from `strategyGate.ts` or from
# `SERIES_COMPLETENESS_VALUES`. This is the TypeScript gate's admissibility
# subset — what the publish gate will TRUST — restated here as an independent
# oracle. Importing it (if that were even possible across the language boundary)
# would make these assertions follow the policy instead of pinning it.
_VERDICTS_THE_PUBLISH_GATE_TRUSTS = frozenset(
    {"ledger_complete", "user_supplied", "composite_stitched"}
)


@pytest.mark.asyncio
async def test_a_known_gapped_member_is_not_laundered_into_a_trusted_composite() -> None:
    """A member carrying `sampled_gapped` must NOT yield a composite verdict the
    publish gate trusts.

    `sampled_gapped` has exactly one producer — `combine_sfox_balance_history`
    when `nav_gap_days > 0` — and it is a POSITIVE finding: interior holes were
    measured in a sampled NAV series. Stitching cannot fill them.

    Neuter (fails without the fix): restore the bare literal
    `"series_completeness": "composite_stitched"` in `headline_payload` and this
    reds with 'composite_stitched is in the set the gate trusts'.
    """
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    # Member 2 is the one with the measured hole. Member 1 is clean, so this also
    # pins that ONE bad member is enough — an `all(...)` implementation passes
    # the both-gapped case and fails here.
    with _apply(_deribit_patches(
        fake,
        combine_returns=[
            (m1, {"series_completeness": "ledger_complete"}),
            (m2, {"series_completeness": "sampled_gapped"}),
        ],
        has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None

    verdict = headline["series_completeness"]
    assert verdict not in _VERDICTS_THE_PUBLISH_GATE_TRUSTS, (
        f"the composite was stamped {verdict!r}, which the publish gate TRUSTS, "
        "even though member seq=2 carried a MEASURED coverage hole "
        "(sampled_gapped). The stitch is arithmetic: a day missing from a "
        "member is missing from the composite. Stamping a trusted verdict here "
        "publishes a track record with known holes as verified."
    )
    # …and the verdict it DOES carry names the inherited fact, rather than being
    # some third value that happens to fall outside the trusted set.
    assert verdict == "sampled_gapped", (
        f"expected the known gap to be inherited verbatim, got {verdict!r}"
    )


@pytest.mark.asyncio
async def test_unproven_ccxt_members_do_not_refuse_the_composite() -> None:
    """The anti-over-refusal half. `fill_derived_unproven` members must leave the
    composite verdict at `composite_stitched`.

    ⛔ THIS IS THE TEST THAT STOPS THE OBVIOUS FIX. "Propagate any member verdict
    the gate does not trust" looks strictly safer and is a serious regression:
    `combine_realized_and_funding` stamps `fill_derived_unproven` for binance,
    bybit and okx ALWAYS and unconditionally, so that rule refuses essentially
    every ccxt composite. Single-key ccxt strategies are unaffected by the
    verdict because they have fills in `trades` and never reach the daily branch;
    a composite has zero trades by construction and has nowhere else to go.

    Behaviour-preserving by design: this case stamped `composite_stitched` before
    FIX 2 and must still.
    """
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake,
        combine_returns=[
            (m1, {"series_completeness": "fill_derived_unproven"}),
            (m2, {"series_completeness": "fill_derived_unproven"}),
        ],
        has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["series_completeness"] == "composite_stitched", (
        "an all-ccxt composite was refused a trusted verdict. "
        "fill_derived_unproven is the NORMAL, unconditional stamp for every ccxt "
        "venue — not a finding about this account — and propagating it makes "
        "ccxt composites permanently un-approvable, since a composite has zero "
        "trades and the daily branch is its only route to publish."
    )


@pytest.mark.asyncio
async def test_the_composite_verdict_is_derived_not_hand_written() -> None:
    """An UNSTAMPED member set still yields `composite_stitched`.

    Pins the derivation's default arm and keeps the pre-142.2 fixtures honest:
    every other test in this file passes `{}` metas, so if the derivation ever
    started refusing an unstamped member, the failure would surface here by name
    rather than as a diffuse collapse across the suite.
    """
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    m2 = _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {}), (m2, {})], has_option_activity=True,
    )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["series_completeness"] == "composite_stitched"


# ===========================================================================
# Phase 252 (gap G252-MTM-PROMOTION) — the composite HEADLINE basis is chosen per row.
#
# Founder ruling 2026-11-25 (252-CONTEXT.md): "Then measure market-price valuation and
# switch the headline to it only if it actually works for these keys." An option-active
# composite whose smoothed build computes (P2), carries no retention-bucketed option day
# (P3) and has no interior chain break (P4) stores the SMOOTHED result as its headline,
# names the basis in data_quality_flags.headline_basis and drops the wave-1 withhold
# (mtm_gated_reason). Any miss keeps today's cash headline plus the named withhold.
# Every case below runs with SMOOTHED_MTM_ENABLED UNSET (the module's opt-in is
# overridden inside the runner), because the PROD Railway variable is unset.
# ===========================================================================
_G252_LOG = "quantalyze.analytics.job_worker"
_G252_OPT_REPORT = CompletenessReport(
    total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
    has_option_activity=True,
)
_LAST_ATTEMPT = {"attempts": 3, "max_attempts": 3}
_G252_STRATEGY_ROW = {"id": _STRATEGY_ID, "asset_class": "crypto"}


def _g252_members() -> list[dict[str, Any]]:
    return [_member(1, "2024-01-01", "2024-02-01"), _member(2, "2024-02-01", None)]


# CASH members and SMOOTHED members DIFFER, so a cash/smoothed mix-up is visible.
def _g252_cash() -> tuple[pd.Series, pd.Series]:
    return (
        _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05), ("2024-01-03", -0.02)]),
        _returns([("2024-02-01", -0.04), ("2024-02-02", -0.06), ("2024-02-03", 0.03)]),
    )


def _g252_smoothed() -> tuple[pd.Series, pd.Series]:
    return (
        _returns([("2024-01-01", 0.07), ("2024-01-02", -0.01), ("2024-01-03", 0.04)]),
        _returns([("2024-02-01", 0.02), ("2024-02-02", -0.03), ("2024-02-03", 0.05)]),
    )


class _G252Builds(NamedTuple):
    """The two ledger-builder spies of one ``_g252_run``: ``native`` is the cash pass's crawl,
    ``options`` is the smoothed pass's rebuild from that crawl (Plan 252-11)."""

    native: AsyncMock
    options: AsyncMock


async def _g252_run(
    monkeypatch: pytest.MonkeyPatch,
    *,
    cash: tuple[pd.Series, pd.Series] | None = None,
    smoothed: tuple[pd.Series, pd.Series] | None = None,
    flag: str | None = None,
    existing_flags: dict[str, Any] | None = None,
    build_side_effect: Any = None,
    has_option_activity: bool = True,
    combine_seq: list[tuple[pd.Series, dict[str, Any]]] | None = None,
    extra_patches: list[Any] | None = None,
    strategy_row: dict[str, Any] | None = None,
    job_extra: dict[str, Any] | None = None,
) -> tuple[_FakeSupabase, Any, _G252Builds]:
    """Drive run_stitch_composite_job over two Deribit members. Combine yields the cash
    pair then the smoothed pair in call order (cash pass, then smoothed pass; MTM is
    gated off for an options composite). ``flag`` None leaves SMOOTHED_MTM_ENABLED UNSET
    (overriding the module opt-in), a string sets it.

    Plan 252-11: the smoothed pass builds each member from the cash pass's retained crawl,
    so ``build_side_effect`` (an injector or a default ``(ledger, report)``) drives BOTH the
    native builder (cash pass) and the options builder (smoothed pass) through separate
    spies. The third return value is a ``_G252Builds`` (``.native``, ``.options``)."""
    if flag is None:
        monkeypatch.delenv("SMOOTHED_MTM_ENABLED", raising=False)
    else:
        monkeypatch.setenv("SMOOTHED_MTM_ENABLED", flag)
    c1, c2 = cash or _g252_cash()
    s1, s2 = smoothed or _g252_smoothed()
    seq = combine_seq if combine_seq is not None else [
        (c1, {}), (c2, {}), (s1, {}), (s2, {}),
    ]
    _i = {"n": 0}

    def _combine(*_a: Any, **_k: Any) -> tuple[pd.Series, dict[str, Any]]:
        out = seq[_i["n"]]
        _i["n"] += 1
        return out

    fake = _FakeSupabase(
        members=_g252_members(),
        existing_flags=existing_flags,
        strategy_row=strategy_row if strategy_row is not None else dict(_G252_STRATEGY_ROW),
    )
    def _spy() -> AsyncMock:
        return (
            AsyncMock(side_effect=build_side_effect)
            if build_side_effect is not None
            else AsyncMock(return_value=(_stub_ledger(), CompletenessReport(
                total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
                has_option_activity=has_option_activity,
            )))
        )

    builds = _G252Builds(native=_spy(), options=_spy())
    patches = _deribit_patches(
        fake, combine_returns=[], has_option_activity=has_option_activity,
    )
    with _apply(patches), patch(
        "services.broker_dailies.combine_native_ledger",
        new=MagicMock(side_effect=_combine),
    ), _dual_patches(builds.native, builds.options), _apply(list(extra_patches or [])):
        result = await run_stitch_composite_job(
            {"strategy_id": _STRATEGY_ID, **(job_extra or {})}
        )
    return fake, result, builds


def _g252_series_rpc(fake: _FakeSupabase) -> dict[str, dict[str, Any]]:
    """Every per-basis series row the run upserted, by kind (last write wins)."""
    out: dict[str, dict[str, Any]] = {}
    for name, args in fake.rpc_calls:
        if name == "upsert_strategy_analytics_series_batch":
            for kind, payload in args["p_kinds"].items():
                out[kind] = payload
    return out


def _g252_sibling_kinds(fake: _FakeSupabase) -> Any:
    """The sibling-series batch (rolling metrics, drawdown curve): the one batch RPC
    that is not a single per-basis series row."""
    from services.basis_series import (
        KIND_CASH_SETTLEMENT, KIND_MTM_DAILY_RETURNS, KIND_SMOOTHED_MTM,
    )

    basis_kinds = {KIND_CASH_SETTLEMENT, KIND_MTM_DAILY_RETURNS, KIND_SMOOTHED_MTM}
    for name, args in fake.rpc_calls:
        if name == "upsert_strategy_analytics_series_batch" and not (
            set(args["p_kinds"]) <= basis_kinds
        ):
            return args["p_kinds"]
    return None


# The stored columns a chart is drawn from (founder 2026-12-30: market values, never the cash wallet).
_CHART_KEYS = frozenset({
    "returns_series", "drawdown_series", "sparkline_returns", "sparkline_drawdown",
    "monthly_returns", "rolling_metrics", "return_quantiles",
})


def _g252_equal_on_keys(headline: dict[str, Any], basis_obj: dict[str, Any]) -> bool:
    return all(headline.get(k) == v for k, v in basis_obj.items() if k not in _CHART_KEYS)


def _g252_assert_exactly_one_marker(fake: _FakeSupabase) -> str:
    """The exactly-one invariant on an option-active row. Returns which basis the
    headline is ("smoothed_mtm" or "cash_settlement")."""
    headline = _headline_row(fake)
    assert headline is not None
    by_basis = headline["metrics_json_by_basis"]
    dq = headline["data_quality_flags"]
    reason = dq.get("mtm_gated_reason") == MTM_REASON_OPTIONS
    promoted = dq.get("headline_basis") == "smoothed_mtm"
    assert reason != promoted, (
        "exactly one of the withhold reason and the promoted marker must be present "
        f"(reason={reason}, promoted={promoted})"
    )
    cash_eq = _g252_equal_on_keys(headline, by_basis["cash_settlement"])
    if promoted:
        assert _g252_equal_on_keys(headline, by_basis["smoothed_mtm"]), (
            "a promoted marker must sit over the smoothed figures"
        )
        return "smoothed_mtm"
    assert cash_eq, "an unpromoted row's top-level figures must be the cash by-basis object"
    sm = by_basis.get("smoothed_mtm")
    if sm is not None and sm != by_basis["cash_settlement"]:
        assert not _g252_equal_on_keys(headline, sm), (
            "no marker may sit over smoothed figures (a smoothed headline with no marker)"
        )
    return "cash_settlement"


@pytest.mark.asyncio
async def test_g252_promoted_options_composite_stores_smoothed_headline_with_flag_unset(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """G252-MTM-PROMOTION, the point of the plan. With SMOOTHED_MTM_ENABLED UNSET (the
    PROD state), an option-active composite whose smoothed build computes stores the
    smoothed result as its HEADLINE: top-level scalars equal the smoothed by-basis object
    key for key, headline_basis names it, and the wave-1 withhold is gone. The cash
    series and cash by-basis object stay for the toggle. If this goes red the founder's
    ruled switch never happens on PROD (the flag is off there), or a cash-wallet figure
    ships labelled as the smoothed headline."""
    fake, result, builds = await _g252_run(monkeypatch)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert any(
        c.kwargs.get("pnl_basis") == "smoothed_mtm" for c in builds.options.await_args_list
    ), "a smoothed_mtm ledger build must be issued with the flag unset"
    headline = _headline_row(fake)
    assert headline is not None
    by_basis = headline["metrics_json_by_basis"]
    assert set(by_basis) == {"cash_settlement", "smoothed_mtm"}
    smoothed_obj, cash_obj = by_basis["smoothed_mtm"], by_basis["cash_settlement"]
    for key, value in smoothed_obj.items():
        assert headline[key] == value, f"top-level {key} must be the smoothed figure"
    assert any(smoothed_obj[k] != cash_obj[k] for k in smoothed_obj if k in cash_obj), (
        "anti-vacuity: the smoothed and cash objects must differ in this fixture"
    )
    dq = headline["data_quality_flags"]
    assert dq["headline_basis"] == "smoothed_mtm"
    assert "mtm_gated_reason" not in dq
    # csv_daily_returns stays the stitched CASH series (a cash-basis contract).
    c1, c2 = _g252_cash()
    expected_csv = {
        ts.date().isoformat(): float(v) for s in (c1, c2) for ts, v in s.items()
    }
    written = {
        r["date"]: r["daily_return"]
        for table, payload, _ in fake.upserts
        if table == "csv_daily_returns" and isinstance(payload, list)
        for r in payload
    }
    assert written == pytest.approx(expected_csv)
    assert _g252_assert_exactly_one_marker(fake) == "smoothed_mtm"
    # Siblings stay cash: identical to an unpromoted run over the same cash input.
    ref_fake, _, _ = await _g252_run(
        monkeypatch, job_extra=_LAST_ATTEMPT,
        extra_patches=[patch.object(_jw, "_MTM_SECOND_PASS_MIN_SECONDS", 1e9)],
    )
    assert _g252_sibling_kinds(fake) == _g252_sibling_kinds(ref_fake)
    assert _g252_sibling_kinds(fake) is not None


@pytest.mark.asyncio
async def test_g252_promoted_and_cash_metrics_share_one_key_set(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The wholesale spread must leave no cash column behind. If the smoothed object
    carried a key the cash object lacks (or the reverse), a promoted row would keep a
    stale cash value under that key, or drop one a reader expects."""
    fake, result, _ = await _g252_run(monkeypatch)
    assert result.outcome == DispatchOutcome.DONE
    by_basis = _by_basis(fake)
    assert by_basis is not None
    assert set(by_basis["smoothed_mtm"]) == set(by_basis["cash_settlement"])


@pytest.mark.asyncio
async def test_g252_promoted_row_carries_smoothed_top_level_series_and_pops_cash_marks_notes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The 2026-11-26 reading: the top-level series in the metrics_json spread follow
    the promoted headline, so every chart drawn from them matches the promoted figures,
    while the cash by-basis object keeps the cash curve. The stored-marks notes describe
    the CASH basis only and are popped on a promoted row. If this goes red a chart
    shows the cash curve under smoothed figures, or a note about marks applied to a
    basis the headline is not on survives."""
    fake, _, _ = await _g252_run(
        monkeypatch,
        existing_flags={
            "marks_since": "2024-01-01",
            "mark_gap_days": ["2024-01-02"],
            "marks_trailing_since": "2024-02-02",
        },
    )
    headline = _headline_row(fake)
    assert headline is not None
    by_basis = headline["metrics_json_by_basis"]
    series_keys = [
        k for k in ("returns_series", "drawdown_series", "monthly_returns",
                    "sparkline_returns", "sparkline_drawdown")
        if k in by_basis["smoothed_mtm"]
    ]
    assert series_keys, "the fixture must carry at least one top-level series key"
    for key in series_keys:
        assert headline[key] == by_basis["smoothed_mtm"][key]
    assert any(
        by_basis["smoothed_mtm"][k] != by_basis["cash_settlement"][k] for k in series_keys
    ), "anti-vacuity: the smoothed and cash series must differ"
    dq = headline["data_quality_flags"]
    for stale in ("marks_since", "mark_gap_days", "marks_trailing_since"):
        assert stale not in dq, f"{stale} describes the cash basis and must be popped"


# ── Fail-safe matrix: every path that misses P1..P4 keeps today's cash headline ──────
async def _g252_build_structural(exchange: Any, *, account_state: Any, pnl_basis: str,
                                 exclude_spot_extraction: bool, nav_twin: bool = False,
                     retain_raw_rows: bool = False, report: Any = None) -> Any:
    if pnl_basis == "smoothed_mtm":
        raise LedgerValuationError("no smoothed mark at book-channel boundary")
    return (_stub_ledger(), _G252_OPT_REPORT)


async def _g252_build_slow(exchange: Any, *, account_state: Any, pnl_basis: str,
                           exclude_spot_extraction: bool, nav_twin: bool = False,
                     retain_raw_rows: bool = False, report: Any = None) -> Any:
    if pnl_basis == "smoothed_mtm":
        await _overrun_the_smoothed_bound()
    return (_stub_ledger(), _G252_OPT_REPORT)


async def _g252_build_retention(exchange: Any, *, account_state: Any, pnl_basis: str,
                                exclude_spot_extraction: bool, nav_twin: bool = False,
                     retain_raw_rows: bool = False, report: Any = None) -> Any:
    if pnl_basis == "smoothed_mtm":
        return (_stub_ledger(), CompletenessReport(
            total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
            has_option_activity=True,
            pre_mark_retention_option_days=[("BTC", "2022-01-03")],
        ))
    return (_stub_ledger(), _G252_OPT_REPORT)


def _g252_path(path: str) -> tuple[dict[str, Any], str]:
    """The run kwargs and the expected not-promoted cause for one non-promoting path."""
    nan = float("nan")
    cause = "smoothed_basis_not_computed"
    if path == "budget_refusal":
        return {"job_extra": _LAST_ATTEMPT, "extra_patches": [
            patch.object(_jw, "_MTM_SECOND_PASS_MIN_SECONDS", 1e9)]}, cause
    if path == "bounded_timeout":
        return {"job_extra": _LAST_ATTEMPT, "build_side_effect": _g252_build_slow}, cause
    if path == "structural_ledger_error":
        return {"build_side_effect": _g252_build_structural}, cause
    if path == "degenerate_length":
        s1 = _returns([("2024-01-01", 0.10)])
        s2 = pd.Series([nan], index=pd.DatetimeIndex(["2024-02-01"]).as_unit("us"),
                       dtype="float64")
        return {"smoothed": (s1, s2)}, cause
    if path == "smoothed_overlap_error":
        from services.stitch_composite import (
            CompositeOverlapError, stitch_clipped_series as _real_stitch,
        )
        _n = {"i": 0}

        def _stitch_side(clipped: Any) -> Any:
            _n["i"] += 1
            if _n["i"] >= 2:
                raise CompositeOverlapError("smoothed post-clip day collision")
            return _real_stitch(clipped)

        return {"extra_patches": [patch(
            "services.stitch_composite.stitch_clipped_series",
            new=MagicMock(side_effect=_stitch_side),
        )]}, cause
    if path == "smoothed_derive_valueerror":
        import services.basis_series as _bs
        _real = _bs.derive_basis_series
        _n2 = {"i": 0}

        def _derive_side(*a: Any, **k: Any) -> Any:
            _n2["i"] += 1
            if _n2["i"] >= 2:
                raise ValueError("interior chain-break")
            return _real(*a, **k)

        return {"extra_patches": [patch(
            "services.basis_series.derive_basis_series",
            new=MagicMock(side_effect=_derive_side),
        )]}, cause
    if path == "retention_bucketed":
        return {"build_side_effect": _g252_build_retention}, "retention_bucketed_option_days"
    if path == "chain_broken":
        s1 = _returns([("2024-01-01", 0.07), ("2024-01-02", nan), ("2024-01-03", 0.04)])
        return {"smoothed": (s1, _g252_smoothed()[1])}, "smoothed_chain_broken"
    raise AssertionError(path)


_G252_MATRIX = [
    "budget_refusal", "bounded_timeout", "structural_ledger_error", "degenerate_length",
    "smoothed_overlap_error", "smoothed_derive_valueerror", "retention_bucketed",
    "chain_broken",
]


@pytest.mark.asyncio
@pytest.mark.parametrize("path", _G252_MATRIX)
async def test_g252_non_promoting_path_keeps_the_cash_headline_and_the_named_withhold(
    path: str, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    """Fail-safe direction of the ruling ("only if it actually works"): an option-active
    composite that misses any of P2..P4 is stored EXACTLY as before, top-level scalars
    equal the cash by-basis object, mtm_gated_reason is unsmoothed_options_book, no
    headline_basis, and the series-derived flags are the cash ones. If this goes red a
    cash-wallet headline ships under a smoothed marker, or a withheld row publishes."""
    kwargs, cause = _g252_path(path)
    with caplog.at_level(logging.INFO, logger=_G252_LOG):
        fake, result, _ = await _g252_run(monkeypatch, **kwargs)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    by_basis = headline["metrics_json_by_basis"]
    assert _g252_equal_on_keys(headline, by_basis["cash_settlement"])
    dq = headline["data_quality_flags"]
    assert dq.get("mtm_gated_reason") == MTM_REASON_OPTIONS
    assert "headline_basis" not in dq
    # The cash fixture has no break and a long-enough window: the series-derived flags
    # are CASH-derived, so a chain break in the SMOOTHED series must not leak into them.
    assert "headline_since" not in dq
    assert "twr_chain_broken" not in dq
    assert _g252_assert_exactly_one_marker(fake) == "cash_settlement"
    expected = (
        f"run_stitch_composite_job: smoothed headline not promoted for strategy "
        f"{_STRATEGY_ID} ({cause})"
    )
    assert [r.getMessage() for r in caplog.records if "smoothed headline" in r.getMessage()] == [
        expected
    ]
    # Siblings are the cash ones: the same cash input through the budget refusal path.
    ref, _, _ = await _g252_run(
        monkeypatch, job_extra=_LAST_ATTEMPT,
        extra_patches=[patch.object(_jw, "_MTM_SECOND_PASS_MIN_SECONDS", 1e9)],
    )
    assert _g252_sibling_kinds(fake) == _g252_sibling_kinds(ref)


@pytest.mark.asyncio
async def test_unpromoted_options_composite_stores_market_value_charts_beside_the_cash_figures(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Founder 2026-12-30: the charts use market values; the withheld headline stays cash.

    By hand, market values: 1 Jan +7%, 2 Jan no value (a guard day), 3 Jan +4%, then
    1 Feb +2%, 2 Feb -3%, 3 Feb +5%. The stored curve is 1.07, then level on 2 Jan, 1.07 x 1.04
    on 3 Jan. The cash days are +10%, +5%, -2%: 1.10, 1.155 and 1.1319. None of them may appear."""
    kwargs, _ = _g252_path("chain_broken")
    fake, result, _ = await _g252_run(monkeypatch, **kwargs)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    curve = {p["date"]: p["value"] for p in headline["returns_series"]}
    assert curve["2024-01-01"] == pytest.approx(1.07, abs=1e-4)
    assert curve["2024-01-02"] == pytest.approx(1.07, abs=1e-4)
    assert curve["2024-01-03"] == pytest.approx(1.07 * 1.04, abs=1e-4)
    assert curve["2024-02-03"] == pytest.approx(1.07 * 1.04 * 1.02 * 0.97 * 1.05, abs=1e-4)
    by_basis = headline["metrics_json_by_basis"]
    for key in _CHART_KEYS:
        assert headline[key] == by_basis["smoothed_mtm"][key], key
    assert headline["returns_series"] != by_basis["cash_settlement"]["returns_series"]
    # The figures and their reason are untouched.
    assert _g252_equal_on_keys(headline, by_basis["cash_settlement"])
    dq = headline["data_quality_flags"]
    assert dq["mtm_gated_reason"] == MTM_REASON_OPTIONS


@pytest.mark.asyncio
@pytest.mark.parametrize("path", ["budget_refusal", "bounded_timeout"])
async def test_a_slow_market_value_pass_retries_before_it_costs_the_page_its_charts(
    path: str, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The charts come from this pass only. One slow run must not erase them: before the last
    attempt nothing is written or deleted and the job runs again."""
    kwargs, _ = _g252_path(path)
    fake, result, _ = await _g252_run(
        monkeypatch, **{**kwargs, "job_extra": {"attempts": 1, "max_attempts": 3}})
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"
    assert not [u for u in fake.upserts if u[0] in ("strategy_analytics", "csv_daily_returns")]
    assert not fake.deletes


@pytest.mark.asyncio
@pytest.mark.parametrize(("listed", "first_days"), [
    # Closed inside key 1's window: the series starts the day after.
    (["BTC:2024-01-02"], ["2024-01-03", "2024-02-01"]),
    # Only the days an option trades or expires are listed. One bought on 2 Jan that expires on
    # 5 Feb was still held when key 1 ended on 1 Feb, so none of key 1's days is a market value.
    (["BTC:2024-01-02", "BTC:2024-02-05"], ["2024-02-01", "2024-02-02"]),
    # Closed before the window began: nothing to leave out.
    (["BTC:2023-12-20"], ["2024-01-01", "2024-01-02"]),
])
async def test_days_valued_at_cash_inside_the_market_series_are_left_out(
    listed: list[str], first_days: list[str], monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An option whose marks aged out is booked at cash inside the smoothed series. Up to the last
    day it was held the series is a mix of the two bases, so it starts after that day."""
    c1, c2 = _g252_cash()
    s1, s2 = _g252_smoothed()
    fake, result, _ = await _g252_run(monkeypatch, combine_seq=[
        (c1, {}), (c2, {}), (s1, {"pre_mark_retention_option_dailies": listed}), (s2, {}),
    ])
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["data_quality_flags"]["mtm_gated_reason"] == MTM_REASON_OPTIONS
    from services.basis_series import KIND_SMOOTHED_MTM

    rows = _g252_series_rpc(fake)[KIND_SMOOTHED_MTM]["rows"]
    assert [r["date"] for r in rows][:2] == first_days
    # The days that stay keep their value: +4% on 3 Jan, +2% on 1 Feb.
    kept = {r["date"]: r["return"] for r in rows}
    assert kept.get("2024-01-03", 0.04) == 0.04 and kept["2024-02-01"] == 0.02
    assert headline["returns_series"][0]["date"] == first_days[0]


@pytest.mark.asyncio
async def test_notes_about_the_drawn_series_follow_the_market_values(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The scenario leg readers sit out the listed near-empty days of the curve they blend, so the
    list must be the market series' own (2 Jan here), not the cash series' (3 Jan). The stored marks
    were applied to the cash series only, which no chart draws, so no note names them."""
    nan = float("nan")
    c1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05), ("2024-01-03", nan)])
    s1 = _returns([("2024-01-01", 0.07), ("2024-01-02", nan), ("2024-01-03", 0.04)])
    c2, s2 = _g252_cash()[1], _g252_smoothed()[1]
    marked = SimpleNamespace(
        covered_days=(), tiny_base_days=(), marks_since="2024-01-02",
        mark_gap_days=("2024-01-03",), large_flow=True,
    )
    fake, result, _ = await _g252_run(monkeypatch, combine_seq=[
        (c1, {"tiny_base_days": ["2024-01-03"]}), (c2, {}),
        (s1, {"tiny_base_days": ["2024-01-02"]}), (s2, {}),
    ], extra_patches=[patch.object(_jw, "_composite_mark_summary", return_value=marked)])
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert dq["mtm_gated_reason"] == MTM_REASON_OPTIONS
    assert dq["tiny_base_days"] == ["2024-01-02"]
    for note in ("marks_since", "mark_gap_days", "flow_timing_day_level_large"):
        assert note not in dq, note


@pytest.mark.asyncio
async def test_options_composite_without_market_values_stores_no_chart_never_the_cash_one(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    """No market-value series at all: nothing to draw, and the cash curve is not a stand-in."""
    kwargs, _ = _g252_path("structural_ledger_error")
    sentry = MagicMock()
    monkeypatch.setattr(_jw.sentry_sdk, "capture_message", sentry)
    with caplog.at_level(logging.WARNING, logger=_G252_LOG):
        fake, result, _ = await _g252_run(monkeypatch, **kwargs)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    for key in _CHART_KEYS:
        assert key in headline and headline[key] is None, key
    assert _g252_equal_on_keys(headline, headline["metrics_json_by_basis"]["cash_settlement"])
    assert any("stores no chart series" in r.getMessage() for r in caplog.records)
    # The page loses its charts, so somebody has to hear of it.
    assert [c.args[0] for c in sentry.call_args_list] == [
        "run_stitch_composite_job: an options composite stores no chart series"]


@pytest.mark.asyncio
async def test_composite_without_options_keeps_its_own_chart_columns(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Control: no options, one basis. By hand 1.10, 1.155, 1.1319 and the whole row is that object."""
    fake, result, _ = await _g252_run(monkeypatch, has_option_activity=False)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    headline = _headline_row(fake)
    assert headline is not None
    cash = headline["metrics_json_by_basis"]["cash_settlement"]
    assert all(headline[k] == v for k, v in cash.items())
    curve = {p["date"]: p["value"] for p in headline["returns_series"]}
    assert [curve[d] for d in ("2024-01-01", "2024-01-02", "2024-01-03")] == pytest.approx(
        [1.10, 1.155, 1.1319], abs=1e-4)


@pytest.mark.asyncio
async def test_g252_honest_smoothed_derive_reinstates_a_member_guard_break(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    """T-252-26: an interior member-guard NaN day in a SMOOTHED member series is
    reinstated as a chain break (NaN kept in the scalar input and surfaced as nan_dates), not
    bridged with an invented flat 0.0 day. The break is what P4 reads, so the row is NOT
    promoted (smoothed_chain_broken). If this goes red a flat day is invented and a
    chain-broken series is promoted with no 'measured since' note."""
    kwargs, cause = _g252_path("chain_broken")
    with caplog.at_level(logging.INFO, logger=_G252_LOG):
        fake, result, _ = await _g252_run(monkeypatch, **kwargs)
    assert result.outcome == DispatchOutcome.DONE
    from services.basis_series import KIND_SMOOTHED_MTM

    smoothed_row = _g252_series_rpc(fake)[KIND_SMOOTHED_MTM]
    assert smoothed_row["conventions"].get("densify") == "sparse"
    assert "2024-01-02" in smoothed_row["nan_dates"], "the guard day must be reinstated"
    headline = _headline_row(fake)
    assert headline is not None
    assert "smoothed_mtm" in headline["metrics_json_by_basis"]
    assert "headline_basis" not in headline["data_quality_flags"]
    assert any(cause in r.getMessage() for r in caplog.records)


@pytest.mark.asyncio
async def test_g252_stale_promoted_marker_heals_on_a_non_promoting_option_stitch(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A row promoted once whose next stitch does NOT promote must lose the marker and
    regain the named reason, else a stale marker over cash figures un-withholds a
    cash-wallet headline."""
    kwargs, _ = _g252_path("budget_refusal")
    fake, result, _ = await _g252_run(
        monkeypatch, existing_flags={"headline_basis": "smoothed_mtm"}, **kwargs,
    )
    assert result.outcome == DispatchOutcome.DONE
    dq = _headline_row(fake)["data_quality_flags"]  # type: ignore[index]
    assert "headline_basis" not in dq
    assert dq["mtm_gated_reason"] == MTM_REASON_OPTIONS
    assert _g252_assert_exactly_one_marker(fake) == "cash_settlement"


@pytest.mark.asyncio
async def test_g252_formerly_promoted_row_with_no_option_activity_is_an_ordinary_cash_composite(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A formerly promoted composite re-stitched with NO option activity (smoothed_ok
    False, MTM admitted) must lose the marker and carry no reason: the pop runs on every
    non-promoting stitch, not only an option-active one. If this goes red a perp-only
    composite carries a smoothed marker over cash figures forever."""
    c1, c2 = _g252_cash()
    fake, result, _ = await _g252_run(
        monkeypatch,
        has_option_activity=False,
        combine_seq=[(c1, {}), (c2, {}), (c1, {}), (c2, {})],  # cash + MTM passes
        existing_flags={"headline_basis": "smoothed_mtm"},
    )
    assert result.outcome == DispatchOutcome.DONE
    dq = _headline_row(fake)["data_quality_flags"]  # type: ignore[index]
    assert "headline_basis" not in dq
    assert "mtm_gated_reason" not in dq


@pytest.mark.asyncio
async def test_g252_withhold_reason_is_dropped_when_the_row_promotes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The mirror direction: a wave-1 row carrying the named reason loses it on the
    promoting stitch. If this goes red the row says "withheld" and "smoothed headline"
    at once and every list surface keeps hiding the figures."""
    fake, result, _ = await _g252_run(
        monkeypatch, existing_flags={"mtm_gated_reason": MTM_REASON_OPTIONS},
    )
    assert result.outcome == DispatchOutcome.DONE
    dq = _headline_row(fake)["data_quality_flags"]  # type: ignore[index]
    assert "mtm_gated_reason" not in dq
    assert dq["headline_basis"] == "smoothed_mtm"


@pytest.mark.asyncio
async def test_g252_transient_in_the_smoothed_pass_retries_the_job_and_writes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """T-252-27: with the flag unset, a 429 in the SMOOTHED pass's member crawl returns a
    transient DispatchResult (whole-job retry), never a degrade and never a promotion,
    and writes nothing to the stored strategy_analytics row or csv_daily_returns, so a
    seeded wave-1 row is byte-unchanged and still withheld. The api_keys 429 stamp that
    path makes is expected and recorded (the _stamp_429 spy). If this goes red a
    rate-limit silently promotes or sinks the published row."""
    import ccxt

    async def _build(exchange: Any, *, account_state: Any, pnl_basis: str,
                     exclude_spot_extraction: bool, nav_twin: bool = False,
                     retain_raw_rows: bool = False, report: Any = None) -> Any:
        if pnl_basis == "smoothed_mtm":
            raise ccxt.RateLimitExceeded("429 too many requests")
        return (_stub_ledger(), _G252_OPT_REPORT)

    stamp_spy = AsyncMock()
    seeded = {"csv_source": True, "composite": True, "mtm_gated_reason": MTM_REASON_OPTIONS}
    fake, result, _ = await _g252_run(
        monkeypatch,
        build_side_effect=_build,
        existing_flags=dict(seeded),
        extra_patches=[patch("services.job_worker._stamp_429", new=stamp_spy)],
    )
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"
    stamp_spy.assert_awaited()  # the expected api_keys 429 stamp
    assert not [u for u in fake.upserts if u[0] in ("strategy_analytics", "csv_daily_returns")]
    assert not [d for d in fake.deletes if d[0] == "csv_daily_returns"]
    assert fake.existing_flags == seeded


async def _g252_transient_build(exchange: Any, *, account_state: Any, pnl_basis: str,
                                exclude_spot_extraction: bool, nav_twin: bool = False,
                     retain_raw_rows: bool = False, report: Any = None) -> Any:
    """The smoothed pass ends transient as a returned DispatchResult (a ccxt 429)."""
    import ccxt

    if pnl_basis == "smoothed_mtm":
        raise ccxt.RateLimitExceeded("429 too many requests")
    return (_stub_ledger(), _G252_OPT_REPORT)


async def _g252_transient_read_build(exchange: Any, *, account_state: Any, pnl_basis: str,
                                     exclude_spot_extraction: bool,
                                     nav_twin: bool = False, retain_raw_rows: bool = False,
                                     report: Any = None) -> Any:
    """The smoothed pass raises a DeribitTransientReadError that escapes the pass."""
    if pnl_basis == "smoothed_mtm":
        raise DeribitTransientReadError("marks read transient")
    return (_stub_ledger(), _G252_OPT_REPORT)


async def _g252_network_error_build(exchange: Any, *, account_state: Any, pnl_basis: str,
                                    exclude_spot_extraction: bool,
                                    nav_twin: bool = False, retain_raw_rows: bool = False,
                                    report: Any = None) -> Any:
    """The smoothed pass raises a raw ccxt.RequestTimeout (a NetworkError that is not a
    RateLimitExceeded) that _reconstruct_all re-raises bare, as it does for a ccxt
    member's smoothed re-crawl."""
    import ccxt

    if pnl_basis == "smoothed_mtm":
        raise ccxt.RequestTimeout("smoothed re-crawl timed out")
    return (_stub_ledger(), _G252_OPT_REPORT)


_G252_LAST_ATTEMPT_BUILDS = {
    "transient_dispatch_result": _g252_transient_build,
    "escaping_transient_read": _g252_transient_read_build,
    "escaping_ccxt_network_error": _g252_network_error_build,
}


@pytest.mark.asyncio
@pytest.mark.parametrize("exit_", list(_G252_LAST_ATTEMPT_BUILDS))
async def test_g252_smoothed_transient_on_the_last_attempt_ships_the_cash_composite(
    exit_: str, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """WR-01 (252 gap-2 review): intent change from T-252-27 above. The smoothed basis is
    additive (GLB-3), so on the job's LAST attempt a transient in its pass (a returned
    transient DispatchResult, or a DeribitTransientReadError escaping the marks fetch)
    DEGRADES: the cash composite ships DONE with the named withhold and no headline_basis,
    instead of the job ending failed_final over a healthy cash headline. R2-WR-01 adds the
    third exit: a raw ccxt.NetworkError (RequestTimeout) escaping a ccxt member's smoothed
    re-crawl. Earlier attempts keep retrying (the T-252-27 test and the next one). If this goes red a rate-limit or a
    marks blip in the extra crawl stamps a healthy cash composite failed."""
    fake, result, _ = await _g252_run(
        monkeypatch,
        build_side_effect=_G252_LAST_ATTEMPT_BUILDS[exit_],
        job_extra={"attempts": 3, "max_attempts": 3},
        extra_patches=[patch("services.job_worker._stamp_429", new=AsyncMock())],
    )
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert "headline_basis" not in dq
    assert dq["mtm_gated_reason"] == MTM_REASON_OPTIONS
    by_basis = headline["metrics_json_by_basis"]
    assert "smoothed_mtm" not in by_basis
    assert _g252_equal_on_keys(headline, by_basis["cash_settlement"])


@pytest.mark.asyncio
async def test_g252_escaping_transient_read_before_the_last_attempt_still_retries(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """WR-01: the degrade is last-attempt only. An escaping DeribitTransientReadError on an
    earlier attempt (or a job row with no attempt counts) still escapes, so the worker
    retries and a published row is not flipped to the withheld cash headline by one blip.
    If this goes red the degrade fires on attempt 1 and a transient demotes a promoted row."""
    with pytest.raises(DeribitTransientReadError):
        await _g252_run(
            monkeypatch,
            build_side_effect=_g252_transient_read_build,
            job_extra={"attempts": 1, "max_attempts": 3},
        )


@pytest.mark.asyncio
async def test_g252_ccxt_network_error_before_the_last_attempt_still_retries(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """R2-WR-01: the widened degrade arm is last-attempt only. A raw ccxt.RequestTimeout
    from the smoothed pass on attempt 1 of 3 still escapes so the worker retries. If this
    goes red the arm swallows a network blip on every attempt."""
    import ccxt

    with pytest.raises(ccxt.RequestTimeout):
        await _g252_run(
            monkeypatch,
            build_side_effect=_g252_network_error_build,
            job_extra={"attempts": 1, "max_attempts": 3},
        )


async def _g252_run_divergent_member_sets(
    job_extra: dict[str, Any],
) -> tuple[_FakeSupabase, Any]:
    """The smoothed pass degrades a different ccxt member set than the cash pass: seq 2
    degrades in the cash pass and reconstructs in the smoothed re-crawl (same seam as
    test_smoothed_cash_degraded_member_divergence_fails_transient)."""
    from services.ccxt_flows import ccxt_rows_to_dated_flows as _real_flows

    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),
        _member(2, "2024-02-01", None),
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    _flows_calls = {"n": 0}

    def _flows_side_effect(rows: Any, *, venue: str, price_index: Any, **kw: Any) -> Any:
        _flows_calls["n"] += 1
        if _flows_calls["n"] == 1:
            raise NavReconstructionError("cash-pass transient unpriceable flow")
        return _real_flows(rows, venue=venue, price_index=price_index, **kw)

    patches = _deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(
        realized=_CCXT_REALIZED,
        funding=_CCXT_FUNDING,
    ) + [
        patch(
            "services.ccxt_flows.ccxt_rows_to_dated_flows",
            new=MagicMock(side_effect=_flows_side_effect),
        ),
    ]
    with _apply(patches):
        result = await run_stitch_composite_job(
            {"strategy_id": _STRATEGY_ID, **job_extra}
        )
    assert _flows_calls["n"] == 2  # the divergence really happened
    return fake, result


@pytest.mark.asyncio
async def test_g252_divergent_member_sets_on_the_last_attempt_ship_the_cash_composite() -> None:
    """R2-WR-01: the degraded-member-set divergence is a live-read race in the additive
    smoothed pass. On the job's LAST attempt it DEGRADES: the cash composite ships DONE
    with the named withhold, no headline_basis and no smoothed_mtm key, instead of the job
    returning transient into failed_final over a healthy cash headline. If this goes red a
    rare ccxt race sinks a healthy cash composite on its final attempt."""
    fake, result = await _g252_run_divergent_member_sets(
        {"attempts": 3, "max_attempts": 3}
    )
    assert result.outcome == DispatchOutcome.DONE
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert "headline_basis" not in dq
    assert dq["mtm_gated_reason"] == MTM_REASON_OPTIONS
    assert "smoothed_mtm" not in headline["metrics_json_by_basis"]


@pytest.mark.asyncio
async def test_g252_divergent_member_sets_before_the_last_attempt_still_return_transient() -> None:
    """R2-WR-01: the divergence degrade is last-attempt only. On attempt 1 of 3 the job
    still returns transient and persists nothing (a retry re-crawls both passes). If this
    goes red the degrade fires on every attempt."""
    fake, result = await _g252_run_divergent_member_sets(
        {"attempts": 1, "max_attempts": 3}
    )
    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"
    assert result.error_message is not None and "diverge" in result.error_message
    assert _headline_row(fake) is None


@pytest.mark.asyncio
async def test_g252_withdrawing_a_published_smoothed_headline_is_logged_and_reported(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    """WR-02 (252 gap-2 review): a row that carried headline_basis smoothed_mtm and whose
    stitch does NOT promote (marks aged past retention, P3) logs at WARNING and reports to
    Sentry with the cause literal, using the existing_flags read the persist already makes.
    A stitch that DOES promote reports nothing. If this goes red a published headline
    reverts to cash with only an INFO line."""
    prior = {"csv_source": True, "composite": True, "headline_basis": "smoothed_mtm"}
    kwargs, cause = _g252_path("retention_bucketed")
    capture = MagicMock()
    with caplog.at_level(logging.INFO, logger=_G252_LOG), patch.object(
        _jw.sentry_sdk, "capture_message", new=capture,
    ):
        fake, result, _ = await _g252_run(monkeypatch, existing_flags=dict(prior), **kwargs)
    assert result.outcome == DispatchOutcome.DONE
    assert "headline_basis" not in _headline_row(fake)["data_quality_flags"]  # type: ignore[index]
    warned = [
        r for r in caplog.records
        if r.levelno == logging.WARNING and "withdrawn" in r.getMessage()
    ]
    assert len(warned) == 1 and cause in warned[0].getMessage()
    capture.assert_called_once()
    assert cause in capture.call_args.args[0]
    assert capture.call_args.kwargs["level"] == "warning"
    assert _STRATEGY_ID not in capture.call_args.args[0]

    caplog.clear()
    capture.reset_mock()
    with caplog.at_level(logging.INFO, logger=_G252_LOG), patch.object(
        _jw.sentry_sdk, "capture_message", new=capture,
    ):
        _, ok_result, _ = await _g252_run(monkeypatch, existing_flags=dict(prior))
    assert ok_result.outcome == DispatchOutcome.DONE
    capture.assert_not_called()
    assert not [r for r in caplog.records if "withdrawn" in r.getMessage()]


@pytest.mark.asyncio
async def test_g252_failure_after_promotion_keeps_the_marker_beside_the_scalars(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A promoted row whose next stitch ends in _stamp_failed keeps headline_basis and
    gains no mtm_gated_reason, and the failure stamp omits the scalar columns (M-2:
    omission preserves them), so marker and figures stay together. If this goes red a
    failed re-stitch leaves smoothed figures with the marker stripped, which reads as a
    cash headline."""
    promoted_flags = {
        "csv_source": True, "composite": True, "headline_basis": "smoothed_mtm",
        "per_key": {"key-1": {"present": 40, "gap": 3}}, "gap_day_count": 3,
    }
    fake, result, _ = await _g252_run(
        monkeypatch,
        existing_flags=dict(promoted_flags),
        strategy_row={
            "id": _STRATEGY_ID, "asset_class": "traditional",  # clock disagreement arm
            "returns_denominator_config": _TEST_CONFIG,
        },
    )
    assert result.outcome == DispatchOutcome.FAILED
    failed = [
        p for t, p, _ in fake.upserts
        if t == "strategy_analytics" and isinstance(p, dict)
        and p.get("computation_status") == "failed"
    ]
    assert failed
    dq = failed[-1]["data_quality_flags"]
    assert dq.get("headline_basis") == "smoothed_mtm"
    assert "mtm_gated_reason" not in dq
    assert "cumulative_return" not in failed[-1]
    assert "metrics_json_by_basis" not in failed[-1]


async def _g252_no_option_run(
    monkeypatch: pytest.MonkeyPatch, kind: str, flag: str | None,
    caplog: pytest.LogCaptureFixture,
) -> tuple[_FakeSupabase, _G252Builds, list[str]]:
    if flag is None:
        monkeypatch.delenv("SMOOTHED_MTM_ENABLED", raising=False)
    else:
        monkeypatch.setenv("SMOOTHED_MTM_ENABLED", flag)
    c1, c2 = _g252_cash()
    _no_opt_report = CompletenessReport(
        total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
        has_option_activity=False,
    )
    build_spy = AsyncMock(return_value=(_stub_ledger(), _no_opt_report))
    options_spy = AsyncMock(return_value=(_stub_ledger(), _no_opt_report))
    if kind == "perp_only_deribit":
        fake = _FakeSupabase(
            members=_g252_members(), strategy_row=dict(_G252_STRATEGY_ROW),
        )
        patches = _deribit_patches(
            fake, combine_returns=[(c1, {}), (c2, {}), (c1, {}), (c2, {})],
            has_option_activity=False,
        )
    else:  # ccxt member composite: Deribit perp-only seq 1 + Bybit seq 2, no options
        fake = _FakeSupabase(
            members=[
                _member(1, "2026-05-01", "2026-05-10"),
                _member(2, "2026-06-01", None),
            ],
            strategy_row=dict(_G252_STRATEGY_ROW),
        )
        m1 = _returns([("2026-05-01", 0.02), ("2026-05-02", 0.01)])
        patches = _deribit_patches(
            fake, combine_returns=[(m1, {})], has_option_activity=False,
            preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
        ) + _ccxt_fetch_patches(realized=_CCXT_REALIZED, funding=_CCXT_FUNDING)
    with caplog.at_level(logging.INFO, logger=_G252_LOG):
        caplog.clear()
        with _apply(patches), _dual_patches(build_spy, options_spy):
            result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return fake, _G252Builds(native=build_spy, options=options_spy), [
        r.getMessage() for r in caplog.records if "smoothed headline" in r.getMessage()
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["perp_only_deribit", "ccxt_member"])
async def test_g252_no_option_composite_is_byte_identical_with_the_flag_unset_and_set(
    kind: str, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    """155.2 and SC-4: a composite with no option activity (perp-only Deribit, or a ccxt
    member) runs no smoothed pass, writes no headline_basis and no smoothed_mtm key,
    emits no promotion line, and writes the same headline payload and flags with the
    flag unset and set. An MT5 key cannot be a composite member (see the SUMMARY grep),
    so no MT5 number can move. If this goes red a no-option composite changes with a
    Railway variable, or a smoothed marker appears on a book that has nothing to smooth."""
    unset_fake, unset_build, unset_lines = await _g252_no_option_run(
        monkeypatch, kind, None, caplog)
    set_fake, set_build, set_lines = await _g252_no_option_run(
        monkeypatch, kind, "true", caplog)
    for fake, build, lines in (
        (unset_fake, unset_build, unset_lines), (set_fake, set_build, set_lines),
    ):
        # Plan 252-11: the smoothed pass is an options-builder call, so the negative reads
        # that spy (the native one never sees the smoothed basis: it would stay vacuous).
        assert build.options.await_count == 0
        assert not any(
            c.kwargs.get("pnl_basis") == "smoothed_mtm" for c in build.native.await_args_list
        )
        headline = _headline_row(fake)
        assert headline is not None
        assert "headline_basis" not in headline["data_quality_flags"]
        assert "smoothed_mtm" not in headline["metrics_json_by_basis"]
        assert lines == []
    assert _headline_row(unset_fake) == _headline_row(set_fake)


# ===========================================================================
# Plan 252-11 (gap G252-MTM-PROMOTION, third missing item) - the smoothed pass builds each
# Deribit member's ledger from the CASH pass's own crawl, as key mode does.
#
# Founder decision 2026-11-28, verbatim choice "Fix inside 252 first": build the smoothed
# ledger from the cash pass's own crawl, as key mode does (Phase 185, retain_raw_rows), with
# no third crawl. PROD measured on 2026-11-28: the cash pass took ~690 s of the 1200 s
# stitch_composite budget and the smoothed pass re-crawled every member and timed out
# ~358 s later on both 3-member composites, so neither promoted.
# ===========================================================================
def _g252_spy_real(real: Any, returned: list[Any]) -> AsyncMock:
    """A pass-through spy: runs the REAL coroutine function, records what it returned."""
    async def _wrapped(*a: Any, **k: Any) -> Any:
        out = await real(*a, **k)
        returned.append(out)
        return out

    return AsyncMock(side_effect=_wrapped)


@pytest.mark.asyncio
async def test_g252_crawl_once_smoothed_ledger_comes_from_the_cash_crawl(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
) -> None:
    """Gap G252-MTM-PROMOTION, founder decision 2026-11-28. The REAL ingest runs (only
    combine is faked): every Deribit member's transaction log is crawled exactly once, in
    the cash pass, and the smoothed ledger is assembled from that crawl's retained rows and
    that member's own account-state read. If this goes red the evidence composites can never
    promote inside the 1200 s stitch budget (a third full crawl per member), or the smoothed
    headline is built from a different crawl than the cash basis stored beside it."""
    calls = _install_stubs(monkeypatch, _IN_RET_ROWS)
    stub = _OptionsAdapterStub(_IN_RET_SUMMARIES, _IN_RET_CHARTS)
    # k = the paginate calls ONE standalone crawl makes on these stubs; then reset the log.
    await _REAL_NATIVE_BUILD(stub, pnl_basis="cash_settlement")
    k = len(calls)
    assert k >= 1
    calls.clear()

    native_returned: list[Any] = []
    options_returned: list[Any] = []
    native_spy = _g252_spy_real(_REAL_NATIVE_BUILD, native_returned)
    options_spy = _g252_spy_real(_REAL_OPTIONS_BUILD, options_returned)
    state_spy = _g252_spy_real(_REAL_FETCH_STATE, [])
    combined: list[Any] = []
    c1, c2 = _g252_cash()
    s1, s2 = _g252_smoothed()
    seq = [(c1, {}), (c2, {}), (s1, {}), (s2, {})]

    def _combine(ledger: Any, *_a: Any, **_k: Any) -> tuple[pd.Series, dict[str, Any]]:
        combined.append(ledger)
        return seq[len(combined) - 1]

    def _stub_ctx(*_a: Any, **_k: Any) -> MagicMock:
        ctx = _ctx()
        ctx.exchange = stub
        return ctx

    with caplog.at_level(logging.INFO, logger=_G252_LOG):
        fake, result, _ = await _g252_run(
            monkeypatch,
            extra_patches=[
                patch("services.job_worker._allocator_key_preflight",
                      new=AsyncMock(side_effect=_stub_ctx)),
                patch("services.deribit_ingest.fetch_deribit_native_account_state",
                      new=state_spy),
                patch("services.deribit_ingest.build_deribit_native_ledger", new=native_spy),
                patch("services.deribit_ingest.build_deribit_options_basis_ledger",
                      new=options_spy),
                patch("services.broker_dailies.combine_native_ledger",
                      new=MagicMock(side_effect=_combine)),
            ],
        )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    # (a) one crawl per Deribit member (2 members), never the 4 crawls of a third pass.
    assert len(calls) == 2 * k, f"{len(calls)} transaction-log calls, want {2 * k}"
    # (b) cash builds retain the rows; the smoothed builds are options-builder calls over
    # the SAME report object the same member's cash build returned.
    assert native_spy.await_count == 2
    for c in native_spy.await_args_list:
        assert c.kwargs["pnl_basis"] == "cash_settlement"
        assert c.kwargs["retain_raw_rows"] is True
    assert options_spy.await_count == 2
    for i, c in enumerate(options_spy.await_args_list):
        assert c.kwargs["pnl_basis"] == "smoothed_mtm"
        assert c.kwargs["report"] is native_returned[i][1]
    # (c) each smoothed ledger handed to combine equals a fresh smoothed crawl.
    before_fresh = len(calls)
    fresh, _rep = await _REAL_NATIVE_BUILD(stub, pnl_basis="smoothed_mtm")
    assert len(calls) == before_fresh + k
    assert len(combined) == 4
    for smoothed_ledger in combined[2:]:
        _assert_ledgers_equal(smoothed_ledger, fresh)
    # anti-vacuity: the smoothed basis differs from the cash one on this fixture (the dMTM
    # day 2026-01-16 exists only on the smoothed ledger) and the marks were really read.
    day = pd.Timestamp("2026-01-16")
    assert day in fresh.native_pnl["BTC"].index
    assert day not in combined[0].native_pnl["BTC"].index
    assert stub.chart_calls
    # (d) the row promotes on the evidence-shaped fixture.
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["data_quality_flags"]["headline_basis"] == "smoothed_mtm"
    assert set(headline["metrics_json_by_basis"]) == {"cash_settlement", "smoothed_mtm"}
    assert _g252_assert_exactly_one_marker(fake) == "smoothed_mtm"
    # (e) the retained rows are released.
    assert [r[1].raw_rows for r in native_returned] == [None, None]
    # (f) exactly one INFO line naming the reuse, with seconds and the strategy id only.
    lines = [
        r.getMessage() for r in caplog.records
        if r.levelno == logging.INFO and "built from the cash pass's crawl" in r.getMessage()
    ]
    assert len(lines) == 1, lines


# --- Plan 252-11, Task 2: per-member identity in both extraction modes, release on every path

#: A returns_denominator_config (allocated-capital): the composite then crawls with
#: exclude_spot_extraction True and builds the NAV twin on the cash pass (D-14).
_G252_ALLOC_CONFIG: dict[str, Any] = {
    "denominator": "allocated_capital",
    "pnl_basis": "cash_settlement",
    "capital_schedule": [{"effective_from": "2026-01-01", "capital_usd": 1_000_000}],
    "metrics_basis": "calendar_day",
    "cumulative_method": "simple",
}


def _g252_kept_rows() -> tuple[dict[str, Any], ...]:
    """A non-None retained-rows tuple (synthetic; only its presence is read)."""
    return ({"type": "trade", "instrument_name": "BTC-1JAN30-100000-C", "change": 0.01},)


def _g252_member_ctxs() -> list[MagicMock]:
    """One ctx per member, each with its OWN exchange object, so a crawl or a state read
    that crosses members is visible by identity."""
    ctxs = []
    for _ in range(2):
        ctx = _ctx()
        ctx.exchange = AsyncMock()
        ctxs.append(ctx)
    return ctxs


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["unconfigured", "configured"])
async def test_g252_crawl_once_each_member_is_rebuilt_from_its_own_crawl(
    mode: str, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Each member's smoothed ledger is built from ITS OWN cash-pass report, ITS OWN account
    state and ITS OWN exchange, in the extraction mode the composite's cash crawl used
    (False unconfigured, True configured); the state is read once per member (it was read
    twice before 252-11), and every retained row set is released afterwards. If this goes
    red the smoothed headline is built from another member's crawl or from a different
    moment than the cash basis beside it, or a configured composite's smoothed ledger
    silently switches extraction mode, or retained amounts outlive their use."""
    configured = mode == "configured"
    ctxs = _g252_member_ctxs()
    _ctx_iter = iter(ctxs + ctxs)  # cash pass m1, m2 then smoothed pass m1, m2
    cash_reports: list[CompletenessReport] = []
    states: list[Any] = []

    async def _native(exchange: Any, *, account_state: Any, pnl_basis: str,
                      exclude_spot_extraction: bool, nav_twin: bool = False,
                      retain_raw_rows: bool = False) -> Any:
        rep = CompletenessReport(
            total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
            has_option_activity=True,
        )
        rep.raw_rows = _g252_kept_rows()
        cash_reports.append(rep)
        return (_stub_ledger(), rep)

    async def _state(_exchange: Any) -> Any:
        st = MagicMock(balance_error=False, native_equity={"BTC": 1.0})
        states.append(st)
        return st

    async def _options(exchange: Any, *, report: Any, account_state: Any, pnl_basis: str,
                       exclude_spot_extraction: bool = False) -> Any:
        return (_stub_ledger(), CompletenessReport(
            total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
            has_option_activity=True,
        ))

    native_spy, options_spy, state_spy = (
        AsyncMock(side_effect=_native), AsyncMock(side_effect=_options),
        AsyncMock(side_effect=_state),
    )
    strategy_row = dict(_G252_STRATEGY_ROW)
    if configured:
        strategy_row["returns_denominator_config"] = dict(_G252_ALLOC_CONFIG)
    extra = [
        patch("services.job_worker._allocator_key_preflight",
              new=AsyncMock(side_effect=lambda *_a, **_k: next(_ctx_iter))),
        patch("services.deribit_ingest.fetch_deribit_native_account_state", new=state_spy),
        patch(_NATIVE_BUILD, new=native_spy),
        patch(_OPTIONS_BUILD, new=options_spy),
        patch("services.job_worker.read_key_marks", new=MagicMock(return_value=[])),
    ]
    fake, result, _ = await _g252_run(
        monkeypatch, strategy_row=strategy_row, extra_patches=extra,
    )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert native_spy.await_count == 2 and options_spy.await_count == 2
    assert state_spy.await_count == 2, "the account state is read once per member"
    for i in range(2):
        cash_call, options_call = native_spy.await_args_list[i], options_spy.await_args_list[i]
        assert cash_call.kwargs["retain_raw_rows"] is True
        assert cash_call.kwargs["pnl_basis"] == "cash_settlement"
        assert cash_call.kwargs["exclude_spot_extraction"] is configured
        assert options_call.kwargs["pnl_basis"] == "smoothed_mtm"
        assert options_call.kwargs["report"] is cash_reports[i]
        assert options_call.kwargs["account_state"] is cash_call.kwargs["account_state"]
        assert options_call.kwargs["account_state"] is states[i]
        assert options_call.kwargs["exclude_spot_extraction"] is configured
        assert options_call.args[0] is cash_call.args[0] is ctxs[i].exchange
    assert states[0] is not states[1] and cash_reports[0] is not cash_reports[1]
    assert [r.raw_rows for r in cash_reports] == [None, None]


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["budget_refusal", "no_option_activity"])
async def test_g252_crawl_once_unused_retained_rows_are_released(
    case: str, monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The retained crawls are released when the smoothed pass will not use them: a budget
    refusal skips it, and a no-option composite never runs it. The options builder is never
    awaited and every report's rows are gone after the run. If this goes red raw instruments
    and amounts stay alive in the worker for the rest of the stitch (the MTM pass's own
    crawl, the persists)."""
    active = case == "budget_refusal"
    reports: list[CompletenessReport] = []

    async def _native(exchange: Any, *, account_state: Any, pnl_basis: str,
                      exclude_spot_extraction: bool, nav_twin: bool = False,
                      retain_raw_rows: bool = False) -> Any:
        rep = CompletenessReport(
            total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
            has_option_activity=active,
        )
        if retain_raw_rows:
            rep.raw_rows = _g252_kept_rows()
        reports.append(rep)
        return (_stub_ledger(), rep)

    options_spy = AsyncMock(side_effect=AssertionError("the smoothed pass must not run"))
    c1, c2 = _g252_cash()
    kwargs: dict[str, Any] = {
        "extra_patches": [
            patch(_NATIVE_BUILD, new=AsyncMock(side_effect=_native)),
            patch(_OPTIONS_BUILD, new=options_spy),
        ],
    }
    if case == "budget_refusal":
        kwargs["job_extra"] = _LAST_ATTEMPT
        kwargs["extra_patches"].append(
            patch.object(_jw, "_MTM_SECOND_PASS_MIN_SECONDS", 1e9)
        )
    else:
        kwargs.update(
            has_option_activity=False,
            combine_seq=[(c1, {}), (c2, {}), (c1, {}), (c2, {})],  # cash + MTM passes
        )
    _fake, result, _ = await _g252_run(monkeypatch, **kwargs)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert options_spy.await_count == 0
    kept = [r for r in reports if r.raw_rows is not None]
    assert len(reports) >= 2 and kept == [], "every retained row set must be released"


# --- Plan 252-11 review WR-01: the reused crawl and the smoothed option-mark cap must sit on
# one side of the 08:00 UTC settlement.
_G252_SEEDED_FLAGS = {"csv_source": True, "composite": True, "mtm_gated_reason": MTM_REASON_OPTIONS}


async def _g252_run_across_settlement(
    monkeypatch: pytest.MonkeyPatch, *, settlement_falls_between: bool,
    job_extra: dict[str, Any] | None = None,
) -> tuple[_FakeSupabase, Any, list[str]]:
    """A two-member options composite whose settled option-mark day is a controlled clock.
    With ``settlement_falls_between`` the day advances once, inside the cash pass's first
    member crawl (after that member's account-state read, before the smoothed pass reuses
    it). Returns the fake, the job result (None when the job escaped with a
    DeribitTransientReadError) and the bases the options builder was asked for."""
    day = {"v": "2026-11-26"}
    options_bases: list[str] = []

    async def _native(exchange: Any, *, account_state: Any, pnl_basis: str,
                      exclude_spot_extraction: bool, nav_twin: bool = False,
                      retain_raw_rows: bool = False) -> Any:
        if settlement_falls_between:
            day["v"] = "2026-11-27"
        rep = CompletenessReport(
            total_return_rows=2, indexable_currencies=frozenset({"BTC"}),
            has_option_activity=True,
        )
        rep.raw_rows = _g252_kept_rows()
        return (_stub_ledger(), rep)

    async def _options(*_a: Any, pnl_basis: str, **_k: Any) -> Any:
        options_bases.append(pnl_basis)
        return (_stub_ledger(), _G252_OPT_REPORT)

    fake = _FakeSupabase(
        members=_g252_members(), strategy_row=dict(_G252_STRATEGY_ROW),
        existing_flags=dict(_G252_SEEDED_FLAGS),
    )
    try:
        _fake, result, _ = await _g252_run(
            monkeypatch,
            job_extra=job_extra,
            extra_patches=[
                patch("services.job_worker.get_supabase", new=MagicMock(return_value=fake)),
                patch(_NATIVE_BUILD, new=AsyncMock(side_effect=_native)),
                patch(_OPTIONS_BUILD, new=AsyncMock(side_effect=_options)),
                patch("services.deribit_ingest._last_settled_option_mark_day",
                      new=MagicMock(side_effect=lambda: day["v"])),
            ],
        )
    except DeribitTransientReadError:
        return fake, None, options_bases
    return fake, result, options_bases


@pytest.mark.asyncio
async def test_g252_settlement_between_cash_read_and_smoothed_reuse_retries_the_job(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """WR-01 (252-11 review): the smoothed assembly caps its option marks at the settled day
    read from the wall clock, so a member crawl reused across an 08:00 UTC settlement would
    reconcile its anchor against a book marked one settlement later and raise a PERMANENT
    ledger error. The reuse refuses it as a transient instead: on an earlier attempt the job
    escapes (the worker retries, and both reads land on one side of the boundary), the options
    builder is never reached and nothing is written. If this goes red a stitch straddling the
    settlement degrades a promoted composite with no retry."""
    fake, result, options_bases = await _g252_run_across_settlement(
        monkeypatch, settlement_falls_between=True,
        job_extra={"attempts": 1, "max_attempts": 3},
    )
    assert result is None, "the straddle must escape as a transient on an earlier attempt"
    assert options_bases == [], "the options builder must not run on a straddled crawl"
    assert not [u for u in fake.upserts if u[0] in ("strategy_analytics", "csv_daily_returns")]
    assert not [d for d in fake.deletes if d[0] == "csv_daily_returns"]
    assert fake.existing_flags == _G252_SEEDED_FLAGS


@pytest.mark.asyncio
async def test_g252_settlement_between_cash_read_and_smoothed_reuse_degrades_on_the_last_attempt(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """WR-01: the degrade is last-attempt only, and it is the existing additive-basis
    degrade: the cash composite ships DONE with the named withhold and no headline_basis.
    If this goes red a straddle on the final attempt fails a healthy cash composite."""
    fake, result, options_bases = await _g252_run_across_settlement(
        monkeypatch, settlement_falls_between=True,
        job_extra={"attempts": 3, "max_attempts": 3},
    )
    assert result is not None and result.outcome == DispatchOutcome.DONE
    assert options_bases == []
    headline = _headline_row(fake)
    assert headline is not None
    dq = headline["data_quality_flags"]
    assert "headline_basis" not in dq
    assert dq["mtm_gated_reason"] == MTM_REASON_OPTIONS
    assert "smoothed_mtm" not in headline["metrics_json_by_basis"]


@pytest.mark.asyncio
async def test_g252_unchanged_settled_day_between_cash_read_and_reuse_still_promotes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """WR-01 mirror: with the settled day unchanged between the cash read and the reuse the
    smoothed build runs for both members and the composite promotes. If this goes red the
    guard refuses every stitch, not only a straddle."""
    fake, result, options_bases = await _g252_run_across_settlement(
        monkeypatch, settlement_falls_between=False,
        job_extra={"attempts": 1, "max_attempts": 3},
    )
    assert result is not None and result.outcome == DispatchOutcome.DONE
    assert options_bases == ["smoothed_mtm", "smoothed_mtm"]
    headline = _headline_row(fake)
    assert headline is not None
    assert headline["data_quality_flags"]["headline_basis"] == "smoothed_mtm"


@pytest.mark.asyncio
async def test_a_stitch_drops_a_stale_single_key_mtm_degrade_reason(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Review round 1 (SFH-01): the stitch merges the stored flags, so a degrade cause a
    single-key derive left (the strategy later became a composite) would sit beside the
    composite's own ``mtm_gated_reason`` and the factsheet would prefer it. The stitch owns
    that slot's meaning, so it drops the key. Neuter (delete the pop) -> survives -> RED."""
    fake, result, _ = await _g252_run(
        monkeypatch,
        existing_flags={
            "mtm_gated_reason": MTM_REASON_OPTIONS,
            "mtm_degrade_reason": "mtm_second_pass_timeout",
        },
    )
    assert result.outcome == DispatchOutcome.DONE
    dq = _headline_row(fake)["data_quality_flags"]  # type: ignore[index]
    assert "mtm_degrade_reason" not in dq


@pytest.mark.asyncio
@pytest.mark.parametrize("arm", ["rate-stored", "unreadable", "missing"])
async def test_ccxt_bybit_member_anchor_counts_the_euro_balance(arm: str) -> None:
    """Phase 291 FX-03: a Bybit member books a euro deposit at the ECB rate, so its anchor
    counts the held euro at the same rate: USDT 20950 + EUR 10000 x 1.0842 = 31792. An anchor
    without the euro leg under the booked flow inflates the member's returns. A failed rate
    read fails the job (retried); with no fixing for the latest day the member degrades by
    name. The anchor, the flow price resolver and the combine run REAL. A garbled BTC quantity
    beside them stays unread, as before: this anchor takes no close reader."""
    from datetime import timedelta, timezone

    from services.fx_rates import FxFixingsReadError, FxRate
    from services.job_worker import classify_exception
    from services.native_to_usd import latest_completed_close_day

    now = datetime.now(timezone.utc)
    day = lambda n: (now - timedelta(days=n)).date()  # noqa: E731
    rate_day = latest_completed_close_day(now).date()

    async def _rates(first: Any, last: Any) -> dict[Any, Any]:
        if arm == "unreadable":
            raise FxFixingsReadError("benchmark_prices unreadable")
        days = [first + timedelta(days=i) for i in range((last - first).days + 1)]
        return {
            d: None if arm == "missing" and d == rate_day else FxRate(rate=1.0842, fixing_date=d)
            for d in days
        }

    bybit = _ctx("bybit")
    totals: dict[str, Any] = {"USDT": 20_950.0, "EUR": 10_000.0}
    if arm == "rate-stored":
        totals["BTC"] = "garbled"
    bybit.exchange.fetch_balance = AsyncMock(return_value={"total": totals})
    fake = _FakeSupabase(members=[
        _member(1, "2024-01-01", "2024-02-01"),       # deribit
        _member(2, day(20).isoformat(), None),        # bybit with euro
    ])
    m1 = _returns([("2024-01-01", 0.10), ("2024-01-02", 0.05)])
    deposit = {
        "id": "d1", "type": "deposit", "currency": "EUR", "amount": 10_000.0,
        "timestamp": int(datetime.combine(day(10), datetime.min.time(), timezone.utc).timestamp() * 1000),
    }
    # Drop the harness's anchor mock (first) and price-resolver mock (last): both run real.
    ccxt_patches = _ccxt_fetch_patches(
        realized=[_ccxt_realized(day(n).isoformat(), 50.0) for n in (12, 11, 10, 9, 8)],
        # No flow in the unreadable arm: the flow resolver reads rates too and would raise.
        deposits=[] if arm == "unreadable" else [deposit],
    )[1:-1]
    seen: dict[str, Any] = {}

    def _run_job() -> Any:
        return run_stitch_composite_job({"strategy_id": _STRATEGY_ID})

    with _apply(_deribit_patches(
        fake,
        combine_returns=[(m1, {})],
        has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), bybit],
    ) + ccxt_patches + [
        patch("services.fx_rates.read_eur_rates", new=_rates),
        patch("services.job_worker._utc_now", new=MagicMock(return_value=now)),
        _combine_spy(seen),
    ]):
        if arm == "unreadable":
            with pytest.raises(FxFixingsReadError) as raised:
                await _run_job()
            assert classify_exception(raised.value)[0] != "permanent"
            assert _headline_row(fake) is None
            return
        result = await _run_job()

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    if arm == "missing":
        assert _degraded_members(fake) == [
            {"seq": 2, "venue": "bybit", "reason": "reconstruction_failed"},
        ]
        assert seen == {}
    else:
        assert _degraded_members(fake) is None
        assert seen["account_balance"] == 31_792.0
        assert [f.usd_signed for f in seen["external_flows"]] == [pytest.approx(10_842.0)]
