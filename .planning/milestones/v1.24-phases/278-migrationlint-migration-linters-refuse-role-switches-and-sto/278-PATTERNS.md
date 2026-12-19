# Phase 278: MIGRATIONLINT - Pattern Map

**Mapped:** 2026-12-07
**Files analyzed:** 13 new or modified
**Analogs found:** 13 / 13 (all git-tracked; verified with `git ls-files`)

Cite by symbol; line numbers are from this worktree at HEAD and drift. Repo-relative paths only (planning-hygiene rules 1-3 scan this file).

**Reconcile before planning:** CONTEXT's post-research ruling on "followed by a possibly refused call" is the governing definition. A switch is refused unless every statement between it and the next `RESET ROLE` / `SET ROLE NONE` is a privilege GRANT or REVOKE (no `ON`-less role grants count), and an unclosed switch counts as followed. RESEARCH recommended the stricter "next statement must be the scope end". Use CONTEXT's. The scope check in RESEARCH's prototype (`masked.slice(from, end).trim() !== ""`) must be loosened to "every `;`-segment in the slice starts with GRANT or REVOKE and has an `ON` token". Cover it with a green fixture for `SET ROLE g; REVOKE ... ON ...; RESET ROLE;` and a red fixture for the same shape with a `SELECT` between.

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `scripts/lint-migration-role-switch.mjs` (new) | utility (hermetic linter) | batch (file scan) | `scripts/lint-migration-data-dependence.mjs` | exact |
| `scripts/lint-migration-role-switch-fixtures/*.sql` (new) | fixture | batch | `scripts/lint-migration-data-dependence-fixtures/*.sql` | exact |
| `src/__tests__/lint-migration-role-switch.test.ts` (new) | test (contract) | request-response (spawnSync) | `src/__tests__/lint-migration-data-dependence.test.ts` | exact |
| `.github/workflows/ci.yml`, job `sql-gate-lint` (modify: +3 steps) | config | batch | the data-dependence step trio, same job | exact |
| `src/__tests__/test-restore-workflow-wiring.test.ts` (modify: stub arm + describe) | test | request-response | `describe(\`${MIGDEP_STEP} ...\`)` in the same file | exact |
| `scripts/lint-migration-data-dependence.mjs` (modify: `ENTRY_CEILING`) | utility | batch | `ENTRY_CEILING` in `scripts/live-db-execution-ledger.mjs` | exact |
| `src/__tests__/lint-migration-data-dependence.test.ts` (modify: replace TODOS arm, add ceiling arms) | test | batch | `src/__tests__/live-db-execution-ledger.contract.test.ts` ceiling arm | exact |
| `scripts/lint-migration-data-dependence-baseline.txt` (modify header only) | config (ledger) | n/a | its own header | exact |
| `docs/ci-yml-notes.md` | docs | n/a | anchors `sql-gate-lint-1..5` | only if a 2,000-byte comment block moves |
| `CLAUDE.md`, `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` (modify) | docs / release | n/a | existing dated `CORRECTED` notes; CHANGELOG discipline section | exact |

## Pattern Assignments

### `scripts/lint-migration-role-switch.mjs` (utility, batch)

**Analog:** `scripts/lint-migration-data-dependence.mjs`. Copy the scaffold, drop the ledger.

**Imports** (symbols `maskSql`, `dollarBodyRanges`, near the top, ~lines 114-115):
```js
import { maskSql } from "./lint-sql-gates.mjs";
import { dollarBodyRanges } from "./extract-reference-inserts.mjs";
```
Plus node builtins only (`node:fs`, `node:path`, `node:url`). No `npm ci` runs in `sql-gate-lint`.

**Paths, rule table, floor, legs** (symbols `DEFAULT_MIGRATIONS`, `FIXTURE_DIR`, `REFUSALS`, `REFUSALS_FLOOR`, `SELF_TEST_LEGS`):
```js
export const DEFAULT_MIGRATIONS = join(REPO_ROOT, "supabase", "migrations");
export const FIXTURE_DIR = "scripts/lint-migration-data-dependence-fixtures"; // -> ...role-switch-fixtures
export const REFUSALS = [ { id, title, why }, ... ];
export const REFUSALS_FLOOR = 5;   // -> 4 (R1 set-role, R2 set-config-role, R3 execute-role-switch, R4 grant-role-to-current-user)
export const SELF_TEST_LEGS = [ { fixture, colour: "red"|"green", rule, expect?, why } ];
```
Do not carry `DEFAULT_BASELINE` or `--baseline`. Legs use a `via` field (`statement-between` / `unclosed` / `execute`) instead of the sibling's `expect` relation name. `selfTest` must assert every rule has at least one red and one green leg, the fixture exists, the red leg fires under THAT rule, the green leg fires nothing, and an empty corpus exits non-zero.

