"""DERIBITWEDGE 167.1.2.2.1 D-06, the writer half: the Deribit key-mode derive stores the
flows and the day P&L its own NAV obeys.

Founder D-06 (2026-10-10): the +1.3% ``inception_unreconciled`` residual sits in the
compose-versus-writer gap. The allocator compose rolls backward through the event-time
``usd_signed`` flows and the stored returns, while the writer's NAV is built from native
quantities at day marks. So the writer stores, as stored inputs under D-03, the two series
its NAV obeys: ``composed_flows`` (native flow quantity x the day mark, one row per day with
a non-zero flow) and ``composed_day_pnl`` (``NAV_t - NAV_{t-1} - F_t``, day 0 against the
prior capital, one row per NAV day). Plan 11 makes the compose read them.

The oracle is an exact ``Fraction`` forward build of the same account (marks moving every
day, coin deposits whose event-time USD value deliberately differs from quantity x mark), so
the identity the stored fields must obey is checked against numbers the code never produced.
"""

from __future__ import annotations

import math
from datetime import date, timedelta
from fractions import Fraction

import pandas as pd
import pytest

from services.allocator_equity_derive import read_writer_basis
from services.broker_dailies import (
    combine_native_ledger,
    native_ledger_composed_flows,
    native_ledger_day_pnl,
    native_ledger_realized_terminal,
)
from services.external_flows import ExternalFlow
from services.native_nav import NativeLedger
from tests.test_allocator_equity_dropped_day_pnl import _iso, _key_inputs_payload
from tests.test_allocator_equity_realized_basis import _btc_book

_EPOCH_DAY = date(1970, 1, 1)
_REL = 1e-12
_ABS = 1e-9


def _close(got: float, want: Fraction) -> bool:
    return math.isclose(got, float(want), rel_tol=_REL, abs_tol=_ABS)


def _book_ledger() -> tuple[NativeLedger, list[Fraction], list[Fraction], list[Fraction]]:
    """The ``_btc_book`` account as a ledger, plus its exact flows-in-USD, navs and marks.

    Each deposit's event-time ``usd_signed`` is quantity x mark x 1.013, so the event-time
    ``flows`` field and the writer's composed flows cannot be the same numbers."""
    q_pnl, q_flow, marks, bal, nav = _btc_book()
    n = len(q_pnl)
    idx = pd.DatetimeIndex([pd.Timestamp(_iso(i)) for i in range(n)])
    ledger = NativeLedger(
        native_pnl={"BTC": pd.Series([float(x) for x in q_pnl], index=idx)},
        terminal_native_equity={"BTC": float(bal[-1])},
        marks={"BTC": pd.Series([float(m) for m in marks], index=idx)},
        native_flows=[
            ExternalFlow(
                _iso(i),
                float(q_flow[i] * marks[i] * Fraction(1013, 1000)),
                "BTC",
                float(q_flow[i]),
            )
            for i in range(n)
            if q_flow[i] != 0
        ],
        terminal_upnl_native={},
        full_history=True,
    )
    flow_usd = [q_flow[i] * marks[i] for i in range(n)]
    return ledger, flow_usd, nav, marks


async def _run_derive(ledger: NativeLedger, *, extra_patches: list | None = None) -> dict:
    """The Deribit key-mode derive with the REAL combine / day-P&L / terminal / composed-flows
    functions (the helpers' stubs for them are overridden), returning the key_inputs payload."""
    import dataclasses
    from unittest.mock import AsyncMock, MagicMock, patch

    from services.job_worker import DispatchOutcome, run_derive_broker_dailies_job
    from tests.test_mtm_single_key import _apply, _base_patches, _ctx, _ledger_meta, _report

    returns, _ = combine_native_ledger(ledger, frozenset({"BTC"}))
    # the event-time flows the derive stores in ``flows`` come off the report, not the ledger
    report = dataclasses.replace(
        _report(has_option_activity=False), dated_external_flows=list(ledger.native_flows)
    )
    ctx, capture = _ctx(strategy_row=None, key_mode=True)
    patches = _base_patches(
        ctx,
        key_mode=True,
        ledger_mock=AsyncMock(return_value=(ledger, report)),
        combine_mock=MagicMock(return_value=(returns, _ledger_meta())),
    ) + [
        patch("services.broker_dailies.native_ledger_day_pnl", new=native_ledger_day_pnl),
        patch(
            "services.broker_dailies.native_ledger_realized_terminal",
            new=native_ledger_realized_terminal,
        ),
        patch(
            "services.broker_dailies.native_ledger_composed_flows",
            new=native_ledger_composed_flows,
        ),
    ] + (extra_patches or [])
    with _apply(patches):
        result = await run_derive_broker_dailies_job(
            {"id": "j-drb-basis", "kind": "derive_broker_dailies", "api_key_id": "key-drb"}
        )
    assert result.outcome == DispatchOutcome.DONE
    return _key_inputs_payload(capture, "key-drb")


# ── Task 1: the tracer ───────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_the_deribit_derive_stores_its_composed_flows_and_day_pnl() -> None:
    """D-06: the payload carries the flows and the day P&L the writer's NAV obeys, closing
    the writer's own identity against an independent exact oracle."""
    ledger, flow_usd, nav, _marks = _book_ledger()
    n = len(nav)
    payload = await _run_derive(ledger)

    # composed flows: quantity x the DAY MARK on each deposit day, and no other day
    stored_flows = {r["utc_day_iso"]: r["flow_usd"] for r in payload["composed_flows"]}
    want_flow_days = [_iso(i) for i in range(n) if flow_usd[i] != 0]
    assert sorted(stored_flows) == want_flow_days
    assert len(want_flow_days) == 2  # a deposit on a later day too, not only the funding day
    for i in range(n):
        if flow_usd[i] != 0:
            assert _close(stored_flows[_iso(i)], flow_usd[i])

    # composed day P&L: NAV_t - NAV_{t-1} - F_t, day 0 against a zero prior capital
    stored_pnl = {r["utc_day_iso"]: r["pnl_usd"] for r in payload["composed_day_pnl"]}
    assert sorted(stored_pnl) == [_iso(i) for i in range(n)]
    prev = Fraction(0)
    for i in range(n):
        want = nav[i] - prev - flow_usd[i]
        assert _close(stored_pnl[_iso(i)], want), (i, stored_pnl[_iso(i)], float(want))
        prev = nav[i]

    # the writer's identity, independent of the code: terminal = prev0 + sum(pnl) + sum(flows)
    terminal = payload["realized_terminal_usd"]
    assert _close(terminal, nav[-1])
    assert math.isclose(
        terminal,
        math.fsum(stored_pnl.values()) + math.fsum(stored_flows.values()),
        rel_tol=_REL,
        abs_tol=_ABS,
    )

    # the event-time flows field is untouched: still the usd_signed values
    event = {r["utc_day_iso"]: r["usd_signed"] for r in payload["flows"]}
    assert sorted(event) == want_flow_days
    for i in range(n):
        if flow_usd[i] != 0:
            assert math.isclose(event[_iso(i)], float(flow_usd[i] * Fraction(1013, 1000)), rel_tol=_REL)
            assert not math.isclose(event[_iso(i)], stored_flows[_iso(i)], rel_tol=1e-6)

    # the reader hands back the same two day-keyed maps
    basis = read_writer_basis(payload)
    assert basis is not None
    assert basis == (stored_flows, stored_pnl)


# ── Task 2: the stored fields are refused, read and pinned honestly ──────────


def _series(values: list[float], start: int = 0) -> pd.Series:
    return pd.Series(
        values, index=pd.DatetimeIndex([pd.Timestamp(_iso(start + i)) for i in range(len(values))])
    )


@pytest.mark.parametrize("bad", [float("nan"), float("inf"), float("-inf")], ids=["nan", "inf", "-inf"])
@pytest.mark.parametrize("which", ["pnl", "flows"])
def test_a_non_finite_value_is_refused_before_the_upsert_without_naming_an_amount(
    which: str, bad: float
) -> None:
    from services.allocator_equity_derive import writer_basis_payload
    from services.nav_twr import NavReconstructionError

    pnl = _series([1.0, 2.0, 3.0])
    flows = _series([0.0, 5.0, 0.0])
    if which == "pnl":
        pnl = _series([1.0, bad, 3.0])
    else:
        flows = _series([0.0, bad, 0.0])
    with pytest.raises(NavReconstructionError, match="refusing to persist it") as exc:
        writer_basis_payload(pnl, flows)
    assert "nan" not in str(exc.value).lower() and "inf" not in str(exc.value).lower()
    assert not any(ch.isdigit() for ch in str(exc.value))  # counts-only: no amount, no day


def test_the_payload_keeps_every_nav_day_of_pnl_and_only_the_nonzero_flow_days() -> None:
    from services.allocator_equity_derive import writer_basis_payload

    payload = writer_basis_payload(_series([0.0, -2.5, 3.0]), _series([7.0, 0.0, 0.0]))
    assert payload == {
        "composed_flows": [{"utc_day_iso": _iso(0), "flow_usd": 7.0}],
        "composed_day_pnl": [
            {"utc_day_iso": _iso(0), "pnl_usd": 0.0},
            {"utc_day_iso": _iso(1), "pnl_usd": -2.5},
            {"utc_day_iso": _iso(2), "pnl_usd": 3.0},
        ],
    }
    assert read_writer_basis(payload) == (
        {_iso(0): 7.0},
        {_iso(0): 0.0, _iso(1): -2.5, _iso(2): 3.0},
    )


def _good() -> dict:
    return {
        "composed_flows": [{"utc_day_iso": "2026-02-01", "flow_usd": 5.0}],
        "composed_day_pnl": [
            {"utc_day_iso": "2026-02-01", "pnl_usd": 1.0},
            {"utc_day_iso": "2026-02-02", "pnl_usd": 2.0},
        ],
    }


@pytest.mark.parametrize("payload", [{}, {"composed_flows": None, "composed_day_pnl": None}],
                         ids=["absent", "null"])
def test_an_older_row_reads_as_none(payload: dict) -> None:
    assert read_writer_basis(payload) is None


@pytest.mark.parametrize("missing", ["composed_flows", "composed_day_pnl"])
@pytest.mark.parametrize("how", ["absent", "null"])
def test_one_field_without_the_other_is_a_corrupt_input_not_a_guess(missing: str, how: str) -> None:
    payload = _good()
    if how == "absent":
        del payload[missing]
    else:
        payload[missing] = None
    with pytest.raises(ValueError, match="must come together"):
        read_writer_basis(payload)


def _with(field: str, rows: object) -> dict:
    payload = _good()
    payload[field] = rows
    return payload


@pytest.mark.parametrize(
    ("payload", "match"),
    [
        (_with("composed_flows", [{"utc_day_iso": "2026-02-01", "flow_usd": 1.0},
                                  {"utc_day_iso": "2026-02-01", "flow_usd": 2.0}]), "duplicate day"),
        (_with("composed_day_pnl", [{"utc_day_iso": "2026-02-01", "pnl_usd": 1.0},
                                    {"utc_day_iso": "2026-02-01", "pnl_usd": 2.0}]), "duplicate day"),
        (_with("composed_day_pnl", [{"utc_day_iso": "not-a-day", "pnl_usd": 1.0}]), "Invalid isoformat"),
        (_with("composed_flows", [{"utc_day_iso": "2026-02-01", "flow_usd": "5.0"}]), "non-numeric"),
        (_with("composed_day_pnl", [{"utc_day_iso": "2026-02-01", "pnl_usd": True}]), "non-numeric"),
        (_with("composed_day_pnl", [{"utc_day_iso": "2026-02-01", "pnl_usd": float("nan")}]), "non-finite"),
        (_with("composed_flows", [{"utc_day_iso": "2026-02-01", "flow_usd": float("inf")}]), "non-finite"),
        (_with("composed_flows", [{"utc_day_iso": "2026-02-01"}]), "malformed row"),
        (_with("composed_day_pnl", {"2026-02-01": 1.0}), "not a list"),
    ],
    ids=["dup-flow", "dup-pnl", "bad-day", "str-amount", "bool-amount", "nan", "inf", "no-amount", "not-a-list"],
)
def test_a_malformed_stored_field_raises_rather_than_being_read_as_a_guess(
    payload: dict, match: str
) -> None:
    with pytest.raises(ValueError, match=match):
        read_writer_basis(payload)


@pytest.mark.asyncio
async def test_a_derive_without_a_terminal_or_day_pnl_stores_neither_field() -> None:
    """The gate: the fields travel with ``realized_terminal_*`` (the compose rolls from that
    terminal), so a derive that stored none of those stores none of these either."""
    from unittest.mock import MagicMock, patch

    ledger, *_ = _book_ledger()
    payload = await _run_derive(
        ledger,
        extra_patches=[
            patch(
                "services.broker_dailies.native_ledger_realized_terminal",
                new=MagicMock(return_value=None),
            )
        ],
    )
    assert "realized_terminal_usd" not in payload
    assert "composed_flows" not in payload and "composed_day_pnl" not in payload

    payload = await _run_derive(
        ledger,
        extra_patches=[
            patch(
                "services.broker_dailies.native_ledger_day_pnl",
                new=MagicMock(return_value=pd.Series(dtype="float64")),
            )
        ],
    )
    assert "composed_flows" not in payload and "composed_day_pnl" not in payload


async def _run_mt5_key_derive(
    monkeypatch, deals: list[dict], *, equity: float, balance: float, currency: str = "USD"
) -> tuple[dict, dict]:
    """The MT5 key-mode derive over the offline transport, through the whole job.

    Returns ``(key_inputs payload, capture)``; the capture holds the ``csv_daily_returns``
    rows the compose later reads back."""
    import services.mt5_concurrency as mt5_conc
    from unittest.mock import AsyncMock, patch

    from services.job_worker import DispatchOutcome, run_derive_broker_dailies_job
    from tests.test_mt5_derive_branch import (
        _apply,
        _build_ctx as _mt5_build_ctx,
        _FakeMt5Transport,
    )

    monkeypatch.setenv("MT5_ENABLED", "true")
    transport = _FakeMt5Transport(
        account={"equity": equity, "balance": balance, "currency": currency, "login": 123456},
        deals=deals,
    )
    ctx, capture = _mt5_build_ctx(transport)
    ctx.strategy_row = None
    mt5_conc.reset_terminal_state_for_tests()
    try:
        with _apply([
            patch("services.job_worker._allocator_key_preflight", new=AsyncMock(return_value=ctx)),
            patch("services.job_worker.aclose_exchange", new=AsyncMock()),
            patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        ]):
            result = await run_derive_broker_dailies_job(
                {"id": "j-mt5-basis", "kind": "derive_broker_dailies", "api_key_id": "key-mt5"}
            )
    finally:
        mt5_conc.reset_terminal_state_for_tests()
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    return _key_inputs_payload(capture, "key-mt5"), capture


@pytest.mark.asyncio
async def test_an_mt5_key_mode_derive_stores_its_composed_flows_and_day_pnl(monkeypatch) -> None:
    """164.6.6.2.3 plan 06 (D-14, founder FLOWTIMING-Q1): the MT5 derive stores the writer basis
    the Deribit derive does, through the same serializer. The values are checked against the
    exact book the ledger was built from (day P&L = the book's own P&L, day 0 against an empty
    account; flows = the book's deposits and withdrawals), and the reader round-trips them."""
    from tests.test_allocator_equity_dropped_day_pnl import _mt5_deals, funding_and_dominated_book

    book = funding_and_dominated_book()
    nav_t = float(book.nav[-1])
    payload, _capture = await _run_mt5_key_derive(
        monkeypatch, _mt5_deals(book), equity=nav_t, balance=nav_t
    )
    assert "realized_terminal_usd" in payload and "dropped_day_pnl" in payload
    assert "writer_basis_withheld" not in payload  # 229: a USD MT5 key stores its basis, no token

    stored_flows = {r["utc_day_iso"]: r["flow_usd"] for r in payload["composed_flows"]}
    stored_pnl = {r["utc_day_iso"]: r["pnl_usd"] for r in payload["composed_day_pnl"]}
    assert sorted(stored_pnl) == list(book.days)
    assert sorted(stored_flows) == [d for d, f in zip(book.days, book.flow) if f != 0]
    for i, day in enumerate(book.days):
        assert _close(stored_pnl[day], book.pnl[i]), day
        if book.flow[i] != 0:
            assert _close(stored_flows[day], book.flow[i]), day
    # the writer's identity, independent of the code: terminal = sum(pnl) + sum(flows)
    assert math.isclose(
        payload["realized_terminal_usd"],
        math.fsum(stored_pnl.values()) + math.fsum(stored_flows.values()),
        rel_tol=_REL,
        abs_tol=_ABS,
    )
    assert read_writer_basis(payload) == (stored_flows, stored_pnl)


# ── 164.6.6.2.3 plan 06: the compose reproduces the writer's levels on a timed flow day ──────


def _event_levels(
    flows: list[tuple[int, Fraction]], positions: list[tuple[int, int, Fraction]], last_day: int
) -> dict[int, Fraction]:
    """The exact end-of-day NAV on every UTC day from the first event to ``last_day``.

    Independent of the code under test: a flow lands on its own day, a position's P&L on the
    day it CLOSES, and a day with no event carries the previous level. ``flows`` are
    ``(utc_ms, signed amount)``, ``positions`` ``(open_ms, close_ms, pnl)``; days are
    ``utc_ms // 86_400_000``. No return convention enters, which is the point."""
    day_of = lambda ms: ms // 86_400_000  # noqa: E731
    first = min([day_of(ms) for ms, _a in flows] + [day_of(c) for _o, c, _p in positions])
    level = Fraction(0)
    out: dict[int, Fraction] = {}
    for day in range(first, last_day + 1):
        level += sum((a for ms, a in flows if day_of(ms) == day), Fraction(0))
        level += sum((p for _o, c, p in positions if day_of(c) == day), Fraction(0))
        out[day] = level
    return out


def _replay_from_derive(payload: dict, capture: dict, *, with_basis: bool):
    """``replay_key_equity`` fed exactly what the compose job reads back from the derive's
    two stores: the ``csv_daily_returns`` rows and the ``key_inputs`` payload."""
    from services.allocator_equity_derive import (
        read_dropped_day_pnl,
        read_realized_terminal,
        replay_key_equity,
    )
    from tests.test_allocator_equity_dropped_day_pnl import _csv_returns

    kwargs: dict = {}
    if with_basis:
        basis = read_writer_basis(payload)
        assert basis is not None
        w_flows, w_pnl = basis
        kwargs = {
            "writer_day_pnl": w_pnl,
            "writer_flows": [ExternalFlow(d, a) for d, a in w_flows.items()],
        }
    return replay_key_equity(
        _csv_returns(capture),
        [ExternalFlow(f["utc_day_iso"], f["usd_signed"]) for f in payload["flows"]],
        payload["anchor_usd"],
        history_reaches_inception=True,
        dropped_day_pnl=read_dropped_day_pnl(payload),
        realized_terminal=read_realized_terminal(payload),
        **kwargs,
    )


_MM2X_USD_SCALE = Fraction(100_000)


def _timed_mm2x_events(scale: Fraction = _MM2X_USD_SCALE):
    """The tracer: MM-2x's day with in-day times (plan 05), scaled into dollars. 0.1 x scale
    deposited at 08:00 on day 0, 1.0 x scale deposited at 09:00 on day 1, one position opened
    10:00 and closed 15:00 on day 1 for +0.011 x scale. The return is measured on the capital
    the position was opened on, 0.011 / 1.1 = 0.01, at any scale.

    The scale only lifts the book over the USD dust floor ($1000), which a 0.1 BTC base is
    under; the SHAPE (prior level / deposit / P&L = 0.1 / 1.0 / 0.011) is the founder's."""
    from tests.test_mt5_deal_reconstruction import (
        _MM2X_FIRST_DEPOSIT,
        _timed_flow_deal,
        _timed_position_deals,
        _utc_ms,
    )

    d0 = _MM2X_FIRST_DEPOSIT
    d1 = d0 + timedelta(1)
    flows = [(_utc_ms(d0, 8), Fraction("0.1") * scale), (_utc_ms(d1, 9), Fraction(1) * scale)]
    d2, d3 = d0 + timedelta(2), d0 + timedelta(3)
    positions = [
        (_utc_ms(d1, 10), _utc_ms(d1, 15), Fraction("0.011") * scale),
        # two ordinary trading days after it (a key needs two usable return days to derive)
        (_utc_ms(d2, 9), _utc_ms(d2, 16), Fraction("0.021") * scale),
        (_utc_ms(d3, 8), _utc_ms(d3, 12), Fraction("-0.013") * scale),
    ]
    deals = [_timed_flow_deal(ms, amount) for ms, amount in flows]
    for position_id, position in enumerate(positions, start=1001):
        deals += _timed_position_deals(position_id, *position)
    return deals, flows, positions


