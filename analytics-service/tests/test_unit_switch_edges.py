"""Phase 261 UNITSWITCHEDGES plan 05 — the builder edges of ``build_switched_series``: R3-07 (the
mixed days are estimated from holdings), R3-04 (a first mark on a mixed day is not read as 0 %) and
R3-05 (a flow moved into the first mark counts on the mark day in the early run).

The CONTEXT rules these arms pin, quoted:

* R3-07 (founder, 2026-12-01, "Estimate from holdings"): on each mixed day ``d`` the USD run rolls
  back through, the unbooked move ``U_d = qty(d-1) x (close_d - close_{d-1})`` is added to the
  booked P&L, ``qty(d-1)`` being the spot coin value of the holdings row for the end of ``d-1``
  divided by that day's close. All or nothing per run: one missing value or close withholds the
  whole span by name and raises ``mixed_days_unvalued``.
* R3-04: when the first mark falls on a mixed day and the run is NOT estimated, that mark day is
  withheld too, so ``apply_marks`` pins the mark and the next mark chains from it.
* R3-05: the amount ``placed_flow_instants`` moves into the first mark counts as a flow ON the
  first mark in the early run.

ORACLE DISCIPLINE (as in ``test_unit_switch_series.py``): every expected return is computed from the
scenario's TRUE NAV path written in this file (``_r3_true_nav``, ``_r305_true_nav``), never read
back from the builder. The snapshot-drift arm pins the documented approximation exactly, against
levels perturbed by an amount derived from the scenario.

Fixtures use round illustrative values only (T-256-02): no real amount or account figure.

PROOF-01 (named neuters of ``services/unit_switch_series.py``, each restored from a byte backup and
re-run GREEN; recorded in the plan's SUMMARY):

| neuter | edit | the arms that must go RED |
|--------|------|---------------------------|
| N1 | every span day forced to fail the estimate | ``estimate_no_marks``, ``first_mark_on_a_mixed_day_estimated`` |
| N2 | the R3-04 cut back to ``< first_mark`` | ``first_mark_on_a_mixed_day_not_estimated`` |
| N3 | the moved flow dropped from the early run | ``deposit_before_first_mark_counts``, ``deposit_before_first_mark_on_s`` |

Run: cd analytics-service && python3 -m pytest tests/test_unit_switch_edges.py -x
"""
from __future__ import annotations

import copy
from datetime import datetime, timezone
from typing import Any

import pandas as pd
import pytest

from services.external_flows import ExternalFlow, FlowInstant
from services.nav_marks_apply import AppliedMark, apply_marks
from services.unit_switch import SplitPnl, UnitSwitch
from services.unit_switch_series import SwitchedSeries
from tests.test_unit_switch_series import _build, _by_day, _closes, _ok, _r2_build, _r2_marks

_R3_S = "2026-11-20"
_R3_SWITCH = UnitSwitch(coin="BTC", last_usd_day=_R3_S, first_coin_return_day="2026-11-21")
_R3_FIRST_COIN_BILL = "2026-11-14"  # the day the coin first shows in the bills (mixed days follow it)
_R3_C0 = 90000.0
_R3_STABLE_PNL = 100.0
_R3_MIXED = tuple(f"2026-11-{n:02d}" for n in range(15, 21))


def _day(n: int) -> str:
    return f"2026-11-{n:02d}"


def _r3_close(n: int) -> float:
    """BTC rises 1.67% a day from 11-14 to 11-19, flat afterwards (and before)."""
    return _R3_C0 * 1.0167 ** (min(max(n, 14), 19) - 14)


def _r3_closes(drop: tuple[str, ...] = ()) -> pd.Series:
    return _closes({_day(n): _r3_close(n) for n in range(1, 27)}, drop=drop)


def _r3_qty(nav14: float) -> float:
    """The BTC quantity bought with 75 % of the NAV at the end of 11-14."""
    return 0.75 * nav14 / _r3_close(14)


