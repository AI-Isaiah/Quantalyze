"""FX-04 (292-01): an OKX coin-margined (inverse) position is valued in USD and
carries its quantity unit.

The instrument and position rows below are HAND-TYPED from the OKX v5 "Get
instruments" and "Get positions" field sets. They are NOT a live capture (no
inverse sample exists in the doc and PROD holds none). They go through ccxt's REAL
``parse_market`` and ``parse_position`` and the real normalizer, with no network.

Oracles are hand-typed independent invariants:
  200      = 2 contracts x ctVal 100 USD
  0.002    = 2 x 100 / 100000 (the coin quantity at the mark)
  22.2222  = 0.000222222222 BTC x 100000
"""
from __future__ import annotations

import copy
from typing import Any
from unittest.mock import AsyncMock

import ccxt.async_support as ccxt
import pytest

from services.positions import (
    _normalize_ccxt_position,
)

# Hand-typed from the doc's field set; not a live capture.
INST: dict[str, Any] = {
    "instType": "SWAP", "instId": "BTC-USD-SWAP", "instFamily": "BTC-USD", "uly": "BTC-USD",
    "settleCcy": "BTC", "ctVal": "100", "ctValCcy": "USD", "ctMult": "1", "ctType": "inverse",
    "state": "live", "lotSz": "1", "minSz": "1", "tickSz": "0.1", "lever": "100",
    "listTime": "1611916828000", "expTime": "", "alias": "", "optType": "", "stk": "",
    "baseCcy": "", "quoteCcy": "", "maxMktSz": "1000000", "instIdCode": 10,
}
POS: dict[str, Any] = {
    "instType": "SWAP", "instId": "BTC-USD-SWAP", "ccy": "BTC", "pos": "2", "posSide": "net",
    "avgPx": "90000", "markPx": "100000", "notionalUsd": "200", "upl": "0.000222222222",
    "usdPx": "100000", "idxPx": "100000", "mgnMode": "cross", "lever": "5", "imr": "0.0004",
    "mmr": "0.00002", "liqPx": "72000", "uplRatio": "0.1111", "posId": "1752810569801498626",
    "cTime": "1724740225685", "uTime": "1724742632153", "margin": "", "optVal": "",
}
# A linear USDT-margined swap: 1 contract = 0.01 BTC, notionalUsd is a USD amount.
LINEAR_INST: dict[str, Any] = {
    **INST, "instId": "BTC-USDT-SWAP", "instFamily": "BTC-USDT", "uly": "BTC-USDT",
    "settleCcy": "USDT", "ctVal": "0.01", "ctValCcy": "BTC", "ctType": "linear",
    "baseCcy": "", "quoteCcy": "",
}
LINEAR_POS: dict[str, Any] = {
    **POS, "instId": "BTC-USDT-SWAP", "ccy": "USDT", "pos": "3", "avgPx": "90000",
    "markPx": "100000", "notionalUsd": "3000", "upl": "300",
}
# An option and a margin position: the branch must leave both alone.
OPTION_INST: dict[str, Any] = {
    **INST, "instType": "OPTION", "instId": "BTC-USD-261225-100000-C",
    "instFamily": "BTC-USD", "uly": "BTC-USD", "settleCcy": "BTC", "ctVal": "0.01",
    "ctValCcy": "BTC", "ctType": "inverse", "optType": "C", "stk": "100000",
    "expTime": "1798185600000", "baseCcy": "", "quoteCcy": "",
}
OPTION_POS: dict[str, Any] = {
    **POS, "instType": "OPTION", "instId": "BTC-USD-261225-100000-C", "pos": "5",
    "avgPx": "0.05", "markPx": "0.06", "notionalUsd": "500", "upl": "0.01",
}
MARGIN_POS: dict[str, Any] = {
    **POS, "instType": "MARGIN", "instId": "BTC-USDT", "ccy": "USDT", "pos": "0.5",
    "avgPx": "90000", "markPx": "100000", "notionalUsd": "50000", "upl": "5000",
}


def _real_ccxt(instruments: list[dict[str, Any]]) -> Any:
    ex = ccxt.okx({})
    ex.set_markets([ex.parse_market(copy.deepcopy(i)) for i in instruments])
    return ex


def parse_okx(
    inst: dict[str, Any], pos: dict[str, Any]
) -> tuple[dict[str, Any], dict[str, Any]]:
    """ccxt's REAL ``parse_market`` and ``parse_position``. No credentials, no network.

    Returns ``(markets, parsed_position)``. The instance is a plain ``ccxt.okx``
    (async_support) that never opens a session, so there is nothing to close."""
    ex = _real_ccxt([inst])
    return ex.markets, ex.parse_position(copy.deepcopy(pos))


def _market_of(markets: dict[str, Any], parsed: dict[str, Any]) -> Any:
    return markets.get(parsed["symbol"])


def test_inverse_swap_notional_is_usd_not_coin() -> None:
    markets, pos = parse_okx(INST, POS)
    out = _normalize_ccxt_position(pos, "okx", market=_market_of(markets, pos))
    assert out is not None
    assert out["size_usd"] == pytest.approx(200.0)  # 2 contracts x ctVal 100 USD
    assert out["size_base"] == pytest.approx(0.002)  # 2 x 100 / 100000
    assert out["unrealized_pnl"] == pytest.approx(22.2222, abs=1e-3)  # 0.000222222222 x 100000
    assert out["quantity_unit"] == "BTC"
    assert out["symbol"] == "BTC-USD-SWAP"
    assert out["side"] == "long"
    assert out["mark_price"] == 100000.0
    assert out["entry_price"] == 90000.0
    assert out["exchange"] == "okx"


def _exchange_whose_markets_load_in_fetch(
    markets: dict[str, Any], positions: list[dict[str, Any]]
) -> Any:
    """An exchange whose ``markets`` attribute does not exist until the awaited
    ``fetch_positions`` runs (ccxt loads the markets inside that call)."""
    exchange = AsyncMock()
    exchange.id = "okx"
    exchange.markets = None

    async def _fetch(*_a: Any, **_kw: Any) -> list[dict[str, Any]]:
        exchange.markets = markets
        return positions

    exchange.fetch_positions = AsyncMock(side_effect=_fetch)
    return exchange


@pytest.mark.asyncio
async def test_inverse_swap_reaches_the_holdings_row_in_usd() -> None:
    from services.allocator_positions import _fetch_derivative_rows

    markets, pos = parse_okx(INST, POS)
    exchange = _exchange_whose_markets_load_in_fetch(markets, [pos])
    rows = await _fetch_derivative_rows("okx", exchange)
    assert len(rows) == 1
    row = rows[0]
    assert row["value_usd"] == pytest.approx(200.0)
    assert row["quantity"] == pytest.approx(0.002)
    assert row["quantity_unit"] == "BTC"
    assert row["unrealized_pnl_usd"] == pytest.approx(22.2222, abs=1e-3)
    assert row["symbol"] == "BTC-USD-SWAP"
    assert row["holding_type"] == "derivative"


@pytest.mark.asyncio
async def test_inverse_row_value_is_quantity_times_mark() -> None:
    """Pitfall 1: value_usd is the coin quantity at the mark, never the USD face
    labelled as a coin amount."""
    from services.allocator_positions import _fetch_derivative_rows

    markets, pos = parse_okx(INST, POS)
    exchange = _exchange_whose_markets_load_in_fetch(markets, [pos])
    row = (await _fetch_derivative_rows("okx", exchange))[0]
    assert row["quantity"] * row["mark_price"] == pytest.approx(row["value_usd"], rel=1e-9)
