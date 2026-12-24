"""MT5SYNC hotfix (2026-08-06) — regression tests for the KEY-SYNC path
receiving an ``Mt5Session``.

PROD defect: v1.15 (Phase 136) isinstance-routed the DERIVE branch only
(``run_derive_broker_dailies_job``). The KEY-SYNC path still called
ccxt-shaped members on the mt5 holder:

  * ``fetch_allocator_holdings`` → ``_fetch_spot_rows`` →
    ``exchange.fetch_balance()`` → AttributeError
    "'Mt5Session' object has no attribute 'fetch_balance'" → the generic
    ``except Exception`` in ``run_poll_allocator_positions_job`` stamped
    every founder MT5 key ``api_keys.sync_status='error'`` on the daily
    ``enqueue_poll_allocator_positions_for_all_keys`` fan-out (PROD census
    2026-08-05: all 3 founder MT5 keys at sync_status='error').
  * ``run_sync_trades_job`` → ``fetch_all_trades`` → ``fetch_daily_pnl`` →
    ``exchange.id`` → AttributeError "'Mt5Session' object has no attribute
    'id'" (Sentry QUANTALYZE-K).

These are WIRING tests (Rule 9 / test-the-call-site discipline, mirroring
tests/test_mt5_derive_branch.py): they drive the REAL sync handlers with an
offline ``Mt5Session`` built over the ``Mt5Client`` ``_connect`` injection
seam (no ``mt5linux``, no network, no terminal). Pre-fix, the handler tests
fail with exactly the two PROD AttributeErrors above.
"""
from __future__ import annotations

import logging
from unittest.mock import MagicMock

import pytest

import services.job_worker as jw
from services.allocator_positions import fetch_allocator_holdings
from services.closed_sets import MT5_DISABLED_DETAIL
from services.job_worker import DispatchOutcome
from services.mt5_client import Mt5Client, Mt5ServerMismatchError, Mt5Session


ALLOCATOR_ID = "00000000-0000-0000-0000-0000000000aa"
API_KEY_ID = "00000000-0000-0000-0000-000000000001"
EXPECTED_LOGIN = 123456
# Hand literals (oracle discipline): equity ≠ balance so an equity/balance
# swap in the routed read turns the assertion RED.
ACCOUNT_EQUITY = 50_123.45
ACCOUNT_BALANCE = 50_000.0


# ---------------------------------------------------------------------------
# Offline transport double (the mt5_client.py _connect injection seam) —
# minimal subset of tests/test_mt5_derive_branch.py's _FakeMt5Transport.
# ---------------------------------------------------------------------------
class _NT:
    """A netref-namedtuple stand-in: Mt5Client._materialize requires ._asdict()."""

    def __init__(self, d: dict) -> None:
        self._d = dict(d)

    def _asdict(self) -> dict:
        return dict(self._d)



class _FakeRpycConn:
    """The name-mangled `_MetaTrader5__conn` seam mt5linux 0.1.9 exposes — and since
    153.3-06 / **D-35** the ONLY thing `Mt5Client.close()`/`release()` touch.

    Present so these doubles EXERCISE the real transport teardown instead of falling
    through to the "no rpyc transport close reachable" WARNING branch, which would
    mean the close paths here were silently walking a route production never takes.
    """

    def __init__(self, calls: list) -> None:
        self._calls = calls
        self.close_calls = 0
        # rpyc classic's remote-namespace seam (MT5DEAL-01). `history_deals_get`
        # materializes deals on the FAR side of the wire, because doing it here
        # costs one round-trip per deal per field — MEASURED 60ms/deal live, 29.9s
        # for 493 deals against a 40s bound. `execute()` really execs, so these
        # doubles run the REAL remote source instead of a stand-in that could drift.
        self.namespace: dict = {}
        self.execute_calls = 0

    def execute(self, src: str) -> None:
        self.execute_calls += 1
        self._calls.append("execute")
        exec(src, self.namespace)  # noqa: S102 — running the real source is the point

    def close(self):
        self.close_calls += 1
        self._calls.append("transport_close")