@pytest.mark.asyncio
async def test_a_timed_deposit_day_replays_to_the_writers_own_levels(monkeypatch) -> None:
    """Pitfall 1 closed (D-14): with the stored basis the compose's prior level on the deposit
    day is the writer's NAV, 0.1 of the book; the legacy inversion of the cohort return gives
    0.1099 of it.

    The oracle is the event list in ``Fraction`` (``_event_levels``): the prior level is
    exactly 0.1 x scale, whatever return convention the stored returns use."""
    from tests.test_allocator_equity_dropped_day_pnl import _csv_returns
    from tests.test_mt5_deal_reconstruction import _MM2X_FIRST_DEPOSIT, _utc_ms

    scale = _MM2X_USD_SCALE
    deals, flows, positions = _timed_mm2x_events()
    day0 = _utc_ms(_MM2X_FIRST_DEPOSIT) // 86_400_000
    levels = _event_levels(flows, positions, last_day=day0 + 3)
    day1 = day0 + 1
    assert levels[day0] == Fraction(1, 10) * scale
    assert levels[day1] == Fraction(1111, 1000) * scale
    terminal = float(levels[day0 + 3])

    payload, capture = await _run_mt5_key_derive(
        monkeypatch, deals, equity=terminal, balance=terminal
    )
    iso0, iso1 = ((_EPOCH_DAY + timedelta(days=d)).isoformat() for d in (day0, day1))

    # the stored return is the cohort one, so the legacy inversion CANNOT be exact here
    assert float(_csv_returns(capture)[iso1]) == pytest.approx(0.011 / 1.1, rel=1e-9)

    with_basis = _replay_from_derive(payload, capture, with_basis=True)
    assert with_basis.flags.get("writer_basis") is True
    assert "writer_basis_mismatch" not in with_basis.flags
    assert with_basis.degrade_reasons == frozenset()
    for day, level in levels.items():
        iso = (_EPOCH_DAY + timedelta(days=day)).isoformat()
        assert _close(float(with_basis.equity[iso]), level), iso

    legacy = _replay_from_derive(payload, capture, with_basis=False)
    miss = float(legacy.equity[iso0]) / float(scale)
    assert miss == pytest.approx(0.111 / 1.01, rel=1e-9)  # the Pitfall 1 figure, about 0.1099
    assert abs(miss - 0.1) / 0.1 > 0.05  # the test can fail: the legacy roll is off by ~10%


def _timed_shape(name: str):
    """Exact event lists ``(flows, positions)`` in dollars for the shapes below."""
    from tests.test_mt5_deal_reconstruction import _MM2X_FIRST_DEPOSIT, _utc_ms

    S = _MM2X_USD_SCALE
    d = [_MM2X_FIRST_DEPOSIT + timedelta(i) for i in range(6)]
    if name == "mixed":
        flows = [
            (_utc_ms(d[0], 8), Fraction("0.1") * S),
            (_utc_ms(d[1], 9), Fraction(1) * S),
            (_utc_ms(d[3], 12), Fraction("-0.5") * S),  # a withdrawal AFTER position C opened
            (_utc_ms(d[4], 12), Fraction("0.3") * S),
        ]
        positions = [
            (_utc_ms(d[1], 10), _utc_ms(d[1], 15), Fraction("0.011") * S),
            (_utc_ms(d[1], 20), _utc_ms(d[3], 11), Fraction("-0.02") * S),  # overnight, d2 quiet
            (_utc_ms(d[3], 9), _utc_ms(d[3], 18), Fraction("0.05") * S),
            (_utc_ms(d[4], 13), _utc_ms(d[4], 20), Fraction("0.03") * S),  # opened after the deposit
        ]
    elif name == "deposit-after-every-open":
        # the end-of-day case: the deposit lands after the position closed, so the cohort return
        # IS the end-of-day return and the legacy inversion is exact too
        flows = [(_utc_ms(d[0], 8), Fraction("0.1") * S), (_utc_ms(d[1], 16), Fraction(1) * S)]
        positions = [
            (_utc_ms(d[1], 8), _utc_ms(d[1], 15), Fraction("0.011") * S),
            (_utc_ms(d[2], 9), _utc_ms(d[2], 16), Fraction("0.021") * S),
            (_utc_ms(d[3], 8), _utc_ms(d[3], 12), Fraction("-0.013") * S),
        ]
    else:
        raise AssertionError(name)
    return flows, positions


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("shape", "legacy_misses"), [("mixed", True), ("deposit-after-every-open", False)]
)
async def test_the_writer_basis_replays_every_level_of_a_timed_ledger_exactly(
    monkeypatch, shape: str, legacy_misses: bool
) -> None:
    """Every level of a multi-day timed ledger (overnight position, a quiet gap day, a
    withdrawal after a position opened, a deposit before and after opens) equals the exact
    event-list NAV when the compose rolls on the stored basis. The legacy roll is wrong on the
    shape with a deposit BEFORE an open and exact on the one without, which is what shows the
    basis is doing the work and not the fixture."""
    from tests.test_mt5_deal_reconstruction import (
        _timed_flow_deal,
        _timed_position_deals,
    )

    flows, positions = _timed_shape(shape)
    day_of = lambda ms: ms // 86_400_000  # noqa: E731
    last = max([day_of(ms) for ms, _a in flows] + [day_of(c) for _o, c, _p in positions])
    levels = _event_levels(flows, positions, last_day=last)
    deals = [_timed_flow_deal(ms, amount) for ms, amount in flows]
    for position_id, position in enumerate(positions, start=2001):
        deals += _timed_position_deals(position_id, *position)
    terminal = float(levels[last])

    payload, capture = await _run_mt5_key_derive(
        monkeypatch, deals, equity=terminal, balance=terminal
    )
    with_basis = _replay_from_derive(payload, capture, with_basis=True)
    assert with_basis.flags.get("writer_basis") is True
    assert "writer_basis_mismatch" not in with_basis.flags
    assert with_basis.degrade_reasons == frozenset()
    worst_basis = 0.0
    for day, level in levels.items():
        iso = (_EPOCH_DAY + timedelta(days=day)).isoformat()
        assert _close(float(with_basis.equity[iso]), level), iso
        worst_basis = max(worst_basis, abs(float(with_basis.equity[iso]) - float(level)) / float(level))
    assert worst_basis < 1e-9

    legacy = _replay_from_derive(payload, capture, with_basis=False)
    worst_legacy = max(
        abs(float(legacy.equity[(_EPOCH_DAY + timedelta(days=day)).isoformat()]) - float(level))
        / float(level)
        for day, level in levels.items()
    )
    if legacy_misses:
        assert worst_legacy > 0.05
    else:
        assert worst_legacy < 1e-9


# ── 164.6.6.2.3 plan 06 Task 2: a native-unit (BTC) MT5 key ─────────────────────────────────

_BTC_DAYS = [date(2026, 10, 4) + timedelta(i) for i in range(5)]  # 10-04 .. 10-08
# Moving closes, quiet days included: a quiet native day still has a USD return and a USD P&L
# (the held balance revalued), which is why the stored basis must cover every calendar day.
_BTC_CLOSES = {
    "2026-10-04": 60000.0,
    "2026-10-05": 61000.0,
    "2026-10-06": 59500.0,
    "2026-10-07": 63000.0,
    "2026-10-08": 64000.0,
}


def _btc_timed_ledger(hole: bool = False):
    """The MM-2x timed shape in BTC (0.1 deposited 08:00, 1.0 deposited 09:00 with a position
    opened 10:00 and closed 15:00 on the second day), then a quiet day and two trading days.
    Exact events for the oracle plus the MT5 deals that carry the same instants."""
    from tests.test_mt5_deal_reconstruction import _timed_flow_deal, _timed_position_deals, _utc_ms

    d = _BTC_DAYS
    flows = [(_utc_ms(d[0], 8), Fraction("0.1")), (_utc_ms(d[1], 9), Fraction(1))]
    positions = [
        (_utc_ms(d[1], 10), _utc_ms(d[1], 15), Fraction("0.011")),
        (_utc_ms(d[3], 9), _utc_ms(d[3], 16), Fraction("0.021")),
        (_utc_ms(d[4], 8), _utc_ms(d[4], 12), Fraction("-0.013")),
    ]
    deals = [_timed_flow_deal(ms, amount) for ms, amount in flows]
    for position_id, position in enumerate(positions, start=3001):
        deals += _timed_position_deals(position_id, *position)
    return deals, flows, positions


def _btc_usd_oracle(flows, positions, closes: dict[str, float]):
    """Per-day USD level, flow and P&L of the BTC key, in ``Fraction``.

    ``N_d`` is the exact native level (event list, carried across quiet days). The USD level is
    that level times ITS OWN day's close, the USD flow is the native flow times ITS OWN day's
    close, and the P&L is the level identity ``L_d - L_{d-1} - F_d`` with an empty account
    before the first day. Nothing here reads a deal row or a return."""
    day_of = lambda ms: ms // 86_400_000  # noqa: E731
    first = _BTC_DAYS[0]
    last = _BTC_DAYS[-1]
    n_levels = _event_levels(flows, positions, last_day=(last - _EPOCH_DAY).days)
    out = {}
    prev_level = Fraction(0)
    for i in range((last - first).days + 1):
        day = first + timedelta(i)
        key = (day - _EPOCH_DAY).days
        close = Fraction(str(closes[day.isoformat()]))
        level = n_levels[key] * close
        flow = sum((a for ms, a in flows if day_of(ms) == key), Fraction(0)) * close
        out[day.isoformat()] = (level, flow, level - prev_level - flow)
        prev_level = level
    return out


async def _derive_btc_key(monkeypatch, deals, *, equity: float, closes: dict[str, float]):
    from tests.test_derive_allocator_equity_job import _derive_mt5_key, _persisted_ki_payload
    from tests.test_mt5_derive_branch import _btc_closes_on

    result, capture = await _derive_mt5_key(
        monkeypatch,
        {"equity": equity, "balance": equity, "currency": "BTC", "login": 123456},
        deals=deals,
        btc_closes=_btc_closes_on(*closes.items()),
    )
    assert result.outcome.name == "DONE", (result.error_kind, result.error_message)
    return _persisted_ki_payload(capture), capture


@pytest.mark.asyncio
async def test_a_hole_free_btc_key_stores_the_usd_level_identity_and_replays_exactly(
    monkeypatch,
) -> None:
    """164.6.6.2.3 plan 06 (D-14), native half. A BTC key with no unpriced day stores
    ``composed_day_pnl_t = L_t - L_{t-1} - F_t`` with ``L`` the native level times its own day's
    close, ``F`` the native flow times its own day's close, on EVERY calendar day (the quiet
    day included, where the held balance is revalued). The compose then reproduces the USD
    levels exactly although the stored returns are cohort returns x price moves."""
    deals, flows, positions = _btc_timed_ledger()
    oracle = _btc_usd_oracle(flows, positions, _BTC_CLOSES)
    last = _BTC_DAYS[-1].isoformat()
    native_terminal = float(
        sum((a for _m, a in flows), Fraction(0)) + sum((p for *_x, p in positions), Fraction(0))
    )
    payload, capture = await _derive_btc_key(
        monkeypatch, deals, equity=native_terminal, closes=_BTC_CLOSES
    )

    assert payload["unpriced_days"] == [] and payload["segment_terminals"] == []
    assert "writer_basis_withheld" not in payload  # 229: a stored basis carries no token
    stored_pnl = {r["utc_day_iso"]: r["pnl_usd"] for r in payload["composed_day_pnl"]}
    stored_flows = {r["utc_day_iso"]: r["flow_usd"] for r in payload["composed_flows"]}
    assert sorted(stored_pnl) == [d.isoformat() for d in _BTC_DAYS]  # dense, the quiet day too
    for day, (_level, flow, pnl) in oracle.items():
        assert math.isclose(stored_pnl[day], float(pnl), rel_tol=1e-9, abs_tol=1e-6), day
        if flow != 0:
            assert math.isclose(stored_flows[day], float(flow), rel_tol=1e-9), day
    assert sorted(stored_flows) == sorted(d for d, (_l, f, _p) in oracle.items() if f != 0)
    # the quiet day's USD P&L is the revaluation of the held balance, not zero
    assert oracle["2026-10-06"][2] != 0 and abs(stored_pnl["2026-10-06"]) > 1.0
    # the writer-mode conditions hold on the derive's own output
    assert payload["realized_terminal_day"] == last == max(stored_pnl)

    replay = _replay_from_derive(payload, capture, with_basis=True)
    assert replay.flags.get("writer_basis") is True
    assert "writer_basis_mismatch" not in replay.flags
    assert replay.degrade_reasons == frozenset()
    for day, (level, _f, _p) in oracle.items():
        assert math.isclose(float(replay.equity[day]), float(level), rel_tol=1e-9), day

    # without the basis the cohort return makes the legacy roll miss the deposit day's level
    legacy = _replay_from_derive(payload, capture, with_basis=False)
    first = _BTC_DAYS[0].isoformat()
    want_first = float(oracle[first][0])
    assert abs(float(legacy.equity[first]) - want_first) / want_first > 0.05


_HOLE_BTC_CLOSES = {  # no close on 10-06: 10-06 and 10-07 cannot be priced
    "2026-10-04": 60000.0,
    "2026-10-05": 61000.0,
    "2026-10-07": 63000.0,
    "2026-10-08": 64000.0,
}


def _btc_hole_timed_ledger():
    """Five BTC days with a timed deposit-and-trade day (10-05) and a hole at 10-06 / 10-07."""
    from tests.test_mt5_deal_reconstruction import _timed_flow_deal, _timed_position_deals, _utc_ms

    d = _BTC_DAYS
    flows = [(_utc_ms(d[0], 8), Fraction(1)), (_utc_ms(d[1], 9), Fraction("0.5"))]
    positions = [
        (_utc_ms(d[1], 10), _utc_ms(d[1], 15), Fraction("0.015")),
        (_utc_ms(d[2], 9), _utc_ms(d[2], 16), Fraction("0.02")),
        (_utc_ms(d[3], 9), _utc_ms(d[3], 16), Fraction("0.005")),
        (_utc_ms(d[4], 9), _utc_ms(d[4], 16), Fraction("0.03")),
    ]
    deals = [_timed_flow_deal(ms, amount) for ms, amount in flows]
    for position_id, position in enumerate(positions, start=4001):
        deals += _timed_position_deals(position_id, *position)
    return deals


@pytest.mark.asyncio
async def test_a_holed_btc_key_with_a_timed_day_withholds_the_basis_and_the_terminals(
    monkeypatch,
) -> None:
    """The one shape the compose cannot replay exactly. The key has an interior unpriced hole,
    so the compose would split it in segments and roll each from a stored level; a stored
    terminal rolls the segment back through the cohort returns, which is off on the timed day.
    The derive therefore stores no basis AND no ``segment_terminals``; the compose's existing
    missing-terminal rule then composes the key unsplit and degrades the book as
    ``key_inputs_mismatch`` (blocking). Better a loud refusal than silently wrong levels."""
    deals = _btc_hole_timed_ledger()
    payload, capture = await _derive_btc_key(
        monkeypatch, deals, equity=1.57, closes=_HOLE_BTC_CLOSES
    )

    assert payload["unpriced_days"] == ["2026-10-06", "2026-10-07"]
    assert payload["segment_terminals"] == []  # withheld (an empty list is the absent shape)
    assert "composed_flows" not in payload and "composed_day_pnl" not in payload

    from tests.test_allocator_equity_dropped_day_pnl import _csv_returns

    book = await _compose_job(
        [{"id": "key-mt5", "payload": payload, "returns": _csv_returns(capture),
          "api_key": {"exchange": "mt5"}}]
    )
    assert "key_inputs_mismatch" in book["degrade_reasons"]
    assert book["is_trustworthy"] is False
    # 229 MT5D-07: the same block now also names its cause on the row.
    assert payload["writer_basis_withheld"] == "interior_hole"


@pytest.mark.asyncio
async def test_a_holed_btc_key_with_no_timed_day_is_stored_exactly_as_today(monkeypatch) -> None:
    """No day was measured on a DayTiming (untimed deals: the day-level rule, whose return the
    legacy inversion handles), so the hole keeps its stored level and the key composes in
    segments as before. No basis either: a holed key never gets one (its segments would roll
    from a whole-key basis that does not fit them)."""
    from tests.test_derive_allocator_equity_job import _HOLE_CLOSES, _hole_deals

    payload, capture = await _derive_btc_key(
        monkeypatch, _hole_deals(), equity=1.06, closes=dict(_HOLE_CLOSES)
    )

    assert payload["unpriced_days"] == ["2026-10-06", "2026-10-07"]
    assert payload["segment_terminals"] == [
        {"utc_day_iso": "2026-10-05", "level_usd": pytest.approx(61610.0, abs=1e-9)}
    ]
    assert "composed_flows" not in payload and "composed_day_pnl" not in payload

    from tests.test_allocator_equity_dropped_day_pnl import _csv_returns

    book = await _compose_job(
        [{"id": "key-mt5", "payload": payload, "returns": _csv_returns(capture),
          "api_key": {"exchange": "mt5"}}]
    )
    assert "key_inputs_mismatch" not in book["degrade_reasons"]
    assert "writer_basis_withheld" not in payload  # untimed: no token, no block


# ── 229 plan 03 (MT5D-07): a timed MT5 key that stores no writer basis is blocked, by name ────

# No close on 10-07 (day 3) only: day 4 is priced. Unlike the hole shape above, nothing happens on
# the unpriced days, so the key has unpriced days but no INTERIOR hole (nothing separates).
_SILENT_BTC_CLOSES = {k: v for k, v in _BTC_CLOSES.items() if k != "2026-10-07"}


def _btc_silent_timed_ledger():
    """Deposit on day 0, a trade on day 1 with no flow, a timed deposit (09:00) then a SMALL
    position (10:00-15:00) on day 2, a flow-free trade on days 3 and 4. The timed trade is small and late on
    purpose: a large timed day trips ``inception_unreconciled`` and would block the book for the
    wrong reason (RESEARCH Pitfall 1)."""
    from tests.test_mt5_deal_reconstruction import _timed_flow_deal, _timed_position_deals, _utc_ms

    d = _BTC_DAYS
    flows = [(_utc_ms(d[0], 8), Fraction(1)), (_utc_ms(d[2], 9), Fraction("0.01"))]
    positions = [
        (_utc_ms(d[1], 9), _utc_ms(d[1], 16), Fraction("0.01")),
        (_utc_ms(d[2], 10), _utc_ms(d[2], 15), Fraction("0.0005")),
        # Untimed-in-effect trades on days 3 and 4: they give the days a native return row, which
        # the missing 10-07 close then leaves unpriced (days 3 and 4, nothing after them).
        (_utc_ms(d[3], 9), _utc_ms(d[3], 16), Fraction("0.001")),
        (_utc_ms(d[4], 9), _utc_ms(d[4], 16), Fraction("0.001")),
    ]
    deals = [_timed_flow_deal(ms, amount) for ms, amount in flows]
    for position_id, position in enumerate(positions, start=5001):
        deals += _timed_position_deals(position_id, *position)
    return deals


async def _derive_silent_btc_key(monkeypatch):
    return await _derive_btc_key(
        monkeypatch, _btc_silent_timed_ledger(), equity=1.0225, closes=_SILENT_BTC_CLOSES
    )


@pytest.mark.asyncio
async def test_a_timed_btc_key_with_a_trailing_unpriced_close_is_blocked_by_name(
    monkeypatch, caplog
) -> None:
    """MT5D-07 (founder ruling 2026-11-24, "Block it"). A timed MT5 key with a missing close but
    no interior hole stores neither a basis nor segment terminals, so before this phase it
    composed on the legacy roll with ``degrade_reasons == []`` and ``is_trustworthy`` True. The
    writer now stores the branch that returned no basis, the compose blocks the book as
    ``key_inputs_mismatch``, and each side logs one counts-only line."""
    import logging

    from tests.test_allocator_equity_dropped_day_pnl import _csv_returns

    with caplog.at_level(logging.WARNING):
        payload, capture = await _derive_silent_btc_key(monkeypatch)

    # Preconditions: a fixture that blocks for another reason, or is not this shape, must not pass.
    assert payload["unpriced_days"], payload["unpriced_days"]
    assert "2026-10-07" in payload["unpriced_days"]
    assert payload["segment_terminals"] == []
    assert "composed_flows" not in payload and "composed_day_pnl" not in payload

    # The writer names the branch that withheld the basis.
    assert payload.get("writer_basis_withheld") == "unpriced_days_without_interior_hole"
    derive_lines = [r.getMessage() for r in caplog.records if "stores no writer basis" in r.getMessage()]
    assert len(derive_lines) == 1, derive_lines
    assert "unpriced_days_without_interior_hole" in derive_lines[0]
    assert "123456" not in derive_lines[0]  # the login
    assert not any(day.isoformat() in derive_lines[0] for day in _BTC_DAYS)

    caplog.clear()
    with caplog.at_level(logging.WARNING):
        book = await _compose_job(
            [{"id": "key-mt5", "payload": payload, "returns": _csv_returns(capture),
              "api_key": {"exchange": "mt5"}}]
        )
    assert "key_inputs_mismatch" in book["degrade_reasons"], book["degrade_reasons"]
    assert book["is_trustworthy"] is False
    compose_lines = [r.getMessage() for r in caplog.records if "no writer basis" in r.getMessage()
                     and "compose" in r.getMessage()]
    assert len(compose_lines) == 1, compose_lines
    assert "key-mt5" not in compose_lines[0] and _ALLOC not in compose_lines[0]
    assert "unpriced_days_without_interior_hole=1" in compose_lines[0]


