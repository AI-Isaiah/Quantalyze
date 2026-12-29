"""Phase 262 OKXREACHGUARD part 3 - a refused derive keeps the balance reading it already made.

Founder ruling 2026-11-28, verbatim choice: "Urgent phase now (Recommended)". Scope item (3):
"Save the balance reading before a refusal".

Why the mark must be stored BEFORE a refusal
--------------------------------------------
``run_derive_broker_dailies_job`` reads the account's equity first and only then crawls realized
P&L, funding and flows. Each of those later reads can refuse the derive by name or raise (a
truncated bills walk, a funding page ceiling, a bills timeout, a venue rate limit). The NAV mark of
the UTC day that just closed is write-once and is built from the equity read already made, and a
CLOSED day can never be re-marked from a live balance. Until this phase the mark was written at the
shared tail, after every one of those reads, so each refused night left a permanent hole (the three
missing marks 2026-11-24..11-26 on the founder's account). The ccxt branch (OKX, Bybit, Binance) now
calls the writer once, right after its equity read, and the tail skips its own call when that ran.

What each class pins, and how it can fail
-----------------------------------------
``TestARefusedDeriveKeepsItsMark``: for a realized-read refusal, a funding-read refusal, a bills
timeout, a rate limit, a key-mode refusal and a Bybit or Binance refusal, the derive ends in its
usual refusal outcome AND exactly one mark was handed to ``write_nav_mark`` for the closed day.
Fails (0 writes) if the writer is only called at the tail, or if the early call is dropped.
``TestARetryAfterTheEarlyWriteKeepsTheStoredMark``: a same-day retry of an OKX key whose first attempt
stored the mark. An untrustworthy new read records no refusal and echoes the stored row; a good new
read leaves the stored row as the mark with one writer call; a database error on the early write
bubbles out of the job (the worker retries it) instead of being swallowed.
``TestOneWritePerDerive``: a clean derive writes the mark once, and a refused mark is recorded once
and never fails the derive. Fails (2 writes, 2 refusal records) if the tail call also runs after the
early one.

Oracle rule: the clock is a literal instant (2026-11-27 05:30Z) and the expected mark day is typed as
the literal ``2026-11-26``, never computed by ``mark_day_for``. The write spy is a function-scoped
recorder on ``services.job_worker.write_nav_mark``, so the tests see what the derive hands the writer
and need no database.

PROOF-01 (each guard neutered ALONE from a byte backup, its named arms go RED, restored, GREEN)
------------------------------------------------------------------------------------------------
| id | guard | neuter | arms that go RED |
|----|-------|--------|------------------|
| N1 | the early call in the ccxt branch | delete its two statements | the six refusal/raise arms |
| N2 | the ``_nav_mark_written_early`` tail guard | make the guard's condition ``True`` | both ``TestOneWritePerDerive`` arms |
| N3 | the OKX stored-mark check in the refused-mark branch of the writer | append ``and False`` to its ``if`` | the untrustworthy-retry arm |
| N4 | the ``_nav_mark_written_early`` tail guard (again) | make the guard's condition ``True`` | both ``TestOneWritePerDerive`` arms and the good-retry arm |
| N5 | the early write bubbling a database error | wrap the early call in ``try/except Exception: pass`` | the database-error arm |
"""
from __future__ import annotations

import asyncio
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import ccxt
import pandas as pd
import pytest

from services import job_worker, nav_marks
from services.exchange_pagination import PaginationCeilingExceeded
from services.job_worker import DispatchOutcome, run_derive_broker_dailies_job
from tests.test_derive_broker_dailies_dualmode import _build_ctx
from tests.test_nav_marks_derive_apply import (
    KEY,
    STRATEGY,
    USER,
    StrategyDb,
    route_csv,
    series,
)
from tests.test_nav_marks_writer import route_marks

#: The derive's clock: 05:30Z on the 27th, so the closed (labelled) day is the literal 26th.
NOW = datetime(2026, 11, 27, 5, 30, tzinfo=timezone.utc)
MARK_DAY = "2026-11-26"
EQUITY = 100000.0

