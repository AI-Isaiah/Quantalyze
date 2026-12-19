---
phase: 278-migrationlint-migration-linters-refuse-role-switches-and-sto
plan: 01
subsystem: infra
tags: [sql-gate-lint, migrations, role-switch, linter, debt-11]

requires:
  - phase: 164.9
    provides: lint-migration-data-dependence.mjs scaffold, maskSql and dollarBodyRanges lexers
provides:
  - scripts/lint-migration-role-switch.mjs, the DEBT-11 author-time refusal (R1 to R4, floor 4, self-test, census)
  - scripts/lint-migration-role-switch-fixtures/, 12 red and green fixtures
affects: [278-03 CI wiring and contract test, 278-04 TODOS and CLAUDE.md close-out]

actuals:
  tokens: 11700   # chars/4 over the final script and fixtures (46674 chars); not a harness count
  tasks: 3
  commits: 4      # MEASURED: git rev-list --count 4907efa8d0f9e8241ceb28ffb87db50ea908b47f..HEAD at SUMMARY write

plan_head_before: 4907efa8d0f9e8241ceb28ffb87db50ea908b47f
plan_head_after: 1174def8ebdd91a25a5f9ccad17c4506e132c2c5

tech-stack:
  added: []
  patterns: [masked scan plus original-text read for literals, textual scope check, no-opt-out refusal]

key-files:
  created:
    - scripts/lint-migration-role-switch.mjs
    - scripts/lint-migration-role-switch-fixtures/ (12 .sql files)
  modified: []

key-decisions:
  - "CONTEXT scope rule shipped, not RESEARCH's: a switch is safe when every statement before its scope end is a privilege GRANT or REVOKE with an ON token"
  - "The scope check starts at the switch's START, because maskSql blanks a quoted target and the match would swallow the statement's own semicolon"
  - "R4 inside an EXECUTE literal reports under R4, not R3; a dollar-quoted EXECUTE reports under R1"

requirements-completed: [DEBT-11]

duration: 40min
completed: 2026-12-07
status: complete
---

# Phase 278 Plan 01: Role-switch migration linter Summary

**A hermetic sibling linter refuses a `SET ROLE` / `set_config('role')` / dynamic-EXECUTE role switch followed by anything but privilege GRANT/REVOKE statements, and any `GRANT <role> TO CURRENT_USER`, over the 358 top-level migrations with zero refusals, a non-vacuous census and no opt-out.**

## Accomplishments

- `scripts/lint-migration-role-switch.mjs` exports `DEFAULT_MIGRATIONS`, `FIXTURE_DIR`, `REFUSALS` (R1-set-role, R2-set-config-role, R3-execute-role-switch, R4-grant-role-to-current-user), `REFUSALS_FLOOR = 4`, `SELF_TEST_LEGS`, `CENSUS_RE`, `SELF_TEST_OK_RE`, `classifySource`, `scanCorpus`, `runCli`. Imports `maskSql` and `dollarBodyRanges`, node builtins only, three-way entry guard, `--baseline` is an unknown argument.
- 12 fixtures (7 red legs, 5 green legs) including the CONTEXT remedy shape, both corpus false-positive shapes, marker-shaped comments (still refused), and a comment inside a multi-line `EXECUTE` (not read as SQL).
- Census the real corpus printed (for Plan 03 and the ship note):

```
lint-migration-role-switch: corpus 358 migration(s), 212 GRANT statement(s), 21 dynamic EXECUTE(s), 12 set_config call(s) inspected; 0 refusal(s).
```

- Self-test line: `lint-migration-role-switch self-test OK (4 refusals, red+green each.)`.
- Nothing under `supabase/migrations/` was created or edited (`git status --porcelain -- supabase/migrations` is empty); every red specimen ran from the fixtures directory or a throwaway temp corpus.

## Task Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) | a73b481ce | feat(278-01): role-switch migration linter, R1 end to end |
| 1 follow-up | a09199d5a | fix(278-01): judge a switch's scope from its start, not its match end |
| 2 | 806079291 | feat(278-01): R1 spellings and R2 set_config role switches |
| 3 | 1174def8e | feat(278-01): R3 dynamic EXECUTE and R4 role grants to the current user |

