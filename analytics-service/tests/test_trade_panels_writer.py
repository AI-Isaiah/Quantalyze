"""Phase 286 plan 01: the analytics service writes the trade, volume and exposure panels again.

A keyed (``api_key_id``) strategy's compute writes ``strategy_analytics.trade_metrics``,
``volume_metrics`` and ``exposure_metrics`` in the one ``_mark_complete`` payload, and the
``exposure_series`` / ``turnover_series`` kinds of ``strategy_analytics_series`` BEFORE that flip.

Every test drives the REAL ``run_csv_strategy_analytics`` against an in-memory ``FakeDb`` served at
``max_rows = 1000`` (the PostgREST ceiling). Every expected figure is computed here, from the seeded
rows, never by calling the runner's own helpers.

Plan 286-03 adds the shared-key probe and the keyless / native-unit rules; plan 286-04 adds the
store-nothing failure arm (founder ruling Q2), the truncation and delete exceptions, and the
PROD-scale read.
"""

from __future__ import annotations

import json
import logging
import re
import time
from datetime import date, timedelta
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest

from services import analytics_runner
from services.analytics_runner import DataQualityFlags, run_csv_strategy_analytics
from services.db import PaginatedSelectTruncated
from services.job_failure import CsvComputationFailed
from tests._scan_helpers import _repo_root
from tests.fake_postgrest import FakeDb, FakeQuery
from tests.test_csv_analytics_runner import _make_metrics_result

# Captured at import, before any fixture runs: the conftest default replaces the writer with the
# not-run result for every other file, and the fixture below re-binds this real one.
_REAL_COMPUTE_TRADE_PANELS = getattr(analytics_runner, "_compute_trade_panels", None)

POSTGREST_MAX_ROWS = 1000
SID = "strat-286"
KEY = "key-A"
DAY1 = date(2024, 3, 1)
DAY2 = DAY1 + timedelta(days=1)
DAY3 = DAY1 + timedelta(days=2)
PANEL_KINDS = {"exposure_series", "turnover_series"}


@pytest.fixture(autouse=True)
def _real_trade_panels_writer(monkeypatch: pytest.MonkeyPatch) -> None:
    """This file's subject IS the writer: re-bind it over the conftest not-run default."""
    if _REAL_COMPUTE_TRADE_PANELS is not None:
        monkeypatch.setattr(analytics_runner, "_compute_trade_panels", _REAL_COMPUTE_TRADE_PANELS)


# --------------------------------------------------------------------------------------
# the supabase double
# --------------------------------------------------------------------------------------


class _Query(FakeQuery):
    """``FakeQuery`` plus ``single``, ``delete`` and ``upsert``, each recorded in order."""

    def __init__(self, db: "_Db", name: str) -> None:
        super().__init__(db, name)
        self._mode = "select"
        self._upsert_payload: dict[str, Any] | None = None

    def single(self) -> "_Query":
        return self.maybe_single()  # type: ignore[return-value]

    def delete(self) -> "_Query":
        self._mode = "delete"
        return self

    def upsert(self, payload: dict[str, Any], **_k: Any) -> "_Query":
        self._mode = "upsert"
        self._upsert_payload = payload
        return self

    def execute(self) -> Any:
        db: _Db = self._db  # type: ignore[assignment]
        if self._mode == "upsert":
            assert self._upsert_payload is not None
            payload = dict(self._upsert_payload)
            table = db.tables.setdefault(self._name, [])
            for row in table:
                if row.get("strategy_id") == payload.get("strategy_id"):
                    row.update(payload)
                    break
            else:
                table.append(dict(payload))
            if self._name == "strategy_analytics":
                db.analytics_upserts.append(payload)
                db.events.append(("upsert", payload.get("computation_status")))
            return MagicMock(data=None)
        if self._mode == "delete":
            assert not self._in, "this double models eq filters only on a delete"
            table = db.tables.setdefault(self._name, [])
            kind = dict(self._eq).get("kind")
            if db.delete_hook is not None:
                db.delete_hook(self._name, kind)
            db.tables[self._name] = [
                r for r in table if not all(r.get(c) == v for c, v in self._eq)
            ]
            db.events.append(("delete", self._name, kind))
            return MagicMock(data=None)
        hook = next(
            (h for h in db.read_hooks if h[0](self._name, dict(self._eq))), None
        )
        if hook is not None:
            return hook[1]()
        response = super().execute()
        db.served[self._name] = db.served.get(self._name, 0) + len(response.data or [])
        return response


class _Db(FakeDb):
    def __init__(self, tables: dict[str, list[dict[str, Any]]]) -> None:
        super().__init__(tables)
        self.max_rows = POSTGREST_MAX_ROWS
        self.events: list[tuple[Any, ...]] = []
        self.analytics_upserts: list[dict[str, Any]] = []
        self.rpc_log: list[tuple[str, dict[str, Any]]] = []
        # Failure injection: a read hook is (predicate(table, eq), response factory that returns a
        # response or raises); the rpc and delete hooks raise to fail that call.
        self.read_hooks: list[tuple[Any, Any]] = []
        self.rpc_hook: Any = None
        self.delete_hook: Any = None
        # Rows served per table by select reads (the scale arm reads it).
        self.served: dict[str, int] = {}
        for name in (
            "strategies", "trades", "position_snapshots", "positions", "funding_fees",
            "strategy_analytics_series", "strategy_analytics", "csv_daily_returns", "strategy_keys",
        ):
            self.tables.setdefault(name, [])

    def table(self, name: str) -> _Query:  # type: ignore[override]
        return _Query(self, name)

    def rpc(self, name: str, payload: dict[str, Any] | None = None) -> MagicMock:
        payload = payload or {}
        self.rpc_log.append((name, payload))
        if self.rpc_hook is not None:
            self.rpc_hook(name, payload)
        if name == "upsert_strategy_analytics_series_batch":
            kinds = payload["p_kinds"]
            self.events.append(("rpc", name, tuple(sorted(kinds))))
            series = self.tables["strategy_analytics_series"]
            for kind, body in kinds.items():
                series[:] = [
                    r for r in series
                    if not (r["strategy_id"] == payload["p_strategy_id"] and r["kind"] == kind)
                ]
                series.append({"strategy_id": payload["p_strategy_id"], "kind": kind, "payload": body})
        elif name == "reconstruct_positions_atomic":
            self.events.append(("rpc", name, None))
            self.served["positions"] = 0
            self.tables["positions"] = [
                {"strategy_id": payload["p_strategy_id"], **p} for p in payload["p_positions"]
            ]
        else:
            self.events.append(("rpc", name, None))
        return MagicMock(execute=MagicMock(return_value=MagicMock(data=None)))

    # -- reads of what the run left behind ------------------------------------------------
    def series(self, kind: str) -> list[dict[str, Any]] | None:
        rows = [r for r in self.tables["strategy_analytics_series"]
                if r["strategy_id"] == SID and r["kind"] == kind]
        assert len(rows) <= 1, f"two {kind} rows for one strategy: {rows!r}"
        return rows[0]["payload"] if rows else None

    def complete_payload(self) -> dict[str, Any]:
        done = [p for p in self.analytics_upserts if p.get("computation_status") in
                ("complete", "complete_with_warnings")]
        assert len(done) == 1, f"expected exactly one success upsert, got {len(done)}"
        return done[0]

    def panel_series_calls(self) -> list[tuple[Any, ...]]:
        """The run's panel-series calls: every RPC that names a panel kind and every panel delete."""
        out: list[tuple[Any, ...]] = []
        for ev in self.events:
            if ev[0] == "rpc" and ev[1] == "upsert_strategy_analytics_series_batch" and (
                set(ev[2]) & PANEL_KINDS
            ):
                out.append(ev)
            if ev[0] == "delete" and ev[1] == "strategy_analytics_series" and ev[2] in PANEL_KINDS:
                out.append(ev)
        return out


def _assert_both_panel_kinds_authoritative(db: _Db) -> None:
    """Whenever the writer runs, the kinds it upserts and the kinds it deletes are together exactly
    the two panel kinds, each named once."""
    upserted: list[str] = []
    deleted: list[str] = []
    for ev in db.panel_series_calls():
        if ev[0] == "rpc":
            upserted.extend(k for k in ev[2] if k in PANEL_KINDS)
        else:
            deleted.append(ev[2])
    assert sorted(upserted + deleted) == sorted(PANEL_KINDS), (
        f"upserted {upserted!r} + deleted {deleted!r} must name each panel kind exactly once"
    )


# --------------------------------------------------------------------------------------
# seeded rows
# --------------------------------------------------------------------------------------


def _strategy(api_key_id: str | None = KEY, source: str = "wizard") -> dict[str, Any]:
    return {
        "id": SID, "user_id": "u", "api_key_id": api_key_id,
        "returns_denominator_config": None, "asset_class": None, "source": source,
        # the many-to-one embed `api_keys(exchange)` the key probe selects
        "api_keys": {"exchange": "binance"} if api_key_id else None,
    }


