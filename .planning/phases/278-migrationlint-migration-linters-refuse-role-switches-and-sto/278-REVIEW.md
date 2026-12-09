---
phase: 278-migrationlint-migration-linters-refuse-role-switches-and-sto
reviewed: 2026-12-07T20:29:10Z
depth: standard
files_reviewed: 21
files_reviewed_list:
  - scripts/lint-migration-role-switch.mjs
  - scripts/lint-migration-role-switch-fixtures/r1-privilege-statements-only.green.sql
  - scripts/lint-migration-role-switch-fixtures/r1-set-role-shapes.red.sql
  - scripts/lint-migration-role-switch-fixtures/r1-set-role-unclosed.red.sql
  - scripts/lint-migration-role-switch-fixtures/r1-set-role.green.sql
  - scripts/lint-migration-role-switch-fixtures/r1-set-role.red.sql
  - scripts/lint-migration-role-switch-fixtures/r1-statement-between-privileges.red.sql
  - scripts/lint-migration-role-switch-fixtures/r2-set-config-role.green.sql
  - scripts/lint-migration-role-switch-fixtures/r2-set-config-role.red.sql
  - scripts/lint-migration-role-switch-fixtures/r3-execute-role-switch.green.sql
  - scripts/lint-migration-role-switch-fixtures/r3-execute-role-switch.red.sql
  - scripts/lint-migration-role-switch-fixtures/r4-grant-role-to-current-user.green.sql
  - scripts/lint-migration-role-switch-fixtures/r4-grant-role-to-current-user.red.sql
  - scripts/lint-migration-data-dependence.mjs
  - scripts/lint-migration-data-dependence-baseline.txt
  - src/__tests__/lint-migration-role-switch.test.ts
  - src/__tests__/lint-migration-data-dependence.test.ts
  - src/__tests__/test-restore-workflow-wiring.test.ts
  - .github/workflows/ci.yml
  - CLAUDE.md
  - TODOS.md
findings:
  critical: 1
  warning: 2
  info: 12
  total: 15
  necessity: 0
status: issues_found
---

# Phase 278: Code Review Report

**Reviewed:** 2026-12-07T20:29:10Z
**Depth:** standard
**Files Reviewed:** 21
**Status:** issues_found

## Summary

Scope: `git diff 3ee0fc6f1..HEAD -- . ':!.planning'` on branch `phase-278-migrationlint`. I read every changed file. I traced `maskSql` (`scripts/lint-sql-gates.mjs`) and `dollarBodyRanges` (`scripts/extract-reference-inserts.mjs`), and I probed `classifySource` with 54 adversarial SQL sources from a scratch script. No database, Docker, supabase CLI or network was used, and nothing was written under `supabase/migrations/`.

Measured at HEAD `3ad5d0405`:
- `node scripts/lint-migration-role-switch.mjs --self-test` exits 0 (4 refusals, 7 red and 5 green legs).
- The corpus scan exits 0: 358 migrations, 212 GRANT statements, 21 dynamic EXECUTEs, 12 set_config calls, 0 refusals.
- The data-dependence scan exits 0: 83 refusals, 83 allowlisted, 0 NEW.
- vitest passes on `lint-migration-role-switch.test.ts` and `lint-migration-data-dependence.test.ts` (36/36), and on the role-switch describe in `test-restore-workflow-wiring.test.ts` (5/5).

What holds up:
- The static `SET ROLE` lexing survives casing, comments between tokens, a quoted `"role"`, a quoted or E'' target, `role=`/`role TO`, and clause forms.
- The column-assignment exemption is right for UPDATE, `DO UPDATE`, MERGE `THEN UPDATE`, `UPDATE ... AS p` and `EXECUTE ... USING`.
- R4 catches multi-role grants, `WITH ADMIN OPTION`/`TRUE`, CURRENT_ROLE, and grants inside bodies and literals.
- The output policy holds. Lexer errors are constant strings, and the printed fields are file, line, rule and fixed reason text.
- The ENTRY_CEILING ratchet bites in both directions.
- The CI steps sit before the drift steps, and the step-body MEASURE_FAILs are calibrated.

