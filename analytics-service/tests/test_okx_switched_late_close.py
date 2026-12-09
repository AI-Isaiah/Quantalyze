"""Phase 270 SWITCHEDKEYS plan 01 (DEBT-03): a switched OKX key's nightly derive ends ``done`` when the
latest completed day's BTC close lands LATE.

The defect (CONTEXT SC-1, 2026-12-02, key prefix ``dd0876fa``). The nightly enqueues the derive at
00:40Z. While the latest completed day's BTC close is not stored, ``build_switched_series`` refuses
``switch_anchor_unpriced`` (transient) and the queue's budget (3 attempts, 30 s then 2 min backoff,
``mark_compute_job_failed``) runs out about 2.5 minutes later. That night the benchmark refresh had
failed (both public sources answered no usable close); the close was written at 01:49:35Z by a
later compute's cache miss, 47 minutes after the key's derive ended ``failed_final``.

Every arm drives the REAL ``dispatch`` through ``tests/fixtures/okx_switched_late_close_harness.py``:
a fake queue that restates the SQL attempt accounting, a closes store that changes between claims,
a writer stub and a pinned clock.

Oracle rule. The expected ``csv_daily_returns`` rows come from an ON-TIME run of the same account
(one claim at 00:40Z with the full store), never from the code under test.

New ``job_worker`` symbols are read as ``job_worker.<name>`` INSIDE test bodies, never imported at the
top, so this file collects on pre-fix code: the pre-fix run (PROOF-01 N0) is then an assertion failure
of the arm itself and not a collection error.

Arms are module-level functions selected by NODE ID, for example
``tests/test_okx_switched_late_close.py::test_late_close``. Never select one by a bare ``-k`` word:
``-k`` also matches substrings of the module FILE NAME, so ``-k late_close`` selects every test here.

PROOF-01 (recorded in the plan SUMMARYs; backups restored with ``cp``, ``cmp`` silent). N0 is the
unmodified ``job_worker.py`` (plan 270-01); plan 270-02 records N0b and N1-N24, one node id each
(``...`` is ``tests/test_okx_switched_late_close.py``):

| id | neuter / edit | expected RED node id |
|---|---|---|
| N0 | the unmodified pre-fix ``job_worker.py`` | ``...::test_late_close`` |
| N0b | the pre-fix ``job_worker.py`` | ``...::test_writer_lands[at_first_claim]``, ``...::test_transfer``, ``...::test_never_arrives``, ``...::test_late_close_strategy`` |
| N1 | late-close branch disabled | ``...::test_late_close`` |
| N2 | cutoff effectively infinite | ``...::test_never_arrives`` |
| N3 | writer call deleted | ``...::test_writer_lands[at_first_claim]`` |
| N4 | sentinel checked after the generic str branch | ``...::test_no_marker`` |
| N5 | writer failure fatal (broad except removed) | ``...::test_writer_fails[raises]`` |
| N6 | venue text logged (``str(exc)``) | ``...::test_writer_fails[raises]`` |
| N7 | re-read not applied | ``...::test_writer_lands[at_first_claim]`` |
| N8 | branch placed after the held-transfer loop | ``...::test_transfer`` |
| N9 | anchor token read as the sentinel | ``...::test_anchor`` |
| N10 | fence not classified | ``...::test_lost_ownership`` |
| N11 | genuine defer failure swallowed | ``...::test_defer_failure_reraises`` |
| N12 | empty store reaches the writer | ``...::test_empty_store`` |
| N13 | sentinel made a transient token | ``...::test_sentinel_constants`` |
| N14 | census row deleted | ``tests/test_benchmark_since_census.py`` |
| N15 | queue model vs ``baseline.sql`` (31 s) | ``...::test_queue_model_pins_baseline`` |
| N16 | status bridge skipped | ``...::test_late_close_strategy`` |
| N17 | writer bound removed | ``...::test_writer_fails[times_out]`` |
| N18 | Sentry capture removed | ``...::test_writer_fails[programming_error]`` |
| N19 | claim token dropped from the defer | ``...::test_defer_payload`` |
| N20 | defer reason altered | ``...::test_defer_payload`` |
| N21 | defer interval changed | ``...::test_sentinel_constants`` |
| N22 | writer bound changed | ``...::test_sentinel_constants`` |
| N23 | cutoff day shifted | ``...::test_sentinel_constants`` |
| N24 | a late-path-only change of ``closes_by_day`` on the latest day | ``...::test_transfer_writer_lands`` |
| N24b | a late-path-only rescale of ``closes`` (what the anchor reads) | ``...::test_writer_lands[at_first_claim]`` (the two-run oracle) |

The arms (node ids), each owned by one behaviour so a neuter names the arm that must go RED:

- ``tests/test_okx_switched_late_close.py::test_late_close``: the close lands from outside at
  01:49:35Z, after today's budget; DONE after five deferrals, attempts 1 (RED arm A).
- ``tests/test_okx_switched_late_close.py::test_writer_lands[at_first_claim]`` and
  ``...::test_writer_lands[after_sources_return]``: the derive's own writer call lands it (RED arm C).
- ``tests/test_okx_switched_late_close.py::test_never_arrives``: the window is bounded; loud ending at
  06:12:30Z (RED arm B).
- ``tests/test_okx_switched_late_close.py::test_transfer``: a transfer on the latest day defers, then
  resolves (D-A).
- ``tests/test_okx_switched_late_close.py::test_transfer_writer_lands``: the same transfer, priced at
  the close the derive's own writer landed (the DONE claim goes through the branch's re-read).
- ``tests/test_okx_switched_late_close.py::test_late_close_strategy``: strategy mode bridges each defer.
- plan 270-02, the boundaries: ``::test_anchor`` (an anchor cause keeps today's refusal, never defers),
  ``::test_empty_store`` (D-B), ``::test_writer_fails[raises|times_out|programming_error]``,
  ``::test_lost_ownership``, ``::test_defer_failure_reraises``, ``::test_defer_payload``,
  ``::test_no_marker``, ``::test_sentinel_constants``, ``::test_queue_model_pins_baseline``.
"""
from __future__ import annotations

