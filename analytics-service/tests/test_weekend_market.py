"""The MT5 weekend rule (founder, 2026-12-30): which days and which clock a risk figure uses.

An MT5 record has a row for every calendar day. Scaling the deviation of those rows by
sqrt(252) understated volatility by up to 17 %, because about 104 of the 365 rows a year are
weekends. A weekend move counts on its weekend day when the account trades a weekend market
(365), and on Monday when it does not (252). Returns, CAGR and drawdown never move.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import numpy as np
import pandas as pd
import pytest

from services.basis_series import BasisSeriesResult, derive_basis_series
from services.metrics import compute_all_metrics
from services.weekend_market import (
    blend_weekend_market,
    classify_weekend_market,
    fold_weekends,
    risk_clock,
)

CASES: dict[str, Any] = json.loads(
    (Path(__file__).parent / "fixtures" / "weekend_market_cases.json").read_text()
)

# Every figure the rule may move. Anything else that differs between two markers is a defect.
_RISK_KEYS = {
    "volatility", "sharpe", "sortino", "sortino_90d", "volatility_90d", "sharpe_90d",
    "smart_sharpe", "smart_sortino", "alpha", "beta", "info_ratio", "treynor", "correlation",
    "r_squared", "btc_rolling_correlation_90d",
}


def _series(rows: list[list[Any]]) -> pd.Series:
    return pd.Series(
        [np.nan if v is None else float(v) for _, v in rows],
        index=pd.DatetimeIndex([d for d, _ in rows]),
        dtype="float64",
    )


def _record() -> tuple[pd.Series, pd.Series]:
    closes = _series(CASES["record"]["btc_closes"])
    return _series(CASES["record"]["returns"]), closes.pct_change().dropna()


def _derive(benchmark: pd.Series | None, **overrides: Any) -> BasisSeriesResult:
    args = {"periods_per_year": 252, "cumulative_method": "geometric", "day_basis": "calendar"}
    return derive_basis_series(_record()[0], benchmark, **{**args, **overrides})


def _utc(y: int, m: int, d: int, h: int) -> int:
    return int(datetime(y, m, d, h, tzinfo=timezone.utc).timestamp())


def _fill(symbol: object, time: int = _utc(2026, 6, 3, 12), side: int = 0) -> dict[str, Any]:
    return {"type": side, "symbol": symbol, "time": time}


# --------------------------------------------------------------------------- the marker


@pytest.mark.parametrize(
    ("deals", "marker"),
    [
        pytest.param([_fill("EURUSD"), _fill("XAUUSD.r"), _fill("US30.cash")], "closed", id="fx-metal-index"),
        # One crypto trade anywhere decides the whole record (house rule: 365 if any leg is crypto).
        pytest.param([_fill("EURUSD"), _fill("BTCUSD.x", side=1)], "open", id="fx-then-crypto"),
        pytest.param([_fill("EURUSD"), _fill("ACME.US")], "unknown", id="unrecognised-symbol"),
        pytest.param([_fill(None)], "unknown", id="no-symbol"),
        # A stablecoin cross trades all week although its name starts like an FX pair.
        *(
            pytest.param([_fill("EURUSD"), _fill(s)], "open", id=s)
            for s in ("EURUSDT", "GBPUSDC", "XAUUSDT", "USDTUSD")
        ),
        # ...while a lower-case "c" is a broker's cent account, and USD/CAD is no USDC pair.
        pytest.param([_fill("EURUSDc"), _fill("USDCAD"), _fill("USDTRY")], "closed", id="cent-account"),
        # A fill while FX is shut proves a weekend market whatever the broker calls the symbol.
        pytest.param([_fill("ACME.US", _utc(2026, 6, 6, 12))], "open", id="saturday-fill"),
        # FX reopens on Sunday evening: that fill is an ordinary FX fill, not a weekend market.
        pytest.param([_fill("EURUSD", _utc(2026, 6, 7, 21))], "closed", id="sunday-reopen"),
        # A weekend deposit or a swap booking is not a trade.
        pytest.param(
            [_fill("EURUSD"), {"type": 2, "time": _utc(2026, 6, 6, 12)}], "closed", id="weekend-deposit"
        ),
        pytest.param([{"type": 2, "time": _utc(2026, 6, 6, 12)}], None, id="never-traded"),
        pytest.param([], None, id="no-deals"),
    ],
)
def test_the_marker_comes_from_what_was_traded_and_when(
    deals: list[dict[str, Any]], marker: str | None
) -> None:
    assert classify_weekend_market(deals, 0) == marker


# --------------------------------------------------------------------------- the shared cases


@pytest.mark.parametrize("case", CASES["risk_clock"], ids=str)
def test_risk_clock_shared_cases(case: dict[str, Any]) -> None:
    assert risk_clock(case["asset_periods"], case["marker"]) == (case["periods_per_year"], case["fold"])


@pytest.mark.parametrize("case", CASES["fold"], ids=lambda c: c["name"])
def test_fold_shared_cases(case: dict[str, Any]) -> None:
    folded = fold_weekends(_series(case["rows"]))
    pd.testing.assert_series_equal(folded, _series(case["folded"]), check_freq=False, atol=1e-15)


@pytest.mark.parametrize("marker", ["closed", "open", None])
def test_the_figures_match_the_independent_calculation(marker: str | None) -> None:
    """Volatility, Sharpe, Sortino, alpha, beta and information ratio stand on ONE set of days.

    The expected values were computed without either engine, and the TypeScript factsheet runs the
    same record, so this is also the Python/TypeScript parity check."""
    returns, btc = _record()
    periods, fold = risk_clock(252, marker)  # type: ignore[arg-type]
    m = compute_all_metrics(returns, btc, periods_per_year=periods, fold_weekends=fold).metrics_json
    want = CASES["record"]["expected"][marker or "no_marker"]
    # The record's length never depends on the marker, so no minimum-record gate moves.
    assert m["metrics_json"]["record_observations"] == len(returns)
    got = {
        "volatility": m["volatility"],
        "sharpe": m["sharpe"],
        "sortino": m["sortino"],
        "beta": m["metrics_json"]["beta"],
        "alpha": m["metrics_json"]["alpha"],
        "information_ratio": m["metrics_json"]["info_ratio"],
    }
    assert got == pytest.approx(want, rel=1e-9)


# --------------------------------------------------------------------------- what may move


def _flat(m: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in m.items() if k != "metrics_json"}
    out.update({f"mj.{k}": v for k, v in m["metrics_json"].items()})
    return out


@pytest.mark.parametrize("marker", ["closed", "open"])
def test_only_risk_and_benchmark_figures_move(marker: str) -> None:
    _, btc = _record()
    base = _derive(btc)
    marked = _derive(btc, weekend_market=marker)

    assert marked.series_rows == base.series_rows
    assert marked.gap_spans == base.gap_spans
    before, after = _flat(base.metrics_json), _flat(marked.metrics_json)
    moved = {k for k in before if json.dumps(before[k], default=str) != json.dumps(after[k], default=str)}
    assert {"volatility", "sharpe", "sortino", "mj.alpha", "mj.info_ratio"} <= moved
    allowed = _RISK_KEYS | {f"mj.{k}" for k in _RISK_KEYS} | {"rolling_metrics"}
    assert moved <= allowed, sorted(moved - allowed)


def test_a_record_without_a_marker_is_byte_identical() -> None:
    _, btc = _record()
    base = _derive(btc)
    same = _derive(btc, weekend_market=None)
    assert "weekend_market" not in same.conventions
    assert same.conventions == base.conventions
    assert json.dumps(same.metrics_json, default=str) == json.dumps(
        base.metrics_json, default=str
    )


def test_a_closed_record_scores_like_the_same_account_reported_on_weekdays_only() -> None:
    """The point of the rule: an FX account must not look calmer because its terminal also
    writes Saturday and Sunday rows. Every rolling and benchmark figure is included."""
    returns, btc = _record()
    folded = fold_weekends(returns)
    a = compute_all_metrics(returns, btc, periods_per_year=252, fold_weekends=True)
    b = compute_all_metrics(folded, btc, periods_per_year=252)
    for key in ("volatility", "sharpe", "sortino", "rolling_metrics"):
        assert a.metrics_json[key] == b.metrics_json[key], key
    for key in ("alpha", "beta", "info_ratio", "treynor", "correlation", "r_squared",
                "btc_rolling_correlation_90d"):
        want = b.metrics_json["metrics_json"][key]
        assert a.metrics_json["metrics_json"][key] == (
            pytest.approx(want, rel=1e-9) if key == "treynor" else want
        ), key
    for key in ("rolling_alpha", "rolling_beta", "rolling_sortino_3m", "rolling_volatility_3m"):
        assert a.sibling_kinds[key] == b.sibling_kinds[key], key


def test_the_one_year_window_of_a_closed_record_reads_weekdays_only() -> None:
    idx = pd.date_range("2024-01-01", periods=500, freq="D")
    returns = pd.Series(np.random.default_rng(7).normal(0.0005, 0.01, len(idx)), index=idx)
    a = compute_all_metrics(returns, None, periods_per_year=252, fold_weekends=True).metrics_json
    b = compute_all_metrics(fold_weekends(returns), None, periods_per_year=252).metrics_json
    for key in ("volatility_1y", "sharpe_1y", "sortino_1y"):
        assert b["rolling_metrics"][key], key
        assert a["rolling_metrics"][key] == b["rolling_metrics"][key], key


@pytest.mark.parametrize("known_as", ["tiny_base_days", "gap_days"])
def test_a_day_without_a_return_leaves_the_next_weekday_unpaired_under_the_fold_too(known_as: str) -> None:
    """The day after one no return covers holds one day's return but several days of BTC."""
    returns, _ = _record()
    closes = _series(CASES["record"]["btc_closes"])
    absent = next(d for d in returns.index[100:] if d.dayofweek == 1)
    kept = returns.drop(absent)
    days = pd.DatetimeIndex([absent])
    got = compute_all_metrics(
        kept, closes.pct_change().dropna(), periods_per_year=252, fold_weekends=True,
        **{known_as: days if known_as == "gap_days" else [absent.strftime("%Y-%m-%d")]},
    ).metrics_json["metrics_json"]["beta"]
    folded = fold_weekends(kept)
    moves = closes.reindex(folded.index).pct_change()
    moves.iloc[0] = closes.pct_change()[folded.index[0]]  # the first row covers its own day
    pairs = pd.DataFrame({"r": folded, "b": moves}).drop(absent + pd.Timedelta(days=1))
    assert got == pytest.approx(pairs.cov().loc["r", "b"] / pairs["b"].var(), rel=1e-9)


