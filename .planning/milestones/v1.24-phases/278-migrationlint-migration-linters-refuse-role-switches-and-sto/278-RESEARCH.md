# Phase 278: MIGRATIONLINT - Research

**Researched:** 2026-12-07
**Domain:** repo-internal CI tooling: a hermetic Node `.mjs` migration linter in the `sql-gate-lint` family, plus a shrink-only ledger pin
**Confidence:** HIGH on structure, wiring and the LEFT-01 mechanism (all read or run this session); MEDIUM on the exact "possibly refused call" definition (a design choice, prototype-validated); the crash shapes themselves are as measured in Phase 249 and are not re-measured here.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Founder ruling, DECIDED 2026-12-07: "Delete it"**
- `TODOS.md` `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` is DELETED in this phase's ship PR (founder, 2026-12-07, answering the plan-time ruling LEFT-01 names: "Delete it (Recommended)"). With it, in the same PR: a dated CORRECTED note on the CLAUDE.md sentence that says the 83 guards "are carried by `[164.9-DATA-DEPENDENT-GUARD-CENSUS]`"; the ledger header of `scripts/lint-migration-data-dependence-baseline.txt` rewritten so it no longer points at TODOS.md, with the entry's trigger signature moved into it ("`apply-test` RED on a `RAISE` from a data-reading `DO` block while PROD's `plan` dry-run is CLEAN; red on both sides is an ordinary bad migration"); the 83 `# [164.9-DATA-DEPENDENT-GUARD-CENSUS]` tags kept, as a class label only; and the deletion named in the CHANGELOG entry. Repairing the guards stays out of scope. Reversibility: costly.

**Locked by REQUIREMENTS.md / ROADMAP (not open)**
- The DEBT-11 rule lives in the `sql-gate-lint` family, scans `supabase/migrations/*.sql`, ships a red and a green fixture, and has no opt-out marker of any kind. It carries no ledger and no allowlist: the measured corpus has zero executable hits, so the rule starts at zero and stays there.
- LEFT-01 replaces the TODOS.md-reading arm with a pin on the invariant (shrink-only ledger; every entry names an existing migration and a declared rule). No test or script reads `TODOS.md` to keep an entry alive (V-4).
- V-4(b): this phase's ship PR deletes `TODOS.md` `[249-MIGRATION-ROLE-SWITCH-GUARD]`, names it in the CHANGELOG entry, and adds a dated CORRECTED note to `CLAUDE.md` where it says the author-time migration refusal "is booked as `[249-MIGRATION-ROLE-SWITCH-GUARD]`" (the INTERIM OPERATING RULE paragraph, Phase 164.4.2 currency section).
- No red specimen is ever placed under `supabase/migrations/`, even temporarily: a merge there auto-applies to TEST then PROD with no human gate (V-3). Red specimens live in a fixtures directory or a temp corpus path.

**Decided autonomously (CONTEXT)**
- Rule placement: a new sibling script beside `scripts/lint-migration-data-dependence.mjs`, borrowing `maskSql` from `scripts/lint-sql-gates.mjs`, with its own `--self-test`, red and green fixtures, a self-test-first CI step pair in `sql-gate-lint` and a stdout census assertion, plus a contract test in the shape of `src/__tests__/lint-migration-data-dependence.test.ts`. The planner may still choose a different placement if research shows a better fit.
- Rule scope: any target role, including a variable target in `set_config`.
- A `CREATE FUNCTION` body counts as executable: scan dollar-quote interiors as code.
- `CURRENT_ROLE` is treated like `CURRENT_USER`; a privilege GRANT (one with an ON clause) is not a role grant and is not refused.
- Messages: file names, line numbers, rule ids and counts only, never statement text.

### Claude's Discretion
- The exact definition of "possibly refused function call" (for example: any call-shaped token after the switch and before `RESET ROLE` / `SET ROLE NONE` / end of scope, minus a stated set of always-PUBLIC pg_catalog built-ins, or simply every role switch followed by any call). Whatever is chosen is stated in the script header and covered by fixtures.

### Deferred Ideas (OUT OF SCOPE)
- Repairing the 83 data-dependent guards (REQUIREMENTS.md Out of Scope).
- Extending the role-switch refusal to `supabase/tests` (DEBT-11 scopes migrations only; the CLAUDE.md interim rule already covers sessions).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DEBT-11 | A migration with an executable `SET [LOCAL] ROLE` or `set_config('role', ...)` followed by a possibly refused function call, or a `GRANT <role> TO CURRENT_USER`, is refused at author time, in the `sql-gate-lint` family over `supabase/migrations/*.sql`, red and green fixture, no opt-out marker | Section "DEBT-11 design": detection approach validated by a throwaway prototype against all 358 migrations (0 refusals) and 22 red / 18 green synthetic shapes; template shape from `lint-migration-data-dependence.mjs`; every census it moves is listed |
| LEFT-01 | No test reads `TODOS.md` to keep `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` alive; the ledger shrinks only and every entry names an existing migration and a declared rule | Section "LEFT-01 design": measured that add-a-line-plus-bump is GREEN today on both linter and test; recommended `ENTRY_CEILING` pin copied from the repo's own `live-db-execution-ledger.mjs` precedent; header constraints the test's other arms impose |
| PROOF-01 | Every gate the phase relies on is shown RED on pre-fix code or a neutered copy with its named arm, restored from a byte backup, GREEN again, recorded verbatim in the plan SUMMARY | Section "PROOF-01 recipes": per-gate neuter edit, command, expected RED line (verbatim where captured this session, labelled DESIGN where the gate does not exist yet) |
</phase_requirements>

## Summary

Two independent deliverables, both small, both with a direct in-repo template. DEBT-11 is a new hermetic sibling script `scripts/lint-migration-role-switch.mjs` that copies the shape of `scripts/lint-migration-data-dependence.mjs` (rule table, floor, self-test legs over fixtures, census line, `--migrations` override, three-way entry guard) but carries no ledger. LEFT-01 replaces one test arm and adds one constant. The one genuinely new design call is the definition of "possibly refused function call", which CONTEXT leaves to discretion.

The key findings that change what the plan says: (1) `maskSql` blanks string literals **including their quotes**, and it scans dollar-quote **interiors as code**, so a masked scan cannot see `EXECUTE 'SET LOCAL ROLE x'` but can see `EXECUTE $q$SET ROLE x$q$`; the new linter must read the original text at the same offsets for literal targets (offsets are preserved). (2) LEFT-01's premise is confirmed by running it: adding a ledger line and bumping `# ENTRY_COUNT` in the same edit keeps both the linter and the vitest file GREEN today, so a ceiling constant outside the ledger is required, and the repo already has the exact precedent (`ENTRY_CEILING` in `scripts/live-db-execution-ledger.mjs`, with its stale-high direction held by a vitest arm). (3) Deleting the TODOS entry without touching the test turns today's test RED, measured two ways, so the test edit and the TODOS deletion must ship in one commit. (4) Phase 249's measured readings (`249-05-SUMMARY.md`) tell which shapes actually crash and which are only requirement text; the plan should not claim more than that.

**Primary recommendation:** Build `scripts/lint-migration-role-switch.mjs` with four rules (R1 `SET ... ROLE`, R2 `set_config` role target, R3 dynamic `EXECUTE` of a role switch, R4 `GRANT <role> TO CURRENT_USER|CURRENT_ROLE`), define "possibly refused call" as "anything other than the switch's own scope end follows it, and a switch never closed in the file counts as followed", wire a self-test/scan/assert step triple into `sql-gate-lint`, and add `export const ENTRY_CEILING = 83` to the data-dependence linter with a runner refusal above it and a vitest `toBe` arm below it.

## Architectural Responsibility Map

This phase has no browser, API or database tier. The tiers that apply are CI tooling tiers.

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Detect a role switch / role grant in a migration | Hermetic Node script (`scripts/lint-migration-role-switch.mjs`) | `src/__tests__/lint-migration-role-switch.test.ts` | The script is the gate; the test pins what the script's own self-test cannot (wiring, floor stale-low direction) |
| Run it on every PR | `.github/workflows/ci.yml` job `sql-gate-lint` | `src/__tests__/test-restore-workflow-wiring.test.ts` (executes the assert step under `bash -e`) | `sql-gate-lint` is gated with no tolerance by the `frontend` aggregator |
| Shrink-only ledger pin | `scripts/lint-migration-data-dependence.mjs` (`ENTRY_CEILING`, upper bound) | `src/__tests__/lint-migration-data-dependence.test.ts` (stale-high direction) | Two layers: the runner holds the bound it can see, vitest holds the direction it cannot |
| Remove the TODOS dependency | `scripts/lint-migration-data-dependence-baseline.txt` header + test arm | `CLAUDE.md`, `TODOS.md`, `CHANGELOG.md` | V-4(b): pointers fixed in the same PR |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| Node builtins only (`node:fs`, `node:url`, `node:path`) | CI pins `node-version: 22` in `sql-gate-lint` | The linter | Sibling linters have zero dependencies; `sql-gate-lint` runs no `npm ci`, so a dependency would not resolve there |
| `maskSql` from `scripts/lint-sql-gates.mjs` | repo | Comment/string/dollar-quote-aware lexer | The repo's only one; decision D-05 of 164.x forbids a third lexer |
| `dollarBodyRanges` from `scripts/extract-reference-inserts.mjs` | repo | Where each dollar-quoted body starts | Already imported by the sibling linter; returns `{ranges:[[start,end,depth]]}` (probe output `{"ranges":[[3,46,0]]}`) |
| vitest | 5.0.5 (ran this session) | Contract test | Existing test file is the template |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| New sibling script | A new rule inside `lint-sql-gates.mjs` | That linter scans `supabase/tests`, has a pinned `7 rules` self-test line (`lint-sql-gates self-test OK: 7 rules, red+green each.`) and a per-file allowlist; a migrations rule would move its census and conflate two corpora |
| New sibling script | A new rule inside `lint-migration-data-dependence.mjs` | That one scans only inside `DO` blocks, carries a ledger and `REFUSALS_FLOOR`; a role switch can be top level and this rule must carry no ledger |
| Statement-level "followed by anything" | Call-shaped-token scan minus a PUBLIC built-in allowlist | Needs a maintained non-call keyword list and a built-in allowlist (a second drifting list); under-approximates (a trigger, RLS policy or default expression reaches a function with no call token). See Discretion |

