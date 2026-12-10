"""Phase 269 / DEBT-10, the restore half: a hop-2 failure that the queue has
FINALIZED, on a refresh that held a protectable snapshot, restores hop 1's writes
through ``restore_refresh_snapshot`` once its failed mark has landed.

Founder ruling 2026-12-09, "Side table (Recommended)": "The restore runs on a FINAL
hop-2 failure or on the F3 abort arm." The SQL side is plan 01's migration; this file
mocks the RPC and pins the WORKER's side of the contract:

* ``dispatch`` attaches a restore hook (``DispatchResult.after_final_failure``) to a
  ``compute_analytics_from_csv`` failure exactly when the queue will finalize it
  (``error_kind == 'permanent'`` or ``attempts >= max_attempts``) AND the job is a
  protected refresh that owns a snapshot;
* the hook restores only with the marker still live on the job row;
* a restore never changes the job's own FAILED result, and never escapes.

Harness reuse: hop 1 through plan 03's ``_run_hop1`` (so hop 2 receives the metadata the
REAL chain edge writes), ``_runner_supabase`` and ``_bridge_branch_a`` from the hop-2
oracle.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
import sentry_sdk
from services.db import PaginatedSelectTruncated
from services.job_failure import (
    CsvComputationFailed,
    CsvInsufficientHistory,
    CsvMalformedDenominatorConfig,
)
from services.job_worker import (
    LEDGER_REFRESH_COMPOSITE_SOURCE,
    REFRESH_SNAPSHOT_JOB_ID_KEY,
    RESTORE_REFRESH_SNAPSHOT_RPC,
    STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES,
    TIMEOUT_PER_KIND,
    DispatchOutcome,
    _restore_hop1_writes,
    dispatch,
)
from tests.test_ledger_refresh_hop2_oracle import (
    _bridge_branch_a,
    _enqueued_metadata,
    _runner_supabase,
    _terminal,
)
from tests.test_refresh_snapshot_capture import (
    _HOP1_JOB_ID,
    _MARKER,
    _STRATEGY_ID,
    _run_hop1,
)

_HOP2_JOB_ID = "0b6a7a52-52f4-4d83-a0a5-0c8f6f2f2a11"

# One daily-return row drives the ``Insufficient CSV history`` arm of the runner: a
# PERMANENT failure on attempt 1 (no history will ever conjure itself).
_ONE_ROW = [{"date": "2024-01-01", "daily_return": 0.005}]

_JOB_WORKER_LOGGER = "quantalyze.analytics.job_worker"
_KIND = "compute_analytics_from_csv"


class _JobWorkerSupabase:
    """What ``services.job_worker.get_supabase`` answers in these tests.

    ``table('compute_jobs')`` answers the LIVE job row (the marker re-read), and
    ``rpc`` records every call together with the number of upserts the runner's own
    fake had recorded at that moment, so "the runner's terminal stamp had already
    landed when the restore was called" is an ordering fact, not an assumption.
    """

    def __init__(
        self,
        *,
        live_metadata: Any,
        runner_sb: MagicMock | None = None,
        answer: Any = "restored",
        rpc_raises: BaseException | None = None,
        read_raises: BaseException | None = None,
        no_row: bool = False,
    ) -> None:
        self.live_metadata = live_metadata
        self.runner_sb = runner_sb
        self.answer = answer
        self.rpc_raises = rpc_raises
        self.read_raises = read_raises
        self.no_row = no_row
        self.rpc_calls: list[tuple[str, dict[str, Any]]] = []
        self.upserts_at_rpc: list[int] = []

    def table(self, name: str) -> MagicMock:
        assert name == "compute_jobs", name
        chain = MagicMock()
        chain.select.return_value = chain
        chain.eq.return_value = chain
        chain.maybe_single.return_value = chain
        if self.read_raises is not None:
            chain.execute.side_effect = self.read_raises
        else:
            data = None if self.no_row else {"metadata": self.live_metadata}
            chain.execute.return_value = MagicMock(data=data)
        return chain

    def rpc(self, name: str, payload: dict[str, Any]) -> MagicMock:
        self.rpc_calls.append((name, payload))
        self.upserts_at_rpc.append(
            len(self.runner_sb.upserts) if self.runner_sb is not None else -1
        )
        stub = MagicMock()
        if self.rpc_raises is not None:
            stub.execute.side_effect = self.rpc_raises
        else:
            stub.execute.return_value = MagicMock(data=self.answer)
        return stub

    @property
    def restores(self) -> list[dict[str, Any]]:
        return [p for (n, p) in self.rpc_calls if n == RESTORE_REFRESH_SNAPSHOT_RPC]


async def _hop2_metadata(published_status: str = "complete") -> dict[str, Any]:
    """The metadata the REAL hop-1 chain edge puts on the hop-2 job."""
    _result, capture = await _run_hop1(published_status=published_status)
    metadata = _enqueued_metadata(capture)
    assert metadata is not None
    assert metadata.get(REFRESH_SNAPSHOT_JOB_ID_KEY) == _HOP1_JOB_ID, (
        "hop 1 did not hand hop 2 its chain id; every test below would be aimed at "
        f"nothing. metadata={metadata!r}"
    )
    return metadata


def _hop2_job(
    metadata: Any, *, attempts: Any = 1, max_attempts: Any = 3
) -> dict[str, Any]:
    job: dict[str, Any] = {
        "id": _HOP2_JOB_ID,
        "kind": "compute_analytics_from_csv",
        "strategy_id": _STRATEGY_ID,
        "metadata": metadata,
    }
    if attempts is not None:
        job["attempts"] = attempts
    if max_attempts is not None:
        job["max_attempts"] = max_attempts
    return job


class TestAPermanentHop2FailureRestoresHop1AfterTheRunnersStamp:
    """THE TRACER. A permanent hop-2 failure on attempt 1 of 3, through the REAL
    ``dispatch`` and the REAL runner, carries a restore hook; awaiting it (as
    ``main_worker`` does after a landed failed mark) calls
    ``restore_refresh_snapshot`` once with the strategy and hop 1's chain id, after
    the runner's protected terminal stamp.

    Neuter to redden: stop attaching the hook in ``dispatch``.
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize("published_status", ["complete", "complete_with_warnings"])
    async def test_permanent_failure_restores_after_the_protected_stamp(
        self, published_status: str
    ) -> None:
        metadata = await _hop2_metadata(published_status)
        job = _hop2_job(metadata, attempts=1, max_attempts=3)
        runner_sb = _runner_supabase(
            _ONE_ROW,
            row_status=_bridge_branch_a(
                published_status, published_status == "complete_with_warnings"
            ),
            row_warned=published_status == "complete_with_warnings",
        )
        worker_sb = _JobWorkerSupabase(
            live_metadata={"source": _MARKER}, runner_sb=runner_sb
        )

        with (
            patch("services.analytics_runner.get_supabase", return_value=runner_sb),
            patch("services.job_worker.get_supabase", return_value=worker_sb),
        ):
            result = await dispatch(job)
            assert result.outcome == DispatchOutcome.FAILED
            assert result.error_kind == "permanent"
            assert result.after_final_failure is not None, (
                "a PERMANENT hop-2 failure on a protected refresh carried no restore "
                "hook, so hop 1's writes stay beside the failed refresh's stamp: a "
                "published factsheet on a mixed generation of outputs."
            )
            assert worker_sb.restores == [], (
                "the restore ran inside dispatch, BEFORE the failed mark could land."
            )
            await result.after_final_failure()

        assert worker_sb.restores == [
            {"p_strategy_id": _STRATEGY_ID, "p_chain_job_id": _HOP1_JOB_ID}
        ]
        # The runner's protected terminal stamp had already been recorded.
        _terminal(runner_sb)
        assert worker_sb.upserts_at_rpc == [len(runner_sb.upserts)], (
            "the restore was called before the runner's terminal stamp had landed"
        )
        assert len(runner_sb.upserts) >= 1


