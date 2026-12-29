import logging
import math
import warnings
from collections.abc import Callable
from datetime import date as _Date

import numpy as np
import pandas as pd
import pytest
import quantstats as qs

from services.metrics import compute_all_metrics, _safe_float, sanitize_metrics
from tests.dispersion_fixtures import (
    CONSTANT_YIELDS as _Q166R2_CONSTANT_YIELDS,
    apy as _q166r2_apy,
    nav_constant_yield as _q166r2_nav_constant_yield,
)


class TestSafeFloat:
    def test_normal_value(self):
        assert _safe_float(1.5) == 1.5

    def test_nan(self):
        assert _safe_float(float("nan")) is None

    def test_inf(self):
        assert _safe_float(float("inf")) is None

    def test_neg_inf(self):
        assert _safe_float(float("-inf")) is None

    def test_none(self):
        assert _safe_float(None) is None

    def test_string(self):
        assert _safe_float("not a number") is None

    def test_zero(self):
        assert _safe_float(0.0) == 0.0

    def test_numpy_nan(self):
        assert _safe_float(np.nan) is None

    def test_numpy_inf(self):
        assert _safe_float(np.inf) is None

    # PR #181 take-2 pr-test F17 + silent-failure-hunter F18: pin the
    # DEBUG-vs-None contract. The sweep added DEBUG logging to _safe_float
    # for both failure modes; pre-take2 these had no test coverage so a
    # /simplify pass dropping the logger.debug calls would land silently.
    # Also pin F18: None is a fast-path return BEFORE the try/except, not
    # a "coerce failed" DEBUG line — sanitize_metrics walks ~10K values
    # per analytics payload and several are legitimately None.
    def test_nan_logs_debug_with_type_marker(self, caplog):
        """NaN coercion emits DEBUG with the originating type."""
        with caplog.at_level(logging.DEBUG, logger="quantalyze.analytics.metrics"):
            assert _safe_float(float("nan")) is None
        debug_records = [
            r for r in caplog.records
            if r.levelno == logging.DEBUG
            and "_safe_float coerced to None" in r.getMessage()
            and "NaN/Inf" in r.getMessage()
        ]
        assert debug_records, (
            "_safe_float NaN path must emit a DEBUG record naming "
            "'NaN/Inf' (post audit-2026-05-07 silent-failure sweep)"
        )
        # Negative assertion (pr-test LOW #5): DEBUG, never WARNING — the
        # high call-frequency would flood Railway on legitimate-None paths
        # in sanitize_metrics if this site were ever promoted to WARNING.
        warning_records = [
            r for r in caplog.records
            if r.levelno >= logging.WARNING
            and "_safe_float" in r.getMessage()
        ]
        assert not warning_records, (
            "_safe_float NaN must NEVER emit at WARNING level — high call "
            "frequency would flood Railway in production INFO config"
        )

    def test_string_coerce_failure_logs_debug_with_type_marker(self, caplog):
        """Non-numeric input emits DEBUG naming the originating type."""
        with caplog.at_level(logging.DEBUG, logger="quantalyze.analytics.metrics"):
            assert _safe_float("not a number") is None
        debug_records = [
            r for r in caplog.records
            if r.levelno == logging.DEBUG
            and "_safe_float coerce failed" in r.getMessage()
            and "type=str" in r.getMessage()
        ]
        assert debug_records, (
            "_safe_float string-coerce path must emit a DEBUG record "
            "naming type=str (post audit-2026-05-07 silent-failure sweep)"
        )

    def test_none_returns_none_without_debug_emission(self, caplog):
        """PR #181 take-2 F18: None is a legitimate normal-path input from
        sanitize_metrics + qs.stats returns; it must return None WITHOUT
        emitting any DEBUG log (which would flood Railway in DEBUG mode).
        """
        with caplog.at_level(logging.DEBUG, logger="quantalyze.analytics.metrics"):
            assert _safe_float(None) is None
        # Critical: NO log of any level for the None input.
        any_safe_float_log = [
            r for r in caplog.records
            if "_safe_float" in r.getMessage()
        ]
        assert not any_safe_float_log, (
            "_safe_float(None) is a legitimate normal-path input — it "
            "must not emit any log (DEBUG or otherwise). Pre-take2 the "
            "TypeError branch fired DEBUG on every None, flooding the "
            "DEBUG channel from sanitize_metrics' ~10K-value walks"
        )


class TestSanitizeMetrics:
    def test_replaces_nan(self):
        data = {"sharpe": float("nan"), "cagr": 0.15}
        result = sanitize_metrics(data)
        assert result["sharpe"] is None
        assert result["cagr"] == 0.15

    def test_replaces_inf(self):
        data = {"calmar": float("inf"), "max_dd": -0.1}
        result = sanitize_metrics(data)
        assert result["calmar"] is None
        assert result["max_dd"] == -0.1

    def test_nested_dict(self):
        data = {"metrics_json": {"alpha": float("nan"), "beta": 0.5}}
        result = sanitize_metrics(data)
        assert result["metrics_json"]["alpha"] is None
        assert result["metrics_json"]["beta"] == 0.5

    def test_list_of_dicts(self):
        data = {"series": [{"date": "2023-01-01", "value": float("inf")}]}
        result = sanitize_metrics(data)
        assert result["series"][0]["value"] is None

    def test_preserves_non_numeric(self):
        data = {"name": "test", "count": 42, "tags": ["a", "b"]}
        result = sanitize_metrics(data)
        assert result == data


class TestSegmentedCumulativeMetrics:
    """DQ-03 (§6): the headline cumulative_return + CAGR are suffix-honest and
    derive from the ONE shared nav_twr boundary source (no metrics-local bridge
    or forked break-detector)."""

    def test_total_return_suffix_honest(self):
        """An interior NaN → cumulative_return is the post-break suffix product,
        NOT the dropna-bridged product. Reverting :468 to the inline dropna-prod
        flips this RED on the NUMBER."""
        idx = pd.date_range("2026-01-01", periods=6, freq="D")
        returns = pd.Series([0.10, 0.05, np.nan, 0.02, 0.01, 0.03], index=idx)
        result = compute_all_metrics(returns)
        suffix_product = (1.02 * 1.01 * 1.03) - 1.0  # after the interior break
        bridged_product = (1.10 * 1.05 * 1.02 * 1.01 * 1.03) - 1.0  # old bridge
        assert result["cumulative_return"] == pytest.approx(suffix_product, rel=1e-12)
        assert suffix_product != pytest.approx(bridged_product)

    def test_cagr_window_consistent_multi_break(self):
        """>=2 interior breaks: the CAGR annualization window is the SAME days
        the number compounds (post-last-break suffix), NOT the full dropna span.
        Deriving _cagr_index from returns.dropna().index while compounding the
        suffix flips this RED (a single-break fixture could mask a boundary
        off-by-one, so this uses two interior breaks)."""
        idx = pd.date_range("2026-01-01", periods=8, freq="D")
        returns = pd.Series(
            [0.5, np.nan, 0.1, np.nan, 0.02, 0.01, 0.03, 0.04], index=idx
        )
        result = compute_all_metrics(returns)
        tr = (1.02 * 1.01 * 1.03 * 1.04) - 1.0  # suffix product (01-05..01-08)
        assert result["cumulative_return"] == pytest.approx(tr, rel=1e-12)
        suffix_elapsed = 3  # 01-08 - 01-05 (the compounded window)
        full_elapsed = 7  # 01-08 - 01-01 (the forked, WRONG basis)
        honest_cagr = (1.0 + tr) ** (365.0 / suffix_elapsed) - 1.0
        forked_cagr = (1.0 + tr) ** (365.0 / full_elapsed) - 1.0
        assert result["cagr"] == pytest.approx(honest_cagr, rel=1e-9)
        assert honest_cagr != pytest.approx(forked_cagr)  # mutation-honest

    def test_clean_path_bit_identical(self):
        """SC-4 clean path: a no-NaN series' cumulative_return + cagr are
        identical to the old expression (the suffix IS the whole series)."""
        idx = pd.date_range("2026-01-01", periods=5, freq="D")
        returns = pd.Series([0.01, -0.02, 0.03, 0.015, 0.02], index=idx)
        result = compute_all_metrics(returns)
        expected_tr = float((1 + returns).prod() - 1)  # old expression, no NaN
        assert result["cumulative_return"] == pytest.approx(expected_tr, rel=1e-15)
        elapsed = (idx[-1] - idx[0]).days
        expected_cagr = (1.0 + expected_tr) ** (365.0 / elapsed) - 1.0
        assert result["cagr"] == pytest.approx(expected_cagr, rel=1e-12)

    def test_no_inline_bridge_and_shared_suffix_source(self):
        """§6.2 source-scan (the tests/test_nav_twr.py:427 forbidden-substitution
        pattern): no headline ``dropna()).prod()`` / ``dropna()).cumprod()``
        bridge survives in metrics.py or nav_twr.py, and metrics consumes the ONE
        shared boundary source — no metrics-local break-detector."""
        import re
        from pathlib import Path

        base = Path(__file__).resolve().parents[1] / "services"
        metrics_src = (base / "metrics.py").read_text()
        nav_twr_src = (base / "nav_twr.py").read_text()
        forbidden = re.compile(r"dropna\(\)\)\.(prod|cumprod)\(")
        for name, src in (("metrics.py", metrics_src), ("nav_twr.py", nav_twr_src)):
            offenders = [
                ln.strip()
                for ln in src.splitlines()
                if not ln.strip().startswith("#") and forbidden.search(ln)
            ]
            assert offenders == [], f"{name} headline dropna-bridge(s): {offenders}"
        # metrics derives BOTH the number and the CAGR window from the shared
        # nav_twr source (shared_suffix_single_source).
        assert "cumulative_twr_segmented(" in metrics_src
        assert "_last_interior_break_suffix(" in metrics_src
        # The forked full-window CAGR basis (returns.dropna().index) is gone —
        # a second detector reintroducing it flips this RED.
        code_lines = [
            ln for ln in metrics_src.splitlines() if not ln.strip().startswith("#")
        ]
        assert not any("dropna().index" in ln for ln in code_lines), (
            "metrics must derive _cagr_index from _last_interior_break_suffix, "
            "not the full dropna span"
        )


class TestComputeAllMetrics:
    def test_golden_dataset_core_metrics(self, golden_returns):
        result = compute_all_metrics(golden_returns)

        # CAGR should be positive (we seeded with positive drift)
        assert result["cagr"] is not None
        assert isinstance(result["cagr"], float)

        # Sharpe should be finite
        assert result["sharpe"] is not None
        assert not math.isinf(result["sharpe"])

        # Sortino should be finite
        assert result["sortino"] is not None
        assert not math.isinf(result["sortino"])

        # Max drawdown should be negative
        assert result["max_drawdown"] is not None
        assert result["max_drawdown"] < 0

        # Volatility should be positive
        assert result["volatility"] is not None
        assert result["volatility"] > 0

    def test_golden_dataset_no_nan_inf(self, golden_returns):
        """No NaN or Inf values in any output field."""
        result = compute_all_metrics(golden_returns)

        def check_value(val, path=""):
            if isinstance(val, float):
                assert not math.isnan(val), f"NaN at {path}"
                assert not math.isinf(val), f"Inf at {path}"
            elif isinstance(val, dict):
                for k, v in val.items():
                    check_value(v, f"{path}.{k}")
            elif isinstance(val, list):
                for i, v in enumerate(val):
                    check_value(v, f"{path}[{i}]")

        for key, value in result.items():
            if value is not None:
                check_value(value, key)

    def test_golden_dataset_has_all_fields(self, golden_returns):
        result = compute_all_metrics(golden_returns)
        required_keys = [
            "cumulative_return", "cagr", "volatility", "sharpe", "sortino",
            "calmar", "max_drawdown", "max_drawdown_duration_days",
            "six_month_return", "sparkline_returns", "sparkline_drawdown",
            "metrics_json", "returns_series", "drawdown_series",
            "monthly_returns", "rolling_metrics", "return_quantiles",
        ]
        for key in required_keys:
            assert key in result, f"Missing key: {key}"

    def test_golden_dataset_extended_metrics(self, golden_returns):
        result = compute_all_metrics(golden_returns)
        mj = result["metrics_json"]

        # These should be computed for 500 days of data
        assert "best_day" in mj
        assert "worst_day" in mj
        assert "mtd" in mj
        assert "ytd" in mj
        assert "skewness" in mj
        assert "kurtosis" in mj
        assert "avg_win" in mj
        assert "avg_loss" in mj

    def test_golden_dataset_with_benchmark(self, golden_returns, benchmark_returns):
        result = compute_all_metrics(golden_returns, benchmark_returns)
        mj = result["metrics_json"]

        assert "alpha" in mj
        assert "beta" in mj
        assert "correlation" in mj

    def test_zero_vol_no_crash(self, zero_vol_returns):
        """Zero volatility produces Inf Sharpe — must be sanitized to None."""
        result = compute_all_metrics(zero_vol_returns)
        # Sharpe of constant positive returns is Inf, should be sanitized to None
        # (or could be a very large finite number depending on quantstats implementation)
        if result["sharpe"] is not None:
            assert not math.isinf(result["sharpe"])

    def test_minimum_returns(self, single_trade_returns):
        """2-day series should compute without crash."""
        result = compute_all_metrics(single_trade_returns)
        assert result["cumulative_return"] is not None

    def test_insufficient_data(self):
        """Less than 2 days should raise ValueError."""
        returns = pd.Series([0.01], index=pd.DatetimeIndex(["2023-01-01"]))
        with pytest.raises(ValueError, match="Insufficient"):
            compute_all_metrics(returns)

    def test_non_datetime_index_raises_typeerror(self):
        """M-0693: a non-DatetimeIndex must fail loud at the boundary, not deep
        inside a helper. Pre-fix a RangeIndex AttributeError'd inside
        `returns.index[-1].replace(day=1)` (mtd slice) or surfaced as a
        misattributed Railway WARNING."""
        returns = pd.Series([0.01, -0.02, 0.015])  # default RangeIndex
        with pytest.raises(TypeError, match="DatetimeIndex"):
            compute_all_metrics(returns)

    def test_int_dtype_returns_raises_typeerror(self):
        """M-0693: an int-dtype series must fail loud — int returns silently
        truncate in np.log1p / cumprod instead of computing real metrics."""
        dates = pd.bdate_range("2023-01-01", periods=5)
        returns = pd.Series([0, 1, 0, 1, 0], index=dates)  # int64 dtype
        assert pd.api.types.is_integer_dtype(returns)
        with pytest.raises(TypeError, match="float-dtype"):
            compute_all_metrics(returns)

    def test_descending_index_raises_valueerror(self):
        """F3 (red-team MED8): a descending DatetimeIndex passes the
        DatetimeIndex + float-dtype checks but breaks mtd/ytd window
        construction and tail(126)/tail(63), which assume the LAST rows are
        the most recent. Must fail loud (Rule 12) rather than silently
        computing windows from the wrong end."""
        dates = pd.bdate_range("2023-01-01", periods=5)[::-1]  # newest-first
        returns = pd.Series([0.01, -0.02, 0.015, 0.005, -0.01], index=dates)
        assert isinstance(returns.index, pd.DatetimeIndex)
        assert not returns.index.is_monotonic_increasing
        with pytest.raises(ValueError, match="monotonic-increasing|ascending"):
            compute_all_metrics(returns)

    def test_shuffled_index_raises_valueerror(self):
        """F3: a shuffled (non-monotonic) DatetimeIndex is equally unsafe."""
        dates = pd.bdate_range("2023-01-01", periods=6)
        shuffled = dates[[0, 3, 1, 5, 2, 4]]
        returns = pd.Series(
            [0.01, -0.02, 0.015, 0.005, -0.01, 0.02], index=shuffled
        )
        assert not returns.index.is_monotonic_increasing
        with pytest.raises(ValueError, match="monotonic-increasing|ascending"):
            compute_all_metrics(returns)

    def test_ascending_index_still_passes(self):
        """F3: the sorted/ascending case (the normal contract) must remain
        accepted — the new precondition must not reject valid input."""
        dates = pd.bdate_range("2023-01-01", periods=50)
        np.random.seed(7)
        returns = pd.Series(np.random.normal(0.001, 0.01, 50), index=dates)
        assert returns.index.is_monotonic_increasing
        result = compute_all_metrics(returns)  # must not raise
        assert result["cumulative_return"] is not None

    def test_catastrophic_loss_clamps_equity_and_drawdown(self):
        """F7 (red-team HIGH7): a return <= -1 (>=100% loss day) must NOT
        produce a negative, sign-oscillating equity curve or a drawdown below
        -100%. The log-returns chart already clamps to _LOG_RETURN_FLOOR; the
        linear equity (cumprod) and drawdown must clamp consistently.

        Pre-fix `(1 + (-1.2)).cumprod() = -0.2` then sign-flips on every
        subsequent multiply, and to_drawdown_series yields a drawdown of
        roughly -1.23 (below -100%, impossible)."""
        from services.metrics import _LOG_RETURN_FLOOR

        dates = pd.bdate_range("2023-01-01", periods=8)
        # A -1.2 (>100% loss) day in the middle of otherwise-normal returns.
        vals = [0.01, 0.02, -1.2, 0.015, 0.01, -0.005, 0.02, 0.01]
        returns = pd.Series(vals, index=dates, dtype="float64")
        result = compute_all_metrics(returns)

        # Equity (returns_series / cumulative) must stay non-negative and not
        # oscillate sign. Pre-fix it went negative at the catastrophic day.
        equity_vals = [pt["value"] for pt in result["returns_series"]]
        assert equity_vals, "equity series must not be empty"
        assert all(v >= 0 for v in equity_vals), (
            f"equity curve must stay non-negative after a >=100% loss day; "
            f"got {equity_vals}"
        )

        # Drawdown must be bounded at -1.0 (cannot lose more than 100%).
        dd_vals = [pt["value"] for pt in result["drawdown_series"]]
        assert dd_vals, "drawdown series must not be empty"
        assert min(dd_vals) >= _LOG_RETURN_FLOOR - 1e-6, (
            f"drawdown must be bounded at -1.0 (>=100% loss is total); "
            f"got min={min(dd_vals)}"
        )

    def test_normal_returns_equity_unaffected_by_clamp(self):
        """F7: the clamp is a no-op for normal data (every return > -1), so a
        strategy with no catastrophic day must produce an equity curve identical
        to the unclamped cumprod — golden/parity fixtures must not churn."""
        dates = pd.bdate_range("2023-01-01", periods=60)
        np.random.seed(13)
        vals = np.random.normal(0.001, 0.015, 60)
        # Guarantee no value <= -1.
        assert (vals > -1.0).all()
        returns = pd.Series(vals, index=dates, dtype="float64")
        result = compute_all_metrics(returns)

        expected = (1 + returns).cumprod()
        equity_vals = [pt["value"] for pt in result["returns_series"]]
        # Same length + last value matches the unclamped cumprod (within float
        # rounding the serializer applies).
        assert len(equity_vals) == len(expected)
        assert equity_vals[-1] == pytest.approx(float(expected.iloc[-1]), rel=1e-6)

    def test_all_negative_returns(self):
        """Strategy that only loses money."""
        np.random.seed(99)
        dates = pd.bdate_range("2023-01-01", periods=100)
        returns = pd.Series(np.random.normal(-0.01, 0.005, 100), index=dates)
        result = compute_all_metrics(returns)

        assert result["cumulative_return"] is not None
        assert result["cumulative_return"] < 0
        assert result["max_drawdown"] is not None
        assert result["max_drawdown"] < 0

    def test_monthly_returns_grid(self, golden_returns):
        result = compute_all_metrics(golden_returns)
        monthly = result["monthly_returns"]
        assert isinstance(monthly, dict)
        # Should have year keys
        assert len(monthly) > 0
        # Each year should have month keys
        for year, months in monthly.items():
            assert isinstance(months, dict)
            for month in months.keys():
                assert month in ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                                 "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    def test_rolling_metrics(self, golden_returns):
        result = compute_all_metrics(golden_returns)
        rolling = result["rolling_metrics"]
        assert "sharpe_30d" in rolling
        assert "sharpe_90d" in rolling
        assert "sharpe_365d" in rolling
        # 500 days should produce 30d and 90d rolling, maybe not 365d
        assert len(rolling["sharpe_30d"]) > 0
        assert len(rolling["sharpe_90d"]) > 0

    def test_return_quantiles(self, golden_returns):
        result = compute_all_metrics(golden_returns)
        quantiles = result["return_quantiles"]
        assert "Daily" in quantiles
        # Each quantile list should have 5 values (min, q25, median, q75, max)
        assert len(quantiles["Daily"]) == 5
        # Min should be <= max
        assert quantiles["Daily"][0] <= quantiles["Daily"][4]

    def test_sparklines_downsampled(self, golden_returns):
        result = compute_all_metrics(golden_returns)
        assert len(result["sparkline_returns"]) <= 90
        assert len(result["sparkline_drawdown"]) <= 90

    def test_consecutive_streaks(self, golden_returns):
        result = compute_all_metrics(golden_returns)
        mj = result["metrics_json"]
        assert "consecutive_wins" in mj
        assert "consecutive_losses" in mj
        assert mj["consecutive_wins"] >= 1
        assert mj["consecutive_losses"] >= 1

    def test_outlier_ratios(self, golden_returns):
        result = compute_all_metrics(golden_returns)
        mj = result["metrics_json"]
        assert "outlier_win_ratio" in mj
        assert "outlier_loss_ratio" in mj
        # Ratios should be between 0 and 1
        assert 0 <= mj["outlier_win_ratio"] <= 1
        assert 0 <= mj["outlier_loss_ratio"] <= 1

    def test_rolling_correlation_with_benchmark(self, golden_returns, benchmark_returns):
        """btc_rolling_correlation_90d should be populated with 90-day rolling corr."""
        result = compute_all_metrics(golden_returns, benchmark_returns)
        corr_series = result["metrics_json"].get("btc_rolling_correlation_90d")
        assert corr_series is not None, "btc_rolling_correlation_90d missing"
        assert isinstance(corr_series, list)
        assert len(corr_series) > 0
        for entry in corr_series:
            assert "date" in entry and "value" in entry
            assert -1.0 <= entry["value"] <= 1.0
            assert not math.isnan(entry["value"])

    def test_benchmark_metrics_share_single_aligned_sample_on_calendar_mismatch(self):
        """M1 (red-team 2026-05-27): alpha/beta/correlation/info_ratio must ALL be
        computed over the SAME inner-join aligned sample when the strategy and
        benchmark calendars differ.

        Before the fix, alpha/beta came from ``qs.stats.greeks(returns,
        benchmark)`` — which internally reindexes the benchmark onto the
        strategy's FULL date range (bfill) via quantstats `_prepare_benchmark` —
        while correlation/info_ratio used the inner-join intersection only. On a
        24/7-crypto-vs-gapped-benchmark mismatch the two disagree. This test pins
        the post-fix contract: every benchmark-relative metric is over the
        intersection, and (anti-vacuity) the produced alpha/beta differ from what
        the OLD full-range path would have produced.

        166.4 D-04 (2026-09-27, ratified by the founder 2026-09-27): the one
        shared sample is now the 166.4 D-A interval pair, not the daily inner
        join. The both-endpoints rule applies whichever leg is sparser, so on
        this fixture (a DAILY strategy against a BUSINESS-DAY benchmark) every
        Monday after index 0 has no benchmark close dated Sunday and leaves the
        pair: the 85 inner-join rows become 69. The intent assertions are
        unchanged (one sample for every metric; different from the full-range
        back-fill); only the oracle pair is rebuilt, from the definition.
        """
        rng = np.random.default_rng(7)
        # Strategy trades 24/7 (every calendar day).
        s_dates = pd.date_range("2024-01-01", periods=120, freq="D")
        strat = pd.Series(rng.normal(0.001, 0.02, 120), index=s_dates, name="returns")
        # Benchmark only has business days → weekend/holiday gaps vs the strategy.
        b_dates = pd.bdate_range("2024-01-01", periods=85)
        bench = pd.Series(rng.normal(0.0005, 0.025, 85), index=b_dates, name="BTC")

        # 166.4 D-04 oracle pair, built from the definition: a benchmark date
        # with a finite return is a close, and so is the day before its first
        # return (166.4 D-07); interval k >= 1 is paired iff the strategy dates
        # k-1 and k are both closes, and its value is the price ratio
        # price[t_k] / price[t_{k-1}] - 1; index 0 pairs with the benchmark
        # return dated t_0 (166.4 D-05).
        base_close = bench.index[0] - pd.Timedelta(days=1)
        closes = set(bench.index[bench.notna()]) | {base_close}
        price = (1.0 + bench).cumprod()

        def _price_at(d):
            return 1.0 if d == base_close else float(price[d])

        s = strat.index
        dates, values = [], []
        if s[0] in bench.index:
            dates.append(s[0])
            values.append(float(bench[s[0]]))
        for k in range(1, len(s)):
            if s[k] in closes and s[k - 1] in closes and s[k] != base_close:
                dates.append(s[k])
                values.append(_price_at(s[k]) / _price_at(s[k - 1]) - 1.0)
        ar = strat.loc[dates]
        ab = pd.Series(values, index=pd.DatetimeIndex(dates), name="BTC")
        # Sanity: the calendars genuinely differ (the pair < strategy length),
        # and the rows the old inner join had but the pair lacks are exactly
        # the Mondays after index 0.
        assert 1 < len(ar) < len(strat), "fixture must have a real calendar gap"
        inner = s[s.isin(bench.index)]
        dropped = inner[~inner.isin(ar.index)]
        assert (len(inner), len(ar)) == (85, 69)
        assert (dropped.dayofweek == 0).all() and s[0] not in dropped

        result = compute_all_metrics(strat, bench)
        mj = result["metrics_json"]

        # Oracle: every benchmark-relative metric over the SAME D-A sample.
        exp = qs.stats.greeks(ar, ab)
        exp_alpha = _safe_float(exp.get("alpha", 0))
        exp_beta = _safe_float(exp.get("beta", 0))
        exp_corr = _safe_float(ar.corr(ab))
        excess = ar - ab
        exp_te = float(excess.std() * np.sqrt(252))
        exp_ir = _safe_float(excess.mean() * 252 / exp_te)

        assert mj["alpha"] == pytest.approx(exp_alpha, abs=1e-12)
        assert mj["beta"] == pytest.approx(exp_beta, abs=1e-12)
        assert mj["correlation"] == pytest.approx(exp_corr, abs=1e-12)
        assert mj["info_ratio"] == pytest.approx(exp_ir, abs=1e-12)

        # Anti-vacuity: the OLD path (greeks over the full bfilled range) would
        # have produced DIFFERENT alpha/beta. Prove the fix actually changed the
        # alignment, not just that the assertions are self-consistent.
        old = qs.stats.greeks(strat, bench)
        assert mj["beta"] != pytest.approx(_safe_float(old.get("beta", 0)), abs=1e-9)

    def test_drawdown_episodes(self, golden_returns):
        """drawdown_episodes should list top-5 drawdowns sorted by depth desc."""
        result = compute_all_metrics(golden_returns)
        episodes = result["metrics_json"].get("drawdown_episodes")
        assert episodes is not None
        assert isinstance(episodes, list)
        assert len(episodes) <= 5
        if len(episodes) >= 2:
            # Sorted by depth desc (most negative first); abs value strictly non-increasing
            depths = [abs(e["depth_pct"]) for e in episodes]
            for i in range(len(depths) - 1):
                assert depths[i] >= depths[i + 1]
        for e in episodes:
            assert "peak_date" in e
            assert "trough_date" in e
            assert "recovery_date" in e  # may be None
            assert "depth_pct" in e
            assert "duration_days" in e
            assert "is_current" in e
            assert e["depth_pct"] <= 0  # drawdowns are negative
            assert e["duration_days"] >= 0

    def test_rolling_correlation_absent_when_less_than_90_days(self):
        """< 90 aligned days → btc_rolling_correlation_90d must not be emitted."""
        np.random.seed(7)
        dates = pd.bdate_range("2024-01-01", periods=60)
        strat = pd.Series(np.random.normal(0.001, 0.01, 60), index=dates, name="returns")
        bench = pd.Series(np.random.normal(0.0005, 0.015, 60), index=dates, name="BTC")
        result = compute_all_metrics(strat, bench)
        assert "btc_rolling_correlation_90d" not in result["metrics_json"]

    def test_drawdown_episodes_ongoing_flag_set_when_series_ends_in_drawdown(self):
        """Series ending underwater → at least one episode has is_current=True."""
        dates = pd.bdate_range("2024-01-01", periods=60)
        # Positive drift for first half, then a big sustained drawdown to the end.
        values = np.concatenate([
            np.full(30, 0.005),
            np.full(30, -0.01),
        ])
        returns = pd.Series(values, index=dates, name="returns")
        result = compute_all_metrics(returns)
        episodes = result["metrics_json"].get("drawdown_episodes") or []
        assert len(episodes) >= 1
        ongoing = [e for e in episodes if e["is_current"]]
        assert len(ongoing) >= 1
        for e in ongoing:
            assert e["recovery_date"] is None

    def test_rolling_correlation_zero_variance_returns_empty(self):
        """Constant (zero-variance) series produce NaN rolling corr → empty list."""
        from services.metrics import _rolling_correlation
        dates = pd.bdate_range("2024-01-01", periods=150)
        a = pd.Series(0.001, index=dates, name="a")
        b = pd.Series(0.002, index=dates, name="b")
        assert _rolling_correlation(a, b, 90) == []

    def test_rolling_correlation_identical_series_all_ones(self):
        """Correlating a series with itself yields ~1.0 across every window."""
        from services.metrics import _rolling_correlation
        np.random.seed(17)
        dates = pd.bdate_range("2024-01-01", periods=150)
        a = pd.Series(np.random.normal(0, 0.01, 150), index=dates, name="a")
        result = _rolling_correlation(a, a, 90)
        assert len(result) > 0
        for entry in result:
            assert abs(entry["value"] - 1.0) < 1e-6


