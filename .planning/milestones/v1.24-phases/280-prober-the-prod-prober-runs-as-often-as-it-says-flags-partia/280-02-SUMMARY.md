---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
plan: 02
subsystem: prod-prober
tags: [prober, cron-obs, match-engine, opsa-05, self-test, wire-pin]
requires: ["280-01"]
provides:
  - "bodyFailed(head) exported from scripts/prod-prober/arms/cron-obs.mjs, replacing the log-only bodyFailedCount"
  - "defect kind cron-body-allocator-failed (ok or partial body with failed > 0), registered in every roster"
  - "cron-body-unreadable for an ok or partial body whose failed count cannot be read"
  - "_assert_failed_is_fourth_key wire pin for every cron_recompute return site"
affects: [scripts/prod-prober/incident.mjs public issue text]
tech-stack:
  added: []
  patterns: ["bounded anchored extractor with mandatory terminator", "wire key-order pin beside the consumer that depends on it"]
key-files:
  created:
    - scripts/prod-prober/fixtures/cron-obs/body-allocator-failed-partial.json
    - scripts/prod-prober/fixtures/cron-obs/body-allocator-failed-ok.json
  modified:
    - scripts/prod-prober/arms/cron-obs.mjs
    - scripts/prod-prober/run.mjs
    - scripts/prod-prober/fixtures/cron-obs/ok.json
    - src/__tests__/prod-prober-wiring.test.ts
    - analytics-service/tests/test_match_router.py
    - docs/runbooks/match-engine.md
decisions:
  - "Founder ruling OPSA-05 (2026-12-07): any ok or partial run with failed > 0 pages cron-body-allocator-failed; reverses decision MATCH-ARM (Phase 246)."
  - "The regex fallback of bodyFailed tolerates whitespace between tokens, so a head padded or cut anywhere after the fourth key still reads."
metrics:
  tasks: 3
  completed: 2026-12-07
status: complete
actuals:
  tokens: 14000
  tasks: 3
  commits: 3
plan_head_before: 54d8c793ef0396ebc32e7244b22fcd3d23f2eac1
plan_head_after: 3d96110fa472d4c40959835a47ae61e34d4e971b
---

# Phase 280 Plan 02: the prober pages when the match engine reports failed allocators Summary

An `ok` or `partial` match-engine run with `failed > 0` now raises `cron-body-allocator-failed` (status token and integers only); an `ok` or `partial` body whose `failed` count the 200-character head cannot carry is `cron-body-unreadable`; the wire key order the extractor depends on is pinned in pytest for every `cron_recompute` return site.

## What changed

- `cron-obs.mjs`: `bodyFailed(head)` (pure, exported): `JSON.parse` first (object with a string `status`, integer `failed` >= 0, else null), regex fallback anchored at the head's start on `status`, `processed`, `skipped`, `failed` with a mandatory `,` or `}` after the captured digits. `judgeCronObs` calls it for `ok` and `partial` only: null -> `cron-body-unreadable`, above 0 -> `cron-body-allocator-failed` with `status is S with failed=N`, 0 falls through to the existing log line. `REMEDIES` entry added. The header's accepted-limit paragraph and the `MATCH_BODY_HEALTHY` doc comment now state the 2026-12-07 rule and the MATCH-ARM reversal (`ACCEPTED LIMIT` count 0, `MATCH-ARM` count 2).
- `run.mjs`: kind in `DEFECT_KINDS`, the arm's `kinds:`, two `red:` rows (one kind), `KIND_ASSERTIONS`; flipped the healthy scenario (`partial with failed 0`) and the cut-head scenario (`cut(status, failed)`, ok head with failed 0); two new scenarios. `SELF_TEST_SCENARIOS` 134 -> 135 (task 1) -> 138 (task 2), wiring pin moved in the same commits.
- Fixtures: `ok.json`'s `partial` row failed 1 -> 0; new `body-allocator-failed-partial.json` (partial, failed 2) and `body-allocator-failed-ok.json` (ok, failed 1).
- `src/__tests__/prod-prober-wiring.test.ts`: `EXPECTED_DEFECT_KINDS` gains the kind in sorted position; pin 134 -> 138 with dated history comments.
- `docs/runbooks/match-engine.md`: two dated `CORRECTED 2026-12-07 (Phase 280 PROBER, OPSA-05)` notes beside the two Phase 246 notes.
- `analytics-service/tests/test_match_router.py`: `_assert_failed_is_fourth_key`, called from six existing tests: `_early_return` (disabled), the partial return, the mid-run kill-switch return, and the final return for `ok`, `total_failure` and `degraded`. `routers/match.py` is byte-identical (neuters restored, `cmp` 0).