**Self-test and census regexes** (symbols `SELF_TEST_OK_RE`, `CENSUS_RE`; sibling forms `lint-migration-data-dependence self-test OK (N refusals, red+green each.)` and `lint-migration-data-dependence: corpus N migration(s), N anonymous block(s); N refusal(s), N allowlisted, N NEW.`). New census (no ledger, so no allowlisted/NEW) proposed in RESEARCH: `lint-migration-role-switch: corpus N migration(s), G GRANT statement(s), E dynamic EXECUTE(s), C set_config call(s) inspected; 0 refusal(s).` G/E/C are the non-vacuity witnesses (measured 212 / 21 / 12 on the real corpus; regenerate).

**Corpus walk** (symbol `scanCorpus`): missing dir refuses; empty corpus refuses with an "EMPTY ... BY CONSTRUCTION" reason; unlexable file is a refusal; top level `.sql` only (`down/` is a directory and is skipped):
```js
const corpus = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
if (corpus.length === 0) { refuse(io, { file: rel(migrationsDir), reason: "the corpus is EMPTY. ..." }); return 1; }
```

**Entry guard** (tail of file; copy verbatim, rename the message prefix):
```js
const ENTRY = process.argv[1];
if (ENTRY !== undefined) {
  const selfPath = fileURLToPath(import.meta.url);
  if (resolve(ENTRY) === resolve(selfPath) || samePath(ENTRY, selfPath)) {
    process.exitCode = main(process.argv.slice(2));
  } else if (basename(resolve(ENTRY)) === basename(selfPath)) { /* "REFUSING TO EXIT SILENTLY" ... process.exit(2); */ }
}
```
CLI (`runCli`): keep `--migrations <dir>` and `--self-test`; unknown arg exits 1.

**Output policy:** file, line, rule id and counts only; no statement text, identifiers or dollar tags (copy the sibling header paragraph, narrowed per CONTEXT). The header also carries the sibling's no-opt-out-marker paragraph, and states the limitations table from RESEARCH (variable indirection, dollar-quoted prose, textual not control-flow, SESSION AUTHORIZATION and named-role GRANT out of scope, R2 is requirement text not a measured crash).

