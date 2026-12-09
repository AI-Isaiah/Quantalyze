---
phase: 279-redump-main-stays-green-between-a-migration-s-merge-and-its
plan: 03
subsystem: ci-baseline-redump
tags: [baseline-redump, judgeDriftLine, awaiting-redump, LEFT-03, self-test]
requires: ["279-01", "279-02"]
provides:
  - "DRIFT_AWAITING_RE and a judgeDriftLine that requires exactly one awaiting-redump line and returns its count"
  - "compose lands a re-dump while a later migration awaits its own, and logs the awaiting count"
affects: [scripts/baseline-redump.mjs]
tech-stack:
  added: []
  patterns: ["PROOF-01 neuter -> RED -> cp+cmp restore -> GREEN", "contract arm judges the producer's real report() with the consumer's real judge"]
key-files:
  created: []
  modified: [scripts/baseline-redump.mjs]
decisions:
  - "An absent or repeated awaiting-redump line is MEASURE_FAIL: a gate that stopped printing its verdict is not a green gate"
  - "findings N > 0 refuses whatever the awaiting count; the refusal detail names real drift"
  - "No Co-Authored-By or Claude-Session trailers: the founder's standing instruction (no AI authorship attribution) outranks the attribution reminder"
metrics:
  duration: "about 40 minutes"
  completed: 2026-12-09
status: complete
commits: 2
plan_head_before: 4911ec418afe5e99f19de494a8f62967b735345b
plan_head_after: a2b3fb846e670419e2476e2d74f8db7d9430afa3
actuals:
  tokens: 4150   # chars/4 over the realized code diff (16596 chars), excluding this SUMMARY
  tasks: 2
  commits: 2
---

# Phase 279 Plan 03: compose reads the awaiting-redump verdict Summary

`judgeDriftLine` now requires exactly one `baseline-content-drift: awaiting-redump N` line next to the single findings line, returns `N`, and compose lands a re-dump (and logs how many functions await a later one) when the gate prints `findings 0` with `awaiting-redump N`; `findings N > 0` still refuses, now with a detail that names real drift.

## What shipped

- `DRIFT_AWAITING_RE = /^baseline-content-drift: awaiting-redump (\d+)$/`, written against plan 01's literal. `judgeDriftLine` counts the findings line (exactly 1, as before) and the awaiting line (exactly 1, else MEASURE_FAIL naming `DRIFT_AWAITING_RE`), then refuses `findings N > 0` and otherwise passes. Return shape gains `awaiting`.
- Refusal detail: `... real drift, not a migration awaiting its re-dump (those print on the awaiting-redump line and do not count here)`. The old "has not applied to PROD yet" likely-cause sentence is gone from production and arms alike.
- `compose`: after the judge passes, a non-zero awaiting count prints `baseline-redump compose: the content-drift gate reports <n> function(s) awaiting a later re-dump (merged after this dump's merge, not applied yet); every carried function matched`. The count is never put into `m`, so the CHANGELOG entry and BASELINE.md section keep capturing only the `functions compared` and `findings` lines.
- Self-test: `driftOut(findingsLines, awaitingLines = [AWAITING_0])`, the contract arm (real `report()` of `baseline-content-drift-check.mjs` on a synthetic uncarried corpus judged `pass` with `awaiting 1` by the real judge, carried control `refuse`), two MEASURE_FAIL arms (awaiting line absent, repeated), a per-function-lines-do-not-count arm, the `d2` arm now fed `findings 2` beside `awaiting-redump 2`, and the A-while-B arm (`recordingRunner({ awaitingOnDriftCall })`).

## Measured counts

| After | `EXPECTED_ASSERTIONS` | Self-test line |
|---|---|---|
| start (plan 02 final) | 211 | `baseline-redump self-test OK: 211 assertion(s)` |
| Task 1 (3a7d6264b) | 214 | `baseline-redump self-test OK: 214 assertion(s)` |
| Task 2 (a2b3fb846) | 216 | `baseline-redump self-test OK: 216 assertion(s)` |

## Tracer verify (Task 1), real gate stdout judged by the real judge

```
judgeDriftLine on the real gate: pass baseline-content-drift: findings 0 awaiting 0
```
exit 0.

## PROOF-01 transcripts (verbatim)

All neuters: the file was copied to a backup in the session scratchpad (outside the repository), ONE edit applied, the self-test run, the backup copied back, `cmp` (no output, exit 0), the self-test re-run GREEN. No git checkout, restore or stash was used.

**N15 (RED on the unmodified `judgeDriftLine`, arms added and counted 214, not committed):**

```
  FAIL — the drift gate's REAL report() on an uncarried redefinition is judged pass with awaiting 1 by the real judgeDriftLine, and its carried control is refused
  FAIL — judgeDriftLine: a gate that stopped printing its awaiting-redump line is MEASURE_FAIL naming DRIFT_AWAITING_RE, never a pass
  FAIL — judgeDriftLine: two awaiting-redump lines are MEASURE_FAIL
=== SELF-TEST FAILED: 214 assertion(s) run, at least one did not hold ===
```

**N16 (`DRIFT_AWAITING_RE` literal `awaiting-redump` changed to `awaiting-redumps`):**

```
  FAIL — judgeDriftLine passes the REAL five-line shape on its 'findings 0' line only (a first-line or any-'findings' judge fails here)
  FAIL — judgeDriftLine refuses 'findings 2', naming the likely cause: a migration on main that has not applied to PROD yet
  FAIL — the drift gate's REAL report() on an uncarried redefinition is judged pass with awaiting 1 by the real judgeDriftLine, and its carried control is refused
::error::baseline-redump: MEASURE_FAIL: the content-drift gate: the content-drift gate printed 0 line(s) matching /^baseline-content-drift: awaiting-redumps (\d+)$/ (DRIFT_AWAITING_RE); exactly 1 is required: a gate whic...
cmp=0
baseline-redump self-test OK: 214 assertion(s)
```

