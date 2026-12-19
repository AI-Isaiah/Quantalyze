---
phase: 268-allocbook-an-allocator-s-book-is-composed-from-honest-inputs
plan: 04
subsystem: analytics-service
tags: [allocator-equity, compose-job, departed-key, stitch-source, native-unpriced, debt-09, proof-01]

requires:
  - phase: 268-02
    provides: the ki_rows loop with empty_basis_keys (DEBT-08), edited here after it
  - phase: 164.6.6.2.1
    provides: read_native_key_inputs, hole_segment_ends, the compose segment loop that splits any anchored key at its holes
provides:
  - a departed BTC key is split at the interior holes its saved row names, exactly like a counted key
  - a stitch source of a JOINED account whose own row carries an interior hole refuses the book as key_inputs_mismatch, with the count stitch_source_hole_keys and one counts-only warning
  - a malformed native field on a departed or stitch-source row fails the compose job as a permanent corrupt input, naming the field and never the value
affects: [268-06 (phase verification), the 164.6.6.2.1-STITCH-DEPARTED-HOLE-SPLIT TODOS entry (closed here, deleted by the orchestrator's ship step)]

plan_head_before: c3fcd1754b5d70d90e8a395015e7d8b246f154d1
plan_head_after: 3bea39c6d7031a1508b44ad59c46c53a23aa84fd

actuals:
  tokens: 9500
  tasks: 3
  commits: 3

tech-stack:
  added: []
  patterns:
    - "read a stored native field on a frozen branch with no try wrapper so a malformed value rides the loop's existing corrupt-input disposition"
    - "narrow a refusal to the shapes that can mis-scale the book (joined account, interior hole) and pin each narrowing with a negative arm that a named neuter turns RED"

key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_allocator_equity_departed.py
    - analytics-service/tests/test_allocator_equity_writer_basis.py

key-decisions:
  - "The departed read copies only unpriced_days and segment_terminals; the counted branch's unpriced_close_day / T1 anchoring is not carried over (a departed key already has its saved anchor and departed_end_by_key already ends it)."
  - "A malformed native field on a departed or stitch-source row is not left-out-by-name like on the counted branch; it raises into the loop's corrupt-input handler, the disposition read_writer_basis already has on those two branches."
  - "stitch_source_hole_keys is computed from stitched_kept (joined accounts), so no no-history pruning is needed: that rule pops only counted_ids, a stitch source is never a counted key, and a kept key with no returns is never in stitched_kept."

requirements-completed: [DEBT-09]

coverage:
  - id: D1
    description: "A departed BTC key whose saved row names interior unpriced days and their segment terminals is split at its hole: on the hole days the curve equals the book without that key, the payload carries native_unpriced_key_omitted and not missing_return_inside_coverage, and it matches a counted key with the same fields"
    requirement: "DEBT-09"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_departed.py#test_a_departed_btc_key_is_split_at_its_interior_hole_like_a_counted_key"
        status: pass
    human_judgment: false
  - id: D2
    description: "A joined stitch source with an interior hole refuses the book as key_inputs_mismatch with stitch_source_hole_keys == 1 and one counts-only warning; an un-joined source, and an unpriced day before the first or after the last event, add no refusal"
    requirement: "DEBT-09"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_a_joined_stitch_source_with_an_interior_hole_blocks_the_book"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_an_unjoined_stitch_source_with_a_hole_is_not_counted_as_a_hole"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_a_stitch_source_hole_outside_its_events_does_not_block"
        status: pass
    human_judgment: false
  - id: D3
    description: "A malformed native field on a departed or stitch-source row disposes the compose job as a permanent corrupt input naming unpriced_days and never the stored value, with no curve upserted"
    requirement: "DEBT-09"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_departed.py#test_a_departed_key_with_a_malformed_native_field_disposes_the_job_as_corrupt_input"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_writer_basis.py#test_a_stitch_source_with_a_malformed_native_field_disposes_the_job_as_corrupt_input"
        status: pass
    human_judgment: false

duration: 45min
completed: 2026-12-07
status: complete
---

# Phase 268 Plan 04: DEBT-09 departed and stitch-source BTC holes Summary

**The compose job now splits a departed BTC key at its saved interior holes like a counted key, refuses the book as `key_inputs_mismatch` when a source of a JOINED stitched account carries an interior hole (count `stitch_source_hole_keys`, counts-only warning), and fails a malformed native field on those two branches as a permanent corrupt input by field name.**

## Performance

- **Duration:** about 45 min
- **Started:** 2026-12-07T19:21Z (approx.)
- **Completed:** 2026-12-07T20:07Z
- **Tasks:** 3 of 3
- **Files modified:** 3 (`analytics-service/services/job_worker.py`, `analytics-service/tests/test_allocator_equity_departed.py`, `analytics-service/tests/test_allocator_equity_writer_basis.py`)

## Accomplishments

- Departed branch: after `_compare_returns_stamp(...)`, `read_native_key_inputs(departed_payload)` fills `unpriced_days_by_key` / `segment_terminals_by_key`. The compose already splits any anchored key and raises `KEY_INPUTS_MISMATCH` itself when a hole end has no terminal, so no compose edit was needed. A legacy row with neither field reads `None` and composes as before.
- Stitch-source branch: the source row's native read is judged with `hole_segment_ends` over the source's own return, flow and dropped-P&L days. After the stitch loop, `stitch_source_hole_keys` keeps only sources of accounts in `stitched_kept`. It extends the `KEY_INPUTS_MISMATCH` condition, adds `payload["inputs"]["stitch_source_hole_keys"]` (only when non-empty) and one counts-only `logger.warning` after the stamp-mismatch one. No new `DegradeReason`, no TS mirror.
- Tracer gate: auto mode is active (`workflow.auto_advance: true`); the Task 1 verify command (the five-file allocator-equity set) was re-run end to end after Task 1 (`524 passed`), tracer verified, expansion continued.
- Plan 05's census is unmoved: `npm run test -- src/__tests__/holdings-history-reader-census.test.ts` is `13 passed` after the change (this plan adds no `allocator_holdings` reader).

## Task Commits

1. **Task 1 (tracer): a departed BTC key with an interior hole is split like a counted key** - `18ceedd57` (fix)
2. **Task 2: a joined stitch source with an interior hole refuses the book** - `0bf8790ce` (feat)
3. **Task 3: malformed native field arms on the departed and stitch-source branches** - `3bea39c6d` (test; the code for it shipped in the two commits above, the arms went RED against a neutered copy)

**Plan metadata:** the SUMMARY commit that follows this file.

## Base-shape measurement (Task 2, A6 unprobed in research)

On the Wave-1 tree (HEAD before the Task 2 code, Task 1 already in), the base shape `_member_rows(measured, measured_payload)` (deribit, stitched A/B/M, no hole) composes with `degrade_reasons == []`, no `stitch_source_hole_keys` input, flags carrying `shared_account_history_stitched` and `writer_basis`. The refusal arm was therefore RED for the intended reason (the book had no `key_inputs_mismatch`), not GREEN, so the planned stop condition did not fire.

## Narrowing of the locked decision (explicit, with justification)

The refusal applies only to (a) sources of JOINED accounts (in `stitched_kept`) and (b) holes INTERIOR to the source's own events (`hole_segment_ends` over its return, flow and dropped-P&L days). This is RESEARCH Pitfall 7 mitigations a and b. It does not reduce the locked decision ("a stitch-source BTC key that carries interior holes refuses the book"):

- An un-joined source's series is never summed into the book. Its account is kept on the counted key alone under the truncation reason that `stitch_shared_account` returning `None` already raises, so there is no stitched series for its hole to mis-scale.
- An unpriced day before a source's first event or after its last separates no two segments. By the one hole definition the writer and the compose share, that day is not an interior hole.
- Refusing either shape would block a book on a row nothing re-derives, without protecting any composed level (SFH-229-01).

Both negatives are pinned by arms, and the PROOF-01 records below show a neuter of each narrowing turns its arm RED.

## Residuals

- **Stitch-source refusal (SFH-229-01 class).** A joined stitch source's stored row is never re-derived, so the refusal persists until that key is removed; the warning names that exit. A hole on a day the successor owns still refuses; in practice the successor shares it because the venue's daily close is shared.
- **Malformed native field.** A frozen departed or stitch-source row with a malformed native field fails that allocator's compose job permanently, the same disposition a malformed stored basis on those rows already has (T-268-10 accepted, T-268-11 mitigated: messages name the field, `_permanent_corrupt_input` redacts numbers, the arms assert the stored value is absent).

## PROOF-01 records

Backups are byte copies of `job_worker.py` outside the repo; every restore was `cp` then `cmp` (`RESTORED_CMP_OK`). Neuters were exact single-match string replacements (a zero or multiple match aborts). Commands run from `analytics-service/` with `-p no:cacheprovider`.

### Task 1

Arm: `test_a_departed_btc_key_is_split_at_its_interior_hole_like_a_counted_key`.

RED on the Wave-1 tree (no departed read). Command: `python3 -m pytest tests/test_allocator_equity_departed.py -q -p no:cacheprovider -k departed_btc_key_is_split --tb=line`

```
E   AssertionError: 2026-06-05
    assert 1323.272187841636 == 861.3494748283789 ± 8.6e-07
WARNING  services.allocator_equity_compose:allocator_equity_compose.py:1147 compose: 2 key-day(s) inside a key's coverage had no return row and no flow; each was read as r = 0 on the carried level (flag missing_return_inside_coverage)
tests/test_allocator_equity_departed.py:235: AssertionError: 2026-06-05
1 failed, 126 deselected in 36.70s
```

The departed curve is the live level plus the departed key's carried level (about 462), the research probe's number.

GREEN on the finished Task 1 tree, verify command (five-file set): `524 passed, 3 warnings in 35.16s`.

Neuter T1: `_departed_native = read_native_key_inputs(departed_payload)` replaced by `_departed_native = None`. Same command, RED:

```
E   AssertionError: 2026-06-05
tests/test_allocator_equity_departed.py:235: AssertionError: 2026-06-05
1 failed, 126 deselected in 23.46s
```

Restore: `cp` from backup, `cmp`: `RESTORED_CMP_OK`. GREEN: `1 passed, 126 deselected in 27.44s`.

### Task 2

Command for all arms: `python3 -m pytest tests/test_allocator_equity_writer_basis.py -q -p no:cacheprovider -k "interior_hole_blocks or unjoined_stitch_source or hole_outside_its_events" --tb=line`.

RED on the Wave-1 tree (refusal arm; the base shape's `degrade_reasons` is `[]`):

```
E   AssertionError: []
E   assert 'key_inputs_mismatch' in []
tests/test_allocator_equity_writer_basis.py:2362: AssertionError: []
```

(In that first run the un-joined arm failed on its own fixture guard, a flow dated on the chosen unpriced day `_iso(2)`; the guard did its job and the day became `_iso(1)`, see Deviations.)

GREEN on the finished tree: `4 passed, 166 deselected in 58.29s`, then the whole file `170 passed in 34.40s`.

Neuter N1: `or bool(stitch_source_hole_keys),` replaced by `or False,` in the `KEY_INPUTS_MISMATCH` condition. RED (refusal arm):

```
E   AssertionError: []
tests/test_allocator_equity_writer_basis.py:2362: AssertionError: []
FAILED tests/test_allocator_equity_writer_basis.py::test_a_joined_stitch_source_with_an_interior_hole_blocks_the_book
1 failed, 3 passed, 166 deselected in 54.46s
```

Restore: `N1_RESTORED_CMP_OK`.

Neuter N2: the `stitched_kept` filter dropped (`for kept in stitched_kept` replaced by `for kept in stitch_sources`, i.e. the candidates used for every account). RED (un-joined arm):

```
E   AssertionError: assert 'stitch_source_hole_keys' not in {'anchor_asof': '2026-02-18', 'composed_at': '2026-12-07T20:01:09.799703+00:00', 'n_keys': 1, 'stitch_source_hole_keys': 1}
tests/test_allocator_equity_writer_basis.py:2392: AssertionError: ...
FAILED tests/test_allocator_equity_writer_basis.py::test_an_unjoined_stitch_source_with_a_hole_is_not_counted_as_a_hole
1 failed, 3 passed, 166 deselected in 30.97s
```

Restore: `N2_RESTORED_CMP_OK`.

Neuter N3: `if hole_segment_ends(_source_events, _source_native.unpriced_days):` replaced by `if _source_native.unpriced_days:` (any unpriced day). RED (both outside-events arms):

```
E   AssertionError: before-first
E   AssertionError: after-last
FAILED tests/test_allocator_equity_writer_basis.py::test_a_stitch_source_hole_outside_its_events_does_not_block[before-first-2026-02-05]
FAILED tests/test_allocator_equity_writer_basis.py::test_a_stitch_source_hole_outside_its_events_does_not_block[after-last-2026-02-14]
2 failed, 2 passed, 166 deselected in 26.60s
```

Restore: `N3_RESTORED_CMP_OK`, then GREEN as above.

### Task 3

Command: `python3 -m pytest tests/test_allocator_equity_writer_basis.py tests/test_allocator_equity_departed.py -q -p no:cacheprovider -k malformed_native --tb=line`.

RED against a byte copy with both native reads neutered (`_departed_native = None`, `_source_native = None`), the Wave-1 behaviour:

```
E   AssertionError: assert 'DONE' == 'FAILED'
tests/test_allocator_equity_writer_basis.py:2434: AssertionError: assert 'DONE' == 'FAILED'
E   AssertionError: assert 'DONE' == 'FAILED'
tests/test_allocator_equity_departed.py:278: AssertionError: assert 'DONE' == 'FAILED'
FAILED tests/test_allocator_equity_writer_basis.py::test_a_stitch_source_with_a_malformed_native_field_disposes_the_job_as_corrupt_input
FAILED tests/test_allocator_equity_departed.py::test_a_departed_key_with_a_malformed_native_field_disposes_the_job_as_corrupt_input
2 failed, 297 deselected in 50.07s
```

Restore: `N4_RESTORED_CMP_OK`.

GREEN, the full regression set (`tests/test_allocator_equity_writer_basis.py tests/test_allocator_equity_departed.py tests/test_allocator_equity_native_unpriced.py tests/test_allocator_equity_no_capital_exit.py tests/test_derive_allocator_equity_job.py`): `530 passed, 3 warnings in 32.43s`. Acceptance filter `-k "hole or malformed_native"` over the departed and writer-basis files: `11 passed, 288 deselected in 11.32s` (the plan expected at least 11).

Strict mypy, CI's command from `analytics-service/` (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 151 source files`, exit 0, with **mypy 2.0.0** (the local install). CI pins `mypy==2.4.0` (`analytics-service/requirements-dev.txt`), which is not installed here and was not installed (no package installs); a 2.4.0 result is therefore unmeasured locally.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Fixture bug] The un-joined arm's first unpriced day carried a flow**
- **Found during:** Task 2 (writing the arms, first run)
- **Issue:** The behaviour spec named `_iso(2)` for key-A's hole; key-A's stored row has a flow dated `_iso(2)`, which makes that day an event, so it is not an unpriced day at all. The arm's own fixture guard (`_source_with_unpriced_day`) failed loudly on it.
- **Fix:** Used `_iso(1)` (key-A's flows are on days 0 and 2, so dropping the day-1 return leaves a real interior hole between them). Neuter N2 shows the arm is live: it goes RED when the `stitched_kept` filter is removed.
- **Files modified:** `analytics-service/tests/test_allocator_equity_writer_basis.py`
- **Committed in:** `0bf8790ce` (part of the Task 2 commit)

---

**Total deviations:** 1 auto-fixed (1 fixture correction inside a new test).
**Impact on plan:** None on production code or the contract; the hole day is a test-fixture detail.

## Issues Encountered

- A first pytest run takes 25 to 125 s here (collection plus the module-scoped `measured` fixture); all arms were run with explicit timeouts or to a file.
- CI pins mypy 2.4.0; 2.0.0 was the available version (see PROOF-01 Task 3).

## Known Stubs

None. No stub, placeholder or hardcoded empty value reaches a rendered or composed value in the touched files.

## Threat Flags

None. The new reads are on a worker-written `key_inputs` JSONB already read by the counted branch, the new refusal adds a count and a counts-only warning (no key id, allocator id, day or amount), and no endpoint, auth path or schema changed.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- DEBT-09 is closed in code with RED-first arms. The `164.6.6.2.1-STITCH-DEPARTED-HOLE-SPLIT` `TODOS.md` entry and its runbook pointers are for the ship step to delete (not touched here: this plan edits only the three files above).
- No blockers. `holdings-history-reader-census.test.ts` is unmoved (13 passed), so plan 05's per-file `allocator_holdings` counts for `job_worker.py` hold.

## Self-Check: PASSED

- Files: `analytics-service/services/job_worker.py`, `analytics-service/tests/test_allocator_equity_departed.py`, `analytics-service/tests/test_allocator_equity_writer_basis.py` all present and modified.
- Commits `18ceedd57`, `0bf8790ce`, `3bea39c6d` are ancestors of HEAD.
- Acceptance greps: `read_native_key_inputs(departed_payload)` 1 (>= 1); `stitch_source_hole_keys` 7 in `job_worker.py` (>= 1); `hole_segment_ends` 11 in `job_worker.py` (>= 9); the departed arm name present in `test_allocator_equity_departed.py`.

---
*Phase: 268-allocbook-an-allocator-s-book-is-composed-from-honest-inputs*
*Completed: 2026-12-07*