The defects are in the **dynamic EXECUTE path and the scope boundary**. Two in-scope crash shapes pass the gate:
- a literal `SET ROLE ` concatenated with a variable target (CR-01);
- a switch and a call inside one EXECUTE literal, followed by a static `RESET ROLE` (WR-01).

The CI softening pin also misses `continue-on-error:` and step-level `if:` (WR-02). The rest are LOW: contrived quoted-identifier and literal-shape gaps, test residue, and the open CHANGELOG obligation.

Necessity rubric (`~/.claude/gsd-core/references/necessity-review.md`): read and applied. No necessity findings. The doubled scan in CI and the three-way entry guard are each backed by a recorded, measured incident. No `.claude/skills/` or `.agents/skills/` directory exists in this checkout.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01 (HIGH): R3 misses the most common dynamic switch, `EXECUTE 'SET [LOCAL] ROLE ' || <variable>`

**File:** `scripts/lint-migration-role-switch.mjs:463` (`SWITCH_SEGMENT_RE`), `:482-494` (`executeCarries`); leg claim at `:271`
**Issue:** `executeCarries` trims each `;`-segment of a literal, then tests it against `SWITCH_SEGMENT_RE`, which is anchored `SWITCH_RE`. The bare-ROLE branch of `SWITCH_RE` needs `\s+\S` after `ROLE`. A literal `'SET LOCAL ROLE '` concatenated with a variable or a function call trims to `SET LOCAL ROLE`, with nothing after ROLE, so it never matches. The literal-only join (`literals.join(" ")`) does not help, because there is only one literal. Probe results (each followed by `PERFORM public.f()` and no reset):

```
EXECUTE 'SET LOCAL ROLE ' || quote_ident(r);     -> []   (not refused)
EXECUTE 'SET ROLE '\n || r;                       -> []   (not refused)
EXECUTE concat('SET ROLE ', r)                    -> []   (same mechanism)
EXECUTE format('SET ROLE %I', r)                  -> R3   (refused: '%' satisfies \S)
EXECUTE 'SET ' || 'ROLE fixture_role'             -> R3   (refused: the literals join)
```

This is the idiomatic PL/pgSQL way to switch to a computed role, and it is in the rule's own coverage. Header R3 says "R1 and R2 spelled dynamically". The `r3-execute-role-switch.red.sql` leg says it covers "a concatenation", but only literal-to-literal concatenation is fixtured. Neither stated limitation covers this shape. Limitation 1 is a whole statement held in a variable, and limitation 2 is `format('%s', v)`; here the switch keyword is literal text. The `format('SET ROLE %I', r)` twin is refused, so the miss is an inconsistency, not a design boundary. The CLAUDE.md note added at `CLAUDE.md:221-224` also tells readers this shape is refused. The consequence is the Phase 249 V1 backend crash on PROD through an auto-applying migration, which is what DEBT-11 exists to stop. The 278 RESEARCH/PLAN files record no decision to leave the variable target out.
**Fix:** Use an end-of-literal-tolerant form for literal segments only. A literal that ends at `ROLE` is incomplete SQL, so something is always concatenated after it. The corpus's 21 dynamic EXECUTEs contain no literal mentioning ROLE (grep 2026-12-07), so this adds no false positive.

```js
const SWITCH_LITERAL_RE =
  /^SET\s+(?:(?:SESSION|LOCAL)\s+)?"?role"?(?:\s*(?:=|\bTO\b)|\s+(?!NONE\b)\S|\s*$)/i;
// in executeCarries:
if (SWITCH_LITERAL_RE.test(t) || SET_CONFIG_ROLE_SEGMENT_RE.test(t)) switches = true;
```

Add `EXECUTE 'SET LOCAL ROLE ' || quote_ident(v_role);` to `r3-execute-role-switch.red.sql` and raise that leg's `count` from 8 to 9. As the PROOF-01 neuter, revert the regex and watch the count fall to 8.

## Warnings

### WR-01 (MEDIUM): a switch and a call in ONE EXECUTE literal, followed by a static `RESET ROLE`, is accepted

