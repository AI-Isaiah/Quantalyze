"""Phase 269 / DEBT-10, the capture half: hop 1 of a marked refresh over a
PUBLISHED strategy snapshots its outputs once per chain, BEFORE it writes any of
them, and tells hop 2 which snapshot it owns.

Founder ruling 2026-12-09, "Side table (Recommended)": a snapshot keyed to the
hop-1 job id. The SQL side (``public.capture_refresh_snapshot``) is plan 01's
migration; this file mocks the RPC and pins the WORKER's side of the contract:

* the call and its payload (``p_strategy_id``, ``p_chain_job_id``);
* its position: before the first write to the snapshotted set (the series
  persists and the prestamp upsert);
* the chain-edge key ``refresh_snapshot_job_id`` beside ``publish_status``;
* the failure modes: an unconfirmed capture fails hop 1 TRANSIENT before any
  snapshotted write, because continuing unprotected is a silent downgrade.

Harness reuse: ``_stub_status_read`` and ``_enqueued_metadata`` from the hop-2
oracle, ``_build_ctx`` and ``_patches_with_combine`` from the dual-mode suite.
"""

from __future__ import annotations

import logging
from contextlib import ExitStack
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from services.job_worker import (
    CAPTURE_REFRESH_SNAPSHOT_RPC,
    REFRESH_SNAPSHOT_JOB_ID_KEY,
    DispatchOutcome,
    MarkerLiveState,
    RefreshSnapshotCaptureUnavailable,
    classify_exception,
    run_derive_broker_dailies_job,
)
from tests.test_derive_broker_dailies_dualmode import (
    _CCXT_VERDICT,
    _build_ctx,
    _patches_with_combine,
    _two_day_returns,
)
from tests.test_ledger_refresh_hop2_oracle import (
    _enqueued_metadata,
    _stub_status_read,
)

# Hand-typed, exactly as the fan-out migration spells it (the cross-language
# contract rule the hop-2 oracle states). Plan 06 pins the two sides together.
_MARKER = "ledger-refresh"
_STRATEGY_ID = "strat-snapshot-capture"
_HOP1_JOB_ID = "6f1c2f0e-7d3a-4c55-9a56-1d2b3c4d5e6f"

# What the snapshotted set is, as the recorded ops name it: the series persists
# (an upsert RPC or a heal DELETE on the series table) and the prestamp upsert
# on strategy_analytics.
_SERIES_RPC = "upsert_strategy_analytics_series_batch"


def _is_snapshotted_write(op: tuple[str, str]) -> bool:
    kind, name = op
    return (
        (kind == "rpc" and name == _SERIES_RPC)
        or (kind == "delete" and name == "strategy_analytics_series")
        or (kind == "upsert" and name == "strategy_analytics")
    )


async def _run_hop1(
    *,
    published_status: str | None = "complete",
    marked: bool = True,
    job_id: object = _HOP1_JOB_ID,
    capture_answer: object = "captured",
    capture_raises: BaseException | None = None,
    key_mode: bool = False,
    chain_edge_state: MarkerLiveState | None = None,
    expect_raise: type[BaseException] | None = None,
) -> tuple[Any, dict[str, Any]]:
    """Drive hop 1 (``derive_broker_dailies``) and return ``(result, capture)``.

    ``capture_answer`` / ``capture_raises`` steer the mocked
    ``capture_refresh_snapshot`` RPC; every other RPC keeps the shared harness's
    answer. ``published_status=None`` leaves the status read answering no row.
    ``chain_edge_state`` replaces the chain edge's live marker re-read (the
    marker retracted by a user's resync, for instance); ``None`` keeps the
    harness's live row, which still carries the marker. With ``expect_raise`` the
    run must raise that type and the first element returned is the exception.
    """
    ctx, capture = _build_ctx(
        key_row={"id": "key-1", "exchange": "binance", "user_id": "user-1"},
        strategy_row=None if key_mode else {"id": _STRATEGY_ID, "user_id": "user-1"},
    )
    if published_status is not None and not key_mode:
        _stub_status_read(
            ctx,
            capture,
            {
                "computation_status": published_status,
                "computation_warned": published_status == "complete_with_warnings",
            },
        )
    base_rpc = ctx.supabase.rpc.side_effect

    def _rpc(name: str, payload: dict) -> MagicMock:
        stub = base_rpc(name, payload)
        if name == CAPTURE_REFRESH_SNAPSHOT_RPC:
            if capture_raises is not None:
                stub.execute.side_effect = capture_raises
            else:
                stub.execute.return_value = MagicMock(data=capture_answer)
        return stub

    ctx.supabase.rpc.side_effect = _rpc

    metadata: dict[str, Any] = {"enqueued_at": "2026-12-09T00:00:00Z"}
    if marked:
        metadata["source"] = _MARKER
    job: dict[str, Any] = {
        "id": job_id,
        "kind": "derive_broker_dailies",
        "metadata": metadata,
    }
    if key_mode:
        job["api_key_id"] = "key-1"
    else:
        job["strategy_id"] = _STRATEGY_ID
    combine = MagicMock(
        return_value=(
            _two_day_returns(),
            {"used_heuristic_capital": False, "series_completeness": _CCXT_VERDICT},
        )
    )
    patches = _patches_with_combine(ctx, key_mode=key_mode, combine_mock=combine)
    if chain_edge_state is not None:
        patches.append(
            patch(
                "services.job_worker._refresh_marker_live_state",
                new=AsyncMock(return_value=(chain_edge_state, None)),
            )
        )
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        if expect_raise is not None:
            with pytest.raises(expect_raise) as caught:
                await run_derive_broker_dailies_job(job)
            return caught.value, capture
        result = await run_derive_broker_dailies_job(job)
    return result, capture


