"""Phase 306 plan 01: a job that fails for good is one ops-alert event.

WHY: 72 jobs ended ``failed_final`` in 30 days and nobody was told. The alert must fire
once per final failure, group by what failed, say nothing about an attempt that runs
again, and carry no text that came from a venue.
"""

from __future__ import annotations

import ast
import asyncio
import inspect
import logging
import re
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import ccxt.async_support as ccxt
import pytest
from cryptography.fernet import InvalidToken

import main_worker
from services import (
    allocator_positions,
    job_failure_alert,
    job_worker,
    mt5_outage_alert,
    ops_alert,
    ops_alert_open,
)
from services.exchange import BinancePerSymbolFetchError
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


def test_two_signed_urls_of_one_venue_timeout_are_one_class():
    """ccxt puts the signed url in its timeout text, and the signature changes every time."""

    def _timeout(stamp: int, signature: str) -> str:
        url = f"https://api.venue.test/v3/myTrades?timestamp={stamp}&signature={signature}"
        return job_worker.classify_exception(ccxt.RequestTimeout(f"binance GET {url}"))[1]

    first = error_class("sync_trades", _timeout(1, "ab12" * 16))
    assert first == error_class("sync_trades", _timeout(2, "cdef" * 16))


def test_a_long_hex_request_id_does_not_split_a_class():
    first = error_class("sync_trades", f"gateway refused {'deadbeef' * 4}")
    assert first == error_class("sync_trades", f"gateway refused {'cafebabe' * 4}")


def test_the_example_symbol_of_a_binance_fills_failure_does_not_split_a_class():
    """The symbol comes from a set, so it differs between strategies and restarts."""

    def _failed(symbol: str) -> str:
        error = BinancePerSymbolFetchError([symbol], ccxt.RequestTimeout("binance GET"))
        return job_worker.classify_exception(error)[1]

    first = error_class("reconcile_strategy", _failed("BTCUSDT"))
    assert first == error_class("reconcile_strategy", _failed("1000SHIBUSDC"))


def test_one_venue_error_page_is_one_class_whatever_the_length_of_the_query():
    """The message is cut at 500 characters, so a longer url leaves less of the page."""

    def _bad_gateway(query: str) -> str:
        page = "<html><head><title>502 Bad Gateway</title></head><body>" + "edge " * 200
        text = f"bybit GET https://api.venue.test/v5/execution/list?{query} 502 Bad Gateway {page}"
        return job_worker.classify_exception(ccxt.ExchangeNotAvailable(text))[1]

    first = error_class("reconcile_strategy", _bad_gateway("limit=100"))
    assert first == error_class(
        "reconcile_strategy", _bad_gateway("limit=100&cursor=" + "page_token" * 9)
    )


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


# ---------------------------------------------------------------------------
# No page per job during a reported MT5 outage (D-06), or for the user's own refused
# key (D-07). The helper never raises and never waits long (D-08).
# ---------------------------------------------------------------------------

_OPEN = ops_alert_open.OpenPage("mt5_jobs_terminal", "dark", None)
_MT5_DOWN = _failed(allocator_positions.MT5_UNREACHABLE_NOTE)


class _FakeDb:
    """The two single-row reads of the venue lookup, over ``{table: {id: row}}``."""

    def __init__(self, tables: dict[str, dict[str, dict[str, Any]]]) -> None:
        self.tables = tables

    def table(self, name: str) -> MagicMock:
        query = MagicMock()
        query.select.return_value = query
        query.maybe_single.return_value = query

        def _eq(column: str, value: str) -> MagicMock:
            assert column == "id"
            query.execute.return_value = MagicMock(data=self.tables[name].get(value))
            return query

        query.eq.side_effect = _eq
        return query


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch):
    """An open MT5 jobs-terminal page, one MT5 key and one OKX key, and a page spy."""
    page = AsyncMock()
    read_open_page = AsyncMock(return_value=_OPEN)
    db = _FakeDb(
        {
            "api_keys": {"k-mt5": {"exchange": "mt5"}, "k-okx": {"exchange": "okx"}},
            "strategies": {
                "s-mt5": {"api_key_id": "k-mt5"},
                "s-okx": {"api_key_id": "k-okx"},
                "s-none": {"api_key_id": None},
            },
        }
    )
    monkeypatch.setattr(ops_alert, "page", page)
    monkeypatch.setattr(ops_alert_open, "read_open_page", read_open_page)
    monkeypatch.setattr(job_failure_alert, "get_supabase", lambda: db, raising=False)
    return MagicMock(page=page, read_open_page=read_open_page, db=db)


def _key_job(key: str = "k-mt5", kind: str = "poll_allocator_positions") -> dict[str, Any]:
    return _job(kind, strategy_id=None, api_key_id=key)


@pytest.mark.parametrize(
    "job",
    [_key_job(), _job("derive_broker_dailies", strategy_id="s-mt5", api_key_id=None)],
    ids=["by-api-key", "through-the-strategy"],
)
async def test_an_mt5_failure_during_an_open_outage_page_sends_nothing_and_warns_once(
    world, caplog, job: dict[str, Any]
):
    """The founder was already told the terminal is down."""
    with caplog.at_level(logging.WARNING):
        await job_failure_alert.page_final_job_failure(job, _MT5_DOWN)
    world.page.assert_not_awaited()
    world.read_open_page.assert_awaited_once_with(
        mt5_outage_alert._SOURCE_BY_ROLE[mt5_outage_alert.ROLE_JOBS]
    )
    (record,) = caplog.records
    assert record.levelno == logging.WARNING
    for part in (job["kind"], "mt5_terminal_unreachable", "job-1"):
        assert part in record.getMessage()


