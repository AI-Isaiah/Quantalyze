---
phase: 278-migrationlint-migration-linters-refuse-role-switches-and-sto
plan: 04
subsystem: docs
tags: [todos, claude-md, phase-gate, debt-11, left-01]

requires:
  - phase: 278-02
    provides: ENTRY_CEILING and the census-entry deletion from the ledger test
  - phase: 278-03
    provides: the role-switch refusal wired into sql-gate-lint
provides:
  - TODOS.md without [249-MIGRATION-ROLE-SWITCH-GUARD]
  - two dated CORRECTED 2026-12-07 notes in CLAUDE.md, both lineage sentences kept
  - the phase gate readings on one tree
affects: [ship CHANGELOG entry]

requirements-completed: [DEBT-11, LEFT-01]

actuals:
  tokens: 1200    # chars/4 over the added CLAUDE.md text plus the deleted TODOS.md bullet; not a harness count
  tasks: 2
  commits: 1      # MEASURED: git rev-list --count 5f372a21e..HEAD before this SUMMARY's own commit

plan_head_before: 5f372a21e12fba080d1786738cb2c6b6f44dc2b9
plan_head_after: 94574972edd14592313b073ad8b0490bb224d806
status: complete
---

# Phase 278 Plan 04: close-out records and phase gate Summary

The role-switch refusal and the data-dependence ledger are recorded as done: the 249 backlog entry is deleted, and CLAUDE.md carries a dated correction beside each stale pointer, with the old sentence kept as lineage.

## Task 1 (tracer): records

- `TODOS.md`: the `[249-MIGRATION-ROLE-SWITCH-GUARD]` bullet is deleted whole, one blank line left between its neighbours (V-4(b)). The `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` entry was already deleted by Plan 02.
- `CLAUDE.md`, INTERIM OPERATING RULE bullet: the sentence "The author-time migration refusal is booked as ..." stays; a `CORRECTED 2026-12-07 (Phase 278 MIGRATIONLINT)` note follows. It names `scripts/lint-migration-role-switch.mjs`, that `sql-gate-lint` runs it ahead of the baseline content-drift steps, what it refuses, that it has no opt-out marker, that the id is deleted, and that it reads `supabase/migrations/*.sql` only, so the session rule is still the only guard in a SQL editor, psql or MCP.
- `CLAUDE.md`, Phase 164.8 currency bullet: the "are carried by" sentences stay; a second dated note follows. It records the founder ruling "Delete it", the id surviving as a class label on the baseline lines (whose header now carries the trigger and the forbidden closures, checked), `ENTRY_CEILING` read by symbol, the test no longer reading the backlog, and that no phase owns repairing the censused guards.
- Commit: `94574972e docs(278-04): close the role-switch and guard-census backlog entries; CLAUDE.md pointers corrected`.

Acceptance greps, read after the edit:

| Check | Reading |
|---|---|
| `grep -a -c "249-MIGRATION-ROLE-SWITCH-GUARD" TODOS.md` | 0 |
| `grep -a -c "CORRECTED 2026-12-07 (Phase 278 MIGRATIONLINT)" CLAUDE.md` | 2 |
| `grep -a -c "scripts/lint-migration-role-switch.mjs" CLAUDE.md` | at least 1 (the note names it) |
| `grep -a -c "The author-time migration refusal is booked as" CLAUDE.md` | 1 |
| `grep -a -c "are carried by" CLAUDE.md` | 1 |

## Task 2: phase gate readings

| Command | Exit | Summary line |
|---|---|---|
| `node scripts/lint-migration-role-switch.mjs --self-test` | 0 | `self-test OK (4 refusals, red+green each.)`, `legs: 7 red, 5 green; floor 4.` |
| `node scripts/lint-migration-role-switch.mjs` | 0 | `corpus 358 migration(s), 212 GRANT statement(s), 21 dynamic EXECUTE(s), 12 set_config call(s) inspected; 0 refusal(s).` |
| `node scripts/lint-migration-data-dependence.mjs --self-test` | 0 | `self-test OK (5 refusals, red+green each.)`, `legs: 8 red, 11 green; floor 5.` |
| `node scripts/lint-migration-data-dependence.mjs` | 0 | `corpus 358 migration(s), 441 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.` |
| full validation suite plus `prod-prober-wiring.test.ts` (8 files) | 0 | `Test Files  8 passed (8)`, `Tests  505 passed (505)` (151 s, no timeout) |
| `npm run lint` | 0 | eslint clean; `check-planning-hygiene` OK, 13343 tracked files scanned, ROADMAP-STRUCTURE and STATE-POSITION OK |
| `npm run typecheck` | 0 | `tsc --noEmit`, no output |
| diff guard: `git log --first-parent --no-merges --name-only --format= 3ee0fc6f1..HEAD -- supabase/migrations CHANGELOG.md VERSION package.json` | 0 | empty (0 bytes) |
| backlog-reader census `grep -rn -a -l -E 'readFileSync\([^)]*TODOS' src scripts \| wc -l` | n/a | 0 |
| `grep -a -l "PROOF-01"` over the 278-01, 278-02, 278-03 SUMMARY files | n/a | 3 files |

No red reading, no fix commit, no Docker or network use.

## Deviations from Plan

None. The plan executed as written.

## Known Stubs

None.

## Ship obligations for the orchestrator (CHANGELOG, VERSION)

- `### Removed`: `[249-MIGRATION-ROLE-SWITCH-GUARD]` (closed by the built refusal) and `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` (deleted by founder ruling "Delete it").
- `### Added`: `scripts/lint-migration-role-switch.mjs` with fixtures, run in `sql-gate-lint` (DEBT-11); `ENTRY_CEILING` in the data-dependence runner (LEFT-01).
- `### Notes`: the two CLAUDE.md corrections; the open exposure Plan 03 recorded (the data-dependence refusal steps still sit after the baseline content-drift step in `sql-gate-lint`, so on a PR whose drift step is red that refusal is skipped); the session-level rule stays the only guard outside migrations.
- Bump VERSION and package.json together, 4-digit, never `npm version`.

## Self-Check: PASSED

- `94574972e` is an ancestor of HEAD; TODOS.md and CLAUDE.md edits are in it.
- The three earlier SUMMARY files exist and each carries PROOF-01.
