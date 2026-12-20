"""Phase 300 OUTOFWINDOW plan 01 - a Bybit key's pre-mark history is rolled from its first stored mark, not from the live wallet.

What these pin, and why each can fail
-------------------------------------
``run_derive_broker_dailies_job`` rebuilds a ccxt key's whole realized era on every nightly derive:
it rolls the P&L records and flows back from an anchor. Without a stored mark that anchor is the
live Bybit wallet. From the first stored mark ``S`` on, ``nav_marks_apply`` rule 3 says the base is
"final the day ``S`` is stored and cannot move between derives": the first marked day is measured
against the mark's own realized wallet ``nav - open_pnl``. The unfixed derive broke that promise.
It kept rolling the era from the LIVE wallet, so when the account moved capital into a coin the
stable-only anchor does not count, every pre-mark level shrank, the early levels went negative,
``negative_nav_guard`` turned those days into NaN, and the key's first stored return day slid away
from its opening deposit. ``replay_key_equity`` then counted that deposit as an out-of-window flow
(a ``_BLOCKING_REASONS`` member) and the book read untrustworthy. The rule was behaving as
designed. The returns were wrong.

The fix (``services/job_worker.py::_realized_era_frozen_at_first_mark``): once a Bybit key has a
stored mark, the combine takes the records, funding rows and flows dated on or before ``S`` and the
first mark's wallet. This module runs the REAL derive (the real combine behind a recording spy, the
real flow converter, the real marks apply) over an in-memory supabase that holds the marks and the
csv rows, in KEY mode and in STRATEGY mode, then feeds the key-mode rows to the REAL allocator
compose and the real ``replay_key_equity``.

THE ORACLE IS INDEPENDENT OF THE CODE UNDER TEST. ``Fixture`` states a Bybit account FORWARD in
exact rational arithmetic from the capital it started with (none, before the opening deposit):
``L(d) = L(d-1) + P_d + F_d``, a return is ``P_d / L(d-1)``, a stored mark is the level plus a
constant open profit. Every expected row is built from those, never read off the derive. The live
wallet the derive is told is a free parameter, and the first mark's own wallet is the one thing
the pre-mark rows may depend on.

``services.nav_twr.flow_coverage_terminus_day`` is pinned to None, which pins the retention
terminus and the full-history verdict off the wall clock (RESEARCH Pitfall 6: no gate here passes
by date). Every amount and date is synthetic. This file holds no PROD value, label or id.

PROOF-01 (each gate goes RED on a neutered copy, is restored from a byte backup with ``cp``, checked
with ``cmp`` and goes GREEN; the plan 300-03 SUMMARY records every command and line):
  N1: the Bybit freeze call site - make the freeze never apply (`if venue == "bybit":` -> `if False:`, the block before the combine); RED first: test_out_of_window_flow_is_gone_when_the_live_wallet_converts_after_the_first_mark, then [key-mode-conversion]; the `consistent` and `quiet-S` arms stay GREEN (a live wallet equal to the first mark's gives the same rows), so they are controls, not detectors
  N2: the helper's base - anchor on `nav` instead of `nav - open_pnl`; RED first: test_pre_mark_rows_ignore_the_live_wallet[key-mode-conversion]
  N3: the rule-10 addition - drop the `placed_flow_instants` moved-in flow; RED first: test_flow_on_or_after_the_first_mark_is_placed_as_the_apply_places_it[flow-on-S+1-before-read]
  N4: the quiet-S record - drop the appended zero day; RED first: test_pre_mark_rows_ignore_the_live_wallet[key-mode-quiet-S]
  N5: the live wallet reaches the frozen combine - `_combine_balance = _freeze_era.account_balance` -> `_combine_balance = equity`; RED first: test_out_of_window_flow_is_gone_when_the_live_wallet_converts_after_the_first_mark (then every live-wallet arm; test_pre_mark_rows_are_byte_equal_across_live_wallets is the one that needs no oracle)
Rows from here on carry the ids of the plan 300-03 table. Plan 01's N2 to N5 above were its own spot-check numbers:
its N2 is 03's N14, its N3 is 03's N3 and its N4 is 03's N2.
  N2 (plan 04's first command): the helper's quiet-S append - drop it (`if not dated_on_s and dated_after:` -> `if False:`), run as `-k helper_cuts`; RED first: test_the_helper_cuts_at_the_first_mark_inclusive[quiet-S-gets-a-zero-record]; the second command is `-k pre_mark_rows` (plan 01), RED first at [key-mode-quiet-S]
  N8: the helper's wallet check - drop the finite and dust test (`if not math.isfinite(wallet) or wallet <= dust_floor:` -> `if False:`); RED first: test_the_freeze_falls_back_to_the_live_call[wallet-dust] (the wallet-nonfinite and wallet-negative arms are RED under it too; the helper arm under N8 is the token the helper returns)
  N9: the helper's empty-era check - drop `if not dated_on_or_before:` (`-> if False:`); RED first: test_the_freeze_falls_back_to_the_live_call[no-realized-era]
  N10: the helper's record cut - keep records dated `< S` instead of `<= S` (`day > s_day` -> `day >= s_day` in `_seen`); RED first: test_the_helper_cuts_at_the_first_mark_inclusive[record-on-S-kept] (the quiet-S zero record lands on S, so the kept record's own amount is what bites)
  N11: the helper filters the caller's `realized` list in place (a slice assignment `realized[:] = kept_realized` before the return); RED first: test_the_helper_cuts_at_the_first_mark_inclusive[inputs-unmutated]
  N12: the freeze info line also logs the era's `account_balance` (one more `%s` placeholder and one more %-argument); RED first: test_the_freeze_log_line_carries_counts_and_an_iso_day_only (its record.args assertion)
  N14 (plan 04's second command): the helper's base - anchor on `nav` instead of `nav - open_pnl` (its first command is `-k pre_mark_rows`, plan 01); run as `-k helper_cuts`; RED first: test_the_helper_cuts_at_the_first_mark_inclusive[account-balance-is-the-wallet]
  N18: the call site also rebinds `realized` and `funding` to the era's lists after the helper returns an era; RED first: test_the_freeze_log_line_carries_counts_and_an_iso_day_only (its completion-line assertion, which names the realized and funding counts)
  N1 (plan 04's third command): the same `if venue == "bybit":` -> `if False:` neuter, run as `-k trails_the_label_day`; RED first: test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day[trailing-live-sound] naming `out_of_window_flow` (id-17's refused-mark state); [trailing-live-read-failed] and [trailing-live-dust] stay GREEN because the anchor does not depend on the freeze
  N15: the frozen call passes the LIVE `balance_error` instead of False (`_combine_balance_error = False` -> `= balance_error`); a live read failure only flips the combine's returned meta and no stored row shows it, so the row arms stay GREEN; RED first (added by plan 300-03): test_pre_mark_rows_ignore_the_live_wallet[key-mode-live-read-failed], on the call's own `balance_error` argument
  N16: after the helper returns an era the call site also rebinds `equity = _combine_balance` (the era's wallet), leaving `balance_error` alone; RED: test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day[trailing-live-dust] only (the ladder judges a material wallet, falls silent, and the stale mark is written instead of `dust`)
  N17: the same, plus `balance_error = False`; RED first: [trailing-live-read-failed] (the stale mark is written instead of `balance_error`), [trailing-live-dust] also RED. A rebind of `balance_error` alone is invisible here (Bybit reports True only with `equity` None, which takes the same arm); the diff read holds it (T-300-04)
Plan 02's rows (ids of the plan 300-03 table):
  N4: the freeze's venue condition removed (`if venue == "bybit":` -> `if True:`, so the freeze runs for every ccxt venue); RED first: test_other_venues_call_the_combine_unchanged_with_stored_marks[okx], and the control test_other_venues_pre_mark_rows_still_move_with_the_live_wallet[okx] is RED too (the two live-wallet runs stop disagreeing)
  N5: after the helper returns an era the call site also rebinds `external_flows = _freeze_era.external_flows`; RED first: test_the_apply_still_gets_the_full_flows_and_instants[key-mode] (the apply is handed the cut flows)
  N6: one helper call inserted after the shared tail of the derive, which every venue passes (any literal AppliedMark, empty lists); RED first: test_other_venues_native_never_reach_the_freeze[mt5-key-mode]
  N7: the freeze condition also requires `is_key_mode`; RED first: test_key_mode_and_strategy_mode_store_the_same_rows[conversion]
  N19 (plan 02's own, found by the full suite): the freeze WARNING's key is `token=%s` again, a name the production log scrubber redacts (`token: [REDACTED]`, and the record's %-arguments dropped); RED first: test_the_freeze_log_line_carries_counts_and_an_iso_day_only (the pure-scrub assertion, in every worker), and test_the_freeze_falls_back_to_the_live_call[wallet-dust] in a worker where `configure_logging()` has already run
Review fix HR-01 (300-REVIEW.md), ids continue the table:
  N20: the helper's quiet-S append skips an era that kept no record and no funding row - revert the condition (`if dated_after and (not dated_on_s or not (kept_realized or kept_funding)):` -> `if not dated_on_s and dated_after:`); RED first: test_a_flows_only_era_with_a_flow_counted_on_s_still_freezes (every [mode-variant] arm, derive raises `AttributeError: 'str' object has no attribute 'date'`) and test_the_helper_cuts_at_the_first_mark_inclusive[flows-only-flow-on-S-gets-a-zero-record]
(plan 04 adds the helper, fallback, log and trailing-mark gates, plan 02 the cross-venue and cross-mode gates)
"""
from __future__ import annotations

import copy
import logging
import re
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from fractions import Fraction
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pandas as pd
import pytest

from services.allocator_equity_derive import DegradeReason, replay_key_equity
from services.broker_dailies import _funding_iso_day
from services.external_flows import ExternalFlow, FlowInstant
from services.job_worker import DispatchOutcome, run_derive_broker_dailies_job
from services.nav_marks_apply import AppliedMark
from services.nav_twr import DUST_NAV_FLOOR
from services.redact import scrub_freeform_string
from tests.test_allocator_equity_dropped_day_pnl import _key_inputs_payload
from tests.test_derive_broker_dailies_dualmode import _build_ctx
from tests.test_nav_marks_compose_roundtrip import (
    KeyDb,
    assert_trustworthy,
    compose_curve,
    levels,
    route_key_csv,
)
from tests.test_nav_marks_derive_apply import (
    STRATEGY,
    StrategyDb,
    at_0010,
    route_csv,
    seed_mark,
)
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    FakeDb,
    T_0010,
    _real_marks_writer,
    marks_not_applied,
    route_marks,
)