def test_a_chain_break_does_not_let_the_weekend_before_it_into_the_headline() -> None:
    """The headline covers the days after the break. The first Monday after a break must not
    carry a weekend the headline does not cover."""
    idx = pd.date_range("2025-01-06", periods=170, freq="D")
    rng = np.random.default_rng(3)
    returns = pd.Series(rng.normal(0, 0.01, 170), index=idx)
    returns.iloc[118] = np.nan  # a Sunday: the headline starts on the Monday after it
    returns.iloc[117] = 0.4
    marked = compute_all_metrics(returns, None, periods_per_year=252, fold_weekends=True)
    clean = compute_all_metrics(returns.iloc[119:], None, periods_per_year=252, fold_weekends=True)
    assert marked.metrics_json["volatility"] == pytest.approx(clean.metrics_json["volatility"], rel=1e-12)
    # The rolling charts cover the whole record, and the days before the break fold too.
    charted = pd.DatetimeIndex([p["date"] for p in marked.sibling_kinds["rolling_volatility_3m"]])
    assert len(charted) and not (charted.dayofweek >= 5).any()


@pytest.mark.parametrize(
    "days", [("2025-06-21", "2025-06-22"), ("2025-06-20", "2025-06-22")], ids=["weekend-only", "break-on-friday"]
)
def test_a_headline_of_weekend_days_only_has_no_risk_figure_and_does_not_fail(days: tuple[str, str]) -> None:
    """An FX account refreshed on a Sunday, whose Friday has no return, has no weekday to measure
    yet. It must publish its return with no volatility, not fail the refresh until Monday."""
    returns = pd.Series(0.01, index=pd.date_range(*days))
    if len(returns) == 3:
        returns.iloc[0] = np.nan
        earlier = pd.Series(0.002, index=pd.date_range("2025-03-01", "2025-06-19"))
        returns = pd.concat([earlier, returns])
    _, btc = _record()
    m = compute_all_metrics(returns, btc, periods_per_year=252, fold_weekends=True).metrics_json
    assert (m["volatility"], m["sharpe"], m["sortino"]) == (None, None, None)
    assert m["cumulative_return"] == pytest.approx(1.01**2 - 1)