import copy
import logging
import re
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import services.job_worker as job_worker
from services.benchmark import BenchmarkCacheWriteError
from services.job_worker import DispatchOutcome, DispatchResult
from services.unit_switch import UNIT_SWITCH_REFUSALS
from tests._scan_helpers import _repo_root
from tests.fixtures.okx_switched_late_close_harness import (
    ClaimRecord,
    ClosesStore,
    FakeQueue,
    QueueRpcError,
    SQL_BACKOFF_AFTER_FIRST,
    SQL_BACKOFF_AFTER_SECOND,
    SQL_DEFER_CAP_SECONDS,
    SQL_MAX_ATTEMPTS,
    WriterStub,
    at,
    drive,
    run_claim,
)
from tests.fixtures.okx_unit_switch_derive_harness import (
    Calendar,
    SwitchedDeriveCapture,
    founder_bills,
)
from tests.test_okx_transfer_flows_switched import BTC_MOVED, _transfer

SWITCH_MESSAGE = (
    "derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; "
    "unit switch: switch_anchor_unpriced)"
)

def _describe(queue: FakeQueue, trace: list[ClaimRecord]) -> str:
    return (
        f"status={queue.status} attempts={queue.attempts} at={queue.now.isoformat()} "
        f"last_error={queue.last_error!r} claims="
        f"{[(r.instant.strftime('%H:%M:%S'), r.outcome.value) for r in trace]}"
    )


def _rows(record: ClaimRecord) -> dict[str, float]:
    return {str(r["date"]): float(r["daily_return"]) for r in record.capture.csv_rows}


def _key_inputs(record: ClaimRecord) -> Any:
    """The payload of the key's stored ``key_inputs:`` row (the flows and segments the key was derived
    from), minus the two instants that legitimately differ between a late and an on-time run: the
    wall-clock ``anchor_asof`` and the nav mark's ``marked_at``."""
    (row,) = [
        payload
        for name, payload, _conflict in record.capture.upserts
        if name == "allocator_equity_derived" and str(payload["kind"]).startswith("key_inputs:")
    ]
    payload = copy.deepcopy(row["payload"])
    payload.pop("anchor_asof", None)
    if isinstance(payload.get("nav_mark"), dict):
        payload["nav_mark"].pop("marked_at", None)
    return payload


