"""Phase 261 UNITSWITCHEDGES SC-2: the founder's switched OKX account does not move.

The CONTEXT [SC-2] decision, verbatim: "A regression arm on the measured shape (marks from before
the coin, S = 11-20, the 256 founder fixture) asserting the headline and unit_segments are byte-equal
before and after the phase".

Every other plan of this phase changes the unit-switch seam (``build_switched_series``,
``_unit_segments_payload``, ``_read_stored_unit_segments``, ``_book_switched_series``). The founder's
account is the one real switched account, and its first mark predates the move, so by design none of
the new rules reaches it. This module turns that design claim into a gate.

Why the MIXED shape and not the default founder harness: the default ``founder_bills`` put S on the
first coin-bill day, so its mixed span is empty. With no mixed days every regime change would leave
it untouched and the pin would watch nothing. The shape pinned here is the measured one: marks that
begin before the first coin bill (daily from day -15), a mixed stretch (75 % BTC from the end of day
-14), and S (the persistent majority) on day -8.

Comparison rule (RESEARCH Pitfall 2, the additive keys): the csv rows, both segments' returns and
from/to days, ``unpriced_days`` and ``withheld_days`` are pinned. The record must equal the captured
record AFTER removing exactly the additive keys ``mixed_from_day`` and ``account_binding`` (the phase
adds them to the record), and ``estimated_days`` must be ABSENT (it is present-only, and the founder
shape estimates nothing).

Where the literals came from: captured ONCE, on 2026-12-01, on the merge-base code (the Phase 256
seam as it stands on main, no production file or harness change on the branch), by a throwaway
script that imports the private input builders below and prints the views as ``repr`` literals.
They are never regenerated: a red pin after a later plan is a regression in that plan's code.

The pin OWNS its inputs. The mixed holdings rows, the marks and the builder-level R2 inputs are
restated privately here (nothing is imported from ``test_okx_unit_switch_derive`` or
``test_unit_switch_series``), so a later edit to those files cannot move the pin. The shared harness
``tests/fixtures/okx_unit_switch_derive_harness.py`` is imported by name and never edited.

Floats are compared to 12 significant digits (``pytest.approx(rel=1e-12, abs=1e-15)``): the capture
ran on Python 3.14 / pandas 3.0.1 and CI runs Python 3.12 / pandas 3.0.3. Every day list, day set,
key set and count is compared exactly. Every amount is a round synthetic literal (T-256-02).

PROOF-01 (recorded in the SUMMARY; the backup is restored with ``cp``, ``cmp`` silent):

- N1 (the early run) in ``services/unit_switch_series.py`` replace ``if first_mark is not None:`` with
  ``if False:``: the founder's pre-mark USD days roll back from S over booked P&L alone ("about half"
  their true figures). All three pins go RED by assertion.
- N-SC2 (the phase's own neuter: the estimate admitted for the founder shape) is run by plan 07,
  once the estimate gate exists.
"""
from __future__ import annotations

import math
import re
from datetime import date
from typing import Any

import pandas as pd
import pytest

from services.job_worker import DispatchOutcome
from services.nav_marks import StoredMark
from services.unit_switch import SplitPnl, UnitSwitch
from services.unit_switch_series import SwitchedSeries, build_switched_series
from tests.fixtures.okx_unit_switch_derive_harness import (
    Calendar,
    SwitchedDeriveCapture,
    founder_bills,
    founder_balance_details,
    founder_closes,
    run_switched_derive,
)

_APPROX = {"rel": 1e-12, "abs": 1e-15}
_ISO_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_ISO_STAMP = re.compile(r"^(\d{4}-\d{2}-\d{2})(T.*)$")
# The keys Phase 261 adds to the record: removed from the live record before the comparison.
_ADDITIVE = ("mixed_from_day", "account_binding")


# --- comparison helpers -----------------------------------------------------------------------------


def _offset(cal: Calendar, iso_day: str) -> int:
    """Days back from today (an ISO UTC day -> a positive int; the calendar is wall-clock relative)."""
    return (cal.today - date.fromisoformat(iso_day)).days