@pytest.mark.parametrize(
    "conventions", [{"cumulative_method": "simple"}, {"day_basis": "active"}], ids=str
)
def test_other_conventions_ignore_the_marker(conventions: dict[str, str]) -> None:
    """There the clock also sets the CAGR, which this rule must not move."""
    returns, _ = _record()
    base = _derive(None, **conventions)
    marked = _derive(None, weekend_market="open", **conventions)
    assert marked.conventions == base.conventions
    with pytest.raises(ValueError, match="fold_weekends"):
        compute_all_metrics(returns, None, fold_weekends=True, **conventions)  # type: ignore[arg-type]


# --------------------------------------------------------------------------- the pipeline


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("symbol", "currency", "marker"),
    [("EURUSD", "USD", "closed"), ("BTCUSD", "USD", "open"), ("EURUSD", "BTC", "open")],
)
async def test_a_key_derive_stores_the_marker_beside_its_inputs(
    monkeypatch: pytest.MonkeyPatch, symbol: str, currency: str, marker: str
) -> None:
    """My allocation and Scenario read a key, not a strategy. A BTC account's stored series is in
    dollars, which move with BTC on a Saturday even when the account trades only FX."""
    from tests.test_allocator_equity_writer_basis import (
        _BTC_CLOSES,
        _btc_timed_ledger,
        _derive_btc_key,
        _run_mt5_key_derive,
    )
    from tests.test_mt5_derive_branch import _canonical_deals

    if currency == "BTC":
        deals, flows, positions = _btc_timed_ledger()
        terminal = float(sum(a for _, a in flows) + sum(p for *_, p in positions))
        # Only weekday fills, so the marker can only come from the account's currency.
        deals = [
            {**d, "symbol": symbol} for d in deals
            if d["type"] == 2 or datetime.fromtimestamp(d["time"], timezone.utc).weekday() < 5
        ]
        payload, _ = await _derive_btc_key(monkeypatch, deals, equity=terminal, closes=_BTC_CLOSES)
    else:
        payload, _ = await _run_mt5_key_derive(
            monkeypatch, [{**d, "symbol": symbol} for d in _canonical_deals()],
            equity=110_500.0, balance=110_500.0,
        )
    assert payload["weekend_market"] == marker
    assert symbol not in json.dumps(payload)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("api_key_id", "asset_class", "stored", "clock"),
    [
        ("key-1", "traditional", "open", 365),
        ("key-1", "traditional", "closed", 252),
        ("key-1", "traditional", None, 252),
        # An upload never reads the marker, and a crypto account is on 365 whatever it says.
        (None, "traditional", "open", 252),
        ("key-1", "crypto", "closed", 365),
    ],
)
async def test_the_runner_scores_on_the_marker_the_derive_stored(
    api_key_id: str | None, asset_class: str, stored: str | None, clock: int
) -> None:
    from services.analytics_runner import run_csv_strategy_analytics
    from tests.test_csv_analytics_runner import (
        _daily_rows_15,
        _make_broker_supabase_mock,
        _make_metrics_result,
    )

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id=api_key_id, asset_class=asset_class,
        existing_flags={"weekend_market": stored} if stored else {},
    )
    with (
        patch("services.analytics_runner.get_supabase", return_value=sb),
        patch("services.analytics_runner.get_benchmark_returns", new=AsyncMock(return_value=(None, True))),
        patch("services.basis_series.compute_all_metrics", return_value=_make_metrics_result()) as compute,
    ):
        await run_csv_strategy_analytics("s")
    (payload,) = [
        c.args[1]["p_kinds"]["cash_settlement"]
        for c in sb.rpc.call_args_list
        if c.args[0] == "upsert_strategy_analytics_series_batch" and "cash_settlement" in c.args[1]["p_kinds"]
    ]
    marker = stored if api_key_id is not None else None
    assert payload["conventions"]["periods_per_year"] == clock
    assert payload["conventions"].get("weekend_market") == marker
    assert compute.call_args.kwargs["fold_weekends"] is (marker == "closed" and clock == 252)
    # The run rebuilds the flags wholesale: a marker it dropped would be gone for every reader.
    (flags,) = [
        c.args[0]["data_quality_flags"]
        for c in sb.table("strategy_analytics").upsert.call_args_list
        if c.args[0].get("computation_status") == "complete"
    ]
    assert flags.get("weekend_market") == marker