class _FakeMt5Transport:
    """Records every call so 'zero terminal IPC' assertions are falsifiable."""

    def __init__(self, *, account: dict, report_server: bool = True) -> None:
        self._account = account
        self.calls: list[str] = []
        self._MetaTrader5__conn = _FakeRpycConn(self.calls)
        # 225-21: a correct session reports the broker server it was logged in to.
        # `login` records the server it is given and `account_info` echoes it ONLY when
        # the configured dict names none; a configured "server" of any value is returned
        # verbatim. `report_server=False` turns the echo off (a snapshot with no server
        # key at all).
        self._report_server = report_server
        self._logged_in_server: object = None

    def initialize(self, **kwargs):
        # **kwargs: initialize() carries its own `timeout=` ms ceiling (153.3 / D-24).
        self.calls.append("initialize")
        return True

    def login(self, login, password=None, server=None, timeout=None):  # noqa: ANN001
        self.calls.append("login")
        self._logged_in_server = server
        return True

    def account_info(self):
        self.calls.append("account_info")
        reported = dict(self._account)
        if self._report_server and "server" not in reported:
            reported["server"] = self._logged_in_server
        return _NT(reported)

    def history_deals_get(self, from_ts, to_ts):  # noqa: ANN001
        self.calls.append("history_deals_get")
        return ()

    def last_error(self):
        return (0, "unknown")

    def shutdown(self):
        self.calls.append("shutdown")


def _account(**overrides: object) -> dict:
    base: dict = {
        "login": EXPECTED_LOGIN,
        "equity": ACCOUNT_EQUITY,
        "balance": ACCOUNT_BALANCE,
        "currency": "USD",
    }
    base.update(overrides)
    return base


def _session(transport: _FakeMt5Transport) -> Mt5Session:
    def _connect(*, host, port, timeout):  # noqa: ANN001
        return transport

    client = Mt5Client("h", 1, _connect=_connect)
    return Mt5Session(
        client=client,
        login=EXPECTED_LOGIN,
        investor_password="pw",
        server="Broker-Live",
        venue_account_id=str(EXPECTED_LOGIN),
    )


# ---------------------------------------------------------------------------
# 1 — fetch_allocator_holdings: mt5 dispatches away from ccxt, never crashes
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_fetch_allocator_holdings_mt5_dark_skips_without_terminal_ipc(
    monkeypatch,
):
    """Pre-hotfix: AttributeError "'Mt5Session' object has no attribute
    'fetch_balance'" from _fetch_spot_rows — the exact PROD sync_error.

    The hotfix returned a silent ([], None) no-op. Phase 151 (AUM-02) replaced
    it with venue dispatch, so mt5 can never reach the ccxt body. With the
    go-dark flag OFF the branch skips at the kill switch with END-USER copy and
    ZERO terminal IPC — never a pretend-success, never a crash."""
    monkeypatch.delenv("MT5_ENABLED", raising=False)
    transport = _FakeMt5Transport(account=_account())

    rows, warning = await fetch_allocator_holdings("mt5", _session(transport))

    assert rows == []
    assert warning == MT5_DISABLED_DETAIL
    assert transport.calls == [], (
        "the mt5 holdings skip must not perform any terminal IPC; "
        f"observed {transport.calls}"
    )


@pytest.mark.asyncio
async def test_fetch_allocator_holdings_mt5_enabled_reads_account_equity(
    monkeypatch,
):
    """AUM-02, the substantive fix: with MT5 live, an MT5 key CONTRIBUTES —
    one account-equity row read through login + account_info, never a ccxt
    surface and never the deal ledger."""
    monkeypatch.setenv("MT5_ENABLED", "true")
    transport = _FakeMt5Transport(account=_account())

    rows, warning = await fetch_allocator_holdings(
        "mt5", _session(transport), API_KEY_ID
    )

    assert warning is None
    assert len(rows) == 1
    assert rows[0]["venue"] == "mt5"
    assert rows[0]["value_usd"] == pytest.approx(ACCOUNT_EQUITY)
    assert rows[0]["value_usd"] != pytest.approx(ACCOUNT_BALANCE)
    assert "login" in transport.calls
    assert "account_info" in transport.calls
    assert "history_deals_get" not in transport.calls


