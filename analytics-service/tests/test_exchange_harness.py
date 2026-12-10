"""Exchange integration test harness.

Tests the exchange-specific logic in services/exchange.py with mocked CCXT
exchanges. Each exchange (OKX, Binance, Bybit) has its own private API shape,
pagination, deduplication, and aggregation rules -- this harness verifies
them all without touching live APIs.
"""

import pytest
from datetime import datetime, timezone, timedelta
from unittest.mock import AsyncMock, MagicMock, patch

import ccxt.async_support as ccxt

from services.exchange import (
    create_exchange,
    daily_pnl_read_verdict,
    fetch_daily_pnl,
    get_and_clear_last_dq_flags,
)
from tests._binance_fills import DAY_MS, NOW_MS
from tests._binance_income import BinanceIncomeVenue

# Phase 274: the Binance realized read is a walk relative to NOW. A fixture instant from 2023 or
# 2024 lies outside every window the walk requests, so each Binance fixture below is dated as an
# offset from this pinned clock or from the reach start.
REACH_START_MS = 1787788800000  # 2026-08-27T00:00:00Z: UTC midnight of NOW_MS minus 85 days
_IN_REACH_TS = REACH_START_MS + 2 * DAY_MS + 14 * 3_600_000  # 2026-08-29T14:00:00Z


@pytest.fixture
def _pinned_binance_clock(monkeypatch):
    import services.exchange as ex

    monkeypatch.setattr(ex, "_now_ms", lambda: NOW_MS)


# ---------------------------------------------------------------------------
# Helpers: realistic mock data builders
# ---------------------------------------------------------------------------

def _okx_bill(bill_id: str, pnl: str, fee: str, ts_ms: int, inst_type: str = "SWAP") -> dict:
    """Build a realistic OKX bill record."""
    return {
        "billId": bill_id,
        "pnl": pnl,
        "fee": fee,
        "ts": str(ts_ms),
        "instType": inst_type,
        "instId": "BTC-USDT-SWAP",
        "ccy": "USDT",
        "balChg": pnl,
        "bal": "10000",
        "sz": "1",
        "subType": "1",
    }


def _binance_income(income_type: str, income: str, symbol: str, time_ms: int) -> dict:
    """Build a realistic Binance futures income record."""
    return {
        "symbol": symbol,
        "incomeType": income_type,
        "income": income,
        "asset": "USDT",
        "time": str(time_ms),
        "tranId": str(time_ms),
        "tradeId": "",
    }


def _bybit_closed_pnl(symbol: str, closed_pnl: str, created_time_ms: int) -> dict:
    """Build a realistic Bybit closed PnL record."""
    return {
        "symbol": symbol,
        "closedPnl": closed_pnl,
        "avgEntryPrice": "30000",
        "avgExitPrice": "30500",
        "qty": "0.1",
        "cumEntryValue": "3000",
        "cumExitValue": "3050",
        "createdTime": str(created_time_ms),
        "updatedTime": str(created_time_ms),
        "side": "Buy",
        "orderType": "Market",
    }


def _ts(year: int, month: int, day: int, hour: int = 0) -> int:
    """Convenience: return epoch milliseconds for a UTC datetime."""
    return int(datetime(year, month, day, hour, tzinfo=timezone.utc).timestamp() * 1000)


def _make_okx_exchange() -> MagicMock:
    """Create a MagicMock that quacks like an OKX CCXT exchange."""
    exchange = MagicMock(spec=ccxt.okx)
    exchange.id = "okx"
    exchange.private_get_account_bills = AsyncMock(return_value={"data": []})
    exchange.private_get_account_bills_archive = AsyncMock(return_value={"data": []})
    return exchange


# Phase 232 VREAD-07: the OKX bills read walks day-aligned windows and refuses a bill the venue served
# outside the window it asked for, so a canned page that ignores ``begin``/``end`` no longer models the
# venue. These tests pin "now" and serve bills through ``_WindowedBills``.
OKX_NOW_MS = 1795176000000  # 2026-11-20T12:00:00Z
OKX_DAY_MS = 86_400_000
OKX_D0_MS = 1794268800000  # 2026-11-10T00:00:00Z, a UTC-day boundary inside the live reach
OKX_REACH_START_MS = 1787097600000  # 2026-08-19T00:00:00Z: OKX_NOW_MS minus 93 days, floored to the UTC day


class _WindowedBills:
    """A canned OKX bills endpoint that honours ``begin``/``end``/``instType`` and, for numeric
    ``billId`` values, serves newest first and pages by ``after`` (as the venue does)."""

    def __init__(self, bills):
        self.bills = list(bills)
        self.calls = []

    async def __call__(self, params):
        self.calls.append(dict(params))
        rows = [b for b in self.bills if b.get("instType") == params.get("instType", b.get("instType"))]
        if "begin" in params:
            rows = [b for b in rows if int(b["ts"]) >= int(params["begin"])]
        if "end" in params:
            rows = [b for b in rows if int(b["ts"]) <= int(params["end"])]
        if rows and all(str(b["billId"]).isdigit() for b in rows):
            rows.sort(key=lambda b: int(b["billId"]), reverse=True)
            if params.get("after"):
                rows = [b for b in rows if int(b["billId"]) < int(params["after"])]
        return {"data": rows[:100]}


def _make_binance_exchange() -> MagicMock:
    """Create a MagicMock that quacks like a Binance CCXT exchange."""
    exchange = MagicMock(spec=ccxt.binance)
    exchange.id = "binance"
    exchange.fapiprivate_get_income = BinanceIncomeVenue([])
    exchange.fetch_my_trades = AsyncMock(return_value=[])
    return exchange


def _make_bybit_exchange() -> MagicMock:
    """Create a MagicMock that quacks like a Bybit CCXT exchange."""
    exchange = MagicMock(spec=ccxt.bybit)
    exchange.id = "bybit"
    exchange.private_get_v5_position_closed_pnl = AsyncMock(
        return_value={"result": {"list": []}}
    )
    exchange.fetch_closed_orders = AsyncMock(return_value=[])
    return exchange


# ===================================================================
# OKX Tests
# ===================================================================

