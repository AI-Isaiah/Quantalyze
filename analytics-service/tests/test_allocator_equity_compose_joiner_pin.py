"""Phase 264 KEYBASE, D-03 (founder ruling 4): a key that JOINS a book mid-history reaches the
book return, and a level ratio across its join day is not a return.

RULING 4, verbatim (264-CONTEXT D-03): "Item 2: "Close with a pin test (Recommended)". Close it
as not a defect and add a GREEN pin with neuter->RED->restore."

THE FINDING THIS PINS (Item 2). A multi-venue book was reported as not moving with one of its
keys' (key D) stored rows: the figure quoted, a curve level ratio ``curve[08-19] / curve[08-01] - 1``
of +8.977%, did not change when D's window returns changed. It could not. D joins on 08-02, so it
has no level on the base day 08-01, and its level on 08-19 is rolled BACK from its live anchor
over days whose returns the change did not touch. The ratio therefore contains D's capital
ARRIVING (a level step, not a return), and both of its ends are anchor-bound. The flow-adjusted
``payload.returns`` over the same window compound to +4.2368% (PROD, 2026-12-06), a different
number: they are what a time-weighted reading of the window is. D's rows DO reach
``payload.returns`` and the interior curve points. Not a defect; this module pins that.

THE ORACLE IS INDEPENDENT OF THE CODE UNDER TEST. ``compose_allocator_equity`` is called as is
(no database, no harness). The expected levels are replayed in this file, in exact ``Fraction``
arithmetic, from each key's anchor backward with the replay rule
``E_{t-1} = (E_t - F_t) / (1 + r_t)`` (no flows here, so ``F_t = 0``), and the expected book
return per day is the D-06 formula ``r_t = sum_k E_{k,t-1} * r_{k,t} / sum_k E_{k,t-1}`` over the
keys that have a level on both ``t-1`` and ``t``. Key D sits out its join day 08-02 (no level on
08-01). Nothing is read from ``portfolio_returns``, from ``replay_key_equity`` or from the
numbers RESEARCH printed. The first level of a key sits on its FIRST return day, and that first
day's own return is never used (it is the join); the oracle follows that rule, and the
D-06 formula stays the oracle for the book return.

THE BOOK. Key X: +0.1% a day on 2026-01-01..2026-12-05, anchor 1,000,000. Key D: every day
2026-08-02..2026-12-05, anchor 100,000, +0.05% a day outside its window and, inside
2026-08-03..2026-08-19, -0.01% a day (BASE) or -0.25% a day (MOVED). No flows.

WHAT EACH TEST PINS AND HOW IT CAN FAIL.
  * ``test_the_joiners_window_returns_reach_the_book_return``: every ``payload.returns`` row on
    08-03..08-19, in both variants, equals the oracle within 1e-12, and the compounded window is
    lower in MOVED than in BASE by the oracle's own difference. Fails if a regression keeps a
    joining key's returns out of the book return (or weights them wrongly).
  * ``test_the_interior_curve_moves_with_the_joiner``: every curve point on 08-02..08-18 differs
    between the variants and equals the oracle's level sum. Fails if D's window returns stop
    shaping its levels.
  * ``test_the_level_ratio_across_the_join_day_is_anchor_pinned``: ``curve[08-01]``,
    ``curve[08-19]`` and their ratio are equal between the variants within 1e-9 relative, and
    ``curve[08-01]`` is key X's replayed level alone. This is the documentation of why the PROD
    +8.977% could not move with D's rows while the returns window read +4.2368%.
  * ``test_returns_after_the_window_do_not_move``: ``payload.returns`` rows after 08-19 are equal
    between the variants (the change is contained in its window; D's weight after the window is
    set by the anchor-bound level, which the change did not touch).

PROOF-01 (recorded verbatim in 264-04-SUMMARY.md). The neuter keeps the joining key's returns out
of ``portfolio_returns`` (a key whose first level day is later than the union's first day is
skipped in the summation loop). EXPECTED RED:
``test_the_joiners_window_returns_reach_the_book_return``. EXPECTED GREEN BY DESIGN, because the
curve and the levels come from the replay and not from ``portfolio_returns``:
``test_the_interior_curve_moves_with_the_joiner``,
``test_the_level_ratio_across_the_join_day_is_anchor_pinned`` and
``test_returns_after_the_window_do_not_move`` (the last because, with the joiner skipped in both
variants, the rows after the window are equal in both).
"""
from __future__ import annotations