def _valid_metadata(**overrides: Any) -> dict[str, Any]:
    """What a protected hop-2 job carries (the chain edge's real output, spelled
    out so the matrix below does not pay for a hop-1 run per case)."""
    metadata: dict[str, Any] = {
        "source": _MARKER,
        "publish_status": "complete",
        "publish_warned": False,
        REFRESH_SNAPSHOT_JOB_ID_KEY: _HOP1_JOB_ID,
    }
    metadata.update(overrides)
    return metadata


async def _dispatch_with_runner(
    job: dict[str, Any], runner: Any, worker_sb: _JobWorkerSupabase | None = None
) -> Any:
    """Drive the REAL ``dispatch`` with ``run_csv_strategy_analytics`` replaced.

    The handler imports the runner lazily, so patching the module attribute is
    what it picks up."""
    sb = worker_sb or _JobWorkerSupabase(live_metadata={"source": _MARKER})
    with (
        patch("services.analytics_runner.run_csv_strategy_analytics", new=runner),
        patch("services.job_worker.get_supabase", return_value=sb),
    ):
        return await dispatch(job)


def _raising(exc: BaseException) -> AsyncMock:
    return AsyncMock(side_effect=exc)


class TestTheHookAppearsExactlyWhenTheQueueFinalizes:
    """Finality is the QUEUE's rule (``mark_compute_job_failed``: ``permanent`` OR
    ``attempts >= max_attempts``), read off what ``dispatch`` holds. A restore on a
    failure the queue will retry would put old outputs under a later success: that
    retry writes only the headline, so restoring on attempt 1 leaves a NEW headline
    beside OLD by-basis figures (founder ruling 2026-12-09, agent call (i)).

    Neuter to redden: drop the ``error_kind == 'permanent'`` disjunct of
    ``_hop2_failure_is_final`` (permanent at attempt 1 loses its hook), drop the
    attempts disjunct (a final unknown loses it), or make the function return True
    always (a retried failure gets a hook).
    """

    # PaginatedSelectTruncated: research called it permanent. MEASURED: it subclasses
    # RuntimeError (services/db.py) and lands on classify_exception's final
    # ``unknown`` arm, so it is RETRIED and is final only at the attempt cap. The
    # per-case assertion on error_kind below keeps that measurement alive.
    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("exc", "attempts", "max_attempts", "kind", "expect_hook"),
        [
            pytest.param(CsvInsufficientHistory(), 1, 3, "permanent", True, id="insufficient-history-attempt-1"),
            pytest.param(CsvMalformedDenominatorConfig(), 1, 3, "permanent", True, id="malformed-config-attempt-1"),
            pytest.param(CsvComputationFailed(), 1, 3, "unknown", False, id="computation-failed-1-of-3"),
            pytest.param(CsvComputationFailed(), 2, 3, "unknown", False, id="computation-failed-2-of-3"),
            pytest.param(CsvComputationFailed(), 3, 3, "unknown", True, id="computation-failed-3-of-3"),
            pytest.param(CsvComputationFailed(), 4, 3, "unknown", True, id="computation-failed-past-the-cap"),
            pytest.param(PaginatedSelectTruncated(1000, 1000, "x"), 1, 3, "unknown", False, id="truncated-1-of-3"),
            pytest.param(PaginatedSelectTruncated(1000, 1000, "x"), 3, 3, "unknown", True, id="truncated-3-of-3"),
            pytest.param(RuntimeError("boom"), None, 3, "unknown", False, id="absent-attempts"),
            pytest.param(RuntimeError("boom"), 3, None, "unknown", False, id="absent-max-attempts"),
            pytest.param(RuntimeError("boom"), "3", "3", "unknown", False, id="string-counts"),
            pytest.param(RuntimeError("boom"), True, True, "unknown", False, id="bool-counts"),
        ],
    )
    async def test_hook_iff_the_queue_finalizes(
        self,
        exc: Exception,
        attempts: Any,
        max_attempts: Any,
        kind: str,
        expect_hook: bool,
    ) -> None:
        job = _hop2_job(_valid_metadata(), attempts=attempts, max_attempts=max_attempts)
        result = await _dispatch_with_runner(job, _raising(exc))
        assert result.outcome == DispatchOutcome.FAILED
        assert result.error_kind == kind, (
            f"classify_exception filed {type(exc).__name__} as {result.error_kind!r}, "
            f"not {kind!r}: the finality decision rests on this label."
        )
        assert (result.after_final_failure is not None) is expect_hook, (
            f"{type(exc).__name__} at attempt {attempts!r} of {max_attempts!r} "
            f"(error_kind {result.error_kind!r}): expected hook={expect_hook}"
        )

    @pytest.mark.asyncio
    async def test_a_successful_hop_2_carries_no_hook(self) -> None:
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)
        result = await _dispatch_with_runner(job, AsyncMock(return_value=None))
        assert result.outcome == DispatchOutcome.DONE
        assert result.after_final_failure is None

    @pytest.mark.asyncio
    async def test_another_kind_never_carries_the_hook(self) -> None:
        """Only ``compute_analytics_from_csv`` is hop 2. A permanent failure of any
        other kind that happens to carry the same metadata restores nothing."""
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)
        job["kind"] = "some_unknown_kind"
        result = await _dispatch_with_runner(job, _raising(CsvInsufficientHistory()))
        assert result.outcome == DispatchOutcome.FAILED
        assert result.error_kind == "permanent"
        assert result.after_final_failure is None