def _daily_rows() -> list[dict[str, Any]]:
    return [
        {"strategy_id": SID, "date": (DAY1 + timedelta(days=n)).isoformat(),
         "daily_return": 0.01 if n % 2 else -0.004}
        for n in range(8)
    ]


def _fill(n: int, day: date, side: str, qty: float, price: float, symbol: str = "BTCUSDT") -> dict[str, Any]:
    return {
        "id": f"fill-{n:05d}", "strategy_id": SID, "symbol": symbol, "side": side,
        "price": price, "quantity": qty, "cost": round(qty * price, 2), "fee": 0.0,
        "timestamp": f"{day.isoformat()}T10:00:00+00:00", "raw_data": {}, "is_fill": True,
        "exchange": "binance", "is_maker": None,
    }


def _snap(day: date, size_usd: float, mark: float | None, symbol: str = "BTCUSDT",
          side: str = "long") -> dict[str, Any]:
    return {
        "id": f"snap-{day.isoformat()}-{symbol}-{side}", "strategy_id": SID,
        "snapshot_date": day.isoformat(), "symbol": symbol, "side": side,
        "size_usd": size_usd, "mark_price": mark,
    }


def _tracer_fills() -> list[dict[str, Any]]:
    # buy 0.02 BTC at 50,000 (cost 1,000), sell 0.02 BTC at 60,000 (cost 1,200): one closed winner
    return [_fill(0, DAY1, "buy", 0.02, 50_000.0), _fill(1, DAY2, "sell", 0.02, 60_000.0)]


def _tracer_snapshots() -> list[dict[str, Any]]:
    return [_snap(DAY1, 1_000.0, 50_000.0), _snap(DAY2, 3_000.0, 60_000.0)]


def _db(*, fills: list[dict[str, Any]] | None = None, snaps: list[dict[str, Any]] | None = None,
        strategy: dict[str, Any] | None = None,
        legacy_series: list[dict[str, Any]] | None = None,
        other_strategies: list[dict[str, Any]] | None = None,
        members: list[dict[str, Any]] | None = None,
        existing_flags: dict[str, Any] | None = None,
        positions: list[dict[str, Any]] | None = None) -> _Db:
    return _Db({
        "strategies": [strategy or _strategy(), *(other_strategies or [])],
        "csv_daily_returns": _daily_rows(),
        "trades": list(fills or []),
        "position_snapshots": list(snaps or []),
        "strategy_analytics_series": list(legacy_series or []),
        "strategy_keys": list(members or []),
        "positions": list(positions or []),
        "strategy_analytics": (
            [{"strategy_id": SID, "data_quality_flags": dict(existing_flags)}] if existing_flags else []
        ),
    })


async def _run(db: _Db) -> dict[str, Any]:
    with patch("services.analytics_runner.get_supabase", return_value=db), \
         patch("services.analytics_runner.get_benchmark_returns",
               new=AsyncMock(return_value=(pd.Series([0.001] * 15), False))), \
         patch("services.basis_series.compute_all_metrics", return_value=_stub_metrics()):
        return await run_csv_strategy_analytics(SID)


def _stub_metrics() -> Any:
    result = _make_metrics_result()
    result.metrics_json["metrics_json"] = {"stub_marker": 7}
    return result


# --------------------------------------------------------------------------------------
# the tracer
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_tracer_an_eligible_strategy_writes_the_three_columns_and_both_series() -> None:
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots())

    assert await _run(db) == {"status": "complete", "strategy_id": SID}

    payload = db.complete_payload()
    # status stays the exact string; the writer never touches the warned marker
    assert payload["computation_status"] == "complete"
    assert payload["computation_warned"] is False

    tm = payload["trade_metrics"]
    assert tm is not None, "trade_metrics rode the payload as NULL: the writer did not run"
    assert tm["total_positions"] == 1
    assert tm["winners_count"] == 1
    assert tm["total_fills"] == 2
    assert tm["gross_volume_usd"] == 1_000.0 + 1_200.0

    assert payload["volume_metrics"] == {
        "gross_volume_usd": 2_200.0,
        "mean_trade_size_usd": 1_100.0,        # (1,000 + 1,200) / 2 fills
        "mean_daily_turnover_usd": 1_100.0,    # day totals 1,000 and 1,200
        "mean_monthly_turnover_usd": 2_200.0,  # one month, 2,200
    }

    em = payload["exposure_metrics"]
    assert em is not None
    assert em["max_gross_exposure"] == 3_000.0
    assert em["mean_gross_exposure"] == (1_000.0 + 3_000.0) / 2
    assert "exposure_series" not in em and "data_quality_flags" not in em

    # 0.6 = |0.05 coin - 0.02 coin| x 60,000 / 3,000 peak gross exposure
    assert db.series("turnover_series") == [
        {"date": DAY1.isoformat(), "value": 0.0},
        {"date": DAY2.isoformat(), "value": 0.6},
    ]
    assert db.series("exposure_series") == [
        {"date": DAY1.isoformat(), "gross": 1_000.0, "net": 1_000.0},
        {"date": DAY2.isoformat(), "gross": 3_000.0, "net": 3_000.0},
    ]

    # nothing the writer produces enters metrics_json (anon-readable): it is the derive's, unchanged
    assert payload["metrics_json"] == {"stub_marker": 7}


@pytest.mark.asyncio
async def test_order_the_panel_series_land_after_the_cash_series_and_before_the_flip() -> None:
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots())

    await _run(db)

    events = db.events
    cash = next(i for i, e in enumerate(events)
                if e[:2] == ("rpc", "upsert_strategy_analytics_series_batch") and "cash_settlement" in e[2])
    panel = next((i for i, e in enumerate(events)
                  if e[:2] == ("rpc", "upsert_strategy_analytics_series_batch") and set(e[2]) & PANEL_KINDS),
                 None)
    flip = next(i for i, e in enumerate(events) if e == ("upsert", "complete"))
    assert panel is not None, f"no panel-series RPC fired at all: {events!r}"
    assert cash < panel < flip, (
        "cash series, then the panel series, then the strategy_analytics flip; "
        f"got cash={cash} panel={panel} flip={flip} in {events!r}"
    )


# --------------------------------------------------------------------------------------
# turnover is a fraction of peak gross exposure
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_turnover_units_a_constant_holding_whose_mark_doubles_has_zero_turnover() -> None:
    # One coin held both days; only the mark moves. Peak gross exposure is 120,000.
    # Fed the loader's USD grid unchanged the helper reads 60,000 on day 2; fed USD deltas at a
    # price of 1 it reads 0.5. Both are wrong: nothing was traded.
    db = _db(snaps=[_snap(DAY1, 60_000.0, 60_000.0), _snap(DAY2, 120_000.0, 120_000.0)])

    await _run(db)

    assert db.series("turnover_series") == [
        {"date": DAY1.isoformat(), "value": 0.0},
        {"date": DAY2.isoformat(), "value": 0.0},
    ]
    _assert_both_panel_kinds_authoritative(db)


@pytest.mark.asyncio
async def test_missing_mark_drops_the_whole_day_and_invents_no_turnover() -> None:
    # One coin held three days at marks 60,000 / none / 66,000. Dropping only the unmarked symbol
    # would read the coin as closed on day 2 and reopened on day 3.
    db = _db(snaps=[
        _snap(DAY1, 60_000.0, 60_000.0),
        _snap(DAY2, 63_000.0, None),
        _snap(DAY3, 66_000.0, 66_000.0),
    ])

    await _run(db)

    assert db.series("turnover_series") == [
        {"date": DAY1.isoformat(), "value": 0.0},
        {"date": DAY3.isoformat(), "value": 0.0},
    ]
    flags = db.complete_payload()["data_quality_flags"]
    assert DAY3.isoformat() in flags["turnover_gap_dates"]
    # the exposure chart reads the sizes, not the marks, so day 2 stays on it
    assert [p["date"] for p in db.series("exposure_series") or []] == [
        DAY1.isoformat(), DAY2.isoformat(), DAY3.isoformat(),
    ]


@pytest.mark.asyncio
async def test_days_dropped_for_a_missing_mark_are_counted_in_an_anon_safe_flag() -> None:
    # Days 2 and 3 have no mark, so both leave the turnover grid. The count is stored (a plain int,
    # no date, no amount) so the missing days are not silent; a book with every mark has no key.
    day4 = DAY1 + timedelta(days=3)
    db = _db(snaps=[
        _snap(DAY1, 60_000.0, 60_000.0),
        _snap(DAY2, 61_000.0, None),
        _snap(DAY3, 62_000.0, None),
        _snap(day4, 66_000.0, 66_000.0),
    ])
    clean = _db(snaps=_tracer_snapshots())

    await _run(db)
    await _run(clean)

    flags = db.complete_payload()["data_quality_flags"]
    assert flags["turnover_days_dropped_no_mark"] == 2
    assert type(flags["turnover_days_dropped_no_mark"]) is int
    assert "turnover_days_dropped_no_mark" in (
        DataQualityFlags.__optional_keys__ | DataQualityFlags.__required_keys__
    )
    assert "turnover_days_dropped_no_mark" not in clean.complete_payload()["data_quality_flags"]


