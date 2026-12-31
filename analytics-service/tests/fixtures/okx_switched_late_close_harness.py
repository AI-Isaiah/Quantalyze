"""Phase 270 SWITCHEDKEYS plan 01 (DEBT-03): a private harness that drives the REAL ``dispatch`` of a
switched OKX ``derive_broker_dailies`` job once per claim, through a fake queue and a pinned clock.

Why this is a PRIVATE copy of the shared harness patch list. ``tests/fixtures/okx_unit_switch_derive_harness.py``
drives ``run_derive_broker_dailies_job`` ONCE, with a static closes series, no claim token and no
queue, and it is shared by ten test files, so it is never edited. The defect this phase fixes lives
between claims (a close that lands after the queue's attempt budget ran out), so the arm needs a
closes store that changes between claims, a writer stub, a clock and the queue's accounting. Only the
reusable builders (``Calendar``, ``FakeOkx``, ``SwitchedDeriveCapture``, ``_build_ctx``, the
``founder_*`` functions) are imported from the shared harness.

The fake queue RESTATES SQL: each method quotes the ``supabase/schema/baseline.sql`` text it mirrors.
Plan 02 pins the four SQL constants below against ``baseline.sql`` so the restatement cannot drift
silently.

The clock's DATE must equal the real UTC date. ``latest_close_day`` comes from the derive's own raw
wall clock (``datetime.now(timezone.utc)`` inside ``run_derive_broker_dailies_job``), which a test
cannot pin without moving about 30 files' ``_utc_now`` pins. The pinned ``_utc_now`` therefore only
moves the TIME of day (00:40Z, 01:49:35Z, 06:00Z), always on ``cal.today``. A run that straddles
UTC midnight races the real clock, which the shared harness shares.

No symbol that plan 270-01 adds to ``services/job_worker.py`` is imported here: this module and its
test collect on pre-fix code, so the pre-fix run is a real assertion failure and not a collection
error.
"""
from __future__ import annotations

import asyncio
import uuid
from collections.abc import Sequence
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import datetime, time as dtime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd

from services.benchmark import BtcClosesReadError
from services.job_worker import DispatchOutcome, DispatchResult, dispatch
from tests.fixtures.okx_unit_switch_derive_harness import (
    EQUITY_USD,
    Calendar,
    FakeOkx,
    SwitchedDeriveCapture,
    _build_ctx,
    consistent_quantities,
    founder_balance_details,
    founder_bills,
    founder_closes,
    founder_holdings_rows,
)

# The queue's SQL constants, restated. ``claim_compute_jobs_with_priority`` / ``mark_compute_job_failed``
# / ``defer_compute_job`` / the ``max_attempts`` column default in ``supabase/schema/baseline.sql``.
SQL_DEFER_CAP_SECONDS = 3600  # IF p_defer_seconds > 3600 THEN RAISE EXCEPTION
SQL_BACKOFF_AFTER_FIRST = timedelta(seconds=30)  # WHEN v_attempts <= 1 THEN ... interval '30 seconds'
SQL_BACKOFF_AFTER_SECOND = timedelta(minutes=2)  # WHEN v_attempts = 2 THEN ... interval '2 minutes'
SQL_MAX_ATTEMPTS = 3  # "max_attempts" integer DEFAULT 3 NOT NULL

ITERATION_CAP = 40


def at(cal: Calendar, hour: int, minute: int = 0, second: int = 0) -> datetime:
    """A virtual UTC instant on ``cal.today``."""
    return datetime.combine(cal.today, dtime(hour, minute, second), tzinfo=timezone.utc)


# --- the mutable closes store and the writer stub ----------------------------------------------------


class ClosesStore:
    """The stored BTC closes, mutable between claims. Starts as the founder closes MINUS the latest
    completed day; ``land_latest`` adds that day back with ``founder_closes(cal)``'s last value, so a
    late finish anchors where an on-time one does."""

    def __init__(self, cal: Calendar) -> None:
        self.full = founder_closes(cal)
        self.latest_ts = self.full.index[-1]
        self.latest_close = float(self.full.iloc[-1])
        self.series: pd.Series | BaseException | None = self.full.iloc[:-1]

    @property
    def has_latest(self) -> bool:
        return isinstance(self.series, pd.Series) and self.latest_ts in self.series.index

    def land_latest(self) -> None:
        assert isinstance(self.series, pd.Series)
        self.series = self.full

    def read(self) -> pd.Series | None:
        if isinstance(self.series, BaseException):
            raise BtcClosesReadError(str(self.series))
        return self.series


@dataclass
class WriterCall:
    args: tuple[Any, ...]
    kwargs: dict[str, Any]
    at: datetime