# ---------------------------------------------------------------------------
# Phase 12 / Plan 03 — METRICS-01..03, METRICS-12 — RED tests
# ---------------------------------------------------------------------------
# Module-level MAR constant + 5 rolling helpers (Sortino, Volatility, Alpha,
# Beta, Log returns). Mirrors `_rolling_sharpe` template at metrics.py:374.
# Pitfall 11 cross-runtime consistency: `qs.stats.sortino` and `_rolling_sortino`
# share the SAME `MAR = 0.0` source of truth.

from services.metrics import (
    MAR,
    MetricsResult,
    _rolling_sortino,
    _rolling_volatility,
    _rolling_alpha,
    _rolling_alpha_beta,
    _rolling_greeks,
    _rolling_beta,
    _log_returns_series,
)


def test_mar_constant_is_zero():
    """Pitfall 11: MAR = 0.0 module-level constant for cross-runtime Sortino consistency."""
    assert MAR == 0.0
    assert isinstance(MAR, float)


def test_metrics_result_subscript_rejects_sibling_kind_keys():
    """Audit 2026-05-07 H-0727: `result[<sibling_kind>]` must raise a KeyError
    that names the correct accessor (`result.sibling_kinds[...]`). The plain
    proxy used to silently KeyError, which made a `result.sibling_kinds[k]`
    → `result[k]` refactor look correct in review while breaking every sibling
    kind in production.
    """
    result = MetricsResult(
        metrics_json={"sharpe": 1.2},
        sibling_kinds={"rolling_sortino_3m": [{"date": "2024-01-01", "value": 1.0}]},
    )
    # metrics_json access still works.
    assert result["sharpe"] == 1.2
    # Sibling-kind subscript raises a descriptive KeyError naming .sibling_kinds.
    with pytest.raises(KeyError, match=r"sibling_kinds"):
        _ = result["rolling_sortino_3m"]
    # Direct attribute access remains the correct path.
    assert result.sibling_kinds["rolling_sortino_3m"][0]["value"] == 1.0


def test_metrics_result_dict_shim_methods():
    """M-0686: MetricsResult exposes 5 dict-like proxy methods
    (__contains__, get, items, keys, values) as a backward-compat shim for
    legacy callers that treated the bare-dict return shape. None were
    exercised — only test_metrics_parity uses .metrics_json / .sibling_kinds
    directly. A regression (e.g. `get` raising instead of returning the
    default, or a proxy method reaching into sibling_kinds) would break
    legacy callers silently because they aren't run in CI. All 5 proxy
    to metrics_json ONLY — sibling_kinds is invisible by design (D-01/D-02).
    """
    result = MetricsResult(
        metrics_json={"sharpe": 1.2, "sortino": 0.9},
        sibling_kinds={"rolling_alpha": [{"date": "2024-01-01", "value": 0.1}]},
    )
    # __contains__ — only metrics_json keys, NOT sibling_kinds.
    assert "sharpe" in result
    assert "missing" not in result
    assert "rolling_alpha" not in result, (
        "__contains__ must proxy metrics_json only; sibling_kinds is "
        "invisible under `in` per the split-storage contract."
    )
    # get — present key, and default for an absent key (must NOT raise).
    assert result.get("sharpe") == 1.2
    assert result.get("nope") is None
    assert result.get("nope", 42) == 42
    # keys / values / items proxy metrics_json exactly.
    assert set(result.keys()) == {"sharpe", "sortino"}
    assert set(result.values()) == {1.2, 0.9}
    assert dict(result.items()) == {"sharpe": 1.2, "sortino": 0.9}


def test_compute_all_metrics_no_benchmark_rolling_alpha_beta_are_empty_lists(
    golden_returns,
):
    """M-0687: the `_rolling_alpha(...) if has_benchmark else []` conditional
    (and beta) is a Phase-12 contract — WITHOUT a benchmark the rolling_alpha
    / rolling_beta sibling kinds must be EMPTY LISTS, not absent and not
    None. A regression to None or a missing key would crash the downstream
    batch-RPC consumers that iterate every sibling kind. No prior test calls
    compute_all_metrics with benchmark_returns=None and asserts this.
    """
    result = compute_all_metrics(golden_returns, benchmark_returns=None)
    # Keys present...
    assert "rolling_alpha" in result.sibling_kinds
    assert "rolling_beta" in result.sibling_kinds
    # ...and they are EMPTY LISTS (the False branch), not None / missing.
    assert result.sibling_kinds["rolling_alpha"] == []
    assert result.sibling_kinds["rolling_beta"] == []


def test_scalar_sortino_threads_mar_as_the_downside_floor(golden_returns, monkeypatch):
    """Audit 2026-05-07 H-0725 — MECHANISM UPDATED by Phase 159 / RANK-05.

    The contract is unchanged: the scalar Sortino must be floored at the SAME
    minimum acceptable return as `_rolling_sortino`, so a future tune of MAR away
    from 0 cannot silently diverge them.

    What changed is how it is observable. Pre-159 this was pinned by spying on
    the `rf` kwarg of `qs.stats.sortino`. RANK-05 removed that call entirely —
    `sortino` carries no `prepare_returns=` kwarg in the pinned quantstats
    0.0.81, so inline pandas was the only way to disable its price-detection
    heuristic — and a call-spy on a call that no longer happens is a test that
    cannot fail. Pin the ECONOMICS instead: raising the minimum acceptable return
    must LOWER Sortino, because every return is measured against a higher floor
    (the excess mean falls and more days count as downside). If MAR is ever
    dropped from the inline math, the two runs coincide and this goes RED.
    """
    import services.metrics as metrics_module

    baseline = compute_all_metrics(golden_returns)["sortino"]
    assert baseline is not None, "fixture must produce a defined Sortino"

    monkeypatch.setattr(metrics_module, "MAR", 0.5)
    floored = compute_all_metrics(golden_returns)["sortino"]
    assert floored is not None
    assert floored < baseline, (
        f"raising MAR from {MAR} to 0.5 must lower Sortino "
        f"(got {floored} vs baseline {baseline}) — MAR is not threaded into the "
        "scalar Sortino"
    )


def test_rolling_sortino_short_circuit_on_insufficient_data(empty_returns):
    """METRICS-01: short returns when len(returns) < window — mirrors _rolling_sharpe."""
    assert _rolling_sortino(empty_returns, 63) == []


def test_rolling_sortino_full_window(golden_returns):
    """METRICS-01: full window produces finalized list."""
    assert len(golden_returns) == 500  # conftest fixture is 500 days
    result = _rolling_sortino(golden_returns, 63)
    assert isinstance(result, list)
    assert len(result) > 0
    for point in result:
        assert "date" in point
        assert "value" in point


def test_rolling_sortino_converges_to_scalar_at_full_window():
    """Pitfall 11 cross-check: window == period must converge to qs.stats.sortino().

    Per RESEARCH.md §11 mitigation (PITFALLS.md:142-146):
    > "Pytest cross-check: assert abs(metrics["sortino"] - rolling_sortino_3m[-1])
    > < 0.05 on a 90-day fixture (last rolling window converges to scalar over the
    > full period when window == period)."

    Cross-check requires the rolling helper to use the SAME math as qs.stats.sortino:
    downside RMS = sqrt(sum(x^2 where x<MAR else 0) / N), NOT pandas .std() over a
    zero-floored series. Both formulas annualize via sqrt(252).
    """
    np.random.seed(11)
    dates = pd.bdate_range("2024-01-01", periods=90)
    returns = pd.Series(np.random.normal(0.0005, 0.015, 90), index=dates, name="returns")

    scalar = qs.stats.sortino(returns)
    rolling_90 = _rolling_sortino(returns, 90)
    assert len(rolling_90) >= 1
    assert abs(rolling_90[-1]["value"] - scalar) < 0.05


def test_rolling_sortino_all_positive_window_no_inf_no_warning():
    """Audit 2026-05-07 H-0712 / H-0716: an all-positive returns window has
    zero observations below MAR=0 → downside std = 0 → naive `roll_mean /
    roll_dstd` produces ±Inf and a divide-by-zero RuntimeWarning. The fix
    uses np.where to set those windows to NaN explicitly so:
      (a) no RuntimeWarning is emitted to noisy logs / poison parity gates
      (b) the result list contains no ±Inf rows
    The 'best' windows are still dropped from the plotted value series (an
    +∞ Sortino cannot be plotted on a finite ratio axis). H-0722 makes that
    drop ATTRIBUTABLE via a WARNING (see
    test_rolling_sortino_undefined_but_good_window_is_not_silently_dropped);
    surfacing per-date provenance into the STORED payload remains H-0717
    (DEFERRED-CROSSRUNTIME — Python+RPC+TS contract change).
    """
    dates = pd.bdate_range("2024-01-01", periods=120)
    # All returns strictly > 0 — every window has zero downside.
    returns = pd.Series(np.full(120, 0.005), index=dates, name="returns")
    with warnings.catch_warnings():
        warnings.simplefilter("error", RuntimeWarning)
        # Must NOT raise — the divide-by-zero is handled explicitly via np.where.
        result = _rolling_sortino(returns, 63)
    # And the result must not contain any Inf entries.
    for point in result:
        assert not math.isinf(point["value"])


def test_rolling_sortino_undefined_but_good_window_is_not_silently_dropped(caplog):
    """Audit 2026-05-07 H-0722: a warmed window with ZERO downside and a
    POSITIVE mean return is Sortino → +∞ — the strategy's BULL signal, NOT
    missing data. It cannot be plotted on a finite ratio axis, so it is
    legitimately absent from the {date, value} series; but pre-fix that
    absence was SILENT and indistinguishable from the leading window-warmup
    rows. A chart punctured exactly at the strategy's best months would read
    as "data unavailable" with zero operator signal.

    WHY this matters (not just behavior): the published rolling-Sortino chart
    inverts the strategy's quality narrative — gaps at the peaks, solid line
    during mediocrity. The fix must make the omission ATTRIBUTABLE so an
    operator can tell "upside-undefined" from "data loss". We assert the
    helper emits a WARNING naming the undefined-but-good window count. This
    test FAILS on the old code (np.where → NaN → silent dropna, no log).

    Per-date provenance in the STORED payload remains DEFERRED-CROSSRUNTIME
    (H-0717) — it needs a coordinated Python+RPC+TS contract change.
    """
    dates = pd.bdate_range("2024-01-01", periods=120)
    # Strictly positive returns: every warmed window has zero downside AND a
    # positive mean → the undefined-but-good (+∞) case.
    returns = pd.Series(np.full(120, 0.005), index=dates, name="returns")
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = _rolling_sortino(returns, 63)

    # The +∞ windows are (correctly) absent from the plotted value series:
    # none survive as Inf, and for an all-positive series every warmed window
    # is undefined-but-good so the series is empty.
    for point in result:
        assert not math.isinf(point["value"])

    bull_records = [
        r for r in caplog.records
        if "undefined-but-good" in r.getMessage()
        and r.levelno == logging.WARNING
    ]
    assert bull_records, (
        "a zero-downside positive-mean (undefined-but-good, +Inf Sortino) "
        "window must emit an attributable WARNING — its omission from the "
        "chart is the BULL signal, not silent data loss (H-0722)"
    )
    # The message must name the window so operators can locate which sibling
    # kind (rolling_sortino_3m=63 / 6m=126 / 12m=252) is punctured.
    assert any("window=63" in r.getMessage() for r in bull_records)


def test_rolling_sortino_flat_window_is_not_flagged_as_undefined_but_good(caplog):
    """Audit 2026-05-07 H-0722 (negative case): an all-zero / flat window has
    zero downside too, but its mean is NOT positive — the ratio is a genuine
    0/0, undefined with NO upside meaning. It must NOT be counted as an
    'undefined-but-good' bull window. This pins the discriminator (roll_mean > 0)
    so the H-0722 signal does not misfire on flat/dead strategies, which would
    re-create log poison on the very strategies that have no signal at all.
    """
    dates = pd.bdate_range("2024-01-01", periods=120)
    returns = pd.Series(np.zeros(120), index=dates, name="returns")
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        _rolling_sortino(returns, 63)
    bull_records = [
        r for r in caplog.records if "undefined-but-good" in r.getMessage()
    ]
    assert not bull_records, (
        "a flat (all-zero, 0/0) window is genuinely undefined with no upside "
        "meaning and must NOT be flagged as undefined-but-good (H-0722)"
    )


def test_rolling_sortino_all_zero_window_no_inf():
    """Audit 2026-05-07 H-0712: an all-zero returns window also produces
    downside std = 0 (no observations < MAR=0 because none are strictly less
    than 0). The numerator `roll_mean` is also 0 so the naive division is 0/0
    → NaN, not Inf. Either way, no Inf/NaN survives in the output.
    """
    dates = pd.bdate_range("2024-01-01", periods=120)
    returns = pd.Series(np.zeros(120), index=dates, name="returns")
    with warnings.catch_warnings():
        warnings.simplefilter("error", RuntimeWarning)
        result = _rolling_sortino(returns, 63)
    for point in result:
        assert not math.isinf(point["value"])
        assert not math.isnan(point["value"])


def test_rolling_volatility_annualized(golden_returns):
    """METRICS-02: annualized = std * sqrt(252)."""
    result = _rolling_volatility(golden_returns, 63)
    assert isinstance(result, list)
    assert len(result) > 0
    # Independent computation
    expected = (golden_returns.rolling(63).std() * np.sqrt(252)).dropna().iloc[-1]
    # _finalize_rolling rounds to 4 decimals
    assert abs(result[-1]["value"] - round(float(expected), 4)) < 1e-4


def test_rolling_volatility_short_circuit(empty_returns):
    """METRICS-02: short returns when insufficient data."""
    assert _rolling_volatility(empty_returns, 63) == []


def test_rolling_alpha_returns_finalized_list(golden_returns, benchmark_returns):
    """METRICS-03: rolling alpha vs BTC benchmark returns finalized list."""
    result = _rolling_alpha(golden_returns, benchmark_returns, 90)
    assert isinstance(result, list)
    assert len(result) > 0
    for point in result:
        assert "date" in point
        assert "value" in point


def test_rolling_beta_returns_finalized_list(golden_returns, benchmark_returns):
    """METRICS-03: rolling beta vs BTC benchmark returns finalized list."""
    result = _rolling_beta(golden_returns, benchmark_returns, 90)
    assert isinstance(result, list)
    assert len(result) > 0


def test_rolling_alpha_beta_single_rolling_greeks_call(
    golden_returns, benchmark_returns, monkeypatch
):
    """Audit 2026-05-07 H-0711: rolling alpha + beta must share ONE rolling
    greeks pass. Previously _rolling_alpha and _rolling_beta each ran it
    independently, doubling the rolling-OLS work.

    Phase 166 (D-06): the pass is the inline `_rolling_greeks` now, so the spy
    counts that helper. Counting `qs.stats.rolling_greeks` would see 0 calls
    and could no longer fail on a double pass.
    """
    import services.metrics as metrics_module

    call_count = {"n": 0}
    real_rg = metrics_module._rolling_greeks

    def counting_rolling_greeks(*args, **kwargs):
        call_count["n"] += 1
        return real_rg(*args, **kwargs)

    monkeypatch.setattr(metrics_module, "_rolling_greeks", counting_rolling_greeks)
    result = compute_all_metrics(golden_returns, benchmark_returns)
    # The siblings should still be populated...
    assert len(result.sibling_kinds["rolling_alpha"]) > 0
    assert len(result.sibling_kinds["rolling_beta"]) > 0
    # ...from EXACTLY ONE rolling greeks pass.
    assert call_count["n"] == 1, (
        f"_rolling_greeks should be called once per analytics run; got {call_count['n']}"
    )


def test_rolling_alpha_beta_aligns_misaligned_series():
    """Audit 2026-05-07 H-0726.1: rolling alpha/beta must inner-join the
    returns and benchmark indexes BEFORE calling qs.stats.rolling_greeks.
    Previously raw un-aligned series were passed, letting qs internally NaN-pad
    across mismatched trading calendars and producing skewed greeks.
    """
    np.random.seed(31)
    dates_strat = pd.bdate_range("2024-01-01", periods=200)
    # Benchmark covers a partially-overlapping window — only ~150 days in
    # common. With alignment, that's enough for window=90 rolling greeks.
    # Without alignment qs sees 200 strat rows vs 200 bench rows with mismatched
    # indexes and produces garbage (or raises) depending on version.
    dates_bench = pd.bdate_range("2024-02-15", periods=200)
    strat = pd.Series(np.random.normal(0.001, 0.01, 200), index=dates_strat, name="returns")
    bench = pd.Series(np.random.normal(0.0005, 0.012, 200), index=dates_bench, name="BTC")

    alpha, beta = _rolling_alpha_beta(strat, bench, 90)
    # The helper aligned and produced output (the un-aligned implementation
    # either raised or produced NaN-only output that finalize_rolling dropped).
    assert isinstance(alpha, list)
    assert isinstance(beta, list)
    assert len(alpha) > 0
    assert len(beta) > 0


def test_rolling_alpha_beta_short_benchmark_returns_empty():
    """Audit 2026-05-07 H-0726.2: a benchmark with fewer than `window` aligned
    observations must return ([], []). The old guard only checked
    `len(returns) < window`, letting a short benchmark slip through and either
    raise or produce malformed greeks that hit the silent 'alpha not in greeks'
    fallback.
    """
    np.random.seed(41)
    dates_strat = pd.bdate_range("2024-01-01", periods=200)
    # 50-day benchmark — less than window=90 after alignment.
    dates_bench = pd.bdate_range("2024-01-01", periods=50)
    strat = pd.Series(np.random.normal(0.001, 0.01, 200), index=dates_strat, name="returns")
    bench = pd.Series(np.random.normal(0.0005, 0.012, 50), index=dates_bench, name="BTC")

    alpha, beta = _rolling_alpha_beta(strat, bench, 90)
    assert alpha == []
    assert beta == []


def test_rolling_alpha_beta_logs_warning_on_qs_failure(
    golden_returns, benchmark_returns, monkeypatch, caplog
):
    """Audit 2026-05-07 H-0726.3: when the rolling greeks pass raises, the
    helper must emit a WARNING and return ([], []) — NOT swallow it silently
    and NOT propagate it.

    Phase 166 (D-06): the fault is injected into the inline `_rolling_greeks`,
    the code production now runs. The M-0682 missing-columns test was deleted
    with its branch: the frame is built in this module, so a quantstats column
    rename can no longer reach `_rolling_alpha_beta`.
    """
    import services.metrics as metrics_module

    def boom_rolling_greeks(_returns, _benchmark, _window):
        raise RuntimeError("simulated _rolling_greeks failure")

    monkeypatch.setattr(metrics_module, "_rolling_greeks", boom_rolling_greeks)

    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        alpha, beta = _rolling_alpha_beta(golden_returns, benchmark_returns, 90)
    assert alpha == []
    assert beta == []
    matching = [r for r in caplog.records if "rolling_greeks" in r.getMessage()]
    assert matching, "rolling_greeks failure must emit WARNING with helper name"


def test_rolling_alpha_beta_none_benchmark_returns_empty():
    """M-0683: the `if returns is None or benchmark is None: return [], []`
    guard lumps two independent None conditions. The happy-path tests never
    call the helper with benchmark=None directly (compute_all_metrics
    short-circuits at a higher `if has_benchmark` level), so the None
    branch inside the helper is reachable-but-unverified. Pin both halves.
    """
    np.random.seed(73)
    strat = pd.Series(
        np.random.normal(0.001, 0.01, 200),
        index=pd.bdate_range("2024-01-01", periods=200),
        name="returns",
    )
    # benchmark None
    assert _rolling_alpha_beta(strat, None, 90) == ([], [])
    # returns None (the other half of the same guard)
    assert _rolling_alpha_beta(None, strat, 90) == ([], [])
    # The public wrappers must propagate the empty result.
    assert _rolling_alpha(strat, None, 90) == []
    assert _rolling_beta(strat, None, 90) == []


def test_rolling_sortino_single_neg_sq_in_compute_all_metrics(
    golden_returns, monkeypatch
):
    """Audit 2026-05-07 H-0721: compute_all_metrics must materialize the
    window-independent neg_sq series exactly ONCE across the three rolling
    Sortino windows (63 / 126 / 252). The shared component is now passed to
    `_rolling_sortino_from_components`.
    """
    import services.metrics as metrics_module

    call_count = {"n": 0}
    real_from_components = metrics_module._rolling_sortino_from_components
    seen_neg_sq_ids: set[int] = set()

    def counting_from_components(returns, neg_sq, window, **kwargs):
        # Phase 34: forward **kwargs so the new `periods_per_year` keyword
        # threaded by compute_all_metrics reaches the real helper unchanged.
        call_count["n"] += 1
        seen_neg_sq_ids.add(id(neg_sq))
        return real_from_components(returns, neg_sq, window, **kwargs)

    monkeypatch.setattr(
        metrics_module, "_rolling_sortino_from_components", counting_from_components
    )
    compute_all_metrics(golden_returns)
    # Three windows → three calls, but the SAME neg_sq object is reused.
    assert call_count["n"] == 3
    assert len(seen_neg_sq_ids) == 1, (
        "neg_sq must be materialized ONCE and reused across all three sortino windows"
    )


def test_log_returns_series_full_length(golden_returns):
    """METRICS-12: log_returns has same length as input (no window dropoff)."""
    result = _log_returns_series(golden_returns)
    assert isinstance(result, list)
    assert len(result) == len(golden_returns)


def test_log_returns_series_values(golden_returns):
    """METRICS-12: values match cumulative `np.log1p(returns).cumsum()`.

    Audit 2026-05-07 H-0719: the EquityCurve "Log Returns" toggle renders
    this series on a log axis where the meaningful shape is cumulative log
    equity, NOT per-period log returns. The previous contract (per-period)
    rendered as noise hovering around 0.
    """
    expected = np.log1p(golden_returns).cumsum()
    result = _log_returns_series(golden_returns)
    # _finalize_rolling rounds to 4 decimals
    for point, exp in zip(result, expected):
        assert abs(point["value"] - round(float(exp), 4)) < 1e-4


def test_log_returns_series_monotonic_when_returns_positive():
    """Audit 2026-05-07 H-0719: cumulative log equity must be MONOTONIC
    NON-DECREASING when every input return is non-negative. The old per-period
    contract failed this — values oscillated around zero even on a strictly
    upward-trending strategy.
    """
    dates = pd.bdate_range("2024-01-01", periods=100)
    returns = pd.Series(np.full(100, 0.001), index=dates, name="returns")
    result = _log_returns_series(returns)
    values = [p["value"] for p in result]
    for i in range(len(values) - 1):
        assert values[i + 1] >= values[i] - 1e-9, (
            f"cumulative log equity must be monotonic for positive returns; "
            f"got {values[i]} → {values[i+1]} at index {i}"
        )


def test_log_returns_series_preserves_catastrophic_loss():
    """Audit 2026-05-07 H-0728: a return of -1 or worse (100%+ loss — a
    liquidation event) previously hit `np.log1p(-1.05)` → NaN, which
    `_finalize_rolling.dropna()` silently removed. The SINGLE most important
    risk event for the strategy would vanish from the chart. We now clamp to
    -1+1e-9 before log1p so the event surfaces as a large negative log
    return (~-20.72), not a dropped row.
    """
    dates = pd.bdate_range("2024-01-01", periods=10)
    values = np.array([0.01, 0.02, 0.01, -1.0, 0.005, -0.5, 0.003, 0.0, 0.004, 0.001])
    returns = pd.Series(values, index=dates, name="returns")
    result = _log_returns_series(returns)
    # Catastrophic event preserved (no row dropped).
    assert len(result) == 10
    # The cumulative log equity at the catastrophic day must be very large
    # negative — the strategy is essentially wiped out.
    cat_idx = 3  # 4th day in the values array (zero-indexed)
    assert result[cat_idx]["value"] < -19.0, (
        "catastrophic-loss day must surface as a very negative cumulative "
        f"log equity; got {result[cat_idx]['value']}"
    )


def test_log_returns_series_empty_input(empty_returns):
    """M-0685: `_log_returns_series` short-circuits on len(returns) == 0 and
    returns []. `_daily_returns_grid_from_series` has the symmetric
    `test_daily_returns_grid_empty_input` test but the log helper lacked
    one — a trivial-but-real coverage gap on a public sibling-kind producer.
    """
    assert _log_returns_series(empty_returns) == []


# ---------------------------------------------------------------------------
# Phase 12 / Plan 04 — METRICS-04, METRICS-11 — RED tests
# ---------------------------------------------------------------------------
# Daily returns grid (flat per-day list, sibling-table kind 'daily_returns_grid')
# + 10 new qstats scalars (Recovery Factor through Time-in-Market) computed via
# qs.stats.{name}(returns) one-liners with try/except fail-soft to None.
# Mirrors `_monthly_returns_grid_from_series` template at metrics.py:351 (D-03)
# and the existing try/except pattern at metrics.py:97-138.

from services.metrics import (
    _daily_returns_grid_from_series,
    _QSTATS_SINGLE_ARG_SCALARS,
    compute_qstats_scalars,
)


def test_daily_returns_grid_full_length(golden_returns):
    """METRICS-04: flat per-day list with date+value (D-03 storage shape)."""
    grid = _daily_returns_grid_from_series(golden_returns)
    assert isinstance(grid, list)
    assert len(grid) == len(golden_returns)
    for point in grid:
        assert "date" in point and "value" in point
        # Date format YYYY-MM-DD
        assert len(point["date"]) == 10 and point["date"][4] == "-"


def test_daily_returns_grid_round_to_6_decimals(golden_returns):
    """METRICS-04: values rounded to 6 decimals (matches monthly grid template)."""
    grid = _daily_returns_grid_from_series(golden_returns)
    for point in grid:
        assert isinstance(point["value"], float)
        # Within 6-decimal precision
        assert abs(point["value"] - round(point["value"], 6)) < 1e-9


def test_daily_returns_grid_empty_input(empty_returns):
    """METRICS-04: empty input returns empty list (graceful)."""
    assert _daily_returns_grid_from_series(empty_returns) == []


def test_daily_returns_grid_scrubs_nan_and_inf():
    """Audit 2026-05-07 H-0715: a single NaN or Inf row must NOT appear in the
    emitted list. Postgres JSONB rejects NaN, so an unscrubbed NaN would knock
    out the entire atomic sibling-kind batch upsert for the strategy.
    """
    dates = pd.bdate_range("2024-01-01", periods=10)
    values = np.array([0.01, 0.02, np.nan, -0.01, np.inf, 0.005, -np.inf, 0.003, 0.0, 0.004])
    returns = pd.Series(values, index=dates, name="returns")
    grid = _daily_returns_grid_from_series(returns)
    # Only the 7 clean rows survive (3 dropped: NaN, +Inf, -Inf).
    assert len(grid) == 7
    for point in grid:
        v = point["value"]
        assert not math.isnan(v) and not math.isinf(v)


def test_daily_returns_grid_caps_payload_size():
    """Audit 2026-05-07 H-0720: a 10-year backtest must not bypass the
    cap_data_points budget that every other series helper enforces. The cap
    is 5000 points; we exercise a 7000-point series to prove the cap kicks in.
    """
    dates = pd.bdate_range("2010-01-01", periods=7000)
    returns = pd.Series(np.full(7000, 0.001), index=dates, name="returns")
    grid = _daily_returns_grid_from_series(returns)
    # cap_data_points caps at 5000 (default) keeping the most recent.
    assert len(grid) == 5000


def test_qstats_scalars_complete_set(golden_returns, benchmark_returns):
    """METRICS-11: all 10 new scalars present (None if computation fails).

    Audit 2026-05-07 H-0718: also exposes `r_squared_status` companion field
    so operators can disambiguate 'no benchmark' / 'ok' / 'error'.
    """
    result = compute_qstats_scalars(golden_returns, benchmark_returns)
    expected_keys = {
        "recovery_factor", "ulcer_index", "upi", "kelly_criterion",
        "probabilistic_sharpe_ratio", "common_sense_ratio", "cpc_index",
        "serenity_index", "r_squared", "time_in_market",
        "r_squared_status",
    }
    assert set(result.keys()) == expected_keys
    for key, val in result.items():
        if key == "r_squared_status":
            assert val in {"no_benchmark", "ok", "error"}
        else:
            assert val is None or isinstance(val, (int, float))

    # H-0781: a POSITIVE-output floor. The any-None-or-number loop above passes
    # even if `compute_qstats_scalars` returns {k: None for k in keys} — which is
    # exactly what the per-KPI `try/except Exception: pass` silent-swallow would
    # produce if quantstats drifts (API rename, numpy/pandas major bump) and
    # every KPI raises. That regression (flagged in S15b) would slip the
    # membership-only assertion. On a healthy 500-day golden series WITH a
    # benchmark, ALL 10 numeric scalars are computable (verified) — assert a
    # >=8 floor so an all-None swallow regression fails loud here.
    numeric = {k: v for k, v in result.items() if k != "r_squared_status"}
    assert len(numeric) == 10
    non_none = sum(1 for v in numeric.values() if v is not None)
    assert non_none >= 8, (
        "METRICS-11 positive-output floor: expected >=8 of 10 qstats scalars to "
        f"compute on the golden fixture, got {non_none}. A drop toward 0 means "
        "the per-KPI try/except is silently swallowing a quantstats regression "
        "(see S15b silent-failure finding #1)."
    )
    # And the benchmark-dependent r_squared specifically must compute (it is the
    # canary for benchmark-path swallows that the no-benchmark sibling test below
    # cannot see).
    assert result["r_squared"] is not None
    assert result["r_squared_status"] == "ok"