@pytest.mark.asyncio
async def test_exit_a_symbol_leaving_the_book_counts_at_its_last_stored_mark() -> None:
    # Day 1: 1 BTC at 60,000 and 10 ETH at 3,000. Day 2: BTC only, so ETH has no row and no mark.
    # Peak gross exposure is 90,000; the exit is 10 x 3,000.
    db = _db(snaps=[
        _snap(DAY1, 60_000.0, 60_000.0),
        _snap(DAY1, 30_000.0, 3_000.0, symbol="ETHUSDT"),
        _snap(DAY2, 60_000.0, 60_000.0),
    ])

    await _run(db)

    expected = round(10 * 3_000.0 / 90_000.0, 6)
    assert expected == 0.333333
    assert db.series("turnover_series") == [
        {"date": DAY1.isoformat(), "value": 0.0},
        {"date": DAY2.isoformat(), "value": expected},
    ]
    assert "turnover_missing_price_dates" not in db.complete_payload()["data_quality_flags"]
    _assert_both_panel_kinds_authoritative(db)


@pytest.mark.asyncio
async def test_hedge_mode_both_legs_of_one_symbol_count_in_turnover_and_the_denominator() -> None:
    # OKX hedge mode stores a long row and a short row per symbol. At a constant mark of 60,000:
    # day 1 long 1 BTC and short 1 BTC (gross 120,000); day 2 long 2 BTC and short 1 BTC (gross
    # 180,000, the peak). Only the long leg trades, by 1 BTC = 60,000, so turnover on day 2 is
    # 60,000 / 180,000. Keyed by symbol alone the short leg overwrote the long one: 0.0.
    db = _db(snaps=[
        _snap(DAY1, 60_000.0, 60_000.0, side="long"), _snap(DAY1, 60_000.0, 60_000.0, side="short"),
        _snap(DAY2, 120_000.0, 60_000.0, side="long"), _snap(DAY2, 60_000.0, 60_000.0, side="short"),
    ])

    await _run(db)

    assert db.series("exposure_series") == [
        {"date": DAY1.isoformat(), "gross": 120_000.0, "net": 0.0},
        {"date": DAY2.isoformat(), "gross": 180_000.0, "net": 60_000.0},
    ]
    expected = round(60_000.0 / 180_000.0, 6)
    assert expected == 0.333333
    assert db.series("turnover_series") == [
        {"date": DAY1.isoformat(), "value": 0.0},
        {"date": DAY2.isoformat(), "value": expected},
    ]
    _assert_both_panel_kinds_authoritative(db)


@pytest.mark.asyncio
async def test_hedge_mode_a_leg_that_closes_counts_as_an_exit_at_its_last_mark() -> None:
    # Day 1: long 1 BTC and short 1 BTC at 60,000. Day 2: only the long leg remains. The short leg's
    # exit is 1 BTC x 60,000 against a peak gross of 120,000.
    db = _db(snaps=[
        _snap(DAY1, 60_000.0, 60_000.0, side="long"), _snap(DAY1, 60_000.0, 60_000.0, side="short"),
        _snap(DAY2, 60_000.0, 60_000.0, side="long"),
    ])

    await _run(db)

    assert db.series("turnover_series") == [
        {"date": DAY1.isoformat(), "value": 0.0},
        {"date": DAY2.isoformat(), "value": 0.5},
    ]


# The symbol forms the snapshots store (services/positions.py normalizer). A leg is provably a linear
# USD-stablecoin contract only when its symbol is quoted in USDT or USDC.
_REFUSED_SYMBOLS = ["BTCUSD", "BTCUSD:BTC", "BTC-PERPETUAL", "BTCUSDT-241227"]
_PUBLISHED_SYMBOLS = ["BTCUSDT", "BTCUSDC", "ETHUSDT"]


@pytest.mark.asyncio
@pytest.mark.parametrize("symbol", _REFUSED_SYMBOLS)
async def test_a_leg_not_provably_linear_publishes_no_exposure_and_no_turnover(
    symbol: str,
) -> None:
    # One inverse leg holding a constant USD face of 10,000 while the mark moves 60,000 -> 66,000 and
    # nothing is traded. Read as a quantity it would publish |10,000/66,000 - 10,000/60,000| x 66,000
    # / 10,000 = 0.1 turnover, and its stored size_usd is not a USD amount at all on some venues. So
    # the writer refuses: no exposure column, no exposure series, no turnover series, a named flag.
    db = _db(
        fills=_tracer_fills(),
        snaps=[_snap(DAY1, 10_000.0, 60_000.0, symbol=symbol),
               _snap(DAY2, 10_000.0, 66_000.0, symbol=symbol)],
        legacy_series=_legacy_panel_rows(),
    )

    assert await _run(db) == {"status": "complete", "strategy_id": SID}

    payload = db.complete_payload()
    assert payload["computation_status"] == "complete"
    assert payload["exposure_metrics"] is None
    assert db.series("exposure_series") is None and db.series("turnover_series") is None
    _assert_both_panel_kinds_authoritative(db)
    assert [e for e in db.panel_series_calls() if e[0] == "rpc"] == []
    flags = payload["data_quality_flags"]
    assert flags["panel_inverse_leg_unsupported"] is True
    # a refusal, not a failure: the fill-derived columns are still written
    assert "position_metrics_failed" not in flags
    assert payload["trade_metrics"] is not None and payload["trade_metrics"]["total_fills"] == 2
    assert payload["volume_metrics"] is not None
    assert "panel_inverse_leg_unsupported" in (
        DataQualityFlags.__optional_keys__ | DataQualityFlags.__required_keys__
    )


@pytest.mark.asyncio
async def test_a_refusal_logs_one_warning_naming_the_strategy(
    caplog: pytest.LogCaptureFixture,
) -> None:
    # SFH2-F1 (a): a refusal stores a flag only a reader can see; the operator needs one line too.
    db = _db(snaps=[_snap(DAY1, 10_000.0, 60_000.0, symbol="BTCUSD"),
                    _snap(DAY2, 10_000.0, 66_000.0, symbol="BTCUSD")])
    caplog.set_level(logging.WARNING, logger=_RUNNER_LOGGER)

    await _run(db)

    refused = [r for r in caplog.records if r.name == _RUNNER_LOGGER and r.levelno == logging.WARNING
               and SID in r.getMessage() and "panel_inverse_leg_unsupported" in r.getMessage()]
    assert len(refused) == 1, [(r.levelname, r.getMessage()) for r in caplog.records]


@pytest.mark.asyncio
async def test_a_book_that_publishes_logs_no_refusal_warning(caplog: pytest.LogCaptureFixture) -> None:
    db = _db()
    caplog.set_level(logging.WARNING, logger=_RUNNER_LOGGER)

    await _run(db)

    assert [r for r in caplog.records if "panel_inverse_leg_unsupported" in r.getMessage()] == []


@pytest.mark.asyncio
async def test_one_non_linear_leg_among_linear_ones_refuses_the_whole_book() -> None:
    db = _db(snaps=[
        _snap(DAY1, 60_000.0, 60_000.0), _snap(DAY1, 10_000.0, 60_000.0, symbol="BTCUSD"),
        _snap(DAY2, 60_000.0, 60_000.0), _snap(DAY2, 10_000.0, 60_000.0, symbol="BTCUSD"),
    ])

    await _run(db)

    payload = db.complete_payload()
    assert payload["exposure_metrics"] is None
    assert payload["data_quality_flags"]["panel_inverse_leg_unsupported"] is True
    assert db.series("exposure_series") is None and db.series("turnover_series") is None


@pytest.mark.asyncio
@pytest.mark.parametrize("symbol", _PUBLISHED_SYMBOLS)
async def test_a_usd_stablecoin_quoted_leg_still_publishes(symbol: str) -> None:
    db = _db(snaps=[_snap(DAY1, 60_000.0, 60_000.0, symbol=symbol),
                    _snap(DAY2, 120_000.0, 60_000.0, symbol=symbol)])

    await _run(db)

    payload = db.complete_payload()
    assert "panel_inverse_leg_unsupported" not in payload["data_quality_flags"]
    assert payload["exposure_metrics"] is not None
    # 1 -> 2 coin at a constant mark of 60,000, against a peak gross of 120,000
    assert db.series("turnover_series") == [
        {"date": DAY1.isoformat(), "value": 0.0},
        {"date": DAY2.isoformat(), "value": 0.5},
    ]
    assert db.series("exposure_series") is not None


