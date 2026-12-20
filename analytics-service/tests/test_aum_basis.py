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
from datetime import datetime, timezone
from typing import Any

import pytest

from services.allocator_equity_compose import read_aum_basis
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
    KEY_DRB,
    KEY_MT5,
    KEY_SFOX,
    MT5_ACCOUNT,
    KeyDb,
    _mt5_deals_with,
    btc_closes,
    compose_curve,
    derive_deribit_key,
    derive_key_ccxt,
    derive_mt5_key,
    derive_okx,
    derive_sfox_key,
    okx_flows,
    seed_deribit_marks,
    seed_mt5_marks,
    seed_okx_marks,
)
from tests._scan_helpers import _count_in_text, _repo_root
from tests.test_nav_marks_derive_apply import REALIZED_THROUGH_0305, at_0010, series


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


_TABLE_CASES = [
    ("okx-stored", "okx", True, "account_equity"),
    ("okx-live", "okx", False, "account_equity"),
    ("bybit-stored", "bybit", True, "account_equity"),
    ("bybit-live", "bybit", False, "wallet_only"),
    ("mt5-stored", "mt5", True, "account_equity"),
    ("mt5-live", "mt5", False, "account_equity"),
    ("binance-stored", "binance", True, "account_equity"),
    ("binance-live", "binance", False, "wallet_only"),
    ("deribit-stored", "deribit", True, None),
    ("deribit-live", "deribit", False, None),
    ("sfox-stored", "sfox", True, None),
    ("sfox-live", "sfox", False, None),
    ("unknown-venue", "kraken", False, None),
    ("upper-case-venue", "OKX", False, "account_equity"),
    ("padded-venue", "  Bybit ", False, "wallet_only"),
]


@pytest.mark.parametrize(
    ("venue", "stored", "expected"),
    [pytest.param(v, st, e, id=i) for i, v, st, e in _TABLE_CASES],
)
def test_basis_table(venue: str, stored: bool, expected: str | None) -> None:
    """The one table, row by row, as hand literals (Phase 301 edits one row and this goes red)."""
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


# --------------------------------------------------------------------------------------
# Task 2 - the table holds through the real derive, venue by venue and arm by arm
# --------------------------------------------------------------------------------------

_OLDER_MARKS = {"2026-03-06": 1050.0, "2026-03-08": 1071.0}
_BTC_ACCOUNT = {"equity": 0.1115, "balance": 0.1105, "currency": "BTC", "login": 123456}