# ---------------------------------------------------------------------------
# 2 — run_poll_allocator_positions_job: an mt5 key reaches a SUCCESS status
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_run_poll_allocator_positions_job_mt5_reaches_complete(
    monkeypatch, api_key_row_factory
):
    """The daily fan-out handler must complete for a healthy MT5 key:
    sync_status='complete' + last_sync_at stamped — never the pre-hotfix
    sync_status='error' with the fetch_balance AttributeError.

    Phase 151 (AUM-02) makes this a REAL sync rather than a no-op completion:
    the key's account equity is read and persisted, so an MT5 account actually
    contributes to the allocator's book."""
    from services import audit as audit_module

    monkeypatch.setenv("MT5_ENABLED", "true")

    key_row = api_key_row_factory(
        id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="mt5"
    )
    transport = _FakeMt5Transport(account=_account())

    mock_supabase = MagicMock()
    updates: list[tuple[str, dict]] = []

    def _table(name: str) -> MagicMock:
        tbl = MagicMock()

        def _update(payload: dict) -> MagicMock:
            updates.append((name, payload))
            chain = MagicMock()
            chain.eq.return_value = chain
            chain.execute.return_value = MagicMock(data=[{"id": API_KEY_ID}])
            return chain

        tbl.update.side_effect = _update
        return tbl

    mock_supabase.table.side_effect = _table

    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row=None,
        key_row=key_row,
        exchange=_session(transport),
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    monkeypatch.setattr(jw, "_allocator_key_preflight", _fake_preflight)
    monkeypatch.setattr(audit_module, "log_audit_event", MagicMock())

    job = {
        "id": "job-1",
        "kind": "poll_allocator_positions",
        "api_key_id": API_KEY_ID,
    }

    result = await jw.run_poll_allocator_positions_job(job)

    assert result.outcome == DispatchOutcome.DONE, (
        f"expected DONE, got {result.outcome} / {result.error_message}"
    )
    api_key_updates = [p for (name, p) in updates if name == "api_keys"]
    assert api_key_updates, "expected an api_keys status update"
    final = api_key_updates[-1]
    assert final["sync_status"] == "complete"
    assert final.get("sync_error") is None
    assert final.get("last_sync_at"), "last_sync_at must be stamped on success"


