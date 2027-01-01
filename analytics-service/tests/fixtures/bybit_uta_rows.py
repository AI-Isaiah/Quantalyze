"""Coherent Bybit v5 UTA wallet-balance coin rows, in Bybit's own string shape (Phase 301 UTAMARK).

Source: https://bybit-exchange.github.io/docs/v5/account/wallet-balance. A coin's ``equity`` is
"walletBalance - spotBorrow + unrealisedPnl + Asset Option Value"; ``usdValue`` was measured by the
Phase 301 probe (``301-PROBE-RESULT.md``) as that coin's equity in USD, so the rows' ``usdValue``
sum equals ``totalEquity`` while the account-level ``totalWalletBalance`` is collateral-weighted.

``uta_coin`` builds one such row from a wallet quantity, an open profit, an option value and a USD
price. The account totals are NEVER computed here: each test types ``totalEquity``,
``totalWalletBalance``, ``totalMarginBalance`` and ``totalPerpUPL`` itself through ``uta_item``, so
every expected number stays an independent literal beside its arithmetic. Every figure a test
passes in is invented.
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any


def uta_coin(
    code: str,
    wallet: str,
    *,
    upl: str = "0",
    option: str = "0",
    price: str = "1",
    borrow: str = "0",
    spot_borrow: str = "0",
) -> dict[str, Any]:
    """One coin row: ``equity`` = wallet - spot_borrow + upl + option, ``usdValue`` = equity x price."""
    equity = Decimal(wallet) - Decimal(spot_borrow) + Decimal(upl) + Decimal(option)
    return {
        "coin": code,
        "walletBalance": wallet,
        "unrealisedPnl": upl,
        "equity": str(equity),
        "usdValue": str(equity * Decimal(price)),
        "borrowAmount": borrow,
        "spotBorrow": spot_borrow,
        "collateralSwitch": True,
        "marginCollateral": True,
    }


def uta_item(coins: list[dict[str, Any]], **totals: str) -> dict[str, Any]:
    """A wallet-balance list entry: the coin rows and the account totals the test types."""
    return {**totals, "coin": coins}
