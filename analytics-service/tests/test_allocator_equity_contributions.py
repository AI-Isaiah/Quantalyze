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

import logging
import math
from typing import Any

import pandas as pd
import pytest

import services.allocator_equity_compose as compose_mod
from services.allocator_equity_compose import (
    _LinkRefused,
    _link_ytd_contributions,
    compose_allocator_equity,
    portfolio_returns,
)
from services.allocator_equity_derive import KeyEquity, replay_key_equity
from services.external_flows import ExternalFlow
from tests.test_allocator_equity_returns import _identity_returns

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


# --------------------------------------------------------------------------------------
# Exact literals
# --------------------------------------------------------------------------------------


def _hand_literal_book() -> dict[str, Any]:
    d1, d2, d3 = "2026-06-01", "2026-06-02", "2026-06-03"
    return _compose(
        {"a": _series([0.0, 0.10], [d1, d2]), "b": _series([0.0, 0.05], [d2, d3])},
        {"a": 1000.0, "b": 2000.0},
        departed_end_by_key={"a": d2},
    )


def test_hand_literal_two_day_link_is_exact() -> None:
    payload = _hand_literal_book()

    assert [r["r"] for r in payload["returns"]] == pytest.approx([0.10, 0.05], rel=1e-12)
    got = _by_id(payload)
    assert got["a"] == pytest.approx(0.10251937963701728, rel=1e-12)
    assert got["b"] == pytest.approx(0.05248062036298275, rel=1e-12)
    assert _window_return(payload) == pytest.approx(0.155, rel=1e-12)
    _assert_sums_to_the_stored_ytd(payload)
    assert payload["return_legs"] == ["a", "b"]


def test_one_key_book_stores_its_own_compounded_ytd_return() -> None:
    days = [f"2026-03-{d:02d}" for d in range(1, 8)]
    payload = _compose({"k": _series([0.0, 0.01, -0.02, 0.03, 0.0, 0.015, -0.01], days)}, {"k": 5_000.0})
    own = math.prod(1.0 + r for r in [0.01, -0.02, 0.03, 0.0, 0.015, -0.01]) - 1.0

    assert [c["api_key_id"] for c in payload["key_contributions"]] == ["k"]
    assert _by_id(payload)["k"] == pytest.approx(own, rel=1e-12)
    assert payload["return_legs"] == ["k"]


def test_one_key_book_with_all_zero_returns_stores_zero() -> None:
    payload = _compose({"k": _flat(DAYS)}, {"k": A_LEVEL})
    assert payload["key_contributions"] == [{"api_key_id": "k", "contribution_ytd": 0.0}]
    assert payload["return_legs"] == ["k"]


def test_an_empty_curve_carries_both_fields_as_empty_lists() -> None:
    """Every key unanchored: no curve, no returns. Both fields are still present (a row WITHOUT
    them was written before 293), and both are []."""
    payload = compose_allocator_equity({}, {}, {"key-A": None}, {"key-A": "dust"})
    assert payload["curve"] == []
    assert payload["key_contributions"] == []
    assert payload["return_legs"] == []


def test_both_lists_are_sorted_whatever_order_the_keys_arrive() -> None:
    def _book(order: list[str]) -> dict[str, Any]:
        rets = {"k1": 0.001, "k2": 0.002, "k3": 0.003}
        levels = {"k1": 1.0e5, "k2": 2.0e5, "k3": 3.0e5}
        return compose_allocator_equity(
            {k: _flat(DAYS, rets[k]) for k in order},
            {k: [] for k in order},
            {k: levels[k] for k in order},
            {},
        )

    forward, backward = _book(["k1", "k2", "k3"]), _book(["k3", "k2", "k1"])
    assert [c["api_key_id"] for c in forward["key_contributions"]] == ["k1", "k2", "k3"]
    assert forward["return_legs"] == ["k1", "k2", "k3"]
    # The order keys arrive in moves the float sums by an ulp, never the ids or the values.
    assert [c["api_key_id"] for c in backward["key_contributions"]] == ["k1", "k2", "k3"]
    for got, want in zip(backward["key_contributions"], forward["key_contributions"]):
        assert got["contribution_ytd"] == pytest.approx(want["contribution_ytd"], rel=1e-12)
    assert forward["return_legs"] == backward["return_legs"]