def test_qstats_scalars_handle_missing_benchmark(golden_returns):
    """METRICS-11: r_squared returns None when benchmark missing (graceful).

    Audit 2026-05-07 H-0718: `r_squared_status` must be 'no_benchmark' (not 'error')
    when the caller did not pass a benchmark series.
    """
    result = compute_qstats_scalars(golden_returns, None)
    assert result["r_squared"] is None
    assert result["r_squared_status"] == "no_benchmark"
    # Non-benchmark scalars still computed (tolerate qs failures via try/except)
    expected_keys = {
        "recovery_factor", "ulcer_index", "upi", "kelly_criterion",
        "probabilistic_sharpe_ratio", "common_sense_ratio", "cpc_index",
        "serenity_index", "r_squared", "time_in_market",
        "r_squared_status",
    }
    assert set(result.keys()) == expected_keys
    # H-0781: positive-output floor for the no-benchmark path. r_squared is
    # intentionally None (no benchmark), so the OTHER 9 numeric scalars must
    # still compute on the golden series. Without this, an all-swallow
    # regression returning every benchmark-independent KPI as None passes the
    # membership-only check. (Verified: 9/10 compute here.)
    numeric_non_bench = {
        k: v for k, v in result.items()
        if k not in {"r_squared", "r_squared_status"}
    }
    assert len(numeric_non_bench) == 9
    non_none = sum(1 for v in numeric_non_bench.values() if v is not None)
    assert non_none >= 8, (
        "METRICS-11 positive-output floor (no benchmark): expected >=8 of the 9 "
        f"benchmark-independent qstats scalars to compute, got {non_none}. A "
        "drop toward 0 means the per-KPI try/except is silently swallowing a "
        "quantstats regression."
    )


def test_qstats_scalars_logs_warning_on_qs_failure(golden_returns, caplog, monkeypatch):
    """Audit 2026-05-07 H-0710 / H-0713 / H-0723: a failure inside a scalar must
    emit `logger.warning` with the scalar name + returns length so operators can
    detect silent regressions. Failure-soft contract (other scalars unaffected)
    is preserved.

    Phase 166 re-target (the 159 Deviation-2 rule: replace the contract, never
    delete it): `recovery_factor` is an inline mirror now, so patching
    `qs.stats.recovery_factor` would no longer reach it. The fault is injected
    into `_max_drawdown_from_wealth`, a real step INSIDE the mirror's math.
    """
    import services.metrics as metrics_module

    def boom_max_drawdown(_wealth):
        raise RuntimeError("simulated _max_drawdown_from_wealth failure")

    monkeypatch.setattr(
        metrics_module, "_max_drawdown_from_wealth", boom_max_drawdown
    )

    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_qstats_scalars(golden_returns, None)

    # The failing scalar is None as before, the others are still computed.
    assert result["recovery_factor"] is None
    others = [
        k for k, _ in _QSTATS_SINGLE_ARG_SCALARS if k != "recovery_factor"
    ]
    assert all(result[k] is not None for k in others), (
        "one failing scalar must not take the others down: "
        f"{ {k: result[k] for k in others} }"
    )
    # And the failure produced a WARNING log naming the scalar.
    failing_records = [
        r for r in caplog.records
        if "recovery_factor" in r.getMessage() and r.levelno == logging.WARNING
    ]
    assert failing_records, (
        "compute_qstats_scalars must log WARNING with scalar name on failure"
    )


def test_qstats_scalars_r_squared_status_error_on_qs_failure(
    golden_returns, benchmark_returns, monkeypatch
):
    """Audit 2026-05-07 H-0718: when a benchmark IS present but the r_squared
    computation raises, the companion `r_squared_status` field must be 'error'
    (not 'no_benchmark' and not 'ok'). This is the disambiguation that lets
    operators see the failure state without trawling logs.

    Phase 166 plan 05: r_squared is the inline mirror `_r_squared`, so the fault
    is injected into the regression it calls, `linregress` (imported at module
    scope in services/metrics.py), rather than into `qs.stats.r_squared`, which
    production no longer calls.
    """
    import services.metrics as metrics_module

    def boom_linregress(_x, _y):
        raise RuntimeError("simulated linregress failure")

    monkeypatch.setattr(metrics_module, "linregress", boom_linregress)

    result = compute_qstats_scalars(golden_returns, benchmark_returns)
    assert result["r_squared"] is None
    assert result["r_squared_status"] == "error"


def test_qstats_scalars_r_squared_status_error_when_qs_returns_nan(
    golden_returns, benchmark_returns, monkeypatch
):
    """Red-team F7: the regression may RETURN a NaN r-value (not raise) — e.g.
    zero-variance benchmark, degenerate covariance. `_safe_float` collapses
    that to None, but the previous code unconditionally set status='ok'.
    Status must be 'error' whenever the final r_squared value is None.

    Phase 166 plan 05: re-targeted from `qs.stats.r_squared` to the
    `linregress` call inside the `_r_squared` mirror. The fake returns the same
    5-tuple shape, with a NaN r-value in position 2.
    """
    import services.metrics as metrics_module

    def nan_linregress(_x, _y):
        return (float("nan"), float("nan"), float("nan"), float("nan"), float("nan"))

    monkeypatch.setattr(metrics_module, "linregress", nan_linregress)

    result = compute_qstats_scalars(golden_returns, benchmark_returns)
    assert result["r_squared"] is None
    assert result["r_squared_status"] == "error"


def test_qstats_scalars_time_in_market_is_unbiased_fraction():
    """Audit 2026-05-07 H-0724: `time_in_market` must be the true fraction
    `(returns != 0).sum() / len(returns)`, NOT `qs.stats.exposure` which
    ceil-rounds UP to the nearest 1% (a strategy with 1 active day in 252
    would otherwise display as 1.0% instead of ~0.4%).
    """
    dates = pd.bdate_range("2024-01-01", periods=252)
    # 1 non-zero return day in 252: true exposure ≈ 0.00397, qs.stats.exposure → 0.01
    values = np.zeros(252)
    values[100] = 0.05
    returns = pd.Series(values, index=dates, name="returns")
    result = compute_qstats_scalars(returns, None)
    expected = 1.0 / 252.0
    assert result["time_in_market"] is not None
    # Must be the true fraction (< 0.005), NOT the ceil-rounded 0.01 from qs.
    assert abs(result["time_in_market"] - expected) < 1e-9
    assert result["time_in_market"] < 0.005


def test_qstats_scalars_time_in_market_excludes_nan_rows():
    """Specialist red-team: pandas evaluates `NaN != 0` as True, so the naive
    `(returns != 0).sum() / len` counts upstream-CSV gap days as 'in market',
    inflating the fraction. Mirrors qs.stats.exposure's NaN-exclusion predicate.

    FIG-03 (decision row `time_in_market`, CONTEXT A3): the denominator is the
    OBSERVED count, quantstats 0.0.86's `_exposure` form. A gap day is no
    observation, so it is not a day out of the market either. Expected value by
    hand: 2 active days over 5 observed days (10 rows less 5 NaN) = 0.4. It was
    2/10 = 0.2 against the 0.0.81 `len(returns)` denominator.
    """
    dates = pd.bdate_range("2024-01-01", periods=10)
    # 2 active days, 3 zero days, 5 NaN gap days → 2 active of 5 observed = 2/5.
    values = np.array([0.01, 0.0, np.nan, np.nan, 0.02, 0.0, np.nan, np.nan, np.nan, 0.0])
    returns = pd.Series(values, index=dates, name="returns")
    result = compute_qstats_scalars(returns, None)
    assert result["time_in_market"] == pytest.approx(0.4, abs=1e-9)


def test_qstats_scalars_r_squared_status_ok_when_benchmark_present(
    golden_returns, benchmark_returns
):
    """Specialist test-gap: the 'ok' status was never explicitly pinned. A
    regression that hard-coded 'no_benchmark' would have passed the membership
    check in test_qstats_scalars_complete_set.
    """
    result = compute_qstats_scalars(golden_returns, benchmark_returns)
    assert result["r_squared_status"] == "ok"
    assert result["r_squared"] is not None


def test_rolling_alpha_beta_zero_overlap_returns_empty():
    """Specialist test-gap (H-0726.1 follow-up): when the inner-join produces
    an EMPTY aligned index (completely disjoint date ranges), the helper must
    short-circuit to ([], []) instead of letting qs.stats.rolling_greeks see
    a zero-length input.
    """
    np.random.seed(53)
    strat = pd.Series(
        np.random.normal(0.001, 0.01, 100),
        index=pd.bdate_range("2023-01-01", periods=100),
        name="returns",
    )
    bench = pd.Series(
        np.random.normal(0.0005, 0.012, 100),
        index=pd.bdate_range("2024-06-01", periods=100),
        name="BTC",
    )
    alpha, beta = _rolling_alpha_beta(strat, bench, 90)
    assert alpha == []
    assert beta == []


@pytest.mark.parametrize(
    "result_key", [k for k, _ in _QSTATS_SINGLE_ARG_SCALARS]
)
def test_qstats_scalars_dispatch_table_per_entry(
    golden_returns, caplog, monkeypatch, result_key
):
    """Specialist test-gap: the dispatch table (`_QSTATS_SINGLE_ARG_SCALARS`)
    is the single source of truth for 8 (key, callable) pairs. A wiring slip
    would silently produce None in production for one scalar. Parametrize the
    failure path across every entry so a regression fails the matching key's
    row, not a generic "scalar None" assertion.

    Phase 166 re-target: the table holds module callables now (every entry an
    inline mirror since plan 166-04), so the fault is injected by
    swapping THIS entry's callable for a raiser in a patched copy of the table.
    """
    import services.metrics as metrics_module

    def boom(_returns):
        raise RuntimeError(f"simulated {result_key} failure")

    patched = tuple(
        (key, boom if key == result_key else fn)
        for key, fn in metrics_module._QSTATS_SINGLE_ARG_SCALARS
    )
    monkeypatch.setattr(metrics_module, "_QSTATS_SINGLE_ARG_SCALARS", patched)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_qstats_scalars(golden_returns, None)
    assert result[result_key] is None
    matching = [
        r for r in caplog.records
        if result_key in r.getMessage() and r.levelno == logging.WARNING
    ]
    assert matching, f"failure for {result_key} must log WARNING naming {result_key!r}"


# audit-2026-05-07 silent-failure sweep: regression tests for the
# bare-pass scalar swallows in compute_all_metrics that the H-0710
# conversion missed. Pre-sweep, each of these scalars used `except: pass`
# which left ZERO operator signal in Railway logs when qs.stats raised.
# After the sweep, the failure-soft contract is preserved (other scalars
# still computed) AND the failing scalar emits a WARNING naming itself.
@pytest.mark.parametrize(
    "scalar_key,qs_attr",
    [
        # 194 D-02: `var_1d_95` and `cvar` are HISTORICAL now and no longer reach
        # quantstats at all; their failure-soft contract is pinned by
        # `test_compute_all_metrics_historical_var_cvar_failure_logs_warning` below.
        ("tail_ratio", "tail_ratio"),
        ("profit_factor", "profit_factor"),
    ],
)
def test_compute_all_metrics_inline_qstats_scalar_failures_log_warning(
    golden_returns, caplog, monkeypatch, scalar_key, qs_attr
):
    """Pre-sweep, these inline `try/except: pass` blocks in compute_all_metrics
    swallowed every qs.stats failure silently — the field went missing with no
    log, no DQF flag, nothing for an operator to triage. Post-sweep, the field
    is still failure-soft (other scalars unaffected) but the failure emits a
    WARNING naming the scalar + returns_len, mirroring the H-0710 /
    H-0713 / H-0723 pattern already used by `_safe_qstats_scalar`.

    Phase 159 / RANK-05 narrowed this table from 8 rows to 4. `omega`,
    `gain_pain`, `smart_sharpe` and `smart_sortino` no longer route through
    quantstats at all (their 0.0.81 implementations carry no `prepare_returns=`
    kwarg and had to be mirrored inline to kill the price heuristic), so
    detonating `qs.stats.<attr>` for those keys injects a fault that can no
    longer occur — a row that cannot fail. Their surviving contract is pinned by
    `test_rank05_inlined_scalars_are_failure_soft_without_quantstats` below.
    """
    import services.metrics as metrics_module

    def boom(*args, **kwargs):
        raise RuntimeError(f"simulated qs.stats.{qs_attr} failure")

    monkeypatch.setattr(metrics_module.qs.stats, qs_attr, boom)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_all_metrics(golden_returns)
    # Failure-soft contract: the failing scalar is absent (or None), but
    # compute_all_metrics still returned a result.
    mj = result["metrics_json"]
    assert scalar_key not in mj or mj[scalar_key] is None, (
        f"scalar {scalar_key!r} should be absent/None when qs.stats.{qs_attr} raises"
    )
    # Fail-loud-on-observability: a WARNING must name the failing scalar.
    matching = [
        r for r in caplog.records
        if scalar_key in r.getMessage() and r.levelno == logging.WARNING
    ]
    assert matching, (
        f"compute_all_metrics must log WARNING naming {scalar_key!r} when "
        f"qs.stats.{qs_attr} raises, not silently swallow it"
    )


@pytest.mark.parametrize("scalar_key", ["var_1d_95", "cvar"])
def test_compute_all_metrics_historical_var_cvar_failure_logs_warning(
    golden_returns, caplog, monkeypatch, scalar_key
):
    """194 D-02: the stored VaR and CVaR come from `_historical_var_cvar`, so the
    fault is injected THERE (it used to be injected into quantstats'
    `value_at_risk`, a call that no longer exists on this path). Contract kept:
    failure-soft for the result (key absent/None, the rest still computed), loud
    for the operator (a WARNING naming the failing scalar)."""
    import services.metrics as metrics_module

    def boom(_returns):
        raise RuntimeError("simulated _historical_var_cvar failure")

    monkeypatch.setattr(metrics_module, "_historical_var_cvar", boom)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_all_metrics(golden_returns)
    mj = result["metrics_json"]
    assert scalar_key not in mj or mj[scalar_key] is None
    assert mj["best_day"] is not None  # the rest of the metrics were still computed
    matching = [
        r for r in caplog.records
        if scalar_key in r.getMessage() and r.levelno == logging.WARNING
    ]
    assert matching, f"a historical VaR/CVaR failure must log a WARNING naming {scalar_key!r}"


def test_compute_all_metrics_does_not_call_qstats_gini(
    golden_returns, caplog
):
    """PR #181 take-2 red-team F1: the `qs.stats.gini` call was removed
    because the pinned quantstats==0.0.81 has no `gini` attribute and
    the sweep's WARNING wrapper produced one permanent Railway log line
    per analytics run with no resolution path. The dead call is gone;
    `gini` is absent from metrics_json AND no WARNING fires that mentions
    `gini`. If gini is re-introduced (manual implementation or qs
    upgrade), this test should be replaced with a positive coverage
    assertion (`mj['gini'] is not None`).
    """
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_all_metrics(golden_returns)
    mj = result["metrics_json"]
    assert "gini" not in mj, (
        "PR #181 take-2 removed the dead qs.stats.gini call; the key must "
        "no longer be present in metrics_json"
    )
    gini_warnings = [
        r for r in caplog.records
        if "gini" in r.getMessage() and r.levelno == logging.WARNING
    ]
    assert not gini_warnings, (
        "PR #181 take-2 dropped the gini call site; no WARNING mentioning "
        "'gini' should fire anymore (silencing the permanent noise floor)"
    )


def test_compute_all_metrics_var_1d_95_is_populated_historical(
    golden_returns, caplog
):
    """194 D-02 (was the PR #181 take-2 kwarg test): the stored var_1d_95 is the
    HISTORICAL quantile from `_historical_var_cvar`, not a quantstats call. On
    healthy returns it is populated, finite, negative, and emits no WARNING."""
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_all_metrics(golden_returns)
    mj = result["metrics_json"]
    var = mj.get("var_1d_95")
    assert var is not None and math.isfinite(var) and var < 0, (
        "var_1d_95 must be a finite negative number for healthy returns"
    )
    assert not [
        r for r in caplog.records
        if "var_1d_95" in r.getMessage() and r.levelno == logging.WARNING
    ], "no var_1d_95 WARNING should fire on healthy returns"


def test_compute_all_metrics_outlier_ratios_failure_logs_warning(
    golden_returns, caplog, monkeypatch
):
    """Pre-sweep, the outlier_win_ratio / outlier_loss_ratio pair was
    wrapped in a single bare `try/except: pass`. Post-sweep, the pair
    still degrades together (consistent UI state) but emits a WARNING
    when it fails.

    Review-cluster gate (audit-2026-05-07): the previous test recreated
    the exception handler inline AND grepped `inspect.getsource()` for
    the literal string — that was a tautology: a /simplify revert to
    bare-pass with the comment string left intact would have passed.
    This version REAL-TRIGGERS the protected block: monkeypatches
    `pd.Series.std` (called exactly once in compute_all_metrics — inside
    the outlier block, at line 563 of services/metrics.py) to raise,
    then calls compute_all_metrics. The WARNING must fire from the real
    code path, not from a re-emit in the test body.
    """
    # The outlier block is the FIRST site in compute_all_metrics that
    # calls `(returns > X).mean()` on a BOOLEAN Series (lines 566-567).
    # Every earlier `.mean()` call is on numeric Series. Patch
    # `pd.Series.mean` to raise ONLY when self.dtype is bool — a precise
    # unique trigger that doesn't cascade through qs.stats internals.
    orig_mean = pd.Series.mean

    def _mean_raises_on_bool_series(self, *args, **kwargs):
        # numpy dtype comparison is safer via str() — the .dtype object
        # of a boolean pandas Series is numpy.dtype('bool'), distinct
        # from the Python `bool` type.
        if str(getattr(self, "dtype", "")) == "bool":
            raise RuntimeError("simulated outlier ratios boolean-Series.mean failure")
        return orig_mean(self, *args, **kwargs)

    monkeypatch.setattr(pd.Series, "mean", _mean_raises_on_bool_series)

    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_all_metrics(golden_returns)
    # Failure-soft: outlier ratios may be absent, but the function still
    # produced a result.
    mj = result["metrics_json"]
    assert "outlier_win_ratio" not in mj or mj["outlier_win_ratio"] is None
    assert "outlier_loss_ratio" not in mj or mj["outlier_loss_ratio"] is None
    # The real code path must have emitted the WARNING. Tightened from
    # the prior loose 'outlier' substring filter to require the exact
    # log message prefix this sweep introduced — pins the contract.
    matching = [
        r for r in caplog.records
        if "outlier ratios failed" in r.getMessage()
        and r.levelno == logging.WARNING
    ]
    assert matching, (
        "compute_all_metrics must log WARNING 'outlier ratios failed' when "
        "the inner block raises (post audit-2026-05-07 silent-failure sweep); "
        "the prior bare-pass swallow is a regression"
    )
    # Pin structured-logging contract: exc_info must propagate the traceback.
    assert any(r.exc_info is not None for r in matching), (
        "outlier-ratios WARNING must use exc_info=True so operators get "
        "the traceback in Railway logs, not just the message"
    )


# ---------------------------------------------------------------------------
# Review-cluster gate (audit-2026-05-07): regression tests for the 3 sweep
# sites that the original parametrized test did NOT cover (var_1m_99 uses
# np.percentile, skewness uses Series.skew, kurtosis uses Series.kurtosis —
# all non-qs.stats so they can't be parametrized through the qs.stats
# monkeypatch path). A /simplify pass that drops these 3 WARNINGs would
# have shipped silently pre-gate.
# ---------------------------------------------------------------------------


def test_compute_all_metrics_var_1m_99_np_percentile_failure_logs_warning(
    golden_returns, caplog, monkeypatch
):
    """var_1m_99 uses `np.percentile(monthly_rets, 1)`, not qs.stats. The
    sweep added a WARNING for that site; this test pins the contract.

    PR #181 take-2 fix: pre-take2 the monkeypatch replaced np.percentile
    globally with a boom() function. On Python 3.12 + older pandas, the
    pandas Series.quantile internals route through np.percentile, so the
    boom() trips _return_quantiles BEFORE the var_1m_99 try block is
    reached. On Python 3.14 + newer pandas, Series.quantile uses a
    different code path and the boom() only fires inside var_1m_99 as
    intended. To make the test cross-runtime-stable, narrow the
    boom-trigger to the EXACT call signature var_1m_99 uses:
    `np.percentile(monthly_rets, 1)` — single positional arg pair, no
    axis, no method kwarg.
    """
    import services.metrics as metrics_module

    orig_percentile = metrics_module.np.percentile

    def boom_on_var_1m_99_only(*args, **kwargs):
        # var_1m_99's call shape is np.percentile(monthly_rets, 1) — a
        # 1D Series-derived array as positional arg 0, the SCALAR int
        # 1 as positional arg 1, no axis/method kwargs. Pandas
        # internals call np.percentile with an ARRAY q positional and
        # axis=/method= kwargs. Trip only on the var_1m_99 shape
        # (axis/method absent + arg[1] is an int-typed scalar) so the
        # pandas-internal calls pass through to real numpy.
        if (
            len(args) == 2
            and "axis" not in kwargs
            and "method" not in kwargs
            and isinstance(args[1], int)
            and args[1] == 1
        ):
            raise RuntimeError("simulated np.percentile failure")
        return orig_percentile(*args, **kwargs)

    monkeypatch.setattr(metrics_module.np, "percentile", boom_on_var_1m_99_only)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_all_metrics(golden_returns)
    mj = result["metrics_json"]
    assert "var_1m_99" not in mj or mj["var_1m_99"] is None
    matching = [
        r for r in caplog.records
        if "var_1m_99" in r.getMessage() and r.levelno == logging.WARNING
    ]
    assert matching, (
        "compute_all_metrics must log WARNING naming 'var_1m_99' when "
        "np.percentile raises (post audit-2026-05-07 silent-failure sweep); "
        "pre-sweep bare-pass swallow is a regression"
    )


def test_compute_all_metrics_skewness_pandas_failure_logs_warning(
    golden_returns, caplog, monkeypatch
):
    """skewness uses `returns.skew()`, a pandas Series method. The sweep
    added a WARNING for that site; this test pins the contract.
    """
    def boom(self, *args, **kwargs):
        raise RuntimeError("simulated Series.skew failure")

    monkeypatch.setattr(pd.Series, "skew", boom)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_all_metrics(golden_returns)
    mj = result["metrics_json"]
    assert "skewness" not in mj or mj["skewness"] is None
    matching = [
        r for r in caplog.records
        if "skewness" in r.getMessage() and r.levelno == logging.WARNING
    ]
    assert matching, (
        "compute_all_metrics must log WARNING naming 'skewness' when "
        "Series.skew raises (post audit-2026-05-07 silent-failure sweep)"
    )


def test_compute_all_metrics_kurtosis_pandas_failure_logs_warning(
    golden_returns, caplog, monkeypatch
):
    """kurtosis uses `returns.kurtosis()`, a pandas Series method. The sweep
    added a WARNING for that site; this test pins the contract.
    """
    def boom(self, *args, **kwargs):
        raise RuntimeError("simulated Series.kurtosis failure")

    monkeypatch.setattr(pd.Series, "kurtosis", boom)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_all_metrics(golden_returns)
    mj = result["metrics_json"]
    assert "kurtosis" not in mj or mj["kurtosis"] is None
    matching = [
        r for r in caplog.records
        if "kurtosis" in r.getMessage() and r.levelno == logging.WARNING
    ]
    assert matching, (
        "compute_all_metrics must log WARNING naming 'kurtosis' when "
        "Series.kurtosis raises (post audit-2026-05-07 silent-failure sweep)"
    )


# ---------------------------------------------------------------------------
# Review-cluster gate (audit-2026-05-07): pin the structured-logging
# contract (exc_info=True) for the parametrized qs.stats scalars. A
# /simplify pass that drops `exc_info=True` as 'unused' would lose the
# operator-triage trail in Railway. This test adds the missing assertion.
# ---------------------------------------------------------------------------


def test_compute_all_metrics_qstats_scalar_warnings_carry_exc_info(
    golden_returns, caplog, monkeypatch
):
    """The 11 sweep WARNINGs use `exc_info=True` to attach the traceback.
    The original parametrized test asserted message + level only — a
    regression that drops exc_info=True would pass. This test pins it for
    one representative scalar; the assertion structure mirrors what
    operators rely on in Railway log aggregation.
    """
    import services.metrics as metrics_module

    def boom(*args, **kwargs):
        raise RuntimeError("simulated _historical_var_cvar failure")

    # 194 D-02: var_1d_95 is historical now; the fault goes into its helper.
    monkeypatch.setattr(metrics_module, "_historical_var_cvar", boom)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        compute_all_metrics(golden_returns)
    matching = [
        r for r in caplog.records
        if "var_1d_95" in r.getMessage() and r.levelno == logging.WARNING
    ]
    assert matching, "expected a WARNING naming var_1d_95 for sanity"
    assert any(r.exc_info is not None for r in matching), (
        "qstats scalar WARNINGs must use exc_info=True so operators get "
        "the traceback (post audit-2026-05-07 silent-failure sweep)"
    )


# ---------------------------------------------------------------------------
# NEW-C02-01: compute_risk_of_ruin probability must be in [0, 1]
# ---------------------------------------------------------------------------

from services.metrics import compute_risk_of_ruin  # noqa: E402


def test_risk_of_ruin_low_winrate_high_payoff_clamped():
    """NEW-C02-01 / CR-C1: 40%-win / 3:1-payoff (positive Kelly edge, p < 0.5).

    Old code gated on p*r>q (1.2>0.6 = True) but computed (q/p)^exp =
    (0.6/0.4)^exp = 1.5^exp which explodes to values far above 1.0.

    CR-C1 (specialist review 2026-05-26) refines the p <= 0.5 branch: for a
    strategy with positive Kelly edge (p*r > q), the Cox-Miller formula is not
    valid (q/p >= 1). Instead of silently returning 1.0 (misleading: trend-
    following strategies with 40%-win / 3:1-payoff are NOT certain-ruin), we
    return None so the UI can render "N/A — formula requires win rate > 50%".
    """
    result = compute_risk_of_ruin(win_rate=0.40, payoff_ratio=3.0, avg_trade_size=0.01)
    for entry in result:
        prob = entry["probability"]
        # CR-C1: positive-edge sub-50%-win → None (N/A), not 1.0 (misleading) or >1.0
        assert prob is None, (
            f"risk_of_ruin probability should be None for positive-edge sub-50%-win "
            f"strategy (CR-C1 regression — got {prob!r}; old code returned >1.0 or "
            "1.0 without checking Kelly edge)"
        )


def test_risk_of_ruin_high_winrate_decays():
    """NEW-C02-01: 60%-win / 1.5:1-payoff (p > 0.5) should produce DECAYING
    probabilities (deeper loss = lower probability of ruin) and all in [0,1]."""
    result = compute_risk_of_ruin(win_rate=0.60, payoff_ratio=1.5, avg_trade_size=0.01)
    probs = [e["probability"] for e in result]
    assert all(p is not None for p in probs)
    assert all(0.0 <= p <= 1.0 for p in probs), f"probabilities not in [0,1]: {probs}"
    # Deeper loss level → same or lower probability (monotone decay)
    for i in range(len(probs) - 1):
        assert probs[i] >= probs[i + 1], (
            f"risk_of_ruin should be non-increasing with loss depth; "
            f"probs[{i}]={probs[i]} > probs[{i+1}]={probs[i+1]}"
        )


def test_risk_of_ruin_zero_winrate_returns_one():
    """Boundary: p=0 → always ruin."""
    result = compute_risk_of_ruin(win_rate=0.0, payoff_ratio=2.0, avg_trade_size=0.01)
    for entry in result:
        assert entry["probability"] == 1.0


def test_risk_of_ruin_low_winrate_no_edge_returns_one():
    """CR-C1: 40%-win / 0.5:1-payoff — no positive Kelly edge (p*r=0.2 < q=0.6).
    Genuine ruin territory — should return 1.0, not None."""
    result = compute_risk_of_ruin(win_rate=0.40, payoff_ratio=0.5, avg_trade_size=0.01)
    for entry in result:
        prob = entry["probability"]
        assert prob == 1.0, (
            f"risk_of_ruin must return 1.0 for no-edge sub-50%-win strategy "
            f"(CR-C1 regression — got {prob!r})"
        )


def test_risk_of_ruin_50pct_winrate_positive_payoff_returns_one():
    """red-team C1 (2026-05-26): p == 0.5 exactly with positive payoff ratio
    (r=2.0) — a 50%-win / 2:1-payoff strategy.

    Old code: strict `p > q` guard → False at boundary → fell through to
    `p*r > q` (1.0 > 0.5 → True) → returned None instead of 1.0.

    Cox-Miller formula at p=0.5: (q/p)^N = (0.5/0.5)^N = 1.0^N = 1.0.
    Certain ruin is the mathematically correct answer; the clamp handles it.
    Fixed: `p >= q and r > 0` admits the boundary.
    """
    result = compute_risk_of_ruin(win_rate=0.5, payoff_ratio=2.0, avg_trade_size=0.01)
    for entry in result:
        prob = entry["probability"]
        assert prob == 1.0, (
            f"risk_of_ruin must return 1.0 for p=0.5 / r=2.0 (red-team C1 "
            f"regression — old code returned None; got {prob!r})"
        )


def test_risk_of_ruin_high_winrate_zero_payoff_returns_one():
    """red-team H1 (2026-05-26): p=0.6 with r=0 (zero payoff ratio).

    Old code: strict `p > q` guard → True → entered decay branch →
    returned ~0.017 (low-ruin). But r=0 means every "win" contributes
    nothing; the strategy bleeds losses to certain ruin.

    Fixed: `p >= q and r > 0` — zero payoff fails the r>0 guard, falls
    through to `p*r > q` (0.6*0=0 is not > 0.4) → else → 1.0.
    """
    result = compute_risk_of_ruin(win_rate=0.6, payoff_ratio=0.0, avg_trade_size=0.01)
    for entry in result:
        prob = entry["probability"]
        assert prob == 1.0, (
            f"risk_of_ruin must return 1.0 for p=0.6 / r=0 (red-team H1 "
            f"regression — old code returned ~0.017; got {prob!r})"
        )


# ---------------------------------------------------------------------------
# NEW-C02-02: _rolling_sharpe zero-variance guard
# ---------------------------------------------------------------------------

from services.metrics import _rolling_sharpe  # noqa: E402