**File:** `scripts/lint-migration-role-switch.mjs:575-597` (R3 loop), `:361-377` (`judgeScope`)
**Issue:** R3 decides the switch is present from the literal's `;`-segments. It then calls `judgeScope(m, ex.index)`, which starts after the EXECUTE statement's own masked `;`. The statements that follow the switch inside the same literal are never judged. Probe:

```sql
DO $$ BEGIN EXECUTE 'SET LOCAL ROLE authenticated; SELECT public.f()'; RESET ROLE; END $$;
-- -> []  (not refused)
```

This breaks the CONTEXT rule ("every statement between it and the next RESET ROLE … is a privilege GRANT or REVOKE"), because `SELECT public.f()` is a statement between the switch and the reset. The phase treats multi-command EXECUTE literals as executable: the red fixture's own leg is `EXECUTE 'SELECT 1; SET ROLE fixture_role'`, and PL/pgSQL `EXECUTE` runs a multi-command string through SPI in sequence. The trailing `RESET ROLE` makes the shape look like the documented remedy, which is how an author would arrive at it.
**Fix:** Have `executeCarries` also report whether any segment after the switching segment, within the same text, is non-empty and is neither a privilege GRANT/REVOKE (starts with GRANT/REVOKE and contains `\bON\b`) nor a scope end. When it does, record `R3-execute-role-switch` with `via: "statement-between"` without calling `judgeScope`. Add the probe above to the red fixture under a `statement-between` leg.

### WR-02 (MEDIUM): the "no softening token" pin misses `continue-on-error:` and a step-level `if:`

**File:** `src/__tests__/lint-migration-role-switch.test.ts:450-451` (`soft`)
**Issue:** The predicate recognises only `|| true`, `|| exit 0` and a bare `exit 0`. Adding `continue-on-error: true` or `if: false` to any of the three role-switch steps would make the gate advisory. `sql-gate-lint` would still conclude success for the `frontend` aggregator, and every test in this phase stays green. These two keys are the most common ways to soften a step in GitHub Actions, and the in-repo precedent already detects them: `src/__tests__/workflow-size-gate.test.ts:85` (`/^\s*(- )?(if|continue-on-error):/` → `skippable`). Nothing else pins these steps; `critical-regressions.test.ts` pins `continue-on-error` only for `test-db-drift`. The sibling arm in `lint-migration-data-dependence.test.ts:450` has the same gap, copied from it.
**Fix:** Extend `soft` with `/^\s*(- )?(if|continue-on-error):/.test(l)`, and add a calibration that inserts `        continue-on-error: true` under the scan step and expects the predicate to fail. Apply the same change to the data-dependence arm in the same edit, or record why not.

### SFH-M1 (MEDIUM, silent-failure-hunter): single-quoted `DO '...'` and `CREATE FUNCTION ... AS '...'` bodies are never scanned

`maskSql` blanks every plain string literal, so a body written as a single-quoted literal (rather than dollar-quoted) is invisible to R1, R2 and the R4 statement scan; R3 reads literals only inside a dynamic `EXECUTE`. Probe: `DO 'BEGIN SET ROLE x; PERFORM f(); END';`, `DO 'BEGIN EXECUTE ''GRANT r TO CURRENT_USER''; END';` and `CREATE FUNCTION f() ... LANGUAGE plpgsql AS 'begin set role x; perform g(); end';` all scan `0 refusal(s)`, exit 0. The header's limitation list does not name this. Minimal fix: treat a single-quoted literal directly after `DO` (optionally `DO LANGUAGE x`) or after `AS` as a body — unescape `''`, classify its text with the same rules, map lines back to the literal's start. Add a red fixture leg.

(SFH LOW items L1-L4 — unreadable-file stack trace, skipped non-.sql count, `--self-test` ignoring `--migrations`, the scan running twice in CI — are recorded here only, per V-4(a), and are not fixed.)

## Info

### IN-01 (LOW): the scope-end search crosses execution contexts: stored bodies and persistent clause forms are "closed" by a session `RESET ROLE`

