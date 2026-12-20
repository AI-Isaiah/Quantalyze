---
phase: 300-outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic
plan: 01
subsystem: analytics-service derive (Bybit ccxt writer)
tags: [bybit, nav-marks, derive_broker_dailies, out_of_window_flow, freeze]

requires:
  - phase: 167.2.1.1.1 NAVMTM
    provides: nav_marks_apply rule 3 (the first marked day's base cannot move between derives), rule 10 (placed_flow_instants)
  - phase: 254
    provides: the opening-eve deposit exemption in replay_key_equity (untouched)
provides:
  - "_realized_era_frozen_at_first_mark and the Bybit-gated freeze before the single ccxt combine call in run_derive_broker_dailies_job (key mode and strategy mode)"
  - "tests/test_bybit_first_mark_freeze.py: tracer, invariance and placement gates, the shared fixture, the Fraction oracle and both Bybit derive harnesses"
affects: [300-04, 300-02, 300-03, 301-UTAMARK]

actuals:
  tokens: 9700
  tasks: 2
  commits: 2

plan_head_before: 17e5ec9d344e9d30609091e155968fd915d86f39
plan_head_after: 0748047aa689b3f2792dd20ecbffd2256d6fefe9

tech-stack:
  added: []
  patterns:
    - "Frozen combine inputs reach the combine through fresh _combine_* locals; no live derive variable is rebound"
    - "Forward exact (Fraction) oracle for a ccxt account: L(d) = L(d-1) + P_d + F_d, r_d = P_d / L(d-1), stored mark = level + constant open profit"

key-files:
  created:
    - analytics-service/tests/test_bybit_first_mark_freeze.py
  modified:
    - analytics-service/services/job_worker.py

key-decisions:
  - "Helper is a module-level pure function beside _ccxt_full_history_verdict (decision 1)"
  - "Frozen call passes balance_error=False and open_unrealized_usd=0.0 (decisions 2, 3)"
  - "full_history is computed once from the FULL lists and used by whichever call runs (decision 4)"
  - "Unusable wallet and empty era return closed log-only tokens and keep today's live call (decisions 5, 6, 8)"
  - "Quiet S appends one zero daily_pnl record dated S (decision 7)"

requirements-completed: [PROOF-01]

coverage:
  - id: D1
    description: "A Bybit key whose live wallet shrinks after its first stored mark composes with no out_of_window_flow, its first stored return day is D0 + 1 and the D0 deposit is the 254 opening eve"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_out_of_window_flow_is_gone_when_the_live_wallet_converts_after_the_first_mark"
        status: pass
    human_judgment: false
  - id: D2
    description: "Rows dated on or before S (seam row included) equal an exact forward oracle and are byte-equal across live wallets, in key mode and strategy mode, including a failed live read and a quiet S"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_pre_mark_rows_ignore_the_live_wallet"
        status: pass
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_pre_mark_rows_are_byte_equal_across_live_wallets"
        status: pass
    human_judgment: false
  - id: D3
    description: "A flow dated S, or S+1 and made before the first mark's read, is counted on S exactly as the apply counts it; a flow made after the read stays on S+1"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_flow_on_or_after_the_first_mark_is_placed_as_the_apply_places_it"
        status: pass
    human_judgment: false
  - id: D4
    description: "The founder-ruled rule files are byte-identical to the planning base sha and the inception pins pass"
    requirement: PROOF-01
    verification:
      - kind: other
        ref: "git diff --quiet fe0bba4b5 -- allocator_equity_derive.py nav_marks_apply.py nav_twr.py transforms.py broker_dailies.py exchange.py tests/test_allocator_equity_inception.py (exit 0)"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_inception.py (54 passed)"
        status: pass
    human_judgment: false

duration: 70min
completed: 2026-12-20
status: complete
---

# Phase 300 Plan 01: The Bybit pre-mark freeze Summary

**Once a Bybit key has a stored NAV mark, the derive rolls its realized era (records, funding and flows through the first mark day S) from that mark's own wallet `nav - open_pnl`, never from the live wallet, so a wallet that shrank after S no longer NaN's the early days or pushes the opening deposit out of window.**

## Performance

- **Duration:** about 70 min
- **Started:** 2026-12-20T11:55Z (approx.)
- **Completed:** 2026-12-20T13:02Z
- **Tasks:** 2
- **Files modified:** 2 (`services/job_worker.py`, new `tests/test_bybit_first_mark_freeze.py`)

## Accomplishments

- `_FrozenRealizedEra` and `_realized_era_frozen_at_first_mark` (`services/job_worker.py`, beside `_ccxt_full_history_verdict`): a pure helper that keeps every record, funding row and flow dated on or before S, adds the rule-10 flow through `placed_flow_instants`, appends one zero-P&L record on a quiet S, and returns the first mark's wallet as the base. Two closed log-only tokens name the fallbacks (`first_mark_wallet_unusable`, `no_realized_era_before_first_mark`); the live call then runs unchanged.
- The Bybit-gated call site in `run_derive_broker_dailies_job`'s non-switched `else:` arm, immediately before the single ccxt `combine_realized_and_funding` call, which serves key mode and strategy mode. The combine takes fresh `_combine_*` locals; `equity`, `external_flows`, `realized`, `funding`, `balance_error`, `open_unrealized_usd` and `_event_flow_instants` are never rebound or mutated.
- 18 gates in `tests/test_bybit_first_mark_freeze.py` that run the real derive (real combine behind a recording spy, real flow converter, real marks apply, real allocator compose, real `replay_key_equity`).

## Task Commits

1. **Task 1: tracer and the fix** - `6c5d91b3d` (fix)
2. **Task 2: invariance and placement gates** - `0748047aa` (test)

**Plan metadata:** the SUMMARY commit follows this file (docs).

## The tracer, verbatim

Pre-fix RED (the test file existed, `job_worker.py` unchanged; first assertion names the reason):

```
E       AssertionError: ['out_of_window_flow']
E       assert 'out_of_window_flow' not in ['out_of_window_flow']
tests/test_bybit_first_mark_freeze.py:379: AssertionError
FAILED tests/test_bybit_first_mark_freeze.py::test_out_of_window_flow_is_gone_when_the_live_wallet_converts_after_the_first_mark
1 failed in 4.93s
```

On that pre-fix code the key's first stored return day was 2026-03-06 (D0 is 2026-03-02, so four days after the opening deposit), with the live wallet at 5200.0 against a true level of 110200.0.

GREEN after the fix: `1 passed, 17 deselected in 5.14s` (the verify command; the first GREEN run read `1 passed in 4.88s`).

## Verification lines

- Task 2 verify (`-k "pre_mark_rows or flow_on"`): `17 passed, 1 deselected in 5.19s` (6 arms x 2 modes + 2 byte-equal + 3 placement).
- Inception pins, unedited: `54 passed in 4.96s`.
- Whole new file plus inception: `72 passed in 5.35s`.
- mypy strict (CI form plus `--cache-dir=/dev/null`): `Success: no issues found in 152 source files`.
- Sanity run on the neighbouring suites (the regression net itself is plan 04's): `tests/test_allocator_equity_inception.py tests/test_nav_marks_l4_read.py tests/test_derive_broker_dailies_dualmode.py tests/test_nav_marks_derive_apply.py tests/test_nav_marks_compose_roundtrip.py tests/test_okx_reach_guard.py` gave `371 passed`.
- `git diff --name-only fe0bba4b5 -- analytics-service` lists exactly `services/job_worker.py` and `tests/test_bybit_first_mark_freeze.py`; `git diff --quiet fe0bba4b5 -- <the seven rule files and the inception pin file>` exits 0.
- Acceptance greps: `def _realized_era_frozen_at_first_mark` 1, `placed_flow_instants` 3 (import, call, docstring), `account_balance=_combine_balance` 1, `"derive_broker_dailies: bybit realized era` 2.

## Decisions as implemented

1. Module-level pure helper beside `_ccxt_full_history_verdict`; the PROD-read replay of plan 03 can call the shipped helper.
2. The frozen call passes `balance_error=False`.
3. The frozen call passes `open_unrealized_usd=0.0` (the first mark's wallet already excludes open profit).
4. `_combine_full_history` is computed once from the FULL `realized` and `funding` lists, before the Bybit block, and the same value goes to whichever call runs.
5. A first-mark wallet that is non-finite or `<= DUST_NAV_FLOOR` returns `first_mark_wallet_unusable`; the live call runs; nothing is substituted.
6. Nothing dated on or before S returns `no_realized_era_before_first_mark`; the live call runs. A row whose day cannot be read is kept (reaches the combine as today) but does not count as dated.
7. Quiet S: one zero-P&L record dated S, built through `funding_rows_to_daily_pnl_records` so its keys are exactly the funding-record keys, appended only when nothing kept is dated S and some input is dated after S.
8. The two tokens are log text only, never stored, not degrade reasons.
9. `_reconstruct_ccxt_member` (the composite member) has the same live-anchor shape and is NOT changed. Recorded for the orchestrator (plan 03 carries it): a stitched strategy with a Bybit member that has stored marks would still roll its era from the live wallet.

Log lines (format binding for plan 04's `test_the_freeze_log_line_carries_counts_and_an_iso_day_only`), both on `quantalyze.analytics.job_worker`, lazy %-style args:

- warning: `"derive_broker_dailies: bybit realized era not frozen, the live call runs (token=%s first_mark_day=%s)"`, args `(token, S)`. The string is split across two adjacent literals; the pinned prefix `derive_broker_dailies: bybit realized era` sits whole in the first fragment.
- info: `"derive_broker_dailies: bybit realized era frozen at the first mark (first_mark_day=%s records_kept=%d records_after=%d flows_kept=%d)"`, args `(S, int, int, int)`. `records_kept` is the number of realized records in the frozen era (including a quiet-S zero record); `records_after` is the number of live realized records dated after S, counted with `_funding_iso_day`; `flows_kept` is the number of flows handed to the frozen combine (including the rule-10 moved-in flow).

## Harness and fixture names plans 04 and 02 reuse (all in `tests/test_bybit_first_mark_freeze.py`)

- `Fixture` (frozen dataclass: `pnl`, `funding`, `deposits` as `(day, hour, minute, amount)`, `first_mark=S`, `last_mark=LABEL`). Raw shapes: `realized_records()`, `funding_rows()`, `unified_rows()`. Oracle: `placed_flows()`, `day_pnl(day)`, `levels(through)`, `returns(through)`, `mark(day)`, `seam_return()`, `pre_mark_rows()`, all `Fraction`.
- `standard_fixture(*, extra_deposits=())`, `quiet_s_fixture()`. Calendar constants `D0 D3 S LABEL OPEN_PNL CONVERSION KEY USER`; helpers `_day(offset, base=D0)`, `_days(first, last)`, `_ms(day, hour, minute)`.
- `seed_marks(db, fx, mark_days=None)`: one mark per day, `nav = level + 25`, open profit 25, venue bybit; `mark_days=None` means S through LABEL (plan 04's trailing-mark arms pass their own list).
- `_derive_bybit_key(fx, *, live_wallet, live_read_failed=False, mark_days=None, now_day=None) -> DeriveRun` and `_derive_bybit_strategy(...)` with the same parameters. `live_wallet` is what `fetch_account_equity_and_upnl_usd` returns (`None` with `live_read_failed=True` is a failed read). `DeriveRun` holds `result`, `capture`, `db`, `combine_calls` (every real-combine call's `(args, kwargs)`) and `rows()`.
- `consistent_wallet(fx)`, `_derive_in_mode(mode, fx, **kw)`, `_rows_on_or_before_s(rows)`, `MODES`.

## PROOF-01 neuter table (spot-checked by this plan; plan 03 records the formal run)

Each neuter was applied to `job_worker.py`, the new file run, and `job_worker.py` restored with `cp` from a byte backup and checked with `cmp` (silent). Results, in file order:

| id | edit | RED |
|----|------|-----|
| N1 | `if venue == "bybit":` (the freeze block) -> `if False:` | 14 failed, 4 passed: the tracer first, then `[key-mode-conversion]`; `consistent` and `quiet-S` arms stay green (controls) |
| N2 | `wallet = float(first_mark.nav) - float(first_mark.open_pnl)` -> `wallet = float(first_mark.nav)` | 15 failed, 3 passed: `[key-mode-conversion]` first; the tracer and byte-equal stay green by construction; every placement arm RED |
| N3 | `if moved_in != 0.0:` -> `if False:` | 1 failed, 17 passed: only `flow-on-S+1-before-read` |
| N4 | `if not dated_on_s and dated_after:` -> `if False:` | 2 failed, 16 passed: `[key-mode-quiet-S]` and `[strategy-mode-quiet-S]` |
| N5 | `_combine_balance = _freeze_era.account_balance` -> `= equity` | 18 failed: the tracer first, byte-equal both modes included |

N2 is also the discrimination check for the wallet (`nav - open_pnl`) versus `nav`: a helper anchored on `nav` moves every pre-mark row.

## Deviations from Plan

None - plan executed exactly as written. Two small notes, neither a deviation:

- The first commit message was amended once, before anything else was built on it, to correct a wording slip (it called the oracle "Fraction-free"; it is a `Fraction` oracle). Hash `6c5d91b3d` is the amended one.
- The invariance test's id order is `[<mode>-<arm>]` (mode decorator innermost), so `[key-mode-conversion]` is the first arm of each mode as plan 03 expects.

**Total deviations:** 0.

## Issues Encountered

- `compose_curve` defaults its key to the module constant of `test_nav_marks_compose_roundtrip` (`key-k`); the new file passes `key=KEY` explicitly. Found on the first run, fixed in the test before the tracer was recorded RED.
- The compose curve shows marked NAV on mark days (the level plus the 25 open profit) and the realized level before S; the placement gate compares each side with the matching oracle.

## Known Stubs

None.

## Threat Flags

None. The only new log lines carry the ISO first-mark day, integer counts and a closed token (T-300-01); the fixtures hold synthetic round amounts and fixed 2026-03 dates only (T-300-02); no installs (T-300-SC); the rule files are byte-identical to the base sha (T-300-05).

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plan 04 (wave 2) can reuse the harness above and runs the regression net and mypy on this plan's committed code. The helper's name, the two log-line prefixes and the `_combine_*` local names are as the plan states.
- Not touched, to carry forward: `_reconstruct_ccxt_member` (composite member) keeps the live anchor; the anchor widening and `uta_wallet_mismatch` belong to Phase 301.
- STATE.md and ROADMAP.md were not touched, as instructed.

## Self-Check: PASSED

- `analytics-service/tests/test_bybit_first_mark_freeze.py` exists; `def _realized_era_frozen_at_first_mark` is in `analytics-service/services/job_worker.py`.
- Commits `6c5d91b3d` and `0748047aa` are ancestors of HEAD; `git rev-list --count 17e5ec9d3..HEAD` was 2 before this SUMMARY commit.

---
*Phase: 300-outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic*
*Completed: 2026-12-20*