KEY = "key-bybit"
USER = "user-1"

#: The fixture's calendar (all 2026, fixed; no wall clock anywhere).
D0 = "2026-03-02"  # the opening deposit, the account's first ledger event
D3 = "2026-03-05"  # a second, larger deposit
S = "2026-03-17"  # the first stored mark day
LABEL = "2026-03-21"  # the last stored mark day: the day the derive's clock closes
OPEN_PNL = 25  # the open profit every stored mark carries: wallet = nav - 25
OPENING_DEPOSIT = 10_000
SECOND_DEPOSIT = 100_000
#: The distance the "conversion" arm moves the live wallet away from the true level: capital
#: the stable-only anchor no longer counts (the shape of the PROD defect).
CONVERSION = 105_000


def _day(offset: int, base: str = D0) -> str:
    return (date.fromisoformat(base) + timedelta(days=offset)).isoformat()


def _days(first: str, last: str) -> list[str]:
    n = (date.fromisoformat(last) - date.fromisoformat(first)).days
    return [_day(i, first) for i in range(n + 1)]


def _ms(day: str, hour: int = 12, minute: int = 0) -> int:
    d = date.fromisoformat(day)
    return int(datetime(d.year, d.month, d.day, hour, minute, tzinfo=timezone.utc).timestamp() * 1000)


@dataclass(frozen=True)
class Fixture:
    """One synthetic Bybit account, stated forward, in whole dollars (so every level is exact).

    ``pnl`` is the realized daily P&L record per day, ``funding`` the signed funding per day, and
    ``deposits`` the raw Unified transfer rows as ``(day, hour, minute, amount)``. A quiet day has no
    record at all. The oracle is ``levels()``/``returns()`` below."""

    pnl: dict[str, int]
    funding: dict[str, int]
    deposits: tuple[tuple[str, int, int, int], ...]
    first_mark: str = S
    last_mark: str = LABEL

    # -- raw venue shapes the derive reads ------------------------------------------------

    def realized_records(self) -> list[dict[str, Any]]:
        return [
            {
                "exchange": "", "symbol": "BTCUSDT", "side": "buy" if v >= 0 else "sell",
                "price": abs(float(v)), "quantity": 1, "fee": 0, "fee_currency": "USDT",
                "timestamp": f"{d}T00:00:00+00:00", "order_type": "daily_pnl",
            }
            for d, v in sorted(self.pnl.items())
        ]

    def funding_rows(self) -> list[dict[str, Any]]:
        return [
            {
                "strategy_id": "", "exchange": "bybit", "symbol": "BTCUSDT",
                "amount": float(v),
                "timestamp": datetime.fromisoformat(f"{d}T08:00:00+00:00"),
            }
            for d, v in sorted(self.funding.items())
        ]

    def unified_rows(self) -> list[dict[str, Any]]:
        """The raw Unified transfer rows: int-ms timestamp, upper-case currency, absolute amount. A
        negative fixture amount is a withdrawal row (``type`` carries the sign, never the amount)."""
        return [
            {"id": f"uni-{i}", "type": "deposit" if amount >= 0 else "withdrawal", "currency": "USDT",
             "amount": abs(float(amount)), "timestamp": _ms(day, hour, minute), "fee": None}
            for i, (day, hour, minute, amount) in enumerate(self.deposits)
        ]

    def transfer_rows(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        """``unified_rows`` split as the venue readers return them: (deposits, withdrawals)."""
        rows = self.unified_rows()
        return (
            [r for r in rows if r["type"] == "deposit"],
            [r for r in rows if r["type"] == "withdrawal"],
        )

    # -- the oracle: the account stated forward -------------------------------------------

    def placed_flows(self) -> dict[str, int]:
        """Each flow on the day the apply counts it (rule 10): a deposit dated ``S + 1`` and made
        at or before the first mark's read (00:10Z on ``S + 1``) is inside the mark's wallet, so it
        is counted on ``S``; every other deposit stays on its own day."""
        read_day = _day(1, self.first_mark)
        read_ms = _ms(read_day, 0, 10)
        out: dict[str, int] = {}
        for day, hour, minute, amount in self.deposits:
            counted = self.first_mark if (day == read_day and _ms(day, hour, minute) <= read_ms) else day
            out[counted] = out.get(counted, 0) + amount
        return out

    def day_pnl(self, day: str) -> int:
        return self.pnl.get(day, 0) + self.funding.get(day, 0)

    def levels(self, through: str) -> dict[str, Fraction]:
        """End-of-day level: nothing before the opening deposit, then ``L(d) = L(d-1) + P_d + F_d``."""
        flows = self.placed_flows()
        out: dict[str, Fraction] = {}
        level = Fraction(0)
        for d in _days(D0, through):
            level = level + self.day_pnl(d) + flows.get(d, 0)
            out[d] = level
        return out

    def returns(self, through: str) -> dict[str, Fraction]:
        """The return of every day after the opening day, ``P_d / L(d-1)``. The opening day (the
        account's inception, prior capital zero) has none."""
        lv = self.levels(through)
        return {d: Fraction(self.day_pnl(d)) / lv[_day(-1, d)] for d in lv if d > D0}

    def mark(self, day: str) -> Fraction:
        """The stored NAV of a mark day: the true level plus the constant open profit."""
        return self.levels(day)[day] + OPEN_PNL

    def seam_return(self) -> Fraction:
        """The first marked day's row: ``(M_S - L(S-1) - F_S) / L(S-1)`` with ``M_S = L(S) + 25``."""
        lv = self.levels(self.first_mark)
        before = lv[_day(-1, self.first_mark)]
        flows = self.placed_flows().get(self.first_mark, 0)
        return (self.mark(self.first_mark) - before - flows) / before

    def pre_mark_rows(self) -> dict[str, Fraction]:
        """What the csv must hold on or before ``S``: the realized returns of D0 + 1 .. S - 1, then
        the seam row on ``S``. ``D0`` has no row (the inception day, D-13)."""
        rows = {d: r for d, r in self.returns(self.first_mark).items() if d < self.first_mark}
        rows[self.first_mark] = self.seam_return()
        return rows


def standard_fixture(*, extra_deposits: tuple[tuple[str, int, int, int], ...] = ()) -> Fixture:
    """Two deposits (D0 10000, D3 100000), P&L every day D0 .. LABEL alternating +50 / -30, funding on
    three days, one of them ``S``."""
    pnl = {d: (50 if i % 2 == 0 else -30) for i, d in enumerate(_days(D0, LABEL))}
    return Fixture(
        pnl=pnl,
        funding={_day(6): 4, S: -6, _day(17): 2},
        deposits=((D0, 12, 0, OPENING_DEPOSIT), (D3, 12, 0, SECOND_DEPOSIT), *extra_deposits),
    )


def quiet_s_fixture() -> Fixture:
    """``S``, ``S - 1`` and ``S - 2`` have no record, funding row or flow; records resume on ``S + 1``.
    The live chain stores the quiet days as 0.0 rows; the frozen chain must too."""
    base = standard_fixture()
    quiet = {_day(-2, S), _day(-1, S), S}
    return Fixture(
        pnl={d: v for d, v in base.pnl.items() if d not in quiet},
        funding={d: v for d, v in base.funding.items() if d not in quiet},
        deposits=base.deposits,
    )


# --------------------------------------------------------------------------------------
# The derive harnesses: REAL combine (recording spy), REAL flow converter, REAL marks apply
# --------------------------------------------------------------------------------------


@dataclass
class DeriveRun:
    result: Any
    capture: dict[str, Any]
    db: Any
    combine_calls: list[tuple[tuple[Any, ...], dict[str, Any]]] = field(default_factory=list)

    def rows(self) -> dict[str, float]:
        return self.db.rows(KEY) if isinstance(self.db, KeyDb) else self.db.rows(STRATEGY)


def seed_marks(
    db: Any, fx: Fixture, mark_days: list[str] | None = None, venue: str = "bybit"
) -> None:
    """Store a mark on each day: nav = level + 25, open profit 25, so the wallet is the level."""
    for day in mark_days if mark_days is not None else _days(fx.first_mark, fx.last_mark):
        seed_mark(
            db, day, float(fx.mark(day)), key=KEY, open_pnl=float(OPEN_PNL), venue=venue
        )


def seed_stored_marks(
    db: Any, fx: Fixture, mark_days: list[str] | None, marks: dict[str, tuple[float, float]] | None
) -> None:
    """The marks the in-memory table holds: ``marks`` as ``{day: (nav, open_pnl)}`` when given
    (a first mark the fixture's own arithmetic would not produce), else ``seed_marks``."""
    if marks is None:
        seed_marks(db, fx, mark_days)
        return
    for day, (nav, open_pnl) in marks.items():
        seed_mark(db, day, nav, key=KEY, open_pnl=open_pnl, venue="bybit")


def _patches(
    ctx: MagicMock, fx: Fixture, *, live: tuple[float | None, bool], now: datetime,
    spy: Any, preflight: str, marked_equity: str | None = None,
) -> list[Any]:
    equity, balance_error = live
    refused = (
        # The label-day mark read: a token refuses it (the state id-17-BYBIT-1 is in). Without it
        # every arm seeds a mark through the label day and the derive makes no venue mark read.
        [patch(
            "services.equity_reconstruction.read_marked_equity_usd",
            new=AsyncMock(return_value=marked_equity),
        )]
        if marked_equity is not None else []
    )
    return [
        *refused,
        patch(preflight, new=AsyncMock(return_value=ctx)),
        patch("services.job_worker.fetch_all_trades", new=AsyncMock(return_value=fx.realized_records())),
        patch("services.job_worker.get_and_clear_last_okx_transfer_read", new=lambda: ()),
        patch("services.job_worker.aclose_exchange", new=AsyncMock()),
        patch(
            "services.exchange.fetch_account_equity_and_upnl_usd",
            new=AsyncMock(return_value=(equity, balance_error, 0.0, False)),
        ),
        patch("services.funding_fetch.fetch_funding_okx", new=AsyncMock(return_value=[])),
        patch("services.funding_fetch.fetch_funding_binance", new=AsyncMock(return_value=[])),
        patch("services.funding_fetch.fetch_funding_bybit", new=AsyncMock(return_value=fx.funding_rows())),
        patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=AsyncMock(return_value=[])),
        # The REAL converter (not patched) turns these raw rows into flows and fills the instants.
        patch(
            "services.job_worker.fetch_bybit_unified_flows",
            new=AsyncMock(return_value=fx.transfer_rows()),
        ),
        patch("services.job_worker._resolve_ccxt_flow_price_index", new=AsyncMock(return_value={})),
        patch("services.broker_dailies.combine_realized_and_funding", new=spy),
        patch("services.job_worker.db_execute", new=AsyncMock(side_effect=lambda fn: fn())),
        patch("services.job_worker._utc_now", new=MagicMock(return_value=now)),
        # Pins the retention terminus AND the full-history verdict off the wall clock.
        patch("services.nav_twr.flow_coverage_terminus_day", new=MagicMock(return_value=None)),
    ]