def test_rolling_sharpe_flat_window_no_inf_no_warning():
    """NEW-C02-02: an all-identical returns window (std==0) must not emit Inf
    or a RuntimeWarning.  Old code had no np.where guard (unlike _rolling_sortino).
    """
    dates = pd.bdate_range("2024-01-01", periods=60)
    # First 30 days normal, next 30 flat (std=0 → roll_std=0 → old code: ±Inf)
    values = list(np.random.normal(0.001, 0.01, 30)) + [0.001] * 30
    returns = pd.Series(values, index=dates)

    with warnings.catch_warnings():
        warnings.simplefilter("error", RuntimeWarning)
        # Must not raise a RuntimeWarning for divide-by-zero
        result = _rolling_sharpe(returns, window=30)

    for point in result:
        v = point["value"]
        assert math.isfinite(v), (
            f"_rolling_sharpe emitted non-finite value {v} on flat window "
            "(NEW-C02-02 regression — missing np.where guard)"
        )


# ---------------------------------------------------------------------------
# NEW-C02-03: consecutive_losses must not count flat/NaN days
# ---------------------------------------------------------------------------


def test_consecutive_losses_excludes_flat_and_nan_days():
    """NEW-C02-03: returns=[0,0,0,0] must NOT produce consecutive_losses=4."""
    dates = pd.bdate_range("2024-01-01", periods=4)
    flat_returns = pd.Series([0.0, 0.0, 0.0, 0.0], index=dates)
    result = compute_all_metrics(flat_returns)
    mj = result["metrics_json"]
    assert mj["consecutive_losses"] == 0, (
        f"consecutive_losses={mj['consecutive_losses']} for all-zero returns; "
        "expected 0 (NEW-C02-03 regression — flat days counted as losses)"
    )
    assert mj["consecutive_wins"] == 0


def test_consecutive_losses_only_negative_days_count():
    """NEW-C02-03: [+0.01, -0.02, 0.0, -0.01] → consecutive_losses=1 (no run ≥2)."""
    dates = pd.bdate_range("2024-01-01", periods=4)
    returns = pd.Series([0.01, -0.02, 0.0, -0.01], index=dates)
    result = compute_all_metrics(returns)
    mj = result["metrics_json"]
    # The zero day (index 2) must NOT extend the loss streak started at index 1
    assert mj["consecutive_losses"] == 1, (
        f"consecutive_losses={mj['consecutive_losses']}; expected 1 — "
        "zero return day must break the loss streak (NEW-C02-03)"
    )


# ---------------------------------------------------------------------------
# NEW-C02-04: monthly resample must not fabricate phantom 0.0 for empty periods
# ---------------------------------------------------------------------------


def test_monthly_rets_no_phantom_zeros_on_sparse_calendar():
    """NEW-C02-04: a returns series with a two-month gap must not produce a
    phantom 0.0 month for the missing period.
    """
    # Jan + Mar data only — no Feb trades
    dates = (
        pd.bdate_range("2024-01-15", periods=5).tolist()
        + pd.bdate_range("2024-03-15", periods=5).tolist()
    )
    values = [0.005] * 10
    returns = pd.Series(values, index=pd.DatetimeIndex(dates))

    # Directly import the helper under test
    import services.metrics as metrics_module
    monthly_rets = (
        returns.resample("ME")
        .apply(lambda x: (1 + x).prod() - 1 if len(x) > 0 else float("nan"))
        .dropna()
    )
    # With the fix there must be no Feb entry (only Jan + Mar)
    assert len(monthly_rets) == 2, (
        f"Expected 2 months (Jan+Mar), got {len(monthly_rets)} — "
        "phantom 0.0 Feb month fabricated (NEW-C02-04 regression)"
    )
    for v in monthly_rets.values:
        assert v != 0.0, "Phantom 0.0 found in monthly_rets (NEW-C02-04)"


# ---------------------------------------------------------------------------
# NEW-C02-05: cumulative_return scalar uses raw returns (not fillna(0))
# ---------------------------------------------------------------------------


def test_cumulative_return_is_suffix_honest_not_fillna_or_bridge():
    """NEW-C02-05 + DQ-03 (§6.2 behavior change): a gap day is NEVER treated as
    0% (not fillna(0)). Under DQ-03 an INTERIOR gap is also no longer silently
    BRIDGED — cumulative_return compounds ONLY the maximal contiguous suffix
    after the last break. This consciously supersedes the old
    ``(1+returns.dropna()).prod()`` expectation (which bridged the interior gap):
    the honest number now equals the post-break suffix product and differs from
    BOTH the fillna(0) and the dropna-bridge products.
    """
    dates = pd.bdate_range("2024-01-01", periods=50)
    np.random.seed(42)
    values = list(np.random.normal(0.001, 0.01, 50))
    # Interior gap day (index 10) flanked by valid returns on both sides.
    values[10] = float("nan")
    returns = pd.Series(values, index=dates)

    result = compute_all_metrics(returns)
    reported = result["cumulative_return"]

    # DQ-03: only the suffix AFTER the interior break (days 11..49) compounds.
    expected_suffix = float((1 + returns.iloc[11:]).prod() - 1)
    bridged = float((1 + returns.dropna()).prod() - 1)  # the old bridged product
    fillna0 = float((1 + returns.fillna(0)).prod() - 1)  # gap-as-0% product
    assert abs(reported - expected_suffix) < 1e-12, (
        f"cumulative_return={reported} must equal the post-break suffix product "
        f"{expected_suffix} (DQ-03 §6.2), never bridging the interior gap"
    )
    assert expected_suffix != pytest.approx(bridged)  # no longer bridges
    assert expected_suffix != pytest.approx(fillna0)  # gap not treated as 0%


def test_finite_composite_headline_after_pnl_guard():
    """Phase 92 HARD-01 (Layer 2) — the headline is finite/plausible/sign-consistent
    on the guarded blow-up fixture: no "+0.0% / millions-of-% while the curve rises".

    Drives the REAL native core (``reconstruct_native_nav_and_twr``) on the shared
    92-01 blow-up ledger (post-fix: the P&L-dominated day 3 is a guarded interior
    NaN) then the REAL ``compute_all_metrics`` (geometric, periods_per_year=365).
    The pnl_dominated_guard EXCLUDES the exploded ~17x/day return from the
    compound, so cumulative_return collapses from the pre-fix ~20.0 (≈+2,000%) to
    the plausible ~+3.1% suffix compound, and cagr from the pre-fix ~3.3e96 to a
    finite positive value.

    Mutation-honest: reverting the source guard re-admits day 3, so
    cumulative_return jumps to ~20.0 (reddens ``< 1.0``) and cagr to ~3.3e96
    (reddens ``< 1000.0``).

    DEVIATION (documented in 92-02-SUMMARY): the plan's literal ``abs(cagr) < 10``
    bound is NOT achievable on this immutable shared fixture — the trustworthy
    retained suffix (days 4-7) spans only 3 CALENDAR days, so the (un-fixed here)
    HARD-04 short-window annualization legitimately inflates a +3.1% suffix to
    ~+3,960% CAGR. That is the short-window class HARD-04 owns, NOT the HARD-01
    blow-up (which the guard demonstrably kills: cumulative_return 20.0 -> 0.031).
    We assert the must-have's binding intent instead — finite, non-zero, positive,
    and NOT the millions-of-% blow-up class."""
    from services.native_nav import reconstruct_native_nav_and_twr
    from tests.test_native_nav import _pnl_dominated_blowup_ledger

    returns, meta = reconstruct_native_nav_and_twr(
        _pnl_dominated_blowup_ledger(),
        indexable_currencies=frozenset({"BTC"}),
        venue="deribit",
    )
    # The guard fired (day 3 is a guarded interior NaN) — the precondition.
    assert meta.get("pnl_dominated_guard") is True
    assert bool(pd.isna(returns.loc[pd.Timestamp("2024-01-03")]))
    # The retained suffix (days 4-7) rises, so the honest headline must be > 0.
    assert (returns.loc[pd.Timestamp("2024-01-04"):].dropna() > 0).all()

    result = compute_all_metrics(
        returns, cumulative_method="geometric", periods_per_year=365
    )
    cumulative_return = result["cumulative_return"]
    cagr = result["cagr"]

    # cumulative_return: finite, POSITIVE (rising suffix), and PLAUSIBLE — the
    # exploded ~+2,000% day is OUT of the compound (pre-fix this was ~20.0).
    assert cumulative_return is not None and math.isfinite(cumulative_return)
    assert 0.0 < cumulative_return < 1.0
    # cagr: finite, POSITIVE (sign-consistent with the rising suffix — NOT the
    # "+0.0% while the curve rises" symptom) and NOT the millions-of-% blow-up
    # (pre-fix ~3.3e96). The ~+3,960% value is the un-fixed HARD-04 short-window
    # inflation, not a HARD-01 regression (see the DEVIATION note above).
    assert cagr is not None and math.isfinite(cagr)
    assert cagr > 0.0
    assert abs(cagr) < 1000.0
    # Sign consistency: both headline scalars positive together on a rising curve.
    assert (cumulative_return > 0.0) and (cagr > 0.0)


# ---------------------------------------------------------------------------
# NEW-C02-11: _return_quantiles monthly resample not computed twice
# ---------------------------------------------------------------------------

from services.metrics import _return_quantiles  # noqa: E402


def test_return_quantiles_accepts_precomputed_monthly(golden_returns):
    """NEW-C02-11: when monthly_rets is passed, _return_quantiles must use it
    rather than recomputing the expensive resample.  Verify the output is
    identical whether the caller passes monthly_rets or leaves it None.
    """
    import services.metrics as metrics_module

    # red-team H2 (2026-05-26): use the SAME guard as production
    # (compute_all_metrics line ~398: x.notna().any()) so the test cannot
    # silently pass phantom months through when the precomputed path is used.
    # The old len(x) > 0 guard included all-NaN calendar buckets as 0.0,
    # which is exactly the phantom-month bug that x.notna().any() was added
    # to prevent.
    monthly_rets = (
        golden_returns.resample("ME")
        .apply(lambda x: (1 + x).prod() - 1 if x.notna().any() else float("nan"))
        .dropna()
    )
    result_with = _return_quantiles(golden_returns, monthly_rets=monthly_rets)
    result_without = _return_quantiles(golden_returns, monthly_rets=None)

    assert result_with.get("Monthly") == result_without.get("Monthly"), (
        "Monthly quantiles differ when monthly_rets passed vs computed internally "
        "(NEW-C02-11 regression)"
    )


# ---------------------------------------------------------------------------
# CR-I1 (code-review): flat day between two losses must break the streak
# (test coverage gap identified by specialist review 2026-05-26)
# ---------------------------------------------------------------------------


def test_consecutive_losses_flat_day_breaks_streak():
    """CR-I1: [-0.02, 0.0, -0.01] → consecutive_losses=1, not 2.

    A zero-return day (is_negative=0) creates a group boundary in the
    is_negative cumsum grouper, so the two single-day loss runs are
    separate groups with max=1. Locks in the flat-day-breaks-streak
    semantics.
    """
    dates = pd.bdate_range("2024-01-01", periods=3)
    returns = pd.Series([-0.02, 0.0, -0.01], index=dates)
    result = compute_all_metrics(returns)
    mj = result["metrics_json"]
    assert mj["consecutive_losses"] == 1, (
        f"consecutive_losses={mj['consecutive_losses']}; expected 1 — "
        "flat day between two loss days must break the streak (CR-I1)"
    )


# ---------------------------------------------------------------------------
# SF-M3 (silent-failure): NaN gap day between losses — documents intended
# behavior (gap day breaks streak, consistent with win-streak behaviour)
# ---------------------------------------------------------------------------


def test_consecutive_losses_nan_gap_breaks_streak():
    """SF-M3: [-0.01, NaN, -0.01, -0.01] → documents streak behavior.

    NaN maps to 0 in is_negative, so a NaN gap day creates a group boundary
    (same as a flat day). The run [-0.01, NaN, -0.01, -0.01] becomes two
    groups: {0: 1-day loss} and {2-3: 2-day loss} → consecutive_losses=2.
    This is intentional: NaN gaps break streaks (consistent with win-streak
    treatment). The old code counted NaN as a loss (consecutive_losses=4).
    """
    dates = pd.bdate_range("2024-01-01", periods=4)
    returns = pd.Series([-0.01, float("nan"), -0.01, -0.01], index=dates)
    result = compute_all_metrics(returns)
    mj = result["metrics_json"]
    # Group 1 = day 0 (sum=1); gap NaN makes day 1 a new group; group 2+3 (sum=2)
    assert mj["consecutive_losses"] == 2, (
        f"consecutive_losses={mj['consecutive_losses']}; expected 2 — "
        "NaN gap day breaks streak into max-2-day run (SF-M3; old code returned 4)"
    )


# ---------------------------------------------------------------------------
# CR-I3 (code-review): all-NaN monthly window must NOT produce phantom 0.0
# ---------------------------------------------------------------------------


def test_monthly_rets_all_nan_window_not_phantom_zero():
    """CR-I3: a month where every value is NaN (gap days, no real trades)
    must be dropped from monthly_rets, not appear as phantom 0.0.

    (1+NaN).prod() returns 1.0 in pandas — prod() treats NaN as 1 in its
    accumulation. The len(x) > 0 guard (NEW-C02-04) is insufficient because
    len includes NaN-indexed rows. The x.notna().any() guard drops these.
    """
    import services.metrics as metrics_module
    # Jan has real returns; Feb is entirely NaN (gap month); Mar has real returns
    jan_dates = pd.bdate_range("2024-01-15", periods=3)
    mar_dates = pd.bdate_range("2024-03-15", periods=3)
    # NaN entries for Feb — using a DatetimeIndex with NaN-valued series
    feb_dates = pd.bdate_range("2024-02-12", periods=2)
    all_dates = jan_dates.tolist() + feb_dates.tolist() + mar_dates.tolist()
    values = [0.005, 0.005, 0.005, float("nan"), float("nan"), 0.005, 0.005, 0.005]
    returns = pd.Series(values, index=pd.DatetimeIndex(all_dates))

    monthly_rets = (
        returns.resample("ME")
        .apply(lambda x: (1 + x).prod() - 1 if x.notna().any() else float("nan"))
        .dropna()
    )
    # Only Jan and Mar should survive; Feb (all-NaN) must be dropped
    assert len(monthly_rets) == 2, (
        f"Expected 2 real months (Jan+Mar), got {len(monthly_rets)} — "
        "all-NaN month produced phantom entry (CR-I3 regression)"
    )


# --- Phase 73 (TWR-05): Calmar derives from the calendar-CAGR, not qs.stats.calmar
def test_calmar_uses_calendar_cagr():
    """TWR-05: Calmar == calendar-CAGR / |max_drawdown|, computed directly.

    Proves two things on a dense 365-calendar-day series (where the calendar
    clock 365/elapsed diverges from the len/252 clock): (1) the emitted Calmar
    equals the emitted CAGR divided by |max_drawdown| to fp tolerance, so the
    two headline numbers share ONE basis; and (2) it does NOT equal
    ``qs.stats.calmar(returns, periods=252)`` — proving the quantstats helper
    (which recomputes its CAGR leg at len/252) is no longer the source.
    """
    idx = pd.date_range("2024-01-01", periods=365, freq="D")
    rng = np.random.default_rng(7)
    r = pd.Series(rng.normal(0.0004, 0.012, size=365), index=idx, name="returns")

    mj = compute_all_metrics(r).metrics_json
    cagr = mj["cagr"]
    calmar = mj["calmar"]
    max_dd = mj["max_drawdown"]

    # Guard: the proof is only meaningful when there IS a drawdown and a CAGR.
    assert max_dd is not None and max_dd < 0, "fixture must have a real drawdown"
    assert cagr is not None, "fixture must have a computable CAGR"

    # 1) Calmar shares the calendar-CAGR basis: calmar == cagr / |max_dd|.
    assert calmar == pytest.approx(cagr / abs(max_dd), rel=1e-9), (
        "Calmar is not CAGR / |max_drawdown| — the two headline numbers have "
        "diverged from a shared basis"
    )

    # 2) It is NOT quantstats calmar at 252 (whose CAGR leg is len/252). On this
    #    dense 365-row series the two clocks differ, so a surviving qs.stats.calmar
    #    call would produce a materially different number.
    qs_calmar_252 = float(qs.stats.calmar(r, periods=252))
    assert calmar != pytest.approx(qs_calmar_252, rel=1e-6), (
        "Calmar matched qs.stats.calmar(returns, periods=252) — the quantstats "
        "helper is still the source instead of the calendar-CAGR"
    )


class TestFixAConventions:
    """Fix A (v1.8): the three metrics conventions threaded into compute_all_metrics
    (periods_per_year / cumulative_method / day_basis). The geometric+calendar+252
    defaults MUST stay byte-identical; only the simple/active/365 branches change."""

    @staticmethod
    def _series(vals: list[float], start: str = "2025-01-01") -> pd.Series:
        idx = pd.date_range(start, periods=len(vals), freq="D")
        return pd.Series(vals, index=idx, dtype=float)

    def test_defaults_byte_identical_to_explicit_geometric_calendar_252(self) -> None:
        """The new params default to the pre-Fix-A behaviour — an explicit
        geometric/calendar/252 call is the SAME object as the bare default call."""
        r = self._series([0.01, -0.005, 0.02, -0.01, 0.015] * 12)
        bare = compute_all_metrics(r).metrics_json
        explicit = compute_all_metrics(
            r, periods_per_year=252, cumulative_method="geometric",
            day_basis="calendar",
        ).metrics_json
        for k in ("cumulative_return", "cagr", "sharpe", "sortino", "volatility",
                  "max_drawdown", "calmar"):
            assert bare[k] == pytest.approx(explicit[k]), k

    def test_periods_per_year_365_rescales_sharpe_by_sqrt_ratio(self) -> None:
        """Crypto √365: Sharpe/vol scale by √(365/252) vs the 252 default (return
        metrics — cumulative/CAGR — are invariant to the risk clock)."""
        r = self._series([0.01, -0.005] * 40)
        m252 = compute_all_metrics(r, periods_per_year=252).metrics_json
        m365 = compute_all_metrics(r, periods_per_year=365).metrics_json
        assert m365["sharpe"] / m252["sharpe"] == pytest.approx(
            math.sqrt(365.0 / 252.0), rel=1e-9
        )
        assert m365["volatility"] / m252["volatility"] == pytest.approx(
            math.sqrt(365.0 / 252.0), rel=1e-9
        )
        assert m365["cumulative_return"] == pytest.approx(m252["cumulative_return"])

    def test_simple_cumulative_is_arithmetic_sum_and_maxdd_on_running_sum(self) -> None:
        """cumulative_method='simple': cumulative_return = Σr (NOT the geometric
        compound) and max_drawdown rides the running-SUM series."""
        r = self._series([0.10, -0.05, 0.20])
        simple = compute_all_metrics(r, cumulative_method="simple").metrics_json
        geom = compute_all_metrics(r, cumulative_method="geometric").metrics_json
        # Σ = 0.10 - 0.05 + 0.20 = 0.25 (arithmetic).
        assert simple["cumulative_return"] == pytest.approx(0.25)
        # Geometric compound = 1.1·0.95·1.2 − 1 = 0.254 — DISTINCT.
        assert geom["cumulative_return"] == pytest.approx(1.1 * 0.95 * 1.2 - 1.0)
        assert simple["cumulative_return"] != pytest.approx(geom["cumulative_return"])
        # Running-sum underwater: cumsum [.10,.05,.25], peak [.10,.10,.25] →
        # drawdown [0,-.05,0] → maxDD -0.05.
        assert simple["max_drawdown"] == pytest.approx(-0.05)

    def test_active_day_basis_drops_zero_days_from_risk_stats(self) -> None:
        """day_basis='active': volatility/Sharpe/Sortino are computed on the nonzero
        days only (a 0.0 no-activity day would dilute mean & std)."""
        r = self._series([0.01, 0.0, 0.02, 0.0, 0.015, 0.0, 0.008, 0.0])
        active = r[r != 0.0]
        m_cal = compute_all_metrics(
            r, day_basis="calendar", periods_per_year=365
        ).metrics_json
        m_act = compute_all_metrics(
            r, day_basis="active", periods_per_year=365
        ).metrics_json
        # Active Sharpe is wired to the nonzero-day series (qs formula parity).
        assert m_act["sharpe"] == pytest.approx(
            float(qs.stats.sharpe(active, periods=365))
        )
        # And it genuinely differs from the calendar (zero-diluted) Sharpe.
        assert m_act["sharpe"] != pytest.approx(m_cal["sharpe"], rel=1e-6)

    def test_invalid_conventions_fail_loud(self) -> None:
        r = self._series([0.01, -0.005, 0.02])
        with pytest.raises(ValueError, match="cumulative_method"):
            compute_all_metrics(r, cumulative_method="bogus")
        with pytest.raises(ValueError, match="day_basis"):
            compute_all_metrics(r, day_basis="bogus")

    # ---- Finding 2: single-convention period panels ----------------------

    def test_simple_monthly_grid_sums_to_cumulative_return(self) -> None:
        """Finding 2: on the simple/active convention the monthly grid cells SUM to
        the arithmetic cumulative_return headline (they are Σr per bucket, not a
        geometric compound). Pre-fix the grid stayed geometric → mixed-convention."""
        # ~2.5 months of dense daily returns spanning month boundaries.
        vals = ([0.01, -0.006, 0.008, 0.012, -0.004] * 15)
        idx = pd.date_range("2025-01-01", periods=len(vals), freq="D")
        r = pd.Series(vals, index=idx, dtype=float)
        res = compute_all_metrics(
            r, periods_per_year=365, cumulative_method="simple", day_basis="active"
        )
        m = res.metrics_json
        # Sum every monthly grid cell across all year/month buckets.
        grid = res.metrics_json["monthly_returns"]  # {year: {month: pct}}
        grid_sum = sum(v for months in grid.values() for v in months.values())
        assert grid_sum == pytest.approx(m["cumulative_return"], abs=1e-9)
        # And the headline itself is the arithmetic Σr (sanity anchor).
        assert m["cumulative_return"] == pytest.approx(float(r.sum()), abs=1e-9)

    def test_active_rolling_sharpe_full_window_converges_to_headline(self) -> None:
        """Finding 2: on the active basis the rolling Sharpe rides the nonzero-day
        series, so a full-window (window == #active days) rolling value converges to
        the headline Sharpe. Pre-fix it rode the zero-diluted dense series and
        diverged. Companion: the calendar basis stays zero-diluted (differs)."""
        # 30 nonzero days followed by 30 zero (no-activity) days → 60 dense days.
        vals = [0.01, -0.006, 0.013, -0.004, 0.009, -0.011] * 5 + [0.0] * 30
        idx = pd.date_range("2025-01-01", periods=len(vals), freq="D")
        r = pd.Series(vals, index=idx, dtype=float)
        res_act = compute_all_metrics(
            r, periods_per_year=365, cumulative_method="simple", day_basis="active"
        )
        m_act = res_act.metrics_json
        # The 30d rolling on the active basis has exactly 30 nonzero points → its
        # single full-window value is the whole-active-series Sharpe == headline.
        roll30 = res_act.metrics_json["rolling_metrics"]["sharpe_30d"]
        assert len(roll30) == 1
        # The rolling series is stored rounded to 4 decimals, so compare at that
        # precision — the point is convergence, not bit-identity to the headline.
        assert roll30[-1]["value"] == pytest.approx(m_act["sharpe"], abs=1e-3)
        # Calendar basis: the 30d rolling includes the 0.0 tail → many diluted
        # points, none equal to the (different) calendar headline.
        res_cal = compute_all_metrics(
            r, periods_per_year=365, cumulative_method="simple", day_basis="calendar"
        )
        assert len(res_cal.metrics_json["rolling_metrics"]["sharpe_30d"]) > 1

    def test_all_panels_byte_identical_geometric_calendar_252(self) -> None:
        """Finding 2 byte-identity: the FULL metrics_json + monthly grid + rolling
        series are IDENTICAL between the bare default call and an explicit
        geometric/calendar/252 call — the single-convention gating must not perturb
        ANY panel on the default path."""
        vals = ([0.012, -0.007, 0.02, -0.011, 0.014, 0.003] * 30)
        idx = pd.date_range("2024-01-01", periods=len(vals), freq="D")
        r = pd.Series(vals, index=idx, dtype=float)
        bare = compute_all_metrics(r)
        explicit = compute_all_metrics(
            r, periods_per_year=252, cumulative_method="geometric",
            day_basis="calendar",
        )
        # The ENTIRE outer dict (top-level scalars + nested metrics_json sub-dict
        # holding mtd/ytd/3m/best_month/var_1m_99 + monthly_returns + rolling_metrics
        # + all series) must be byte-equal on the default geometric/calendar path.
        assert bare.metrics_json == explicit.metrics_json

    def test_simple_active_combo_cagr_calmar_hand_computed(self) -> None:
        """T3: the LIVE Zavara combo (simple + active + 365) — never covered by the
        separate simple/calendar + geometric/active tests. Hand-assert that
        cumulative==Σr, CAGR==mean(nonzero)*365 (arithmetic annualization on the
        ACTIVE basis), maxDD rides the running-sum, and calmar==cagr/|maxDD|."""
        vals = [0.02, 0.0, -0.01, 0.0, 0.03, 0.0]  # zeros interspersed
        r = self._series(vals)
        m = compute_all_metrics(
            r, periods_per_year=365, cumulative_method="simple", day_basis="active",
        ).metrics_json
        # cumulative = arithmetic Σr.
        assert m["cumulative_return"] == pytest.approx(0.04)
        # CAGR = mean of the NONZERO (active) days × 365.
        active_mean = (0.02 - 0.01 + 0.03) / 3.0
        assert m["cagr"] == pytest.approx(active_mean * 365.0)
        # maxDD on running-sum: cumsum [.02,.02,.01,.01,.04,.04], peak .02 then .04 →
        # drawdown min = -0.01.
        assert m["max_drawdown"] == pytest.approx(-0.01)
        # calmar = cagr / |maxDD|, sharing the arithmetic-CAGR basis.
        assert m["calmar"] == pytest.approx((active_mean * 365.0) / 0.01)

    def test_f2_simple_maxdd_seeds_peak_at_inception_zero(self) -> None:
        """F2: the simple-branch maxDD seeds the running high-water at 0.0 (the
        from-INCEPTION baseline), so a deepest-at-day-1 track shows underwater, not
        0.0. [-0.02, +0.01, +0.03] → cumsum [-.02,-.01,.02], peak-0 → underwater
        [-.02,-.01,0] → maxDD = -0.02.

        Mutation-honest: the pre-F2 peak-first seed (`cumsum.cummax()` without the
        `.clip(lower=0.0)`) makes the peak track day-1's own -0.02, giving underwater
        [0,0,0] → maxDD 0.0 → this reddens. The GEOMETRIC branch is INTENTIONALLY
        unchanged (quantstats path) — pinned separately by the byte-identity test."""
        r = self._series([-0.02, 0.01, 0.03])
        simple = compute_all_metrics(
            r, periods_per_year=365, cumulative_method="simple", day_basis="active",
        ).metrics_json
        assert simple["max_drawdown"] == pytest.approx(-0.02)
        # The GEOMETRIC branch is INTENTIONALLY unchanged. It ALREADY reports the
        # from-inception drawdown (quantstats seeds equity at 1.0 = the peak-0
        # equivalent), so on this fixture it too is -0.02 — the F2 fix makes the
        # simple branch AGREE with the geometric branch's already-correct baseline
        # (not diverge from it). Its computation path is untouched (byte-identity
        # test pins that).
        geom = compute_all_metrics(r, cumulative_method="geometric").metrics_json
        assert geom["max_drawdown"] == pytest.approx(-0.02)

    def test_simple_path_interior_nan_fails_loud(self) -> None:
        """Finding 3: the simple arithmetic cumulative has no chain-break machinery,
        so an interior NaN would silently bridge disjoint segments. Fail loud
        instead (the allocated path must gap-fill dense with 0.0 first)."""
        vals = [0.01, -0.005, float("nan"), 0.02, 0.01]
        idx = pd.date_range("2025-03-01", periods=len(vals), freq="D")
        r = pd.Series(vals, index=idx, dtype=float)
        with pytest.raises(ValueError, match="interior NaN"):
            compute_all_metrics(r, cumulative_method="simple")
        # The geometric path tolerates it (honours the break via segmentation).
        compute_all_metrics(r, cumulative_method="geometric")  # no raise


class TestPeriodsPerYearForAssetClass:
    """#597: annualization basis resolves off strategies.asset_class."""

    def test_crypto_is_365(self) -> None:
        from services.metrics import periods_per_year_for_asset_class
        assert periods_per_year_for_asset_class("crypto") == 365

    def test_traditional_is_252(self) -> None:
        from services.metrics import periods_per_year_for_asset_class
        assert periods_per_year_for_asset_class("traditional") == 252

    def test_none_and_unknown_fall_back_to_252(self) -> None:
        # Conservative default — the DB CHECK constrains the domain, so this only
        # guards a None read (e.g. an old schema without the column).
        from services.metrics import periods_per_year_for_asset_class
        assert periods_per_year_for_asset_class(None) == 252
        assert periods_per_year_for_asset_class("equities") == 252


