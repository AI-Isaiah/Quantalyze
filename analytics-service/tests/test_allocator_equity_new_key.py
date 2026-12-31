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
    _refusal_upserts,
    _seed_null_anchor_sibling,
)


async def _book_beside(
    key_b: dict[str, Any],
    old_key: dict[str, Any] | None = None,
    days_old: float = 0,
    account_known: bool = True,
    counted: bool = False,
    alone: bool = False,
    waiting: bool = False,
) -> dict[str, Any]:
    """key-A holds 100,000 with three return days; key-B has no return row and ``key_b`` stored,
    ``days_old`` days ago. ``old_key``: a key-X with the same three return days that read key-B's
    account before it. ``counted``: key-B has stored return days of its own.
    ``alone``: there is no key-A. ``waiting``: a key-X on another account is new as well."""
    from services.job_worker import run_derive_allocator_equity_job

    seed = _seed_null_anchor_sibling("dust")
    row = next(r for r in seed[DERIVED_TABLE] if r["kind"] == "key_inputs:key-B")
    written = (datetime.now(timezone.utc) - timedelta(days=days_old)).isoformat()
    row["payload"] = {
        "flows": [], "anchor_usd": 50_000.0, "venue": "binance",
        "anchor_asof": written, "not_valued_at": written, **key_b,
    }
    for key in seed["api_keys"]:
        key.update(exchange="binance", venue_account_id=f"acct-{key['id']}")
    if not account_known:
        seed["api_keys"][1].update(venue_account_id=None)
    if counted:
        seed["csv_daily_returns"] += [
            {**r, "api_key_id": "key-B"} for r in seed["csv_daily_returns"]
        ]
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
    if alone:
        seed["csv_daily_returns"] = []
        seed["api_keys"] = [k for k in seed["api_keys"] if k["id"] != "key-A"]
        seed[DERIVED_TABLE] = [r for r in seed[DERIVED_TABLE] if r["kind"] != "key_inputs:key-A"]
    if waiting:
        seed["api_keys"].append({**seed["api_keys"][-1], "id": "key-X", "venue_account_id": "acct-X"})
        too_short = {"flows": [], "anchor_usd": 10_000.0, "venue": "binance", "anchor_asof": written}
        seed[DERIVED_TABLE].append(
            {**row, "kind": "key_inputs:key-X", "payload": {**too_short, "returns_too_short": True}}
        )
    fake = _FakeSupabase(seed)
    with patch("services.job_worker.get_supabase", return_value=fake):
        await run_derive_allocator_equity_job(
            {"id": "j-new", "kind": "derive_allocator_equity", "allocator_id": "alloc-nullsib"}
        )
    # A refusal is stored in the same row as a curve.
    (upsert,) = [u for u in fake.upserts if _is_equity_curve_upsert(u[1])] or _refusal_upserts(fake)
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


async def _written(
    returns: pd.Series,
    malformed: bool = False,
    valued: tuple[float, float, float] | str = (50_000.0, 0.0, 50_000.0),
    counted_coins: tuple[float | None, bool] = (50_000.0, False),
) -> dict[str, Any]:
    """The ``key_inputs`` payload the writer stores for a Binance key holding 50,000. ``valued``:
    the day's valuation of the whole wallet, or the token that refuses it. ``counted_coins``: the
    wallet in the coins we count, and whether that read failed."""
    from services.job_worker import run_derive_broker_dailies_job

    ctx, capture = _build_ctx(
        key_row={"id": "key-eq", "exchange": "binance", "user_id": "alloc-owner"}, strategy_row=None
    )
    patches = _patches(ctx, key_mode=True, returns=returns)
    flags = {"daily_pnl_malformed_binance": True} if malformed else {}
    with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patch(
        "services.exchange.fetch_account_equity_and_upnl_usd",
        new=AsyncMock(return_value=(*counted_coins, 0.0, False)),
    ), patch(
        "services.equity_reconstruction.read_marked_equity_usd", new=AsyncMock(return_value=valued)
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


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("valued", "refusal"),
    [
        # 450,000 in coins the return series does not count.
        ((500_000.0, 0.0, 500_000.0), "wallet_basis_mismatch"),
        ("wallet_unpriced", "wallet_unpriced"),
    ],
)
async def test_an_account_that_cannot_be_valued_is_not_called_new(
    valued: tuple[float, float, float] | str, refusal: str
) -> None:
    """Without a valuation it gets no return day, tonight or any night. Marked as new, it would be
    left out of the AUM for good under a line that says to wait."""
    payload = await _written(_days(0), valued=valued)

    assert payload["nav_mark_refusal"] == refusal
    assert "returns_too_short" not in payload
    assert payload["not_valued"] == refusal


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("counted_coins", "valued", "reason"),
    [
        # The second read of the night, the one that values the whole wallet, failed.
        ((50_000.0, False), "balance_error", "balance_unread"),
        # Only ETH: the balance was read, so waiting or a new key would not help.
        ((None, False), (50_000.0, 0.0, 50_000.0), "wallet_basis_mismatch"),
        ((None, False), (60.0, 0.0, 60.0), "wallet_basis_mismatch"),
        ((None, True), (50_000.0, 0.0, 50_000.0), "balance_unread"),
        # Read, and nothing is there: neither sentence is true, so it keeps blocking.
        ((None, False), (0.0, 0.0, 0.0), None),
    ],
    ids=["valuing_read_failed", "only_eth", "only_a_little_eth", "read_failed", "emptied"],
)
async def test_the_reason_tells_a_failed_read_from_coins_we_do_not_count(
    counted_coins: tuple[float | None, bool],
    valued: tuple[float, float, float] | str,
    reason: str | None,
) -> None:
    payload = await _written(_days(0), valued=valued, counted_coins=counted_coins)

    assert (payload["nav_mark_refusal"], payload.get("not_valued")) == ("balance_error", reason)