class TestOKXFetchDailyPnl:
    """Tests for the OKX branch of fetch_daily_pnl."""

    @pytest.fixture(autouse=True)
    def _pinned_okx_clock(self, monkeypatch):
        import services.exchange as ex

        monkeypatch.setattr(ex, "_now_ms", lambda: OKX_NOW_MS)

    @pytest.mark.asyncio
    async def test_basic_bill_aggregation(self):
        """Bills on the same day aggregate their pnl + fee into a single daily entry."""
        exchange = _make_okx_exchange()
        day1 = OKX_D0_MS + 10 * 3_600_000  # 2026-11-10T10:00Z
        day1_later = OKX_D0_MS + 14 * 3_600_000
        day2 = OKX_D0_MS + OKX_DAY_MS + 9 * 3_600_000  # 2026-11-11T09:00Z

        bills = [
            _okx_bill("1", "50.0", "-2.0", day1),
            _okx_bill("2", "30.0", "-1.5", day1_later),
            _okx_bill("3", "-10.0", "-1.0", day2),
        ]

        # Both endpoints serve the bills inside the window asked for (dedup joins the straddle).
        exchange.private_get_account_bills = _WindowedBills(bills)
        exchange.private_get_account_bills_archive = _WindowedBills(bills)

        result = await fetch_daily_pnl(exchange, OKX_D0_MS)

        assert len(result) == 2
        # Day 1: (50 + -2) + (30 + -1.5) = 76.5
        day1_entry = next(r for r in result if "2026-11-10" in r["timestamp"])
        assert day1_entry["price"] == pytest.approx(76.5)
        assert day1_entry["side"] == "buy"  # positive PnL
        # Day 2: (-10 + -1) = -11
        day2_entry = next(r for r in result if "2026-11-11" in r["timestamp"])
        assert day2_entry["price"] == pytest.approx(11.0)  # abs value
        assert day2_entry["side"] == "sell"  # negative PnL

    @pytest.mark.asyncio
    async def test_since_ms_passed_to_recent_and_archive(self):
        """The since_ms filter (as 'begin' param) is forwarded to both recent and archive APIs."""
        exchange = _make_okx_exchange()

        # A since_ms older than the 93-day reach: the walk starts at the reach, so both endpoints
        # are called (the oldest windows are archive-only, the newest are live).
        since_ms = OKX_NOW_MS - 120 * OKX_DAY_MS

        recent_params_seen = []
        archive_params_seen = []

        async def capture_recent(params):
            recent_params_seen.append(dict(params))
            return {"data": []}

        async def capture_archive(params):
            archive_params_seen.append(dict(params))
            return {"data": []}

        exchange.private_get_account_bills = AsyncMock(side_effect=capture_recent)
        exchange.private_get_account_bills_archive = AsyncMock(side_effect=capture_archive)

        await fetch_daily_pnl(exchange, since_ms)

        # Every request on both endpoints carries a day-aligned window: begin = window start minus
        # 1 ms, end = window end (Phase 232: the since_ms filter is applied per window, not as one begin).
        for params in recent_params_seen + archive_params_seen:
            assert params["begin"].isdigit() and params["end"].isdigit()
            assert (int(params["begin"]) + 1) % OKX_DAY_MS == 0
        assert archive_params_seen[0]["begin"] == str(OKX_REACH_START_MS - 1)
        # Should have called for each of the 4 instrument types
        inst_types_recent = {p["instType"] for p in recent_params_seen}
        inst_types_archive = {p["instType"] for p in archive_params_seen}
        assert inst_types_recent == {"SWAP", "FUTURES", "SPOT", "MARGIN"}
        assert inst_types_archive == {"SWAP", "FUTURES", "SPOT", "MARGIN"}

    @pytest.mark.asyncio
    async def test_bill_id_deduplication(self):
        """Bills appearing in both recent and archive are deduplicated by billId."""
        exchange = _make_okx_exchange()
        # 2026-11-14T12:00Z: inside the straddling window [2026-11-10, 2026-11-17), so both endpoints serve it.
        ts = OKX_D0_MS + 4 * OKX_DAY_MS + 12 * 3_600_000
        shared_bill = _okx_bill("DUPE-001", "100.0", "-5.0", ts)

        exchange.private_get_account_bills = _WindowedBills([shared_bill])
        exchange.private_get_account_bills_archive = _WindowedBills([shared_bill])

        result = await fetch_daily_pnl(exchange, OKX_D0_MS)

        # Should be exactly 1 entry, not 2
        assert len(result) == 1
        assert result[0]["price"] == pytest.approx(95.0)  # 100 + (-5)

    @pytest.mark.asyncio
    async def test_90_day_gate_skips_archive(self):
        """FLIPPED (Phase 232, ruling Q6): the 90-day gate is gone. A window older than the live
        endpoint's 7 days is read from the archive, so a 30-day since_ms now reads it."""
        exchange = _make_okx_exchange()

        since_ms = OKX_NOW_MS - 30 * OKX_DAY_MS
        await fetch_daily_pnl(exchange, since_ms)

        exchange.private_get_account_bills_archive.assert_awaited()

    @pytest.mark.asyncio
    async def test_90_day_gate_fetches_archive_when_old(self):
        """When since_ms is older than 90 days, archive API IS called."""
        exchange = _make_okx_exchange()

        since_ms = int((datetime.now(timezone.utc) - timedelta(days=120)).timestamp() * 1000)
        await fetch_daily_pnl(exchange, since_ms)

        exchange.private_get_account_bills_archive.assert_awaited()

    @pytest.mark.asyncio
    async def test_90_day_gate_fetches_archive_when_no_since(self):
        """When since_ms is None (fetch all history), archive IS called."""
        exchange = _make_okx_exchange()

        await fetch_daily_pnl(exchange, since_ms=None)

        exchange.private_get_account_bills_archive.assert_awaited()

    @pytest.mark.asyncio
    async def test_pagination(self):
        """OKX pagination: pages until data is exhausted (< 100 results)."""
        exchange = _make_okx_exchange()
        ts_base = OKX_D0_MS + 3_600_000  # 2026-11-10T01:00Z

        # Ids rise with ts and the endpoint serves newest first, so 130 bills are two pages.
        bills = [_okx_bill(str(i), "10.0", "-0.5", ts_base + i * 1000) for i in range(100)]
        bills += [_okx_bill(str(i + 100), "5.0", "-0.3", ts_base + (i + 100) * 1000) for i in range(30)]

        exchange.private_get_account_bills = _WindowedBills(bills)
        exchange.private_get_account_bills_archive = _WindowedBills(bills)

        result = await fetch_daily_pnl(exchange, OKX_D0_MS)

        # All 130 bills on the same day aggregate to 1 entry
        assert len(result) == 1
        # Each page1 bill: 10 + (-0.5) = 9.5, page2 bill: 5 + (-0.3) = 4.7
        expected_pnl = 100 * 9.5 + 30 * 4.7
        assert result[0]["price"] == pytest.approx(expected_pnl)

    @pytest.mark.asyncio
    async def test_output_format(self):
        """Each daily PnL entry has the expected schema."""
        exchange = _make_okx_exchange()
        ts = OKX_D0_MS + 8 * 3_600_000  # 2026-11-10T08:00Z
        bills = [_okx_bill("1", "25.0", "-1.0", ts)]

        exchange.private_get_account_bills = _WindowedBills(bills)
        exchange.private_get_account_bills_archive = _WindowedBills(bills)

        result = await fetch_daily_pnl(exchange, OKX_D0_MS)

        assert len(result) == 1
        entry = result[0]
        assert entry["exchange"] == "okx"
        assert entry["symbol"] == "PORTFOLIO"
        assert entry["order_type"] == "daily_pnl"
        assert entry["fee"] == 0
        assert entry["fee_currency"] == "USDT"
        assert entry["quantity"] == 1
        assert "2026-11-10" in entry["timestamp"]

    @pytest.mark.asyncio
    async def test_multiple_instrument_types(self):
        """Bills from different instrument types (SWAP, SPOT, etc.) all contribute to daily totals."""
        exchange = _make_okx_exchange()
        ts = OKX_D0_MS + 12 * 3_600_000  # 2026-11-10T12:00Z
        bills = [
            _okx_bill("S1", "40.0", "-2.0", ts, "SWAP"),
            _okx_bill("SP1", "10.0", "-0.5", ts, "SPOT"),
        ]

        exchange.private_get_account_bills = _WindowedBills(bills)
        exchange.private_get_account_bills_archive = _WindowedBills(bills)

        result = await fetch_daily_pnl(exchange, OKX_D0_MS)

        assert len(result) == 1
        # (40 + -2) + (10 + -0.5) = 47.5
        assert result[0]["price"] == pytest.approx(47.5)