async def _derive(case: str, monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """The persisted ``key_inputs`` payload of one real key-mode derive per case."""
    if case == "okx-stored":
        db = KeyDb()
        seed_okx_marks(db)
        result, capture = await derive_okx(db)
        key = KEY
    elif case == "okx-live":
        result, capture = await derive_okx(KeyDb(), apply_nothing=True)
        key = KEY
    elif case == "okx-unreadable-older-mark":
        # Today's open profit could not be read, so no mark was stored for 03-10 and the anchor is
        # the older stored 03-08 mark: account equity, named by its own older day (FIND-04).
        db = KeyDb()
        seed_okx_marks(db, _OLDER_MARKS)
        result, capture = await derive_key_ccxt(
            db, returns=series(REALIZED_THROUGH_0305), now=at_0010("2026-03-11"), equity=1215.0,
            upl=215.0, flows=[], upnl_unreadable=True,
        )
        key = KEY
    elif case == "bybit-stored":
        db = KeyDb()
        seed_okx_marks(db, venue="bybit")
        result, capture = await derive_key_ccxt(
            db, returns=series(REALIZED_THROUGH_0305), now=at_0010("2026-03-11"), equity=1000.0,
            upl=0.0, venue="bybit", flows=okx_flows(),
        )
        key = KEY
    elif case == "bybit-live":
        result, capture = await derive_key_ccxt(
            KeyDb(), returns=series(REALIZED_THROUGH_0305), now=at_0010("2026-03-11"),
            equity=1000.0, upl=0.0, venue="bybit", flows=okx_flows(), apply_nothing=True,
        )
        key = KEY
    elif case == "binance-live":
        result, capture = await derive_key_ccxt(
            KeyDb(), returns=series(REALIZED_THROUGH_0305), now=at_0010("2026-03-11"),
            equity=1000.0, upl=0.0, venue="binance", flows=okx_flows(), apply_nothing=True,
        )
        key = KEY
    elif case == "mt5-usd-stored":
        db = KeyDb()
        seed_mt5_marks(db)
        result, capture = await derive_mt5_key(
            monkeypatch, db, account=MT5_ACCOUNT, deals=_mt5_deals_with({(2026, 10, 7): 5000.0}),
        )
        key = KEY_MT5
    elif case == "mt5-usd-live":
        result, capture = await derive_mt5_key(
            monkeypatch, KeyDb(), account=MT5_ACCOUNT,
            deals=_mt5_deals_with({(2026, 10, 7): 5000.0}), apply_nothing=True,
        )
        key = KEY_MT5
    elif case == "mt5-btc-live":
        result, capture = await derive_mt5_key(
            monkeypatch, KeyDb(), account=_BTC_ACCOUNT,
            deals=_mt5_deals_with({(2026, 10, 6): 0.002}, scale=1e-6), closes=btc_closes(),
            apply_nothing=True,
        )
        key = KEY_MT5
    elif case == "sfox":
        result, capture = await derive_sfox_key(monkeypatch, KeyDb())
        key = KEY_SFOX
    elif case == "deribit":
        db = KeyDb()
        seed_deribit_marks(db)
        result, capture = await derive_deribit_key(
            db, collapsed_equity=1194.42, collapsed_upnl=194.42, now=at_0010("2026-03-11"),
        )
        key = KEY_DRB
    else:  # pragma: no cover - a typo in a case id must fail loudly
        raise AssertionError(case)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return _key_inputs_payload(capture, key)


# (case, basis, reading day), every literal typed from the venue's read path:
#  * a stored mark names the mark's own day; the OKX unreadable-profit key carries the 03-08 mark;
#  * a live read of a USD key is the label day of 2026-03-11 00:10Z, which is 03-10 (MT5's frozen
#    clock 2026-10-09 10:00Z labels 10-08);
#  * the BTC key is native: its live reading rests on its realized terminal day, the day of its
#    last ledger event (the 0.002 BTC deposit of 10-06), never on the label day 10-08.
_THROUGH_THE_DERIVE = [
    ("okx-stored", "account_equity", "2026-03-10"),
    ("okx-live", "account_equity", "2026-03-10"),
    ("okx-unreadable-older-mark", "account_equity", "2026-03-08"),
    ("bybit-stored", "account_equity", "2026-03-10"),
    ("bybit-live", "wallet_only", "2026-03-10"),
    ("binance-live", "wallet_only", "2026-03-10"),
    ("mt5-usd-stored", "account_equity", "2026-10-08"),
    ("mt5-usd-live", "account_equity", "2026-10-08"),
    ("mt5-btc-live", "account_equity", "2026-10-06"),
    ("sfox", None, None),
    ("deribit", None, None),
]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("case", "basis", "day"), [pytest.param(c, b, d, id=c) for c, b, d in _THROUGH_THE_DERIVE]
)
async def test_basis_through_the_derive(
    case: str, basis: str | None, day: str | None, monkeypatch: pytest.MonkeyPatch
) -> None:
    ki = await _derive(case, monkeypatch)
    if basis is None:
        # Out of scope under P-13: neither field, so the terminal reads "not recorded".
        assert "aum_basis" not in ki and "aum_reading_day" not in ki
        return
    assert ki["aum_basis"] == basis
    assert ki["aum_reading_day"] == day
    assert ki["anchor_usd"] is not None, "a basis is only ever named beside a persisted anchor"


@pytest.mark.asyncio
async def test_a_dust_or_failed_read_writes_no_basis(monkeypatch: pytest.MonkeyPatch) -> None:
    """A null anchor names nothing: the OKX key whose own read is dust (50.0 is under the floor),
    and the BTC key whose live close is missing (``native_unpriced``). The ccxt ``balance_error``
    key is pinned in ``test_a_ccxt_key_persists_the_payload_it_always_did``."""
    dust_db = KeyDb()
    result, capture = await derive_key_ccxt(
        dust_db, returns=series(REALIZED_THROUGH_0305), now=at_0010("2026-03-11"), equity=50.0,
        upl=0.0, flows=okx_flows(),
    )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    ki = _key_inputs_payload(capture, KEY)
    assert ki["anchor_usd"] is None and ki["anchor_null_reason"] == "dust"
    assert "aum_basis" not in ki and "aum_reading_day" not in ki

    result, capture = await derive_mt5_key(
        monkeypatch, KeyDb(), account=_BTC_ACCOUNT,
        deals=_mt5_deals_with({(2026, 10, 6): 0.002}, scale=1e-6), closes=None,
        apply_nothing=True,
    )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    ki = _key_inputs_payload(capture, KEY_MT5)
    assert ki["anchor_usd"] is None and ki["anchor_null_reason"] == "native_unpriced"
    assert "aum_basis" not in ki and "aum_reading_day" not in ki