def _convert(closes: dict[str, float], *, days: int = 3):
    """``_convert_native_key_to_usd`` over a hand-built native key: levels 2.0, 2.2, 2.2, ...
    (a quiet third day), native P&L 0.5 then 0.2 then 0, no flows, so the native capital before
    day 0 is 2.0 - 0.5 = 1.5 BTC."""
    from services.job_worker import _convert_native_key_to_usd

    idx = pd.DatetimeIndex([pd.Timestamp(2026, 10, 4 + i) for i in range(days)])
    levels = pd.Series([2.0, 2.2, 2.2][:days], index=idx)
    pnl = pd.Series([0.5, 0.2, 0.0][:days], index=idx)
    returns = pd.Series([float("nan"), 0.1, 0.0][:days], index=idx)
    closes_s = pd.Series(
        list(closes.values()), index=pd.DatetimeIndex([pd.Timestamp(d) for d in closes])
    )
    return _convert_native_key_to_usd(
        unit="BTC", closes=closes_s, native_returns=returns, native_day_pnl=pnl,
        native_nav_levels=levels, native_flow_by_day={},
    )


def test_the_native_key_basis_is_the_usd_level_identity_with_a_priced_opening_capital() -> None:
    """Hand figures. Levels 2.0, 2.2, 2.2 BTC at closes 100, 110, 90: USD levels 200, 242, 198.
    The capital before day 0 is 1.5 BTC priced at day 0's close, 150, so P_0 = 200 - 150 = 50
    (native 0.5 x 100), P_1 = 242 - 200 = 42 (0.2 x 110 earned + 2.0 x 10 of price), and the
    quiet day P_2 = 198 - 242 = -44 (2.2 x -20 of price alone)."""
    out = _convert({"2026-10-04": 100.0, "2026-10-05": 110.0, "2026-10-06": 90.0})
    assert out.composed_day_pnl is not None and out.composed_flows is not None
    assert [float(v) for v in out.composed_day_pnl] == pytest.approx([50.0, 42.0, -44.0], abs=1e-9)
    assert len(out.composed_flows) == 0
    assert [d.date().isoformat() for d in out.composed_day_pnl.index] == [
        "2026-10-04", "2026-10-05", "2026-10-06",
    ]
    assert out.realized_terminal is not None
    assert out.realized_terminal[0] == out.composed_day_pnl.index[-1]  # the writer-mode terminal day


def test_the_native_key_basis_is_none_when_a_close_is_missing_never_a_neighbours() -> None:
    out = _convert({"2026-10-04": 100.0, "2026-10-06": 90.0})  # no close on 10-05
    assert out.unpriced_days
    assert out.composed_day_pnl is None and out.composed_flows is None


@pytest.mark.asyncio
async def test_a_ccxt_key_mode_derive_stores_neither_field() -> None:
    from tests.test_allocator_equity_realized_basis import _ordinary_book, _run_ccxt_key_mode

    book = _ordinary_book()
    nav_t = book.nav[-1]
    equity = float(nav_t + nav_t / 100)
    result, capture = await _run_ccxt_key_mode(
        book, venue="okx", equity=equity, upnl=float(nav_t / 100)
    )
    assert result.outcome.name == "DONE"
    payload = _key_inputs_payload(capture, "key-ccxt")
    assert "realized_terminal_usd" in payload  # the ccxt venue does store a terminal ...
    assert "composed_flows" not in payload and "composed_day_pnl" not in payload  # ... and no basis


@pytest.mark.asyncio
async def test_two_derives_over_the_same_stored_inputs_store_byte_equal_composed_fields(
    monkeypatch,
) -> None:
    """D-03: the second derive is built from the first's STORED ``account_summary`` against an
    exchange whose live state has since drifted; the stored composed fields are byte-equal."""
    import json

    from services import deribit_ingest as di
    from services.allocator_equity_derive import account_summary_payload, read_account_summary
    from services.broker_dailies import combine_native_ledger  # noqa: F401  (same path as the derive)
    from tests.test_deribit_ingest import _NativeAnchorStub, _patch_jul_index, _patch_pipeline
    from tests.test_derive_determinism import _A, _PERTURBATIONS, _rows_paginate

    from services.allocator_equity_derive import writer_basis_payload

    _patch_pipeline(
        monkeypatch, scopes=[di.Scope("main", None, True)],
        currencies={"main": ["BTC"]}, paginate=_rows_paginate(),
    )
    _patch_jul_index(monkeypatch)
    accrued = {**_A, "session_rpl": 0.03, "futures_session_rpl": 0.03,
               "equity": 9.01 + 0.1 + 1.20 + 0.03}
    live = _NativeAnchorStub(summaries=[accrued], index_price={"BTC": 60000.0})
    state = await di.fetch_deribit_native_account_state(live)
    ledger, report = await di.build_deribit_native_ledger(live, account_state=state)
    indexable = report.indexable_currencies
    first = writer_basis_payload(
        native_ledger_day_pnl(ledger, indexable), native_ledger_composed_flows(ledger, indexable)
    )

    stored = read_account_summary(json.loads(json.dumps(account_summary_payload(state))))
    assert stored is not None
    rebuilt = di.DeribitNativeAccountState.from_stored(stored)
    drifted, _ = _PERTURBATIONS["A"]
    after = _NativeAnchorStub(summaries=[drifted], index_price={"BTC": 61000.0})
    ledger2, report2 = await di.build_deribit_native_ledger(after, account_state=rebuilt)
    second = writer_basis_payload(
        native_ledger_day_pnl(ledger2, report2.indexable_currencies),
        native_ledger_composed_flows(ledger2, report2.indexable_currencies),
    )

    assert len(first["composed_day_pnl"]) >= 3 and first["composed_flows"]  # not trivially empty
    assert json.dumps(first, sort_keys=True) == json.dumps(second, sort_keys=True)
    assert after.summaries_calls == 0


# ═══ Plan 11, the compose half: the compose rolls on the writer's stored basis (D-06) ═══
#
# THE MEASURED SHAPE (plan 06 Task 1, H-D). From ONE key_inputs row per key, on PROD: the
# compose's implied start was 0.01311 of the first-return-day level, the writer's own prev0
# ratio was -8.5e-9. The compose rebuilds the writer's NAV from other numbers (event-time USD
# flows, stored returns, dropped days), so the gap accumulates over the history. The fixture
# reproduces that: the first deposit's event-time ``usd_signed`` is short of the writer's
# quantity x mark by 1.3% of the first-return-day level, so today's compose reads an implied
# start of that size, while the oracle account (a zero-start BTC book built forward in exact
# arithmetic) has a prev0 of exactly 0.

_MEASURED_C = Fraction(13, 1000)
_TRUST_REL = 1e-9
_ACCOUNT_LO, _ACCOUNT_HI = 0.012, 0.014


class _Measured:
    """The measured-shape account: ledger, the stored derive payload and the exact oracle."""

    def __init__(self) -> None:
        q_pnl, q_flow, marks, bal, nav = _btc_book()
        self.q_pnl, self.q_flow, self.marks, self.nav = q_pnl, q_flow, marks, nav
        n = len(q_pnl)
        self.n = n
        self.flow_usd = [q_flow[i] * marks[i] for i in range(n)]
        event = {i: self.flow_usd[i] for i in range(n) if q_flow[i] != 0}
        # the first deposit's event-time value falls short of quantity x mark by c x the level
        # on the first return day (day 1); the second deposit's event value is exact
        event[0] = self.flow_usd[0] - _MEASURED_C * nav[1]
        idx = pd.DatetimeIndex([pd.Timestamp(_iso(i)) for i in range(n)])
        self.ledger = NativeLedger(
            native_pnl={"BTC": pd.Series([float(x) for x in q_pnl], index=idx)},
            terminal_native_equity={"BTC": float(bal[-1])},
            marks={"BTC": pd.Series([float(m) for m in marks], index=idx)},
            native_flows=[
                ExternalFlow(_iso(i), float(event[i]), "BTC", float(q_flow[i]))
                for i in range(n)
                if q_flow[i] != 0
            ],
            terminal_upnl_native={},
            full_history=True,
        )
        self.returns, _ = combine_native_ledger(self.ledger, frozenset({"BTC"}))
        stored = self.returns.dropna()
        self.stored_returns = pd.Series(
            [float(v) for v in stored], index=[pd.Timestamp(d).date().isoformat() for d in stored.index]
        )

    def prev0(self) -> Fraction:
        """The writer's capital before day 0, from the independent oracle: day 0's P&L is the
        day's native P&L x its mark (the prior balance is zero), so nav0 - flow0 - pnl0."""
        return self.nav[0] - self.flow_usd[0] - self.q_pnl[0] * self.marks[0]


@pytest.fixture(scope="module")
def measured() -> _Measured:
    return _Measured()


@pytest.fixture(scope="module")
def measured_payload(measured: _Measured) -> dict:
    import asyncio

    return asyncio.run(_run_derive(measured.ledger))


def _legacy_inputs(payload: dict, returns: pd.Series):
    from services.allocator_equity_derive import read_dropped_day_pnl, read_realized_terminal
    from services.external_flows import validate_flow_shape

    flows = [
        validate_flow_shape(ExternalFlow(utc_day_iso=f["utc_day_iso"], usd_signed=float(f["usd_signed"])))
        for f in payload["flows"]
    ]
    return dict(
        returns=returns,
        flows=flows,
        anchor=float(payload["anchor_usd"]),
        history_reaches_inception=True,
        dropped_day_pnl=read_dropped_day_pnl(payload),
        realized_terminal=read_realized_terminal(payload),
    )


def _legacy_start_ratio(args: dict) -> float:
    """Today's compose start: the capital the legacy replay implies before the first flow, as
    a fraction of the level on the first return day (the quantity the inception check bounds)."""
    from services.allocator_equity_derive import _flows_by_day

    ke = args_replay(args)
    assert ke.equity is not None
    fbd = _flows_by_day(args["flows"])
    first_open = min(fbd)
    implied = (
        float(ke.equity.loc[first_open]) - fbd[first_open]
        - args["dropped_day_pnl"].get(first_open, 0.0)
    )
    return implied / float(ke.equity.loc[min(str(d) for d in args["returns"].index)])


def args_replay(args: dict):
    from services.allocator_equity_derive import replay_key_equity

    return replay_key_equity(
        args["returns"], args["flows"], args["anchor"],
        history_reaches_inception=args["history_reaches_inception"],
        dropped_day_pnl=args["dropped_day_pnl"],
        realized_terminal=args["realized_terminal"],
    )


def _guard_single(m: _Measured, payload: dict) -> float:
    """Fixture guard: today's compose reads the measured start, the writer's prev0 is zero."""
    assert m.prev0() == 0
    ratio = _legacy_start_ratio(_legacy_inputs(payload, m.stored_returns))
    assert _ACCOUNT_LO <= ratio <= _ACCOUNT_HI, ratio
    return ratio


_ALLOC = "alloc-basis"


async def _run_compose(
    members: list[dict], *, job_extra: dict | None = None, spy: dict | None = None
):
    """Run the compose job over stored rows exactly as given: ``(result, fake)``.

    Each member: ``id``, ``payload`` (the key_inputs payload as stored), ``returns`` (the stored
    return series), plus optional ``api_key`` overrides (exchange, sync status, share markers)."""
    from unittest.mock import patch

    from services.allocator_equity_compose import build_allocator_ledger
    from services.job_worker import run_derive_allocator_equity_job
    from tests.test_derive_allocator_equity_job import (
        DERIVED_TABLE,
        _FakeSupabase,
        _gate_key,
    )

    fake = _FakeSupabase({
        "api_keys": [
            _gate_key(m["id"], _ALLOC, **{"exchange": "deribit", **m.get("api_key", {})})
            for m in members
        ],
        "csv_daily_returns": [
            {"api_key_id": m["id"], "allocator_id": _ALLOC, "date": str(d), "daily_return": float(v)}
            for m in members
            for d, v in m["returns"].items()
        ],
        DERIVED_TABLE: [
            {"allocator_id": _ALLOC, "kind": f"key_inputs:{m['id']}", "payload": m["payload"]}
            for m in members
        ],
    })

    def _wrapped(ledger_flows, *a, **k):
        if spy is not None:
            spy["ledger_flows"] = {key: list(v) for key, v in ledger_flows.items()}
        return build_allocator_ledger(ledger_flows, *a, **k)

    with patch("services.job_worker.get_supabase", return_value=fake), patch(
        "services.allocator_equity_compose.build_allocator_ledger", side_effect=_wrapped
    ):
        result = await run_derive_allocator_equity_job(
            {"id": "j-basis", "kind": "derive_allocator_equity", "allocator_id": _ALLOC, **(job_extra or {})}
        )
    return result, fake


async def _compose_job(
    members: list[dict], *, job_extra: dict | None = None, spy: dict | None = None
) -> dict:
    """The equity_curve payload the compose job upserts (the job must end DONE)."""
    from tests.test_derive_allocator_equity_job import _curve_upserts, _extract_payload

    result, fake = await _run_compose(members, job_extra=job_extra, spy=spy)
    if result.outcome.name != "DONE":
        raise AssertionError((result.outcome, result.error_message))
    upserts = _curve_upserts(fake)
    assert len(upserts) == 1, fake.upserts
    return _extract_payload(upserts[0][1])


def _stored_row(payload: dict, *, live_over_terminal: float = 1.001, drop_fields: bool = False) -> dict:
    """The key_inputs payload as a compose job reads it: the live equity a hair above the
    writer's realized terminal (an open position), the as-of stamped to the terminal day."""
    out = {k: v for k, v in payload.items() if not (drop_fields and k in ("composed_flows", "composed_day_pnl"))}
    out["anchor_usd"] = float(payload["realized_terminal_usd"]) * live_over_terminal
    out["anchor_asof"] = f"{payload['realized_terminal_day']}T06:00:00+00:00"
    return out


def _curve_of(payload: dict) -> dict[str, float]:
    return {row["date"]: row["equity_usd"] for row in payload["curve"]}


def _assert_curve_is_the_oracle(payload: dict, nav: list[Fraction], upto: int) -> None:
    curve = _curve_of(payload)
    for i in range(upto):
        got, want = curve[_iso(i)], float(nav[i])
        assert math.isclose(got, want, rel_tol=_TRUST_REL), (i, got, want)


# ── Task 1: the compose's start is the writer's prev0 on the measured shape ───


@pytest.mark.asyncio
async def test_the_compose_start_matches_the_writers_prev0_on_the_measured_shape(
    measured: _Measured, measured_payload: dict
) -> None:
    ratio = _guard_single(measured, measured_payload)  # the fixture guard, before anything else
    assert ratio > 0.0

    spy: dict = {}
    payload = await _compose_job(
        [{"id": "key-drb", "payload": _stored_row(measured_payload), "returns": measured.stored_returns}],
        spy=spy,
    )

    assert payload["degrade_reasons"] == []
    assert payload["is_trustworthy"] is True
    assert "writer_basis" in payload["flags"]
    _assert_curve_is_the_oracle(payload, measured.nav, measured.n - 1)

    # the flags of the key itself: the opening run reconciles, it is not unreconciled
    args = _legacy_inputs(measured_payload, measured.stored_returns)
    stored = read_writer_basis(measured_payload)
    assert stored is not None
    from services.allocator_equity_derive import replay_key_equity

    ke = replay_key_equity(
        args["returns"], args["flows"], args["anchor"],
        history_reaches_inception=True,
        dropped_day_pnl=args["dropped_day_pnl"],
        realized_terminal=args["realized_terminal"],
        writer_flows=[ExternalFlow(d, a) for d, a in sorted(stored[0].items())],
        writer_day_pnl=stored[1],
    )
    assert "opening_flows_reconciled" in ke.flags
    assert "inception_unreconciled_flows" not in ke.flags
    assert ke.flags["writer_basis"] is True

    # the compose's flows for the key ARE the writer's composed flows (curve, ledger, MWR)
    got_flows = {str(f[0]): float(f[1]) for f in spy["ledger_flows"]["key-drb"]}
    assert got_flows == stored[0]
    assert got_flows != {f["utc_day_iso"]: f["usd_signed"] for f in measured_payload["flows"]}


@pytest.mark.asyncio
async def test_the_same_row_without_the_fields_composes_as_before(
    measured: _Measured, measured_payload: dict
) -> None:
    _guard_single(measured, measured_payload)
    spy: dict = {}
    payload = await _compose_job(
        [{
            "id": "key-drb",
            "payload": _stored_row(measured_payload, drop_fields=True),
            "returns": measured.stored_returns,
        }],
        spy=spy,
    )

    assert payload["degrade_reasons"] == ["inception_unreconciled"]
    assert payload["is_trustworthy"] is False
    assert "writer_basis" not in payload["flags"]
    # today's levels: the event-time roll (right on every day after the first deposit, whose
    # shortfall shows up in the start and nowhere else)
    _assert_curve_is_the_oracle(payload, measured.nav, measured.n - 1)
    event = {f["utc_day_iso"]: f["usd_signed"] for f in measured_payload["flows"]}
    assert {str(f[0]): float(f[1]) for f in spy["ledger_flows"]["key-drb"]} == event


class _Forward:
    """A small account built FORWARD in exact arithmetic, as the writer would store it.

    Day 0 is the funding day (a deposit of 1000, P&L 7). A day in ``skipped`` is a writer NAV day
    the stored returns leave out (it moves the NAV by +13 and has no return row, no flow). A day
    in ``gap`` is a day the writer has no NAV for at all: the returns carry a gap-fill row of
    exactly 0.0 there and the level is carried. Every other day has a return row and is in W.
    ``event_flows`` differ from the writer's flows by a hair, so the two roll paths cannot
    coincide by accident."""

    n = 10
    rets = {1: Fraction(1, 100), 2: Fraction(-1, 50), 3: Fraction(3, 100), 4: Fraction(-1, 200),
            5: Fraction(1, 200), 6: Fraction(-1, 100), 7: Fraction(2, 100), 8: Fraction(1, 100),
            9: Fraction(-3, 200)}
    flow = {0: Fraction(1000), 6: Fraction(250)}

    def __init__(self, *, skipped: frozenset[int] = frozenset(), gap: frozenset[int] = frozenset(),
                 drop_from_w: frozenset[int] = frozenset()) -> None:
        self.pnl: dict[int, Fraction] = {0: Fraction(7)}
        self.level: list[Fraction] = [Fraction(1007)]
        for t in range(1, self.n):
            if t in gap:
                self.pnl[t] = Fraction(0)
            elif t in skipped:
                self.pnl[t] = Fraction(13)
            else:
                self.pnl[t] = self.level[t - 1] * self.rets[t]
            self.level.append(self.level[t - 1] + self.pnl[t] + self.flow.get(t, 0))
        ret_days = [t for t in range(1, self.n) if t not in skipped]
        self.returns = pd.Series(
            {_iso(t): (0.0 if t in gap else float(self.rets[t])) for t in ret_days}, name="k"
        )
        # ``drop_from_w`` removes a NAV day from W while its (non-zero) return stays
        self.w_pnl = {
            _iso(t): float(p) for t, p in self.pnl.items() if t not in gap and t not in drop_from_w
        }
        self.w_flows = [ExternalFlow(_iso(t), float(f)) for t, f in self.flow.items()]
        self.event_flows = [ExternalFlow(_iso(t), float(f) * 1.01) for t, f in self.flow.items()]
        self.anchor = float(self.level[-1])
        self.terminal = (_iso(self.n - 1), float(self.level[-1]))

    def replay(self, *, terminal="default", basis=True, **kw):
        from services.allocator_equity_derive import replay_key_equity

        extra = (
            dict(writer_flows=self.w_flows, writer_day_pnl=self.w_pnl) if basis else {}
        )
        return replay_key_equity(
            self.returns, self.event_flows, self.anchor,
            history_reaches_inception=True,
            realized_terminal=self.terminal if terminal == "default" else terminal,
            **extra, **kw,
        )


def test_every_writer_pnl_day_is_replayed() -> None:
    """A writer NAV day the stored returns skip (no return row, no flow, no dropped-day P&L)
    still moves every earlier level. Without it in the replayed days the roll steps over it."""
    acct = _Forward(skipped=frozenset({4}))
    assert acct.pnl[4] != 0 and _iso(4) not in set(acct.returns.index) and 4 not in acct.flow  # guard

    ke = acct.replay()

    assert ke.flags.get("writer_basis") is True
    assert ke.equity is not None
    assert list(ke.equity.index) == [_iso(t) for t in range(acct.n)]  # the skipped day IS replayed
    for t in range(acct.n):
        assert float(ke.equity.loc[_iso(t)]) == pytest.approx(float(acct.level[t]), rel=1e-12), t
    assert ke.degrade_reasons == frozenset()


