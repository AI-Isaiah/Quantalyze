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
    usdt = _coin("USDT", "25000", "25000", "24990")
    coins = [usdt]
    if not spec["usdt_only"]:
        coins.append(_coin("BTC", "2.5", "2.5", spec["btc_u"], switch=spec["btc_switch"]))
    if spec["eth"]:
        coins.append(_coin("ETH", "10", "10", "30000", switch=False))
    twb = spec["twb"]
    entry: dict[str, Any] = {
        "accountType": "UNIFIED",
        "totalEquity": twb if twb is not None else "150040",
        "totalMarginBalance": twb if twb is not None else "150040",
        "totalPerpUPL": "0",
        "coin": coins,
    }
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
    if spec["eth"]:
        rows.append(
            {
                "currency": "ETH",
                "collateralRatioList": [{"minQty": "0", "maxQty": "", "collateralRatio": "0.9"}],
            }
        )
    return {"retCode": 0, "result": {"list": rows}}


def _collateral_info_reply(spec: dict[str, Any]) -> dict[str, Any]:
    rows = [{"currency": c["coin"], "marginCollateral": c["marginCollateral"], "collateralSwitch": c["collateralSwitch"]}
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
        return await _parse_with_real_ccxt(_raw_reply(self.spec))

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