# --------------------------------------------------------------------------------------
# the stored blob is the allowlist
# --------------------------------------------------------------------------------------


def _frozen_trade_metrics_keys() -> set[str]:
    """FROZEN_TRADE_METRICS_KEYS from src/lib/metrics-parity-helper.ts: a flat array of
    double-quoted strings with `//` comment lines between members."""
    text = (_repo_root() / "src" / "lib" / "metrics-parity-helper.ts").read_text(encoding="utf-8")
    start = text.index("export const FROZEN_TRADE_METRICS_KEYS")
    body = text[start: text.index("];", start)]
    code = "\n".join(line for line in body.splitlines() if not line.strip().startswith("//"))
    return set(re.findall(r'"([a-z_]+)"', code))


def test_allowlist_python_set_equals_the_frozen_typescript_list() -> None:
    frozen = _frozen_trade_metrics_keys()
    assert len(frozen) == 33, f"parsed {len(frozen)} keys from the TS list: {sorted(frozen)}"
    assert analytics_runner.TRADE_METRICS_ALLOWLIST == frozen


@pytest.mark.asyncio
async def test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last() -> None:
    """Phase 308: a strategy that moved to another exchange keeps the old venue's fills in
    ``trades``. They belong to a key it no longer has, so neither fill reader may count them: not
    the volume read, not the position matcher. The old venue's fills are older AND newer here, so
    the two instants prove the filter too."""
    old_venue = [
        {**_fill(10, DAY1 - timedelta(days=30), "buy", 1.0, 40_000.0), "exchange": "bybit"},
        {**_fill(11, DAY3 + timedelta(days=30), "buy", 1.0, 40_000.0), "exchange": "bybit"},
    ]
    db = _db(fills=[*_tracer_fills(), *old_venue], snaps=_tracer_snapshots())

    await _run(db)

    tm = db.complete_payload()["trade_metrics"]
    assert tm["total_fills"] == 2
    assert tm["gross_volume_usd"] == 2_200.0
    # the matcher: the one closed round trip, and no open leg from the old venue
    assert (tm["total_positions"], tm["open_positions"]) == (1, 0)
    assert len(db.tables["positions"]) == 1
    assert tm["first_fill_at"] == f"{DAY1.isoformat()}T10:00:00+00:00"
    assert tm["last_fill_at"] == f"{DAY2.isoformat()}T10:00:00+00:00"


@pytest.mark.asyncio
async def test_stored_funding_settlements_change_no_figure_of_the_panel() -> None:
    """Phase 308: an earlier release stored Bybit funding settlements as fills, each with the whole
    position size. While such rows are still in the table, every stored figure must equal the one
    computed without them; the last one is newer than the last trade, so it would also move the day
    the panel names."""
    bybit = {**_strategy(), "api_keys": {"exchange": "bybit"}}
    trades = [{**f, "exchange": "bybit", "raw_data": {"execType": "Trade"}} for f in _tracer_fills()]
    funding = [
        {**_fill(20 + n, day, "buy", 1.0, 40_000.0), "exchange": "bybit", "raw_data": {"execType": "Funding"}}
        for n, day in enumerate([DAY1, DAY2, DAY3 + timedelta(days=30)])
    ]
    clean = _db(fills=trades, snaps=_tracer_snapshots(), strategy=bybit)
    mixed = _db(fills=[*trades, *funding], snaps=_tracer_snapshots(), strategy=bybit)
    await _run(clean)
    await _run(mixed)

    a, b = clean.complete_payload(), mixed.complete_payload()
    for column in ("trade_metrics", "volume_metrics", "exposure_metrics"):
        assert a[column] is not None
        assert b[column] == a[column], column
    assert b["trade_metrics"]["total_fills"] == 2
    assert [{k: v for k, v in p.items() if k != "id"} for p in mixed.tables["positions"]] == [
        {k: v for k, v in p.items() if k != "id"} for p in clean.tables["positions"]
    ]


@pytest.mark.asyncio
async def test_a_key_with_no_readable_exchange_stores_nothing() -> None:
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots(),
             strategy={**_strategy(), "api_keys": None})

    await _run(db)

    payload = db.complete_payload()
    assert payload["trade_metrics"] is None
    assert payload["data_quality_flags"]["position_metrics_error"] == "KEY_SHARING_PROBE_FAILED"


@pytest.mark.asyncio
async def test_allowlist_the_stored_blob_holds_only_allowlisted_keys() -> None:
    # One breakeven round trip: realized P&L is 0, so the producer lifts a breakeven counter into
    # its nested data_quality_flags and also emits capital_weighted_roi (neither is on the list).
    fills = [_fill(0, DAY1, "buy", 0.02, 50_000.0), _fill(1, DAY2, "sell", 0.02, 50_000.0)]
    db = _db(fills=fills, snaps=_tracer_snapshots())

    await _run(db)

    payload = db.complete_payload()
    stored = payload["trade_metrics"]
    assert stored is not None
    assert set(stored) <= analytics_runner.TRADE_METRICS_ALLOWLIST
    for off_list in ("capital_weighted_roi", "data_quality_flags", "turnover_timestamp_coverage",
                     "realized_pnl_per_trade"):
        assert off_list not in stored
    assert payload["data_quality_flags"]["breakeven_positions"] == 1
    assert "breakeven_positions" not in stored


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("env", "expected"),
    [
        (None, {"long", "short"}),
        ("true", {"long_maker", "long_taker", "short_maker", "short_taker"}),
    ],
)
async def test_trade_mix_buckets_follow_the_maker_taker_env_gate(
    monkeypatch: pytest.MonkeyPatch, env: str | None, expected: set[str],
) -> None:
    if env is None:
        monkeypatch.delenv("TRADE_MIX_HAS_MAKER_TAKER", raising=False)
    else:
        monkeypatch.setenv("TRADE_MIX_HAS_MAKER_TAKER", env)
    fills = [dict(f, is_maker=True) for f in _tracer_fills()]
    db = _db(fills=fills, snaps=_tracer_snapshots())

    await _run(db)

    assert set(db.complete_payload()["trade_metrics"]["trade_mix"]) == expected


# --------------------------------------------------------------------------------------
# empty inputs store NULL or delete, never a zero blob
# --------------------------------------------------------------------------------------

_KEYLESS_BASELINE_FLAGS = {"csv_source": True, "cumulative_method": "geometric"}


@pytest.mark.asyncio
async def test_keyed_empty_stores_null_and_the_keyless_flags_and_deletes_both_kinds() -> None:
    db = _db()
    keyless = _db(strategy=_strategy(api_key_id=None))

    assert await _run(db) == {"status": "complete", "strategy_id": SID}
    await _run(keyless)

    payload = db.complete_payload()
    assert payload["trade_metrics"] is None
    assert payload["volume_metrics"] is None
    assert payload["exposure_metrics"] is None
    assert payload["computation_status"] == "complete"
    assert payload["data_quality_flags"] == _KEYLESS_BASELINE_FLAGS
    assert payload["data_quality_flags"] == keyless.complete_payload()["data_quality_flags"]
    assert db.series("exposure_series") is None and db.series("turnover_series") is None
    _assert_both_panel_kinds_authoritative(db)
    assert [e for e in db.panel_series_calls() if e[0] == "rpc"] == [], "nothing to upsert"


@pytest.mark.asyncio
async def test_no_fills_stores_null_trade_and_volume_but_keeps_the_exposure_panel() -> None:
    db = _db(snaps=_tracer_snapshots())

    await _run(db)

    payload = db.complete_payload()
    assert payload["trade_metrics"] is None
    assert payload["volume_metrics"] is None
    assert payload["exposure_metrics"] is not None
    assert db.series("exposure_series") is not None and db.series("turnover_series") is not None
    _assert_both_panel_kinds_authoritative(db)


@pytest.mark.asyncio
async def test_no_snapshots_stores_null_exposure_and_deletes_a_legacy_turnover_row() -> None:
    legacy = [{"strategy_id": SID, "kind": "turnover_series",
               "payload": [{"date": DAY1.isoformat(), "turnover": 15025.0}]}]
    db = _db(fills=_tracer_fills(), legacy_series=legacy)
    assert db.series("turnover_series") is not None, "the legacy row is seeded"

    await _run(db)

    payload = db.complete_payload()
    assert payload["trade_metrics"] is not None
    assert payload["exposure_metrics"] is None, "never a flags-only dict"
    assert db.series("turnover_series") is None, "the legacy {date, turnover} row must be gone"
    assert db.series("exposure_series") is None
    assert "exposure_metrics_no_snapshots" not in payload["data_quality_flags"]
    _assert_both_panel_kinds_authoritative(db)