class WriterStub:
    """``services.benchmark.get_benchmark_returns``. Only a call with ``require_persist=True`` is a
    writer call for the arms; any other caller gets the down answer.

    Modes (exactly one): ``down`` (the default, every source down: ``(None, True)``), ``up_from=None``
    with ``always_up`` (land the latest close, return ``(None, False)``), ``up_from=<instant>`` (down
    before it, up at or after), ``raises=<exception>``, ``hang`` (a finite 5 s sleep, then the down
    answer, so a missing time bound shows as a slow claim and never as a hung test)."""

    def __init__(
        self,
        store: ClosesStore,
        now_fn: Any,
        *,
        always_up: bool = False,
        up_from: datetime | None = None,
        raises: BaseException | None = None,
        hang: bool = False,
    ) -> None:
        self.store = store
        self.now_fn = now_fn
        self.always_up = always_up
        self.up_from = up_from
        self.raises = raises
        self.hang = hang
        self.calls: list[WriterCall] = []

    async def call(self, *args: Any, **kwargs: Any) -> tuple[pd.Series | None, bool]:
        if kwargs.get("require_persist") is not True:
            return None, True
        self.calls.append(WriterCall(args, dict(kwargs), self.now_fn()))
        if self.raises is not None:
            raise self.raises
        if self.hang:
            await asyncio.sleep(5)
            return None, True
        if self.always_up or (self.up_from is not None and self.now_fn() >= self.up_from):
            self.store.land_latest()
            return None, False
        return None, True


# --- the fake queue ----------------------------------------------------------------------------------


class QueueRpcError(Exception):
    """A PostgREST-style error; ``code`` is the SQLSTATE (mirrors ``_CodedError`` in
    ``tests/test_job_worker.py``)."""

    def __init__(self, message: str, code: str | None = None) -> None:
        super().__init__(message)
        self.code = code


@dataclass
class FakeQueue:
    """One ``compute_jobs`` row and the SQL transitions the worker drives, in virtual time."""

    now: datetime
    status: str = "pending"
    attempts: int = 0
    max_attempts: int = SQL_MAX_ATTEMPTS
    next_attempt_at: datetime | None = None
    claim_token: str | None = None
    last_error: str | None = None
    job_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    # Test switches: lose ownership on the next defer, or make the defer raise another error.
    lose_ownership: bool = False
    defer_error: BaseException | None = None

    def __post_init__(self) -> None:
        if self.next_attempt_at is None:
            self.next_attempt_at = self.now

    def claim(self) -> dict[str, Any]:
        # claim_compute_jobs_with_priority:
        #   WHERE status IN ('pending', 'failed_retry') AND next_attempt_at <= now()
        #   UPDATE compute_jobs SET status = 'running', claimed_at = now(), claimed_by = p_worker_id,
        #          attempts = attempts + 1
        # and the claim clears last_error and error_kind on re-claim (M-1137/M-1138), with a fresh
        # claim token.
        assert self.status in ("pending", "failed_retry"), self.status
        assert self.next_attempt_at is not None and self.next_attempt_at <= self.now
        self.status = "running"
        self.attempts += 1
        self.claim_token = str(uuid.uuid4())
        self.last_error = None
        return {
            "id": self.job_id,
            "attempts": self.attempts,
            "max_attempts": self.max_attempts,
            "claim_token": self.claim_token,
        }

    def done(self) -> None:
        # mark_compute_job_done: the running row becomes done.
        assert self.status == "running"
        self.status = "done"

    def fail(self, error: str | None, error_kind: str | None) -> None:
        # mark_compute_job_failed:
        #   IF p_error_kind = 'permanent' THEN v_new_status := 'failed_final';
        #   ELSIF v_attempts >= v_max_attempts THEN v_new_status := 'failed_final';
        #   ELSE v_new_status := 'failed_retry';
        #     WHEN v_attempts <= 1 THEN v_next_attempt := now() + interval '30 seconds';
        #     WHEN v_attempts = 2 THEN v_next_attempt := now() + interval '2 minutes';
        assert self.status == "running"
        self.last_error = error
        if error_kind == "permanent" or self.attempts >= self.max_attempts:
            self.status = "failed_final"
            self.next_attempt_at = self.now
        else:
            self.status = "failed_retry"
            if self.attempts <= 1:
                self.next_attempt_at = self.now + SQL_BACKOFF_AFTER_FIRST
            elif self.attempts == 2:
                self.next_attempt_at = self.now + SQL_BACKOFF_AFTER_SECOND
            else:
                raise AssertionError("the restated backoff only covers max_attempts 3")

    def defer_rpc(self, payload: dict[str, Any]) -> MagicMock:
        """The ``defer_compute_job`` RPC stub; ``execute()`` applies the defer at the queue's
        current virtual instant."""
        stub = MagicMock()

        def _execute() -> MagicMock:
            # defer_compute_job:
            #   IF p_defer_seconds > 3600 THEN RAISE EXCEPTION '... exceeds cap of 3600 (1 hour)'
            #   SELECT attempts ... WHERE id = p_job_id AND status = 'running'
            #        AND (p_claim_token IS NULL OR claim_token = p_claim_token) FOR UPDATE;
            #   IF NOT FOUND ... token mismatch on a still-running row: SQLSTATE 55006
            #   UPDATE compute_jobs SET status = 'pending', attempts = GREATEST(0, v_current_attempts - 1),
            #          next_attempt_at = now() + p_defer_seconds, claim_token = NULL, last_error = p_reason
            if self.defer_error is not None:
                raise self.defer_error
            seconds = payload["p_defer_seconds"]
            if seconds > SQL_DEFER_CAP_SECONDS:
                raise QueueRpcError(
                    f"defer_compute_job: p_defer_seconds {seconds} exceeds cap of 3600 (1 hour)",
                    code="22023",
                )
            token = payload.get("p_claim_token")
            if self.status != "running":
                raise QueueRpcError(
                    f"defer_compute_job: job {self.job_id} not found or not running", code="P0002"
                )
            if self.lose_ownership or (token is not None and token != self.claim_token):
                raise QueueRpcError(
                    f"defer_compute_job: job {self.job_id} preempted by watchdog reclaim", code="55006"
                )
            self.status = "pending"
            self.attempts = max(0, self.attempts - 1)
            self.next_attempt_at = self.now + timedelta(seconds=seconds)
            self.claim_token = None
            self.last_error = payload.get("p_reason")
            return MagicMock(data=self.next_attempt_at.isoformat())

        stub.execute.side_effect = _execute
        return stub


