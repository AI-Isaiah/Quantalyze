"""The MT5 weekend rule: which clock an account's risk figures ride (founder, 2026-12-30).

An MT5 account can trade markets that close at the weekend (FX, metals, indices) or
markets that do not (crypto CFDs), while its daily series has a row for every calendar
day. Founder: weekend movements realised at the weekend "should count during weekend"; an
FX gap at the Monday opening counts for Monday. With the house rule (365 if any leg is
crypto):

* ``"open"``: the account traded a market that is open at weekends. Every row is its own
  day and risk annualizes with 365. One such trade anywhere in the history decides it.
* ``"closed"``: it traded only markets closed at weekends. Weekend rows are not trading
  days: their returns are compounded into the next weekday row (``fold_weekends``) and risk
  annualizes with 252.
* ``"unknown"``: a traded symbol is not recognised. Rows as they are, 365.
* no marker: the figure stays what it was before this rule.

Only the marker is stored, never a symbol: ``data_quality_flags.weekend_market`` of a
strategy (every reader uses this one, and a failed run keeps it), the ``conventions`` echo
beside the clock it set, and ``weekend_market`` of a key's ``key_inputs``. RISK figures only:
returns, CAGR and drawdown never read it. TypeScript twin: ``src/lib/weekend-market.ts``;
both run ``tests/fixtures/weekend_market_cases.json``.
"""
from __future__ import annotations

import re
from collections.abc import Collection, Iterable, Mapping
from datetime import datetime, timedelta, timezone
from typing import Any, Final, Literal

import numpy as np
import pandas as pd

from services.figure_conventions import PERIODS_PER_YEAR_CRYPTO, PERIODS_PER_YEAR_TRADITIONAL
from services.mt5_deals import deal_utc_instant_ms
from services.mt5_server_clock import Mt5ServerClock
from services.native_to_usd import parse_native_unit

WeekendMarket = Literal["open", "closed", "unknown"]
WEEKEND_MARKET_KEY: Final = "weekend_market"

# FX closes Friday 21:00/22:00 UTC and reopens Sunday 21:00/22:00 UTC. A fill between
# these bounds can only be on a market that is open at weekends.
_SUNDAY_CLOSED_UNTIL_HOUR: Final = 20

_FIAT = (
    "USD|EUR|GBP|JPY|CHF|AUD|NZD|CAD|SEK|NOK|DKK|PLN|HUF|CZK|TRY|ZAR|MXN|SGD|HKD|CNH|CNY"
    "|THB|ILS|RON|BRL|INR|KRW"
)
_COINS = (
    "BTC|XBT|ETH|LTC|XRP|BCH|SOL|ADA|DOGE|DOT|BNB|TRX|AVAX|LINK|XLM|XMR|EOS|DASH|ETC|UNI"
    "|MATIC|POL|ATOM|NEAR|AAVE|SUI|TON|SHIB|PEPE|FIL|ALGO|XTZ|ZEC|NEO|HYPE"
)
_CRYPTO_RE = re.compile(
    rf"^(?:(?:{_COINS})(?:{_FIAT}|USDT|USDC|BTC|ETH)|(?:{_COINS})$|BITCOIN|ETHEREUM)"
)
# Case matters: EURUSDC is a stablecoin cross, EURUSDc is EUR/USD on a broker's cent account.
_STABLECOIN_RE = re.compile(rf"^(?:(?:{_FIAT}|XAU|XAG)(?:USDT|USDC)|(?:USDT|USDC)(?:{_FIAT}))")
_CLOSED_RE = re.compile(
    rf"^(?:(?:{_FIAT})(?:{_FIAT})|(?:XAU|XAG|XPT|XPD|XCU)(?:{_FIAT})|GOLD|SILVER"
    r"|US30|US100|US500|US2000|USTEC|NAS100|SPX500|SP500|DJ30|WS30|GER30|GER40|DE30|DE40"
    r"|DAX30|DAX40|UK100|FTSE100|FRA40|EU50|EUSTX50|STOXX50|ESP35|ES35|JP225|JPN225|AUS200"
    r"|HK50|CN50|CHINA50|ITA40|SWI20)"
)


