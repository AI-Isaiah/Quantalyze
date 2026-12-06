"""Phase 264 KEYBASE plan 03 (D-02): the transfer-bill classifier and the walk's opt-in typed pass.

Two halves, both pure of the derive (``tests/test_okx_transfer_flows_derive.py`` drives that):

* ``okx_transfer_flow_rows``: which type-1 bills become flows, in which direction, and which are
  refused by name. Founder ruling 3 (CONTEXT D-02, verbatim): "Live defect: "Fix it in 264
  (Recommended)". OKX funding↔trading transfers become flows on the key path, with a test that is
  RED on current code." The classifier keeps a bill only when its subType is in
  ``okx_archive_classify._FLOW_SUBTYPES`` ("11" Transfer in, "12" Transfer out, OKX v5 "Get bill
  types"), takes the direction from the subType and the magnitude from ``abs(balChg)``, and refuses
  rather than drop a row it cannot read.
* The REAL ``fetch_daily_pnl`` over ``tests/_okx_bills.py::OkxBillsArchive``: with
  ``okx_transfers=True`` each window's routes are read once more with ``type=1`` and no
  ``instType`` (a transfer bill carries a blank ``instType``), the typed rows of a window join only
  when the window completes, every kept row records the endpoint that served it, and a caller that
  does not opt in sees the requests it always saw.

Instants are typed epoch-millisecond literals relative to the pinned clock ``NOW_MS`` (the same
clock and routing constants as ``tests/test_okxtrades_walk.py``); every expected count is derived
from the window routing rule, never read from the code under test. Plan 264-06 owns the neuters
that prove each of these can fail.
"""
from __future__ import annotations

import re
from typing import Any
from unittest.mock import patch

import pytest

import services.exchange as ex
import services.okx_transfer_flows as tf
from services.exchange import fetch_daily_pnl
from services.okx_transfer_flows import (
    OkxTransferBillRefused,
    OkxTransferRows,
    okx_transfer_flow_rows,
)
from tests._okx_bills import OkxBillsArchive, okx_bill

# --- the classifier --------------------------------------------------------------------------------

TS = "1795132800000"
BILL_ID = "910000123"


def _bill(
    sub_type: str = "11",
    bal_chg: str = "500",
    *,
    ccy: str = "USDT",
    from_: str = "",
    to: str = "",
    bill_type: str = "1",
    bill_id: str = BILL_ID,
    ts: str = TS,
    served_by: str | None = None,
) -> dict[str, str]:
    row = {
        "billId": bill_id, "ts": ts, "ccy": ccy, "balChg": bal_chg, "bal": "9000",
        "type": bill_type, "subType": sub_type, "instType": "", "from": from_, "to": to,
    }
    if served_by is not None:
        row["_served_by"] = served_by
    return row


