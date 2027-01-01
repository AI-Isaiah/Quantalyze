"""Phase 291 plan 02 (FX-03, holdings half): a euro balance on an exchange is valued at
the ECB EUR rate, never at $1 and never at the venue's ``{asset}/USDT`` ticker.

``_fetch_spot_rows`` is the path that was wrong before this plan: EURC read the venue's
market price, and EUR and EURI (no ticker) were named price gaps. The euro arm values
EUR, EURC and EURI (1 EURC = 1 EURI = 1 EUR, CONTEXT) at the rate ``read_eur_rates``
gives the latest completed UTC day, stamps the fixing's own date on the row, and keeps a
missing rate a named gap (``price_gap``), never $1 and never a measured $0.

No network and no database: the exchange is a mock and ``read_eur_rates`` is patched at
the name ``_fetch_spot_rows`` resolves it by.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import ccxt.async_support as ccxt
import pytest

from services import allocator_positions as ap
from services import equity_reconstruction as er
from services import fx_rates
from services.allocator_positions import (
    EUR_RATES_UNREADABLE_NOTE,
    AllocatorHoldingsSyncTransientError,
    _fetch_spot_rows,
)
from services.ccxt_flows import ccxt_rows_to_dated_flows
from services.exchange import (
    fetch_account_equity_and_upnl_usd,
    fetch_okx_total_equity_and_upl_usd,
)
from services.fx_rates import FxFixingsReadError, FxRate
from services.job_worker import _resolve_ccxt_flow_price_index
from services.nav_marks import MarkRead, build_mark_read
from services.nav_twr import NavReconstructionError

# A Monday 01:00Z read: the latest completed UTC day is Sunday 2026-12-20, whose rate is
# the Friday 2026-12-18 fixing carried over the weekend.
NOW = datetime(2026, 12, 21, 1, 0, tzinfo=timezone.utc)
READ_DAY = date(2026, 12, 20)
FIXING_DAY = date(2026, 12, 18)
EUR_USD = 1.0842

EURO_TOTALS = {"EURC": 1000.0, "EUR": 500.0, "EURI": 200.0, "USDT": 10.0}


def _exchange(totals: dict[str, float], tickers: dict[str, Any] | None = None) -> MagicMock:
    """A mock bybit exchange recording every symbol ``fetch_tickers`` is asked for."""
    asked: list[str] = []

    async def _fetch_tickers(symbols: list[str]) -> dict[str, Any]:
        asked.extend(symbols)
        return dict(tickers or {})

    ex = MagicMock()
    ex.id = "bybit"
    ex.fetch_balance = AsyncMock(return_value={"total": dict(totals)})
    ex.fetch_tickers = AsyncMock(side_effect=_fetch_tickers)
    ex.fetch_ticker = AsyncMock(side_effect=AssertionError("no per-symbol ticker read expected"))
    ex.asked = asked
    return ex


def _patch_clock_and_rates(
    monkeypatch: pytest.MonkeyPatch, rates: AsyncMock
) -> None:
    monkeypatch.setattr(ap, "_utc_now", lambda: NOW)
    monkeypatch.setattr(ap, "read_eur_rates", rates)


def _by_symbol(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {r["symbol"]: r for r in rows}


async def test_spot_eur_pegged_balance_is_valued_at_the_ecb_rate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """SC-2: EURC, EUR and EURI are valued at the day's ECB rate, the fixing day is
    stored on the row, and the venue is never asked for a euro ticker. On today's code
    EURC reads the venue's 1.05 and EUR / EURI are price gaps (mark 0.0)."""
    rates = AsyncMock(return_value={READ_DAY: FxRate(rate=EUR_USD, fixing_date=FIXING_DAY)})
    _patch_clock_and_rates(monkeypatch, rates)
    ex = _exchange(EURO_TOTALS, tickers={"EURC/USDT": {"last": 1.05}})

    rows = _by_symbol(await _fetch_spot_rows("bybit", ex))

    for asset in ("EURC", "EUR", "EURI"):
        row = rows[asset]
        assert row["mark_price"] == EUR_USD, asset
        assert row["value_usd"] == pytest.approx(EURO_TOTALS[asset] * EUR_USD), asset
        assert row["raw_payload"]["price_basis"] == {
            "unit": "EUR",
            "rate": EUR_USD,
            "fixing_day": "2026-12-18",
        }, asset
        assert "price_gap" not in row["raw_payload"], asset
    assert rows["EURC"]["value_usd"] == pytest.approx(1084.2)

    usdt = rows["USDT"]
    assert usdt["mark_price"] == 1.0
    assert "price_basis" not in usdt["raw_payload"]

    # The venue ticker is never requested for a euro asset (EURC/USDT included).
    assert not [s for s in ex.asked if s.split("/")[0] in {"EUR", "EURC", "EURI"}]
    rates.assert_awaited_once_with(READ_DAY, READ_DAY)


