"""A key is accepted only when every right it holds is KNOWN to be read-only.

/security promises that no key which can trade or move money is stored, "no
exceptions". Each case below switches on ONE right in an answer that is otherwise
the plain read-only one, so a right the detector forgets shows up by name. All
answers are made up from the venues' public pages (read 2026-12-23); no account
data, no network.

The refusals come in two kinds and the user must be able to tell them apart:
  * the venue SAID the key can write   -> TRADE_SCOPE / WITHDRAW_SCOPE, permanent
  * the venue's answer is not readable -> PROBE_FAILED, retryable, no accusation
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from services.exchange import (
    PERMANENT_VALIDATION_ERROR_CODES,
    validate_key_permissions,
)
from services.ingestion import get_adapter
from services.ingestion.adapter import KeySubmissionRequest
from services import exchange as exchange_service

_BINANCE_READ: dict[str, Any] = {
    "ipRestrict": False,
    "createTime": 1623840271000,
    "enableReading": True,
    "enableWithdrawals": False,
    "enableInternalTransfer": False,
    "enableMargin": False,
    "enableFutures": False,
    "permitsUniversalTransfer": False,
    "enableVanillaOptions": False,
    "enableFixApiTrade": False,
    "enableFixReadOnly": True,
    "enableSpotAndMarginTrading": False,
    "enablePortfolioMarginTrading": False,
}
_DERIBIT_READ = "account:read trade:read wallet:read block_trade:read"

_PROBE = {
    "binance": "sapi_get_account_apirestrictions",
    "okx": "private_get_account_config",
    "bybit": "private_get_v5_user_query_api",
    "deribit": "public_get_auth",
}


def _exchange(venue: str, answer: object) -> MagicMock:
    ex = MagicMock(name=f"ccxt-{venue}")
    ex.id = venue
    ex.apiKey = "synthetic-key"
    ex.secret = "synthetic-secret"
    ex.load_markets = AsyncMock(return_value={})
    ex.fetch_balance = AsyncMock(return_value={"info": {}})
    setattr(ex, _PROBE[venue], AsyncMock(return_value=answer))
    return ex


def _binance(**changes: object) -> dict[str, Any]:
    return {**_BINANCE_READ, **changes}


def _binance_without(field: str) -> dict[str, Any]:
    return {k: v for k, v in _BINANCE_READ.items() if k != field}


def _okx(perm: object) -> dict[str, Any]:
    return {"code": "0", "data": [{"perm": perm}]}


def _bybit(read_only: object, **rights: list[str]) -> dict[str, Any]:
    return {"retCode": 0, "result": {"readOnly": read_only, "permissions": rights}}


def _deribit(scope: object) -> dict[str, Any]:
    return {"result": {"scope": scope}}


CAN_WRITE = [
    *[
        pytest.param("binance", _binance(**{flag: True}), code, id=f"binance-{flag}")
        for flag, code in (
            ("enableSpotAndMarginTrading", "TRADE_SCOPE"),
            ("enableMargin", "TRADE_SCOPE"),
            ("enableFutures", "TRADE_SCOPE"),
            ("enableVanillaOptions", "TRADE_SCOPE"),
            ("enablePortfolioMarginTrading", "TRADE_SCOPE"),
            ("enableFixApiTrade", "TRADE_SCOPE"),
            ("enableWithdrawals", "WITHDRAW_SCOPE"),
            ("enableInternalTransfer", "WITHDRAW_SCOPE"),
            ("permitsUniversalTransfer", "WITHDRAW_SCOPE"),
        )
    ],
    *[
        pytest.param("bybit", _bybit(0, **{area: [right]}), code, id=f"bybit-{area}-{right}")
        for area, right, code in (
            ("ContractTrade", "Order", "TRADE_SCOPE"),
            ("Spot", "SpotTrade", "TRADE_SCOPE"),
            ("Options", "OptionsTrade", "TRADE_SCOPE"),
            ("Derivatives", "DerivativesTrade", "TRADE_SCOPE"),
            ("Exchange", "ExchangeHistory", "TRADE_SCOPE"),
            ("Earn", "Earn", "TRADE_SCOPE"),
            ("CopyTrading", "CopyTrading", "TRADE_SCOPE"),
            ("BlockTrade", "BlockTrade", "TRADE_SCOPE"),
            ("FiatP2P", "FiatP2POrder", "TRADE_SCOPE"),
            ("FiatBitPay", "FaitPayOrder", "TRADE_SCOPE"),
            ("FiatConvertBroker", "FiatConvertBrokerOrder", "TRADE_SCOPE"),
            ("BitCard", "BitCard", "TRADE_SCOPE"),
            ("ByXPost", "ByXPost", "TRADE_SCOPE"),
            ("Affiliate", "Affiliate", "TRADE_SCOPE"),
            ("Compliance", "ComplianceAppeal", "TRADE_SCOPE"),
            ("RightInventedTomorrow", "Anything", "TRADE_SCOPE"),
            ("Wallet", "Withdraw", "WITHDRAW_SCOPE"),
            ("Wallet", "AccountTransfer", "WITHDRAW_SCOPE"),
            ("Wallet", "SubMemberTransfer", "WITHDRAW_SCOPE"),
        )
    ],
    # The wire carries strings through ccxt and integers on raw HTTP.
    pytest.param("bybit", _bybit("0", Options=["OptionsTrade"]), "TRADE_SCOPE", id="bybit-string-0"),
    pytest.param("bybit", _bybit(0), "TRADE_SCOPE", id="bybit-read-write-listing-nothing"),
    pytest.param("okx", _okx("read_only,trade"), "TRADE_SCOPE", id="okx-trade"),
    pytest.param("okx", _okx("trade"), "TRADE_SCOPE", id="okx-trade-alone"),
    pytest.param("okx", _okx("read_only,withdraw"), "WITHDRAW_SCOPE", id="okx-withdraw"),
    pytest.param("okx", _okx("read_only,trade,newright"), "TRADE_SCOPE", id="okx-trade-beside-unknown"),
    pytest.param(
        "okx",
        {"code": "0", "data": [{"permType": "read_only", "perm": "read_only,trade"}]},
        "TRADE_SCOPE",
        id="okx-two-fields-disagree",
    ),
    *[
        pytest.param(
            "deribit",
            _deribit(f"{_DERIBIT_READ} {area}:read_write"),
            "TRADE_SCOPE",
            id=f"deribit-{area}",
        )
        for area in ("account", "trade", "wallet", "block_trade", "block_rfq", "custody")
    ],
]

UNREADABLE = [
    pytest.param("binance", {}, id="binance-empty"),
    pytest.param("binance", [], id="binance-list"),
    pytest.param("binance", None, id="binance-none"),
    *[
        pytest.param("binance", _binance_without(f), id=f"binance-missing-{f}")
        for f in (
            "enableReading",
            "enableWithdrawals",
            "enableInternalTransfer",
            "permitsUniversalTransfer",
            "enableSpotAndMarginTrading",
            "enableMargin",
            "enableFutures",
            "enableVanillaOptions",
            "enablePortfolioMarginTrading",
            "enableFixApiTrade",
        )
    ],
    pytest.param("binance", _binance(enableFutures=None), id="binance-null-switch"),
    pytest.param("binance", _binance(enableFutures="true"), id="binance-text-switch"),
    pytest.param("binance", _binance(enableReading=False), id="binance-reading-off"),
    pytest.param("binance", _binance(enableNewProduct=True), id="binance-unknown-right-on"),
    pytest.param("binance", _binance(enableNewProduct="ALL"), id="binance-unknown-right-text"),
    pytest.param("binance", _binance(canDoSomethingNew=True), id="binance-unknown-boolean-on"),
    pytest.param("okx", _okx(""), id="okx-empty-perm"),
    pytest.param("okx", _okx(None), id="okx-null-perm"),
    pytest.param("okx", _okx(7), id="okx-number-perm"),
    pytest.param("okx", {"code": "0", "data": [{"uid": "100000001"}]}, id="okx-missing-perm"),
    pytest.param("okx", {"code": "0", "data": []}, id="okx-empty-data"),
    pytest.param("okx", {"code": "0", "data": [None]}, id="okx-null-entry"),
    pytest.param("okx", {"code": "0"}, id="okx-missing-data"),
    pytest.param("okx", None, id="okx-none"),
    pytest.param("okx", _okx("read_only,newright"), id="okx-unknown-right"),
    pytest.param("bybit", {"retCode": 0, "result": {"permissions": {}}}, id="bybit-missing-readOnly"),
    pytest.param("bybit", _bybit(None), id="bybit-null-readOnly"),
    pytest.param("bybit", _bybit(""), id="bybit-empty-readOnly"),
    pytest.param("bybit", _bybit(2), id="bybit-unknown-readOnly"),
    pytest.param("bybit", {"retCode": 0, "result": {}}, id="bybit-empty-result"),
    pytest.param("bybit", {"retCode": 0, "result": None}, id="bybit-null-result"),
    pytest.param("bybit", {"retCode": 0}, id="bybit-missing-result"),
    pytest.param("deribit", _deribit(""), id="deribit-empty-scope"),
    pytest.param("deribit", _deribit(None), id="deribit-null-scope"),
    pytest.param("deribit", {"result": {}}, id="deribit-missing-scope"),
    pytest.param("deribit", _deribit(f"{_DERIBIT_READ} newthing:write"), id="deribit-unknown-level"),
    pytest.param("deribit", _deribit("trade:read account:readonly"), id="deribit-respelled-scope"),
    pytest.param("deribit", _deribit(f"{_DERIBIT_READ} newthing"), id="deribit-unknown-token"),
]

READ_ONLY = [
    pytest.param("binance", _BINANCE_READ, id="binance-documented"),
    pytest.param("binance", _binance(ipRestrict=True), id="binance-ip-bound"),
    pytest.param("binance", _binance(enableNewProduct=False), id="binance-unknown-right-off"),
    pytest.param(
        "binance", _binance(tradingAuthorityExpirationTime=1628985600000), id="binance-a-date"
    ),
    pytest.param("okx", _okx("read_only"), id="okx-documented"),
    # Recorded shape of a real read-only Bybit key: the arrays are populated.
    pytest.param(
        "bybit",
        _bybit(
            1,
            ContractTrade=["Order", "Position"],
            Spot=["SpotTrade"],
            Options=["OptionsTrade"],
            Derivatives=["DerivativesTrade"],
            Wallet=["AccountTransfer", "SubMemberTransfer"],
            Earn=["Earn"],
        ),
        id="bybit-recorded-shape",
    ),
    pytest.param("bybit", _bybit("1"), id="bybit-string-1"),
    pytest.param(
        "deribit",
        _deribit("trade:read account:read wallet:read custody:read block_trade:read"),
        id="deribit-recorded-shape",
    ),
    pytest.param(
        "deribit",
        _deribit(
            "connection mainaccount session:my_bot expires:900 ip:* "
            "account:read trade:read wallet:none block_rfq:read"
        ),
        id="deribit-token-settings",
    ),
]


@pytest.mark.asyncio
@pytest.mark.parametrize(("venue", "answer", "code"), CAN_WRITE)
@pytest.mark.parametrize("stored_key", [False, True])
async def test_each_write_right_alone_refuses_the_key(
    venue: str, answer: object, code: str, stored_key: bool
) -> None:
    result = await validate_key_permissions(_exchange(venue, answer), stored_key=stored_key)

    assert result["read_only"] is False
    assert result["error_code"] == code
    assert code in PERMANENT_VALIDATION_ERROR_CODES


@pytest.mark.asyncio
@pytest.mark.parametrize(("venue", "answer"), UNREADABLE)
async def test_an_unreadable_answer_refuses_a_new_key_without_accusing_it(
    venue: str, answer: object
) -> None:
    result = await validate_key_permissions(_exchange(venue, answer))

    assert result["read_only"] is False
    assert result["error_code"] == "PROBE_FAILED"
    # Retryable, and never worded as a verdict about the key.
    assert result["error_code"] not in PERMANENT_VALIDATION_ERROR_CODES
    assert "Could not verify" in result["error"]
    assert "Please use a read-only key" not in result["error"]


@pytest.mark.asyncio
@pytest.mark.parametrize(("venue", "answer"), READ_ONLY)
@pytest.mark.parametrize("stored_key", [False, True])
async def test_a_truly_read_only_answer_is_accepted(
    venue: str, answer: object, stored_key: bool
) -> None:
    result = await validate_key_permissions(_exchange(venue, answer), stored_key=stored_key)

    assert (result["valid"], result["read_only"], result["error"]) == (True, True, None)


@pytest.mark.asyncio
@pytest.mark.parametrize(("venue", "answer"), UNREADABLE)
async def test_an_unreadable_answer_never_turns_against_a_stored_key(
    venue: str, answer: object
) -> None:
    """Not refused, and not called read-only either: `None` is "not verified"."""
    result = await validate_key_permissions(_exchange(venue, answer), stored_key=True)

    assert (result["valid"], result["read_only"]) == (True, None)
    assert (result["error"], result["error_code"]) == (None, None)


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", sorted(_PROBE))
async def test_a_failed_probe_stays_a_retry_for_a_stored_key(venue: str) -> None:
    ex = _exchange(venue, None)
    getattr(ex, _PROBE[venue]).side_effect = RuntimeError("venue down")

    result = await validate_key_permissions(ex, stored_key=True)

    assert result["error_code"] == "PROBE_FAILED"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("venue", "answer"),
    [
        ("binance", {}),
        ("okx", _okx("")),
        ("bybit", {"retCode": 0, "result": {}}),
        ("deribit", _deribit("")),
    ],
)
@pytest.mark.parametrize(
    ("stored_key", "read_only"),
    [(False, False), (True, None)],
)
async def test_each_adapter_passes_the_stored_key_mark_on(
    monkeypatch: pytest.MonkeyPatch,
    venue: Any,
    answer: object,
    stored_key: bool,
    read_only: bool | None,
) -> None:
    monkeypatch.setattr(
        exchange_service, "create_exchange", lambda *a, **k: _exchange(venue, answer)
    )
    monkeypatch.setattr(exchange_service, "aclose_exchange", AsyncMock())

    val = await get_adapter(venue).validate(
        KeySubmissionRequest(
            flow_type="onboard",
            source=venue,
            context={"api_key": "synthetic", "api_secret": "synthetic", "passphrase": "p"},
            stored_key=stored_key,
        )
    )

    assert val.read_only is read_only
