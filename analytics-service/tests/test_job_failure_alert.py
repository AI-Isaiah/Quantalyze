"""Phase 306 plan 01: a job that fails for good is one ops-alert event.

WHY: 72 jobs ended ``failed_final`` in 30 days and nobody was told. The alert must fire
once per final failure, group by what failed, say nothing about an attempt that runs
again, and carry no text that came from a venue.
"""

from __future__ import annotations

import ast
import asyncio
import inspect
import re
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from cryptography.fernet import InvalidToken

import main_worker
from services import allocator_positions, job_failure_alert, job_worker, ops_alert
from services.job_failure_alert import error_class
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


# ---------------------------------------------------------------------------
# error_class (D-03)
# ---------------------------------------------------------------------------

_UUID_A = "abcdefab-cdef-4abc-8def-abcdefabcdef"  # its first group is all letters
_UUID_B = "0a1b2c3d-1111-4222-8333-444455556666"
_OTHER = re.compile(r"other_[0-9a-f]{8}")


def _routed_kinds() -> list[str]:
    """Every kind ``dispatch`` routes, read from its own ``kind == "..."`` tests."""
    tree = ast.parse(inspect.getsource(job_worker.dispatch))
    kinds = {
        node.comparators[0].value
        for node in ast.walk(tree)
        if isinstance(node, ast.Compare)
        and isinstance(node.left, ast.Name)
        and node.left.id == "kind"
        and isinstance(node.ops[0], ast.Eq)
        and isinstance(node.comparators[0], ast.Constant)
    }
    assert len(kinds) >= 15 and set(job_worker.TIMEOUT_PER_KIND) <= kinds, kinds
    return sorted(kinds)


def _classified(exc: Exception) -> str:
    return job_worker.classify_exception(exc)[1]


@pytest.mark.parametrize(
    "message, expected",
    [
        (_classified(asyncio.TimeoutError()), "handler_timeout"),
        (allocator_positions.MT5_UNREACHABLE_NOTE, "mt5_terminal_unreachable"),
        (
            allocator_positions.SIGN_IN_FAILED_NOTE.format(
                venue=allocator_positions._venue_display("mt5")
            ),
            "mt5_sign_in_refused",
        ),
        (_classified(InvalidToken()), "credentials_not_decryptable"),
        (
            _classified(RuntimeError("service unavailable from a restricted location")),
            "venue_geo_blocked",
        ),
    ],
    ids=lambda v: v if "_" in v else "",
)
def test_the_five_fixed_prefixes_map_to_their_fixed_names(message: str, expected: str):
    """Built from the real constants, so a reworded message turns this red."""
    assert error_class("poll_allocator_positions", message) == expected


@pytest.mark.parametrize(
    "kind, message, expected",
    [
        (
            "derive_broker_dailies",
            "derive_broker_dailies: mt5 read transient error — retrying",
            "mt5_read_transient_error",
        ),
        (
            "stitch_composite",
            "run_stitch_composite_job: strategy_id missing",
            "strategy_id_missing",
        ),
    ],
)
def test_our_own_prefixed_text_gives_its_leading_whole_words(
    kind: str, message: str, expected: str
):
    assert error_class(kind, message) == expected


def test_the_mt5_history_message_has_a_readable_class():
    message = job_worker._MT5_HISTORY_UNSETTLED_MESSAGE
    assert error_class("derive_broker_dailies", message).startswith("the_mt5_deal_history")


@pytest.mark.parametrize("uuid", [_UUID_A, _UUID_B])
def test_a_uuid_after_our_prefix_never_contributes_a_letter(uuid: str):
    assert error_class("x", f"run_x_job: api_key {uuid} not found") == "api_key"


def test_a_prefixed_text_with_no_usable_leading_word_falls_back_to_the_hash():
    assert _OTHER.fullmatch(
        error_class("sync_funding", "sync_funding: 3 upsert batch(es) failed")
    )


def test_foreign_text_leaves_only_as_other_and_eight_hex():
    """Venue text can hold a credential, a symbol or an account number."""
    planted = "apiKey=SECRETVALUE BTCUSDT account 88123456 rejected"
    assert _OTHER.fullmatch(error_class("sync_trades", planted))
    # Another kind's prefix is not this job's own text either.
    assert _OTHER.fullmatch(error_class("sync_trades", "sync_funding: SECRETVALUE"))


def test_the_hash_is_the_same_when_only_numbers_or_uuids_differ():
    """Or one fault on two strategies would open two issues."""
    first = error_class("sync_trades", f"row 17 of {_UUID_A} refused")
    assert first == error_class("sync_trades", f"row 9 of {_UUID_B} refused")
    assert first != error_class("sync_trades", f"row 9 of {_UUID_B} accepted")


def test_every_real_job_kind_with_the_longest_class_is_a_valid_cause():
    """A cause outside the charset or the 64 characters is paged as `unrecognised`."""
    for kind in _routed_kinds():
        for message in [
            *(prefix for prefix, _ in job_failure_alert._FIXED),
            f"{kind}: " + "word " * 40,
            f"{kind}: " + "w" * 80,
            "foreign text",
        ]:
            cause = f"{kind}:{error_class(kind, message)}"
            assert re.fullmatch(ops_alert.OPS_ALERT_CAUSE_RE, cause), cause


@pytest.mark.parametrize("message", [None, ""])
def test_a_none_or_empty_message_has_a_class(message: str | None):
    assert _OTHER.fullmatch(error_class("sync_trades", message))
