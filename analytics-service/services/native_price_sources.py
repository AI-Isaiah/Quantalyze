"""The per-unit price-source registry: a native unit's own daily USD price series.

Phase 291 FXCONVERT (FX-02). One converter (``services.native_to_usd``) prices any
native unit from that unit's own daily USD price series, ``UnitPrices``. This
module is the registry that says which unit has which source and loads it:

* ``BTC``: the stored BTC closes (``services.benchmark.read_btc_closes``).
* ``EUR``: the stored ECB fixings (``services.fx_rates.read_eur_rates``), USD per
  1 EUR.

CONTEXT "Conversion architecture": the carry (a fixing standing in for a weekend,
a holiday, at most ``FX_MAX_CARRY_DAYS`` old) lives ONLY in
``fx_rates.read_eur_rates``. This module keeps the days whose value is an
``FxRate`` and drops every ``None`` (``FX_RATE_MISSING``): a missing day stays
absent here, so no converter ever carries a price forward. A failed read raises
(``FxFixingsReadError`` / ``BtcClosesReadError``); it is never returned as ``None``
or as an empty series, because a stored "no price" verdict would be permanent.

It is a leaf next to ``native_to_usd.py``, which stays free of I/O: the
``UnitPrices`` carrier is defined there (the MT5 parity engine's import closure
includes ``native_to_usd`` and must reach no database gateway) and re-exported
here, where it is built.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date
from types import MappingProxyType
from typing import Final

import pandas as pd

from .benchmark import BtcClosesReadError, read_btc_closes
from .fx_rates import FxFixingsReadError, read_eur_rates
from .native_to_usd import UnitPrices, _usable_closes


# unit code -> the price-input token a stored row carries.
PRICE_INPUT_BY_UNIT: Final[Mapping[str, str]] = MappingProxyType(
    {"BTC": "btc_close", "EUR": "eur_rate"}
)
PRICE_INPUT_TOKENS: Final[frozenset[str]] = frozenset(PRICE_INPUT_BY_UNIT.values())
PRICED_NATIVE_UNITS: Final[frozenset[str]] = frozenset(PRICE_INPUT_BY_UNIT)

# A failed price read: callers retry on these, they never act on an absence.
PRICE_READ_ERRORS: Final = (BtcClosesReadError, FxFixingsReadError)


def price_input_for(unit: str | None) -> str | None:
    """The price-input token of a unit, or ``None`` for ``None`` or a unit with no
    registered price source."""
    if unit is None:
        return None
    return PRICE_INPUT_BY_UNIT.get(unit)


async def load_unit_prices(unit: str, first_day: date, last_day: date) -> UnitPrices | None:
    """The unit's price series, or ``None`` when the read succeeded and no usable
    price exists.

    BTC reads every stored close once (``first_day`` / ``last_day`` are ignored,
    as ``read_btc_closes`` takes no window). EUR reads ``[first_day, last_day]``;
    a ``first_day`` after ``last_day`` is clamped to ``last_day`` so the one day
    is read. A failed read raises, it does not return ``None``. An unregistered
    code raises ``ValueError`` naming the code (it passed the shape check
    upstream; no amount is ever put in the message).
    """
    if unit == "BTC":
        closes = await read_btc_closes()
        if closes is None:
            return None
        usable = _usable_closes(closes)
        if not usable:
            return None
        days = sorted(usable)
        return UnitPrices(
            unit="BTC",
            series=pd.Series(
                [usable[d] for d in days], index=pd.DatetimeIndex(days), name="BTC", dtype=float
            ),
            stamp_day={d: d.date() for d in days},
        )
    if unit == "EUR":
        first_day = min(first_day, last_day)
        rates = await read_eur_rates(first_day, last_day)
        priced_days: list[date] = []
        values: list[float] = []
        stamps: dict[pd.Timestamp, date] = {}
        for d in sorted(rates):
            fx = rates[d]
            if fx is None:  # FX_RATE_MISSING: the day stays absent, never filled
                continue
            priced_days.append(d)
            values.append(fx.rate)
            stamps[pd.Timestamp(d)] = fx.fixing_date
        if not priced_days:
            return None
        return UnitPrices(
            unit="EUR",
            series=pd.Series(
                values,
                index=pd.DatetimeIndex([pd.Timestamp(d) for d in priced_days]),
                name="EUR",
                dtype=float,
            ),
            stamp_day=stamps,
        )
    raise ValueError(f"no price source registered for unit {unit!r}")


__all__ = [
    "PRICED_NATIVE_UNITS",
    "PRICE_INPUT_BY_UNIT",
    "PRICE_INPUT_TOKENS",
    "PRICE_READ_ERRORS",
    "UnitPrices",
    "load_unit_prices",
    "price_input_for",
]