# --------------------------------------------------------------------------------------
# Every shape the book return itself excludes or carries
# --------------------------------------------------------------------------------------


def test_a_carried_key_is_in_both_lists_with_zero_contribution() -> None:
    """B's series ends on day 3 and nothing replaces it: its level carries with r = 0, so it sits
    in the denominator and earns nothing. It is named by both lists; A earns the whole return."""
    payload = _compose(
        {"a": _flat(DAYS, 0.01), "b": _flat(DAYS[:3])}, {"a": A_LEVEL, "b": B_LEVEL}
    )
    assert payload["return_legs"] == ["a", "b"]
    got = _by_id(payload)
    assert got["b"] == 0.0
    assert got["a"] > 0.0
    _assert_sums_to_the_stored_ytd(payload)


def test_a_joining_key_has_no_term_on_its_first_day() -> None:
    """B joins on day 3: on that day the book return is A's alone, so B's first-day return does
    not enter any sum and B's contribution comes only from days 4 and 5."""
    payload = _compose(
        {"a": _flat(DAYS, 0.01), "b": _flat(DAYS[2:], 0.05)}, {"a": A_LEVEL, "b": B_LEVEL}
    )
    pr = portfolio_returns(
        {
            "a": replay_key_equity(_flat(DAYS, 0.01), [], A_LEVEL),
            "b": replay_key_equity(_flat(DAYS[2:], 0.05), [], B_LEVEL),
        },
        {"a": _flat(DAYS, 0.01), "b": _flat(DAYS[2:], 0.05)},
    )
    by_day = {day: dict(terms) for day, terms in pr.day_contributions}
    assert "b" not in by_day[DAYS[2]]
    assert set(by_day[DAYS[3]]) == {"a", "b"}
    assert payload["return_legs"] == ["a", "b"]
    _assert_sums_to_the_stored_ytd(payload)


def test_an_undefined_return_key_day_is_out_of_both_sums() -> None:
    """Key k drops day 3 (its writer left the return out). On that day the book return is the
    other key's alone, k holds no term, and the terms of EVERY emitted day still add up to that
    day's r (a denominator that kept k's prior level would leave a gap)."""
    days = ["2026-02-01", "2026-02-02", "2026-02-03", "2026-02-04"]
    equity = {
        "k": KeyEquity(pd.Series([100.0, 110.0, 120.0, 130.0], index=days)),
        "m": KeyEquity(pd.Series([300.0, 300.0, 330.0, 330.0], index=days)),
    }
    returns = {
        "k": pd.Series([0.1, 0.05], index=["2026-02-02", "2026-02-04"]),
        "m": pd.Series([0.0, 0.1, 0.0], index=["2026-02-02", "2026-02-03", "2026-02-04"]),
    }
    result = portfolio_returns(equity, returns, dropped_days_by_key={"k": {"2026-02-03"}})

    assert result.undefined_return_days == 1
    assert [day for day, _terms in result.day_contributions] == [r["date"] for r in result.rows]
    for (day, terms), row in zip(result.day_contributions, result.rows):
        assert math.fsum(c for _unit, c in terms) == pytest.approx(row["r"], rel=0, abs=1e-15), day
    by_day = {day: dict(terms) for day, terms in result.day_contributions}
    assert set(by_day["2026-02-03"]) == {"m"}
    assert by_day["2026-02-03"]["m"] == pytest.approx(0.1, rel=1e-12)  # m alone: r = 0.1
    # Day 4, by hand: k carries 120 at 0.05, m 330 at 0.0 -> 6 / 450.
    assert result.rows[-1]["r"] == pytest.approx(6.0 / 450.0, rel=1e-12)