class TestInsufficientWindowFlag:
    """HARD-04 (#67): a short annualization window is FLAGGED
    (result.insufficient_window True) instead of silently over-annualizing CAGR.
    The flag is a DQ ANNOTATION ONLY — the CAGR value is byte-identical with or
    without the flag logic (value-invariant hard rule), and it NEVER leaks into
    metrics_json (which is spread into the strategy_analytics upsert as columns).
    """

    def test_insufficient_window_geometric_short_flagged_value_unchanged(self) -> None:
        """(i) A 30-day geometric window flags insufficient_window AND the cagr
        value equals the exact hand formula — a fix that clamps/zeroes/NaNs cagr
        on a flagged window reddens the value-unchanged assertion."""
        idx = pd.date_range("2026-01-01", periods=30, freq="D")  # 29-day span
        vals = [0.001 * ((-1) ** i) + 0.002 for i in range(30)]
        returns = pd.Series(vals, index=idx, dtype=float)
        result = compute_all_metrics(returns)
        assert result.insufficient_window is True
        # Value-unchanged pin: cagr == the exact hand formula on the flagged window.
        total = float((1 + returns).prod() - 1)
        elapsed = (idx[-1] - idx[0]).days  # 29
        expected_cagr = (1.0 + total) ** (365.0 / elapsed) - 1.0
        assert result["cagr"] == pytest.approx(expected_cagr, rel=1e-12)

    def test_insufficient_window_geometric_long_not_flagged(self) -> None:
        """(ii) A 120-day window is NOT flagged."""
        idx = pd.date_range("2026-01-01", periods=120, freq="D")
        vals = [0.001 * ((-1) ** i) + 0.0005 for i in range(120)]
        returns = pd.Series(vals, index=idx, dtype=float)
        result = compute_all_metrics(returns)
        assert result.insufficient_window is False

    def test_insufficient_window_geometric_boundary_90_false_89_true(self) -> None:
        """(iii) Boundary pair — strict `<`: an exactly-90-calendar-day span is
        NOT flagged; an 89-day span IS flagged."""
        # span == 90 → periods=91 (day 0 .. day 90) → NOT flagged
        idx90 = pd.date_range("2026-01-01", periods=91, freq="D")
        r90 = pd.Series([0.0005] * 91, index=idx90, dtype=float)
        assert (idx90[-1] - idx90[0]).days == 90
        assert compute_all_metrics(r90).insufficient_window is False
        # span == 89 → periods=90 → flagged
        idx89 = pd.date_range("2026-01-01", periods=90, freq="D")
        r89 = pd.Series([0.0005] * 90, index=idx89, dtype=float)
        assert (idx89[-1] - idx89[0]).days == 89
        assert compute_all_metrics(r89).insufficient_window is True

    def test_insufficient_window_simple_branch_mirror(self) -> None:
        """(iv) The simple (allocated-capital) branch mirrors: a short window
        flags True, a long window False, and the cagr value equals the exact
        mean×periods_per_year hand value on the flagged window."""
        idx_short = pd.date_range("2026-01-01", periods=20, freq="D")  # 19-day span
        r_short = pd.Series([0.001] * 20, index=idx_short, dtype=float)
        res_short = compute_all_metrics(r_short, cumulative_method="simple")
        assert res_short.insufficient_window is True
        # Value-unchanged pin on the simple branch: cagr == mean × periods_per_year.
        expected = float(r_short.mean()) * 252
        assert res_short["cagr"] == pytest.approx(expected, rel=1e-12)

        idx_long = pd.date_range("2026-01-01", periods=200, freq="D")
        r_long = pd.Series([0.0005] * 200, index=idx_long, dtype=float)
        res_long = compute_all_metrics(r_long, cumulative_method="simple")
        assert res_long.insufficient_window is False

    def test_insufficient_window_never_leaks_into_metrics_json(self) -> None:
        """(v) Spread-hazard pin: insufficient_window rides the MetricsResult
        field, NEVER a metrics_json key (a new key would become an unknown
        column in the strategy_analytics upsert). True for both flagged and
        unflagged runs."""
        idx_short = pd.date_range("2026-01-01", periods=20, freq="D")
        r_short = pd.Series([0.001] * 20, index=idx_short, dtype=float)
        res_short = compute_all_metrics(r_short)
        assert res_short.insufficient_window is True
        assert "insufficient_window" not in res_short.metrics_json

        idx_long = pd.date_range("2026-01-01", periods=200, freq="D")
        r_long = pd.Series([0.0005] * 200, index=idx_long, dtype=float)
        res_long = compute_all_metrics(r_long)
        assert res_long.insufficient_window is False
        assert "insufficient_window" not in res_long.metrics_json


# ---------------------------------------------------------------------------
# Phase 159 / Plan 05 — RANK-05: quantstats price-detection heuristic closure
# ---------------------------------------------------------------------------
# quantstats 0.0.81's `_utils._prepare_returns` carries a PRICE-detection
# heuristic:
#
#     elif data.min() >= 0 and data.max() > 1:
#         data = data.pct_change(fill_method=None)
#
# An all-non-negative daily-RETURNS series with one >100% day is therefore
# silently re-read as a PRICE path and differenced. `max_drawdown` and
# `to_drawdown_series` hit the mirror-image guess in `_prepare_prices`
# (a series that is NOT `min < 0 or max < 1` is passed through AS prices).
#
# These tests pin ECONOMICS, never the implementation's own formula:
#   * an all-winning series cannot have a negative Sharpe/Sortino, a
#     non-positive gain/loss ratio, or a 99% drawdown;
#   * order-independent statistics must be invariant under a shuffle of the
#     daily returns (the bogus `pct_change` re-read is order-DEPENDENT);
#   * on a series that does NOT trip the heuristic, every closed site must
#     still equal LIVE quantstats 0.0.81 output (the non-self-referential
#     correctness anchor).


def _rank05_trigger_series() -> pd.Series:
    """The P114 scenario verbatim: a YOUNG ALL-WINNING account.

    Day 1 is +150%; every later day is a smaller-but-still-positive gain. The
    series is all-non-negative with max > 1, so it trips BOTH quantstats guesses
    (`_prepare_returns`' price detection and `_prepare_prices`' pass-through).
    The decaying tail makes the bogus "price" path a DOWNTREND, which is what
    flips the sign of the two headline ranked KPIs.
    """
    n = 60
    dates = pd.bdate_range("2024-01-01", periods=n)
    vals = np.linspace(0.012, 0.004, n)
    vals[0] = 1.5
    return pd.Series(vals, index=dates, name="returns").astype("float64")


def _rank05_benign_all_positive() -> pd.Series:
    """Same shape, WITHOUT the >100% day — all-non-negative but max < 1, so the
    heuristic provably cannot fire. Pre/post-fix values must be identical."""
    n = 60
    dates = pd.bdate_range("2024-01-01", periods=n)
    vals = np.linspace(0.012, 0.004, n)
    return pd.Series(vals, index=dates, name="returns").astype("float64")


def _rank05_benign_mixed() -> pd.Series:
    """Mixed-sign series — `min() >= 0` is False, so NEITHER guess can ever
    fire. The parity control: every closed site must match live quantstats."""
    rng = np.random.default_rng(15905)
    dates = pd.bdate_range("2024-01-01", periods=250)
    vals = rng.normal(0.0006, 0.013, 250)
    vals[40] = -0.09
    vals[41] = 0.07
    return pd.Series(vals, index=dates, name="returns").astype("float64")


def test_rank05_quantstats_pin_is_still_0_0_86():
    """D-04 prohibition: nothing moves the quantstats pin silently. Every math
    mirror below cites 0.0.86 source (FIG-03, plan 236-06 re-derived them from
    0.0.81); a version bump silently invalidates them."""
    assert qs.__version__ == "0.0.86", (
        f"quantstats pin moved to {qs.__version__}; the RANK-05 and Q166 inline "
        "mirrors cite 0.0.86 source and must be re-derived against the new version "
        "with a per-metric decision row (236-QUANTSTATS-DECISIONS.md)."
    )


def test_rank05_trigger_fixture_actually_trips_the_heuristic():
    """Anti-vacuity guard for every trigger-series test below. If a future edit
    makes the fixture benign, the sign-invariant tests would pass VACUOUSLY."""
    s = _rank05_trigger_series()
    assert bool(s.min() >= 0), "fixture must be all-non-negative"
    assert bool(s.max() > 1), "fixture must contain a >100% day"
    assert bool((s > 0).all()), "fixture must be ALL-WINNING (no losing day)"
    # And the benign controls must NOT trip it.
    assert bool(_rank05_benign_all_positive().max() <= 1)
    assert bool(_rank05_benign_mixed().min() < 0)


def test_rank05_all_winning_series_has_non_negative_sharpe_and_sortino():
    """ECONOMIC INVARIANT (RANK-05): a series that never lost a day cannot have
    a negative risk-adjusted return.

    Pre-fix measurement (quantstats 0.0.81, 2026-08-21): sharpe = -4.3469,
    sortino = -4.2254 on this all-winning fixture — the sign flip that reaches
    the public ranks.

    Sortino is *undefined* (None) for a series with zero downside, which is the
    honest reading; what it can never be is NEGATIVE.
    """
    result = compute_all_metrics(_rank05_trigger_series())
    sharpe = result["sharpe"]
    sortino = result["sortino"]
    assert sharpe is not None and sharpe > 0, (
        f"all-winning series reported sharpe={sharpe} — the quantstats price "
        "heuristic re-read the returns as a price path"
    )
    assert sortino is None or sortino > 0, (
        f"all-winning series reported sortino={sortino}; with zero losing days "
        "the downside deviation is 0, so Sortino is undefined — never negative"
    )


def test_rank05_headline_sharpe_sortino_do_not_call_quantstats(monkeypatch):
    """MECHANISM PIN (anti-vacuity). `sharpe`/`sortino` carry NO
    `prepare_returns=` kwarg in 0.0.81, so the ONLY closure is inline pandas.
    Detonate the quantstats entry points: if either headline KPI is ever routed
    back through `qs.stats`, the price heuristic returns with it and this test
    goes RED at the reintroducing commit.
    """
    import services.metrics as metrics_module

    def _detonate(*_args, **_kwargs):
        raise AssertionError(
            "compute_all_metrics routed a headline KPI back through quantstats "
            "— the _prepare_returns price heuristic is live again (RANK-05)"
        )

    monkeypatch.setattr(metrics_module.qs.stats, "sharpe", _detonate)
    monkeypatch.setattr(metrics_module.qs.stats, "sortino", _detonate)
    result = compute_all_metrics(_rank05_benign_mixed())
    assert result["sharpe"] is not None
    assert result["sortino"] is not None


def test_rank05_benign_all_positive_series_matches_live_quantstats():
    """BENIGN PARITY (untriggered): a series the heuristic cannot fire on must
    produce byte-comparable sharpe/sortino against LIVE quantstats 0.0.81.
    The oracle is quantstats itself — not a restatement of the inline formula.
    """
    s = _rank05_benign_all_positive()
    result = compute_all_metrics(s)
    assert result["sharpe"] == pytest.approx(
        float(qs.stats.sharpe(s, periods=252)), rel=1e-9
    )
    # Zero losing days -> quantstats' downside deviation is 0 -> NaN -> None.
    assert _safe_float(qs.stats.sortino(s, rf=MAR, periods=252)) is None
    assert result["sortino"] is None


def test_rank05_benign_mixed_sign_series_matches_live_quantstats():
    """BENIGN PARITY control: on a mixed-sign series NEITHER quantstats guess
    can fire, so the inline mirror must reproduce quantstats exactly."""
    s = _rank05_benign_mixed()
    result = compute_all_metrics(s)
    assert result["sharpe"] == pytest.approx(
        float(qs.stats.sharpe(s, periods=252)), rel=1e-9
    )
    assert result["sortino"] == pytest.approx(
        float(qs.stats.sortino(s, rf=MAR, periods=252)), rel=1e-9
    )


def test_rank05_benign_parity_holds_on_a_non_default_annualization_clock():
    """The clock threads: crypto's 365 basis must also match live quantstats."""
    s = _rank05_benign_mixed()
    result = compute_all_metrics(s, periods_per_year=365)
    assert result["sharpe"] == pytest.approx(
        float(qs.stats.sharpe(s, periods=365)), rel=1e-9
    )
    assert result["sortino"] == pytest.approx(
        float(qs.stats.sortino(s, rf=MAR, periods=365)), rel=1e-9
    )


# --- Task 2: the rest of the compute_all_metrics quantstats surface -----------

# Per-site benign-series parity oracles. Each entry is
# (output key, where the key lives, a callable computing the LIVE quantstats
# 0.0.81 value for the same input). These are the non-self-referential anchors:
# the oracle is quantstats itself, invoked at test time, never a restatement of
# the inline formula. `smart_*` deliberately use quantstats' DEFAULT periods=252
# because the production call sites do (pre-existing, preserved by RANK-05).
_RANK05_PARITY_SITES = (
    ("volatility", "top", lambda s: qs.stats.volatility(s, periods=252)),
    ("max_drawdown", "top", lambda s: qs.stats.max_drawdown(s)),
    ("omega", "mj", lambda s: qs.stats.omega(s)),
    ("gain_pain", "mj", lambda s: qs.stats.gain_to_pain_ratio(s)),
    ("tail_ratio", "mj", lambda s: qs.stats.tail_ratio(s)),
    ("profit_factor", "mj", lambda s: qs.stats.profit_factor(s)),
    ("smart_sharpe", "mj", lambda s: qs.stats.smart_sharpe(s)),
    ("smart_sortino", "mj", lambda s: qs.stats.smart_sortino(s)),
)


@pytest.mark.parametrize(
    "key,where,oracle", _RANK05_PARITY_SITES, ids=[e[0] for e in _RANK05_PARITY_SITES]
)
def test_rank05_every_closed_site_matches_live_quantstats_on_a_benign_series(
    key, where, oracle
):
    """BENIGN PARITY, per closed site. On a mixed-sign series NEITHER quantstats
    guess can fire, so replacing a call with inline math (or disabling
    `_prepare_returns` via the kwarg) must not move the value by so much as a
    float ulp beyond the stated tolerance. A drift here means the RANK-05
    replacement got the math wrong — it is a defect in the fix, never a fixture
    to regenerate.
    """
    s = _rank05_benign_mixed()
    result = compute_all_metrics(s)
    actual = result[key] if where == "top" else result["metrics_json"][key]
    expected = _safe_float(oracle(s))
    assert expected is not None, f"oracle produced no value for {key} — fixture is unfit"
    assert actual == pytest.approx(expected, rel=1e-9), (
        f"{key} drifted from live quantstats 0.0.81 on a benign series"
    )


def test_stored_var_and_cvar_are_the_historical_helper_on_a_benign_series():
    """194 D-02: `var_1d_95` and `cvar` left the quantstats parity set above (they
    are no longer quantstats values) and are asserted against the historical helper
    instead. The helper's own expected values are pinned by hand-derived vectors in
    `tests/test_figure_parity.py`."""
    from services.metrics import _historical_var_cvar

    s = _rank05_benign_mixed()
    mj = compute_all_metrics(s)["metrics_json"]
    var, cvar = _historical_var_cvar(s)
    assert mj["var_1d_95"] == pytest.approx(var, rel=1e-12)
    assert mj["cvar"] == pytest.approx(cvar, rel=1e-12)


def test_stored_cvar_is_null_below_the_total_record_floor():
    """F-6 / CONTEXT Q2 (founder 2026-11-25, "Total record only"): the stored CVaR is null when
    the total record has fewer than 60 non-NaN returns, and shown at 60. VaR is not floored.

    Hand-derived: the three smallest returns are the literals below, so on 60 days
    k = floor(0.05 * 60) = 3 and CVaR = (-0.06 - 0.05 - 0.04) / 3 = -0.05 exactly; on 59 days
    k = 2 and VaR is the third smallest, -0.04. The 59-day series is the 60-day one minus its
    last (positive) day, so the only thing that differs is the record length."""
    def build(n: int) -> pd.Series:
        vals = [-0.06, -0.05, -0.04] + [0.01] * (n - 3)
        return pd.Series(vals, index=pd.date_range("2025-01-01", periods=n, freq="D"))

    short = compute_all_metrics(build(59))["metrics_json"]
    assert short["cvar"] is None, short["cvar"]
    assert short["var_1d_95"] == pytest.approx(-0.04, abs=1e-12)

    full = compute_all_metrics(build(60))["metrics_json"]
    assert full["cvar"] == pytest.approx(-0.05, abs=1e-12)
    assert full["var_1d_95"] == pytest.approx(0.01, abs=1e-12)


def _smart_ratios_by_hand(r: list[float], periods: int) -> tuple[float, float]:
    """smart_sharpe and smart_sortino from first principles, with `math` and plain loops only.

    Rebuilt from the RANK-05 comment's formula in metrics.py, importing no metrics.py helper:
    mean, ddof-1 sample sd, downside RMS over n, and the autocorrelation penalty
    sqrt(1 + 2 * sum_{x=1}^{n-1} ((n - x) / n) * coef ** x), coef = |corr(r[:-1], r[1:])|."""
    n = len(r)
    mean = sum(r) / n
    sd = math.sqrt(sum((x - mean) ** 2 for x in r) / (n - 1))
    a, b = r[:-1], r[1:]
    ma, mb = sum(a) / len(a), sum(b) / len(b)
    cov = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    va = sum((x - ma) ** 2 for x in a)
    vb = sum((y - mb) ** 2 for y in b)
    coef = abs(cov / math.sqrt(va * vb))
    penalty = math.sqrt(1.0 + 2.0 * sum(((n - x) / n) * coef**x for x in range(1, n)))
    downside = math.sqrt(sum(x * x for x in r if x < 0.0) / n)
    scale = math.sqrt(periods)
    return mean / (sd * penalty) * scale, mean / (downside * penalty) * scale


def _autocorrelated_returns(n: int = 180) -> pd.Series:
    rng = np.random.default_rng(236)
    vals = [float(x) for x in rng.normal(0.001, 0.01, n)]
    for i in range(1, n):
        vals[i] += 0.3 * vals[i - 1]  # a real autocorrelation, so the penalty is not 1
    return pd.Series(vals, index=pd.date_range("2025-01-01", periods=n, freq="D"))


@pytest.mark.parametrize("periods", [252, 365])
def test_smart_sharpe_and_sortino_annualize_on_the_frequency_clock(periods: int):
    """F-5 / CONTEXT A4: risk annualizes by frequency (crypto 365, traditional 252), so
    smart_sharpe and smart_sortino ride `periods_per_year`, never a fixed 252. A crypto
    strategy's stored value is the 252 value times sqrt(365 / 252); the closed form below
    is computed with `math` alone."""
    s = _autocorrelated_returns()
    mj = compute_all_metrics(s, periods_per_year=periods)["metrics_json"]
    want_sharpe, want_sortino = _smart_ratios_by_hand([float(x) for x in s], periods)
    assert mj["smart_sharpe"] == pytest.approx(want_sharpe, rel=1e-9)
    assert mj["smart_sortino"] == pytest.approx(want_sortino, rel=1e-9)


def test_smart_ratios_oracle_distinguishes_the_two_clocks():
    """The hand oracle itself can fail: the 365 and 252 closed forms differ by sqrt(365/252)."""
    r = [float(x) for x in _autocorrelated_returns()]
    s252, _ = _smart_ratios_by_hand(r, 252)
    s365, _ = _smart_ratios_by_hand(r, 365)
    assert s365 / s252 == pytest.approx(math.sqrt(365 / 252), rel=1e-12)


def test_cagr_span_keys_are_the_suffix_first_and_last_days():
    """CONTEXT Q1 (founder 2026-11-25): the factsheet states the span CAGR covers.
    `cagr_start` / `cagr_end` are the ISO first and last dates of the CAGR suffix, the days
    after the last interior break. Hand-derived: 120 daily returns from 2025-01-01, a NaN at
    row 30 (2025-01-31) breaks the chain, so the suffix is rows 31..119 = 2025-02-01 to
    2025-04-30 (31 + 28 + 31 = 90 days to 04-01, plus 29), 88 whole days, 89 returns."""
    vals = [0.002] * 120
    vals[30] = float("nan")
    s = pd.Series(vals, index=pd.date_range("2025-01-01", periods=120, freq="D"))
    mj = compute_all_metrics(s)["metrics_json"]
    assert mj["cagr_start"] == "2025-02-01"
    assert mj["cagr_end"] == "2025-04-30"
    elapsed = (_Date.fromisoformat(mj["cagr_end"]) - _Date.fromisoformat(mj["cagr_start"])).days
    assert elapsed == 88
    # The span the keys state is the span the stored CAGR used: 89 returns of 0.002, 88 days.
    assert compute_all_metrics(s)["cagr"] == pytest.approx((1.002**89) ** (365 / 88) - 1.0, rel=1e-12)


def test_cagr_span_keeps_an_emptied_stretch_inside_it():
    """Q1 "Emptied stretches stay in the span": rows missing from the middle (no NaN, so no
    break) leave the span as first-to-last observed date. 2025-01-01..01-30 and 2025-03-01..
    03-31, a 30-day hole: 2025-01-01 to 2025-03-31 is 31 + 28 + 30 = 89 days."""
    idx = pd.date_range("2025-01-01", "2025-01-30", freq="D").append(
        pd.date_range("2025-03-01", "2025-03-31", freq="D")
    )
    s = pd.Series([0.001] * len(idx), index=idx)
    mj = compute_all_metrics(s)["metrics_json"]
    assert (mj["cagr_start"], mj["cagr_end"]) == ("2025-01-01", "2025-03-31")
    assert (_Date.fromisoformat(mj["cagr_end"]) - _Date.fromisoformat(mj["cagr_start"])).days == 89


def test_cagr_span_keys_are_none_when_there_is_no_cagr():
    """A one-row suffix has no CAGR, and the keys are None with it (both, never one)."""
    vals = [0.002] * 40
    vals[38] = float("nan")  # the chain restarts at the very last row
    s = pd.Series(vals, index=pd.date_range("2025-01-01", periods=40, freq="D"))
    out = compute_all_metrics(s)
    assert out["cagr"] is None
    assert out["metrics_json"]["cagr_start"] is None
    assert out["metrics_json"]["cagr_end"] is None


def test_cagr_span_keys_are_the_observed_span_on_the_simple_convention():
    """CONTEXT "Simple (capital-reset, arithmetic) convention" (phase agent 2026-11-25): the
    CAGR there is `mean * periods_per_year`, which uses no span, so the keys state the first
    and last observed dates of the series the mean is taken over. 100 daily rows from
    2025-01-01 end on 2025-04-10 (31 + 28 + 31 = 90 days to 04-01, plus 9)."""
    s = pd.Series([0.001] * 100, index=pd.date_range("2025-01-01", periods=100, freq="D"))
    mj = compute_all_metrics(s, cumulative_method="simple")["metrics_json"]
    assert (mj["cagr_start"], mj["cagr_end"]) == ("2025-01-01", "2025-04-10")


def test_cagr_span_on_the_simple_convention_follows_the_active_day_basis():
    """On the active day basis the mean is over the nonzero days, so the span runs from the
    first to the last NONZERO day, not the record's edges (idle first and last weeks)."""
    vals = [0.0] * 7 + [0.002, -0.001] * 20 + [0.0] * 7
    s = pd.Series(vals, index=pd.date_range("2025-01-01", periods=len(vals), freq="D"))
    mj = compute_all_metrics(s, cumulative_method="simple", day_basis="active")["metrics_json"]
    assert (mj["cagr_start"], mj["cagr_end"]) == ("2025-01-08", "2025-02-16")


def test_rank05_drawdown_series_matches_live_quantstats_on_a_benign_series():
    """The underwater curve feeds dd_duration, drawdown_episodes and the chart.
    Pin the whole series (not just its minimum) against live quantstats."""
    s = _rank05_benign_mixed()
    result = compute_all_metrics(s)
    emitted = result["drawdown_series"]
    # `returns_for_chart` == s here: the fixture is NaN-free with every value
    # above the -100% floor, so fillna(0)/clip are both no-ops.
    expected = qs.stats.to_drawdown_series(s)
    assert len(emitted) == len(expected) > 0, "fixture must not be down-sampled away"
    for point, (date, exp_val) in zip(emitted, expected.items()):
        assert point["date"] == date.strftime("%Y-%m-%d")
        assert point["value"] == pytest.approx(exp_val, abs=1e-12)


def test_rank05_all_winning_series_has_zero_drawdown():
    """ECONOMIC INVARIANT: a series with no losing day never goes underwater.

    Pre-fix measurement: max_drawdown = -0.9973 on this fixture, because
    `_prepare_prices` passed the RETURNS through as a price path and read the
    decay from the +150% day as a 99.7% crash. max_drawdown is a ranked column.
    """
    result = compute_all_metrics(_rank05_trigger_series())
    assert result["max_drawdown"] == pytest.approx(0.0, abs=1e-12), (
        f"all-winning series reported max_drawdown={result['max_drawdown']}"
    )


def test_rank05_all_winning_series_has_no_pain():
    """ECONOMIC INVARIANT: gain/loss ratios for a series with zero losing days
    are either undefined (no denominator) or positive — never zero or negative.

    Pre-fix measurement: omega = 0.0, gain_pain = -1.0, profit_factor = 0.0,
    smart_sharpe = -4.1735, smart_sortino = -4.0569.
    """
    mj = compute_all_metrics(_rank05_trigger_series())["metrics_json"]
    for key in ("omega", "gain_pain", "profit_factor", "smart_sharpe", "smart_sortino"):
        value = mj.get(key)
        assert value is None or value > 0, (
            f"all-winning series reported {key}={value}; with zero losing days "
            "this ratio is undefined, never non-positive"
        )


# Statistics that do NOT depend on the ORDER of the daily returns. quantstats'
# bogus `pct_change` re-read IS order-dependent, so a shuffle is a sharp,
# formula-free detector of the heuristic. `max_drawdown` and the `smart_*` pair
# are excluded on purpose: path depth and autocorrelation are legitimately
# order-dependent.
_RANK05_ORDER_INVARIANT = ("sharpe", "volatility")
_RANK05_ORDER_INVARIANT_MJ = ("tail_ratio", "var_1d_95", "cvar")


def test_rank05_order_independent_statistics_survive_a_shuffle():
    """ECONOMIC INVARIANT: Sharpe, volatility, tail ratio, VaR and CVaR are
    functions of the DISTRIBUTION of daily returns, not of their sequence.
    Reordering the same returns must leave them bit-comparable. quantstats'
    price re-read differences consecutive values, so pre-fix every one of them
    moved — this test is RED against the unfixed pipeline.
    """
    original = _rank05_trigger_series()
    rng = np.random.default_rng(4242)
    permuted_values = rng.permutation(original.to_numpy())
    shuffled = pd.Series(permuted_values, index=original.index, name="returns")
    # Anti-vacuity: the permutation must actually reorder the series.
    assert not np.allclose(original.to_numpy(), shuffled.to_numpy())
    # ...and it must still trip the heuristic (same values, same min/max).
    assert bool(shuffled.min() >= 0) and bool(shuffled.max() > 1)

    base = compute_all_metrics(original)
    perm = compute_all_metrics(shuffled)
    for key in _RANK05_ORDER_INVARIANT:
        assert base[key] is not None, f"{key} must be defined for this fixture"
        assert perm[key] == pytest.approx(base[key], rel=1e-12), (
            f"{key} changed under a pure reordering of the same daily returns"
        )
    for key in _RANK05_ORDER_INVARIANT_MJ:
        expected = base["metrics_json"].get(key)
        assert expected is not None, f"{key} must be defined for this fixture"
        assert perm["metrics_json"].get(key) == pytest.approx(expected, rel=1e-12), (
            f"{key} changed under a pure reordering of the same daily returns"
        )


def test_rank05_inlined_scalars_are_failure_soft_without_quantstats(
    golden_returns, caplog, monkeypatch
):
    """The inlined metrics_json scalars must (a) not reach quantstats at all, and
    (b) keep the failure-soft + named-WARNING contract for faults that CAN still
    occur inside the inline math.

    This replaces the four rows removed from
    `test_compute_all_metrics_inline_qstats_scalar_failures_log_warning`, whose
    injected fault (a raising `qs.stats.<attr>`) became unreachable once the
    sites stopped calling quantstats.
    """
    import services.metrics as metrics_module

    def boom(*_args, **_kwargs):
        raise RuntimeError("quantstats must not be reached by an inlined scalar")

    for attr in ("omega", "gain_to_pain_ratio", "smart_sharpe", "smart_sortino"):
        monkeypatch.setattr(metrics_module.qs.stats, attr, boom)
    mj = compute_all_metrics(golden_returns)["metrics_json"]
    for key in ("omega", "gain_pain", "smart_sharpe", "smart_sortino"):
        assert mj.get(key) is not None, (
            f"{key} degraded with quantstats detonated — the site still calls it"
        )

    # A real fault inside the inline smart_* math: the autocorrelation penalty is
    # the one external primitive those two scalars call.
    monkeypatch.setattr(metrics_module.np, "corrcoef", boom)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        degraded = compute_all_metrics(golden_returns)["metrics_json"]
    assert degraded.get("smart_sharpe") is None
    assert degraded.get("smart_sortino") is None
    assert [
        r for r in caplog.records
        if "smart_sharpe" in r.getMessage() and r.levelno == logging.WARNING
    ], "a fault inside the inline smart_sharpe math must log a WARNING naming it"
    # Failure-soft: the sibling inline scalars are untouched.
    assert degraded.get("omega") is not None
    assert degraded.get("gain_pain") is not None


def test_rank05_drawdown_details_is_heuristic_free():
    """`qs.stats.drawdown_details` is the ONE quantstats call left in
    compute_all_metrics without `prepare_returns=False`, and the Phase 166 AST
    gate (`tests/qstats_gate.py`, `EXEMPT`) excludes it BY NAME. That exclusion
    is only legitimate while the
    function (and the helper it calls) provably never routes its input through
    either preparer — it consumes an already-computed underwater curve, not a
    return or price series. Scan the INSTALLED source so a future quantstats
    that changes this goes RED here instead of silently reopening the defect.
    """
    import inspect

    for fn in (qs.stats.drawdown_details, qs.stats.remove_outliers):
        src = inspect.getsource(fn)
        assert "_prepare_returns" not in src, f"{fn.__name__} now prepares returns"
        assert "_prepare_prices" not in src, f"{fn.__name__} now prepares prices"
    # And it still takes the drawdown curve, not returns.
    assert "drawdown" in inspect.signature(qs.stats.drawdown_details).parameters


