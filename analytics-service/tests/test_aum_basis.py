"""289 plan 02 (BAUM-05): each key's AUM basis is named where only the derive epilogue can know it,
and the compose carries it onto the key's terminal.

What these pin, and why each can fail
-------------------------------------
The pair ``aum_basis`` / ``aum_reading_day`` is written into ``key_inputs`` by the key-mode derive
epilogue from the FINAL anchor (a stored mark, or the live read), then read back by the compose job
and copied onto that key's ``key_terminals`` entry. Every expected value below is a hand literal
typed beside the venue's read path it comes from, never the value the code produced:

  * a stored mark names the venue's equity field and that mark's own day (a carried older mark
    shows its older day);
  * a live read of Bybit or Binance is a wallet balance, so it is ``wallet_only``;
  * OKX and MT5 read account equity on every arm, so neither is ever ``wallet_only``;
  * Deribit and sFOX are out of scope and carry neither field ("not recorded").
"""
from __future__ import annotations

import logging
from typing import Any

import pytest

from services.aum_basis import (
    AUM_BASIS_TOKENS,
    aum_basis_fields,
    aum_basis_for,
    aum_reading_day,
)
from services.job_worker import DispatchOutcome
from tests.test_allocator_equity_dropped_day_pnl import _key_inputs_payload
from tests.test_nav_marks_compose_roundtrip import (
    KEY,
    KEY_MT5,
    MT5_ACCOUNT,
    KeyDb,
    btc_closes,
    compose_curve,
    derive_key_ccxt,
    derive_mt5_key,
    derive_okx,
    seed_mt5_marks,
    seed_okx_marks,
    _mt5_deals_with,
)
from tests.test_nav_marks_derive_apply import REALIZED_THROUGH_0305, at_0010, series
from datetime import datetime, timezone


def _terminal(payload: dict[str, Any], key: str) -> dict[str, Any]:
    (entry,) = [t for t in payload["key_terminals"] if t["api_key_id"] == key]
    return entry


# --------------------------------------------------------------------------------------
# Task 1 - the tracer: one OKX key, epilogue -> key_inputs -> compose -> terminal
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_okx_stored_mark_basis_reaches_the_terminal() -> None:
    """The tracer. The key's anchor is the stored 03-10 mark (1194.42), so the epilogue names
    account equity read on 03-10, and the compose copies both onto the key's one terminal."""
    db = KeyDb()
    seed_okx_marks(db)
    result, capture = await derive_okx(db)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    ki = _key_inputs_payload(capture, KEY)
    assert ki["aum_basis"] == "account_equity"
    assert ki["aum_reading_day"] == "2026-03-10"
    payload = await compose_curve(db, capture)
    terminal = _terminal(payload, KEY)
    assert terminal["basis"] == "account_equity"
    assert terminal["reading_day"] == "2026-03-10"


@pytest.mark.asyncio
async def test_okx_live_read_names_the_label_day() -> None:
    """No stored mark: the anchor is the live read of 2026-03-11 00:10Z, which labels 03-10."""
    db = KeyDb()
    _result, capture = await derive_okx(db, apply_nothing=True)
    ki = _key_inputs_payload(capture, KEY)
    assert ki["aum_basis"] == "account_equity"
    assert ki["aum_reading_day"] == "2026-03-10"


# --------------------------------------------------------------------------------------
# The table, as pure functions
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("venue", "stored", "expected"),
    [
        ("okx", True, "account_equity"),
        ("okx", False, "account_equity"),
        ("bybit", True, "account_equity"),
        ("bybit", False, "wallet_only"),
        ("mt5", True, "account_equity"),
        ("mt5", False, "account_equity"),
        ("binance", True, "account_equity"),
        ("binance", False, "wallet_only"),
        ("deribit", True, None),
        ("deribit", False, None),
        ("sfox", True, None),
        ("sfox", False, None),
        ("kraken", False, None),
        ("OKX", False, "account_equity"),
        ("  Bybit ", False, "wallet_only"),
    ],
    ids=lambda v: str(v),
)
def test_basis_table(venue: str, stored: bool, expected: str | None) -> None:
    assert aum_basis_for(venue, from_stored_mark=stored) == expected


def test_basis_tokens_are_the_closed_pair() -> None:
    assert AUM_BASIS_TOKENS == {"account_equity", "wallet_only"}


_READ_AT = datetime(2026, 3, 11, 0, 10, tzinfo=timezone.utc)


def test_reading_day_rule() -> None:
    # A stored mark's own day wins, carried or not, native or not.
    assert aum_reading_day(
        mark_day="2026-03-08", native_key=True, realized_terminal_day="2026-03-05",
        live_read_at=_READ_AT,
    ) == "2026-03-08"
    # A native key's live read is its realized terminal day.
    assert aum_reading_day(
        mark_day=None, native_key=True, realized_terminal_day="2026-03-05", live_read_at=_READ_AT,
    ) == "2026-03-05"
    # Any other live read is the label day of the read instant.
    assert aum_reading_day(
        mark_day=None, native_key=False, realized_terminal_day="2026-03-05", live_read_at=_READ_AT,
    ) == "2026-03-10"
    # Nothing known: no day.
    assert aum_reading_day(
        mark_day=None, native_key=False, realized_terminal_day=None, live_read_at=None,
    ) is None
    assert aum_reading_day(
        mark_day=None, native_key=True, realized_terminal_day=None, live_read_at=_READ_AT,
    ) is None


def test_fields_are_both_or_neither() -> None:
    kw: dict[str, Any] = dict(
        mark_day=None, native_key=False, realized_terminal_day=None, live_read_at=_READ_AT,
    )
    assert aum_basis_fields("okx", anchor_usd=10.0, **kw) == {
        "aum_basis": "account_equity", "aum_reading_day": "2026-03-10",
    }
    assert aum_basis_fields("bybit", anchor_usd=10.0, **kw) == {
        "aum_basis": "wallet_only", "aum_reading_day": "2026-03-10",
    }
    # A null anchor, an unknown venue and an unknown day each write nothing.
    assert aum_basis_fields("okx", anchor_usd=None, **kw) == {}
    assert aum_basis_fields("deribit", anchor_usd=10.0, **kw) == {}
    assert aum_basis_fields(
        "okx", anchor_usd=10.0, mark_day=None, native_key=False, realized_terminal_day=None,
        live_read_at=None,
    ) == {}