@pytest.mark.asyncio
async def test_a_keyless_strategy_deletes_both_panel_kinds_and_writes_null() -> None:
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots(), strategy=_strategy(api_key_id=None),
             legacy_series=_legacy_panel_rows())

    await _run(db)

    payload = db.complete_payload()
    assert payload["trade_metrics"] is None
    assert payload["volume_metrics"] is None
    assert payload["exposure_metrics"] is None
    assert [e for e in db.panel_series_calls() if e[0] == "rpc"] == []
    _assert_both_panel_kinds_authoritative(db)
    assert db.series("exposure_series") is None and db.series("turnover_series") is None


# --------------------------------------------------------------------------------------
# plan 286-03 Task 1: a shared key writes nothing; a keyless strategy never enters the writer
# --------------------------------------------------------------------------------------

OTHER_SID = "strat-286-other"
_SHARED_FLAGS = {
    "exposure_metrics_skipped_shared_api_key": True,
    "exposure_series_skipped_shared_api_key": True,
}


def _other_holder() -> dict[str, Any]:
    return {
        "id": OTHER_SID, "user_id": "u2", "api_key_id": KEY,
        "returns_denominator_config": None, "asset_class": None, "source": "wizard",
    }


def _legacy_panel_rows() -> list[dict[str, Any]]:
    return [
        {"strategy_id": SID, "kind": "exposure_series",
         "payload": [{"date": DAY1.isoformat(), "gross": 9.0, "net": 9.0}]},
        {"strategy_id": SID, "kind": "turnover_series",
         "payload": [{"date": DAY1.isoformat(), "turnover": 15025.0}]},
    ]


def _assert_shared_outcome(db: _Db, existing_position: dict[str, Any]) -> None:
    payload = db.complete_payload()
    assert payload["computation_status"] == "complete"
    assert payload["trade_metrics"] is None
    assert payload["volume_metrics"] is None
    assert payload["exposure_metrics"] is None
    flags = payload["data_quality_flags"]
    assert flags["exposure_metrics_skipped_shared_api_key"] is True
    assert flags["exposure_series_skipped_shared_api_key"] is True
    # no positions rewrite from account-scoped data
    assert [e for e in db.events if e[:2] == ("rpc", "reconstruct_positions_atomic")] == []
    assert db.tables["positions"] == [existing_position]
    # no new panel series, both kinds deleted (the seeded legacy rows are gone)
    assert [e for e in db.panel_series_calls() if e[0] == "rpc"] == []
    _assert_both_panel_kinds_authoritative(db)
    assert db.series("exposure_series") is None and db.series("turnover_series") is None


_SENTINEL_POSITION = {"strategy_id": SID, "symbol": "KEEPUSDT", "side": "long"}


@pytest.mark.asyncio
async def test_shared_key_writes_nothing_deletes_both_kinds_and_rewrites_no_positions() -> None:
    # S holds key-A together with T. S's snapshot rows include an ETH position that T traded
    # (position_snapshots are account-scoped), so a published series would be contaminated.
    snaps = [*_tracer_snapshots(), _snap(DAY1, 30_000.0, 3_000.0, symbol="ETHUSDT")]
    db = _db(fills=_tracer_fills(), snaps=snaps, other_strategies=[_other_holder()],
             legacy_series=_legacy_panel_rows(), positions=[dict(_SENTINEL_POSITION)])

    assert await _run(db) == {"status": "complete", "strategy_id": SID}

    _assert_shared_outcome(db, _SENTINEL_POSITION)
    # the probe decides before any read of fills or snapshots
    read_tables = {r.table for r in db.read_log}
    assert not read_tables & {"trades", "position_snapshots"}, read_tables


@pytest.mark.asyncio
async def test_exposure_reported_shared_key_takes_the_shared_arm() -> None:
    # S alone holds key-A at the probe, but compute_exposure_metrics reports a shared key (a second
    # holder appeared between the probe and that read).
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots(),
             legacy_series=_legacy_panel_rows(), positions=[dict(_SENTINEL_POSITION)])
    shared = AsyncMock(return_value={"data_quality_flags": dict(_SHARED_FLAGS)})

    with patch("services.position_reconstruction.compute_exposure_metrics", new=shared):
        assert await _run(db) == {"status": "complete", "strategy_id": SID}

    shared.assert_awaited_once()
    _assert_shared_outcome(db, _SENTINEL_POSITION)


def _assert_writer_never_entered(db: _Db, spy: AsyncMock, *, deletes: bool) -> None:
    spy.assert_not_awaited()
    assert [e for e in db.events if e[:2] == ("rpc", "reconstruct_positions_atomic")] == []
    # SFH-M1: the keyless arm reads no fills and no snapshots and writes nothing but the deletes
    assert not {r.table for r in db.read_log} & {"trades", "position_snapshots"}
    assert [e for e in db.panel_series_calls() if e[0] == "rpc"] == []
    payload = db.complete_payload()
    assert payload["trade_metrics"] is None
    assert payload["volume_metrics"] is None
    assert payload["exposure_metrics"] is None
    if deletes:
        # series rows are authoritative: a deleted-key broker strategy must not keep an old chart
        # beside its NULL trade columns, so both panel kinds are deleted
        _assert_both_panel_kinds_authoritative(db)
        assert db.series("exposure_series") is None and db.series("turnover_series") is None
    else:
        # SFH-M1 revision (SFH2-F3): a CSV upload or a composite can hold no stale panel rows, so it
        # makes no panel call at all; a transient DELETE failure must not fail it.
        assert db.panel_series_calls() == []
        assert db.series("exposure_series") is not None and db.series("turnover_series") is not None


def _keyless_db(*, source: str, members: list[dict[str, Any]] | None = None,
                existing_flags: dict[str, Any] | None = None) -> _Db:
    return _db(fills=_tracer_fills(), snaps=_tracer_snapshots(),
               strategy=_strategy(api_key_id=None, source=source),
               legacy_series=_legacy_panel_rows(), members=members, existing_flags=existing_flags)


async def _run_with_spy(db: _Db, monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    assert _REAL_COMPUTE_TRADE_PANELS is not None
    spy = AsyncMock(wraps=_REAL_COMPUTE_TRADE_PANELS)
    monkeypatch.setattr(analytics_runner, "_compute_trade_panels", spy)
    await _run(db)
    return spy


@pytest.mark.asyncio
async def test_keyless_csv_upload_never_enters_the_writer(monkeypatch: pytest.MonkeyPatch) -> None:
    db = _keyless_db(source="csv")
    _assert_writer_never_entered(db, await _run_with_spy(db, monkeypatch), deletes=False)


@pytest.mark.asyncio
async def test_a_broker_strategy_whose_key_was_deleted_never_enters_the_writer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = _keyless_db(source="wizard")
    _assert_writer_never_entered(db, await _run_with_spy(db, monkeypatch), deletes=True)


@pytest.mark.asyncio
async def test_a_former_composite_rederived_here_never_enters_the_writer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    members = [{"id": "m1", "strategy_id": SID}, {"id": "m2", "strategy_id": SID}]
    db = _keyless_db(source="wizard", members=members, existing_flags={"composite": True})
    _assert_writer_never_entered(db, await _run_with_spy(db, monkeypatch), deletes=False)


# --------------------------------------------------------------------------------------
# plan 286-03 Task 2: an unverified unit writes its dollar keys null; no dollar reaches a public column
# --------------------------------------------------------------------------------------

_UNVERIFIED_TRADE_KEYS = (
    "expectancy", "avg_winning_trade", "avg_losing_trade", "total_volume_usd", "gross_volume_usd",
    "mean_trade_size_usd", "mean_daily_turnover_usd", "mean_monthly_turnover_usd",
)
_VOLUME_DOLLAR_KEYS = (
    "gross_volume_usd", "mean_trade_size_usd", "mean_daily_turnover_usd", "mean_monthly_turnover_usd",
)
_UNIT_FREE_KEYS = ("win_rate", "total_positions")
# SFH-M6: ratios built from the unverified realized P&L, so a native-unit or unit-switched record
# writes them null too (counts and win rate stay).
_PNL_DERIVED_RATIO_KEYS = (
    "risk_reward_ratio", "weighted_risk_reward_ratio", "sqn", "profit_factor_long",
    "profit_factor_short", "avg_roi", "best_trade_roi", "worst_trade_roi",
)
_VALID_SWITCH = {
    "coin": "BTC",
    "last_usd_day": DAY1.isoformat(),
    "first_coin_return_day": DAY2.isoformat(),
}


async def _stored_payload(existing_flags: dict[str, Any] | None) -> dict[str, Any]:
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots(), existing_flags=existing_flags)
    assert await _run(db) == {"status": "complete", "strategy_id": SID}
    return db.complete_payload()