def _to_offsets(cal: Calendar, value: Any) -> Any:
    """Recursive: ISO day strings (values and dict keys) become offsets, an ISO timestamp keeps its
    time of day behind the day's offset (``"7T05:30:00+00:00"``), everything else is unchanged."""
    if isinstance(value, str) and _ISO_DAY.match(value):
        return _offset(cal, value)
    if isinstance(value, str) and (stamp := _ISO_STAMP.match(value)):
        return f"{_offset(cal, stamp.group(1))}{stamp.group(2)}"
    if isinstance(value, dict):
        return {_to_offsets(cal, k): _to_offsets(cal, v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_to_offsets(cal, v) for v in value]
    return value


def _assert_close(actual: Any, expected: Any, path: str = "") -> None:
    """Recursive equality: dict key sets exact, list lengths exact, floats approx, rest ``==``."""
    if isinstance(expected, dict):
        assert isinstance(actual, dict), f"{path}: {type(actual).__name__} is not a dict"
        assert set(actual) == set(expected), (
            f"{path}: keys differ, only-live={sorted(set(actual) - set(expected), key=str)}, "
            f"only-captured={sorted(set(expected) - set(actual), key=str)}"
        )
        for key in expected:
            _assert_close(actual[key], expected[key], f"{path}.{key}")
    elif isinstance(expected, (list, tuple)):
        assert isinstance(actual, (list, tuple)), f"{path}: {type(actual).__name__} is not a list"
        assert len(actual) == len(expected), f"{path}: {len(actual)} items, captured {len(expected)}"
        for i, (a, e) in enumerate(zip(actual, expected, strict=True)):
            _assert_close(a, e, f"{path}[{i}]")
    elif isinstance(expected, float):
        assert isinstance(actual, (int, float)) and not isinstance(actual, bool), f"{path}: {actual!r}"
        assert actual == pytest.approx(expected, **_APPROX), f"{path}: {actual!r} != {expected!r}"
    else:
        assert actual == expected, f"{path}: {actual!r} != {expected!r}"


# --- the private inputs (the measured mixed shape) --------------------------------------------------


def _founder_mixed_holdings(cal: Calendar) -> list[dict[str, Any]]:
    """USDT only to the end of day -15, 75 % BTC (BTC 75000, USDT 25000) from the end of day -14 to
    the end of day -9, 99.7 % BTC (BTC 99700, USDT 300) from the end of day -8 on. Each row is stamped
    ``asof`` one day later. With ``founder_bills`` that gives S = day -8 and first coin bill day -14."""
    rows: list[dict[str, Any]] = []

    def put(back: int, btc: float, usdt: float) -> None:
        asof = cal.day(back - 1)
        if btc:
            rows.append({"symbol": "BTC", "value_usd": str(btc), "asof": asof, "holding_type": "spot"})
        rows.append({"symbol": "USDT", "value_usd": str(usdt), "asof": asof, "holding_type": "spot"})

    for back in range(20, 14, -1):
        put(back, 0.0, 100_000.0)
    for back in range(14, 8, -1):
        put(back, 75_000.0, 25_000.0)
    for back in range(8, 0, -1):
        put(back, 99_700.0, 300.0)
    return rows


def _founder_marks(cal: Calendar) -> list[StoredMark]:
    """One USD mark per day from day -15 to day -8, read the next UTC day at 05:30Z (the derive's real
    read time): the first mark (day -15) precedes the first coin bill (day -14), the founder's order."""
    return [
        StoredMark(
            mark_day=cal.day(back),
            marked_at=f"{cal.day(back - 1)}T05:30:00+00:00",
            venue="okx",
            nav_usd=100_000.0 + 10.0 * (15 - back),
            open_pnl_usd=0.0,
            nav_native=None,
            native_unit=None,
        )
        for back in range(15, 7, -1)
    ]


async def _run(cal: Calendar, *, key_mode: bool) -> SwitchedDeriveCapture:
    run = await run_switched_derive(
        cal=cal,
        key_mode=key_mode,
        bills=founder_bills(cal),
        balance_details=founder_balance_details(),
        closes=founder_closes(cal),
        holdings_rows=_founder_mixed_holdings(cal),
        marks=_founder_marks(cal),
    )
    assert run.result is not None and run.result.outcome == DispatchOutcome.DONE, run.result
    return run


def _csv_rows_by_offset(cal: Calendar, run: SwitchedDeriveCapture) -> dict[int, float]:
    return {_offset(cal, r["date"]): r["daily_return"] for r in run.csv_rows}


def _without_additive(record: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in record.items() if k not in _ADDITIVE}


def _key_view(cal: Calendar, run: SwitchedDeriveCapture) -> dict[str, Any]:
    """The key payload as pinned: ``unit_segments`` minus the additive keys, ``nav_mark.marked_at``
    (the wall clock at the derive, the one clock-derived value) removed, days as offsets."""
    payload = _key_payload(run)
    payload["unit_segments"] = _without_additive(payload["unit_segments"])
    payload["nav_mark"] = {k: v for k, v in payload["nav_mark"].items() if k != "marked_at"}
    return _to_offsets(cal, payload)


def _key_payload(run: SwitchedDeriveCapture) -> dict[str, Any]:
    (row,) = [
        payload
        for name, payload, _conflict in run.upserts
        if name == "allocator_equity_derived" and str(payload["kind"]).startswith("key_inputs:")
    ]
    assert row["kind"] == "key_inputs:key-sw"
    return dict(row["payload"])


# --- the private builder-level inputs (the round-2 review's "first mark before the coin" shape) -----

_R2_S = "2026-11-20"
_R2_SWITCH = UnitSwitch(coin="BTC", last_usd_day=_R2_S, first_coin_return_day="2026-11-21")
_R2_FIRST_COIN_BILL = "2026-11-14"
_R2_C0 = 90000.0
_R2_STABLE_PNL = 100.0
_R2_LATEST = "2026-11-26"


def _r2_close(day: int) -> float:
    """BTC rises 1.67 % a day from 11-14 to 11-19, flat afterwards (and before)."""
    return _R2_C0 * 1.0167 ** (min(max(day, 14), 19) - 14)


def _r2_closes() -> pd.Series:
    days = [f"2026-11-{n:02d}" for n in range(1, 27)]
    return pd.Series(
        [_r2_close(n) for n in range(1, 27)],
        index=pd.DatetimeIndex([pd.Timestamp(d) for d in days]).as_unit("us"),
        dtype="float64",
    )


def _r2_true_nav(day: int) -> float:
    """The TRUE USD NAV at the end of ``day``: 10,000 at the end of 11-13 and +100 stable P&L a day;
    from the end of 11-14, 75 % of that day's NAV is BTC (bought with cash), which then follows the
    close. Written from the scenario, never read back from the builder."""
    if day <= 13:
        return 10000.0 - _R2_STABLE_PNL * (13 - day)
    nav14 = 10000.0 + _R2_STABLE_PNL
    qty = 0.75 * nav14 / _r2_close(14)
    cash = 0.25 * nav14 + _R2_STABLE_PNL * (day - 14)
    return cash + qty * _r2_close(day)


def _r2_result() -> SwitchedSeries:
    result = build_switched_series(
        switch=_R2_SWITCH,
        split=SplitPnl(
            usd_by_day={f"2026-11-{n:02d}": _R2_STABLE_PNL for n in range(6, 21)}, coin_by_day={}
        ),
        funding_rows=[],
        external_flows=[],
        anchor_usd=_r2_true_nav(20),
        anchor_price=_r2_close(26),
        open_unrealized_usd=0.0,
        closes=_r2_closes(),
        latest_close_day=_R2_LATEST,
        usd_full_history=False,
        usd_marks={f"2026-11-{n:02d}": _r2_true_nav(n) for n in range(8, 21)},
        mixed_from_day=_R2_FIRST_COIN_BILL,
    )
    assert isinstance(result, SwitchedSeries), f"refused: {result!r}"
    return result


def _series_by_day(series: pd.Series) -> dict[str, float | None]:
    """ISO day -> float, a NaN day -> ``None`` (a withheld day is part of the figure)."""
    out: dict[str, float | None] = {}
    for ts, value in series.items():
        v = float(value)
        out[pd.Timestamp(ts).date().isoformat()] = None if math.isnan(v) else v
    return out


def _builder_view(result: SwitchedSeries) -> dict[str, Any]:
    return {
        "headline": _series_by_day(result.headline),
        "usd_returns": _series_by_day(result.usd_returns),
        "coin_returns": _series_by_day(result.coin_returns),
        "unpriced_days": list(result.unpriced_days),
        "withheld_days": list(result.withheld_days),
        "coin_base_day": result.coin_base_day,
        "meta": dict(result.meta),
    }


# --- the captured literals (2026-12-01, merge-base code; never regenerated) -------------------------

_STRATEGY_ROWS = {8: 9.994003597841295e-05,
                  9: 9.995002498750625e-05,
                  10: 9.996001599360256e-05,
                  11: 9.997000899730081e-05,
                  12: 9.998000399920016e-05,
                  13: 9.999000099990002e-05,
                  14: 0.0001,
                  15: 0.0,
                  16: 3.50012250428765e-05,
                  17: 0.0,
                  18: 9.00112514064258e-05}

_STRATEGY_RECORD = {'version': 1,
                    'key_binding': '1142eb84384688a57d62d85c9e83a0e404a21677819b1061b75649ecee8b9502',  # gitleaks:allow (sha256 of synthetic test ids, not a credential)
                    'segments': [{'unit': 'USD',
                                  'from_day': 18,
                                  'to_day': 8,
                                  'returns': [{'date': 18, 'value': 9.00112514064258e-05},
                                              {'date': 17, 'value': 0.0},
                                              {'date': 16, 'value': 3.50012250428765e-05},
                                              {'date': 15, 'value': 0.0},
                                              {'date': 14, 'value': 0.0001},
                                              {'date': 13, 'value': 9.999000099990002e-05},
                                              {'date': 12, 'value': 9.998000399920016e-05},
                                              {'date': 11, 'value': 9.997000899730081e-05},
                                              {'date': 10, 'value': 9.996001599360256e-05},
                                              {'date': 9, 'value': 9.995002498750625e-05},
                                              {'date': 8, 'value': 9.994003597841295e-05}]},
                                 {'unit': 'BTC',
                                  'base_day': 8,
                                  'from_day': 7,
                                  'to_day': 1,
                                  'returns': [{'date': 7, 'value': 0.0},
                                              {'date': 6, 'value': 0.0},
                                              {'date': 5, 'value': 0.0},
                                              {'date': 4, 'value': 0.0},
                                              {'date': 3, 'value': 0.0},
                                              {'date': 2, 'value': 0.0},
                                              {'date': 1, 'value': 0.0}]}],
                    'unpriced_days': [],
                    'withheld_days': []}

_STRATEGY_FLAG_KEYS = ('csv_source',
                       'last_success_snapshot',
                       'marks_covered_from',
                       'marks_since',
                       'marks_trailing_since',
                       'unit_switch')

_STRATEGY_FLAGS = {'csv_source': True,
                   'last_success_snapshot': None,
                   'marks_covered_from': 15,
                   'marks_since': 15,
                   'marks_trailing_since': 7,
                   'unit_switch': {'coin': 'BTC', 'last_usd_day': 8, 'first_coin_return_day': 7}}

_KEY_ROWS = {8: 9.994003597841295e-05,
             9: 9.995002498750625e-05,
             10: 9.996001599360256e-05,
             11: 9.997000899730081e-05,
             12: 9.998000399920016e-05,
             13: 9.999000099990002e-05,
             14: 0.0001,
             15: 0.0,
             16: 3.50012250428765e-05,
             17: 0.0,
             18: 9.00112514064258e-05}

_KEY_PAYLOAD_KEYS = ('anchor_asof',
                     'anchor_null_reason',
                     'anchor_usd',
                     'dropped_day_pnl',
                     'flows',
                     'marks_since',
                     'marks_trailing_since',
                     'nav_mark',
                     'priced_through',
                     'realized_terminal_day',
                     'realized_terminal_usd',
                     'segment_terminals',
                     'unit_segments',
                     'unpriced_days',
                     'venue')

_KEY_PAYLOAD = {'flows': [],
                'anchor_usd': 100070.0,
                'anchor_null_reason': None,
                'anchor_asof': '7T05:30:00+00:00',
                'venue': 'okx',
                'dropped_day_pnl': [],
                'priced_through': 8,
                'unpriced_days': [],
                'segment_terminals': [],
                'unit_segments': {'version': 1,
                                  'key_binding': 'd1b6b0f4dc8a1cf13b1d927b74650a9d9013c3fec3622100940f90b1113adc23',  # gitleaks:allow (sha256 of synthetic test ids, not a credential)
                                  'segments': [{'unit': 'USD',
                                                'from_day': 18,
                                                'to_day': 8,
                                                'returns': [{'date': 18, 'value': 9.00112514064258e-05},
                                                            {'date': 17, 'value': 0.0},
                                                            {'date': 16, 'value': 3.50012250428765e-05},
                                                            {'date': 15, 'value': 0.0},
                                                            {'date': 14, 'value': 0.0001},
                                                            {'date': 13, 'value': 9.999000099990002e-05},
                                                            {'date': 12, 'value': 9.998000399920016e-05},
                                                            {'date': 11, 'value': 9.997000899730081e-05},
                                                            {'date': 10, 'value': 9.996001599360256e-05},
                                                            {'date': 9, 'value': 9.995002498750625e-05},
                                                            {'date': 8, 'value': 9.994003597841295e-05}]},
                                               {'unit': 'BTC',
                                                'base_day': 8,
                                                'from_day': 7,
                                                'to_day': 1,
                                                'returns': [{'date': 7, 'value': 0.0},
                                                            {'date': 6, 'value': 0.0},
                                                            {'date': 5, 'value': 0.0},
                                                            {'date': 4, 'value': 0.0},
                                                            {'date': 3, 'value': 0.0},
                                                            {'date': 2, 'value': 0.0},
                                                            {'date': 1, 'value': 0.0}]}],
                                  'unpriced_days': [],
                                  'withheld_days': []},
                'realized_terminal_usd': 100070.0,
                'realized_terminal_day': 8,
                'nav_mark': {'mark_day': 1, 'nav_usd': 200000.0, 'open_pnl_usd': 0.0},
                'marks_since': 15,
                'marks_trailing_since': 7}

_BUILDER = {'headline': {'2026-11-06': 0.010869565217391304,
                         '2026-11-07': 0.010752688172043012,
                         '2026-11-08': 0.010638297872340425,
                         '2026-11-09': 0.009848341279899368,
                         '2026-11-10': 0.00975229732755456,
                         '2026-11-11': 0.00965810858105035,
                         '2026-11-12': 0.009565721801237876,
                         '2026-11-13': 0.009475085766750274,
                         '2026-11-14': 0.009386151179306659,
                         '2026-11-15': 0.009298870574299477,
                         '2026-11-16': 0.009213198236324532,
                         '2026-11-17': 0.009129090119337801,
                         '2026-11-18': 0.009046503771146078,
                         '2026-11-19': 0.008965398261959436,
                         '2026-11-20': 0.008885734116752867,
                         '2026-11-21': 0.0,
                         '2026-11-22': 0.0,
                         '2026-11-23': 0.0,
                         '2026-11-24': 0.0,
                         '2026-11-25': 0.0,
                         '2026-11-26': 0.0},
            'usd_returns': {'2026-11-06': 0.010869565217391304,
                            '2026-11-07': 0.010752688172043012,
                            '2026-11-08': 0.010638297872340425,
                            '2026-11-09': 0.009848341279899368,
                            '2026-11-10': 0.00975229732755456,
                            '2026-11-11': 0.00965810858105035,
                            '2026-11-12': 0.009565721801237876,
                            '2026-11-13': 0.009475085766750274,
                            '2026-11-14': 0.009386151179306659,
                            '2026-11-15': 0.009298870574299477,
                            '2026-11-16': 0.009213198236324532,
                            '2026-11-17': 0.009129090119337801,
                            '2026-11-18': 0.009046503771146078,
                            '2026-11-19': 0.008965398261959436,
                            '2026-11-20': 0.008885734116752867},
            'coin_returns': {'2026-11-21': 0.0,
                             '2026-11-22': 0.0,
                             '2026-11-23': 0.0,
                             '2026-11-24': 0.0,
                             '2026-11-25': 0.0,
                             '2026-11-26': 0.0},
            'unpriced_days': [],
            'withheld_days': [],
            'coin_base_day': '2026-11-20',
            'meta': {'used_heuristic_capital': False,
                     'balance_error': False,
                     'computation_status_hint': 'complete',
                     'series_completeness': 'fill_derived_unproven'}}


# --- the pins ---------------------------------------------------------------------------------------


async def test_founder_shape_strategy_derive_is_unchanged() -> None:
    cal = Calendar.now()
    run = await _run(cal, key_mode=False)

    _assert_close(_csv_rows_by_offset(cal, run), _STRATEGY_ROWS, "csv_rows")

    record = _without_additive(run.prestamp["unit_segments"])
    assert "estimated_days" not in record
    _assert_close(_to_offsets(cal, record), _STRATEGY_RECORD, "unit_segments")

    flags = run.prestamp["data_quality_flags"]
    assert "mixed_days_unvalued" not in flags
    live_flags = {k: flags[k] for k in _STRATEGY_FLAG_KEYS}
    _assert_close(_to_offsets(cal, live_flags), _STRATEGY_FLAGS, "data_quality_flags")


async def test_founder_shape_key_derive_is_unchanged() -> None:
    cal = Calendar.now()
    run = await _run(cal, key_mode=True)

    _assert_close(_csv_rows_by_offset(cal, run), _KEY_ROWS, "csv_rows")

    assert "estimated_days" not in _key_payload(run)["unit_segments"]
    view = _key_view(cal, run)
    live = {k: view[k] for k in _KEY_PAYLOAD_KEYS}
    _assert_close(live, _KEY_PAYLOAD, "key_payload")
    assert live["unpriced_days"] == _KEY_PAYLOAD["unpriced_days"] == []


def test_founder_shape_builder_is_unchanged() -> None:
    result = _r2_result()
    # The field does not exist before the phase; after it, the founder shape estimates nothing.
    assert getattr(result, "estimated_days", ()) == ()
    _assert_close(_builder_view(result), _BUILDER, "builder")
