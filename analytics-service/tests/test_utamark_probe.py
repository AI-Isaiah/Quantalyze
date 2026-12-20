"""Phase 301 UTAMARK plan 01 - tests for ``scripts/utamark_probe.py``.

The probe decides WHY Bybit's ``totalWalletBalance`` and our own priced wallet disagree for the
live key whose nightly mark is refused with ``uta_wallet_mismatch``. It runs once on the Railway
backfill worker with a decrypted production key, and its output is pasted into a tracked file in a
public repo. Nothing here touches a venue or a database: the venue is a fake that answers in
Bybit's own wire shape (every amount a STRING, the flags JSON booleans), and ccxt's REAL
``parse_balance`` turns that reply into ``total`` exactly as it does on the worker.

Why each group matters (Rule 9):
  * the tracer and the pricing gate (G4): the probe has to price our wallet the way the gate does.
    A view that cannot answer ``fetch_ticker`` makes ``_price_wallet_totals`` read the coin under
    test as unpriced and the whole comparison measures "Bybit vs stable coins only"; the test
    fails the day the view loses that method.
  * the snapshot gate (G5): every venue GET goes out once and the gate replay is served from the
    memo. A second read would be a second INSTANT, so the printed ratios and the gate token could
    describe different moments; a failed read must replay, never be retried.
  * the verdict table (G3): one synthetic response per token, in the table's order. A token that
    no test visits is a verdict nobody checked, and the table decides what the fix plans do.
  * redaction (G1): the output goes into a public repo. ``assert_sanitized`` never looks at
    numbers, so the bounds live in the validators, and each bound has a row that plants a number
    the unbounded analogue would accept.
  * read-only (G2): the probe runs on a PRODUCTION key. The view and the source pin each have to
    be able to fail, or they prove nothing.
  * fingerprint (G6): the orchestrator compares the deployed line with the reviewed one; a line
    that does not move when the record changes would pass a stale deploy.
  * the gate-replay tripwire: the probe must measure what the gate measures; a disagreement is a
    reading and an exit 1, never a quiet pass.
"""
from __future__ import annotations

import asyncio
import copy
import json
import re
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import ccxt
import ccxt.async_support as ccxt_async
import pytest

import scripts.utamark_probe as up
from scripts.bybit_upnl_probe import FIELD_ABSENT
from services.equity_reconstruction import _price_wallet_totals
from services.okx_bills_chain import CallCeilingReached

_PROBE_SRC = Path(up.__file__).read_text(encoding="utf-8")

_RUN_AT = datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc)
_RUN_DATE = "2026-12-20"

_VENUE_MESSAGE = "venue-said-boom-secret-123"
_PLANTED_AMOUNT = 98765.4321

_KEY_ONE = "fake-key-id-one"
_USER_ONE = "fake-user-id-one"
_CIPHER = "planted-cipher-text-zzz"


# ---------------------------------------------------------------------------
# The venue fake: Bybit's wire shape, the real ccxt parser, every call recorded.
# ---------------------------------------------------------------------------

# Every figure below is invented. Base: USDT w 25,000 (usdValue 24,990); BTC w 2.5, our ticker
# last 50,000, one tier band 0..infinity at 0.98. Our wallet = 25,000 + 2.5 x 50,000 = 150,000, so
# the gate tolerance = max(1, 0.005 x 150,000) = 750.
_BASE_SPEC: dict[str, Any] = {
    "twb": "147539",  # = 24,990 + 0.98 x 125,050
    "btc_u": "125050",
    "btc_switch": True,
    "eth": False,
    "usdt_only": False,
    "ratio": "0.98",
    "tier_error": False,
    "ticker_fail": frozenset(),
}

#: One synthetic response per verdict token, in the plan's table order (id = expected token).
#: ``(gate_outcome, twb_vs_ours_all, implied_haircut_non_stable)`` are typed from the plan table.
_ROWS: dict[str, dict[str, Any]] = {
    "agreement": {"twb": "150040"},
    "collateral_ratio_haircut": {},
    "collateral_switch_exclusion": {"twb": "24990", "btc_switch": False},
    "exclusion_and_haircut": {"eth": True},
    "index_basis": {"twb": "152240", "btc_u": "127250", "ratio": "1.0"},
    "haircut_and_index_basis": {"twb": "145285", "btc_u": "122750"},
    "tier_unread": {"tier_error": True},
    "our_wallet_unpriced": {"ticker_fail": frozenset({"BTC"})},
    "no_non_stable_coin": {"twb": "24990", "usdt_only": True},
    "unexplained": {"twb": "100000"},
    "unmeasured": {"twb": None},
}


def _spec(row: str = "collateral_ratio_haircut", **over: Any) -> dict[str, Any]:
    return {**_BASE_SPEC, **_ROWS.get(row, {}), **over}


def _coin(
    code: str, w: str, e: str, u: str, *, switch: bool = True, margin: bool = True, borrow: str = "0"
) -> dict[str, Any]:
    """A V5 coin row as Bybit sends it: amounts are strings, the two flags are JSON booleans."""
    return {
        "coin": code,
        "walletBalance": w,
        "equity": e,
        "usdValue": u,
        "borrowAmount": borrow,
        "marginCollateral": margin,
        "collateralSwitch": switch,
    }


def _planted(spec: dict[str, Any]) -> str | None:
    value = spec.get("planted")
    return None if value is None else str(value)


def _raw_reply(spec: dict[str, Any]) -> dict[str, Any]:
    planted = _planted(spec)
    upl = float(spec.get("upl", 0))
    # Open profit sits in the USDT coin's EQUITY (walletBalance + UPL); Bybit's usdValue is equity
    # times its own price (0.9996), so the raw usdValue is on the equity basis, not the wallet's.
    usdt = (
        _coin("USDT", "25000", str(25000 + upl), str(round((25000 + upl) * 0.9996, 4)))
        if upl
        else _coin("USDT", "25000", "25000", "24990")
    )
    coins = [usdt]
    if not spec["usdt_only"]:
        coins.append(_coin("BTC", "2.5", "2.5", spec["btc_u"], switch=spec["btc_switch"]))
    if spec["eth"]:
        coins.append(_coin("ETH", "10", "10", "30000", switch=False))
    if spec.get("btc_flags_missing"):
        for flag in ("marginCollateral", "collateralSwitch"):
            coins[1].pop(flag)  # Bybit sent no flag for BTC: unknown, neither on nor off
    if spec.get("dust"):
        # A dust coin with no ticker, collateral off: Bybit sizes it at 0.02 USD.
        coins.append(_coin("XYZ", "3", "3", "0.02", switch=False))
    twb = spec["twb"]
    entry: dict[str, Any] = {
        "accountType": "UNIFIED",
        "totalEquity": twb if twb is not None else "150040",
        "totalMarginBalance": twb if twb is not None else "150040",
        "totalPerpUPL": "0",
        "coin": coins,
    }
    if upl and twb is not None:
        entry["totalEquity"] = str(sum(float(c["usdValue"]) for c in coins))  # = sum of usdValue
        entry["totalMarginBalance"] = str(float(twb) + upl)
        entry["totalPerpUPL"] = str(upl)
    if twb is not None:
        entry["totalWalletBalance"] = twb
    if planted is not None:
        for key in ("totalEquity", "totalMarginBalance", "totalWalletBalance"):
            entry[key] = planted
        for row in coins:
            for key in ("walletBalance", "equity", "usdValue"):
                row[key] = planted
    return {"retCode": 0, "retMsg": "OK", "result": {"list": [entry]}}


