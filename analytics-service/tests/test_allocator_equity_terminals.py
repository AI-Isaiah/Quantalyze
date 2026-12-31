"""289 plan 01 (BAUM-01, BAUM-03) - the compose writes the per-key AUM terminals and proves they
add up to the curve's last point before it returns.

The invariant this file holds: ``payload["key_terminals"]`` is the curve's last point split by key,
from the SAME compose run that wrote the curve. Each entry is the key's own last-day contribution
(``AllocatorEquity.last_day_levels``, recorded inside ``allocator_equity_curve`` from the series the
curve sums), folded to its key through the compose's parent map. So the levels sum to
``curve[-1].equity_usd`` by construction, and a disagreement is a refusal, never a stored breakdown.

Hand literals (every shape below states its own):
  * the OKX tracer is the stored 03-10 mark, 1194.42, on one key;
  * the multi-key shapes use flat keys (r = 0) so a key's level on every day is its anchor, and the
    sum is read off the page: 40,000 + 60,000 = 100,000.
"""
from __future__ import annotations

import dataclasses
import logging
import math
from typing import Any
from unittest.mock import patch

import pandas as pd
import pytest

import services.allocator_equity_compose as compose_mod
from services.allocator_equity_compose import compose_allocator_equity
from services.external_flows import ExternalFlow
from services.job_worker import DispatchOutcome
from services.nav_twr import NavReconstructionError
from tests.test_derive_allocator_equity_job import (
    _EUR_FIXINGS,
    _EUR_NOW,
    _btc_key_deal,
    _eur_fixings_reader,
)
from tests.test_mt5_derive_branch import (  # noqa: F401  (autouse: clears the terminal registry)
    _reset_mt5_terminal_locks,
)
from tests.test_nav_marks_compose_roundtrip import (
    KEY,
    KEY_MT5,
    OKX_MARKS,
    KeyDb,
    _key_inputs_payload,
    compose_curve,
    derive_mt5_key,
    derive_okx,
    levels,
    seed_okx_marks,
)
from tests.test_nav_marks_derive_apply import seed_mark
from tests.test_nav_marks_writer import _real_marks_writer  # noqa: F401  (autouse: re-binds the real writer)


def _terminal_sum(payload: dict[str, Any]) -> float:
    return math.fsum(t["level_usd"] for t in payload["key_terminals"])


def _sums_to_curve_last(payload: dict[str, Any]) -> bool:
    return math.isclose(
        _terminal_sum(payload),
        payload["curve"][-1]["equity_usd"],
        rel_tol=1e-9,
        abs_tol=1e-6,
    )


# --------------------------------------------------------------------------------------
# The tracer: one OKX key, through the real derive and the real compose job
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_okx_key_terminal_is_the_curve_last_point_and_the_stored_mark() -> None:
    """The scenario of ``test_okx_key_mode_compose_reproduces_every_mark``: the last stored mark is
    03-10 at 1194.42. The persisted payload carries ONE terminal for the key, equal to that mark and
    to the curve's last point, priced through the curve's last day. Through the real derive the
    anchor is the stored 03-10 mark, so 289-02's epilogue names it: account equity read on 03-10
    (a row written before 289-02 reads ``None`` for both, see ``test_aum_basis.py``)."""
    db = KeyDb()
    seed_okx_marks(db)
    result, capture = await derive_okx(db)
    assert result.outcome == DispatchOutcome.DONE, result.error_message

    payload = await compose_curve(db, capture)
    last = levels(payload)["2026-03-10"]
    assert last == pytest.approx(OKX_MARKS["2026-03-10"], rel=1e-9)
    assert payload["key_terminals"] == [
        {
            "api_key_id": KEY,
            "level_usd": last,
            "priced_through": "2026-03-10",
            "reading_day": "2026-03-10",
            "basis": "account_equity",
        }
    ]


@pytest.mark.asyncio
async def test_okx_key_terminals_sum_to_the_curve_last_point_through_the_real_job() -> None:
    db = KeyDb()
    seed_okx_marks(db)
    result, capture = await derive_okx(db)
    assert result.outcome == DispatchOutcome.DONE, result.error_message

    payload = await compose_curve(db, capture)
    assert payload["curve"][-1]["date"] == "2026-03-10"
    assert _sums_to_curve_last(payload)


def test_an_empty_curve_carries_an_empty_terminal_list() -> None:
    """Every key unanchored: no curve, and the field is still present as [] (a row WITHOUT the field
    was written before 289). The sum check has nothing to assert and must not raise."""
    payload = compose_allocator_equity({}, {}, {"key-A": None}, {"key-A": "dust"})
    assert payload["curve"] == []
    assert payload["key_terminals"] == []


def test_the_curve_module_exposes_the_unit_levels_it_summed() -> None:
    """The core records, per contributing unit, the level it added on the union's last day. Two flat
    keys: 40,000 and 60,000 on every day, so the last-day levels are those anchors exactly."""
    from services.allocator_equity_derive import KeyEquity, allocator_equity_curve

    days = ["2026-06-01", "2026-06-02"]
    eq = {
        "a": KeyEquity(pd.Series([40_000.0, 40_000.0], index=days)),
        "b": KeyEquity(pd.Series([60_000.0, 60_000.0], index=days)),
    }
    out = allocator_equity_curve(eq, seams=[])
    assert out.last_day_levels == {"a": 40_000.0, "b": 60_000.0}
    assert out.equity is not None
    assert float(out.equity.iloc[-1]) == 100_000.0
    assert dataclasses.replace(out, last_day_levels={}).last_day_levels == {}