# ── Task 1: a stitched shared account takes the writer basis at the account level ───

# Three keys read ONE account. The two earlier members are eligible but not working
# (sync_status "error"), the kept key is working and starts last: the account is stitched.
# Each member holds its own window of the account's NAV days; the later members' first-day
# P&L is against the account's NAV the day before (the stored rows are slices of the one
# account oracle, so every member agrees on the days they share).
_STITCH_WINDOWS = {"key-A": (0, 7), "key-B": (5, 12), "key-M": (10, 17)}


def _member_rows(m: _Measured, full: dict, *, strip: frozenset[str] = frozenset()) -> list[dict]:
    full_flows = {r["utc_day_iso"]: r["usd_signed"] for r in full["flows"]}
    c_flows = {r["utc_day_iso"]: r["flow_usd"] for r in full["composed_flows"]}
    c_pnl = {r["utc_day_iso"]: r["pnl_usd"] for r in full["composed_day_pnl"]}
    dropped = {r["utc_day_iso"]: r["pnl_usd"] for r in full["dropped_day_pnl"]}
    cum: list[float] = []
    level = 0.0
    for i in range(m.n):
        level += c_pnl[_iso(i)] + c_flows.get(_iso(i), 0.0)
        cum.append(level)

    rows = []
    for key, (lo, hi) in _STITCH_WINDOWS.items():
        days = [_iso(i) for i in range(lo, hi + 1)]
        in_win = set(days)
        ret = m.stored_returns[[d for d in m.stored_returns.index if str(d) in in_win and str(d) != days[0]]]
        # a member's first NAV day carries no return of its own: it is a dropped day with a P&L
        member_dropped = {d: p for d, p in dropped.items() if d in in_win}
        member_dropped[days[0]] = c_pnl[days[0]]
        row = {
            "flows": [{"utc_day_iso": d, "usd_signed": v} for d, v in full_flows.items() if d in in_win],
            "anchor_usd": cum[hi] * 1.001,
            "anchor_null_reason": None,
            "anchor_asof": f"{_iso(hi)}T06:00:00+00:00",
            "venue": "deribit",
            "dropped_day_pnl": [{"utc_day_iso": d, "pnl_usd": p} for d, p in sorted(member_dropped.items())],
            "realized_terminal_usd": cum[hi],
            "realized_terminal_day": _iso(hi),
        }
        if key not in strip:
            row["composed_flows"] = [
                {"utc_day_iso": d, "flow_usd": v} for d, v in c_flows.items() if d in in_win
            ]
            row["composed_day_pnl"] = [{"utc_day_iso": d, "pnl_usd": c_pnl[d]} for d in days]
        api_key = {"venue_account_id": "venue-shared", "sync_status": "error"}
        if key != "key-A":
            api_key = {
                "account_share_kind": "duplicate",
                "account_shared_with_api_key_id": "key-A",
                "sync_status": "connected" if key == "key-M" else "error",
            }
        rows.append({"id": key, "payload": row, "returns": ret, "api_key": api_key})
    return rows


def _guard_stitched(m: _Measured, rows: list[dict]) -> float:
    """Fixture guard: the account's legacy stitched replay starts at the measured ratio."""
    from services.allocator_equity_derive import (
        read_dropped_day_pnl,
        stitch_dropped_day_pnl,
        stitch_shared_account,
    )
    from services.external_flows import validate_flow_shape

    def _flows(p):
        return [validate_flow_shape(ExternalFlow(f["utc_day_iso"], float(f["usd_signed"]))) for f in p["flows"]]

    assert m.prev0() == 0
    links = [(r["returns"], _flows(r["payload"])) for r in rows]
    stitched = stitch_shared_account(links)
    assert stitched is not None
    returns, flows = stitched
    dropped = stitch_dropped_day_pnl([r["returns"] for r in rows], [read_dropped_day_pnl(r["payload"]) for r in rows])
    kept = rows[-1]["payload"]
    args = dict(
        returns=returns, flows=flows, anchor=float(kept["anchor_usd"]),
        history_reaches_inception=True, dropped_day_pnl=dropped,
        realized_terminal=(kept["realized_terminal_day"], float(kept["realized_terminal_usd"])),
    )
    ratio = _legacy_start_ratio(args)
    assert _ACCOUNT_LO <= ratio <= _ACCOUNT_HI, ratio
    return ratio


@pytest.mark.asyncio
async def test_a_stitched_account_on_the_measured_shape_composes_on_the_writer_basis(
    measured: _Measured, measured_payload: dict
) -> None:
    rows = _member_rows(measured, measured_payload)
    _guard_stitched(measured, rows)

    spy: dict = {}
    payload = await _compose_job(rows, spy=spy)

    assert payload["degrade_reasons"] == []
    assert payload["is_trustworthy"] is True
    assert "shared_account_history_stitched" in payload["flags"]
    assert "writer_basis" in payload["flags"]
    _assert_curve_is_the_oracle(payload, measured.nav, measured.n - 1)
    # the stitched account's flows are the writer's composed flows, one owner per day
    full = {r["utc_day_iso"]: r["flow_usd"] for r in measured_payload["composed_flows"]}
    assert {str(f[0]): float(f[1]) for f in spy["ledger_flows"]["key-M"]} == full


# sha256 of the equity_curve payload today's code produces from the fieldless rows (the
# ``composed_at`` stamp excluded).
#
# FLOWTIMING (164.6.6.2.3 D-05) moved this pin, once, for one reason. The fixture account
# (``_btc_book``) deposits 9 BTC on day 2 against roughly 4 BTC held. The writer used to drop
# that day (``flow_dominated_guard``: no stored return, its P&L in ``dropped_day_pnl``); the
# guard is deleted, so day 2 now carries a return (its P&L over the prior NAV, the flow counted
# at the end of the day) and ``dropped_day_pnl`` keeps only the funding day.
# ``test_the_fieldless_pin_moved_only_by_the_measured_deposit_day`` proves that is the ONLY
# difference: withdraw the day-2 return and restore its dropped row, and the compose reproduces
# the sha recorded before the change, byte for byte.
_FIELDLESS_STITCHED_SHA256_BEFORE_FLOWTIMING = (
    "f0b6dda4fcff5153eb1d2e359f3f2d238ff07337e3ac9ac610c241ff3dd3b304"
)
_FIELDLESS_STITCHED_SHA256 = "4ab9c4094ace82c71116e49237bf2ffd35b28713117e04c68ebfbf190029bccb"


# SFH-02 (fix round 1): a stitched account that falls to today's roll because a member lacks a
# writer basis says so in the payload. These are the only payload fields the fieldless pin
# below ignores; the rest of the payload stays byte-equal to the recorded reference.
_ABSENT_TOKEN = "writer_basis_absent_stitched"
_PARTIAL_TOKEN = "writer_basis_partial_stitched"
_MISSING_COUNT = "writer_basis_missing_members"
_STITCHED_COUNT = "writer_basis_stitched_members"


def _stable(payload: dict) -> str:
    import json

    visibility = {_ABSENT_TOKEN, _PARTIAL_TOKEN}
    # 289: ``key_terminals`` and ``key_omissions`` are additive fields (the per-key AUM terminals
    # and the keys left out by name). The reference sha was recorded before they existed, so they
    # are set aside here; ``test_the_new_fields_are_the_only_new_bytes`` pins them separately.
    # 293: ``key_contributions`` and ``return_legs`` are additive too (the linked YTD contributions
    # and the leg roster). The reference sha was recorded before they existed, so they are set aside
    # here; ``test_the_contribution_fields_are_the_only_new_bytes`` pins them separately.
    body = {
        k: v
        for k, v in payload.items()
        if k
        not in (
            "inputs",
            "flags",
            "key_terminals",
            "key_omissions",
            "key_contributions",
            "return_legs",
        )
    }
    body["flags"] = [t for t in payload["flags"] if t not in visibility]
    body["inputs"] = {
        k: v
        for k, v in payload["inputs"].items()
        if k not in ("composed_at", _MISSING_COUNT, _STITCHED_COUNT)
    }
    return json.dumps(body, sort_keys=True)


@pytest.mark.asyncio
@pytest.mark.parametrize("missing", ["all", "key-A", "key-B", "key-M"])
async def test_a_stitched_account_without_the_fields_composes_as_today(
    measured: _Measured, measured_payload: dict, missing: str
) -> None:
    """All members or none: one member without the fields leaves the whole account on today's
    path, byte for byte. The reference is the payload today's code produced from the fieldless
    rows (its sha256 was recorded at the plan base, before the code changed). Only the SFH-02
    visibility fields (two flag tokens, two input counts) are set aside before hashing; the
    next test pins them."""
    import hashlib

    strip = frozenset(_STITCH_WINDOWS) if missing == "all" else frozenset({missing})
    rows = _member_rows(measured, measured_payload, strip=strip)
    _guard_stitched(measured, rows)
    payload = await _compose_job(rows)

    assert payload["degrade_reasons"] == ["inception_unreconciled"]
    assert "writer_basis" not in payload["flags"]
    # The day-2 deposit (9 BTC on ~4 BTC held) is a MEASURED day now (D-05): its stored return is
    # the exact oracle (NAV2 - NAV1 - F2) / NAV1, not a dropped day.
    day2 = (measured.nav[2] - measured.nav[1] - measured.flow_usd[2]) / measured.nav[1]
    assert measured.flow_usd[2] > measured.nav[1] / 2  # the deposit does dominate the prior NAV
    assert float(measured.stored_returns[_iso(2)]) == pytest.approx(float(day2), rel=1e-12)
    # And the pinned payload is not just stable, it is right: every level but the live-anchor
    # day is the oracle's exact NAV (the legacy roll differs from the writer only in the start).
    _assert_curve_is_the_oracle(payload, measured.nav, measured.n - 1)
    assert hashlib.sha256(_stable(payload).encode()).hexdigest() == _FIELDLESS_STITCHED_SHA256


@pytest.mark.asyncio
async def test_the_new_fields_are_the_only_new_bytes(
    measured: _Measured, measured_payload: dict
) -> None:
    """289: the stitched account carries ``key_terminals`` and nothing else new. The terminals sum
    to the curve's last point, and with them (and ``key_omissions``) set aside the payload still
    hashes to the sha recorded before 289, so no curve value, anchor or flag moved."""
    import hashlib
    import math

    strip = frozenset(_STITCH_WINDOWS)
    rows = _member_rows(measured, measured_payload, strip=strip)
    payload = await _compose_job(rows)

    terminals = payload["key_terminals"]
    assert terminals, "a composed curve carries at least one terminal"
    assert math.isclose(
        math.fsum(t["level_usd"] for t in terminals),
        payload["curve"][-1]["equity_usd"],
        rel_tol=1e-9,
        abs_tol=1e-6,
    )
    assert [t["api_key_id"] for t in terminals] == sorted(t["api_key_id"] for t in terminals)
    assert "key_omissions" not in payload
    assert hashlib.sha256(_stable(payload).encode()).hexdigest() == _FIELDLESS_STITCHED_SHA256


@pytest.mark.asyncio
async def test_the_contribution_fields_are_the_only_new_bytes(
    measured: _Measured, measured_payload: dict
) -> None:
    """293: the stitched account carries ``key_contributions`` and ``return_legs`` and nothing else
    new. The contributions add up to the compounded return of the stored ``returns`` rows of the
    last row's year (read from ``returns`` alone), and with both fields (and 289's) set aside the
    payload still hashes to the sha recorded before 293, so no stored return, curve point, flag or
    anchor moved. The sha is never re-pinned."""
    import hashlib
    import math

    strip = frozenset(_STITCH_WINDOWS)
    rows = _member_rows(measured, measured_payload, strip=strip)
    payload = await _compose_job(rows)

    # First: the byte pin, so a moved stored return, curve point, flag or anchor is named as such
    # before the contribution arms below (which read ``returns`` and would move with it).
    assert hashlib.sha256(_stable(payload).encode()).hexdigest() == _FIELDLESS_STITCHED_SHA256

    legs = payload["return_legs"]
    assert legs and legs == sorted(legs)
    returns = payload["returns"]
    year_start = f"{returns[-1]['date'][:4]}-01-01"
    ytd = math.prod(1.0 + row["r"] for row in returns if row["date"] >= year_start) - 1.0
    contributions = payload["key_contributions"]
    assert contributions
    assert [c["api_key_id"] for c in contributions] == sorted(c["api_key_id"] for c in contributions)
    assert abs(math.fsum(c["contribution_ytd"] for c in contributions) - ytd) <= 1e-9 * max(1.0, abs(ytd))


@pytest.mark.asyncio
@pytest.mark.parametrize("missing", ["all", "key-A", "key-B", "key-M"])
async def test_the_fieldless_pin_moved_only_by_the_measured_deposit_day(
    measured: _Measured, measured_payload: dict, missing: str
) -> None:
    """The FLOWTIMING re-pin, justified. Put the account back as the retired guard stored it
    (day 2 has no return row and its real P&L is a dropped-day row) and the compose reproduces
    the sha recorded before the change. So the only thing the new sha differs by is the day-2
    return the writer now stores."""
    import copy
    import hashlib

    strip = frozenset(_STITCH_WINDOWS) if missing == "all" else frozenset({missing})
    old_account = copy.copy(measured)
    old_account.stored_returns = measured.stored_returns.drop(_iso(2))
    old_payload = copy.deepcopy(measured_payload)
    pnl2 = {r["utc_day_iso"]: r["pnl_usd"] for r in measured_payload["composed_day_pnl"]}[_iso(2)]
    old_payload["dropped_day_pnl"] = sorted(
        old_payload["dropped_day_pnl"] + [{"utc_day_iso": _iso(2), "pnl_usd": pnl2}],
        key=lambda r: r["utc_day_iso"],
    )
    payload = await _compose_job(_member_rows(old_account, old_payload, strip=strip))

    assert hashlib.sha256(_stable(payload).encode()).hexdigest() == _FIELDLESS_STITCHED_SHA256_BEFORE_FLOWTIMING
    assert _FIELDLESS_STITCHED_SHA256 != _FIELDLESS_STITCHED_SHA256_BEFORE_FLOWTIMING


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("missing", "n_missing", "partial"),
    [("all", 3, False), ("key-A", 1, True), ("key-B", 1, True), ("key-M", 1, True)],
)
async def test_a_stitched_account_on_the_legacy_roll_says_so_in_the_payload(
    measured: _Measured, measured_payload: dict, missing: str, n_missing: int, partial: bool
) -> None:
    """SFH-02: the legacy roll for a stitched account is by design, but it must be visible. A
    non-blocking flag token marks it and a count says how many members lacked a basis. A
    fully pre-deploy account (no member carries a basis) reads a missing count equal to the
    member count and no partial token; a partial one also carries the partial token, because
    that is the shape a half-deployed writer leaves."""
    strip = frozenset(_STITCH_WINDOWS) if missing == "all" else frozenset({missing})
    rows = _member_rows(measured, measured_payload, strip=strip)
    payload = await _compose_job(rows)

    assert _ABSENT_TOKEN in payload["flags"]
    assert (_PARTIAL_TOKEN in payload["flags"]) is partial
    assert payload["inputs"][_MISSING_COUNT] == n_missing
    assert payload["inputs"][_STITCHED_COUNT] == 3
    # never blocking: the visibility fields add no degrade reason of their own
    assert payload["degrade_reasons"] == ["inception_unreconciled"]


# 268 DEBT-08 (167.1.2.2.1-WRITER-BASIS-EMPTY-READS-LEGACY): a stored basis that is PRESENT but
# EMPTY (``composed_flows == []`` and ``composed_day_pnl == []``) is told apart from an ABSENT one
# at the compose job's call sites. ``read_writer_basis`` is unchanged: None for absent, ({}, {})
# for empty. These constants name the new benign flag and count.
_EMPTY_TOKEN = "writer_basis_empty"
_EMPTY_COUNT = "writer_basis_empty_keys"


def _empty_basis(rows: list[dict], keys: frozenset[str]) -> list[dict]:
    """``rows`` with each key in ``keys`` storing an empty-but-present writer basis."""
    for r in rows:
        if r["id"] in keys:
            r["payload"] = {**r["payload"], "composed_flows": [], "composed_day_pnl": []}
    return rows


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["deribit", "mt5"])
async def test_an_all_empty_stitched_account_raises_the_absent_marker(
    measured: _Measured, measured_payload: dict, venue: str
) -> None:
    """DEBT-08: every member of a stitched basis-venue account stores an empty basis. The joined
    basis is empty, so the account composes on the legacy roll exactly like a fully pre-deploy
    account (every member ABSENT), and it must say so the same way: the absent marker and the
    member counts, never the partial token (no member is on a real basis), and never the
    non-stitched ``writer_basis_empty`` flag (a joined account is not a non-stitched key)."""
    rows = _empty_basis(_member_rows(measured, measured_payload), frozenset(_STITCH_WINDOWS))
    for r in rows:
        r["api_key"] = {**r["api_key"], "exchange": venue}
    payload = await _compose_job(rows)

    assert _ABSENT_TOKEN in payload["flags"]
    assert _PARTIAL_TOKEN not in payload["flags"]
    assert _EMPTY_TOKEN not in payload["flags"]
    assert _EMPTY_COUNT not in payload["inputs"]
    assert payload["inputs"][_MISSING_COUNT] == 3
    assert payload["inputs"][_STITCHED_COUNT] == 3
    # visibility only: the marker adds no degrade reason of its own
    assert payload["degrade_reasons"] == ["inception_unreconciled"]


# HEAD's outcome for ONE stitched member storing an empty basis while the others carry a real one,
# measured on HEAD (a59c83c1 plus this phase's plan 01) for each of key-A, key-B and key-M: the
# three members read identically. The empty member is registered as a basis row, so the joined
# basis is non-empty on some members and the account refuses as ``key_inputs_mismatch`` through
# ``writer_basis_mismatch``. The refusal is BLOCKING and this plan must not soften it: a fix that
# stopped registering an empty basis would turn it into a non-blocking flagged legacy roll.
_PARTLY_EMPTY_DEGRADE = ["inception_unreconciled", "key_inputs_mismatch"]
_PARTLY_EMPTY_FLAGS = [
    "duplicate_shared_account_counted_once",
    "shared_account_history_stitched",
    "sole_key",
    "writer_basis_mismatch",
]
_PARTLY_EMPTY_INPUT_KEYS = {"anchor_asof", "n_keys"}


@pytest.mark.asyncio
@pytest.mark.parametrize("empty_member", ["key-A", "key-B", "key-M"])
async def test_a_partly_empty_stitched_account_keeps_todays_blocking_refusal(
    measured: _Measured, measured_payload: dict, empty_member: str
) -> None:
    """DEBT-08 pin: SOME members empty and the rest on a real basis is HEAD's blocking outcome,
    unchanged. The whole sorted flags list and the whole set of ``inputs`` keys are pinned, so a
    token or a count leaking onto this account (``writer_basis_empty``, the absent marker, a
    count) turns it RED, and so does any softening of the refusal."""
    rows = _empty_basis(_member_rows(measured, measured_payload), frozenset({empty_member}))
    payload = await _compose_job(rows)

    assert payload["degrade_reasons"] == _PARTLY_EMPTY_DEGRADE
    assert payload["is_trustworthy"] is False
    assert sorted(payload["flags"]) == _PARTLY_EMPTY_FLAGS
    assert {k for k in payload["inputs"] if k != "composed_at"} == _PARTLY_EMPTY_INPUT_KEYS


@pytest.mark.asyncio
async def test_an_absent_and_empty_stitched_account_is_counted_once(
    measured: _Measured, measured_payload: dict
) -> None:
    """DEBT-08 pin: key-A has NO basis and key-B and key-M store an EMPTY one. The account is on
    the legacy roll through the absent trigger alone, so it is counted ONCE (three stitched
    members, never six) with the one absent member, and keeps HEAD's partial token (the empty
    members carry basis rows). The all-empty trigger must not fire on top of it."""
    rows = _member_rows(measured, measured_payload, strip=frozenset({"key-A"}))
    payload = await _compose_job(_empty_basis(rows, frozenset({"key-B", "key-M"})))

    assert _ABSENT_TOKEN in payload["flags"]
    assert _PARTIAL_TOKEN in payload["flags"]
    assert _EMPTY_TOKEN not in payload["flags"]
    assert _EMPTY_COUNT not in payload["inputs"]
    assert payload["inputs"][_MISSING_COUNT] == 1
    assert payload["inputs"][_STITCHED_COUNT] == 3  # never 6: one account, counted once
    assert payload["degrade_reasons"] == ["inception_unreconciled"]


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["binance", "okx"])
async def test_an_all_empty_stitched_account_on_a_venue_that_writes_no_basis_carries_no_marker(
    measured: _Measured, measured_payload: dict, venue: str
) -> None:
    """DEBT-08 guard (R2-WR-03 again): a venue that writes no basis never carries one, so an
    all-empty stitched account there is not a degradation and raises neither token, neither
    stitched count nor the non-stitched empty flag."""
    rows = _empty_basis(_member_rows(measured, measured_payload), frozenset(_STITCH_WINDOWS))
    for r in rows:
        r["api_key"] = {**r["api_key"], "exchange": venue}
    payload = await _compose_job(rows)

    assert "shared_account_history_stitched" in payload["flags"]
    assert _ABSENT_TOKEN not in payload["flags"]
    assert _PARTIAL_TOKEN not in payload["flags"]
    assert _EMPTY_TOKEN not in payload["flags"]
    assert _MISSING_COUNT not in payload["inputs"]
    assert _STITCHED_COUNT not in payload["inputs"]
    assert _EMPTY_COUNT not in payload["inputs"]