def test_a_skipped_day_and_an_all_excluded_day_add_no_linking_term() -> None:
    """A non-positive denominator day and a day on which every unit sat out leave no row and no
    contribution entry, so the window the linking walks is exactly the stored rows."""
    days = ["2026-04-01", "2026-04-02", "2026-04-03", "2026-04-04"]
    equity = {"a": KeyEquity(pd.Series([100.0, 110.0, 0.0, 0.0], index=days))}
    returns = {"a": pd.Series([0.1, 0.0, 0.0], index=days[1:])}
    skipped = portfolio_returns(equity, returns)
    assert skipped.skipped_nonpositive_days == 1
    assert [d for d, _t in skipped.day_contributions] == [r["date"] for r in skipped.rows]
    assert [d for d, _t in skipped.day_contributions] == days[1:3]

    solo = {"k": KeyEquity(pd.Series([100.0, 110.0, 120.0], index=days[:3]))}
    only = portfolio_returns(
        solo,
        {"k": pd.Series([0.1, 0.05], index=days[1:3])},
        dropped_days_by_key={"k": {days[2]}},
    )
    assert only.undefined_return_days == 1
    assert [d for d, _t in only.day_contributions] == [days[1]] == [r["date"] for r in only.rows]


def test_a_key_departed_before_the_last_day_keeps_its_ytd_contribution() -> None:
    """B leaves on day 3; the book keeps running on A. B's days-2-and-3 earnings stay in the YTD
    breakdown, or the Total would stop equalling the book's return."""
    payload = _compose(
        {"a": _flat(DAYS, 0.01), "b": _flat(DAYS[:3], 0.02)},
        {"a": A_LEVEL, "b": B_LEVEL},
        departed_end_by_key={"b": DAYS[2]},
    )
    got = _by_id(payload)
    assert set(got) == {"a", "b"}
    assert got["b"] > 0.0
    _assert_sums_to_the_stored_ytd(payload)
    assert payload["return_legs"] == ["a", "b"]


# Seven days: B is priced on days 1-2, has no close on days 3-4 (the hole), and is priced again on
# days 5-7, so its re-entered segment has two return days (6 and 7) after its join day (5).
_HOLE_DAYS = [f"2026-06-{d:02d}" for d in range(6, 13)]
_HOLE_B_RETURNS = {  # B's stored USD return on each priced day
    _HOLE_DAYS[0]: 0.0,
    _HOLE_DAYS[1]: 0.02,
    _HOLE_DAYS[4]: 0.03,
    _HOLE_DAYS[5]: 0.02,
    _HOLE_DAYS[6]: 0.03,
}


def _hole_book() -> dict[str, Any]:
    """B is priced on days 1, 2 and 5-7 only; days 3 and 4 have no close, so B is replayed in two
    segments, ``B#hole0`` (days 1-2) and ``B`` (days 5-7)."""
    d1, d2, d3, d4, d5, d6, d7 = _HOLE_DAYS
    return _compose(
        {
            "A": _flat(_HOLE_DAYS, 0.01),
            "B": _series(list(_HOLE_B_RETURNS.values()), list(_HOLE_B_RETURNS)),
        },
        {"A": A_LEVEL, "B": B_LEVEL},
        realized_terminal_by_key={"B": (d7, B_LEVEL)},
        unpriced_days_by_key={"B": [d3, d4]},
        segment_terminals_by_key={"B": {d2: B_LEVEL}},
    )


def test_a_hole_segment_is_folded_into_its_key() -> None:
    payload = _hole_book()
    ids = [c["api_key_id"] for c in payload["key_contributions"]]
    assert ids == ["A", "B"]
    assert not any("#hole" in i for i in ids + payload["return_legs"])
    assert payload["return_legs"] == ["A", "B"]
    _assert_sums_to_the_stored_ytd(payload)