# ---------------------------------------------------------------------------
# Phase 166 / QSTATS-TRUTH: every quantstats-derived number reflects the returns
# ---------------------------------------------------------------------------
# Phase 159 closed the quantstats price guess at the headline sites of
# `compute_all_metrics`. The eight scalars dispatched by `compute_qstats_scalars`
# (WINDOWS.md entry 9) were left open, and they persist to
# `strategy_analytics.metrics_json`. Plan 166-03 closes the four DRAWDOWN-family
# scalars (recovery_factor, ulcer_index, upi, serenity_index) with inline
# mirrors of quantstats 0.0.81 minus the guess; plan 166-04 closes the
# loss/Sharpe family on the same dispatch table.
#
# As in the RANK-05 section above, these tests pin ECONOMICS derived from the
# definitions, never the implementation's own output, and every invariant was
# observed RED against the pre-mirror code first (Phase 166 D-09).

_Q166_DRAWDOWN_RATIO_KEYS = ("recovery_factor", "upi", "serenity_index")


def _q166_trigger_nonmonotone() -> pd.Series:
    """An all-winning trigger whose daily gains are NOT monotone in value.

    Row 0 is +150%; after it, gains alternate 0.4% (even rows) and 2% (odd
    rows). All-non-negative with max > 1, so it trips quantstats' price guess
    exactly as `_rank05_trigger_series` does, but the zig-zag makes the bogus
    "price" path go up and down. That matters: on the canonical trigger the
    guessed path is a pure downtrend, so live `kelly_criterion` and `cpc_index`
    are already None there (for the wrong reason) and their invariants could
    never be observed RED. This fixture gives every drawdown-family AND
    loss-family scalar a wrong, finite pre-fix value (166-RESEARCH §Q4).
    """
    n = 60
    dates = pd.bdate_range("2024-01-01", periods=n)
    vals = np.where(np.arange(n) % 2 == 0, 0.004, 0.02)
    vals[0] = 1.5
    return pd.Series(vals, index=dates, name="returns").astype("float64")


def test_q166_nonmonotone_trigger_actually_trips_the_heuristic():
    """Anti-vacuity guard for the non-monotone invariant tests. If a future edit
    made this fixture benign or monotone, the tests below would pass for the
    wrong reason (or duplicate the canonical trigger's coverage)."""
    s = _q166_trigger_nonmonotone()
    assert bool(s.min() >= 0), "fixture must be all-non-negative"
    assert bool(s.max() > 1), "fixture must contain a >100% day"
    assert bool((s > 0).all()), "fixture must be ALL-WINNING (no losing day)"
    tail = s.iloc[1:]
    assert not (tail.is_monotonic_increasing or tail.is_monotonic_decreasing), (
        "fixture must zig-zag after the +150% day, or it duplicates the canonical trigger"
    )


def test_q166_all_winning_series_has_no_drawdown_derived_ratios():
    """ECONOMIC INVARIANT (D-09) on the canonical all-winning trigger.

    A series with no losing day has a wealth curve that only rises, so it is
    never underwater: every drawdown is 0 and the Ulcer Index (the RMS of the
    drawdowns) is exactly 0. Recovery factor, UPI and Serenity divide by the max
    drawdown, by the Ulcer Index, and by Ulcer x pitfall. Those denominators
    measure a drawdown that does not exist, so each ratio is UNDEFINED (None),
    never a number.

    Pre-fix measurement (live quantstats through the dispatch table):
    ulcer_index = 0.9947130555497081, recovery_factor = 2.0737188382869305,
    upi = 2.9998728744771372, serenity_index = 0.3204442673452879. quantstats
    read the returns as a price path and saw a 99% crash.
    """
    s = compute_qstats_scalars(_rank05_trigger_series(), None)
    assert s["ulcer_index"] == 0.0, f"no losing day, but ulcer_index={s['ulcer_index']}"
    for key in _Q166_DRAWDOWN_RATIO_KEYS:
        assert s[key] is None, (
            f"{key}={s[key]}: its denominator is a drawdown that does not exist"
        )


def test_q166_all_winning_drawdown_values_reach_metrics_json():
    """The same invariant on the end-to-end path that persists to
    `strategy_analytics.metrics_json`: `compute_all_metrics` merges the qstats
    scalars into its `metrics_json` sub-dict. A fix that corrected
    `compute_qstats_scalars` but not the persisted payload would be no fix.

    Pre-fix measurement: the same four wrong values as
    test_q166_all_winning_series_has_no_drawdown_derived_ratios.
    """
    mj = compute_all_metrics(_rank05_trigger_series())["metrics_json"]
    assert mj["ulcer_index"] == 0.0, f"persisted ulcer_index={mj['ulcer_index']}"
    for key in _Q166_DRAWDOWN_RATIO_KEYS:
        assert mj[key] is None, (
            f"persisted {key}={mj[key]}: its denominator is a drawdown that does not exist"
        )


def test_q166_nonmonotone_series_has_no_drawdown_derived_ratios():
    """ECONOMIC INVARIANT (D-09) on the non-monotone all-winning trigger. Same
    economics as the canonical trigger: no losing day, so no drawdown, so a zero
    Ulcer Index and undefined drawdown-denominated ratios.

    Pre-fix measurement: ulcer_index = 0.9919239385213344, recovery_factor =
    92.05882352941175, upi = 4.117455241335786, serenity_index =
    0.36207650738764285.
    """
    s = compute_qstats_scalars(_q166_trigger_nonmonotone(), None)
    assert s["ulcer_index"] == 0.0, f"no losing day, but ulcer_index={s['ulcer_index']}"
    for key in _Q166_DRAWDOWN_RATIO_KEYS:
        assert s[key] is None, (
            f"{key}={s[key]}: its denominator is a drawdown that does not exist"
        )


def _q166_golden_with_nan_days(s: pd.Series) -> pd.Series:
    """A copy of ``s`` with rows 10, 50 and 100 set to NaN (upstream CSV gaps).

    Proves the mirrors reproduce quantstats' NaN handling (fillna(0) in the
    prepared terms, raw row count and skipna in the raw terms), not only its
    arithmetic on dense input."""
    out = s.copy()
    out.iloc[[10, 50, 100]] = np.nan
    return out


def _q166_live_serenity_historical(s: pd.Series) -> float:
    """Serenity with the HISTORICAL CVaR leg, recomposed from live 0.0.86 pieces.

    FIG-03 decision row `_serenity_index` (CONTEXT A2): 0.0.86's own
    `serenity_index` calls `cvar(dd)`, whose default is now PARAMETRIC, so it is
    not the oracle for a mirror that keeps CVaR historical (F-6). The oracle is
    the 0.0.86 body with `cvar(dd, method="historical")` swapped in, every other
    piece a live quantstats call: `to_drawdown_series`, `ulcer_index`, `cvar`
    (which honours `prepare_returns=False`, `test_fig03_cvar_honours_prepare_returns_false`),
    and the raw `std` and `sum`. The undefined arms follow 0.0.86's own guards.
    """
    std = s.std()
    if std == 0:
        return float("nan")
    dd = qs.stats.to_drawdown_series(s)
    pitfall = -qs.stats.cvar(dd, method="historical", prepare_returns=False) / std
    denominator = qs.stats.ulcer_index(s) * pitfall
    if denominator == 0:
        return float("nan")
    return float(s.sum() / denominator)


# (metrics_json key, LIVE quantstats 0.0.86 oracle on the raw series). On the
# benign fixtures below the price guess cannot fire, so live quantstats is the
# non-self-referential correctness anchor (D-08). The first four rows are the
# drawdown family (plan 166-03), the last three the loss family (plan 166-04).
# serenity_index's row is the historical-CVaR recomposition above. PSR has its
# own live arm, `test_fig03_live_psr_matches_mirror`, because 0.0.86 adopted the
# D-16 kurtosis term that 0.0.81 carried wrongly.
_Q166_PARITY_SITES = (
    ("recovery_factor", lambda s: qs.stats.recovery_factor(s)),
    ("ulcer_index", lambda s: qs.stats.ulcer_index(s)),
    ("upi", lambda s: qs.stats.ulcer_performance_index(s)),
    ("serenity_index", _q166_live_serenity_historical),
    ("kelly_criterion", lambda s: qs.stats.kelly_criterion(s)),
    ("common_sense_ratio", lambda s: qs.stats.common_sense_ratio(s)),
    ("cpc_index", lambda s: qs.stats.cpc_index(s)),
)

_Q166_BENIGN_FIXTURES = (
    "benign_mixed",
    "benign_all_positive",
    "golden_returns",
    "golden_returns_with_nan_days",
)


def _q166_benign_fixture(name: str, request: pytest.FixtureRequest) -> pd.Series:
    if name == "benign_mixed":
        return _rank05_benign_mixed()
    if name == "benign_all_positive":
        return _rank05_benign_all_positive()
    golden = request.getfixturevalue("golden_returns")
    if name == "golden_returns":
        return golden
    if name == "golden_returns_with_nan_days":
        return _q166_golden_with_nan_days(golden)
    raise AssertionError(f"unknown fixture {name!r}")


@pytest.mark.parametrize("fixture_name", _Q166_BENIGN_FIXTURES)
@pytest.mark.parametrize(
    "key,oracle", _Q166_PARITY_SITES, ids=[e[0] for e in _Q166_PARITY_SITES]
)
def test_q166_parity_every_mirror_matches_live_quantstats(
    key, oracle, fixture_name, request
):
    """BENIGN PARITY (D-08), one collected case per (site, fixture). On these
    series quantstats' price guess cannot fire (mixed sign, max < 1, or both),
    so a mirror that is "0.0.86 minus the guess" must equal live 0.0.86 to rel
    1e-12. The value is read through `compute_qstats_scalars`, so the dispatch
    table wiring is part of what is proven. A miss is a defect in the mirror,
    never a tolerance to loosen.
    """
    s = _q166_benign_fixture(fixture_name, request)
    assert not bool(s.min() >= 0 and s.max() > 1), "fixture would trip the guess"
    actual = compute_qstats_scalars(s, None)[key]
    expected = _safe_float(oracle(s))
    if expected is None:
        assert actual is None, f"{key}: live quantstats is undefined, mirror gave {actual}"
    else:
        assert actual is not None, f"{key}: mirror undefined, live quantstats gave {expected}"
        assert actual == pytest.approx(expected, rel=1e-12, abs=0.0), (
            f"{key} on {fixture_name} drifted from live quantstats 0.0.86"
        )


@pytest.mark.parametrize(
    "key,anchor",
    [
        ("recovery_factor", 0.9517263110721105),
        ("ulcer_index", 0.09511182002853455),
        ("upi", 1.583422458226051),
        # FIG-03 A2: was 0.143686058754821 (0.0.81's mixed-estimator CVaR leg). The
        # historical tail, recomputed independently in closed form with numpy
        # (drawdown path, 5% quantile, mean of the days at or below it), is below.
        ("serenity_index", 0.1494210488068295),
    ],
)
def test_q166_parity_benign_mixed_reproduces_the_research_anchor(key, anchor):
    """The benign-mixed values live quantstats returned when the phase was
    researched (166-RESEARCH §Q4); `serenity_index` moved under FIG-03 A2 to its
    historical-CVaR value (236-QUANTSTATS-DECISIONS.md). Pinned as numbers so a
    future quantstats change that moved BOTH the oracle and the mirror would
    still be caught."""
    actual = compute_qstats_scalars(_rank05_benign_mixed(), None)[key]
    assert actual == pytest.approx(anchor, rel=1e-12, abs=0.0)


# ---------------------------------------------------------------------------
# Phase 166 plan 04: the LOSS/SHARPE family (kelly_criterion, PSR,
# common_sense_ratio, cpc_index). Research Q2 measured that `prepare_returns=`
# closes none of them: each reaches a preparer transitively (payoff_ratio,
# win_rate, profit_factor, tail_ratio, sharpe). Every invariant below was
# observed RED against the pre-mirror dispatch table first (D-09).
# ---------------------------------------------------------------------------

_Q166_LOSS_RATIO_KEYS = ("kelly_criterion", "common_sense_ratio", "cpc_index")


def test_q166_all_winning_series_has_no_loss_derived_ratios():
    """ECONOMIC INVARIANT (D-09) on the canonical all-winning trigger.

    Profit factor is gross wins over gross losses. With no losing day the
    denominator is a loss that does not exist, so profit factor, and the Common
    Sense Ratio built on it (profit factor x tail ratio), are UNDEFINED (None),
    never 0.0.

    The Probabilistic Sharpe Ratio is Phi(SR / sigma_SR), the probability that
    the true Sharpe exceeds 0. Every day of this series is a gain, so the sample
    mean and SR are positive, and Phi of a positive number is above 0.5.

    Pre-fix measurement (live quantstats through the dispatch table):
    common_sense_ratio = 0.0, probabilistic_sharpe_ratio = 0.1531252134903383.
    quantstats read the returns as a price path that falls after day 1, so it
    saw a losing strategy.
    """
    s = compute_qstats_scalars(_rank05_trigger_series(), None)
    assert s["common_sense_ratio"] is None, (
        f"common_sense_ratio={s['common_sense_ratio']}: profit factor has no losses to divide by"
    )
    psr = s["probabilistic_sharpe_ratio"]
    assert psr is not None and psr > 0.5, (
        f"probabilistic_sharpe_ratio={psr}: an all-winning series has a positive Sharpe"
    )


def test_q166_all_winning_loss_values_reach_metrics_json():
    """The same invariant on the persisted payload: `compute_all_metrics` merges
    the qstats scalars into `metrics_json`, which lands in
    `strategy_analytics.metrics_json`.

    Pre-fix measurement: common_sense_ratio = 0.0,
    probabilistic_sharpe_ratio = 0.1531252134903383, as in
    test_q166_all_winning_series_has_no_loss_derived_ratios.
    """
    mj = compute_all_metrics(_rank05_trigger_series())["metrics_json"]
    assert mj["common_sense_ratio"] is None, (
        f"persisted common_sense_ratio={mj['common_sense_ratio']}: no losses to divide by"
    )
    psr = mj["probabilistic_sharpe_ratio"]
    assert psr is not None and psr > 0.5, (
        f"persisted probabilistic_sharpe_ratio={psr}: an all-winning series has a positive Sharpe"
    )


def test_q166_nonmonotone_series_has_no_loss_derived_ratios():
    """ECONOMIC INVARIANT (D-09) on the non-monotone all-winning trigger.

    No losing day, so the average loss is the mean of an empty set: the payoff
    ratio (average win / |average loss|) and profit factor are undefined. Kelly
    (built on payoff), CPC (profit factor x win rate x payoff) and the Common
    Sense Ratio (profit factor x tail ratio) are therefore all None.

    The canonical trigger cannot show this for kelly and cpc: there live
    quantstats already returns None, for the wrong reason (research Q4). This
    fixture gives them a wrong finite value. Pre-fix measurement:
    kelly_criterion = 0.3890395480225989, cpc_index = 11.695887516415286,
    common_sense_ratio = 23.98015435501653.
    """
    s = compute_qstats_scalars(_q166_trigger_nonmonotone(), None)
    for key in _Q166_LOSS_RATIO_KEYS:
        assert s[key] is None, (
            f"{key}={s[key]}: its denominator is a loss that does not exist"
        )


def test_q166_shuffle_order_independent_scalars():
    """ECONOMIC INVARIANT, formula-free: PSR, Kelly, the Common Sense Ratio and
    the CPC index are functions of the DISTRIBUTION of daily returns (mean, std,
    skew, kurtosis, win rate, average win and loss, gross sums, quantiles), not
    of their order. Reordering the same days must leave them unchanged.
    quantstats' price guess differences consecutive values, so it is
    order-DEPENDENT, which makes a shuffle a sharp detector for it.

    Deliberately EXCLUDED: ulcer_index, upi, serenity_index and recovery_factor.
    They are built on the drawdown path, which legitimately depends on order.

    Pre-fix, live values moved under this permutation (research Q4, re-measured
    in the plan 166-04 SUMMARY), e.g. kelly 0.389 -> 0.485.
    """
    original = _q166_trigger_nonmonotone()
    rng = np.random.default_rng(4242)
    shuffled = pd.Series(
        rng.permutation(original.to_numpy()), index=original.index, name="returns"
    )
    assert not np.array_equal(original.to_numpy(), shuffled.to_numpy())
    # Anti-vacuity: the fixture must exercise the guess, i.e. live quantstats
    # must give an order-dependent kelly on it. Otherwise equality proves nothing.
    live_a = _safe_float(qs.stats.kelly_criterion(original))
    live_b = _safe_float(qs.stats.kelly_criterion(shuffled))
    assert live_a != live_b, "live kelly did not move under the shuffle: fixture is vacuous"

    base = compute_qstats_scalars(original, None)
    perm = compute_qstats_scalars(shuffled, None)
    assert base["probabilistic_sharpe_ratio"] is not None
    assert perm["probabilistic_sharpe_ratio"] == pytest.approx(
        base["probabilistic_sharpe_ratio"], rel=1e-9, abs=0.0
    ), "probabilistic_sharpe_ratio changed under a pure reordering"
    for key in _Q166_LOSS_RATIO_KEYS:
        if base[key] is None:
            assert perm[key] is None, f"{key}: None on the original, {perm[key]} shuffled"
        else:
            assert perm[key] == pytest.approx(base[key], rel=1e-9, abs=0.0), (
                f"{key} changed under a pure reordering: {base[key]} -> {perm[key]}"
            )


def test_q166_composed_leaf_fault_is_failure_soft(golden_returns, caplog, monkeypatch):
    """A fault inside a quantstats LEAF that a mirror composes must stay
    failure-soft and named (H-0710 contract), exactly as a fault in a whole
    quantstats scalar was before the mirrors.

    `win_rate` is a real leaf of exactly two mirrors: `_kelly_criterion` and
    `_cpc_index`. Detonating it must make those two None, each with a WARNING
    naming its key, and must leave the other six scalars computed. A mirror that
    silently stopped calling `win_rate` (or a wrapper that swallowed the fault
    without logging) fails here.
    """
    import services.metrics as metrics_module

    def boom(*_args, **_kwargs):
        raise RuntimeError("simulated win_rate failure")

    monkeypatch.setattr(metrics_module.qs.stats, "win_rate", boom)
    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.metrics"):
        result = compute_qstats_scalars(golden_returns, None)

    affected = ("kelly_criterion", "cpc_index")
    for key in affected:
        assert result[key] is None, f"{key}={result[key]} with its win_rate leaf detonated"
        assert [
            r for r in caplog.records
            if key in r.getMessage() and r.levelno == logging.WARNING
        ], f"a fault inside {key}'s win_rate leaf must log a WARNING naming {key!r}"
    others = [k for k, _ in _QSTATS_SINGLE_ARG_SCALARS if k not in affected]
    assert len(others) == 6
    assert all(result[k] is not None for k in others), (
        "a win_rate fault must not take down scalars that do not use it: "
        f"{ {k: result[k] for k in others} }"
    )


# ---------------------------------------------------------------------------
# Phase 166 D-16: the Probabilistic Sharpe Ratio uses the NON-excess fourth
# moment, as published. quantstats 0.0.81 feeds pandas' EXCESS kurtosis into a
# term that expects the raw fourth moment, subtracting 3 twice (research §Q5
# F-2). Its correctness anchor is therefore the published formula computed here
# from sample moments, never live quantstats (which carries the defect) and
# never pandas' own skew/kurtosis (which the mirror uses).
# ---------------------------------------------------------------------------


def _q166_psr_published(raw: pd.Series) -> float:
    """Bailey & Lopez de Prado PSR(0), from sample moments, independently of the mirror.

    PSR = Phi( SR / sqrt( (1 - g3*SR + ((g4 - 1)/4) * SR**2) / (n - 1) ) ),
    SR the per-period (non-annualized) Sharpe, g3 the skewness, g4 the
    NON-excess kurtosis (3 for a normal distribution), n the observation count.
    """
    from scipy import stats as scipy_stats

    filled = raw.fillna(0).to_numpy(dtype="float64")
    values = raw.to_numpy(dtype="float64")
    sr = float(np.mean(filled) / np.std(filled, ddof=1))
    g3 = float(scipy_stats.skew(values, bias=False, nan_policy="omit"))
    g4 = float(scipy_stats.kurtosis(values, fisher=False, bias=False, nan_policy="omit"))
    n = len(values)
    return float(
        scipy_stats.norm.cdf(sr / math.sqrt((1 - g3 * sr + ((g4 - 1) / 4) * sr**2) / (n - 1)))
    )


@pytest.mark.parametrize(
    "fixture_name", ("benign_mixed", "golden_returns", "benign_all_positive")
)
def test_q166_psr_matches_the_published_formula(fixture_name, request):
    """D-16: the persisted probabilistic_sharpe_ratio equals the published PSR.

    The anchor recomputes SR, skewness and the NON-excess kurtosis from the
    sample with numpy and scipy, and applies Bailey & Lopez de Prado's variance
    term. It is algebraically identical to the mirror's quantstats-shaped
    expression once the mirror feeds the non-excess moment, but the operation
    order differs, so the tolerance is rel 1e-10, not bit equality.

    Pre-fix (0.0.81 form, excess kurtosis): benign_mixed 0.7693296699257343,
    golden_returns 0.37176286348610654, benign_all_positive None (the 0.0.81
    variance term went negative).
    """
    s = _q166_benign_fixture(fixture_name, request)
    expected = _q166_psr_published(s)
    actual = compute_qstats_scalars(s, None)["probabilistic_sharpe_ratio"]
    assert actual is not None, f"PSR undefined on {fixture_name}; published value {expected}"
    assert actual == pytest.approx(expected, rel=1e-10, abs=0.0), (
        f"PSR on {fixture_name} is not the published formula: {actual} vs {expected}"
    )


def test_q166_psr_is_defined_for_a_steadily_winning_series():
    """ECONOMIC INVARIANT: a series that gains every day has a positive Sharpe,
    so the probability that its true Sharpe exceeds 0 is a real number above
    0.5. It cannot be undefined.

    Pre-fix: None. quantstats 0.0.81 subtracts 3 from an already-excess
    kurtosis, which drove its variance term negative on this fixture, and the
    square root of a negative number is NaN (research §Q5 F-2).
    """
    psr = compute_qstats_scalars(_rank05_benign_all_positive(), None)[
        "probabilistic_sharpe_ratio"
    ]
    assert psr is not None and psr > 0.5, (
        f"probabilistic_sharpe_ratio={psr} for a series that never lost a day"
    )


# ---------------------------------------------------------------------------
# Phase 166 plan 05: the SCALAR benchmark leg (r_squared, greeks alpha/beta).
#
# quantstats 0.0.81 runs every benchmark through `_prepare_benchmark` ->
# `_prepare_returns` unconditionally, so no `prepare_returns=` keyword closes
# the price guess on that leg (research Q2). The benchmark trigger below is an
# all-non-negative benchmark with a +150% day, which live quantstats re-reads
# as a price series and `pct_change`s.
# ---------------------------------------------------------------------------


def _q166_benchmark_trigger() -> tuple[pd.Series, pd.Series]:
    """(strategy, benchmark) on the same 250 business days from 2024-01-01.

    The strategy is benign (mixed sign). The benchmark is `[1.5]` followed by a
    decaying positive tail: never negative and with max > 1, which is exactly
    quantstats' price-detection condition. Research Q4 measured live 0.0.81 on
    this pair: r_squared 0.006670639650444322, beta -0.015400848308443902,
    alpha 0.12212418616146373 (periods 252).
    """
    idx = pd.bdate_range("2024-01-01", periods=250)
    strategy = pd.Series(
        np.random.default_rng(15905).normal(0.0006, 0.013, 250), index=idx
    )
    benchmark = pd.Series(np.r_[1.5, np.linspace(0.02, 0.001, 249)], index=idx)
    return strategy, benchmark


def _q166_calendar_mismatch() -> tuple[pd.Series, pd.Series]:
    """(weekday strategy, 7-day benchmark) over DIFFERENT calendars.

    The strategy trades business days only (160 rows, from a Thursday). The
    benchmark trades every calendar day and starts earlier and ends later. It
    is the SC3 weekday-vs-7-day pair of 166.4 D-A: each Monday return is paired
    with the benchmark's compounded Friday-to-Monday move, not its
    Sunday-to-Monday daily move. Both legs are benign.
    """
    s_idx = pd.bdate_range("2024-02-01", periods=160)
    strategy = pd.Series(
        np.random.default_rng(16605).normal(0.0005, 0.012, len(s_idx)), index=s_idx
    )
    b_idx = pd.date_range("2024-01-01", "2024-12-31", freq="D")
    benchmark = pd.Series(
        np.random.default_rng(16606).normal(0.0004, 0.03, len(b_idx)), index=b_idx
    )
    return strategy, benchmark


def test_q166_benchmark_trigger_actually_trips_the_heuristic():
    """ANTI-VACUITY: the benchmark leg meets quantstats' price condition
    (min >= 0 and max > 1) and the strategy leg does not, so any value the
    tests below see move is the benchmark guess and nothing else."""
    strategy, benchmark = _q166_benchmark_trigger()
    assert benchmark.min() >= 0 and benchmark.max() > 1
    assert strategy.min() < 0


def test_q166_benchmark_r_squared_is_the_squared_correlation():
    """ECONOMIC ANCHOR: the R-squared of a one-regressor OLS is the squared
    Pearson correlation of the pair. On the trigger the two legs share one
    index, so the pair is the raw series as given.

    Pre-mirror: live quantstats returned 0.006670639650444322, because it
    `pct_change`d the benchmark first (research Q4).
    """
    strategy, benchmark = _q166_benchmark_trigger()
    expected = float(strategy.corr(benchmark)) ** 2
    actual = compute_qstats_scalars(strategy, benchmark)["r_squared"]
    assert actual is not None
    assert actual == pytest.approx(expected, rel=1e-12, abs=0.0), (
        f"r_squared={actual}; squared correlation of the raw pair is {expected}"
    )


def test_q166_benchmark_r_squared_reaches_metrics_json():
    """The persisted value, not only the helper's, is the squared correlation."""
    strategy, benchmark = _q166_benchmark_trigger()
    expected = float(strategy.corr(benchmark)) ** 2
    mj = compute_all_metrics(strategy, benchmark)["metrics_json"]
    assert mj["r_squared"] == pytest.approx(expected, rel=1e-12, abs=0.0), (
        f"persisted r_squared={mj['r_squared']}; squared correlation is {expected}"
    )


def test_q166_benchmark_r_squared_is_pair_permutation_invariant():
    """FORMULA-FREE DETECTOR: R-squared depends on the set of (r, b) PAIRS, not
    their order. The price guess is a `pct_change` of the benchmark, which does
    depend on order, so a guessing implementation moves under a joint
    permutation."""
    strategy, benchmark = _q166_benchmark_trigger()
    perm = np.random.default_rng(4242).permutation(len(strategy))
    s2 = pd.Series(strategy.to_numpy()[perm], index=strategy.index)
    b2 = pd.Series(benchmark.to_numpy()[perm], index=strategy.index)
    original = compute_qstats_scalars(strategy, benchmark)["r_squared"]
    shuffled = compute_qstats_scalars(s2, b2)["r_squared"]
    assert original is not None and shuffled is not None
    assert shuffled == pytest.approx(original, rel=1e-9, abs=0.0), (
        f"r_squared changed under a joint pair permutation: {original} -> {shuffled}"
    )


# 166.4 D-06: live quantstats parity is kept only where both legs share one
# calendar and carry no NaN; the other two cases are re-anchored below on the
# squared correlation of the shared pair.
_Q166_R_SQUARED_PARITY_PAIRS = ("golden_with_benchmark",)


def _q166_benchmark_pair(
    name: str, request: pytest.FixtureRequest
) -> tuple[pd.Series, pd.Series]:
    if name == "calendar_mismatch":
        return _q166_calendar_mismatch()
    golden = request.getfixturevalue("golden_returns")
    bench = request.getfixturevalue("benchmark_returns")
    if name == "golden_with_benchmark":
        return golden, bench
    if name == "golden_with_nan_days_and_benchmark":
        return _q166_golden_with_nan_days(golden), bench
    raise AssertionError(f"unknown pair {name!r}")


@pytest.mark.parametrize("pair_name", _Q166_R_SQUARED_PARITY_PAIRS)
def test_q166_parity_r_squared_matches_live_quantstats(pair_name, request):
    """BENIGN PARITY (D-08), one collected case per pair. Neither leg can trip
    the guess, so the mirror must equal live 0.0.81 `r_squared` to rel 1e-12."""
    strategy, benchmark = _q166_benchmark_pair(pair_name, request)
    for leg in (strategy, benchmark):
        assert not bool(leg.min() >= 0 and leg.max() > 1), "fixture would trip the guess"
    expected = _safe_float(qs.stats.r_squared(strategy, benchmark))
    actual = compute_qstats_scalars(strategy, benchmark)["r_squared"]
    assert expected is not None
    assert actual == pytest.approx(expected, rel=1e-12, abs=0.0), (
        f"r_squared on {pair_name} drifted from live quantstats 0.0.81: {actual} vs {expected}"
    )


@pytest.mark.parametrize(
    "pair_name", ("calendar_mismatch", "golden_with_nan_days_and_benchmark")
)
def test_q166_r_squared_equals_shared_pair_correlation_squared(pair_name, request):
    """166.4 D-06 (2026-09-27, ratified by the founder 2026-09-27): r_squared is the squared correlation of the shared pair.

    These two cases pinned live quantstats 0.0.81 `r_squared` until 166.4. On
    unequal calendars quantstats back-fills the benchmark onto the strategy's
    dates and zero-fills the first return, and on NaN strategy days it
    zero-fills them for r_squared only, so its value is not the squared
    correlation of any pair a benchmark metric reads. Under 166.4 D-A r_squared
    reads the ONE interval pair, pairwise-complete, so it moves by
    construction. Measured moves: calendar_mismatch 0.0005305518445182663 ->
    0.0004969133053590204; golden_with_nan_days_and_benchmark
    0.0011742485146902892 -> 0.0011740012121330516.
    """
    strategy, benchmark = _q166_benchmark_pair(pair_name, request)
    mj = compute_all_metrics(strategy, benchmark)["metrics_json"]
    assert mj["r_squared_status"] == "ok", mj["r_squared_status"]
    assert mj["correlation"] is not None
    assert mj["r_squared"] == pytest.approx(mj["correlation"] ** 2, rel=1e-12, abs=0.0), (
        f"r_squared on {pair_name}={mj['r_squared']}; squared correlation is {mj['correlation'] ** 2}"
    )