**File:** `scripts/lint-migration-role-switch.mjs:361-377` (`judgeScope`)
**Issue:** `judgeScope` searches the rest of the file textually. A switch that is the last statement of a SQL-language body, and the clause forms that set `role` persistently, are cleared by a later top-level `RESET ROLE`, which cannot undo them. Probe results (all `[]`):
- `CREATE FUNCTION … LANGUAGE sql AS $$ SET ROLE authenticated $$; RESET ROLE;`
- the same with a `GRANT EXECUTE ON FUNCTION …` in between;
- `ALTER FUNCTION f() SET role = 'x'; RESET ROLE;`
- `ALTER ROLE authenticator SET role = 'anon'; RESET ROLE;`
- `CREATE FUNCTION … SET role = 'x' AS $$…$$; RESET ROLE;`

The PL/pgSQL twin is refused because `END` is a segment. The shapes need a stray reset, so the risk is low.
**Fix:** Bound the search at the end of the enclosing `dq.ranges` entry when the site is inside a dollar body. Treat a switch whose statement's first word is `ALTER` or `CREATE` (the clause forms) as unclosable, i.e. always `unclosed`.

### IN-02 (LOW): literal-segment anchoring misses several in-scope dynamic spellings

**File:** `scripts/lint-migration-role-switch.mjs:463-465`, `:482-494`
**Issue:** Probe results (all `[]`, each followed by a call):
- `EXECUTE '/* x */ SET ROLE authenticated'` (leading comment inside the literal);
- `EXECUTE 'DO $d$ BEGIN SET ROLE authenticated; PERFORM public.f(); END $d$'` (nested DO);
- `EXECUTE 'SELECT 1, set_config(''role'', …)'` and `'SELECT * FROM set_config(''role'', …)'` (set_config not at the segment start);
- `EXECUTE format('SELECT set_config(%L, %L, true)', 'role', r)`.

The last is the inconsistency with R2: R2 refuses any set_config whose first argument is not one plain non-role literal, while R3 refuses only a literal `''role''` at the segment start.
**Fix:** In `executeCarries`, strip `/*…*/` and `--` comments from the text before splitting. Search segments with an unanchored `set_config\s*\(` and judge the target the way `setConfigTargetsRole` does, so `%L` and concatenation count as possibly `role`. List the nested-DO gap as a stated limitation.

### IN-03 (LOW): quoted identifiers defeat three checks

**File:** `scripts/lint-migration-role-switch.mjs:332` (`SET_CONFIG_RE`), `:325` (`SCOPE_END_RE`), `:472` (`isRoleGrantToCurrent`)
**Issue:** `maskSql` keeps quoted identifiers as code, which causes three misses:
- `SELECT "set_config"('role', …)` and `pg_catalog."set_config"(…)` are not seen by R2;
- `GRANT SELECT ON "RESET ROLE" TO y;` provides a scope end that clears a preceding switch, and a following `SELECT f()` is never judged;
- `GRANT "on" TO CURRENT_USER` has an `ON` token, so R4 exempts it.

All three are contrived.
**Fix:** Allow an optional `"` around `set_config` in `SET_CONFIG_RE`, and blank quoted-identifier interiors in a copy used only for the `SCOPE_END_RE` and `\bON\b` tests.

### IN-04 (LOW, low confidence): the rest of a set_config's own statement is not judged

**File:** `scripts/lint-migration-role-switch.mjs:558-569`, `:365`
**Issue:** `SELECT set_config('role','authenticated',true), public.wrapper(); RESET ROLE;` is accepted, because `judgeScope` starts after the statement's `;`. Whether this crashes depends on when Postgres checks EXECUTE: a non-inlined SQL wrapper plans its body lazily, as the switched role. I could not measure that here. By the CONTEXT's statement-level wording the shape is arguably compliant.
**Fix:** Optional. Judge the tail of a set_config's own statement as a segment.

### IN-05 (LOW): `ALTER GROUP <role> ADD USER CURRENT_USER` is the same catalogue act as R4 and is not refused or listed

**File:** `scripts/lint-migration-role-switch.mjs:114-120` (limitation 9)
**Issue:** `ALTER GROUP x ADD USER CURRENT_USER` adds a role membership to the current user, as `GRANT x TO CURRENT_USER` does. Probe: `[]`. Phase 249 did not measure it. It goes through a different parse node, so the supautils crash may or may not follow. Limitation 9 lists the other unmeasured siblings, but not this one.
**Fix:** Add it to limitation 9, or refuse it under R4 (zero corpus hits, so it costs nothing today).