class TestClassifierDirectionAndMagnitude:
    def test_a_transfer_in_is_one_stable_deposit(self) -> None:
        rows = okx_transfer_flow_rows([_bill("11", "500")])
        assert rows == OkxTransferRows(
            stable_deposits=(
                {"id": BILL_ID, "type": "deposit", "currency": "USDT", "amount": 500.0,
                 "timestamp": int(TS), "fee": None},
            ),
        )

    def test_a_transfer_out_is_one_stable_withdrawal_of_the_magnitude(self) -> None:
        rows = okx_transfer_flow_rows([_bill("12", "-500")])
        assert rows.stable_deposits == () and rows.coin_rows == ()
        (row,) = rows.stable_withdrawals
        assert row["type"] == "withdrawal" and row["amount"] == 500.0

    @pytest.mark.parametrize(("sub_type", "bal_chg"), [("12", "500"), ("11", "-500")])
    def test_a_sign_that_contradicts_the_subtype_refuses(self, sub_type: str, bal_chg: str) -> None:
        """Review 264 M1 (changed from ``test_the_direction_is_the_subtype_never_the_sign``, which
        booked a positive-``balChg`` transfer-out as an outflow of the magnitude). The direction
        still comes from the subType, but a bill whose signed ``balChg`` disagrees with it (a
        transfer-in that lost balance, a transfer-out that gained it) is a bill the derive cannot
        read: refuse by name rather than book a flow whose direction the venue contradicts."""
        with pytest.raises(OkxTransferBillRefused) as raised:
            okx_transfer_flow_rows([_bill(sub_type, bal_chg)])
        assert raised.value.reason == "direction_conflict"

    def test_a_sign_that_agrees_with_the_subtype_books_the_magnitude(self) -> None:
        rows = okx_transfer_flow_rows([_bill("12", "-500"), _bill("11", "300", bill_id="2")])
        (out_row,) = rows.stable_withdrawals
        (in_row,) = rows.stable_deposits
        assert out_row["amount"] == 500.0 and in_row["amount"] == 300.0

    @pytest.mark.parametrize("sub_type", ["11", "12"])
    def test_a_zero_amount_contributes_nothing(self, sub_type: str) -> None:
        assert okx_transfer_flow_rows([_bill(sub_type, "0")]) == OkxTransferRows()

    def test_an_empty_read_is_empty(self) -> None:
        assert okx_transfer_flow_rows([]) == OkxTransferRows()

    def test_usdc_is_stable_and_a_code_outside_the_stable_set_is_a_coin(self) -> None:
        stable = okx_transfer_flow_rows([_bill("11", "10", ccy="usdc")])
        assert [r["currency"] for r in stable.stable_deposits] == ["USDC"]
        for code in ("BTC", "ETH"):
            coin = okx_transfer_flow_rows([_bill("11", "10", ccy=code)])
            assert coin.stable_deposits == () and [r["currency"] for r in coin.coin_rows] == [code], (
                "a code the realized read does not value at par is never booked as dollars"
            )

    @pytest.mark.parametrize("code", ["USDE", "PYUSD", "USDB", "usde"])
    def test_a_stable_value_code_is_a_stable_row_valued_at_par(self, code: str) -> None:
        """Plan 264-05, CONTEXT "Stable set for transfers": a transfer follows the realized read's
        stable set (``is_stable_value``), so USDE, PYUSD and USDB are stable rows, not refused coin
        rows. They are stated in USD (the valuer and the price index key on ``STABLECOINS`` alone),
        with the venue's code kept as ``source_currency``; the amount is untouched. Plan 264-03
        shipped the narrower ``STABLECOINS`` test, which refused them as ``okx_transfer_non_usd``
        while a realized bill in the same currency was valued at par."""
        rows = okx_transfer_flow_rows(
            [_bill("11", "10", ccy=code), _bill("12", "-4", ccy=code, bill_id="2")]
        )
        assert rows.coin_rows == ()
        (deposit,) = rows.stable_deposits
        (withdrawal,) = rows.stable_withdrawals
        assert deposit["currency"] == "USD" and deposit["source_currency"] == code.upper()
        assert deposit["amount"] == 10.0 and withdrawal["amount"] == 4.0
        assert "amount_established" not in deposit, "a stable row never needs an amount basis"


class TestCoinRowsAndTheirAmountBasis:
    def test_a_btc_transfer_is_a_coin_row_not_a_stable_flow(self) -> None:
        rows = okx_transfer_flow_rows([_bill("11", "0.25", ccy="BTC", served_by="bills")])
        assert rows.stable_deposits == () and rows.stable_withdrawals == ()
        (coin,) = rows.coin_rows
        assert coin["currency"] == "BTC" and coin["amount"] == 0.25 and coin["type"] == "deposit"

    def test_the_seven_day_endpoint_always_establishes_the_amount(self) -> None:
        for finding in (True, False):
            with patch.object(tf, "ARCHIVE_BALCHG_IS_CCY_AMOUNT", finding):
                (coin,) = okx_transfer_flow_rows(
                    [_bill("11", "1", ccy="BTC", served_by="bills")]
                ).coin_rows
                assert coin["amount_established"] is True

    @pytest.mark.parametrize("served_by", ["bills_archive", None])
    def test_an_archive_or_untagged_row_follows_the_recorded_finding(self, served_by: str | None) -> None:
        for finding in (True, False):
            with patch.object(tf, "ARCHIVE_BALCHG_IS_CCY_AMOUNT", finding):
                (coin,) = okx_transfer_flow_rows(
                    [_bill("11", "1", ccy="BTC", served_by=served_by)]
                ).coin_rows
                assert coin["amount_established"] is finding, (
                    "the finding is read at call time, so the row follows it"
                )

    def test_the_recorded_finding_is_the_established_one(self) -> None:
        assert tf.ARCHIVE_BALCHG_IS_CCY_AMOUNT is True