def _without_empty_visibility(payload: dict) -> dict:
    """``payload`` with the DEBT-08 flag, count and the ``composed_at`` stamp set aside."""
    out = {k: v for k, v in payload.items() if k not in ("flags", "inputs")}
    out["flags"] = sorted(t for t in payload["flags"] if t != _EMPTY_TOKEN)
    out["inputs"] = {
        k: v for k, v in payload["inputs"].items() if k not in ("composed_at", _EMPTY_COUNT)
    }
    return out


@pytest.mark.asyncio
async def test_a_non_stitched_key_with_an_empty_basis_raises_the_empty_flag(
    measured: _Measured, measured_payload: dict, caplog: pytest.LogCaptureFixture
) -> None:
    """DEBT-08: the single basis-venue key stores an empty-but-present basis. It composes on the
    legacy roll like the same row stored with no basis fields, and now says so: the benign flag,
    a count, and ONE counts-only warning. Nothing else moves, so ``degrade_reasons`` and
    ``is_trustworthy`` are those of the fieldless row."""
    import logging

    empty_row = _stored_row(measured_payload)
    empty_row["composed_flows"] = []
    empty_row["composed_day_pnl"] = []
    with caplog.at_level(logging.WARNING):
        empty = await _compose_job(
            [{"id": "key-drb", "payload": empty_row, "returns": measured.stored_returns}]
        )
    fieldless = await _compose_job(
        [{
            "id": "key-drb",
            "payload": _stored_row(measured_payload, drop_fields=True),
            "returns": measured.stored_returns,
        }]
    )

    assert _EMPTY_TOKEN in empty["flags"]
    assert empty["inputs"][_EMPTY_COUNT] == 1
    assert _EMPTY_TOKEN not in fieldless["flags"]
    assert _EMPTY_COUNT not in fieldless["inputs"]
    assert empty["degrade_reasons"] == fieldless["degrade_reasons"] == ["inception_unreconciled"]
    assert empty["is_trustworthy"] is fieldless["is_trustworthy"] is False
    assert _without_empty_visibility(empty) == _without_empty_visibility(fieldless)

    lines = [r.getMessage() for r in caplog.records if "empty writer basis" in r.getMessage()]
    assert len(lines) == 1, lines
    assert all(r.levelno == logging.WARNING for r in caplog.records if "empty writer basis" in r.getMessage())
    assert "key-drb" not in lines[0] and _ALLOC not in lines[0], lines  # counts only (T-167.1.2-22)


@pytest.mark.asyncio
async def test_a_departed_key_with_an_empty_basis_raises_the_empty_flag() -> None:
    """DEBT-08: a DEPARTED basis-venue key whose saved row stores an empty basis is a non-stitched
    key as well. It composes on the legacy replay and raises the same flag and count."""
    acct = _Forward()
    last_live = 20
    live_days = [_iso(i) for i in range(0, last_live + 1)]
    live = {
        "id": "key-L",
        "payload": {
            "flows": [], "anchor_usd": 1000.0, "anchor_null_reason": None,
            "anchor_asof": f"{live_days[-1]}T06:00:00+00:00", "venue": "binance",
        },
        "returns": pd.Series([0.01] * len(live_days), index=live_days),
        "api_key": {"exchange": "binance"},
    }
    tday, tusd = acct.terminal

    def _departed(*, basis: str) -> dict:
        payload = {
            "flows": [{"utc_day_iso": f.utc_day_iso, "usd_signed": f.usd_signed} for f in acct.event_flows],
            "anchor_usd": tusd, "anchor_null_reason": None,
            "anchor_asof": f"{tday}T06:00:00+00:00", "venue": "deribit",
            "realized_terminal_usd": tusd, "realized_terminal_day": tday,
        }
        if basis == "empty":
            payload["composed_flows"] = []
            payload["composed_day_pnl"] = []
        return {
            "id": "key-D", "payload": payload, "returns": acct.returns,
            "api_key": {"sync_status": "revoked", "venue_account_id": "acct-departed"},
        }

    empty = await _compose_job([live, _departed(basis="empty")])
    fieldless = await _compose_job([live, _departed(basis="absent")])

    assert "departed_history_included" in empty["flags"]  # the departed key is in the book
    assert _EMPTY_TOKEN in empty["flags"]
    assert empty["inputs"][_EMPTY_COUNT] == 1
    assert _EMPTY_TOKEN not in fieldless["flags"]
    assert _EMPTY_COUNT not in fieldless["inputs"]
    assert empty["degrade_reasons"] == fieldless["degrade_reasons"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("venue", "basis"), [("deribit", "absent"), ("binance", "empty")], ids=["absent-deribit", "empty-binance"]
)
async def test_the_empty_flag_needs_a_present_empty_basis_on_a_basis_venue(
    measured: _Measured, measured_payload: dict, venue: str, basis: str
) -> None:
    """DEBT-08 scope guards (CONTEXT decision): an ABSENT basis on a non-stitched key is the legacy
    row D-06 kept composing as before, and an empty basis on a venue that writes none is not a
    degradation. Neither raises the flag nor the count."""
    row = _stored_row(measured_payload, drop_fields=basis == "absent")
    if basis == "empty":
        row["composed_flows"] = []
        row["composed_day_pnl"] = []
    payload = await _compose_job(
        [{
            "id": "key-drb",
            "payload": row,
            "returns": measured.stored_returns,
            "api_key": {"exchange": venue},
        }]
    )

    assert _EMPTY_TOKEN not in payload["flags"]
    assert _EMPTY_COUNT not in payload["inputs"]


@pytest.mark.asyncio
async def test_a_stitched_account_on_the_writer_basis_carries_no_absence_marker(
    measured: _Measured, measured_payload: dict
) -> None:
    rows = _member_rows(measured, measured_payload)
    payload = await _compose_job(rows)

    assert "writer_basis" in payload["flags"]
    assert _ABSENT_TOKEN not in payload["flags"]
    assert _PARTIAL_TOKEN not in payload["flags"]
    assert _MISSING_COUNT not in payload["inputs"]
    assert _STITCHED_COUNT not in payload["inputs"]


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["binance", "okx"])
@pytest.mark.parametrize("missing", ["all", "key-A"])
async def test_a_stitched_account_on_a_venue_that_writes_no_basis_carries_no_absence_marker(
    measured: _Measured, measured_payload: dict, venue: str, missing: str
) -> None:
    """R2-WR-03: only the Deribit and MT5 key-mode paths write a writer basis, so a stitched
    Binance or OKX account has none on any member, ever. The legacy roll is its only roll, not a
    degradation, and flagging it would bury the case SFH-02 exists to surface (a stitched
    account on a basis-writing venue that fell back to the legacy roll). Neither token nor
    either count appears, whether no member or only some carry the fields."""
    strip = frozenset(_STITCH_WINDOWS) if missing == "all" else frozenset({missing})
    rows = _member_rows(measured, measured_payload, strip=strip)
    for r in rows:
        r["api_key"] = {**r["api_key"], "exchange": venue}
    payload = await _compose_job(rows)

    assert "shared_account_history_stitched" in payload["flags"]
    assert _ABSENT_TOKEN not in payload["flags"]
    assert _PARTIAL_TOKEN not in payload["flags"]
    assert _MISSING_COUNT not in payload["inputs"]
    assert _STITCHED_COUNT not in payload["inputs"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("missing", "n_missing", "partial"),
    [("all", 3, False), ("key-A", 1, True), ("key-B", 1, True), ("key-M", 1, True)],
)
async def test_a_stitched_mt5_account_without_the_basis_is_counted_not_blocked(
    measured: _Measured, measured_payload: dict, missing: str, n_missing: int, partial: bool
) -> None:
    """164.6.6.2.3 plan 06: MT5 now writes a basis, so a stitched MT5 account whose members lack
    one (every PROD MT5 row until the Wave 5 recompute) is on the legacy roll as a DEGRADATION
    and the SFH-02 visibility must say so, exactly as it does for Deribit.

    Read from ``derive_allocator_equity``: the two tokens go to ``benign_flag_tokens`` and the
    two counts to ``payload["inputs"]``; neither feeds ``degrade_reasons``. So the count is
    VISIBILITY ONLY and cannot turn a book that composed before into a blocking one: the
    degrade reasons below are the ones the same account carries on the Deribit venue."""
    strip = frozenset(_STITCH_WINDOWS) if missing == "all" else frozenset({missing})
    rows = _member_rows(measured, measured_payload, strip=strip)
    for r in rows:
        r["api_key"] = {**r["api_key"], "exchange": "mt5"}
    payload = await _compose_job(rows)

    assert _ABSENT_TOKEN in payload["flags"]
    assert (_PARTIAL_TOKEN in payload["flags"]) is partial
    assert payload["inputs"][_MISSING_COUNT] == n_missing
    assert payload["inputs"][_STITCHED_COUNT] == 3
    assert payload["degrade_reasons"] == ["inception_unreconciled"]  # nothing the count added

    # and the same account on Deribit reads identically: one venue set, two readers
    for r in rows:
        r["api_key"] = {**r["api_key"], "exchange": "deribit"}
    deribit = await _compose_job(rows)
    assert deribit["degrade_reasons"] == payload["degrade_reasons"]
    assert deribit["is_trustworthy"] == payload["is_trustworthy"]  # benign tokens never move trust
    assert deribit["inputs"][_MISSING_COUNT] == payload["inputs"][_MISSING_COUNT]


@pytest.mark.asyncio
async def test_a_stitched_mt5_account_on_the_writer_basis_carries_no_absence_marker(
    measured: _Measured, measured_payload: dict
) -> None:
    """The other half of the MT5 pin: every member carries a basis, so the joined basis is used
    and no visibility token or count is written (a healthy payload is unchanged)."""
    rows = _member_rows(measured, measured_payload)
    for r in rows:
        r["api_key"] = {**r["api_key"], "exchange": "mt5"}
    payload = await _compose_job(rows)

    assert "writer_basis" in payload["flags"]
    assert _ABSENT_TOKEN not in payload["flags"]
    assert _PARTIAL_TOKEN not in payload["flags"]
    assert _MISSING_COUNT not in payload["inputs"]


def test_the_writer_basis_venue_set_is_the_one_the_writer_gates_on() -> None:
    """R2-WR-03: one source of truth. The key_inputs writer and the compose-side visibility
    counts both read ``WRITER_BASIS_VENUES``. 164.6.6.2.3 widened it from the Deribit NAV path
    to the MT5 key-mode path ON PURPOSE (position-relative MT5 returns cannot be inverted by the
    legacy roll); a ccxt venue still writes none. Both readers are pinned in this file: the
    writer by ``test_an_mt5_key_mode_derive_stores_its_composed_flows_and_day_pnl`` and
    ``test_a_ccxt_key_mode_derive_stores_neither_field``, the visibility counts by the stitched
    MT5 / binance / okx tests above."""
    from services.job_worker import WRITER_BASIS_VENUES

    assert WRITER_BASIS_VENUES == frozenset({"deribit", "mt5"})


# ═══ Task 2: the writer-basis mode degrades honestly and keeps SC-3's hardening ═══


def test_one_writer_argument_without_the_other_is_a_value_error() -> None:
    from services.allocator_equity_derive import replay_key_equity

    acct = _Forward()
    with pytest.raises(ValueError, match="together or not at all"):
        replay_key_equity(acct.returns, acct.event_flows, acct.anchor, writer_day_pnl=acct.w_pnl)
    with pytest.raises(ValueError, match="together or not at all"):
        replay_key_equity(acct.returns, acct.event_flows, acct.anchor, writer_flows=acct.w_flows)


def test_an_empty_writer_day_pnl_is_the_legacy_replay_without_a_flag() -> None:
    acct = _Forward()
    ke = acct.replay(basis=False)
    from services.allocator_equity_derive import replay_key_equity

    empty = replay_key_equity(
        acct.returns, acct.event_flows, acct.anchor, history_reaches_inception=True,
        realized_terminal=acct.terminal, writer_day_pnl={}, writer_flows=[],
    )
    pd.testing.assert_series_equal(empty.equity, ke.equity, check_exact=True)
    assert empty.flags == ke.flags
    assert empty.degrade_reasons == ke.degrade_reasons


def test_a_return_on_a_day_outside_the_writers_calendar_is_a_mismatch_not_a_guess() -> None:
    from services.allocator_equity_derive import DegradeReason

    acct = _Forward(drop_from_w=frozenset({3}))  # day 3 keeps its non-zero return, loses its P&L
    assert float(acct.returns.loc[_iso(3)]) != 0.0 and _iso(3) not in acct.w_pnl  # fixture guard
    ke = acct.replay()

    assert ke.flags["writer_basis_mismatch"] is True
    assert "writer_basis" not in ke.flags
    assert DegradeReason.KEY_INPUTS_MISMATCH in ke.degrade_reasons
    assert ke.is_trustworthy is False


def test_the_mismatch_fallback_is_the_legacy_replay() -> None:
    """On a mismatch the levels are exactly the levels of the call without the writer arguments:
    event-time flows, the dropped-day map, the terminal."""
    acct = _Forward(drop_from_w=frozenset({3}))
    dropped = {_iso(0): 7.0}
    ke = acct.replay(dropped_day_pnl=dropped)
    legacy = acct.replay(basis=False, dropped_day_pnl=dropped)

    assert ke.flags["writer_basis_mismatch"] is True
    pd.testing.assert_series_equal(ke.equity, legacy.equity, check_exact=True)
    assert {k: v for k, v in ke.flags.items() if k != "writer_basis_mismatch"} == legacy.flags


@pytest.mark.parametrize("terminal", ["absent", "an earlier day", "a later day"])
def test_a_terminal_that_is_not_on_the_last_writer_day_is_a_mismatch(terminal: str) -> None:
    from services.allocator_equity_derive import DegradeReason

    acct = _Forward()
    tday, tusd = acct.terminal
    given = {
        "absent": None,
        "an earlier day": (_iso(acct.n - 2), tusd),
        "a later day": (_iso(acct.n), tusd),
    }[terminal]
    ke = acct.replay(terminal=given)

    assert ke.flags["writer_basis_mismatch"] is True
    assert "writer_basis" not in ke.flags
    assert DegradeReason.KEY_INPUTS_MISMATCH in ke.degrade_reasons


def test_a_writer_flow_off_the_writers_calendar_is_a_mismatch() -> None:
    acct = _Forward()
    acct.w_flows = acct.w_flows + [ExternalFlow(_iso(4), 5.0)]
    acct.w_pnl = {d: p for d, p in acct.w_pnl.items() if d != _iso(4)}
    ke = acct.replay()
    assert ke.flags["writer_basis_mismatch"] is True


def test_a_gap_fill_row_off_the_writers_calendar_carries_the_previous_writer_level() -> None:
    """The returns carry a stored 0.0 on a day the writer has no NAV for: not a mismatch, and
    the level on that day is the previous writer day's."""
    acct = _Forward(gap=frozenset({4}))
    assert float(acct.returns.loc[_iso(4)]) == 0.0 and _iso(4) not in acct.w_pnl  # fixture guard
    ke = acct.replay()

    assert "writer_basis_mismatch" not in ke.flags
    assert ke.flags["writer_basis"] is True
    assert ke.degrade_reasons == frozenset()
    assert ke.equity is not None
    for t in range(acct.n):
        assert float(ke.equity.loc[_iso(t)]) == pytest.approx(float(acct.level[t]), rel=1e-12), t
    assert float(ke.equity.loc[_iso(4)]) == float(ke.equity.loc[_iso(3)])


# ── the SC-3 hardening is not weakened (T-167.1.2.2.1-43) ────────────────────


def _collapse_basis(*, stored_return: bool):
    """``_loss_collapse`` as the writer would store it: its exact day P&L is in W, the collapse
    day included, while nothing ever stored it as a dropped day and no flow withdraws.
    ``stored_return=True`` keeps the -99.5% return row (the writer's own account of the day);
    ``False`` replaces it by a gap-fill 0.0 (a returns set from another derive than W), so
    nothing but W carries the fall."""
    from tests.test_allocator_equity_emptied_stretch import _N, _loss_collapse

    r, flows, _anchor, _final = _loss_collapse()
    level = Fraction(100)
    pnl = {_iso(0): 0.0}
    for t in range(1, _N):
        p = level * Fraction(float(r.loc[_iso(t)]))
        pnl[_iso(t)] = float(p)
        level += p
    if not stored_return:
        r = r.copy()
        r.loc[_iso(10)] = 0.0
    return r, flows, float(level), pnl


def test_a_collapse_only_the_writers_pnl_carries_still_refuses_on_the_writer_basis() -> None:
    """The SC-3 hardening, kept for what is genuinely unexplained: the fall sits in W alone (the
    returns carry a gap-fill 0.0 there, no flow withdraws, no dropped-day P&L is stored). W covers
    every NAV day, so reading it as an explanation would make the hardening vacuous."""
    from services.allocator_equity_derive import NavReconstructionError, replay_key_equity
    from tests.test_allocator_equity_emptied_stretch import _N

    r, flows, terminal, pnl = _collapse_basis(stored_return=False)
    assert pnl[_iso(10)] != 0.0  # W covers the collapse day: this is the vacuity trap
    with pytest.raises(NavReconstructionError) as exc:
        replay_key_equity(
            r, flows, terminal, history_reaches_inception=True,
            realized_terminal=(_iso(_N - 1), terminal),
            writer_flows=flows, writer_day_pnl=pnl,
        )
    msg = str(exc.value)
    assert "an emptied stretch begins on day 10 of 36" in msg
    assert "no withdrawal, no stored day P&L and no stored return" in msg
    # day indices and counts only: no level magnitude of the fixture
    for token in ("109", "100.0", f"{terminal:.4f}", f"{terminal:.2f}"):
        assert token not in msg


@pytest.mark.parametrize(
    "stored", [-0.001, -0.5, 0.02], ids=["small-loss", "loss-too-small-for-the-fall", "a-gain"]
)
def test_a_stored_return_that_does_not_account_for_the_fall_does_not_explain_it(stored: float) -> None:
    """D-09 (c), SFH-R2-F1. The fall (-99.5%) sits in W, and the returns carry a NON-ZERO row for
    the day that does not account for it: a small loss, a loss far short of the fall, or a gain.
    CR-01's clause was ``r != 0``, so any of these read the collapse as explained and a mis-dated
    flow that landed a level in the band passed as zero capital. A stored return explains the
    first day of a stretch only when it is a loss that accounts for the drop: the previous level
    times (1 + r) must reach this level."""
    from services.allocator_equity_derive import NavReconstructionError, replay_key_equity
    from tests.test_allocator_equity_emptied_stretch import _N

    r, flows, terminal, pnl = _collapse_basis(stored_return=False)
    r = r.copy()
    r.loc[_iso(10)] = stored
    assert pnl[_iso(10)] != 0.0 and r.loc[_iso(10)] != 0.0  # W covers it; the row is non-zero
    with pytest.raises(NavReconstructionError, match="an emptied stretch begins on day 10 of 36"):
        replay_key_equity(
            r, flows, terminal, history_reaches_inception=True,
            realized_terminal=(_iso(_N - 1), terminal),
            writer_flows=flows, writer_day_pnl=pnl,
        )


def test_a_loss_collapse_with_a_stored_return_composes_on_the_writer_basis() -> None:
    """CR-01 on the writer basis: the same fall, but the returns carry the writer's own -99.5%
    row for the day, which explains it (an ordinary trading loss), so it is zero capital."""
    from services.allocator_equity_derive import replay_key_equity
    from tests.test_allocator_equity_emptied_stretch import _N

    r, flows, terminal, pnl = _collapse_basis(stored_return=True)
    ke = replay_key_equity(
        r, flows, terminal, history_reaches_inception=True,
        realized_terminal=(_iso(_N - 1), terminal),
        writer_flows=flows, writer_day_pnl=pnl,
    )
    assert ke.flags["writer_basis"] is True
    assert ke.flags["emptied_stretches"] == 1
    assert ke.equity is not None
    assert all(float(ke.equity.loc[_iso(i)]) == 0.0 for i in range(10, _N))
    assert ke.degrade_reasons == frozenset()


