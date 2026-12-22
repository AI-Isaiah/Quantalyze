---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 01
subsystem: analytics-service / allocator equity compose
tags: [aum, key_terminals, key_omissions, compose, proof-01]
requires: []
provides:
  - AllocatorEquity.last_day_levels (unit -> level on the union's last day, contributing units only)
  - key_terminals on every equity_curve payload (always present, [] when the curve is empty), sum asserted against the curve's last point
  - key_omissions (present only when non-empty) and KEY_OMISSION_REASONS
affects: [289-02, 289-03, 289-05 to 289-13]
tech-stack:
  added: []
  patterns: [additive payload field excluded from the sha pin by name, refusal via NavReconstructionError with a counts-only message]
key-files:
  created:
    - analytics-service/tests/test_allocator_equity_terminals.py
  modified:
    - analytics-service/services/allocator_equity_derive.py
    - analytics-service/services/allocator_equity_compose.py
    - analytics-service/tests/test_allocator_equity_writer_basis.py
    - analytics-service/tests/test_derive_allocator_equity_job.py
key-decisions:
  - "key_terminals sums are asserted inside the compose; a miss raises NavReconstructionError (counts only) and the job writes COMPOSE_REFUSED"
  - "key_omissions skips a no-capital candidate taken back out (its payload is pinned byte-equal to the stored-input compose); recorded as a finding, not fixed"
status: complete
commits: 3
plan_head_before: 7b4d6ba08814e3366f562a9135e9863491abbbf7
plan_head_after: 4a04f6014fc44d5608136711d73bee4bcb2a9070
actuals:
  tokens: 9400   # chars/4 over the realized diff (37,575 chars), plan_head_before..plan_head_after
  tasks: 3
  commits: 3
completed: 2026-12-20
---

# Phase 289 Plan 01: Backend terminals and omissions Summary

The compose now writes the per-key AUM terminals (`key_terminals`, always present) and the keys it left out by an anchor reason (`key_omissions`, present only when non-empty), and refuses to return a payload whose terminals do not add up to the curve's last point.

## What changed

- `allocator_equity_derive.py`: `AllocatorEquity.last_day_levels`, a defaulted last field. `allocator_equity_curve` records each unit's own last-day contribution from the same post-fillna array the curve sums, for units that contribute on the union's last day only (`key_last[k] >= union_days[-1] or k not in rotated_out`). `total` is untouched.
- `allocator_equity_compose.py`: groups `alloc.last_day_levels` by `parent.get(unit, unit)`, `priced_through` is the max over the key's units of the unit's own last replayed day (before any carry), `reading_day` and `basis` are `None`, sorted by `api_key_id`. The sum is asserted with `math.isclose(rel_tol=1e-9, abs_tol=1e-6)`; a miss raises `NavReconstructionError("compose: the key terminals disagree with the curve's last point (terminals=<n>, units=<m>)")`. `KEY_OMISSION_REASONS` (seven closed tokens) and `key_omissions` follow.
- Tests: new `test_allocator_equity_terminals.py` (38 tests); `_stable` in `test_allocator_equity_writer_basis.py` sets aside exactly `key_terminals` and `key_omissions`, plus `test_the_new_fields_are_the_only_new_bytes`. `_FIELDLESS_STITCHED_SHA256` and `_FIELDLESS_STITCHED_SHA256_BEFORE_FLOWTIMING` are unchanged (grep count of the pin = 1).
- `job_worker.py` is untouched (`git diff` against the merge base prints nothing).

## Census

- Step 0 (baseline, untouched tree, 22 files): `1017 passed, 11 warnings in 30.47s`
- Final (22 files): `1056 passed, 11 warnings in 28.52s` (1017 + 39 new tests, no failure)
- Wider net, every test file naming `equity_curve` or `allocator_equity` (96 files): `3647 passed, 29 skipped, 193 warnings in 92.74s`. The 29 skips pre-exist; this plan adds no skip.
- mypy strict (`services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 152 source files`
- `node scripts/verify-plan-anchors.mjs` on the plan: `OK: 1 plan file(s), no stale claims.`
- A full `pytest tests` run was started and stopped after about 19 minutes (8.5 CPU minutes); it is not part of the plan's gate and its result is not claimed.

## RED / GREEN records

Tracer (Task 1), before any source edit, `python3 -m pytest tests/test_allocator_equity_terminals.py -q -p no:cacheprovider`:

```
E       KeyError: 'key_terminals'   (tests/test_allocator_equity_terminals.py:72, :41, :100)
E       AttributeError: 'AllocatorEquity' object has no attribute 'last_day_levels'
FAILED tests/test_allocator_equity_terminals.py::test_okx_key_terminal_is_the_curve_last_point_and_the_stored_mark
FAILED tests/test_allocator_equity_terminals.py::test_okx_key_terminals_sum_to_the_curve_last_point_through_the_real_job
```

After Steps 2 and 3: `4 passed in 12.97s` (the file at that point), then `233 passed in 17.55s` for the three-file command.

The key_omissions arms of Task 3 were written before the code. The arms that assert a field exists went RED with `KeyError: 'key_omissions'` (16 failed, 22 passed); `test_key_omissions_skips_an_unknown_reason` and `test_key_omissions_is_absent_when_empty` guard an absence, so they are green before the code and are made to bite by N1-G below.

## PROOF-01 records

Every neuter was applied to a byte copy kept in the session scratch directory (`compose.bak`, `derive.bak`), restored with `cp`, and checked with `cmp` (no output; the tool printed `cmp ok` on a zero exit). No git checkout, restore or stash was used. Command for each, from `analytics-service/`:
`python3 -m pytest tests/test_allocator_equity_terminals.py tests/test_allocator_equity_writer_basis.py -q -p no:cacheprovider`

| Id | Edit (neuter) | First RED line | After `cp` + `cmp` |
|---|---|---|---|
| N1-A sum check neutered | `compose`: `if not math.isclose(` became `if False and not math.isclose(` | `FAILED tests/test_allocator_equity_terminals.py::test_terminal_sum_disagreement_raises` (then `::test_terminal_disagreement_writes_the_refusal_record`); `2 failed, 195 passed in 13.03s` | `cmp ok`, `197 passed in 13.34s` |
| N1-B rotated-out kept | `derive`: the recording condition became `if True:` | `FAILED ...::test_terminals_sum_to_curve_last[rotated_out]`, also `[departed_before_the_last_day]`, `[native_t1_earlier]`, `[no_capital_exit]`, `[failing_key_exit]`; `5 failed, 192 passed in 12.78s`. The id-set assertion is the arm that bites: the rotated-out unit's 0.0 level leaves the sum unchanged. | `cmp ok`, `197 passed in 12.48s` |
| N1-C hole segments dropped (literal) | `derive`: `if "#hole" not in k and (...)` | NO RED: `197 passed in 13.10s`. Reason: a `k#holeN` segment is always rotated out by an exit seam and ends before the last day, so it is never in `last_day_levels`; the unit on the last day is the plain `k`. The literal neuter is vacuous. | `cmp ok` |
| N1-C' hole keys dropped (effective) | `compose`: skip an owner that has a `#hole` sibling in `parent` | `FAILED ...::test_terminals_sum_to_curve_last[hole_segment]` (also `test_a_holed_btc_key_with_no_timed_day_is_stored_exactly_as_today`, whose job raised `compose refused ... the key terminals disagree with the curve's last point (terminals=0, units=1)`); `2 failed, 195 passed in 13.72s` | `cmp ok`, `197 passed in 13.15s` |
| N1-D carry ignored | `compose`: `"priced_through": through_by_key[owner]` became `"priced_through": days[-1]` | `FAILED ...::test_terminals_sum_to_curve_last[carried]` and `::test_carried_key_priced_through_is_its_own_last_day`; `2 failed, 195 passed in 13.90s` | `cmp ok`, `197 passed in 13.33s` |
| N1-E additive claim | `compose`: `curve_rows[-1]["equity_usd"] += 1.0` after the terminals are built | the terminal tests go RED first (`test_okx_key_terminal_is_the_curve_last_point_and_the_stored_mark`, `test_okx_key_terminals_sum_to_the_curve_last_point_through_the_real_job`, every `test_terminals_sum_to_curve_last[...]`); run alone, the sha arms also go RED: `FAILED tests/test_allocator_equity_writer_basis.py::test_a_stitched_account_without_the_fields_composes_as_today[all]` (and `[key-A]`, `[key-B]`, `[key-M]`) and `::test_the_new_fields_are_the_only_new_bytes`; `5 failed, 171 deselected` | `cmp ok`, `197 passed in 12.37s` |
| N1-F dedupe dropped | `compose`: removed the `unpriced_native` line from `already_named` | `FAILED tests/test_allocator_equity_terminals.py::test_key_omissions_never_repeats_a_named_list`; `1 failed, 213 passed in 12.95s` | `cmp ok`, `214 passed in 12.61s` |
| N1-G closed set dropped | `compose`: `if reason in KEY_OMISSION_REASONS and ...` became `if reason is not None and ...` | `FAILED tests/test_allocator_equity_terminals.py::test_key_omissions_skips_an_unknown_reason`; `1 failed, 213 passed in 12.93s` | `cmp ok`, `214 passed in 12.58s` |

N1-F and N1-G were run on the final committed code (after the fall-back naming below was removed).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] An existing test helper compared a payload that now carries `key_omissions`**
- **Found during:** Task 3 census (1 failed, 1055 passed)
- **Issue:** `test_no_capital_exit_a_candidate_fault_in_the_apply_loop_reverts_and_keeps_the_row` (in `tests/test_derive_allocator_equity_job.py`, a file the plan does not list) compares the reverted payload with a reference book whose key token it deliberately swaps from the stored `dust` to `balance_error`. The new field names that token, so it is the one field that legitimately differs.
- **Fix:** `_nc_without_run_stamps` now also pops `key_omissions`, with a comment naming 289 and the reason. Everything else in that equality still holds. No sha, tolerance or skip was touched.
- **Files modified:** `analytics-service/tests/test_derive_allocator_equity_job.py`
- **Commit:** 4a04f6014

**2. [Rule 4 candidate, reverted] Naming a no-capital candidate that was taken back out**
- **Found during:** Task 3. I first listed such a candidate in `key_omissions` under the reason it was offered with, because the prohibition says no key may be left out of AUM unnamed. Four existing tests (the no-capital fall-back pins) failed: they require the fall-back payload to equal the payload composed without the rule, byte for byte.
- **Resolution:** reverted to the plan's literal rule (NULL-anchor keys only). `test_a_no_capital_candidate_taken_back_out_is_not_named_in_key_omissions` pins the present behaviour. See Findings.

### Auth gates
None.

## Findings for the orchestrator (not fixed here)

1. **A fell-back no-capital candidate is named by no list.** When the replay refuses a candidate, or it carries a blocking reason, the compose takes it out of the book (`NO_ANCHOR` plus the blocking `DROPPED_KEY`), it is not an exit, and its anchor is not NULL when it reaches the compose. So it is in neither `no_capital_exited_keys` nor `key_omissions`. BAUM-03's prohibition ("MUST NOT leave a key out of AUM without naming it in exactly one named list") is not met for that case. Naming it needs a decision, because the existing no-capital pins require the fall-back payload to be byte-equal to today's, and the job's stored-input re-compose strips the token. The UI already sees `is_trustworthy: false` and `dropped_key` for that book. Booked here, not routed.
2. **Shared-account source keys excluded as `excluded_shared`** get no terminal and no named list (RESEARCH Pitfall 5, already recorded in the plan). Unchanged.
3. **N1-C is vacuous as the plan wrote it** (see the table): the arm that guards the hole fold is N1-C'.

## Known Stubs

`reading_day` and `basis` are `None` in every entry by contract; plan 289-02 fills them. This is the field-name contract's stated post-deploy state, not a gap.

## Threat Flags

None. The only new raise string carries counts (`terminals=<n>, units=<m>`); `test_terminal_sum_disagreement_raises` asserts no key id, no ISO day and no amount in it.

## Self-Check: PASSED

- Files exist: `analytics-service/tests/test_allocator_equity_terminals.py`, and the four modified files.
- Commits are ancestors of HEAD: c58a00f54, 486a0c972, 4a04f6014.
- Acceptance greps: `last_day_levels` in derive = 5 (>= 3), `"key_terminals"` in compose = 2, `key_terminals` in writer-basis test >= 1, `KEY_OMISSION_REASONS` = 3, `"key_omissions"` = 3, the sha pin = 1, `def test_terminals_sum_to_curve_last` = 1, `def test_terminal_disagreement_writes_the_refusal_record` = 1, `def test_the_new_fields_are_the_only_new_bytes` = 1.
- `STATE.md` and `ROADMAP.md` were not modified.