class TestClassifierRefusals:
    def test_a_row_of_another_type_means_the_type_filter_was_ignored(self) -> None:
        with pytest.raises(OkxTransferBillRefused) as raised:
            okx_transfer_flow_rows([_bill("11", "500", bill_type="2")])
        assert raised.value.reason == "type_filter_ignored"

    def test_an_unknown_subtype_with_an_amount_refuses(self) -> None:
        with pytest.raises(OkxTransferBillRefused) as raised:
            okx_transfer_flow_rows([_bill("13", "500")])
        assert raised.value.reason == "unknown_subtype"

    def test_an_unknown_subtype_with_no_amount_is_nothing(self) -> None:
        assert okx_transfer_flow_rows([_bill("13", "0")]) == OkxTransferRows()

    @pytest.mark.parametrize(
        ("sub_type", "from_", "to"),
        [("11", "", "6"), ("12", "6", ""), ("11", "18", "6"), ("12", "6", "18"), ("11", "6", "6"), ("12", "6", "6")],
    )
    def test_a_contradicting_account_code_refuses(self, sub_type: str, from_: str, to: str) -> None:
        # Signed the way the venue signs it, so only the account code can be what refuses (a
        # positive subType 12 would refuse on its sign before the account side is read).
        signed = "500" if sub_type == "11" else "-500"
        with pytest.raises(OkxTransferBillRefused) as raised:
            okx_transfer_flow_rows([_bill(sub_type, signed, from_=from_, to=to)])
        assert raised.value.reason == "direction_conflict"

    @pytest.mark.parametrize(
        ("sub_type", "from_", "to"),
        [
            ("11", "", ""), ("12", "", ""), ("11", "6", "18"), ("12", "18", "6"), ("11", "6", ""),
            ("12", "", "6"),
            # Review 264 WR-01: a master<->sub-account move can be trading-to-trading, so the bill's
            # counterpart side is never a contradiction; only its OWN side is checked.
            ("11", "18", "18"), ("12", "18", "18"), ("11", "18", ""), ("12", "", "18"),
        ],
    )
    def test_a_blank_or_agreeing_account_code_passes(self, sub_type: str, from_: str, to: str) -> None:
        signed = "500" if sub_type == "11" else "-500"
        rows = okx_transfer_flow_rows([_bill(sub_type, signed, from_=from_, to=to)])
        assert len(rows.stable_deposits) + len(rows.stable_withdrawals) == 1

    @pytest.mark.parametrize(
        "overrides",
        [
            {"bal_chg": "nan"},
            {"bal_chg": "inf"},
            {"bal_chg": "abc"},
            {"bal_chg": ""},
            {"ts": "abc"},
            {"ts": ""},
            {"bill_id": ""},
            {"ccy": ""},
            {"ccy": "US DT"},
        ],
    )
    def test_an_unreadable_field_refuses_malformed(self, overrides: dict[str, str]) -> None:
        with pytest.raises(OkxTransferBillRefused) as raised:
            okx_transfer_flow_rows([_bill("11", **{"bal_chg": "500", **overrides})])
        assert raised.value.reason == "malformed"

    def test_a_missing_amount_key_refuses_malformed(self) -> None:
        row = _bill("11", "500")
        del row["balChg"]
        with pytest.raises(OkxTransferBillRefused) as raised:
            okx_transfer_flow_rows([row])
        assert raised.value.reason == "malformed"

    def test_one_bad_row_refuses_the_whole_read_and_nothing_is_dropped(self) -> None:
        with pytest.raises(OkxTransferBillRefused):
            okx_transfer_flow_rows([_bill("11", "500"), _bill("13", "9")])

    @pytest.mark.parametrize(
        "bill",
        [
            _bill("11", "500", bill_type="2", bill_id="7731", ts="1795100000123"),
            _bill("13", "88123", bill_id="7731", ts="1795100000123"),
            _bill("11", "88123", to="6", bill_id="7731", ts="1795100000123"),
            _bill("11", "nan", bill_id="7731", ts="1795100000123"),
            _bill("11", "88123", ccy="", bill_id="7731", ts="1795100000123"),
        ],
    )
    def test_no_refusal_text_carries_a_venue_value(self, bill: dict[str, str]) -> None:
        """T-264-14: a refusal holds the closed reason and a short subType label only, never an
        amount, a bill id or a timestamp."""
        with pytest.raises(OkxTransferBillRefused) as raised:
            okx_transfer_flow_rows([bill])
        text = str(raised.value)
        for venue_value in ("88123", "7731", "1795100000123", "500"):
            assert venue_value not in text
        # The only digits a text may hold are the short subType label ("11", "13": a bill-type code,
        # not a row's amount, id or timestamp); take it out and no digit is left at all.
        assert not any(c.isdigit() for c in re.sub(r"\(subType [0-9]{1,3}\)", "", text)), text

    def test_a_long_subtype_is_not_named(self) -> None:
        with pytest.raises(OkxTransferBillRefused) as raised:
            okx_transfer_flow_rows([_bill("123456789", "5")])
        assert "123456789" not in str(raised.value)


