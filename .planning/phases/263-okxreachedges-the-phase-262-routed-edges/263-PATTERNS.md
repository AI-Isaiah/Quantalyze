# Phase 263: OKXREACHEDGES - Pattern Map

**Mapped:** 2026-12-01
**Files analyzed:** 7 distinct target files (2 source: `services/job_worker.py` with 5 hunks and `services/broker_dailies.py`; 3 new tests; 1 modified census test; 1 untracked SQL kit), shown as 11 table rows because `job_worker.py` is listed per hunk. Shared harnesses are reused read-only and not counted.
**Analogs found:** 10 / 11 rows (the SC-1 SQL kit has only a prose analog, see "No Analog Found")

Public repo: no PROD ids, amounts, account numbers or home paths here. Every analog path named here was checked with `git ls-files` (source, tests, `scripts/restore-test-from-baseline.sh`, `scripts/pg-lane/run.sh` and `README.md`, and `262-02-SUMMARY.md`: all tracked at this HEAD). Line numbers were measured in this worktree at HEAD `3f814d31f`; Phase 261 is editing neighbouring hunks of `services/job_worker.py`, so cite by SYMBOL and re-anchor the numbers before editing. All paths below are relative to `analytics-service/` unless they start with `scripts/` or `.planning/`.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|-------------------|------|-----------|----------------|---------------|
| `services/job_worker.py` (SC-2 a: kwarg in `_reconstruct_ccxt_member`) | service (member rebuild) | transform | the same `combine_realized_and_funding(...)` kwarg at the single-key derive, `job_worker.py:11081-11096` | exact |
| `services/job_worker.py` (SC-2 b: floor on the 3 csv deletes in `run_stitch_composite_job`) | service (persist) | CRUD (upsert then ranged delete) | the 262 reach rule at the span block `job_worker.py:12673-12686` (a day floor on a reconcile delete) | role-match |
| `services/broker_dailies.py` (SC-3: new pure helper `okx_zero_lead`) | utility | transform | `combine_realized_and_funding` reach guard `broker_dailies.py:333-341` plus `_funding_iso_day` `:163-179` | role-match |
| `services/job_worker.py` (SC-3: one call just before `apply_marks(`) | service | transform | the `_marks_in` / `apply_marks` seam `job_worker.py:11322`, `:11544-11562` | exact (call site) |
| `services/job_worker.py` (SC-4: Deribit early write after the 4 equity assignments) | service | event-driven (write-once mark) | the ccxt early write `job_worker.py:10487-10493` | exact |
| `services/job_worker.py` (SC-4: MT5 early write before the combine `try`) | service | event-driven (write-once mark) | the ccxt early write `job_worker.py:10487-10493` | exact |
| `tests/test_okx_composite_reach.py` (new, SC-2) | test | request-response over a stateful fake | `tests/test_stitch_composite_job.py` harness (`_FakeSupabase`, `_ccxt_fetch_patches`, `_deribit_patches`) plus `tests/test_nav_marks_derive_apply.py` `_CsvDelete` | role-match (private copy, no shared edit) |
| `tests/test_okx_sparse_first_mark.py` (new, SC-3) | test | transform, driven real combine | `tests/test_okx_reach_guard.py` `_derive_with_real_combine`, `_BoundsDb`, `TestNightlyFirstMarkRow` | exact |
| `tests/test_nav_mark_before_refusal_venues.py` (new, SC-4) | test | event-driven, write spy | `tests/test_nav_mark_before_refusal.py` (`Run`, `_derive_okx_like`, `TestARefusedDeriveKeepsItsMark`, `TestOneWritePerDerive`) | exact |
| `tests/test_nav_marks_reads.py` (modified, census line `:477`) | test (source census) | n/a | its own line plus 262-03's dated-note edit | exact |
| SC-1 SQL kit and lane gate (new, UNTRACKED, ids never enter the repo) | migration-like data repair | batch (one guarded transaction) | none tracked; prose lineage in `.planning/phases/262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored/262-02-SUMMARY.md` and the marker/refusal shape in `scripts/restore-test-from-baseline.sh` `refuse_wrong_database` | no code analog |