@pytest.mark.asyncio
async def test_a_legacy_row_composes_with_a_null_basis() -> None:
    """A ``key_inputs`` row written before 289 carries neither field: its terminal says "not
    recorded" (both None), never account equity, and every other byte of the payload is what the
    row WITH the pair composes to."""
    db = KeyDb()
    seed_okx_marks(db)
    result, capture = await derive_okx(db)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    named = await compose_curve(db, capture)
    assert _terminal(named, KEY)["basis"] == "account_equity"

    ki = _key_inputs_payload(capture, KEY)
    del ki["aum_basis"], ki["aum_reading_day"]
    legacy = await compose_curve(db, capture)
    legacy_terminal = _terminal(legacy, KEY)
    assert legacy_terminal["basis"] is None and legacy_terminal["reading_day"] is None

    for terminal in named["key_terminals"]:
        terminal["basis"] = None
        terminal["reading_day"] = None
    # ``inputs.composed_at`` is the run's own clock stamp, the one byte two composes never share.
    named["inputs"].pop("composed_at")
    legacy["inputs"].pop("composed_at")
    assert named == legacy


_MALFORMED = [
    ("unknown-token", {"aum_basis": "equity", "aum_reading_day": "2026-03-10"}),
    ("non-iso-day", {"aum_basis": "account_equity", "aum_reading_day": "20260310"}),
    ("basis-only", {"aum_basis": "account_equity"}),
    ("day-only", {"aum_reading_day": "2026-03-10"}),
    ("bool-token", {"aum_basis": True, "aum_reading_day": "2026-03-10"}),
]


@pytest.mark.parametrize(("payload"), [pytest.param(p, id=i) for i, p in _MALFORMED])
def test_read_aum_basis_never_raises_on_a_malformed_pair(payload: dict[str, Any]) -> None:
    assert read_aum_basis(payload) is None
    # The other direction: a well-formed pair reads back exactly, and an empty row is not recorded.
    assert read_aum_basis({"aum_basis": "wallet_only", "aum_reading_day": "2026-03-10"}) == (
        "wallet_only", "2026-03-10",
    )
    assert read_aum_basis({}) is None
    assert read_aum_basis({"aum_basis": None, "aum_reading_day": None}) is None
    assert read_aum_basis({"aum_basis": "account_equity", "aum_reading_day": 20260310}) is None


@pytest.mark.asyncio
@pytest.mark.parametrize(("payload"), [pytest.param(p, id=i) for i, p in _MALFORMED])
async def test_a_malformed_basis_reads_as_not_recorded(
    payload: dict[str, Any], caplog: pytest.LogCaptureFixture
) -> None:
    """Through the compose job: the terminal's basis and reading day are None, the job is DONE (a
    compose that raised would fail it), and ONE warning carries the count and no key id."""
    db = KeyDb()
    seed_okx_marks(db)
    result, capture = await derive_okx(db)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    ki = _key_inputs_payload(capture, KEY)
    ki.pop("aum_basis", None)
    ki.pop("aum_reading_day", None)
    ki.update(payload)

    with caplog.at_level(logging.WARNING, logger="services.job_worker"):
        composed = await compose_curve(db, capture)  # asserts the job's outcome is DONE
    terminal = _terminal(composed, KEY)
    assert terminal["basis"] is None and terminal["reading_day"] is None
    warnings = [r.getMessage() for r in caplog.records if "AUM basis pair" in r.getMessage()]
    assert len(warnings) == 1, warnings
    assert "1 key_inputs row(s)" in warnings[0]
    assert KEY not in warnings[0]


# --------------------------------------------------------------------------------------
# Review fix SF-02 / SF-03 - an OKX option-value refusal names no basis; a missing pair is said
# --------------------------------------------------------------------------------------

