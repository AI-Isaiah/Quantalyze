"""Phase 308 (founder 2026-12-30): "refuse a Bybit account that is held mostly in a coin we can't
calculate with ... yes, and notify admin, so we can include the coin".

A new connection is refused with the reason and the admin is told which coin. A connected account is
never refused for it. All amounts are synthetic; the coin rows are Bybit's own reply shape."""
from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from services import job_worker, ops_alert
from services.exchange import bybit_uncounted_coin, validate_key_permissions
from services.job_worker import DispatchOutcome
from tests.fixtures.bybit_uta_rows import uta_coin, uta_item
from tests.test_bybit_btc_anchor_derive import WITH_CLOSE, _run
from tests.test_nav_marks_bybit_uta import UtaVenue
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    FakeDb,
    _key_inputs,
    _real_marks_writer,
)
from tests.test_validate_key_venue_transient import (  # noqa: F401  (app_client registers the fixture)
    _arrange_real_validator,
    _fake_ccxt,
    _handler_globals,
    _post_validate_key,
    app_client,
)


def _balance(*coins: dict[str, Any]) -> dict[str, Any]:
    return {"total": {}, "info": {"retCode": 0, "result": {"list": [uta_item(list(coins))]}}}


XRP_MOSTLY = _balance(uta_coin("USDT", "4000"), uta_coin("XRP", "3000", price="2"))


@pytest.mark.parametrize(
    ("coins", "expected"),
    [
        ([uta_coin("USDT", "10"), uta_coin("USDC", "10"), uta_coin("BTC", "1", price="60000"), uta_coin("EURC", "900")], None),
        ([uta_coin("USDT", "4000"), uta_coin("XRP", "3000", price="2")], ("XRP", True)),
        # Exactly half is not "mostly". The two coins count together and the larger one is named.
        ([uta_coin("USDT", "300"), uta_coin("ETH", "0.1", price="1000"), uta_coin("SOL", "2", price="100")], ("SOL", False)),
        ([uta_coin("USDT", "299"), uta_coin("SOL", "2", price="100"), uta_coin("ETH", "0.1", price="1000")], ("SOL", True)),
        # A new account that holds only a few cents of a gifted token is not refused.
        ([uta_coin("PEPE", "1000", price="0.05")], None),
        # A borrowed coin is worth less than nothing: it hides neither side.
        ([uta_coin("USDT", "400"), uta_coin("BTC", "-1", price="60000"), uta_coin("XRP", "250", price="2")], ("XRP", True)),
    ],
)
def test_which_coins_are_left_out_and_what_mostly_means(coins: list[dict[str, Any]], expected: Any) -> None:
    assert bybit_uncounted_coin(_balance(*coins)) == expected


@pytest.mark.parametrize("reply", [None, {}, {"info": {"result": {}}}, _balance({"coin": "XRP"}), _balance({"coin": "XRP", "usdValue": "nan"})])
def test_a_reply_that_cannot_be_read_accuses_no_coin(reply: Any, caplog: pytest.LogCaptureFixture) -> None:
    assert bybit_uncounted_coin(reply) is None
    assert "uncounted coins not judged" in caplog.text


USER = "11111111-2222-4333-8444-555555555555"


def _own_keys(monkeypatch: pytest.MonkeyPatch, rows: Any) -> MagicMock:
    """The caller's live keys on the account being connected. An exception stands for a failed read."""
    client = MagicMock()
    query = client.table.return_value.select.return_value
    query.eq.return_value = query.is_.return_value = query.limit.return_value = query
    if isinstance(rows, Exception):
        query.execute.side_effect = rows
    else:
        query.execute.return_value.data = rows
    g = _handler_globals("/api/validate-key")
    monkeypatch.setitem(g, "get_supabase", lambda: client)
    monkeypatch.setitem(g, "db_execute", AsyncMock(side_effect=lambda fn: fn()))
    monkeypatch.setitem(g, "verify_tenant_claim", lambda _request: USER)
    return query


def _venue(balance: Any, **kw: Any) -> MagicMock:
    ex = _fake_ccxt("bybit", 123, **kw)
    ex.fetch_balance = AsyncMock(return_value=balance)
    return ex