Harnesses reused READ-ONLY (never edited, 262's rule): `tests/test_nav_marks_derive_apply.py` (`StrategyDb`, `_CsvDelete`, `_CsvQuery`, `route_csv`, `seed_mark`, `series`, `derive_ccxt_strategy`, `run_mt5`, `run_deribit`), `tests/test_okx_reach_guard.py`, `tests/test_tiny_base_reconcile.py`, `tests/test_stitch_composite_job.py`, `tests/test_mtm_single_key.py::_base_patches`, `tests/test_mt5_derive_branch.py::_build_ctx`.

## Pattern Assignments

### `services/job_worker.py`: SC-2 a, bound the member (service, transform)

**Analog:** the single-key derive's call, `job_worker.py:11081-11096`, and the helper `_okx_bills_reach_day` (`job_worker.py:6092-6103`).

**The helper to reuse, do not re-express** (`:6092-6103`):
```python
def _okx_bills_reach_day(now_utc: datetime) -> str:
    """262 OKXREACHGUARD D-01: the first UTC day the OKX bills walk reaches, as an ISO day. ..."""
    return (now_utc.date() - timedelta(days=exchange_module.OKX_BILLS_REACH_DAYS)).isoformat()
```

**The kwarg to copy verbatim** (`:11089-11095`, single-key derive):
```python
                    full_history=_ccxt_full_history_verdict(
                        venue, realized, funding, _now_utc
                    ),
                    # Phase 262 D-02: OKX funding reaches further back than the bills walk, so a
                    # day older than the walk is a day the realized read never saw. Bybit and
                    # Binance read both streams over one window and pass None.
                    realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None,
```

**Target call to extend** (`_reconstruct_ccxt_member`, `:15114-15126`): the existing call ends with `full_history=_ccxt_full_history_verdict(venue, realized, funding, _now_utc),` and has no `realized_reach_start`. `_now_utc = datetime.now(timezone.utc)` is already taken at `:15075`, after the fetches, so the kwarg reads the member's own clock:
```python
        returns, meta = await asyncio.to_thread(
            combine_realized_and_funding,
            realized, funding,
            account_balance=equity, balance_error=balance_error,
            external_flows=external_flows, open_unrealized_usd=open_unrealized_usd,
            full_history=_ccxt_full_history_verdict(venue, realized, funding, _now_utc),
            # 263 SC-2: <add> realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None,
        )
```
`asyncio.to_thread` forwards kwargs, so the single added line is the whole edit. The combiner already normalises and applies the kwarg (`broker_dailies.py:333-341`, excerpt under SC-3 helper below).

---

### `services/job_worker.py`: SC-2 b, preserve rows older than the reach (service, CRUD ranged delete)

**Analog:** the 262 reach floor on a reconcile span, `job_worker.py:12673-12686`; target code is the persist at `job_worker.py:16399-16485`.

**Floor idiom to mirror** (`:12680-12686`):
```python
        _covered_from = _applied_marks.covered_from
        if venue == "okx" and _covered_from <= _okx_bills_reach_day(_utc_now()):
            _covered_from = min(
                (date.fromisoformat(_covered_from) + timedelta(days=1)).isoformat(),
                _applied_marks.terminal[0],
            )
        _span_named = [*_span_named, _covered_from, _applied_marks.terminal[0]]
```
Same shape: OKX-gated, reach computed from a clock, ISO-string compare.

**The three csv deletes to bound (the complete list in the stitch path), `:16433-16485`:**
```python
    _payload_days = [str(r["date"]) for r in rows_payload]
    _first_day = min(_payload_days)
    _last_day = max(_payload_days)

    def _reconcile_full_delete(first_day: str = _first_day, last_day: str = _last_day) -> None:
        (supabase.table("csv_daily_returns").delete()
            .eq("strategy_id", strategy_id).lt("date", first_day).execute())      # delete 1 (:16446-16452)
        (supabase.table("csv_daily_returns").delete()
            .eq("strategy_id", strategy_id).gt("date", last_day).execute())       # delete 2 (:16453-16459)

    await db_execute(_reconcile_full_delete)

    _gap_days = _calendar_days_absent_from(_first_day, _last_day, _payload_days)  # :16466
    for _dstart in range(0, len(_gap_days), _RECONCILE_DELETE_IN_BATCH):
        _days = _gap_days[_dstart:_dstart + _RECONCILE_DELETE_IN_BATCH]
        def _reconcile_gap_delete(days=_days, first_day=_first_day, last_day=_last_day) -> None:
            (supabase.table("csv_daily_returns").delete()
                .eq("strategy_id", strategy_id)
                .gte("date", first_day).lte("date", last_day)
                .in_("date", days).execute())                                      # delete 3 (:16475-16483)
        await db_execute(_reconcile_gap_delete)
```
**Edit shape (RESEARCH Pattern 1, prescriptive):** one `_okx_floor = _okx_bills_reach_day(datetime.now(timezone.utc)) if "okx" in venues else None` immediately before the upserts. `venues` is the cash-pass tuple member (`:15663`, `clipped_cash, member_signals, venues, member_metas, degraded_members = cash_result`); it includes degraded members (appended at `:15471`, `:15488`, `:15532`, `:15648`), so key on `"okx" in venues`, not on clipped members. Delete 1: skip when `_okx_floor is not None and first_day <= _okx_floor`, else add `.gte("date", _okx_floor)`. Delete 2: add `.gte("date", _okx_floor)`. Gap delete: filter `_gap_days` to `d >= _okx_floor`. With `_okx_floor is None` the F5(a) wholesale reconcile is byte-for-byte unchanged (arm D pins it).

**Error handling / DB-call pattern:** every statement stays inside a closure handed to `db_execute(...)`; copy that wrapper, never call `.execute()` bare.

---

### `services/broker_dailies.py`: SC-3 helper `okx_zero_lead` (utility, transform)

**Analog:** the reach guard in `combine_realized_and_funding`, `services/broker_dailies.py:333-341`, and `_funding_iso_day`, `:163-179`.

**Date normalisation and the funding-day comparison to reuse** (`:333-341`):
```python
    if realized_reach_start is not None:
        # Normalise through ``date`` so a malformed value fails loud here rather
        # than comparing lexicographically against real days.
        reach_day = date.fromisoformat(realized_reach_start).isoformat()
        funding_records = [
            rec
            for rec in funding_records
            if (_funding_iso_day(rec["timestamp"]) or "") >= reach_day
        ]
```
`_funding_iso_day(ts)` accepts datetime, epoch-ms or ISO string and returns an ISO UTC day or `None` (`:163-179`); use it, never a second parser.

**Prototype body** is in 263-RESEARCH.md "Code Examples" (executed there, restored). Three gates, all required: (1) `first_mark_day > reach_day`; (2) no index entry of `returns` dated before `first_mark_day` (NaN days count, as `apply_marks._input_days` counts them); (3) at least one raw funding row dated before `reach_day` (the evidence gate that keeps the three GC1-01 arms green). Prepend dense `0.0` rows `reach .. first_mark-1`, `as_unit(returns.index.unit)`, keep `returns.name`. Type it for mypy strict (`pd.Series`, `Sequence[Mapping[str, Any]]`, `-> pd.Series`).

**Why dense:** the base the first mark lacks is `pre`, the input days strictly before the first mark day S (`services/nav_marks_apply.py:478-481`):
```python
    start = mark_days[0]
    last_mark = mark_days[-1]
    in_days = _input_days(returns)
    pre = [(d, v) for d, v in in_days if d < start]
    ...
    base0: float | None = None
    ...
    if pre:
        ...
    covered_from = (pre[-1][0] + timedelta(days=1)) if pre else start     # :531
```
With `pre` empty `base0` is `None`, no return row exists for S and `covered_from = S`, which the derive's span names, so S's stored row is deleted.

---

### `services/job_worker.py`: SC-3 call site (service, transform)

**Analog:** the apply seam, `job_worker.py:11322` (`_marks_in = _marks_in_series_unit(...)`) through `:11551` (`_applied_marks = apply_marks(`), and the span block `:12673-12686` for the clock.

**Seam to insert in front of** (`:11544-11560`):
```python
            if _marks_refusal is None:
                try:
                    _apply_dust_floor = (...)
                    _applied_marks = apply_marks(
                        returns,
                        _apply_flows,
                        _marks_in,
                        day_pnl=_apply_day_pnl,
                        roll_basis=_apply_roll,
                        dust_floor=_apply_dust_floor,
                        flow_instants=_apply_instants,
                        writer_terminal=_apply_writer_terminal,
                    )
                except MarkApplyRefusal as _apply_exc:
                    _marks_refusal = _apply_exc.token
```
**Planned insertion** (RESEARCH Pattern 2), one statement before `apply_marks(`:
```python
if venue == "okx" and _unit_switch is None:
    returns = okx_zero_lead(returns, funding, _marks_in[0].day, _okx_bills_reach_day(_utc_now()))
```
**Clock rule (load-bearing):** read `_utc_now()`, the seam the span block uses (`:12681`: `venue == "okx" and _covered_from <= _okx_bills_reach_day(_utc_now())`) and the tests freeze. `_now_utc` is the wall clock (`:11090`, `:11095` use it for the combine). Using `_now_utc` here makes the GC1-01 arms (clock frozen in March 2026) pass vacuously.

**Type:** `_marks_in` is `list[AppliedMark]` (`services/nav_marks_apply.py:196`, a `NamedTuple` whose `day` is a `str`, the ISO mark day), so `_marks_in[0].day` is already the ISO string the helper compares against `reach_day`. Both are ISO strings, so the lexicographic `>` is a correct date compare. This call is gated `_unit_switch is None` (non-switched only); do not extend to the switched path without a probe arm.

---

### `services/job_worker.py`: SC-4 early write, Deribit and MT5 (service, event-driven write-once)

**Analog:** 262 plan 03's ccxt early write. Writer and flag first.

**Flag and writer, defined above the venue chain** (`:7726-7729`, `:7747`):
```python
        # Phase 262 part 3 (SC-4): True once the ccxt branch stored (or refused) the day's mark right
        # after its equity read. The shared tail then does not call the writer again, ...
        _nav_mark_written_early: bool = False
        ...
        async def _write_nav_mark_for_this_derive() -> tuple[StoredMark | None, str | None]:
            if venue in _NAV_MARK_MARKED_EQUITY_VENUES and _stored_nav_mark is not None:
                ...
                return _stored_nav_mark, None
            if (venue not in _NAV_MARK_UNIFORM_VENUES and venue not in _NAV_MARK_MARKED_EQUITY_VENUES) \
                    or _mark_read_at is None:
                return None, None
            ...
            built = build_mark_read(venue=venue, marked_at=_mark_read_at,
                equity=None if _marked else equity, open_pnl=_mark_open_pnl,
                balance_error=balance_error, upnl_unreadable=_mark_upnl_unreadable, ...)
```
The writer reads variables by closure at call time: `equity`, `balance_error`, `open_unrealized_usd`, `upnl_unreadable`, `_mark_read_at`, and per venue `account_state` (Deribit), `_mt5_unit`, `_btc_closes` (MT5). Each must be assigned BEFORE the call.

**The two statements to copy** (ccxt branch, `:10487-10493`):
```python
                # Phase 262 part 3 (SC-4, founder ruling 2026-11-28): store the balance reading
                # BEFORE any later read can refuse or raise, because a closed UTC day can never be
                # re-marked from a live balance. ...; a database error on the write bubbles
                # exactly as the tail write's does.
                _stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()
                _nav_mark_written_early = True
```

**Tail guard that makes it once-per-derive** (`:10864-10874`, do not touch):
```python
    if not _nav_mark_written_early:
        _stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()
```

**Deribit insertion point:** directly after the four assignments at `job_worker.py:7991-7994`:
```python
            equity = account_state.collapsed_equity_usd
            balance_error = account_state.balance_error
            open_unrealized_usd = account_state.collapsed_upnl_usd
            upnl_unreadable = account_state.upnl_unreadable
```
(`_mark_read_at = _utc_now()` is already at `:7931`; the blank-read raise at `:7945-7950` stays above; `account_state` is in scope.) Add the two statements here, nothing else.

**MT5 insertion point:** after the BTC-closes block and `_native_unit_key_skip` setup (`:10139-10151`), before the combine `try` at `:10162`. The tail assignments at `:10325-10340` (`equity = _mt5_equity`, `balance_error = False`, `upnl_unreadable = False`) and `:10235` (`open_unrealized_usd = _mt5_equity - _mt5_balance`) stay; assign the same four immediately before the early call:
```python
equity = _mt5_equity
balance_error = False
open_unrealized_usd = _mt5_equity - _mt5_balance
upnl_unreadable = False
_stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()
_nav_mark_written_early = True
```
Do NOT move above the clock-gate sites (`:9872`, `:9950`): a recorded 155.1 D-01 decision, put to the founder as one question (RESEARCH Open Question 1). sFOX gets no call (verdict only).

**Third piece of 262's fix that the two new venues do NOT inherit: the same-day retry stored-mark check.** Inside the writer's refused-mark branch (`job_worker.py:7811-7824`) the already-stored-mark lookup is gated on `venue == "okx"`:
```python
            if isinstance(built, str) and venue == "okx":
                # A same-day retry whose new read is untrustworthy must not record a refusal for a
                # day whose mark is already stored (the early write of the first attempt): the
                # stored row is the authority, as the Bybit/Binance W3 branch above treats it.
                _okx_key_id: str = ctx.key_row["id"]
                _okx_mark_day = mark_day_for(_mark_read_at)
                _already_stored = await db_execute(
                    lambda: read_stored_mark(ctx.supabase, _okx_key_id, _okx_mark_day)
                )
                if _already_stored is not None:
                    await _clear_nav_mark_refusal(ctx.supabase, allocator_id=ctx.key_row["user_id"], api_key_id=_okx_key_id, ...)
```
Once Deribit and MT5 write early, attempt 1 can store the day's mark and a same-day retry (attempt 2) that reads an untrustworthy balance would record a refusal for a day already marked. Whether to widen this gate to the two new venues is a PLANNER DECISION (flag it, do not assume). If widened, mirror `TestARetryAfterTheEarlyWriteKeepsTheStoredMark` (`tests/test_nav_mark_before_refusal.py:355-385`: `STORED_MARK` seeded in `run.db.marks`, an untrustworthy retry records no refusal and echoes the stored row; a good retry leaves the stored row as the mark with one writer call) and PROOF-01 neuter N3 (append `and False` to that `if`, the untrustworthy-retry arm goes RED). If not widened, record the verdict and the reason in the SUMMARY.

**Per-venue scaffolds do NOT share the ccxt constants.** `NOW`, `MARK_DAY`, `EQUITY` and `_build_ctx` above belong to the ccxt/dualmode harness. `run_deribit` freezes `at_0010("2026-03-09")` with collapsed equity 1120.0 and builds its context with `tests/test_mtm_single_key.py::_ctx`; `run_mt5` freezes `_FROZEN_NOW` (2026-10-09 10:00Z, `tests/test_mt5_derive_branch.py:2203`) with `_CLOSE_DAY = "2026-10-08"` and builds its context with `tests/test_mt5_derive_branch.py::_build_ctx` (imported as `_mt5_build_ctx`; key `key-mt5`, strategy `strat-mt5`). Each new venue arm must type its own literal clock, closed mark day and equity from its own scaffold, and `_assert_one_mark_for_the_closed_day` must be parametrised by them (`write["read"].nav_usd == EQUITY` is the ccxt figure; the Deribit mark nav is the collapsed 1120.0, MT5 USD equity 110_600.0 / BTC native).

**Names confirmed bound at the insertion points (grepped):** `_unit_switch` is function-scope state initialised at `job_worker.py:7038` (`_unit_switch: UnitSwitch | None = None`), so the SC-3 gate `_unit_switch is None` is valid at the apply seam. For Deribit, the writer's helpers `cash_basis_open_profit_usd`, `cash_basis_open_profit_native` are imported at `:7882-7883` and `deribit_native_detail` is a module-level import (`:275`), all ABOVE the `:7994` insertion point, so the early call does not raise `NameError`.

**Refusal sites the arms must drive (MT5):** `Mt5DealClassificationError` return at `:10206-10221`, `NavReconstructionError` via `_dispose_broker_nav_error` at `:10222-10233`, material-equity-under-2-days FAILED return at `:10246-10264`. Excerpt of the third:
```python
            _mt5_usable_days = int(returns.notna().sum())
            if (
                not _native_unit_key_skip
                and abs(_mt5_equity) > _mt5_unit.floors.material_equity
                and _mt5_usable_days < 2
            ):
                await _stamp_strategy_analytics_failed("MT5 account holds material equity but produced no interpretable daily history.")
                ...
                return DispatchResult(outcome=DispatchOutcome.FAILED, ...)
```
Deribit sites (anchors measured in this worktree; the `return` sits a few lines after each anchor): `EmptyLedgerRefusal` branch (`await _record_refusal("EmptyLedgerRefusal")` at `:8181`, then `DispatchResult(FAILED)`), cash-pass `except asyncio.TimeoutError` (`:8786`), ledger incomplete / `ScopeAuthError` arm (`:8819-8822`), `except LedgerValuationError` (`:8840`), `except NavReconstructionError` (`:8866`), dormant kill-switch `pnl_basis == PNL_BASIS_SMOOTHED_MTM and not is_smoothed_mtm_enabled()` (`:8014`). RESEARCH's numbers (`:8186`, `:8806`, `:8831`, `:8858`, `:8887`, `:8020`) are the return statements and run 5 to 20 lines off these anchors.

---

### `tests/test_nav_mark_before_refusal_venues.py` (new, SC-4) (test, write-spy)

**Analog:** `tests/test_nav_mark_before_refusal.py` (exact).

**Imports and constants to copy** (`:46-76`):
```python
from __future__ import annotations
import asyncio
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch
import pytest
from services import job_worker, nav_marks
from services.job_worker import DispatchOutcome, run_derive_broker_dailies_job
from tests.test_derive_broker_dailies_dualmode import _build_ctx
from tests.test_nav_marks_derive_apply import KEY, STRATEGY, USER, StrategyDb, route_csv, series
from tests.test_nav_marks_writer import route_marks

NOW = datetime(2026, 11, 27, 5, 30, tzinfo=timezone.utc)
MARK_DAY = "2026-11-26"   # typed literal, never computed by mark_day_for
EQUITY = 100000.0
```

**Run dataclass and the function-scoped write spy** (`:91-100`, `:154-172`):
```python
@dataclass
class Run:
    result: Any = None
    raised: BaseException | None = None
    capture: dict[str, Any] = field(default_factory=dict)
    db: StrategyDb = field(default_factory=StrategyDb)
    writes: list[dict[str, Any]] = field(default_factory=list)
    refusal_record: AsyncMock = field(default_factory=AsyncMock)

    def _write_recorder(_supabase, read: nav_marks.MarkRead, *, api_key_id: str, allocator_id: str):
        run.writes.append({"read": read, "api_key_id": api_key_id, "allocator_id": allocator_id})
        if write_raises is not None:
            raise write_raises
        if (api_key_id, read.mark_day.isoformat()) in run.db.marks:
            return nav_marks._parse_stored(run.db.marks[(api_key_id, read.mark_day.isoformat())])
        return nav_marks.StoredMark(mark_day=read.mark_day.isoformat(), marked_at=read.marked_at.isoformat(),
            venue=read.venue, nav_usd=read.nav_usd, open_pnl_usd=read.open_pnl_usd,
            nav_native=read.nav_native, native_unit=read.native_unit)

    monkeypatch.setattr(job_worker, "write_nav_mark", _write_recorder)
    run.refusal_record = AsyncMock(wraps=job_worker._record_nav_mark_refusal)
```

**Assertion helper** (`:224-235`): exactly one write, literal closed day, `nav_usd == EQUITY`, `marked_at == NOW`, key id and allocator id.

**Core refusal-arm shape** (`:238-250`):
```python
    @pytest.mark.asyncio
    async def test_a_realized_read_refusal_after_the_equity_read_stores_the_mark(self, monkeypatch):
        run = await _derive_okx_like(monkeypatch, venue="okx", realized_flags={REFUSAL_FLAG["okx"]: True})
        assert run.result.outcome == DispatchOutcome.FAILED
        _assert_one_mark_for_the_closed_day(run, venue="okx")
        assert run.db.csv_upserts == [] and run.db.csv_deletes == [], "a refused derive writes no series"
```
**Once-per-derive pair** (`:307-326`): `test_a_clean_derive_writes_the_mark_once` (`len(run.writes) == 1`, `refusal_record.assert_not_awaited()`) and `test_a_refused_mark_is_recorded_once` (`balance_error=True` -> DONE, `writes == []`, `refusal_record.await_count == 1`). Write the same pair per venue (Deribit, MT5).

**Per-venue derive scaffolds to copy privately (not edit):**

- Deribit: `tests/test_mtm_single_key.py::_base_patches` (`:253-330`; patches `_exchange_preflight` or `_allocator_key_preflight`, `fetch_all_trades` raising, `build_deribit_native_ledger` (`ledger_mock`), `fetch_deribit_native_account_state` (`state_spy`), `combine_native_ledger` (`combine_mock`), `db_execute`) as driven by `run_deribit` in `tests/test_nav_marks_derive_apply.py:731-860`. Refusal injection: `ledger_mock=AsyncMock(side_effect=...)` for timeout and `LedgerValuationError` (existing pattern: `tests/test_job_worker_deribit.py` `test_no_unvalued_inverse_flow_degrade_to_balance_error`, ledger_side_effect), `patch("services.deribit_ingest.assert_ledger_complete", new=MagicMock(side_effect=LedgerCompletenessError(...)))` (`test_completeness_gate_preserved_before_combine`), `NavReconstructionError` via `combine_mock`/parametrized `UnmarkableCurrencyError`/`InceptionReconciliationError` (the existing parametrize near `test_job_worker_deribit.py:322`), `asyncio.TimeoutError` (`test_mtm_single_key.py:1321-1331`).
- MT5: `run_mt5` scaffolding (`tests/test_nav_marks_derive_apply.py:589-675`): `_mt5_build_ctx(transport, asset_class="traditional")`, `_FakeMt5Transport(account=..., deals=...)`, `monkeypatch.setenv("MT5_ENABLED", "true")`, patches for `_exchange_preflight`, `aclose_exchange`, `db_execute`, `services.benchmark.read_btc_closes`, `_utc_now`. Unclassifiable-deal driver: `tests/test_mt5_derive_branch.py:1115-1139`, `test_unclassifiable_deal_permanent` (append a `type: 5` deal, assert FAILED/permanent and no csv upsert). Material-equity arm: account equity above the unit floor with a single deal day.

**PROOF-01 neuters (record verbatim in the SUMMARY):** N1 per venue, delete its two early-call statements -> that venue's refusal arms RED, one-write arms stay GREEN. N2 force `if not _nav_mark_written_early:` to `if True:` -> the one-write arms RED. Use `cp` backup, `cmp` silent after restore.

---

### `tests/test_nav_marks_reads.py` (modified census, `:477`) (test, source census)

**Analog:** itself, as 262-03 edited it (`tests/test_nav_marks_reads.py:468-477`):
```python
def test_every_uniform_read_venue_stamps_its_read_time_where_it_reads() -> None:
    ...
    source = inspect.getsource(jw.run_derive_broker_dailies_job)
    assert source.count("_mark_read_at = _utc_now()") == 4
    # 2026-11-28 Phase 262 part 3: the mark seam runs before a refusal on the ccxt branch (SC-4), so
    # the writer has two call sites: that early call, and the shared tail (guarded by
    # ``_nav_mark_written_early``). A third would be a venue writing its mark twice.
    assert source.count("await _write_nav_mark_for_this_derive()") == 2
```
Adding Deribit and MT5 sites makes the count 4. Change `== 2` to `== 4` under the intent-change rule with a new dated `# 2026-12-01 Phase 263 ...` note beside the 2026-11-28 one; the pin must still fail on a fifth site. `_mark_read_at = _utc_now()` count stays 4. Measured: `grep -rn "_write_nav_mark_for_this_derive\|_nav_mark_written_early" tests/` finds no other pin than `:476-477` outside `tests/test_nav_mark_before_refusal.py`. Also run `tests/test_job_worker_deribit.py::test_no_per_account_dispatch_flag_source_scan` (anchored on the exact line `'        if venue == "deribit":'`, 8-space indent).

---

### `tests/test_okx_sparse_first_mark.py` (new, SC-3) (test, transform with real combine)

**Analog:** `tests/test_okx_reach_guard.py` (exact). Import its helpers rather than redefining them (it is a shared harness; import is read-only use).

**Imports** (`test_okx_reach_guard.py:55-79`): `from tests.test_okx_reach_guard import _BoundsDb, _derive_with_real_combine, _funding, _realized, _day, _STORED, REACH_DAYS, _old_funding_inputs` plus `from tests.test_nav_marks_derive_apply import KEY, STRATEGY, seed_mark`, and the autouse writer re-bind:
```python
from tests.test_nav_marks_writer import (  # noqa: F401  (autouse: re-binds the real writer)
    _real_marks_writer,
    route_marks,
)
```

**Derive harness to reuse** (`:155-222`, `_derive_with_real_combine(db, *, venue, realized, funding, now, equity=100000.0, stored_marks=False)`): REAL `combine_realized_and_funding` (D-03), funding patched for `venue` only, `_utc_now` patched to `now`, `read_key_marks` returns `[]` unless `stored_marks=True`. The derive's mark read then sees what `seed_mark(db, ...)` seeded.

**Nightly marked scaffold to copy as `_sparse(first_back, evidence, record_on_reach)`** (`:457-481`, `_derive_nightly_marked`):
```python
    now = datetime.now(timezone.utc)
    today = now.date()
    realized, funding = _old_funding_inputs("okx", today)
    funding.append(_funding(_day(today, REACH_DAYS), -0.5))   # the sparse arm must NOT have this (no record on the reach day)
    db = _BoundsDb()
    first = _day(today, first_back)
    db.csv[(STRATEGY, first)] = _STORED
    nav = 100000.0
    seed_mark(db, first, nav)
    for back in range(first_back - 1 - gap_after_first, 0, -1):
        nav += 10.0
        seed_mark(db, _day(today, back), nav)
    result = await _derive_with_real_combine(db, venue="okx", realized=realized, funding=funding, now=now, stored_marks=True)
    assert result.outcome == DispatchOutcome.DONE, result.error_message
```
Sparse arm needs: raw funding strictly BEFORE the reach only (e.g. today-113), bills from today-30 (so no record in `[reach, first_record)`), first mark at reach+33/+3/+1 (today-60/-90/-92), stored row on the first mark day. Assert `(STRATEGY, first) in db.csv` and value equals the mark's own step. Drop `_old_funding_inputs`' in-reach funding (today-88) and its realized rows older than today-30 for this arm, or the arm is vacuous (RESEARCH Pitfall 4: capture the 262-code RED first and keep it verbatim).

**Oracle rule to keep** (`test_okx_reach_guard.py:36-40`): dates typed from today minus a LITERAL 93; every expected in-reach day at least 5 days inside; comparisons `>=`, so a UTC midnight can only move the derive's reach later.

**Guard arms (stay GREEN on 262 code):** evidence absent (no funding before reach: GC1-01 outcome kept, row deleted); a funding record ON the reach day (no injection); first mark on or before the reach (R2 case unchanged).

**Must stay green** (named in CONTEXT): `TestNightlyFirstMarkRow` (`test_okx_reach_guard.py:484-500`, `test_the_first_mark_row_survives_the_reach_reaching_it` parametrized `[REACH_DAYS + 7, REACH_DAYS + 1, REACH_DAYS]`, and `test_a_stale_gap_row_after_an_old_first_mark_is_deleted`), `TestMarkedDeriveKeepsTheFirstMarkRow` (`:396-438`), `test_a_stale_realized_row_inside_the_marked_span_is_deleted` (`tests/test_nav_marks_derive_apply.py:331-356`), and the three GC1-01 arms in `tests/test_tiny_base_reconcile.py` (`test_key_leading_edge_stale_rows_are_deleted` `:197`, `test_strategy_leading_edge_stale_rows_are_deleted` `:239`, `test_key_under_two_measured_days_clears_the_marked_era` `:284`). The leading-edge fixtures (`LEAD_REALIZED`, `LEAD_MARKS`, March 2026, funding patched to `[]`) are exactly the population the evidence gate (condition 3) exists to exclude.

**Do not edit** `test_okx_reach_guard.py:280` (`assert upserted[0] == _day(today, 88)`): it pins D-02 and is what rejects a combiner-level injection.

**PROOF-01 neuters:** N1 force the call off (`if False and venue == "okx"`) -> sparse arms RED. N2 delete only condition 3 -> the three GC1-01 arms above RED (RESEARCH measured `3 failed, 64 passed`). N3 delete only condition 2 -> an arm with realized days before S expecting no extra zero rows goes RED.

---

### `tests/test_okx_composite_reach.py` (new, SC-2) (test, request-response over a stateful fake)

**Analog:** `tests/test_stitch_composite_job.py` harness (role-match) and `tests/test_nav_marks_derive_apply.py:94-153` for the stateful csv fake.

**Why a private copy:** the stitch harness's `_FakeQuery.delete()` records only `(table, eqs)` and its `gte/lte/lt/gt/in_` return `self` without bounds (`test_stitch_composite_job.py:157-172` region; `lt`/`gt`/`in_` stubs at `:160-170`), and `_FakeSupabase` holds no `csv_daily_returns` state (`:269-349`). `_CsvDelete` (`test_nav_marks_derive_apply.py:94-133`) honours `eq/gte/lte/in_` but not `lt/gt`. So write a private stateful fake whose delete honours all six: copy `_CsvDelete.execute`'s filter list and add `lt`/`gt`:
```python
    def execute(self) -> Any:
        sid = self._eq["strategy_id"]
        gone = [
            (s, d) for (s, d) in list(self._db.csv)
            if s == sid
            and (self._gte is None or d >= self._gte)
            and (self._lte is None or d <= self._lte)
            and (self._in is None or d in self._in)
            # 263: add `self._lt is None or d < self._lt` and `self._gt is None or d > self._gt`
        ]
        for k in gone:
            del self._db.csv[k]
        self._db.csv_deletes.append({"strategy_id": sid, "days": sorted(d for _, d in gone)})
        return MagicMock(data=[], count=len(gone))
```

**Harness pieces to import or copy** (from `tests/test_stitch_composite_job.py`): `_member(seq, window_start, window_end)` (`:352-359`), `_ctx("okx")` (`:362-368`), `_returns(pairs)` (`:382`), `_apply(patchers)` (`:387`), `_ccxt_realized(day, pnl)` / `_ccxt_funding(day, amount)` (`:400-421`), `_ccxt_fetch_patches(realized=..., funding=..., ...)` (`:424-486`, patches `services.funding_fetch.fetch_funding_okx` with the SAME funding for all three ccxt venues), `_deribit_patches(fake, combine_returns=[...], has_option_activity=..., preflight_side_effect=[_ctx("okx"), ...])` (`:489-575`; used even for an all-ccxt composite because it patches `get_supabase`, `db_execute`, `_allocator_key_preflight`, the benchmark read and the analytics runner).

**Usage composition to copy** (`test_ccxt_member_degrades_not_permanent_fail`, `:2306-2342`):
```python
    fake = _FakeSupabase(members=[_member(1, "2024-01-01", "2024-02-01"), _member(2, "2024-02-01", None)])
    with _apply(_deribit_patches(
        fake, combine_returns=[(m1, {})], has_option_activity=True,
        preflight_side_effect=[_ctx("deribit"), _ctx("bybit")],
    ) + _ccxt_fetch_patches(flows_raise=NavReconstructionError("...") )):
        result = await run_stitch_composite_job({"strategy_id": _STRATEGY_ID})
    assert result.outcome == DispatchOutcome.DONE
```
and the upsert readback (`:2336-2342`, and `:883-908`):
```python
    written_dates = {r["date"] for table, payload, _ in fake.upserts
                     if table == "csv_daily_returns" and isinstance(payload, list) for r in payload}
```
Route `csv_daily_returns` to the private stateful csv fake by wrapping the fake's `table(name)`; keep the rest of `_FakeSupabase` untouched. Because that routing sends csv writes to the private fake, read the upserted rows back from the private fake's `csv` state and `csv_deletes` (NOT from `fake.upserts`, which will no longer see `csv_daily_returns` upserts); the `fake.upserts` readback excerpt above is the form used by the existing shared tests and only applies when csv is not re-routed. Pick one per test.

**Date typing:** the member's reach clock is `datetime.now(timezone.utc)` directly inside `_reconstruct_ccxt_member` (`:15075`, no `_utc_now` seam), so type dates as today minus a literal 93, as `test_okx_reach_guard.py:36-40` does. The OKX realized fixture is a real daily-pnl record (`test_okx_reach_guard.py:103-115`, `_realized(venue, day, pnl)`), but note `_ccxt_realized` in the stitch file hardcodes `"exchange": "bybit"`; use the reach-guard `_realized("okx", ...)` for an OKX member.

**Arms and neuters:** as RESEARCH Pattern 1 (A bound, B preserve `lt`, C gap delete, D non-OKX regression, E `gt`). Neuters N1..N4 listed there, each from a `cp` backup with silent `cmp`.

---

### SC-1 SQL kit and lane gate (new, untracked) (data repair, batch)

**No tracked code analog** (262's kit was untracked and is gone). Prose lineage: `.planning/phases/262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored/262-02-SUMMARY.md` (guards, the `float8send` lesson, lines 64-72). Use 263-RESEARCH.md "What 262 plan 02's guarded transaction looked like" as the structure.

**Marker-first shape to mirror** (`scripts/restore-test-from-baseline.sh`, `refuse_wrong_database`, ~`:1033`):
```bash
  marker=$(psqlt -c "SELECT shobj_description(oid, 'pg_database') AS which_database
  FROM pg_database WHERE datname = current_database();" 2>"$RESTORE_OUT_DIR/marker.err") || rc=$?
  ...
  if [ -z "$marker" ]; then
    fail "the database identity marker is NULL. Re-set the COMMENT ON DATABASE marker before writing ..."
```
Inside the DO block the same check is `RAISE EXCEPTION` unless the comment names the expected database; stderr is never echoed (it can name host and user; public log).

**Lane runner contract** (`scripts/pg-lane/README.md` "CLI contract"):
```bash
bash scripts/pg-lane/run.sh --workdir <scratch-dir> --apply <file.sql> [<file.sql> ...] [--post-apply <file.sql>] --gate <gate.sql>
```
`--workdir` must be a fresh empty directory; exit `3` means a gate `RAISE EXCEPTION` under `ON_ERROR_STOP=1`. Fixture stand-ins live in `scripts/pg-lane/fixtures/` (`01-fixture-core.sql` ...). The lane fixture must hold values NOT round-trippable at 15 digits and a `key_inputs` payload shaped like the real jsonb (`unit_segments`), per RESEARCH.

**Excerpts that matter (cited, not copied from a file):** compare floats by `float8send(daily_return)` bytes, never `::text`; `SET LOCAL extra_float_digits = 3` before building any segment JSON; stamp `updated_at` (no trigger); join target values to a strategy row after asserting the three strategies are bit-equal; assert `GET DIAGNOSTICS ... ROW_COUNT = 72` then 72 rows bit-equal. The kit and capture files stay untracked: they carry ids.

---

## Shared Patterns

### Tracked-source and re-anchoring
**Apply to:** every plan that edits `services/job_worker.py`.
Phase 261 edits `_read_stored_unit_segments`, `_key_binding`, `_unit_segments_payload`, `_book_switched_series`, `_switched_key_usd` and the strategy-mode prestamp (`job_worker.py:13093-13121`). Every hunk above sits outside those. Anchor by SYMBOL (`_write_nav_mark_for_this_derive`, `_nav_mark_written_early`, `_okx_bills_reach_day`, `_reconstruct_ccxt_member`, `_reconcile_full_delete`, `_reconcile_gap_delete`, `apply_marks(`) and re-measure lines after 261 merges.

### The OKX reach, one source
**Source:** `_okx_bills_reach_day` (`job_worker.py:6092-6103`).
**Apply to:** SC-2 member kwarg, SC-2 persist floor, SC-3 helper call. Never a second date expression. Clock: member and persist use their own `datetime.now(timezone.utc)`; SC-3 uses `_utc_now()`.

### DB-call wrapper
**Source:** `db_execute(lambda: ...)` closures throughout `job_worker.py` (e.g. `:11274-11276`, `:16427`, `:16461`).
**Apply to:** every new Supabase statement. Tests patch it with `AsyncMock(side_effect=lambda fn: fn())` (`test_okx_reach_guard.py:212`).

### Mark writer contract (SC-4)
**Source:** `_write_nav_mark_for_this_derive` (`:7747`) and `write_nav_mark` (spied in tests). A DATABASE error on the write bubbles (the worker retries); a refused read stores nothing, sets `_nav_mark_refusal`, never fails the derive; mark label rule `api_key_nav_marks_label_chk` ties `mark_day` to `marked_at - 1 day`, so a past day cannot be re-marked.
**Apply to:** both new early calls and all SC-4 arms.

### Test oracle and proof discipline
**Source:** `tests/test_nav_mark_before_refusal.py` docstring lines 31-45, `tests/test_okx_reach_guard.py` docstring lines 36-52.
**Apply to:** all three new test files. Expected dates/marks typed as literals, never read back from the helper under test; a PROOF-01 table (id, guard, neuter, arms that go RED) in each module docstring; neuter from a byte backup (`cp` back, `cmp` silent), GREEN, recorded verbatim in the SUMMARY. A private copy of a shared harness is allowed, editing one is not.

### Census edits carry a dated note
**Source:** `tests/test_nav_marks_reads.py:473-477` (262-03). **Apply to:** the `== 2` to `== 4` change and any other intent-bearing census line.

### Gates for the PR
From `analytics-service/`: quick set `pytest tests/test_okx_composite_reach.py tests/test_okx_sparse_first_mark.py tests/test_nav_mark_before_refusal_venues.py tests/test_okx_reach_guard.py tests/test_nav_marks_derive_apply.py tests/test_tiny_base_reconcile.py tests/test_nav_mark_before_refusal.py tests/test_nav_marks_reads.py -q`; mypy strict `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`. pytest only from `analytics-service/`; grep logs with `grep -a`; no worktree venv exists (use the main checkout's interpreter by absolute path and assert `services.__file__` points into the worktree).

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| SC-1 guarded SQL kit and lane gate | data repair | batch (one guarded transaction on PROD) | 262's kit was untracked and deleted; only prose (262-02-SUMMARY.md) and the marker-check shape in `scripts/restore-test-from-baseline.sh` survive. Build from RESEARCH "What 262 plan 02's guarded transaction looked like", prove on `scripts/pg-lane/run.sh`, send the exact write plan to the coordinator BEFORE the run. |

## Metadata

**Analog search scope:** `services/job_worker.py`, `services/broker_dailies.py`, `services/nav_marks_apply.py`, `tests/` (nav-marks, OKX reach, stitch composite, tiny-base, MT5, Deribit), `scripts/pg-lane/`, `scripts/restore-test-from-baseline.sh`, `.planning/phases/262-*`.
**Files read this pass:** about 14, plus targeted greps. `job_worker.py` (20,966 lines) read by non-overlapping ranges only.
**Not re-read (carried from RESEARCH, re-verify before writing arms):** MT5 clock-gate sites `:9872`, `:9950` (the gate comment near `:9769-9773` confirms the "refuses before anything is written" decision).
**Pattern extraction date:** 2026-12-01