# ---------------------------------------------------------------------------
# 3 — run_sync_trades_job: mt5 routes balance to account_info, skips ccxt
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_run_sync_trades_job_mt5_routes_balance_and_skips_ccxt(monkeypatch):
    """Pre-fix: AttributeError "'Mt5Session' object has no attribute 'id'"
    from fetch_all_trades → fetch_daily_pnl (Sentry QUANTALYZE-K). Post-fix:
    the mt5 arm reads equity via the Mt5Client login+account_info path,
    persists it through advance_sync_cursor (account_balance_usdt +
    last_sync_at), never calls the sync_trades RPC (no ccxt daily-PnL rows
    exist for mt5), and still enqueues the derive_broker_dailies follow-on
    (the SINGLE mt5 deal-ledger read path from Phase 136)."""
    transport = _FakeMt5Transport(account=_account())

    mock_supabase = MagicMock()
    rpc_calls: list[tuple[str, dict]] = []

    def _rpc(name: str, payload: dict) -> MagicMock:
        rpc_calls.append((name, payload))
        stub = MagicMock()
        stub.execute.return_value = MagicMock(data=True)
        return stub

    mock_supabase.rpc.side_effect = _rpc
    # strategy_analytics flag reads/writes (only reached when raw-trade
    # ingestion is enabled) — inert chain.
    tbl = MagicMock()
    tbl.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = MagicMock(
        data=None
    )
    tbl.upsert.return_value.execute.return_value = MagicMock(data=1)
    mock_supabase.table.return_value = tbl

    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row={"id": "strat-mt5", "user_id": "u1"},
        key_row={
            "id": "key-mt5",
            "user_id": "u1",
            "exchange": "mt5",
            "last_sync_at": None,
            "last_fetched_trade_timestamp": None,
        },
        exchange=_session(transport),
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    monkeypatch.setattr(jw, "_exchange_preflight", _fake_preflight)

    job = {"id": "job-1", "kind": "sync_trades", "strategy_id": "strat-mt5"}

    result = await jw.run_sync_trades_job(job)

    assert result.outcome == DispatchOutcome.DONE, (
        f"expected DONE, got {result.outcome} / {result.error_message}"
    )
    assert result.trade_count == 0

    # The routed read reached the terminal via login + account_info —
    # NEVER a ccxt fetch surface.
    assert "login" in transport.calls
    assert "account_info" in transport.calls
    assert "history_deals_get" not in transport.calls, (
        "sync_trades must not mint a second mt5 deal-ledger read path — "
        "the deal fetch belongs to run_derive_broker_dailies_job"
    )

    by_name = {name: payload for (name, payload) in rpc_calls}
    assert "sync_trades" not in by_name, (
        "no ccxt daily-PnL rows exist for mt5 — the sync_trades RPC must not run"
    )
    advance = by_name.get("advance_sync_cursor")
    assert advance is not None, f"expected advance_sync_cursor, got {rpc_calls}"
    assert advance["p_account_balance"] == pytest.approx(ACCOUNT_EQUITY)
    assert advance["p_last_sync_at"] is not None
    assert advance["p_last_fetched_ts"] is None, (
        "the MT5 arm reads no fills, so the fills cursor is left untouched "
        "(VREAD-08); before Phase 232 it stamped wall-clock now"
    )

    follow_on = by_name.get("enqueue_compute_job")
    assert follow_on is not None, "expected the derive_broker_dailies follow-on"
    assert follow_on["p_kind"] == "derive_broker_dailies"


# ---------------------------------------------------------------------------
# 4/5/6 — _fetch_mt5_account_balance edge discipline
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_fetch_mt5_account_balance_returns_equity():
    """account_info().equity (balance + floating uPnL — the v1.8 MT5
    convention the derive anchor uses) is the account_balance_usdt analog."""
    transport = _FakeMt5Transport(account=_account())
    value = await jw._fetch_mt5_account_balance(_session(transport))
    assert value == pytest.approx(ACCOUNT_EQUITY)


@pytest.mark.asyncio
async def test_fetch_mt5_account_balance_refuses_mismatched_login():
    """MT5CONC-02 login bracket: a mis-routed terminal presenting a DIFFERENT
    account must NEVER have its equity stamped onto this key — best-effort
    None, sync continues without a balance snapshot."""
    transport = _FakeMt5Transport(account=_account(login=999_999))
    value = await jw._fetch_mt5_account_balance(_session(transport))
    assert value is None


@pytest.mark.asyncio
async def test_fetch_mt5_account_balance_refuses_non_finite():
    """A NaN/Inf equity is a poisoned snapshot — refuse it (None), mirroring
    the derive branch's non-finite anchor refusal."""
    transport = _FakeMt5Transport(account=_account(equity=float("nan")))
    value = await jw._fetch_mt5_account_balance(_session(transport))
    assert value is None


@pytest.mark.asyncio
async def test_fetch_mt5_account_balance_read_error_is_best_effort_none(monkeypatch):
    """A transport raise mirrors fetch_usdt_balance's swallow-with-warning
    ccxt contract: None, never a job-failing raise (the balance snapshot is
    advisory; the derive follow-on owns the load-bearing equity read)."""
    transport = _FakeMt5Transport(account=_account())

    def _boom():
        raise RuntimeError("wedged pipe")

    transport.account_info = _boom  # type: ignore[method-assign]
    value = await jw._fetch_mt5_account_balance(_session(transport))
    assert value is None


