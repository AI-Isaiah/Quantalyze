"""Phase 306 plan 01: a job that fails for good is one ops-alert event.

WHY: 72 jobs ended ``failed_final`` in 30 days and nobody was told. The alert must fire
once per final failure, group by what failed, say nothing about an attempt that runs
again, and carry no text that came from a venue.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

import main_worker
from services import ops_alert
from services.job_worker import DispatchOutcome, DispatchResult
from tests.test_main_worker import _ledger_supabase, _tokened_jobs
from tests.test_ops_alert import _event_text, real_sentry  # noqa: F401 - a fixture


def _failed(message: str | None, kind: Any = "transient") -> DispatchResult:
    return DispatchResult(
        outcome=DispatchOutcome.FAILED, error_message=message, error_kind=kind
    )


def _job(kind: str = "sync_trades", *, attempts: int = 3, **over: Any) -> dict[str, Any]:
    return {**_tokened_jobs(1, kind=kind)[0], "attempts": attempts, "max_attempts": 3, **over}


def _alerts(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [e for e in events if _event_text(e).startswith("ops alert [")]


async def _tick(job: dict[str, Any], dispatch: Any, **rpc: Any) -> None:
    """One real ``dispatch_tick`` over ``job`` with only the handler replaced."""
    with patch("main_worker.get_supabase", return_value=_ledger_supabase([job], **rpc)), \
         patch("main_worker.dispatch", new=dispatch):
        await main_worker.dispatch_tick("worker-306")
    await ops_alert._drain_ops_alert_tasks_for_tests()


async def test_tracer_a_final_failure_through_dispatch_tick_is_one_tagged_sentry_event(
    real_sentry,  # noqa: F811
):
    """End to end on the real SDK: claim, fail on the last attempt, mark, one event."""
    await _tick(_job(), AsyncMock(return_value=_failed("PLANTED venue text")))

    assert len(real_sentry.events) == 1, [_event_text(e) for e in real_sentry.events]
    (event,) = real_sentry.events
    tags = event["tags"]
    assert tags["ops_alert_source"] == "compute_job"
    assert tags["ops_alert_event"] == "outage"
    assert tags["compute_job_id"] == "job-1"
    cause = tags["ops_alert_cause"]
    assert cause.startswith("sync_trades:") and len(cause) > len("sync_trades:")
    assert event["fingerprint"] == ["ops_alert", "compute_job", cause, "outage"]
    assert "error_kind=transient attempts=3/3" in _event_text(event)
    assert "PLANTED" not in str(event)


async def test_an_attempt_that_runs_again_sends_nothing(real_sentry):  # noqa: F811
    await _tick(_job(attempts=2), AsyncMock(return_value=_failed("venue text")))
    assert real_sentry.events == []
