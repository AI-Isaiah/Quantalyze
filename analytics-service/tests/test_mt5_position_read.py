"""Phase 292: the one read of one MT5 account's open positions, on one night.

What must hold: the nightly holdings row is the same whatever this read does, only one account
is asked and only in its hour, and nothing about the account reaches a log line.
"""
from __future__ import annotations

import ast
import asyncio
import logging
import time
from collections import namedtuple
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from structlog.testing import capture_logs

import services.allocator_positions as ap
import services.mt5_client as mt5_client
import services.mt5_concurrency as mt5_concurrency
import services.mt5_position_read as position_read
from services.mt5_client import Mt5Client, Mt5Session

LOGIN = 123456
KEY_ID = "46293712-59e6-46c0-8204-5dd32afe2503"
IN_WINDOW = position_read.READ_FROM + timedelta(minutes=5)

# The vendor's documented fields, shortened (python_metatrader5/mt5positionsget_py).
Position = namedtuple("Position", "ticket type volume price_open swap profit symbol comment")
Account = namedtuple("Account", "login server currency balance credit equity")

# Typed by hand: 1000.00 + (25.50 - 1.20) + (-5.25 + 0.20) = 1019.25. Swap is its own field, and
# a position open on a Saturday has nearly always been charged some.
OPEN = (
    Position(987654321, 0, 0.37, 1.2345, -1.20, 25.50, "SECRETSYM", "SECRETNOTE"),
    Position(987654322, 1, 0.11, 2.3456, 0.20, -5.25, "OTHERSYM", ""),
)
ACCOUNT = Account(LOGIN, "Broker-Live7", "USD", 1000.00, 0.0, 1019.25)
FIELDS = "ticket=int, type=int, volume=float, price_open=float, swap=float, profit=float, symbol=str, comment=str"


class _FarSide:
    """The `mt5` module on the gateway."""

    def __init__(self, positions: Any = OPEN, account: Any = ACCOUNT) -> None:
        self.positions, self.account = positions, account
        self.asked = 0

    def account_info(self) -> Any:
        return self.account

    def positions_get(self) -> Any:
        self.asked += 1
        return self.positions

    def last_error(self) -> tuple[int, str]:
        return (-2, "SECRETTEXT invalid params")


class _Conn:
    def __init__(self, far: _FarSide, during: Any) -> None:
        self._config = {"sync_request_timeout": 30.0}
        self._far, self._during = far, during
        self.limits: list[float] = []

    def eval(self, src: str) -> Any:
        self.limits.append(self._config["sync_request_timeout"])
        if self._during is not None:
            self._during()
        return eval(src, {"mt5": self._far})  # noqa: S307 - the committed source, offline

    def close(self) -> None: ...


class _Transport(_FarSide):
    def __init__(self, during: Any = None, **kw: Any) -> None:
        super().__init__(**kw)
        self._MetaTrader5__conn = _Conn(self, during)

    def initialize(self, **_kw: Any) -> bool:
        return True

    def login(self, *_a: Any, **_kw: Any) -> bool:
        return True

    @property
    def conn(self) -> _Conn:
        return self._MetaTrader5__conn  # type: ignore[no-any-return]


def _session(transport: _Transport) -> Mt5Session:
    return Mt5Session(
        client=Mt5Client("h", 1, _connect=lambda **_kw: transport),
        login=LOGIN,
        investor_password="SECRETPASS",
        venue_account_id=str(LOGIN),
        server="Broker-Live7",
    )


@pytest.fixture(autouse=True)
def _fresh(monkeypatch: pytest.MonkeyPatch) -> None:
    mt5_concurrency.reset_terminal_state_for_tests()
    monkeypatch.setenv("MT5_ENABLED", "true")
    monkeypatch.setattr(position_read, "_attempted", False)
    monkeypatch.setattr(position_read, "_now", lambda: IN_WINDOW)


async def _poll(transport: _Transport) -> Any:
    return await ap.fetch_allocator_holdings("mt5", _session(transport), KEY_ID)


def _lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [r.getMessage() for r in caplog.records if "one-time position read" in r.getMessage()]


async def test_it_logs_access_count_fields_and_the_check(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO)
    transport = _Transport()
    await _poll(transport)
    assert transport.asked == 1
    assert _lines(caplog) == [
        "mt5 one-time position read: allowed, rows=2, balance plus open profit equals equity: "
        f"yes, fields: {FIELDS}"
    ]