# ===================================================================
# Binance Tests
# ===================================================================

@pytest.mark.usefixtures("_pinned_binance_clock")
class TestBinanceFetchDailyPnl:
    """Tests for the Binance branch of fetch_daily_pnl."""

    @pytest.mark.asyncio
    async def test_income_type_filtering(self):
        """Post Sprint 5.6 cutover: only REALIZED_PNL + COMMISSION route into
        daily_pnl. FUNDING_FEE is handled separately via services/funding_fetch
        into the funding_fees table. See migration 044."""
        exchange = _make_binance_exchange()
        ts = _IN_REACH_TS

        income_data = [
            _binance_income("REALIZED_PNL", "150.0", "BTCUSDT", ts),
            _binance_income("COMMISSION", "-5.0", "BTCUSDT", ts + 1000),
            _binance_income("FUNDING_FEE", "-2.5", "ETHUSDT", ts + 2000),  # now excluded
            _binance_income("TRANSFER", "1000.0", "USDT", ts + 3000),  # excluded
            _binance_income("INTERNAL_TRANSFER", "500.0", "USDT", ts + 4000),  # excluded
        ]

        exchange.fapiprivate_get_income = BinanceIncomeVenue(income_data)

        result = await fetch_daily_pnl(exchange)

        # Only REALIZED_PNL + COMMISSION now (funding lives in funding_fees)
        assert len(result) == 2
        symbols = [r["symbol"] for r in result]
        assert "BTCUSDT" in symbols
        # ETHUSDT was only in the FUNDING_FEE row — must NOT leak into daily_pnl
        assert "ETHUSDT" not in symbols

    @pytest.mark.asyncio
    async def test_funding_fee_excluded_from_daily_pnl(self):
        """Sprint 5.6 cutover regression: a Binance income response with ONLY
        FUNDING_FEE rows must produce an empty daily_pnl list. Funding lives
        in funding_fees, not daily_pnl — full stop."""
        exchange = _make_binance_exchange()
        ts = _IN_REACH_TS
        income_data = [
            _binance_income("FUNDING_FEE", "-0.01", "BTCUSDT", ts),
            _binance_income("FUNDING_FEE", "-0.02", "ETHUSDT", ts + 1000),
            _binance_income("FUNDING_FEE", "0.005", "BTCUSDT", ts + 2000),
        ]
        exchange.fapiprivate_get_income = BinanceIncomeVenue(income_data)

        result = await fetch_daily_pnl(exchange)
        assert result == []

    @pytest.mark.asyncio
    async def test_income_positive_and_negative(self):
        """Positive income maps to side='buy', negative to side='sell'."""
        exchange = _make_binance_exchange()
        ts = _IN_REACH_TS

        income_data = [
            _binance_income("REALIZED_PNL", "200.0", "BTCUSDT", ts),
            _binance_income("COMMISSION", "-8.0", "BTCUSDT", ts + 1000),
        ]

        exchange.fapiprivate_get_income = BinanceIncomeVenue(income_data)

        result = await fetch_daily_pnl(exchange)

        assert len(result) == 2
        profit = next(r for r in result if r["price"] == pytest.approx(200.0))
        commission = next(r for r in result if r["price"] == pytest.approx(8.0))
        assert profit["side"] == "buy"
        assert commission["side"] == "sell"

    @pytest.mark.asyncio
    async def test_a_since_ms_newer_than_the_reach_is_kept_aligned_to_its_utc_day(self):
        """CONTEXT [Realized P&L window]: a caller ``since_ms`` newer than the reach is kept,
        aligned down to its UTC day (NOW_MS minus 10 days is 2026-11-10T12:00:00Z, so the first
        request starts at 2026-11-10T00:00:00Z)."""
        exchange = _make_binance_exchange()

        await fetch_daily_pnl(exchange, NOW_MS - 10 * DAY_MS)

        assert exchange.fapiprivate_get_income.calls[0]["startTime"] == 1794268800000

    @pytest.mark.asyncio
    async def test_a_since_ms_older_than_the_reach_is_clamped_to_it(self):
        """CONTEXT [Realized P&L window]: a caller ``since_ms`` older than the reach is clamped
        to it (UTC midnight of NOW_MS minus 85 days is 2026-08-27T00:00:00Z)."""
        exchange = _make_binance_exchange()

        await fetch_daily_pnl(exchange, _ts(2024, 1, 1))

        assert exchange.fapiprivate_get_income.calls[0]["startTime"] == 1787788800000

    @pytest.mark.asyncio
    async def test_timestamp_conversion(self):
        """Epoch millisecond timestamps are converted to ISO format strings."""
        exchange = _make_binance_exchange()
        ts = NOW_MS - 20 * DAY_MS  # 2026-10-31T12:00:00+00:00

        income_data = [_binance_income("REALIZED_PNL", "50.0", "BTCUSDT", ts)]
        exchange.fapiprivate_get_income = BinanceIncomeVenue(income_data)

        result = await fetch_daily_pnl(exchange)

        assert len(result) == 1
        assert "2026-10-31" in result[0]["timestamp"]

    @pytest.mark.asyncio
    async def test_output_format(self):
        """Each Binance entry has the expected schema.

        Post Sprint 5.6 cutover: funding_fee rows are no longer routed here,
        so this test uses REALIZED_PNL to drive the output-format assertion.
        """
        exchange = _make_binance_exchange()
        ts = _IN_REACH_TS

        income_data = [_binance_income("REALIZED_PNL", "-3.0", "ETHUSDT", ts)]
        exchange.fapiprivate_get_income = BinanceIncomeVenue(income_data)

        result = await fetch_daily_pnl(exchange)

        assert len(result) == 1
        entry = result[0]
        assert entry["exchange"] == "binance"
        assert entry["symbol"] == "ETHUSDT"
        assert entry["order_type"] == "daily_pnl"
        assert entry["fee"] == 0
        assert entry["fee_currency"] == "USDT"
        assert entry["quantity"] == 1

    @pytest.mark.asyncio
    async def test_fallback_to_spot_trades(self):
        """When futures API fails, Binance falls back to fetch_my_trades for BTC/USDT."""
        exchange = _make_binance_exchange()
        exchange.fapiprivate_get_income = AsyncMock(side_effect=Exception("Futures API unavailable"))

        mock_trades = [
            {
                "symbol": "BTC/USDT",
                "side": "buy",
                "price": 45000.0,
                "amount": 0.01,
                "fee": {"cost": 0.45, "currency": "USDT"},
                "datetime": "2024-03-01T10:00:00Z",
                "type": "market",
            }
        ]
        exchange.fetch_my_trades = AsyncMock(return_value=mock_trades)

        result = await fetch_daily_pnl(exchange, since_ms=_ts(2024, 3, 1))

        assert len(result) == 1
        assert result[0]["exchange"] == "binance"
        assert result[0]["symbol"] == "BTC/USDT"
        assert result[0]["price"] == 45000.0