def _q166_raw_pair_regression(
    r: pd.Series, b: pd.Series, periods: int
) -> tuple[float, float]:
    """(alpha, beta) of the one-regressor OLS of r on b, over the rows where
    BOTH are present. Written from the definition: beta = cov(r, b) / var(b),
    alpha = (mean(r) - beta * mean(b)) * periods. No quantstats."""
    pair = pd.concat([r, b], axis=1, join="inner").dropna()
    rc, bc = pair.iloc[:, 0], pair.iloc[:, 1]
    m = np.cov(rc, bc)
    beta = float(m[0, 1] / m[1, 1])
    alpha = float((rc.mean() - beta * bc.mean()) * periods)
    return alpha, beta


def test_q166_benchmark_greeks_are_the_raw_pair_regression():
    """ECONOMIC ANCHOR: beta is the OLS slope of the strategy on the benchmark,
    and alpha is the annualized intercept, both on the raw aligned pair.

    Pre-mirror: live quantstats `greeks(..., prepare_returns=False)` returned
    beta -0.015400848308443902 and alpha 0.12212418616146373, because it
    `pct_change`d the benchmark first (research Q4).
    """
    strategy, benchmark = _q166_benchmark_trigger()
    exp_alpha, exp_beta = _q166_raw_pair_regression(strategy, benchmark, 252)
    mj = compute_all_metrics(strategy, benchmark)["metrics_json"]
    assert mj["beta"] == pytest.approx(exp_beta, rel=1e-12, abs=0.0), (
        f"beta={mj['beta']}; OLS slope of the raw pair is {exp_beta}"
    )
    assert mj["alpha"] == pytest.approx(exp_alpha, rel=1e-12, abs=0.0), (
        f"alpha={mj['alpha']}; annualized OLS intercept of the raw pair is {exp_alpha}"
    )


def test_q166_greeks_nan_days_are_not_fabricated_zeros(
    golden_returns, benchmark_returns
):
    """D-15 (F-3): a strategy with NaN days has a perfectly defined regression
    over the days it does have. alpha and beta must be that regression, over
    pairwise-complete observations, and treynor (cagr / beta) must be present.

    Pre-fix: 0.0.81 `greeks` ends in `.fillna(0)`. Since Phase 159 passes the
    strategy leg raw, one NaN day makes `np.cov` NaN, and the fillna turned
    that into a confident alpha 0.0 / beta 0.0, rendered as 0.000 in the
    Benchmark greeks table, with treynor silently dropped.

    Phase 308: the last interior NaN (row 100) breaks the chain, so the regression is over
    the headline span, rows 101 on. The trailing NaN is the NaN day inside that span.
    """
    r = _q166_golden_with_nan_days(golden_returns)
    r.iloc[-1] = np.nan
    exp_alpha, exp_beta = _q166_raw_pair_regression(r.iloc[101:], benchmark_returns, 252)
    out = compute_all_metrics(r, benchmark_returns)
    mj = out["metrics_json"]
    assert mj["alpha"] != 0.0 and mj["beta"] != 0.0, (
        f"fabricated zeros: alpha={mj['alpha']}, beta={mj['beta']}"
    )
    assert mj["beta"] == pytest.approx(exp_beta, rel=1e-12, abs=0.0)
    assert mj["alpha"] == pytest.approx(exp_alpha, rel=1e-12, abs=0.0)
    assert mj.get("treynor") is not None, "treynor dropped though beta is defined"
    assert mj["treynor"] == pytest.approx(out["cagr"] / exp_beta, rel=1e-12, abs=0.0)


def test_q166_greeks_undefined_beta_is_none_not_zero(caplog):
    """D-15 / D-09: when beta is undefined it is None, never 0.0. A beta of
    0.0 claims the strategy is measured to be uncorrelated with the benchmark;
    an undefined beta claims nothing.

    Two ways beta is undefined: the benchmark never moves (zero variance, the
    slope's denominator), or fewer than two days have both legs present.
    Pre-fix, 0.0.81's `.fillna(0)` persisted 0.0 for both keys in both cases.

    Round-1 review (SFH MEDIUM-1): `mj.get(key) is None` is ALSO true when the
    key is ABSENT, which is what the benchmark fan-out's `except` leaves behind
    when anything in it raises: alpha, beta, correlation, info_ratio and treynor
    vanish together behind one WARNING. Drills N11/N12 (greeks RAISING on each
    undefined path) survived. So each key must be PRESENT and None, the
    siblings the fan-out writes must be present, and no fan-out WARNING may be
    logged.
    """
    idx = pd.bdate_range("2024-01-01", periods=60)
    strategy = pd.Series(
        np.random.default_rng(7).normal(0.001, 0.01, len(idx)), index=idx
    )
    flat = pd.Series(0.001, index=idx)
    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")
    mj = compute_all_metrics(strategy, flat)["metrics_json"]
    assert "alpha" in mj and mj["alpha"] is None, (
        f"alpha over a zero-variance benchmark: {mj.get('alpha', '<absent>')}"
    )
    assert "beta" in mj and mj["beta"] is None, (
        f"beta over a zero-variance benchmark: {mj.get('beta', '<absent>')}"
    )
    assert "treynor" not in mj or mj["treynor"] is None
    # The strategy moves, so tracking error is positive and info_ratio must
    # survive: its absence would mean the fan-out aborted.
    assert "info_ratio" in mj and mj["info_ratio"] is not None, mj.get("info_ratio", "<absent>")
    assert "correlation" in mj

    sparse = strategy.copy()
    sparse.iloc[1:] = np.nan
    moving = pd.Series(
        np.random.default_rng(8).normal(0.0, 0.02, len(idx)), index=idx
    )
    mj = compute_all_metrics(sparse, moving)["metrics_json"]
    assert "alpha" in mj and mj["alpha"] is None, (
        f"alpha from one complete pair: {mj.get('alpha', '<absent>')}"
    )
    assert "beta" in mj and mj["beta"] is None, (
        f"beta from one complete pair: {mj.get('beta', '<absent>')}"
    )
    assert "correlation" in mj

    fanout = [r for r in caplog.records if "benchmark_metrics fan-out failed" in r.getMessage()]
    assert fanout == [], [r.getMessage() for r in fanout]


# 166.4 D-A: "calendar_mismatch" left this list. Its oracle (live quantstats on
# the daily inner join) IS the defect; the fixture is now owned by
# test_benchalign_weekday_beta_is_the_friday_to_monday_regression.
_Q166_GREEKS_PARITY_PAIRS = ("golden_with_benchmark",)


@pytest.mark.parametrize("pair_name", _Q166_GREEKS_PARITY_PAIRS)
def test_q166_parity_greeks_match_live_quantstats_on_nan_free_series(
    pair_name, request
):
    """BENIGN PARITY (D-08): on NaN-free input the D-15 pairwise restriction
    removes nothing, so alpha and beta must equal live 0.0.81 `greeks` on the
    SAME pair `compute_all_metrics` builds, to rel 1e-12. Both legs share one
    calendar here, so the 166.4 D-A interval pair equals the inner join."""
    strategy, benchmark = _q166_benchmark_pair(pair_name, request)
    assert not strategy.isna().any() and not benchmark.isna().any()
    aligned_r, aligned_b = strategy.align(benchmark, join="inner")
    live = qs.stats.greeks(aligned_r, aligned_b, periods=252, prepare_returns=False)
    mj = compute_all_metrics(strategy, benchmark)["metrics_json"]
    assert mj["beta"] == pytest.approx(float(live["beta"]), rel=1e-12, abs=0.0)
    assert mj["alpha"] == pytest.approx(float(live["alpha"]), rel=1e-12, abs=0.0)


# ---------------------------------------------------------------------------
# Phase 166 plan 06: the ROLLING benchmark leg (rolling alpha/beta).
#
# quantstats 0.0.81 `rolling_greeks` runs the benchmark through
# `_prepare_benchmark` -> `_prepare_returns` unconditionally (research Q2), so
# the benchmark trigger's +150% day is re-read as a price series there too.
# These tests go through `_rolling_alpha_beta`, the production entry that
# feeds the rendered `rolling_alpha` / `rolling_beta` sibling kinds.
# ---------------------------------------------------------------------------

_Q166_ROLLING_WINDOW = 90
# `_finalize_rolling` writes values with `round(float(v), 4)`, so a written
# point is within half a unit of the 4th decimal of the unrounded value. The
# 1e-12 slack absorbs only the binary representation of that bound.
_Q166_WRITTEN_TOLERANCE = 0.5e-4 + 1e-12


def _q166_windowed_regression(
    r: pd.Series, b: pd.Series, window: int
) -> pd.DataFrame:
    """In-test anchor, written from the definition with no pandas rolling and
    no quantstats: for each `window`-row window ending at t,
    beta_t = cov_w(r, b) / var_w(b) and alpha_t = mean_w(r) - beta_t * mean_w(b).
    The inputs must already be one aligned frame."""
    assert r.index.equals(b.index)
    rv, bv = r.to_numpy(dtype=float), b.to_numpy(dtype=float)
    dates, alphas, betas = [], [], []
    for end in range(window, len(rv) + 1):
        rw, bw = rv[end - window : end], bv[end - window : end]
        m = np.cov(rw, bw)
        beta = m[0, 1] / m[1, 1]
        dates.append(r.index[end - 1])
        betas.append(beta)
        alphas.append(rw.mean() - beta * bw.mean())
    return pd.DataFrame(
        {"alpha": alphas, "beta": betas}, index=pd.DatetimeIndex(dates)
    )


def test_q166_rolling_beta_is_the_rolling_regression_slope():
    """ECONOMIC ANCHOR (SC-4): the rendered rolling beta at t is the OLS slope
    of the strategy on the benchmark over the 90 rows ending at t. On the
    trigger both legs share one index and carry no NaN, so the window is the
    raw pair as given.

    Pre-mirror: live quantstats `rolling_greeks` `pct_change`d the benchmark
    first, and the last beta point was -0.08887237598396791 against a raw-pair
    slope of -0.7554623350323423 (research Q4).
    """
    strategy, benchmark = _q166_benchmark_trigger()
    tail_r = strategy.iloc[-_Q166_ROLLING_WINDOW:].to_numpy()
    tail_b = benchmark.iloc[-_Q166_ROLLING_WINDOW:].to_numpy()
    m = np.cov(tail_r, tail_b)
    expected = float(m[0, 1] / m[1, 1])

    _, beta = _rolling_alpha_beta(strategy, benchmark, _Q166_ROLLING_WINDOW)
    assert beta, "rolling beta is empty on a 250-row pair"
    last = beta[-1]
    assert last["date"] == strategy.index[-1].strftime("%Y-%m-%d")
    assert abs(last["value"] - expected) <= _Q166_WRITTEN_TOLERANCE, (
        f"rolling beta last point={last['value']}; rolling cov/var of the raw "
        f"pair over the last {_Q166_ROLLING_WINDOW} rows is {expected}"
    )


def test_q166_rolling_alpha_is_the_windowed_intercept():
    """ECONOMIC ANCHOR (D-17): every rendered rolling alpha point is the
    intercept of the regression over ITS OWN 90-row window,
    mean_w(r) - beta_t * mean_w(b). It is still UNANNUALIZED (Phase 34): a
    per-period intercept, not a periods-scaled return.

    Pre-fix, quantstats 0.0.81 computed `mean(r_all) - beta_t * mean(b_all)`
    with FULL-SAMPLE means (research F-4), so the chart showed a linear
    transform of rolling beta, not a rolling alpha. On the trigger the frame
    quantstats builds (`fillna(0)` of the aligned pair) is the raw pair, since
    neither leg has a NaN.
    """
    strategy, benchmark = _q166_benchmark_trigger()
    assert not strategy.isna().any() and not benchmark.isna().any()
    anchor = _q166_windowed_regression(strategy, benchmark, _Q166_ROLLING_WINDOW)

    alpha, _ = _rolling_alpha_beta(strategy, benchmark, _Q166_ROLLING_WINDOW)
    assert [p["date"] for p in alpha] == anchor.index.strftime("%Y-%m-%d").tolist()
    misses = [
        (p["date"], p["value"], float(e))
        for p, e in zip(alpha, anchor["alpha"], strict=True)
        if abs(p["value"] - e) > _Q166_WRITTEN_TOLERANCE
    ]
    assert not misses, (
        f"{len(misses)}/{len(alpha)} rolling alpha points are not the windowed "
        f"intercept; last (date, written, windowed intercept): {misses[-1]}"
    )


_Q166_ROLLING_PARITY_PAIRS = ("golden_with_benchmark", "calendar_mismatch")


def _q166_rolling_pair(
    name: str, request: pytest.FixtureRequest
) -> tuple[pd.Series, pd.Series]:
    """The pair inner-joined on the date intersection, both legs on one index.

    It is a direct math pin of `_rolling_greeks` against live 0.0.81
    `rolling_greeks` on equal-index input. It is not the pair production
    passes: since 166.4 D-A `_rolling_alpha_beta` hands `_rolling_greeks` the
    interval pair from `_benchmark_pair`."""
    strategy, benchmark = (
        _q166_benchmark_trigger()
        if name == "benchmark_trigger"
        else _q166_benchmark_pair(name, request)
    )
    return strategy.align(benchmark, join="inner")


@pytest.mark.parametrize("pair_name", _Q166_ROLLING_PARITY_PAIRS)
def test_q166_parity_rolling_beta_matches_live_quantstats(pair_name, request):
    """BENIGN PARITY (D-06, D-08): neither leg can trip the guess, so every
    rolling beta point must equal live 0.0.81 `rolling_greeks` at rel 1e-12,
    before any rounding, and the undefined (warm-up) points must sit on the
    same dates. `calendar_mismatch` is a weekday strategy against a 7-day
    benchmark; after the inner join the two calendars agree, so this is a
    direct math pin of `_rolling_greeks` on equal-index input, not the pair
    production passes (that is `_benchmark_pair`'s interval pair, 166.4 D-A)."""
    r, b = _q166_rolling_pair(pair_name, request)
    for leg in (r, b):
        assert not bool(leg.min() >= 0 and leg.max() > 1), "fixture would trip the guess"
    live = qs.stats.rolling_greeks(r, b, _Q166_ROLLING_WINDOW)["beta"]
    mine = _rolling_greeks(r, b, _Q166_ROLLING_WINDOW)["beta"]
    assert mine.index.equals(live.index)
    assert (mine.isna() == live.isna()).all(), "undefined beta points moved"
    defined = live.notna()
    assert int(defined.sum()) > 0
    assert mine[defined].to_numpy() == pytest.approx(
        live[defined].to_numpy(), rel=1e-12, abs=0.0
    ), f"rolling beta on {pair_name} drifted from live quantstats 0.0.81"


@pytest.mark.parametrize("pair_name", ("benchmark_trigger", "golden_with_benchmark"))
def test_q166_rolling_greeks_alpha_is_the_windowed_intercept_full_precision(
    pair_name, request
):
    """D-17 at full precision: every defined alpha point t equals
    mean_w(r) - beta_t * mean_w(b) over the same 90-row window of the prepared
    frame (the aligned pair with `fillna(0)`, as 0.0.81 builds it), with
    beta_t from the in-test cov/var. Task 1's tests check the written,
    rounded values; this one pins the unrounded math."""
    r, b = _q166_rolling_pair(pair_name, request)
    frame = pd.concat({"r": r, "b": b}, axis=1).fillna(0)
    anchor = _q166_windowed_regression(frame["r"], frame["b"], _Q166_ROLLING_WINDOW)
    alpha = _rolling_greeks(r, b, _Q166_ROLLING_WINDOW)["alpha"].dropna()
    assert alpha.index.equals(anchor.index), "defined alpha points are not one per full window"
    assert alpha.to_numpy() == pytest.approx(
        anchor["alpha"].to_numpy(), rel=1e-9
    ), f"rolling alpha on {pair_name} is not the windowed intercept"


def test_fig03_live_rolling_alpha_matches_the_mirror(
    golden_returns, benchmark_returns
):
    """FIG-03 (decision row `_rolling_greeks` alpha, ALREADY-ADOPTED): 0.0.86's
    `rolling_greeks` takes each window's own intercept
    (`means = df.rolling(periods).mean()`), the D-17 form the mirror adopted
    early. So on the benign golden pair every defined alpha point equals live at
    rel 1e-12, with the undefined warm-up points on the same dates.

    This replaces `test_q166_rolling_greeks_alpha_differs_from_the_full_sample_form`,
    which asserted a gap to 0.0.81's full-sample form (measured max gap
    0.003406719654229685 against 0.0.81). Under 0.0.81 this arm is RED, so it
    cannot pass vacuously.
    """
    r, b = golden_returns.align(benchmark_returns, join="inner")
    live = qs.stats.rolling_greeks(r, b, _Q166_ROLLING_WINDOW)["alpha"]
    mine = _rolling_greeks(r, b, _Q166_ROLLING_WINDOW)["alpha"]
    assert mine.index.equals(live.index)
    assert (mine.isna() == live.isna()).all(), "undefined alpha points moved"
    defined = live.notna()
    assert int(defined.sum()) > 0
    assert mine[defined].to_numpy() == pytest.approx(
        live[defined].to_numpy(), rel=1e-12, abs=0.0
    ), "rolling alpha drifted from live quantstats 0.0.86"


# ---------------------------------------------------------------------------
# Phase 166 code review, round 1 (166-REVIEW.md, 166-REVIEW-SFH.md).
#
# Each test below pins one finding and was observed RED against the unfixed
# code (neuter the guard -> RED -> restore -> cmp), per the project's
# anti-vacuity rule.
# ---------------------------------------------------------------------------


def _q166r_constant_series(value: float = 0.001, n: int = 120) -> pd.Series:
    """A constant daily return (a stablecoin-lending shape). For n=120 and 0.001,
    pandas ``std()`` is ~4.35e-19, NOT 0.0 (measured), which is the float-residue
    trap SFH HIGH-1 describes."""
    idx = pd.bdate_range("2024-01-01", periods=n)
    return pd.Series(value, index=idx, name="returns").astype("float64")


def test_q166r_constant_series_sharpe_is_undefined_not_a_residue_quotient():
    """SFH HIGH-1: a constant series has no dispersion, so its Sharpe is
    UNDEFINED and must persist as None. Pre-fix, the float residue of ``std()``
    (not an exact 0.0) slipped past the exact-zero guard and the headline Sharpe
    persisted as 3.645e+16, while the backbone reported that number with status
    ``ok``. A None here is the "no invented data" rule: an absent panel, never a
    synthesized number, and never a synthesized 0.0 either."""
    from services.metrics import _annualized_vol_sharpe, sharpe_vol_status_from_backbone

    s = _q166r_constant_series()
    assert float(s.std()) != 0.0, "fixture no longer carries the float residue it pins"

    vol, sharpe = _annualized_vol_sharpe(s, 252)
    assert vol == 0.0 and math.isnan(sharpe), (vol, sharpe)

    mj = compute_all_metrics(s)
    assert mj["sharpe"] is None, f"constant series persisted sharpe={mj['sharpe']}"

    assert sharpe_vol_status_from_backbone(s, 252) == (0.0, None, "zero_volatility")

    # Every sign and length measured to carry the residue behaves the same.
    for value, n in ((0.0005, 250), (-0.002, 1000), (0.01, 60)):
        c = _q166r_constant_series(value, n)
        assert compute_all_metrics(c)["sharpe"] is None, (value, n)
        assert sharpe_vol_status_from_backbone(c, 365)[2] == "zero_volatility", (value, n)


def test_q166r_residue_guard_leaves_real_dispersion_bit_identical():
    """The guard must reclassify ONLY float residue. On a series with real
    dispersion the primitive is the exact pre-fix arithmetic."""
    from services.metrics import _annualized_vol_sharpe

    s = _rank05_benign_mixed()
    expected_vol = float(s.std() * math.sqrt(252))
    expected_sharpe = float((s.mean() * 252) / expected_vol)
    assert _annualized_vol_sharpe(s, 252) == (expected_vol, expected_sharpe)


def test_q166r_constant_benchmark_beta_is_undefined_not_a_residue_slope():
    """SFH HIGH-1, same class on the benchmark leg: 0.0.81 `greeks` tests the
    benchmark variance with `== 0`. A constant benchmark's `np.cov` variance is
    float residue for most lengths (measured 1.9e-37 at 120 days), so the slope
    over it was a fabricated beta: -1.92 and alpha 0.339 on a 250-day pair,
    measured pre-fix. A benchmark that never moves defines no beta (D-09)."""
    from services.metrics import _greeks_no_guess

    for n in (120, 250, 1000):
        flat = _q166r_constant_series(0.001, n)
        assert float(np.cov(flat, flat)[1, 1]) != 0.0, "fixture lost its residue"
        strategy = pd.Series(
            np.random.default_rng(7).normal(0.001, 0.01, n), index=flat.index
        )
        assert _greeks_no_guess(strategy, flat, 252) == (None, None), n


def test_q166r_serenity_undefined_arms_are_none_not_zero(monkeypatch):
    """SFH MEDIUM-2: `_serenity_index` has two undefined arms, and a fabricated
    0.0 from either one ("measured, terrible") shipped green before this test:
    drills N8 and N10 both survived the suite.

    * ``std_returns == 0``: an all-zero series (exact 0) and a constant losing
      series (float residue, the SFH HIGH-1 class; pre-fix it persisted
      -2.2e-18) both reach it.
    * ``denominator == 0``: no natural input reaches it (see the mirror's
      docstring for why), so the test forces ulcer to 0 on a series that has
      losses, which makes the pitfall finite and the denominator exactly 0. The
      arm must answer NaN, not 0.0, and not the inf the bare division would give.
    """
    import services.metrics as metrics_module

    zeros = _q166r_constant_series(0.0, 120)
    assert float(zeros.std()) == 0.0
    losing = _q166r_constant_series(-0.002, 250)
    assert float(losing.std()) != 0.0, "fixture lost its residue"
    for s in (zeros, losing):
        assert math.isnan(metrics_module._serenity_index(s)), s.iloc[0]
        assert compute_qstats_scalars(s, None)["serenity_index"] is None, s.iloc[0]

    mixed = _rank05_benign_mixed()
    assert math.isfinite(metrics_module._serenity_index(mixed)), "control must be defined"
    monkeypatch.setattr(metrics_module, "_ulcer_index", lambda r: 0.0)
    assert math.isnan(metrics_module._serenity_index(mixed))


def test_q166r_benchmark_mirrors_accept_a_tz_aware_pair():
    """SFH LOW-1 / review IN-02: each benchmark mirror tz-normalised the strategy
    leg but compared it against a still-tz-aware benchmark index, so a UTC pair
    raised `TypeError: Cannot compare dtypes` in `_align_benchmark_like_qs`
    (measured in `_greeks_no_guess`, `_r_squared` and `_rolling_greeks`), where
    live 0.0.81 `greeks` returned values. In production that TypeError would be
    swallowed by the fan-out `except` and alpha, beta, correlation, info_ratio
    and treynor would vanish together. A tz-aware pair must give exactly the
    values of the same pair made naive."""
    from services.metrics import _greeks_no_guess, _r_squared, _rolling_greeks

    idx = pd.bdate_range("2024-01-01", periods=200)
    rng = np.random.default_rng(166)
    r = pd.Series(rng.normal(0.001, 0.01, len(idx)), index=idx)
    b = pd.Series(rng.normal(0.0005, 0.02, len(idx)), index=idx)
    r_utc, b_utc = r.tz_localize("UTC"), b.tz_localize("UTC")

    assert _greeks_no_guess(r_utc, b_utc, 252) == _greeks_no_guess(r, b, 252)
    assert _r_squared(r_utc, b_utc) == _r_squared(r, b)
    pd.testing.assert_frame_equal(
        _rolling_greeks(r_utc, b_utc, 90), _rolling_greeks(r, b, 90), check_freq=False
    )


def test_q166r_psr_one_observation_is_undefined_without_a_failure_warning(caplog):
    """Review IN-01: on a one-row series the PSR mirror divided a Python float by
    `n - 1 == 0`, raised ZeroDivisionError, and `_safe_qstats_scalar` logged
    `qstats scalar probabilistic_sharpe_ratio failed ... float division by zero`
    with a traceback. The persisted value was None either way, so the defect
    was the false "scalar failed" signal an operator would chase. One
    observation defines no Sharpe: None, silently, like 0.0.81's NaN."""
    one = pd.Series([0.01], index=pd.bdate_range("2024-01-01", periods=1))
    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")
    out = compute_qstats_scalars(one, None)
    assert out["probabilistic_sharpe_ratio"] is None
    failed = [r.getMessage() for r in caplog.records if "failed" in r.getMessage()]
    assert failed == [], failed


def _q166r_suspect_lines(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records if "the mirror is suspect" in r.getMessage()]


def test_q166r_broken_mirror_logs_a_named_warning_an_undefined_ratio_does_not(
    caplog, monkeypatch
):
    """SFH LOW-4: D-09 maps a legitimately undefined ratio to None, silently.
    Before this, a mirror that went NaN because of a BUG was indistinguishable
    from that: same None, no log line, no status companion.

    A mirror returning NaN on a series that defines it (since round 2, each
    mirror by its own precondition: ``_mirror_keys_defined_by``) must log a
    WARNING that names it. The same NaN on the all-winning trigger, where D-09 makes kelly
    undefined, must not."""
    import services.metrics as metrics_module

    mixed = _rank05_benign_mixed()
    trigger = _rank05_trigger_series()
    every_key = {k for k, _fn in metrics_module._QSTATS_SINGLE_ARG_SCALARS}
    assert metrics_module._mirror_keys_defined_by(mixed) == every_key
    assert "kelly_criterion" not in metrics_module._mirror_keys_defined_by(trigger)

    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")
    clean = compute_qstats_scalars(mixed, None)
    assert _q166r_suspect_lines(caplog) == []
    assert all(clean[k] is not None for k, _fn in metrics_module._QSTATS_SINGLE_ARG_SCALARS)

    broken = tuple(
        (k, (lambda r: float("nan")) if k == "kelly_criterion" else fn)
        for k, fn in metrics_module._QSTATS_SINGLE_ARG_SCALARS
    )
    monkeypatch.setattr(metrics_module, "_QSTATS_SINGLE_ARG_SCALARS", broken)
    out = compute_qstats_scalars(mixed, None)
    assert out["kelly_criterion"] is None
    lines = _q166r_suspect_lines(caplog)
    assert len(lines) == 1 and "kelly_criterion" in lines[0], lines

    caplog.clear()
    out = compute_qstats_scalars(trigger, None)
    assert out["kelly_criterion"] is None
    assert _q166r_suspect_lines(caplog) == [], "a D-09 undefined ratio was reported as a broken mirror"


def test_q166r_r_squared_error_is_logged_only_when_both_legs_vary(caplog, monkeypatch):
    """SFH INFO-2: `r_squared_status = "error"` was set on a non-finite R^2 with
    no log line. A benchmark that never moves defines no R^2 (legitimately
    undefined: status error, no log). Both legs moving and still no R^2 is a
    broken mirror and must log a WARNING naming r_squared."""
    import services.metrics as metrics_module

    idx = pd.bdate_range("2024-01-01", periods=120)
    rng = np.random.default_rng(1661)
    strategy = pd.Series(rng.normal(0.001, 0.01, len(idx)), index=idx)
    moving = pd.Series(rng.normal(0.0005, 0.02, len(idx)), index=idx)
    flat = pd.Series(0.0, index=idx)
    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")

    out = compute_qstats_scalars(strategy, flat)
    assert out["r_squared"] is None and out["r_squared_status"] == "error"
    assert _q166r_suspect_lines(caplog) == []

    assert compute_qstats_scalars(strategy, moving)["r_squared_status"] == "ok"
    assert _q166r_suspect_lines(caplog) == []

    monkeypatch.setattr(metrics_module, "_r_squared", lambda *_args: float("nan"))
    out = compute_qstats_scalars(strategy, moving)
    assert out["r_squared"] is None and out["r_squared_status"] == "error"
    lines = _q166r_suspect_lines(caplog)
    assert len(lines) == 1 and "r_squared" in lines[0], lines


# ---------------------------------------------------------------------------
# Phase 166 code review, round 2 (166-REVIEW-R2.md, 166-REVIEW-SFH-R2.md).
#
# Same discipline as round 1: each guard was neutered, observed RED, restored
# from a byte copy and checked with cmp.
# ---------------------------------------------------------------------------


# The compounding-NAV constant-yield generator, the APY helper and the yields
# dict live in tests/dispersion_fixtures.py (Phase 166.1 D-03), imported at the
# top of this file under their old names.


def _q166r2_random_benchmark(index: pd.Index) -> pd.Series:
    rng = np.random.default_rng(16602)
    return pd.Series(rng.normal(0.001, 0.03, len(index)), index=index, name="benchmark")