# --- the walk --------------------------------------------------------------------------------------

# 2026-11-20T12:00:00Z, the pinned clock (the constants below are the ones tests/test_okxtrades_walk.py
# derives; 14 seven-day windows from the reach start).
NOW_MS = 1795176000000
DAY_MS = 86_400_000
WEEK_MS = 604_800_000
REACH_START_MS = 1787097600000  # 2026-08-19T00:00:00Z
LIVE_FLOOR_MS = 1794614400000  # 2026-11-14T00:00:00Z, the oldest instant /account/bills serves


class _Spy:
    def __init__(self, inner: OkxBillsArchive, log: list[tuple[str, dict[str, str]]], name: str) -> None:
        self.inner, self.log, self.name = inner, log, name

    async def __call__(self, params: dict[str, str]) -> dict[str, Any]:
        self.log.append((self.name, dict(params)))
        return await self.inner(params)


class _Exchange:
    id = "okx"
    rateLimit = 0

    def __init__(self, live: Any, archive: Any) -> None:
        self.private_get_account_bills = live
        self.private_get_account_bills_archive = archive


def _exchange(rows: list[dict[str, str]]) -> tuple[_Exchange, list[tuple[str, dict[str, str]]]]:
    log: list[tuple[str, dict[str, str]]] = []
    live = OkxBillsArchive(rows, reach_floor_ms=LIVE_FLOOR_MS)
    archive = OkxBillsArchive(rows)
    return _Exchange(_Spy(live, log, "bills"), _Spy(archive, log, "archive")), log


def _swap(bill_id: int, ts: int, pnl: str = "1") -> dict[str, str]:
    return okx_bill(bill_id, ts, "USDT", "10000", pnl, inst_type="SWAP", pnl=pnl, fee="0")


def _transfer(bill_id: int, ts: int, bal_chg: str = "-100", *, ccy: str = "USDT") -> dict[str, str]:
    row = okx_bill(bill_id, ts, ccy, "10000", bal_chg, bill_type="1", inst_type="", sub_type="12")
    row["from"], row["to"] = "18", "6"
    return row


@pytest.fixture(autouse=True)
def _pinned_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(ex, "_now_ms", lambda: NOW_MS, raising=False)


async def _read(
    exchange: _Exchange, since_ms: int | None = None, **kwargs: Any
) -> tuple[list[dict[str, Any]], dict[str, Any], tuple[dict[str, Any], ...] | None]:
    ex.get_and_clear_last_dq_flags()
    ex.get_and_clear_last_okx_transfer_read()
    rows = await fetch_daily_pnl(exchange, since_ms, **kwargs)  # type: ignore[arg-type]
    return rows, ex.get_and_clear_last_dq_flags(), ex.get_and_clear_last_okx_transfer_read()


# Window starts (UTC midnights): window i starts at REACH_START_MS + i * WEEK_MS, i = 0..13.
WINDOW_3_START = REACH_START_MS + 2 * WEEK_MS  # an archive-only window
WINDOW_13_START = REACH_START_MS + 12 * WEEK_MS  # 2026-11-11, the window that straddles the live floor
WINDOW_14_START = REACH_START_MS + 13 * WEEK_MS  # 2026-11-18, live-only