async def _on_time_oracle(cal: Calendar) -> tuple[dict[str, float], Any]:
    """The two-run oracle: one claim at 00:40Z with the FULL store, the writer never needed. Returns
    the csv rows and the stored key inputs a late finish must equal."""
    store = ClosesStore(cal)
    store.land_latest()
    queue = FakeQueue(now=at(cal, 0, 40))
    trace = await drive(
        cal=cal, queue=queue, store=store, writer=WriterStub(store, lambda: queue.now)
    )
    assert queue.status == "done" and len(trace) == 1, _describe(queue, trace)
    rows = _rows(trace[0])
    assert rows, "the on-time oracle run wrote no csv_daily_returns rows"
    return rows, _key_inputs(trace[0])


async def test_late_close() -> None:
    """The close reaches the store at 01:49:35Z, after today's three-attempt budget ran out at
    00:42:30Z, from OUTSIDE the derive (the writer stays down). The job ends ``done`` with one
    attempt, after deferrals that burn none."""
    cal = Calendar.now()
    arrival = at(cal, 1, 49, 35)
    enqueued = at(cal, 0, 40)

    # Vacuity fence: the arrival is later than the third attempt under today's backoff, computed from
    # the fake queue's own constants, so the arm cannot pass on today's scheduling.
    third_attempt = enqueued + SQL_BACKOFF_AFTER_FIRST + SQL_BACKOFF_AFTER_SECOND
    assert third_attempt == at(cal, 0, 42, 30)
    assert arrival > third_attempt, "the arrival must outlast today's retry budget"

    store = ClosesStore(cal)
    queue = FakeQueue(now=enqueued)
    writer = WriterStub(store, lambda: queue.now)
    trace = await drive(cal=cal, queue=queue, store=store, writer=writer, arrival=arrival)

    assert queue.status == "done", (
        "test_late_close: the late close ended the night "
        f"{_describe(queue, trace)} (expected done after deferrals)"
    )
    assert queue.attempts == 1, f"test_late_close: a defer burned an attempt: {_describe(queue, trace)}"
    assert [r.outcome for r in trace] == [DispatchOutcome.DEFERRED] * 5 + [DispatchOutcome.DONE], (
        f"test_late_close: {_describe(queue, trace)}"
    )
    assert [r.instant for r in trace] == [
        at(cal, 0, 40),
        at(cal, 0, 55),
        at(cal, 1, 10),
        at(cal, 1, 25),
        at(cal, 1, 40),
        at(cal, 1, 55),
    ], f"test_late_close: {_describe(queue, trace)}"
    for record in trace[:5]:
        (payload,) = record.defer_calls
        assert payload["p_defer_seconds"] == 900, payload
        assert payload["p_reason"] == "switch_close_pending", payload
        assert payload["p_claim_token"] == record.claim_token, payload
        assert not record.capture.csv_rows, "a deferred claim wrote csv_daily_returns rows"
    assert not any(r.outcome == DispatchOutcome.FAILED for r in trace), _describe(queue, trace)

    # The two-run oracle: the late finish writes the rows an on-time finish of the same account does.
    on_time_rows, on_time_inputs = await _on_time_oracle(cal)
    assert _rows(trace[-1]) == on_time_rows, "test_late_close: late rows differ from on-time rows"
    assert _key_inputs(trace[-1]) == on_time_inputs, "test_late_close: late key inputs differ from on-time"


