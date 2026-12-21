---
phase: 300-outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic
plan: 04
subsystem: analytics-service derive (Bybit ccxt writer), test gates
tags: [bybit, nav-marks, freeze, helper-gates, key_inputs-anchor, regression-net, mypy]

requires:
  - phase: 300-01
    provides: "_realized_era_frozen_at_first_mark, the _combine_* locals, the Bybit derive harnesses and the Fraction oracle"
provides:
  - "helper arm gates (9), fallback gates (4), the count-only log-line gate and the id-17 trailing-mark anchor gate (3 arms)"
  - "PROOF-01 docstring rows N1 (third command), N2, N8-N12, N14 (second command), N16-N18 in the test module"
  - "the regression-net, base-sha and mypy readings for plan 03 to cite"
affects: [300-03, 300-02, 301-UTAMARK]

actuals:
  tokens: 24000
  tasks: 2
  commits: 2

plan_head_before: 8d34788b9
plan_head_after: 7c5671136870b71566fd48a13663d7483a4f62b8

tech-stack:
  added: []
  patterns:
    - "A pure helper is gated arm by arm through the module attribute inside the test body, so the test module still imports on a base sha that lacks the helper"
    - "A derive state a fixture cannot produce by arithmetic is stated outright as {day: (nav, open_pnl)} marks on the one shared harness"

key-files:
  created: []
  modified:
    - analytics-service/tests/test_bybit_first_mark_freeze.py

key-decisions:
  - "No production code changed in this plan: no gate showed a defect in plan 01's code"
  - "The harness gained two parameters, marks= (explicit stored marks) and marked_equity= (the label-day read's refusal token), not a second harness"
  - "PROOF-01 rows added here use plan 300-03's table ids; plan 01's own spot-check numbers N2-N5 are mapped to them in the docstring"

requirements-completed: [PROOF-01]

duration: 55min
completed: 2026-12-20
status: complete

coverage:
  - id: D1
    description: "The helper cuts at S inclusive, moves in exactly the rule-10 flow, appends the quiet-S zero record only when S is quiet and something is dated after it, anchors on nav - open_pnl and never mutates its inputs"
    requirement: PROOF-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_the_helper_cuts_at_the_first_mark_inclusive"
        status: pass
    human_judgment: false
  - id: D2
    description: "An unusable first-mark wallet or an empty era leaves the derive on today's live combine call, with a log line carrying a closed token and an ISO day only; the completion line still reports the full counts after a freeze"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_the_freeze_falls_back_to_the_live_call"
        status: pass
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_the_freeze_log_line_carries_counts_and_an_iso_day_only"
        status: pass
    human_judgment: false
  - id: D3
    description: "In id-17's refused-mark state a key composes with no out_of_window_flow and its key_inputs anchor is the one today's code writes from the live read"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day"
        status: pass
    human_judgment: false
  - id: D4
    description: "The nine existing pins on the shared derive block pass unedited and mypy strict is clean"
    requirement: PROOF-01
    verification:
      - kind: other
        ref: "pytest of the ten-file regression net (538 passed) and mypy --strict (Success)"
        status: pass
    human_judgment: false
---

# Phase 300 Plan 04: Helper, fallback, log and trailing-mark gates Summary

**The freeze helper's own contract, its fallbacks to the live call, its count-only log lines and id-17's refused-mark `key_inputs` anchor are gated on plan 01's committed code; the nine pins on the shared derive block pass unedited and mypy strict is clean. No production code changed.**

## Accomplishments

