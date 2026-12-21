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
from unittest.mock import AsyncMock, MagicMock

import ccxt.async_support as ccxt
import pytest

from services.positions import (
    OKX_UNKNOWN_INSTRUMENT_REASON,
    OKX_UNUSABLE_MARK_REASON,
    POSITION_SNAPSHOT_COLUMNS,
    OkxPositionReadRefused,
    _normalize_ccxt_position,
    fetch_positions,
    persist_position_snapshots,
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


def test_inverse_futures_notional_is_usd_not_coin() -> None:
    """WR-01: the FUTURES half of the inverse branch. A dated inverse future is
    valued in USD exactly as the perpetual is, never as ccxt's coin notional."""
    fut_inst = {**INST, "instType": "FUTURES", "instId": "BTC-USD-251226",
                "alias": "quarter", "expTime": "1798185600000"}
    fut_pos = {**POS, "instType": "FUTURES", "instId": "BTC-USD-251226"}
    markets, pos = parse_okx(fut_inst, fut_pos)
    out = _normalize_ccxt_position(pos, "okx", market=_market_of(markets, pos))
    assert out is not None
    assert out["size_usd"] == pytest.approx(200.0)  # 2 contracts x ctVal 100 USD
    assert out["size_base"] == pytest.approx(0.002)  # 2 x 100 / 100000
    assert out["unrealized_pnl"] == pytest.approx(22.2222, abs=1e-3)  # 0.000222222222 x 100000
    assert out["quantity_unit"] == "BTC"
    assert out["symbol"] == "BTC-USD-251226"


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


# ---------------------------------------------------------------------------
# Task 2: refusal, linear, boundary and persist arms
# ---------------------------------------------------------------------------


def test_okx_swap_without_market_refuses_by_name() -> None:
    _markets, pos = parse_okx(INST, POS)
    with pytest.raises(OkxPositionReadRefused) as exc:
        _normalize_ccxt_position(pos, "okx", market=None)
    assert str(exc.value) == OKX_UNKNOWN_INSTRUMENT_REASON
    assert not any(ch.isdigit() for ch in str(exc.value))


@pytest.mark.parametrize("mark", [None, "0", "-1", "nan"])
def test_okx_inverse_unusable_mark_refuses(mark: str | None) -> None:
    bad = {**POS, "markPx": mark}
    if mark is None:
        bad.pop("markPx")
    if mark == "nan":
        # ccxt's own parser raises on a "nan" string, so that case reaches the normalizer
        # as the float it would arrive as from any other source.
        bad["markPx"] = "1"
    markets, pos = parse_okx(INST, bad)
    if mark == "nan":
        pos["markPrice"] = float("nan")
    with pytest.raises(OkxPositionReadRefused) as exc:
        _normalize_ccxt_position(pos, "okx", market=_market_of(markets, pos))
    assert str(exc.value) == OKX_UNUSABLE_MARK_REASON


def test_okx_inverse_blank_notional_falls_back_to_the_face() -> None:
    markets, pos = parse_okx(INST, {**POS, "notionalUsd": ""})
    out = _normalize_ccxt_position(pos, "okx", market=_market_of(markets, pos))
    assert out is not None
    assert out["size_usd"] == pytest.approx(200.0)  # 2 x 100


def test_okx_inverse_short_keeps_side_and_magnitude() -> None:
    markets, pos = parse_okx(INST, {**POS, "posSide": "short"})
    assert pos["side"] == "short"
    out = _normalize_ccxt_position(pos, "okx", market=_market_of(markets, pos))
    assert out is not None
    assert out["side"] == "short"
    assert out["size_usd"] == pytest.approx(200.0)
    assert out["size_base"] == pytest.approx(0.002)


def test_okx_linear_swap_keeps_values_and_gains_base_unit() -> None:
    markets, pos = parse_okx(LINEAR_INST, LINEAR_POS)
    out = _normalize_ccxt_position(pos, "okx", market=_market_of(markets, pos))
    assert out is not None
    assert out["size_usd"] == pytest.approx(3000.0)  # notionalUsd, as today
    assert out["size_base"] == pytest.approx(0.03)  # 3 contracts x 0.01 BTC
    assert out["unrealized_pnl"] == pytest.approx(300.0)
    assert out["quantity_unit"] == "BTC"
    assert out["mark_price"] == 100000.0


def test_okx_option_and_margin_keep_todays_path() -> None:
    markets, pos = parse_okx(OPTION_INST, OPTION_POS)
    market = _market_of(markets, pos)
    assert market is not None and market["inverse"] is True  # the trap: an inverse market
    out = _normalize_ccxt_position(pos, "okx", market=market)
    assert out is not None
    assert "quantity_unit" not in out
    assert out["size_usd"] == float(pos["notional"] or 0)
    assert out["mark_price"] == pytest.approx(0.06)  # a premium, never converted

    _m2, margin_pos = parse_okx(INST, MARGIN_POS)
    out2 = _normalize_ccxt_position(margin_pos, "okx", market=None)
    assert out2 is not None
    assert "quantity_unit" not in out2
    assert out2["size_usd"] == float(margin_pos["notional"] or 0)


def test_non_okx_rows_carry_no_quantity_unit() -> None:
    binance = {
        "symbol": "BTC/USDT:USDT", "side": "long", "contracts": 0.5, "contractSize": 1,
        "notional": 30000.0, "entryPrice": 60000.0, "markPrice": 61000.0,
        "unrealizedPnl": 500.0, "info": {},
    }
    out = _normalize_ccxt_position(binance, "binance")
    assert out is not None and "quantity_unit" not in out

    bybit = {
        "symbol": "BTC/USDT:USDT", "side": "long", "contracts": 0.5, "contractSize": 1,
        "notional": 30000.0, "entryPrice": 60000.0, "markPrice": 61000.0,
        "unrealizedPnl": 500.0, "info": {"size": "0.5", "positionValue": "30500"},
    }
    out2 = _normalize_ccxt_position(bybit, "bybit", bybit_category="linear_usdt")
    assert out2 is not None and "quantity_unit" not in out2

    # A hand-built OKX row with no instType (the shipped hedge fixtures) keeps today's path.
    okx_hand = {
        "symbol": "BTC/USDT:USDT", "side": "long", "contracts": 1, "contractSize": 1,
        "notional": 60000.0, "entryPrice": 59000.0, "markPrice": 60000.0,
        "unrealizedPnl": 1000.0, "info": {},
    }
    out3 = _normalize_ccxt_position(okx_hand, "okx")
    assert out3 is not None and "quantity_unit" not in out3
    assert out3["symbol"] == "BTCUSDT"


def _persisted_rows(snapshots: list[dict[str, Any]]) -> list[dict[str, Any]]:
    import asyncio

    mock_supabase = MagicMock()
    mock_table = MagicMock()
    mock_table.upsert.return_value = MagicMock()
    mock_supabase.table.return_value = mock_table
    asyncio.run(persist_position_snapshots(mock_supabase, snapshots, "strat-1", "2026-04-11"))
    rows: list[dict[str, Any]] = mock_table.upsert.call_args[0][0]
    return rows


def test_persist_snapshots_drops_quantity_unit() -> None:
    snap = {
        "symbol": "BTC-USD-SWAP", "side": "long", "size_base": 0.002, "size_usd": 200.0,
        "entry_price": 90000.0, "mark_price": 100000.0, "unrealized_pnl": 22.2222,
        "exchange": "okx", "quantity_unit": "BTC",
    }
    (row,) = _persisted_rows([snap])
    assert set(row) == set(POSITION_SNAPSHOT_COLUMNS) | {"strategy_id", "snapshot_date"}
    assert len(POSITION_SNAPSHOT_COLUMNS) == 8
    assert "quantity_unit" not in row

    binance = {
        "symbol": "BTCUSDT", "side": "long", "size_base": 0.5, "size_usd": 30000.0,
        "entry_price": 60000.0, "mark_price": 61000.0, "unrealized_pnl": 500.0,
        "exchange": "binance",
    }
    (brow,) = _persisted_rows([binance])
    assert brow == {**binance, "strategy_id": "strat-1", "snapshot_date": "2026-04-11"}


@pytest.mark.asyncio
async def test_fetch_positions_binance_passes_no_markets() -> None:
    """Binance keeps today's call: the normalizer is fed no markets and the row has no unit."""
    exchange = AsyncMock()
    exchange.fetch_positions = AsyncMock(return_value=[{
        "symbol": "BTC/USDT:USDT", "side": "long", "contracts": 0.5, "contractSize": 1,
        "notional": 30000.0, "entryPrice": 60000.0, "markPrice": 61000.0,
        "unrealizedPnl": 500.0, "info": {},
    }])
    rows = await fetch_positions("binance", exchange)
    assert len(rows) == 1 and "quantity_unit" not in rows[0]