async def test_spot_eur_rate_is_read_once_and_not_for_a_usdt_only_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """One read per poll however many euro assets are held, and none for a key with
    no euro asset (a USDT-only key makes no extra database read)."""
    rates = AsyncMock(return_value={READ_DAY: FxRate(rate=EUR_USD, fixing_date=FIXING_DAY)})
    _patch_clock_and_rates(monkeypatch, rates)

    await _fetch_spot_rows("bybit", _exchange({"EURC": 1.0, "EUR": 2.0, "EURI": 3.0}))
    assert rates.await_count == 1

    rates.reset_mock()
    rows = await _fetch_spot_rows("bybit", _exchange({"USDT": 10.0, "USDC": 5.0}))
    assert rates.await_count == 0
    assert {r["mark_price"] for r in rows} == {1.0}


async def test_spot_eur_with_no_rate_is_a_named_gap_never_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """No fixing within FX_MAX_CARRY_DAYS: mark 0.0, value 0.0, price_gap True, no
    price_basis. Never 1.0 (the $1 prohibition) and never the venue ticker."""
    rates = AsyncMock(return_value={READ_DAY: None})
    _patch_clock_and_rates(monkeypatch, rates)
    ex = _exchange(EURO_TOTALS, tickers={"EURC/USDT": {"last": 1.05}})

    rows = _by_symbol(await _fetch_spot_rows("bybit", ex))

    for asset in ("EURC", "EUR", "EURI"):
        row = rows[asset]
        assert row["mark_price"] == 0.0, asset
        assert row["value_usd"] == 0.0, asset
        assert row["raw_payload"]["price_gap"] is True, asset
        assert "price_basis" not in row["raw_payload"], asset
    assert [r["symbol"] for r in rows.values() if r["mark_price"] == 1.0] == ["USDT"]
    assert not [s for s in ex.asked if s.split("/")[0] in {"EUR", "EURC", "EURI"}]