@pytest.mark.asyncio
async def test_a_failed_run_keeps_the_marker_for_its_retry() -> None:
    """The queue retries the scoring run without the derive that wrote the marker. A failed first
    attempt deletes the stored series, so a marker kept only there would be lost and the retry
    would publish the understated volatility with no sign of it."""
    from services.analytics_runner import CsvComputationFailed, run_csv_strategy_analytics
    from tests.test_csv_analytics_runner import _daily_rows_15, _make_broker_supabase_mock

    sb = _make_broker_supabase_mock(
        _daily_rows_15(), api_key_id="key-1", asset_class="traditional",
        existing_flags={"weekend_market": "open"},
    )
    with (
        patch("services.analytics_runner.get_supabase", return_value=sb),
        patch("services.analytics_runner.get_benchmark_returns", new=AsyncMock(return_value=(None, True))),
        patch("services.basis_series.compute_all_metrics", side_effect=RuntimeError("connection dropped")),
        pytest.raises(CsvComputationFailed),
    ):
        await run_csv_strategy_analytics("s")
    failed = sb.table("strategy_analytics").upsert.call_args.args[0]
    assert failed["computation_status"] == "failed"
    assert failed["data_quality_flags"]["weekend_market"] == "open"


# --------------------------------------------------------------------------- a blend


