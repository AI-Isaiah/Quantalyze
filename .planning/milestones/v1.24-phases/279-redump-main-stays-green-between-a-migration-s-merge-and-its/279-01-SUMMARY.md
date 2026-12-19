---
phase: 279-redump-main-stays-green-between-a-migration-s-merge-and-its
plan: 01
subsystem: ci-gates
tags: [sql-gate-lint, baseline-content-drift, awaiting-redump, carried-migrations-marker]
requires: []
provides:
  - judgeCarriedMarker (shared marker reader, exported from scripts/check-baseline-currency.mjs)
  - awaiting-redump verdict and its two output lines in scripts/baseline-content-drift-check.mjs
affects:
  - scripts/baseline-redump.mjs judgeDriftLine (plan 03, wave 2, reads the awaiting-redump line)
tech-stack:
  added: []
  patterns: [classify only in the not-allowlisted branch, lazy marker load, declared self-test assertion count]
key-files:
  created: []
  modified:
    - scripts/check-baseline-currency.mjs
    - scripts/baseline-content-drift-check.mjs
    - docs/ci-yml-notes.md
decisions:
  - "An ambiguous source (the same name/nargs key under two different headers) records no source, so the row stays a finding (fail closed); not in the plan, a consequence of its 'no source means no verdict' rule"
  - "No Co-Authored-By or Claude-Session trailers on the commits: the founder's standing instruction (no AI authorship attribution) outranks the attribution reminder"
metrics:
  duration: "about 1h30m"
  completed: 2026-12-09
status: complete
actuals:
  tokens: 9255   # chars/4 over the realized code diff (37020 chars), excluding this SUMMARY
  tasks: 3
  commits: 3
plan_head_before: ada15c53bfcc3ddf45d86fdc3d13e3b554ffc208
plan_head_after: a5233af3ea42e50b9b3b48b949641c77463544c8
---

# Phase 279 Plan 01: awaiting-redump verdict for the content-drift gate Summary

The content-drift step of `sql-gate-lint` now reads a DRIFT or SNAPSHOT_MISSING row whose chain file's source migration the sha-bound carried-migrations marker does not list as `awaiting-redump` (printed by name, exit 0, not a finding), through a marker reader shared with the lane and compose.

## What shipped

- `judgeCarriedMarker` extracted from `judgeReplaySet` in `scripts/check-baseline-currency.mjs`, messages byte-identical, `judgeReplaySet` calls it. Currency self-test unchanged at 49/49.
- `scripts/baseline-content-drift-check.mjs`: `MARKER_FILE`, `carriedFromMarker`, `buildChainSql().sources` (name/nargs to the source basename, from each `-- source migration:` header segment via `extractFunctionDefs`), the verdict inside the not-allowlisted branch of `checkContentDrift` only, a lazy `carried` thunk evaluated at most once, one MEASURE_FAIL when the binding is unavailable, `checkRepo` binding the marker to the sha256 of the snapshot bytes it actually read, `report()` printing `baseline-content-drift: awaiting-redump N` on every run plus one plain line per awaiting row, and `EXPECTED_ASSERTIONS = 61`.
- Header section `AWAITING-REDUMP` (predicate, why the window exists, masked-drift argument, named limit, tamper limits, the six-tree check) and a dated addendum under `sql-gate-lint-2` in `docs/ci-yml-notes.md`.

## Measured counts

| What | Measured |
|---|---|
| Drift gate self-test after Task 1 | `46 assertions (declared 46)` |
| Drift gate self-test after Task 2 and Task 3 | `61 assertions (declared 61)` |
| Currency self-test | `SELF-TEST PASSED: 49/49` (before and after the extraction) |
| Real corpus | `findings 0`, `awaiting-redump 0`, exit 0; `allowlisted rows 3`, `COMPARED_FLOOR` still 150 |
| Vitest (5 files named in Task 3) | `Test Files  5 passed (5)`, `Tests  203 passed (203)` |

## PROOF-01 transcripts

All neuters ran on the committed code: the file was copied to a backup in the session scratchpad, ONE edit applied, the self-test run, the backup copied back, `cmp` (no output, exit 0), and the self-test re-run GREEN. No git checkout, restore or stash was used.