class TestTheBudgetTimeoutAbortIsFinalOnlyAtTheCap:
    """The F3 abort arm. A budget timeout reaches ``dispatch`` as
    ``asyncio.TimeoutError`` (TRANSIENT), which the queue finalizes at
    ``attempts >= max_attempts``. Founder ruling: the restore runs "on a FINAL hop-2
    failure or on the F3 abort arm"; read here as "a budget-timeout abort that is
    final" (see the SUMMARY for the other reading and why this one).

    Neuter to redden: drop the attempts disjunct of ``_hop2_failure_is_final``.
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize(("attempts", "expect_hook"), [(3, True), (1, False)])
    async def test_timeout_abort(self, attempts: int, expect_hook: bool) -> None:
        async def _slow_runner(*_a: Any, **_kw: Any) -> None:
            await asyncio.sleep(30)

        job = _hop2_job(_valid_metadata(), attempts=attempts, max_attempts=3)
        with patch.dict(TIMEOUT_PER_KIND, {_KIND: 0.05}):
            result = await _dispatch_with_runner(job, _slow_runner)
        assert result.outcome == DispatchOutcome.FAILED
        assert result.error_kind == "transient"
        assert "timeout" in (result.error_message or "").lower()
        assert (result.after_final_failure is not None) is expect_hook


class TestATimeoutAfterTheHeadlineWriteDoesNotOverwriteIt:
    """Review CR-01, path 1: no concurrency at all. The runner writes the NEW headline
    (and stamps ``computed_at``), then the per-kind budget fires while it still awaits
    its sibling upserts. At the final attempt the queue finalizes the timeout and the
    hook is attached. Restoring then would put the pre-refresh series and flags back
    under the headline this same run just wrote. The SQL refuses (answers
    ``superseded``, compare-and-set on ``strategy_analytics.computed_at``, pinned by
    the SQL gate arm SUPERSEDED); the worker must read that answer as a logged
    NON-restore, not as a restore and not as an error.

    Neuter to redden: treat ``superseded`` as a restore (report it as ``restored``), or
    drop the ``superseded`` branch so it falls onto the ERROR and Sentry arm.
    """

    @pytest.mark.asyncio
    async def test_a_final_timeout_after_the_headline_write_answers_superseded_and_logs_a_non_restore(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        headline_written: list[bool] = []

        async def _runner_that_writes_the_headline_then_hangs(*_a: Any, **_kw: Any) -> None:
            headline_written.append(True)
            await asyncio.sleep(30)

        sb = _JobWorkerSupabase(live_metadata={"source": _MARKER}, answer="superseded")
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)
        with (
            caplog.at_level(logging.INFO, logger=_JOB_WORKER_LOGGER),
            patch.dict(TIMEOUT_PER_KIND, {_KIND: 0.05}),
            patch.object(sentry_sdk, "capture_message") as cap_msg,
            patch.object(sentry_sdk, "capture_exception") as cap_exc,
        ):
            result = await _dispatch_with_runner(
                job, _runner_that_writes_the_headline_then_hangs, sb
            )
            assert headline_written == [True]
            assert result.outcome == DispatchOutcome.FAILED
            assert result.error_kind == "transient"
            assert result.after_final_failure is not None, (
                "a final-attempt budget timeout carried no restore hook"
            )
            with patch("services.job_worker.get_supabase", return_value=sb):
                await result.after_final_failure()

        assert sb.restores == [
            {"p_strategy_id": _STRATEGY_ID, "p_chain_job_id": _HOP1_JOB_ID}
        ]
        warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
        assert len(warnings) == 1
        assert "superseded" in warnings[0] and "NOT restoring" in warnings[0]
        assert not any(r.levelno >= logging.ERROR for r in caplog.records), (
            "a superseded restore is the correct outcome and was logged as an error"
        )
        assert cap_msg.call_count == 0 and cap_exc.call_count == 0, (
            "a superseded restore was captured to Sentry as if it had failed"
        )


class TestAWorkerTeardownRestoresNothing:
    """A shutdown cancel or a SystemExit-family exception escapes ``dispatch``: the
    job stays ``running`` and the watchdog re-pends it WITHOUT touching ``attempts``.
    Restoring there would put old outputs under that re-run's eventual success.

    Neuter to redden: classify a ``BaseException`` in ``dispatch`` (catch it and build
    a FAILED result carrying the hook).
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize("exc", [asyncio.CancelledError(), KeyboardInterrupt()])
    async def test_teardown_propagates_and_restores_nothing(
        self, exc: BaseException
    ) -> None:
        sb = _JobWorkerSupabase(live_metadata={"source": _MARKER})
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)
        with pytest.raises(type(exc)):
            await _dispatch_with_runner(job, _raising(exc), sb)
        assert sb.rpc_calls == [], (
            "a worker teardown reached the restore; the job will run again over "
            "restored outputs."
        )