@pytest.mark.asyncio
async def test_an_old_account_that_cannot_be_valued_gets_no_new_reason() -> None:
    refused = pd.Series(float("nan"), index=pd.date_range("2025-05-01", periods=300))

    assert "not_valued" not in await _written(refused, valued="wallet_unpriced")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("reason", "anchor"), [("wallet_basis_mismatch", 50_000.0), ("balance_unread", None)]
)
async def test_a_new_account_nobody_could_value_is_named_with_its_reason(
    reason: str, anchor: float | None
) -> None:
    payload = await _book_beside(
        {
            "not_valued": reason,
            "anchor_usd": anchor,
            "anchor_null_reason": None if anchor else "balance_error",
        }
    )

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(100_000.0)
    assert payload["key_omissions"] == [{"api_key_id": "key-B", "reason": reason}]


@pytest.mark.asyncio
@pytest.mark.parametrize("anchor", [50_000.0, None])
async def test_an_account_that_counted_never_leaves_the_aum_because_it_was_refused(
    anchor: float | None,
) -> None:
    """key-B has return days, so it was in the AUM. The same stored row without the reason must
    give the same book: the refusal of tonight changes nothing."""
    row = {"anchor_usd": anchor, "anchor_null_reason": None if anchor else "balance_error"}

    refused = await _book_beside({**row, "not_valued": "wallet_basis_mismatch"}, counted=True)

    before = await _book_beside(row, counted=True)
    for field in ("is_trustworthy", "degrade_reasons", "curve", "key_terminals", "key_omissions"):
        assert refused.get(field) == before.get(field), field
    if anchor:
        assert [t["api_key_id"] for t in refused["key_terminals"]] == ["key-A", "key-B"]
    else:
        assert refused["is_trustworthy"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "case",
    [
        # It may be an old account under a new key.
        {"account_known": False},
        # No night confirmed the reason since.
        {"days_old": 3},
        # The old key's history is left out too while this one has no returns.
        {"old_key": OLD_KEYS["failing"]},
        # The old key was gone before we learned which account it read. It may be this one.
        {"old_key": {**OLD_KEYS["disconnected"], "venue_account_id": None}},
    ],
    ids=["account_unknown", "old_reason", "account_with_history", "unknown_old_account"],
)
async def test_an_account_that_may_not_be_new_still_blocks_the_book(case: dict[str, Any]) -> None:
    payload = await _book_beside({"not_valued": "wallet_basis_mismatch"}, **case)

    assert payload["is_trustworthy"] is False


@pytest.mark.asyncio
async def test_an_old_key_of_another_exchange_does_not_block_the_new_account() -> None:
    payload = await _book_beside(
        {"not_valued": "wallet_basis_mismatch"},
        {**OLD_KEYS["disconnected"], "venue_account_id": None, "exchange": "okx"},
    )

    assert {"api_key_id": "key-B", "reason": "wallet_basis_mismatch"} in payload["key_omissions"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("key_b", "refusal", "reason"),
    [
        ({"not_valued": "wallet_basis_mismatch"}, "compose_empty_blocked", "wallet_basis_mismatch"),
        # Two days of returns end this one, so the page may say to wait.
        ({"returns_too_short": True}, "compose_empty", "too_short"),
        # The next read may succeed: the account's own line says to wait for it too.
        ({"not_valued": "positions_unreadable"}, "compose_empty", "positions_unreadable"),
        (
            {"anchor_usd": None, "anchor_null_reason": "native_unit"},
            "compose_empty_blocked", "native_unit",
        ),
    ],
)
async def test_an_only_account_that_cannot_be_valued_is_named_and_is_no_wait(
    key_b: dict[str, Any], refusal: str, reason: str
) -> None:
    payload = await _book_beside(key_b, alone=True)

    assert payload["refusal"] == refusal
    assert payload["key_omissions"] == [{"api_key_id": "key-B", "reason": reason}]


@pytest.mark.asyncio
async def test_a_second_account_that_only_needs_its_first_day_is_a_wait() -> None:
    """key-X is new and gets its first return day by itself; key-B never will."""
    payload = await _book_beside({"not_valued": "wallet_basis_mismatch"}, alone=True, waiting=True)

    assert payload["refusal"] == "compose_empty"
    assert {o["reason"] for o in payload["key_omissions"]} == {"wallet_basis_mismatch", "too_short"}


def test_every_refusal_is_either_a_reason_or_kept_blocking_on_purpose() -> None:
    from services.allocator_equity_compose import KEY_OMISSION_REASONS, NOT_VALUED_REASONS
    from services.nav_marks import MARK_REFUSAL_TOKENS

    # These have their own handling: a unit or price we lack, no capital, an unusable number.
    elsewhere = {"dust", "nonpositive", "nonfinite", "native_unit", "native_unpriced"}
    named = (NOT_VALUED_REASONS - {"balance_unread"}) | {"balance_error"}
    assert named | elsewhere == MARK_REFUSAL_TOKENS
    assert not named & elsewhere
    assert NOT_VALUED_REASONS <= KEY_OMISSION_REASONS