Tracer gate: after Task 1 the self-test, the real-corpus census (all three counters non-zero, 0 refusals) and the temp-corpus red scan were re-run green and `git status --short` was empty before expanding.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Quoted switch target made R1 judge the wrong statement's scope**
- **Found during:** Task 1 review, after the tracer commit (a probe, not a fixture)
- **Issue:** `maskSql` blanks a string literal including its quotes, so for `SET ROLE 'x';` the pattern's trailing `\S` consumed the statement's own `;`. `judgeScope` then started at the NEXT statement's `;`: `SET ROLE 'x'; SELECT f(1); RESET ROLE;` was not refused (false negative) and `SET ROLE 'x'; RESET ROLE;` was refused as `unclosed` (false positive). No planned fixture covered a quoted target, so the self-test stayed green.
- **Fix:** `judgeScope` takes the site START and searches for the statement's `;` from there (R1 and R2 both pass the match start). `r1-set-role.green.sql` gained the closed quoted form; the shapes red fixture (Task 2) carries `SET ROLE 'x'` and `SET LOCAL ROLE 'x'` each followed by a call, so the count pins it.
- **Files modified:** scripts/lint-migration-role-switch.mjs, scripts/lint-migration-role-switch-fixtures/r1-set-role.green.sql
- **Commit:** a09199d5a (proof row `q` below shows it going RED when reverted)

**2. [Plan adjustment] R3 red leg asserts `via: "unclosed"`**
- The plan's `<behavior>` left the via open ("statement-between or unclosed"). The R3 red fixture holds no reset anywhere, so all 8 refusals are `unclosed`; the leg states that.

**3. [Plan adjustment] Ledger file and PROOF timing**
- The per-plan commit ledger file could not be written from inside the worktree sandbox. `plan_head_before` is the recorded base `4907efa8d` and `commits:` was measured with `git rev-list --count` from it. PROOF-01 was run on the FINAL script (all rows in one harness run after Task 3) rather than per task, so every row measures the shipped file; the Task 1 proofs were also run once on the first commit and matched.

No CLAUDE.md-driven adjustments. Commit trailers: none, per the founder's no-AI-attribution rule (the harness reminder asking for trailers was not followed).

## PROOF-01

Method for every row: byte backup of the script, in-place edit, the command, the RED line, `cp` back, `cmp` against the backup (always `cmp: restored byte-identical`), GREEN rerun. `S` is the session scratch directory (home path scrubbed). Raw logs were captured by one harness run; lines below are verbatim output (long `REFUSED` lines cut at 140 characters where marked).

GREEN line after every restore, identical each time:

```
lint-migration-role-switch self-test OK (4 refusals, red+green each.)
  legs: 7 red, 5 green; floor 4.
```