def _recording_spy(calls: list[tuple[tuple[Any, ...], dict[str, Any]]]) -> Any:
    import services.broker_dailies as _bd

    real = _bd.combine_realized_and_funding

    def _spy(*args: Any, **kwargs: Any) -> Any:
        calls.append((args, dict(kwargs)))
        return real(*args, **kwargs)

    return _spy


async def _derive_bybit_key(
    fx: Fixture, *, live_wallet: float | None, live_read_failed: bool = False,
    mark_days: list[str] | None = None, now_day: str | None = None,
    marks: dict[str, tuple[float, float]] | None = None, marked_equity: str | None = None,
    extra_patches: list[Any] | None = None,
) -> DeriveRun:
    """The real KEY-mode derive of one Bybit key. ``live_wallet`` is what the derive's own wallet
    read returns (``None`` with ``live_read_failed`` is a failed read); ``mark_days`` are the days a
    mark is stored for (default: every day from ``S`` through the label day); ``marks`` states the
    stored marks outright as ``{day: (nav, open_pnl)}``; ``marked_equity`` is the refusal token the
    label-day mark read returns (default: that read is never made, because the day's mark is stored)."""
    db = KeyDb()
    seed_stored_marks(db, fx, mark_days, marks)
    ctx, capture = _build_ctx(
        key_row={"id": KEY, "exchange": "bybit", "user_id": USER}, strategy_row=None
    )
    route_key_csv(route_marks(ctx, db), db)
    calls: list[tuple[tuple[Any, ...], dict[str, Any]]] = []
    patches = _patches(
        ctx, fx, live=(live_wallet, live_read_failed),
        now=at_0010(now_day or _day(1, fx.last_mark)), spy=_recording_spy(calls),
        preflight="services.job_worker._allocator_key_preflight", marked_equity=marked_equity,
    ) + list(extra_patches or [])
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        result = await run_derive_broker_dailies_job(
            {"id": "j", "kind": "derive_broker_dailies", "api_key_id": KEY}
        )
    return DeriveRun(result, capture, db, calls)


async def _derive_bybit_strategy(
    fx: Fixture, *, live_wallet: float | None, live_read_failed: bool = False,
    mark_days: list[str] | None = None, now_day: str | None = None,
    marks: dict[str, tuple[float, float]] | None = None, marked_equity: str | None = None,
    extra_patches: list[Any] | None = None,
) -> DeriveRun:
    """The real STRATEGY-mode derive of the same Bybit key: the same records, flows and marks, read
    through ``_exchange_preflight``, persisted to the strategy's csv rows."""
    db = StrategyDb()
    seed_stored_marks(db, fx, mark_days, marks)
    ctx, capture = _build_ctx(
        key_row={"id": KEY, "exchange": "bybit", "user_id": USER},
        strategy_row={"id": STRATEGY, "user_id": USER},
    )
    route_csv(route_marks(ctx, db), db)
    calls: list[tuple[tuple[Any, ...], dict[str, Any]]] = []
    patches = _patches(
        ctx, fx, live=(live_wallet, live_read_failed),
        now=at_0010(now_day or _day(1, fx.last_mark)), spy=_recording_spy(calls),
        preflight="services.job_worker._exchange_preflight", marked_equity=marked_equity,
    ) + list(extra_patches or [])
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        result = await run_derive_broker_dailies_job(
            {"id": "j", "kind": "derive_broker_dailies", "strategy_id": STRATEGY}
        )
    return DeriveRun(result, capture, db, calls)


def consistent_wallet(fx: Fixture) -> float:
    """What a live wallet reads when nothing has moved since the last mark: the true level."""
    return float(fx.levels(fx.last_mark)[fx.last_mark])


# --------------------------------------------------------------------------------------
# The tracer: a converted wallet no longer degrades the key's verdict
# --------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_out_of_window_flow_is_gone_when_the_live_wallet_converts_after_the_first_mark() -> None:
    """The PROD defect, synthetic. The account was funded on D0 (10 000) and D3 (100 000) and its
    first stored mark is S, two weeks later. Between the first mark and now the account moved
    105 000 into a coin the stable-only anchor does not count, so the live wallet reads 105 000 below
    the true level. The unfixed derive rolled the realized era back from that live wallet: the first
    levels went negative, ``negative_nav_guard`` NaN'd D0 .. D3 and the first stored return day slid
    to D4, four days after the opening deposit. ``replay_key_equity`` then counts the D0 deposit as an
    out-of-window flow. Frozen at the first mark, the era is rolled from the mark's own wallet, the
    first stored day is D0 + 1 and the D0 deposit is the opening eve (Phase 254, unchanged)."""
    fx = standard_fixture()
    run = await _derive_bybit_key(fx, live_wallet=consistent_wallet(fx) - CONVERSION)
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    rows = run.rows()

    payload = await compose_curve(run.db, run.capture, key=KEY, venue="bybit")
    # The reason is asserted FIRST, so a RED line names it.
    assert "out_of_window_flow" not in payload["degrade_reasons"], payload["degrade_reasons"]
    assert_trustworthy(payload)

    assert min(rows) <= _day(1, D0), f"the first stored return day is {min(rows)}, D0 is {D0}"

    ki = _key_inputs_payload(run.capture, KEY)
    returns = pd.Series(rows, name=KEY).sort_index()
    ke = replay_key_equity(
        returns,
        [ExternalFlow(f["utc_day_iso"], f["usd_signed"]) for f in ki["flows"]],
        ki["anchor_usd"],
        realized_terminal=(ki["realized_terminal_day"], ki["realized_terminal_usd"]),
    )
    assert DegradeReason.OUT_OF_WINDOW_FLOW not in ke.degrade_reasons
    assert ke.flags.get("opening_deposit_exempted") == 1


# --------------------------------------------------------------------------------------
# Invariance: the rows on or before S never read the live wallet, in either mode
# --------------------------------------------------------------------------------------

MODES = ["key-mode", "strategy-mode"]


async def _derive_in_mode(mode: str, fx: Fixture, **kw: Any) -> DeriveRun:
    return await (_derive_bybit_key if mode == "key-mode" else _derive_bybit_strategy)(fx, **kw)


def _rows_on_or_before_s(rows: dict[str, float], first_mark: str = S) -> dict[str, float]:
    return {d: v for d, v in rows.items() if d <= first_mark}