_OPTION_REFUSALS = ("option_value_unverified", "option_value_unreadable")
_NO_PAIR_LOG = "wrote no AUM basis pair"


def test_okx_live_read_under_an_option_refusal_names_no_basis() -> None:
    """SF-02. OKX does not document whether ``totalEq`` carries option value, so a mark refused for
    options leaves the live ``totalEq`` anchor with no honest name: "balance plus open profit and
    loss" would claim more than was read. Both refusal tokens write NO pair on the live arm. The
    unrefused live arm, any other refusal, a stored (older) mark and another venue keep theirs."""
    kw: dict[str, Any] = dict(
        anchor_usd=10.0, native_key=False, realized_terminal_day=None, live_read_at=_READ_AT,
    )
    live = {"aum_basis": "account_equity", "aum_reading_day": "2026-03-10"}
    for token in _OPTION_REFUSALS:
        assert aum_basis_fields("okx", mark_day=None, mark_refusal=token, **kw) == {}, token
        assert aum_basis_fields(" OKX ", mark_day=None, mark_refusal=token, **kw) == {}, token
    assert aum_basis_fields("okx", mark_day=None, mark_refusal=None, **kw) == live
    assert aum_basis_fields("okx", mark_day=None, **kw) == live
    assert aum_basis_fields("okx", mark_day=None, mark_refusal="upnl_unreadable", **kw) == live
    # An older stored mark was accepted when it was taken: still account equity, on its own day.
    assert aum_basis_fields(
        "okx", mark_day="2026-03-08", mark_refusal="option_value_unverified", **kw
    ) == {"aum_basis": "account_equity", "aum_reading_day": "2026-03-08"}
    # Only OKX is in question: a Bybit wallet read keeps its wallet-only caveat.
    assert aum_basis_fields(
        "bybit", mark_day=None, mark_refusal="option_value_unverified", **kw
    ) == {"aum_basis": "wallet_only", "aum_reading_day": "2026-03-10"}


async def _derive_okx_live(
    refusal: str | None, caplog: pytest.LogCaptureFixture, *, upnl_unreadable: bool = False
) -> tuple[dict[str, Any], list[str]]:
    """One real OKX key-mode derive on the live arm, the option read answering ``refusal`` and the
    account read's open profit ``upnl_unreadable`` or not."""
    from unittest.mock import AsyncMock, patch

    with caplog.at_level(logging.WARNING, logger="services.job_worker"):
        with patch(
            "services.job_worker._read_okx_option_refusal_once_per_day",
            new=AsyncMock(return_value=refusal),
        ):
            result, capture = await derive_okx(
                KeyDb(), apply_nothing=True, upnl_unreadable=upnl_unreadable
            )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    warned = [r.getMessage() for r in caplog.records if _NO_PAIR_LOG in r.getMessage()]
    return _key_inputs_payload(capture, KEY), warned


@pytest.mark.asyncio
@pytest.mark.parametrize("token", _OPTION_REFUSALS)
async def test_okx_option_refusal_through_the_derive_writes_no_pair_and_says_so(
    token: str, caplog: pytest.LogCaptureFixture
) -> None:
    """SF-02 through the epilogue (the row's own ``nav_mark_refusal`` reaches the call), and SF-03:
    a known venue, a persisted anchor and no pair is one counts-only warning, never silent."""
    ki, warned = await _derive_okx_live(token, caplog)
    assert ki["nav_mark_refusal"] == token
    assert ki["anchor_usd"] is not None
    assert "aum_basis" not in ki and "aum_reading_day" not in ki
    assert len(warned) == 1, warned
    assert KEY not in warned[0] and "2026" not in warned[0] and str(ki["anchor_usd"]) not in warned[0]


@pytest.mark.asyncio
@pytest.mark.parametrize("token", _OPTION_REFUSALS)
async def test_okx_option_token_beats_an_unreadable_upl_through_the_derive(
    token: str, caplog: pytest.LogCaptureFixture
) -> None:
    """SF-R2-01. ``build_mark_read`` ranks ``upnl_unreadable`` ahead of the caller's option refusal,
    so an OKX account holding an option AND an unreadable ``upl`` reaches the epilogue with
    ``nav_mark_refusal == "upnl_unreadable"``. The option read's own token must still withhold the
    name: no pair, exactly one SF-03 warning. The persisted refusal is the builder's winner."""
    ki, warned = await _derive_okx_live(token, caplog, upnl_unreadable=True)
    assert ki["nav_mark_refusal"] == "upnl_unreadable"
    assert ki["anchor_usd"] is not None
    assert "aum_basis" not in ki and "aum_reading_day" not in ki
    assert len(warned) == 1, warned