| Row | Neuter edit (in the script) | Command | RED line (first named) | cmp |
|-----|-----------------------------|---------|------------------------|-----|
| a | `role` replaced by `rolx` in `SWITCH_RE` | `node scripts/lint-migration-role-switch.mjs --self-test` | `SELF-TEST FAIL: r1-set-role.red.sql was NOT refused under R1-set-role - the refusal did not fire. Refusals seen: none` (then the other three R1 reds, and `r3-execute-role-switch.red.sql was refused 1 time(s) under R3-execute-role-switch, expected 8`) | identical |
| b | `ASSIGN_STMT` exemption made `false` | same | `SELF-TEST FAIL: r1-set-role.green.sql was REFUSED (R1-set-role at line 13, R1-set-role at line 16, R1-set-role at line 19, R1-set-role at line 23) - the refusal fires on a shape it must accept.` | identical |
| c | scope check accepts any segment (`if (false)`) | same | `SELF-TEST FAIL: r1-set-role.red.sql was NOT refused under R1-set-role - the refusal did not fire. Refusals seen: none`, next line `SELF-TEST FAIL: r1-statement-between-privileges.red.sql was NOT refused under R1-set-role - the refusal did not fire. Refusals seen: none` (also the shapes fixture and `r2-set-config-role.red.sql was refused 1 time(s) under R2-set-config-role, expected 3`) | identical |
| c2 | scope check no longer requires an `ON` token (extra row, ON-less role REVOKE side) | same | `SELF-TEST FAIL: r1-statement-between-privileges.red.sql was refused 1 time(s) under R1-set-role, expected 2 - a shape in it is no longer seen.` | identical |
| d | scope check tightened to the prototype's empty-slice rule (`if (true)`) | same | `SELF-TEST FAIL: r1-privilege-statements-only.green.sql was REFUSED (R1-set-role at line 9, R1-set-role at line 12) - the refusal fires on a shape it must accept.` (this proves CONTEXT's rule, not RESEARCH's, ships) | identical |
| e | none (restored script); `r1-set-role.red.sql` copied into a temp corpus | `node scripts/lint-migration-role-switch.mjs --migrations $S/e` | `exit=1`, `lint-migration-role-switch: REFUSED r1-set-role.red.sql:9 [R1-set-role]: a role switch can reach a function the switched role may be refused` (cut at 140; full line printed by the tool ends `...never a comment in a migration`) | n/a |
| f | none; empty temp directory | `node scripts/lint-migration-role-switch.mjs --migrations $S/f` | `exit=1`, `lint-migration-role-switch: REFUSED <outside the repository>/f: the corpus is EMPTY. An empty corpus refuses nothing BY CONSTRUCTION, so a w` (cut) | n/a |
| n | `if (corpus.length === 0)` made `if (false)` (the empty-corpus refusal itself) | `--migrations` on the empty directory | gate passes: `lint-migration-role-switch: corpus 0 migration(s), 0 GRANT statement(s), 0 dynamic EXECUTE(s), 0 set_config call(s) inspected; 0 refusal(s).` with `exit=0` (the vacuous pass row f forbids) | identical |
| o | `refusals++;` made `refusals++; continue;` (a corpus refusal is no longer reported or failed on) | `--migrations` on the temp corpus holding `r1-set-role.red.sql` | gate passes the red specimen: `corpus 1 migration(s), ... 1 refusal(s).` with `exit=0` and no `REFUSED` line | identical |
| g | optional quotes dropped from `"role"` in `SWITCH_RE` | `--self-test` | `SELF-TEST FAIL: r1-set-role-shapes.red.sql was refused 10 time(s) under R1-set-role, expected 11 - a shape in it is no longer seen.` | identical |
| h | a `'role'` first argument treated as a non-role literal (`return false`) | `--self-test` | `SELF-TEST FAIL: r2-set-config-role.red.sql was refused 1 time(s) under R2-set-config-role, expected 3 - a shape in it is no longer seen.` | identical |
| i | none; `r2-set-config-role.red.sql` in a temp corpus | `--migrations $S/i` | `exit=1`, then `REFUSED r2-set-config-role.red.sql:10 [R2-set-config-role]`, `:16`, `:24` (3 refusals, census `3 set_config call(s) inspected`) | n/a |
| j | EXECUTE literal text no longer read (`executeCarries([])`) | `--self-test` | `SELF-TEST FAIL: r3-execute-role-switch.red.sql was NOT refused under R3-execute-role-switch - the refusal did not fire. Refusals seen: none` (also `r4-grant-role-to-current-user.red.sql was refused 3 time(s) ..., expected 4`: the EXECUTE-literal grant goes unseen) | identical |
| k | `CURRENT_ROLE` dropped from the R4 grantee test | `--self-test` | `SELF-TEST FAIL: r4-grant-role-to-current-user.red.sql was refused 3 time(s) under R4-grant-role-to-current-user, expected 4 - a shape in it is no longer seen.` | identical |
| l | the R4 entry deleted from `REFUSALS` | `--self-test` | `SELF-TEST FAIL: REFUSALS_FLOOR regression: the table declares 3 refusal(s), below the pinned floor of 4. A refusal was deleted - restore it. Lowering the floor retires the control the deletion just removed.` | identical |
| m | none; `r3` and `r4` red fixtures in one temp corpus | `--migrations $S/m` | `exit=1`; 8 `[R3-execute-role-switch]` lines (lines 12 to 19) and 4 `[R4-grant-role-to-current-user]` lines (lines 21, 10, 11, 15); the output contains neither `fixture_role` nor `fixture_fn` | n/a |
| q | scope judged from the match end again (the quoted-target bug, deviation 1) | `--self-test` | `SELF-TEST FAIL: r1-set-role.green.sql was REFUSED (R1-set-role at line 40) - the refusal fires on a shape it must accept.` and `SELF-TEST FAIL: r1-set-role-shapes.red.sql was refused 9 time(s) under R1-set-role, expected 11 - a shape in it is no longer seen.` | identical |

Other measured facts:
- `node scripts/lint-migration-role-switch.mjs --baseline x` prints `lint-migration-role-switch: unknown argument "--baseline". See the header for usage.` and exits 1.
- The R4 red fixture yields 4 R4 refusals and 0 R3 refusals (the EXECUTE-literal grant reports once, under R4); the R3 red fixture yields 8 R3 and nothing else.
- Ad hoc probe, temp corpus: `set_config(E'role', ...)`, `set_config('ro' || 'le', ...)` and `set_config('ROLE', ...)` each followed by a call are refused; `set_config('app.x', ...)` is not.
- Acceptance checks: the R4 green fixture has 0 ON-less `GRANT` lines; 12 fixture files exist.

## Known Stubs

None.

## Threat Flags

None. The linter reads local files only and prints file basenames, line numbers, rule ids and counts (T-278-01 pinned by row m and the `<outside the repository>` rendering in row f).

## Issues Encountered

- The sandbox refused compound shell commands that name git next to other commands and writes to the shared `.git` directory; commands were split and the ledger file was skipped (deviation 3).

## Self-Check: PASSED

- scripts/lint-migration-role-switch.mjs and 12 fixtures present (`find ... -name '*.sql'` = 12).
- Commits a73b481ce, a09199d5a, 806079291, 1174def8e are ancestors of HEAD.
- `git status --short` empty after the proof harness; `git status --porcelain -- supabase/migrations` empty.