def _r3_true_nav(n: int) -> float:
    """The TRUE USD NAV at the end of day ``n`` of the 256 round-3 fixture: 10,000 at the end of 11-13,
    +100 stable P&L a day 11-06..11-14 (so 10,100 at the end of 11-14), 75 % of that NAV bought into
    BTC at the end of 11-14 (cash is held, no P&L after 11-14, closes flat after 11-19). Written
    from the scenario, never read back from the builder."""
    if n <= 13:
        return 10000.0 - _R3_STABLE_PNL * (13 - n)
    nav14 = 10000.0 + _R3_STABLE_PNL
    return 0.25 * nav14 + _r3_qty(nav14) * _r3_close(n)


def _r3_return(n: int) -> float:
    """The true USD return of day ``n``: (nav(n) - nav(n-1)) / nav(n-1)."""
    return (_r3_true_nav(n) - _r3_true_nav(n - 1)) / _r3_true_nav(n - 1)


def _r3_values(*, scale: float = 1.0) -> dict[str, float]:
    """``coin_value_by_eod``: the coin's spot value at the end of each day, ``scale`` x the day's
    close times the quantity (1.0 = valued at the close). 0.0 on the USDT-only days 11-05..11-13: a
    present day with no coin is a zero holding."""
    qty = _r3_qty(_r3_true_nav(14))
    values = {_day(n): 0.0 for n in range(5, 14)}
    values.update({_day(n): qty * _r3_close(n) * scale for n in range(14, 20)})
    return values


def _r3_split() -> SplitPnl:
    return SplitPnl(
        usd_by_day={_day(n): _R3_STABLE_PNL for n in range(6, 15)}, coin_by_day={}
    )


def _r3_build(**overrides: Any) -> SwitchedSeries | str:
    kwargs: dict[str, Any] = {
        "switch": _R3_SWITCH,
        "split": _r3_split(),
        # The live equity is the true NAV at S; the price is the flat close of S, so the coin base
        # level times the close of S is exactly that NAV.
        "anchor_usd": _r3_true_nav(20),
        "anchor_price": _r3_close(26),
        "closes": _r3_closes(),
        "usd_full_history": True,
        "mixed_from_day": _R3_FIRST_COIN_BILL,
    }
    kwargs.update(overrides)
    return _build(**kwargs)


# ---------------------------------------------------------------------------
# Task 1: the tracer, R3-07 through the real builder against the independent NAV oracle.
# ---------------------------------------------------------------------------


def test_estimate_no_marks_every_usd_day_equals_the_true_return() -> None:
    """With no mark before the coin and a holdings value for every needed day, the mixed days carry
    the estimated unbooked move, so every USD day 11-06..11-20 equals its TRUE return (the NAV path
    above), the headline included, and the mixed days are named as estimated, none withheld."""
    result = _ok(_r3_build(coin_value_by_eod=_r3_values()))
    usd = _by_day(result.usd_returns)
    headline = _by_day(result.headline)
    for n in range(6, 21):
        assert usd[_day(n)] == pytest.approx(_r3_return(n), abs=1e-12), _day(n)
        assert headline[_day(n)] == pytest.approx(_r3_return(n), abs=1e-12), _day(n)
    assert result.estimated_days == _R3_MIXED
    assert result.withheld_days == ()
    assert "mixed_days_unvalued" not in result.meta


def _without(day: str) -> dict[str, float]:
    values = _r3_values()
    del values[day]
    return values


@pytest.mark.parametrize(
    "overrides",
    [
        pytest.param({}, id="no_coin_values_at_all"),
        pytest.param({"coin_value_by_eod": _without("2026-11-17")}, id="the_end_of_11_17_missing"),
        pytest.param(
            {"coin_value_by_eod": _r3_values(), "closes": _r3_closes(drop=("2026-11-16",))},
            id="the_close_of_11_16_missing",
        ),
    ],
)
def test_estimate_needs_every_span_day_and_otherwise_withholds_the_run_and_flags_it(
    overrides: dict[str, Any],
) -> None:
    """All or nothing per run: one unknown move makes every earlier level unknown, so a missing
    value or close withholds EVERY mixed day (never only the missing one), makes no estimate and
    flags ``mixed_days_unvalued`` with ``complete_with_warnings``."""
    result = _ok(_r3_build(**overrides))
    usd = _by_day(result.usd_returns)
    assert result.withheld_days == _R3_MIXED
    for day in _R3_MIXED:
        assert pd.isna(usd[day]), day
    assert result.meta.get("mixed_days_unvalued") is True
    assert result.meta["computation_status_hint"] == "complete_with_warnings"
    assert result.estimated_days == ()