# --- one claim through the real dispatch -------------------------------------------------------------


@dataclass
class ClaimRecord:
    instant: datetime
    attempts: int
    outcome: DispatchOutcome
    error_message: str | None
    error_kind: str | None
    capture: SwitchedDeriveCapture
    defer_calls: list[dict[str, Any]]
    claim_token: str


async def run_claim(
    *,
    cal: Calendar,
    now: datetime,
    job: dict[str, Any],
    store: ClosesStore,
    writer: WriterStub,
    queue: FakeQueue,
    key_mode: bool = True,
    bills: Sequence[dict[str, str]] | None = None,
    total_eq: str = str(EQUITY_USD),
) -> tuple[DispatchResult, SwitchedDeriveCapture]:
    """One claim through the REAL ``services.job_worker.dispatch`` (never a patched handler)."""
    import services.exchange as ex

    capture = SwitchedDeriveCapture()
    capture.exchange = FakeOkx(
        bills if bills is not None else founder_bills(cal), founder_balance_details(), total_eq
    )
    ctx = _build_ctx(
        key_mode=key_mode,
        holdings=consistent_quantities(
            founder_holdings_rows(cal),
            bills if bills is not None else founder_bills(cal),
            founder_balance_details(),
        ),
        capture=capture,
    )
    recorder = ctx.supabase.rpc.side_effect

    def _rpc(name: str, payload: dict[str, Any]) -> MagicMock:
        if name == "defer_compute_job":
            # Visible to the arms like every other rpc, and applied by the queue.
            capture.rpc_calls.append((name, payload))
            return queue.defer_rpc(payload)
        return recorder(name, payload)  # type: ignore[no-any-return]

    ctx.supabase.rpc.side_effect = _rpc

    async def _fetch_all_trades(*args: Any, **kwargs: Any) -> list[dict[str, Any]]:
        capture.fetch_kwargs.append(dict(kwargs))
        resolver = kwargs.get("unit_switch")
        forwarded = dict(kwargs)
        if resolver is not None:

            async def _counting(census: Any) -> Any:
                capture.resolver_awaits += 1
                return await resolver(census)

            forwarded["unit_switch"] = _counting
        return await ex.fetch_all_trades(*args, **forwarded)

    async def _read_btc_closes() -> pd.Series | None:
        capture.closes_reads += 1
        return store.read()

    preflight = (
        "services.job_worker._allocator_key_preflight"
        if key_mode
        else "services.job_worker._exchange_preflight"
    )
    # The shared harness's patch list, verbatim, with four changes: (a) the closes patch reads the
    # mutable store and counts reads; (b) the writer stub; (c) the pinned clock; (d) in strategy mode,
    # the status bridge mock, exposed on the capture.
    patches = [
        patch(preflight, new=AsyncMock(return_value=ctx)),
        patch("services.job_worker.fetch_all_trades", new=AsyncMock(side_effect=_fetch_all_trades)),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch("services.funding_fetch.fetch_funding_okx", new=AsyncMock(return_value=[])),
        patch(
            "services.ccxt_flow_fetch.fetch_ccxt_transfers",
            new=AsyncMock(side_effect=lambda _ex, kind, _since, _now: []),
        ),
        patch(
            "services.job_worker._resolve_ccxt_flow_price_index", new=AsyncMock(return_value={})
        ),
        patch("services.benchmark.read_btc_closes", new=AsyncMock(side_effect=_read_btc_closes)),
        patch("services.benchmark.get_benchmark_returns", new=AsyncMock(side_effect=writer.call)),
        patch("services.job_worker._utc_now", new=MagicMock(return_value=now)),
        patch("services.job_worker.read_key_marks", new=MagicMock(return_value=[])),
        patch("services.job_worker.read_stored_mark", new=MagicMock(return_value=None)),
        patch("services.job_worker.write_nav_mark", new=MagicMock(side_effect=_write_nav_mark)),
        patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        patch("services.job_worker.db_read_with_retry", new=AsyncMock(side_effect=lambda fn: fn())),
    ]
    status_bridge: AsyncMock | None = None
    if not key_mode:
        status_bridge = AsyncMock()
        patches.append(patch("services.job_worker.sync_strategy_analytics_status", new=status_bridge))
    capture.status_bridge = status_bridge  # type: ignore[attr-defined]

    ex.get_and_clear_last_dq_flags()
    ex.get_and_clear_last_unit_switch_read()
    ex.get_and_clear_last_okx_ccy_share()

    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        capture.result = await dispatch(job)
    assert capture.result is not None
    return capture.result, capture