@pytest.mark.parametrize(
    "key_args",
    [
        {"stretch": Fraction(0)},
        {"stretch": Fraction(-1, 10**6)},
        {"stretch": Fraction(1, 10**6)},
        {"stretch": Fraction(0), "dust_day": 20, "dust": Fraction(1, 10**8)},
    ],
    ids=["zero", "minus-1e-6", "plus-1e-6", "dust-redeposit"],
)
def test_the_emptied_stretch_key_on_the_writer_basis_matches_the_legacy_replay(key_args: dict) -> None:
    """The ``Stretch`` key from the emptied-stretch file, with its exact writer P&L and flows as
    W: the same stretch counts as the legacy replay, every emptied day exactly 0.0."""
    from tests.test_allocator_equity_emptied_stretch import _N, Stretch

    key = Stretch(key_args["stretch"], **{k: v for k, v in key_args.items() if k != "stretch"})
    flows = key.flows
    fbd: dict[str, Fraction] = {}
    for f in flows:
        fbd[f.utc_day_iso] = fbd.get(f.utc_day_iso, Fraction(0)) + Fraction(f.usd_signed)
    prev = Fraction(0)
    w_pnl: dict[str, float] = {}
    for i in range(_N):
        w_pnl[_iso(i)] = float(key.level[i] - prev - fbd.get(_iso(i), Fraction(0)))
        prev = key.level[i]
    terminal = (_iso(_N - 1), key.anchor)

    legacy = key.replay(realized_terminal=terminal)
    ke = key.replay(realized_terminal=terminal, writer_flows=flows, writer_day_pnl=w_pnl)

    assert ke.flags["writer_basis"] is True
    for name in ("emptied_stretch_days", "emptied_stretches", "emptied_stretch"):
        assert ke.flags[name] == legacy.flags[name], name
    assert ke.equity is not None and legacy.equity is not None
    emptied = key.oracle_emptied()
    for i, is_empty in enumerate(emptied):
        if is_empty:
            assert float(ke.equity.loc[_iso(i)]) == 0.0, i
        else:
            assert float(ke.equity.loc[_iso(i)]) == pytest.approx(float(key.level[i]), rel=1e-9), i
    assert ke.degrade_reasons == legacy.degrade_reasons


# ── the compose job ──────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_a_mismatch_keeps_the_event_time_flows_in_the_ledger(
    measured: _Measured, measured_payload: dict
) -> None:
    """The returns come from another derive than the row (a return the writer's calendar does not
    hold): the key degrades, rolls the existing way, and its ledger flows stay event-time."""
    row = _stored_row(measured_payload)
    row["composed_day_pnl"] = [r for r in row["composed_day_pnl"] if r["utc_day_iso"] != _iso(5)]
    assert _iso(5) in set(measured.stored_returns.index)  # a non-zero return the row no longer holds
    spy: dict = {}
    payload = await _compose_job(
        [{"id": "key-drb", "payload": row, "returns": measured.stored_returns}], spy=spy
    )

    assert "key_inputs_mismatch" in payload["degrade_reasons"]
    assert payload["is_trustworthy"] is False
    assert "writer_basis" not in payload["flags"]
    event = {f["utc_day_iso"]: f["usd_signed"] for f in measured_payload["flows"]}
    assert {str(f[0]): float(f[1]) for f in spy["ledger_flows"]["key-drb"]} == event


@pytest.mark.asyncio
async def test_a_departed_key_whose_row_carries_the_fields_is_replayed_on_the_writer_basis() -> None:
    """A revoked key's history is replayed from its SAVED row. A row with the fields rolls on
    the writer's basis (its event-time flows are a hair off, so the legacy start would not
    reconcile); a row without them is the legacy replay."""
    acct = _Forward()
    last_live = 20
    live_days = [_iso(i) for i in range(0, last_live + 1)]
    live = {
        "id": "key-L",
        "payload": {
            "flows": [], "anchor_usd": 1000.0, "anchor_null_reason": None,
            "anchor_asof": f"{live_days[-1]}T06:00:00+00:00", "venue": "binance",
        },
        "returns": pd.Series([0.01] * len(live_days), index=live_days),
        "api_key": {"exchange": "binance"},
    }
    tday, tusd = acct.terminal

    def _departed(with_fields: bool) -> dict:
        payload = {
            "flows": [{"utc_day_iso": f.utc_day_iso, "usd_signed": f.usd_signed} for f in acct.event_flows],
            "anchor_usd": tusd, "anchor_null_reason": None,
            "anchor_asof": f"{tday}T06:00:00+00:00", "venue": "deribit",
            "realized_terminal_usd": tusd, "realized_terminal_day": tday,
        }
        if with_fields:
            payload["composed_flows"] = [
                {"utc_day_iso": f.utc_day_iso, "flow_usd": f.usd_signed} for f in acct.w_flows
            ]
            payload["composed_day_pnl"] = [
                {"utc_day_iso": d, "pnl_usd": p} for d, p in sorted(acct.w_pnl.items())
            ]
        return {
            "id": "key-D", "payload": payload, "returns": acct.returns,
            "api_key": {"sync_status": "revoked", "venue_account_id": "acct-departed"},
        }

    payload = await _compose_job([live, _departed(True)])
    # day 0 is only the departed key's (its funding day has no return), so the book reads the
    # benign coverage reasons; what it must NOT read is the inception verdict
    assert "inception_unreconciled" not in payload["degrade_reasons"]
    assert set(payload["degrade_reasons"]) <= {"classified_rotation", "window_truncated"}
    assert payload["is_trustworthy"] is True
    assert "departed_history_included" in payload["flags"]
    assert "writer_basis" in payload["flags"]
    curve = _curve_of(payload)
    for t in range(1, acct.n):
        live_level = 1000.0 / 1.01 ** (last_live - t)
        assert math.isclose(
            curve[_iso(t)], live_level + float(acct.level[t]), rel_tol=_TRUST_REL
        ), t

    legacy = await _compose_job([live, _departed(False)])
    assert "inception_unreconciled" in legacy["degrade_reasons"]
    assert legacy["is_trustworthy"] is False
    assert "writer_basis" not in legacy["flags"]


@pytest.mark.asyncio
@pytest.mark.parametrize("which", ["string amount", "a day twice", "pnl without flows"])
async def test_a_malformed_stored_basis_disposes_the_compose_job_as_a_corrupt_input(
    measured: _Measured, measured_payload: dict, which: str
) -> None:
    row = _stored_row(measured_payload)
    if which == "string amount":
        row["composed_day_pnl"] = [dict(r) for r in row["composed_day_pnl"]]
        row["composed_day_pnl"][3]["pnl_usd"] = "987654.32"
    elif which == "a day twice":
        row["composed_day_pnl"] = row["composed_day_pnl"] + [dict(row["composed_day_pnl"][0])]
    else:
        del row["composed_flows"]
    result, fake = await _run_compose(
        [{"id": "key-drb", "payload": row, "returns": measured.stored_returns}]
    )

    assert result.outcome.name == "FAILED"
    assert result.error_kind == "permanent"
    assert "corrupt persisted input" in result.error_message
    assert "987654" not in result.error_message  # the amount is redacted, never echoed
    from tests.test_derive_allocator_equity_job import _curve_upserts

    assert _curve_upserts(fake) == []


def test_the_writer_basis_adds_no_degrade_reason() -> None:
    from services.allocator_equity_derive import DegradeReason

    assert not any("WRITER" in m.name for m in DegradeReason)


def test_the_refusal_for_a_non_finite_writer_pnl_names_no_amount() -> None:
    from services.allocator_equity_derive import NavReconstructionError

    acct = _Forward()
    acct.w_pnl = {**acct.w_pnl, _iso(2): float("nan")}
    with pytest.raises(NavReconstructionError) as exc:
        acct.replay()
    msg = str(exc.value)
    assert "non-finite writer day P&L" in msg
    assert not any(ch.isdigit() for ch in msg)


# ── 229 plan 03 Task 2: every read site, the no-history removal, the closed token set ─────────


def _rows_with_token(rows: list[dict], key: str, token: str = "interior_hole") -> list[dict]:
    """``rows`` with ``key``'s stored payload carrying the withheld token."""
    for r in rows:
        if r["id"] == key:
            r["payload"] = {**r["payload"], "writer_basis_withheld": token}
    return rows


async def _departed_book_pair() -> tuple[dict, dict]:
    """A live key plus a revoked (departed) key, composed without and with the token."""
    acct = _Forward()
    last_live = 20
    live_days = [_iso(i) for i in range(0, last_live + 1)]
    live = {
        "id": "key-L",
        "payload": {
            "flows": [], "anchor_usd": 1000.0, "anchor_null_reason": None,
            "anchor_asof": f"{live_days[-1]}T06:00:00+00:00", "venue": "binance",
        },
        "returns": pd.Series([0.01] * len(live_days), index=live_days),
        "api_key": {"exchange": "binance"},
    }
    tday, tusd = acct.terminal

    def _departed(token: str | None) -> dict:
        payload = {
            "flows": [{"utc_day_iso": f.utc_day_iso, "usd_signed": f.usd_signed} for f in acct.event_flows],
            "anchor_usd": tusd, "anchor_null_reason": None,
            "anchor_asof": f"{tday}T06:00:00+00:00", "venue": "deribit",
            "realized_terminal_usd": tusd, "realized_terminal_day": tday,
        }
        if token is not None:
            payload["writer_basis_withheld"] = token
        return {
            "id": "key-D", "payload": payload, "returns": acct.returns,
            "api_key": {"sync_status": "revoked", "venue_account_id": "acct-departed"},
        }

    without = await _compose_job([live, _departed(None)])
    assert "departed_history_included" in without["flags"]  # the departed key is in the book
    blocked = await _compose_job([live, _departed("unpriced_days_without_interior_hole")])
    return without, blocked


@pytest.mark.asyncio
@pytest.mark.parametrize("site", ["stitch-source", "counted"])
async def test_a_stitch_source_or_counted_key_with_the_token_blocks_the_book(
    measured: _Measured, measured_payload: dict, site: str
) -> None:
    """The token blocks at the LIVE ``key_inputs`` read sites (a departed key is exempt, see the
    test below). The same account is composed with and without it, so the block keys on the token
    and not on the account's shape. In ``_STITCH_WINDOWS`` key-M is the newest member (the counted
    key) and key-A a stitch source."""
    clean = await _compose_job(_member_rows(measured, measured_payload))
    key = {"stitch-source": "key-A", "counted": "key-M"}[site]
    book = await _compose_job(_rows_with_token(_member_rows(measured, measured_payload), key))
    assert "key_inputs_mismatch" not in clean["degrade_reasons"]
    assert "key_inputs_mismatch" in book["degrade_reasons"], book["degrade_reasons"]
    assert book["is_trustworthy"] is False


# 268 DEBT-09: a stitch source's interior unpriced day. A joined stitched series cannot be split
# inside the stitch, so a JOINED source whose own row carries an interior hole refuses the book.
_HOLE_COUNT = "stitch_source_hole_keys"


def _source_with_unpriced_day(
    rows: list[dict], key: str, day: str, *, drop_return: bool = True
) -> list[dict]:
    """``rows`` with ``key``'s row naming ``day`` as an unpriced day and, as the writer leaves it,
    no stored return on that day. The day must carry no flow and no dropped-day P&L row, so the
    only thing that separates the key's events across it is the missing return."""
    for r in rows:
        if r["id"] != key:
            continue
        payload = r["payload"]
        assert day not in {f["utc_day_iso"] for f in payload["flows"]}, "fixture has a flow there"
        assert day not in {
            d["utc_day_iso"] for d in payload["dropped_day_pnl"]
        }, "fixture has a dropped-day P&L there"
        r["payload"] = {**payload, "unpriced_days": [day]}
        if drop_return:
            r["returns"] = r["returns"][[d for d in r["returns"].index if str(d) != day]]
    return rows


def _stitch_source_warnings(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records if "stitch-source" in r.getMessage()]


@pytest.mark.asyncio
async def test_a_joined_stitch_source_with_an_interior_hole_blocks_the_book(
    measured: _Measured, measured_payload: dict, caplog
) -> None:
    """268 DEBT-09 (founder decision: a stitch-source key that carries interior holes refuses the
    book). key-B is a source of the JOINED account (window 5..12, owning 5..9) and its row names
    ``_iso(7)`` as unpriced with no return there. The stitch joins interior gaps silently, so the
    hole would be summed into the account as a stored series that never priced that day. Without
    the fix the book composes trustworthy-looking on it; with it the book is refused as
    ``key_inputs_mismatch`` with a count and a counts-only warning."""
    import logging

    base = await _compose_job(_member_rows(measured, measured_payload))
    assert base["degrade_reasons"] == []  # the base shape is clean, so the refusal is the hole's
    assert _HOLE_COUNT not in base["inputs"]

    rows = _source_with_unpriced_day(_member_rows(measured, measured_payload), "key-B", _iso(7))
    with caplog.at_level(logging.WARNING):
        book = await _compose_job(rows)
    assert "shared_account_history_stitched" in book["flags"]  # the account IS joined
    assert "key_inputs_mismatch" in book["degrade_reasons"], book["degrade_reasons"]
    assert book["inputs"][_HOLE_COUNT] == 1
    assert book["is_trustworthy"] is False
    lines = _stitch_source_warnings(caplog)
    assert len(lines) == 1, lines
    assert "1 stitch-source key(s)" in lines[0], lines
    assert not any(k in lines[0] for k in ("key-A", "key-B", "key-M", _ALLOC)), lines
    assert _iso(7) not in lines[0]
    # SFH-R2 M3: a proven hole is not counted with unreadable sources, and its remedy says what
    # clears it: a source's saved row changes only when that key derives again.
    assert "stitch_source_unreadable_keys" not in book["inputs"]
    assert "derives again" in lines[0] and "works again" not in lines[0], lines


@pytest.mark.asyncio
async def test_an_unjoined_stitch_source_with_a_hole_is_not_counted_as_a_hole(
    measured: _Measured, measured_payload: dict, caplog
) -> None:
    """268 DEBT-09 narrowing (a): an un-joined source's series is never summed into the book. Its
    account is kept on the counted key alone under the truncation reason, so there is no stitched
    series for its hole to mis-scale and the hole refusal must not fire. key-A's returns end at
    ``_iso(3)``, before the day before key-B's first day, so ``stitch_shared_account`` returns
    None; key-A names ``_iso(1)`` as unpriced with that return dropped, between its day-0 and day-2 flows
    (a real interior hole)."""
    import logging

    rows = _member_rows(measured, measured_payload)
    for r in rows:
        if r["id"] == "key-A":
            r["returns"] = r["returns"][[d for d in r["returns"].index if str(d) <= _iso(3)]]
    rows = _source_with_unpriced_day(rows, "key-A", _iso(1))
    with caplog.at_level(logging.WARNING):
        book = await _compose_job(rows)
    assert "shared_account_history_truncated" in book["degrade_reasons"], book["degrade_reasons"]
    assert _HOLE_COUNT not in book["inputs"]
    assert _stitch_source_warnings(caplog) == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("where", "day"), [("before-first", _iso(4)), ("after-last", _iso(13))]
)
async def test_a_stitch_source_hole_outside_its_events_does_not_block(
    measured: _Measured, measured_payload: dict, caplog, where: str, day: str
) -> None:
    """268 DEBT-09 narrowing (b): an unpriced day before a source's first event or after its last
    separates no two segments, so by ``hole_segment_ends`` (the one definition the writer and the
    compose share) it is not an interior hole. key-B's events run ``_iso(5)``..``_iso(12)``. The
    book must read exactly as the base shape does."""
    import logging

    base = await _compose_job(_member_rows(measured, measured_payload))
    rows = _source_with_unpriced_day(
        _member_rows(measured, measured_payload), "key-B", day, drop_return=False
    )
    with caplog.at_level(logging.WARNING):
        book = await _compose_job(rows)
    assert book["degrade_reasons"] == base["degrade_reasons"], where
    assert _HOLE_COUNT not in book["inputs"], where
    assert _stitch_source_warnings(caplog) == [], where


@pytest.mark.asyncio
async def test_a_stitch_source_hole_on_a_day_its_successor_owns_does_not_block(
    measured: _Measured, measured_payload: dict, caplog
) -> None:
    """268 CR-01 (a). ``stitch_shared_account`` takes a day only from the member that OWNS it
    (``_stitch_owned_window``): key-B's row runs to ``_iso(12)`` but key-M's first return day is
    ``_iso(11)``, so key-B owns ``_iso(6)``..``_iso(10)`` and ``_iso(11)`` is key-M's. A hole key-B
    names on ``_iso(11)`` (its return there dropped, as the writer leaves it) never reaches the
    joined series, so it must neither refuse the book nor move the curve."""
    import logging

    base = await _compose_job(_member_rows(measured, measured_payload))
    rows = _source_with_unpriced_day(_member_rows(measured, measured_payload), "key-B", _iso(11))
    with caplog.at_level(logging.WARNING):
        book = await _compose_job(rows)
    assert book["degrade_reasons"] == base["degrade_reasons"] == []
    assert _HOLE_COUNT not in book["inputs"]
    assert _curve_of(book) == _curve_of(base)
    assert _stitch_source_warnings(caplog) == []


@pytest.mark.asyncio
async def test_a_stitch_source_hole_on_its_last_owned_day_still_blocks(
    measured: _Measured, measured_payload: dict
) -> None:
    """268 CR-01 (b). The owned-window narrowing must not let a hole the joined series DOES contain
    through. key-B owns ``_iso(6)``..``_iso(10)``; its return on ``_iso(10)`` is missing, so the
    joined series has ``_iso(9)`` and then key-M's ``_iso(11)`` with an unpriced owned day between
    them. The events that bound the hole are the JOINED series' own days, not only the source's
    owned ones (key-M's ``_iso(11)`` is not key-B's)."""
    rows = _source_with_unpriced_day(_member_rows(measured, measured_payload), "key-B", _iso(10))
    book = await _compose_job(rows)
    assert "shared_account_history_stitched" in book["flags"]
    assert "key_inputs_mismatch" in book["degrade_reasons"], book["degrade_reasons"]
    assert book["inputs"][_HOLE_COUNT] == 1


_MALFORMED_NATIVE = {
    "not-an-iso-day": {"unpriced_days": ["20260605"]},
    "non-positive-level": {
        "unpriced_days": [_iso(7)],
        "segment_terminals": [{"utc_day_iso": _iso(6), "level_usd": 0.0}],
    },
    "terminal-missing-its-level": {
        "unpriced_days": [_iso(7)],
        "segment_terminals": [{"utc_day_iso": _iso(6)}],
    },
}


@pytest.mark.asyncio
@pytest.mark.parametrize("fields", list(_MALFORMED_NATIVE.values()), ids=list(_MALFORMED_NATIVE))
async def test_a_stitch_source_with_an_unreadable_native_field_blocks_the_book_by_name(
    measured: _Measured, measured_payload: dict, fields: dict, caplog
) -> None:
    """268 WR-01 (T-268-11). The stitch-source branch reads the native hole fields from a row
    nothing rewrites. A field the reader cannot use (``ValueError`` on a bad day or a non-positive
    level, ``KeyError`` on a terminal without its level) must not end the job as a permanent
    corrupt input, which would refuse the whole book for good. It is read like a hole: the source's
    history cannot be proven hole-free, so the joined book is blocked as ``key_inputs_mismatch``, as
    reported and not permanent. R2 SFH-R2 M3: it is counted apart from a PROVEN hole
    (``stitch_source_unreadable_keys``), so a reader of the payload and the log is not told the
    source carries a hole it was never shown to have. No stored value, key id or allocator id
    reaches a log line."""
    import logging

    rows = _member_rows(measured, measured_payload)
    for r in rows:
        if r["id"] == "key-B":
            r["payload"] = {**r["payload"], **fields}
    with caplog.at_level(logging.WARNING):
        book = await _compose_job(rows)  # the job ends DONE
    assert "shared_account_history_stitched" in book["flags"]
    assert "key_inputs_mismatch" in book["degrade_reasons"], book["degrade_reasons"]
    assert book["inputs"]["stitch_source_unreadable_keys"] == 1
    assert _HOLE_COUNT not in book["inputs"]
    assert book["is_trustworthy"] is False
    lines = _stitch_source_warnings(caplog)
    assert len(lines) == 1, lines
    assert "1 stitch-source key(s)" in lines[0], lines
    assert "interior unpriced stretch" not in lines[0], lines
    # The remedy names what clears it: a source's saved row changes only when that key derives
    # again, so it does not promise the block ends when the key "works again".
    assert "derives again" in lines[0] and "works again" not in lines[0], lines
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert "20260605" not in logged
    assert not any(k in lines[0] for k in ("key-A", "key-B", "key-M", _ALLOC)), lines
    # SFH-R2 M1: the cause is logged once, as the exception class and the reader's message.
    causes = [r.getMessage() for r in caplog.records if "native field that cannot be read" in r.getMessage()]
    assert len(causes) == 1, causes
    assert any(f"({name}: " in causes[0] for name in ("ValueError", "TypeError", "KeyError")), causes
    assert not any(k in causes[0] for k in ("key-A", "key-B", "key-M", _ALLOC, "20260605")), causes