# --------------------------------------------------------------------------------------
# Every compose shape keeps the sum; the id set is written by hand per shape
# --------------------------------------------------------------------------------------

A_LEVEL = 100_000.0
B_LEVEL = 60_000.0
DAYS = [f"2026-06-{d:02d}" for d in range(6, 11)]  # day 1 .. day 5; DAYS[-1] is 2026-06-10
LAST = DAYS[-1]


def _flat(days: list[str], r: float = 0.0) -> pd.Series:
    return pd.Series([r] * len(days), index=days, dtype="float64")


def _compose(
    returns: dict[str, pd.Series],
    anchors: dict[str, float | None],
    null_reasons: dict[str, str] | None = None,
    **kwargs: Any,
) -> dict[str, Any]:
    return compose_allocator_equity(
        returns, {k: [] for k in returns}, anchors, null_reasons or {}, **kwargs
    )


def _single_live() -> dict[str, Any]:
    return _compose({"A": _flat(DAYS)}, {"A": A_LEVEL})


def _two_live() -> dict[str, Any]:
    return _compose({"A": _flat(DAYS), "B": _flat(DAYS)}, {"A": A_LEVEL, "B": B_LEVEL})


def _carried() -> dict[str, Any]:
    """B's window ends on day 3 and nothing replaces it: its last level is carried flat."""
    return _compose(
        {"A": _flat(DAYS), "B": _flat(DAYS[:3])}, {"A": A_LEVEL, "B": B_LEVEL}
    )


def _rotated_out() -> dict[str, Any]:
    """A holds days 1-3 and hands its capital to B, which holds days 4-5: a coverage seam. A is
    rotated out (the job names it departed) and has no level on the curve's last day."""
    return _compose(
        {"A": _flat(DAYS[:3]), "B": _flat(DAYS[3:])},
        {"A": A_LEVEL, "B": B_LEVEL},
        departed_end_by_key={"A": DAYS[2]},
    )


def _departed_on_the_last_day() -> dict[str, Any]:
    """B's end day IS the curve's last day, so it still contributes to it (ruling (f))."""
    return _compose(
        {"A": _flat(DAYS), "B": _flat(DAYS)},
        {"A": A_LEVEL, "B": B_LEVEL},
        departed_end_by_key={"B": LAST},
    )


def _departed_before_the_last_day() -> dict[str, Any]:
    return _compose(
        {"A": _flat(DAYS), "B": _flat(DAYS[:3])},
        {"A": A_LEVEL, "B": B_LEVEL},
        departed_end_by_key={"B": DAYS[2]},
    )


def _hole_segment() -> dict[str, Any]:
    """B is priced on days 1, 2 and 5; days 3 and 4 have no close. B is replayed in two segments,
    ``B#hole0`` (days 1-2) and ``B`` (day 5). Only the last one is on the curve's last day."""
    d1, d2, d3, d4, d5 = DAYS
    return _compose(
        {"A": _flat(DAYS), "B": pd.Series([0.0, 0.0, 0.0], index=[d1, d2, d5])},
        {"A": A_LEVEL, "B": B_LEVEL},
        realized_terminal_by_key={"B": (d5, B_LEVEL)},
        unpriced_days_by_key={"B": [d3, d4]},
        segment_terminals_by_key={"B": {d2: B_LEVEL}},
    )


def _native_t1_on_the_last_day() -> dict[str, Any]:
    """Both keys end on day 3, so the curve's last day is day 3. B is a native key anchored at its
    realized level on its last priced day P = day 3, with the close of day 4 missing."""
    return _compose(
        {"A": _flat(DAYS[:3]), "B": _flat(DAYS[:3])},
        {"A": A_LEVEL, "B": B_LEVEL},
        departed_end_by_key={"B": DAYS[2]},
        unpriced_close_day_by_key={"B": DAYS[3]},
    )


def _native_t1_earlier() -> dict[str, Any]:
    return _compose(
        {"A": _flat(DAYS), "B": _flat(DAYS[:3])},
        {"A": A_LEVEL, "B": B_LEVEL},
        departed_end_by_key={"B": DAYS[2]},
        unpriced_close_day_by_key={"B": DAYS[3]},
    )


def _no_capital_exit() -> dict[str, Any]:
    return _compose(
        {"A": _flat(DAYS), "B": _flat(DAYS[:3])},
        {"A": A_LEVEL, "B": 600.0},
        realized_terminal_by_key={"A": (LAST, A_LEVEL), "B": (DAYS[2], 600.0)},
        departed_end_by_key={"B": DAYS[2]},
        no_capital_exit_by_key={"B": ("nonpositive", DAYS[2])},
    )


def _failing_key_exit() -> dict[str, Any]:
    """The 186 shape: key A holds 40,000 flat on days 1-3 and exits; key B holds 60,000 on day 5."""
    return _compose(
        {"A": _flat(DAYS[:3]), "B": _flat(DAYS, 0.01)},
        {"A": 40_000.0, "B": B_LEVEL},
        departed_end_by_key={"A": DAYS[2]},
        failing_key_exit_by_key={"A": ("sync_failing", DAYS[2])},
    )


