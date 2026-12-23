"""Phase 307 MT5RESIL — one slow MT5 answer costs a wait, never a job's attempts.

rpyc's 30 s limit is client-side: the gateway keeps running the call we stopped waiting
for and answers nobody until it ends. These tests drive the REAL jobs over the offline
transport double and pin what a job does then: it connects inside the lease and off the
event loop, keeps the lease while the gateway is silent, reads once more, and otherwise
defers without spending an attempt.
"""
from __future__ import annotations

import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest

import services.allocator_positions as ap
import services.job_worker as jw
import services.mt5_client as mt5_client
import services.mt5_concurrency as mt5_conc
from services.job_worker import DispatchOutcome, run_derive_broker_dailies_job
from services.mt5_client import Mt5Client, Mt5ClientError, Mt5GatewayTimeoutError, Mt5Session
from tests.test_allocator_positions_non_ccxt import _drive_poll_handler
from tests.test_mt5_derive_branch import (
    _FakeMt5Transport,
    _apply,
    _build_ctx,
    _canonical_deals,
    _csv_rows,
    _job,
    _patches,
)

_ACCOUNT = {"equity": 110_500.0, "balance": 110_500.0, "currency": "USD", "login": 123456}

#: The wire calls of one healthy derive, recorded from the code BEFORE this phase
#: (origin/main 46abbb6b2) with this same double. SC-6: the phase must not change it.
_HEALTHY_DERIVE_CALLS = [
    "initialize", "login", "account_info",
    "history_deals_get", "execute", "history_deals_get", "execute",
    "history_deals_get", "execute", "eval", "account_info",
]