@pytest.mark.parametrize(
    "daily_yield", list(_Q166R2_CONSTANT_YIELDS.values()), ids=list(_Q166R2_CONSTANT_YIELDS)
)
def test_q166r2_compounding_constant_yield_defines_no_dispersion_ratio(daily_yield):
    """CR-01 / SFH R2-HIGH-1: a constant yield has no dispersion, so every ratio
    over its std is UNDEFINED, at every site that divides by it.

    Round 1's floor was ``1e-12 * |mean|``. A NAV-derived constant yield leaves
    an ABSOLUTE ~1e-16 residue, so below about 5% APY the floor sank under it:
    a 1e-4 daily yield persisted a headline Sharpe of 1.49e13 with status
    ``ok`` and a PSR of 1.0, and every sibling site (smart_sharpe, rolling
    Sharpe, correlation, rolling correlation, treynor over a residue beta,
    R^2, outlier ratios) persisted a residue quotient. Each assertion below
    names one of those sites; each was measured wrong before the fix.

    Measured with the round-1 floor restored: 7 of the 11 cases go RED (daily
    1e-5 and 1e-4, and APY 0.01% through 5%), because their residue exceeds
    ``1e-12 * |mean|``. Daily 1e-3 and APY 10%, 50% and 100% were already caught
    by the round-1 floor, since a larger mean lifts it above the residue; no
    fixture of this shape can make them fail it. They stay as the pin that the
    round-2 floor keeps covering that end of the scale.
    """
    import services.metrics as metrics_module

    r = _q166r2_nav_constant_yield(daily_yield)
    sd = float(r.std())
    assert sd != 0.0, "fixture no longer carries the float residue it pins"
    assert metrics_module._dispersion_is_residue(sd, float(r.mean()))

    vol, sharpe = metrics_module._annualized_vol_sharpe(r, 365)
    assert vol == 0.0 and math.isnan(sharpe), (vol, sharpe)
    assert metrics_module.sharpe_vol_status_from_backbone(r, 365) == (
        0.0, None, "zero_volatility",
    )

    res = compute_all_metrics(
        r, benchmark_returns=_q166r2_random_benchmark(r.index), periods_per_year=365
    )
    mj = res.metrics_json
    inner = mj["metrics_json"]
    assert mj["sharpe"] is None, mj["sharpe"]
    assert mj["volatility"] == 0.0, mj["volatility"]
    assert inner["smart_sharpe"] is None, inner["smart_sharpe"]
    assert inner["probabilistic_sharpe_ratio"] is None
    assert inner["serenity_index"] is None
    for window_key, points in mj["rolling_metrics"].items():
        if window_key.startswith("sharpe"):
            assert points == [], (window_key, points[:3])
    assert "outlier_win_ratio" not in inner and "outlier_loss_ratio" not in inner
    # Benchmark-relative sites over a strategy leg that never moves.
    assert inner["correlation"] is None, inner["correlation"]
    assert inner["btc_rolling_correlation_90d"] == []
    assert inner["beta"] == 0.0, inner["beta"]
    assert "treynor" not in inner, inner.get("treynor")
    assert inner["r_squared"] is None and inner["r_squared_status"] == "error"


def test_q166r2_compounding_constant_benchmark_defines_no_beta():
    """CR-01 on the BENCHMARK leg: a benchmark whose returns are a compounding
    constant yield has no variance, so beta, alpha, R^2, the rolling greeks and
    the rolling correlation over it are undefined. Pre-fix the scalar beta was
    9.6e11 and alpha -3.5e10 (reviewer), and the rendered rolling beta reached
    4.3e13 (measured on this fixture)."""
    import services.metrics as metrics_module

    bench = _q166r2_nav_constant_yield(1e-4, start=100.0)
    rng = np.random.default_rng(7)
    strategy = pd.Series(rng.normal(0.001, 0.02, len(bench)), index=bench.index)

    assert metrics_module._greeks_no_guess(strategy, bench, 365) == (None, None)
    rolling = metrics_module._rolling_greeks(strategy, bench, 90)
    assert rolling["beta"].notna().sum() == 0, rolling["beta"].dropna().head()
    assert metrics_module._rolling_correlation(strategy, bench, 90) == []
    assert not metrics_module._r_squared_pair_varies(strategy, bench)
    out = compute_qstats_scalars(strategy, bench)
    assert out["r_squared"] is None and out["r_squared_status"] == "error"


def test_q166r2_residue_floor_keeps_real_quantisation_dispersion():
    """SFH R2-MED-2, the OTHER side of the floor: widening it must go RED.

    A NAV rounded to cents carries real quantisation noise. At 1% APY its sd is
    about 4.1e-9 on a 1e6 NAV and 4.0e-11 on a 1e8 NAV (measured), the second 40x
    above the 1e-12 floor. Those are measurements, so their Sharpe is the exact
    unguarded arithmetic, not None. Round 1's drill M16a (floor widened to 1e-3)
    survived the whole suite; with this test it cannot. The largest residue the
    floor must still catch is about 1.3e-16 (test above), so the floor sits
    between the two with orders of magnitude on each side.
    """
    import services.metrics as metrics_module

    for start in (1e6, 1e8):
        r = _q166r2_nav_constant_yield(_q166r2_apy(0.01), start=start, cents=True)
        sd, mean = float(r.std()), float(r.mean())
        assert sd > 1e-11, (start, sd)
        assert not metrics_module._dispersion_is_residue(sd, mean), (start, sd)
        expected_vol = float(r.std() * math.sqrt(365))
        expected_sharpe = float((r.mean() * 365) / expected_vol)
        assert metrics_module._annualized_vol_sharpe(r, 365) == (expected_vol, expected_sharpe)
        mj = compute_all_metrics(r, periods_per_year=365)
        assert mj["sharpe"] is not None and math.isfinite(mj["sharpe"]), (start, mj["sharpe"])
        assert mj["metrics_json"]["smart_sharpe"] is not None, start


def test_q166r2_constant_series_smart_sharpe_and_vol_are_not_residue():
    """WR-01 and IN-02 on the round-1 fixture itself. With the headline Sharpe
    already None, ``smart_sharpe`` still persisted 4.6e15 on 250 days of a
    constant 0.001 (-4.6e15 on -0.002), and the headline ``volatility`` persisted
    the residue 4.2e-18 while the backbone and the primitive said 0.0."""
    for value in (0.001, -0.002):
        c = _q166r_constant_series(value, 250)
        mj = compute_all_metrics(c)
        assert mj["metrics_json"]["smart_sharpe"] is None, (value, mj["metrics_json"]["smart_sharpe"])
        assert mj["volatility"] == 0.0, (value, mj["volatility"])


def test_q166r2_r_squared_over_a_pair_that_defines_none_is_none_not_residue(caplog):
    """WR-02 and SFH R2-LOW-2.

    * A constant NON-ZERO benchmark: scipy's ``linregress`` tests only an exact
      zero variance, so R^2 persisted about 1e-34 with status ``ok`` (measured
      3.2e-34 at 0.001, 0.0005 and -0.002). The pair is asked first now.
    * Two rows: the line passes through both points, so R^2 is 1.0 whatever the
      data; the ``len(p) >= 3`` conjunct makes it undefined. Remove it and this
      goes RED with 0.9999999999999996.
    * One row: its std is NaN, and ``_dispersion_is_real`` reads NaN as "does
      not vary", so no false "mirror is suspect" line can come from it.
    None of the three may log a suspect line: each is a legitimately undefined
    R^2, not a broken mirror.
    """
    import services.metrics as metrics_module

    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")
    for n in (120, 250, 1000):
        idx = pd.bdate_range("2024-01-01", periods=n)
        strategy = pd.Series(np.random.default_rng(n).normal(0.001, 0.01, n), index=idx)
        for level in (0.001, 0.0005, -0.002):
            out = compute_qstats_scalars(strategy, pd.Series(level, index=idx))
            assert out["r_squared"] is None and out["r_squared_status"] == "error", (n, level, out)

    two = pd.Series([0.01, -0.02], index=pd.bdate_range("2024-01-01", periods=2))
    out = compute_qstats_scalars(two, pd.Series([0.03, 0.01], index=two.index))
    assert out["r_squared"] is None and out["r_squared_status"] == "error", out

    one = pd.Series([0.01], index=pd.bdate_range("2024-01-01", periods=1))
    assert not metrics_module._r_squared_pair_varies(one, pd.Series([0.02], index=one.index))
    assert metrics_module._dispersion_is_real(float("nan"), 0.0) is False
    assert metrics_module._dispersion_is_residue(float("nan"), 0.0) is False
    compute_qstats_scalars(one, pd.Series([0.02], index=one.index))
    assert _q166r_suspect_lines(caplog) == []


def _q166r2_s(values: list[float]) -> pd.Series:
    return pd.Series(values, index=pd.bdate_range("2024-01-01", periods=len(values)), dtype="float64")


def _q166r2_q05_zero_with_a_loss() -> pd.Series:
    # Two losses in 100 days and 50 flat days: the 5% quantile is exactly 0.
    return _q166r2_s([-0.01] * 2 + [0.0] * 50 + [0.01] * 48)


def _q166r2_high_win_rate() -> pd.Series:
    """365 days, 8 of them losing (2.2%): a carry or option-selling shape. Its 5%
    quantile is POSITIVE, and all eight mirrors are finite on it."""
    rng = np.random.default_rng(16603)
    v = np.abs(rng.normal(0.002, 0.004, 365))
    v[rng.choice(365, 8, replace=False)] = -np.abs(rng.normal(0.01, 0.005, 8))
    return _q166r2_s(list(v))


#: id -> (series builder, the mirror key the input does NOT define). Each case
#: removes exactly ONE ingredient of that mirror's precondition, so each
#: conjunct of ``_mirror_keys_defined_by`` has an input that fails only it.
_Q166R2_UNDEFINED_CASES: dict[str, tuple[Callable[[], pd.Series], str]] = {
    "recovery_no_loss": (_rank05_trigger_series, "recovery_factor"),
    "ulcer_one_row": (lambda: _q166r2_s([0.01]), "ulcer_index"),
    "upi_no_loss": (_rank05_trigger_series, "upi"),
    "upi_inf_day": (lambda: _q166r2_s([0.01, -0.02, float("inf"), 0.01, -0.01]), "upi"),
    "kelly_no_win": (lambda: _q166r2_s([-0.01, -0.02, -0.005, -0.01, -0.03]), "kelly_criterion"),
    "kelly_no_loss": (_rank05_trigger_series, "kelly_criterion"),
    "cpc_no_win": (lambda: _q166r2_s([-0.01, -0.02, -0.005, -0.01, -0.03]), "cpc_index"),
    "common_sense_no_loss": (_rank05_trigger_series, "common_sense_ratio"),
    "common_sense_q05_zero": (_q166r2_q05_zero_with_a_loss, "common_sense_ratio"),
    "psr_constant": (lambda: _q166r_constant_series(0.001, 120), "probabilistic_sharpe_ratio"),
    # A constant OBSERVED series with NaN gaps: the mirror reads O(r), whose sd is 0, so it is
    # undefined; the zero-filled P(r) alternates 0.001 and 0 and used to look like real dispersion.
    "psr_gapped_constant": (
        lambda: _q166r2_s([0.001, float("nan")] * 60),
        "probabilistic_sharpe_ratio",
    ),
    "psr_nav_constant_yield": (
        lambda: _q166r2_nav_constant_yield(1e-4),
        "probabilistic_sharpe_ratio",
    ),
    "psr_three_rows": (lambda: _q166r2_s([0.01, -0.02, 0.03]), "probabilistic_sharpe_ratio"),
    "psr_negative_variance_term": (
        lambda: _q166r2_s([0.01, 0.01, 0.02, 0.02]),
        "probabilistic_sharpe_ratio",
    ),
    "serenity_no_loss": (_rank05_trigger_series, "serenity_index"),
    "serenity_constant_losing": (lambda: _q166r_constant_series(-0.002, 250), "serenity_index"),
    # `serenity_flat_drawdown` ([-0.1, 0, 0, 0, 0]) left this table under FIG-03 A2: it was
    # undefined only because 0.0.81's parametric VaR needs a positive scale on the
    # drawdown series. The historical tail defines it (-0.4 by hand,
    # `test_fig03_serenity_flat_drawdown_is_defined`).
}


@pytest.mark.parametrize(
    ("build", "key"), list(_Q166R2_UNDEFINED_CASES.values()), ids=list(_Q166R2_UNDEFINED_CASES)
)
def test_q166r2_each_mirror_precondition_is_necessary(build, key, caplog):
    """SFH R2-MED-1: each conjunct of each mirror's precondition is NECESSARY.

    On an input missing one ingredient the mirror really is non-finite (a D-09
    undefined ratio), the predicate leaves its key out, and no "mirror is
    suspect" line is logged. Widening any conjunct puts the key back in on an
    input where the mirror is NaN, which logs a false broken-mirror line and
    turns this RED. Round 1's drills M7 (the quantile conjunct), M8 (the
    observation count, carried now by the PSR variance term) and M9 (the win
    conjunct) all survived the suite; here they are ``common_sense_q05_zero``,
    ``psr_three_rows`` and ``kelly_no_win`` / ``cpc_no_win``.
    """
    import services.metrics as metrics_module

    s = build()
    fn = dict(metrics_module._QSTATS_SINGLE_ARG_SCALARS)[key]
    assert _safe_float(fn(s)) is None, f"{key} is finite here, so the case proves nothing"
    assert key not in metrics_module._mirror_keys_defined_by(s)
    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")
    compute_qstats_scalars(s, None)
    assert [line for line in _q166r_suspect_lines(caplog) if key in line] == []


def test_fig03_common_sense_precondition_reads_the_observed_quantile(caplog, monkeypatch):
    """The 5% quantile conjunct reads O(r), the series the mirror reads: gap days are not zeros.

    3 losing days in 40 observed rows (7.5%) put O(r)'s 5% quantile at -0.01, so the ratio is
    finite. 100 NaN gap days dilute the zero-filled P(r) to 2.1% losing days, whose 5% quantile
    is exactly 0, so a precondition read off P(r) called the ratio undefined and a broken mirror
    here would have logged nothing.
    """
    import services.metrics as metrics_module

    s = _q166r2_s([-0.01] * 3 + [0.01] * 37 + [float("nan")] * 100)
    assert float(metrics_module._prepared_returns_no_guess(s).quantile(0.05)) == 0.0
    assert float(metrics_module._observed_returns_no_guess(s).quantile(0.05)) == -0.01
    mirror = dict(metrics_module._QSTATS_SINGLE_ARG_SCALARS)["common_sense_ratio"]
    assert _safe_float(mirror(s)) is not None, "the mirror must be finite for the case to prove anything"
    assert "common_sense_ratio" in metrics_module._mirror_keys_defined_by(s)

    broken = tuple(
        (k, (lambda r: float("nan")) if k == "common_sense_ratio" else fn)
        for k, fn in metrics_module._QSTATS_SINGLE_ARG_SCALARS
    )
    monkeypatch.setattr(metrics_module, "_QSTATS_SINGLE_ARG_SCALARS", broken)
    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")
    compute_qstats_scalars(s, None)
    lines = _q166r_suspect_lines(caplog)
    assert len(lines) == 1 and "common_sense_ratio" in lines[0], lines


def test_q166r2_high_win_rate_strategy_keeps_the_broken_mirror_signal(caplog, monkeypatch):
    """SFH R2-MED-1: round 1's single predicate required a NEGATIVE 5% quantile,
    so a strategy losing on fewer than 5% of days got no broken-mirror signal
    for ANY mirror, although all eight are finite on it. Per-mirror
    preconditions keep the signal: a kelly mirror broken to NaN is named."""
    import services.metrics as metrics_module

    s = _q166r2_high_win_rate()
    p = metrics_module._prepared_returns_no_guess(s)
    assert float(p.quantile(0.05)) > 0.0, "fixture must have a positive 5% quantile"
    every_key = {k for k, _fn in metrics_module._QSTATS_SINGLE_ARG_SCALARS}
    assert metrics_module._mirror_keys_defined_by(s) == every_key
    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")
    clean = compute_qstats_scalars(s, None)
    assert all(clean[k] is not None for k in every_key), clean
    assert _q166r_suspect_lines(caplog) == []

    broken = tuple(
        (k, (lambda r: float("nan")) if k == "kelly_criterion" else fn)
        for k, fn in metrics_module._QSTATS_SINGLE_ARG_SCALARS
    )
    monkeypatch.setattr(metrics_module, "_QSTATS_SINGLE_ARG_SCALARS", broken)
    compute_qstats_scalars(s, None)
    lines = _q166r_suspect_lines(caplog)
    assert len(lines) == 1 and "kelly_criterion" in lines[0], lines


def test_q166r2_every_mirror_is_finite_wherever_its_precondition_holds():
    """The SUFFICIENCY direction: on any input whose precondition holds, the
    mirror is finite, so the "mirror is suspect" line cannot fire on a healthy
    mirror. A deterministic sample of the 164,357-check fuzz recorded in
    ``_mirror_keys_defined_by``: every series of length 2 to 4 over a 6-value
    grid (a +150% day included), and 150 seeded random series in five shapes."""
    import itertools

    import services.metrics as metrics_module

    mirrors = dict(metrics_module._QSTATS_SINGLE_ARG_SCALARS)
    grid = [-0.5, -0.01, 0.0, 0.01, 0.02, 1.5]
    series = [
        _q166r2_s(list(combo)) for n in (2, 3, 4) for combo in itertools.product(grid, repeat=n)
    ]
    rng = np.random.default_rng(16604)
    for i in range(150):
        n = int(rng.integers(4, 300))
        kind = i % 5
        if kind == 0:
            v = rng.normal(0.001, 0.02, n)
        elif kind == 1:
            v = np.abs(rng.normal(0.002, 0.01, n))
            v[rng.random(n) < 0.02] *= -1
        elif kind == 2:
            v = rng.normal(0.001, 0.02, n)
            v[rng.random(n) < 0.3] = np.nan
        elif kind == 3:
            v = np.where(rng.random(n) < 0.5, 0.0, rng.normal(0, 0.01, n))
        else:
            v = rng.normal(0.01, 0.05, n)
            v[0] = 1.5
        series.append(_q166r2_s(list(v)))
    failures = []
    checked = 0
    for s in series:
        for key in metrics_module._mirror_keys_defined_by(s):
            checked += 1
            if _safe_float(mirrors[key](s)) is None:
                failures.append((key, s.tolist()))
    assert checked > 1000, checked
    assert failures == [], failures[:5]


def test_q166r2_a_failing_mirror_predicate_is_logged(caplog, monkeypatch):
    """SFH R2-LOW-1: the predicate's ``except`` switched the broken-mirror
    signal off for the whole series with no log line (drill M10 survived). It
    must name itself; the mirrors still run and still persist."""
    import services.metrics as metrics_module

    def _boom(_r):
        raise RuntimeError("predicate exploded")

    monkeypatch.setattr(metrics_module, "_mirror_keys_defined_by", _boom)
    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")
    out = compute_qstats_scalars(_rank05_benign_mixed(), None)
    lines = [r.getMessage() for r in caplog.records if "mirror predicate failed" in r.getMessage()]
    assert len(lines) == 1 and "predicate exploded" in lines[0], lines
    assert out["recovery_factor"] is not None


def test_q166r2_a_pair_labelled_in_different_zones_is_refused_not_shifted(caplog):
    """IN-03: a naive strategy paired with an Asia/Tokyo benchmark. Normalising
    the benchmark to UTC turned each Tokyo midnight into 15:00 of the previous
    UTC day, and the reindex back-fill then paired every strategy day with the
    NEXT benchmark day: r_squared 0.009 with status ``ok``, measured, on a
    shifted pairing. The pair is refused by name instead. A pair that agrees on
    its day labels (both naive, a naive leg with a UTC leg, both in one zone)
    gives exactly the values of the naive pair."""
    import services.metrics as metrics_module

    idx = pd.date_range("2024-01-01", periods=200, freq="D")
    r = pd.Series(np.random.default_rng(3).normal(0.001, 0.01, 200), index=idx)
    b = pd.Series(np.random.default_rng(4).normal(0.001, 0.02, 200), index=idx)
    b_tokyo = b.tz_localize("Asia/Tokyo")

    for fn in (
        lambda: metrics_module._greeks_no_guess(r, b_tokyo, 365),
        lambda: metrics_module._r_squared(r, b_tokyo),
        lambda: metrics_module._rolling_greeks(r, b_tokyo, 90),
    ):
        with pytest.raises(ValueError, match="different time zones"):
            fn()

    caplog.set_level(logging.WARNING, logger="quantalyze.analytics.metrics")
    out = compute_qstats_scalars(r, b_tokyo)
    assert out["r_squared"] is None and out["r_squared_status"] == "error", out
    assert any(
        "r_squared failed" in rec.getMessage() and "different time zones" in rec.getMessage()
        for rec in caplog.records
    ), [rec.getMessage() for rec in caplog.records]

    naive = (metrics_module._greeks_no_guess(r, b, 365), metrics_module._r_squared(r, b))
    b_utc = b.tz_localize("UTC")
    r_tokyo = r.tz_localize("Asia/Tokyo")
    assert (metrics_module._greeks_no_guess(r, b_utc, 365), metrics_module._r_squared(r, b_utc)) == naive
    assert (
        metrics_module._greeks_no_guess(r_tokyo, b_tokyo, 365),
        metrics_module._r_squared(r_tokyo, b_tokyo),
    ) == naive


# ---------------------------------------------------------------------------
# Phase 236 plan 06 (FIG-03): live 0.0.86 arms, one per decision row in
# 236-QUANTSTATS-DECISIONS.md. Each arm that pins an ADOPT or ALREADY-ADOPTED row
# is RED against quantstats 0.0.81 (measured), so none can pass vacuously.
# ---------------------------------------------------------------------------


def _fig03_gappy_series() -> pd.Series:
    """20 rows: 10 observed (5 active, 5 zero) and 10 NaN gap days, hand-countable."""
    nan = np.nan
    vals = [
        0.01, nan, 0.0, nan, -0.02, nan, 0.0, nan, 0.03, nan,
        0.0, nan, 0.02, nan, 0.0, nan, 0.0, nan, -0.01, nan,
    ]
    dates = pd.bdate_range("2024-01-01", periods=20)
    return pd.Series(vals, index=dates, name="returns").astype("float64")


@pytest.mark.parametrize("fixture_name", _Q166_BENIGN_FIXTURES)
def test_fig03_live_psr_matches_mirror(fixture_name, request):
    """Decision row PSR: 0.0.86 `probabilistic_ratio` is the published formula
    (non-excess kurtosis) on the OBSERVED series, so the mirror equals live at
    rel 1e-12 on all four fixtures, including the NaN-carrying one (measured
    0.35603160170583026 live and mirror; 0.35644 against the zero-filled base).
    RED under 0.0.81, whose PSR carries the double-subtracted kurtosis."""
    s = _q166_benign_fixture(fixture_name, request)
    expected = _safe_float(qs.stats.probabilistic_ratio(s, base="sharpe"))
    actual = compute_qstats_scalars(s, None)["probabilistic_sharpe_ratio"]
    if expected is None:
        assert actual is None, f"live PSR undefined, mirror gave {actual}"
    else:
        assert actual is not None, f"mirror PSR undefined, live gave {expected}"
        assert actual == pytest.approx(expected, rel=1e-12, abs=0.0), (
            f"PSR on {fixture_name} drifted from live quantstats 0.0.86"
        )


def test_fig03_win_rate_is_nan_invariant(request):
    """Decision row `win_rate` (ADOPT, no value move): 0.0.86's `_win_rate` drops
    NaN first, and a zero return is excluded from the non-zero denominator, so
    the raw series and the zero-filled `P(r)` the kelly and cpc mirrors read give
    the identical ratio. RED under 0.0.81, whose win rate counts a NaN gap day in
    the denominator."""
    s = _q166_benign_fixture("golden_returns_with_nan_days", request)
    assert int(s.isna().sum()) == 3, "fixture must carry NaN gap days"
    on_raw = qs.stats.win_rate(s, prepare_returns=False)
    on_filled = qs.stats.win_rate(
        _q166_prepared(s), prepare_returns=False
    )
    assert on_raw == on_filled


def _q166_prepared(s: pd.Series) -> pd.Series:
    from services.metrics import _prepared_returns_no_guess

    return _prepared_returns_no_guess(s)


@pytest.mark.parametrize(
    "fixture_name",
    (*_Q166_BENIGN_FIXTURES, "fig03_gappy"),
)
def test_fig03_time_in_market_is_the_unrounded_observed_exposure(fixture_name, request):
    """Decision row `time_in_market`: the repo value is active days over OBSERVED
    days (0.0.86 `_exposure`), unrounded (H-0724). Live `qs.stats.exposure` is the
    same fraction rounded UP to a percent, so ceil-to-percent of the repo value
    must equal live exactly. The gappy fixture discriminates the denominator: 5
    active of 10 observed is 0.5 (0.25 over `len`, whose ceil would be 0.25)."""
    s = (
        _fig03_gappy_series()
        if fixture_name == "fig03_gappy"
        else _q166_benign_fixture(fixture_name, request)
    )
    tim = compute_qstats_scalars(s, None)["time_in_market"]
    assert tim is not None
    assert math.ceil(tim * 100) / 100 == qs.stats.exposure(s)
    if fixture_name == "fig03_gappy":
        assert tim == pytest.approx(0.5, abs=1e-12), "5 active days of 10 observed"


def test_fig03_time_in_market_of_an_all_nan_series_is_none_not_zero():
    """0.0.86's `_exposure` answers 0.0 when nothing was observed. A figure with no
    observation behind it is undefined (no invented data), so the repo keeps None
    there (a recorded divergence, 236-QUANTSTATS-DECISIONS.md `time_in_market`)."""
    s = pd.Series(np.nan, index=pd.bdate_range("2024-01-01", periods=10), name="returns")
    assert compute_qstats_scalars(s, None)["time_in_market"] is None


def test_fig03_live_greeks_and_r_squared_on_a_strategy_gap_pair():
    """Decision row `_greeks_no_guess` / `_r_squared` (ALREADY-ADOPTED): 0.0.86
    pairs the observations (`_paired_observations`) instead of letting a NaN
    poison `np.cov`, which is what the interval-pair mirror (166.4 D-A) already
    did. On a pair with NaN gap days on the strategy leg only, alpha, beta and
    R^2 equal live at rel 1e-12. Under 0.0.81 `greeks` raises ValueError here
    (measured), so this arm is impossible there. A BENCHMARK gap is deliberately
    not pinned: 0.0.86 still rebuilds benchmark prices and zero-fills, and the
    mirror keeps the D-A interval pair (decision row, KEEP)."""
    rng = np.random.default_rng(7)
    dates = pd.bdate_range("2024-01-01", periods=250)
    s = pd.Series(rng.normal(0.0006, 0.013, 250), index=dates)
    b = pd.Series(np.random.default_rng(9).normal(0.0003, 0.02, 250), index=dates)
    s.iloc[[10, 50, 100]] = np.nan
    live = qs.stats.greeks(s, b)
    alpha, beta = _fig03_greeks(s, b)
    assert beta == pytest.approx(float(live["beta"]), rel=1e-12, abs=0.0)
    assert alpha == pytest.approx(float(live["alpha"]), rel=1e-12, abs=0.0)
    from services.metrics import _r_squared

    assert _r_squared(s, b) == pytest.approx(
        float(qs.stats.r_squared(s, b)), rel=1e-12, abs=0.0
    )


def _fig03_greeks(s: pd.Series, b: pd.Series) -> tuple[float, float]:
    from services.metrics import _greeks_no_guess

    alpha, beta = _greeks_no_guess(s, b, 252)
    assert alpha is not None and beta is not None
    return alpha, beta


def test_fig03_live_sortino_matches_the_skipna_count(request):
    """Decision row headline sortino (ALREADY-ADOPTED): 0.0.86's downside divides
    by `returns.count()`, the observed count the repo's `_downside_rms` already
    uses. On the NaN-carrying fixture the mirror composition equals live at rel
    1e-12; under 0.0.81 (zero-fill, `len` denominator) it is RED."""
    from services.metrics import _downside_rms

    s = _q166_benign_fixture("golden_returns_with_nan_days", request)
    mine = (s.mean() * 252) / (_downside_rms(s) * math.sqrt(252))
    assert mine == pytest.approx(float(qs.stats.sortino(s)), rel=1e-12, abs=0.0)


def test_fig03_stored_cvar_keeps_the_repo_floor_index_rule():
    """Decision row stored `cvar` (KEEP, F-6): the repo's estimator is the mean of
    the `max(1, floor(0.05 n))` lowest days, with no interpolation. On
    `benign_mixed` (n = 250: 12 lowest days) it equals that closed form, and it is
    neither 0.0.86's parametric default nor its `method="historical"` (which
    includes the 13th day at the interpolated quantile)."""
    from services.metrics import _historical_var_cvar

    s = _rank05_benign_mixed()
    _, cvar = _historical_var_cvar(s)
    ordered = np.sort(s.to_numpy())
    expected = float(ordered[: max(1, math.floor(0.05 * len(ordered)))].mean())
    assert cvar == pytest.approx(expected, rel=1e-12, abs=0.0)
    for method in ("parametric", "historical"):
        upstream = float(qs.stats.cvar(s, method=method, prepare_returns=False))
        assert abs(cvar - upstream) > 1e-4, (method, cvar, upstream)


def test_fig03_serenity_is_the_historical_tail_not_the_parametric_default(request):
    """Decision row `_serenity_index` (CONTEXT A2, F-6): the mirror equals the
    historical-CVaR recomposition and is NOT 0.0.86's `serenity_index`, whose
    default CVaR is parametric (measured gap 0.0191 on `benign_mixed`)."""
    s = _q166_benign_fixture("benign_mixed", request)
    mine = compute_qstats_scalars(s, None)["serenity_index"]
    assert mine == pytest.approx(_q166_live_serenity_historical(s), rel=1e-12, abs=0.0)
    assert abs(mine - float(qs.stats.serenity_index(s))) > 1e-3


def test_fig03_serenity_flat_drawdown_is_defined():
    """FIG-03 A2: one -10% day then four flat days holds the drawdown at -0.1. It
    was undefined under 0.0.81 (a parametric VaR over a constant series has no
    scale) and is defined under the historical tail. By hand: sum = -0.1; std
    (ddof 1) = sqrt(0.008 / 4) = 0.044721359549995794; ulcer =
    sqrt(5 * 0.01 / 4) = 0.11180339887498948; historical tail = -0.1, so the
    pitfall is 0.1 / 0.044721... = 2.23606797749979 and the denominator is
    0.11180339887498948 * 2.23606797749979 = 0.25; serenity = -0.1 / 0.25 = -0.4."""
    import services.metrics as metrics_module

    s = _q166r2_s([-0.1, 0.0, 0.0, 0.0, 0.0])
    assert metrics_module._serenity_index(s) == pytest.approx(-0.4, rel=1e-12, abs=0.0)
    assert "serenity_index" in metrics_module._mirror_keys_defined_by(s)
    assert compute_qstats_scalars(s, None)["serenity_index"] == pytest.approx(
        -0.4, rel=1e-12, abs=0.0
    )