def test_a_key_folded_from_two_contributing_segments_carries_both_in_its_contribution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """B's pre-hole unit (``B#hole0``, one return day) and its re-entered unit (``B``, two return
    days after its join day) each carry non-zero terms, and B's stored contribution is the linked
    sum of BOTH. The oracle is hand-derived: levels are rolled back by hand from the anchors
    (E_{t-1} = E_t / (1 + r_t), no flows), a day's term is E_{k,t-1} r_{k,t} / sum E_{t-1}, and the
    linking is written out here from the STORED returns, not by ``_link_ytd_contributions``."""
    captured: list[Any] = []
    real = compose_mod.portfolio_returns

    def spy(*args: Any, **kwargs: Any) -> Any:
        result = real(*args, **kwargs)
        captured.append(result)
        return result

    monkeypatch.setattr(compose_mod, "portfolio_returns", spy)
    payload = _hole_book()

    (result,) = captured
    unit_terms = {day: dict(terms) for day, terms in result.day_contributions}
    _d1, d2, _d3, _d4, d5, d6, d7 = _HOLE_DAYS
    assert unit_terms[d2]["B#hole0"] != 0.0
    assert unit_terms[d6]["B"] != 0.0 and unit_terms[d7]["B"] != 0.0
    assert "B" not in unit_terms[d5], "the join day has no prior level, so no term"

    # Hand-derived PRIOR levels (what a term weighs): A's d(i-1) level is its d7 anchor rolled back
    # by 1.01 per day; B#hole0's d1 level is its d2 terminal over 1.02; B's d5 and d6 levels are its
    # d7 terminal over 1.03 * 1.02 and over 1.03.
    a_prior = {day: A_LEVEL / 1.01 ** (8 - i) for i, day in enumerate(_HOLE_DAYS, 1)}
    b_prior = {d2: B_LEVEL / 1.02, d6: B_LEVEL / (1.02 * 1.03), d7: B_LEVEL / 1.03}
    b_return = {d2: 0.02, d6: 0.02, d7: 0.03}
    hand: dict[str, dict[str, float]] = {}
    for day in _HOLE_DAYS[1:]:
        denom = a_prior[day] + b_prior.get(day, 0.0)
        hand[day] = {"A": a_prior[day] * 0.01 / denom}
        if day in b_prior:
            hand[day]["B"] = b_prior[day] * b_return[day] / denom

    stored = {row["date"]: row["r"] for row in payload["returns"]}
    assert list(stored) == _HOLE_DAYS[1:]
    for day, terms in hand.items():
        assert stored[day] == pytest.approx(math.fsum(terms.values()), rel=1e-12)

    big_r = math.prod(1.0 + r for r in stored.values()) - 1.0
    big_k = math.log1p(big_r) / big_r
    expected_b = math.fsum(
        (math.log1p(stored[day]) / stored[day]) / big_k * terms["B"]
        for day, terms in hand.items()
        if "B" in terms
    )
    got = _by_id(payload)
    assert got["B"] == pytest.approx(expected_b, rel=1e-9)
    # Both segments matter: B's value is neither segment alone.
    only_hole = (math.log1p(stored[d2]) / stored[d2]) / big_k * hand[d2]["B"]
    assert expected_b != pytest.approx(only_hole, rel=1e-3)
    _assert_sums_to_the_stored_ytd(payload)


def test_the_per_day_terms_add_up_to_the_days_return_on_a_book_with_flows() -> None:
    """The identity behind the linking, against the D-06 level-and-flow oracle (independent of
    ``r``): every emitted day's per-unit terms sum to the day's book return, and that return is
    the one the oracle derives from replayed levels and flows."""
    days = [f"2026-05-{d:02d}" for d in range(1, 9)]
    rets = {
        "a": _series([0.0, 0.01, -0.02, 0.03, 0.0, 0.015, -0.01, 0.02], days),
        "b": _series([0.0, 0.02, 0.01, -0.03, 0.04, 0.0, 0.01, -0.02], days),
    }
    flows = {
        "a": [ExternalFlow(utc_day_iso=days[3], usd_signed=4_000.0)],
        "b": [ExternalFlow(utc_day_iso=days[5], usd_signed=-2_500.0)],
    }
    anchors = {"a": A_LEVEL, "b": B_LEVEL}
    equity = {k: replay_key_equity(rets[k], flows[k], anchors[k]) for k in rets}
    result = portfolio_returns(equity, rets)
    oracle = _identity_returns(rets, flows, anchors)

    assert len(result.rows) == len(days) - 1
    for (day, terms), row in zip(result.day_contributions, result.rows):
        assert day == row["date"]
        assert [u for u, _c in terms] == sorted(u for u, _c in terms)
        scale = max(1.0, abs(row["r"]))
        assert abs(math.fsum(c for _u, c in terms) - row["r"]) <= 1e-15 * scale, day
        assert row["r"] == pytest.approx(oracle[day], abs=1e-12), day


# --------------------------------------------------------------------------------------
# The linking domain
# --------------------------------------------------------------------------------------


