"""293: which keys a book keeps when they go silent, and which keys it leaves out by name.

A connected key that returned nothing last night still holds its capital. Only a key the job
names as departed or exited may leave the book. And an account that holds exactly nothing and
never traded is left out by name; it must not hide the rest of the book. Every expected figure
is computed by hand from the fixture.
"""
from __future__ import annotations

from typing import Any

import pandas as pd
import pytest

from services.allocator_equity_compose import compose_allocator_equity
from tests.test_derive_allocator_equity_job import (
    _build_ctx,
    _patches,
    _persisted_ki_payload,
)

DAYS = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"]


def _series(days: list[str], values: list[float]) -> pd.Series:
    return pd.Series(values, index=days, dtype="float64")


def _old_key_silent(**kwargs: Any) -> dict[str, Any]:
    """OLD ends on day 3 at 110 USD (+10% that day). NEW starts on day 4 and ends on day 5 at
    44 USD (+10% that day, so 40 USD on day 4). They share no day."""
    return compose_allocator_equity(
        {"OLD": _series(DAYS[:3], [0.0, 0.0, 0.10]), "NEW": _series(DAYS[3:], [0.0, 0.10])},
        {"OLD": [], "NEW": []},
        {"OLD": 110.0, "NEW": 44.0},
        **kwargs,
    )


def test_a_connected_key_silent_before_a_new_key_starts_keeps_its_last_level() -> None:
    """D3. Two silent nights and a new account used to drop OLD: AUM read 44 instead of 154."""
    payload = _old_key_silent()

    assert payload["is_trustworthy"] is True
    assert [(p["date"], round(p["equity_usd"], 9)) for p in payload["curve"]] == [
        (DAYS[0], 100.0),
        (DAYS[1], 100.0),
        (DAYS[2], 110.0),
        (DAYS[3], 150.0),
        (DAYS[4], 154.0),
    ]
    assert {t["api_key_id"]: (t["level_usd"], t["priced_through"]) for t in payload["key_terminals"]} == {
        "NEW": (pytest.approx(44.0), DAYS[4]),
        "OLD": (pytest.approx(110.0), DAYS[2]),
    }
    # Day 4: OLD carries at 0% and NEW joins, so 0%. Day 5: 4 USD earned on 150 USD.
    assert {r["date"]: r["r"] for r in payload["returns"]} == {
        DAYS[1]: 0.0,
        DAYS[2]: pytest.approx(0.10),
        DAYS[3]: 0.0,
        DAYS[4]: pytest.approx(4.0 / 150.0),
    }
    # The carry is named, as it is when the two keys share a day.
    assert "stale_mark_carry" in payload["degrade_reasons"]
    assert "unclassified_rotation" not in payload["degrade_reasons"]


def test_the_same_key_leaves_the_book_when_the_job_names_it_departed() -> None:
    """The other half of the rule: a departed key's capital leaves, and is no loss."""
    payload = _old_key_silent(departed_end_by_key={"OLD": DAYS[2]})

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(44.0)
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["NEW"]
    assert payload["returns"][-1] == {"date": DAYS[4], "r": pytest.approx(0.10)}


def test_a_departed_and_a_silent_key_that_end_together_are_told_apart() -> None:
    """GONE and OLD both end on day 3. Only GONE leaves: 110 + 44 stay."""
    payload = compose_allocator_equity(
        {
            "GONE": _series(DAYS[:3], [0.0, 0.0, 0.0]),
            "OLD": _series(DAYS[:3], [0.0, 0.0, 0.10]),
            "NEW": _series(DAYS[3:], [0.0, 0.10]),
        },
        {"GONE": [], "OLD": [], "NEW": []},
        {"GONE": 500.0, "OLD": 110.0, "NEW": 44.0},
        departed_end_by_key={"GONE": DAYS[2]},
    )

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(154.0)
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["NEW", "OLD"]


async def _null_reason_for(equity: float, returns: pd.Series, venue: str = "binance") -> Any:
    from unittest.mock import AsyncMock, patch

    from services.job_worker import run_derive_broker_dailies_job

    ctx, capture = _build_ctx(
        key_row={"id": "key-eq", "exchange": venue, "user_id": "alloc-owner"}, strategy_row=None
    )
    patches = _patches(ctx, key_mode=True, returns=returns)
    with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6], patch(
        "services.exchange.fetch_account_equity_and_upnl_usd",
        new=AsyncMock(return_value=(equity, False, 0.0, False)),
    ):
        await run_derive_broker_dailies_job(
            {"id": "j-key", "kind": "derive_broker_dailies", "api_key_id": "key-eq"}
        )
    payload = _persisted_ki_payload(capture)
    assert payload["anchor_usd"] is None
    return payload["anchor_null_reason"]


def _no_returns() -> pd.Series:
    return pd.Series([], index=pd.DatetimeIndex([]), dtype="float64")


def _two_days() -> pd.Series:
    return pd.Series([0.01, -0.01], index=pd.to_datetime(["2026-03-01", "2026-03-02"]))


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("equity", "returns", "reason"),
    [
        pytest.param(0.0, _no_returns(), "dust", id="empty_and_never_traded"),
        pytest.param(0.0, _two_days(), "nonpositive", id="emptied_after_trading"),
        pytest.param(-50.0, _no_returns(), "nonpositive", id="negative_and_never_traded"),
    ],
)
async def test_only_an_empty_account_that_never_traded_is_dust(
    equity: float, returns: pd.Series, reason: str
) -> None:
    """D1. An emptied account keeps its own reason, and a debt must keep blocking the book."""
    assert await _null_reason_for(equity, returns) == reason


@pytest.mark.asyncio
async def test_an_empty_second_key_no_longer_hides_the_book() -> None:
    """D1, end to end over the word the writer stores: the book is the other key's, and the empty
    key is named."""
    reason = await _null_reason_for(0.0, _no_returns())
    payload = compose_allocator_equity(
        {"A": _series(DAYS[:3], [0.0, 0.0, 0.10])},
        {"A": [], "EMPTY": []},
        {"A": 110.0, "EMPTY": None},
        {"EMPTY": reason},
    )

    assert payload["is_trustworthy"] is True
    assert payload["curve"][-1]["equity_usd"] == pytest.approx(110.0)
    assert payload["key_omissions"] == [{"api_key_id": "EMPTY", "reason": "dust"}]