def _tier_reply(spec: dict[str, Any]) -> dict[str, Any]:
    rows = [
        {
            "currency": "BTC",
            "collateralRatioList": [{"minQty": "0", "maxQty": "", "collateralRatio": spec["ratio"]}],
        },
        {  # a row for a coin the key does not hold: selection is by currency
            "currency": "SOL",
            "collateralRatioList": [{"minQty": "0", "maxQty": "", "collateralRatio": "0.5"}],
        },
    ]
    if spec["eth"] and not spec.get("eth_no_tier"):
        rows.append(
            {
                "currency": "ETH",
                "collateralRatioList": [{"minQty": "0", "maxQty": "", "collateralRatio": "0.9"}],
            }
        )
    return {"retCode": 0, "result": {"list": rows}}


def _collateral_info_reply(spec: dict[str, Any]) -> dict[str, Any]:
    rows = [{"currency": c["coin"], "marginCollateral": c.get("marginCollateral"), "collateralSwitch": c.get("collateralSwitch")}
            for c in _raw_reply(spec)["result"]["list"][0]["coin"]]
    return {"retCode": 0, "result": {"list": rows}}


async def _parse_with_real_ccxt(raw: dict[str, Any]) -> dict[str, Any]:
    """ccxt's REAL ``bybit.parse_balance`` on a credential-free client, closed in ``finally``."""
    client = ccxt_async.bybit({})
    try:
        return client.parse_balance(copy.deepcopy(raw))  # type: ignore[no-any-return]
    finally:
        await client.close()


class _UtaVenue:
    """A Bybit UTA fake that counts every call. Every method name is a real ccxt name."""

    id = "bybit"
    rateLimit = 0

    def __init__(self, spec: dict[str, Any] | None = None, **faults: Any) -> None:
        self.spec = _spec() if spec is None else spec
        self.faults = faults
        self.calls: dict[str, list[tuple[Any, ...]]] = defaultdict(list)
        self.tickers = {"BTC": 50000.0, "ETH": 3000.0}

    @property
    def total_calls(self) -> int:
        return sum(len(v) for v in self.calls.values())

    def _maybe_raise(self, name: str) -> None:
        fault = self.faults.get(name)
        if fault is not None:
            raise fault

    async def fetch_balance(self) -> dict[str, Any]:
        self.calls["fetch_balance"].append(())
        self._maybe_raise("fetch_balance")
        if self.faults.get("hang"):
            await asyncio.sleep(3600)
        parsed = await _parse_with_real_ccxt(_raw_reply(self.spec))
        if self.faults.get("no_total"):
            parsed.pop("total")
        return parsed

    async def privateGetV5AccountInfo(self, params: Any = None) -> dict[str, Any]:  # noqa: N802
        self.calls["privateGetV5AccountInfo"].append(())
        self._maybe_raise("account_info")
        return {"retCode": 0, "retMsg": "OK", "result": {"unifiedMarginStatus": 6, "marginMode": "REGULAR_MARGIN"}}

    async def privateGetV5AccountCollateralInfo(self, params: Any = None) -> dict[str, Any]:  # noqa: N802
        self.calls["privateGetV5AccountCollateralInfo"].append(())
        self._maybe_raise("collateral_info")
        return _collateral_info_reply(self.spec)

    async def publicGetV5SpotMarginTradeCollateral(self, params: Any = None) -> dict[str, Any]:  # noqa: N802
        self.calls["publicGetV5SpotMarginTradeCollateral"].append(())
        if self.spec["tier_error"]:
            raise ccxt.ExchangeError(_VENUE_MESSAGE)
        self._maybe_raise("tier")
        return _tier_reply(self.spec)

    async def fetch_ticker(self, symbol: str, params: Any = None) -> dict[str, Any]:
        self.calls["fetch_ticker"].append((symbol,))
        asset = symbol.split("/")[0]
        if asset in self.spec["ticker_fail"]:
            raise ccxt.ExchangeError(_VENUE_MESSAGE)
        return {"last": self.tickers[asset]}  # a FLOAT: a numeric string is not a usable price

    # Write stubs: the view must never reach them; a hit is recorded.
    async def private_post_v5_order_create(self, *_a: Any) -> dict[str, Any]:
        self.calls["WRITE"].append(("private_post_v5_order_create",))
        return {}

    async def create_order(self, *_a: Any) -> dict[str, Any]:
        self.calls["WRITE"].append(("create_order",))
        return {}

    async def withdraw(self, *_a: Any) -> dict[str, Any]:
        self.calls["WRITE"].append(("withdraw",))
        return {}

    async def transfer(self, *_a: Any) -> dict[str, Any]:
        self.calls["WRITE"].append(("transfer",))
        return {}

    async def cancel_order(self, *_a: Any) -> dict[str, Any]:
        self.calls["WRITE"].append(("cancel_order",))
        return {}

    async def edit_order(self, *_a: Any) -> dict[str, Any]:
        self.calls["WRITE"].append(("edit_order",))
        return {}


# ---------------------------------------------------------------------------
# The database harness: ``run()`` reaches for seven things, patched in one place and recorded.
# ---------------------------------------------------------------------------


class _FakeQuery:
    def __init__(self, data: list[dict[str, Any]], owner: _FakeSupabase) -> None:
        self._data = data
        self._owner = owner
        self._filters: list[Any] = []

    def select(self, *_a: Any, **_k: Any) -> _FakeQuery:
        self._owner.selects += 1
        return self

    def in_(self, column: str, values: list[Any]) -> _FakeQuery:
        self._filters.append(lambda r: r.get(column) in values)
        return self

    def order(self, column: str, **_k: Any) -> _FakeQuery:
        self._owner.orders.append(column)
        self._data = sorted(self._data, key=lambda r: str(r.get(column)))
        return self

    def execute(self) -> Any:
        return SimpleNamespace(data=[dict(r) for r in self._data if all(f(r) for f in self._filters)])

    def insert(self, *_a: Any, **_k: Any) -> _FakeQuery:
        self._owner.writes.append("insert")
        return self