async def test_spot_eur_read_failure_retries_and_writes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A failed EUR read is a transient raise with the fixed note, never gap rows."""
    rates = AsyncMock(side_effect=FxFixingsReadError("benchmark_prices unreadable"))
    _patch_clock_and_rates(monkeypatch, rates)

    with pytest.raises(AllocatorHoldingsSyncTransientError) as excinfo:
        await _fetch_spot_rows("bybit", _exchange(EURO_TOTALS))

    assert str(excinfo.value) == EUR_RATES_UNREADABLE_NOTE
    assert isinstance(excinfo.value.__cause__, FxFixingsReadError)
    assert len(EUR_RATES_UNREADABLE_NOTE) <= 60
    # The raw database text never reaches the note the browser renders.
    assert "benchmark_prices" not in str(excinfo.value)


@pytest.mark.parametrize("arm", ["spot", "okx-re-read"])
async def test_eur_read_failure_reaches_the_handler_as_the_rates_note(
    monkeypatch: pytest.MonkeyPatch, arm: str
) -> None:
    """Through the ``fetch_allocator_holdings`` chokepoint the outage keeps its own note: a
    failed EUR read is ours, so the user is never told the venue's balance read failed. On the
    OKX re-read arm the first read succeeds, the derivative read fails retryably and the
    second rate read fails."""
    failure = FxFixingsReadError("benchmark_prices unreadable")
    venue = "bybit"
    rates = AsyncMock(side_effect=failure)
    if arm == "okx-re-read":
        venue = "okx"
        rates = AsyncMock(side_effect=[
            {READ_DAY: FxRate(rate=EUR_USD, fixing_date=FIXING_DAY)}, failure,
        ])
    _patch_clock_and_rates(monkeypatch, rates)
    monkeypatch.setattr(
        ap, "fetch_positions", AsyncMock(side_effect=ccxt.NetworkError("positions down"))
    )
    ex = _exchange(EURO_TOTALS)
    ex.id = venue

    with pytest.raises(AllocatorHoldingsSyncTransientError) as excinfo:
        await ap.fetch_allocator_holdings(venue, ex)

    assert str(excinfo.value) == EUR_RATES_UNREADABLE_NOTE
    assert excinfo.value.__cause__ is failure
    assert rates.await_count == (2 if arm == "okx-re-read" else 1)


# ---------------------------------------------------------------------------
# Plan 04 - the book side: a euro FLOW is valued at the ECB rate of its own day
# ---------------------------------------------------------------------------

SATURDAY = date(2026, 12, 19)
FRIDAY = date(2026, 12, 18)


def _ms(day: date) -> int:
    return int(datetime(day.year, day.month, day.day, 12, tzinfo=timezone.utc).timestamp() * 1000)


def _flow_row(row_id: str, kind: str, ccy: str, amount: float, day: date) -> dict[str, Any]:
    return {"id": row_id, "type": kind, "currency": ccy, "amount": amount, "timestamp": _ms(day)}


def _patch_flow_price_sources(
    monkeypatch: pytest.MonkeyPatch,
    ohlcv: dict[str, list[list[Any]]] | None = None,
) -> dict[str, AsyncMock]:
    """Spies on every venue / cache / CoinGecko price source of the flow index."""

    async def _ohlcv(_exchange: Any, symbol: str, _start: int, _end: int) -> list[list[Any]]:
        return list((ohlcv or {}).get(symbol, []))

    spies = {
        "ohlcv": AsyncMock(side_effect=_ohlcv),
        "cached": AsyncMock(return_value={}),
        "coingecko": AsyncMock(return_value=[]),
        "cache_write": AsyncMock(return_value=None),
    }
    monkeypatch.setattr(er, "_fetch_ohlcv_daily", spies["ohlcv"])
    monkeypatch.setattr(er, "_read_cached_prices", spies["cached"])
    monkeypatch.setattr(er, "_fetch_coingecko_daily_closes", spies["coingecko"])
    monkeypatch.setattr(er, "_cache_coingecko_prices", spies["cache_write"])
    return spies


def _candle(day: date, close: float) -> list[Any]:
    return [_ms(day) - 12 * 3600 * 1000, close, close, close, close, 1.0]


def _spy_args(spies: dict[str, AsyncMock]) -> list[str]:
    return [repr(call.args) for spy in spies.values() for call in spy.await_args_list]


async def test_eur_pegged_flow_is_valued_at_its_days_ecb_rate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A EURC deposit on a Saturday is valued at Friday's carried fixing, a EUR
    withdrawal on Friday at Friday's, and no venue or CoinGecko price is asked for."""
    rates = AsyncMock(return_value={
        FRIDAY: FxRate(rate=EUR_USD, fixing_date=FRIDAY),
        SATURDAY: FxRate(rate=EUR_USD, fixing_date=FRIDAY),
    })
    monkeypatch.setattr(fx_rates, "read_eur_rates", rates)
    spies = _patch_flow_price_sources(
        monkeypatch, ohlcv={"EURC/USDT": [_candle(SATURDAY, 1.05)]}
    )
    flow_rows = [
        _flow_row("d1", "deposit", "EURC", 1000.0, SATURDAY),
        _flow_row("w1", "withdrawal", "EUR", 200.0, FRIDAY),
    ]

    index = await _resolve_ccxt_flow_price_index(MagicMock(), "okx", MagicMock(), flow_rows)

    assert index == {("2026-12-19", "EURC"): EUR_USD, ("2026-12-18", "EUR"): EUR_USD}
    assert not [a for a in _spy_args(spies) if "EUR" in a]
    rates.assert_awaited_once_with(FRIDAY, SATURDAY)
    flows = ccxt_rows_to_dated_flows(flow_rows, venue="okx", price_index=index)
    assert [f.utc_day_iso for f in flows] == ["2026-12-18", "2026-12-19"]
    assert [f.usd_signed for f in flows] == pytest.approx([-216.84, 1084.2])