# shape -> {key: (level on the curve's last day, priced_through)}; the id set IS the dict's keys.
_SHAPES = [
    pytest.param(_single_live, {"A": (A_LEVEL, LAST)}, id="single_live"),
    pytest.param(
        _two_live, {"A": (A_LEVEL, LAST), "B": (B_LEVEL, LAST)}, id="two_live"
    ),
    pytest.param(
        _carried, {"A": (A_LEVEL, LAST), "B": (B_LEVEL, DAYS[2])}, id="carried"
    ),
    pytest.param(_rotated_out, {"B": (B_LEVEL, LAST)}, id="rotated_out"),
    pytest.param(
        _departed_on_the_last_day,
        {"A": (A_LEVEL, LAST), "B": (B_LEVEL, LAST)},
        id="departed_end_is_the_last_day",
    ),
    pytest.param(
        _departed_before_the_last_day,
        {"A": (A_LEVEL, LAST)},
        id="departed_before_the_last_day",
    ),
    pytest.param(
        _hole_segment, {"A": (A_LEVEL, LAST), "B": (B_LEVEL, LAST)}, id="hole_segment"
    ),
    pytest.param(
        _native_t1_on_the_last_day,
        {"A": (A_LEVEL, DAYS[2]), "B": (B_LEVEL, DAYS[2])},
        id="native_t1_on_the_last_day",
    ),
    pytest.param(_native_t1_earlier, {"A": (A_LEVEL, LAST)}, id="native_t1_earlier"),
    pytest.param(_no_capital_exit, {"A": (A_LEVEL, LAST)}, id="no_capital_exit"),
    pytest.param(_failing_key_exit, {"B": (B_LEVEL, LAST)}, id="failing_key_exit"),
]


@pytest.mark.parametrize(("build", "expected"), _SHAPES)
def test_terminals_sum_to_curve_last(
    build: Any, expected: dict[str, tuple[float, str]]
) -> None:
    payload = build()
    terminals = payload["key_terminals"]

    assert _sums_to_curve_last(payload), (terminals, payload["curve"][-1])
    # The exact set of ids, by hand per shape: a rotated-out key and a key that left before the
    # curve's last day never hold one, a departed key whose end is the last day does.
    assert [t["api_key_id"] for t in terminals] == sorted(expected)
    for t in terminals:
        level, through = expected[t["api_key_id"]]
        assert t["level_usd"] == pytest.approx(level, abs=1e-9), t["api_key_id"]
        assert t["priced_through"] == through, t["api_key_id"]
        assert t["reading_day"] is None and t["basis"] is None
        assert set(t) == {"api_key_id", "level_usd", "priced_through", "reading_day", "basis"}
    # The hole key is ONE entry under its own id, never under a segment id.
    assert not any("#hole" in t["api_key_id"] for t in terminals)


def test_carried_key_priced_through_is_its_own_last_day() -> None:
    """B's window ends on day 3 and the curve carries its level to day 5. Its terminal says day 3:
    the carry is not a price. The live key is priced through the curve's last day."""
    payload = _carried()
    assert "stale_mark_carry" in payload["degrade_reasons"]
    by_id = {t["api_key_id"]: t for t in payload["key_terminals"]}
    assert by_id["B"]["priced_through"] == DAYS[2] != payload["curve"][-1]["date"]
    assert by_id["B"]["level_usd"] == pytest.approx(B_LEVEL, abs=1e-9)
    assert by_id["A"]["priced_through"] == payload["curve"][-1]["date"] == LAST


def test_departed_key_priced_through_is_its_end() -> None:
    payload = _departed_on_the_last_day()
    by_id = {t["api_key_id"]: t for t in payload["key_terminals"]}
    assert by_id["B"]["priced_through"] == LAST


def test_a_key_with_no_holdings_rows_has_a_terminal() -> None:
    """``compose_allocator_equity`` has no holdings parameter at all: the terminals come from the
    returns, the anchors and the replay, never from an ``allocator_holdings`` row. So a one-key
    compose with no holdings input anywhere writes exactly one terminal, the curve's last point."""
    payload = _single_live()
    assert len(payload["key_terminals"]) == 1
    assert payload["key_terminals"][0]["level_usd"] == pytest.approx(
        payload["curve"][-1]["equity_usd"], abs=1e-9
    )


def test_terminals_and_omissions_are_sorted_by_api_key_id() -> None:
    """Key ids are supplied out of order: the payload is the same whichever order they arrive."""
    forward = compose_allocator_equity(
        {"k1": _flat(DAYS), "k2": _flat(DAYS), "k3": _flat(DAYS)},
        {"k1": [], "k2": [], "k3": []},
        {"k1": 1.0e5, "k2": 2.0e5, "k3": 3.0e5},
        {},
    )
    backward = compose_allocator_equity(
        {"k3": _flat(DAYS), "k2": _flat(DAYS), "k1": _flat(DAYS)},
        {"k3": [], "k2": [], "k1": []},
        {"k3": 3.0e5, "k2": 2.0e5, "k1": 1.0e5},
        {},
    )
    ids = [t["api_key_id"] for t in forward["key_terminals"]]
    assert ids == ["k1", "k2", "k3"]
    assert forward["key_terminals"] == backward["key_terminals"]


# --------------------------------------------------------------------------------------
# A disagreement is refused, with a counts-only message, through the real job
# --------------------------------------------------------------------------------------