from fractions import Fraction
from typing import Any

import pandas as pd
import pytest

from services.allocator_equity_compose import compose_allocator_equity

X_START, END = "2026-01-01", "2026-12-05"
D_START = "2026-08-02"
WIN_START, WIN_END = "2026-08-03", "2026-08-19"
BASE_DAY = "2026-08-01"
ANCHOR_X = Fraction(1_000_000)
ANCHOR_D = Fraction(100_000)
R_X = Fraction(1, 1000)
R_D_OUTSIDE = Fraction(5, 10_000)
R_D_WINDOW = {"base": Fraction(-1, 10_000), "moved": Fraction(-25, 10_000)}


def _days(start: str, end: str) -> list[str]:
    return [d.strftime("%Y-%m-%d") for d in pd.date_range(start, end, freq="D")]


def _returns_x() -> dict[str, Fraction]:
    return {d: R_X for d in _days(X_START, END)}


def _returns_d(variant: str) -> dict[str, Fraction]:
    out: dict[str, Fraction] = {}
    for d in _days(D_START, END):
        out[d] = R_D_WINDOW[variant] if WIN_START <= d <= WIN_END else R_D_OUTSIDE
    return out


def _series(returns: dict[str, Fraction]) -> pd.Series:
    return pd.Series({d: float(r) for d, r in returns.items()})


def _replay(returns: dict[str, Fraction], anchor: Fraction) -> dict[str, Fraction]:
    """Levels from the anchor backward: E_{t-1} = E_t / (1 + r_t); no flows. The first day
    carries the level rolled back from the second day; its own return is the join and is unused."""
    days = sorted(returns)
    level = {days[-1]: anchor}
    for i in range(len(days) - 1, 0, -1):
        level[days[i - 1]] = level[days[i]] / (1 + returns[days[i]])
    return level


def _oracle(variant: str) -> dict[str, Any]:
    r_x, r_d = _returns_x(), _returns_d(variant)
    e_x, e_d = _replay(r_x, ANCHOR_X), _replay(r_d, ANCHOR_D)
    union = sorted(set(e_x) | set(e_d))
    curve = {d: e_x.get(d, Fraction(0)) + e_d.get(d, Fraction(0)) for d in union}
    book: dict[str, Fraction] = {}
    for prev, day in zip(union, union[1:]):
        numer = denom = Fraction(0)
        for e, r in ((e_x, r_x), (e_d, r_d)):
            if prev in e and day in e:  # a key sits out the day it joins
                numer += e[prev] * r[day]
                denom += e[prev]
        book[day] = numer / denom
    return {"curve": curve, "returns": book, "e_x": e_x, "e_d": e_d}


def _compose(variant: str) -> dict[str, Any]:
    payload = compose_allocator_equity(
        {"key-X": _series(_returns_x()), "key-D": _series(_returns_d(variant))},
        {"key-X": [], "key-D": []},
        {"key-X": float(ANCHOR_X), "key-D": float(ANCHOR_D)},
    )
    return {
        "curve": {row["date"]: row["equity_usd"] for row in payload["curve"]},
        "returns": {row["date"]: row["r"] for row in payload["returns"]},
    }


@pytest.fixture(scope="module")
def variants() -> dict[str, dict[str, Any]]:
    return {
        name: {"real": _compose(name), "oracle": _oracle(name)} for name in ("base", "moved")
    }


def _window(days: list[str], start: str, end: str) -> list[str]:
    return [d for d in days if start <= d <= end]