- `test_the_helper_cuts_at_the_first_mark_inclusive` (9 arms) calls `services.job_worker._realized_era_frozen_at_first_mark` directly on fixed ISO dates. Arms: `record-on-S-kept`, `funding-on-S-kept`, `flow-on-S-kept`, `after-S-cut`, `flow-on-S+1-before-read-moved-in`, `quiet-S-gets-a-zero-record`, `nothing-after-S-no-zero-record`, `inputs-unmutated`, `account-balance-is-the-wallet`. The record-on-S arm checks the kept record's own amount, because a `< S` cut still holds a quiet-S zero record dated S.
- `test_the_freeze_falls_back_to_the_live_call` (`wallet-dust`, `wallet-nonfinite`, `wallet-negative`, `no-realized-era`): the helper returns the closed token, and for the two states a stored mark can reach (`wallet-dust`, `no-realized-era`) the real derive is run and its combine spy is shown to get the live inputs (the whole record and funding lists, the live wallet, `balance_error` False, the full flows) with one WARNING whose `record.args` are `(token, first_mark_day)`.
- `test_the_freeze_log_line_carries_counts_and_an_iso_day_only`: a frozen and a fallback derive, non-empty matched sets first, then ints / ISO day / closed token only (no float, no key or user id), then the key-mode completion line `realized=20 funding=3` equal to the fixture's full counts (rows after S included).
- `test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day` (`trailing-live-sound`, `trailing-live-read-failed`, `trailing-live-dust`): marks stored 2026-03-17 to 2026-03-19, the label day 2026-03-21 refused as `uta_wallet_mismatch` through a patch of `services.equity_reconstruction.read_marked_equity_usd`. Every arm first asserts the state is real (DONE, no mark on the label day, `marks_trailing_since == 2026-03-20`, the typed `nav_mark_refusal`).
- The shared harness (`_derive_bybit_key`, `_derive_bybit_strategy`) gained `marks=` and `marked_equity=`; no second harness.

## Task Commits

1. **Task 1: helper arms, fallbacks, log lines** - `045134500` (test)
2. **Task 2: trailing-mark anchor gate** - `7c5671136` (test)

## Gate GREEN lines

- Task 1 verify (`-k "helper_cuts or falls_back or log_line"`): `14 passed, 18 deselected in 5.11s` (9 + 4 + 1).
- Task 2 verify (`-k trails_the_label_day`): `3 passed, 32 deselected in 5.09s`.
- Whole new file: `35 passed` (32 before Task 2, plus 3).

## The sound arm's composed `degrade_reasons`

`[]` (read off `compose_curve(..., venue="bybit")` for `trailing-live-sound`; the anchor was `110205.0` = the 2026-03-19 mark, no null reason, `marks_trailing_since` `2026-03-20`, live wallet `5200.0`). `stale_mark_carry` is not present.

## Base-sha reading (the fix's code swapped out for `fe0bba4b5`'s `job_worker.py`)