**N1 (tracer arm RED on the pre-fix gate).** Command: `node scripts/baseline-content-drift-check.mjs --self-test` on the unmodified production code with only the new arm and imports added. First line:
`SELF-TEST FAIL: E2E-FILES: an uncarried redefinition with a sha-bound marker is green, with no finding and no MEASURE_FAIL` (exit 1; all five E2E-FILES assertions failed by assertion, none threw). GREEN after the change: `baseline-content-drift self-test OK: 46 assertions (declared 46)`.

All later GREEN lines read `baseline-content-drift self-test OK: 61 assertions (declared 61) ...`.

| N | Neuter (one edit) | Command | RED line | cmp | GREEN |
|---|---|---|---|---|---|
| N2 | awaiting condition `if (!c.set.has(source))` replaced by `if (false)` | `node scripts/baseline-content-drift-check.mjs --self-test` | `SELF-TEST FAIL: AWAITING-A: an uncarried SNAPSHOT_MISSING is green, with no finding and no MEASURE_FAIL` (also E2E-FILES 1-3 and arm B) | exit 0 | 61/61 |
| N3 | same condition replaced by `if (true)` (carried set ignored) | same | `SELF-TEST FAIL: AWAITING-C: a DRIFT whose source migration the marker LISTS is one content-drift finding, not awaiting` and `AWAITING-D: beside an uncarried one, the carried DRIFT is the only finding` (also E2E-FILES 4) | exit 0 | 61/61 |
| N4 | `if (!pinned) {` replaced by `if (!pinned \|\| chainSources.has(...)) {` (classification reaches allowlisted rows) | same | `SELF-TEST FAIL: AWAITING-E: an uncarried redefinition of an ALLOWLISTED function stays allowlist-hash-moved` (only this line) | exit 0 | 61/61 |
| N5 | in `scripts/check-baseline-currency.mjs`, the `marker-sha-mismatch` branch of `judgeCarriedMarker` replaced by `else if (false)` | same, then `node scripts/check-baseline-currency.mjs --self-test` | drift: `SELF-TEST FAIL: AWAITING-F: a marker bound to a sha one hex character off is one marker-sha-mismatch MEASURE_FAIL` (also AWAITING-F second assertion and E2E-FILES 5); currency: `FAIL — a dump regenerated without its marker is refused` and `=== SELF-TEST FAILED: 49 assertion(s) run, at least one did not hold ===` | exit 0 (currency file) | drift 61/61, currency 49/49 |
| N6 | `loadCarried();` called on entry to `checkContentDrift` | same | `SELF-TEST FAIL: AWAITING-H: identical corpora and a headerless DRIFT never evaluate the marker` | exit 0 | 61/61 |
| N7 | `EXPECTED_ASSERTIONS` 61 raised to 62 | same | `=== SELF-TEST FAILED: 61 assertion(s) ran, but this self-test declares 62. An arm was deleted, skipped, or added without updating EXPECTED_ASSERTIONS. A shrinking self-test that still says PASSED is the defect. ===` | exit 0 | 61/61 |
| N21 | in `checkRepo`'s `carried`, `baselineSha` replaced by the marker text's own `baseline-sha256:` value | same | `SELF-TEST FAIL: E2E-FILES: a marker bound to another dump's bytes is one marker-sha-mismatch MEASURE_FAIL and the row stays a finding` (only this line) | exit 0 | 61/61 |
| N22 | known-source requirement `&& source !== undefined` dropped | same | `SELF-TEST FAIL: AWAITING-I: a DRIFT on a function whose chain file has no source header stays a finding` (arm H's headerless leg also failed) | exit 0 | 61/61 |
| N23 | `SNAPSHOT_ONLY` added to the statuses that reach the verdict | same | `SELF-TEST FAIL: AWAITING-J: a SNAPSHOT_ONLY row with an uncarried source stays a content-drift finding` (only this line) | exit 0 | 61/61 |
| N24 | `carriedFromMarker` returns `{ ok: true, set: new Set() }` when the reader reports the marker unreadable | same | `SELF-TEST FAIL: AWAITING-G: an absent marker is one marker-unreadable MEASURE_FAIL and the row stays a finding` (only this line) | exit 0 | 61/61 |

## The six red merge trees, with both controls

Plan-time pre-fix reading (2026-12-09, HEAD `9070a1b05`, today's gate on each tree): exactly one `content-drift` finding each, `416a2efb6 SNAPSHOT_MISSING enforce_api_keys_insert_writer_fence/0`, `9a6e30391 SNAPSHOT_MISSING set_compute_job_seed_hold/3`, `07fd2c9c1 DRIFT first_hop_enqueue_sweep/0`, `dc3d3dd7c DRIFT sanitize_user/1`, `d96d15669 DRIFT ops_staleness_check/0`, `7b26ee804 DRIFT enqueue_ledger_refresh_for_strategies/0`.

Post-fix probe (`checkRepo({ snapshotFile, chainDir, markerFile })` on each tree's `git archive` extract, scratch probe not committed):

```
416a2efb6: ok=true findings=[] awaiting=[enforce_api_keys_insert_writer_fence/0 SNAPSHOT_MISSING 20261127220100_api_keys_insert_fence.sql] measureFails=0
9a6e30391: ok=true findings=[] awaiting=[set_compute_job_seed_hold/3 SNAPSHOT_MISSING 20261128120000_compute_job_seed_hold.sql] measureFails=0
07fd2c9c1: ok=true findings=[] awaiting=[first_hop_enqueue_sweep/0 DRIFT 20261128210000_deadleftovers_drop.sql] measureFails=0
dc3d3dd7c: ok=true findings=[] awaiting=[sanitize_user/1 DRIFT 20261201150000_sanitize_user_finite_ban.sql] measureFails=0
d96d15669: ok=true findings=[] awaiting=[ops_staleness_check/0 DRIFT 20261202160000_ops_staleness_delivery_and_episodes.sql] measureFails=0
7b26ee804: ok=true findings=[] awaiting=[enqueue_ledger_refresh_for_strategies/0 DRIFT 20261206103400_ledger_fanout_key_ahead_releases_cap.sql] measureFails=0
control carried (7b26ee804 marker + attributed migration): ok=false findings=[content-drift] findingNames=[enqueue_ledger_refresh_for_strategies/0] awaiting=[] measureFails=0
control absent marker (7b26ee804): ok=false findings=[content-drift] findingNames=[enqueue_ledger_refresh_for_strategies/0] awaiting=[] measureFails=1 (the carried-migrations marker could not bind to supabase/schema/baseline.sql (marker-unreadable): ...)
```

Every tree agrees with the plan's expected row; no gate adjustment was made to fit.

## Deviations from Plan

### Auto-added

**1. [Rule 2 - fail closed] Ambiguous source keys record no source.** `buildChainSql` drops a `name/nargs` key that two different `-- source migration:` headers both define, so such a row has no verdict and stays a finding. The plan's "no source means no verdict" rule implies this; the plan text only named the zero-or-many-definitions-per-segment case. Not covered by a dedicated arm (the real corpus has none); the 61-assertion count is the plan's.

**2. Commit trailers omitted.** The founder's standing instruction (no AI authorship attribution) was applied over the attribution reminder.

Otherwise: plan executed as written. `node_modules` was already a symlink in this worktree, so no link was created and no install was run.

## Known limits

- The marker is read lazily, so a clean tree with a deleted marker is green from this gate; `check-baseline-currency.mjs --replay-set` in the lane jobs and in compose owns that case.
- T-279-01, a hand edit that removes a basename from the marker, is a named limit, not a closed one (header section, bounded by the lane replay and review of `supabase/schema/**`).
- The window is not time-bounded here: a re-dump that never lands reds Supabase Migrate, not this gate.
- Consumer `judgeDriftLine` in `scripts/baseline-redump.mjs` is plan 03 (wave 2); the two printed literals are the cross-plan contract.

## Known Stubs

None.

## Threat Flags

None. The new surface is a read of the existing marker file; nothing is printed beyond names, argument counts, statuses and basenames (arm L asserts no body text).

## CHANGELOG themes for the ship

- `### Fixed`: the content-drift gate's awaiting-redump verdict (LEFT-03).
- `### Changed`: the shared marker reader `judgeCarriedMarker`.
- `### Tests`: the new self-test arms and the declared count of 61.

## Self-Check: PASSED

- Files: `scripts/check-baseline-currency.mjs`, `scripts/baseline-content-drift-check.mjs`, `docs/ci-yml-notes.md` modified as listed; `STATE.md` and `ROADMAP.md` untouched.
- Commits: `60565db39`, `9e09f2ce9`, `a5233af3e` are ancestors of HEAD.
