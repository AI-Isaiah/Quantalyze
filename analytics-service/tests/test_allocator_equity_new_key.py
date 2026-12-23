"""293 (D1, second half): a new funded account does not hide the book its owner already has.

It has no two days of returns yet, so it cannot be in the curve. It is left out by name until it
has them. A key whose return series merely went missing still blocks the book: its capital would
be missing from the total with nobody told.
"""
from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

import pandas as pd
import pytest

from tests.test_derive_allocator_equity_job import (
    DERIVED_TABLE,
    _FakeSupabase,
    _build_ctx,
    _extract_payload,
    _is_equity_curve_upsert,
    _patches,
    _persisted_ki_payload,
    _seed_null_anchor_sibling,
)


async def _book_beside(key_b: dict[str, Any]) -> dict[str, Any]:
    """key-A holds 100,000 with three return days; key-B has no return row and ``key_b`` stored."""
    from services.job_worker import run_derive_allocator_equity_job

    seed = _seed_null_anchor_sibling("dust")
    row = next(r for r in seed[DERIVED_TABLE] if r["kind"] == "key_inputs:key-B")
    row["payload"] = {"flows": [], "anchor_usd": 50_000.0, "venue": "binance", **key_b}
    fake = _FakeSupabase(seed)
    with patch("services.job_worker.get_supabase", return_value=fake):
        await run_derive_allocator_equity_job(
            {"id": "j-new", "kind": "derive_allocator_equity", "allocator_id": "alloc-nullsib"}
        )
    (upsert,) = [u for u in fake.upserts if _is_equity_curve_upsert(u[1])]
    return _extract_payload(upsert[1])


@pytest.mark.asyncio
async def test_a_new_funded_account_is_named_and_the_book_stays() -> None:
    payload = await _book_beside({"returns_too_short": True})

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(100_000.0)
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["key-A"]
    assert payload["key_omissions"] == [{"api_key_id": "key-B", "reason": "too_short"}]


@pytest.mark.asyncio
async def test_a_funded_account_whose_series_went_missing_still_blocks_the_book() -> None:
    payload = await _book_beside({})

    assert payload["is_trustworthy"] is False
    assert "dropped_key" in payload["degrade_reasons"]


@pytest.mark.asyncio
@pytest.mark.parametrize("days", [0, 1, 2])
async def test_the_writer_says_when_it_stores_no_series(days: int) -> None:
    from services.job_worker import run_derive_broker_dailies_job

    returns = pd.Series(
        [0.01, -0.01][:days],
        index=pd.to_datetime(["2026-03-01", "2026-03-02"][:days]),
        dtype="float64",
    )
    ctx, capture = _build_ctx(
        key_row={"id": "key-eq", "exchange": "binance", "user_id": "alloc-owner"}, strategy_row=None
    )
    patches = _patches(ctx, key_mode=True, returns=returns)
    with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patch(
        "services.exchange.fetch_account_equity_and_upnl_usd",
        new=AsyncMock(return_value=(50_000.0, False, 0.0, False)),
    ):
        await run_derive_broker_dailies_job(
            {"id": "j-key", "kind": "derive_broker_dailies", "api_key_id": "key-eq"}
        )
    payload = _persisted_ki_payload(capture)
    assert payload["anchor_usd"] == 50_000.0
    assert payload.get("returns_too_short") is (True if days < 2 else None)