**Installation:** none. **Version verification:** not applicable (no external package).

## Package Legitimacy Audit

No external package is installed or added by this phase. `package.json` is touched only for the version string (see Ship obligations). Nothing to run through the legitimacy seam.

**Packages removed due to [SLOP] verdict:** none. **Packages flagged [SUS]:** none.

## Architecture Patterns

### System Architecture Diagram

```
 PR touching scripts/ or supabase/migrations/** (docs_only != 'true')
        |
        v
 ci.yml job sql-gate-lint (ubuntu-latest, node 22, no npm ci)
        |
        |-- step: node scripts/lint-migration-role-switch.mjs --self-test
        |        loads scripts/lint-migration-role-switch-fixtures/*.sql
        |        every rule must FIRE on its red leg and stay SILENT on its green leg
        |        prints: "... self-test OK (N refusals, red+green each.)"
        |
        |-- step: node scripts/lint-migration-role-switch.mjs           (mode-identity bare line)
        |        readdirSync(supabase/migrations)/*.sql (top level)
        |          -> per file: maskSql(src) + dollarBodyRanges(src)
        |          -> sites: R1 static SET..ROLE | R2 set_config | R3 EXECUTE literal
        |          -> scope check: next statement must be RESET ROLE / SET ROLE NONE
        |          -> R4: ON-less GRANT .. TO CURRENT_USER|CURRENT_ROLE (unconditional)
        |          -> REFUSED <file>:<line> [<rule>]   (no statement text)   exit 1
        |          -> census line on stdout                                    exit 0
        |
        '-- step: assert step re-runs the scan with stdout captured,
                 greps the census line (grep -a), MEASURE_FAILs on: silent exit 0,
                 grep fault, 0 migrations, 0 inspected statements
```

### Recommended Project Structure
```
scripts/
  lint-migration-role-switch.mjs                 # the gate (copy the data-dependence shape, no baseline)
  lint-migration-role-switch-fixtures/           # red + green *.sql; NEVER under supabase/migrations/
src/__tests__/
  lint-migration-role-switch.test.ts             # contract test (AIM, floor stale-low, wiring, e2e commands)
```

### Pattern 1: the sibling shape (copy, do not reinvent)
Everything below is read from `scripts/lint-migration-data-dependence.mjs` this session.

| Element | What the sibling has [VERIFIED: scripts/lint-migration-data-dependence.mjs] | New script |
|---------|------|-----|
| Imports | `import { maskSql } from "./lint-sql-gates.mjs";` `import { dollarBodyRanges } from "./extract-reference-inserts.mjs";` (lines 114-115) | same |
| Paths | `export const DEFAULT_MIGRATIONS = join(REPO_ROOT, "supabase", "migrations");` and `export const FIXTURE_DIR = "scripts/lint-migration-data-dependence-fixtures";` (lines 119, 125) | `FIXTURE_DIR = "scripts/lint-migration-role-switch-fixtures"`; no `DEFAULT_BASELINE` |
| Rule table | `export const REFUSALS = [ {id,title,why}, ... ]` (line 150), 5 entries | 4 entries, see below |
| Floor | `export const REFUSALS_FLOOR = 5;` (line 194); runner refuses when `REFUSALS.length < REFUSALS_FLOOR`; vitest holds stale-low with `.toBe(REFUSALS_FLOOR)` | `REFUSALS_FLOOR = 4` |
| Legs | `export const SELF_TEST_LEGS = [ {fixture, colour, rule, expect?, why} ]` (line 203); `selfTest` asserts every rule has >=1 red AND >=1 green leg, fixture present, red leg fires under THAT rule, `expect` matches the named relation, green leg fires nothing, empty-corpus scan exits non-zero | `expect` cannot be a relation; use `via` (`statement-between` / `unclosed` / `execute`) |
| Self-test OK line | `SELF_TEST_OK_RE = /^lint-migration-data-dependence self-test OK \([0-9]+ refusals?, red\+green each\.\)$/;` (lines 1011-1012) | `lint-migration-role-switch self-test OK (N refusals, red+green each.)` |
| Census line | `CENSUS_RE = /^lint-migration-data-dependence: corpus [0-9]+ migration\(s\), [0-9]+ anonymous block\(s\); [0-9]+ refusal\(s\), [0-9]+ allowlisted, [0-9]+ NEW\.$/;` (lines 1008-1009) | no ledger, so drop `allowlisted`/`NEW`; see census proposal |
| Corpus walk | `readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()`; refuses a missing dir and an EMPTY corpus; an unlexable file is a refusal ("could not measure is never a pass") (lines 1018-1080) | same, top level only |
| CLI | `runCli(argv)` handles `--migrations <dir>`, `--baseline <file>`, `--self-test`; unknown arg exits 1 (lines 1203-1226) | keep `--migrations` and `--self-test`; drop `--baseline` |
| Entry guard | three-way: `resolve(ENTRY) === resolve(selfPath) || samePath(...)` runs `main`; basename match but different path writes "REFUSING TO EXIT SILENTLY" and `process.exit(2)` (lines 1249-1267) | copy verbatim, change the name |
| Output policy | header: "Every message printed here carries FILE NAMES, LINE NUMBERS, RELATION NAMES, VARIABLE NAMES and COUNTS only - never statement text" (lines 70-73); CONTEXT narrows the new script to file, line, rule id, counts | no identifiers at all |

`--migrations` exists today, so PROOF-01 red specimens go to a temp corpus directory and never near `supabase/migrations/`.

### Pattern 2: what `maskSql` does to each shape (measured)
`maskSql` is `lint-sql-gates.mjs` lines 334-433. Source facts [VERIFIED: scripts/lint-sql-gates.mjs:334-433]: comments blanked, `'...'` blanked via `blank(i, j)` where `i` is the opening quote (so the **quotes are blanked too**), `E'...'` honours backslashes (the `E` stays as code), `"..."` identifiers are skipped over and **stay visible**, `$tag$` delimiters blanked and the **interior is scanned as code**. Output has the same length as the input (`const out = src.split("")`), so offsets and line numbers survive and the original text can be sliced at the same indices.

Measured output of a scratch probe (`$SCRATCH` = the session scratchpad, a copy of the repo scripts; nothing under the repo changed):

| Source | Masked (spaces shown as written) |
|--------|----------------------------------|
| `DO $b$ BEGIN EXECUTE 'SET LOCAL ROLE x'; END $b$;` | `"DO     BEGIN EXECUTE                   ; END    ;"` (literal invisible) |
| `... EXECUTE format('SET ROLE %I', r); ...` | `"DO     BEGIN EXECUTE format(             , r); END    ;"` |
| `... RAISE EXCEPTION 'do not SET ROLE here'; ...` | `"DO     BEGIN RAISE EXCEPTION                       ; END    ;"` (RAISE text invisible, so it can never match) |
| `UPDATE profiles SET role = 'both' WHERE id = 1;` | `"UPDATE profiles SET role =        WHERE id = 1;"` (the corpus shape stays visible) |
| `... DO UPDATE SET role = EXCLUDED.role;` | unchanged (visible) |
| `SELECT set_config('role', 'authenticated', true);` | `"SELECT set_config(      ,                , true);"` (the target is invisible) |
| `SET ROLE 'authenticated';` | `"SET ROLE                ;"` |
| `SET LOCAL ROLE "authenticated";` | unchanged (quoted identifier stays) |
| `... EXECUTE $q$SET ROLE x$q$; ...` | `"DO     BEGIN EXECUTE    SET ROLE x   ; END    ;"` (interior is CODE, visible) |
| `-- SET ROLE x` and `/* SET ROLE y */` | fully blanked |

Two consequences the plan must carry: (a) a literal `set_config` target and any `EXECUTE` literal must be read from the **original** text at masked offsets; (b) a role switch quoted inside a **dollar-quoted** string (a `COMMENT ... IS $c$...$c$` or a dollar-quoted RAISE message) is visible to a masked scan, the same limitation the sibling declares for dollar bodies; it is a stated limitation, not fixable without a second lexer. The comment on `DO_INTRODUCER_RE` in the sibling says maskSql "keeps its quotes"; the source and the probe show it blanks them. Rely on the measured behaviour. [VERIFIED: scripts/lint-migration-data-dependence.mjs:435-437 vs scripts/lint-sql-gates.mjs:404]