def _symbol_kind(symbol: object) -> WeekendMarket:
    if not isinstance(symbol, str):
        return "unknown"
    name = re.sub(r"^[^A-Z0-9]+", "", symbol.upper())
    if _CRYPTO_RE.match(name) or _STABLECOIN_RE.match(re.sub(r"^[^A-Za-z0-9]+", "", symbol)):
        return "open"
    return "closed" if _CLOSED_RE.match(name) else "unknown"


def _in_weekend_close(instant_ms: int) -> bool:
    at = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=instant_ms)
    return at.weekday() == 5 or (at.weekday() == 6 and at.hour < _SUNDAY_CLOSED_UNTIL_HOUR)


def classify_weekend_market(
    deals: Iterable[Mapping[str, Any]], clock: int | Mt5ServerClock
) -> WeekendMarket | None:
    """The marker for a FULL deal history; ``None`` when it holds no buy or sell."""
    kinds: set[WeekendMarket] = set()
    for deal in deals:
        if deal.get("type") not in (0, 1):  # DEAL_TYPE_BUY / DEAL_TYPE_SELL
            continue
        kind = _symbol_kind(deal.get("symbol"))
        if kind != "open":
            instant = deal_utc_instant_ms(deal, clock)
            if instant is not None and _in_weekend_close(instant):
                kind = "open"
        kinds.add(kind)
    if not kinds:
        return None
    if "open" in kinds:
        return "open"
    return "unknown" if "unknown" in kinds else "closed"


def parse_weekend_market(raw: object) -> WeekendMarket | None:
    """A stored marker, or ``None`` for an absent or unrecognised value."""
    if raw == "open":
        return "open"
    if raw == "closed":
        return "closed"
    return "unknown" if raw == "unknown" else None


def blend_weekend_market(
    analytics_rows: Iterable[Mapping[str, Any]], strategy_ids: Collection[str]
) -> WeekendMarket | None:
    """The marker of a blend of ``strategy_ids``, from their ``strategy_analytics`` rows.

    One leg on a market open at weekends (or unknown) puts the blend on 365, as one crypto leg
    does; otherwise one "closed" leg folds its weekends. A marked leg in a coin (``native_unit``)
    is blended as its USD series, which moves with the coin every day, so it reads as open.
    """
    markers: set[WeekendMarket] = set()
    for row in analytics_rows:
        flags = row.get("data_quality_flags")
        if row.get("strategy_id") not in strategy_ids or not isinstance(flags, Mapping):
            continue
        marker = parse_weekend_market(flags.get(WEEKEND_MARKET_KEY))
        if marker is not None:
            markers.add("open" if parse_native_unit(flags.get("native_unit")) else marker)
    if not markers:
        return None
    return "closed" if markers == {"closed"} else "open"


def risk_clock(asset_periods: int, marker: WeekendMarket | None) -> tuple[int, bool]:
    """``(periods_per_year, fold_weekends)`` for a record on ``asset_periods``."""
    if asset_periods != PERIODS_PER_YEAR_TRADITIONAL or marker is None:
        return asset_periods, False
    if marker == "closed":
        return asset_periods, True
    return PERIODS_PER_YEAR_CRYPTO, False


def fold_weekends(returns: pd.Series) -> pd.Series:
    """Compound every weekend return into the next weekday row; the result is weekday-only.

    A weekend after the last weekday row waits for that row and is left out. A NaN day is a
    day with no return: a NaN weekend day is skipped, a NaN weekday stays NaN and the weekend
    before it joins the next weekday that has a return. A weekday with no weekend before it
    keeps its value bit for bit. ``returns`` must be sorted by date.
    """
    weekend = np.asarray(returns.index.dayofweek >= 5)
    values = returns.to_numpy(dtype="float64")
    out: list[float] = []
    growth: float | None = None
    for value, is_weekend in zip(values.tolist(), weekend.tolist(), strict=True):
        if is_weekend:
            if value == value:
                growth = (1.0 if growth is None else growth) * (1.0 + value)
            continue
        if growth is None or value != value:
            out.append(value)
            continue
        out.append(growth * (1.0 + value) - 1.0)
        growth = None
    return pd.Series(out, index=returns.index[~weekend], name=returns.name, dtype="float64")
