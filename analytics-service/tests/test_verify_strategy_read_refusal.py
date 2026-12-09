"""Phase 274 review SF-M1: `verify_strategy` drains the realized read's DQ flags.

A Binance non-USD refusal (`[]`), a ceiling prefix or the spot fallback used to read as a complete
read: the route answered "Insufficient trade history" (false) or scored metrics from spot fills. It
now answers a CALLER'S EXCHANGE verdict (424, the router's flat `VenueTransientHTTPException`; code
= the closed refusal token, detail `Failed to fetch trades from exchange: <token>`), so the user is never told their history is short when the read was.

RED before the fix: the flags were never read. NEUTER: drop the `daily_pnl_read_verdict` check in
`verify_strategy` and every refusal case goes RED, the clean-read control stays GREEN.
"""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from fastapi import HTTPException

from services.error_contract import VenueTransientHTTPException

TRADES: list[dict[str, Any]] = [{"id": 1}, {"id": 2}]


def _verify(trades: list[dict[str, Any]], flags: dict[str, Any]) -> Any:
    import services.exchange as ex
    from models.schemas import VerifyStrategyRequest
    from routers import portfolio as portfolio_mod
    from starlette.requests import Request as StarletteRequest

    reset = getattr(portfolio_mod.limiter, "reset", None)
    if callable(reset):
        reset()

    class _Venue:
        async def close(self) -> None:
            return None

    async def _ok(_exchange: object) -> dict:
        return {"error": None}

    async def _fetch_all(_exchange: object) -> list[dict[str, Any]]:
        for key, value in flags.items():
            ex._record_dq_flag(key, value)
        return list(trades)

    async def _balance(_exchange: object) -> float:
        return 1000.0

    async def _close(_exchange: object) -> None:
        return None

    req = VerifyStrategyRequest(
        email="sfm1@example.com", exchange="binance", api_key="k" * 24, api_secret="s" * 24,
    )
    request = StarletteRequest({
        "type": "http", "method": "POST", "path": "/api/verify-strategy",
        "headers": [], "client": ("127.0.0.1", 12345), "query_string": b"",
    })
    ex.get_and_clear_last_dq_flags()
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(portfolio_mod, "_check_verify_strategy_email_rate", lambda _e: True)
        mp.setattr(portfolio_mod, "create_exchange", lambda *a, **kw: _Venue())
        mp.setattr(portfolio_mod, "validate_key_permissions", _ok)
        mp.setattr(portfolio_mod, "aclose_exchange", _close)
        mp.setattr(portfolio_mod, "fetch_all_trades", _fetch_all)
        mp.setattr(portfolio_mod, "fetch_usdt_balance", _balance)
        mp.setattr(portfolio_mod, "get_supabase", lambda: object())
        return asyncio.run(portfolio_mod.verify_strategy(request, req))


@pytest.mark.parametrize(
    "flag",
    [
        "daily_pnl_non_usd_binance",
        "daily_pnl_truncated_binance",
        "daily_pnl_binance_income_fallback",
        "daily_pnl_fetch_error",
    ],
)
def test_a_refused_read_is_named_not_reported_as_short_history(flag: str) -> None:
    with pytest.raises(HTTPException) as exc_info:
        _verify([], {flag: True})

    exc = exc_info.value
    assert exc.status_code == 424
    assert isinstance(exc, VenueTransientHTTPException)
    assert exc.detail == f"Failed to fetch trades from exchange: {flag}"
    assert exc.code == flag
    assert exc.recoverable == (flag == "daily_pnl_fetch_error")


def test_a_refused_read_with_trades_is_not_scored() -> None:
    """The spot fallback returns fills; they must not be scored as the account's history."""
    with pytest.raises(HTTPException) as exc_info:
        _verify(TRADES, {"daily_pnl_binance_income_fallback": True})

    assert exc_info.value.status_code == 424


def test_a_clean_empty_read_is_still_insufficient_history() -> None:
    with pytest.raises(HTTPException) as exc_info:
        _verify([], {})

    assert exc_info.value.status_code == 400
    assert exc_info.value.detail == "Insufficient trade history"