_PROTECTION_VARIANTS: list[Any] = [
    pytest.param(None, False, id="no-metadata"),
    pytest.param("not-a-dict", False, id="non-dict-metadata"),
    pytest.param({}, False, id="empty-metadata"),
    pytest.param(_valid_metadata(source="manual-resync"), False, id="another-source"),
    pytest.param(
        _valid_metadata(source=LEDGER_REFRESH_COMPOSITE_SOURCE), False, id="composite-marker"
    ),
    pytest.param(_valid_metadata(publish_status="computing"), False, id="publish-computing"),
    pytest.param(_valid_metadata(publish_status=None), False, id="publish-none"),
    pytest.param(_valid_metadata(publish_status=7), False, id="publish-int"),
    pytest.param(
        {k: v for k, v in _valid_metadata().items() if k != REFRESH_SNAPSHOT_JOB_ID_KEY},
        False,
        id="no-chain-id-dedup-collision",
    ),
    pytest.param(
        _valid_metadata(**{REFRESH_SNAPSHOT_JOB_ID_KEY: "job-1"}), False, id="chain-id-not-a-uuid"
    ),
    pytest.param(_valid_metadata(**{REFRESH_SNAPSHOT_JOB_ID_KEY: 123}), False, id="chain-id-int"),
    pytest.param(_valid_metadata(**{REFRESH_SNAPSHOT_JOB_ID_KEY: None}), False, id="chain-id-none"),
    pytest.param(_valid_metadata(), True, id="all-valid-complete"),
    pytest.param(
        _valid_metadata(publish_status="complete_with_warnings", publish_warned=True),
        True,
        id="all-valid-warned",
    ),
]