def _assert_dollar_keys_null_and_flagged(payload: dict[str, Any], usd: dict[str, Any]) -> None:
    tm = payload["trade_metrics"]
    for key in _UNVERIFIED_TRADE_KEYS:
        assert key in tm and tm[key] is None, f"{key} must be present and null, got {tm.get(key)!r}"
    buckets = tm["trade_mix"]
    assert buckets, "the trade_mix buckets stay"
    for name, bucket in buckets.items():
        assert bucket["total_notional"] is None, f"bucket {name} notional must be null"
        assert bucket["count"] == usd["trade_metrics"]["trade_mix"][name]["count"]
    for key in _UNIT_FREE_KEYS:
        assert tm[key] == usd["trade_metrics"][key], f"{key} is unit-free and must be kept"
    assert tm["total_positions"] == 1 and tm["win_rate"] == 1.0
    vm = payload["volume_metrics"]
    for key in _VOLUME_DOLLAR_KEYS:
        assert key in vm and vm[key] is None, f"volume_metrics.{key} must be null, got {vm.get(key)!r}"
    assert payload["data_quality_flags"]["trade_pnl_unit_unverified"] is True
    assert payload["computation_status"] == "complete"


@pytest.mark.asyncio
async def test_usd_record_keeps_every_dollar_key_and_carries_no_unverified_flag() -> None:
    payload = await _stored_payload(None)

    tm = payload["trade_metrics"]
    for key in _UNVERIFIED_TRADE_KEYS:
        assert isinstance(tm[key], (int, float)), f"{key} is a number on a USD record"
    for bucket in tm["trade_mix"].values():
        assert isinstance(bucket["total_notional"], (int, float))
    assert all(isinstance(payload["volume_metrics"][k], (int, float)) for k in _VOLUME_DOLLAR_KEYS)
    assert "trade_pnl_unit_unverified" not in payload["data_quality_flags"]


@pytest.mark.asyncio
async def test_native_unit_record_writes_its_dollar_keys_null_and_says_so() -> None:
    usd = await _stored_payload(None)
    payload = await _stored_payload({"native_unit": "BTC"})

    _assert_dollar_keys_null_and_flagged(payload, usd)
    assert payload["data_quality_flags"]["native_unit"] == "BTC"


@pytest.mark.asyncio
async def test_unit_switched_record_writes_its_dollar_keys_null_and_says_so() -> None:
    usd = await _stored_payload(None)
    payload = await _stored_payload({"unit_switch": dict(_VALID_SWITCH)})

    _assert_dollar_keys_null_and_flagged(payload, usd)
    assert payload["data_quality_flags"]["unit_switch"] == _VALID_SWITCH


@pytest.mark.asyncio
async def test_a_malformed_unit_switch_is_not_a_unit_switch() -> None:
    payload = await _stored_payload({"unit_switch": {"coin": "BTC"}})

    assert "trade_pnl_unit_unverified" not in payload["data_quality_flags"]
    assert isinstance(payload["trade_metrics"]["expectancy"], (int, float))


def _winner_and_loser_fills() -> list[dict[str, Any]]:
    # long winner (50,000 -> 60,000), long loser (50,000 -> 40,000), short winner (sold 60,000, covered
    # 55,000) and a short loser (sold 55,000, covered 58,000): every P&L ratio has an input on both sides.
    d = [DAY1 + timedelta(days=n) for n in range(8)]
    return [
        _fill(0, d[0], "buy", 0.02, 50_000.0), _fill(1, d[1], "sell", 0.02, 60_000.0),
        _fill(2, d[1], "buy", 0.02, 50_000.0), _fill(3, d[2], "sell", 0.02, 40_000.0),
        _fill(4, d[3], "sell", 0.02, 60_000.0), _fill(5, d[4], "buy", 0.02, 55_000.0),
        _fill(6, d[5], "sell", 0.02, 55_000.0), _fill(7, d[6], "buy", 0.02, 58_000.0),
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "flags",
    [{"native_unit": "BTC"}, {"unit_switch": dict(_VALID_SWITCH)}],
    ids=["native-unit", "unit-switch"],
)
async def test_an_unverified_unit_also_nulls_every_ratio_built_from_the_unverified_pnl(
    flags: dict[str, Any],
) -> None:
    usd_db = _db(fills=_winner_and_loser_fills(), snaps=_tracer_snapshots())
    await _run(usd_db)
    usd = usd_db.complete_payload()["trade_metrics"]
    for key in _PNL_DERIVED_RATIO_KEYS:
        assert isinstance(usd[key], (int, float)), f"{key} is a number on a USD record, got {usd[key]!r}"

    db = _db(fills=_winner_and_loser_fills(), snaps=_tracer_snapshots(), existing_flags=flags)
    await _run(db)
    tm = db.complete_payload()["trade_metrics"]

    for key in _PNL_DERIVED_RATIO_KEYS:
        assert key in tm and tm[key] is None, f"{key} must be present and null, got {tm.get(key)!r}"
    # counts and the win rate carry no unit, so they stay
    for key in ("total_positions", "winners_count", "losers_count", "long_count", "short_count",
                "win_rate"):
        assert tm[key] == usd[key], key
    assert tm["total_positions"] == 4 and tm["winners_count"] == 2 and tm["losers_count"] == 2
    assert tm["win_rate"] == 0.5


def _numeric_leaves(node: Any) -> list[float]:
    if isinstance(node, bool):
        return []
    if isinstance(node, (int, float)):
        return [float(node)]
    if isinstance(node, dict):
        return [x for v in node.values() for x in _numeric_leaves(v)]
    if isinstance(node, (list, tuple)):
        return [x for v in node for x in _numeric_leaves(v)]
    return []


@pytest.mark.asyncio
async def test_no_dollar_figure_reaches_an_anon_readable_column() -> None:
    buy_cost, sell_cost, size = 123_457.89, 98_765.43, 314_159.27
    fills = [_fill(0, DAY1, "buy", 1.0, buy_cost), _fill(1, DAY2, "sell", 1.0, sell_cost)]
    snaps = [_snap(DAY1, size, buy_cost), _snap(DAY2, size, sell_cost)]
    db = _db(fills=fills, snaps=snaps)

    await _run(db)

    payload = db.complete_payload()
    # every dollar figure these inputs imply, computed here from the seeded numbers
    figures = {
        buy_cost, sell_cost, buy_cost + sell_cost, (buy_cost + sell_cost) / 2,
        size, buy_cost - sell_cost, sell_cost - buy_cost,
    }
    assert payload["trade_metrics"] is not None and payload["exposure_metrics"] is not None
    # the dollar figures DO reach the private columns, so the seeds are real
    assert any(abs(v - buy_cost) < 0.005 for v in _numeric_leaves(payload["trade_metrics"]))
    assert any(abs(v - size) < 0.005 for v in _numeric_leaves(payload["exposure_metrics"]))

    turnover_values = [p["value"] for p in db.series("turnover_series") or []]
    assert turnover_values, "the turnover series is written"
    public = {
        "data_quality_flags": _numeric_leaves(payload["data_quality_flags"]),
        "metrics_json": _numeric_leaves(payload["metrics_json"]),
        "turnover_series": turnover_values,
    }
    for where, leaves in public.items():
        for leaf in leaves:
            for figure in figures:
                assert abs(leaf - figure) >= 0.005, f"the dollar figure {figure} reached {where}: {leaf}"
        assert not any(str(f) in json.dumps(leaves) for f in (buy_cost, sell_cost, size))

    declared = DataQualityFlags.__optional_keys__ | DataQualityFlags.__required_keys__
    assert set(payload["data_quality_flags"]) <= declared, (
        f"undeclared flag keys: {sorted(set(payload['data_quality_flags']) - declared)}"
    )


# --------------------------------------------------------------------------------------
# plan 286-04 Task 1: a failed writer stores nothing, names its stage, and the compute completes
# (founder ruling Q2, 2026-12-14: "Store nothing (Recommended)")
# --------------------------------------------------------------------------------------

_BOOM = RuntimeError("boom 987654.32")
_RUNNER_LOGGER = "quantalyze.analytics.runner"


def _assert_stored_nothing(
    db: _Db, caplog: pytest.LogCaptureFixture, *, code: str, pair: tuple[str, str] | None,
) -> None:
    payload = db.complete_payload()
    assert payload["computation_status"] == "complete", payload["computation_status"]
    assert payload["trade_metrics"] is None
    assert payload["volume_metrics"] is None
    assert payload["exposure_metrics"] is None
    # nothing is upserted, both kinds are deleted (the seeded legacy rows are gone)
    assert [e for e in db.panel_series_calls() if e[0] == "rpc"] == []
    _assert_both_panel_kinds_authoritative(db)
    assert db.series("exposure_series") is None and db.series("turnover_series") is None
    flags = payload["data_quality_flags"]
    assert flags["position_metrics_failed"] is True
    assert flags["position_metrics_error"] == code
    if pair is not None:
        assert flags[pair[0]] is True
        assert flags[pair[1]] == code
    # T-286-12: a fixed code, never the exception text, in the anon-readable flags
    assert "987654.32" not in json.dumps(flags)
    assert "boom" not in json.dumps(flags)
    # SFH-M3: a failure in the transform stage is a programming-error shape and logs at ERROR (what
    # Sentry sees); every read-stage failure from an unreliable dependency stays a WARNING
    level = logging.ERROR if code == "TRADE_PANELS_COMPUTE_FAILED" else logging.WARNING
    warned = [r for r in caplog.records
              if r.name == _RUNNER_LOGGER and r.levelno == level
              and SID in r.getMessage() and code in r.getMessage()]
    assert len(warned) == 1, [(r.levelname, r.getMessage()) for r in caplog.records]
    assert "RuntimeError" in warned[0].getMessage()
    assert warned[0].exc_info is not None, "the traceback goes to the operator log"