## Commits

- `7a57498bb` feat(280-02): a partial match-engine run with failed above 0 pages cron-body-allocator-failed (task 1, tracer)
- `4c8b7bce7` feat(280-02): an ok run with failed above 0 pages too, a cut failed count is never green, MATCH-ARM prose retired (task 2)
- `3d96110fa` test(280-02): pin the cron_recompute key order the prober's failed extractor reads (task 3)

## Verification

- `node scripts/prod-prober/run.mjs --self-test`: `=== SELF-TEST PASSED: 138/138 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===`. New `SELF_TEST_SCENARIOS` value: **138**.
- `npx vitest run src/__tests__/prod-prober-wiring.test.ts`: 1 file passed, 133 tests passed.
- `pytest tests/test_match_router.py` (from analytics-service/): `146 passed`.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 151 source files`.
- `node scripts/verify-plan-anchors.mjs <plan>`: `OK: 1 plan file(s), no stale claims.`
- Acceptance greps: `"cron-body-allocator-failed"` in run.mjs 7 lines (>= 5); `export function bodyFailed` 1; `function bodyFailedCount` 0; `\"failed\":1` in ok.json 0; `ACCEPTED LIMIT` 0; `MATCH-ARM` 2; `CORRECTED 2026-12-07 (Phase 280` in the runbook 2; `body-allocator-failed-ok.json` in run.mjs 1; `_assert_failed_is_fourth_key` 7 (>= 5).

## PROOF-01 transcripts

Neuters were made on the live files, restored by `cp` from a byte backup in the scratchpad (`p280-02-backups/`), checked with `cmp` (exit 0), then rerun GREEN. No git checkout, restore or stash was used.

### Task 1: RED on today's arm (cron-obs.mjs untouched; fixture, rosters and flipped scenarios in place, `SELF_TEST_SCENARIOS` 135)

Command: `node scripts/prod-prober/run.mjs --self-test` (exit 1)
```
SELF-TEST FAIL: body-allocator-failed-partial.json exits 1 (got 0)
=== SELF-TEST FAILED ===
```
GREEN after the fix: `=== SELF-TEST PASSED: 135/135 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===` (exit 0).

Neuter (task 1): `bodyFailed` made to `return 0;` as its first statement.
RED (exit 1):
```
SELF-TEST FAIL: body-allocator-failed-partial.json exits 1 (got 0)
=== SELF-TEST FAILED ===
```
`cmp` exit 0. GREEN: `=== SELF-TEST PASSED: 135/135 scenarios, ...`.

### Task 2, neuter (i): dropped the mandatory `[,}]` terminator after the captured digits (`SELF_TEST_SCENARIOS` 138)

RED (exit 1):
```
SELF-TEST FAIL: an ok head cut inside the digits of failed raises exactly one cron-body-unreadable (got cron-body-allocator-failed)
=== SELF-TEST FAILED ===
```
`cmp` exit 0. GREEN: `=== SELF-TEST PASSED: 138/138 scenarios, ...`.

### Task 2, neuter (ii): the extractor skipped for `ok` (`if (status === "partial")` in place of `ok` or `partial`)