### Pattern 3: the recommended detection (prototype-validated)

**Definition of "possibly refused function call" (Discretion item; recommended, and it is what the prototype implements):**

> A role switch is refused unless the very next statement is its own scope end (`RESET ROLE`, or `SET [SESSION|LOCAL] ROLE NONE`). Anything else after the switch before a scope end is treated as "a possibly refused call", and a switch that is never closed in the file is treated as followed by one, because the scan cannot see what runs next in the same session or transaction.

Why this and not "call-shaped tokens minus built-ins":
1. "Possibly" is the honest word. Any statement run under the switched role can reach a function it may not EXECUTE without a call token appearing: an RLS policy qualifier, a trigger, a column default, a view or generated column, an operator. A token scan under-approximates exactly the crash class (Phase 249 V1 is a postgres session that switches role and is then refused EXECUTE on a function).
2. No keyword lists to maintain: a call-token scan needs a non-call keyword set (`VALUES (`, `ON CONFLICT (`, `INSERT INTO t (`, `varchar(10)`, `CHECK (`, `OVER (` ...) and a PUBLIC pg_catalog allowlist. Both drift.
3. Fail-closed is the right direction here. A false positive costs one migration edit (do the work as the migration owner, or move role-behaviour assertions to `supabase/tests`, which the CLAUDE.md interim rule already covers). A false negative is an auto-applied migration with no human gate that crashes PROD's backend (`17.6.1.104`).
4. It costs nothing today: 0 hits across the corpus (below).

Honest consequence to state in the script header: this rule refuses every role switch except one immediately closed, with no opt-out. A future migration that legitimately needs `SET LOCAL ROLE supabase_admin; ...; RESET ROLE;` is refused by design (the TODOS trigger names exactly that case: "the first migration that needs a role switch") and resolving it is a founder ruling to narrow the rule, never a marker. CONTEXT locks "any target role", so the rule does not narrow to the hint roles `anon, authenticated, service_role`.

The alternative (Option B) if the planner prefers the literal ROADMAP wording: after the switch, refuse the first `identifier (` token (optionally schema-qualified) that is not in a pinned `SQL_PAREN_WORDS` set, with no built-in allowlist. Cost: the keyword set above, and the trigger/RLS/default blind spot. Not recommended.

**Rules (4, floor 4):**

| Rule id (proposed) | Site | Refused when |
|---|---|---|
| `R1-set-role` | `SET [SESSION\|LOCAL] ROLE <x>` (x not `NONE`), or `SET [SESSION\|LOCAL] role =\|TO <x>`, quoted `"role"` allowed | the scope check below fails, **and** the enclosing statement's first word is not `UPDATE`/`INSERT`/`MERGE`/`WITH` (those are column assignments: `UPDATE t SET role = ...`, `ON CONFLICT ... DO UPDATE SET role = ...`) |
| `R2-set-config-role` | `set_config(` whose first argument is not a single string literal other than `'role'` (so `'role'` and any variable or concatenated target count) | the scope check fails |
| `R3-execute-role-switch` | any `EXECUTE` not followed by `ON`/`FUNCTION`/`PROCEDURE`/`ROUTINE` (so `GRANT EXECUTE ON ...` and `REVOKE EXECUTE ON ...` are excluded), whose string literals, read from the original text, contain a switch or a `set_config` role call at the start of a `;`-segment, per literal or concatenated | the scope check fails |
| `R4-grant-role-to-current-user` | `GRANT` statement with no `ON` token and `TO ... CURRENT_USER\|CURRENT_ROLE`, in code or in an `EXECUTE` literal | **always** (no scope): Phase 249 measured V3 crashing both images with nothing after it |

Scope check: from the end of the switch statement (next `;` in masked code) to the first `RESET ROLE` / `SET [SESSION|LOCAL] ROLE NONE` in masked code, the text must be whitespace only; no scope end in the rest of the file also fails (`via: unclosed`). It is textual, not control-flow: a reset inside an `IF` branch ends the scope for the scan; a stray `END IF;` between switch and reset counts as a statement. Both are stated limitations that bias toward refusing, except the first, which biases toward allowing and must be listed.

**Why `CURRENT_ROLE` equals `CURRENT_USER`:** locked by CONTEXT. Do not extend R4 to `SESSION_USER` or to `GRANT <role> TO <named role>` without a ruling: see Open Questions 2.

**Census the scan should print and the assert step should check** (measured by the prototype over the 358 files; the numbers are indicative and must be regenerated by the real script): `set_config` calls inspected 12, dynamic `EXECUTE` statements inspected 21, `GRANT` statements inspected 212. All three are non-zero on the real corpus, so they can serve as the non-vacuity witness that the data-dependence census gets from its `anonymous block(s)` count (a scan that found no `GRANT` in 358 migrations is a broken scanner). Suggested line: `lint-migration-role-switch: corpus N migration(s), G GRANT statement(s), E dynamic EXECUTE(s), C set_config call(s) inspected; 0 refusal(s).`

### Fixtures (red and green; all under `scripts/lint-migration-role-switch-fixtures/`)
Every red fixture is a refusal the prototype fired; every green one stayed silent.

| Fixture (proposed) | Colour | Rule | Shape |
|---|---|---|---|
| `r1-set-role.red.sql` | red | R1 | `BEGIN; SET LOCAL ROLE x; SELECT f(1); RESET ROLE; COMMIT;` (`via: statement-between`) |
| `r1-set-role-eq-form.red.sql` | red | R1 | `SET role = 'x';` and `SET LOCAL role TO x;` and quoted `SET "role" = x;` |
| `r1-set-role-unclosed.red.sql` | red | R1 | `SET SESSION ROLE x;` with no reset (`via: unclosed`) |
| `r1-set-role-in-body.red.sql` | red | R1 | the switch inside a `DO` body and inside a `CREATE FUNCTION` body (CONTEXT: stored bodies count) |
| `r1-clause-level.red.sql` | red | R1 | `CREATE FUNCTION ... SET role = 'x'` and `ALTER ROLE r SET role TO 'x'` (only if the planner takes the clause-level closure; see Limitations) |
| `r1-set-role.green.sql` | green | R1 | the corpus shapes: `UPDATE ... SET role = 'both'`, `ON CONFLICT (a) DO UPDATE SET role = EXCLUDED.role`, a CTE `WITH ... UPDATE ... SET role`, an `IF ... THEN UPDATE ... SET role`, a `RAISE EXCEPTION '... SET ROLE ...'` string, a `--` and a `/* */` comment naming it, `ALTER TABLE ... ALTER COLUMN role SET NOT NULL`, a closed `SET LOCAL ROLE x; RESET ROLE;` and `SET ROLE NONE` |
| `r2-set-config-role.red.sql` | red | R2 | `set_config('role','authenticated',true)` then a call; and a variable target `set_config(v_target,'x',true)` |
| `r2-set-config-role.green.sql` | green | R2 | `set_config('quantalyze.sanitize_in_progress','on',true)`, `pg_catalog.set_config('search_path','',true)` |
| `r3-execute-role-switch.red.sql` | red | R3 | `EXECUTE 'SET LOCAL ROLE x'`, `EXECUTE format('SET ROLE %I', r)`, `EXECUTE format('%s','SET ROLE x')`, `EXECUTE 'SET ' \|\| 'ROLE x'`, `EXECUTE 'SELECT 1; SET ROLE x'`, `RETURN QUERY EXECUTE ...`, `FOR r IN EXECUTE ... LOOP`, and a dollar-quoted `EXECUTE $q$SET ROLE x$q$` |
| `r3-execute-role-switch.green.sql` | green | R3 | `EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t)`, `EXECUTE 'COMMENT ON TABLE t IS ''never SET ROLE here'''`, `GRANT EXECUTE ON FUNCTION ...`, `REVOKE EXECUTE ON FUNCTION ...`, `ALTER DEFAULT PRIVILEGES ... GRANT EXECUTE ON FUNCTIONS TO ...` |
| `r4-grant-role-to-current-user.red.sql` | red | R4 | `GRANT authenticated TO CURRENT_USER;`, `GRANT a, b TO current_role WITH ADMIN OPTION;`, the same inside a `DO` body, and inside `EXECUTE '...'` |
| `r4-grant-role-to-current-user.green.sql` | green | R4 | `GRANT SELECT ON public.t TO CURRENT_USER;`, `GRANT EXECUTE ON FUNCTION public.f() TO CURRENT_USER;` (an ON clause makes it a privilege grant). ⛔ Do NOT put `GRANT <role> TO <named role>` (for example `TO postgres`) in a green fixture: in a postgres-run migration that is the same act as `TO CURRENT_USER` and nothing read this session says it is safe; see Open Questions 2 |

