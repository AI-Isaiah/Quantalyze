---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
plan: 03
subsystem: allocations-lib
tags: [key-contributions, return-legs, defensive-readers, literal-pin, proof-01]
requires: ["293-01"]
provides:
  - "readKeyContributions(payload): null when absent or untrustworthy, the entries when valid, [] when present but empty or malformed (one counts-only report)"
  - "readReturnLegs(payload): every well-formed stored id (never ownership-filtered), null when absent, untrustworthy or malformed"
  - "KEY_CONTRIBUTIONS_FIELD, RETURN_LEGS_FIELD, KEY_CONTRIBUTION_ENTRY_KEYS pinned to the Python compose writer"
affects: [293-04, 293-09]
tech-stack:
  added: []
  patterns:
    - "worker-written JSONB is untrusted: absent, empty and entries stay three distinct readings"
    - "reports carry counts only (received, kept); a test asserts no fixture id or amount appears"
    - "cross-language pin reads the Python compose raw, anchored, beside independent literals"
key-files:
  created:
    - "src/lib/book-performance.ts"
    - "src/lib/book-performance.test.ts"
    - "src/__tests__/book-performance-literal-pin.test.ts"
  modified: []
decisions:
  - "A present but non-array contributions value reads [] (not null), reported once with received 0, kept 0; a null value is the same case. Only an undefined (absent) field reads null."
  - "A list holding a repeated id keeps the first occurrence in the count but the whole list still reads [] (never a partial list that would disagree with the YTD TWR)."
status: complete
commits: 2
plan_head_before: 2b73f7595a98231038c32480fcdd9c5b03771442
plan_head_after: 6b128192d3f58b4a66493df6e99e2f248e0c5197
actuals:
  tokens: 3640
  tasks: 2
  commits: 2
metrics:
  completed: 2026-12-21
---

# Phase 293 Plan 03: the app reads the two stored fields through defensive readers pinned to the compose

`src/lib/book-performance.ts` (client-safe) exports the two field-name constants, the entry-key tuple, `readKeyContributions` and `readReturnLegs`. No production importer yet (plans 04 and 09). A literal pin test reads `allocator_equity_compose.py` raw and fails when either side renames `key_contributions`, `return_legs` or the entry keys `api_key_id` / `contribution_ytd`.

## Tasks

| Task | Name | Commit |
|---|---|---|
| 1 (tracer) | readers + literal pin + happy-path read | 9e1e6489e |
| 2 | malformed-list and roster arms (it.each tables) | 6b128192d |

Pre-flight: `node scripts/verify-plan-anchors.mjs <plan>` exited 0 (2 claims checked).

## Verification

- `npx vitest run src/lib/book-performance.test.ts src/__tests__/book-performance-literal-pin.test.ts`: 2 files, 35 tests passed (book-performance.test.ts 28, the pin 7).
- `npm run typecheck`: exit 0, no error TS lines.
- `npx eslint` on the three files: exit 0.

## PROOF-01 records

### N8 - RETURN_LEGS_FIELD renamed (Task 1)

- Byte backup: `cp src/lib/book-performance.ts <scratchpad>/bp293-03.ts.bak` (outside the repo).
- Neuter edit: `export const RETURN_LEGS_FIELD = "return_legs"` changed to `export const RETURN_LEGS_FIELD = "return_leg"` (line 28).
- Command: `npx vitest run src/__tests__/book-performance-literal-pin.test.ts src/lib/book-performance.test.ts`
- RED (verbatim, first arm is the pin's roster-name assertion):
  ```
  FAIL  |jsdom| src/__tests__/book-performance-literal-pin.test.ts > 293 PERF-02 - the leg roster field is the same literal in the writer and the reader > the reader's constant equals the pinned key
  AssertionError: expected 'return_leg' to be 'return_legs' // Object.is equality
  FAIL  |jsdom| src/lib/book-performance.test.ts > book-performance readers > tracer: a payload shaped as the compose writes it > readReturnLegs reads the stored roster and reports nothing
  AssertionError: expected null to deeply equal [ 'key-a', 'key-b' ]
        Tests  2 failed | 7 passed (9)
  ```
- Restore: `cp <backup> src/lib/book-performance.ts`; `cmp` printed no difference (CMP-OK).
- GREEN: `Test Files  2 passed (2)` / `Tests  9 passed (9)`.

### N9 - readKeyContributions returns null instead of [] for a malformed list (Task 2)

- Byte backup: `cp src/lib/book-performance.ts <scratchpad>/bp293-03b.ts.bak`.
- Neuter edit: both `return [];` lines in `readKeyContributions` that follow a report (the non-array branch, line 59, and the unclean-list branch, line 83) changed to `return null;`.
- Command: `npx vitest run src/lib/book-performance.test.ts src/__tests__/book-performance-literal-pin.test.ts`
- RED (verbatim, first arm is a malformed-list arm expecting []):
  ```
  × a non-array value reads [] with exactly one counts-only report 5ms
  × a null value reads [] with exactly one counts-only report 1ms
  × a string amount reads [] with exactly one counts-only report 1ms
  × a null amount reads [] with exactly one counts-only report 1ms
  × a missing amount reads [] with exactly one counts-only report 1ms
  × a non-finite amount reads [] with exactly one counts-only report 0ms
  × an empty id reads [] with exactly one counts-only report 0ms
  × a non-string id reads [] with exactly one counts-only report 0ms
  × a missing id reads [] with exactly one counts-only report 0ms
  × a non-object entry reads [] with exactly one counts-only report 0ms
  × a repeated id reads [] with exactly one counts-only report 0ms
        Tests  11 failed | 24 passed (35)
  ```
- Restore: `cp <backup> src/lib/book-performance.ts`; `cmp` printed no difference (CMP-OK).
- GREEN: `Test Files  2 passed (2)` / `Tests  35 passed (35)`.

## Deviations from Plan

None - plan executed as written. No gap in `book-performance.ts` surfaced in Task 2, so Task 2 committed the test file only.

## Known Stubs

None.

## Threat Flags

None. The readers add no network, auth or file surface; T-293-07..10 are each covered by an arm (N8, N9, the counts-only assertions, the unowned-id arm).

## Self-Check: PASSED

- FOUND: src/lib/book-performance.ts, src/lib/book-performance.test.ts, src/__tests__/book-performance-literal-pin.test.ts
- FOUND commits 9e1e6489e and 6b128192d on phase-293-bookperf; `git rev-list --count 2b73f7595..HEAD` = 2 before this SUMMARY.