@pytest.mark.parametrize("bad", [-1.0, -1.5, float("nan"), float("inf"), float("-inf")])
def test_the_linking_helper_refuses_a_window_outside_its_domain(bad: float) -> None:
    """A return at or below -100% (or non-finite) has no logarithm: the helper refuses the whole
    window and counts the days, it never hands back a partial map."""
    window = [(0.01, {"a": 0.01}), (bad, {"a": bad}), (0.02, {"a": 0.02})]
    refused = _link_ytd_contributions(window)
    assert isinstance(refused, _LinkRefused)
    assert refused.out_of_domain_days == 1


def test_the_linking_helper_refuses_when_the_compounded_return_leaves_the_domain() -> None:
    refused = _link_ytd_contributions([(1.0e200, {"a": 1.0e200}), (1.0e200, {"a": 1.0e200})])
    assert isinstance(refused, _LinkRefused)


def test_the_linking_helper_reads_the_analytic_limit_near_zero() -> None:
    """r = 0 exactly and r of order 1e-13: ln(1 + r) / r would be 0 / 0, the series is used and
    the contributions still add up to R."""
    zero = _link_ytd_contributions([(0.0, {"a": 0.0}), (0.0, {"a": 0.0})])
    assert zero == {"a": 0.0}
    tiny = [(1e-13, {"a": 6e-14, "b": 4e-14}), (-1e-13, {"a": -2e-14, "b": -8e-14})]
    linked = _link_ytd_contributions(tiny)
    assert isinstance(linked, dict)
    # R = (1 + 1e-13)(1 - 1e-13) - 1 = -1e-26 exactly; a float product would round it to -1.1e-16.
    assert math.fsum(linked.values()) == pytest.approx(-1e-26, rel=1e-6)
    assert linked["a"] == pytest.approx(6e-14 - 2e-14, rel=1e-6)