class TestProtectionParityWithTheRunner:
    """``_protected_refresh_chain_id`` re-derives the two facts the handler forwards
    to the runner plus an owned chain id. It must NEVER answer "protected" for a job
    the runner would not protect: a restore on an unprotected failure would un-hide a
    failure the loud path is designed to show, and the destructive stamp is already
    decided by the runner.

    Neuter to redden: drop the UUID parse in ``_protected_refresh_chain_id`` (the
    ``chain-id-not-a-uuid`` variant), or drop the ``source`` check (``another-source``).
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize(("metadata", "expect_hook"), _PROTECTION_VARIANTS)
    async def test_hook_only_for_the_fully_protected_job(
        self, metadata: Any, expect_hook: bool
    ) -> None:
        seen: dict[str, Any] = {}

        async def _runner(strategy_id: str, **kwargs: Any) -> None:
            seen.update(kwargs)
            raise CsvInsufficientHistory()

        job = _hop2_job(metadata, attempts=1, max_attempts=3)
        result = await _dispatch_with_runner(job, _runner)
        assert result.outcome == DispatchOutcome.FAILED
        assert (result.after_final_failure is not None) is expect_hook
        if result.after_final_failure is not None:
            assert seen.get("refresh_source") is not None, (
                "the hook was attached for a job the runner does NOT treat as a "
                f"marked refresh. runner kwargs={seen!r}"
            )
            assert seen.get("refresh_publish_status") in (
                STRATEGY_ANALYTICS_TERMINAL_SUCCESS_STATUSES
            ), (
                "the hook was attached for a job the runner holds no terminal-success "
                f"publish state for. runner kwargs={seen!r}"
            )


class TestTheRestoreReReadsTheMarkerOnTheLiveRow:
    """A resync absorbed by the enqueue dedup RETRACTS the marker on the live job row
    after the claim. The restore is the only site that deletes series rows on the
    marker's strength, so it restores only on ``MarkerLiveState.PRESENT``; any other
    state, ``READ_ERROR`` included, is no restore and is logged at ERROR.

    Neuter to redden: skip the live re-read in ``_restore_hop1_writes`` (RETRACTED).
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("live_kwargs", "state"),
        [
            pytest.param(
                {"live_metadata": {"refresh_marker_retracted": _MARKER}},
                "retracted",
                id="RETRACTED",
            ),
            pytest.param(
                {"live_metadata": {"source": "manual-resync"}}, "other_source", id="OTHER_SOURCE"
            ),
            pytest.param({"live_metadata": None}, "other_source", id="NON-DICT-METADATA"),
            pytest.param({"live_metadata": None, "no_row": True}, "no_row", id="NO_ROW"),
            pytest.param(
                {"live_metadata": None, "read_raises": RuntimeError("db down")},
                "read_error",
                id="READ_ERROR",
            ),
        ],
    )
    async def test_no_restore_unless_the_marker_is_live(
        self,
        live_kwargs: dict[str, Any],
        state: str,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        sb = _JobWorkerSupabase(**live_kwargs)
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)
        with (
            caplog.at_level(logging.ERROR, logger=_JOB_WORKER_LOGGER),
            patch("services.job_worker.get_supabase", return_value=sb),
            patch.object(sentry_sdk, "capture_message") as cap_msg,
            patch.object(sentry_sdk, "capture_exception") as cap_exc,
        ):
            await _restore_hop1_writes(job)
        assert sb.restores == [], (
            f"the restore ran with the marker in state {state!r} on the live row."
        )
        errors = [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]
        assert any(state in message for message in errors), (
            f"no ERROR line named the {state!r} state. records={errors!r}"
        )
        assert cap_msg.call_count + cap_exc.call_count >= 1, "nothing was captured to Sentry"

    @pytest.mark.asyncio
    async def test_control_a_live_marker_restores_once(self) -> None:
        """The control that keeps every case above from passing vacuously."""
        sb = _JobWorkerSupabase(live_metadata={"source": _MARKER})
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)
        with patch("services.job_worker.get_supabase", return_value=sb):
            await _restore_hop1_writes(job)
        assert sb.restores == [
            {"p_strategy_id": _STRATEGY_ID, "p_chain_job_id": _HOP1_JOB_ID}
        ]