async def test_with_no_page_open_the_same_failure_is_sent(world):
    """No outage page was open on any night the MT5 jobs died in December."""
    world.read_open_page.return_value = None
    await job_failure_alert.page_final_job_failure(_key_job(), _MT5_DOWN)
    world.page.assert_awaited_once()


@pytest.mark.parametrize(
    "job, result",
    [
        pytest.param(_key_job(), _failed("refused", "permanent"), id="permanent"),
        pytest.param(_key_job("k-okx"), _MT5_DOWN, id="another-venue"),
        pytest.param(
            _job("sync_trades", strategy_id="s-okx"), _MT5_DOWN, id="another-venue-strategy"
        ),
        pytest.param(
            _job("compute_analytics_from_csv", strategy_id="s-mt5"),
            _MT5_DOWN,
            id="kind-that-never-logs-in",
        ),
        pytest.param(
            _job("poll_positions", strategy_id="s-mt5"),
            _failed("KeyError", "unknown"),
            id="unknown-error-kind",
        ),
        pytest.param(_key_job("k-gone"), _MT5_DOWN, id="missing-key-row"),
        pytest.param(_job("sync_trades", strategy_id="s-none"), _MT5_DOWN, id="no-key"),
    ],
)
async def test_a_failure_the_outage_does_not_explain_is_sent_although_a_page_is_open(
    world, job: dict[str, Any], result: DispatchResult
):
    await job_failure_alert.page_final_job_failure(job, result)
    world.page.assert_awaited_once()


async def test_an_unreadable_open_page_is_not_an_outage_so_the_failure_is_sent(world):
    world.read_open_page.side_effect = RuntimeError("sink down")
    await job_failure_alert.page_final_job_failure(_key_job(), _MT5_DOWN)
    world.page.assert_awaited_once()


async def test_an_unreadable_venue_is_sent(world, monkeypatch):
    monkeypatch.setattr(
        job_failure_alert, "db_execute", AsyncMock(side_effect=RuntimeError("db"))
    )
    await job_failure_alert.page_final_job_failure(_key_job(), _MT5_DOWN)
    world.page.assert_awaited_once()


async def test_a_venue_read_that_exceeds_its_bound_is_sent(world, monkeypatch):
    """A slow database must not hold the worker loop, nor hide the failure."""

    async def _never(_fn: Any) -> Any:
        await asyncio.Event().wait()

    monkeypatch.setattr(job_failure_alert, "db_execute", _never)
    monkeypatch.setattr(job_failure_alert, "_VENUE_READ_TIMEOUT_S", 0.01)
    await asyncio.wait_for(
        job_failure_alert.page_final_job_failure(_key_job(), _MT5_DOWN), timeout=2
    )
    world.page.assert_awaited_once()


@pytest.mark.parametrize(
    "flow, message, error_kind, sent",
    [
        ("onboard", "validate failed: KEY_INVALID_PERMISSIONS", "permanent", 0),
        # A stored key that worked before: nobody typed it just now.
        ("resync", "validate failed: AUTH_FAILED", "permanent", 1),
        (None, "validate failed: AUTH_FAILED", "permanent", 1),
        ("onboard", "validate failed: KEY_NETWORK_TIMEOUT", "transient", 1),
        ("onboard", "process_key_long: API key not found", "permanent", 1),
        ("onboard", "Handler exceeded timeout: ", "transient", 1),
    ],
)
async def test_only_the_users_own_refused_key_is_silent_for_process_key_long(
    world, flow: str | None, message: str, error_kind: str, sent: int
):
    world.read_open_page.return_value = None
    job = _job("process_key_long", metadata={"flow_type": flow} if flow else None)
    await job_failure_alert.page_final_job_failure(job, _failed(message, error_kind))
    assert world.page.await_count == sent


async def test_a_validate_failed_text_of_another_kind_is_sent(world):
    await job_failure_alert.page_final_job_failure(
        _job(), _failed("validate failed: X", "permanent")
    )
    world.page.assert_awaited_once()


@pytest.mark.parametrize("attempts, sent", [(3, 1), (2, 0)])
async def test_a_job_marked_by_the_fallback_is_sent_only_when_it_will_not_run_again(
    world, attempts: int, sent: int
):
    """D-05 through the real ``dispatch_tick``: the handler router itself crashed."""
    await _tick(_job(attempts=attempts), AsyncMock(side_effect=RuntimeError("crash")))
    assert world.page.await_count == sent


async def test_the_helper_never_raises(world, caplog):
    world.page.side_effect = RuntimeError("PLANTED")
    with caplog.at_level(logging.ERROR):
        await job_failure_alert.page_final_job_failure(_job(), _failed("x"))
    (record,) = caplog.records
    assert "exc_class=RuntimeError" in record.getMessage()
    assert "PLANTED" not in caplog.text


@pytest.mark.parametrize("where", ["page", "read_open_page"])
async def test_a_cancellation_passes_through(world, where: str):
    getattr(world, where).side_effect = asyncio.CancelledError()
    job = _key_job() if where == "read_open_page" else _job("compute_portfolio")
    with pytest.raises(asyncio.CancelledError):
        await job_failure_alert.page_final_job_failure(job, _MT5_DOWN)