def _legs(*flags: dict[str, Any] | None) -> list[dict[str, Any]]:
    return [{"strategy_id": f"s{i}", "data_quality_flags": f} for i, f in enumerate(flags)]


@pytest.mark.parametrize(
    ("flags", "marker"),
    [
        ([{"weekend_market": "closed"}, None], "closed"),
        ([{"weekend_market": "closed"}, {"weekend_market": "unknown"}], "open"),
        # Blended as dollars, which move with BTC on a Saturday, whatever the account trades.
        ([{"weekend_market": "closed", "native_unit": "BTC"}], "open"),
        ([None, {"native_unit": "BTC"}], None),
    ],
    ids=str,
)
def test_a_blend_reads_its_legs_markers(flags: list[dict[str, Any] | None], marker: str | None) -> None:
    rows = _legs(*flags)
    assert blend_weekend_market(rows, {r["strategy_id"] for r in rows}) == marker
    assert blend_weekend_market(rows, {"someone-else"}) is None


@pytest.mark.parametrize("marker", ["closed", "open", None])
def test_the_scorers_measure_the_book_as_its_headline_does(marker: str | None) -> None:
    """The simulator prints the book's Sharpe beside the portfolio page's own. One clock and one
    set of days for both, or adding a candidate would seem to change the book itself."""
    from services.bridge_scoring import find_replacement_candidates
    from services.metrics import sharpe_vol_status_from_backbone
    from services.portfolio_optimizer import find_improvement_candidates
    from services.simulator_scoring import simulate_add_candidate

    book, _ = _record()
    candidate = pd.Series(np.random.default_rng(5).normal(0.001, 0.01, len(book)), index=book.index)
    clock, fold = risk_clock(252, marker)  # type: ignore[arg-type]

    def headline(s: pd.Series) -> float:
        sharpe = sharpe_vol_status_from_backbone(fold_weekends(s) if fold else s, clock)[1]
        assert sharpe is not None
        return sharpe

    kw: dict[str, Any] = {"asset_classes": {"a": "traditional"}, "weekend_market": marker}
    sim = simulate_add_candidate({"a": book}, "c", candidate, {"a": 1.0}, **kw)
    assert sim["current"]["sharpe"] == pytest.approx(headline(book), rel=1e-9)
    lift = headline(0.9 * book + 0.1 * candidate) - headline(book)
    assert sim["deltas"]["sharpe_delta"] == pytest.approx(lift, rel=1e-6)
    (added,) = find_improvement_candidates({"a": book}, {"c": candidate}, {"a": 1.0}, **kw)
    assert added["sharpe_lift"] == pytest.approx(lift, rel=1e-6)
    (swapped,) = find_replacement_candidates(
        {"a": book, "b": candidate}, {"c": candidate * 2}, {"a": 0.5, "b": 0.5}, "b",
        asset_classes={"a": "traditional", "b": "traditional"}, weekend_market=marker,  # type: ignore[arg-type]
    )
    want = headline(0.5 * book + candidate) - headline(0.5 * book + 0.5 * candidate)
    assert swapped["sharpe_delta"] == pytest.approx(want, rel=1e-6)


@pytest.mark.asyncio
async def test_a_marked_365_record_is_not_recomputed_forever() -> None:
    """The post-done check compares the stored clock with the asset class. A weekend-market
    MT5 record is "traditional" on 365 for good, so without the marker it would enqueue itself
    after every run."""
    from services import job_worker
    from tests.test_asset_class_fill_interleaving import _SID, _Client, _World

    for marker, enqueues in (("open", 0), (None, 1)):
        world = _World(asset_class="traditional")
        world.series_payload = {
            "conventions": {"periods_per_year": 365, **({"weekend_market": marker} if marker else {})}
        }
        world.jobs[0]["status"] = "done"
        with patch("services.job_worker.get_supabase", return_value=_Client(world)):
            await job_worker._post_done_asset_class_check(_SID, "J")
        assert len(world.enqueues) == enqueues, marker