async def test_no_value_reaches_any_log_line(caplog: pytest.LogCaptureFixture) -> None:
    """Every value the account and its positions hold, against every line of the whole poll."""
    caplog.set_level(logging.DEBUG)
    with capture_logs() as events:
        await _poll(_Transport())
        position_read._attempted = False
        await _poll(_Transport(positions=None))
    text = "\n".join([*(r.getMessage() for r in caplog.records), *(str(e) for e in events)])
    assert "one-time position read" in text
    for secret in (
        "123456", "987654321", "SECRET", "OTHERSYM", "0.37", "1.2345", "25.5", "5.25",
        "1019.25", "1000.0", "-1.2",
    ):
        assert secret not in text, secret


@pytest.mark.parametrize(
    "account,answer",
    [
        pytest.param(ACCOUNT._replace(equity=1019.26), "yes", id="one-cent-off"),
        pytest.param(ACCOUNT._replace(equity=1019.28), "no", id="three-cents-off"),
        pytest.param(ACCOUNT._replace(credit=50.0, equity=1069.25), "yes", id="with-credit"),
    ],
)
async def test_the_check_is_to_the_cent(caplog: pytest.LogCaptureFixture, account: Any, answer: str) -> None:
    caplog.set_level(logging.INFO)
    await _poll(_Transport(account=account))
    assert f"equals equity: {answer}," in _lines(caplog)[0]


async def test_refused_is_not_an_empty_list(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO)
    await _poll(_Transport(positions=None))
    position_read._attempted = False
    await _poll(_Transport(positions=()))
    refused, empty = _lines(caplog)
    assert refused == "mt5 one-time position read: refused (code=-2)"
    assert empty.startswith("mt5 one-time position read: allowed, rows=0,")


async def test_one_account_is_asked_once_and_a_failure_uses_the_attempt_up() -> None:
    first = _Transport(during=lambda: (_ for _ in ()).throw(EOFError("gone")))
    second = _Transport()
    await _poll(first)
    await _poll(second)
    assert len(first.conn.limits) == 1
    assert second.conn.limits == []


@pytest.mark.parametrize(
    "now",
    [
        position_read.READ_FROM - timedelta(seconds=1),
        position_read.READ_FROM + timedelta(hours=4),
        position_read.READ_FROM + timedelta(days=1, minutes=5),
    ],
)
async def test_outside_its_hour_nothing_is_asked(monkeypatch: pytest.MonkeyPatch, now: datetime) -> None:
    monkeypatch.setattr(position_read, "_now", lambda: now)
    transport = _Transport()
    await _poll(transport)
    assert transport.conn.limits == []


async def test_a_poll_deferred_for_hours_still_counts_as_that_night(monkeypatch: pytest.MonkeyPatch) -> None:
    """A busy terminal defers a poll by 20 minutes at a time, for up to three hours."""
    monkeypatch.setattr(position_read, "_now", lambda: position_read.READ_FROM + timedelta(hours=3, minutes=30))
    transport = _Transport()
    await _poll(transport)
    assert transport.asked == 1


@pytest.mark.parametrize(
    "account", [ACCOUNT._replace(equity=1000.00), ACCOUNT._replace(credit=100.0, equity=1100.00)]
)
async def test_an_account_without_open_profit_is_passed_over_for_one_that_has_some(
    caplog: pytest.LogCaptureFixture, account: Any
) -> None:
    """An account with nothing open shows no fields, and would use the one read up."""
    caplog.set_level(logging.INFO)
    flat = _Transport(account=account)
    await _poll(flat)
    assert _lines(caplog) == ["mt5 one-time position read: skipped (nothing open)"]
    holding = _Transport()
    await _poll(holding)
    assert flat.conn.limits == []
    assert holding.asked == 1