#: Each venue's refusal flag on the realized read (``daily_pnl_read_verdict``).
REFUSAL_FLAG = {
    "okx": "daily_pnl_truncated_okx",
    "bybit": "daily_pnl_truncated_bybit",
    "binance": "daily_pnl_binance_income_fallback",
}

_CLEAN_RETURNS = {
    "2026-11-20": 0.01, "2026-11-21": -0.005, "2026-11-22": 0.002,
    "2026-11-23": 0.003, "2026-11-24": 0.004, "2026-11-25": 0.001,
}


@dataclass
class Run:
    """What one derive did: its result (or the rate-limit it raised), every capture, both spies."""

    result: Any = None
    raised: BaseException | None = None
    capture: dict[str, Any] = field(default_factory=dict)
    db: StrategyDb = field(default_factory=StrategyDb)
    writes: list[dict[str, Any]] = field(default_factory=list)
    refusal_record: AsyncMock = field(default_factory=AsyncMock)


async def _derive_okx_like(
    monkeypatch: pytest.MonkeyPatch,
    *,
    venue: str = "okx",
    equity: float = EQUITY,
    balance_error: bool = False,
    realized_flags: dict[str, Any] | None = None,
    funding_raises: BaseException | None = None,
    trades_raises: BaseException | None = None,
    key_mode: bool = False,
    stored_mark: dict[str, Any] | None = None,
    write_raises: BaseException | None = None,
) -> Run:
    """Run the real derive for one OKX, Bybit or Binance key up to and past the equity read.

    A private COPY of ``derive_ccxt_strategy``'s patch list, with these changes: the realized read
    records ``realized_flags`` through ``services.exchange._record_dq_flag`` inside the awaited call
    (where ``fetch_daily_pnl`` records them) or raises ``trades_raises``; the venue's funding
    fetcher raises ``funding_raises``; the option check and the Bybit/Binance marked-equity read
    are patched so the mark is built from the wallet read; ``_utc_now`` is ``NOW``. The writer is a
    recording spy that returns the row it was handed, like conftest's default, except that it is
    write-once like the real writer: a ``stored_mark`` row seeded for the closed day is what it
    returns, and ``write_raises`` makes it raise (a database error on the write)."""
    import services.exchange as ex

    run = Run()
    ctx, run.capture = _build_ctx(
        key_row={"id": KEY, "exchange": venue, "user_id": USER},
        strategy_row=None if key_mode else {"id": STRATEGY, "user_id": USER},
    )
    route_marks(ctx, run.db)
    if not key_mode:
        route_csv(ctx, run.db)
    if stored_mark is not None:
        run.db.marks[(KEY, MARK_DAY)] = dict(stored_mark)
    ex.get_and_clear_last_dq_flags()
    ex.get_and_clear_last_unit_switch_read()
    ex.get_and_clear_last_okx_ccy_share()

    async def _realized_read(*_a: Any, **_k: Any) -> list[dict[str, Any]]:
        if trades_raises is not None:
            raise trades_raises
        for flag, value in (realized_flags or {}).items():
            ex._record_dq_flag(flag, value)
        return []

    def _funding_for(name: str) -> AsyncMock:
        if name == venue and funding_raises is not None:
            return AsyncMock(side_effect=funding_raises)
        return AsyncMock(return_value=[])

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
    meta = {"used_heuristic_capital": False, "series_completeness": "fill_derived_unproven"}

    patches = [
        patch("services.job_worker._exchange_preflight", new=AsyncMock(return_value=ctx)),
        patch("services.job_worker._allocator_key_preflight", new=AsyncMock(return_value=ctx)),
        patch("services.job_worker.fetch_all_trades", new=AsyncMock(side_effect=_realized_read)),
        # Review 264 M4: the channel the real walk fills (empty when no transfer bill); an unset
        # channel on OKX is refused by the derive.
        patch("services.job_worker.get_and_clear_last_okx_transfer_read", new=lambda: ()),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch(
            "services.exchange.fetch_account_equity_and_upnl_usd",
            new=AsyncMock(return_value=(equity, balance_error, 0.0, False)),
        ),
        patch("services.funding_fetch.fetch_funding_okx", new=_funding_for("okx")),
        patch("services.funding_fetch.fetch_funding_binance", new=_funding_for("binance")),
        patch("services.funding_fetch.fetch_funding_bybit", new=_funding_for("bybit")),
        patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=AsyncMock(return_value=[])),
        patch("services.job_worker.fetch_bybit_unified_flows", new=AsyncMock(return_value=([], []))),
        patch("services.job_worker._resolve_ccxt_flow_price_index", new=AsyncMock(return_value={})),
        patch(
            "services.ccxt_flows.ccxt_rows_to_dated_flows",
            new=MagicMock(side_effect=lambda *_a, **_k: []),
        ),
        patch(
            "services.broker_dailies.combine_realized_and_funding",
            new=MagicMock(return_value=(series(_CLEAN_RETURNS), dict(meta))),
        ),
        patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        patch("services.job_worker._utc_now", new=MagicMock(return_value=NOW)),
        patch("services.job_worker._stamp_429", new=AsyncMock()),
        patch("services.job_worker._record_nav_mark_refusal", new=run.refusal_record),
        patch(
            "services.job_worker._read_okx_option_refusal_once_per_day",
            new=AsyncMock(return_value=None),
        ),
        patch(
            "services.job_worker._read_marked_equity_once_per_day",
            new=AsyncMock(return_value=(None, (equity, 0.0, equity), NOW)),
        ),
    ]
    job: dict[str, Any] = {"id": "j", "kind": "derive_broker_dailies"}
    job.update({"api_key_id": KEY} if key_mode else {"strategy_id": STRATEGY})
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        try:
            run.result = await run_derive_broker_dailies_job(job)
        except ccxt.RateLimitExceeded as exc:
            run.raised = exc
    return run