def test_a_refused_window_stores_empty_contributions_and_moves_nothing_else(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """The compose half of the refusal: with the helper refusing, ``key_contributions`` is [] and
    every other field equals the unpatched compose (``return_legs`` included), with one warning
    that carries no key id, day or amount."""
    returns = {"key-alpha-7": _flat(DAYS, 0.01), "key-beta-9": _flat(DAYS, 0.02)}
    anchors = {"key-alpha-7": A_LEVEL, "key-beta-9": B_LEVEL}
    normal = _compose(returns, anchors)
    assert normal["key_contributions"]

    monkeypatch.setattr(compose_mod, "_link_ytd_contributions", lambda _w: _LinkRefused(3))
    with caplog.at_level(logging.WARNING, logger="services.allocator_equity_compose"):
        refused = _compose(returns, anchors)

    assert refused["key_contributions"] == []
    for field in ("return_legs", "returns", "curve", "flags", "degrade_reasons", "is_trustworthy"):
        assert refused[field] == normal[field], field
    messages = [r.getMessage() for r in caplog.records if "key contributions" in r.getMessage()]
    assert len(messages) == 1
    assert "key-alpha-7" not in messages[0] and "key-beta-9" not in messages[0]
    assert "2026" not in messages[0] and "100000" not in messages[0]
    assert "out_of_domain_days=3" in messages[0]


def test_a_huge_compounded_return_keeps_the_sum_identity() -> None:
    """r = +0.5 on 29 days: R is about 1.3e5, far from the series branch."""
    days = [f"2026-05-{d:02d}" for d in range(1, 31)]
    payload = _compose(
        {"a": _flat(days, 0.5), "b": _flat(days, 0.5)}, {"a": A_LEVEL, "b": B_LEVEL}
    )
    assert _window_return(payload) > 1.0e5
    _assert_sums_to_the_stored_ytd(payload)


def test_a_near_total_loss_keeps_the_sum_identity() -> None:
    """r = -0.5 on 13 days: R is about -0.9999, close to the edge of the domain."""
    days = [f"2026-05-{d:02d}" for d in range(1, 15)]
    payload = _compose(
        {"a": _flat(days, -0.5), "b": _flat(days, -0.5)}, {"a": A_LEVEL, "b": B_LEVEL}
    )
    assert _window_return(payload) < -0.9998
    _assert_sums_to_the_stored_ytd(payload)


# --------------------------------------------------------------------------------------
# The leg roster: every key that carried any day of the book's return
# --------------------------------------------------------------------------------------


def test_roster_names_a_key_that_departed_in_an_earlier_year_but_has_no_ytd_contribution() -> None:
    """B left on 2025-03-05; the book's last row is in 2026. B carried capital on days of the
    record, so it is on ``return_legs``, but it has no day in the 2026 window, so it is absent from
    ``key_contributions``."""
    days = [d.strftime("%Y-%m-%d") for d in pd.date_range("2025-03-01", "2026-01-10")]
    b_days = days[:5]
    payload = _compose(
        {"a": _flat(days, 0.001), "b": _flat(b_days, 0.002)},
        {"a": A_LEVEL, "b": B_LEVEL},
        departed_end_by_key={"b": b_days[-1]},
    )
    assert payload["returns"][-1]["date"] == "2026-01-10"
    assert payload["return_legs"] == ["a", "b"]
    assert [c["api_key_id"] for c in payload["key_contributions"]] == ["a"]
    _assert_sums_to_the_stored_ytd(payload)


def test_roster_names_a_carried_only_key_on_both_lists() -> None:
    """B's returns are 0 on every day it has a prior level (a stale-mark carry): it earns nothing
    and weighs on the denominator. It is still a leg of the book, and stores a 0.0 contribution."""
    payload = _compose(
        {"a": _flat(DAYS, 0.01), "b": _flat(DAYS[:3])}, {"a": A_LEVEL, "b": B_LEVEL}
    )
    assert payload["return_legs"] == ["a", "b"]
    assert _by_id(payload)["b"] == 0.0
    assert _by_id(payload)["a"] > 0.0


def test_roster_omits_a_key_whose_only_emitted_day_is_its_join_day() -> None:
    """B's single priced day is the book's last day: it joins there, with no prior level, so it
    enters no sum on any emitted day and is on neither list."""
    payload = _compose(
        {"a": _flat(DAYS, 0.01), "b": _series([0.0], [LAST])}, {"a": A_LEVEL, "b": B_LEVEL}
    )
    assert payload["return_legs"] == ["a"]
    assert [c["api_key_id"] for c in payload["key_contributions"]] == ["a"]


def test_roster_omits_a_key_whose_every_level_day_is_an_undefined_return_day() -> None:
    """Direct on the loop the roster is read from: k holds levels on days 1-3 but each of days 2
    and 3 is a day its writer left out, so k never has a term; m is the only leg."""
    days = ["2026-02-01", "2026-02-02", "2026-02-03"]
    equity = {
        "k": KeyEquity(pd.Series([100.0, 110.0, 120.0], index=days)),
        "m": KeyEquity(pd.Series([300.0, 300.0, 330.0], index=days)),
    }
    returns = {"k": pd.Series([], dtype="float64"), "m": pd.Series([0.0, 0.1], index=days[1:])}
    result = portfolio_returns(
        equity, returns, dropped_days_by_key={"k": {days[1], days[2]}}
    )
    assert result.undefined_return_days == 2
    legs = {unit for _day, terms in result.day_contributions for unit, _c in terms}
    assert legs == {"m"}


def test_roster_omits_a_no_capital_candidate_the_compose_took_back_out() -> None:
    payload = compose_allocator_equity(
        {"A": _flat(DAYS), "B": _flat(DAYS[:3])},
        {"A": [], "B": [ExternalFlow(utc_day_iso=DAYS[2], usd_signed=-1_050.0)]},
        {"A": A_LEVEL, "B": -50.0},
        {},
        realized_terminal_by_key={"A": (LAST, A_LEVEL), "B": (DAYS[2], -50.0)},
        departed_end_by_key={"B": DAYS[2]},
        no_capital_exit_by_key={"B": ("nonpositive", DAYS[2])},
    )
    assert "dropped_key" in payload["degrade_reasons"]
    assert payload["return_legs"] == ["A"]
    assert [c["api_key_id"] for c in payload["key_contributions"]] == ["A"]


def test_roster_folds_a_hole_segment_into_its_key_and_stays_sorted_strings() -> None:
    payload = _hole_book()
    legs = payload["return_legs"]
    assert legs == ["A", "B"] == sorted(legs)
    assert all(isinstance(leg, str) and "#hole" not in leg for leg in legs)


def test_roster_carries_only_ids_never_an_amount_a_venue_or_a_day() -> None:
    payload = _year_boundary_book()
    assert all(isinstance(leg, str) for leg in payload["return_legs"])
    assert payload["return_legs"] == ["a", "b"]