class _FakeSupabase:
    def __init__(self, key_rows: list[dict[str, Any]]) -> None:
        self._key_rows = key_rows
        self.tables_touched: list[str] = []
        self.writes: list[str] = []
        self.selects = 0
        self.orders: list[str] = []

    def table(self, name: str) -> _FakeQuery:
        self.tables_touched.append(name)
        return _FakeQuery(self._key_rows, self)


def _key_row(key_id: str = _KEY_ONE, **o: Any) -> dict[str, Any]:
    row = {
        "id": key_id, "user_id": _USER_ONE, "exchange": "bybit", "is_active": True,
        "disconnected_at": None, "sync_status": "complete", "created_at": "2026-01-01T00:00:00+00:00",
        "api_key_encrypted": _CIPHER,
    }
    row.update(o)
    return row


class _Harness:
    def __init__(self, key_rows: list[dict[str, Any]], clients: list[Any]) -> None:
        self.supabase = _FakeSupabase(key_rows)
        self.clients = list(clients)
        self.decrypted: list[Any] = []
        self.closed: list[Any] = []

    def install(self, monkeypatch: pytest.MonkeyPatch) -> None:
        async def _db_execute(fn: Any) -> Any:
            return fn()

        def _decrypt(row: dict[str, Any], _kek: bytes) -> tuple[str, str, None]:
            self.decrypted.append(row.get("id"))
            return ("fake-k", "fake-s", None)

        def _make_client(_venue: str, *_a: Any) -> Any:
            return self.clients[len(self.decrypted) - 1]

        async def _aclose(exchange: Any) -> None:
            self.closed.append(exchange)

        monkeypatch.setattr(up, "_utc_now", lambda: _RUN_AT)
        monkeypatch.setattr("services.db.get_supabase", lambda: self.supabase)
        monkeypatch.setattr("services.db.db_execute", _db_execute)
        monkeypatch.setattr("services.encryption.get_kek", lambda: b"fake-kek")
        monkeypatch.setattr("services.encryption.decrypt_credentials", _decrypt)
        monkeypatch.setattr("services.job_worker._make_exchange_client", _make_client)
        monkeypatch.setattr("services.exchange.aclose_exchange", _aclose)


def _lines(capsys: pytest.CaptureFixture[str]) -> tuple[list[dict[str, Any]], str]:
    captured = capsys.readouterr()
    return [json.loads(line) for line in captured.out.splitlines() if line.strip()], captured.err


# ---------------------------------------------------------------------------
# Task 1: the tracer, and the pricing and snapshot gates.
# ---------------------------------------------------------------------------


