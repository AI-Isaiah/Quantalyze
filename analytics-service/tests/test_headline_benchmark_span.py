"""Phase 308 - the benchmark figures cover the headline's span, and a return after a left-out
tiny-base stretch is unpaired.

Every expected value is worked out by hand from the four-day block below, never by calling the
function under test. Synthetic series only: this repo is public.

The block, strategy r against benchmark b:

    b = +0.01, -0.01, +0.03, -0.03        mean 0
    r = +0.03, -0.01, +0.05, -0.03        mean 0.01, deviations +0.02, -0.02, +0.04, -0.04

    sum(dev_r * b) = 0.0002 + 0.0002 + 0.0012 + 0.0012 = 0.0028
    sum(b^2)       = 0.0001 + 0.0001 + 0.0009 + 0.0009 = 0.0020
    sum(dev_r^2)   = 0.0004 + 0.0004 + 0.0016 + 0.0016 = 0.0040
    beta  = 0.0028 / 0.0020 = 1.4
    alpha = (0.01 - 1.4 * 0) * 252 = 2.52
    r^2   = 0.0028^2 / (0.0040 * 0.0020) = 0.98, correlation = sqrt(0.98)
    excess = 0.02, 0, 0.02, 0: mean 0.01, sample sd = sqrt(0.0004 / 3)
    information ratio = 0.01 / sqrt(0.0004 / 3) * sqrt(252) = sqrt(189)
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd
import pytest

from services.metrics import (
    MetricsResult,
    _interval_matched_benchmark,
    _rolling_alpha_beta,
    compute_all_metrics,
)

_R = [0.03, -0.01, 0.05, -0.03]
_B = [0.01, -0.01, 0.03, -0.03]


def _series(values: list[float], start: str = "2025-01-01") -> pd.Series:
    return pd.Series(values, index=pd.date_range(start, periods=len(values), freq="D"), dtype="float64")


def _assert_block_figures(result: MetricsResult) -> None:
    mj = result.metrics_json["metrics_json"]
    assert mj["beta"] == pytest.approx(1.4, abs=1e-9)
    assert mj["alpha"] == pytest.approx(2.52, abs=1e-9)
    assert mj["correlation"] == pytest.approx(math.sqrt(0.98), abs=1e-9)
    assert mj["r_squared"] == pytest.approx(0.98, abs=1e-9)
    assert mj["info_ratio"] == pytest.approx(math.sqrt(189), abs=1e-6)
    assert mj["treynor"] == pytest.approx(result.metrics_json["cagr"] / 1.4, rel=1e-9)


def test_scalars_cover_the_headline_span_and_the_charts_keep_the_record() -> None:
    """A guard day on day 100 breaks the chain. Before it the strategy moves AGAINST the
    benchmark, so any figure that still reads those days is far from the block's."""
    before = [0.02, -0.02, 0.01, -0.03] * 25
    returns = _series([-v for v in before] + [math.nan] + _R)
    bench = _series(before + [0.04] + _B)

    result = compute_all_metrics(returns, bench)
    assert result.headline_since == returns.index[101].strftime("%Y-%m-%d")
    _assert_block_figures(result)

    # Charts: 90-day windows that end before the break, days 89 to 99, are all still there.
    rolling = result.metrics_json["metrics_json"]["btc_rolling_correlation_90d"]
    days = [d.strftime("%Y-%m-%d") for d in returns.index[89:100]]
    assert [p["date"] for p in rolling] == days
    assert all(p["value"] == pytest.approx(-1.0) for p in rolling)
    assert result.sibling_kinds["rolling_beta"]
    assert len(result.metrics_json["metrics_json"]["benchmark_returns"]) == len(returns)


def test_the_first_day_of_the_span_keeps_its_real_interval() -> None:
    """The guard day is day 3 and day 4 has no row (its absence is covered), so the first
    return of the span, on day 5, covers days 4 and 5: 1.10 * 1.10 - 1 = 0.21, not 0.10."""
    idx = pd.to_datetime(["2025-01-01", "2025-01-02", "2025-01-03", "2025-01-05", "2025-01-06"])
    returns = pd.Series([0.01, 0.02, math.nan, 0.42, 0.10], index=idx)
    bench = _series([0.01, 0.01, 0.01, 0.10, 0.10, 0.05])
    # Two pairs, (0.42, 0.21) and (0.10, 0.05): both on r = 2b.
    result = compute_all_metrics(returns, bench)
    assert result.metrics_json["metrics_json"]["beta"] == pytest.approx(2.0, abs=1e-9)


def test_a_return_after_a_tiny_base_stretch_is_unpaired() -> None:
    """Rows on days 1, 2 and 6, then daily. Days 3 to 5 were left out, so the day-6 return is one
    day's return and has no benchmark counterpart. An absent day that is NOT listed is covered:
    its interval keeps the compounded move, 1.1 * 1.2 - 1 = 0.32."""
    idx = pd.to_datetime(["2025-01-01", "2025-01-02", "2025-01-06", "2025-01-07", "2025-01-09"])
    bench = _series([0.01, 0.02, -0.1, -0.1, -0.1, 0.05, 0.03, 0.1, 0.2])
    tiny = ["2025-01-03", "2025-01-04", "2025-01-05"]

    out = _interval_matched_benchmark(idx, bench, tiny)
    assert np.isnan(out.iloc[2])
    assert out.iloc[[0, 1, 3]].tolist() == [0.01, 0.02, 0.03]
    assert out.iloc[4] == pytest.approx(0.32, abs=1e-12)

    # One listed day inside the interval is enough, wherever it sits.
    for day in tiny:
        assert np.isnan(_interval_matched_benchmark(idx, bench, [day]).iloc[2])
    # A listed day that carries a row of its own is that row's own interval: still paired.
    kept = _interval_matched_benchmark(idx, bench, ["2025-01-06"])
    assert kept.iloc[2] == pytest.approx(0.9**3 * 1.05 - 1, abs=1e-12)
    assert kept.iloc[3] == 0.03


def test_every_benchmark_output_skips_the_tiny_base_interval() -> None:
    """The block with a 0.0% day after a two-day left-out stretch in which the benchmark fell."""
    idx = pd.to_datetime(["2025-01-01", "2025-01-02", "2025-01-05", "2025-01-06", "2025-01-07"])
    returns = pd.Series([_R[0], _R[1], 0.0, _R[2], _R[3]], index=idx)
    bench = _series([_B[0], _B[1], -0.1, -0.1, -0.1, _B[2], _B[3]])
    tiny = ["2025-01-03", "2025-01-04"]

    _assert_block_figures(compute_all_metrics(returns, bench, tiny_base_days=tiny))
    unlisted = compute_all_metrics(returns, bench).metrics_json["metrics_json"]
    assert abs(unlisted["beta"] - 1.4) > 0.5

    # The rolling pass reads the same pairs: four of them, so one 4-pair window, not two.
    assert len(_rolling_alpha_beta(returns, bench, 4, tiny)[1]) == 1
    assert len(_rolling_alpha_beta(returns, bench, 4)[1]) == 2