Command (the swap was a byte backup `cp`'d back, never git checkout/restore/stash):

```
git show fe0bba4b5dcebc77a4d00a4dbde866c56d076115:analytics-service/services/job_worker.py > analytics-service/services/job_worker.py
cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k trails_the_label_day
```

Result, verbatim:

```
E           AssertionError: ['out_of_window_flow']
E           assert 'out_of_window_flow' not in ['out_of_window_flow']
tests/test_bybit_first_mark_freeze.py:983: AssertionError
FAILED tests/test_bybit_first_mark_freeze.py::test_the_key_inputs_anchor_is_todays_when_the_last_mark_trails_the_label_day[trailing-live-sound]
1 failed, 2 passed, 32 deselected in 5.05s
```

`[trailing-live-sound]` RED on `out_of_window_flow` (its pre-fix RED), `[trailing-live-read-failed]` and `[trailing-live-dust]` GREEN: the two anchor arms pin behaviour the freeze does not move. Restore: `cp` of the backup, then `cmp` of the backup against `analytics-service/services/job_worker.py` printed nothing and exited 0. `git status --porcelain -- analytics-service` showed only the test file afterwards.

## Regression net (ten files, pins unedited)

```
538 passed, 91 warnings in 13.43s
```

Files: `test_bybit_first_mark_freeze`, `test_nav_marks_l4_read`, `test_nav_marks_derive_apply`, `test_nav_marks_compose_roundtrip`, `test_okx_reach_guard`, `test_derive_broker_dailies_dualmode`, `test_nav_marks_bybit_uta`, `test_nav_marks_refusal_record`, `test_nav_marks_apply`, `test_allocator_equity_inception`. `git diff --quiet fe0bba4b5 --` on the nine pin files exited 0. No pin went RED, so the stop rule did not fire.

## mypy

`.venv/bin/python -m mypy --strict --follow-imports=silent --config-file=pyproject.toml --cache-dir=/dev/null services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` printed `Success: no issues found in 152 source files`.

## Neuter spot-checks (informal; plan 03 records the formal PROOF-01 run)

Each edit was applied to `job_worker.py`, restored from the byte backup and `cmp`-checked silent. Results by plan 03's ids:

| id | edit | RED |
|----|------|-----|
| N2 | drop the quiet-S append | `[quiet-S-gets-a-zero-record]`, `[inputs-unmutated]` |
| N8 | drop the finite/dust wallet check | `[wallet-dust]`, `[wallet-nonfinite]`, `[wallet-negative]` |
| N9 | drop the empty-era check | `[no-realized-era]` |
| N10 | `day > s_day` -> `day >= s_day` | `[record-on-S-kept]` first, plus four more helper arms |
| N11 | `realized[:] = kept_realized` before the return | `[inputs-unmutated]` only |
| N12 | the info line also logs `account_balance` | the log test, its `float 110158.0` line |
| N14 | `wallet = float(first_mark.nav)` | `[account-balance-is-the-wallet]` only |
| N16 | also `equity = _combine_balance` | `[trailing-live-dust]` only |
| N17 | also `balance_error = False` | `[trailing-live-read-failed]`, `[trailing-live-dust]` |
| N18 | also rebind `realized` and `funding` | the log test, `realized=16 funding=2` against the fixture's `realized=20 funding=3` |
| (control) | `balance_error = False` alone | all 3 trailing arms GREEN: invisible here, as T-300-04 states |

N12 needs both halves of its edit (a placeholder and its argument); one half alone is a formatting error, not the pinned form.

## Deviations from Plan

None - plan executed exactly as written. Two notes, neither a deviation:

- The plan's `wallet-dust` fallback derive and the no-era derive state their first marks outright (`marks=`), because the fixture's own arithmetic cannot produce a mark whose wallet equals the dust floor or a first mark before the account's first record. Both derives complete DONE, so the combine call recorded is the one the derive actually ran.
- The docstring ids follow plan 300-03's table. Plan 01's spot-check numbers N2 to N5 differ (its N2 is 03's N14, its N4 is 03's N2); the docstring maps them in two lines so the module no longer reads as two N2s.

**Total deviations:** 0.

## Production code

No change to `analytics-service/services/job_worker.py` in this plan: `cmp` against its pre-plan byte backup is silent. No gate or pin showed a defect in plan 01's code.

## Issues Encountered

None. The `trailing-live-*` arms and the helper arms passed on first run on plan 01's code; the only fix in the work was a test-side one: the `inputs-unmutated` arm first assumed a moved-in flow and a quiet-S zero record could be built in one scenario, but a moved-in flow dates `S`, so no zero record is appended. The arm now runs two scenarios.

## Known Stubs

None.

## Threat Flags

None. The new tests add no endpoint, schema or file access; fixtures are synthetic round amounts on fixed 2026-03 dates (T-300-02), no install (T-300-SC). Home-directory prefixes in pasted lines: none were present, no `<home>` substitution was needed.

## Self-Check: PASSED

- `analytics-service/tests/test_bybit_first_mark_freeze.py` exists; greps: `uta_wallet_mismatch` >= 1, `trailing-live-dust` >= 1, `derive_broker_dailies: upserted` 2, the freeze-line prefix 1, the literal `caplog.set_level(...)` 2.
- Commits `045134500` and `7c5671136` are ancestors of HEAD; `git rev-list --count 8d34788b9..HEAD` was 2 before this SUMMARY commit.
- `git status --porcelain -- analytics-service` printed nothing after the final test commit.

---
*Phase: 300-outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic*
*Completed: 2026-12-20*