async def test_eur_pegged_flow_with_no_rate_refuses_by_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """No fixing for the flow day: the key is left out, so the valuer refuses by name
    (never 1.0, never a venue close)."""
    monkeypatch.setattr(fx_rates, "read_eur_rates", AsyncMock(return_value={SATURDAY: None}))
    _patch_flow_price_sources(monkeypatch, ohlcv={"EURC/USDT": [_candle(SATURDAY, 1.05)]})
    flow_rows = [_flow_row("d1", "deposit", "EURC", 1000.0, SATURDAY)]

    index = await _resolve_ccxt_flow_price_index(MagicMock(), "okx", MagicMock(), flow_rows)

    assert index == {}
    with pytest.raises(NavReconstructionError, match=r"\(2026-12-19\) price for non-stable 'EURC'"):
        ccxt_rows_to_dated_flows(flow_rows, venue="okx", price_index=index)


async def test_eur_pegged_flow_read_failure_propagates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A failed EUR read reaches the caller (transient); it is never an empty index."""
    monkeypatch.setattr(
        fx_rates,
        "read_eur_rates",
        AsyncMock(side_effect=FxFixingsReadError("benchmark_prices unreadable")),
    )
    _patch_flow_price_sources(monkeypatch)

    with pytest.raises(FxFixingsReadError):
        await _resolve_ccxt_flow_price_index(
            MagicMock(), "okx", MagicMock(),
            [_flow_row("d1", "deposit", "EURC", 1000.0, SATURDAY)],
        )


async def test_eur_pegged_flow_beside_a_coin_flow_leaves_the_coin_on_ohlcv(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A mixed set: ETH still takes the venue's same-day close, EURC the ECB rate."""
    monkeypatch.setattr(
        fx_rates,
        "read_eur_rates",
        AsyncMock(return_value={SATURDAY: FxRate(rate=EUR_USD, fixing_date=FRIDAY)}),
    )
    spies = _patch_flow_price_sources(
        monkeypatch, ohlcv={"ETH/USDT": [_candle(FRIDAY, 3000.0)]}
    )

    index = await _resolve_ccxt_flow_price_index(
        MagicMock(), "okx", MagicMock(),
        [
            _flow_row("d1", "deposit", "ETH", 2.0, FRIDAY),
            _flow_row("d2", "deposit", "EURC", 1000.0, SATURDAY),
        ],
    )

    assert index == {("2026-12-18", "ETH"): 3000.0, ("2026-12-19", "EURC"): EUR_USD}
    assert [c.args[1] for c in spies["ohlcv"].await_args_list] == ["ETH/USDT"]
    spies["coingecko"].assert_not_awaited()


# ---------------------------------------------------------------------------
# Plan 04 - the reconstruct anchor's wallet: euro balances at the ECB rate
# ---------------------------------------------------------------------------

ANCHOR_TOTALS = {"EURC": 1000.0, "EUR": 500.0, "USDT": 10.0}


class _AnchorClock(datetime):
    """``datetime`` as ``equity_reconstruction`` sees it, pinned to the Monday read."""

    @classmethod
    def now(cls, tz: Any = None) -> datetime:  # type: ignore[override]
        return NOW


def _anchor_exchange(totals: dict[str, float]) -> MagicMock:
    """A mock bybit exchange: EURC has a 1.05 market, EUR has none, no open positions."""

    async def _ticker(symbol: str) -> dict[str, Any]:
        if symbol == "EURC/USDT":
            return {"last": 1.05}
        raise ccxt.BadSymbol(symbol)

    ex = MagicMock()
    ex.id = "bybit"
    ex.fetch_balance = AsyncMock(return_value={"total": dict(totals)})
    ex.fetch_ticker = AsyncMock(side_effect=_ticker)
    ex.fetch_positions = AsyncMock(return_value=[])
    return ex


def _patch_anchor_clock_and_rates(monkeypatch: pytest.MonkeyPatch, rates: AsyncMock) -> None:
    monkeypatch.setattr(er, "datetime", _AnchorClock)
    monkeypatch.setattr(er, "read_eur_rates", rates)