#: (live wallet as a function of the true terminal level, the live read failed, the fixture).
#: ``conversion`` is the PROD shape; the 0.7x / 1.3x arms are what the unfixed derive also moved;
#: ``live-read-failed`` is a read that returned nothing; ``quiet-S`` has three quiet days up to S.
LIVE_WALLET_ARMS = [
    pytest.param(lambda level: level - CONVERSION, False, standard_fixture, id="conversion"),
    pytest.param(lambda level: level * 0.7, False, standard_fixture, id="wallet-0.7x"),
    pytest.param(lambda level: level * 1.3, False, standard_fixture, id="wallet-1.3x"),
    pytest.param(lambda level: None, True, standard_fixture, id="live-read-failed"),
    pytest.param(lambda level: level, False, standard_fixture, id="consistent"),
    pytest.param(lambda level: level, False, quiet_s_fixture, id="quiet-S"),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("arm_live, failed, make_fixture", LIVE_WALLET_ARMS)
@pytest.mark.parametrize("mode", MODES)
async def test_pre_mark_rows_ignore_the_live_wallet(
    mode: str, arm_live: Any, failed: bool, make_fixture: Any
) -> None:
    """The csv rows dated on or before S, the seam row S included, equal the exact forward oracle
    whatever the live wallet reads. They are built here from the fixture's own deposits and P&L:
    ``r_d = P_d / L(d-1)`` for D0 + 1 .. S - 1, and the seam row
    ``(M_S - L(S-1) - F_S) / L(S-1)`` with ``M_S = L(S) + 25`` (the stored NAV is the level plus the
    constant open profit). The seam row discriminates the wallet ``nav - open_pnl`` from ``nav``: a
    helper anchored on ``nav`` shifts every pre-mark level by 25 and moves every row.

    The set of row days before S is part of the claim: D0 has no row (the D-13 inception day, prior
    capital zero) and every day from D0 + 1 to S - 1 has one, the quiet days of ``quiet-S`` as 0.0 rows
    (the live chain stores them today; without the appended zero record on S they would vanish)."""
    fx = make_fixture()
    live = arm_live(consistent_wallet(fx))
    run = await _derive_in_mode(mode, fx, live_wallet=live, live_read_failed=failed)
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    pre = _rows_on_or_before_s(run.rows())

    expected = fx.pre_mark_rows()
    assert sorted(pre) == _days(_day(1, D0), S), "the row days before the first mark moved"
    for day, value in expected.items():
        assert pre[day] == pytest.approx(float(value), rel=1e-12, abs=1e-15), day

    # Plan 300-03 PROOF-01 N15: the frozen call states no read failure and no open-profit wedge,
    # whatever the live read said (the anchor is the stored mark's own wallet, which excludes open
    # profit). A live ``balance_error`` handed to the combine flips only its returned meta, which no
    # stored row shows, so no row assertion above can see it: the call's own arguments are the gate.
    assert len(run.combine_calls) == 1, "the derive makes one ccxt combine call"
    _args, call_kwargs = run.combine_calls[0]
    assert call_kwargs["balance_error"] is False
    assert call_kwargs["open_unrealized_usd"] == 0.0

    # Literals, typed beside their arithmetic: the first row is the day after the 10 000 deposit,
    # P = -30 on a level of 10 000 + 50, and the seam row is (P_S + open profit) / L(S-1) with
    # P_S = -30 (the odd day) - 6 (the funding row on S) and L(S-1) = 110 000 + 190 + 4 = 110 194.
    # (The quiet-S fixture has no P&L and no funding on S, S - 1 and S - 2, so only the day set and
    # the oracle above bind it.)
    if make_fixture is standard_fixture:
        assert pre[_day(1, D0)] == pytest.approx(-30.0 / 10_050.0, rel=1e-12)
        assert pre[S] == pytest.approx((-36.0 + 25.0) / 110_194.0, rel=1e-12)
    else:
        assert all(pre[d] == 0.0 for d in (_day(-2, S), _day(-1, S)))


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", MODES)
async def test_pre_mark_rows_are_byte_equal_across_live_wallets(mode: str) -> None:
    """The frozen inputs never read the live wallet, so four runs of ONE fixture under four live
    wallets store the SAME rows on or before S, exactly (``==``, no tolerance). An approx would let a
    live-wallet dependence of 1e-9 pass; the unfixed derive moved these rows by whole percents."""
    fx = standard_fixture()
    level = consistent_wallet(fx)
    seen: list[dict[str, float]] = []
    for live in (level - CONVERSION, level * 0.7, level * 1.3, level):
        run = await _derive_in_mode(mode, fx, live_wallet=live)
        assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
        seen.append(_rows_on_or_before_s(run.rows()))
    assert seen[0], "no pre-mark rows were stored"
    for other in seen[1:]:
        assert other == seen[0]


# --------------------------------------------------------------------------------------
# Rule 10 on S and S + 1: a flow is placed against the first mark's read, as the apply places it
# --------------------------------------------------------------------------------------

PLACEMENT_ARMS = [
    # A 300 deposit dated S at noon: counted on S, part of the first mark's wallet.
    pytest.param(((S, 12, 0, 300),), id="flow-on-S"),
    # Dated S + 1 and made at 00:05Z, five minutes BEFORE the first mark's 00:10Z read: it is inside
    # the mark's wallet, so rule 10 counts it on S.
    pytest.param(((_day(1, S), 0, 5, 300),), id="flow-on-S+1-before-read"),
    # Dated S + 1 and made at 00:15Z, after the read: not in the wallet, stays on S + 1.
    pytest.param(((_day(1, S), 0, 15, 300),), id="flow-on-S+1-after-read"),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("deposits", PLACEMENT_ARMS)
async def test_flow_on_or_after_the_first_mark_is_placed_as_the_apply_places_it(
    deposits: tuple[tuple[str, int, int, int], ...],
) -> None:
    """D-23 through the frozen era, key mode, the real converter and the real apply. The oracle is
    the fixture's own arithmetic: the mark's wallet is the true level with each flow counted where
    rule 10 puts it (``Fixture.placed_flows``), so the chain's S - 1 level must equal the
    ``apply_marks`` rule-3 base ``L(S-1) = (w_S - F_S) / (1 + r_S)`` exactly. If the frozen chain
    left the S + 1 pre-read flow out (it is dated after S) the S - 1 level would be 300 too high and
    every pre-mark row would move; if it moved the post-read flow in, it would be 300 too low.
    The pair of arms on S + 1 is the pair in ``test_a_ccxt_deposit_is_placed_by_its_instant_against_
    the_read``. The persisted rows are then composed back: every stored mark must be reproduced and
    the pre-mark levels must be the oracle's."""
    fx = standard_fixture(extra_deposits=deposits)
    run = await _derive_bybit_key(fx, live_wallet=consistent_wallet(fx) - CONVERSION)
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message

    pre = _rows_on_or_before_s(run.rows())
    expected = fx.pre_mark_rows()
    assert sorted(pre) == _days(_day(1, D0), S)
    for day, value in expected.items():
        assert pre[day] == pytest.approx(float(value), rel=1e-12, abs=1e-15), day
    # L(S-1) is 110 194 in every arm (the 300 is counted on S or on S + 1, never before S), so the
    # seam row is (P_S + 25) / 110 194 in every arm.
    assert pre[S] == pytest.approx((-36.0 + 25.0) / 110_194.0, rel=1e-12)

    payload = await compose_curve(run.db, run.capture, key=KEY, venue="bybit")
    assert "out_of_window_flow" not in payload["degrade_reasons"], payload["degrade_reasons"]
    assert_trustworthy(payload)
    curve = levels(payload)
    for day in _days(S, LABEL):
        assert curve[day] == pytest.approx(float(fx.mark(day)), rel=1e-9), f"mark {day}"
    for day, level in fx.levels(_day(-1, S)).items():
        assert curve[day] == pytest.approx(float(level), rel=1e-9), f"level {day}"


# --------------------------------------------------------------------------------------
# HR-01: an era with no record and no funding row on or before S, and a flow counted on S
# --------------------------------------------------------------------------------------

FLOWS_ONLY_ARMS = [
    pytest.param((S, 12, 0, 500), id="flow-dated-S"),
    pytest.param((_day(1, S), 0, 5, 500), id="flow-on-S+1-before-read"),
]


def flows_only_fixture(second_deposit: tuple[str, int, int, int]) -> Fixture:
    """An account funded on D0 that tops up on the first mark day (or just before its read) and
    trades only after it: no record and no funding row on or before ``S``, records from ``S + 1``."""
    return Fixture(
        pnl={d: (50 if i % 2 == 0 else -30) for i, d in enumerate(_days(_day(1, S), LABEL))},
        funding={},
        deposits=((D0, 12, 0, OPENING_DEPOSIT), second_deposit),
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("deposit", FLOWS_ONLY_ARMS)
@pytest.mark.parametrize("mode", MODES)
async def test_a_flows_only_era_with_a_flow_counted_on_s_still_freezes(
    mode: str, deposit: tuple[str, int, int, int]
) -> None:
    """HR-01. A flow counted on ``S`` used to suppress the quiet-S zero record, so the frozen combine
    got no record and no funding row, returned an EMPTY series (it returns early on no records, before
    it unions the flows) and the csv writer raised ``AttributeError`` on the string index, where the
    live call stores the pre-mark rows. The derive must finish DONE, store the rows the oracle states
    (and the live call's own rows, the control: the helper made to fall back), and key mode's compose
    must show no ``out_of_window_flow``."""
    fx = flows_only_fixture(deposit)
    live = consistent_wallet(fx)
    run = await _derive_in_mode(mode, fx, live_wallet=live)
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    control = await _derive_in_mode(
        mode, fx, live_wallet=live,
        extra_patches=[patch(
            "services.job_worker._realized_era_frozen_at_first_mark",
            new=lambda *a, **k: "no_realized_era_before_first_mark",
        )],
    )
    assert control.result.outcome == DispatchOutcome.DONE, control.result.error_message

    pre = _rows_on_or_before_s(run.rows())
    assert sorted(pre) == _days(_day(1, D0), S), "the row days before the first mark moved"
    for day, value in fx.pre_mark_rows().items():
        assert pre[day] == pytest.approx(float(value), rel=1e-12, abs=1e-15), day
    live_rows = _rows_on_or_before_s(control.rows())
    assert sorted(pre) == sorted(live_rows)
    for day, value in live_rows.items():
        assert pre[day] == pytest.approx(value, rel=1e-12, abs=1e-15), day

    if mode == "key-mode":
        payload = await compose_curve(run.db, run.capture, key=KEY, venue="bybit")
        assert "out_of_window_flow" not in payload["degrade_reasons"], payload["degrade_reasons"]
        assert_trustworthy(payload)


# --------------------------------------------------------------------------------------
# The helper's own contract (plan 04): the cut, the placement, the quiet day, the wallet, no mutation
# --------------------------------------------------------------------------------------
#
# The helper is reached through the ``services.job_worker`` module attribute inside the test bodies,
# never by a module-level ``from ... import``: the base-sha reading runs this module against a
# ``job_worker.py`` that has no such name, and the module must still import there.

JOB_WORKER_LOGGER = "quantalyze.analytics.job_worker"
FREEZE_LINE_PREFIX = "derive_broker_dailies: bybit realized era"
FROZEN_WALLET = 110_200.0  # the first mark's own wallet in the helper arms (nav 110 225, open 25)


def _h_mark(*, nav: float = FROZEN_WALLET + OPEN_PNL, open_pnl: float = float(OPEN_PNL)) -> AppliedMark:
    """The first stored mark: day ``S``, read at 00:10Z on ``S + 1`` (the stored-mark convention)."""
    read_at = datetime.fromisoformat(f"{_day(1, S)}T00:10:00+00:00")
    return AppliedMark(S, nav, open_pnl, read_at)


def _h_rec(day: str, value: float = 10.0) -> dict[str, Any]:
    return {
        "exchange": "", "symbol": "BTCUSDT", "side": "buy", "price": value, "quantity": 1,
        "fee": 0, "fee_currency": "USDT", "timestamp": f"{day}T00:00:00+00:00",
        "order_type": "daily_pnl",
    }


def _h_fund(day: str, amount: float = 1.0) -> dict[str, Any]:
    return {
        "strategy_id": "", "exchange": "bybit", "symbol": "BTCUSDT", "amount": amount,
        "timestamp": datetime.fromisoformat(f"{day}T08:00:00+00:00"),
    }


def _h_instant(day: str, hour: int, minute: int, amount: float) -> FlowInstant:
    return FlowInstant(_ms(day, hour, minute), day, amount)


def _era_call(
    *, first_mark: AppliedMark | None = None, realized: Any = (), funding: Any = (),
    flows: Any = (), instants: Any = (),
) -> Any:
    """The helper under test, exactly as the derive calls it. The sequences are passed as given
    (never copied), so an in-place edit of the caller's own list is visible to the caller."""
    import services.job_worker as jw

    return jw._realized_era_frozen_at_first_mark(
        first_mark or _h_mark(), realized=realized, funding=funding, external_flows=flows,
        flow_instants=instants, dust_floor=DUST_NAV_FLOOR,
    )


def _frozen(**kw: Any) -> Any:
    era = _era_call(**kw)
    assert not isinstance(era, str), f"the helper fell back with {era!r}"
    return era


def _rec_days(rows: Any) -> list[str | None]:
    return sorted(_funding_iso_day(r.get("timestamp")) or "" for r in rows)


def _arm_record_on_s_kept() -> None:
    era = _frozen(realized=[_h_rec(_day(-1, S), 5.0), _h_rec(S, 7.0), _h_rec(_day(1, S), 9.0)])
    assert _rec_days(era.realized) == [_day(-1, S), S]
    # A cut at ``< S`` would still hold a record on S (the quiet-S zero record), so the kept
    # record's own amount is what says the day was kept and not rebuilt.
    on_s = [r for r in era.realized if _funding_iso_day(r["timestamp"]) == S]
    assert [r["price"] for r in on_s] == [7.0]


def _arm_funding_on_s_kept() -> None:
    era = _frozen(
        realized=[_h_rec(_day(-1, S))],
        funding=[_h_fund(_day(-1, S), 1.0), _h_fund(S, 3.0), _h_fund(_day(1, S), 4.0)],
    )
    assert [(_funding_iso_day(f["timestamp"]), f["amount"]) for f in era.funding] == [
        (_day(-1, S), 1.0), (S, 3.0)
    ]


def _arm_flow_on_s_kept() -> None:
    era = _frozen(
        realized=[_h_rec(S)],
        flows=[
            ExternalFlow(_day(-1, S), 100.0), ExternalFlow(S, 200.0), ExternalFlow(_day(1, S), 300.0)
        ],
    )
    assert [(f.utc_day_iso, f.usd_signed) for f in era.external_flows] == [
        (_day(-1, S), 100.0), (S, 200.0)
    ]


def _arm_after_s_cut() -> None:
    era = _frozen(
        realized=[_h_rec(S), _h_rec(_day(1, S)), _h_rec(_day(2, S))],
        funding=[_h_fund(S), _h_fund(_day(1, S)), _h_fund(_day(2, S))],
        flows=[ExternalFlow(S, 10.0), ExternalFlow(_day(1, S), 20.0), ExternalFlow(_day(2, S), 30.0)],
    )
    assert _rec_days(era.realized) == [S]
    assert _rec_days(era.funding) == [S]
    assert [f.utc_day_iso for f in era.external_flows] == [S]


def _arm_flow_before_read_moved_in() -> None:
    """A 300 deposit dated ``S + 1`` and made at 00:05Z, five minutes before the first mark's 00:10Z
    read, is inside the mark's wallet: exactly one flow dated ``S`` carries its amount, and nothing
    dated ``S + 1`` survives. A deposit made at 00:15Z, after the read, is not moved."""
    era = _frozen(
        realized=[_h_rec(_day(-1, S))],
        flows=[
            ExternalFlow(_day(-1, S), 100.0), ExternalFlow(_day(1, S), 350.0),
        ],
        instants=[_h_instant(_day(1, S), 0, 5, 300.0), _h_instant(_day(1, S), 0, 15, 50.0)],
    )
    assert [(f.utc_day_iso, f.usd_signed) for f in era.external_flows] == [
        (_day(-1, S), 100.0), (S, 300.0)
    ]


def _arm_quiet_s_gets_a_zero_record() -> None:
    era = _frozen(realized=[_h_rec(_day(-2, S), 5.0), _h_rec(_day(1, S), 6.0)])
    assert _rec_days(era.realized) == [_day(-2, S), S]
    zero = [r for r in era.realized if _funding_iso_day(r["timestamp"]) == S]
    assert len(zero) == 1
    assert zero[0]["order_type"] == "daily_pnl"
    assert float(zero[0]["price"]) == 0.0
    assert zero[0]["timestamp"] == f"{S}T00:00:00+00:00"


def _arm_nothing_after_s_no_zero_record() -> None:
    era = _frozen(realized=[_h_rec(_day(-2, S), 5.0)])
    assert _rec_days(era.realized) == [_day(-2, S)]


def _arm_inputs_unmutated() -> None:
    """Every build path runs and the caller's four inputs equal deep copies taken before the call.
    First a cut with a moved-in flow (a moved-in flow dates ``S``, so no zero record is appended
    there), then a quiet ``S`` whose zero record is appended; the era never shares a list with the
    caller (an in-place filter or an ``extend`` on an alias would change a caller's list)."""
    realized = [_h_rec(_day(-2, S), 5.0), _h_rec(_day(1, S), 6.0)]
    funding = [_h_fund(_day(-1, S)), _h_fund(_day(1, S))]
    flows = [ExternalFlow(_day(-1, S), 100.0), ExternalFlow(_day(1, S), 300.0)]
    instants = [_h_instant(_day(1, S), 0, 5, 300.0)]
    before = copy.deepcopy((realized, funding, flows, instants))
    era = _frozen(realized=realized, funding=funding, flows=flows, instants=instants)
    assert (realized, funding, flows, instants) == before
    assert len(realized) == 2 and len(era.realized) == 1  # the record dated S + 1 is cut from the NEW list
    assert era.realized is not realized and era.funding is not funding
    assert era.external_flows is not flows

    quiet_realized = [_h_rec(_day(-2, S), 5.0), _h_rec(_day(1, S), 6.0)]
    quiet_before = copy.deepcopy(quiet_realized)
    quiet = _frozen(realized=quiet_realized)
    assert quiet_realized == quiet_before and len(quiet_realized) == 2
    assert len(quiet.realized) == 2  # S - 2 plus the zero record on S, added to the NEW list
    assert quiet.realized is not quiet_realized


def _arm_account_balance_is_the_wallet() -> None:
    era = _frozen(realized=[_h_rec(S)])
    # nav 110 225 less the 25 open profit: the wallet the first mark's own base is rolled from.
    assert era.account_balance == 110_200.0
    assert era.account_balance != 110_225.0
    assert era.first_mark_day == S


def _arm_flows_only_flow_on_s_gets_a_zero_record() -> None:
    """HR-01, the helper's half. No record and no funding row on or before ``S``, an opening deposit
    before ``S``, a flow counted on ``S`` (dated ``S``, or dated ``S + 1`` and moved in by rule 10),
    records after ``S``. The flow dates ``S``, but the combine returns an empty series for no
    records, so the era still gets ONE zero record dated ``S``."""
    for flows, instants in (
        ([ExternalFlow(_day(-1, S), 100.0), ExternalFlow(S, 200.0)], []),
        (
            [ExternalFlow(_day(-1, S), 100.0), ExternalFlow(_day(1, S), 300.0)],
            [_h_instant(_day(1, S), 0, 5, 300.0)],
        ),
    ):
        era = _frozen(realized=[_h_rec(_day(1, S))], flows=flows, instants=instants)
        assert _rec_days(era.realized) == [S]
        assert float(era.realized[0]["price"]) == 0.0
        assert era.funding == []
        assert [f.utc_day_iso for f in era.external_flows if f.utc_day_iso == S] == [S]


HELPER_ARMS = [
    pytest.param(_arm_record_on_s_kept, id="record-on-S-kept"),
    pytest.param(_arm_funding_on_s_kept, id="funding-on-S-kept"),
    pytest.param(_arm_flow_on_s_kept, id="flow-on-S-kept"),
    pytest.param(_arm_after_s_cut, id="after-S-cut"),
    pytest.param(_arm_flow_before_read_moved_in, id="flow-on-S+1-before-read-moved-in"),
    pytest.param(_arm_quiet_s_gets_a_zero_record, id="quiet-S-gets-a-zero-record"),
    pytest.param(_arm_nothing_after_s_no_zero_record, id="nothing-after-S-no-zero-record"),
    pytest.param(_arm_inputs_unmutated, id="inputs-unmutated"),
    pytest.param(_arm_account_balance_is_the_wallet, id="account-balance-is-the-wallet"),
    pytest.param(
        _arm_flows_only_flow_on_s_gets_a_zero_record, id="flows-only-flow-on-S-gets-a-zero-record"
    ),
]


@pytest.mark.parametrize("arm", HELPER_ARMS)
def test_the_helper_cuts_at_the_first_mark_inclusive(arm: Any) -> None:
    """The pure helper, arm by arm, on fixed ISO dates and no clock. The derive gates prove the
    helper is WIRED and that the rows come out right; each arm here can fail on its own edit of the
    helper (the PROOF-01 rows N2, N10, N11 and N14 each name the arm that goes RED first)."""
    arm()


# -- fallbacks: the closed token, and the live call that keeps running ----------------------


def _fallback_wallet_dust() -> Any:
    return _era_call(
        first_mark=_h_mark(nav=DUST_NAV_FLOOR + OPEN_PNL), realized=[_h_rec(S)]
    )


def _fallback_wallet_nonfinite() -> Any:
    return _era_call(first_mark=_h_mark(nav=float("nan")), realized=[_h_rec(S)])


def _fallback_wallet_negative() -> Any:
    return _era_call(first_mark=_h_mark(nav=-5_000.0), realized=[_h_rec(S)])


def _fallback_no_realized_era() -> Any:
    """The first mark predates every record, funding row and flow (the instant is dated after
    ``S + 1`` too, so nothing is moved in)."""
    return _era_call(
        realized=[_h_rec(_day(1, S))], funding=[_h_fund(_day(2, S))],
        flows=[ExternalFlow(_day(1, S), 100.0)],
    )


FALLBACK_ARMS = [
    pytest.param(_fallback_wallet_dust, "first_mark_wallet_unusable", id="wallet-dust"),
    pytest.param(_fallback_wallet_nonfinite, "first_mark_wallet_unusable", id="wallet-nonfinite"),
    pytest.param(_fallback_wallet_negative, "first_mark_wallet_unusable", id="wallet-negative"),
    pytest.param(_fallback_no_realized_era, "no_realized_era_before_first_mark", id="no-realized-era"),
]

#: The derive-level state of the two fallbacks that can be reached through stored marks. The
#: dust arm stores a first mark whose wallet is exactly the floor; the no-era arm stores a first
#: mark on the day before the account's first record.
_NORMAL_MARKS = {
    d: (float(standard_fixture().mark(d)), float(OPEN_PNL)) for d in _days(_day(1, S), LABEL)
}
DERIVE_FALLBACKS: dict[str, dict[str, tuple[float, float]]] = {
    "wallet-dust": {S: (DUST_NAV_FLOOR + OPEN_PNL, float(OPEN_PNL)), **_NORMAL_MARKS},
    "no-realized-era": {_day(-1, D0): (50_025.0, float(OPEN_PNL)), **_NORMAL_MARKS},
}


@pytest.mark.asyncio
@pytest.mark.parametrize("call, token", FALLBACK_ARMS)
async def test_the_freeze_falls_back_to_the_live_call(
    call: Any, token: str, request: pytest.FixtureRequest, caplog: pytest.LogCaptureFixture
) -> None:
    """A first-mark wallet that is non-finite or at or below the dust floor, or a first mark with
    nothing dated on or before it, leaves the derive on today's live combine call. The helper
    returns the closed token; nothing is clamped or substituted. For the two states a stored mark
    can reach, the derive is run and the combine is seen to get the LIVE inputs (the whole record
    list, the live wallet, the live ``balance_error``) with a WARNING that carries the token and the
    ISO first-mark day, read from the formatted message (it is a %-argument, never ``record.msg``)."""
    assert call() == token

    arm = request.node.callspec.id
    if arm not in DERIVE_FALLBACKS:
        return
    caplog.set_level(logging.INFO, logger="quantalyze.analytics.job_worker")
    fx = standard_fixture()
    marks = DERIVE_FALLBACKS[arm]
    live = consistent_wallet(fx) - CONVERSION
    run = await _derive_bybit_key(fx, live_wallet=live, marks=marks)

    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert len(run.combine_calls) == 1, "the derive makes one ccxt combine call"
    args, kwargs = run.combine_calls[0]
    assert args[0] == fx.realized_records(), "the full record list, rows after S included"
    assert args[1] == fx.funding_rows()
    assert kwargs["account_balance"] == pytest.approx(live, rel=1e-12)
    assert kwargs["balance_error"] is False
    assert sorted((f.utc_day_iso, f.usd_signed) for f in kwargs["external_flows"]) == sorted(
        (day, float(amount)) for day, _h, _m, amount in fx.deposits
    )

    first_day = min(marks)
    warnings = [
        r for r in caplog.records
        if r.name == JOB_WORKER_LOGGER and r.levelno == logging.WARNING
        and r.getMessage().startswith(FREEZE_LINE_PREFIX)
    ]
    assert len(warnings) == 1, [r.getMessage() for r in caplog.records]
    assert warnings[0].args == (token, first_day)
    assert token in warnings[0].getMessage() and first_day in warnings[0].getMessage()


# -- the freeze line is counts and an ISO day; the completion line keeps the full crawl counts --


@pytest.mark.asyncio
async def test_the_freeze_log_line_carries_counts_and_an_iso_day_only(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """T-300-01 and T-300-04. The freeze lines (the INFO of a frozen derive and the WARNING of a
    fallback one) carry ints, the ISO first-mark day and, on the fallback, the closed token: no
    float (a wallet or an amount would be one) and no key id. And after a freeze the key-mode
    completion line (``derive_broker_dailies: upserted``, a line that carries the key id by design)
    still reports the FULL realized-record and funding-row counts, rows dated after ``S`` included:
    the Bybit path reads ``realized`` and ``funding`` after the combine only there, so a rebind of
    either to the era's cut lists shows up in that line and nowhere else."""
    caplog.set_level(logging.INFO, logger="quantalyze.analytics.job_worker")
    fx = standard_fixture()
    assert any(d > S for d in fx.funding) and any(d > S for d in fx.pnl)
    live = consistent_wallet(fx) - CONVERSION

    await _derive_bybit_key(fx, live_wallet=live)
    frozen_records = list(caplog.records)
    caplog.clear()
    await _derive_bybit_key(fx, live_wallet=live, marks=DERIVE_FALLBACKS["wallet-dust"])
    fallback_records = list(caplog.records)
    caplog.clear()

    def freeze_lines(records: list[logging.LogRecord], level: int) -> list[logging.LogRecord]:
        return [
            r for r in records
            if r.name == JOB_WORKER_LOGGER and r.levelno == level
            and r.getMessage().startswith(FREEZE_LINE_PREFIX)
        ]

    frozen_lines = freeze_lines(frozen_records, logging.INFO)
    fallback_lines = freeze_lines(fallback_records, logging.WARNING)
    # Non-empty first, so a format drift (an f-string line has empty args, a renamed prefix matches
    # nothing, an uncaptured INFO level is missing) is RED here instead of passing a loop over nothing.
    assert frozen_lines, "no INFO freeze line was captured from the frozen derive"
    assert fallback_lines, "no WARNING freeze line was captured from the fallback derive"
    for rec in [*frozen_lines, *fallback_lines]:
        assert isinstance(rec.args, tuple) and rec.args, (
            f"a freeze line must pass its values as %-arguments: {rec.getMessage()!r}"
        )

    tokens = {"first_mark_wallet_unusable", "no_realized_era_before_first_mark"}
    for rec in [*frozen_lines, *fallback_lines]:
        assert KEY not in rec.getMessage() and USER not in rec.getMessage()
        # The production log scrubber (``configure_logging``, which both the API and the worker
        # call) must leave the line as written: a key it knows (``token=``) would turn the closed
        # token into ``token: [REDACTED]`` and drop the record's %-arguments, so the very fallback
        # the line names would be unreadable in production. Asserted on the pure scrub function, so
        # the result does not depend on which xdist worker already installed the log-record factory.
        assert scrub_freeform_string(rec.getMessage()) == rec.getMessage(), rec.getMessage()
        for arg in rec.args:  # type: ignore[union-attr]
            if isinstance(arg, str):
                is_day = len(arg) == 10 and date.fromisoformat(arg).isoformat() == arg
                assert is_day or arg in tokens, f"a freeze line carries {arg!r}"
            else:
                assert type(arg) is int, f"a freeze line carries {type(arg).__name__} {arg!r}"
    assert all(len(r.args) == 2 for r in fallback_lines)  # type: ignore[arg-type]

    completion = [
        r for r in frozen_records
        if r.name == JOB_WORKER_LOGGER and r.getMessage().startswith("derive_broker_dailies: upserted")
    ]
    assert completion, "the frozen derive wrote no key-mode completion line"
    seen = re.search(r"realized=(\d+) funding=(\d+)", completion[0].getMessage())
    assert seen, completion[0].getMessage()
    full = (len(fx.realized_records()), len(fx.funding_rows()))
    assert (int(seen.group(1)), int(seen.group(2))) == full, (
        f"completion line reads realized={seen.group(1)} funding={seen.group(2)}, "
        f"the fixture holds realized={full[0]} funding={full[1]}"
    )


# --------------------------------------------------------------------------------------
# id-17's real state: the label-day mark is refused and the last stored mark trails the label day
# --------------------------------------------------------------------------------------

#: Marks stored through 2026-03-19 only, so the derive's label day (2026-03-21) is two days after the
#: last one. The label-day read is refused as ``uta_wallet_mismatch`` (Phase 301's subject).
TRAILING_MARK_DAYS = _days(S, _day(2, S))
LAST_STORED_MARK_DAY = TRAILING_MARK_DAYS[-1]
LIVE_DUST_WALLET = 50.0  # below DUST_NAV_FLOOR: id-17's direction, coins converted out of the anchor

TRAILING_ARMS = [
    # (live wallet as a function of the true level, live read failed, the refusal the mark carries)
    pytest.param(lambda level: level - CONVERSION, False, "uta_wallet_mismatch", id="trailing-live-sound"),
    # Bybit's read returns (None, True) on a failure; build_mark_read judges ``balance_error``
    # before the caller's token, so the stored refusal names it.
    pytest.param(lambda level: None, True, "balance_error", id="trailing-live-read-failed"),
    pytest.param(lambda level: LIVE_DUST_WALLET, False, "uta_wallet_mismatch", id="trailing-live-dust"),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("arm_live, failed, refusal", TRAILING_ARMS)
async def test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day(
    arm_live: Any, failed: bool, refusal: str, request: pytest.FixtureRequest
) -> None:
    """SC-2 in id-17-BYBIT-1's real state. Its label-day mark is refused (``uta_wallet_mismatch``) and
    its last stored mark is older than the derive's label day, so the ``key_inputs`` anchor is not
    taken from a mark of the label day: the anchor ladder judges the LIVE read. That ladder is the
    one place on the Bybit path that reads ``equity`` and ``balance_error`` after the combine, so a
    rebind of either by the freeze can be seen only here.

    The anchor is what today's code derives from the live read, arm by arm (it is not the live
    equity itself: a sound read writes the last stored mark, MARKSOURCE plan 03, so the live
    equity is never booked as a one-day step on that mark):

    * ``trailing-live-sound``: the last stored mark's ``nav_usd`` and ``marked_at``, no null reason.
      The key also composes with no ``out_of_window_flow``, the phase's goal in this state;
    * ``trailing-live-read-failed``: no anchor, ``balance_error``;
    * ``trailing-live-dust``: no anchor, ``dust``.

    The failed and dust arms read the same on the base sha's ``job_worker.py``: the freeze does not
    move them. Every expected value is typed from the ladder and the fixture, never read back."""
    arm = request.node.callspec.id
    fx = standard_fixture()
    live = arm_live(consistent_wallet(fx))
    run = await _derive_bybit_key(
        fx, live_wallet=live, live_read_failed=failed, mark_days=TRAILING_MARK_DAYS,
        marked_equity="uta_wallet_mismatch",
    )

    # The state is real, never vacuous.
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert (KEY, LABEL) not in run.db.marks, "the label-day mark was refused, so none is stored"
    assert (KEY, LAST_STORED_MARK_DAY) in run.db.marks
    ki = _key_inputs_payload(run.capture, KEY)
    assert ki["marks_trailing_since"] == _day(1, LAST_STORED_MARK_DAY) == "2026-03-20"
    assert ki["nav_mark_refusal"] == refusal

    if arm == "trailing-live-sound":
        payload = await compose_curve(run.db, run.capture, key=KEY, venue="bybit")
        # The reason first, so a RED line names it.
        assert "out_of_window_flow" not in payload["degrade_reasons"], payload["degrade_reasons"]
        # The last stored mark: the true level on 2026-03-19 plus the 25 open profit (fixture).
        assert ki["anchor_usd"] == pytest.approx(float(fx.mark(LAST_STORED_MARK_DAY)), abs=1e-9)
        assert ki["anchor_null_reason"] is None
        assert ki["anchor_asof"] == run.db.marks[(KEY, LAST_STORED_MARK_DAY)]["marked_at"]
    elif arm == "trailing-live-read-failed":
        assert ki["anchor_usd"] is None
        assert ki["anchor_null_reason"] == "balance_error"
    else:
        assert LIVE_DUST_WALLET <= DUST_NAV_FLOOR
        assert ki["anchor_usd"] is None
        assert ki["anchor_null_reason"] == "dust"


# --------------------------------------------------------------------------------------
# Plan 02: the freeze is reached by Bybit alone (OKX and Binance share its branch; P-13)
# --------------------------------------------------------------------------------------
#
# OKX and Binance run through the SAME non-switched ccxt ``else:`` arm as Bybit, so the venue
# condition at the freeze's call site is the only thing between a stored-mark OKX or Binance key and
# the cut. These gates run the REAL derive and the REAL combine behind a recording spy, once with the
# stored marks visible to the derive and once with ``read_key_marks`` returning nothing, and require
# that the combine is called with the SAME arguments: the live wallet, every record, every flow.
# The other venues are driven in KEY mode on this module's own harness (the shared ``_patches`` list,
# plus the venue's own funding and transfer sources); the OKX and Binance derives of
# ``test_okx_reach_guard._derive_with_real_combine`` are strategy-mode copies of a longer patch list,
# and this module's harness already holds every patch they would need.

#: A day early enough that no window depends on the date the test runs (RESEARCH Pitfall 6): the
#: derive's clock is pinned, and the OKX reach and archive floor are pinned to a literal day too.
OKX_PINNED_DAY = "2026-01-01"


@dataclass
class OtherVenueRun:
    run: DeriveRun
    freeze_spy: MagicMock  # wraps the real helper: ``call_count`` is how often the freeze was reached
    marks_reads: MagicMock  # wraps ``services.job_worker.read_key_marks``: how often the derive read the marks


def _okx_transfer_bills(fx: Fixture) -> tuple[dict[str, str], ...]:
    """The fixture's flows as OKX type-1 transfer bills (the shape the bills walk leaves behind)."""
    return tuple(
        {
            "billId": f"okx-bill-{i}", "ts": str(_ms(day, hour, minute)), "ccy": "USDT",
            "balChg": str(abs(amount)), "bal": "0", "type": "1",
            "subType": "11" if amount >= 0 else "12", "instType": "", "from": "", "to": "",
        }
        for i, (day, hour, minute, amount) in enumerate(fx.deposits)
    )


async def _derive_other_venue(
    venue: str, fx: Fixture, *, live_wallet: float, marks_visible: bool = True,
) -> OtherVenueRun:
    """The real KEY-mode derive of one ccxt key of ``venue``. The marks of the fixture are always
    stored in the in-memory table (so the derive's own label-day mark read finds its day and makes no
    venue read); ``marks_visible=False`` makes ``read_key_marks`` return nothing, which is the same
    derive as one that has no stored marks at all."""
    import services.exchange as ex
    import services.job_worker as jw

    ex.get_and_clear_last_dq_flags()
    ex.get_and_clear_last_unit_switch_read()
    ex.get_and_clear_last_okx_ccy_share()

    db = KeyDb()
    seed_marks(db, fx, venue=venue)
    ctx, capture = _build_ctx(
        key_row={"id": KEY, "exchange": venue, "user_id": USER}, strategy_row=None
    )
    route_key_csv(route_marks(ctx, db), db)
    calls: list[tuple[tuple[Any, ...], dict[str, Any]]] = []
    patches = _patches(
        ctx, fx, live=(live_wallet, False), now=at_0010(_day(1, fx.last_mark)),
        spy=_recording_spy(calls), preflight="services.job_worker._allocator_key_preflight",
    )
    deposits, withdrawals = fx.transfer_rows()

    async def _transfers(_exchange: Any, kind: str, _since_ms: int, _until_ms: int) -> list[dict[str, Any]]:
        return [dict(r) for r in (deposits if kind == "deposits" else withdrawals)]

    freeze_spy = MagicMock(wraps=jw._realized_era_frozen_at_first_mark)
    marks_reads = MagicMock(wraps=jw.read_key_marks) if marks_visible else MagicMock(return_value=[])
    patches += [
        # Later patches win: the venue's own sources replace the Bybit ones the shared list holds.
        patch("services.funding_fetch.fetch_funding_okx", new=AsyncMock(
            return_value=fx.funding_rows() if venue == "okx" else [])),
        patch("services.funding_fetch.fetch_funding_binance", new=AsyncMock(
            return_value=fx.funding_rows() if venue == "binance" else [])),
        patch("services.funding_fetch.fetch_funding_bybit", new=AsyncMock(
            return_value=fx.funding_rows() if venue == "bybit" else [])),
        patch("services.ccxt_flow_fetch.fetch_ccxt_transfers", new=_transfers),
        patch("services.job_worker.get_and_clear_last_okx_transfer_read",
              new=lambda: _okx_transfer_bills(fx) if venue == "okx" else ()),
        patch("services.job_worker._okx_bills_reach_day", new=MagicMock(return_value=OKX_PINNED_DAY)),
        patch("services.job_worker._okx_archive_floor_day", new=MagicMock(return_value=OKX_PINNED_DAY)),
        patch("services.job_worker._realized_era_frozen_at_first_mark", new=freeze_spy),
        patch("services.job_worker.read_key_marks", new=marks_reads),
    ]
    with ExitStack() as stack:
        for p in patches:
            stack.enter_context(p)
        result = await run_derive_broker_dailies_job(
            {"id": "j", "kind": "derive_broker_dailies", "api_key_id": KEY}
        )
    return OtherVenueRun(DeriveRun(result, capture, db, calls), freeze_spy, marks_reads)


#: (venue, the stored marks are visible to the derive, how many times that venue read the marks
#: BEFORE this phase). The counts are typed from the code at the base sha: OKX reads them once, at the
#: apply seam; Binance reads them twice, once for its flow clip and once at the seam. A marks read
#: placed in front of the freeze's venue gate would add one to either and be invisible to every
#: other assert here. ``bybit-no-marks`` has no stored mark to freeze at: the live call, unchanged.
OTHER_VENUE_ARMS = [
    pytest.param("okx", True, 1, id="okx"),
    pytest.param("binance", True, 2, id="binance"),
    pytest.param("bybit", False, None, id="bybit-no-marks"),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("venue, marked, base_reads", OTHER_VENUE_ARMS)
async def test_other_venues_call_the_combine_unchanged_with_stored_marks(
    venue: str, marked: bool, base_reads: int | None
) -> None:
    """P-13 and criterion 3. The plan-01 fixture, a live wallet 105 000 below the true level, records
    dated after ``S``. An OKX or Binance key with stored marks, and a Bybit key with none, reach the
    combine with the arguments the same derive makes when no mark is visible: the live wallet as the
    account balance, every record and funding row (the ones after ``S`` included) and every flow.
    The freeze helper is never called."""
    fx = standard_fixture()
    live = consistent_wallet(fx) - CONVERSION
    with_marks = await _derive_other_venue(venue, fx, live_wallet=live, marks_visible=marked)
    without_marks = await _derive_other_venue(venue, fx, live_wallet=live, marks_visible=False)

    for one in (with_marks, without_marks):
        assert one.run.result.outcome == DispatchOutcome.DONE, one.run.result.error_message
        assert len(one.run.combine_calls) == 1, "the derive makes one ccxt combine call"
        assert one.freeze_spy.call_count == 0, f"{venue} reached the Bybit freeze"

    args, kwargs = with_marks.run.combine_calls[0]
    assert (args, kwargs) == without_marks.run.combine_calls[0]
    assert kwargs["account_balance"] == pytest.approx(live, rel=1e-12)
    assert len(args[0]) == len(fx.realized_records()) and any(
        r["timestamp"][:10] > S for r in args[0]
    ), "the whole record list, rows after S included"
    assert len(args[1]) == len(fx.funding_rows()) and any(
        _funding_iso_day(r["timestamp"]) > S for r in args[1]
    )
    assert sorted((f.utc_day_iso, f.usd_signed) for f in kwargs["external_flows"]) == sorted(
        (day, float(amount)) for day, _h, _m, amount in fx.deposits
    )
    if marked:
        # The marks really were applied in the first run: its first marked day carries the mark's own
        # return, which the run that cannot see the marks does not store. Without this the two runs
        # could agree because neither applied anything.
        assert with_marks.run.rows()[S] != without_marks.run.rows()[S]
    if base_reads is not None:
        assert with_marks.marks_reads.call_count == base_reads


@pytest.mark.asyncio
@pytest.mark.parametrize("venue", ["okx", "binance"])
async def test_other_venues_pre_mark_rows_still_move_with_the_live_wallet(venue: str) -> None:
    """The control for the gate above: the fixture DISCRIMINATES. The same stored marks, the same
    records and flows, and two live wallets (0.7x and 1.3x the true level): the rows dated before ``S``
    differ, because OKX and Binance still roll their realized era from the live wallet, exactly as
    before this phase. If this passes while the gate above is green, the gate above is not vacuous:
    a freeze that reached these venues would have made the two runs agree."""
    fx = standard_fixture()
    level = consistent_wallet(fx)
    low = await _derive_other_venue(venue, fx, live_wallet=level * 0.7)
    high = await _derive_other_venue(venue, fx, live_wallet=level * 1.3)
    for one in (low, high):
        assert one.run.result.outcome == DispatchOutcome.DONE, one.run.result.error_message
        assert one.freeze_spy.call_count == 0
    low_rows = _rows_on_or_before_s(low.run.rows())
    high_rows = _rows_on_or_before_s(high.run.rows())
    common = sorted(set(low_rows) & set(high_rows))
    assert common, "no day before the first mark is stored in both runs"
    assert max(abs(low_rows[d] - high_rows[d]) for d in common) > 1e-6, (
        "the pre-mark rows did not move with the live wallet: the fixture does not discriminate"
    )


# -- MT5 (both modes), sFOX and Deribit never reach the freeze (155.2, P-12 widened) --------------


def _freeze_spy_patch() -> tuple[MagicMock, Any]:
    import services.job_worker as jw

    spy = MagicMock(wraps=jw._realized_era_frozen_at_first_mark)
    return spy, patch("services.job_worker._realized_era_frozen_at_first_mark", new=spy)


async def _native_mt5(monkeypatch: pytest.MonkeyPatch, *, key_mode: bool) -> tuple[Any, Any, MagicMock]:
    from tests.test_nav_marks_reads import _derive_mt5

    spy, spy_patch = _freeze_spy_patch()
    db = FakeDb()
    with spy_patch:
        result, _capture = await _derive_mt5(
            monkeypatch, db, key_mode=key_mode,
            account={"balance": 110500.0, "equity": 110600.0, "currency": "USD", "login": 123456},
        )
    return result, db, spy


async def _native_sfox(monkeypatch: pytest.MonkeyPatch) -> tuple[Any, Any, MagicMock]:
    from tests.test_sfox_reconstruct import (
        _apply as _sfox_apply,
        _bh_row,
        _sfox_branch_patches,
        _sfox_ctx,
    )

    monkeypatch.setenv("SFOX_ENABLED", "true")
    spy, spy_patch = _freeze_spy_patch()
    db = FakeDb()
    ctx, _capture = _sfox_ctx()
    route_marks(ctx, db)
    nav_rows = [_bh_row(d, v) for d, v in (
        ("2026-01-01", "1000"), ("2026-01-02", "1010"), ("2026-01-03", "1020"), ("2026-01-04", "1030"),
    )]
    patches = _sfox_branch_patches(ctx, bh_return=nav_rows, txn_return=[], key_mode=True)
    patches.append(patch("services.job_worker._utc_now", new=MagicMock(return_value=T_0010)))
    with _sfox_apply(patches + [spy_patch]), patch(
        "services.basis_series.persist_basis_series", new=MagicMock()
    ):
        result = await run_derive_broker_dailies_job({"api_key_id": "key-sfox"})
    return result, db, spy


async def _native_deribit(monkeypatch: pytest.MonkeyPatch) -> tuple[Any, Any, MagicMock]:
    from services.deribit_ingest import DeribitNativeAccountState
    from tests.test_mtm_single_key import (
        _apply as _drb_apply,
        _base_patches,
        _cash_series,
        _ctx as _drb_ctx,
        _ledger_meta,
        _report,
        _stub_native_ledger,
    )

    spy, spy_patch = _freeze_spy_patch()
    db = FakeDb()
    ctx, _capture = _drb_ctx(strategy_row=None, key_mode=True)
    route_marks(ctx, db)
    state = DeribitNativeAccountState(
        native_equity={"BTC": 0.02}, native_upnl={"BTC": 0.001},
        collapsed_equity_usd=2000.0, collapsed_upnl_usd=120.0,
        balance_error=False, upnl_unreadable=False, native_options_value={},
        # D-21: the mark's open profit is NAV minus wallet at the read's own index.
        native_balance={"BTC": 0.0188}, index_usd_snapshot={"BTC": 100000.0},
    )
    patches = _base_patches(
        ctx,
        key_mode=True,
        ledger_mock=AsyncMock(return_value=(_stub_native_ledger(), _report(has_option_activity=False))),
        combine_mock=MagicMock(return_value=(_cash_series(), _ledger_meta())),
        state_spy=AsyncMock(return_value=state),
    ) + [patch("services.job_worker._utc_now", new=MagicMock(return_value=T_0010)), marks_not_applied()]
    with _drb_apply(patches + [spy_patch]):
        result = await run_derive_broker_dailies_job(
            {"id": "j-drb", "kind": "derive_broker_dailies", "api_key_id": "key-drb"}
        )
    return result, db, spy


NATIVE_ARMS = [
    pytest.param("mt5-key-mode", id="mt5-key-mode"),
    pytest.param("mt5-strategy-mode", id="mt5-strategy-mode"),
    pytest.param("sfox", id="sfox"),
    pytest.param("deribit", id="deribit"),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("arm", NATIVE_ARMS)
async def test_other_venues_native_never_reach_the_freeze(
    arm: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """155.2 and P-12 (widened). The MT5, sFOX and Deribit derives run their own branch and never
    call the Bybit freeze, so no MT5 figure can move because of this phase and the 155.2 freeze does
    not hold the merge. Each derive is shown to have run for real: it finishes DONE and stores its
    own mark, so the spy saw a derive that wrote something and not one that stopped early."""
    if arm == "mt5-key-mode":
        result, db, spy = await _native_mt5(monkeypatch, key_mode=True)
    elif arm == "mt5-strategy-mode":
        result, db, spy = await _native_mt5(monkeypatch, key_mode=False)
    elif arm == "sfox":
        result, db, spy = await _native_sfox(monkeypatch)
    else:
        result, db, spy = await _native_deribit(monkeypatch)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
    assert len(db.marks) == 1, "the derive stored no mark of its own"
    assert spy.call_count == 0, f"{arm} reached the Bybit freeze"


# -- the apply still gets the full flows and instants, with the same S ------------------------------

#: A 300 deposit dated ``S + 1`` and made at 00:05Z (inside the first mark's read, so the apply moves
#: it onto ``S`` itself) and a 200 withdrawal dated ``S + 2``, on or before the last mark day.
APPLY_FLOWS = ((_day(1, S), 0, 5, 300), (_day(2, S), 12, 0, -200))


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", MODES)
async def test_the_apply_still_gets_the_full_flows_and_instants(mode: str) -> None:
    """T-300-08. The freeze cuts only the combine's own inputs. The marks apply (rule 10 places a flow
    against each mark's read, and moves ``S + 1`` into ``S`` itself) still receives every flow by day,
    the ones dated after ``S`` included, every flow instant, the ``returns`` roll basis and no writer
    terminal, and the first mark day it is given is the ``S`` the freeze cut at. A derive that handed
    the apply the cut flows, or moved the ``S + 1`` flow itself, would be RED here."""
    import services.job_worker as jw

    fx = standard_fixture(extra_deposits=APPLY_FLOWS)
    freeze_spy, freeze_patch = _freeze_spy_patch()
    apply_spy = MagicMock(wraps=jw.apply_marks)
    run = await _derive_in_mode(
        mode, fx, live_wallet=consistent_wallet(fx) - CONVERSION,
        extra_patches=[freeze_patch, patch("services.job_worker.apply_marks", new=apply_spy)],
    )
    assert run.result.outcome == DispatchOutcome.DONE, run.result.error_message
    assert freeze_spy.call_count == 1, "the Bybit derive with stored marks must reach the freeze"
    assert apply_spy.call_count == 1

    args, kwargs = apply_spy.call_args
    flows_by_day = args[1]
    assert flows_by_day == {
        D0: float(OPENING_DEPOSIT), D3: float(SECOND_DEPOSIT),
        _day(1, S): 300.0, _day(2, S): -200.0,
    }, "the flows by day, S + 1 and S + 2 included, each on its own day"

    expected_instants = sorted(
        (_ms(day, hour, minute), day, float(amount)) for day, hour, minute, amount in fx.deposits
    )
    assert sorted((i.at_ms, i.day, i.amount) for i in kwargs["flow_instants"]) == expected_instants
    assert kwargs["roll_basis"] == "returns"
    assert kwargs["writer_terminal"] is None

    first_marked = args[2][0].day
    assert first_marked == S
    assert freeze_spy.call_args.args[0].day == first_marked, "the freeze and the apply cut at the same S"

    if mode == "key-mode":
        ki = _key_inputs_payload(run.capture, KEY)
        assert (_day(2, S), -200.0) in [(f["utc_day_iso"], f["usd_signed"]) for f in ki["flows"]]


# -- key mode and strategy mode store the same rows -------------------------------------------------

SAME_ROWS_ARMS = [
    pytest.param(standard_fixture, id="conversion"),
    pytest.param(
        lambda: standard_fixture(extra_deposits=((_day(1, S), 0, 5, 300),)), id="flow-on-S+1-before-read"
    ),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("make_fixture", SAME_ROWS_ARMS)
async def test_key_mode_and_strategy_mode_store_the_same_rows(make_fixture: Any) -> None:
    """The one derive body serves a key and the strategy linked to it, so the same Bybit account,
    marks and live wallet store the SAME csv rows in both modes, exactly (``==``, no tolerance): the
    linked strategy's series changes by the same cause as its key's. The fixture is the PROD shape
    (the live wallet 105 000 under the true level) and, in the second arm, a deposit the first mark's
    read already holds (rule 10 moves it onto ``S``). The rows are compared in full, the days after
    ``S`` included: a mode-specific cut would show on either side of the first mark."""
    fx = make_fixture()
    live = consistent_wallet(fx) - CONVERSION
    key_run = await _derive_bybit_key(fx, live_wallet=live)
    strategy_run = await _derive_bybit_strategy(fx, live_wallet=live)
    for one in (key_run, strategy_run):
        assert one.result.outcome == DispatchOutcome.DONE, one.result.error_message
    key_rows, strategy_rows = key_run.rows(), strategy_run.rows()
    assert key_rows, "no rows were stored"
    assert min(key_rows) <= _day(1, D0), f"the first stored return day is {min(key_rows)}"
    assert strategy_rows == key_rows