def test_estimate_reads_a_present_day_without_the_coin_as_a_zero_holding() -> None:
    """The end of 11-16 holds no coin (a present day, value 0.0): that is a legitimate zero holding,
    so the run is still estimated and nothing is withheld, and the move of 11-17 is estimated as
    ``U_17 = 0``. The expected returns come from the levels of the scenario with that one move left
    out: every level before 11-17 is higher by the move the zero holding leaves out."""
    values = _r3_values()
    values["2026-11-16"] = 0.0
    result = _ok(_r3_build(coin_value_by_eod=values))
    assert result.estimated_days == _R3_MIXED
    assert result.withheld_days == ()
    left_out = _r3_qty(_r3_true_nav(14)) * (_r3_close(17) - _r3_close(16))

    def level(n: int) -> float:
        return _r3_true_nav(n) + (left_out if n <= 16 else 0.0)

    usd = _by_day(result.usd_returns)
    for n in range(6, 21):
        expected = (level(n) - level(n - 1)) / level(n - 1)
        assert usd[_day(n)] == pytest.approx(expected, abs=1e-12), _day(n)


def test_estimate_never_mutates_the_booked_split() -> None:
    """``U_d`` is an estimate, not booked P&L: it is added to a COPY of the run's P&L, so the split
    the key mode reads its day P&L from is unchanged."""
    split = _r3_split()
    before = copy.deepcopy(split.usd_by_day)
    coin_before = copy.deepcopy(split.coin_by_day)
    _ok(_r3_build(split=split, coin_value_by_eod=_r3_values()))
    assert split.usd_by_day == before
    assert split.coin_by_day == coin_before


# ---------------------------------------------------------------------------
# Task 2: a first mark on a mixed day (R3-04), the snapshot-drift oracle, no day created, and the
# founder shape untouched.
# ---------------------------------------------------------------------------


def _read_at(n: int) -> datetime:
    """The mark of day ``n`` is read at 05:30Z on the next day."""
    return datetime(2026, 11, n + 1, 5, 30, tzinfo=timezone.utc)


def _r3_marks(first: int) -> tuple[dict[str, float], dict[str, datetime], list[AppliedMark]]:
    """Marks 11-``first``..11-20 at the TRUE NAV, their read times, and the ``AppliedMark`` list."""
    days = range(first, 21)
    levels = {_day(n): _r3_true_nav(n) for n in days}
    read = {_day(n): _read_at(n) for n in days}
    applied = [AppliedMark(_day(n), _r3_true_nav(n), 0.0, _read_at(n)) for n in days]
    return levels, read, applied


def _applied(result: SwitchedSeries, marks: list[AppliedMark]) -> dict[str, float]:
    """``apply_marks`` over the builder's headline (how the derive applies the stored marks)."""
    return _by_day(apply_marks(result.headline, {}, marks).returns)


def test_first_mark_on_a_mixed_day_estimated_regime_equals_the_true_return() -> None:
    """Marks begin on 11-17, a mixed day, and the holdings are complete: the early run carries the
    estimate through the mark day, so after the marks every day 11-06..11-20 equals its true return
    (11-17 included: on the Phase 256 code it read +0.00000 % against a true +1.26 %)."""
    levels, read, applied = _r3_marks(17)
    result = _ok(
        _r3_build(coin_value_by_eod=_r3_values(), usd_marks=levels, usd_marks_read_at=read)
    )
    marked = _applied(result, applied)
    for n in range(6, 21):
        assert marked[_day(n)] == pytest.approx(_r3_return(n), abs=1e-12), _day(n)
    assert result.estimated_days == ("2026-11-15", "2026-11-16", "2026-11-17")
    assert result.withheld_days == ()


