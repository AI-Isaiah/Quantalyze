"""293 (D1, second half): a new funded account does not hide the book its owner already has.

It has no two days of returns yet, so it cannot be in the curve. It is left out by name until it
has them. A key whose return series merely went missing still blocks the book: its capital would
be missing from the total with nobody told.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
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


async def _book_beside(
    key_b: dict[str, Any], old_key: dict[str, Any] | None = None, days_old: float = 0
) -> dict[str, Any]:
    """key-A holds 100,000 with three return days; key-B has no return row and ``key_b`` stored,
    ``days_old`` days ago. ``old_key``: a key-X with the same three return days that read key-B's
    account before it."""
    from services.job_worker import run_derive_allocator_equity_job

    seed = _seed_null_anchor_sibling("dust")
    row = next(r for r in seed[DERIVED_TABLE] if r["kind"] == "key_inputs:key-B")
    row["payload"] = {
        "flows": [], "anchor_usd": 50_000.0, "venue": "binance", **key_b,
        "anchor_asof": (datetime.now(timezone.utc) - timedelta(days=days_old)).isoformat(),
    }
    for key in seed["api_keys"]:
        key.update(exchange="binance", venue_account_id=f"acct-{key['id']}")
    if old_key is not None:
        seed["api_keys"].append({**seed["api_keys"][1], "id": "key-X", **old_key})
        if old_key.get("is_active", True) and "venue_account_id" not in old_key:
            # Two live keys never carry one account id: the second is marked against the first.
            seed["api_keys"][1].update(
                venue_account_id=None,
                account_share_kind="duplicate",
                account_shared_with_api_key_id="key-X",
            )
        seed["csv_daily_returns"] += [
            {**r, "api_key_id": "key-X"} for r in seed["csv_daily_returns"]
        ]
        seed[DERIVED_TABLE].append(
            {
                **row,
                "kind": "key_inputs:key-X",
                "payload": {"flows": [], "anchor_usd": 50_000.0, "venue": "binance"},
            }
        )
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


OLD_KEYS = {
    "disconnected": {
        "is_active": False,
        "sync_status": "disconnected",
        "disconnected_at": "2026-03-03T12:00:00Z",
    },
    "failing": {"sync_status": "error"},
}


@pytest.mark.asyncio
@pytest.mark.parametrize("old", OLD_KEYS)
async def test_a_new_key_on_an_account_with_history_still_blocks_the_book(old: str) -> None:
    """key-X read key-B's account before key-B did. While key-B has no returns, key-X's history is
    left out as well, so the whole account would be gone from every day."""
    payload = await _book_beside({"returns_too_short": True}, OLD_KEYS[old])

    assert payload["is_trustworthy"] is False
    assert "dropped_key" in payload["degrade_reasons"]


@pytest.mark.asyncio
@pytest.mark.parametrize("old", OLD_KEYS)
async def test_an_old_key_of_another_account_does_not_block_the_new_one(old: str) -> None:
    payload = await _book_beside(
        {"returns_too_short": True}, {**OLD_KEYS[old], "venue_account_id": "acct-other"}
    )

    assert {"api_key_id": "key-B", "reason": "too_short"} in payload["key_omissions"]
    assert "dropped_key" not in payload["degrade_reasons"]


@pytest.mark.asyncio
async def test_a_mark_that_no_night_renewed_blocks_the_book_again() -> None:
    payload = await _book_beside({"returns_too_short": True}, days_old=3)

    assert payload["is_trustworthy"] is False


def _days(count: int) -> pd.Series:
    return pd.Series(
        [0.01, -0.01][:count],
        index=pd.to_datetime(["2026-03-01", "2026-03-02"][:count]),
        dtype="float64",
    )


async def _written(returns: pd.Series, malformed: bool = False) -> dict[str, Any]:
    """The ``key_inputs`` payload the writer stores for a Binance key holding 50,000."""
    from services.job_worker import run_derive_broker_dailies_job

    ctx, capture = _build_ctx(
        key_row={"id": "key-eq", "exchange": "binance", "user_id": "alloc-owner"}, strategy_row=None
    )
    patches = _patches(ctx, key_mode=True, returns=returns)
    flags = {"daily_pnl_malformed_binance": True} if malformed else {}
    with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patch(
        "services.exchange.fetch_account_equity_and_upnl_usd",
        new=AsyncMock(return_value=(50_000.0, False, 0.0, False)),
    ), patch("services.job_worker.get_and_clear_last_dq_flags", return_value=flags):
        await run_derive_broker_dailies_job(
            {"id": "j-key", "kind": "derive_broker_dailies", "api_key_id": "key-eq"}
        )
    return _persisted_ki_payload(capture)


@pytest.mark.asyncio
@pytest.mark.parametrize("days", [0, 1, 2])
async def test_the_writer_says_when_it_stores_no_series(days: int) -> None:
    payload = await _written(_days(days))

    assert payload["anchor_usd"] == 50_000.0
    assert payload.get("returns_too_short") is (True if days < 2 else None)


@pytest.mark.asyncio
async def test_an_old_account_whose_days_were_refused_is_not_called_new() -> None:
    """300 days, none usable (a guard refused each): no series is stored, but the account is not
    new, so there is no mark and the book stays withheld."""
    refused = pd.Series(float("nan"), index=pd.date_range("2025-05-01", periods=300))

    assert "returns_too_short" not in await _written(refused)


@pytest.mark.asyncio
async def test_an_account_whose_rows_could_not_be_read_is_not_called_new() -> None:
    payload = await _written(_days(1), malformed=True)

    assert payload["daily_pnl_malformed"] == ["daily_pnl_malformed_binance"]
    assert "returns_too_short" not in payload
