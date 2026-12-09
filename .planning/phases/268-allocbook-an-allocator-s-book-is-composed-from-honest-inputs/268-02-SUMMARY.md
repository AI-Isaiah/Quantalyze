---
phase: 268-allocbook-an-allocator-s-book-is-composed-from-honest-inputs
plan: 02
subsystem: analytics-service
tags: [allocator-equity, writer-basis, compose-job, debt-08, proof-01]

requires:
  - phase: 167.1.2.2.1
    provides: read_writer_basis (None for absent, ({}, {}) for empty), SFH-02 absent-stitched marker, WRITER_BASIS_VENUES
provides:
  - the compose job tells an empty-but-present writer basis from an absent one at its three call sites (empty_basis_keys)
  - an all-empty stitched basis-venue account raises writer_basis_absent_stitched with exact counts
  - a non-stitched basis-venue key with an empty basis raises the benign flag writer_basis_empty, the count writer_basis_empty_keys and one counts-only warning
affects: [268-04 (DEBT-09 edits the same ki_rows loop and runs after this plan)]

plan_head_before: c74730caf77ef7b1464d4f0f3d5d49fd06cd2096
plan_head_after: fcf16f821969a2b2eb1705a84ed663bc52bee42e

actuals:
  tokens: 7500
  tasks: 2
  commits: 2

tech-stack:
  added: []
  patterns:
    - "track a distinguishing set beside an unchanged registry rather than changing what is registered (keeps a blocking refusal intact)"

key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_allocator_equity_writer_basis.py

key-decisions:
  - "PATTERNS.md option B: registration of an empty basis is unchanged; empty_basis_keys is tracked beside it. The simple 3-site edit (stop registering an empty basis) would soften the partial-empty stitched refusal, and the PROOF-01 record below shows the pin catches exactly that edit."
  - "The all-empty trigger is mutually exclusive with the SFH-02 trigger by construction (every member empty implies every member registered), so absent-plus-empty is counted once and keeps HEAD's tokens and counts."
  - "empty_nonstitched_keys excludes stitch sources and stitched kept keys by three explicit named conditions, never by writer_basis_raw membership."

requirements-completed: [DEBT-08]

coverage:
  - id: D1
    description: "An all-empty stitched account on a basis venue (deribit, mt5) raises writer_basis_absent_stitched with writer_basis_missing_members and writer_basis_stitched_members equal to the member count, no partial token, no writer_basis_empty, degrade_reasons unchanged"
    requirement: "DEBT-08"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_an_all_empty_stitched_account_raises_the_absent_marker"
        status: pass
    human_judgment: false
  - id: D2
    description: "A stitched account with SOME empty members keeps HEAD's blocking key_inputs_mismatch refusal, pinned per member (flags list and inputs key set whole); absent-plus-empty is counted once"
    requirement: "DEBT-08"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_a_partly_empty_stitched_account_keeps_todays_blocking_refusal"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_an_absent_and_empty_stitched_account_is_counted_once"
        status: pass
    human_judgment: false
  - id: D3
    description: "A non-stitched (counted or departed) basis-venue key with an empty basis raises writer_basis_empty, writer_basis_empty_keys and one counts-only warning, with degrade_reasons and is_trustworthy equal to the fieldless row; absent basis and empty basis on a no-basis venue raise nothing"
    requirement: "DEBT-08"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_a_non_stitched_key_with_an_empty_basis_raises_the_empty_flag"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_a_departed_key_with_an_empty_basis_raises_the_empty_flag"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_the_empty_flag_needs_a_present_empty_basis_on_a_basis_venue"
        status: pass
    human_judgment: false

duration: 35min
completed: 2026-12-07
status: complete
---

# Phase 268 Plan 02: DEBT-08 empty writer basis told apart from absent Summary

**The allocator compose job now distinguishes an empty-but-present writer basis from an absent one: an all-empty stitched account raises the existing `writer_basis_absent_stitched`, a non-stitched basis-venue key raises the benign `writer_basis_empty` plus a count and a counts-only warning, and a partly-empty stitched account keeps HEAD's blocking refusal, pinned and proven to catch the softening edit.**

## Performance