def _write_nav_mark(_sb: object, read: Any, *, api_key_id: str, allocator_id: str) -> Any:
    from services.nav_marks import StoredMark

    return StoredMark(
        mark_day=read.mark_day.isoformat(),
        marked_at=read.marked_at.isoformat(),
        venue="okx",
        nav_usd=read.nav_usd,
        open_pnl_usd=read.open_pnl_usd,
        nav_native=None,
        native_unit=None,
    )


# --- the bounded drive loop --------------------------------------------------------------------------


async def drive(
    *,
    cal: Calendar,
    queue: FakeQueue,
    store: ClosesStore,
    writer: WriterStub,
    arrival: datetime | None = None,
    key_mode: bool = True,
    bills: Sequence[dict[str, str]] | None = None,
    total_eq: str = str(EQUITY_USD),
    max_iterations: int = ITERATION_CAP,
) -> list[ClaimRecord]:
    """Claim, dispatch and apply the result until the row is ``done`` or ``failed_final`` (or a
    DEFERRED left it ``running``: lost ownership). ``arrival`` is an OUTSIDE arrival of the latest
    close: when the queue's clock reaches it, the store gains the close, as the 2026-12-02
    ``ledger-refresh`` compute did, whatever the derive's own writer does."""
    trace: list[ClaimRecord] = []
    for _ in range(max_iterations):
        if queue.status not in ("pending", "failed_retry"):
            return trace
        assert queue.next_attempt_at is not None
        queue.now = max(queue.now, queue.next_attempt_at)
        if arrival is not None and queue.now >= arrival and not store.has_latest:
            store.land_latest()
        claimed = queue.claim()
        job: dict[str, Any] = {
            "id": claimed["id"],
            "kind": "derive_broker_dailies",
            "attempts": claimed["attempts"],
            "max_attempts": claimed["max_attempts"],
            "claim_token": claimed["claim_token"],
        }
        job["api_key_id" if key_mode else "strategy_id"] = "key-sw" if key_mode else "strat-sw"
        result, capture = await run_claim(
            cal=cal,
            now=queue.now,
            job=job,
            store=store,
            writer=writer,
            queue=queue,
            key_mode=key_mode,
            bills=bills,
            total_eq=total_eq,
        )
        trace.append(
            ClaimRecord(
                instant=queue.now,
                attempts=claimed["attempts"],
                outcome=result.outcome,
                error_message=result.error_message,
                error_kind=result.error_kind,
                capture=capture,
                defer_calls=[p for n, p in capture.rpc_calls if n == "defer_compute_job"],
                claim_token=claimed["claim_token"],
            )
        )
        if result.outcome == DispatchOutcome.DONE:
            queue.done()
        elif result.outcome == DispatchOutcome.FAILED:
            queue.fail(result.error_message, result.error_kind)
        else:
            # DEFERRED: the defer RPC already moved the row. A row still running means the worker
            # lost ownership of it (the fence raised), and the loop stops there.
            if queue.status == "running":
                return trace
    if queue.status not in ("pending", "failed_retry"):
        return trace
    raise AssertionError(
        f"drive: the {max_iterations}-iteration cap was reached with the row {queue.status} at "
        f"{queue.now.isoformat()} (attempts {queue.attempts})"
    )