def _assert_one_mark_for_the_closed_day(run: Run, *, venue: str, key_id: str = KEY) -> None:
    """Exactly one write, for the literal closed day, read at the equity read's instant."""
    assert len(run.writes) == 1, (
        f"expected exactly one mark written before the refusal, saw {len(run.writes)}"
    )
    (write,) = run.writes
    assert write["read"].venue == venue
    assert write["read"].mark_day.isoformat() == MARK_DAY
    assert write["read"].nav_usd == EQUITY
    assert write["read"].marked_at == NOW
    assert write["api_key_id"] == key_id
    assert write["allocator_id"] == USER


class TestARefusedDeriveKeepsItsMark:
    @pytest.mark.asyncio
    async def test_a_realized_read_refusal_after_the_equity_read_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_okx_like(
            monkeypatch, venue="okx", realized_flags={REFUSAL_FLAG["okx"]: True}
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        _assert_one_mark_for_the_closed_day(run, venue="okx")
        assert run.db.csv_upserts == [] and run.db.csv_deletes == [], (
            "a refused derive writes no series"
        )

    @pytest.mark.asyncio
    async def test_a_funding_read_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_okx_like(
            monkeypatch, venue="okx", funding_raises=PaginationCeilingExceeded("ceiling")
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "permanent"
        assert "funding_truncated" in run.result.error_message
        _assert_one_mark_for_the_closed_day(run, venue="okx")

    @pytest.mark.asyncio
    async def test_a_bills_timeout_stores_the_mark(self, monkeypatch: pytest.MonkeyPatch) -> None:
        run = await _derive_okx_like(monkeypatch, venue="okx", trades_raises=asyncio.TimeoutError())
        assert run.result.outcome == DispatchOutcome.FAILED
        assert run.result.error_kind == "transient"
        _assert_one_mark_for_the_closed_day(run, venue="okx")

    @pytest.mark.asyncio
    async def test_a_rate_limit_stores_the_mark(self, monkeypatch: pytest.MonkeyPatch) -> None:
        run = await _derive_okx_like(
            monkeypatch,
            venue="okx",
            realized_flags={
                "daily_pnl_fetch_error": True,
                "daily_pnl_fetch_error_class": "RateLimitExceeded",
            },
        )
        assert isinstance(run.raised, ccxt.RateLimitExceeded)
        assert run.result is None
        _assert_one_mark_for_the_closed_day(run, venue="okx")

    @pytest.mark.asyncio
    async def test_a_key_mode_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_okx_like(
            monkeypatch, venue="okx", key_mode=True, realized_flags={REFUSAL_FLAG["okx"]: True}
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        _assert_one_mark_for_the_closed_day(run, venue="okx", key_id=KEY)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("venue", ["bybit", "binance"])
    async def test_a_bybit_or_binance_refusal_stores_the_mark(
        self, monkeypatch: pytest.MonkeyPatch, venue: str
    ) -> None:
        run = await _derive_okx_like(
            monkeypatch, venue=venue, realized_flags={REFUSAL_FLAG[venue]: True}
        )
        assert run.result.outcome == DispatchOutcome.FAILED
        _assert_one_mark_for_the_closed_day(run, venue=venue)


class TestOneWritePerDerive:
    @pytest.mark.asyncio
    async def test_a_clean_derive_writes_the_mark_once(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_okx_like(monkeypatch, venue="okx")
        assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
        assert len(run.writes) == 1, (
            f"the early call stored the mark, so the tail must not write it again: {len(run.writes)}"
        )
        run.refusal_record.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_a_refused_mark_is_recorded_once(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """A balance error refuses the MARK, never the derive (Pitfall 7), and the refusal is
        recorded once, not once by the early call and again by the tail."""
        run = await _derive_okx_like(monkeypatch, venue="okx", balance_error=True)
        assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
        assert run.writes == []
        assert run.refusal_record.await_count == 1


#: A mark the first attempt of the day already stored: its nav differs from every later read's.
STORED_NAV = 90000.0
STORED_MARK = {
    "api_key_id": KEY,
    "mark_day": MARK_DAY,
    "marked_at": "2026-11-27T01:00:00+00:00",
    "venue": "okx",
    "nav_usd": STORED_NAV,
    "open_pnl_usd": 0.0,
    "nav_native": None,
    "native_unit": None,
    "open_pnl_native": None,
    "price_day": None,
}


def _key_inputs_payload(run: Run) -> dict[str, Any]:
    rows = [
        u[1]["payload"]
        for u in run.capture["upserts"]
        if u[0] == "allocator_equity_derived" and str(u[1].get("kind", "")).startswith("key_inputs:")
    ]
    assert len(rows) == 1, f"expected one key_inputs upsert, got {run.capture['upserts']!r}"
    payload: dict[str, Any] = rows[0]
    return payload


class TestARetryAfterTheEarlyWriteKeepsTheStoredMark:
    """The early write of attempt 1 stored the day's mark; attempt 2 is a retry the same UTC day."""

    @pytest.mark.asyncio
    async def test_an_untrustworthy_retry_read_records_no_refusal_and_returns_the_stored_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_okx_like(
            monkeypatch, venue="okx", key_mode=True, balance_error=True, stored_mark=STORED_MARK
        )
        assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
        run.refusal_record.assert_not_awaited()
        assert run.writes == [], "a refused read hands the writer nothing"
        payload = _key_inputs_payload(run)
        assert "nav_mark_refusal" not in payload, "the day's mark is stored, so nothing was refused"
        assert payload["nav_mark"]["nav_usd"] == STORED_NAV

    @pytest.mark.asyncio
    async def test_a_good_retry_read_leaves_the_stored_row_as_the_mark(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        run = await _derive_okx_like(
            monkeypatch, venue="okx", key_mode=True, stored_mark=STORED_MARK
        )
        assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
        assert len(run.writes) == 1, "the early call writes once; the tail does not write again"
        run.refusal_record.assert_not_awaited()
        payload = _key_inputs_payload(run)
        assert payload["nav_mark"]["nav_usd"] == STORED_NAV, "the stored row, not this read"
        assert run.db.marks[(KEY, MARK_DAY)]["nav_usd"] == STORED_NAV
        assert "nav_mark_refusal" not in payload

    @pytest.mark.asyncio
    async def test_a_database_error_on_the_early_write_is_not_swallowed(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The writer's contract: a DATABASE error bubbles out of the job (the worker retries it), it
        is neither turned into a refusal nor swallowed into a DONE derive with no mark."""
        boom = nav_marks.NavMarkError("database write failed")
        with pytest.raises(nav_marks.NavMarkError, match="database write failed"):
            await _derive_okx_like(monkeypatch, venue="okx", write_raises=boom)
