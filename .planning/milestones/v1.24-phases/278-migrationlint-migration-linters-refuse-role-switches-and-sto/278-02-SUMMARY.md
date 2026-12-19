---
phase: 278-migrationlint-migration-linters-refuse-role-switches-and-sto
plan: 02
subsystem: migration-linters
tags: [ledger, shrink-only, proof-01, left-01]
requires: []
provides:
  - ENTRY_CEILING and the LEDGER GREW refusal in the data-dependence runner
  - a ledger test that pins the invariant without reading the backlog
affects: [scripts/lint-migration-data-dependence.mjs]
tech-stack:
  added: []
  patterns: [ceiling in the runner, stale-high direction in vitest (precedent: live-db-execution-ledger)]
key-files:
  created: []
  modified:
    - scripts/lint-migration-data-dependence.mjs
    - src/__tests__/lint-migration-data-dependence.test.ts
    - scripts/lint-migration-data-dependence-baseline.txt
    - TODOS.md
key-decisions:
  - "ENTRY_CEILING lives in the runner (sees growth in CI with no vitest); the stale-high direction lives in the vitest file"
  - "The backlog entry is deleted by founder ruling 2026-12-07 (Delete it); the id survives only as a class label on the 83 ledger lines"
status: complete
commits: 1
plan_head_before: 4907efa8d
plan_head_after: b58167809
actuals:
  tokens: 9000
  tasks: 2
  commits: 1
---

# Phase 278 Plan 02: ENTRY_CEILING holds the data-dependence ledger Summary

The data-dependence ledger is now shrink-only by mechanism (`ENTRY_CEILING` in the runner plus a stale-high vitest arm), its test pins the invariant instead of reading the backlog, and the `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` backlog entry is deleted in the same commit.

## What changed (one code commit, b58167809)