def _euro_tickers_asked(exchange: MagicMock) -> list[str]:
    return [
        c.args[0]
        for c in exchange.fetch_ticker.await_args_list
        if c.args[0].split("/")[0] in {"EUR", "EURC", "EURI"}
    ]


async def test_reconstruct_anchor_values_euro_balances_at_the_ecb_rate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """10 USDT + (1000 EURC + 500 EUR) x 1.0842, never the venue's 1.05 and no gap."""
    rates = AsyncMock(return_value={READ_DAY: FxRate(rate=EUR_USD, fixing_date=FIXING_DAY)})
    _patch_anchor_clock_and_rates(monkeypatch, rates)
    ex = _anchor_exchange(ANCHOR_TOTALS)

    equity, partial = await er._fetch_current_equity(ex, "bybit")

    assert equity == pytest.approx(10.0 + 1500.0 * EUR_USD)
    assert equity == pytest.approx(1636.3)
    assert set(partial) == set()
    assert not _euro_tickers_asked(ex)
    rates.assert_awaited_once_with(READ_DAY, READ_DAY)


async def test_reconstruct_anchor_values_a_borrowed_euro_at_the_ecb_rate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """292: 1000 USDT less 500 borrowed EURC x 1.0842, never the venue's 1.05."""
    rates = AsyncMock(return_value={READ_DAY: FxRate(rate=EUR_USD, fixing_date=FIXING_DAY)})
    _patch_anchor_clock_and_rates(monkeypatch, rates)
    ex = _anchor_exchange({"USDT": 1000.0, "EURC": -500.0})

    equity, _partial = await er._fetch_current_equity(ex, "bybit")

    assert equity == pytest.approx(457.9)
    assert not _euro_tickers_asked(ex)