@pytest.mark.parametrize(
    "up_from",
    [
        pytest.param((0, 40, 0), id="at_first_claim"),
        pytest.param((1, 49, 35), id="after_sources_return"),
    ],
)
async def test_writer_lands(up_from: tuple[int, int, int]) -> None:
    """The derive's OWN writer call lands the close (the outside store never gains it): at the very
    first claim, or once the sources answer again at 01:49:35Z. Success is judged by the re-read, the
    closes are rebound before the split, and the rows equal an on-time finish's."""
    cal = Calendar.now()
    store = ClosesStore(cal)
    queue = FakeQueue(now=at(cal, 0, 40))
    writer = WriterStub(store, lambda: queue.now, up_from=at(cal, *up_from))
    trace = await drive(cal=cal, queue=queue, store=store, writer=writer)

    assert queue.status == "done", f"test_writer_lands[{up_from}]: {_describe(queue, trace)}"
    assert queue.attempts == 1, f"test_writer_lands[{up_from}]: {_describe(queue, trace)}"
    assert len(writer.calls) == len(trace), "the writer is awaited once per claim"
    for call in writer.calls:
        assert call.args == ("BTC",), call
        assert call.kwargs == {
            "days": 2,
            "since": date.fromisoformat(cal.day(1)),
            "require_persist": True,
        }, call
    assert trace[-1].capture.closes_reads == 2, "the closes are read, then re-read after the writer"
    if up_from == (0, 40, 0):
        assert [r.outcome for r in trace] == [DispatchOutcome.DONE], _describe(queue, trace)
        assert trace[0].defer_calls == []
    else:
        assert [r.outcome for r in trace] == [DispatchOutcome.DEFERRED] * 5 + [DispatchOutcome.DONE], (
            f"test_writer_lands[{up_from}]: {_describe(queue, trace)}"
        )
        assert trace[-1].instant == at(cal, 1, 55)
    on_time_rows, on_time_inputs = await _on_time_oracle(cal)
    assert _rows(trace[-1]) == on_time_rows, "late rows differ from on-time rows"
    assert _key_inputs(trace[-1]) == on_time_inputs, "late key inputs differ from on-time"


async def test_never_arrives() -> None:
    """Neither the store nor the writer ever gets the close. Every claim before the 06:00Z cutoff is
    DEFERRED (22 from 00:40Z); the claims at or after it end exactly as today, loud: transient, 30 s
    then 2 min backoff, ``failed_final`` after 3 attempts by 06:12:30Z with today's message."""
    cal = Calendar.now()
    store = ClosesStore(cal)
    queue = FakeQueue(now=at(cal, 0, 40))
    writer = WriterStub(store, lambda: queue.now)
    trace = await drive(cal=cal, queue=queue, store=store, writer=writer)
    where = f"test_never_arrives: {_describe(queue, trace)}"

    cutoff = at(cal, 6)
    before = [r for r in trace if r.instant < cutoff]
    after = [r for r in trace if r.instant >= cutoff]
    assert len(before) == 22 and all(r.outcome == DispatchOutcome.DEFERRED for r in before), where
    assert [r.instant for r in after] == [at(cal, 6, 10, 0), at(cal, 6, 10, 30), at(cal, 6, 12, 30)], where
    for record in after:
        assert record.outcome == DispatchOutcome.FAILED, where
        assert record.error_kind == "transient", where
        assert record.error_message == SWITCH_MESSAGE, where
        assert record.defer_calls == [], "no defer call at or after the cutoff"
    assert queue.status == "failed_final" and queue.attempts == 3, where
    assert queue.last_error == SWITCH_MESSAGE, where
    assert len(writer.calls) == 25 == len(trace), where


async def test_transfer() -> None:
    """D-A. A held -0.5 BTC transfer dated on the latest completed day, whose close is late: today it
    is refused permanently as ``coin_segment_unpriced``; now it defers and ends DONE with the
    transfer valued at that day's close, the close the store gained."""
    cal = Calendar.now()
    bills = [*founder_bills(cal), _transfer(70, cal, 1, f"-{BTC_MOVED}")]
    store = ClosesStore(cal)
    queue = FakeQueue(now=at(cal, 0, 40))
    writer = WriterStub(store, lambda: queue.now)
    trace = await drive(
        cal=cal, queue=queue, store=store, writer=writer, arrival=at(cal, 1, 49, 35), bills=bills
    )
    where = f"test_transfer: {_describe(queue, trace)}"
    assert queue.status == "done", where
    assert any(r.outcome == DispatchOutcome.DEFERRED for r in trace), where
    (row,) = [
        payload
        for name, payload, _conflict in trace[-1].capture.upserts
        if name == "allocator_equity_derived" and str(payload["kind"]).startswith("key_inputs:")
    ]
    on_day = [f for f in row["payload"]["flows"] if f["utc_day_iso"] == cal.day(1)]
    assert len(on_day) == 1, row["payload"]["flows"]
    assert on_day[0]["usd_signed"] == pytest.approx(-BTC_MOVED * store.latest_close, rel=1e-9), where