@pytest.mark.asyncio
async def test_okx_unreadable_upl_alone_keeps_its_pair_through_the_derive(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The counterpart: an OKX key with no option and a garbled ``upl`` is legitimately account
    equity (``_OKX_OPTION_REFUSALS`` is not widened to ``upnl_unreadable``)."""
    ki, warned = await _derive_okx_live(None, caplog, upnl_unreadable=True)
    assert ki["nav_mark_refusal"] == "upnl_unreadable"
    assert ki["aum_basis"] == "account_equity" and ki["aum_reading_day"] == "2026-03-10"
    assert warned == []


@pytest.mark.asyncio
async def test_okx_unrefused_live_read_keeps_its_pair_and_logs_nothing(
    caplog: pytest.LogCaptureFixture,
) -> None:
    ki, warned = await _derive_okx_live(None, caplog)
    assert "nav_mark_refusal" not in ki
    assert ki["aum_basis"] == "account_equity" and ki["aum_reading_day"] == "2026-03-10"
    assert warned == []


@pytest.mark.asyncio
async def test_a_known_venue_with_an_unknown_reading_day_says_so(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """SF-03 on the case the finding names: Bybit's live read is a wallet balance, and with its
    reading day unknown the wallet-only caveat would be dropped for "not recorded" with nothing
    logged. The warning names the count, never the key, a day or an amount."""
    from unittest.mock import patch

    with caplog.at_level(logging.WARNING, logger="services.job_worker"):
        with patch("services.aum_basis.aum_reading_day", return_value=None):
            result, capture = await derive_key_ccxt(
                KeyDb(), returns=series(REALIZED_THROUGH_0305), now=at_0010("2026-03-11"),
                equity=1000.0, upl=0.0, venue="bybit", flows=okx_flows(), apply_nothing=True,
            )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    ki = _key_inputs_payload(capture, KEY)
    assert ki["anchor_usd"] is not None
    assert "aum_basis" not in ki and "aum_reading_day" not in ki
    warned = [r.getMessage() for r in caplog.records if _NO_PAIR_LOG in r.getMessage()]
    assert len(warned) == 1, warned
    assert KEY not in warned[0] and "2026" not in warned[0] and str(ki["anchor_usd"]) not in warned[0]


# --------------------------------------------------------------------------------------
# Task 3 - EXPO-02: the compose path reads no holdings, position-size or exposure figure
# --------------------------------------------------------------------------------------

#: The holdings table, a holdings row's dollar field, a derivative's contract-size word and the
#: UI's holdings-contribution name. AUM is account equity (P-3); a holdings figure on this path
#: would be exactly the double count BAUM-02 forbids.
_EXPOSURE_TOKENS = ("allocator_holdings", "value_usd", "notional", "holdingEquityContribution")

#: file (from the analytics-service root) -> a symbol the real file must carry, so a scan of the
#: wrong or an emptied file cannot read as clean.
_COMPOSE_PATH_FILES = {
    "services/allocator_equity_compose.py": "def compose_allocator_equity",
    "services/aum_basis.py": "def aum_basis_for",
}


def _read_compose_path_file(rel: str) -> str:
    return (_repo_root() / "analytics-service" / rel).read_text()


@pytest.mark.parametrize(("rel", "anchor"), sorted(_COMPOSE_PATH_FILES.items()))
def test_compose_path_never_reads_holdings(rel: str, anchor: str) -> None:
    text = _read_compose_path_file(rel)
    assert text.strip(), f"{rel} read empty: a scan of nothing proves nothing"
    assert anchor in text, f"{rel} lost its anchor {anchor!r}: the scan is not reading the file"
    for token in _EXPOSURE_TOKENS:
        assert _count_in_text(text, token) == 0, f"{rel} names {token!r}"


def test_the_scanner_sees_a_planted_read() -> None:
    """A GREEN scan must not be a scanner that sees nothing: a code line naming the field counts,
    a pure comment line does not (the helper's own contract)."""
    assert _count_in_text("x = row['value_usd']\n", "value_usd") == 1
    assert _count_in_text("# value_usd\n", "value_usd") == 0