def _fail_read(table: str) -> Any:
    def install(db: _Db) -> None:
        db.errors[table] = _BOOM
    return install


_STAGES = [
    pytest.param(
        "fills", "FILLS_FETCH_FAILED", ("fills_fetch_failed", "fills_fetch_error"), id="fills-read",
    ),
    pytest.param(
        "snapshots-loader", "SNAPSHOTS_LOAD_FAILED",
        ("position_snapshots_unavailable", "position_snapshots_error"), id="snapshot-loader",
    ),
    pytest.param(
        "exposure", "SNAPSHOTS_LOAD_FAILED",
        ("position_snapshots_unavailable", "position_snapshots_error"), id="compute-exposure",
    ),
    pytest.param(
        "reconstruct", "RECONSTRUCTION_FAILED",
        ("position_reconstruction_failed", "position_reconstruction_error"), id="reconstruct",
    ),
    pytest.param(
        "positions-read", "POSITION_SIDE_VOLUME_FAILED",
        ("position_side_volume_failed", "position_side_volume_error"), id="positions-read",
    ),
    pytest.param("mix", "TRADE_PANELS_COMPUTE_FAILED", None, id="transform-mix"),
    pytest.param("grid", "TRADE_PANELS_COMPUTE_FAILED", None, id="transform-quantity-grid"),
    pytest.param("probe-raises", "KEY_SHARING_PROBE_FAILED", None, id="probe-raises"),
    pytest.param("probe-non-list", "KEY_SHARING_PROBE_FAILED", None, id="probe-non-list"),
]


def _is_probe(table: str, eq: dict[str, Any]) -> bool:
    return table == "strategies" and "api_key_id" in eq


def _inject(db: _Db, stage: str) -> list[Any]:
    """Make ``stage`` fail; returns the context managers (patches) the caller must enter."""
    patches: list[Any] = []
    if stage == "fills":
        db.errors["trades"] = _BOOM
    elif stage == "positions-read":
        db.errors["positions"] = _BOOM
    elif stage == "snapshots-loader":
        patches.append(patch("services.analytics_runner._load_position_time_series",
                             new=AsyncMock(side_effect=_BOOM)))
    elif stage == "exposure":
        patches.append(patch("services.position_reconstruction.compute_exposure_metrics",
                             new=AsyncMock(side_effect=_BOOM)))
    elif stage == "reconstruct":
        patches.append(patch("services.position_reconstruction.reconstruct_positions",
                             new=AsyncMock(side_effect=_BOOM)))
    elif stage == "mix":
        patches.append(patch("services.analytics_runner._compute_trade_mix", side_effect=_BOOM))
    elif stage == "grid":
        patches.append(patch("services.analytics_runner._usd_grid_to_quantity_grid",
                             side_effect=_BOOM))
    elif stage == "probe-raises":
        def _raise() -> Any:
            raise _BOOM
        db.read_hooks.append((_is_probe, _raise))
    elif stage == "probe-non-list":
        db.read_hooks.append((_is_probe, lambda: MagicMock(data="not a list 987654.32")))
    else:  # pragma: no cover
        raise AssertionError(stage)
    return patches


@pytest.mark.asyncio
@pytest.mark.parametrize(("stage", "code", "pair"), _STAGES)
async def test_a_failed_writer_stage_stores_nothing_names_its_stage_and_still_completes(
    stage: str, code: str, pair: tuple[str, str] | None, caplog: pytest.LogCaptureFixture,
) -> None:
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots(), legacy_series=_legacy_panel_rows())
    patches = _inject(db, stage)
    caplog.set_level(logging.WARNING, logger=_RUNNER_LOGGER)

    from contextlib import ExitStack
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        assert await _run(db) == {"status": "complete", "strategy_id": SID}

    _assert_stored_nothing(db, caplog, code=code, pair=pair)
    if stage.startswith("probe"):
        # fail CLOSED: the probe could not say "unshared", so nothing past it runs
        assert [e for e in db.events if e[:2] == ("rpc", "reconstruct_positions_atomic")] == []
        assert not {r.table for r in db.read_log} & {"trades", "position_snapshots"}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bug",
    [TypeError("t"), KeyError("k"), AttributeError("a"), ValueError("v"), ZeroDivisionError("z")],
    ids=lambda e: type(e).__name__,
)
async def test_a_bug_shaped_exception_in_a_read_stage_logs_at_error_and_still_stores_nothing(
    bug: Exception, caplog: pytest.LogCaptureFixture,
) -> None:
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots(), legacy_series=_legacy_panel_rows())
    db.errors["trades"] = bug
    caplog.set_level(logging.WARNING, logger=_RUNNER_LOGGER)

    assert await _run(db) == {"status": "complete", "strategy_id": SID}

    payload = db.complete_payload()
    assert payload["trade_metrics"] is None and payload["exposure_metrics"] is None
    assert payload["data_quality_flags"]["position_metrics_error"] == "FILLS_FETCH_FAILED"
    errors = [r for r in caplog.records if r.name == _RUNNER_LOGGER and r.levelno == logging.ERROR
              and SID in r.getMessage() and "FILLS_FETCH_FAILED" in r.getMessage()]
    assert len(errors) == 1, [(r.levelname, r.getMessage()) for r in caplog.records]
    assert type(bug).__name__ in errors[0].getMessage()
    assert errors[0].exc_info is not None and errors[0].exc_info[1] is bug


@pytest.mark.asyncio
async def test_a_malformed_fill_cost_is_coerced_to_zero_not_a_failed_fills_fetch() -> None:
    # Two clean fills (1,000 and 1,200) and a third whose cost is not a number. The bad cost adds
    # nothing to the volume, and it is not a fills FETCH failure: the panels are still stored.
    bad = _fill(2, DAY3, "buy", 0.01, 60_000.0)
    bad["cost"] = "n/a"
    db = _db(fills=[*_tracer_fills(), bad], snaps=_tracer_snapshots())

    assert await _run(db) == {"status": "complete", "strategy_id": SID}

    payload = db.complete_payload()
    flags = payload["data_quality_flags"]
    assert "position_metrics_failed" not in flags and "fills_fetch_failed" not in flags, flags
    assert payload["trade_metrics"] is not None
    assert payload["trade_metrics"]["total_fills"] == 3
    assert payload["volume_metrics"]["gross_volume_usd"] == 1_000.0 + 1_200.0
    assert db.series("exposure_series") is not None


@pytest.mark.asyncio
async def test_a_non_finite_size_in_a_snapshot_stores_nothing_never_a_nan_in_the_payload(
    caplog: pytest.LogCaptureFixture,
) -> None:
    # The one snapshot day carries a NaN size_usd. The turnover loader zeroes it, but the exposure
    # aggregates (a one-day mean and max, where no stdev guards the helper) would be NaN, which
    # cannot be stored as JSON and used to fail the whole flip.
    snaps = [_snap(DAY2, float("nan"), 60_000.0)]
    db = _db(fills=_tracer_fills(), snaps=snaps, legacy_series=_legacy_panel_rows())
    caplog.set_level(logging.WARNING, logger=_RUNNER_LOGGER)

    assert await _run(db) == {"status": "complete", "strategy_id": SID}

    payload = db.complete_payload()
    assert payload["computation_status"] == "complete"
    assert payload["exposure_metrics"] is None
    assert payload["trade_metrics"] is None and payload["volume_metrics"] is None
    flags = payload["data_quality_flags"]
    assert flags["position_metrics_failed"] is True
    assert flags["position_metrics_error"] == "TRADE_PANELS_COMPUTE_FAILED"
    json.dumps(flags, allow_nan=False)
    assert db.series("exposure_series") is None and db.series("turnover_series") is None
    _assert_both_panel_kinds_authoritative(db)
    assert any(r.levelno == logging.ERROR and "TRADE_PANELS_COMPUTE_FAILED" in r.getMessage()
               for r in caplog.records)