### IN-06 (LOW): tautological calibration in the floor arm

**File:** `src/__tests__/lint-migration-role-switch.test.ts:290`
**Issue:** The line above already proved `REFUSALS.length === REFUSALS_FLOOR`, so `REFUSALS.length + 1 === REFUSALS_FLOOR` is always false and the arm cannot fail.
**Fix:** Calibrate on a mutated copy, e.g. assert that `(REFUSALS.length + 1) === REFUSALS_FLOOR` makes the stale-low predicate fail, or drop the line.

### IN-07 (LOW): the data-dependence calibrations go red when the ledger reaches its stated aim of zero

**File:** `src/__tests__/lint-migration-data-dependence.test.ts:285`
**Issue:** `firstEntry` is `undefined` on an empty ledger. `s.replace(undefined, …)` looks for the string `"undefined"`, so every calibration fails with "did not change the text". The phase that repairs the last guard will hit a red that has nothing to do with its change.
**Fix:** Guard the calibrations: when the ledger is empty, splice a synthetic entry line into a copy instead.

### IN-08 (LOW): stale wording after the backlog deletion

**File:** `scripts/lint-migration-data-dependence.mjs:63`, `:988`, `:1013`
**Issue:** Line 63 still cites "the failure mode the backlog entry exists to prevent", and that entry is now deleted. The `parseBaseline` refusals still require a `# <destination phase>` and say "every entry names where that happens". Field 4 is now a class label and names no phase.
**Fix:** Reword these to "class label", and point line 63 at the ledger header.

### IN-09 (LOW): the self-test exercises a missing corpus, not an empty one

**File:** `scripts/lint-migration-role-switch.mjs:764-768`
**Issue:** The leg passes `no-such-corpus`, a path that does not exist, so it hits the "directory not found" branch. The "corpus is EMPTY" branch (`:650-657`) is not exercised by the self-test or by vitest. The CI assert step's `scanned -eq 0` check covers the output side only.
**Fix:** Add a vitest arm that scans an empty `mkdtempSync` directory and expects exit 1 with "the corpus is EMPTY".

### IN-10 (LOW): `ENTRY_CEILING` makes growth visible but not impossible, and CLAUDE.md says more than that

**File:** `scripts/lint-migration-data-dependence.mjs:222`, `CLAUDE.md:92-93`
**Issue:** The runner and the stale-HIGH vitest arm read the same constant. A PR that adds a line, bumps `ENTRY_COUNT` and raises `ENTRY_CEILING` passes everything. The code header says so honestly, and this matches the CONTEXT planner suggestion. The new CLAUDE.md sentence, "The ledger is shrink-only by `ENTRY_CEILING`", reads as a mechanism. With no human gate before PROD, a merge-base comparison (`git show origin/main:` of the constant) would make the rule mechanical.
**Fix:** Soften the CLAUDE.md sentence to "growth takes a visible third edit to `ENTRY_CEILING`". Optionally, add a CI comparison against the PR base.

### IN-11 (LOW): V-4(b) is open until the ship commit

**File:** `CHANGELOG.md` (not in the diff)
**Issue:** The branch deletes `[249-MIGRATION-ROLE-SWITCH-GUARD]` and `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` from `TODOS.md` and corrects both CLAUDE.md pointers. No CHANGELOG entry names either deletion yet: `CHANGELOG.md:591` still lists the 249 id as left open. This is a ship obligation, not a code defect. The CLAUDE.md coverage sentence for dynamic `EXECUTE` (`CLAUDE.md:221-224`) is accurate only once CR-01 and WR-01 are fixed.
**Fix:** At `/gsd-ship`, add a CHANGELOG entry that names both deleted ids.

### IN-12 (LOW): limitation 7's false positive is a realistic backfill shape with no opt-out