### Anti-Patterns to Avoid
- **A baseline or allowlist for the new rule.** Locked out by CONTEXT; the corpus has zero hits.
- **An opt-out marker of any kind** (`lint-disable`, a header comment). The sibling's header records why the hatch was refused; copy that paragraph.
- **A red specimen under `supabase/migrations/`, even for one local run.** V-3. `--migrations <temp dir>` exists for this.
- **Printing statement text, identifiers or a dollar-quote tag.** Public repo, world-readable Actions log.
- **A bare `grep` in the assert step.** CLAUDE.md and the repo's WR-04 convention: `grep -a`.
- **`|| true`, `|| exit 0` or a bare `exit 0` anywhere inside the new steps.** The sibling's contract test scans from its first step to the next job key, which will now include the new steps.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Comment/string/dollar-quote lexing | A new tokenizer | `maskSql` | A second lexer is a second place classification drifts (D-05) |
| Dollar-body boundaries | A regex over `$tag$` | `dollarBodyRanges` | Already the independent depth scan the sibling uses |
| Self-test/floor/census/entry-guard scaffolding | A new harness | Copy `scripts/lint-migration-data-dependence.mjs` | The three-way entry guard exists because a module that cannot recognise itself exits 0 having scanned nothing (measured incident recorded in the sibling's tail comment) |
| Shrink-only ceiling | A new mechanism | `ENTRY_CEILING` as in `scripts/live-db-execution-ledger.mjs` | The repo's own mechanical precedent; its contract test already holds the stale-high direction |
| Running assert-step bodies in tests | A new bash harness | The `runStep` / stub-`node` harness in `src/__tests__/test-restore-workflow-wiring.test.ts` | It exists because `bash -e` killed steps before their own MEASURE_FAIL |

**Key insight:** every control here is a copy of one the repo already trusts. The risk is not design novelty, it is copying one and silently dropping the arm that made it fail loud.

## LEFT-01 design

### Measured premise (CONTEXT asked for verification)
Runs in `$SCRATCH` (a copy of `scripts/`, `supabase/migrations`, the test file, `TODOS.md`, `ci.yml`; `node_modules` symlinked; nothing in the worktree edited):

- Baseline: `node scripts/lint-migration-data-dependence.mjs --self-test` prints `lint-migration-data-dependence self-test OK (5 refusals, red+green each.)`; the scan prints `lint-migration-data-dependence: corpus 358 migration(s), 441 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.`; `npx vitest run src/__tests__/lint-migration-data-dependence.test.ts` passes 17 of 17.
- Add a ledger line AND bump `# ENTRY_COUNT = 83` to 84 in the same edit, with a copy of the red `r1` fixture dropped into the scratch migrations dir: the scan prints `lint-migration-data-dependence: corpus 359 migration(s), 442 anonymous block(s); 84 refusal(s), 84 allowlisted, 0 NEW.` exit 0, and the vitest file still passes 17 of 17. **Confirmed: today nothing outside the ledger makes it shrink-only.** (Without the bump the run reds on `ENTRY_COUNT`; the bump is the only thing the author needs.)
- Pre-fix RED for the founder ruling, measured two ways on the unmodified test: with `TODOS.md` absent the arm `every entry names a migration that exists, a declared rule, and a booked destination` fails `Error: ENOENT: no such file or directory, open '.../TODOS.md'` (16 of 17 pass); with only the id text removed from `TODOS.md` it fails `AssertionError: :62 routes to [164.9-DATA-DEPENDENT-GUARD-CENSUS], which is not a booked id in TODOS.md - a destination nobody wrote is the FANOUT-GLOBAL-01 failure mode`. So deleting the entry without the test edit reds `main`; they ship together.

### What reads TODOS.md today
[VERIFIED: src/__tests__/lint-migration-data-dependence.test.ts] `const TODOS_PATH = join(REPO_ROOT, "TODOS.md");` and the single consuming arm `it("every entry names a migration that exists, a declared rule, and a booked destination", ...)` which does `readFileSync(TODOS_PATH, "utf8")`, extracts `/\[([A-Za-z0-9._-]+)\]/` from each entry's destination and asserts `todos` contains `[id]`. The linter does not read `TODOS.md` at all: `grep -n TODOS scripts/lint-migration-data-dependence.mjs` is empty, and `parseBaseline` requires only a `#` followed by non-empty text (it does not require a bracketed id). The linter's header says "the backlog entry exists to prevent" in prose about the long-deleted 164.8 entry; harmless.

### Recommended pin: copy the repo's own precedent
[VERIFIED: scripts/live-db-execution-ledger.mjs:135] `export const ENTRY_CEILING = 0;` with the enforcing arm at lines 508-515: `if (ledger.entries.length > Number(context.entryCeiling)) { problems.push(\`LEDGER GREW: ${ledger.entries.length} entr(y/ies) against a ceiling of ${context.entryCeiling}. ...\` ...`. [VERIFIED: src/__tests__/live-db-execution-ledger.contract.test.ts:152-170] holds the other direction: `.toBeLessThanOrEqual(ENTRY_CEILING)` and `expect(ENTRY_CEILING, \`RATCHET STALE: ...\`).toBe(entries)`. The contract test's own docblock carries a corrected claim the plan must repeat accurately: a ceiling equal to the count does not make growth impossible, it makes it **impossible to do silently** (three coordinated edits: the line, `# ENTRY_COUNT`, `ENTRY_CEILING`). Do not write "the ledger cannot grow".

Apply it:
1. In `scripts/lint-migration-data-dependence.mjs`: `export const ENTRY_CEILING = 83;` (regenerate: it must equal the ledger's entry count at ship time; read it by symbol, never restate it in prose), with a dated SHRUNK-comment list beneath it as in the precedent. In `scanCorpus`, directly after the existing `recorded !== entries.length` block, add a refusal when `baseline.entries.length > ENTRY_CEILING`, message modelled on `LEDGER GREW` (file = the ledger, no line, no statement text). Place it before the `if (bad) return 1;` so it prints with the other ledger refusals.
2. In `src/__tests__/lint-migration-data-dependence.test.ts`: import `ENTRY_CEILING`; add an arm `entries <= ENTRY_CEILING` and an arm `ENTRY_CEILING` `.toBe(entries)` (stale-high: a ceiling left above a shrunk ledger re-opens room), each with a `calibrate(...)` or an in-memory twin so it is proven able to fail. Where it lives: the ceiling is the linter's (runner sees growth in CI without vitest, the same layering as `REFUSALS_FLOOR`); the stale-high direction is the test's.
3. Replace the TODOS arm with an arm that keeps the two invariants the title promises and drops the third: every entry names an existing migration (`existsSync(join(REPO_ROOT, "supabase", "migrations", e.file))`), a declared rule (`ruleIds` contains `e.rule`), and carries exactly the class label, `expect(e.destination).toBe(\`# ${CLASS_LABEL}\`)` with `const CLASS_LABEL = "[164.9-DATA-DEPENDENT-GUARD-CENSUS]"` as the one place the label is spelled (the live-db contract test does the same: `const DESTINATION = "[164.9-LIVEDB-LANE-EXECUTION-CENSUS]";` and `expect(destination).toBe(\`# ${DESTINATION}\`)`, with no TODOS read). Also assert entry keys (`file|rule|relation`) are unique: a duplicated line plus a bump otherwise passes the count (the duplicate collapses in the linter's `allowed` map; measured: `84 allowlisted, 0 NEW`). Delete `TODOS_PATH` and the `readFileSync(TODOS_PATH...)`.
4. Update the test's docblock ("the LEDGER RATCHET in its stale-low direction") to name the ceiling.

Why a ceiling and not "recompute from git": the repo has no git-history gate and CLAUDE.md's rule is that the control must be a constant read by symbol.

### What the ledger header must keep for the test's other arms
[VERIFIED: src/__tests__/lint-migration-data-dependence.test.ts, the DIRECTION arm] The test asserts `/THIS FILE MUST ONLY SHRINK/`, `/REVERT THE MERGE/` and `/never cleared by relaxing the classifier/i`, and calibrates by replacing `"THIS FILE MUST ONLY SHRINK"`. Each phrase must stay on **one line** (a regex does not span the `# ` line prefix), and the current header carries them as: `# THIS FILE MUST ONLY SHRINK, and both directions are a hard failure:`, `# REVERT THE MERGE. Never an edit to .github/workflows/supabase-migrate.yml.`, `# ⛔ A red corpus scan is NEVER cleared by relaxing the classifier, by widening`. The count arm calibrates with `s.replace(/# ENTRY_COUNT = [0-9]+/, "# ENTRY_COUNT = 99999")`, and `parseBaseline` takes the **first** `ENTRY_COUNT[ =:]+([0-9]+)` match in the file (`recorded = recorded === null ? Number(pinned[1]) : recorded`): the line stays `# ENTRY_COUNT = <n>`, and no earlier header line may contain `ENTRY_COUNT` followed by digits (the word `ENTRY_CEILING` is a different token and is safe to mention).

The rewrite (lines currently reading `# [164.9-DATA-DEPENDENT-GUARD-CENSUS] in TODOS.md carries the owner, the` / `# trigger and the forbidden closures.`) must: drop the TODOS.md pointer; say the id survives as a class label only; move the trigger signature in verbatim from the ruling ("`apply-test` RED on a `RAISE` from a data-reading `DO` block while PROD's `plan` dry-run is CLEAN; red on both sides is an ordinary bad migration"); carry the entry's forbidden closures (relaxing the classifier, widening the ledger, adding an opt-out marker, deleting a line for any reason other than the scan no longer refusing it) and its note that repairing the 83 needs its own phase booked through `/gsd-phase`, so the deletion loses no obligation; and name `ENTRY_CEILING` as the growth bound. The 83 `# [164.9-DATA-DEPENDENT-GUARD-CENSUS]` destination tags stay byte-for-byte.

## Common Pitfalls

### Pitfall 1: the hygiene gate reads this very directory
**What goes wrong:** `npm run lint` runs `tsx scripts/check-planning-hygiene.ts`, whose rules 1-3 fail on the local username, an absolute macOS home path and the dash-mangled scratch-directory form of one, in ANY tracked file, `.planning/` included. [VERIFIED: scripts/check-planning-hygiene.ts rules list]
**How to avoid:** repo-relative paths only in PLAN.md, SUMMARY.md and this file; call the scratch copy `$SCRATCH` or "a copy outside the repo". The PROOF-01 transcripts in the SUMMARY are the likely leak: scrub the command output before pasting.

### Pitfall 2: the three-way entry guard
**What goes wrong:** a module whose entry guard cannot recognise itself exits 0 having scanned nothing, and an exit-code-only step is satisfied by it. **How to avoid:** copy the sibling's guard verbatim, and keep the assert step that greps the census line.

### Pitfall 3: `bash -e` and unbounded captures
**What goes wrong:** every `run:` is `bash -e {0}`; `set -uo pipefail` does not undo it, so an unbounded `node ... > log` or `grep` assignment aborts the step before its own `::error::`. [VERIFIED: docs/ci-yml-notes.md sql-gate-lint-3 and sql-gate-lint-5 dated corrections, ci.yml MIGDEP step] **How to avoid:** copy the MIGDEP step's `|| status=$?` and `|| census_rc=$?` bounds and the rc>1 branch, with `grep -a`.

### Pitfall 4: a stub `node` that matches the wrong arm
`src/__tests__/test-restore-workflow-wiring.test.ts` stubs `node` with `case "$*" in *lint-migration-data-dependence.mjs*) ...; *--self-test*) ...; *--audit*) ...; esac` and exits 64 for anything else. A new script name falls through to exit 64 unless an arm for it is added, and the new arm must come before `*--self-test*` if the executed step ever passes that flag. The assert step runs the bare scan only, so order is not a trap today; add the arm before `*--self-test*` anyway. The ci.yml-wide arms in that file (`COMBINED_WORKFLOWS`, `captureEchoSites(CI)`) are scoped to the redaction path and `psql` captures, and the WR-04 bare-`grep` rule is applied to the restore workflow only; none of them count a new Node-script step. [VERIFIED: src/__tests__/test-restore-workflow-wiring.test.ts reads at 5560-5660, 6590-6710]

### Pitfall 5: the sibling contract test's region scan now includes the new steps
`it("carries no softening token inside the new steps")` slices from the line containing `Data-dependence gate self-test` to the next job key (`/^  [a-z][a-z0-9-]*:$/`) and requires `region.length > 20` and no `|| true`, `|| exit 0` or bare `exit 0`. New steps placed after the data-dependence assert step fall inside it. Place them there (the tolerant predecessor proof in `scripts/classify-changed-paths.mjs` reads the LAST step header of a red `sql-gate-lint` log and needs the baseline-content-drift step's run line to stay exactly once; appending steps after it changes neither).

### Pitfall 6: ci.yml-note anchors are two-way pinned, but only for blocks that moved
[VERIFIED: src/__tests__/workflow-size-gate.test.ts `pointerFindings`, lines 95-112] every `docs/ci-yml-notes.md#<id>` in ci.yml must name an `<a id="<id>"></a>` line and every anchor must be pointed at. The Phase 260 rule moved only comment blocks of 2,000 bytes or more. Keep each new step's comment under that and inline, and no anchor is needed; if a block is moved, add `sql-gate-lint-6` / `sql-gate-lint-7` with matching `# Rationale: docs/ci-yml-notes.md#...` pointer comments. `ci.yml` is 407,273 bytes against `CEILING = 460_800`, so headroom is not a constraint.

### Pitfall 7: `ci.yml` run-line identity
The contract test pins `run: node scripts/lint-migration-data-dependence.mjs` exactly once and its `--self-test` twin exactly once. The new pair needs its own identical pin, and the assert step runs the same argv as the bare line with only stdout captured.

### Pitfall 8: ship hygiene (CLAUDE.md and founder memory)
`scripts/check-version-bump.mjs` runs in ci.yml: a PR touching non-`.planning/` files needs `VERSION` moved, `package.json` byte-equal, and a `CHANGELOG.md` heading `[<version>]`. Never write a CI skip token in a commit message or PR body, not even to deny it. No AI authorship trailer (founder, 2026-10-20). The ship branch changes nothing under `.planning/`. Re-pick the version digit from origin/main before the single CI run.

## Known limitations to state in the new script's header
Each probed on the throwaway prototype unless marked.

| Limitation | Measured | Disposition |
|---|---|---|
| Variable indirection: `v := 'SET ROLE x'; EXECUTE v;` | invisible to a masked scan | State it (the sibling's limitation 1 is the same shape). Not fixable without unmasking literals, which would make a RAISE message trip the gate |
| `EXECUTE` of a string built from a literal that is not at the start of a segment, e.g. `format('%s', v)` with the role in a variable | miss | State it |
| Role switch inside a dollar-quoted prose string (`COMMENT ... IS $c$ ... $c$`, a dollar-quoted RAISE) | would be seen as code | State it; corpus has 0 |
| Clause-level switches: `CREATE/ALTER FUNCTION ... SET role = x`, `ALTER ROLE/DATABASE ... SET role` | The prototype CLOSES them (statement-first-word test instead of statement-initial test): red fixture `r1-clause-level.red.sql` fires, `ALTER TABLE ... ALTER COLUMN role SET NOT NULL` and `CREATE FUNCTION ... SET search_path = ''` stay green, corpus stays at 0. Whether such a clause is even honoured by the server is not measured here (no database command was run): [ASSUMED] | Recommend closing it (about 10 lines). If the planner declines, list it here |
| `EXECUTE` outside statement position (`RETURN QUERY EXECUTE`, `FOR r IN EXECUTE`, `OPEN c FOR EXECUTE`) | CLOSED by treating every `EXECUTE` not followed by `ON`/`FUNCTION`/`PROCEDURE`/`ROUTINE` as dynamic: corpus 21 dynamic `EXECUTE`s inspected, 0 refusals | Adopt; both forms are red fixtures |
| Quoted name `SET "role" = x` | CLOSED by allowing optional double quotes around `role` in the pattern; red fixture fires | Adopt |
| `SET ROLE 'none'` (quoted none) | masked to blanks, so it is not seen as a scope end and is treated as a switch | Over-approximates (refuses). [ASSUMED] the server treats it as NONE |
| A reset inside an `IF` branch ends the scope for the scan; a stray `END IF;` between switch and reset counts as a statement | textual, no control flow | State both |
| `supabase/migrations/down/*.sql` (99 files) | outside the top-level glob; prototype scan of them: 0 refusals | The requirement text scopes `supabase/migrations/*.sql`. Say so; see Open Questions 3. "0 hits" in this research covers 358 top-level files and, separately, the 99 `down/` files |
| Dollar-body interiors, string/comment masking | by design | as the sibling |

**Reconciled corpus count:** CONTEXT says 359; a scan of `supabase/migrations` lists 359 directory entries, of which 358 are `*.sql` files and one is the `down` directory. The linters scan 358 (`non-sql: [ 'down' ]` in the probe).

## What the measured Phase 249 readings do and do not support
[VERIFIED: .planning/milestones/v1.23-phases/249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f/249-05-SUMMARY.md, "Results" table and "Reading"] V1, a `postgres` session that does `SET LOCAL ROLE authenticated` then is refused EXECUTE: crashes `17.6.1.104` (PROD's image) 3/3, survives `.113`. V3, `GRANT <role> TO CURRENT_USER` in a `postgres` session: crashes BOTH images 3/3. V2, the PostgREST shape (an `authenticator` session with `set_config('role','authenticated',true)`): no crash on either.

Consequences for the plan:
- R1 and R4 are measured crash shapes. R4 is unconditional because V3 crashed with nothing after it. R3 is R1 spelled dynamically.
- **R2 is requirement text, not a measured crash.** The only `set_config('role', ...)` shape measured was V2, which did not crash. A `set_config('role', ...)` in a `postgres` session was not measured: [ASSUMED] to follow V1. Keep R2 (DEBT-11 and ROADMAP name it), but do not describe it in the header as measured.
- `SET SESSION AUTHORIZATION` / `set_config('session_authorization', ...)` were never measured and are not in DEBT-11's text. [ASSUMED] equivalent. Recommend NOT adding them (scope; 0 corpus hits); list as a limitation. (The prototype v1 had it; v2 dropped it.)
- The Phase 249 ship note proposed also refusing bare `RESET ROLE`. DEBT-11 and ROADMAP SC1 govern and say switch-then-call, so a bare `RESET ROLE` stays allowed; the design uses it as the scope end.

## Censuses a new sibling moves (Q3)
Searched with `grep -a` over `src`, `scripts`, `.github`, `docs`, `CLAUDE.md`, `package.json`. File and symbol:

| Place | Moves? | Detail |
|---|---|---|
| `.github/workflows/ci.yml` job `sql-gate-lint` | adds 3 steps after the step named `Assert the data-dependence scan PRINTED its corpus census` and before `sql-mutation:` | self-test step, bare scan step (the mode-identity pin), assert step; names modelled on the siblings |
| `src/__tests__/lint-migration-data-dependence.test.ts` | arm `carries no softening token inside the new steps` now spans the new steps | no edit needed, but the new steps must be softening-free |
| `src/__tests__/test-restore-workflow-wiring.test.ts` | optional but recommended: a `describe` beside `MIGDEP_STEP` (const near `MIGDEP_STEP = "Assert the data-dependence scan PRINTED its corpus census"`) executing the new assert step under `bash -e` with the stub: extend the stub `node` `case` with an arm for the new script before `*--self-test*`, add the new log env var to `runStep`'s `env`, and copy the five arms (GREEN, silent zero, non-zero scan, faulting grep, empty corpus / zero inspected) with their `unbind(script, BOUNDS)` twins | the harness is local to that file; the bounds to unbind are `" || status=$?"` and `" || census_rc=$?"` |
| `docs/ci-yml-notes.md` | only if a comment block of 2,000 bytes or more is moved | anchors `sql-gate-lint-1..5` exist; the pointer test in `src/__tests__/workflow-size-gate.test.ts` pins both directions |
| `src/__tests__/lint-sql-gates.test.ts` | NO | its `sql-gate-lint` mentions are the aggregator job name in `DOCS_ONLY_TOLERANT_JOBS` and the tolerance table; its own census is `supabase/tests` file count, which this phase does not touch (fixtures live under `scripts/`) |
| `src/__tests__/contracts/ci-docs-path-filter.contract.test.ts` | NO | pins exactly one `run:` equal to the drift step line inside `sql-gate-lint`; appending steps does not move it |
| `scripts/classify-changed-paths.mjs`, `scripts/sql-gate-subset.mjs` | NO | `TOLERATED_DRIFT_CHECK = "sql-gate-lint"` reads the last step header; adding steps after the drift step is neutral |
| `src/__tests__/workflow-size-gate.test.ts` | headroom only | ci.yml 407,273 bytes vs `CEILING = 460_800` |
| `CLAUDE.md` "SQL gate integrity jobs" paragraph | recommended one-sentence addition | it names `lint-sql-gates.mjs`'s seven rules and the `lint-app-guc.mjs` sibling but not the data-dependence sibling; no test reads `CLAUDE.md` content (grep of `"CLAUDE.md"` literals in `src`/`scripts` is empty) |
| `vitest.node-env.ts` | NO | the existing sibling test runs under the default jsdom project and is not in `NODE_ENV_TEST_FILES`; a new test with `spawnSync` and `fs` can do the same |
| `scripts/check-planning-hygiene.ts` | no rule on these files; rules 1-3 scan every tracked file | Pitfall 1 |
| `scripts/check-version-bump.mjs` | yes, in the ship PR | Pitfall 8 |

## Citations of the two TODOS ids outside `.planning` (Q5)
`grep -a -rn` over the repo excluding `node_modules`, `.git`, `.planning`:

| Id | File and place | Needed per V-4(b) |
|---|---|---|
| `[249-MIGRATION-ROLE-SWITCH-GUARD]` | `TODOS.md`, the entry beginning `- [ ] **`[249-MIGRATION-ROLE-SWITCH-GUARD]` refuse the supautils crash shapes ...` | DELETE the whole entry (bullet through its `**Owner:**`/`**Trigger:**` paragraph and the trailing blank line) |
| | `CLAUDE.md`, INTERIM OPERATING RULE bullet, last sentence "The author-time migration refusal is booked as `[249-MIGRATION-ROLE-SWITCH-GUARD]`." | Add a dated `⛔ CORRECTED 2026-12-07 (Phase 278 MIGRATIONLINT)` note after it, keeping the sentence as lineage: the refusal is built, `scripts/lint-migration-role-switch.mjs`, in `sql-gate-lint`; it covers migrations only (a session is still the rule's own business) |
| | `CHANGELOG.md`, the v1.23 "Left open, by founder ruling" bullet | history, do not touch |
| `[164.9-DATA-DEPENDENT-GUARD-CENSUS]` | `TODOS.md`, the entry beginning `- [ ] **`[164.9-DATA-DEPENDENT-GUARD-CENSUS]` 83 anonymous-block guards across 63 applied ...`, under the heading `## Phase 164.9 (TESTISOLATION) — ids booked at planning time (logged 2026-09-21)` | DELETE the entry. The heading's only child is this entry (the next heading is `### SYNC-DRIFT-PAYLOAD-LOGGED-VERBATIM-01`); re-check at edit time and delete the empty heading too |
| | `CLAUDE.md`, the Phase 164.8 currency bullet, sentence "The 83 already-applied guards are carried by `[164.9-DATA-DEPENDENT-GUARD-CENSUS]`." and the later 2026-11-23 note that "`[164.9-DATA-DEPENDENT-GUARD-CENSUS]` was repointed" | Add a dated `⛔ CORRECTED 2026-12-07 (Phase 278 MIGRATIONLINT)` note after the bullet's last sentence, keeping both as lineage: the entry is DELETED by founder ruling; the id survives as a class label in the ledger; the 83 stay censused in `scripts/lint-migration-data-dependence-baseline.txt` under `ENTRY_CEILING` |
| | `scripts/lint-migration-data-dependence-baseline.txt` header (`# [164.9-DATA-DEPENDENT-GUARD-CENSUS] in TODOS.md carries the owner, the` / `# trigger and the forbidden closures.`) | rewrite (LEFT-01 design above) |
| | `scripts/lint-migration-data-dependence-baseline.txt`, 83 destination tags | KEEP |
| | `CHANGELOG.md` (several history lines: kept-on-purpose, repointed, ticked) | history, do not touch |
| | `src/__tests__/lint-migration-data-dependence.test.ts` | the TODOS arm, replaced; the test does not spell the id elsewhere today |
| | `scripts/live-db-execution-ledger.txt` header names the baseline file as the "two other shrink-only ledgers" idiom | no id; untouched |

Not cited by `supabase-migrate.yml`, any workflow, any runbook, any migration comment or any other test for either id (the first grep, which listed files by id, returned `CHANGELOG.md`, `TODOS.md`, `CLAUDE.md` and the ledger only). CLAUDE.md line numbers drift; cite these places by their sentence.

## Runtime State Inventory
Not a rename or migration phase. Omitted.

## Code Examples

### The shape of the core classifier (prototype-validated, NOT final)
Throwaway prototype, run against the real corpus (358 files, 0 refusals) and 22 red and 18 green synthetic shapes (all as expected). The planner should treat it as a reference for the detection logic, not as code to paste: it carries known roughness (an unused `BOUNDARY_WORDS` set, a no-op `(` branch in `stmtStart`, an R4 pre-filter that only affects the census) and must be rewritten to the sibling's `classifySource` / `{error, line}` contract.

```js
// Source: scratch prototype, 2026-12-07. Imports are the sibling's.
import { maskSql } from "./lint-sql-gates.mjs";
import { dollarBodyRanges } from "./extract-reference-inserts.mjs";

const ASSIGN_STMT = new Set(["UPDATE", "INSERT", "MERGE", "WITH"]);
const SWITCH_RE =
  /\bSET\s+(?:(?:SESSION|LOCAL)\s+)?(?:"?role"?\s*(?:=|\bTO\b)|"?role"?\s+(?!NONE\b)(?!=)(?!TO\b)\S)/i;
const SCOPE_END_RE =
  /\bRESET\s+ROLE\b|\bSET\s+(?:(?:SESSION|LOCAL)\s+)?"?ROLE"?\s+NONE\b/gi;
const GRANT_CURRENT_RE = /\bTO\b[\s\S]*?\b(?:CURRENT_USER|CURRENT_ROLE)\b/i;

// R1: a switch anywhere, unless its enclosing statement is a column assignment.
//     firstWord(idx) = first word after the last `;` / THEN / ELSE / BEGIN / LOOP / EXECUTE
//     / dollar-body start before idx, read from MASKED code.
// R2: set_config( ... ) -> read the first argument from the ORIGINAL src at the same offset;
//     allowed only if it is a single string literal that is not 'role'.
// R3: every EXECUTE not followed by ON|FUNCTION|PROCEDURE|ROUTINE: collect the text maskSql
//     blanked inside the statement (regions separated by CODE characters), drop quotes,
//     test each ';'-segment of each region and of the regions joined with a space against
//     an ANCHORED copy of SWITCH_RE / set_config('role'...) / ON-less GRANT..TO CURRENT_USER.
// scope check for R1-R3 sites:
//   from = nextSemicolon(site) + 1; end = first SCOPE_END_RE match in masked code at/after `from`
//   refuse when end === null  ("unclosed")  OR  masked.slice(from, end).trim() !== ""
//   ("statement-between")
// R4: any GRANT statement in masked code with no /\bON\b/ and GRANT_CURRENT_RE -> refuse unconditionally.
```

### The test arm that replaces the TODOS read (shape)
```ts
// Source: derived from src/__tests__/lint-migration-data-dependence.test.ts and
// src/__tests__/live-db-execution-ledger.contract.test.ts (both read this session)
const CLASS_LABEL = "[164.9-DATA-DEPENDENT-GUARD-CENSUS]";

it("every entry names a migration that exists, a declared rule and the class label", () => {
  const ruleIds = new Set((REFUSALS as Array<{ id: string }>).map((r) => r.id));
  const keys = new Set<string>();
  for (const e of parsed.entries) {
    expect(existsSync(join(REPO_ROOT, "supabase", "migrations", e.file)), `:${e.lineNo} ${e.file}`).toBe(true);
    expect(ruleIds, `:${e.lineNo} names an undeclared rule ${e.rule}`).toContain(e.rule);
    expect(e.destination, `:${e.lineNo}`).toBe(`# ${CLASS_LABEL}`);
    keys.add(`${e.file}|${e.rule}|${e.relation}`);
  }
  expect(keys.size, "a duplicated ledger line was added to pass a count").toBe(parsed.entries.length);
});

it("ENTRY_CEILING: at or under it, and not STALE", () => {
  expect(parsed.entries.length).toBeLessThanOrEqual(ENTRY_CEILING);
  expect(ENTRY_CEILING, "RATCHET STALE: lower ENTRY_CEILING in the commit that shrank the ledger").toBe(parsed.entries.length);
});
```

## State of the Art

| Old approach | Current approach | When changed | Impact |
|---|---|---|---|
| Ledger shrink-only as header prose plus a count line | Prose plus a ceiling constant read by symbol | `ENTRY_CEILING` in `live-db-execution-ledger.mjs` (2026-09-21) | The same fix applies to the data-dependence ledger |
| A test keeps a TODOS id alive | Pin the invariant; the id is a class label | V-4 (founder 2026-11-14) | LEFT-01 |
| Author-time refusal booked in TODOS | Built linter | Phase 278 | `[249-MIGRATION-ROLE-SWITCH-GUARD]` closes |

**Deprecated/outdated:** the `DO_INTRODUCER_RE` comment claiming `maskSql` keeps a literal's quotes (it blanks them).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | `SET SESSION AUTHORIZATION` and `set_config('session_authorization', ...)` behave like a role switch for the supautils crash | Phase 249 readings | Low: recommended NOT in scope; if the founder wants it, one regex alternative and two fixtures |
| A2 | `GRANT <role> TO <named role>` and `TO SESSION_USER` in a postgres-run migration is the same act as `TO CURRENT_USER` | Rules / Open Questions 2 | If a named-role grant is safe, refusing it would block legitimate membership grants; if unsafe, leaving it unrefused leaves a hole. Not measured; stays out of the rule and out of green fixtures |
| A3 | `set_config('role', ...)` in a `postgres` session crashes like V1 | Phase 249 readings | R2 is kept on requirement text; its header wording must not claim a measurement |
| A4 | A function-level or `ALTER ROLE/DATABASE ... SET role` clause is honoured by the server at call or login time | Limitations | If not honoured, closing it is harmless over-refusal on a shape nobody writes |
| A5 | The Supabase CLI reads only top-level `supabase/migrations/*.sql`, applies a file's statements as one transaction, and a plain/`SESSION` role switch can outlive the file in the connection | Rule scope, `down/`, "unclosed" | If a session switch cannot outlive a file, "unclosed" over-refuses a harmless trailing switch (still no corpus cost) |
| A6 | Corpus census counts (`set_config` 12, dynamic `EXECUTE` 21, `GRANT` 212; 99 `down/` files) | Census | Indicative; the real script prints the authoritative numbers |
| A7 | `SET ROLE 'none'` is treated by the server as `NONE` | Limitations | Over-refusal only |

## Open Questions

1. **Narrow the target roles?**
   - What we know: CONTEXT locks "any target role"; Phase 249 measured only the hint roles `anon, authenticated, service_role`; a future legitimate need such as `SET LOCAL ROLE supabase_admin` (the TRUNCREVOKE-ADMIN-DETECTOR entry exists because that role is real) would be refused by design.
   - What's unclear: whether the founder wants a narrower rule once such a migration appears.
   - Recommendation: ship as locked; the header says narrowing is a founder ruling, never a marker.
2. **`GRANT <role> TO <named role>` and `TO SESSION_USER`.**
   - What we know: the corpus has 0 ON-less `GRANT` statements (measured over masked code), and `SESSION_USER` appears once in a non-GRANT context; V3 was measured only for `CURRENT_USER`.
   - What's unclear: whether a named-role membership grant in a postgres session crashes.
   - Recommendation: keep R4 at `CURRENT_USER|CURRENT_ROLE` as locked; add `SESSION_USER` only on a ruling; never place a named-role grant in a green fixture. If the planner wants fail-closed breadth, "refuse every ON-less GRANT" costs nothing today (0 hits) but exceeds the requirement text and needs a ruling.
3. **Scan `supabase/migrations/down/*.sql` too?**
   - What we know: 99 files, 0 refusals by the prototype; they are not applied by the CLI [ASSUMED] but a founder running one by hand on PROD would hit the same crash.
   - Recommendation: stay with the requirement's glob; say what "0 hits" covers; a second `--migrations` path is cheap if the founder wants it.
4. **Close the clause-level hole (about 10 lines) or list it?** Recommend close; both ways are valid if stated.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | the linter, tests | yes | v25.8.1 locally; CI pins 22 | none needed; the linter uses builtins only |
| vitest | contract tests | yes (main checkout's `node_modules`) | 5.0.5 | none needed |
| tsx, eslint (for `npm run lint`) | `check-planning-hygiene.ts` | in the main checkout's `node_modules`; this worktree has no `node_modules` | n/a | run lint from a checkout with dependencies, or symlink, at execute time |
| Database, Docker, supabase CLI | not required | not used and not to be used (the CLI link in this checkout is PRODUCTION) | n/a | n/a |

**Missing dependencies with no fallback:** none. **Missing dependencies with fallback:** worktree `node_modules` (symlink the main checkout's, outside git).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 5.0.5 (jsdom default project; the sibling test runs there) plus the linters' own `--self-test` |
| Config file | `vitest.config.ts`, `vitest.node-env.ts` (no entry needed for the new test) |
| Quick run command | `node scripts/lint-migration-role-switch.mjs --self-test && node scripts/lint-migration-role-switch.mjs && node scripts/lint-migration-data-dependence.mjs --self-test && node scripts/lint-migration-data-dependence.mjs` |
| Full suite command | `npx vitest run src/__tests__/lint-migration-role-switch.test.ts src/__tests__/lint-migration-data-dependence.test.ts src/__tests__/test-restore-workflow-wiring.test.ts src/__tests__/workflow-size-gate.test.ts src/__tests__/lint-sql-gates.test.ts src/__tests__/refdata-allowlist.test.ts src/__tests__/contracts/ci-docs-path-filter.contract.test.ts` |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| DEBT-11 | every rule fires on its red fixture and stays silent on its green twin | self-test | `node scripts/lint-migration-role-switch.mjs --self-test` | Wave 0 (script and fixtures) |
| DEBT-11 | the real corpus has 0 refusals and the census is non-vacuous | corpus scan | `node scripts/lint-migration-role-switch.mjs` | Wave 0 |
| DEBT-11 | a red specimen in a temp corpus is refused | corpus scan | `node scripts/lint-migration-role-switch.mjs --migrations "$TMP/corpus"` (exit 1) | Wave 0 |
| DEBT-11 | AIM (classifier classifies), floor stale-low, wiring, census, both commands | contract | `npx vitest run src/__tests__/lint-migration-role-switch.test.ts` | Wave 0 |
| DEBT-11 | assert step's MEASURE_FAIL branches reachable under `bash -e` | contract | `npx vitest run src/__tests__/test-restore-workflow-wiring.test.ts` | exists; add describe (Wave 0) |
| LEFT-01 | no test reads `TODOS.md` | contract | `npx vitest run src/__tests__/lint-migration-data-dependence.test.ts` in a copy WITHOUT `TODOS.md` must stay GREEN | exists; edit |
| LEFT-01 | ledger shrinks only: `entries <= ENTRY_CEILING` (runner) and `ENTRY_CEILING == entries` (vitest) | scan + contract | `node scripts/lint-migration-data-dependence.mjs`; the vitest file above | exists; edit |
| LEFT-01 | every entry names an existing migration, a declared rule, the class label, a unique key | contract | the vitest file above | exists; edit |
| Wiring | `ci.yml` comment/anchor/size pins | contract | `npx vitest run src/__tests__/workflow-size-gate.test.ts src/__tests__/contracts/ci-docs-path-filter.contract.test.ts src/__tests__/lint-sql-gates.test.ts src/__tests__/refdata-allowlist.test.ts` | exists |
| Ship | planning hygiene, version bump | lint | `npm run lint` (eslint, `check-planning-hygiene`, others); `node scripts/check-version-bump.mjs --self-test` | exists |
| Types | new `.ts` test compiles | typecheck | `npm run typecheck` | exists |

### Sampling Rate
- **Per task commit:** the quick run command (all four `node` lines, seconds) plus the one vitest file the task edited.
- **Per wave merge:** the full suite command.
- **Phase gate:** `npm run lint` and `npm run typecheck` plus the full suite green before `/gsd-verify-work`. No migration is touched, so no migration-reviewer or RLS pass applies; confirm `git diff --stat origin/main` shows nothing under `supabase/migrations/` and nothing under `.planning/` on the ship branch.

### Wave 0 Gaps
- [ ] `scripts/lint-migration-role-switch.mjs` and `scripts/lint-migration-role-switch-fixtures/*.sql` - DEBT-11
- [ ] `src/__tests__/lint-migration-role-switch.test.ts` - DEBT-11 contract
- [ ] `describe` for the new assert step in `src/__tests__/test-restore-workflow-wiring.test.ts` - DEBT-11 wiring
- [ ] `ENTRY_CEILING` in `scripts/lint-migration-data-dependence.mjs` and the three test edits - LEFT-01
- [ ] Framework install: none.

## PROOF-01 recipes

House rule for every neuter: byte-backup the file, edit the COPY or the backed-up file, run, restore with `cp` back, `cmp` against the backup, run again GREEN. Never `git checkout`, `restore` or `stash`. Never place a red file under `supabase/migrations/`; use `--migrations <temp dir>` (and `--baseline <temp file>` for the data-dependence linter), both of which exist today. Scrub paths from the transcript before pasting it into the SUMMARY (Pitfall 1).

Lines marked **captured** were produced this session on today's code. Lines marked **DESIGN** are the proposed RED line for a gate that does not exist yet; the executor replaces them with the verbatim output.

| Gate | Neuter edit | Command | Expected RED line (first failure) |
|---|---|---|---|
| New self-test, a red leg can fail | in the script copy, break one rule's pattern (for example change `role` to `rolx` in `SWITCH_RE`) | `node scripts/lint-migration-role-switch.mjs --self-test` | DESIGN, modelled on the sibling's `selfTest`: `SELF-TEST FAIL: <fixture> was NOT refused under R1-set-role - the refusal did not fire. Refusals seen: none` |
| New self-test, a green leg can fail | remove the `ASSIGN_STMT` exemption | same | DESIGN: `SELF-TEST FAIL: <green fixture> was REFUSED (R1-set-role on ...) - the refusal fires on a shape it must accept.` |
| New self-test, floor | delete one `REFUSALS` entry | same | DESIGN: `SELF-TEST FAIL: REFUSALS_FLOOR regression: the table declares 3 refusal(s), below the pinned floor of 4. ...` |
| New corpus scan | copy `r1-set-role.red.sql` into `$TMP/corpus/` beside a green file | `node scripts/lint-migration-role-switch.mjs --migrations "$TMP/corpus"` | DESIGN: `lint-migration-role-switch: REFUSED <file>:<line> [R1-set-role]: ...`, exit 1; the real corpus is GREEN (0 refusals) before and after |
| New corpus scan, empty/wrong path | `--migrations "$TMP/empty"` | same | DESIGN, as the sibling: refuses with "the corpus is EMPTY ..." |
| New contract test, floor stale-low | delete a refusal AND lower `REFUSALS_FLOOR` | `npx vitest run src/__tests__/lint-migration-role-switch.test.ts` | DESIGN: the `RATCHET STALE` arm |
| New contract test, wiring | comment out the bare scan `run:` line in a byte-backed-up `ci.yml` | `npx vitest run src/__tests__/lint-migration-role-switch.test.ts` | DESIGN: `... is not a LIVE run line - a commented-out command is not a command` |
| New assert step | drop the `grep -a` census check or its MEASURE_FAIL | `npx vitest run src/__tests__/test-restore-workflow-wiring.test.ts` | DESIGN: the new `describe`'s "a SILENT ZERO reaches its own MEASURE_FAIL" arm names `printed NO 'lint-migration-role-switch: corpus` |
| LEFT-01 premise (pre-fix) | in a copy: add a ledger line, bump `# ENTRY_COUNT = 83` to 84 | scan + vitest in the copy | **captured:** `lint-migration-data-dependence: corpus 359 migration(s), 442 anonymous block(s); 84 refusal(s), 84 allowlisted, 0 NEW.` exit 0 and 17 of 17 tests pass, i.e. GREEN where RED is wanted. This is the proof that the pin is needed |
| LEFT-01 TODOS read (pre-fix) | in a copy: move `TODOS.md` aside | `npx vitest run src/__tests__/lint-migration-data-dependence.test.ts` | **captured:** `FAIL ... > the ledger is dated, shrink-only and count-verified > every entry names a migration that exists, a declared rule, and a booked destination` with `Error: ENOENT: no such file or directory, open '.../TODOS.md'` (1 failed, 16 passed). After the fix the same command with `TODOS.md` absent must be GREEN |
| LEFT-01 ceiling, post-fix (runner) | backed-up baseline file: duplicate one entry and bump the count to 84 (no migration touched, so use the real tree; or use `--migrations`/`--baseline` temp copies) | `node scripts/lint-migration-data-dependence.mjs` | DESIGN: `lint-migration-data-dependence: REFUSED scripts/lint-migration-data-dependence-baseline.txt: LEDGER GREW: 84 entr(ies) against ENTRY_CEILING = 83. ...` |
| LEFT-01 ceiling, post-fix (vitest) | same edit | `npx vitest run src/__tests__/lint-migration-data-dependence.test.ts` | DESIGN: the `ENTRY_CEILING` arm and the unique-key arm RED |
| LEFT-01 stale-high | raise `ENTRY_CEILING` to 99 with the ledger untouched | same vitest | DESIGN: `RATCHET STALE: ... ENTRY_CEILING is still 99 ...` |

## Security Domain

`workflow.security_enforcement` is absent from `.planning/config.json`, which means enabled.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication / V3 Session / V4 Access Control | no | no user surface |
| V5 Input Validation | yes | `--migrations <dir>` is the only input: missing dir, empty corpus and unlexable file each refuse; unknown argument exits 1; the entry guard exits 2 on a harness fault |
| V6 Cryptography | no | none |
| V14 Configuration / supply chain | yes | zero new dependencies; node builtins only; no network, database, secret |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Statement text, identifiers or a dollar-quote tag printed to a world-readable Actions log | Information disclosure | File, line, rule id and counts only; a contract test asserts a refusal message carries none of the specimen text (the sibling's AIM does this with `not.toContain("count(*)")`) |
| An opt-out marker or allowlist lets a crash shape merge | Tampering / Elevation | None exists by decision; the test pins the table and floor |
| A gate that silently scans nothing | Spoofing of a clean result | Empty-corpus refusal, three-way entry guard, census assertion with non-zero witnesses |
| Catastrophic regex backtracking on a hostile migration | Denial of service | Patterns run over single statement slices; `GRANT_CURRENT_RE` uses a lazy `[\s\S]*?` bounded by the statement; no nested quantifiers |
| A crash-shape migration auto-applying to PROD | the threat the gate exists for | R1-R4 at author time; V-3 means no human gate follows the merge |

## Ship obligations (the phase's PR)
- Deletes `TODOS.md` `[249-MIGRATION-ROLE-SWITCH-GUARD]` and `[164.9-DATA-DEPENDENT-GUARD-CENSUS]`, in the same PR as the test edit.
- Two dated `CORRECTED 2026-12-07` notes in `CLAUDE.md` (and optionally one sentence in the `sql-gate-lint` paragraph).
- CHANGELOG entry for the new version, written before the push in the `chore(release)` commit with `VERSION` and `package.json` byte-equal: new capability (the linter), changed (ledger pin, header), removed (the two TODOS entries, named), tests, notes; every commit on the branch maps to a bullet. History lines that cite the ids stay untouched.
- No skip token and no AI trailer in any commit message or PR body; explicit `git add` paths.
- The ledger header rewrite and `ENTRY_CEILING` land with the new test arms in one commit.

## Sources

### Primary (HIGH confidence, read or run this session)
- `scripts/lint-migration-data-dependence.mjs` (lines 1-520 and 840-1267), `scripts/lint-sql-gates.mjs` (270-500, `maskSql` 334-433), `scripts/lint-migration-data-dependence-baseline.txt` (1-62), `src/__tests__/lint-migration-data-dependence.test.ts` (whole file)
- `scripts/live-db-execution-ledger.mjs` (135, 503-515), `src/__tests__/live-db-execution-ledger.contract.test.ts` (76-78, 150-170)
- `.github/workflows/ci.yml` (1308-1337, 1440-1634), `docs/ci-yml-notes.md` (380-545), `src/__tests__/workflow-size-gate.test.ts` (91-112), `src/__tests__/test-restore-workflow-wiring.test.ts` (5000-5130, 5436-5660, 6590-6710), `scripts/check-version-bump.mjs`, `scripts/check-planning-hygiene.ts` (rules list), `package.json` (`lint`)
- `CLAUDE.md`, `TODOS.md` (the two entries), `.planning/REQUIREMENTS.md` (V-2, V-3, V-4, DEBT-11, LEFT-01, PROOF-01), `278-CONTEXT.md`, `.planning/config.json`, `249-05-SUMMARY.md` (Phase 249 LANE-04 readings)
- Scratch runs in `$SCRATCH` (a copy outside the repo): the data-dependence self-test, scan and vitest file (baseline and both neuters above), a `maskSql` probe, corpus probes, and a throwaway prototype of the new classifier (22 red / 18 green synthetic shapes, 358 + 99 corpus files). No database, Docker, supabase CLI or network command was run.

### Secondary / Tertiary
- None. No web source was needed; no Context7 library applies (no external package).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH - builtins and in-repo modules, all read.
- Architecture / sibling shape: HIGH - copied from code read this session.
- LEFT-01 mechanism: HIGH - premise reproduced by running it; precedent read.
- "Possibly refused call" definition: MEDIUM - a design decision, validated on a prototype, with the trade-off stated.
- Pitfalls: HIGH for CI/test traps (read), MEDIUM for server behaviour ([ASSUMED] items in the log).

**Research date:** 2026-12-07
**Valid until:** 30 days, or the next edit to `ci.yml`'s `sql-gate-lint` job, `maskSql`, or the data-dependence linter, whichever is first.