# ===================================================================
# Bybit Tests
# ===================================================================

class TestBybitFetchDailyPnl:
    """Tests for the Bybit branch of fetch_daily_pnl."""

    @pytest.mark.asyncio
    async def test_basic_closed_pnl(self):
        """Bybit closed PnL records are correctly mapped to daily_pnl entries."""
        # audit-2026-05-07 C-0319 — Bybit cutover aggregates closed-PnL rows
        # by UTC day under a synthetic 'PORTFOLIO' symbol (mirrors OKX).
        # Two same-day records collapse to one daily row whose magnitude
        # comes from realized-pnl-ex-funding reconstructed from
        # cumEntryValue/cumExitValue/openFee/closeFee, not raw closedPnl.
        exchange = _make_bybit_exchange()
        ts = _ts(2024, 5, 10, 15)

        items = [
            _bybit_closed_pnl("BTCUSDT", "120.5", ts),
            _bybit_closed_pnl("ETHUSDT", "-30.0", ts + 60000),
        ]

        exchange.private_get_v5_position_closed_pnl = AsyncMock(
            return_value={"result": {"list": items}}
        )

        result = await fetch_daily_pnl(exchange)

        # Same-day aggregation: 2 inputs → 1 daily row.
        assert len(result) == 1
        row = result[0]
        assert row["symbol"] == "PORTFOLIO"
        assert row["exchange"] == "bybit"
        assert row["order_type"] == "daily_pnl"
        # Price stores absolute daily magnitude (sign in `side`).
        assert row["price"] >= 0

    @pytest.mark.asyncio
    async def test_timestamp_conversion(self):
        """Epoch millisecond timestamps are converted to ISO format strings."""
        exchange = _make_bybit_exchange()
        ts = _ts(2024, 8, 15, 20)

        items = [_bybit_closed_pnl("BTCUSDT", "50.0", ts)]
        exchange.private_get_v5_position_closed_pnl = AsyncMock(
            return_value={"result": {"list": items}}
        )

        result = await fetch_daily_pnl(exchange)

        assert len(result) == 1
        assert "2024-08-15" in result[0]["timestamp"]

    @pytest.mark.asyncio
    async def test_output_format(self):
        """Each Bybit daily row has the expected schema (C-0319 aggregated form)."""
        # audit-2026-05-07 C-0319 — per-symbol rows collapsed into a synthetic
        # 'PORTFOLIO' daily aggregate. The schema pin lives here so a future
        # refactor that drops the wrapper keys (exchange/order_type/fee/quantity)
        # fails loud.
        exchange = _make_bybit_exchange()
        ts = _ts(2024, 9, 1, 8)

        items = [_bybit_closed_pnl("SOLUSDT", "15.0", ts)]
        exchange.private_get_v5_position_closed_pnl = AsyncMock(
            return_value={"result": {"list": items}}
        )

        result = await fetch_daily_pnl(exchange)

        assert len(result) == 1
        entry = result[0]
        assert entry["exchange"] == "bybit"
        assert entry["symbol"] == "PORTFOLIO"
        assert entry["order_type"] == "daily_pnl"
        assert entry["fee"] == 0
        assert entry["fee_currency"] == "USDT"
        assert entry["quantity"] == 1

    @pytest.mark.asyncio
    async def test_api_failure_returns_empty(self):
        """When Bybit's closed PnL API fails, fetch_daily_pnl returns empty list (silent catch)."""
        exchange = _make_bybit_exchange()
        exchange.private_get_v5_position_closed_pnl = AsyncMock(
            side_effect=Exception("Bybit API error")
        )

        result = await fetch_daily_pnl(exchange)

        assert result == []


# ===================================================================
# Page caps: a capped fetch must SAY it is truncated (PR-B round 1, ME-02)
# ===================================================================