async def test_transfer_writer_lands() -> None:
    """D-A, the writer's own landing. The same held transfer on the latest completed day, but the
    derive's OWN writer lands the close at the first claim: the DONE claim reaches the held-transfer
    loop through the branch's re-read, so the transfer is valued at the close the writer stored.
    (In ``test_transfer`` the close is already stored when the DONE claim runs, so a value changed
    only on the late path cannot show there.)"""
    cal = Calendar.now()
    bills = [*founder_bills(cal), _transfer(70, cal, 1, f"-{BTC_MOVED}")]
    store = ClosesStore(cal)
    queue = FakeQueue(now=at(cal, 0, 40))
    writer = WriterStub(store, lambda: queue.now, always_up=True)
    trace = await drive(cal=cal, queue=queue, store=store, writer=writer, bills=bills)
    where = f"test_transfer_writer_lands: {_describe(queue, trace)}"
    assert queue.status == "done" and len(trace) == 1 and len(writer.calls) == 1, where
    on_day = [f for f in _key_inputs(trace[0])["flows"] if f["utc_day_iso"] == cal.day(1)]
    assert len(on_day) == 1, where
    assert on_day[0]["usd_signed"] == pytest.approx(-BTC_MOVED * store.latest_close, rel=1e-9), where


async def test_late_close_strategy() -> None:
    """Strategy mode reaches the same branch. A deferred claim calls the status bridge with the
    deferred job as trigger, so the strategy reads ``computing`` while the close is pending (RESEARCH
    A2, accepted); the job still ends DONE once the close lands."""
    cal = Calendar.now()
    store = ClosesStore(cal)
    queue = FakeQueue(now=at(cal, 0, 40))
    writer = WriterStub(store, lambda: queue.now)
    trace = await drive(
        cal=cal, queue=queue, store=store, writer=writer, arrival=at(cal, 1, 49, 35), key_mode=False
    )
    where = f"test_late_close_strategy: {_describe(queue, trace)}"
    assert queue.status == "done", where
    deferred = [r for r in trace if r.outcome == DispatchOutcome.DEFERRED]
    assert len(deferred) == 5, where
    for record in deferred:
        bridge = record.capture.status_bridge  # type: ignore[attr-defined]
        bridge.assert_awaited_once_with("strat-sw", trigger_job_id=queue.job_id)
    done_bridge = trace[-1].capture.status_bridge  # type: ignore[attr-defined]
    done_bridge.assert_not_awaited()


# --- plan 270-02: the boundary arms ------------------------------------------------------------------

JOB_LOGGER = "quantalyze.analytics.job_worker"
# A unique literal standing in for a venue message (never a real host, key or id): it must reach no log
# line, no RPC payload and no result field.
VENUE_MARKER = "venue-msg-marker-270x7f3a9c"


async def _one_claim(
    *,
    store: ClosesStore,
    writer: WriterStub | None = None,
    queue: FakeQueue | None = None,
    cal: Calendar | None = None,
) -> tuple[DispatchResult, SwitchedDeriveCapture, FakeQueue, WriterStub]:
    """One claim at 00:40Z through the real ``dispatch``; the queue applies a defer, nothing else."""
    cal = cal or Calendar.now()
    queue = queue or FakeQueue(now=at(cal, 0, 40))
    writer = writer or WriterStub(store, lambda: queue.now)
    claimed = queue.claim()
    job: dict[str, Any] = {
        "id": claimed["id"],
        "kind": "derive_broker_dailies",
        "attempts": claimed["attempts"],
        "max_attempts": claimed["max_attempts"],
        "claim_token": claimed["claim_token"],
        "api_key_id": "key-sw",
    }
    result, capture = await run_claim(
        cal=cal, now=queue.now, job=job, store=store, writer=writer, queue=queue
    )
    return result, capture, queue, writer