# ---------------------------------------------------------------------------
# 164.6.6.2 / D-14 — the sync balance arm never writes a non-USD number into a USD
# field (api_keys.account_balance_usdt). T-164.6.6.2-09.
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
@pytest.mark.parametrize("currency", ["BTC", "btc", "EUR", "GBP", "b!tc", "", "   ", None])
async def test_fetch_mt5_account_balance_is_none_for_a_non_usd_or_unreadable_currency(
    currency,
):
    """A BTC account's equity (0.1105 here) is a number of BTC. Returned as the USD
    balance it would be written to ``account_balance_usdt`` and read as $0.11. EUR has
    no USD reading either, and an unreadable currency cannot be assumed USD. All of
    them return None under the function's own advisory contract, so the sync completes
    without a snapshot instead of writing a wrong one."""
    transport = _FakeMt5Transport(
        account=_account(currency=currency, equity=0.1105, balance=0.1105)
    )
    assert await jw._fetch_mt5_account_balance(_session(transport)) is None


@pytest.mark.asyncio
@pytest.mark.parametrize("currency", ["USD", "usd", "USDT", "USDC", "EURR", "DAI"])
async def test_fetch_mt5_account_balance_still_returns_equity_for_the_usd_family(
    currency,
):
    """D-04: the USD family behaves exactly as before this phase."""
    transport = _FakeMt5Transport(account=_account(currency=currency))
    value = await jw._fetch_mt5_account_balance(_session(transport))
    assert value == pytest.approx(ACCOUNT_EQUITY)


# ---------------------------------------------------------------------------
# 225-20 (PR-2c0) + 225-21 — the balance read and the holdings read write the SAME
# one-line server verdict the derive's read writes
# (`services.mt5_read.log_mt5_poll_server_verdict`), and since 225-21 each then REFUSES a
# session that is not on the requested broker server (CONTEXT Q6 items 1 and 2, review
# WR-01 of PR-2c). The line stays BESIDE the bracket, written before it, so a refused poll
# is still attributed to its key. A mismatched LOGIN writes no verdict because the login
# bracket raises first. No line, note or message carries a login, a server or the
# password (T-225-65, T-225-73).
# ---------------------------------------------------------------------------
_VERDICT_LOGGER = "quantalyze.analytics.mt5_read"
_VERDICT_MSG = "mt5 poll server verdict"
_OTHER_SERVER = "Broker-Demo"
_MATCHING = pytest.param("Broker-Live", "True", id="matching")
_REFUSED_CASES = [
    pytest.param(_OTHER_SERVER, "False", id="other-server"),
    pytest.param(None, "not_captured", id="no-server"),
]


def _verdict_lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [r.getMessage() for r in caplog.records if _VERDICT_MSG in r.getMessage()]


def _assert_no_secret(line: str) -> None:
    folded = line.casefold()
    for secret in ("broker-live", "broker-demo", str(EXPECTED_LOGIN), "999999", "pw"):
        assert secret not in folded, (secret, line)


def _account_reporting(server: str | None, **overrides: object) -> dict:
    account = _account(**overrides)
    if server is not None:
        account["server"] = server
    return account


def _transport_reporting(server: str | None, **overrides: object) -> _FakeMt5Transport:
    """A fake whose snapshot reports ``server``; ``None`` is the not-captured case, so the
    echo is switched off and the snapshot carries no server key."""
    return _FakeMt5Transport(
        account=_account_reporting(server, **overrides), report_server=server is not None
    )


@pytest.mark.asyncio
async def test_a_matching_server_balance_read_returns_the_equity_after_one_true_line(
    caplog: pytest.LogCaptureFixture,
) -> None:
    transport = _transport_reporting("Broker-Live")

    with caplog.at_level(logging.INFO, logger=_VERDICT_LOGGER):
        value = await jw._fetch_mt5_account_balance(
            _session(transport), api_key_id=API_KEY_ID
        )

    assert value == pytest.approx(ACCOUNT_EQUITY)
    lines = _verdict_lines(caplog)
    assert len(lines) == 1, lines
    assert lines[0] == (
        f"{_VERDICT_MSG} site=sync_trades_balance holder={API_KEY_ID} "
        "session_server_matches_requested=True"
    )
    _assert_no_secret(lines[0])