def test_first_mark_on_a_mixed_day_a_value_missing_after_the_mark_does_not_matter() -> None:
    """The end of 11-17 is needed only for 11-18, which the marks own: with the first mark on 11-17
    the run is still estimated, with the same figures."""
    levels, read, applied = _r3_marks(17)
    result = _ok(
        _r3_build(
            coin_value_by_eod=_without("2026-11-17"), usd_marks=levels, usd_marks_read_at=read
        )
    )
    marked = _applied(result, applied)
    for n in range(6, 21):
        assert marked[_day(n)] == pytest.approx(_r3_return(n), abs=1e-12), _day(n)
    assert result.estimated_days == ("2026-11-15", "2026-11-16", "2026-11-17")
    assert result.withheld_days == ()


def test_first_mark_on_a_mixed_day_not_estimated_withholds_the_mark_day_and_the_next_mark_chains() -> None:
    """No holdings: the call has the Phase 256 signature (the read times go only into the
    ``AppliedMark`` list). The mark day 11-17 is withheld with 11-15 and 11-16 (R3-04: on the
    Phase 256 code it was not withheld and read +0.00000 %), the mark pins its level with no return
    row, and the next mark chains from it, so 11-18..11-20 equal their true returns."""
    levels, _read, applied = _r3_marks(17)
    result = _ok(_r3_build(usd_marks=levels))
    assert result.withheld_days == ("2026-11-15", "2026-11-16", "2026-11-17")
    headline = _by_day(result.headline)
    for day in result.withheld_days:
        assert pd.isna(headline[day]), day
    assert result.meta.get("mixed_days_unvalued") is True
    marked = _applied(result, applied)
    assert pd.isna(marked.get(_day(17), float("nan")))
    for n in (18, 19, 20):
        assert marked[_day(n)] == pytest.approx(_r3_return(n), abs=1e-12), _day(n)


def test_estimate_snapshot_drift_is_the_documented_approximation() -> None:
    """The holdings are snapshots valued at their own price: here 0.2 % above each day's close. The
    quantity is then 1.002 x the true one, so ``U'_d = 1.002 U_d`` and every level before day ``e``
    is lower by ``0.002 x qty x (close(20) - close(max(e, 14)))`` (``U'_k - U_k = 0.002 x qty x
    (close_k - close_{k-1})`` summed from ``e + 1`` to S). The returns equal those perturbed levels'
    returns exactly, and the approximation is real: a day differs from the true return."""
    qty = _r3_qty(_r3_true_nav(14))
    result = _ok(_r3_build(coin_value_by_eod=_r3_values(scale=1.002)))

    def level(e: int) -> float:
        return _r3_true_nav(e) - 0.002 * qty * (_r3_close(20) - _r3_close(max(e, 14)))

    usd = _by_day(result.usd_returns)
    for n in range(6, 21):
        expected = (level(n) - level(n - 1)) / level(n - 1)
        assert usd[_day(n)] == pytest.approx(expected, abs=1e-12), _day(n)
    assert max(abs(usd[_day(n)] - _r3_return(n)) for n in range(6, 21)) > 1e-9


def test_estimate_creates_no_day_before_the_run() -> None:
    """Phase 262: no day older than the bills reach is rebuilt. The run starts on 11-17; the estimate
    works on that run's own days, so it adds no earlier day and names none."""
    split = SplitPnl(usd_by_day={"2026-11-17": 50.0, "2026-11-18": 50.0}, coin_by_day={})
    plain = _ok(_r3_build(split=split, bills_from_day="2026-11-17"))
    estimated = _ok(
        _r3_build(split=split, bills_from_day="2026-11-17", coin_value_by_eod=_r3_values())
    )
    first = _iso_days(plain.usd_returns)[0]
    assert _iso_days(estimated.usd_returns)[0] == first
    assert estimated.estimated_days
    assert all(day >= first for day in estimated.estimated_days)
    assert _iso_days(estimated.usd_returns) == _iso_days(plain.usd_returns)


def _iso_days(series: pd.Series) -> list[str]:
    return [ts.date().isoformat() for ts in pd.DatetimeIndex(series.index)]