def _rpc_names(capture: SwitchedDeriveCapture) -> list[str]:
    return [name for name, _payload in capture.rpc_calls]


async def test_anchor() -> None:
    """An ANCHOR cause (no usable live equity) with the latest close also missing keeps today's
    transient refusal on every claim: the writer is never awaited, no claim reads the closes, nothing
    defers. The cause is decided by the predicate, never by the ``switch_anchor_unpriced`` token."""
    cal = Calendar.now()
    store = ClosesStore(cal)
    queue = FakeQueue(now=at(cal, 0, 40))
    writer = WriterStub(store, lambda: queue.now)
    trace = await drive(cal=cal, queue=queue, store=store, writer=writer, total_eq="0")
    where = f"test_anchor: {_describe(queue, trace)}"
    assert len(trace) == 3 and all(r.outcome == DispatchOutcome.FAILED for r in trace), where
    for record in trace:
        assert record.error_kind == "transient", where
        assert record.error_message == SWITCH_MESSAGE, where
        assert record.capture.closes_reads == 0, where
        assert record.defer_calls == [], where
    assert queue.status == "failed_final" and queue.attempts == 3, where
    assert queue.now == at(cal, 0, 42, 30), where
    assert writer.calls == [], "the anchor cause never reaches the writer"


async def test_empty_store() -> None:
    """D-B. The store answers and holds no usable close at all: nothing can price the anchor, so
    today's transient refusal stands, the writer is never awaited and nothing defers."""
    cal = Calendar.now()
    store = ClosesStore(cal)
    store.series = None
    result, capture, _queue, writer = await _one_claim(store=store, cal=cal)
    assert result.outcome == DispatchOutcome.FAILED, result
    assert result.error_kind == "transient", result
    assert result.error_message == SWITCH_MESSAGE, result
    assert writer.calls == [], "an empty store never reaches the writer"
    assert capture.closes_reads == 1, capture.closes_reads
    assert "defer_compute_job" not in _rpc_names(capture)