def _tamper(monkeypatch: pytest.MonkeyPatch, unit: str, by: float = 1.0) -> None:
    """Make the core report ``unit``'s last-day level ``by`` away from what it summed."""
    real = compose_mod.allocator_equity_curve

    def _moved(*args: Any, **kwargs: Any) -> Any:
        out = real(*args, **kwargs)
        levels_ = dict(out.last_day_levels)
        levels_[unit] = levels_[unit] + by
        return dataclasses.replace(out, last_day_levels=levels_)

    monkeypatch.setattr(compose_mod, "allocator_equity_curve", _moved)


def test_terminal_sum_disagreement_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    """A terminal moved by +1.0 against the curve is a breakdown that disagrees with AUM. The
    compose refuses it, and the message names counts only: no key id, no day, no amount."""
    import re

    _tamper(monkeypatch, "key-tamper-unit")
    returns = {"key-tamper-unit": _flat(DAYS)}
    with pytest.raises(NavReconstructionError) as excinfo:
        compose_allocator_equity(
            returns, {"key-tamper-unit": []}, {"key-tamper-unit": A_LEVEL}, {}
        )
    message = str(excinfo.value)
    assert "key-tamper-unit" not in message
    assert LAST not in message and "2026" not in message
    assert "100000" not in message and "100001" not in message
    assert all(len(run) <= 2 for run in re.findall(r"\d+", message)), message