- **Duration:** about 35 min
- **Tasks:** 2 of 2
- **Files modified:** 2 (`analytics-service/services/job_worker.py`, `analytics-service/tests/test_allocator_equity_writer_basis.py`)

## Accomplishments

- `empty_basis_keys` (a `set[str]`) is filled at the departed, stitch-source and counted sites whenever the read basis is not `None` and its day-P&L half is empty. Registration into `writer_basis_raw` / `source_writer_basis` and what `_compare_returns_stamp` receives are unchanged. `read_writer_basis` has no diff.
- Second stitch-loop trigger: `kept_id in writer_basis_venue_ids` and every member (sources plus kept) in `empty_basis_keys` adds the account to the SFH-02 counters (`absent_stitched_accounts`, `absent_stitched_members`, `absent_members`), `partial_writer_basis` untouched.
- `empty_nonstitched_keys` (empty-basis keys that are not a stitch source, not a stitched kept key, and on a basis venue) drives the `writer_basis_empty` benign flag, `payload["inputs"]["writer_basis_empty_keys"]` (only when non-empty) and one counts-only `logger.warning`. No new `DegradeReason`, no TS mirror.
- 12 new test arms (7 functions) in `test_allocator_equity_writer_basis.py`.

## Scope fact (CONTEXT decision, carried into the acceptance criteria)

An ABSENT basis on a non-stitched key is the legacy row D-06 kept composing as before and raises no flag. "Neither falls back quietly" covers the empty-but-present case and the all-empty stitched case only. An empty basis on a venue that writes none (binance, okx) raises nothing either. The absent-deribit and empty-binance cases are pinned by `test_the_empty_flag_needs_a_present_empty_basis_on_a_basis_venue`.

## Per-member HEAD tuples pinned for the partly-empty stitched account

Measured on HEAD before the pin, one empty member and the other two on a real basis. key-A, key-B and key-M read identically (each is blocking on HEAD, so nothing needed a "not blocking" caveat):

- `degrade_reasons == ["inception_unreconciled", "key_inputs_mismatch"]`, `is_trustworthy is False`
- sorted `flags == ["duplicate_shared_account_counted_once", "shared_account_history_stitched", "sole_key", "writer_basis_mismatch"]`
- `inputs` keys (with `composed_at` set aside) `== {"anchor_asof", "n_keys"}`

Also measured on HEAD, absent (key-A) plus empty (key-B, key-M): `degrade_reasons == ["inception_unreconciled"]`, flags carry `writer_basis_absent_stitched` and `writer_basis_partial_stitched`, `writer_basis_missing_members == 1`, `writer_basis_stitched_members == 3`. The plan's expectation held exactly; no difference to record. All-empty stitched on HEAD: no token, no count, `degrade_reasons == ["inception_unreconciled"]`.

## PROOF-01 records

Tracer gate: auto mode is active (`workflow.auto_advance: true`); the verify command was re-run end to end after Task 1 (`159 passed`), tracer verified, expansion continued.

Backups are byte copies outside the repo; every restore was `cp` then `cmp` (output `RESTORED_CMP_OK`). The neuters were applied to the working file by exact single-match string replacement (a mutation that matched zero or several sites aborts).

### RED on HEAD (before any job_worker change)

Command: `cd analytics-service && python3 -m pytest tests/test_allocator_equity_writer_basis.py -q -p no:cacheprovider -k "all_empty_stitched or partly_empty_stitched"`

```
E       AssertionError: assert 'writer_basis_absent_stitched' in ['duplicate_shared_account_counted_once', 'shared_account_history_stitched', 'sole_key']
E       AssertionError: assert 'writer_basis_absent_stitched' in ['duplicate_shared_account_counted_once', 'shared_account_history_stitched', 'sole_key']
FAILED tests/test_allocator_equity_writer_basis.py::test_an_all_empty_stitched_account_raises_the_absent_marker[deribit]
FAILED tests/test_allocator_equity_writer_basis.py::test_an_all_empty_stitched_account_raises_the_absent_marker[mt5]
2 failed, 3 passed, 154 deselected in 13.22s
```

The 3 passed are the partly-empty pins (GREEN on HEAD, as planned).

Task 2 arms written first and run on the Task 1 tree, command `... -k "empty or counted_once"`:

```
E       AssertionError: assert 'writer_basis_empty' in ['sole_key']
E       AssertionError: assert 'writer_basis_empty' in ['degraded', 'departed_history_included', 'sole_key', 'window_truncated']
FAILED tests/test_allocator_equity_writer_basis.py::test_a_non_stitched_key_with_an_empty_basis_raises_the_empty_flag
FAILED tests/test_allocator_equity_writer_basis.py::test_a_departed_key_with_an_empty_basis_raises_the_empty_flag
2 failed, 12 passed, 152 deselected in 11.75s
```

The 12 passed are the GREEN-on-HEAD pins and guards (absent-plus-empty once, venue gate x2, absent-deribit, empty-binance, plus the Task 1 arms). The payload-equality half of the non-stitched arm held on the implemented tree with no field excluded.

### Task 1 mutation T1: the simple 3-site edit (the softening PATTERNS.md option A)

Edit: at the departed, stitch-source and counted sites, register a basis only when `_x is not None and _x[1]` (day-P&L half non-empty). Command: `... -k "all_empty_stitched or partly_empty_stitched"`. RED:

```
E       AssertionError: assert ['inception_unreconciled'] == ['inception_u...uts_mismatch']
E         Right contains one more item: 'key_inputs_mismatch'
FAILED tests/test_allocator_equity_writer_basis.py::test_a_partly_empty_stitched_account_keeps_todays_blocking_refusal[key-A]
FAILED tests/test_allocator_equity_writer_basis.py::test_a_partly_empty_stitched_account_keeps_todays_blocking_refusal[key-B]
FAILED tests/test_allocator_equity_writer_basis.py::test_a_partly_empty_stitched_account_keeps_todays_blocking_refusal[key-M]
3 failed, 2 passed, 154 deselected in 13.65s
```

Restore: `cp` from the byte backup, `cmp` equal. GREEN: `159 passed in 16.54s` on the whole file. (The all-empty arm stays GREEN under T1 by design: with nothing registered, the existing absent trigger fires for it.)

### Task 2 mutations M1 to M7

Backup of the Task 2 tree, restored with `cp` and checked with `cmp` after each. Command for each: `cd analytics-service && python3 -m pytest tests/test_allocator_equity_writer_basis.py -q -p no:cacheprovider -k "empty or counted_once"` (M2 re-run with `-k counted_once` to read its line). GREEN after every restore: `166 passed in 12.62s` on the file, `523 passed` on the five-file verify set.

| # | Edit | RED (verbatim) | Failed arms |
|---|------|----------------|-------------|
| M1 | drop the `("writer_basis_empty", ...)` entry from `benign_flag_tokens` | `E       AssertionError: assert 'writer_basis_empty' in ['sole_key']` | `test_a_non_stitched_key_with_an_empty_basis_raises_the_empty_flag`, `test_a_departed_key_with_an_empty_basis_raises_the_empty_flag` (2 failed, 12 passed) |
| M2 | new trigger fires when no member carries a NON-empty basis (absent or empty), so it co-fires with the SFH-02 trigger | `E       assert 4 == 1` | `test_an_absent_and_empty_stitched_account_is_counted_once` (1 failed). It trips on `_MISSING_COUNT` (4 instead of 1), the first count assertion; `_STITCHED_COUNT` would read 6. |
| M3 | drop `kept_id in writer_basis_venue_ids` from the new trigger | `E       AssertionError: assert 'writer_basis_absent_stitched' not in ['duplicate_shared_account_counted_once', 'shared_account_history_stitched', 'sole_key', 'writer_basis_absent_stitched']` | `..._on_a_venue_that_writes_no_basis_carries_no_marker[binance]` and `[okx]` (2 failed, 12 passed) |
| M4 | build `empty_nonstitched_keys` without the `writer_basis_venue_ids` filter | `E       AssertionError: assert 'writer_basis_empty' not in ['sole_key', 'writer_basis_empty']` | `test_the_empty_flag_needs_a_present_empty_basis_on_a_basis_venue[empty-binance]` (1 failed, 13 passed) |
| M5 | build `empty_nonstitched_keys` without the `stitched_kept` exclusion | `E       AssertionError: assert 'writer_basis_empty' not in [..., 'writer_basis_absent_stitched', 'writer_basis_empty']` | `test_an_all_empty_stitched_account_raises_the_absent_marker[deribit]` and `[mt5]`, `test_a_partly_empty_stitched_account_keeps_todays_blocking_refusal[key-M]`, `test_an_absent_and_empty_stitched_account_is_counted_once` (4 failed, 10 passed) |
| M6 | at the counted site track the key when its basis is absent OR empty (`_basis is None or not _basis[1]`) | `E       AssertionError: assert 'writer_basis_empty' not in ['sole_key', 'writer_basis_empty']` | `test_the_empty_flag_needs_a_present_empty_basis_on_a_basis_venue[absent-deribit]` and `test_a_non_stitched_key_with_an_empty_basis_raises_the_empty_flag` (2 failed, 12 passed; the second because an absent basis now raises the flag on the fieldless comparison row) |
| M7 | build `empty_nonstitched_keys` without the `stitch_source_ids` exclusion | `E       AssertionError: assert ['duplicate_s...sis_mismatch'] == ['duplicate_s...sis_mismatch']` | all-empty `[deribit]`/`[mt5]`, partly-empty `[key-A]` and `[key-B]`, `test_an_absent_and_empty_stitched_account_is_counted_once` (5 failed, 9 passed) |