@pytest.mark.asyncio
@pytest.mark.parametrize(("server", "label"), _REFUSED_CASES)
async def test_the_balance_read_refuses_another_server_after_one_verdict_line(
    caplog: pytest.LogCaptureFixture, server: str | None, label: str
) -> None:
    """Function level. Another server, or none, returns None (the sync completes with no
    balance snapshot); exactly ONE verdict record is written before the refusal; the
    failure WARNING names ``exc_class=Mt5ServerMismatchError`` and carries no server or
    login."""
    transport = _transport_reporting(server)

    with caplog.at_level(logging.INFO, logger=_VERDICT_LOGGER), caplog.at_level(
        logging.INFO, logger="quantalyze.analytics.job_worker"
    ):
        value = await jw._fetch_mt5_account_balance(
            _session(transport), api_key_id=API_KEY_ID
        )

    assert value is None
    lines = _verdict_lines(caplog)
    assert len(lines) == 1, lines
    assert lines[0] == (
        f"{_VERDICT_MSG} site=sync_trades_balance holder={API_KEY_ID} "
        f"session_server_matches_requested={label}"
    )
    warnings = [
        r.getMessage() for r in caplog.records if "mt5 balance read failed" in r.getMessage()
    ]
    assert len(warnings) == 1, warnings
    assert "exc_class=Mt5ServerMismatchError" in warnings[0]
    # review round 1 (MEDIUM-3): the failure WARNING names the key it is for.
    assert f"key={API_KEY_ID}" in warnings[0]
    for blob in [lines[0], warnings[0]]:
        _assert_no_secret(blob)


@pytest.mark.asyncio
async def test_a_balance_read_on_a_mismatched_login_writes_no_verdict_and_still_returns_none(
    caplog: pytest.LogCaptureFixture,
) -> None:
    transport = _FakeMt5Transport(
        account=_account_reporting("Broker-Live", login=999_999)
    )

    with caplog.at_level(logging.INFO, logger=_VERDICT_LOGGER):
        value = await jw._fetch_mt5_account_balance(
            _session(transport), api_key_id=API_KEY_ID
        )

    assert value is None
    assert _verdict_lines(caplog) == []


@pytest.mark.asyncio
async def test_a_matching_server_holdings_read_returns_the_row_after_one_true_line(
    monkeypatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setenv("MT5_ENABLED", "true")
    transport = _transport_reporting("Broker-Live")

    with caplog.at_level(logging.INFO, logger=_VERDICT_LOGGER):
        rows, warning = await fetch_allocator_holdings(
            "mt5", _session(transport), API_KEY_ID
        )

    assert warning is None
    assert len(rows) == 1
    assert rows[0]["value_usd"] == pytest.approx(ACCOUNT_EQUITY)
    lines = _verdict_lines(caplog)
    assert len(lines) == 1, lines
    assert lines[0] == (
        f"{_VERDICT_MSG} site=allocator_holdings holder={API_KEY_ID} "
        "session_server_matches_requested=True"
    )
    _assert_no_secret(lines[0])


@pytest.mark.asyncio
@pytest.mark.parametrize(("server", "label"), _REFUSED_CASES)
async def test_the_holdings_read_refuses_another_server_into_the_transient_note(
    monkeypatch, caplog: pytest.LogCaptureFixture, server: str | None, label: str
) -> None:
    """Function level. The read raises ``AllocatorHoldingsSyncTransientError`` whose text is
    ``MT5_UNREACHABLE_NOTE`` and whose cause is the ``Mt5ServerMismatchError``; one verdict
    record precedes it; the terminal restart ran; the arm's WARNING says the login was
    presented "on another broker server" and carries no server value or login."""
    from services.allocator_positions import (
        MT5_UNREACHABLE_NOTE,
        AllocatorHoldingsSyncTransientError,
    )

    monkeypatch.setenv("MT5_ENABLED", "true")
    transport = _transport_reporting(server)

    with caplog.at_level(logging.INFO, logger=_VERDICT_LOGGER), caplog.at_level(
        logging.INFO, logger="quantalyze.analytics.allocator_positions"
    ), pytest.raises(AllocatorHoldingsSyncTransientError) as caught:
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)

    assert str(caught.value) == MT5_UNREACHABLE_NOTE
    assert isinstance(caught.value.__cause__, Mt5ServerMismatchError)
    lines = _verdict_lines(caplog)
    assert len(lines) == 1, lines
    assert lines[0] == (
        f"{_VERDICT_MSG} site=allocator_holdings holder={API_KEY_ID} "
        f"session_server_matches_requested={label}"
    )
    assert "shutdown" in transport.calls, "the arm's bounded terminal restart did not run"
    # review round 1 (MEDIUM-1/2): ERROR (reaches Sentry), naming the server bracket, the
    # exception class and the key; not the login-bracket WARNING.
    errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
    assert len(errors) == 1, errors
    assert "server bracket refused" in errors[0]
    assert "Mt5ServerMismatchError" in errors[0]
    assert f"key={API_KEY_ID}" in errors[0]
    assert not any("login bracket rejected" in r.getMessage() for r in caplog.records)
    for blob in [*lines, *errors, str(caught.value)]:
        _assert_no_secret(blob)