def _capture_calls(capture: dict[str, Any]) -> list[dict[str, Any]]:
    return [p for (n, p) in capture["rpc_calls"] if n == CAPTURE_REFRESH_SNAPSHOT_RPC]


class TestHop1CapturesBeforeItsFirstSnapshottedWrite:
    """THE TRACER. A marked refresh over a published row snapshots once, with
    the hop-1 job id as the chain id, ahead of every write to the set, and hands
    hop 2 that id beside the publish state.

    Neuter to redden: delete the ``capture_refresh_snapshot`` call (leave the
    chain id None), or move it below ``_persist_mtm_series``.
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "published_status", ["complete", "complete_with_warnings"]
    )
    async def test_capture_precedes_every_snapshotted_write(
        self, published_status: str
    ) -> None:
        result, capture = await _run_hop1(published_status=published_status)
        assert result.outcome == DispatchOutcome.DONE

        calls = _capture_calls(capture)
        assert calls == [
            {"p_strategy_id": _STRATEGY_ID, "p_chain_job_id": _HOP1_JOB_ID}
        ], (
            "hop 1 of a marked refresh over a published row did not snapshot "
            "its outputs once, keyed to its own job id. Without that snapshot "
            f"a failed hop 2 has nothing to restore. rpc_calls={capture['rpc_calls']!r}"
        )

        ops = capture["ops"]
        capture_at = ops.index(("rpc", CAPTURE_REFRESH_SNAPSHOT_RPC))
        writes_at = [i for i, op in enumerate(ops) if _is_snapshotted_write(op)]
        assert writes_at, (
            "the run recorded no write to the snapshotted set, so the ordering "
            f"assertion below would pass vacuously. ops={ops!r}"
        )
        assert capture_at < min(writes_at), (
            "the snapshot was taken AFTER hop 1 had already written part of the "
            "set it is meant to preserve; a restore would then bring back "
            f"half-written state. capture at {capture_at}, first write at "
            f"{min(writes_at)}. ops={ops!r}"
        )

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "published_status", ["complete", "complete_with_warnings"]
    )
    async def test_chain_edge_hands_hop2_the_chain_id(
        self, published_status: str
    ) -> None:
        _result, capture = await _run_hop1(published_status=published_status)

        meta = _enqueued_metadata(capture)
        assert meta is not None and meta.get("source") == _MARKER
        assert meta.get("publish_status") == published_status
        assert meta.get(REFRESH_SNAPSHOT_JOB_ID_KEY) == _HOP1_JOB_ID, (
            "hop 2 was not told which snapshot it owns, so it cannot restore "
            f"after a confirmed final failure. metadata={meta!r}"
        )


class TestOrdinaryDerivesMakeNoCapture:
    """An ungated derive pays nothing and is byte-unchanged: the capture gate is
    "a marked refresh over a PUBLISHED strategy", nothing wider.

    Neuter to redden: gate the capture on the marker alone, or on strategy mode
    alone (drop the terminal-success check).
    """

    @pytest.mark.asyncio
    async def test_unmarked_derive_makes_no_capture(self) -> None:
        result, capture = await _run_hop1(marked=False, published_status="complete")
        assert result.outcome == DispatchOutcome.DONE
        assert _capture_calls(capture) == [], (
            "an UNMARKED derive snapshotted. A user's own resync is not a "
            f"protected refresh. rpc_calls={capture['rpc_calls']!r}"
        )
        meta = _enqueued_metadata(capture)
        assert meta is None or REFRESH_SNAPSHOT_JOB_ID_KEY not in meta

    @pytest.mark.asyncio
    async def test_marked_derive_over_an_unpublished_row_makes_no_capture(
        self,
    ) -> None:
        """Nothing is published, so there is no factsheet a mixed generation
        could corrupt, and a chain id forwarded for it would restore a state
        that was never green."""
        result, capture = await _run_hop1(published_status="computing")
        assert result.outcome == DispatchOutcome.DONE
        assert _capture_calls(capture) == []
        meta = _enqueued_metadata(capture)
        assert meta is not None and meta.get("source") == _MARKER, (
            "the marker stopped being forwarded; this case would pass for the "
            "wrong reason."
        )
        assert REFRESH_SNAPSHOT_JOB_ID_KEY not in meta, (
            f"a chain id rode out for an unpublished row. metadata={meta!r}"
        )

    @pytest.mark.asyncio
    async def test_key_mode_derive_makes_no_capture(self) -> None:
        """Key mode writes no strategy_analytics row at all."""
        result, capture = await _run_hop1(key_mode=True, published_status=None)
        assert result.outcome == DispatchOutcome.DONE
        assert _capture_calls(capture) == []
        # Key mode chains to the allocator-equity hop, never to a marked hop 2.
        for name, payload in capture["rpc_calls"]:
            if name == "enqueue_compute_job":
                assert REFRESH_SNAPSHOT_JOB_ID_KEY not in (
                    payload.get("p_metadata") or {}
                )


class TestAnAnswerOfKeptStillForwardsTheChainId:
    """'kept' means this chain already holds its snapshot (a retry). Hop 2 owns
    that snapshot exactly as it would own a fresh one.

    Neuter to redden: forward the chain id only on a 'captured' answer.
    """

    @pytest.mark.asyncio
    async def test_kept_answer_forwards_the_chain_id(self) -> None:
        result, capture = await _run_hop1(capture_answer="kept")
        assert result.outcome == DispatchOutcome.DONE
        meta = _enqueued_metadata(capture)
        assert meta is not None
        assert meta.get(REFRESH_SNAPSHOT_JOB_ID_KEY) == _HOP1_JOB_ID, (
            "a retried hop 1 (answer 'kept') did not hand hop 2 the chain id, "
            f"so the first attempt's snapshot would never be restored. {meta!r}"
        )


def _nothing_written_or_enqueued(capture: dict[str, Any]) -> None:
    writes = [op for op in capture["ops"] if _is_snapshotted_write(op)]
    assert writes == [], (
        "hop 1 wrote to the snapshotted set although its snapshot was not "
        f"confirmed. ops={capture['ops']!r}"
    )
    assert not [c for c in capture["rpc_calls"] if c[0] == "enqueue_compute_job"], (
        "hop 1 enqueued hop 2 after an unconfirmed capture."
    )


class TestAnUnconfirmedCaptureFailsHop1BeforeAnySnapshottedWrite:
    """A refresh never continues silently unprotected: any answer outside the
    confirmed pair, or a raise, stops hop 1 TRANSIENT with nothing written to
    the snapshotted set and no chain edge enqueued.

    Neuter to redden: accept any answer (drop the confirmed-pair check), or
    continue past a failed capture.
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize("answer", [1, None, "", "CAPTURED", True, ["captured"]])
    async def test_unexpected_answer_raises_and_writes_nothing(
        self, answer: object
    ) -> None:
        exc, capture = await _run_hop1(
            capture_answer=answer, expect_raise=RefreshSnapshotCaptureUnavailable
        )
        # The text carries the answer's type, so ``last_error`` says what came back.
        assert type(answer).__name__ in str(exc)
        _nothing_written_or_enqueued(capture)
        kind, _text = classify_exception(exc)
        assert kind == "transient", (
            "an unconfirmed capture must be retried by the queue, not filed as a "
            f"permanent or unknown failure; got {kind!r}"
        )

    @pytest.mark.asyncio
    async def test_a_postgrest_style_error_raises_transient_and_writes_nothing(
        self,
    ) -> None:
        from postgrest.exceptions import APIError

        error = APIError(
            {
                "message": "Could not find the function public.capture_refresh_snapshot",
                "code": "PGRST202",
                "details": None,
                "hint": None,
            }
        )
        exc, capture = await _run_hop1(
            capture_raises=error, expect_raise=RefreshSnapshotCaptureUnavailable
        )
        # The cause is chained and the failure kind is in the text itself.
        assert exc.__cause__ is error
        assert "APIError" in str(exc)
        _nothing_written_or_enqueued(capture)
        assert classify_exception(exc)[0] == "transient"

    @pytest.mark.asyncio
    async def test_a_programming_error_propagates_as_itself(self) -> None:
        """A bug in the capture call is a code defect, not a busy database:
        relabelling it TRANSIENT would report it as infrastructure on every
        attempt."""
        exc, capture = await _run_hop1(
            capture_raises=TypeError("boom"), expect_raise=TypeError
        )
        assert str(exc) == "boom"
        _nothing_written_or_enqueued(capture)
        assert classify_exception(exc)[0] == "unknown"

    @pytest.mark.asyncio
    @pytest.mark.parametrize("job_id", [None, 7])
    async def test_a_job_without_a_string_id_cannot_key_a_snapshot(
        self, job_id: object
    ) -> None:
        _exc, capture = await _run_hop1(
            job_id=job_id, expect_raise=RefreshSnapshotCaptureUnavailable
        )
        assert _capture_calls(capture) == []
        _nothing_written_or_enqueued(capture)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("job_id", [None, 7])
    async def test_a_job_without_a_string_id_is_logged_and_captured_before_the_raise(
        self, job_id: object, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Review M1: ``dispatch`` does not log a handler's exception, so without its
        own ERROR + Sentry capture the missing-id stop would read as one WARNING
        'Job failed' and nothing else. Mirrors the sibling ``except`` arm.

        Neuter to redden: drop the logger.error / _capture_read_failure before the raise.
        """
        with (
            patch("services.job_worker._capture_read_failure") as captured,
            caplog.at_level(logging.ERROR, logger="services.job_worker"),
        ):
            exc, _capture = await _run_hop1(
                job_id=job_id, expect_raise=RefreshSnapshotCaptureUnavailable
            )
        captured.assert_called_once_with(exc, job_id=job_id)
        errors = [
            r for r in caplog.records
            if r.levelno == logging.ERROR and "pre-refresh snapshot" in r.getMessage()
        ]
        assert len(errors) == 1, [r.getMessage() for r in caplog.records]
        assert _STRATEGY_ID in errors[0].getMessage()

    @pytest.mark.asyncio
    async def test_an_unexpected_answer_is_logged_and_captured_before_the_raise(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Review M1: the same gap on the unexpected-answer raise.

        Neuter to redden: drop the logger.error / _capture_read_failure before the raise.
        """
        with (
            patch("services.job_worker._capture_read_failure") as captured,
            caplog.at_level(logging.ERROR, logger="services.job_worker"),
        ):
            exc, _capture = await _run_hop1(
                capture_answer="bogus", expect_raise=RefreshSnapshotCaptureUnavailable
            )
        captured.assert_called_once_with(exc, job_id=_HOP1_JOB_ID)
        errors = [
            r for r in caplog.records
            if r.levelno == logging.ERROR and "pre-refresh snapshot" in r.getMessage()
        ]
        assert len(errors) == 1, [r.getMessage() for r in caplog.records]
        assert "'bogus'" in errors[0].getMessage()
        assert _HOP1_JOB_ID in errors[0].getMessage()


class TestARetriedHop1KeysTheSameChain:
    """T-269-15: the chain id is the job id, identical on every attempt, so the
    SQL's keep-first rule (plan 01's RETRY-KEEPS arm) recognises a retry and
    keeps the first attempt's snapshot instead of re-snapshotting half-written
    state.

    Neuter to redden: mint a fresh id per attempt (uuid4, or an attempt
    counter in the key).
    """

    @pytest.mark.asyncio
    async def test_two_attempts_pass_the_same_chain_id(self) -> None:
        _r1, first = await _run_hop1(capture_answer="captured")
        _r2, second = await _run_hop1(capture_answer="kept")
        expected = [{"p_strategy_id": _STRATEGY_ID, "p_chain_job_id": _HOP1_JOB_ID}]
        assert _capture_calls(first) == expected
        assert _capture_calls(second) == expected
        for capture in (first, second):
            meta = _enqueued_metadata(capture)
            assert meta is not None
            assert meta[REFRESH_SNAPSHOT_JOB_ID_KEY] == _HOP1_JOB_ID


class TestARetractedMarkerForwardsNeitherKey:
    """T-269-17: a user's resync can inherit this job through the enqueue dedup
    and retract the marker. The chain edge then carries no marker, no publish
    state and no chain id, so a hop-2 failure is LOUD and nothing is restored
    over a run somebody is watching.

    Neuter to redden: forward the chain id outside the terminal-success block.
    """

    @pytest.mark.asyncio
    async def test_retracted_marker_forwards_no_publish_state_and_no_chain_id(
        self,
    ) -> None:
        result, capture = await _run_hop1(chain_edge_state=MarkerLiveState.RETRACTED)
        assert result.outcome == DispatchOutcome.DONE
        # The capture itself happened at hop-1 entry, while the marker was live.
        assert len(_capture_calls(capture)) == 1
        meta = _enqueued_metadata(capture)
        assert meta is None or (
            "source" not in meta
            and "publish_status" not in meta
            and REFRESH_SNAPSHOT_JOB_ID_KEY not in meta
        ), f"a retracted marker still forwarded protection. metadata={meta!r}"