async def test_reconstruct_anchor_with_no_rate_skips_the_anchor(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """No fixing within the carry: the euro assets are unpriced (so the anchor is
    skipped), never $1 and never the venue ticker."""
    _patch_anchor_clock_and_rates(monkeypatch, AsyncMock(return_value={READ_DAY: None}))
    ex = _anchor_exchange(ANCHOR_TOTALS)

    equity, partial = await er._fetch_current_equity(ex, "bybit")

    assert set(partial) == {"EUR", "EURC"}
    assert equity == 10.0
    assert not _euro_tickers_asked(ex)


async def test_reconstruct_anchor_rate_read_failure_is_advisory(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """A failed EUR read gives no anchor (never a smaller one) and logs the class only."""
    _patch_anchor_clock_and_rates(
        monkeypatch, AsyncMock(side_effect=FxFixingsReadError("store-detail-not-for-logs"))
    )

    equity, partial = await er._fetch_current_equity(_anchor_exchange(ANCHOR_TOTALS), "bybit")

    assert equity is None
    assert set(partial) == set()
    assert "FxFixingsReadError" in caplog.text
    assert "store-detail-not-for-logs" not in caplog.text


class _EuroUtaVenue:
    """A Bybit UTA account holding EURC that Bybit itself values at 1.05."""

    async def fetch_balance(self) -> dict[str, Any]:
        rows = [
            {"coin": "USDT", "walletBalance": "1000", "equity": "1000",
             "usdValue": "1000", "borrowAmount": "0"},
            {"coin": "EURC", "walletBalance": "1000", "equity": "1000",
             "usdValue": "1050", "borrowAmount": "0"},
        ]
        return {
            "total": {"USDT": 1000.0, "EURC": 1000.0},
            "info": {"retCode": 0, "result": {"list": [{
                "totalWalletBalance": "2050", "totalEquity": "2050", "coin": rows,
            }]}},
        }

    async def privateGetV5AccountInfo(self) -> dict[str, Any]:  # noqa: N802 (ccxt's name)
        return {"result": {"unifiedMarginStatus": 5, "marginMode": "REGULAR_MARGIN"}}

    async def fetch_ticker(self, symbol: str) -> dict[str, Any]:
        assert symbol == "EURC/USDT"
        return {"last": 1.05}


async def test_uta_cross_check_still_uses_venue_tickers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """R-4: the cross-check compares our wallet with Bybit's own ``usdValue`` within 0.5%,
    so it keeps the venue ticker. Priced at the ECB rate this healthy account would be
    refused ``uta_wallet_mismatch``. The third figure is the D-04 comparator, restated at
    the ECB rate (plan 06): 2050 - 1050 + 1000 x the rate."""
    _patch_anchor_clock_and_rates(
        monkeypatch,
        AsyncMock(return_value={READ_DAY: FxRate(rate=EUR_USD, fixing_date=FIXING_DAY)}),
    )

    assert await er._read_bybit_uta_mark(_EuroUtaVenue(), eur_rate=EUR_USD) == (
        2050.0, 0.0, pytest.approx(2050.0 - 1050.0 + 1000.0 * EUR_USD),
    )

    total, partial = await er._price_wallet_totals(
        _EuroUtaVenue(), {"USDT": 1000.0, "EURC": 1000.0}
    )
    assert total == pytest.approx(2050.0)
    assert set(partial) == set()


# ---------------------------------------------------------------------------
# Plan 04 - SC-1: OKX ``totalEq`` is already USD and is never converted again
# ---------------------------------------------------------------------------

# OKX's own USD figures, typed by hand: they add up to ``totalEq`` and are never recomputed.
OKX_TOTAL_EQ = 25000.5
OKX_EURO_DETAILS = [
    {"ccy": "EUR", "cashBal": "10000", "eqUsd": "10842"},
    {"ccy": "EURC", "cashBal": "5000", "eqUsd": "5421"},
    {"ccy": "USDT", "eqUsd": "8737.5"},
]


def _okx_exchange(details: list[dict[str, Any]]) -> MagicMock:
    ex = MagicMock()
    ex.id = "okx"
    ex.private_get_account_balance = AsyncMock(return_value={
        "code": "0",
        "data": [{"totalEq": "25000.5", "upl": "0", "details": details}],
    })
    ex.fetch_balance = AsyncMock(side_effect=AssertionError("OKX reads totalEq only"))
    return ex


def _patch_every_rate_reader(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    """A rate that answers for any day, at the definition and every importer of the name,
    so a conversion added to an OKX reader would move the figure, not merely fail to read."""

    async def _any_day(first: date, _last: date) -> dict[date, FxRate]:
        return {first: FxRate(rate=EUR_USD, fixing_date=first)}

    rates = AsyncMock(side_effect=_any_day)
    for module in (fx_rates, ap, er):
        monkeypatch.setattr(module, "read_eur_rates", rates)
    return rates


async def test_okx_total_eq_is_not_converted_twice(monkeypatch: pytest.MonkeyPatch) -> None:
    """An OKX account holding EUR fiat and EURC: the derive anchor and the reconstruct
    anchor are exactly ``totalEq``, and no EUR rate is read on any of the three paths."""
    rates = _patch_every_rate_reader(monkeypatch)
    ex = _okx_exchange(OKX_EURO_DETAILS)

    raw_equity, _upl, _unreadable = await fetch_okx_total_equity_and_upl_usd(ex)
    anchor_equity, balance_error, _wedge, _flag = await fetch_account_equity_and_upnl_usd(ex, "okx")
    reconstruct_equity, partial = await er._fetch_current_equity(ex, "okx")

    assert ([raw_equity, anchor_equity, reconstruct_equity], rates.await_count) == (
        [OKX_TOTAL_EQ, OKX_TOTAL_EQ, OKX_TOTAL_EQ], 0,
    )
    assert balance_error is False
    assert set(partial) == set()


async def test_okx_mark_nav_is_unchanged_with_euro_details(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The OKX day mark built from that equity is the one the same ``totalEq`` gives with
    no euro holding."""
    _patch_every_rate_reader(monkeypatch)
    navs = []
    for details in (OKX_EURO_DETAILS, [{"ccy": "USDT", "eqUsd": "25000.5"}]):
        equity, balance_error, open_pnl, upnl_unreadable = (
            await fetch_account_equity_and_upnl_usd(_okx_exchange(details), "okx")
        )
        mark = build_mark_read(
            venue="okx",
            marked_at=NOW,
            equity=equity,
            open_pnl=open_pnl,
            balance_error=balance_error,
            upnl_unreadable=upnl_unreadable,
        )
        assert isinstance(mark, MarkRead), mark
        navs.append(mark.nav_usd)

    assert navs == [OKX_TOTAL_EQ, OKX_TOTAL_EQ]