@pytest.mark.asyncio
async def test_a_holdings_read_on_a_mismatched_login_writes_no_verdict_and_keeps_its_disposition(
    monkeypatch, caplog: pytest.LogCaptureFixture
) -> None:
    from services.allocator_positions import AllocatorHoldingsSyncTransientError

    monkeypatch.setenv("MT5_ENABLED", "true")
    transport = _FakeMt5Transport(
        account=_account_reporting("Broker-Live", login=999_999)
    )

    with caplog.at_level(logging.INFO, logger=_VERDICT_LOGGER), pytest.raises(
        AllocatorHoldingsSyncTransientError
    ):
        await fetch_allocator_holdings("mt5", _session(transport), API_KEY_ID)

    assert _verdict_lines(caplog) == []


# ---------------------------------------------------------------------------
# 225-21 — SITE TESTS, from the jobs. Each is shown RED with its own bracket neutered.
# ---------------------------------------------------------------------------
async def _run_sync_trades_for(monkeypatch, transport: _FakeMt5Transport):
    """``test_run_sync_trades_job_mt5_routes_balance_and_skips_ccxt``'s setup, returning the
    job result and the rpc calls so a case can read ``p_account_balance``."""
    mock_supabase = MagicMock()
    rpc_calls: list[tuple[str, dict]] = []

    def _rpc(name: str, payload: dict) -> MagicMock:
        rpc_calls.append((name, payload))
        stub = MagicMock()
        stub.execute.return_value = MagicMock(data=True)
        return stub

    mock_supabase.rpc.side_effect = _rpc
    tbl = MagicMock()
    tbl.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = MagicMock(
        data=None
    )
    tbl.upsert.return_value.execute.return_value = MagicMock(data=1)
    mock_supabase.table.return_value = tbl
    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row={"id": "strat-mt5", "user_id": "u1"},
        key_row={
            "id": "key-mt5",
            "user_id": "u1",
            "exchange": "mt5",
            "last_sync_at": None,
            "last_fetched_trade_timestamp": None,
        },
        exchange=_session(transport),
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    monkeypatch.setattr(jw, "_exchange_preflight", _fake_preflight)
    result = await jw.run_sync_trades_job(
        {"id": "job-1", "kind": "sync_trades", "strategy_id": "strat-mt5"}
    )
    return result, {name: payload for (name, payload) in rpc_calls}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("server", "stamped"),
    [
        pytest.param("Broker-Live", True, id="requested-server"),
        pytest.param(_OTHER_SERVER, False, id="another-server"),
        pytest.param(None, False, id="not-captured"),
    ],
)
async def test_the_sync_stamps_no_balance_from_a_session_on_another_server(
    monkeypatch, caplog: pytest.LogCaptureFixture, server: str | None, stamped: bool
) -> None:
    """BALANCE SITE TEST (225-21). Through ``run_sync_trades_job``: a terminal session
    reporting another broker server (or none) reaches ``advance_sync_cursor`` with
    ``p_account_balance`` None, so nothing of that session's equity is stamped on the key,
    and the job itself does not fail on the balance. The requested server passes the
    equity, as ``test_run_sync_trades_job_mt5_routes_balance_and_skips_ccxt`` pins."""
    transport = _transport_reporting(server)

    with caplog.at_level(logging.INFO):
        result, by_name = await _run_sync_trades_for(monkeypatch, transport)

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    advance = by_name.get("advance_sync_cursor")
    assert advance is not None, by_name
    if stamped:
        assert advance["p_account_balance"] == pytest.approx(ACCOUNT_EQUITY)
    else:
        assert advance["p_account_balance"] is None
    assert by_name.get("enqueue_compute_job", {}).get("p_kind") == "derive_broker_dailies"
    for record in caplog.records:
        _assert_no_secret(record.getMessage())