def test_founder_shape_inputs_do_not_move_the_builder() -> None:
    """The founder's shape: the first mark (11-08) precedes the move (SC-2). The new inputs, given in
    full, change nothing: every output is byte-equal to the call that omits them."""
    base = _ok(_r2_build(usd_marks=_r2_marks(8), mixed_from_day="2026-11-14"))
    with_inputs = _ok(
        _r2_build(
            usd_marks=_r2_marks(8),
            mixed_from_day="2026-11-14",
            coin_value_by_eod=_r3_values(),
            flow_instants=(),
            usd_marks_read_at={_day(n): _read_at(n) for n in range(8, 21)},
        )
    )
    pd.testing.assert_series_equal(base.headline, with_inputs.headline, check_exact=True)
    pd.testing.assert_series_equal(base.usd_returns, with_inputs.usd_returns, check_exact=True)
    assert base.withheld_days == with_inputs.withheld_days
    assert base.unpriced_days == with_inputs.unpriced_days
    assert base.meta == with_inputs.meta
    assert base.estimated_days == () and with_inputs.estimated_days == ()


# ---------------------------------------------------------------------------
# Task 3: a flow moved into the first mark counts on the mark day in the early run (R3-05).
# ---------------------------------------------------------------------------

_DEPOSIT = 500.0


def _ms(n: int, hour: int, minute: int = 0) -> int:
    """Epoch milliseconds of ``2026-11-{n}`` at hour:minute UTC."""
    return int(datetime(2026, 11, n, hour, minute, tzinfo=timezone.utc).timestamp() * 1000)


def _r305_true_nav(n: int) -> float:
    """The TRUE NAV at the end of day ``n`` when a 500 deposit is made at 03:00Z on 11-09: 9,200 at the
    end of 11-05, +100 a day to 11-14, +500 from 11-09; from the end of 11-14, 75 % of that NAV in
    BTC as in ``_r3_true_nav``. Written from the scenario, never read back from the builder."""
    if n <= 14:
        return 9200.0 + 100.0 * (n - 5) + (_DEPOSIT if n >= 9 else 0.0)
    nav14 = _r305_true_nav(14)
    return 0.25 * nav14 + _r3_qty(nav14) * _r3_close(n)


def _r305_return(n: int) -> float:
    return (_r305_true_nav(n) - _r305_true_nav(n - 1)) / _r305_true_nav(n - 1)


def _r305_marks() -> tuple[dict[str, float], list[AppliedMark]]:
    """Marks 11-08..11-20, each read at 05:30Z the next day. The 11-08 mark is read AFTER the deposit
    (03:00Z on 11-09), so it holds the deposit; later marks hold the true NAV."""
    levels = {_day(n): _r305_true_nav(n) for n in range(8, 21)}
    levels[_day(8)] += _DEPOSIT
    applied = [AppliedMark(day, level, 0.0, _read_at(int(day[-2:]))) for day, level in levels.items()]
    return levels, applied


def _r305_build(*, instants: list[FlowInstant], **overrides: Any) -> SwitchedSeries:
    levels, _applied_marks = _r305_marks()
    kwargs: dict[str, Any] = {
        "anchor_usd": _r305_true_nav(20),
        "usd_marks": levels,
        "external_flows": [ExternalFlow("2026-11-09", _DEPOSIT)],
        "flow_instants": instants,
        "usd_marks_read_at": {_day(n): _read_at(n) for n in range(8, 21)},
    }
    kwargs.update(overrides)
    return _ok(_r3_build(**kwargs))


_DEPOSIT_AT_03Z = [FlowInstant(_ms(9, 3), "2026-11-09", _DEPOSIT)]