@pytest.mark.asyncio
async def test_a_failed_panel_series_upsert_stores_nothing_and_stamps_the_sibling_pair(
    caplog: pytest.LogCaptureFixture,
) -> None:
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots(), legacy_series=_legacy_panel_rows())

    def _fail_panel_batch(name: str, payload: dict[str, Any]) -> None:
        if name == "upsert_strategy_analytics_series_batch" and set(payload["p_kinds"]) & PANEL_KINDS:
            raise _BOOM

    db.rpc_hook = _fail_panel_batch
    caplog.set_level(logging.WARNING, logger=_RUNNER_LOGGER)

    assert await _run(db) == {"status": "complete", "strategy_id": SID}

    payload = db.complete_payload()
    assert payload["computation_status"] == "complete"
    assert payload["trade_metrics"] is None
    assert payload["volume_metrics"] is None
    assert payload["exposure_metrics"] is None
    # the cash_settlement persist still ran, then both panel kinds were deleted
    assert [e for e in db.events if e[:2] == ("rpc", "upsert_strategy_analytics_series_batch")
            and "cash_settlement" in e[2]]
    assert db.series("exposure_series") is None and db.series("turnover_series") is None
    assert {e[2] for e in db.events if e[0] == "delete" and e[1] == "strategy_analytics_series"
            } >= PANEL_KINDS
    flags = payload["data_quality_flags"]
    assert flags["sibling_kinds_failed"] is True
    assert flags["sibling_kinds_error"] == "SIBLING_BATCH_UPSERT_FAILED"
    assert flags["position_metrics_failed"] is True
    assert flags["position_metrics_error"] == "SIBLING_BATCH_UPSERT_FAILED"
    assert "987654.32" not in json.dumps(flags)
    assert any(r.name == _RUNNER_LOGGER and r.levelno == logging.WARNING and SID in r.getMessage()
               for r in caplog.records)


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", sorted(PANEL_KINDS))
async def test_a_failed_delete_of_a_panel_series_fails_the_run_so_the_job_retries(kind: str) -> None:
    # No snapshots: both kinds are deletes, so the failing delete is reached whichever kind it names.
    db = _db(fills=_tracer_fills(), legacy_series=_legacy_panel_rows())

    def _fail_delete(table: str, deleted_kind: Any) -> None:
        if table == "strategy_analytics_series" and deleted_kind == kind:
            raise _BOOM

    db.delete_hook = _fail_delete

    with pytest.raises(CsvComputationFailed):
        await _run(db)

    statuses = [p.get("computation_status") for p in db.analytics_upserts]
    assert "complete" not in statuses and "complete_with_warnings" not in statuses, statuses
    assert "failed" in statuses, statuses


def _failing_panel_delete(db: _Db) -> None:
    def _fail_delete(table: str, deleted_kind: Any) -> None:
        if table == "strategy_analytics_series" and deleted_kind in PANEL_KINDS:
            raise _BOOM

    db.delete_hook = _fail_delete


@pytest.mark.asyncio
@pytest.mark.parametrize("which", ["csv_upload", "composite"])
async def test_a_transient_panel_delete_failure_cannot_fail_a_csv_upload_or_a_composite(
    which: str,
) -> None:
    # SFH-M1 revision: neither can hold a stale panel row, so neither makes a panel call and a
    # failing DELETE is never reached.
    if which == "csv_upload":
        db = _keyless_db(source="csv")
    else:
        members = [{"id": "m1", "strategy_id": SID}, {"id": "m2", "strategy_id": SID}]
        db = _keyless_db(source="wizard", members=members, existing_flags={"composite": True})
    _failing_panel_delete(db)

    assert await _run(db) == {"status": "complete", "strategy_id": SID}
    assert db.complete_payload()["trade_metrics"] is None


@pytest.mark.asyncio
async def test_a_deleted_key_broker_strategy_still_retries_on_a_failed_panel_delete() -> None:
    db = _keyless_db(source="wizard")
    _failing_panel_delete(db)

    with pytest.raises(CsvComputationFailed):
        await _run(db)


_TRUNCATED = PaginatedSelectTruncated(1000, 1000, "writer read strategy_id=x")


def _inject_truncation(db: _Db, where: str) -> list[Any]:
    patches: list[Any] = []
    if where == "probe":
        def _raise() -> Any:
            raise _TRUNCATED
        db.read_hooks.append((_is_probe, _raise))
    elif where == "fills":
        db.errors["trades"] = _TRUNCATED
    elif where == "snapshot-loader":
        patches.append(patch("services.analytics_runner._load_position_time_series",
                             new=AsyncMock(side_effect=_TRUNCATED)))
    elif where == "exposure":
        patches.append(patch("services.position_reconstruction.compute_exposure_metrics",
                             new=AsyncMock(side_effect=_TRUNCATED)))
    elif where == "reconstruct":
        patches.append(patch("services.position_reconstruction.reconstruct_positions",
                             new=AsyncMock(side_effect=_TRUNCATED)))
    elif where == "positions-read":
        db.errors["positions"] = _TRUNCATED
    elif where == "panel-upsert":
        def _truncate_panel_batch(name: str, payload: dict[str, Any]) -> None:
            if name == "upsert_strategy_analytics_series_batch" and set(payload["p_kinds"]) & PANEL_KINDS:
                raise _TRUNCATED
        db.rpc_hook = _truncate_panel_batch
    else:  # pragma: no cover
        raise AssertionError(where)
    return patches


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "where",
    ["probe", "fills", "snapshot-loader", "exposure", "reconstruct", "positions-read", "panel-upsert"],
)
async def test_a_pagination_truncation_in_any_writer_read_stays_fail_loud(where: str) -> None:
    db = _db(fills=_tracer_fills(), snaps=_tracer_snapshots(), legacy_series=_legacy_panel_rows())
    patches = _inject_truncation(db, where)

    from contextlib import ExitStack
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        with pytest.raises(PaginatedSelectTruncated):
            await _run(db)

    statuses = [p.get("computation_status") for p in db.analytics_upserts]
    assert "complete" not in statuses and "complete_with_warnings" not in statuses, statuses
    failed = [p for p in db.analytics_upserts if p.get("computation_status") == "failed"]
    assert failed and "CSV analytics aborted: the dataset exceeds" in failed[-1]["computation_error"]
    # no panel-series DELETE after a truncation (a panel-upsert truncation fires the batch RPC that
    # raised, and nothing after it); the legacy rows are left alone
    assert [e for e in db.panel_series_calls() if e[0] == "delete"] == []
    assert db.series("exposure_series") is not None, "the legacy rows were left alone"


# --------------------------------------------------------------------------------------
# plan 286-04 Task 2: a PROD-scale strategy is read in full through 1000-row pages
# --------------------------------------------------------------------------------------

_SCALE_SYMBOLS = ("BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "ADAUSDT")


@pytest.mark.asyncio
async def test_scale_7000_fills_and_3000_snapshots_are_read_in_full_through_1000_row_pages() -> None:
    # 3,500 round trips (a buy, then a sell of the same size one minute later) over 5 symbols: every round trip closes one position, so reconstruction writes 3,500 positions, far
    # past the 1,000-row ceiling the double serves per response.
    start = pd.Timestamp("2024-01-01T00:00:00+00:00")
    fills: list[dict[str, Any]] = []
    for k in range(3_500):
        symbol = _SCALE_SYMBOLS[k % 5]
        opened = start + pd.Timedelta(minutes=2 * k)
        buy = _fill(2 * k, DAY1, "buy", 0.01, 50_000.0, symbol=symbol)
        sell = _fill(2 * k + 1, DAY1, "sell", 0.01, 50_500.0, symbol=symbol)
        buy["timestamp"] = opened.isoformat()
        sell["timestamp"] = (opened + pd.Timedelta(minutes=1)).isoformat()
        fills += [buy, sell]
    first_day = date(2023, 1, 1)
    snaps = [
        _snap(first_day + timedelta(days=d), 1_000.0 + 10 * d + i, 50_000.0 + d, symbol=sym)
        for d in range(600) for i, sym in enumerate(_SCALE_SYMBOLS)
    ]
    assert len(fills) == 7_000 and len(snaps) == 3_000
    db = _db(fills=fills, snaps=snaps, legacy_series=_legacy_panel_rows())

    started = time.perf_counter()
    assert await _run(db) == {"status": "complete", "strategy_id": SID}
    elapsed = time.perf_counter() - started
    print(f"scale arm wall time: {elapsed:.2f}s")

    payload = db.complete_payload()
    assert payload["trade_metrics"]["total_fills"] == 7_000, "every fill was read, past the 1000-row cap"
    written = next(p["p_positions"] for n, p in db.rpc_log if n == "reconstruct_positions_atomic")
    assert len(written) > 1_000, f"reconstruction wrote {len(written)} positions; the arm needs more than a page"
    assert db.served["positions"] == len(written), (
        f"the writer's positions read served {db.served['positions']} of {len(written)} rows"
    )
    assert len(db.series("exposure_series") or []) == 600, "every snapshot day reached the series"
    assert db.served["position_snapshots"] >= 3_000
    assert elapsed < 30.0, f"the writer took {elapsed:.1f}s on a 7,000-fill strategy"