Coverage of the GREEN-on-HEAD arms: the partly-empty pin is RED under T1 (all three members), M5 (key-M) and M7 (key-A, key-B); the absent-plus-empty pin under M2, M5 and M7; the binance/okx venue arm under M3; the empty-binance guard under M4; the absent-deribit guard under M6.

An earlier first attempt at M7 removed the `if` keyword together with the line and produced a syntax-broken module (11 failed at import); that run was discarded as an invalid neuter, the mutation script was corrected to a single well-formed edit, and the table above is from the corrected run. Restore was verified with `cmp` after both.

### mypy

`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` from `analytics-service/`: `Success: no issues found in 151 source files`. **Local mypy version: 2.0.0** (compiled). CI pins 2.4.0; that version did not run here.

## Verification

- `cd analytics-service && python3 -m pytest tests/test_allocator_equity_writer_basis.py tests/test_allocator_equity_departed.py tests/test_allocator_equity_native_unpriced.py tests/test_allocator_equity_no_capital_exit.py tests/test_derive_allocator_equity_job.py -q -p no:cacheprovider`: `523 passed, 3 warnings in 31.41s`.
- `-k "empty"` on the writer-basis file: `14 passed` (acceptance floor 11).
- `grep -a -c "empty_basis_keys" analytics-service/services/job_worker.py`: 6 (HEAD 0). `"writer_basis_empty"` and `writer_basis_empty_keys` each present.
- `git diff a59c83c1 --stat -- analytics-service/services/allocator_equity_derive.py` prints nothing.
- The plan's execute-time anchor check (`node scripts/verify-plan-anchors.mjs ...268-02-PLAN.md`) exited 0 before Task 1.

## Task Commits

1. **Task 1 (tracer): an all-empty stitched account raises the absent marker** - `b445e8b6f`
2. **Task 2: non-stitched empty basis flagged and counted, absent-plus-empty counted once, guards** - `fcf16f821`

## Deviations from Plan

None in the code or the tests. Two measured differences in the PROOF-01 record, neither a behaviour change:

- M2's RED line is on `_MISSING_COUNT` (`assert 4 == 1`), not on `_STITCHED_COUNT` as the plan predicted, because the missing-count assertion precedes it in the arm. The mutation is still caught by the named arm.
- T1 does not turn the all-empty arm RED (the plan only required the partial pin to); the existing absent trigger covers an unregistered empty basis.

A scratch measurement test file used to read HEAD's per-member tuples was deleted before the first commit and is not in the history.

## Known Stubs

None.

## Threat Flags

None. The new warning takes one `%d` count only and the non-stitched arm asserts with `caplog` that neither the key id nor the allocator id appears (T-268-04); the payload carries a count, never ids.

## Self-Check: PASSED

- `analytics-service/services/job_worker.py`: FOUND (modified)
- `analytics-service/tests/test_allocator_equity_writer_basis.py`: FOUND (modified)
- Commits `b445e8b6f` and `fcf16f821`: FOUND as ancestors of HEAD
- STATE.md and ROADMAP.md: untouched