@pytest.mark.parametrize(
    "mode",
    [
        pytest.param("raises", id="raises"),
        pytest.param("times_out", id="times_out"),
        pytest.param("programming_error", id="programming_error"),
    ],
)
async def test_writer_fails(
    mode: str, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A writer that raises (a venue-style error, a programming error) or hangs is 'still missing':
    the claim defers. The log names the exception CLASS only, never its message; a programming error
    is also captured to Sentry; a hang is cut off by the bound."""
    cal = Calendar.now()
    store = ClosesStore(cal)
    queue = FakeQueue(now=at(cal, 0, 40))
    expected_class, expected_level = "BenchmarkCacheWriteError", logging.WARNING
    if mode == "raises":
        writer = WriterStub(store, lambda: queue.now, raises=BenchmarkCacheWriteError(VENUE_MARKER))
    elif mode == "times_out":
        writer = WriterStub(store, lambda: queue.now, hang=True)
        monkeypatch.setattr(job_worker, "_SWITCH_CLOSE_WRITER_TIMEOUT_S", 0.05)
        expected_class = "TimeoutError"
    else:
        writer = WriterStub(store, lambda: queue.now, raises=KeyError(VENUE_MARKER))
        expected_class, expected_level = "KeyError", logging.ERROR
    capture_failure = MagicMock()
    monkeypatch.setattr(job_worker, "_capture_read_failure", capture_failure)
    caplog.set_level(logging.INFO, logger=JOB_LOGGER)

    started = time.monotonic()
    result, capture, _queue, _writer = await _one_claim(
        store=store, writer=writer, queue=queue, cal=cal
    )
    elapsed = time.monotonic() - started

    assert result.outcome == DispatchOutcome.DEFERRED, (mode, result)
    assert elapsed < 2.0, f"the claim took {elapsed:.2f}s; the writer bound did not cut a hang off"
    everything = [r.getMessage() for r in caplog.records] + [r.exc_text or "" for r in caplog.records]
    assert VENUE_MARKER not in "\n".join(everything), "the exception text reached a log record"
    named = [
        r
        for r in caplog.records
        if r.name == JOB_LOGGER and r.levelno == expected_level and expected_class in r.getMessage()
    ]
    assert named, (mode, expected_class, [(r.levelname, r.getMessage()) for r in caplog.records])
    assert VENUE_MARKER not in repr(capture.rpc_calls), "the exception text reached an RPC payload"
    assert VENUE_MARKER not in repr(capture.upserts), "the exception text reached an upsert"
    assert VENUE_MARKER not in repr(result), "the exception text reached the result"
    if mode == "programming_error":
        capture_failure.assert_called_once()
        assert isinstance(capture_failure.call_args.args[0], KeyError)
    else:
        capture_failure.assert_not_called()


async def test_lost_ownership() -> None:
    """The defer hits the claim-token fence (SQLSTATE 55006): the worker yields. DEFERRED without
    raising, the row left as the queue has it (still running), and no FAILED is applied."""
    cal = Calendar.now()
    store = ClosesStore(cal)
    queue = FakeQueue(now=at(cal, 0, 40), lose_ownership=True)
    result, capture, queue, _writer = await _one_claim(store=store, queue=queue, cal=cal)
    assert result.outcome == DispatchOutcome.DEFERRED, result
    assert queue.status == "running", queue.status
    assert _rpc_names(capture).count("defer_compute_job") == 1


def _recording_supabase(execute_error: Exception | None = None) -> MagicMock:
    supabase = MagicMock()
    if execute_error is not None:
        supabase.rpc.return_value.execute.side_effect = execute_error
    return supabase


async def test_defer_failure_reraises() -> None:
    """A genuine defer failure (not the fence) is re-raised for ``dispatch`` to classify."""
    supabase = _recording_supabase(RuntimeError("connection reset"))
    job = {"id": "job-1", "claim_token": "tok-1"}
    with patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())):
        with pytest.raises(RuntimeError, match="connection reset"):
            await job_worker._defer_switch_close(supabase, job)


async def test_defer_payload() -> None:
    """The defer RPC carries exactly the job id, 900 s, the closed reason and the claim's own token."""
    supabase = _recording_supabase()
    job = {"id": "job-1", "claim_token": "tok-1"}
    with patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())):
        result = await job_worker._defer_switch_close(supabase, job)
    assert result.outcome == DispatchOutcome.DEFERRED
    supabase.rpc.assert_called_once()
    name, payload = supabase.rpc.call_args.args
    assert name == "defer_compute_job"
    assert set(payload) == {"p_job_id", "p_defer_seconds", "p_reason", "p_claim_token"}, payload
    assert payload["p_defer_seconds"] == 900, payload
    assert payload["p_reason"] == "switch_close_pending", payload
    assert payload["p_job_id"] == "job-1" and payload["p_claim_token"] == "tok-1", payload


async def test_no_marker(caplog: pytest.LogCaptureFixture) -> None:
    """A deferred night leaves nothing behind: no ``read_incomplete`` marker, no compose enqueue, no
    csv row, no ``strategy_analytics`` stamp, no job message; the INFO line names the closed reason."""
    cal = Calendar.now()
    store = ClosesStore(cal)
    caplog.set_level(logging.INFO, logger=JOB_LOGGER)
    result, capture, queue, _writer = await _one_claim(store=store, cal=cal)
    assert result.outcome == DispatchOutcome.DEFERRED, result
    assert result.error_message is None and result.error_kind is None, result
    markers = [
        payload
        for name, payload, _c in capture.upserts
        if name == "allocator_equity_derived"
        and str(payload.get("kind", "")).startswith("read_incomplete:")
    ]
    assert markers == [], markers
    assert "enqueue_compute_job" not in _rpc_names(capture), capture.rpc_calls
    assert capture.csv_rows == []
    assert capture.rows_for("strategy_analytics") == []
    info = [r.getMessage() for r in caplog.records if r.name == JOB_LOGGER and r.levelno == logging.INFO]
    assert any("switch_close_pending" in m and queue.job_id in m for m in info), info