async def test_the_holdings_row_is_the_same_whatever_the_read_does(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(position_read, "_now", lambda: position_read.READ_FROM - timedelta(days=1))
    without = await _poll(_Transport())
    monkeypatch.setattr(position_read, "_now", lambda: IN_WINDOW)

    def _raise(exc: BaseException) -> Any:
        def _during() -> None:
            raise exc
        return _during

    broken = [
        _Transport(),
        _Transport(positions=None),
        _Transport(positions=(object(),)),
        _Transport(during=_raise(EOFError("connection closed"))),
        _Transport(during=_raise(TimeoutError("result expired"))),
        _Transport(during=_raise(ValueError("SECRETTEXT"))),
    ]
    no_conn = _Transport()
    del no_conn._MetaTrader5__conn
    for transport in [*broken, no_conn]:
        position_read._attempted = False
        assert await _poll(transport) == without


async def test_every_failure_is_named_without_its_text(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO)

    def _during() -> None:
        raise ValueError("SECRETTEXT")

    await _poll(_Transport(during=_during))
    assert _lines(caplog) == ["mt5 one-time position read: failed (Mt5ClientError)"]
    assert "SECRETTEXT" not in caplog.text


async def test_a_silent_gateway_costs_the_poll_only_the_short_limit(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO)
    monkeypatch.setattr(position_read, "_LIMIT_S", 0.05)
    started = time.monotonic()
    rows, _warning = await _poll(_Transport(during=lambda: time.sleep(1.0)))
    assert time.monotonic() - started < 0.8
    assert len(rows) == 1
    assert _lines(caplog) == ["mt5 one-time position read: failed (TimeoutError)"]


async def test_the_call_has_its_own_short_limit_and_puts_the_old_one_back() -> None:
    transport = _Transport()
    await _poll(transport)
    assert transport.conn.limits == [5.0]
    assert transport.conn._config["sync_request_timeout"] == 30.0
    assert mt5_client.MT5_POSITION_SHAPE_TIMEOUT_S < position_read._LIMIT_S <= 10


async def test_a_timed_out_call_keeps_the_terminal_until_the_gateway_answers(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """The limit is only ours: the gateway goes on with the call and answers nobody meanwhile.
    Releasing the terminal then would send the next job into that silence."""
    caplog.set_level(logging.INFO)
    waits: list[tuple[float, bool]] = []

    def _wait(self: Mt5Client, wait_s: float) -> bool:
        waits.append((wait_s, mt5_concurrency._mt5_terminal_lock_for(self.terminal_key).locked()))
        raise EOFError("SECRETTEXT")

    monkeypatch.setattr(Mt5Client, "wait_until_answering", _wait)

    def _during() -> None:
        raise TimeoutError("result expired")

    rows, _warning = await _poll(_Transport(during=_during))
    assert len(rows) == 1
    assert len(waits) == 1
    assert 30.0 < waits[0][0] <= 35.0
    assert waits[0][1], "the terminal was already released"
    assert _lines(caplog) == [
        "mt5 one-time position read: failed (Mt5GatewayTimeoutError)",
        "mt5 one-time position read: wait for the gateway failed (EOFError)",
    ]
    assert "SECRETTEXT" not in caplog.text


async def test_a_poll_that_is_already_late_skips_it() -> None:
    transport = _Transport()
    client = _session(transport).client
    info = ACCOUNT._asdict()
    await position_read.read_open_positions_once(client, info, until=time.monotonic() - 1)
    assert transport.conn.limits == []


async def test_a_cancelled_poll_stays_cancelled() -> None:
    client = _session(_Transport(during=lambda: time.sleep(0.3))).client
    task = asyncio.create_task(
        position_read.read_open_positions_once(client, ACCOUNT._asdict(), until=time.monotonic() + 60)
    )
    await asyncio.sleep(0.05)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task


def test_the_remote_source_can_only_read() -> None:
    """The string runs on the gateway, where the trade calls exist too."""
    src = mt5_client._REMOTE_POSITION_SHAPE_SRC
    tree = ast.parse(src, mode="eval")
    calls = {
        n.func.attr
        for n in ast.walk(tree)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute)
        and isinstance(n.func.value, ast.Name) and n.func.value.id == "mt5"
    }
    assert calls == {"positions_get", "account_info", "last_error"}
    attributes = {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)} - calls
    assert attributes == {"_asdict", "items", "__name__", "balance", "credit", "equity", "profit", "swap"}


def test_the_night_is_one_without_moving_prices() -> None:
    """Saturday 01:00 UTC: the nightly poll's hour, with the currency markets closed."""
    assert position_read.READ_FROM == datetime(2027, 1, 2, 1, tzinfo=timezone.utc)
    assert position_read.READ_FROM.weekday() == 5