def _compound(returns: dict[str, float], days: list[str]) -> float:
    total = 1.0
    for d in days:
        total *= 1.0 + returns[d]
    return total - 1.0


def test_the_joiners_window_returns_reach_the_book_return(
    variants: dict[str, dict[str, Any]],
) -> None:
    window = _window(_days(X_START, END), WIN_START, WIN_END)
    assert len(window) == 17
    compounded: dict[str, float] = {}
    for name, both in variants.items():
        real, oracle = both["real"]["returns"], both["oracle"]["returns"]
        for d in window:
            assert d in real, f"{name}: the book return on {d} is missing"
            assert real[d] == pytest.approx(float(oracle[d]), abs=1e-12), (name, d)
        compounded[name] = _compound(real, window)
    expected_gap = _compound(
        {d: float(v) for d, v in variants["base"]["oracle"]["returns"].items()}, window
    ) - _compound({d: float(v) for d, v in variants["moved"]["oracle"]["returns"].items()}, window)
    assert expected_gap > 1e-4  # the oracle's own gap is visible, not noise
    assert compounded["moved"] < compounded["base"]
    assert compounded["base"] - compounded["moved"] == pytest.approx(expected_gap, abs=1e-12)


def test_the_interior_curve_moves_with_the_joiner(variants: dict[str, dict[str, Any]]) -> None:
    interior = _window(_days(X_START, END), D_START, "2026-08-18")
    base, moved = variants["base"]["real"]["curve"], variants["moved"]["real"]["curve"]
    for d in interior:
        assert base[d] != moved[d], f"curve point {d} did not move with the joiner's window"
    for name, both in variants.items():
        for d in interior:
            assert both["real"]["curve"][d] == pytest.approx(float(both["oracle"]["curve"][d]), rel=1e-9), (
                name,
                d,
            )


def test_the_level_ratio_across_the_join_day_is_anchor_pinned(
    variants: dict[str, dict[str, Any]],
) -> None:
    """Why a level ratio across a join day is not a return.

    The ratio ``curve[08-19] / curve[08-01] - 1`` counts the joiner's capital ARRIVING (it has no
    level on 08-01) and both ends are anchor-bound: the base day holds key X alone, and the end
    level is D's anchor rolled back over days the change did not touch. The PROD +8.977% (book
    curve, 08-01 to 08-19) therefore could not move with key D's rows, while the flow-adjusted
    returns over 08-02..08-19 compounded to +4.2368% (CONTEXT D-03, PROD 2026-12-06).
    """
    base, moved = variants["base"]["real"]["curve"], variants["moved"]["real"]["curve"]
    assert base[BASE_DAY] == pytest.approx(moved[BASE_DAY], rel=1e-9)
    assert base[WIN_END] == pytest.approx(moved[WIN_END], rel=1e-9)
    ratio_base = base[WIN_END] / base[BASE_DAY] - 1.0
    ratio_moved = moved[WIN_END] / moved[BASE_DAY] - 1.0
    assert ratio_base == pytest.approx(ratio_moved, rel=1e-9)
    for name, both in variants.items():
        assert BASE_DAY not in both["oracle"]["e_d"]  # D has no level on the base day
        assert both["real"]["curve"][BASE_DAY] == pytest.approx(
            float(both["oracle"]["e_x"][BASE_DAY]), rel=1e-9
        ), name
    # The ratio counts D's arrival: it is far from the book's time-weighted return over the window.
    twr = _compound(variants["base"]["real"]["returns"], _window(_days(X_START, END), D_START, WIN_END))
    assert ratio_base - twr > 0.05


def test_returns_after_the_window_do_not_move(variants: dict[str, dict[str, Any]]) -> None:
    after = [d for d in _days(X_START, END) if d > WIN_END and d in variants["base"]["real"]["returns"]]
    assert len(after) == 108
    base, moved = variants["base"]["real"]["returns"], variants["moved"]["real"]["returns"]
    for d in after:
        assert base[d] == pytest.approx(moved[d], abs=1e-12), d