**New logic, no analog** (use RESEARCH "Code Examples" prototype as reference only, rewrite to the sibling's `classifySource(src)` returning `{error,line}` contract): `maskSql` blanks string interiors AND their quotes but keeps length, so R2 (`set_config` first argument) and R3 (`EXECUTE` literals) must slice the ORIGINAL text at masked offsets. `ASSIGN_STMT = {UPDATE, INSERT, MERGE, WITH}` exempts `UPDATE ... SET role = ...` and `DO UPDATE SET role = EXCLUDED.role`.

---

### `scripts/lint-migration-role-switch-fixtures/*.sql` (fixture, batch)

**Analog:** `scripts/lint-migration-data-dependence-fixtures/` (naming `rN-<slug>.red.sql` / `.green.sql`, plus unnumbered greens such as `plain-dml-no-block.green.sql`). Fixture set is fully enumerated in RESEARCH "Fixtures". Required green content per CONTEXT: both corpus shapes (`UPDATE ... SET role = 'both'`, `ON CONFLICT ... DO UPDATE SET role = EXCLUDED.role`), a `RAISE EXCEPTION '... SET ROLE ...'` string, comments naming it, `SET ROLE g; REVOKE ... ON ...; RESET ROLE;`, `SET ROLE NONE`. Never put `GRANT <role> TO <named role>` in a green fixture. Never place any fixture under `supabase/migrations/`.

---

### `src/__tests__/lint-migration-role-switch.test.ts` (test, contract)

**Analog:** `src/__tests__/lint-migration-data-dependence.test.ts` (describe layout: `AIM - the classifier actually classifies`; `the refusal floor is a ratchet in BOTH directions`; `the gate is wired into ci.yml, self-test FIRST, with its census asserted`; `the two commands the workflow pastes verbatim`).

Copy: the docblock "WHAT CAN AND CANNOT FAIL TODAY" structure; the `calibrate(...)` helper idea (mutate a COPY in memory and prove the assertion flips); `every declared refusal carries a red AND a green fixture on disk`; `REFUSALS_FLOOR is not STALE-LOW` (`.toBe(REFUSALS_FLOOR)`); the ci.yml arms (each bare run line exactly once, self-test before scan, census asserted on stdout, no `|| true` / `|| exit 0` / bare `exit 0`, a commented-out command is not a command); the two `spawnSync` arms (self-test prints a derived count; scan prints a census over a non-empty corpus). Add an AIM arm that a refusal message contains none of the specimen text (sibling uses `not.toContain("count(*)")`). Runs under the default jsdom project; no `vitest.node-env.ts` entry.

---

### `.github/workflows/ci.yml` job `sql-gate-lint` (config, batch)

**Analog:** the data-dependence steps, same job, ci.yml ~lines 1587-1634. Append three steps after the assert step `Assert the data-dependence scan PRINTED its corpus census` and before `sql-mutation:`.

Self-test then bare scan (bare lines are the mode-identity pin, each exactly once):
```yaml
      - name: Data-dependence gate self-test - every refusal fires on its red fixture
        run: node scripts/lint-migration-data-dependence.mjs --self-test
      - name: Data-dependence gate - no unledgered data-conditioned guard in supabase/migrations
        run: node scripts/lint-migration-data-dependence.mjs
```
Assert step (copy the `|| status=$?` and `|| census_rc=$?` bounds, the rc>1 branch, `grep -a -m1 -E`, the `scanned` read via `sed -E`, numeric case guard, zero guard; swap the second witness for the new G/E/C counts):
```yaml
      - name: Assert the data-dependence scan PRINTED its corpus census
        env:
          MIGDEP_SCAN_LOG: ${{ runner.temp }}/lint-migration-data-dependence.log
        run: |
          set -uo pipefail
          status=0
          node scripts/lint-migration-data-dependence.mjs > "$MIGDEP_SCAN_LOG" 2>&1 || status=$?
          ...
          census_rc=0
          census=$(grep -a -m1 -E '^lint-migration-data-dependence: corpus ...$' "$MIGDEP_SCAN_LOG") || census_rc=$?
          if [ "$census_rc" -gt 1 ]; then echo "::error::MEASURE_FAIL: grep exited $census_rc ..."; exit 1; fi
          if [ -z "$census" ]; then echo "::error::MEASURE_FAIL: the scan exited 0 but printed NO '...' census line. ..."; exit 1; fi
```
Constraints: every `run:` is `bash -e`; keep each comment block under 2,000 bytes and inline (otherwise `docs/ci-yml-notes.md` anchors `sql-gate-lint-6/7` plus `# Rationale:` pointers are needed, two-way pinned by `src/__tests__/workflow-size-gate.test.ts`). New steps must sit after the existing assert step (it is inside the sibling test's softening-token region scan and the last-step-header proof in `scripts/classify-changed-paths.mjs` stays neutral). Never `|| true`, never bare `grep`.

---

### `src/__tests__/test-restore-workflow-wiring.test.ts` (test, modify)

**Analog:** `const MIGDEP_STEP` (~line 5037), the stub `node` heredoc `case` (~line 5051) and `describe(\`${MIGDEP_STEP} — ${CI_PATH}\`)` (~line 5446).

Stub arm to add BEFORE `*--self-test*`:
```sh
case "$*" in
  *lint-migration-data-dependence.mjs*) printf '%s' "\${STUB_MIGDEP_OUT:-}"; exit "\${STUB_MIGDEP_RC:-0}" ;;
  *--self-test*) ...
```
Add `*lint-migration-role-switch.mjs*) printf '%s' "${STUB_ROLESWITCH_OUT:-}"; exit "${STUB_ROLESWITCH_RC:-0}" ;;` (escaped as in the file), a new log env var in `runStep`'s `env` (analog: `MIGDEP_SCAN_LOG: join(dir, "migdep.log")`), then a describe copying the five arms with their `unbind(script, BOUNDS)` calibration twins:
```ts
const script = extractRunScript(CI, MIGDEP_STEP);
const BOUNDS = [" || status=$?", " || census_rc=$?"];
const r = runStep(script, { STUB_MIGDEP_OUT: "" });
expect(r.out).toContain(SILENT_REASON); expect(r.code, r.out).toBe(1);
const pre = runStep(unbind(script, BOUNDS), { STUB_MIGDEP_OUT: "" });   // calibration: unbounded must NOT print it
```
Arms: GREEN census; silent zero hits MEASURE_FAIL; non-zero scan (rc 5); faulting grep (`STUB_GREP_FAIL_ON`); corpus 0; zero inspected witnesses.

---

### `scripts/lint-migration-data-dependence.mjs` (modify: add `ENTRY_CEILING`)

**Analog:** `scripts/live-db-execution-ledger.mjs`, symbol `ENTRY_CEILING` and the `LEDGER GREW` problem.

Constant with dated SHRUNK comment list:
```js
// SHRUNK 2026-12-01 (Phase 249 TESTLANES): 7 -> 0, in the commit that deleted ...
export const ENTRY_CEILING = 0;
```
Enforcement (message modelled, no statement text, file = ledger, no line):
```js
if (ledger.entries.length > Number(context.entryCeiling)) {
  problems.push(`LEDGER GREW: ${ledger.entries.length} entr(y/ies) against a ceiling of ${context.entryCeiling}. ` +
    "⛔ This ledger is SHRINK-ONLY. ... Raising the ceiling to clear this message is the defect, not the fix.");
}
```
For this file: `export const ENTRY_CEILING = 83;` (must equal the ledger count at ship time; never restate the number in prose). In `scanCorpus`, add a refusal when `baseline.entries.length > ENTRY_CEILING` directly after the existing `recorded !== entries.length` block and before `if (bad) return 1;`. Say "impossible to do silently", not "cannot grow" (three coordinated edits: line, `# ENTRY_COUNT`, `ENTRY_CEILING`).

---

### `src/__tests__/lint-migration-data-dependence.test.ts` (modify)

**Analog for the ceiling arm:** `src/__tests__/live-db-execution-ledger.contract.test.ts`, arm "the ledger is at or under ENTRY_CEILING, and the ceiling is not STALE":
```ts
expect(entries, `...SHRINK-ONLY: a new failing arm is FIXED, not ledgered.`).toBeLessThanOrEqual(ENTRY_CEILING);
expect(ENTRY_CEILING, `RATCHET STALE: ... Lower ENTRY_CEILING in ... in the commit that shrank it.`).toBe(entries);
```
**Analog for the TODOS-free destination arm:** same contract test, `const DESTINATION = "[164.9-LIVEDB-LANE-EXECUTION-CENSUS]"` with `expect(destination).toBe(\`# ${DESTINATION}\`)` and no TODOS read.

**What to replace:** the arm titled `every entry names a migration that exists, a declared rule, and a booked destination` (reads `readFileSync(TODOS_PATH, "utf8")`; delete `TODOS_PATH` too). Keep its first two assertions (`existsSync(join(REPO_ROOT, "supabase", "migrations", e.file))`, `expect(ruleIds, ...).toContain(e.rule)`); replace the `todos` assertion with `expect(e.destination).toBe(\`# ${CLASS_LABEL}\`)` where `CLASS_LABEL = "[164.9-DATA-DEPENDENT-GUARD-CENSUS]"` is spelled once; add a unique-key assertion (`file|rule|relation`) so a duplicated line plus count bump fails. Import `ENTRY_CEILING`; update the docblock bullet "the LEDGER RATCHET in its stale-low direction" to name the ceiling. Edit in the SAME commit as the TODOS deletion (deleting the entry alone turns this arm RED, measured). The existing `STALE-LOW RATCHET` arm and its `calibrate(...)` on `# ENTRY_COUNT = 99999` stay.

---

### `scripts/lint-migration-data-dependence-baseline.txt` (header rewrite only)

**Analog:** its own header (first ~30 lines read). Constraints the test's DIRECTION arm and `parseBaseline` impose:
- Each of `THIS FILE MUST ONLY SHRINK`, `REVERT THE MERGE`, `never cleared by relaxing the classifier` stays on ONE line.
- The line `# ENTRY_COUNT = <n>` stays; no earlier header line may contain `ENTRY_COUNT` followed by digits (`ENTRY_CEILING` is safe to name).
- Replace the two lines `# [164.9-DATA-DEPENDENT-GUARD-CENSUS] in TODOS.md carries the owner, the` / `# trigger and the forbidden closures.` with text that drops TODOS.md, says the id is a class label only, carries the trigger signature verbatim from CONTEXT, the forbidden closures (relax classifier, widen ledger, add opt-out marker, delete a line for any reason but the scan no longer refusing it), the note that repairing the 83 is its own phase booked through `/gsd-phase`, and names `ENTRY_CEILING` as the growth bound.
- The 83 destination tags `# [164.9-DATA-DEPENDENT-GUARD-CENSUS]` stay byte-for-byte.

---

### `CLAUDE.md`, `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` (ship obligations)

**Analog:** the dated `⛔ CORRECTED <date> (...)` notes already throughout CLAUDE.md (keep the old sentence as lineage, append the correction). Targets:
- CLAUDE.md INTERIM OPERATING RULE bullet, sentence "The author-time migration refusal is booked as `[249-MIGRATION-ROLE-SWITCH-GUARD]`": add `⛔ CORRECTED 2026-12-07 (Phase 278 MIGRATIONLINT)` (built, `scripts/lint-migration-role-switch.mjs`, in `sql-gate-lint`, migrations only).
- CLAUDE.md Phase 164.8 currency bullet "The 83 already-applied guards are carried by `[164.9-DATA-DEPENDENT-GUARD-CENSUS]`": add a dated correction (entry deleted by founder ruling; id survives as ledger class label; 83 censused under `ENTRY_CEILING`).
- `TODOS.md`: delete both entries whole (and the `## Phase 164.9 (TESTISOLATION) ...` heading if the entry is its only child; re-check at edit time).
- CHANGELOG: one unified entry per the CHANGELOG discipline section (Added: linter; Changed: ledger pin and header; Removed: the two TODOS ids, named; Tests; Notes). History lines citing the ids stay untouched. `VERSION` and `package.json` byte-equal 4-digit; never `npm version`; no skip token, no AI trailer; ship branch changes nothing under `.planning/`.

## Shared Patterns

### Hermetic linter safety (all new scripts)
**Source:** `scripts/lint-migration-data-dependence.mjs` (three-way entry guard, empty-corpus refusal, unlexable-file-is-a-refusal, public-repo output policy).
**Apply to:** `lint-migration-role-switch.mjs`.

### Self-test first, scan second, assert-with-census third
**Source:** ci.yml data-dependence step trio plus `docs/ci-yml-notes.md#sql-gate-lint-4` and `#sql-gate-lint-5`.
**Apply to:** the new CI step trio and its `describe` in `test-restore-workflow-wiring.test.ts`.

### Ratchets read by symbol, two layers
**Source:** `REFUSALS_FLOOR` (runner holds one direction, vitest holds `.toBe(...)` for stale) and `ENTRY_CEILING` precedent.
**Apply to:** `REFUSALS_FLOOR = 4` in the new script, `ENTRY_CEILING` in the data-dependence script.

### Calibrated assertions
**Source:** `calibrate(...)` and `unbind(script, BOUNDS)` twins.
**Apply to:** every new test arm (a test that cannot fail when the logic changes is wrong).

### PROOF-01 byte-backup neuter
**Source:** RESEARCH "PROOF-01 recipes". `cp` backup, edit the copy or backed-up file, see RED with the named arm, `cp` back, `cmp`, GREEN. Red specimens go via `--migrations <temp dir>`; never under `supabase/migrations/`; never `git checkout`/`restore`/`stash`. Scrub home paths from SUMMARY transcripts.

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| The R1-R4 detection logic inside `lint-migration-role-switch.mjs` | classifier | transform | Closest is `classifySource` in the data-dependence linter (scaffold only); role-switch scope check and statement-first-word test are new. Use the RESEARCH prototype as reference, rewritten. |

## Censuses a new sibling moves (grep before editing)

`ci.yml` `sql-gate-lint` (+3 steps); the softening-token region arm in `lint-migration-data-dependence.test.ts` (spans the new steps, no edit needed); `test-restore-workflow-wiring.test.ts` stub `case`; `docs/ci-yml-notes.md` only if a block of 2,000+ bytes moves; `workflow-size-gate.test.ts` (headroom only). NOT moved: `lint-sql-gates.test.ts`, `ci-docs-path-filter.contract.test.ts`, `classify-changed-paths.mjs`, `sql-gate-subset.mjs`.

## Metadata

**Analog search scope:** `scripts/`, `src/__tests__/`, `.github/workflows/ci.yml`, `docs/ci-yml-notes.md`
**Files read:** CONTEXT, RESEARCH, the data-dependence linter (selected ranges), its test and baseline header, ledger ceiling precedent and its contract test, ci.yml step trio, wiring-test MIGDEP describe
**Pattern extraction date:** 2026-12-07

## PATTERN MAPPING COMPLETE