def test_deposit_before_first_mark_counts_on_the_mark_day_in_the_early_run() -> None:
    """The 11-08 mark was read at 05:30Z on 11-09, after the 03:00Z deposit, so the deposit is inside
    the mark. ``apply_marks`` moves it into 11-08, so the early run must count it on 11-08 too:
    otherwise every earlier level is rolled back by a deposit that was never there and the returns
    before 11-08 read 1.03 % where the truth is 1.09 %. Only the early run changes."""
    _levels, applied = _r305_marks()
    result = _r305_build(instants=_DEPOSIT_AT_03Z)
    usd = _by_day(result.usd_returns)
    assert usd[_day(6)] == pytest.approx(100.0 / 9200.0, abs=1e-12)
    assert usd[_day(7)] == pytest.approx(100.0 / 9300.0, abs=1e-12)
    for n in (6, 7):
        assert usd[_day(n)] == pytest.approx(_r305_return(n), abs=1e-12)

    flows = {"2026-11-09": _DEPOSIT}
    marked = _by_day(apply_marks(result.headline, flows, applied, flow_instants=_DEPOSIT_AT_03Z).returns)
    assert marked[_day(8)] == pytest.approx(100.0 / _r305_true_nav(7), abs=1e-12)

    without = _r305_build(instants=[])
    marked_without = _by_day(
        apply_marks(without.headline, flows, applied, flow_instants=_DEPOSIT_AT_03Z).returns
    )
    for n in range(9, 21):
        assert marked[_day(n)] == marked_without[_day(n)], _day(n)


def test_deposit_before_first_mark_after_the_read_stays_on_its_own_day() -> None:
    """A deposit at 12:00Z on 11-09 is made AFTER the 11-08 mark's read (05:30Z), so rule 10 moves
    nothing: the builder's output is byte-equal to the build without flow instants."""
    late = [FlowInstant(_ms(9, 12), "2026-11-09", _DEPOSIT)]
    levels, _applied_marks = _r305_marks()
    levels[_day(8)] = _r305_true_nav(8)  # read before the deposit: it holds no deposit
    with_instants = _r305_build(instants=late, usd_marks=levels)
    without = _r305_build(instants=[], usd_marks=levels)
    pd.testing.assert_series_equal(with_instants.usd_returns, without.usd_returns, check_exact=True)
    pd.testing.assert_series_equal(with_instants.headline, without.headline, check_exact=True)


def test_deposit_before_first_mark_with_no_read_time_moves_nothing() -> None:
    """A mark with no read time moves nothing (``placed_flow_instants``): byte-equal to no instants."""
    with_instants = _r305_build(instants=_DEPOSIT_AT_03Z, usd_marks_read_at=None)
    without = _r305_build(instants=[], usd_marks_read_at=None)
    pd.testing.assert_series_equal(with_instants.usd_returns, without.usd_returns, check_exact=True)
    pd.testing.assert_series_equal(with_instants.headline, without.headline, check_exact=True)


def test_deposit_before_first_mark_on_s_counts_on_s() -> None:
    """The only mark is on S (11-20, read 05:30Z on 11-21 holding the 500 deposited at 03:00Z on
    11-21). The deposit is dated 11-21, a coin-side flow, and rule 10 moves it onto S, so the USD
    early run counts it on S and every USD day equals the round-3 true return; the coin segment is
    unchanged by the moved flow."""
    kwargs: dict[str, Any] = {
        "anchor_usd": _r3_true_nav(20) + _DEPOSIT,
        "external_flows": [ExternalFlow("2026-11-21", _DEPOSIT)],
        "usd_marks": {_day(20): _r3_true_nav(20) + _DEPOSIT},
        "usd_marks_read_at": {_day(20): _read_at(20)},
        "coin_value_by_eod": _r3_values(),
    }
    instants = [FlowInstant(_ms(21, 3), "2026-11-21", _DEPOSIT)]
    result = _ok(_r3_build(flow_instants=instants, **kwargs))
    usd = _by_day(result.usd_returns)
    for n in range(6, 21):
        assert usd[_day(n)] == pytest.approx(_r3_return(n), abs=1e-12), _day(n)
    assert result.estimated_days == _R3_MIXED
    without = _ok(_r3_build(flow_instants=[], **kwargs))
    pd.testing.assert_series_equal(result.coin_returns, without.coin_returns, check_exact=True)
    pd.testing.assert_series_equal(result.coin_nav_levels, without.coin_nav_levels, check_exact=True)