def test_sentinel_constants() -> None:
    """The sentinel is outside every closed refusal set (T-256-17); the constants equal CONTEXT's
    values and respect the SQL cap and the 30-minute stall ceiling."""
    sentinel = job_worker._SWITCH_CLOSE_PENDING
    assert sentinel not in job_worker._UNIT_SWITCH_TRANSIENT_TOKENS
    assert sentinel not in job_worker._UNIT_SWITCH_DETAIL_TOKENS
    assert sentinel not in UNIT_SWITCH_REFUSALS
    assert job_worker._SWITCH_CLOSE_DEFER_SECONDS == 900
    assert job_worker._SWITCH_CLOSE_DEFER_SECONDS < SQL_DEFER_CAP_SECONDS
    assert job_worker._SWITCH_CLOSE_DEFER_SECONDS < 1800
    assert job_worker._SWITCH_CLOSE_CUTOFF_AFTER_MIDNIGHT == timedelta(hours=6)
    assert job_worker._SWITCH_CLOSE_WRITER_TIMEOUT_S == 60.0
    cutoff = job_worker._switch_close_cutoff("2026-12-01")
    assert cutoff == datetime(2026, 12, 2, 6, 0, tzinfo=timezone.utc), cutoff
    latest_arrival = datetime(2026, 12, 2, 1, 49, 35, tzinfo=timezone.utc)
    assert cutoff - latest_arrival > timedelta(hours=4)


def test_queue_model_pins_baseline() -> None:
    """The fake queue restates SQL, so a change to the SQL must turn the model red. Each restated text
    is found in ``baseline.sql`` and the harness constants are parsed out of those same texts. (A
    migration newer than the dump would not show here; the dump is regenerated after each PROD apply.)"""
    sql = (_repo_root() / "supabase" / "schema" / "baseline.sql").read_text(encoding="utf-8")
    for text in (
        "exceeds cap of 3600 (1 hour)",
        "attempts        = GREATEST(0, v_current_attempts - 1),",
        "AND (p_claim_token IS NULL OR claim_token = p_claim_token)",
        "ELSIF v_attempts >= v_max_attempts THEN",
        "WHEN v_attempts <= 1 THEN v_next_attempt := now() + interval '30 seconds';",
        "WHEN v_attempts = 2 THEN v_next_attempt := now() + interval '2 minutes';",
        "attempts    = attempts + 1,",
        '"max_attempts" integer DEFAULT 3 NOT NULL',
    ):
        assert text in sql, f"baseline.sql no longer contains the restated SQL text: {text!r}"
    cap = re.search(r"exceeds cap of (\d+) \(1 hour\)", sql)
    first = re.search(
        r"WHEN v_attempts <= 1 THEN v_next_attempt := now\(\) \+ interval '(\d+) seconds';", sql
    )
    second = re.search(
        r"WHEN v_attempts = 2 THEN v_next_attempt := now\(\) \+ interval '(\d+) minutes';", sql
    )
    attempts = re.search(r'"max_attempts" integer DEFAULT (\d+) NOT NULL', sql)
    assert cap and first and second and attempts
    assert SQL_DEFER_CAP_SECONDS == int(cap.group(1))
    assert SQL_BACKOFF_AFTER_FIRST == timedelta(seconds=int(first.group(1)))
    assert SQL_BACKOFF_AFTER_SECOND == timedelta(minutes=int(second.group(1)))
    assert SQL_MAX_ATTEMPTS == int(attempts.group(1))

    # The token clause: a None token matches any claim, a different token is the fence.
    cal = Calendar.now()
    queue = FakeQueue(now=at(cal, 0, 40))
    queue.claim()
    payload = {"p_job_id": queue.job_id, "p_defer_seconds": 900, "p_reason": "x", "p_claim_token": None}
    queue.defer_rpc(payload).execute()
    assert queue.status == "pending" and queue.attempts == 0, "a defer burns no attempt"
    assert queue.next_attempt_at is not None
    queue.now = queue.next_attempt_at
    queue.claim()
    with pytest.raises(QueueRpcError) as fenced:
        queue.defer_rpc({**payload, "p_claim_token": "not-the-claim-token"}).execute()
    assert fenced.value.code == "55006"