@pytest.mark.asyncio
async def test_a_departed_key_with_the_token_is_exempt_and_flagged_not_blocked(caplog) -> None:
    """229 MR-01 (founder ruling "Exempt departed keys"): a revoked key's saved row is its last
    word, and a basis the writer withheld cannot be rebuilt for a key nobody is syncing. The book
    is NOT blocked; it carries the benign ``departed_writer_basis_unchecked`` flag and the count,
    and the log says the count only."""
    import logging

    clean, _ = await _departed_book_pair()
    with caplog.at_level(logging.WARNING):
        _, book = await _departed_book_pair()
    assert "key_inputs_mismatch" not in book["degrade_reasons"], book["degrade_reasons"]
    assert "departed_writer_basis_unchecked" in book["flags"]
    assert book["inputs"]["departed_writer_basis_unchecked_keys"] == 1
    assert "departed_writer_basis_unchecked" not in clean["flags"]
    assert "departed_writer_basis_unchecked_keys" not in clean["inputs"]
    lines = [r.getMessage() for r in caplog.records if "229 MR-01" in r.getMessage()]
    assert lines and "1 departed key(s)" in lines[0], lines
    assert not any("key-D" in ln or "unpriced_days" in ln for ln in lines), lines


@pytest.mark.asyncio
async def test_a_removed_no_history_key_with_the_token_does_not_block_the_book() -> None:
    """A failing key with a saved row and NO return day is left out of the book by the
    no-history rule. It is not in the book, so its token must not block it."""
    days = [_iso(i) for i in range(0, 21)]
    healthy = {
        "id": "key-H",
        "payload": {
            "flows": [], "anchor_usd": 1000.0, "anchor_null_reason": None,
            "anchor_asof": f"{days[-1]}T06:00:00+00:00", "venue": "binance",
        },
        "returns": pd.Series([0.01] * len(days), index=days),
        "api_key": {"exchange": "binance"},
    }

    def _failing(token: str | None) -> dict:
        payload = {
            "flows": [], "anchor_usd": 500.0, "anchor_null_reason": None,
            "anchor_asof": f"{days[-1]}T06:00:00+00:00", "venue": "mt5",
        }
        if token is not None:
            payload["writer_basis_withheld"] = token
        return {
            "id": "key-F", "payload": payload,
            "returns": pd.Series([], index=pd.Index([], dtype=object), dtype=float),
            "api_key": {"exchange": "mt5", "sync_status": "error"},
        }

    plain = await _compose_job([healthy, _failing(None)])
    tokened = await _compose_job([healthy, _failing("interior_hole")])
    assert "key_inputs_mismatch" not in tokened["degrade_reasons"], tokened["degrade_reasons"]
    assert tokened["degrade_reasons"] == plain["degrade_reasons"]  # the token moved nothing


def test_every_writer_basis_branch_names_a_closed_token() -> None:
    """Each branch that builds no basis names itself with a member of the closed set, and a
    fully priced hole-free key builds a basis and carries no reason."""
    from services.allocator_equity_derive import WRITER_BASIS_WITHHELD_TOKENS
    from services.job_worker import _convert_native_key_to_usd, _native_key_usd_writer_basis

    produced: dict[str, str] = {}

    # no_usd_return_day: closes on no return day (priced_through is None)
    out = _convert({"2026-10-20": 100.0})
    assert out.priced_through is None and out.composed_day_pnl is None
    produced["no_usd_return_day"] = out.writer_basis_reason or ""

    def _five_days(close_days: tuple[int, ...]):
        idx = pd.DatetimeIndex([pd.Timestamp(2026, 10, 4 + i) for i in range(5)])
        closes = pd.Series(
            [100.0 + d for d in close_days],
            index=pd.DatetimeIndex([pd.Timestamp(2026, 10, d) for d in close_days]),
        )
        return _convert_native_key_to_usd(
            unit="BTC", closes=closes,
            native_returns=pd.Series([float("nan"), 0.1, 0.01, 0.02, 0.01], index=idx),
            native_day_pnl=pd.Series([0.5, 0.2, 0.02, 0.04, 0.02], index=idx),
            native_nav_levels=pd.Series([2.0, 2.2, 2.22, 2.26, 2.28], index=idx),
            native_flow_by_day={},
        )

    # interior_hole: no close on 10-06 while 10-08 is priced, so a priced event follows the gap
    hole = _five_days((4, 5, 7, 8))
    assert hole.unpriced_days and hole.composed_day_pnl is None
    produced["interior_hole"] = hole.writer_basis_reason or ""

    # unpriced_days_without_interior_hole: unpriced days with no priced event after them
    trailing = _five_days((4, 5, 6, 8))  # 10-07 has no close, so 10-07 and 10-08 are unpriced
    assert trailing.unpriced_days and trailing.composed_day_pnl is None
    produced["unpriced_days_without_interior_hole"] = trailing.writer_basis_reason or ""

    # the pure function: its three remaining branches
    empty = pd.Series([], index=pd.DatetimeIndex([]), dtype=float)
    lv = pd.Series([2.0, 2.2], index=pd.DatetimeIndex([pd.Timestamp(2026, 10, 4), pd.Timestamp(2026, 10, 5)]))
    kw = {"native_flow_by_day": {}, "flows": []}
    produced["no_levels_or_pnl"] = _native_key_usd_writer_basis(
        native_nav_levels=empty, native_day_pnl=empty, close_by_day={},
        priced_through=pd.Timestamp(2026, 10, 5), **kw,
    )  # type: ignore[assignment]
    produced["first_day_unpriceable"] = _native_key_usd_writer_basis(
        native_nav_levels=lv,
        native_day_pnl=pd.Series([0.2], index=pd.DatetimeIndex([pd.Timestamp(2026, 10, 5)])),
        close_by_day={pd.Timestamp(2026, 10, 4): 1.0, pd.Timestamp(2026, 10, 5): 1.0},
        priced_through=pd.Timestamp(2026, 10, 5), **kw,
    )  # type: ignore[assignment]
    produced["calendar_day_without_close"] = _native_key_usd_writer_basis(
        native_nav_levels=lv,
        native_day_pnl=pd.Series([0.5, 0.2], index=lv.index),
        close_by_day={pd.Timestamp(2026, 10, 4): 1.0},
        priced_through=pd.Timestamp(2026, 10, 5), **kw,
    )  # type: ignore[assignment]

    for branch, token in produced.items():
        assert token == branch, (branch, token)
        assert token in WRITER_BASIS_WITHHELD_TOKENS
    # no_carried_level and store_gate_unmet are reasoned unreachable / a fallback: members only
    assert {"no_carried_level", "store_gate_unmet"} <= WRITER_BASIS_WITHHELD_TOKENS
    assert set(produced) | {"no_carried_level", "store_gate_unmet"} == WRITER_BASIS_WITHHELD_TOKENS

    full = _convert({"2026-10-04": 100.0, "2026-10-05": 110.0, "2026-10-06": 90.0})
    assert full.composed_day_pnl is not None and full.writer_basis_reason is None


@pytest.mark.parametrize(
    ("stored", "want"),
    [
        ({}, None),
        ({"writer_basis_withheld": None}, None),
        ({"writer_basis_withheld": "interior_hole"}, "interior_hole"),
        ({"writer_basis_withheld": "a_token_a_later_writer_adds"}, "a_token_a_later_writer_adds"),
        ({"writer_basis_withheld": ""}, ValueError),
        ({"writer_basis_withheld": 0}, ValueError),
        ({"writer_basis_withheld": True}, ValueError),
        ({"writer_basis_withheld": ["interior_hole"]}, ValueError),
        ({"writer_basis_withheld": {"t": "interior_hole"}}, ValueError),
    ],
)
def test_the_withheld_token_reader(stored: dict, want: object) -> None:
    """Absent or null is a legacy row (None, never blocked); a non-empty string comes back
    unchanged, one outside the closed set included (it still blocks); anything else is a
    ``ValueError`` that echoes no stored value."""
    from services.allocator_equity_derive import read_writer_basis_withheld

    if want is ValueError:
        with pytest.raises(ValueError) as exc:
            read_writer_basis_withheld(stored)
        assert "interior_hole" not in str(exc.value)
        return
    assert read_writer_basis_withheld(stored) == want


@pytest.mark.asyncio
@pytest.mark.parametrize("bad", ["", 7, ["secret-token-987"]])
async def test_a_malformed_withheld_token_disposes_the_compose_job_as_a_corrupt_input(
    measured: _Measured, measured_payload: dict, bad: object
) -> None:
    row = _stored_row(measured_payload)
    row["writer_basis_withheld"] = bad
    result, fake = await _run_compose(
        [{"id": "key-drb", "payload": row, "returns": measured.stored_returns}]
    )

    assert result.outcome.name == "FAILED"
    assert result.error_kind == "permanent"
    assert "corrupt persisted input" in result.error_message
    assert "987" not in result.error_message
    from tests.test_derive_allocator_equity_job import _curve_upserts

    assert _curve_upserts(fake) == []


@pytest.mark.asyncio
async def test_an_unknown_stored_token_blocks_and_is_counted_as_unknown_never_echoed(
    measured: _Measured, measured_payload: dict, caplog
) -> None:
    import logging

    rows = _rows_with_token(_member_rows(measured, measured_payload), "key-M", "totally_new_token")
    with caplog.at_level(logging.WARNING):
        book = await _compose_job(rows)
    assert "key_inputs_mismatch" in book["degrade_reasons"]
    lines = [r.getMessage() for r in caplog.records if "carry no writer basis" in r.getMessage()]
    assert len(lines) == 1, lines
    assert "unknown=1" in lines[0]
    assert "totally_new_token" not in lines[0]


# ── 229 plan 05 (HOLD-03): the per-day returns stamp, compared per raw key before the stitch ──


def _btc_deals_from(flows, positions) -> list[dict]:
    """The MT5 deals for an exact flow and position list (the shape ``_btc_timed_ledger`` builds)."""
    from tests.test_mt5_deal_reconstruction import _timed_flow_deal, _timed_position_deals

    deals = [_timed_flow_deal(ms, amount) for ms, amount in flows]
    for position_id, position in enumerate(positions, start=3001):
        deals += _timed_position_deals(position_id, *position)
    return deals


async def _btc_derive_with_position(monkeypatch, index: int, pnl: Fraction):
    """A BTC derive of the timed ledger with position ``index``'s P&L replaced by ``pnl`` (the
    equity moved with it), so two such derives end on the same last day with different returns."""
    _deals, flows, positions = _btc_timed_ledger()
    positions = [
        (*p[:2], pnl) if i == index else p for i, p in enumerate(positions)
    ]
    native_terminal = float(
        sum((a for _m, a in flows), Fraction(0)) + sum((p for *_x, p in positions), Fraction(0))
    )
    return await _derive_btc_key(
        monkeypatch, _btc_deals_from(flows, positions), equity=native_terminal, closes=_BTC_CLOSES
    )


_STAMP_LINE = "returns stamp"


def _stamp_lines(caplog) -> list[str]:
    return [r.getMessage() for r in caplog.records if _STAMP_LINE in r.getMessage()
            and r.levelname == "WARNING"]


# SFH-229-02: the job's LAST attempt. A stamp mismatch ends the job transient on every earlier attempt
# (the R2-WR-01 read-race retry) and blocks as ``key_inputs_mismatch`` only on this one.
_LAST_ATTEMPT = {"attempts": 3, "max_attempts": 3}


def _pair_members(payload_from: tuple, returns_from: tuple) -> list[dict]:
    from tests.test_allocator_equity_dropped_day_pnl import _csv_returns

    return [
        {"id": "key-mt5", "payload": payload_from[0], "returns": _csv_returns(returns_from[1]),
         "api_key": {"exchange": "mt5"}}
    ]


async def _pair_book(payload_from: tuple, returns_from: tuple) -> dict:
    """Compose one key whose row is one derive's and whose returns are another's, on the last attempt."""
    return await _compose_job(
        _pair_members(payload_from, returns_from), job_extra=_LAST_ATTEMPT
    )


@pytest.mark.asyncio
async def test_a_same_terminal_rederive_pair_with_a_quiet_day_correction_is_refused(
    monkeypatch, caplog
) -> None:
    """HOLD-03 (ROADMAP SC-4, second sentence). Derive A, and derive B whose 10-07 position P&L
    moved from 0.021 to 0.022 BTC: both end on the same last day, so the calendar gate and the
    terminal gate pass. A key_inputs row from A composed with B's returns is two derives sharing
    a calendar, and must be refused as the blocking ``key_inputs_mismatch`` (at the unedited
    code it composed with ``degrade_reasons == []``). A with its own returns is never refused."""
    import logging

    a = await _btc_derive_with_position(monkeypatch, 1, Fraction("0.021"))
    b = await _btc_derive_with_position(monkeypatch, 1, Fraction("0.022"))

    # Preconditions: the two derives share a calendar and differ in a stored return.
    from tests.test_allocator_equity_dropped_day_pnl import _csv_returns

    ra, rb = _csv_returns(a[1]), _csv_returns(b[1])
    assert list(ra.index) == list(rb.index)
    assert not ra.equals(rb)
    # A's payload carries the stamp of exactly A's own stored returns.
    stamp = {r["utc_day_iso"]: r["return"] for r in a[0]["returns_stamp"]}
    assert stamp == {d: float(v) for d, v in ra.items()}

    with caplog.at_level(logging.WARNING):
        own = await _pair_book(a, a)
    assert "key_inputs_mismatch" not in own["degrade_reasons"], own["degrade_reasons"]
    assert not _stamp_lines(caplog)

    caplog.clear()
    with caplog.at_level(logging.WARNING):
        mixed = await _pair_book(a, b)
    assert "key_inputs_mismatch" in mixed["degrade_reasons"], mixed["degrade_reasons"]
    assert mixed["is_trustworthy"] is False
    lines = _stamp_lines(caplog)
    assert len(lines) == 1, lines
    assert "key-mt5" not in lines[0] and _ALLOC not in lines[0]
    assert not any(d.isoformat() in lines[0] for d in _BTC_DAYS)


@pytest.mark.asyncio
async def test_a_same_terminal_rederive_pair_with_a_timed_day_correction_is_refused(
    monkeypatch, caplog
) -> None:
    """HOLD-03, the timed half. B moves the 10-05 position (the timed deposit-and-trade day, whose
    stored return is a product of cohort returns and cannot be inverted to a P&L) from 0.011 to
    0.012 BTC. A with B's returns is refused by name; A with its own returns is not."""
    import logging

    a = await _btc_derive_with_position(monkeypatch, 0, Fraction("0.011"))
    b = await _btc_derive_with_position(monkeypatch, 0, Fraction("0.012"))

    with caplog.at_level(logging.WARNING):
        own = await _pair_book(a, a)
    assert "key_inputs_mismatch" not in own["degrade_reasons"], own["degrade_reasons"]
    assert not _stamp_lines(caplog)

    caplog.clear()
    with caplog.at_level(logging.WARNING):
        mixed = await _pair_book(a, b)
    assert "key_inputs_mismatch" in mixed["degrade_reasons"], mixed["degrade_reasons"]
    assert mixed["is_trustworthy"] is False
    assert len(_stamp_lines(caplog)) == 1


@pytest.mark.asyncio
async def test_a_counted_key_whose_stamp_disagrees_ends_transient_before_the_last_attempt(
    monkeypatch,
) -> None:
    """SFH-229-02. The derive writes ``csv_daily_returns`` BEFORE its ``key_inputs`` row, so a compose
    reading between those writes sees new returns against the old stamp. A same-terminal re-derive
    that revises an in-window return does not move the last day, so R2-WR-01's last-day check misses
    it. Every attempt before the last ends the job transient (nothing is persisted, the retry
    re-reads); the last attempt composes what is stored and blocks as ``key_inputs_mismatch``."""
    a = await _btc_derive_with_position(monkeypatch, 1, Fraction("0.021"))
    b = await _btc_derive_with_position(monkeypatch, 1, Fraction("0.022"))
    members = _pair_members(a, b)

    for attempt in (0, 1, 2):
        result, fake = await _run_compose(members, job_extra={"attempts": attempt, "max_attempts": 3})
        assert result.outcome.name == "FAILED", (attempt, result.outcome)
        assert result.error_kind == "transient", (attempt, result.error_kind)
        assert "newer than their key_inputs row" in (result.error_message or "")
        from tests.test_derive_allocator_equity_job import _curve_upserts

        assert not _curve_upserts(fake), "a transient end must not persist a curve"

    book = await _compose_job(members, job_extra=_LAST_ATTEMPT)
    assert "key_inputs_mismatch" in book["degrade_reasons"], book["degrade_reasons"]
    assert book["is_trustworthy"] is False


def _stamped(rows: list[dict]) -> list[dict]:
    """Each member's row carrying the returns stamp of exactly that member's own stored returns."""
    for r in rows:
        r["payload"] = {
            **r["payload"],
            "returns_stamp": [
                {"utc_day_iso": str(d), "return": float(v)} for d, v in r["returns"].items()
            ],
        }
    return rows


