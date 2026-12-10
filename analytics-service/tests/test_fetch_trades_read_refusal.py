"""Phase 274 review SF-M1: `POST /fetch-trades` drains the realized read's DQ flags.

A Binance non-USD refusal (`[]`), a ceiling/deadline prefix or the spot fallback used to read as a
complete read: the route advanced `last_sync_at` and answered 200 with 0 trades. It now answers the
CALLER'S EXCHANGE verdict (424, the router's flat `VenueTransientHTTPException`; code = the closed
refusal token, detail `Failed to fetch trades from exchange: <token>`), stores nothing and leaves the sync cursor where it was.

RED before the fix: the flags were never read. NEUTER: drop the `daily_pnl_read_verdict` check in
`fetch_trades` and every refusal case goes RED, the clean-read control stays GREEN.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from services.error_contract import VenueTransientHTTPException
from tests.test_exchange_router_c0202 import stubbed_exchange_router  # noqa: F401
from tests.test_fetch_trades_resume_seed import (
    DEFAULT_TRADES,
    STRATEGY_ID,
    _make_supabase,
)


async def _run(router: Any, monkeypatch: pytest.MonkeyPatch, supabase: MagicMock, flags: dict[str, Any]) -> None:
    import services.exchange as ex

    async def _fetch_all(*_a: Any, **_k: Any) -> list[dict[str, Any]]:
        for key, value in flags.items():
            ex._record_dq_flag(key, value)
        return []

    monkeypatch.setattr(router, "get_supabase", lambda: supabase)
    monkeypatch.setattr(router, "get_kek", lambda: b"\x00" * 32)
    monkeypatch.setattr(router, "decrypt_credentials", lambda *_a, **_k: ("k", "s", "p"))
    monkeypatch.setattr(router, "create_exchange", lambda *_a, **_k: MagicMock())
    monkeypatch.setattr(router, "fetch_all_trades", _fetch_all)
    monkeypatch.setattr(router, "fetch_usdt_balance", AsyncMock(return_value=123.45))
    monkeypatch.setattr(router, "aclose_exchange", AsyncMock())
    ex.get_and_clear_last_dq_flags()
    req = MagicMock()
    req.strategy_id = STRATEGY_ID
    await router.fetch_trades(MagicMock(), req)


@pytest.mark.parametrize(
    "flag",
    [
        "daily_pnl_non_usd_binance",
        "daily_pnl_truncated_binance",
        "daily_pnl_binance_income_fallback",
        "daily_pnl_fetch_error",
    ],
)
async def test_a_refused_or_incomplete_read_is_not_a_successful_sync(
    stubbed_exchange_router, monkeypatch, flag: str  # noqa: F811
) -> None:
    supabase, rec = _make_supabase(trades_rows=DEFAULT_TRADES)

    with pytest.raises(HTTPException) as exc_info:
        await _run(stubbed_exchange_router, monkeypatch, supabase, {flag: True})

    exc = exc_info.value
    assert exc.status_code == 424
    assert exc.detail == f"Failed to fetch trades from exchange: {flag}"
    assert isinstance(exc, VenueTransientHTTPException)
    assert exc.code == flag
    # Only a failed venue read is worth retrying; a refusal or a ceiling prefix repeats identically.
    assert exc.recoverable == (flag == "daily_pnl_fetch_error")
    assert rec.api_keys_updates == [], "the sync cursor must not advance on a refused read"


async def test_a_clean_read_still_advances_the_sync_cursor(
    stubbed_exchange_router, monkeypatch  # noqa: F811
) -> None:
    supabase, rec = _make_supabase(trades_rows=DEFAULT_TRADES)

    await _run(stubbed_exchange_router, monkeypatch, supabase, {})

    assert len(rec.api_keys_updates) == 1
    assert "last_sync_at" in rec.api_keys_updates[0]