**File:** `scripts/lint-migration-role-switch.mjs:110-113`, `:343-351` (`statementFirstWord`)
**Issue:** `INSERT INTO profiles (id, role) SELECT id, CASE WHEN x THEN 'a' ELSE 'b' END FROM src ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;` is refused as `unclosed`. The probe confirms it. The shape is plausible in a role-column backfill. It fails loud and is documented, but it blocks the merge until the author rewrites it as a CTE.
**Fix:** Exempt a `SET` immediately preceded by `\bDO\s+UPDATE\s*$` in masked code before the first-word test. That spelling only occurs as a column assignment.

---

_Reviewed: 2026-12-07T20:29:10Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Fix round 1

Fixer: gsd-code-fixer. Scope: CR-01, WR-01, WR-02, SFH-M1 (MEDIUM and above). No LOW or Info item was touched. Each fix was shown RED against the pre-fix code (fixture or calibration added first, self-test or vitest failing), then GREEN after the fix. Nothing was neutered and restored, so no backup/`cmp` was needed.

| Finding | Fix commit | RED (pre-fix) | GREEN (post-fix) |
|---|---|---|---|
| CR-01 | `a8f18fff9` | Two shapes added to `r3-execute-role-switch.red.sql` (`'SET LOCAL ROLE ' \|\| quote_ident(v_role)`, `concat('SET ROLE ', v_role)`) and the leg count raised 8 to 10: `SELF-TEST FAIL: r3-execute-role-switch.red.sql was refused 8 time(s) ..., expected 10` | `SWITCH_SEGMENT_RE` also matches a literal segment that ends at `ROLE`; self-test OK, leg count 10 |
| WR-01 | `c5989ae76` | New `r3-execute-statement-between.red.sql` (3 refusals: each a switch plus a non-privilege statement in one literal, then a static `RESET ROLE`): `SELF-TEST FAIL: ... was NOT refused under R3-execute-role-switch` | `executeCarries` judges the literal's own segments after the switch with the shared privilege-only rule and records `statement-between`; self-test OK (8 red legs), and a privilege-only literal added to the R3 green fixture stays accepted |
| WR-02 | `22d489248` | Calibrations inserting `continue-on-error: true` and `if: false` on the scan step added first, in both test files: `the assertion still holds after the calibration, so it cannot fail` (one failure in each file) | Both `soft` predicates now include `/^\s*(- )?(if\|continue-on-error):/`; 36/36 tests pass |
| SFH-M1 | `bf0e60f58` | New `r1-single-quoted-body.red.sql` (3 refusals) and an R4 shape inside a single-quoted DO body (count 4 to 5): `SELF-TEST FAIL: r1-single-quoted-body.red.sql was NOT refused under R1-set-role` and `r4-... was refused 4 time(s) ..., expected 5` | A single-quoted literal directly after `DO`, `DO LANGUAGE x` or `AS` is classified on its own with the same rules, lines mapped back; self-test OK (9 red, 5 green legs); corpus scan still `0 refusal(s)` over 358 migrations with an unchanged census |

Gates after the last fix: `--self-test` exit 0 (4 refusals, 9 red and 5 green legs, floor 4 unchanged); corpus scan exit 0 (358 migrations, 0 refusals); data-dependence scan exit 0 (83 refusals, 83 allowlisted, 0 NEW); vitest on the three named test files passes (`test-restore-workflow-wiring` passes 151/151, but one shell-spawning arm hit the 5 s default timeout once under load and passed with `--testTimeout 60000`); `npm run typecheck` clean; `npx eslint` clean on the three touched test files.

Header text updated in `scripts/lint-migration-role-switch.mjs`: R1 (single-quoted bodies), R3 (a literal ending at ROLE), the scope-check paragraph (statements inside one EXECUTE literal) and a new limitation 11 (an `E'...'` body and a quote after a comment are not read; the scope check stops at a body's edge).

Residual notes, not fixed (out of scope for this round): `'SET ROLE ' || 'NONE'` is now refused (an over-refusal biased toward refusing, contrived); a reset inside one EXECUTE literal does not make the later file text count as closed, which is the existing behaviour. IN-11 stands: the CLAUDE.md coverage sentence is accurate now that CR-01 and WR-01 are fixed, and the CHANGELOG obligation remains for `/gsd-ship`.