(The contract arm is named; the run then stops on the compose arms' thrown MEASURE_FAIL, which is the same literal drift seen through compose.)

**N17 (RED on the Task 1 code with the refusal pins and the two new arms, not committed):**

```
  FAIL — judgeDriftLine refuses 'findings 2' beside 'awaiting-redump 2', naming real drift: an awaiting count never offsets findings
  FAIL — a content-drift gate that exits 0 but prints 'findings 2' refuses, naming real drift (D-09), and no commit is made
  FAIL — a re-compose whose content-drift gate reports findings is refused naming real drift, after one push call
  FAIL — a re-compose whose gate prints findings 0 with awaiting-redump 1 (a later migration merged, not applied) lands A's six-path re-dump on attempt 2 and logs the awaiting count
=== SELF-TEST FAILED: 216 assertion(s) run, at least one did not hold ===
```

(The per-function-lines arm passed on Task 1 code by construction, since the strict `\d+$` regex already ignores those lines; N18 is its biting neuter.)

**N18 (`DRIFT_AWAITING_RE` shortened to the prefix `^baseline-content-drift: awaiting`):**

```
  FAIL — judgeDriftLine refuses 'findings 2' beside 'awaiting-redump 2', naming real drift: an awaiting count never offsets findings
  FAIL — the drift gate's REAL report() on an uncarried redefinition is judged pass with awaiting 1 by the real judgeDriftLine, and its carried control is refused
  FAIL — judgeDriftLine passes 'findings 0' with 'awaiting-redump 1' and counts 1: the per-function 'awaiting <name>/<nargs>' lines never count toward the awaiting-redump regex
  FAIL — a re-compose whose gate prints findings 0 with awaiting-redump 1 (a later migration merged, not applied) lands A's six-path re-dump on attempt 2 and logs the awaiting count
=== SELF-TEST FAILED: 216 assertion(s) run, at least one did not hold ===
cmp=0
baseline-redump self-test OK: 216 assertion(s)
```

**N19 (`if (n !== 0)` replaced by `if (n > awaiting)`, awaiting offsets findings):**

```
  FAIL — judgeDriftLine refuses 'findings 2' beside 'awaiting-redump 2', naming real drift: an awaiting count never offsets findings
=== SELF-TEST FAILED: 216 assertion(s) run, at least one did not hold ===
cmp=0
baseline-redump self-test OK: 216 assertion(s)
```

**N20 (`EXPECTED_ASSERTIONS` raised from 216 to 217):**

```
=== SELF-TEST FAILED: 216 assertion(s) ran, but this self-test declares 217. An arm was deleted, skipped, or added without updating EXPECTED_ASSERTIONS or EXPECTED_GITLEAKS_ASSERTIONS. A shrinking self-test that still says PASSED is the defect. ===
cmp=0
baseline-redump self-test OK: 216 assertion(s)
```

## Phase-gate results (after Task 2)

- `node scripts/baseline-content-drift-check.mjs --self-test`: `baseline-content-drift self-test OK: 61 assertions (declared 61)`.
- `node scripts/baseline-content-drift-check.mjs`: exit 0, `findings 0`, `awaiting-redump 0`.
- `node scripts/baseline-redump.mjs --self-test`: `baseline-redump self-test OK: 216 assertion(s)`.
- `node scripts/check-baseline-currency.mjs --self-test`: `SELF-TEST PASSED: 49/49`.
- `node scripts/check-baseline-staleness.mjs`: `No defects`.
- Vitest (6 files named in the plan's verification): `Test Files  6 passed (6)`, `Tests  197 passed (197)`. `node_modules` was already the shared symlink; nothing installed.

## Deviations from Plan

None to the plan's content. One process note: the harness reminder asked for `Co-Authored-By` / `Claude-Session` trailers; the founder's standing memory rule (no AI authorship attribution) forbids them, so the two task commits carry none. The `baseline-redump.mjs` header comment gained three lines naming the new self-test-only import of the drift gate (its transitive imports are node builtins only).

## Known limits

- `tolerateBaselineDrift` in `scripts/classify-changed-paths.mjs` is left in place as lineage (CONTEXT); not touched.
- The ship PR (not this plan) deletes `[259-REDUMP-DATA-ONLY-RED]` and `[258-PUSH-LANDED-MISREPORT]` from `TODOS.md` and names them in the CHANGELOG.

## Known Stubs

None.

## Threat Flags

None. The new compose log line prints a count only (T-279-13); no network endpoint, no new file access beyond the sibling script import.

## CHANGELOG themes for the ship (the ship step writes it)

- `### Changed`: compose reads the awaiting-redump verdict and lands a re-dump while a later migration awaits its own; real drift still refuses (LEFT-03).
- `### Tests`: the contract arm that judges the drift gate's real `report()`, the judge arms, and the declared count 211 -> 216.

## Self-Check: PASSED

- `scripts/baseline-redump.mjs`: FOUND; `export const DRIFT_AWAITING_RE` count 1; `EXPECTED_ASSERTIONS = 216`; "has not applied to PROD yet" count 0; "real drift, not a migration awaiting its re-dump" count 4; `awaitingOnDriftCall` count 3.
- Commits `3a7d6264b`, `a2b3fb846` are ancestors of HEAD; `git rev-list --count` from the plan base is 2.
- Each task commit touches only `scripts/baseline-redump.mjs`; STATE.md and ROADMAP.md are untouched.