class TestTheRestoreNeverMasksTheFailure:
    """A restore that answers ``no_snapshot`` is logged at ERROR and captured; one
    that raises propagates to ``main_worker`` (which contains it, tested there). In
    no case does the hook's presence change the job's own FAILED result.

    Neuter to redden: treat any answer as ``restored`` (drop the answer check).
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize("answer", ["no_snapshot", None, "", 1])
    async def test_an_unconfirmed_restore_is_loud(
        self, answer: Any, caplog: pytest.LogCaptureFixture
    ) -> None:
        sb = _JobWorkerSupabase(live_metadata={"source": _MARKER}, answer=answer)
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)
        with (
            caplog.at_level(logging.INFO, logger=_JOB_WORKER_LOGGER),
            patch("services.job_worker.get_supabase", return_value=sb),
            patch.object(sentry_sdk, "capture_message") as cap_msg,
        ):
            await _restore_hop1_writes(job)
        assert len(sb.restores) == 1
        errors = [r for r in caplog.records if r.levelno >= logging.ERROR]
        assert errors, "an unconfirmed restore was not logged at ERROR"
        assert cap_msg.call_count == 1
        assert not any(r.levelno == logging.WARNING for r in caplog.records), (
            "an unconfirmed restore was reported on the success (operator) channel"
        )

    @pytest.mark.asyncio
    async def test_a_confirmed_restore_is_reported_on_the_operator_channel(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        sb = _JobWorkerSupabase(live_metadata={"source": _MARKER}, answer="restored")
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)
        with (
            caplog.at_level(logging.INFO, logger=_JOB_WORKER_LOGGER),
            patch("services.job_worker.get_supabase", return_value=sb),
        ):
            await _restore_hop1_writes(job)
        warnings = [r.getMessage() for r in caplog.records if r.levelno == logging.WARNING]
        assert len(warnings) == 1
        assert _STRATEGY_ID in warnings[0] and _HOP1_JOB_ID in warnings[0]

    @pytest.mark.asyncio
    async def test_a_raising_rpc_propagates_out_of_the_hook(self) -> None:
        sb = _JobWorkerSupabase(
            live_metadata={"source": _MARKER}, rpc_raises=RuntimeError("rpc down")
        )
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)
        with (
            patch("services.job_worker.get_supabase", return_value=sb),
            pytest.raises(RuntimeError, match="rpc down"),
        ):
            await _restore_hop1_writes(job)

    @pytest.mark.asyncio
    async def test_the_hook_does_not_change_the_failed_result(self) -> None:
        """``DispatchResult`` excludes the hook from ``==``, so equality would pass
        vacuously: assert the two fields the queue persists, by name, against the
        SAME failure on an unprotected twin job."""
        protected = _hop2_job(_valid_metadata(), attempts=1, max_attempts=3)
        twin = _hop2_job({"source": "manual-resync"}, attempts=1, max_attempts=3)
        with_hook = await _dispatch_with_runner(protected, _raising(CsvInsufficientHistory()))
        without = await _dispatch_with_runner(twin, _raising(CsvInsufficientHistory()))
        assert with_hook.after_final_failure is not None and without.after_final_failure is None
        assert with_hook.outcome == without.outcome == DispatchOutcome.FAILED
        assert with_hook.error_kind == without.error_kind == "permanent"
        assert with_hook.error_message == without.error_message == "400: Insufficient CSV history"


class TestTheRestoreIsBoundedAndOwnsItsChain:
    """Defence in depth at the hook itself, beneath ``dispatch``'s attachment test.

    Neuter to redden: call the RPC directly on the loop instead of through
    ``db_execute`` (WEDGE-01), or drop the ``chain_id is None`` refusal.
    """

    @pytest.mark.asyncio
    async def test_the_rpc_runs_through_db_execute_never_raw_on_the_loop(self) -> None:
        sb = _JobWorkerSupabase(live_metadata={"source": _MARKER})
        job = _hop2_job(_valid_metadata(), attempts=3, max_attempts=3)

        async def _passthrough(fn: Any) -> Any:
            return fn()

        with (
            patch("services.job_worker.get_supabase", return_value=sb),
            patch(
                "services.job_worker.db_execute", new=AsyncMock(side_effect=_passthrough)
            ) as spy,
        ):
            await _restore_hop1_writes(job)
        spy.assert_awaited_once()
        assert len(sb.restores) == 1

    @pytest.mark.asyncio
    async def test_a_job_with_no_owned_chain_id_restores_nothing_even_if_hooked(self) -> None:
        """A hop-2 enqueue absorbed by the dedup onto another job carries no chain id:
        protection is never inherited across a collision (REUSE-01), and a hook built
        some other way still must not name another chain's snapshot."""
        sb = _JobWorkerSupabase(live_metadata={"source": _MARKER})
        job = _hop2_job(
            {k: v for k, v in _valid_metadata().items() if k != REFRESH_SNAPSHOT_JOB_ID_KEY},
            attempts=3,
            max_attempts=3,
        )
        with patch("services.job_worker.get_supabase", return_value=sb):
            await _restore_hop1_writes(job)
        assert sb.restores == []