def test_a_new_account_held_mostly_in_xrp_is_refused_and_the_admin_is_told(
    app_client: TestClient, monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    page = AsyncMock()
    monkeypatch.setattr(ops_alert, "page", page)
    _arrange_real_validator(monkeypatch, _venue(XRP_MOSTLY))
    query = _own_keys(monkeypatch, [])
    answer = _post_validate_key(app_client, exchange="bybit")
    assert answer.status_code == 424
    assert answer.json() == {
        "code": "COIN_NOT_COUNTED",
        "detail": "This Bybit account is held mostly in a coin we cannot calculate with yet.",
        "recoverable": False,
    }
    assert [c.args for c in query.eq.call_args_list] == [
        ("user_id", USER), ("exchange", "bybit"), ("venue_account_id", "123"),
    ]
    query.is_.assert_called_once_with("disconnected_at", "null")
    (call,) = page.await_args_list
    assert call.args == ("coin_not_counted", "bybit:xrp")
    assert "XRP" in call.kwargs["detail"] and "000" not in call.kwargs["detail"], "names the coin, no amount"
    assert "coin_not_counted" in ops_alert.OPS_ALERT_SOURCES
    assert ops_alert._normalise_cause("bybit:xrp") == "bybit:xrp"


@pytest.mark.parametrize("own_keys", [[{"id": "old-key"}], RuntimeError("no answer")])
def test_a_new_key_for_a_connected_account_is_accepted(
    app_client: TestClient, monkeypatch: pytest.MonkeyPatch, own_keys: Any,  # noqa: F811
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The old key stopped working and its owner replaces it. A failed look-up refuses nobody."""
    page = AsyncMock()
    monkeypatch.setattr(ops_alert, "page", page)
    _arrange_real_validator(monkeypatch, _venue(XRP_MOSTLY))
    _own_keys(monkeypatch, own_keys)
    answer = _post_validate_key(app_client, exchange="bybit")
    assert answer.status_code == 200 and answer.json()["valid"] is True
    page.assert_not_awaited()
    assert ("uncounted coin not judged" in caplog.text) is isinstance(own_keys, Exception)


@pytest.mark.parametrize("coins", [[uta_coin("USDT", "4000"), uta_coin("XRP", "1000", price="2")], [uta_coin("USDT", "5")]])
def test_an_account_not_mostly_in_such_a_coin_connects(
    app_client: TestClient, monkeypatch: pytest.MonkeyPatch, coins: list[dict[str, Any]]  # noqa: F811
) -> None:
    page = AsyncMock()
    monkeypatch.setattr(ops_alert, "page", page)
    _arrange_real_validator(monkeypatch, _venue(_balance(*coins)))
    _own_keys(monkeypatch, [])
    answer = _post_validate_key(app_client, exchange="bybit")
    assert answer.status_code == 200 and answer.json()["valid"] is True
    page.assert_not_awaited()


def test_a_key_that_can_trade_is_told_that_first(
    app_client: TestClient, monkeypatch: pytest.MonkeyPatch  # noqa: F811
) -> None:
    _arrange_real_validator(monkeypatch, _venue(XRP_MOSTLY, trade_scope=True))
    assert _post_validate_key(app_client, exchange="bybit").json()["code"] == "TRADE_SCOPE"


async def test_a_connected_account_passes_its_re_check() -> None:
    result = await validate_key_permissions(_venue(XRP_MOSTLY), stored_key=True)
    assert result["valid"] is True and result["error"] is None and result["error_code"] is None


def _night(usdt: str, coin: str = "XRP", *, ticker: bool = True) -> UtaVenue:
    """``usdt`` dollars and 1,500 dollars of ``coin``, which our figures do not count."""
    total = str(float(usdt) + 1500)
    ex = UtaVenue(
        item=uta_item(
            [uta_coin("USDT", usdt), uta_coin(coin, "750", price="2")],
            totalWalletBalance=total, totalMarginBalance=total, totalEquity=total, totalPerpUPL="0",
        ),
        wallet={"USDT": float(usdt), coin: 750.0},
        tickers={coin: 2.0} if ticker else {},
        ticker_fails=frozenset() if ticker else frozenset({coin}),
    )
    ex.id = "bybit"  # type: ignore[attr-defined]
    return ex


@pytest.mark.parametrize("key_mode", [True, False])
@pytest.mark.parametrize(
    ("usdt", "ticker", "refusal", "told"),
    [
        ("1000", True, "wallet_basis_mismatch", True),
        ("2000", True, "wallet_basis_mismatch", True),
        ("0", True, "balance_error", True),  # nothing but the coin
        ("1000", False, "wallet_unpriced", True),
        ("2000", False, "wallet_unpriced", False),  # not mostly: the reason may be another
    ],
)
async def test_a_connected_account_is_kept_and_the_admin_is_told(
    monkeypatch: pytest.MonkeyPatch, key_mode: bool, usdt: str, ticker: bool, refusal: str, told: bool
) -> None:
    page = AsyncMock()
    monkeypatch.setattr(ops_alert, "page", page)
    result, capture, *_ = await _run(
        FakeDb(), _night(usdt, ticker=ticker), reader=AsyncMock(return_value=WITH_CLOSE), key_mode=key_mode
    )
    assert result.outcome == DispatchOutcome.DONE
    if key_mode:
        assert _key_inputs(capture)["nav_mark_refusal"] == refusal
    assert [c.args for c in page.await_args_list] == ([("coin_not_counted", "bybit:xrp")] if told else [])


async def test_the_next_nights_say_nothing_until_another_coin_is_in_the_way(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The refusal row is kept from night to night; the first night could not read the coins."""
    page = AsyncMock()
    monkeypatch.setattr(ops_alert, "page", page)
    row: dict[str, Any] = {}
    db = MagicMock()
    query = db.table.return_value.select.return_value.eq.return_value.eq.return_value.limit.return_value
    query.execute.side_effect = lambda: MagicMock(data=[{"payload": dict(row)}] if row else [])

    def upsert(values: dict[str, Any], **_kw: Any) -> MagicMock:
        row.clear()
        row.update(values["payload"])
        return MagicMock()

    db.table.return_value.upsert.side_effect = upsert
    real = job_worker._record_nav_mark_refusal

    async def record(_db: Any, **kw: Any) -> bool:
        return await real(db, **kw)

    async def told_on(night: UtaVenue) -> list[str]:
        page.reset_mock()
        await _run(
            FakeDb(), night, reader=AsyncMock(return_value=WITH_CLOSE),
            more_patches=[patch("services.job_worker._record_nav_mark_refusal", new=record)],
        )
        return [c.args[1] for c in page.await_args_list]

    unread = _night("1000")
    del unread.item["coin"][1]["usdValue"]
    nights = [unread, _night("1000"), _night("1000"), unread, _night("1000"), _night("1000", "SOL")]
    assert [await told_on(n) for n in nights] == [[], ["bybit:xrp"], [], [], [], ["bybit:sol"]]