async def _run_holdings_poll_for(monkeypatch, api_key_row_factory, transport: _FakeMt5Transport):
    from services import audit as audit_module

    monkeypatch.setenv("MT5_ENABLED", "true")
    key_row = api_key_row_factory(id=API_KEY_ID, user_id=ALLOCATOR_ID, exchange="mt5")
    mock_supabase = MagicMock()
    updates: list[tuple[str, dict]] = []
    upserts: list[tuple[str, object]] = []

    def _table(name: str) -> MagicMock:
        tbl = MagicMock()

        def _update(payload: dict) -> MagicMock:
            updates.append((name, payload))
            chain = MagicMock()
            chain.eq.return_value = chain
            chain.execute.return_value = MagicMock(data=[{"id": API_KEY_ID}])
            return chain

        def _upsert(payload: object, **kw: object) -> MagicMock:
            upserts.append((name, payload))
            stub = MagicMock()
            stub.execute.return_value = MagicMock(data=1)
            return stub

        tbl.update.side_effect = _update
        tbl.upsert.side_effect = _upsert
        return tbl

    mock_supabase.table.side_effect = _table
    fake_ctx = jw._ExchangeContext(
        supabase=mock_supabase,
        strategy_row=None,
        key_row=key_row,
        exchange=_session(transport),
    )

    async def _fake_preflight(job, name):
        return fake_ctx

    monkeypatch.setattr(jw, "_allocator_key_preflight", _fake_preflight)
    monkeypatch.setattr(audit_module, "log_audit_event", MagicMock())
    result = await jw.run_poll_allocator_positions_job(
        {"id": "job-1", "kind": "poll_allocator_positions", "api_key_id": API_KEY_ID}
    )
    return result, updates, upserts, mock_supabase


@pytest.mark.asyncio
@pytest.mark.parametrize("server", [_OTHER_SERVER, None], ids=["another-server", "not-captured"])
async def test_the_holdings_poll_emits_no_row_from_a_session_on_another_server(
    monkeypatch, api_key_row_factory, caplog: pytest.LogCaptureFixture, server: str | None
) -> None:
    """HOLDINGS SITE TEST (225-21). Through ``run_poll_allocator_positions_job``: a session
    on another broker server (or none) upserts no holdings row, writes ``sync_status='error'``
    with ``sync_error`` equal to the fixed ``MT5_UNREACHABLE_NOTE``, and the job answers
    transient. The matching case, ``test_run_poll_allocator_positions_job_mt5_reaches_complete``,
    still reaches complete."""
    from services.allocator_positions import MT5_UNREACHABLE_NOTE

    transport = _transport_reporting(server)

    with caplog.at_level(logging.INFO):
        result, updates, upserts, supabase = await _run_holdings_poll_for(
            monkeypatch, api_key_row_factory, transport
        )

    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "transient"
    assert [u for u in upserts if u[0] == "allocator_holdings"] == []
    supabase.rpc.assert_not_called()
    final = [p for (name, p) in updates if name == "api_keys"][-1]
    assert final["sync_status"] == "error"
    assert final["sync_error"] == MT5_UNREACHABLE_NOTE
    for blob in [final["sync_error"], result.error_message or "", *[r.getMessage() for r in caplog.records]]:
        _assert_no_secret(blob)