class TestPageCapsStampTheTruncationFlag:
    """167.1.2.2.2 PR-B round 1, SFH-H2 / ME-02.

    The cron tick reads `daily_pnl_truncated_*` to decide that a window was not
    read in full. Before TRADESYNC the window was roughly one day, so no cap was
    reachable; TRADESYNC makes windows unclamped (157 days for the first tick),
    so a cap is reachable, and OKX pages NEWEST-first, so a cap drops the OLDEST
    days: the gap days the phase exists to recover. Each venue loop that can hit
    a cap has to stamp its flag, with a control that stays clean.
    """

    @staticmethod
    def _full_pages(prefix: str, inst_type: str, ts_ms: int):
        """An OKX bills endpoint that NEVER runs out: every page holds 100 rows
        with fresh billIds, so only a page cap can end the walk."""
        counter = {"n": 0}

        async def _pages(params):
            if params.get("instType") != inst_type:
                return {"data": []}
            counter["n"] += 1
            base = counter["n"] * 1000
            # Phase 232: the walk refuses a bill outside the window it asked for, so the rows sit
            # inside THE requested window (just after its start); ``ts_ms`` is the fallback.
            row_ts = int(params["begin"]) + 1_000 if "begin" in params else ts_ms
            return {
                "data": [
                    _okx_bill(f"{prefix}{base + i}", "1.0", "0.0", row_ts)
                    for i in range(100)
                ]
            }

        return _pages, counter

    @pytest.mark.asyncio
    async def test_okx_recent_bills_page_cap_stamps_the_flag(self):
        from services.exchange import get_and_clear_last_dq_flags

        get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()
        pages, counter = self._full_pages("r", "SWAP", _ts(2024, 3, 15, 10))
        exchange.private_get_account_bills = AsyncMock(side_effect=pages)
        # since_ms inside 90 days: the archive is skipped, so ONLY this loop can
        # stamp the flag.
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=10)).timestamp() * 1000)

        await fetch_daily_pnl(exchange, since_ms)

        assert counter["n"] == 100, "the stub must really run the loop to its cap"
        assert get_and_clear_last_dq_flags().get("daily_pnl_truncated_okx") is True

    @pytest.mark.asyncio
    async def test_okx_bills_cap_is_a_module_constant_a_test_can_lower(self, monkeypatch):
        """Phase 186 D-06: the cap is a sized module constant read at call time, so a
        history longer than the cap is refused by name and a test can reach the cap in 3
        calls instead of 100."""
        import services.exchange as ex

        monkeypatch.setattr(ex, "OKX_BILLS_PAGE_CAP", 3)
        ex.get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()
        pages, counter = self._full_pages("r", "SWAP", _ts(2024, 3, 15, 10))
        exchange.private_get_account_bills = AsyncMock(side_effect=pages)
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=10)).timestamp() * 1000)

        await fetch_daily_pnl(exchange, since_ms)

        assert counter["n"] == 3
        assert ex.get_and_clear_last_dq_flags().get("daily_pnl_truncated_okx") is True

    @pytest.mark.asyncio
    async def test_okx_deadline_ends_the_walk_with_its_own_deadline_flag(self, monkeypatch):
        """Phase 186 D-06 / RESEARCH Pitfall 2: a key that cannot be read in the budget
        stops and says so through ``daily_pnl_deadline_okx``, NOT the cap flag (review WR-06:
        a deadline hit is retryable, a cap hit is not). It must not raise a TimeoutError that
        the dispatcher would retry with no resume."""
        import services.exchange as ex

        ex.get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()
        pages, counter = self._full_pages("r", "SWAP", _ts(2024, 3, 15, 10))
        exchange.private_get_account_bills = AsyncMock(side_effect=pages)

        def _clock() -> float:
            # 0.0 at the entry stamp and for the first two pages, then past any deadline.
            return 0.0 if counter["n"] < 2 else 1e12

        monkeypatch.setattr(ex, "_monotonic", _clock)
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=10)).timestamp() * 1000)

        rows = await fetch_daily_pnl(
            exchange, since_ms, read_deadline_s=ex.DAILY_PNL_READ_DEADLINE_S
        )

        assert counter["n"] == 2, "no request may be issued once the deadline has passed"
        flags = ex.get_and_clear_last_dq_flags()
        assert flags.get("daily_pnl_deadline_okx") is True
        assert "daily_pnl_truncated_okx" not in flags
        # Phase 232: a walk stopped by the deadline returns whole windows only, a contiguous oldest
        # prefix. The deadline passed inside the first window that holds bills, so none is returned.
        assert rows == [], "the in-progress window is dropped whole, never returned half read"

    @pytest.mark.asyncio
    async def test_okx_archive_page_cap_stamps_the_flag(self):
        """The archive loop had `range(100)` and NO cap flag at all, so a
        157-day first window that exhausted it was returned as complete."""
        from services.exchange import get_and_clear_last_dq_flags

        get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()
        pages, counter = self._full_pages("a", "SWAP", _ts(2024, 3, 15, 10))
        exchange.private_get_account_bills_archive = AsyncMock(side_effect=pages)

        # since_ms=None: the whole reach, so the archive is fetched.
        await fetch_daily_pnl(exchange, None)

        assert counter["n"] == 100, "the stub must really run the archive loop to its cap"
        assert get_and_clear_last_dq_flags().get("daily_pnl_truncated_okx") is True, (
            "an exhausted archive page cap is a TRUNCATED window and must say so"
        )

    @pytest.mark.asyncio
    async def test_okx_archive_that_ends_on_a_short_page_is_not_truncated(self, monkeypatch):
        """The control: a final page below 100 rows ends the walk before the cap,
        and a clean fetch carries no truncation flag. Phase 232: 9,901 SWAP bills sit in ONE archive
        window (the first, 2026-08-19..26) served by the venue-faithful fake, 99 full pages and a
        short one, so the cap of 100 is not exceeded."""
        import services.exchange as ex
        from tests._okx_bills import OkxBillsArchive, okx_bill

        monkeypatch.setattr(ex, "_now_ms", lambda: OKX_NOW_MS)
        ex.get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()
        bills = [
            okx_bill(5_000_000 + i, OKX_REACH_START_MS + 3_600_000 + i * 1000, "USDT", "0", "1",
                     pnl="1", fee="0", inst_type="SWAP")
            for i in range(9901)
        ]
        archive = OkxBillsArchive(bills)
        exchange.private_get_account_bills_archive = archive

        await fetch_daily_pnl(exchange, None)

        first_window_swap = [
            c for c in archive.calls
            if c["instType"] == "SWAP" and c["begin"] == str(OKX_REACH_START_MS - 1)
        ]
        assert len(first_window_swap) == 100, "99 full pages then a short one: the cap is not exceeded"
        flags = ex.get_and_clear_last_dq_flags()
        assert "daily_pnl_truncated_okx" not in flags, flags

    @pytest.mark.asyncio
    async def test_bybit_window_page_cap_stamps_the_flag(self):
        from services.exchange import get_and_clear_last_dq_flags

        get_and_clear_last_dq_flags()
        exchange = _make_bybit_exchange()
        counter = {"n": 0}

        async def _pages(params):
            counter["n"] += 1
            return {
                "result": {
                    "list": [_bybit_closed_pnl("BTCUSDT", "1.0", _ts(2024, 3, 15, 10) + counter["n"])],
                    "nextPageCursor": f"cursor-{counter['n']}",
                }
            }

        exchange.private_get_v5_position_closed_pnl = AsyncMock(side_effect=_pages)
        # One 7-day window, so exactly one cap is exhausted. The cap is read off the module
        # (Phase 186 review WR-05 raised it from 50), not restated here.
        import services.exchange as ex

        since_ms = int((datetime.now(timezone.utc) - timedelta(days=3)).timestamp() * 1000)

        await fetch_daily_pnl(exchange, since_ms)

        assert counter["n"] == ex.BYBIT_PNL_PAGE_CAP
        assert get_and_clear_last_dq_flags().get("daily_pnl_truncated_bybit") is True

    @pytest.mark.asyncio
    async def test_bybit_busiest_week_measured_in_prod_reads_whole_not_truncated(self):
        """Phase 186 review WR-05 / D-06: the one PROD Bybit key needed 44 pages of 100 closes in
        its busiest week (186-04 probe). A week 40% busier than that (62 pages) must still be read
        in full, because a truncated window is refused permanently for as long as it stays inside
        the 365-day walk. RED at cap 50: the 51st page is never requested and the flag is set."""
        from services.exchange import get_and_clear_last_dq_flags

        get_and_clear_last_dq_flags()
        exchange = _make_bybit_exchange()
        total_pages = 62
        counter = {"n": 0}

        async def _pages(params):
            counter["n"] += 1
            last = counter["n"] >= total_pages
            return {
                "result": {
                    "list": [_bybit_closed_pnl("BTCUSDT", "1.0", _ts(2024, 3, 15, 10) + counter["n"])],
                    "nextPageCursor": "" if last else f"cursor-{counter['n']}",
                }
            }

        exchange.private_get_v5_position_closed_pnl = AsyncMock(side_effect=_pages)
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=3)).timestamp() * 1000)

        await fetch_daily_pnl(exchange, since_ms)

        assert counter["n"] == total_pages
        assert "daily_pnl_truncated_bybit" not in get_and_clear_last_dq_flags()

    @staticmethod
    def _endless_bybit_pages(counter):
        """A Bybit closed-pnl endpoint that never runs out: every page holds one row and
        a fresh cursor, so only a cap or the deadline can end a window."""

        async def _pages(params):
            counter["n"] += 1
            counter.setdefault("limits", []).append(params.get("limit"))
            return {
                "result": {
                    "list": [_bybit_closed_pnl("BTCUSDT", "1.0", _ts(2024, 3, 15, 10) + counter["n"])],
                    "nextPageCursor": f"cursor-{counter['n']}",
                }
            }

        return _pages

    @pytest.mark.asyncio
    async def test_okx_archive_cap_is_a_module_constant_a_test_can_lower(self, monkeypatch):
        """Phase 186 D-06: the archive cap is a sized module constant."""
        import services.exchange as ex

        monkeypatch.setattr(ex, "OKX_ARCHIVE_PAGE_CAP", 2)
        ex.get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()
        pages, counter = self._full_pages("a", "SWAP", _ts(2024, 3, 15, 10))
        exchange.private_get_account_bills_archive = AsyncMock(side_effect=pages)

        await fetch_daily_pnl(exchange, None)

        assert counter["n"] == 2
        assert ex.get_and_clear_last_dq_flags().get("daily_pnl_truncated_okx") is True

    @pytest.mark.asyncio
    async def test_okx_archive_deadline_ends_the_walk_with_its_own_deadline_flag(self, monkeypatch):
        import services.exchange as ex

        ex.get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()
        pages, counter = self._full_pages("a", "SWAP", _ts(2024, 3, 15, 10))
        exchange.private_get_account_bills_archive = AsyncMock(side_effect=pages)
        monkeypatch.setattr(ex, "_monotonic", lambda: 0.0 if counter["n"] < 2 else 1e12)

        rows = await fetch_daily_pnl(
            exchange, None, read_deadline_s=ex.DAILY_PNL_READ_DEADLINE_S
        )

        assert counter["n"] == 2, "no archive request may be issued once the deadline has passed"
        flags = ex.get_and_clear_last_dq_flags()
        assert flags.get("daily_pnl_deadline_okx") is True
        assert "daily_pnl_truncated_okx" not in flags
        # Phase 232: the in-progress window is dropped whole (a contiguous oldest prefix).
        assert rows == []

    @pytest.mark.asyncio
    async def test_history_that_is_an_exact_multiple_at_the_cap_still_reports_truncated(
        self, monkeypatch
    ):
        """The ACCEPTED over-refusal (186-RESEARCH, Gap 1): a walk cannot tell a history that
        ends exactly on the last allowed full page from one that continues, so it refuses.
        Refusing a key that is in fact whole is the safe side; reading it as whole when it
        continues is the defect this phase exists to remove."""
        import services.exchange as ex

        monkeypatch.setattr(ex, "OKX_BILLS_PAGE_CAP", 3)
        ex.get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()
        served = {"n": 0}

        async def _exactly_three_full_pages(params):
            if params.get("instType") != "SWAP":
                return {"data": []}
            served["n"] += 1
            if served["n"] > 3:
                return {"data": []}
            return {
                "data": [
                    _okx_bill(f"m{served['n']}-{i}", "1.0", "0.0", int(params["begin"]) + 1_000)
                    for i in range(100)
                ]
            }

        exchange.private_get_account_bills = AsyncMock(side_effect=_exactly_three_full_pages)
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=10)).timestamp() * 1000)

        await fetch_daily_pnl(exchange, since_ms)

        assert served["n"] == 3, "the walk stops at the cap without peeking at page 4"
        assert ex.get_and_clear_last_dq_flags().get("daily_pnl_truncated_okx") is True

    @pytest.mark.asyncio
    async def test_bybit_page_cap_is_a_module_constant_a_test_can_lower(self, monkeypatch):
        """Phase 186 D-06: the Bybit per-window cap is a sized module constant."""
        import services.exchange as ex

        monkeypatch.setattr(ex, "BYBIT_PNL_PAGE_CAP", 2)
        ex.get_and_clear_last_dq_flags()
        exchange = _make_bybit_exchange()
        counter: dict = {"n": 0}
        exchange.private_get_v5_position_closed_pnl = AsyncMock(
            side_effect=self._endless_bybit_pages(counter)
        )
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=3)).timestamp() * 1000)

        await fetch_daily_pnl(exchange, since_ms)

        assert counter["n"] == 2
        assert ex.get_and_clear_last_dq_flags().get("daily_pnl_truncated_bybit") is True

    @pytest.mark.asyncio
    async def test_bybit_deadline_stops_the_window_walk_with_its_own_deadline_flag(self, monkeypatch):
        """Mid-walk deadline: a multi-window history (no checkpoint: 365 days, 53 windows)
        stops issuing requests, keeps the rows read, and says it is short."""
        import services.exchange as ex

        ex.get_and_clear_last_dq_flags()
        exchange = _make_bybit_exchange()
        counter: dict = {"n": 0}
        exchange.private_get_v5_position_closed_pnl = AsyncMock(
            side_effect=self._endless_bybit_pages(counter)
        )
        monkeypatch.setattr(ex, "BYBIT_PNL_PAGE_CAP", 2)
        monkeypatch.setattr(ex, "_monotonic", lambda: 0.0 if counter["n"] < 3 else 1e12)

        rows = await fetch_daily_pnl(
            exchange, None, read_deadline_s=ex.DAILY_PNL_READ_DEADLINE_S
        )

        assert counter["n"] == 3, "no request after the deadline, in this window or the next"
        flags = ex.get_and_clear_last_dq_flags()
        # (The cap was lowered to 2 above, so window one also hit the CAP before the clock
        # passed the deadline: both flags are legitimately set. The deadline has its own.)
        assert flags.get("daily_pnl_deadline_bybit") is True
        assert rows

    @pytest.mark.asyncio
    async def test_okx_bill_with_non_finite_pnl_or_unparseable_ts_stamps_the_malformed_flag(self):
        """Review SFH-5: a dropped OKX bill used to leave only a log line, so a series with a
        hole in it read as complete. Both drop reasons now stamp ``daily_pnl_malformed_okx``. Per
        founder decision D-12 the flag is the record: the derive does not refuse on it."""
        import services.exchange as ex

        since_ms = int((datetime.now(timezone.utc) - timedelta(days=10)).timestamp() * 1000)
        good = _okx_bill("ok", "1.0", "0.0", _ts(2024, 3, 15, 10))

        def _swap_only(data):
            async def _page(params):
                if params.get("instType") != "SWAP":
                    return {"data": []}
                # Phase 232: a bill with a digit ts is served inside the window asked for (the walk
                # refuses one outside it); a non-digit ts stays as it is and reaches the malformed path.
                in_window = str(int(params["begin"]) + 1_000)
                return {"data": [{**r, "ts": in_window} if r["ts"].isdigit() else r for r in data]}

            return _page

        for bad in (
            _okx_bill("b1", "nan", "0.0", _ts(2024, 3, 15, 10)),
            {**_okx_bill("b2", "1.0", "0.0", _ts(2024, 3, 15, 10)), "ts": "2024-03-15"},
        ):
            ex.get_and_clear_last_dq_flags()
            exchange = _make_okx_exchange()
            exchange.private_get_account_bills = AsyncMock(side_effect=_swap_only([bad, good]))
            rows = await fetch_daily_pnl(exchange, since_ms)
            assert rows, "the readable bill is still returned"
            assert ex.get_and_clear_last_dq_flags().get("daily_pnl_malformed_okx") is True

    @pytest.mark.asyncio
    @pytest.mark.usefixtures("_pinned_binance_clock")
    async def test_binance_income_item_with_non_finite_income_stamps_the_malformed_flag(self):
        import services.exchange as ex

        ex.get_and_clear_last_dq_flags()
        exchange = _make_binance_exchange()
        exchange.fapiprivate_get_income = BinanceIncomeVenue(
            [
                {"incomeType": "REALIZED_PNL", "income": "nan", "symbol": "BTCUSDT", "asset": "USDT",
                 "time": str(_IN_REACH_TS), "tranId": "9101"},
                {"incomeType": "REALIZED_PNL", "income": "5.0", "symbol": "BTCUSDT", "asset": "USDT",
                 "time": str(_IN_REACH_TS), "tranId": "9102"},
            ]
        )

        rows = await fetch_daily_pnl(exchange, None)

        assert len(rows) == 1
        assert ex.get_and_clear_last_dq_flags().get("daily_pnl_malformed_binance") is True

    @pytest.mark.asyncio
    async def test_okx_clean_bills_stamp_no_malformed_flag(self):
        import services.exchange as ex

        ex.get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()

        async def _page(params):
            data = [_okx_bill("ok", "1.0", "0.0", _ts(2024, 3, 15, 10))]
            return {"data": data if params.get("instType") == "SWAP" else []}

        exchange.private_get_account_bills = AsyncMock(side_effect=_page)
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=10)).timestamp() * 1000)

        await fetch_daily_pnl(exchange, since_ms)

        assert "daily_pnl_malformed_okx" not in ex.get_and_clear_last_dq_flags()

    @pytest.mark.asyncio
    async def test_bybit_row_with_unparseable_created_time_or_non_finite_value_stamps_the_flag(
        self,
    ):
        import services.exchange as ex

        since_ms = int((datetime.now(timezone.utc) - timedelta(days=3)).timestamp() * 1000)
        good = _bybit_closed_pnl("BTCUSDT", "1.0", _ts(2024, 3, 15, 10))
        for bad in (
            {**good, "createdTime": "not-a-number"},
            {**good, "cumEntryValue": "nan"},
        ):
            ex.get_and_clear_last_dq_flags()
            exchange = _make_bybit_exchange()
            exchange.private_get_v5_position_closed_pnl = AsyncMock(
                return_value={"result": {"list": [bad, good], "nextPageCursor": ""}}
            )
            await fetch_daily_pnl(exchange, since_ms)
            assert ex.get_and_clear_last_dq_flags().get("daily_pnl_malformed_bybit") is True

    @pytest.mark.asyncio
    async def test_a_caller_that_passes_no_deadline_is_never_truncated_by_the_clock(
        self, monkeypatch
    ):
        """Phase 186 review SFH-4: the read deadline is opt-in, passed only by the per-key derive.
        verify_strategy, the exchange router's fetch-trades and the member reconstruct call
        ``fetch_all_trades`` and never read the DQ flags, so a deadline they did not ask for would
        silently shorten their series. With the clock far past any budget, a default call still
        walks to the end of the venue's history and sets no flag."""
        import services.exchange as ex

        ex.get_and_clear_last_dq_flags()
        exchange = _make_okx_exchange()
        served = {"n": 0}

        async def _two_pages(params):
            if params.get("instType") != "SWAP":
                return {"data": []}
            served["n"] += 1
            if served["n"] == 1:
                return {
                    "data": [
                        # Phase 232: inside the window the walk asked for (it refuses a bill outside it).
                        _okx_bill(f"p{i}", "1.0", "0.0", int(params["begin"]) + 1_000) for i in range(100)
                    ]
                }
            return {"data": [_okx_bill("tail", "1.0", "0.0", int(params["begin"]) + 1_000)]}

        exchange.private_get_account_bills = AsyncMock(side_effect=_two_pages)
        monkeypatch.setattr(ex, "_monotonic", lambda: 0.0 if served["n"] < 1 else 1e12)
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=10)).timestamp() * 1000)

        await ex.fetch_all_trades(exchange, since_ms=since_ms)

        # Phase 232: a 10-day since_ms is two windows. The first reads its two pages (a full one,
        # then the short tail), the second its short tail page: no deadline was asked for, so
        # every page of every window is requested.
        assert served["n"] == 3, "the second page must be requested: no deadline was asked for"
        assert "daily_pnl_truncated_okx" not in ex.get_and_clear_last_dq_flags()

    @pytest.mark.asyncio
    async def test_bybit_sends_the_documented_page_size(self):
        """D-10: Bybit documents a maximum page size of 100; the request sent 200."""
        import services.exchange as ex

        ex.get_and_clear_last_dq_flags()
        exchange = _make_bybit_exchange()
        counter: dict = {"n": 0}
        exchange.private_get_v5_position_closed_pnl = AsyncMock(
            side_effect=self._endless_bybit_pages(counter)
        )
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=3)).timestamp() * 1000)

        await fetch_daily_pnl(exchange, since_ms)

        assert counter["limits"], "the stub must have been called"
        assert set(counter["limits"]) == {ex.BYBIT_CLOSED_PNL_LIMIT}
        assert ex.BYBIT_CLOSED_PNL_LIMIT == 100


