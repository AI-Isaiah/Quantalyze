"""The nightly look at stored keys' rights counts and reports. It must never act.

Founder, 2026-12-23: every key stored today is read-only, so the look has to report
zero hits before a stop may be switched on. These tests hand made-up venue answers to
the REAL detectors.
"""

from __future__ import annotations

import asyncio
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest

from services import key_rights_sweep as sweep

_ANSWERS: dict[str, tuple[str, Any]] = {
    "okx-read": ("private_get_account_config", {"data": [{"perm": "read_only"}]}),
    "okx-trade": ("private_get_account_config", {"data": [{"perm": "read_only,trade"}]}),
    "okx-odd": ("private_get_account_config", {"data": []}),
    "bybit-read": (
        "private_get_v5_user_query_api",
        {"result": {"readOnly": 1, "permissions": {"Spot": ["SpotTrade"]}}},
    ),
    "bybit-options": (
        "private_get_v5_user_query_api",
        {"result": {"readOnly": 0, "permissions": {"Options": ["OptionsTrade"], "Spot": []}}},
    ),
    "deribit-read": ("public_get_auth", {"result": {"scope": "account:read trade:read"}}),
    "deribit-down": ("public_get_auth", RuntimeError("venue down")),
    "deribit-wallet": (
        "public_get_auth",
        {"result": {"scope": "account:read trade:read wallet:read_write"}},
    ),
}


@pytest.fixture
def venue_calls(monkeypatch: pytest.MonkeyPatch) -> list[AsyncMock]:
    closed: list[AsyncMock] = []

    def _exchange(venue: str, api_key: str, *_: object) -> MagicMock:
        method, answer = _ANSWERS[api_key]
        ex = MagicMock()
        ex.id = venue
        ex.apiKey, ex.secret = "synthetic-key", "synthetic-secret"
        setattr(
            ex,
            method,
            AsyncMock(side_effect=answer)
            if isinstance(answer, Exception)
            else AsyncMock(return_value=answer),
        )
        return ex

    async def _close(ex: Any) -> None:
        closed.append(ex)

    def _decrypt(row: dict[str, Any], _kek: bytes) -> tuple[str, str, None]:
        if row["id"] == "undecryptable":
            raise ValueError("synthetic")
        return row["id"], "s", None

    monkeypatch.setattr(sweep, "decrypt_credentials", _decrypt)
    monkeypatch.setattr(sweep, "create_exchange", _exchange)
    monkeypatch.setattr(sweep, "aclose_exchange", _close)
    return closed


def _rows(*ids: str) -> list[dict[str, Any]]:
    return [{"id": i, "exchange": i.split("-")[0]} for i in ids]


@pytest.mark.asyncio
async def test_read_only_keys_report_zero_hits(venue_calls: list[AsyncMock]) -> None:
    summary = await sweep.report_key_rights(
        _rows("okx-read", "bybit-read", "deribit-read"), b"k"
    )

    assert summary == {
        "complete": True,
        "keys": 3,
        "hits": 0,
        "not_verified": 0,
        "venues": {
            "bybit": {"read_only": 1},
            "deribit": {"read_only": 1},
            "okx": {"read_only": 1},
        },
        "rights": {},
    }
    assert len(venue_calls) == 3  # every client is closed


@pytest.mark.asyncio
async def test_a_hit_is_counted_with_the_right_the_venue_named(
    venue_calls: list[AsyncMock],
) -> None:
    summary = await sweep.report_key_rights(
        _rows("okx-trade", "bybit-options", "deribit-wallet"), b"k"
    )

    assert summary["hits"] == 3
    assert summary["rights"] == {
        "okx:trade": 1,
        "bybit:readOnly=0": 1,
        "bybit:Options": 1,
        "deribit:wallet:read_write": 1,
    }


@pytest.mark.asyncio
async def test_no_answer_is_never_a_hit_and_one_key_never_ends_the_look(
    venue_calls: list[AsyncMock],
) -> None:
    rows = _rows("okx-odd", "okx-read", "deribit-down")
    rows.insert(0, {"id": "undecryptable", "exchange": "okx"})
    rows.append({"id": "mt5-1", "exchange": "mt5"})

    summary = await sweep.report_key_rights(rows, b"k")

    assert summary["hits"] == 0
    assert summary["not_verified"] == 4  # zero hits here proves nothing
    assert summary["venues"] == {
        "deribit": {"failed": 1},
        "mt5": {"not_checked": 1},
        "okx": {"failed": 1, "unreadable": 1, "read_only": 1},
    }


@pytest.mark.asyncio
async def test_a_look_cut_short_says_so(
    venue_calls: list[AsyncMock], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Zero hits from half the keys must not read as a clean run."""

    async def _hang(*_: object) -> tuple[str, list[str]]:
        await asyncio.sleep(60)
        return sweep.READ_ONLY, []

    monkeypatch.setattr(sweep, "_look_at", _hang)
    monkeypatch.setattr(sweep, "_TOTAL_TIMEOUT_S", 0.01)

    summary = await sweep.report_key_rights(_rows("okx-read"), b"k")

    assert (summary["complete"], summary["hits"]) == (False, 0)
    assert summary["not_verified"] == 1


@pytest.mark.asyncio
async def test_the_nightly_tick_hands_over_every_connected_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Also the keys without a strategy, which the tick itself drops."""
    from routers import cron as cron_mod

    raw = [{"id": "k1", "exchange": "deribit", "strategies": []}]
    start = MagicMock()
    monkeypatch.setattr(cron_mod, "get_kek", lambda: b"k")
    monkeypatch.setattr(cron_mod, "get_supabase", MagicMock())
    monkeypatch.setattr(cron_mod, "paginated_select", lambda *a, **k: list(raw))
    monkeypatch.setattr(cron_mod, "start_key_rights_report", start)
    monkeypatch.setattr(cron_mod, "_record_cron_sync_run", AsyncMock())

    await cron_mod.cron_sync()

    (handed, kek), _ = start.call_args
    assert [row["id"] for row in handed] == ["k1"]
    assert kek == b"k"