class TestTheTypedPass:
    async def test_w1_the_opted_in_walk_returns_every_transfer_bill_tagged_by_endpoint(self) -> None:
        old = _transfer(101, WINDOW_3_START + 3_600_000, "-5")
        straddle = _transfer(102, LIVE_FLOOR_MS + 3_600_000, "7")
        newest = _transfer(103, WINDOW_14_START + 3_600_000, "-9")
        swap = _swap(104, WINDOW_14_START + 7_200_000)
        exchange, _log = _exchange([old, straddle, newest, swap])

        with_rows, _flags, transfers = await _read(exchange, okx_transfers=True)
        exchange2, _log2 = _exchange([old, straddle, newest, swap])
        without_rows, _flags2, _none = await _read(exchange2)

        assert transfers is not None
        assert {r["billId"]: r["_served_by"] for r in transfers} == {
            "101": "bills_archive", "102": "bills", "103": "bills",
        }
        assert {r["billId"]: r["balChg"] for r in transfers} == {"101": "-5", "102": "7", "103": "-9"}
        assert with_rows == without_rows, "the typed pass must not change the realized records"

    async def test_w1b_a_completed_walk_with_no_transfer_bill_holds_an_empty_tuple(self) -> None:
        exchange, _log = _exchange([_swap(1, WINDOW_14_START + 3_600_000)])
        _rows, _flags, transfers = await _read(exchange, okx_transfers=True)
        assert transfers == (), "an opted-in walk that completed always sets the channel"

    async def test_w2_without_the_keyword_no_request_carries_type_and_the_channel_stays_none(self) -> None:
        exchange, log = _exchange([_transfer(101, WINDOW_14_START + 3_600_000), _swap(2, WINDOW_14_START + 1)])
        _rows, _flags, transfers = await _read(exchange)
        assert transfers is None
        assert log and all("type" not in params and "instType" in params for _e, params in log)

    async def test_w3_a_typed_window_that_hits_the_cap_stops_the_walk_with_the_existing_flag(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(ex, "OKX_BILLS_PAGE_CAP", 1)
        monkeypatch.setattr(ex, "OKX_ARCHIVE_PAGE_CAP", 1)
        early = _transfer(101, REACH_START_MS + 3_600_000)  # window 1, complete
        full_window = [_transfer(1_000 + i, WINDOW_3_START + 3_600_000 + i) for i in range(100)]
        after = _transfer(5_000, WINDOW_14_START + 3_600_000)  # never reached
        exchange, log = _exchange([early, *full_window, after])

        _rows, flags, transfers = await _read(exchange, okx_transfers=True)

        assert flags.get("daily_pnl_truncated_okx") is True
        assert transfers is not None
        assert {r["billId"] for r in transfers} == {"101"}, (
            "only the rows of windows that completed are kept; the capped window and later ones are not"
        )
        assert all(int(p["begin"]) + 1 <= WINDOW_3_START for _e, p in log), (
            "no window after the capped one is requested"
        )

    async def test_w4_a_transfer_served_by_both_endpoints_appears_once_from_the_seven_day_one(self) -> None:
        both = _transfer(201, LIVE_FLOOR_MS + 3_600_000)
        exchange, log = _exchange([both])
        _rows, _flags, transfers = await _read(exchange, okx_transfers=True)
        assert transfers is not None
        assert [(r["billId"], r["_served_by"]) for r in transfers] == [("201", "bills")]
        served = {e for e, p in log if p.get("type") == "1" and int(p["begin"]) + 1 == WINDOW_13_START}
        assert served == {"bills", "archive"}, "the straddling window reads both endpoints"

    async def test_w5_a_coin_transfer_does_not_trip_the_realized_non_usd_census(self) -> None:
        exchange, _log = _exchange([_transfer(301, WINDOW_14_START + 3_600_000, "0.5", ccy="BTC")])
        rows, flags, transfers = await _read(exchange, okx_transfers=True)
        assert "daily_pnl_non_usd_okx" not in flags
        assert rows == []
        assert transfers is not None and [r["ccy"] for r in transfers] == ["BTC"]

    async def test_w6_the_typed_pass_costs_one_request_per_window_and_endpoint(self) -> None:
        """The whole-reach walk of ``tests/test_okxtrades_walk.py`` makes 12 x 4 + 8 + 4 = 60
        requests (12 archive-only windows, one straddling the live floor, one live-only, each route
        read once per instType). The typed pass adds one request per (window, endpoint) the walk
        routes, derived here from the routing rule: 12 archive-only + 2 for the straddling window +
        1 live-only = 15, a ratio of 1.25 to the base walk."""
        base_exchange, base_log = _exchange([])
        await _read(base_exchange)
        typed_exchange, typed_log = _exchange([])
        _r, _f, transfers = await _read(typed_exchange, okx_transfers=True)

        windows = [(REACH_START_MS + i * WEEK_MS, min(REACH_START_MS + (i + 1) * WEEK_MS, NOW_MS)) for i in range(14)]
        assert windows[-1][1] == NOW_MS
        routes = sum(
            (1 if end > LIVE_FLOOR_MS else 0) + (1 if start < LIVE_FLOOR_MS else 0) for start, end in windows
        )
        assert routes == 12 + 2 + 1
        assert len(base_log) == 12 * 4 + 8 + 4 == 60
        assert len(typed_log) == 60 + routes == 75
        assert len(typed_log) / len(base_log) == pytest.approx(1.25)
        typed = [p for _e, p in typed_log if "type" in p]
        assert len(typed) == routes
        assert all(p["type"] == "1" and "instType" not in p for p in typed)
        assert transfers == ()