@pytest.mark.asyncio
async def test_terminal_disagreement_writes_the_refusal_record(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The same tamper under the real compose job: FAILED / permanent, and the only
    ``equity_curve`` upsert is the COMPOSE_REFUSED record. A payload carrying ``key_terminals``
    is never written."""
    from unittest.mock import patch

    from services.job_worker import run_derive_allocator_equity_job
    from tests.test_derive_allocator_equity_job import (
        _FakeSupabase,
        _assert_refusal_recorded,
        _curve_upserts,
        _seed_allocator_inputs,
    )

    _tamper(monkeypatch, "key-A")
    fake = _FakeSupabase(_seed_allocator_inputs())
    job = {"id": "j-terminals", "kind": "derive_allocator_equity", "allocator_id": "alloc-1"}
    with patch("services.job_worker.get_supabase", return_value=fake):
        result = await run_derive_allocator_equity_job(job)

    assert result.outcome == DispatchOutcome.FAILED
    assert result.error_kind == "permanent"
    assert "key terminals" in (result.error_message or "")
    assert _curve_upserts(fake) == []
    _assert_refusal_recorded(fake, "alloc-1", "compose_refused")


# --------------------------------------------------------------------------------------
# key_omissions: each key the compose received and left out by an anchor reason, once
# --------------------------------------------------------------------------------------

_OMISSION_REASONS = (
    "dust",
    "nonpositive",
    "balance_error",
    "nonfinite",
    "flow_drop",
    "native_unit",
)


def _with_nulls(
    nulls: dict[str, str | None], *, with_returns: set[str] = frozenset(), **kwargs: Any  # type: ignore[assignment]
) -> dict[str, Any]:
    """A live key ``A`` plus one null-anchor key per entry of ``nulls`` (id -> reason, or None for
    a key whose token is missing). A key in ``with_returns`` also carries a flat return series."""
    returns = {"A": _flat(DAYS)}
    anchors: dict[str, float | None] = {"A": A_LEVEL}
    for key in nulls:
        anchors[key] = None
        if key in with_returns:
            returns[key] = _flat(DAYS)
    reasons = {k: r for k, r in nulls.items() if r is not None}
    return _compose(returns, anchors, reasons, **kwargs)


def test_key_omissions_names_each_anchor_reason() -> None:
    """One live key and one null-anchor key per reason. ``flow_drop`` and ``native_unit`` also
    carry a return series (the compose accepts both shapes). The list is sorted by id. An entry
    holds no field but those two, except ``nonpositive``, which also carries its ``day`` (302),
    ``None`` here because no day was handed in."""
    nulls = {f"n{i}-{reason}": reason for i, reason in enumerate(_OMISSION_REASONS)}
    payload = _with_nulls(nulls, with_returns={"n4-flow_drop", "n5-native_unit"})

    assert payload["key_omissions"] == [
        {"api_key_id": "n0-dust", "reason": "dust"},
        {"api_key_id": "n1-nonpositive", "reason": "nonpositive", "day": None},
        {"api_key_id": "n2-balance_error", "reason": "balance_error"},
        {"api_key_id": "n3-nonfinite", "reason": "nonfinite"},
        {"api_key_id": "n4-flow_drop", "reason": "flow_drop"},
        {"api_key_id": "n5-native_unit", "reason": "native_unit"},
    ]
    # The keys left out hold no terminal: only the live key does, and it is the whole curve.
    assert [t["api_key_id"] for t in payload["key_terminals"]] == ["A"]
    assert _sums_to_curve_last(payload)


@pytest.mark.parametrize("with_returns", [False, True], ids=["no_returns", "with_returns"])
@pytest.mark.parametrize("reason", _OMISSION_REASONS)
def test_every_reason_is_listed_once_with_or_without_a_return_series(
    reason: str, with_returns: bool
) -> None:
    payload = _with_nulls({"N": reason}, with_returns={"N"} if with_returns else set())
    day = {"day": None} if reason == "nonpositive" else {}
    assert payload["key_omissions"] == [{"api_key_id": "N", "reason": reason, **day}]


def test_a_no_capital_day_reaches_the_nonpositive_entry_and_moves_nothing_else() -> None:
    """302 NOCAPDAY. The day is a name on one entry, never a book input. A day is handed in for a
    key of EVERY reason: only the ``nonpositive`` entry takes it, and with ``day`` set aside the
    whole payload (curve, terminals, returns, flags, every other reason) equals the payload
    composed without the map."""
    nulls = {f"n{i}-{reason}": reason for i, reason in enumerate(_OMISSION_REASONS)}
    without = _with_nulls(nulls)
    with_days = _with_nulls(nulls, no_capital_since_by_key={k: DAYS[1] for k in nulls})

    assert [e for e in with_days["key_omissions"] if "day" in e] == [
        {"api_key_id": "n1-nonpositive", "reason": "nonpositive", "day": DAYS[1]}
    ]
    for payload in (without, with_days):
        payload["inputs"].pop("composed_at")
        payload["key_omissions"][1].pop("day")
    assert with_days == without


def test_key_omissions_never_repeats_a_named_list() -> None:
    """A key named by an existing list is not named again, and a key holding a terminal never is.
    ``native_unpriced`` with no anchor is in ``unpriced_native_keys`` only."""
    payload = _with_nulls({"N": "native_unpriced"})
    assert payload["unpriced_native_keys"] == [
        {"api_key_id": "N", "day": None, "reason": "day_unknown"}
    ]
    assert "key_omissions" not in payload

    # A no-capital exit and a failing-key exit are anchored keys named by their own lists.
    no_cap = _no_capital_exit()
    assert [e["api_key_id"] for e in no_cap["no_capital_exited_keys"]] == ["B"]
    assert "key_omissions" not in no_cap
    failing = _failing_key_exit()
    assert [e["api_key_id"] for e in failing["failing_key_exits"]] == ["A"]
    assert "key_omissions" not in failing

    # Mixed: the unpriced-native key stays in its own list, the dust key is the only omission.
    both = _with_nulls({"N": "native_unpriced", "D": "dust"})
    assert [e["api_key_id"] for e in both["unpriced_native_keys"]] == ["N"]
    assert both["key_omissions"] == [{"api_key_id": "D", "reason": "dust"}]
    held = {t["api_key_id"] for t in both["key_terminals"]}
    assert held == {"A"}
    assert held.isdisjoint(o["api_key_id"] for o in both["key_omissions"])


def _marked_failing_key_at_the_last_day() -> dict[str, Any]:
    """A MARKED (read_incomplete) counted key whose last return day is the curve's last day stays in
    the book (no departed end) and is named by ``failing_key_exits`` with that day."""
    return _compose(
        {"A": _flat(DAYS), "B": _flat(DAYS)},
        {"A": A_LEVEL, "B": B_LEVEL},
        failing_key_exit_by_key={"B": ("read_incomplete", LAST)},
    )


def _no_capital_exit_at_the_last_day() -> dict[str, Any]:
    """A no-capital exit whose end day IS the curve's last day: the key still holds a level on it."""
    return _compose(
        {"A": _flat(DAYS), "B": _flat(DAYS)},
        {"A": A_LEVEL, "B": 600.0},
        realized_terminal_by_key={"A": (LAST, A_LEVEL), "B": (LAST, 600.0)},
        departed_end_by_key={"B": LAST},
        no_capital_exit_by_key={"B": ("nonpositive", LAST)},
    )


@pytest.mark.parametrize(
    ("build", "list_name", "reason", "level"),
    [
        pytest.param(
            _marked_failing_key_at_the_last_day,
            "failing_key_exits",
            "read_incomplete",
            B_LEVEL,
            id="failing_key_exit_at_the_last_day",
        ),
        pytest.param(
            _no_capital_exit_at_the_last_day,
            "no_capital_exited_keys",
            "nonpositive",
            600.0,
            id="no_capital_exit_at_the_last_day",
        ),
    ],
)
def test_an_exit_list_can_name_a_key_that_also_holds_a_terminal(
    build: Any, list_name: str, reason: str, level: float
) -> None:
    """WR-01, pinned as the contract. ``key_omissions`` never names a terminal holder, but
    ``failing_key_exits`` and ``no_capital_exited_keys`` are NOT disjoint from ``key_terminals``: a
    key whose exit day is the curve's last day is in AUM (it holds a level on it) AND is named by its
    exit list. A reader decides "left out of AUM" from ``key_terminals`` membership, never from these
    lists alone, or it would show the same key as counted and as not counted."""
    payload = build()
    terminals = {t["api_key_id"]: t for t in payload["key_terminals"]}

    assert terminals["B"]["level_usd"] == pytest.approx(level, abs=1e-9)
    assert payload[list_name] == [{"api_key_id": "B", "reason": reason, "day": LAST}]
    assert _sums_to_curve_last(payload)
    # The list that IS disjoint, by construction: B is not repeated in ``key_omissions``.
    assert "key_omissions" not in payload


def _no_capital_candidate_taken_back_out(reason: str = "nonpositive") -> dict[str, Any]:
    return compose_allocator_equity(
        {"A": _flat(DAYS), "B": _flat(DAYS[:3])},
        {"A": [], "B": [ExternalFlow(utc_day_iso=DAYS[2], usd_signed=-1_050.0)]},
        {"A": A_LEVEL, "B": -50.0},
        {},
        realized_terminal_by_key={"A": (LAST, A_LEVEL), "B": (DAYS[2], -50.0)},
        departed_end_by_key={"B": DAYS[2]},
        no_capital_exit_by_key={"B": (reason, DAYS[2])},
        no_capital_since_by_key={"B": DAYS[2]},
    )


def _anchored_without_returns() -> dict[str, Any]:
    """A funded key with an anchor and no return series: the compose cannot level it."""
    return compose_allocator_equity({"A": _flat(DAYS)}, {"A": []}, {"A": A_LEVEL, "IDLE": 50_000.0}, {})


def test_a_key_named_by_no_list_always_blocks_the_book() -> None:
    """SF-01 (BAUM-03). A funded key without a return series is left out of AUM and named in NO list
    (IN-03): its anchor is not null, so ``key_omissions`` skips it, and it is no exit. The only thing
    that keeps that gap off a ready book is that it makes the compose blocking: ``dropped_key`` among
    the reasons and ``is_trustworthy`` False. A drift to a benign reason would show a breakdown that
    silently lacks the key's capital. The key holds no terminal and is in no list."""
    payload = _anchored_without_returns()
    assert "dropped_key" in payload["degrade_reasons"]
    assert payload["is_trustworthy"] is False
    assert "IDLE" not in {t["api_key_id"] for t in payload["key_terminals"]}
    assert "key_omissions" not in payload
    assert _sums_to_curve_last(payload)


def test_a_no_capital_candidate_taken_back_out_is_named_and_nothing_else_moves() -> None:
    """302 (founder ruling 2026-12-30). Until now this key was the second shape no list named, on
    purpose, so that its payload stayed equal to the one before 289. That silence hid the account that
    lost everything, so the key is named now, with the reason it was offered with and the caller's day.
    Naming is ALL it gets: the oracle is the same book with B read as a plain unanchored key, which
    never enters the candidate path. Every other field is equal, so no AUM figure, return, flag or
    degrade reason moves, and the book stays blocked."""
    payload = _no_capital_candidate_taken_back_out()
    assert payload["key_omissions"] == [{"api_key_id": "B", "reason": "nonpositive", "day": DAYS[2]}]
    assert "dropped_key" in payload["degrade_reasons"]
    assert payload["is_trustworthy"] is False
    assert {t["api_key_id"]: t["level_usd"] for t in payload["key_terminals"]} == {"A": A_LEVEL}
    assert _sums_to_curve_last(payload)

    unanchored = compose_allocator_equity(
        {"A": _flat(DAYS), "B": _flat(DAYS[:3])},
        {"A": [], "B": []},
        {"A": A_LEVEL, "B": None},
        {"B": "nonpositive"},
        realized_terminal_by_key={"A": (LAST, A_LEVEL)},
        no_capital_since_by_key={"B": DAYS[2]},
    )
    assert payload["inputs"].pop("no_capital_exit_refused") == {"replay_refused": 1}
    for p in (payload, unanchored):
        del p["inputs"]["composed_at"]  # the wall clock
    assert payload == unanchored


def test_a_dust_candidate_taken_back_out_is_named_as_dust_without_a_day() -> None:
    """302. The reason is the candidate's own: an account under the dust floor still holds up to that
    much, so naming it ``nonpositive`` would be false."""
    payload = _no_capital_candidate_taken_back_out("dust")
    assert payload["key_omissions"] == [{"api_key_id": "B", "reason": "dust"}]


def test_key_omissions_is_absent_when_empty() -> None:
    """A book with no null-anchor key has no ``key_omissions`` field at all (present-only, so an
    older reader sees nothing new), while ``key_terminals`` is present."""
    payload = _two_live()
    assert "key_omissions" not in payload
    assert len(payload["key_terminals"]) == 2


def test_key_omissions_skips_an_unknown_reason() -> None:
    """A reason outside the closed set, or a missing token, is not listed, and the compose's own
    degrade behaviour for the key is exactly what it was: NO_ANCHOR, MISSING_SERIES (value
    ``d3_missing_series``) and the blocking DROPPED_KEY for a real-capital read failure with no return series."""
    payload = _with_nulls({"X": "something_new", "M": None})
    assert "key_omissions" not in payload
    assert payload["degrade_reasons"] == ["d3_missing_series", "dropped_key", "no_anchor"]
    assert payload["is_trustworthy"] is False


# --------------------------------------------------------------------------------------
# 291 FX-02 (plan 11, R-2): a native key's terminal states its native level and the rate
# it was priced at, only when the two reproduce its dollar level
# --------------------------------------------------------------------------------------

#: The five fields 289 writes. A USD key's terminal carries these and nothing else.
FIVE_KEYS = {"api_key_id", "level_usd", "priced_through", "reading_day", "basis"}
NATIVE_KEYS = ("native_unit", "native_level", "rate_usd", "rate_day")


def _terminals_by_key(payload: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {t["api_key_id"]: t for t in payload["key_terminals"]}


def _usd_and_native(level_usd: float, *native: Any) -> dict[str, Any]:
    """Key A (USD, 100000.0) beside key E at ``level_usd`` with the given native terminal."""
    return _compose(
        {"A": _flat(DAYS), "E": _flat(DAYS)},
        {"A": A_LEVEL, "E": level_usd},
        native_terminal_by_key={"E": compose_mod.NativeTerminal(*native)},
    )


def test_native_terminal_is_copied_when_it_reproduces_the_level() -> None:
    """50000 EUR x 1.08 = 54000."""
    by_key = _terminals_by_key(
        _usd_and_native(54_000.0, "EUR", 50_000.0, 1.08, "2026-12-18")
    )

    assert {k: by_key["E"][k] for k in NATIVE_KEYS} == {
        "native_unit": "EUR",
        "native_level": 50_000.0,
        "rate_usd": 1.08,
        "rate_day": "2026-12-18",
    }
    assert by_key["E"]["level_usd"] == 54_000.0
    assert set(by_key["A"]) == FIVE_KEYS


def test_native_terminal_that_disagrees_is_dropped(caplog: pytest.LogCaptureFixture) -> None:
    """50000 x 1.07 = 53500, not the 54000 beside it: the caption would contradict the Capital
    column, so the entry keeps 289's form and one warning states a count only."""
    with caplog.at_level(logging.WARNING, logger=compose_mod.__name__):
        payload = _usd_and_native(54_000.0, "EUR", 50_000.0, 1.07, "2026-12-18")

    assert set(_terminals_by_key(payload)["E"]) == FIVE_KEYS
    messages = [r.getMessage() for r in caplog.records if "native" in r.getMessage()]
    assert messages == [
        "compose: 1 key terminal(s) keep no native fields, native level x rate disagrees "
        "with the dollar level"
    ]


def test_btc_terminal_carries_its_close() -> None:
    """1.0 BTC x 60000.0 = 60000."""
    entry = _terminals_by_key(
        _usd_and_native(60_000.0, "BTC", 1.0, 60_000.0, "2026-12-20")
    )["E"]

    assert {k: entry[k] for k in NATIVE_KEYS} == {
        "native_unit": "BTC",
        "native_level": 1.0,
        "rate_usd": 60_000.0,
        "rate_day": "2026-12-20",
    }


_GOOD_NATIVE = {
    "unit": "EUR", "level_native": 50_000.0, "rate_usd": 1.08, "rate_day": "2026-12-18",
}


def test_a_stored_native_terminal_reads_back() -> None:
    got = compose_mod.read_native_terminal({"native_terminal": dict(_GOOD_NATIVE)})

    assert got == ("EUR", 50_000.0, 1.08, "2026-12-18")


@pytest.mark.parametrize(
    "stored",
    [
        None,
        "EUR",
        [50_000.0, 1.08],
        {},
        {k: v for k, v in _GOOD_NATIVE.items() if k != "rate_day"},
        {**_GOOD_NATIVE, "unit": 5},
        {**_GOOD_NATIVE, "unit": "eur"},
        {**_GOOD_NATIVE, "level_native": True},
        {**_GOOD_NATIVE, "level_native": "50000"},
        {**_GOOD_NATIVE, "level_native": float("nan")},
        {**_GOOD_NATIVE, "level_native": 10**400},
        {**_GOOD_NATIVE, "rate_usd": 0.0},
        {**_GOOD_NATIVE, "rate_usd": float("inf")},
        {**_GOOD_NATIVE, "rate_day": "20261218"},
        {**_GOOD_NATIVE, "rate_day": 20261218},
    ],
)
def test_a_malformed_stored_native_terminal_reads_as_absent(stored: Any) -> None:
    """T-291-39: the stored JSONB is untrusted. Any defect reads as absent, never raises."""
    assert compose_mod.read_native_terminal({"native_terminal": stored}) is None


def _stored_member(key_id: str, level: float, native: Any, **api_key: Any) -> dict[str, Any]:
    return {
        "id": key_id,
        "returns": {d: 0.0 for d in DAYS},
        "api_key": {"exchange": "mt5", **api_key},
        "payload": {
            "anchor_usd": level, "flows": [], "venue": "mt5",
            "realized_terminal_day": LAST, "realized_terminal_usd": level,
            **({} if native is None else {"native_terminal": native}),
        },
    }


@pytest.mark.asyncio
async def test_the_compose_job_counts_a_malformed_native_terminal(
    caplog: pytest.LogCaptureFixture,
) -> None:
    from tests.test_allocator_equity_writer_basis import _compose_job

    with caplog.at_level(logging.WARNING, logger="quantalyze.analytics.job_worker"):
        payload = await _compose_job(
            [
                _stored_member("A", A_LEVEL, None),
                _stored_member("E", 54_000.0, {**_GOOD_NATIVE, "rate_usd": "1.08"}),
            ]
        )

    assert set(_terminals_by_key(payload)["E"]) == FIVE_KEYS
    assert [r.getMessage() for r in caplog.records if "native terminal" in r.getMessage()] == [
        "derive_allocator_equity: 1 key_inputs row(s) carried an unreadable native terminal; "
        "their terminals carry no native fields"
    ]


@pytest.mark.asyncio
async def test_a_departed_keys_terminal_carries_its_native_fields() -> None:
    """A departed key is read at its own site. Its end is the curve's last day, so it holds a
    terminal there."""
    from tests.test_allocator_equity_writer_basis import _compose_job

    payload = await _compose_job(
        [
            _stored_member("A", A_LEVEL, None),
            _stored_member(
                "E", 54_000.0, dict(_GOOD_NATIVE), is_active=False,
                disconnected_at=f"{LAST}T12:00:00+00:00", venue_account_id="acct-eur",
            ),
        ]
    )

    assert _terminals_by_key(payload)["E"]["rate_usd"] == 1.08


# --- through the real derive and the real compose job --------------------------------------

#: A EUR ledger whose last deal day (12-17, fixing 1.07) is NOT the latest completed day
#: (12-20, priced at Friday's 1.08), with an open position (equity above balance). So the
#: realized terminal, 50000 x 1.07, and the live anchor, 50500 x 1.08, differ.
_EUR_ACCOUNT = {"equity": 50_500.0, "balance": 50_000.0, "currency": "EUR", "login": 123456}
_EUR_DEALS = [
    _btc_key_deal((2026, 12, 15), 0.0),
    _btc_key_deal((2026, 12, 16), 0.0),
    _btc_key_deal((2026, 12, 17), 500.0),
]


async def _derive_and_compose(
    monkeypatch: pytest.MonkeyPatch, account: dict[str, Any], *, db: KeyDb | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """``(key_inputs payload, composed curve payload)`` for one MT5 key on 2026-12-21. Without
    ``db`` the derive reads no stored mark back, so it anchors on its own live read."""
    store = db if db is not None else KeyDb()
    with patch("services.fx_rates.read_eur_fixings", new=_eur_fixings_reader(_EUR_FIXINGS)):
        result, capture = await derive_mt5_key(
            monkeypatch, store, account=account, deals=_EUR_DEALS,
            apply_nothing=db is None, now=_EUR_NOW,
        )
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    stored = _key_inputs_payload(capture, KEY_MT5)
    return stored, await compose_curve(store, capture, key=KEY_MT5, venue="mt5")


@pytest.mark.asyncio
async def test_a_eur_keys_live_anchor_reaches_its_terminal(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """TRACER. Equity 50500 EUR at the 2026-12-18 fixing 1.08 = 54540 USD."""

    stored, payload = await _derive_and_compose(monkeypatch, _EUR_ACCOUNT)

    assert stored.get("native_terminal") == {
        "unit": "EUR",
        "level_native": 50_500.0,
        "rate_usd": 1.08,
        "rate_day": "2026-12-18",
    }
    (entry,) = payload["key_terminals"]
    assert entry["level_usd"] == pytest.approx(54_540.0, abs=1e-9)
    assert {k: entry.get(k) for k in NATIVE_KEYS} == {
        "native_unit": "EUR",
        "native_level": 50_500.0,
        "rate_usd": 1.08,
        "rate_day": "2026-12-18",
    }


@pytest.mark.asyncio
async def test_a_eur_keys_stored_mark_anchor_states_the_marks_own_rate_day(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The day's mark is already stored (50400 EUR, 54432 USD, priced at the 2026-12-18 fixing
    and labelled 2026-12-20), so the anchor is the mark. Its rate is 54432 / 50400 = 1.08 and
    its day is the mark's ``price_day``, never the mark day."""
    db = KeyDb()
    seed_mark(
        db, "2026-12-20", 54_432.0, key=KEY_MT5, venue="mt5", open_pnl=432.0,
        native_unit="EUR", nav_native=50_400.0, open_pnl_native=400.0,
        price_day="2026-12-18",
    )

    stored, payload = await _derive_and_compose(monkeypatch, _EUR_ACCOUNT, db=db)

    assert stored["anchor_usd"] == 54_432.0
    native = stored.get("native_terminal")
    assert native == {
        "unit": "EUR",
        "level_native": 50_400.0,
        "rate_usd": pytest.approx(1.08, abs=1e-12),
        "rate_day": "2026-12-18",
    }
    (entry,) = payload["key_terminals"]
    assert entry["level_usd"] == pytest.approx(54_432.0, abs=1e-9)
    assert (entry.get("native_level"), entry.get("rate_day")) == (50_400.0, "2026-12-18")


@pytest.mark.asyncio
async def test_a_btc_derive_that_stores_the_days_mark_anchors_on_it_with_its_close_day(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The everyday path: no mark is seeded, the derive writes the day's mark (2026-12-20) and
    anchors on the stored row. 1.2 BTC at that day's 61950 close = 74340."""
    idx = pd.date_range("2026-12-01", "2026-12-20", freq="D")
    closes = pd.Series(60_000.0, index=idx)
    closes.iloc[-1] = 61_950.0
    db = KeyDb()
    deals = [_btc_key_deal((2026, 12, day), 0.0) for day in (15, 16, 17)]

    result, capture = await derive_mt5_key(
        monkeypatch, db,
        account={"equity": 1.2, "balance": 1.0, "currency": "BTC", "login": 123456},
        deals=deals, closes=closes, now=_EUR_NOW,
    )

    assert result.outcome == DispatchOutcome.DONE, result.error_message
    stored = _key_inputs_payload(capture, KEY_MT5)
    # Proof the anchor is the stored mark: its instant is the derive's own clock.
    assert stored["anchor_asof"] == db.marks[(KEY_MT5, "2026-12-20")]["marked_at"]
    assert stored.get("native_terminal") == {
        "unit": "BTC",
        "level_native": 1.2,
        "rate_usd": pytest.approx(61_950.0, abs=1e-9),
        "rate_day": "2026-12-20",
    }
    payload = await compose_curve(db, capture, key=KEY_MT5, venue="mt5")
    (entry,) = payload["key_terminals"]
    assert entry["level_usd"] == pytest.approx(74_340.0, abs=1e-6)
    assert (entry.get("native_unit"), entry.get("native_level")) == ("BTC", 1.2)


@pytest.mark.asyncio
async def test_a_usd_key_writes_no_native_terminal(monkeypatch: pytest.MonkeyPatch) -> None:
    usd = {**_EUR_ACCOUNT, "currency": "USD"}

    stored, payload = await _derive_and_compose(monkeypatch, usd)

    assert stored["anchor_usd"] == 50_500.0
    assert "native_terminal" not in stored
    assert set(payload["key_terminals"][0]) == FIVE_KEYS