- `scripts/lint-migration-data-dependence.mjs`: `export const ENTRY_CEILING = 83;` beside `REFUSALS_FLOOR`, with the precedent's voice (growth is impossible to do SILENTLY, not impossible; lower it in the commit that shrinks the ledger; never raise it to clear a red). `scanCorpus` takes an optional fourth parameter `entryCeiling = ENTRY_CEILING` and, after the `ENTRY_COUNT` block and before `if (bad) return 1;`, refuses with `LEDGER GREW: <n> entr(y/ies) against ENTRY_CEILING = <c>. ...` (ledger path, no line, no statement text). `runCli` still calls it with three arguments.
- `src/__tests__/lint-migration-data-dependence.test.ts`: the backlog path constant and read are gone (the file no longer contains the backlog's filename). New `CLASS_LABEL` constant. The backlog-reading arm is replaced by "every entry names a migration that exists, a declared rule and the class label, and no entry repeats" (two calibrations: duplicated line, retagged line). New arms "ENTRY_CEILING - the ledger is at or under it, and the ceiling is not STALE" (with a calibration) and "the runner refuses a ledger above ENTRY_CEILING, before it scans anything". Docblock bullet rewritten. The STALE-LOW and DIRECTION arms are untouched. 17 arms became 19.
- `scripts/lint-migration-data-dependence-baseline.txt`: the two lines pointing at the backlog are replaced by a dated `REWRITTEN 2026-12-07` block carrying the trigger signature verbatim on one line, the four forbidden closures, the note that repair is owed work no phase owns and needs its own phase through `/gsd-phase`, and `ENTRY_CEILING` as the growth bound. "what the destination owns" now reads "the owed repair work described below"; "SAME DESTINATION" now reads "SAME CLASS LABEL". `# ENTRY_COUNT = 83` is still the first match; the three DIRECTION-arm phrases each still sit on one line. Every entry line is byte-identical to commit 3ee0fc6f1 (`git diff` lines starting `+digit` or `-digit`: 0).
- `TODOS.md`: the bullet is deleted whole (37 lines). The `## Phase 164.9 (TESTISOLATION) - ids booked at planning time` heading was KEPT: it parents the unrelated `###` sections after it down to the Phase 167.1.2 heading, so deleting it would re-file about a thousand lines under a different `##` tier, a triage act this phase does not own. The heading now carries no bullet of its own.

`ENTRY_CEILING` value set: **83**, read from the scan's `allowlisted` count (`83 allowlisted, 0 NEW`) at this commit.

## Verification

- `node scripts/lint-migration-data-dependence.mjs --self-test`: `lint-migration-data-dependence self-test OK (5 refusals, red+green each.)`
- scan: `lint-migration-data-dependence: corpus 358 migration(s), 441 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.`
- `npx vitest run src/__tests__/lint-migration-data-dependence.test.ts`: 19 passed (19)
- `npx tsc --noEmit` clean; `npx eslint --no-cache` on the test file clean; `scripts/check-planning-hygiene.ts` OK.

## PROOF-01

Every neuter used a byte backup (`cp`), an in-place edit, a run, `cp` back and `cmp` (all `CMP-OK`), then a GREEN rerun. No git checkout, restore or stash. Paths are scrubbed (`<repo>`).

| Run | Neuter | Command | Reading, verbatim | cmp | GREEN rerun |
|---|---|---|---|---|---|
| P1 (pre-fix) | `TODOS.md` removed from the tree, BEFORE any edit | `npx vitest run src/__tests__/lint-migration-data-dependence.test.ts` | RED: `Error: ENOENT: no such file or directory, open '<repo>/TODOS.md'`; `Tests  1 failed \| 16 passed (17)` | CMP-OK | n/a (pre-fix) |
| P2 (pre-fix) | first entry line duplicated, `# ENTRY_COUNT = 83` -> 84, BEFORE any edit | `node scripts/lint-migration-data-dependence.mjs`, then the vitest file | GREEN where RED is wanted, which is why the pin is needed: `lint-migration-data-dependence: corpus 358 migration(s), 441 anonymous block(s); 83 refusal(s), 84 allowlisted, 0 NEW.` exit 0; `Tests  17 passed (17)` | CMP-OK | n/a (pre-fix) |
| (a) | ledger: first entry duplicated and count bumped to 84 | the scan, then the vitest file | RED, exit 1: `lint-migration-data-dependence: REFUSED scripts/lint-migration-data-dependence-baseline.txt: LEDGER GREW: 84 entr(y/ies) against ENTRY_CEILING = 83. ...`. Vitest `3 failed \| 16 passed (19)`: the invariant arm `:88 repeats an earlier entry. A duplicated line plus a bumped ENTRY_COUNT collapses in the runner's allowed map and reads as no growth at all`, the ceiling arm `the ledger carries 84 entr(y/ies) against ENTRY_CEILING = 83. It ONLY SHRINKS ...: expected 84 to be less than or equal to 83`, and the corpus-scan arm (the real scan exits 1) | CMP-OK | scan `83 allowlisted, 0 NEW.`, `Tests  19 passed (19)` |
| (b) | linter: `ENTRY_CEILING` 83 -> 84 | the vitest file | RED, `Tests  2 failed \| 17 passed (19)`: `RATCHET STALE: the ledger is down to 83 entr(y/ies) but ENTRY_CEILING is still 84, which re-opens 1 slot(s) the ledger already gave up. Lower ENTRY_CEILING in scripts/lint-migration-data-dependence.mjs in the commit that shrank it.: expected 84 to be 83`. The runner-refusal arm also fails (`expected +0 to be 1`) because it derives its low ceiling from the constant | CMP-OK | `Tests  19 passed (19)` |
| (c) | ledger: first entry's destination -> `# [164.9-OTHER-LABEL]` | the vitest file | RED, `Tests  1 failed \| 18 passed (19)`: `:87 carries a destination other than the class label [164.9-DATA-DEPENDENT-GUARD-CENSUS]: expected '# [164.9-OTHER-LABEL]' to be '# [164.9-DATA-DEPENDENT-GUARD-CENSUS]'` | CMP-OK | `Tests  19 passed (19)` |
| (d) | ledger: first entry's basename -> `19000101000000_absent_migration.sql` | the vitest file | RED, `Tests  2 failed \| 17 passed (19)`: `:87 names "19000101000000_absent_migration.sql", which is not under supabase/migrations/: expected false to be true` (and the real corpus scan arm, which now exits 1) | CMP-OK | `Tests  19 passed (19)` |
| (e) | linter: the `LEDGER GREW` refusal block deleted | the scan, then the vitest file | scan exit 0 (the linter alone no longer sees growth, as intended for the neuter); RED, `Tests  1 failed \| 18 passed (19)`: `the runner accepted a ledger above its ceiling: expected +0 to be 1` | CMP-OK | `Tests  19 passed (19)` |
| (f) | `TODOS.md` removed from the tree | the vitest file | GREEN, expected: `Test Files  1 passed (1)`, `Tests  19 passed (19)`. No arm reads the backlog any more | CMP-OK | n/a |

After (f), `git status --porcelain` on the four files was empty, so no neuter was left in place.

## Deviations from Plan

None. The plan executed as written. Two notes, neither a deviation:

- In the harness the worktree-isolation guard refused compound shell lines that mentioned git, so every git call was a plain `git -C <worktree>` and the edits went through the Edit tool.
- Neuter (b) also reddens the runner-refusal arm, because that arm derives its low ceiling from `ENTRY_CEILING - 1`. That is a coupling, not a defect: the arm's own RED is shown cleanly by (e).

## Known Stubs

None.

## Threat Flags

None.

## CHANGELOG themes for the ship (the orchestrator writes it)

- `### Changed`: `ENTRY_CEILING` makes the data-dependence ledger shrink-only by mechanism; the ledger test pins the invariant instead of reading the backlog.
- `### Removed`: `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` deleted from `TODOS.md` by founder ruling 2026-12-07 ("Delete it"); name it. The id survives as a class label only. The CLAUDE.md CORRECTED note on the "are carried by" sentence is Plan 04's.
- `### Tests`: the invariant arm, the stale-high ceiling arm and the runner-refusal arm.