RED (exit 1):
```
SELF-TEST FAIL: body-allocator-failed-ok.json exits 1 (got 0)
SELF-TEST FAIL: ok with failed 1 raises exactly one cron-body-allocator-failed (got nothing)
SELF-TEST FAIL: an ok head cut before the failed key raises exactly one cron-body-unreadable (got nothing)
SELF-TEST FAIL: an ok head cut inside the digits of failed raises exactly one cron-body-unreadable (got nothing)
=== SELF-TEST FAILED ===
```
`cmp` exit 0. GREEN: `=== SELF-TEST PASSED: 138/138 scenarios, ...`.

### Task 3, neuter (a): `"skipped"` and `"failed"` swapped in the `partial` return dict of `analytics-service/routers/match.py`

Command: `python -m pytest tests/test_match_router.py -q -p no:cacheprovider`
RED:
```
E       AssertionError: cron_recompute's first four response keys are ['status', 'processed', 'failed', 'skipped']; the prober's bodyFailed (scripts/prod-prober/arms/cron-obs.mjs, Phase 280 OPSA-05) reads `failed` as the fourth key after status, processed, skipped
FAILED tests/test_match_router.py::TestCronResponseShape::test_cron_batch_resume_wrap_and_restart_full_cycle
1 failed, 145 passed
```
`cmp routers/match.py` exit 0 against the byte backup. GREEN: `146 passed`.

### Task 3, neuter (b): the same swap in the final return dict

RED:
```
FAILED tests/test_match_router.py::TestCronResponseShape::test_cron_batch_exact_size_returns_terminal_not_partial
FAILED tests/test_match_router.py::TestCronTotalFailureLogging::test_all_allocators_fail_logs_error
FAILED tests/test_match_router.py::TestCronTotalFailureLogging::test_majority_failure_returns_degraded_status
3 failed, 143 passed
```
`cmp routers/match.py` exit 0. GREEN: `146 passed`.

Not neutered (plan asks for two): the `_early_return` and mid-run kill-switch sites carry the pin but were not swap-tested.

## Deviations from Plan

None - plan executed exactly as written. Notes:
- Task 1's RED line reads `body-allocator-failed-partial.json exits 1 (got 0)`: the kind is not raised, so the fixture exits 0. The plan's phrase "its remedy is missing" did not appear as a separate line.
- The cut-head scenario's three heads pad whitespace after the status key to reach exactly 200 characters, since the real key order leaves no other way to cut before or inside `failed` within 200 characters.
- Commit messages carry no attribution trailer: the project and global instructions forbid AI authorship attribution, which takes precedence over the harness reminder (same choice as plan 01).
- The harness restricted compound git commands to its own worktree, so edits were applied with Edit/Write and plain single git commands against the pinned worktree.

## Deferred

None.

## Known Stubs

None.

## Threat Flags

None. The new defect details are built from ids, times, a `STATUS_TOKEN`-shaped token and an integer only (T-280-05); the extractor is anchored with a mandatory terminator and its key order is pinned on the wire (T-280-06).

## CHANGELOG themes for the ship (orchestrator writes it)

`### Changed`: `ok` or `partial` match-engine runs with `failed > 0` now page `cron-body-allocator-failed`, reversing decision MATCH-ARM (Phase 246); an unreadable `failed` count pages `cron-body-unreadable`. `### Tests`: two red fixtures, two scenarios, `SELF_TEST_SCENARIOS` 134 -> 138, and the wire key-order pin in `test_match_router.py`.

## Self-Check: PASSED

- FOUND: scripts/prod-prober/arms/cron-obs.mjs, scripts/prod-prober/run.mjs, both new fixtures, src/__tests__/prod-prober-wiring.test.ts, analytics-service/tests/test_match_router.py, docs/runbooks/match-engine.md
- FOUND commits: 7a57498bb, 4c8b7bce7, 3d96110fa (ancestors of HEAD)