async def test_tracer_one_haircut_key_prints_its_record_and_a_summary(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # One eligible key, the haircut-shaped venue: Bybit's wallet 147,539 against our priced wallet
    # 150,000. (147,539 - 150,000) / 150,000 = -0.016406, three significant figures -0.0164.
    venue = _UtaVenue(_spec("collateral_ratio_haircut"))
    harness = _Harness([_key_row()], [venue])
    harness.install(monkeypatch)

    exit_code = await up.run()

    records, err = _lines(capsys)
    assert [r["record"] for r in records] == ["key", "summary"]
    key, summary = records
    assert exit_code == up.EXIT_OK
    assert key["key"] == "k1" and key["measured"] is True and key["unmeasurable_reason"] == "none"
    assert key["gate_outcome"] == "uta_wallet_mismatch"
    assert key["gate_mismatch"] is True and key["gate_replay_consistent"] is True
    assert key["twb_vs_ours_all"] == -0.0164
    assert key["our_wallet_unpriced"] is False
    assert (key["coins_stable"], key["coins_btc"], key["coins_other_non_stable"]) == (1, 1, 0)
    assert key["tier_read"] == "ok"
    assert key["verdict"] == "collateral_ratio_haircut"
    assert summary["keys"] == 1 and summary["keys_measured"] == 1
    assert summary["gate_refused_by_mismatch"] == 1
    assert summary["verdict_collateral_ratio_haircut"] == 1
    # Decrypted once, client closed once, nothing written, only the key table read.
    assert harness.decrypted == [_KEY_ONE]
    assert harness.closed == [venue]
    assert harness.supabase.writes == []
    assert harness.supabase.tables_touched == ["api_keys"]
    assert venue.calls["WRITE"] == []
    blob = json.dumps(records) + err
    for needle in (_KEY_ONE, _USER_ONE, _CIPHER, "fake-k", "fake-s"):
        assert needle not in blob


async def test_our_wallet_prices_the_non_stable_coin() -> None:
    # G4: the view resolves its own counted fetch_ticker, so BTC is PRICED, not silently unpriced.
    # 25,000 + 2.5 x 50,000 = 150,000.
    venue = _UtaVenue(_spec())
    view = up.UtaReadView(venue, 30)

    total, unpriced = await _price_wallet_totals(view, {"USDT": 25000.0, "BTC": 2.5})

    assert total == 150000.0
    assert not unpriced
    assert venue.calls["fetch_ticker"] == [("BTC/USDT",)]


async def test_a_failed_ticker_reads_our_wallet_unpriced() -> None:
    # G4: a ticker that raises (its message is planted) is a named gap, never a measured zero.
    venue = _UtaVenue(_spec("our_wallet_unpriced"))
    view = up.UtaReadView(venue, 30)

    values = await up.measure_key(view)

    assert values["our_wallet_unpriced"] is True
    assert values["verdict"] == "our_wallet_unpriced"
    assert values["twb_vs_ours_all"] == FIELD_ABSENT
    assert values["gate_mismatch"] == FIELD_ABSENT
    assert values["gate_outcome"] == "wallet_unpriced"
    assert _VENUE_MESSAGE not in json.dumps(values)


async def test_each_venue_read_goes_out_once_and_a_failure_replays() -> None:
    # G5: after the probe's own reads AND the gate replay the venue saw each GET exactly once.
    venue = _UtaVenue(_spec())
    view = up.UtaReadView(venue, 30)

    await up.measure_key(view)

    assert {k: len(v) for k, v in venue.calls.items()} == {
        "fetch_balance": 1,
        "privateGetV5AccountInfo": 1,
        "privateGetV5AccountCollateralInfo": 1,
        "publicGetV5SpotMarginTradeCollateral": 1,
        "fetch_ticker": 1,
    }

    # A failed read replays: the venue still saw ONE account-info call, the probe reads the
    # account as unread, and the gate got the replayed exception (balance_error), not a retry.
    failing = _UtaVenue(_spec(), account_info=ccxt.ExchangeError(_VENUE_MESSAGE))
    failing_view = up.UtaReadView(failing, 30)

    values = await up.measure_key(failing_view)

    assert len(failing.calls["privateGetV5AccountInfo"]) == 1
    assert values["uta2"] == FIELD_ABSENT
    assert values["gate_outcome"] == "balance_error"
    assert _VENUE_MESSAGE not in json.dumps(values)


@pytest.mark.parametrize(
    "row, outcome",
    [("agreement", "marked"), ("collateral_ratio_haircut", "uta_wallet_mismatch")],
)
async def test_the_gate_replay_agrees_with_the_probe_mismatch(row: str, outcome: str) -> None:
    venue = _UtaVenue(_spec(row))
    view = up.UtaReadView(venue, 30)

    values = await up.measure_key(view)

    assert values["gate_outcome"] == outcome
    assert values["gate_mismatch"] is (outcome == "uta_wallet_mismatch")
    assert values["gate_replay_consistent"] is True
    # The probe's own reads are four GETs plus one ticker; the gate replay added none.
    assert venue.total_calls == 5


# ---------------------------------------------------------------------------
# Task 2: G3, the verdict table. One synthetic response per token, in the plan's table order.
# ---------------------------------------------------------------------------

#: (row id = expected token, gate_outcome, twb_vs_ours_all, implied_haircut_non_stable,
#:  gate_replay_consistent). Each figure is typed from the plan's table, its arithmetic beside it.
_VERDICT_ROWS = [
    # twb 150,040, ours 150,000: (150,040 - 150,000) / 150,000 = 0.000267; implied: all of BTC's
    # usdValue 125,050 is in the total: (125,050 - (150,040 - 24,990)) / 125,050 = 0
    ("agreement", "marked", 0.000267, 0.0, True),
    # twb 147,539 = 24,990 + 0.98 x 125,050: (147,539 - 150,000) / 150,000 = -0.0164;
    # implied: (125,050 - (147,539 - 24,990)) / 125,050 = 2,501 / 125,050 = 0.02
    ("collateral_ratio_haircut", "uta_wallet_mismatch", -0.0164, 0.02, True),
    # twb 24,990: (24,990 - 150,000) / 150,000 = -0.833; BTC is out of the total entirely: 1.0
    ("collateral_switch_exclusion", "uta_wallet_mismatch", -0.833, 1.0, True),
    # ours 180,000 (ETH 10 x 3,000 added): (147,539 - 180,000) / 180,000 = -0.18;
    # implied: (155,050 - (147,539 - 24,990)) / 155,050 = 32,501 / 155,050 = 0.21
    ("exclusion_and_haircut", "uta_wallet_mismatch", -0.18, 0.21, True),
    # twb 152,240 = 24,990 + 127,250: (152,240 - 150,000) / 150,000 = 0.0149; no haircut: 0
    ("index_basis", "uta_wallet_mismatch", 0.0149, 0.0, True),
    # twb 145,285 = 24,990 + 0.98 x 122,750: (145,285 - 150,000) / 150,000 = -0.0314;
    # implied: (122,750 - (145,285 - 24,990)) / 122,750 = 2,455 / 122,750 = 0.02
    ("haircut_and_index_basis", "uta_wallet_mismatch", -0.0314, 0.02, True),
    # the haircut-shaped venue, but the tier list read failed: same figures as the haircut row
    ("tier_unread", "uta_wallet_mismatch", -0.0164, 0.02, True),
    # BTC has no price: our wallet is a known undercount, so no comparison reads; implied 0.02
    ("our_wallet_unpriced", "wallet_unpriced", FIELD_ABSENT, 0.02, FIELD_ABSENT),
    # USDT only: (24,990 - 25,000) / 25,000 = -0.0004; no non-stable coin, no implied haircut
    ("no_non_stable_coin", "marked", -0.0004, FIELD_ABSENT, True),
    # twb 100,000: (100,000 - 150,000) / 150,000 = -0.333; implied: 50,040 / 125,050 = 0.4
    ("unexplained", "uta_wallet_mismatch", -0.333, 0.4, True),
    # the entry carries no totalWalletBalance: nothing that needs it is a reading
    ("unmeasured", "uta_totals_unreadable", FIELD_ABSENT, FIELD_ABSENT, FIELD_ABSENT),
]


@pytest.mark.parametrize(
    "row, gate_outcome, twb_vs_ours, implied, consistent",
    _VERDICT_ROWS,
    ids=[r[0] for r in _VERDICT_ROWS],
)
async def test_the_verdict_table(
    row: str, gate_outcome: str, twb_vs_ours: Any, implied: Any, consistent: Any
) -> None:
    # The snapshot comes from the real snapshot code over a venue that answers in Bybit's wire
    # shape, so the gate token below is the GATE'S answer, not a field typed into the test.
    view = up.UtaReadView(_UtaVenue(_spec(row)), 30)

    comps = up.components_from_snapshot(await up.take_snapshot(view))

    assert comps["verdict"] == row
    assert row in up.VERDICTS
    assert comps["gate_outcome"] == gate_outcome
    assert comps["twb_vs_ours_all"] == twb_vs_ours
    assert comps["implied_haircut_non_stable"] == implied
    assert comps["gate_replay_consistent"] == consistent


async def test_open_profit_does_not_turn_a_true_haircut_into_unexplained() -> None:
    # CR-01. The haircut-shaped venue (BTC counted at exactly 0.98), but the account also holds
    # open profit of 9,000 (6 % of our wallet, 15x the near() tolerance): the USDT coin's EQUITY
    # and usdValue carry it, totalWalletBalance does not. The haircut is as true as in the table's
    # row, so the verdict must still be the haircut and the implied haircut still 0.02. Mixing the
    # equity-basis usdValue with the wallet-basis total read 'unexplained' and 0.0923 here.
    view = up.UtaReadView(_UtaVenue(_spec("collateral_ratio_haircut", upl=9000)), 30)

    comps = up.components_from_snapshot(await up.take_snapshot(view))

    assert comps["verdict"] == "collateral_ratio_haircut"
    assert comps["implied_haircut_non_stable"] == 0.02
    assert comps["agrees_tiered_all"] is True
    # Q1's own readings stay on the raw usdValue: it sums to totalEquity, and the open profit is
    # what the second reading adds on top (so it is NOT zero).
    assert comps["usd_sum_vs_total_equity"] == 0.0
    assert comps["usd_sum_plus_perp_upl_vs_total_equity"] != 0.0
    assert comps["usd_sum_plus_perp_upl_vs_total_equity"] != FIELD_ABSENT


async def test_a_dust_sized_unpriced_coin_is_dropped_as_the_gate_drops_it() -> None:
    # WR-01 / SF-H1. The haircut venue plus one dust coin (0.02 USD, far under 0.1 % of
    # totalEquity) that has no ticker. The gate drops it from the unpriced set and refuses by
    # mismatch, which is what PROD records; the probe must read the same: priced, compared, and a
    # replay that agrees. Without the drop it read 'unpriced' with every comparison field-absent
    # and the tripwire silent.
    venue = _UtaVenue(_spec("collateral_ratio_haircut", dust=True, ticker_fail=frozenset({"XYZ"})))
    view = up.UtaReadView(venue, 30)

    comps = up.components_from_snapshot(await up.take_snapshot(view))

    assert comps["gate_outcome"] == "uta_wallet_mismatch"
    assert comps["our_wallet_unpriced"] is False
    assert comps["twb_vs_ours_all"] == -0.0164
    assert comps["gate_replay_consistent"] is True
    # An off dust coin has no tier row, so it does not cost the verdict its tier inputs (the
    # readings over ALL non-stable coins are unread, R2-SF-M2, but the on-coins' model stands).
    assert comps["tier_haircut_non_stable"] == FIELD_ABSENT
    assert comps["verdict"] == "exclusion_and_haircut"


async def test_an_unknown_collateral_flag_is_not_read_as_off() -> None:
    # SF-M3. Bybit sent no flags for BTC. The probe used to treat the unknown as off in the
    # exclusion readings (BTC dropped from the collateral wallet, 0 coins off) and as on in the
    # verdict (no coin off, so the haircut arm fired). An unread switch decides nothing.
    view = up.UtaReadView(_UtaVenue(_spec("collateral_ratio_haircut", btc_flags_missing=True)), 30)

    comps = up.components_from_snapshot(await up.take_snapshot(view))

    assert comps["verdict"] == "unmeasured"
    assert comps["non_stable_collateral_off"] == FIELD_ABSENT
    assert comps["twb_vs_ours_collateral"] == FIELD_ABSENT
    assert comps["agrees_excluding_off"] == FIELD_ABSENT
    assert comps["agrees_tiered_excluding_off"] == FIELD_ABSENT
    assert comps["btc_collateral_switch"] == FIELD_ABSENT
    # The readings that need no flag are still printed.
    assert comps["twb_vs_ours_all"] == -0.0164


async def test_an_unreadable_wallet_total_is_not_a_zero_wallet() -> None:
    # SF-M4. The balance reply has no usable "total". Our wallet was read as 0 with nothing
    # unpriced, so the verdict was still a haircut, a basis or an exclusion against a wallet that
    # was never read. An unread wallet is not a reading: the comparison is field-absent and the
    # verdict is unmeasured.
    view = up.UtaReadView(_UtaVenue(_spec("collateral_ratio_haircut"), no_total=True), 30)

    comps = up.components_from_snapshot(await up.take_snapshot(view))

    assert comps["verdict"] == "unmeasured"
    assert comps["twb_vs_ours_all"] == FIELD_ABSENT
    assert comps["twb_vs_ours_collateral"] == FIELD_ABSENT
    assert comps["agrees_ours_all"] == FIELD_ABSENT
    assert comps["gate_mismatch"] == FIELD_ABSENT
    assert comps["coin_codes_join"] == FIELD_ABSENT
    assert comps["gate_outcome"] == "balance_error"


async def test_an_off_priced_coin_with_no_tier_row_does_not_lose_the_key_readout() -> None:
    # R2-SF-M1. The exclusion venue: ETH is off, priced (ticker 3,000), and Bybit lists no tier row
    # for it. usd_value_tracks_tier indexed that missing band list and raised KeyError out of
    # components_from_snapshot, losing the whole readout on the collateral-switch case.
    view = up.UtaReadView(_UtaVenue(_spec("exclusion_and_haircut", eth_no_tier=True)), 30)

    comps = up.components_from_snapshot(await up.take_snapshot(view))

    assert comps["usd_value_tracks_tier"] == FIELD_ABSENT
    assert comps["twb_vs_ours_all"] == -0.18  # the rest of the readout is intact


async def test_an_off_coin_with_no_tier_row_leaves_the_all_coin_tier_readings_unread() -> None:
    # R2-SF-M2. Same venue. _tier_weight counts a coin with no band at ratio 1.0, so ETH would
    # enter tier_all and the tiered non-stable sum untiered and print an understated haircut as a
    # measurement. Every reading over ALL non-stable coins is unread; the exclusion model, whose
    # on-coins all have bands, and the verdict are unaffected.
    view = up.UtaReadView(_UtaVenue(_spec("exclusion_and_haircut", eth_no_tier=True)), 30)

    comps = up.components_from_snapshot(await up.take_snapshot(view))

    assert comps["tier_haircut_non_stable"] == FIELD_ABSENT
    assert comps["implied_minus_tier_haircut"] == FIELD_ABSENT
    assert comps["agrees_tiered_all"] == FIELD_ABSENT
    assert comps["agrees_tiered_excluding_off"] is True
    assert comps["verdict"] == "exclusion_and_haircut"


async def test_a_pricing_disagreement_with_the_gate_reads_false() -> None:
    # SF-H1: the gate reaching its pricing and judging it differently from the probe is a replay
    # disagreement (false, never field-absent), in both directions.
    snap = await up.take_snapshot(up.UtaReadView(_UtaVenue(_spec()), 30))

    gate_unpriced = up.components_from_snapshot(snap._replace(gate_outcome="wallet_unpriced"))
    probe_unpriced = up.components_from_snapshot(snap._replace(unpriced=True))

    assert gate_unpriced["gate_replay_consistent"] is False
    assert probe_unpriced["gate_replay_consistent"] is False


def test_each_verdict_token_has_exactly_one_table_row() -> None:
    assert sorted(r[0] for r in _VERDICT_ROWS) == sorted(up.VERDICTS)
    assert len(up.VERDICTS) == len(set(up.VERDICTS)) == 11


# ---------------------------------------------------------------------------
# G1: redaction. The numeric bounds live in the validators because assert_sanitized ignores numbers.
# ---------------------------------------------------------------------------


def test_a_default_key_record_is_valid_and_prints_one_compact_line() -> None:
    record = up._key_record("k1", _RUN_DATE)

    line = up.emit_record(record)

    assert json.loads(line) == record
    assert "\n" not in line
    assert record["measured"] is False
    assert record["verdict"] == "unmeasured"
    assert record["twb_vs_ours_all"] == FIELD_ABSENT  # not measured is a word, never 0


async def test_a_planted_amount_never_reaches_stdout(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # k1: every amount field of the venue answer carries the planted amount and the tier read
    # raises the planted venue message. k2: the balance read raises a message that carries the
    # planted amount, so the stderr path is exercised.
    k1 = _UtaVenue(_spec(planted=_PLANTED_AMOUNT, tier_error=True))
    k2 = _UtaVenue(_spec(), fetch_balance=ccxt.ExchangeError(_VENUE_MESSAGE + str(_PLANTED_AMOUNT)))
    harness = _Harness([_key_row(), _key_row("fake-key-id-two")], [k1, k2])
    harness.install(monkeypatch)

    await up.run()

    records, err = _lines(capsys)
    blob = json.dumps(records) + err
    assert records[0]["measured"] is True and records[0]["tier_read"] == "failed"
    assert records[1]["measured"] is False and records[1]["failure_class"] == "ExchangeError"
    assert "98765" not in blob
    assert _VENUE_MESSAGE not in blob
    assert err.strip() == "k2 failed: ExchangeError"


@pytest.mark.parametrize(
    "key, bad, forbidden",
    [
        ("twb_vs_ours_all", 98800.0, "98800"),  # rounded, so 3-s.f. shaped: only the bound refuses
        ("coins_btc", 98765, "98765"),  # a small-looking integer: only the count bound refuses
        ("basis_dev_btc", 1.23456789, "1.23456"),  # inside the bound: only the 3-s.f. rule refuses
        ("extra_venue_text", _VENUE_MESSAGE, _VENUE_MESSAGE),  # an undeclared key, venue text as value
        ("key", _KEY_ONE, _KEY_ONE),  # a hostile label
    ],
    ids=["deviation_rounded", "count_int", "deviation_unrounded", "undeclared_key", "hostile_label"],
)
def test_the_emitter_refuses_a_planted_amount_by_path(key: str, bad: Any, forbidden: str) -> None:
    record = up._key_record("k1", _RUN_DATE)
    record[key] = bad

    with pytest.raises(ValueError) as caught:
        up.emit_record(record)

    assert key in str(caught.value)
    assert forbidden not in str(caught.value)
    assert _VENUE_MESSAGE not in str(caught.value)


@pytest.mark.parametrize(
    "key, bad",
    [
        ("twb_vs_ours_all", -0.0),  # a negative zero is not a printable deviation
        ("twb_vs_ours_all", float("nan")),
        ("twb_vs_ours_all", 5),  # an int where a deviation float is declared
        ("coins_btc", -1),
        ("coins_btc", True),
        ("gate_mismatch", 1),  # an int is not a bool
        ("verdict", _VENUE_MESSAGE),
        ("unmeasurable_reason", "maybe"),
    ],
)
def test_the_emitter_refuses_a_value_outside_the_vocabulary_by_path(key: str, bad: Any) -> None:
    record = up._key_record("k1", _RUN_DATE)
    record[key] = bad

    with pytest.raises(ValueError) as caught:
        up.emit_record(record)

    assert key in str(caught.value)
    assert _VENUE_MESSAGE not in str(caught.value)


def test_a_deviation_at_the_bound_prints_and_one_past_it_is_a_token() -> None:
    assert up.bounded(10.0) == 10.0
    assert up.bounded(-10.0) == -10.0
    assert up.bounded(15000.0) == up.OUT_OF_RANGE
    assert up.bounded(FIELD_ABSENT) == FIELD_ABSENT
    # A deviation is a deviation from 0: the quotient near 1 keeps its resolution.
    assert up.deviation(1.0004, 1.0) == 0.0004
    assert up.deviation(1.0, 0.0) == FIELD_ABSENT
    assert up.deviation(None, 1.0) == FIELD_ABSENT


def test_the_summary_validates_and_refuses_an_extra_key() -> None:
    summary = up.summarize([], _RUN_DATE)

    assert json.loads(up.emit_record(summary))["record"] == "summary"
    assert summary["keys"] == 0
    assert re.fullmatch(r"4\.[0-9]+\.[0-9]+", summary["ccxt_version"])
    summary["leak"] = "x"
    with pytest.raises(ValueError, match="leak"):
        up.emit_record(summary)


# ---------------------------------------------------------------------------
# G2: read-only by construction.
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "name",
    ["private_post_v5_order_create", "create_order", "withdraw", "transfer", "cancel_order", "edit_order"],
)
def test_the_view_refuses_write_methods(name: str) -> None:
    venue = _UtaVenue(_spec())
    view = up.UtaReadView(venue, 10)

    with pytest.raises(AttributeError):
        getattr(view, name)

    assert venue.calls["WRITE"] == []
    assert venue.total_calls == 0


async def test_the_view_counts_a_ticker_and_refuses_the_call_past_its_ceiling() -> None:
    venue = _UtaVenue(_spec())
    view = up.UtaReadView(venue, 1)

    first = await view.fetch_ticker("BTC/USDT")
    with pytest.raises(CallCeilingReached):
        await view.fetch_ticker("ETH/USDT")

    assert first == {"last": 50000.0}
    assert venue.calls["fetch_ticker"] == [("BTC/USDT",)]  # the venue never saw the second
    assert view.ceiling_reached is True
    assert view.calls == 1


_WRITE_NAMES = (
    r"private_post_|create_order|cancel_order|withdraw\(|transfer\(|\.insert\(|\.upsert\(|"
    r"\.delete\(|\.rpc\(|enqueue"
)


def test_the_probe_source_names_no_write_method() -> None:
    assert re.search(_WRITE_NAMES, _PROBE_SRC) is None


def test_the_write_name_pin_can_fail() -> None:
    # The pin is only worth something if it fires on a string that does contain a write name.
    assert re.search(_WRITE_NAMES, "await exchange.private_post_trade_order(params)") is not None
    assert re.search(_WRITE_NAMES, "client.table('x').insert(row)") is not None
    assert re.search(_WRITE_NAMES, "await view.withdraw(code, amount)") is not None


def test_the_probe_reads_api_keys_with_exactly_one_select() -> None:
    assert _PROBE_SRC.count(".select(") == 1
    assert _PROBE_SRC.count("supabase.table(") == 1
    assert 'supabase.table("api_keys")' in _PROBE_SRC


def test_the_probe_carries_no_coin_list_of_its_own() -> None:
    assert "STABLECOINS" not in _PROBE_SRC
    assert "is_stable_value(" in _PROBE_SRC


# ---------------------------------------------------------------------------
# G6: the fingerprint.
# ---------------------------------------------------------------------------


def test_deploy_fingerprint_is_one_line_and_moves_with_the_vocabulary(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    line = up.deploy_fingerprint()

    assert line.startswith("utamark ")
    assert "\n" not in line
    # The reviewed line itself: the main session compares the worker's printed line with it, so a
    # record-vocabulary change must move this literal in the same commit.
    assert line == "utamark 0 1 46 20 11"
    parts = line.split()
    assert parts[3] == str(len(up.KEY_RECORD_KEYS)) and parts[4] == str(len(up.SUMMARY_RECORD_KEYS))
    assert parts[5] == str(len(up.VERDICTS))
    monkeypatch.setattr(up, "KEY_RECORD_KEYS", (*up.KEY_RECORD_KEYS, "a_new_key"))
    assert up.deploy_fingerprint() != line


# ---------------------------------------------------------------------------
# The ccxt parser pin and the pure helpers.
# ---------------------------------------------------------------------------


async def test_real_ccxt_parse_balance_total_is_the_wallet_balance_not_usd_value() -> None:
    # The finding the probe's "our wallet" rests on, pinned on the installed parser: the BTC row
    # has walletBalance 2.5, equity 2.6 and usdValue 125,050, and ccxt's total is the wallet.
    raw = {
        "retCode": 0,
        "result": {
            "list": [
                {
                    "accountType": "UNIFIED",
                    "totalEquity": "125050",
                    "totalWalletBalance": "125050",
                    "totalPerpUPL": "0",
                    "coin": [_coin("BTC", "2.5", "2.6", "125050")],
                }
            ]
        },
    }

    parsed = await _parse_with_real_ccxt(raw)

    assert parsed["total"]["BTC"] == 2.5
    assert parsed["total"]["BTC"] != 2.6
    assert parsed["total"]["BTC"] != 125050.0
    assert parsed["info"]["result"]["list"][0]["totalWalletBalance"] == "125050"


def test_tier_weighted_qty_applies_each_band_to_the_quantity_inside_it() -> None:
    # The help-centre shape: 0-10 at 0.98, 10-20 at 0.95, above 20 at 0. For 25 units:
    # 10 x 0.98 + 10 x 0.95 + 5 x 0 = 19.3.
    bands = [(0.0, 10.0, 0.98), (10.0, 20.0, 0.95), (20.0, float("inf"), 0.0)]

    assert up.tier_weighted_qty(25.0, bands) == pytest.approx(19.3)
    assert up.tier_weighted_qty(4.0, bands) == pytest.approx(3.92)
    assert up.tier_weighted_qty(2.5, [(0.0, float("inf"), 0.98)]) == pytest.approx(2.45)


# ---------------------------------------------------------------------------
# The run layer: it survives an out-of-range reading, a refused record, a ceiling, a timeout and a
# failing key without losing the other keys' lines.
# ---------------------------------------------------------------------------


async def test_an_out_of_range_quotient_prints_the_token() -> None:
    assert up.bounded(15000.0) == up.OUT_OF_RANGE
    view = up.UtaReadView(_UtaVenue(_spec()), 30)
    snap = await up.take_snapshot(view)

    # The collateral subset is tiny (0.5): (147,539 - 0.5) / 0.5 is far outside the bound.
    comps = up.components_from_snapshot(snap._replace(ours_collateral=0.5))

    assert comps["twb_vs_ours_collateral"] == up.OUT_OF_RANGE
    line = up.emit_record(up._key_record("k1", _RUN_DATE, measured=True, **comps))
    assert json.loads(line)["twb_vs_ours_collateral"] == "out_of_range"


async def test_a_refused_record_prints_record_refused_and_the_loop_goes_on(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    real = up.components_from_snapshot
    seen = {"n": 0}

    def _bad_then_good(snap: Any) -> dict[str, Any]:
        seen["n"] += 1
        values = real(snap)
        if seen["n"] == 1:
            values["verdict"] = _VENUE_MESSAGE  # a value outside the vocabulary
        return values

    monkeypatch.setattr(up, "components_from_snapshot", _bad_then_good)
    harness = _Harness([_key_row(), _key_row("fake-key-id-two")], [_UtaVenue(_spec()), _UtaVenue(_spec())])
    harness.install(monkeypatch)

    exit_code = await up.run()

    records, err = _lines(capsys)
    first, second, summary = records
    assert first["key"] == "k1" and first["measured"] is False
    assert first["unmeasurable_reason"] == "record_refused"
    assert second["key"] == "k2" and second["measured"] is True
    assert summary["keys"] == 2 and summary["keys_measured"] == 1 and summary["keys_unmeasurable"] == 1
    assert exit_code == up.EXIT_FAILED
    assert err.strip() == "k1 refused: record.verdict: value outside the declared vocabulary"
    assert _VENUE_MESSAGE not in json.dumps(records) + err


async def test_a_ceiling_inside_the_gate_reads_call_ceiling(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # Four GETs spend the ceiling, so the ticker read inside the pricing hits it; the pricing and
    # the gate swallow that raise, so only the view's flag tells the run.
    monkeypatch.setattr(up, "KEY_CALL_CEILING", 4)
    venue = _UtaVenue(_spec())
    harness = _Harness([_key_row()], [venue])
    harness.install(monkeypatch)

    exit_code = await up.run()

    records, _err = _lines(capsys)
    assert records[0]["measured"] is False
    assert records[0]["unmeasurable_reason"] == "call_ceiling"
    assert exit_code == up.EXIT_FAILED
    assert harness.closed == [venue]


async def test_a_hung_key_reads_timeout(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(up, "READ_TIMEOUT_S", 0.05)
    venue = _UtaVenue(_spec(), hang=True)
    harness = _Harness([_key_row()], [venue])
    harness.install(monkeypatch)

    exit_code = await up.run()

    records, _err = _lines(capsys)
    assert records[0]["unmeasurable_reason"] == "timeout"
    assert records[0]["failure_class"] == "Timeout"
    assert exit_code == up.EXIT_FAILED
    assert harness.closed == [venue]


async def test_a_failure_prints_its_class_only(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    harness = _Harness([_key_row()], [object()])
    harness.install(monkeypatch)

    def _boom(*_a: Any) -> Any:
        raise ccxt.AuthenticationError(_VENUE_MESSAGE)

    monkeypatch.setattr("services.encryption.decrypt_credentials", _boom)

    exit_code = await up.run()

    records, err = _lines(capsys)
    assert exit_code == up.EXIT_FAILED
    assert records[0]["unmeasurable_reason"] == "failure"
    assert records[0]["failure_class"] == "AuthenticationError"
    assert records[0]["measured"] is False
    assert err.splitlines()[0] == "k1 failed: AuthenticationError"
    assert _VENUE_MESSAGE not in json.dumps(records) + err


@pytest.mark.parametrize(
    "key_rows",
    [[], [_key_row(sync_status="revoked")]],
    ids=["no-keys", "only-an-ineligible-key"],
)
async def test_no_eligible_key_measured_is_refused(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], key_rows: list[dict[str, Any]]
) -> None:
    # A measurement of nothing is no evidence, not a pass.
    harness = _Harness(key_rows, [])
    harness.install(monkeypatch)

    exit_code = await up.run()

    records, err = _lines(capsys)
    assert records[-1]["record"] == "summary" and records[-1]["keys_measured"] == 0
    assert exit_code == up.EXIT_FAILED
    assert err.strip() == "refused: no eligible key was measured"
    assert harness.decrypted == []


async def test_more_than_99_rows_are_refused_before_any_decrypt(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    rows = [_key_row(f"fake-key-id-{n:03d}") for n in range(100)]
    harness = _Harness(rows, [])
    harness.install(monkeypatch)

    exit_code = await up.run()

    captured = capsys.readouterr()
    assert exit_code == up.EXIT_FAILED
    assert captured.out == ""
    assert captured.err.strip() == "refused: more keys than the label can carry"
    assert harness.decrypted == []


async def test_an_ineligible_row_prints_key_not_eligible_and_is_never_decrypted(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # The revoked row keeps its number (k1), so the label map of the run stays stable.
    venue = _UtaVenue(_spec())
    harness = _Harness([_key_row(sync_status="revoked"), _key_row("fake-key-id-two")], [venue])
    harness.install(monkeypatch)

    exit_code = await up.run()

    records, _err = _lines(capsys)
    skipped, measured, summary = records
    assert skipped["key"] == "k1" and skipped["unmeasurable_reason"] == "key_not_eligible"
    assert measured["key"] == "k2" and measured["measured"] is True
    assert summary["keys"] == 2 and summary["keys_measured"] == 1
    assert summary["keys_not_eligible"] == 1 and summary["keys_unmeasurable"] == 0
    assert exit_code == up.EXIT_OK
    assert harness.decrypted == ["fake-key-id-two"]
    # Exactly one select, on api_keys, in the probe's own order; nothing written.
    assert harness.supabase.selects == 1
    assert harness.supabase.orders == ["created_at", "id"]
    assert harness.supabase.tables_touched == ["api_keys"]
    assert harness.supabase.writes == []


async def test_a_run_that_measured_nothing_exits_1(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # SF-H2 (A). The entry carries no totalWalletBalance: the verdict is 'unmeasured' and the gate
    # says uta_totals_unreadable. That key measured nothing, so the run is no evidence, not a pass.
    harness = _Harness([_key_row()], [_UtaVenue(_spec("unmeasured"))])
    harness.install(monkeypatch)

    exit_code = await up.run()

    records, err = _lines(capsys)
    key, summary = records
    assert key["verdict"] == "unmeasured" and key["measured"] is False
    assert summary["keys_measured"] == 0 and summary["keys_unmeasurable"] == 1
    assert exit_code == up.EXIT_FAILED
    assert "k1 not measured" in err


async def test_a_key_whose_account_info_failed_is_unmeasurable_and_the_run_exits_1(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # SF-H2 (B). k1's /v5/account/info read fails: the probe reads the account as unread, and the
    # replayed gate returns balance_error, so the refusal was NOT reproduced. k2 is healthy, so
    # only the unmeasurable count (not the 'nothing measured' rule) can fail this run.
    failing = _UtaVenue(_spec(), account_info=ccxt.ExchangeError(_VENUE_MESSAGE))
    harness = _Harness([_key_row(), _key_row("fake-key-id-two")], [failing, _UtaVenue(_spec())])
    harness.install(monkeypatch)

    exit_code = await up.run()

    records, err = _lines(capsys)
    first, second, summary = records
    assert first["gate_outcome"] == "balance_error" and first["measured"] is False
    assert second["measured"] is True
    assert summary["keys_measured"] == 1 and summary["keys_unmeasurable"] == 1
    assert exit_code == up.EXIT_FAILED
    assert _VENUE_MESSAGE not in json.dumps(records) + err


def test_revalidate_pasted_record_restores_the_railway_rendering() -> None:
    record = up._key_record("k1", _RUN_DATE, measured=True, twb_vs_ours_all=-1.0, gate_mismatch=True)
    rendered = dict(record)
    rendered["twb_vs_ours_all"] = -1  # Railway drops the trailing ".0"
    rendered["level"] = "info"  # and adds a level attribute
    line = json.dumps(dict(reversed(list(rendered.items()))))  # keys unsorted

    restored = up.revalidate_pasted_record(line)

    assert restored == record
    assert restored["twb_vs_ours_all"] == -1.0 and isinstance(restored["twb_vs_ours_all"], float)

    leaky = dict(record)
    leaky["twb_vs_ours_all"] = 98800.0
    with pytest.raises(ValueError) as caught:
        up.revalidate_pasted_record(json.dumps(leaky))
    assert "twb_vs_ours_all" in str(caught.value) and "98800" not in str(caught.value)


def test_main_prints_the_exception_type_only(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import logging

    async def _boom() -> int:
        raise RuntimeError(_VENUE_MESSAGE)

    monkeypatch.setattr(up, "run", _boom)
    try:
        assert up.main([]) == up.EXIT_FAILED
    finally:
        logging.disable(logging.NOTSET)

    captured = capsys.readouterr()
    assert captured.err.strip() == "failed: RuntimeError"
    assert _VENUE_MESSAGE not in captured.out + captured.err


async def test_a_gate_replay_disagreement_reads_false_and_exits_1(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # The haircut venue makes the probe's own comparison true (|147,539 - 150,000| > 750), while
    # the replayed gate is forced to say it marked the key. The probe must read that as a
    # disagreement, count it and exit 1: it is measuring something other than the gate.
    async def _gate_says_marked(_view: Any) -> tuple[float, float, float]:
        return (1.0, 0.0, 1.0)

    monkeypatch.setattr(up, "_read_bybit_uta_mark", _gate_says_marked)
    harness = _Harness([_key_row()], [_UtaVenue(_spec("collateral_ratio_haircut"))])
    harness.install(monkeypatch)

    exit_code = await up.run()

    records, _err = _lines(capsys)
    key, summary = records
    assert key["gate_outcome"] == "marked" and key["gate_mismatch"] is True
    assert key["gate_replay_consistent"] is False
    assert summary["gate_replay_inconsistent"] == 1 and summary["keys_unmeasurable"] == 0
    assert exit_code == up.EXIT_FAILED