@pytest.fixture(autouse=True)
def _clean_state(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("MT5_ENABLED", "true")
    monkeypatch.setattr("services.mt5_read._sleep", lambda _s: None)
    mt5_conc.reset_terminal_state_for_tests()
    yield
    mt5_conc.reset_terminal_state_for_tests()


class _Silent(_FakeMt5Transport):
    """A gateway that leaves the first ``silent_logins`` logins, and the first
    ``silent_probes`` ``last_error()`` probes after them, unanswered."""

    def __init__(self, *, silent_logins: int, silent_probes: int = 0, login_s: float = 0.0):
        super().__init__(account=dict(_ACCOUNT), deals=_canonical_deals())
        self.silent_logins = silent_logins
        self.silent_probes = silent_probes
        self.login_s = login_s
        self.lease_held_at: list[bool] = []

    def _note_lease(self) -> None:
        locks = mt5_conc._MT5_TERMINAL_LOCKS
        self.lease_held_at.append(any(lock.locked() for lock in locks.values()))

    def login(self, login, password=None, server=None, timeout=None):  # noqa: ANN001
        self._note_lease()
        if self.login_s:
            time.sleep(self.login_s)
        if self.silent_logins:
            self.silent_logins -= 1
            self.calls.append("login_unanswered")
            raise TimeoutError("result expired")
        return super().login(login, password, server, timeout)

    def last_error(self):
        self._note_lease()
        self.calls.append("last_error")
        if self.silent_probes:
            self.silent_probes -= 1
            raise TimeoutError("result expired")
        return self._last_error


def _derive_job(age: timedelta = timedelta(minutes=5)) -> dict[str, Any]:
    created = datetime.now(timezone.utc) - age
    return {**_job(), "claim_token": "tok-1", "created_at": created.isoformat()}


async def _derive(transport: _FakeMt5Transport, job: dict[str, Any]):
    ctx, capture = _build_ctx(transport)
    with _apply(_patches(ctx)):
        result = await run_derive_broker_dailies_job(job)
    return result, capture


def _defers(capture: dict) -> list[dict]:
    return [params for name, params in capture["rpc_calls"] if name == "defer_compute_job"]


# --------------------------------------------------------------------------- #
# Step 2 — connect inside the lease, off the event loop
# --------------------------------------------------------------------------- #
async def test_building_the_session_opens_nothing_and_the_first_login_connects_in_the_lease(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("MT5_GATEWAY_HOST", "h.railway.internal")
    monkeypatch.setenv("MT5_GATEWAY_PORT", "1")
    connects: list[tuple[int, bool]] = []
    transport = _FakeMt5Transport(account=dict(_ACCOUNT), deals=[])

    def _connect(*, host: str, port: int, timeout: float) -> _FakeMt5Transport:
        connects.append(
            (threading.get_ident(), mt5_client._MT5_LEASE_OCCUPANCY.get() is not None)
        )
        return transport

    monkeypatch.setattr(mt5_client, "_default_connect", _connect)
    session = jw._make_mt5_session("123456", "pw", "Broker-Live")
    assert connects == [], "the preflight runs on the event loop before the lease"

    assert await jw._fetch_mt5_account_balance(session, api_key_id="key-1") == 110_500.0
    assert len(connects) == 1
    thread, under_lease = connects[0]
    assert thread != threading.get_ident(), "the connect blocked the event loop"
    assert under_lease, "the connect ran without the terminal lease"


def test_an_unanswered_connect_says_connect_and_a_refused_one_keeps_its_type() -> None:
    def _client(exc: Exception) -> Mt5Client:
        def _connect(**_k: Any) -> Any:
            raise exc

        return Mt5Client("h", 1, _connect=_connect, connect_now=False)

    with pytest.raises(Mt5GatewayTimeoutError, match="connect timed out after 30 s"):
        _client(TimeoutError("result expired")).login(1, "pw", "s")
    with pytest.raises(ConnectionRefusedError):
        _client(ConnectionRefusedError("refused")).login(1, "pw", "s")
    # Never opened: nothing to tear down, and no "connection is abandoned" warning.
    _client(ConnectionRefusedError("refused")).close()


def test_only_a_timeout_is_typed_as_a_timeout() -> None:
    transport = _FakeMt5Transport(
        account=dict(_ACCOUNT), deals=[], read_exc=EOFError("stream closed")
    )
    client = Mt5Client("h", 1, _connect=lambda **_k: transport)
    with pytest.raises(Mt5ClientError) as raised:
        client.history_deals_get(0, 1)
    assert not isinstance(raised.value, Mt5GatewayTimeoutError)


# --------------------------------------------------------------------------- #
# Step 3 — hold the lease through a silence, read once more, else defer
# --------------------------------------------------------------------------- #
async def test_a_silent_login_keeps_the_lease_and_the_second_read_stores_the_same_values() -> None:
    healthy, healthy_capture = await _derive(
        _FakeMt5Transport(account=dict(_ACCOUNT), deals=_canonical_deals()), _derive_job()
    )
    mt5_conc.reset_terminal_state_for_tests()
    transport = _Silent(silent_logins=1, silent_probes=2)
    result, capture = await _derive(transport, _derive_job())

    assert healthy.outcome == result.outcome == DispatchOutcome.DONE
    assert transport.calls[:5] == [
        "initialize", "login_unanswered", "last_error", "last_error", "last_error",
    ], "it must wait for an answer before it logs in again"
    assert transport.calls.count("login") == 1
    assert transport.lease_held_at and all(transport.lease_held_at), (
        "the lease was released while the gateway was still silent"
    )
    assert "shutdown" not in transport.calls
    assert _csv_rows(capture) == _csv_rows(healthy_capture) != {}
    assert _defers(capture) == []


async def test_a_run_without_a_timeout_makes_the_calls_it_made_before_this_phase() -> None:
    transport = _FakeMt5Transport(account=dict(_ACCOUNT), deals=_canonical_deals())
    result, _capture = await _derive(transport, _derive_job())
    assert result.outcome == DispatchOutcome.DONE
    assert transport.calls == _HEALTHY_DERIVE_CALLS


async def test_a_gateway_that_stays_silent_defers_the_derive_without_an_attempt(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(jw, "_MT5_GATEWAY_SILENCE_WAIT_S", 0.0)
    transport = _Silent(silent_logins=99)
    result, capture = await _derive(transport, _derive_job())

    assert result.outcome == DispatchOutcome.DEFERRED
    assert _defers(capture) == [
        {
            "p_job_id": "j-mt5",
            "p_defer_seconds": 1200,
            "p_reason": "mt5_terminal_wait",
            "p_claim_token": "tok-1",
        }
    ]
    assert "shutdown" not in transport.calls, "a restart cannot pass a silent gateway"
    assert capture["upserts"] == []
    assert any("deferred 1200 s" in r.getMessage() for r in caplog.records), "a silent wait"


async def test_a_second_silence_defers_instead_of_reading_a_third_time() -> None:
    transport = _Silent(silent_logins=2)
    result, capture = await _derive(transport, _derive_job())
    assert result.outcome == DispatchOutcome.DEFERRED
    assert transport.calls.count("login_unanswered") == 2
    assert len(_defers(capture)) == 1


@pytest.mark.parametrize(
    "created_at",
    [
        pytest.param((datetime.now(timezone.utc) - timedelta(hours=5)).isoformat(), id="old"),
        # 10 minutes left: a 20-minute deferral would end past the window.
        pytest.param(
            (datetime.now(timezone.utc) - timedelta(hours=2, minutes=50)).isoformat(), id="too-late"
        ),
        pytest.param(None, id="unreadable"),
    ],
)
async def test_the_deferral_ends_and_the_job_then_fails_with_an_attempt_spent(
    monkeypatch: pytest.MonkeyPatch, created_at: str | None
) -> None:
    monkeypatch.setattr(jw, "_MT5_GATEWAY_SILENCE_WAIT_S", 0.0)
    result, capture = await _derive(
        _Silent(silent_logins=99), {**_derive_job(), "created_at": created_at}
    )
    assert _defers(capture) == []
    assert (result.outcome, result.error_kind) == (DispatchOutcome.FAILED, "transient")


@pytest.mark.parametrize("age_h, may_wait", [(1, True), (5, False)])
async def test_a_job_past_its_window_fails_without_waiting_out_the_silence(
    monkeypatch: pytest.MonkeyPatch, age_h: int, may_wait: bool
) -> None:
    """Ten MT5 derives share one serial lane: past the window, three attempts of each
    waiting 10 minutes on a dead gateway would hold the lane into the morning."""
    waits: list[float] = []

    def _wait(_self: Any, wait_s: float) -> bool:
        waits.append(wait_s)
        return False

    monkeypatch.setattr(Mt5Client, "wait_until_answering", _wait)
    result, capture = await _derive(
        _Silent(silent_logins=99), _derive_job(age=timedelta(hours=age_h))
    )
    assert len(waits) == 1 and (waits[0] > 500) is may_wait, waits
    assert (result.outcome == DispatchOutcome.DEFERRED) is may_wait
    assert len(_defers(capture)) == int(may_wait)


@pytest.mark.parametrize("age_h, may_wait", [(1, True), (5, False)])
@pytest.mark.parametrize("kind", ["sync_trades", "poll_allocator_positions"])
async def test_a_sync_and_a_poll_past_their_window_do_not_wait_either(
    monkeypatch: pytest.MonkeyPatch, kind: str, age_h: int, may_wait: bool
) -> None:
    waits: list[float] = []

    def _wait(_self: Any, wait_s: float) -> bool:
        waits.append(wait_s)
        return False

    monkeypatch.setattr(Mt5Client, "wait_until_answering", _wait)
    session = _poll_session(_Silent(silent_logins=99))
    job = {**_derive_job(age=timedelta(hours=age_h)), "kind": kind, "api_key_id": ap_key()}
    if kind == "sync_trades":
        ctx, _capture = _build_ctx(_FakeMt5Transport(account=dict(_ACCOUNT), deals=[]))
        ctx.exchange = session
        with _apply(_patches(ctx)):
            await jw.run_sync_trades_job(job)
    else:
        coro, _updates = _drive_poll_handler(monkeypatch, exchange=session, venue="mt5")
        coro.close()
        await jw.run_poll_allocator_positions_job(job)
    assert len(waits) == 1 and (waits[0] > 60) is may_wait, waits


def test_the_window_ends_before_the_morning_and_under_the_stalled_queue_alert() -> None:
    assert jw._MT5_SILENCE_DEFER_SECONDS < 30 * 60, "ops_staleness_check c_backfill_ceiling"
    longest_claim_delay = timedelta(minutes=86)
    assert jw._MT5_SILENCE_DEFER_MAX_AGE - longest_claim_delay >= timedelta(hours=1)
    assert jw._MT5_SILENCE_DEFER_MAX_AGE <= timedelta(hours=3), "00:40Z derives: 03:40Z"


async def test_a_read_bound_that_ends_during_login_does_not_free_the_lease(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(jw, "_MT5_DERIVE_READ_TIMEOUT_S", 0.05)
    monkeypatch.setattr(jw, "_MT5_HISTORY_WAIT_S", 0.0)
    monkeypatch.setattr(mt5_conc, "_MT5_HISTORY_TRAILING_READ_S", 0.0)
    transport = _Silent(silent_logins=0, login_s=0.4)
    result, _capture = await _derive(transport, _derive_job())
    assert result.outcome == DispatchOutcome.DONE
    assert "shutdown" not in transport.calls


async def test_a_read_that_goes_silent_after_a_slow_login_is_waited_for_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The outer bound fires while `history_deals_get` is still inside its own rpyc
    limit: the job must learn how it ended instead of restarting and letting go."""
    monkeypatch.setattr(jw, "_MT5_DERIVE_READ_TIMEOUT_S", 0.05)
    monkeypatch.setattr(jw, "_MT5_HISTORY_WAIT_S", 0.0)
    monkeypatch.setattr(mt5_conc, "_MT5_HISTORY_TRAILING_READ_S", 0.0)
    transport = _FakeMt5Transport(
        account=dict(_ACCOUNT),
        deals=_canonical_deals(),
        hang_s=0.3,
        read_exc=TimeoutError("result expired"),
    )
    result, capture = await _derive(transport, _derive_job())
    assert "shutdown" not in transport.calls
    assert transport.calls.count("login") == 2, "one more read, after an answer"
    assert result.outcome == DispatchOutcome.DEFERRED and len(_defers(capture)) == 1


async def test_a_login_whose_lease_ended_during_initialize_is_never_sent() -> None:
    transport = _FakeMt5Transport(account=dict(_ACCOUNT), deals=[])
    client = Mt5Client("h", 1, _connect=lambda **_k: transport)

    def _initialize(**_k: Any) -> bool:
        mt5_client.bump_mt5_terminal_epoch(client.terminal_key)  # the lease ended
        return True

    transport.initialize = _initialize  # type: ignore[method-assign]
    with pytest.raises(mt5_client.Mt5SessionAbandoned):
        client.login(123456, "pw", "Broker-Live")
    assert "login" not in transport.calls, "it would switch the next holder's terminal"


# --------------------------------------------------------------------------- #
# sync_trades: the advisory balance read
# --------------------------------------------------------------------------- #
def _refused(**_k: Any) -> Any:
    raise ConnectionRefusedError("refused")


async def test_a_sync_that_never_reached_the_gateway_is_not_reported_as_synced() -> None:
    session = _poll_session(_FakeMt5Transport(account=dict(_ACCOUNT), deals=[]))
    session.client._connect = _refused
    with pytest.raises(ConnectionRefusedError):
        await jw._fetch_mt5_account_balance(session, api_key_id="key-1")


async def test_a_balance_read_that_reached_the_gateway_stays_advisory(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(jw, "_MT5_BALANCE_SILENCE_WAIT_S", 0.5)
    session = _poll_session(_Silent(silent_logins=99))
    assert await jw._fetch_mt5_account_balance(session, api_key_id="key-1") is None


@pytest.mark.parametrize(
    "cause", ["terminal-in-use", "silent-connect", "lease-unavailable"]
)
async def test_a_sync_that_cannot_use_the_terminal_is_deferred(
    monkeypatch: pytest.MonkeyPatch, cause: str
) -> None:
    def _silent(**_k: Any) -> Any:
        raise TimeoutError("result expired")

    monkeypatch.setattr(jw, "_MT5_BALANCE_SILENCE_WAIT_S", 0.05)
    ctx, capture = _build_ctx(_FakeMt5Transport(account=dict(_ACCOUNT), deals=[]))
    ctx.exchange = _poll_session(_FakeMt5Transport(account=dict(_ACCOUNT), deals=[]))
    job = {**_derive_job(), "kind": "sync_trades"}
    with _apply(_patches(ctx)):
        if cause == "silent-connect":
            ctx.exchange.client._connect = _silent
            result = await jw.run_sync_trades_job(job)
        elif cause == "lease-unavailable":

            def _no_lease(*_a: Any, **_k: Any) -> Any:
                raise mt5_conc.Mt5TerminalLeaseUnavailableError("lease rpc down")

            monkeypatch.setattr(jw, "mt5_terminal_lease", _no_lease)
            result = await jw.run_sync_trades_job(job)
        else:
            async with mt5_conc.mt5_terminal_lease(ctx.exchange.client.terminal_key):
                result = await jw.run_sync_trades_job(job)
    assert result.outcome == DispatchOutcome.DEFERRED
    assert len(_defers(capture)) == 1
    assert not any(name == "advance_sync_cursor" for name, _p in capture["rpc_calls"])


# --------------------------------------------------------------------------- #
# The holdings poll: 180 s in all, so it waits for its turn and for an answer briefly
# --------------------------------------------------------------------------- #
def _poll_session(transport: _FakeMt5Transport) -> Mt5Session:
    return Mt5Session(
        client=Mt5Client("h", 1, _connect=lambda **_k: transport, connect_now=False),
        login=123456,
        investor_password="pw",
        server="Broker-Live",
        venue_account_id="123456",
    )


@pytest.mark.parametrize("cause", ["silent-gateway", "terminal-in-use"])
async def test_a_poll_that_cannot_use_the_terminal_waits_its_turn_without_an_attempt(
    monkeypatch: pytest.MonkeyPatch, cause: str
) -> None:
    session = _poll_session(_Silent(silent_logins=99))
    coro, updates = _drive_poll_handler(monkeypatch, exchange=session, venue="mt5")
    coro.close()
    deferred: list[dict] = []

    async def _defer(_supabase: Any, job: dict) -> jw.DispatchResult:
        deferred.append(job)
        return jw.DispatchResult(outcome=DispatchOutcome.DEFERRED)

    monkeypatch.setattr(jw, "_defer_mt5_terminal_wait", _defer)
    monkeypatch.setattr(ap, "_MT5_HOLDINGS_TIME_LIMIT_S", 0.0)
    monkeypatch.setattr(ap, "_MT5_HOLDINGS_LEASE_WAIT_S", 0.05)
    job = {"id": "p1", "kind": "poll_allocator_positions", "api_key_id": ap_key()}
    if cause == "terminal-in-use":
        async with mt5_conc.mt5_terminal_lease(session.client.terminal_key):
            result = await jw.run_poll_allocator_positions_job(job)
    else:
        result = await jw.run_poll_allocator_positions_job(job)
    assert result.outcome == DispatchOutcome.DEFERRED
    assert deferred == [job]
    assert not [p for t, p in updates if t == "api_keys" and "sync_error" in p], (
        "a deferred poll must not tell the owner the sync failed"
    )


async def test_a_refused_connect_fails_the_job_and_writes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """SC-6: the connect moved out of the preflight; what a refused one leaves behind
    did not change."""
    session = _poll_session(_FakeMt5Transport(account=dict(_ACCOUNT), deals=[]))
    session.client._connect = _refused
    poll, updates = _drive_poll_handler(monkeypatch, exchange=session, venue="mt5")
    with pytest.raises(ConnectionRefusedError):
        await poll
    assert not [p for t, p in updates if t == "api_keys" and "sync_status" in p]

    ctx, capture = _build_ctx(_FakeMt5Transport(account=dict(_ACCOUNT), deals=[]))
    ctx.exchange.client = Mt5Client("h", 1, _connect=_refused, connect_now=False)
    with _apply(_patches(ctx)), pytest.raises(ConnectionRefusedError):
        await jw.run_derive_broker_dailies_job(_derive_job())
    assert capture["upserts"] == []


async def test_a_healthy_poll_and_balance_read_make_the_calls_they_made_before() -> None:
    healthy = ["initialize", "login", "account_info"]
    transport = _FakeMt5Transport(account=dict(_ACCOUNT), deals=[])
    await ap._fetch_mt5_account_rows("mt5", _poll_session(transport), "key-1")
    assert transport.calls == healthy

    transport = _FakeMt5Transport(account=dict(_ACCOUNT), deals=[])
    await jw._fetch_mt5_account_balance(_poll_session(transport), api_key_id="key-1")
    assert transport.calls == healthy


def ap_key() -> str:
    from tests.test_allocator_positions_non_ccxt import API_KEY_ID

    return API_KEY_ID


def test_every_wait_fits_the_handler_that_makes_it() -> None:
    poll = jw.TIMEOUT_PER_KIND["poll_allocator_positions"]
    assert ap._MT5_HOLDINGS_TIME_LIMIT_S <= poll - 15
    assert ap._MT5_HOLDINGS_LEASE_WAIT_S < ap._MT5_HOLDINGS_TIME_LIMIT_S
    assert mt5_conc._MT5_GATEWAY_SILENCE_WAIT_S >= 530, "the longest silence measured"
    assert mt5_conc._MT5_GATEWAY_SILENCE_WAIT_S < jw.TIMEOUT_PER_KIND["derive_broker_dailies"]
