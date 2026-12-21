"""293 plan 01 (PERF-01, PERF-02) - the compose stores each key's linked YTD contribution to the
book's return, and the roster of keys that carried any day of it.

The invariants this file holds:

  * ``payload["key_contributions"]`` adds up to the compounded return of the stored
    ``payload["returns"]`` rows dated on or after Jan 1 of the last row's year:
    ``abs(sum - R) <= 1e-9 * max(1, abs(R))``, with ``R`` read from ``returns`` ALONE. No oracle in
    this file calls the linking helper; the per-day identity (a day's terms add up to that day's
    ``r``) is checked against the D-06 level-and-flow identity, not against ``r``.
  * ``payload["return_legs"]`` names every owner with a prior-level term on at least one emitted
    return day of the whole record. A carried key (r = 0) counts, a key whose only days were joins
    or undefined-return days does not, a ``k#holeN`` segment is folded into ``k``.
  * A window outside the linking domain stores ``key_contributions == []`` and moves nothing else.

Hand literals:
  * two days, day 1 r = 0.10 all on key a (key b joins that day), day 2 r = 0.05 all on key b
    (key a has left): R = 1.10 * 1.05 - 1 = 0.155, and with k_t = ln(1 + r_t) / r_t, K = ln(1.155)
    / 0.155 the links are a = 0.10 * k_1 / K = 0.10251937963701728 and
    b = 0.05 * k_2 / K = 0.05248062036298275 (their sum is 0.155).
"""
from __future__ import annotations

import math
from typing import Any

import pandas as pd
import pytest

from services.allocator_equity_compose import compose_allocator_equity
from services.external_flows import ExternalFlow

DAYS = [f"2026-06-{d:02d}" for d in range(6, 11)]  # day 1 .. day 5
LAST = DAYS[-1]
A_LEVEL = 100_000.0
B_LEVEL = 60_000.0


def _series(values: list[float], days: list[str]) -> pd.Series:
    return pd.Series(values, index=days, dtype="float64")


def _flat(days: list[str], r: float = 0.0) -> pd.Series:
    return _series([r] * len(days), days)


def _compose(
    returns: dict[str, pd.Series],
    anchors: dict[str, float | None],
    flows: dict[str, list[ExternalFlow]] | None = None,
    **kwargs: Any,
) -> dict[str, Any]:
    return compose_allocator_equity(
        returns, flows or {k: [] for k in returns}, anchors, {}, **kwargs
    )


def _window_return(payload: dict[str, Any]) -> float:
    """R of the stored returns on or after Jan 1 of the last row's year. ``returns`` alone."""
    rows = payload["returns"]
    start = f"{rows[-1]['date'][:4]}-01-01"
    return math.prod(1.0 + row["r"] for row in rows if row["date"] >= start) - 1.0


def _contribution_sum(payload: dict[str, Any]) -> float:
    return math.fsum(c["contribution_ytd"] for c in payload["key_contributions"])


def _assert_sums_to_the_stored_ytd(payload: dict[str, Any]) -> None:
    ytd = _window_return(payload)
    assert payload["key_contributions"], "the book has a YTD window, so it has contributions"
    assert abs(_contribution_sum(payload) - ytd) <= 1e-9 * max(1.0, abs(ytd))
    assert _contribution_sum(payload) == pytest.approx(ytd, rel=1e-9, abs=1e-12)


def _by_id(payload: dict[str, Any]) -> dict[str, float]:
    return {c["api_key_id"]: c["contribution_ytd"] for c in payload["key_contributions"]}


# --------------------------------------------------------------------------------------
# The tracer: a two-key book across a year boundary
# --------------------------------------------------------------------------------------

_YEAR_DAYS = [
    "2025-12-29",
    "2025-12-30",
    "2025-12-31",
    "2026-01-01",
    "2026-01-02",
    "2026-01-03",
]


def _year_boundary_book() -> dict[str, Any]:
    return _compose(
        {
            "a": _series([0.0, 0.01, -0.02, 0.03, 0.015, -0.005], _YEAR_DAYS),
            "b": _series([0.0, 0.02, 0.01, -0.01, 0.02, 0.04], _YEAR_DAYS),
        },
        {"a": A_LEVEL, "b": B_LEVEL},
    )


def test_a_two_key_book_across_a_year_boundary_stores_contributions_that_sum_to_the_ytd() -> None:
    payload = _year_boundary_book()

    # The window is the stored rows of the LAST row's year: Dec 2025 is outside it.
    assert [r["date"] for r in payload["returns"]][:3] == _YEAR_DAYS[1:4]
    _assert_sums_to_the_stored_ytd(payload)
    assert payload["return_legs"] == ["a", "b"]
    ids = [c["api_key_id"] for c in payload["key_contributions"]]
    assert ids == ["a", "b"] == sorted(ids)
    for entry in payload["key_contributions"]:
        assert set(entry) == {"api_key_id", "contribution_ytd"}
        assert math.isfinite(entry["contribution_ytd"])
    # The window really is the year: the whole-record compounded return is a DIFFERENT number.
    whole = math.prod(1.0 + r["r"] for r in payload["returns"]) - 1.0
    assert abs(whole - _window_return(payload)) > 1e-3