# ===================================================================
# General / Cross-Exchange Tests
# ===================================================================

class TestEmptyExchangeResponse:
    """All exchanges handle empty responses gracefully."""

    @pytest.mark.asyncio
    async def test_okx_empty_bills(self):
        exchange = _make_okx_exchange()
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=5)).timestamp() * 1000)
        result = await fetch_daily_pnl(exchange, since_ms)
        assert result == []

    @pytest.mark.asyncio
    @pytest.mark.usefixtures("_pinned_binance_clock")
    async def test_binance_empty_income(self):
        exchange = _make_binance_exchange()
        get_and_clear_last_dq_flags()
        result = await fetch_daily_pnl(exchange)
        assert result == []
        assert "daily_pnl_binance_income_fallback" not in get_and_clear_last_dq_flags()

    @pytest.mark.asyncio
    async def test_bybit_empty_closed_pnl(self):
        exchange = _make_bybit_exchange()
        result = await fetch_daily_pnl(exchange)
        assert result == []


class TestExchangeErrorHandling:
    """Exchange API errors (timeouts, rate limits) are handled gracefully."""

    @pytest.mark.asyncio
    async def test_okx_api_timeout(self):
        """OKX timeout on bills fetch should not crash -- returns whatever was collected."""
        exchange = _make_okx_exchange()
        exchange.private_get_account_bills = AsyncMock(
            side_effect=ccxt.RequestTimeout("OKX request timed out")
        )
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=5)).timestamp() * 1000)
        result = await fetch_daily_pnl(exchange, since_ms)
        # Should return empty (graceful degradation), not raise
        assert isinstance(result, list)

    @pytest.mark.asyncio
    async def test_okx_rate_limit(self):
        """OKX rate limit error is caught and handled gracefully."""
        exchange = _make_okx_exchange()
        exchange.private_get_account_bills = AsyncMock(
            side_effect=ccxt.RateLimitExceeded("Rate limit exceeded")
        )
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=5)).timestamp() * 1000)
        result = await fetch_daily_pnl(exchange, since_ms)
        assert isinstance(result, list)

    @pytest.mark.asyncio
    @pytest.mark.usefixtures("_pinned_binance_clock")
    async def test_binance_api_timeout(self):
        """A Binance timeout is transient: it ends the read as ``daily_pnl_fetch_error`` and never
        takes the spot fallback (WR-02), so the read is empty."""
        exchange = _make_binance_exchange()
        exchange.fapiprivate_get_income = AsyncMock(
            side_effect=ccxt.RequestTimeout("Binance timeout")
        )
        exchange.fetch_my_trades = AsyncMock(
            side_effect=ccxt.RequestTimeout("Binance timeout on spot")
        )
        result = await fetch_daily_pnl(exchange)
        assert result == []

    @pytest.mark.asyncio
    @pytest.mark.usefixtures("_pinned_binance_clock")
    @pytest.mark.parametrize("error_class", [ccxt.RateLimitExceeded, ccxt.DDoSProtection])
    async def test_binance_rate_limit_is_not_swallowed_into_the_spot_fallback(self, error_class):
        """CONTEXT settled [Rate limits]: a 429 mid-walk must be a transient rate-limit verdict,
        not the permanent income-fallback refusal. The walk multiplies the request count, so the
        old contract (a rate limit takes the BTC/USDT spot fallback and stamps
        ``daily_pnl_binance_income_fallback``) would refuse a key for being throttled."""
        exchange = _make_binance_exchange()
        exchange.fapiprivate_get_income = AsyncMock(side_effect=error_class("Rate limit"))
        exchange.fetch_my_trades = AsyncMock(return_value=[])
        get_and_clear_last_dq_flags()

        result = await fetch_daily_pnl(exchange)

        flags = get_and_clear_last_dq_flags()
        assert result == []
        exchange.fetch_my_trades.assert_not_awaited()
        assert flags.get("daily_pnl_fetch_error") is True
        assert flags.get("daily_pnl_fetch_error_class") == error_class.__name__
        assert "daily_pnl_binance_income_fallback" not in flags
        assert daily_pnl_read_verdict(flags).rate_limited is True

    @pytest.mark.asyncio
    async def test_bybit_api_timeout(self):
        """PR #181 take-2 silent-failure-hunter F12: rewritten contract.

        Pre-sweep: the Bybit branch wrapped the RPC + ISO-conversion loop
        in `except: pass`, silently swallowing every failure (including
        timeouts). The original docstring 'Bybit timeout is silently
        caught (the except pass block)' encoded that swallow contract
        and any new developer reading this test would assume the silent
        behavior was intentional.

        Post-sweep (audit-2026-05-07 silent-failure sweep): the Bybit
        branch now logs a WARNING via the inner-branch handler at
        exchange.py:614-617 ('Bybit closed_pnl fetch / ISO-conversion
        failed'). The outer fetch_daily_pnl wrapper does NOT escalate
        to ERROR for this branch (the inner handler catches it). The
        observable result is unchanged (empty list), but the WARNING
        is the load-bearing operator signal — a future /simplify pass
        that drops the WARNING would re-introduce the silent failure
        mode the sweep removed. The dedicated WARNING-pin test lives
        in test_exchange.py::TestFetchDailyPnlBybitFailLoud.
        """
        exchange = _make_bybit_exchange()
        exchange.private_get_v5_position_closed_pnl = AsyncMock(
            side_effect=ccxt.RequestTimeout("Bybit timeout")
        )
        result = await fetch_daily_pnl(exchange)
        assert result == []

    @pytest.mark.asyncio
    async def test_okx_archive_failure_rejects_entire_fetch(self):
        """NEW-C13-04: OKX archive failure must re-raise rather than silently
        treating the partial (recent-only) bills series as canonical daily PnL.

        Pre-fix behaviour (origin/main): archive exception → warn+break →
        return partial data.  That made the caller believe the PnL series was
        complete, feeding a truncated (and wrong) Sharpe / equity curve.

        Post-fix behaviour: archive exception → re-raise → outer handler in
        fetch_daily_pnl catches it → stamps daily_pnl_fetch_error DQ flag →
        returns [] so the worker can distinguish "no PnL data yet" from "PnL
        data fetch failed and must be retried".

        The test intentionally does NOT assert the recent-bills data is
        preserved: the fail-loud contract requires the entire result to be
        rejected when any page of the fetch fails, because the caller cannot
        know which inst_type page failed or how much history is missing.
        """
        from services.exchange import get_and_clear_last_dq_flags

        # Drain any flags from a previous test.
        get_and_clear_last_dq_flags()

        exchange = _make_okx_exchange()
        ts = _ts(2024, 2, 1, 10)

        async def mock_recent(params):
            if params.get("instType") == "SWAP":
                return {"data": [_okx_bill("1", "75.0", "-3.0", ts)]}
            return {"data": []}

        exchange.private_get_account_bills = AsyncMock(side_effect=mock_recent)
        exchange.private_get_account_bills_archive = AsyncMock(
            side_effect=ccxt.RequestTimeout("Archive timed out")
        )

        # since_ms old enough that archive would be attempted
        since_ms = int((datetime.now(timezone.utc) - timedelta(days=120)).timestamp() * 1000)
        result = await fetch_daily_pnl(exchange, since_ms)

        # NEW-C13-04: entire result must be rejected — partial series must
        # not be returned as if it were complete history.
        assert result == [], (
            "Archive failure must cause fetch_daily_pnl to return [] (fail-loud). "
            f"Got {result!r} — pre-C13-04 warn+break behaviour regressed."
        )

        # NEW-C13-07: outer handler must stamp daily_pnl_fetch_error so the
        # worker can distinguish a crash from a strategy that genuinely has
        # no trades yet.
        flags = get_and_clear_last_dq_flags()
        assert flags.get("daily_pnl_fetch_error") is True, (
            "daily_pnl_fetch_error DQ flag must be set on archive failure. "
            f"Got flags={flags!r}"
        )