@pytest.mark.asyncio
@pytest.mark.parametrize("member", ["key-A", "key-M"])
async def test_a_stitched_member_whose_rows_disagree_with_its_stamp_is_refused(
    measured: _Measured, measured_payload: dict, member: str, caplog
) -> None:
    """The compare runs per RAW member, before ``stitch_shared_account`` joins the series. With
    every member stamped from its own rows the stitched account composes with no stamp warning.
    Moving ONE stored return of ONE member by 1e-6 (its stamp unchanged) raises
    ``key_inputs_mismatch``: key-A is a stitch source, key-M the counted key (two read sites)."""
    import logging

    healthy = _stamped(_member_rows(measured, measured_payload))
    with caplog.at_level(logging.WARNING):
        clean = await _compose_job(healthy)
    assert "key_inputs_mismatch" not in clean["degrade_reasons"], clean["degrade_reasons"]
    assert "shared_account_history_stitched" in clean["flags"]
    assert not _stamp_lines(caplog)

    perturbed = _stamped(_member_rows(measured, measured_payload))
    for r in perturbed:
        if r["id"] == member:
            series = r["returns"].copy()
            series.iloc[len(series) // 2] += 1e-6
            r["returns"] = series
    caplog.clear()
    with caplog.at_level(logging.WARNING):
        book = await _compose_job(perturbed, job_extra=_LAST_ATTEMPT)
    assert "key_inputs_mismatch" in book["degrade_reasons"], book["degrade_reasons"]
    assert book["is_trustworthy"] is False
    lines = _stamp_lines(caplog)
    assert len(lines) == 1 and "1 key(s)" in lines[0] and "1 day(s)" in lines[0], lines


@pytest.mark.asyncio
@pytest.mark.parametrize("agrees", [True, False])
async def test_a_departed_key_whose_rows_disagree_with_its_stamp_is_exempt_and_flagged(
    agrees: bool,
) -> None:
    """The departed site: a revoked key replayed from its saved row. 229 MR-01 (founder ruling
    "Exempt departed keys"): a disagreeing stamp no longer refuses the book. It raises the benign
    ``departed_writer_basis_unchecked`` flag and the count; an agreeing one raises neither. The
    live-key refusal on a disagreeing stamp is pinned by the test above this one."""
    acct = _Forward()
    days = [_iso(i) for i in range(0, 21)]
    live = {
        "id": "key-L",
        "payload": {
            "flows": [], "anchor_usd": 1000.0, "anchor_null_reason": None,
            "anchor_asof": f"{days[-1]}T06:00:00+00:00", "venue": "binance",
        },
        "returns": pd.Series([0.01] * len(days), index=days),
        "api_key": {"exchange": "binance"},
    }
    tday, tusd = acct.terminal
    stamp_values = {str(d): float(v) for d, v in acct.returns.items()}
    if not agrees:
        first = sorted(stamp_values)[3]
        stamp_values[first] += 1e-6
    departed = {
        "id": "key-D",
        "payload": {
            "flows": [{"utc_day_iso": f.utc_day_iso, "usd_signed": f.usd_signed} for f in acct.event_flows],
            "anchor_usd": tusd, "anchor_null_reason": None,
            "anchor_asof": f"{tday}T06:00:00+00:00", "venue": "deribit",
            "realized_terminal_usd": tusd, "realized_terminal_day": tday,
            "returns_stamp": [
                {"utc_day_iso": d, "return": v} for d, v in sorted(stamp_values.items())
            ],
        },
        "returns": acct.returns,
        "api_key": {"sync_status": "revoked", "venue_account_id": "acct-departed"},
    }
    book = await _compose_job([live, departed])
    assert "departed_history_included" in book["flags"]  # the departed key is in the book
    assert "key_inputs_mismatch" not in book["degrade_reasons"], book["degrade_reasons"]
    assert ("departed_writer_basis_unchecked" in book["flags"]) is (not agrees)
    assert book["inputs"].get("departed_writer_basis_unchecked_keys") == (None if agrees else 1)


@pytest.mark.asyncio
@pytest.mark.parametrize("with_marks", [False, True])
async def test_the_short_exit_stamps_only_the_rows_it_wrote(monkeypatch, with_marks: bool) -> None:
    """The under-two-days exit upserts no ``csv_daily_returns`` row here (no marked row was
    measured), so its ``key_inputs`` carries NO ``returns_stamp``: a stamp of the in-memory returns
    would refuse a healthy key forever. Built on the ``read_key_marks`` patch shape of
    ``tests.test_mt5_derive_branch._derive_and_observe_apply_marks`` (a USD key of 10 USD, so the
    material-equity refusal does not fire, with a one-day ledger), with and without a stored mark.
    Not reachable here: a short exit that DOES upsert a marked row (see the SUMMARY)."""
    import logging
    from unittest.mock import AsyncMock, MagicMock, patch

    import services.mt5_concurrency as mt5_conc
    from services.job_worker import DispatchOutcome, run_derive_broker_dailies_job
    from tests.test_mt5_derive_branch import (
        StoredMark,
        _apply,
        _build_ctx as _mt5_build_ctx,
        _FakeMt5Transport,
    )

    def _wall(day: int, hour: int) -> int:
        from datetime import datetime, timezone

        return int(datetime(2025, 11, day, hour, tzinfo=timezone.utc).timestamp())

    zero = {"swap": 0.0, "commission": 0.0, "fee": 0.0}
    deals = [
        {"type": 2, "profit": 100_000.0, "time": _wall(9, 6), "time_msc": _wall(9, 6) * 1000, **zero},
        {"type": 0, "entry": 1, "profit": 500.0, "time": _wall(9, 12), **zero},
    ]
    mark = StoredMark(
        "2025-11-09", "2025-11-10T00:10:00+00:00", "mt5", 100_500.0, 0.0, 100_500.0, "USD", 0.0
    )
    monkeypatch.setenv("MT5_ENABLED", "true")
    transport = _FakeMt5Transport(
        account={"equity": 10.0, "balance": 10.0, "currency": "USD", "login": 123456}, deals=deals
    )
    ctx, capture = _mt5_build_ctx(transport)
    ctx.strategy_row = None
    mt5_conc.reset_terminal_state_for_tests()
    try:
        with _apply([
            patch("services.job_worker._allocator_key_preflight", new=AsyncMock(return_value=ctx)),
            patch("services.job_worker.aclose_exchange", new=AsyncMock()),
            patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
            patch(
                "services.job_worker.read_key_marks",
                new=MagicMock(return_value=[mark] if with_marks else []),
            ),
        ]):
            result = await run_derive_broker_dailies_job(
                {"id": "j-short", "kind": "derive_broker_dailies", "api_key_id": "key-mt5"}
            )
    finally:
        mt5_conc.reset_terminal_state_for_tests()
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    # Preconditions: this IS the under-two-days exit, and it wrote no returns row.
    assert not [u for u in capture["upserts"] if u[0] == "csv_daily_returns"]
    payload = _key_inputs_payload(capture, "key-mt5")
    assert ("marks_since" in payload) is with_marks
    assert "composed_day_pnl" in payload  # the store gate's basis branch DID run
    assert "returns_stamp" not in payload


@pytest.mark.asyncio
async def test_a_removed_no_history_key_with_a_stamp_does_not_block_the_book() -> None:
    """A failing key with a stamped row and NO return day is left out by the no-history rule, so
    its stamp (two days against no rows) must not block the book."""
    days = [_iso(i) for i in range(0, 21)]
    healthy = {
        "id": "key-H",
        "payload": {
            "flows": [], "anchor_usd": 1000.0, "anchor_null_reason": None,
            "anchor_asof": f"{days[-1]}T06:00:00+00:00", "venue": "binance",
        },
        "returns": pd.Series([0.01] * len(days), index=days),
        "api_key": {"exchange": "binance"},
    }

    def _failing(stamped: bool) -> dict:
        payload = {
            "flows": [], "anchor_usd": 500.0, "anchor_null_reason": None,
            "anchor_asof": f"{days[-1]}T06:00:00+00:00", "venue": "mt5",
        }
        if stamped:
            payload["returns_stamp"] = [
                {"utc_day_iso": days[0], "return": 0.01}, {"utc_day_iso": days[1], "return": 0.02}
            ]
        return {
            "id": "key-F", "payload": payload,
            "returns": pd.Series([], index=pd.Index([], dtype=object), dtype=float),
            "api_key": {"exchange": "mt5", "sync_status": "error"},
        }

    plain = await _compose_job([healthy, _failing(False)])
    stamped = await _compose_job([healthy, _failing(True)])
    assert "key_inputs_mismatch" not in stamped["degrade_reasons"], stamped["degrade_reasons"]
    assert stamped["degrade_reasons"] == plain["degrade_reasons"]


# ── 229 plan 05 Task 3: the healthy-pair family, the unit tables, the determinism pin ─────────

_HEALTHY_SHAPES = [
    "btc-timed",
    "usd-timed-mixed",
    "usd-timed-flows-net-to-zero",
    "usd-guard-nan-day",
    "usd-dust-interior-nan-day",
    "usd-two-day-run",
]


async def _healthy_shape(monkeypatch, name: str) -> tuple[dict, dict]:
    """One derive of ``name``; ``(key_inputs payload, capture)``."""
    from tests.test_allocator_equity_dropped_day_pnl import (
        _mt5_deals,
        funding_and_dominated_book,
        funding_and_dust_interior_book,
        two_day_run_book,
    )
    from tests.test_mt5_deal_reconstruction import (
        _MM2X_FIRST_DEPOSIT,
        _timed_flow_deal,
        _timed_position_deals,
        _utc_ms,
    )

    if name == "btc-timed":
        deals, flows, positions = _btc_timed_ledger()
        terminal = float(
            sum((a for _m, a in flows), Fraction(0)) + sum((p for *_x, p in positions), Fraction(0))
        )
        return await _derive_btc_key(monkeypatch, deals, equity=terminal, closes=_BTC_CLOSES)
    if name == "usd-timed-mixed":
        flows, positions = _timed_shape("mixed")
        day_of = lambda ms: ms // 86_400_000  # noqa: E731
        last = max([day_of(ms) for ms, _a in flows] + [day_of(c) for _o, c, _p in positions])
        deals = [_timed_flow_deal(ms, amount) for ms, amount in flows]
        for position_id, position in enumerate(positions, start=2001):
            deals += _timed_position_deals(position_id, *position)
        terminal = float(_event_levels(flows, positions, last_day=last)[last])
        return await _run_mt5_key_derive(monkeypatch, deals, equity=terminal, balance=terminal)
    if name == "usd-timed-flows-net-to-zero":
        d = [_MM2X_FIRST_DEPOSIT + timedelta(i) for i in range(4)]
        flows = [
            (_utc_ms(d[0], 8), Fraction(1000)),
            (_utc_ms(d[1], 9), Fraction(100)),    # deposit, a trade, then the same amount out
            (_utc_ms(d[1], 16), Fraction(-100)),
        ]
        positions = [
            (_utc_ms(d[1], 10), _utc_ms(d[1], 15), Fraction(11)),
            (_utc_ms(d[2], 9), _utc_ms(d[2], 15), Fraction(21)),
            (_utc_ms(d[3], 9), _utc_ms(d[3], 15), Fraction(-13)),
        ]
        deals = [_timed_flow_deal(ms, amount) for ms, amount in flows]
        for position_id, position in enumerate(positions, start=2001):
            deals += _timed_position_deals(position_id, *position)
        terminal = float(
            sum((a for _m, a in flows), Fraction(0)) + sum((p for *_x, p in positions), Fraction(0))
        )
        return await _run_mt5_key_derive(monkeypatch, deals, equity=terminal, balance=terminal)
    book = {
        "usd-guard-nan-day": funding_and_dominated_book,
        "usd-dust-interior-nan-day": funding_and_dust_interior_book,
        "usd-two-day-run": two_day_run_book,
    }[name]()
    nav_t = float(book.nav[-1])
    return await _run_mt5_key_derive(monkeypatch, _mt5_deals(book), equity=nav_t, balance=nav_t)


@pytest.mark.asyncio
@pytest.mark.parametrize("shape", _HEALTHY_SHAPES)
async def test_a_healthy_pair_is_never_refused(monkeypatch, caplog, shape: str) -> None:
    """HOLD-03: one derive's row composed with its own returns is never refused, on every day type:
    a timed flow day (stored return a product of cohort returns), a timed day whose flows net to
    zero, a guard-NaN day (P&L, no return), a dust-interior NaN day, a gap-filled quiet day, and
    a two-day run (the tiny-base book cannot go through ``_mt5_deals``: it has days without a
    trading deal). The same row with its stamp deleted is the pre-229 compose; the
    stamp must move nothing about it, and the warning must be absent."""
    import logging

    from tests.test_allocator_equity_dropped_day_pnl import _csv_returns

    payload, capture = await _healthy_shape(monkeypatch, shape)
    assert payload["returns_stamp"], shape  # not vacuous: this derive stored a stamp
    if shape in ("usd-guard-nan-day", "usd-dust-interior-nan-day"):
        assert payload["dropped_day_pnl"], shape  # a day with P&L and no stored return
    returns = _csv_returns(capture)
    stamp = {r["utc_day_iso"]: r["return"] for r in payload["returns_stamp"]}
    assert stamp == {str(d): float(v) for d, v in returns.items()}, shape

    api_key = {"exchange": "mt5"}
    with caplog.at_level(logging.WARNING):
        stamped = await _compose_job(
            [{"id": "key-mt5", "payload": payload, "returns": returns, "api_key": api_key}]
        )
    bare = {k: v for k, v in payload.items() if k != "returns_stamp"}
    unstamped = await _compose_job(
        [{"id": "key-mt5", "payload": bare, "returns": returns, "api_key": api_key}]
    )
    assert not _stamp_lines(caplog), shape
    assert stamped["degrade_reasons"] == unstamped["degrade_reasons"], shape
    assert stamped["is_trustworthy"] == unstamped["is_trustworthy"], shape


@pytest.mark.asyncio
async def test_a_healthy_pair_is_never_refused_with_a_gap_filled_quiet_day() -> None:
    """A gap-filled quiet day stores an exact 0.0 return: its stamp row is 0.0 and agrees."""
    days = [_iso(i) for i in range(0, 21)]
    returns = pd.Series([0.01] * 7 + [0.0] * 3 + [0.01] * 11, index=days)
    row = {
        "id": "key-H",
        "payload": {
            "flows": [], "anchor_usd": 1000.0, "anchor_null_reason": None,
            "anchor_asof": f"{days[-1]}T06:00:00+00:00", "venue": "binance",
            "returns_stamp": [{"utc_day_iso": d, "return": float(v)} for d, v in returns.items()],
        },
        "returns": returns,
        "api_key": {"exchange": "binance"},
    }
    book = await _compose_job([row])
    assert "key_inputs_mismatch" not in book["degrade_reasons"], book["degrade_reasons"]


@pytest.mark.asyncio
async def test_a_healthy_pair_is_never_refused_in_the_nav_marks_era(monkeypatch) -> None:
    """A nav-marks-era MT5 key: the derive stores the stamp of the rows it wrote (the marked
    days, the rest deleted) and the compose, reading those rows back, never refuses it."""
    from tests.test_nav_marks_compose_roundtrip import (
        KEY_MT5,
        MT5_ACCOUNT,
        KeyDb,
        _mt5_deals_with,
        compose_curve,
        derive_mt5_key,
        seed_mt5_marks,
    )

    db = KeyDb()
    seed_mt5_marks(db)
    deals = _mt5_deals_with({(2026, 10, 7): 5000.0})
    result, capture = await derive_mt5_key(monkeypatch, db, account=MT5_ACCOUNT, deals=deals)
    assert result.outcome.name == "DONE", result.error_message
    ki = _key_inputs_payload(capture, KEY_MT5)
    stamp = {r["utc_day_iso"]: r["return"] for r in ki["returns_stamp"]}
    assert stamp == dict(db.rows(KEY_MT5))  # the stamp is exactly the rows the table holds
    assert "2026-10-06" in stamp and "2026-10-08" in stamp
    payload = await compose_curve(db, capture, key=KEY_MT5, venue="mt5")
    assert "key_inputs_mismatch" not in payload["degrade_reasons"], payload["degrade_reasons"]


@pytest.mark.asyncio
async def test_a_row_without_a_stamp_is_not_refused_and_is_counted(monkeypatch, caplog) -> None:
    """A row written before 229 carries no stamp: never refused, counted at info level."""
    import logging

    from tests.test_allocator_equity_dropped_day_pnl import _csv_returns

    payload, capture = await _healthy_shape(monkeypatch, "btc-timed")
    bare = {k: v for k, v in payload.items() if k != "returns_stamp"}
    assert "composed_day_pnl" in bare  # a basis row, so it is counted
    with caplog.at_level(logging.INFO, logger="quantalyze.analytics.job_worker"):
        book = await _compose_job(
            [{"id": "key-mt5", "payload": bare, "returns": _csv_returns(capture),
              "api_key": {"exchange": "mt5"}}]
        )
    assert "key_inputs_mismatch" not in book["degrade_reasons"], book["degrade_reasons"]
    counted = [r for r in caplog.records if r.levelname == "INFO" and "carry no returns stamp" in r.getMessage()]
    assert len(counted) == 1 and counted[0].getMessage().startswith(
        "derive_allocator_equity: 1 writer-basis row(s)"
    ), [r.getMessage() for r in counted]
    assert not _stamp_lines(caplog)


def _s(*rows: tuple[str, float]) -> dict[str, float]:
    return dict(rows)


@pytest.mark.parametrize(
    ("stamp", "series", "want"),
    [
        (_s(("2026-02-01", 0.01), ("2026-02-02", 0.02)), _s(("2026-02-01", 0.01), ("2026-02-02", 0.02)), 0),
        (_s(("2026-02-01", 0.01), ("2026-02-02", 0.02)), _s(("2026-02-01", 0.01 + 5e-13), ("2026-02-02", 0.02)), 0),
        (_s(("2026-02-01", 0.01), ("2026-02-02", 0.02)), _s(("2026-02-01", 0.01 + 2e-12), ("2026-02-02", 0.02)), 1),
        (_s(("2026-02-01", 0.01), ("2026-02-02", 0.02)), _s(("2026-02-02", 0.02)), 1),  # stamped day missing
        (_s(("2026-02-01", 0.01), ("2026-02-03", 0.03)),
         _s(("2026-02-01", 0.01), ("2026-02-02", 0.5), ("2026-02-03", 0.03)), 1),  # stored day inside, unstamped
        (_s(("2026-02-02", 0.02), ("2026-02-03", 0.03)),
         _s(("2026-02-02", 0.02), ("2026-02-03", 0.03), ("2026-02-04", 0.9)), 0),  # after the window
        (_s(("2026-02-02", 0.02), ("2026-02-03", 0.03)),
         _s(("2026-02-01", 0.9), ("2026-02-02", 0.02), ("2026-02-03", 0.03)), 0),  # before the window
        ({}, _s(("2026-02-01", 0.9)), 0),  # an empty stamp has no window
        (_s(("2026-02-01", 0.01), ("2026-02-02", 0.02)), None, 2),  # no rows at all
    ],
    ids=["equal", "below-tol", "above-tol", "stamped-missing", "stored-inside-unstamped",
         "after-window", "before-window", "empty-stamp", "none-series"],
)
def test_the_returns_stamp_mismatch_count(stamp: dict, series: object, want: int) -> None:
    from services.allocator_equity_derive import returns_stamp_mismatch_days

    as_series = None if series is None else pd.Series(series, dtype="float64")
    assert returns_stamp_mismatch_days(stamp, as_series) == want
    if series is not None:  # a plain mapping reads the same as a Series
        assert returns_stamp_mismatch_days(stamp, series) == want  # type: ignore[arg-type]


def _stamp_good() -> dict:
    return {"returns_stamp": [
        {"utc_day_iso": "2026-02-01", "return": 0.01},
        {"utc_day_iso": "2026-02-02", "return": -0.02},
    ]}


def _stamp_with(rows: object) -> dict:
    return {"returns_stamp": rows}


@pytest.mark.parametrize("payload", [{}, {"returns_stamp": None}], ids=["absent", "null"])
def test_an_older_row_reads_as_no_stamp(payload: dict) -> None:
    from services.allocator_equity_derive import read_returns_stamp

    assert read_returns_stamp(payload) is None


def test_a_well_formed_stamp_reads_back() -> None:
    from services.allocator_equity_derive import read_returns_stamp

    assert read_returns_stamp(_stamp_good()) == {"2026-02-01": 0.01, "2026-02-02": -0.02}
    assert read_returns_stamp(_stamp_with([])) == {}


_MALFORMED_STAMPS = [
    (_stamp_with([{"utc_day_iso": "2026-02-01", "return": 0.1}, {"utc_day_iso": "2026-02-01", "return": 0.2}]),
     "duplicate day"),
    (_stamp_with([{"utc_day_iso": "not-a-day", "return": 0.1}]), "Invalid isoformat"),
    (_stamp_with([{"utc_day_iso": "2026-02-01", "return": "0.1"}]), "non-numeric"),
    (_stamp_with([{"utc_day_iso": "2026-02-01", "return": True}]), "non-numeric"),
    (_stamp_with([{"utc_day_iso": "2026-02-01", "return": float("nan")}]), "non-finite"),
    (_stamp_with([{"utc_day_iso": "2026-02-01", "return": float("inf")}]), "non-finite"),
    (_stamp_with({"2026-02-01": 0.1}), "not a list"),
    (_stamp_with([{"utc_day_iso": "2026-02-01"}]), "malformed row"),
]
_MALFORMED_IDS = ["dup-day", "bad-day", "str-value", "bool", "nan", "inf", "not-a-list", "malformed-row"]


@pytest.mark.parametrize(("payload", "match"), _MALFORMED_STAMPS, ids=_MALFORMED_IDS)
def test_a_malformed_returns_stamp_raises_rather_than_being_read_as_a_guess(
    payload: dict, match: str
) -> None:
    from services.allocator_equity_derive import read_returns_stamp

    with pytest.raises(ValueError, match=match):
        read_returns_stamp(payload)


@pytest.mark.asyncio
@pytest.mark.parametrize(("payload", "_match"), _MALFORMED_STAMPS[:4] + _MALFORMED_STAMPS[6:7],
                         ids=_MALFORMED_IDS[:4] + _MALFORMED_IDS[6:7])
async def test_a_malformed_returns_stamp_disposes_the_compose_job_as_a_corrupt_input(
    payload: dict, _match: str
) -> None:
    days = [_iso(i) for i in range(0, 21)]
    row = {
        "id": "key-H",
        "payload": {
            "flows": [], "anchor_usd": 1000.0, "anchor_null_reason": None,
            "anchor_asof": f"{days[-1]}T06:00:00+00:00", "venue": "binance", **payload,
        },
        "returns": pd.Series([0.01] * len(days), index=days),
        "api_key": {"exchange": "binance"},
    }
    result, _fake = await _run_compose([row])
    assert result.outcome.name == "FAILED"
    assert result.error_kind == "permanent"
    assert "corrupt persisted input" in result.error_message
    # No stored AMOUNT is echoed (a bad day string is echoed by ``date.fromisoformat``, as it
    # already is for the basis fields; it names no amount).
    assert "0.1" not in result.error_message.replace("not-a-day", "")


@pytest.mark.parametrize("bad", [float("nan"), float("inf"), float("-inf")], ids=["nan", "inf", "-inf"])
def test_a_non_finite_return_is_refused_before_the_upsert_without_naming_it(bad: float) -> None:
    from services.allocator_equity_derive import returns_stamp_payload
    from services.nav_twr import NavReconstructionError

    with pytest.raises(NavReconstructionError, match="refusing to persist it") as exc:
        returns_stamp_payload({"2026-02-01": 0.01, "2026-02-02": bad})
    assert not any(ch.isdigit() for ch in str(exc.value))
    assert "nan" not in str(exc.value).lower() and "inf" not in str(exc.value).lower()


@pytest.mark.asyncio
async def test_two_derives_over_the_same_inputs_store_a_byte_equal_returns_stamp(
    monkeypatch,
) -> None:
    """A no-false-refusal pin only (the TODOS entry says determinism alone does not close HOLD-03;
    the refused pairs above are the close): two derives over the same deals and closes store a
    byte-equal ``returns_stamp``."""
    import json

    first, _ = await _healthy_shape(monkeypatch, "btc-timed")
    second, _ = await _healthy_shape(monkeypatch, "btc-timed")
    assert len(first["returns_stamp"]) >= 3
    assert json.dumps(first["returns_stamp"], sort_keys=True) == json.dumps(
        second["returns_stamp"], sort_keys=True
    )
