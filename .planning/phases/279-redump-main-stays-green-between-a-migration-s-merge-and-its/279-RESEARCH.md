# Phase 279: REDUMP - Research

**Researched:** 2026-12-09
**Domain:** CI gate scripts in plain Node ESM (`scripts/*.mjs`), the bot re-dump compose/push path, and their self-tests. No migration, no UI, no npm package.
**Confidence:** HIGH (every claim below was read in this session or measured by running the script; the three items that need a planner or founder choice are in `## Open Questions`)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**LEFT-03: the close**
- The close is a named verdict, for example `awaiting-redump`, derived from the tree only. A DRIFT or SNAPSHOT_MISSING finding is classified `awaiting-redump` when the chain file's `-- source migration:` (in `supabase/schema/functions/<name>.sql`) is a migration that `baseline-carried-migrations.txt` does not list. Every `awaiting-redump` finding is printed by name with its source migration on its own line, and the run ends green with the verdict named. It never comes from an allowlist row, an event name or git history.
- Real drift still goes red. It is a finding whose source migration IS carried, or a SNAPSHOT_ONLY, an `allowlist-*` defect or UNCOMPARABLE, all as today. The verdict does not apply to a function that has a `CONTENT_DRIFT_ALLOWLIST` row (fail closed): an uncarried migration that redefines an allowlisted function stays red, as `allowlist-hash-moved`, exactly as today.
- The verdict needs proof that the dump and the marker belong together. If the marker is absent, unreadable, or bound to a different dump sha, the verdict is unavailable and the run ends in MEASURE_FAIL, not green. Reuse the marker reader in `scripts/check-baseline-currency.mjs` (`--replay-set` logic). Do not write a second parser.
- Masked drift: why a non-allowlisted, uncarried redefinition cannot hide real drift. Every re-dump commit runs this same gate in `compose`, and it must report `findings 0` against its own marker. That certifies the snapshot equals the chain at the carried frontier for every carried, non-allowlisted function. Combined with the marker's sha binding, the only body that can disagree is one a not-yet-carried migration moved. The plan states this argument in the gate's header, and a self-test arm proves a carried-source drift stays red beside an uncarried one.
- A re-dump that never lands is still red, in `Supabase Migrate`: `apply-test`, `apply`, `redump-dump` or `redump-push` fails on that merge's run. The content-drift gate does not try to time-bound the window itself. The plan states this in the gate's header as the named limit.
- This applies on every event (push and pull request), because it is a reading of the tree. A PR that adds a function-changing migration also stops going red on this step. That matches the existing rule that a stale-baseline drift red counts as green, and it ends the need for that rule for this step.
- Not widened: `CONTENT_DRIFT_ALLOWLIST` gets no rows, and `FUNCTIONS_FLOOR` and the other ratchets do not move.

**LEFT-03: consumers that read the gate's output**
- `judgeDriftLine` in `scripts/baseline-redump.mjs` reads `baseline-content-drift: findings N` and requires 0. `awaiting-redump` findings are not counted in `findings N`. They go on their own `baseline-content-drift: awaiting-redump N` line, so `compose` keeps passing on a main that also holds a newer, not-yet-applied migration, while every carried function must still match. Before this phase, `compose` refused that case with "main holds a migration that has not applied to PROD yet". After it, the re-dump for migration A lands even when migration B is merged but not yet applied, and B's own re-dump follows. Pin that behaviour change in a `composeAndPush` or `judgeDriftLine` arm.
- `predecessorVerdict`'s opt-in `tolerateBaselineDrift` (`scripts/classify-changed-paths.mjs`, used by `scripts/sql-gate-subset.mjs`) stays unchanged. It reads a predecessor's red rows, and after this phase that class stops producing reds. Do not remove it in this phase; it is lineage.
- The gate's own self-test (41 assertions today) gains arms. At minimum: an uncarried SNAPSHOT_MISSING goes green as `awaiting-redump`; an uncarried DRIFT goes green; a carried DRIFT goes red; an uncarried redefinition of an allowlisted function goes red; a marker bound to another sha is MEASURE_FAIL; and a marker that is absent is MEASURE_FAIL. Its declared assertion count grows to match. Also grep `src/__tests__/baseline-content-drift-allowlist.test.ts`, `src/__tests__/local-stack-lane-wiring.test.ts`, `src/__tests__/lint-migration-role-switch.test.ts` and `src/__tests__/contracts/ci-docs-path-filter.contract.test.ts` for output-shape pins.

**OPSA-03: DML-only merge**
- When the new dump is byte-equal to the committed `baseline.sql` and only the carried-migrations marker moves, `compose` writes a marker-only commit. It does not end on a no-op, because a no-op leaves the marker behind and the local-stack lane keeps replaying the migration (the TODOS entry names this). Before picking the mechanism, the planner checks whether the shared-TEST restore path (`check-baseline-currency.mjs` default mode, `restore-test-from-baseline.sh`) also needs the marker to move. If it does, that is a second reason for marker-only, and the plan records it.
- The marker-only commit stages the marker, VERSION, package.json, CHANGELOG.md and BASELINE.md as the gates need. It never stages `baseline.sql`. `STAGED_PATHS` / `judgeStagedSet` get a named marker-only variant; they do not drop the six-path rule for the full re-dump.
- Its commit title, CHANGELOG entry and BASELINE.md section say what it is: the carried-migrations marker advanced for a data-only migration, with the dump byte-equal. They never say "baseline re-dump". It still passes the skip-token judge and the version-bump mirror.
- The fix stays inside `scripts/baseline-redump.mjs`. `supabase-migrate.yml` is not edited (`redump-push` already runs when `redump-dump` reports `changed == 'true'`).
- Gate: a `composeAndPush` arm with an unchanged `baseline.sql` and a moved marker ends green and prints the marker-only verdict by name. It is RED on today's code (`staged-missing`).

**OPSA-04: push landed, exit non-zero**
- After a non-zero push, `composeAndPush` fetches main's tip, and if the tip equals the run's own HEAD (the commit it just composed), it reports pushed (`pushed=true`, the attempt number, a line naming the non-zero exit). It checks this before the existing `fresh === base` (not a race) and moved/retry checks.
- Gate: a self-test arm whose push seam runs the real push and then returns status 1. It is RED on today's code and GREEN after the fix. `EXPECTED_ASSERTIONS` grows by exactly one for this arm.

**Assertion counts (say each plan's expected final number)**
- `EXPECTED_ASSERTIONS` in `scripts/baseline-redump.mjs` is 201 today. OPSA-04 adds exactly one, as criterion 3 says. OPSA-03 and the LEFT-03 `judgeDriftLine` arms add their own. Each plan states its expected final value, and the SUMMARY records the measured one. A verifier must not read "grows by one" as the total.

**Plan shape**
- OPSA-03 and OPSA-04 both edit `composeAndPush` and the same counter, so they go in ONE plan or in serial waves, never in parallel worktrees.
- LEFT-03 (`baseline-content-drift-check.mjs`) shares the `judgeDriftLine` seam with the re-dump plan. So either LEFT-03 runs in an earlier wave and the re-dump plan owns the `judgeDriftLine` change, or one plan owns both. No two parallel plans edit `scripts/baseline-redump.mjs`.

**Proof (PROOF-01 V-2)**
- Every gate this phase relies on goes RED on pre-fix code or a neutered copy, with its named arm first. It is then restored from a byte backup (`cp` back, then `cmp`) and goes GREEN. Each SUMMARY records the neuter edit, the command, the RED line and the GREEN line verbatim. Never `git checkout`, `git restore` or `git stash` on uncommitted work.

**Ship and records**
- This phase changes CI gates and the re-dump script only. It adds no migration, so no migration-reviewer or rls-policy-auditor pass is needed.
- The two TODOS entries this phase closes, `[259-REDUMP-DATA-ONLY-RED]` and `[258-PUSH-LANDED-MISREPORT]`, are deleted in the ship PR and named in its CHANGELOG entry. LEFT-03 has no TODOS entry.

**Decided autonomously**
- [LEFT-03] "Close by ordering or by a named, scoped verdict?" -> a named verdict derived from the carried-migrations marker; ordering cannot change the merge sha's own tree.
- [LEFT-03] "Should the verdict apply to allowlisted functions?" -> No, fail closed: they stay red as allowlist-hash-moved.
- [LEFT-03] "Push only, or every event?" -> Every event, because it is a reading of the tree.
- [LEFT-03] "Count awaiting-redump in findings N?" -> No, print a separate awaiting-redump N line.
- [OPSA-03] "Marker-only commit or a named no-op?" -> Marker-only commit, so the lane stops replaying the DML migration.
- [OPSA-04] "Where does the own-HEAD check sit?" -> Before the fresh===base and moved checks.

### Claude's Discretion
- Exact verdict and line names, the marker-only commit title wording, and the self-test arm layout, within the constraints above.

### Deferred Ideas (OUT OF SCOPE)
- A pure SNAPSHOT extra (a function that an uncarried migration drops, which the dump still carries) is not a finding today, and stays out of scope.
- Retiring `tolerateBaselineDrift` once this class has stopped producing reds is a later cleanup, not this phase.

Out of scope (CONTEXT `<domain>`): widening `CONTENT_DRIFT_ALLOWLIST`; editing `supabase-migrate.yml` to get a deploy out; changing what the content-drift gate compares (function bodies only).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| LEFT-03 | A merge's own push to `main` stops turning `sql-gate-lint` red on the content-drift step while the re-dump is pending; real drift still red | Q1-Q4 below: the finding build order, the `-- source migration:` header (150 of 150 definitions carry one), the marker reader, and a measured proof that all six historical reds match the predicate |
| OPSA-03 | A DML-only merge leaves `Supabase Migrate` green: marker-only commit | Q5-Q6: exact `staged-missing` path, what `redump-dump`'s `changed` compares, and that the restore path does not read the marker |
| OPSA-04 | A landed push with exit != 0 is reported as pushed | Q7: attempt-1 and attempt-3 trace and the minimal change |
</phase_requirements>

## Summary

All three defects are small, local code changes in three Node scripts plus their self-tests. LEFT-03 is a classification inserted in one branch of `checkContentDrift` in `scripts/baseline-content-drift-check.mjs`, fed by a per-definition source map read from the `-- source migration:` headers and a carried set read from `supabase/schema/baseline-carried-migrations.txt` through the reader in `scripts/check-baseline-currency.mjs`. OPSA-03 is a second branch in `compose` (`scripts/baseline-redump.mjs`) selected when the new dump's sha equals the committed dump's sha but the marker text differs. OPSA-04 is one comparison in `composeAndPush` placed before the existing `fresh === base` test.

The predicate for LEFT-03 was tested against history, not just reasoned. At each of the six red merge shas in CONTEXT the red function's `-- source migration:` header names exactly the migration of that merge, that migration is absent from the marker at that sha, and the marker's `baseline-sha256:` equals the dump's sha256 at that sha (`BOUND` for all six). At today's HEAD the predicate classifies nothing as awaiting: 150 definitions in 148 files, 150 headers, 0 uncarried sources, and the real gate prints `findings 0`.

Three facts in CONTEXT need correcting before planning. (1) The drift gate's "41 assertions" is a printed `checks.length`, not a declared constant; nothing enforces it, so "its declared assertion count grows" needs a new `EXPECTED_ASSERTIONS` in that script or it is only a number in a log. (2) Neither the shared-TEST restore path nor any other gate reads the carried-migrations marker for currency; the restore path compares git commit epochs of `baseline.sql` against `supabase/migrations`, so a marker-only commit cannot satisfy it, and it already refuses after every DML-only merge. OPSA-03 therefore has one reason for marker-only (the local-stack lane), not two. (3) Three existing vitest arms call `checkRepo` on synthetic corpora with no marker and no `-- source migration:` headers; an eagerly-required marker would break them (see Open Question 1).

**Primary recommendation:** Add the awaiting classification only in the `!pinned` branch of `checkContentDrift` (so allowlisted functions fail closed by construction), derive the source map per header segment, load the marker lazily only when a non-allowlisted DRIFT or SNAPSHOT_MISSING row needs classifying, extract the marker half of `judgeReplaySet` into one exported function that both modes call, and keep all new gate output on plain stdout lines that never start with `##[error]` or `::error`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Classify a drift row as awaiting-redump | CI gate script (`baseline-content-drift-check.mjs`) | Marker reader (`check-baseline-currency.mjs`) | The verdict is a reading of the checked-out tree; no network, no git history |
| Count and print the verdict | CI gate script stdout | `judgeDriftLine` in the re-dump script (consumer) | `compose` re-runs the gate and judges its lines |
| Marker-only compose | Re-dump script (`baseline-redump.mjs` `compose`) | `redump-push` job (unchanged) | The workflow already runs on `changed == 'true'` |
| Landed-push detection | Re-dump script (`composeAndPush`) | anonymous `fetchMainTip` | Only the script sees both HEAD and the fetched tip |
| Proof | Self-tests inside the two scripts | vitest wiring tests | Self-tests run in CI on every `sql-gate-lint` and `redump-push` |

## Standard Stack

No new library. Everything is Node built-ins already imported by these scripts (`node:fs`, `node:crypto`, `node:path`, `node:child_process`). `sql-gate-lint` runs `actions/setup-node` with `node-version: 22` and no `npm ci`, so the drift gate may import only Node built-ins and other `scripts/*.mjs` files that import only built-ins. [VERIFIED: .github/workflows/ci.yml, job `sql-gate-lint`: steps are `actions/checkout` then `actions/setup-node` with `node-version: 22`, `cache: npm`, then the gate steps]. `scripts/sql-body-normalize.mjs` imports `node:fs`, `node:crypto`, `node:path`, `node:url`; `scripts/check-baseline-currency.mjs` imports `node:child_process`, `node:crypto`, `node:fs`, `node:path`, `node:url` [VERIFIED: `grep -n "^import"` this session]. Both are import-safe because each ends with an `invokedDirectly()` guard.

### Package Legitimacy Audit

No external package is installed or recommended by this phase. Audit not applicable. **Packages removed due to SLOP verdict:** none. **Packages flagged SUS:** none.

## Q1. `scripts/baseline-content-drift-check.mjs`: findings, dispositions, output, self-test

**Build order inside `checkContentDrift({ snapshotSql, chainSql, allowlist, chainIndex })`** [VERIFIED: file read, symbol `checkContentDrift`]:
1. `validateAllowlist(allowlist)` runs first and seeds `findings` with `allowlist-malformed` rows.
2. `diffFunctionBodies(snapshotSql, chainSql)` returns rows; a charset refusal becomes a `measureFails` entry and returns early.
3. `counts` is a raw status census over all rows (so DRIFT and SNAPSHOT_MISSING counts will still include rows later classified awaiting).
4. Per row: `UNCOMPARABLE` pushes a `measureFails` reason and `continue`s; `MATCH` `continue`s; then `const pinned = byIdentity.get(identity(r));` and `if (!pinned) { findings.push({ kind: "content-drift", file: fileFor(r), ... }); continue; }`. If pinned, `consumed.add(...)` and a `same` comparison of status plus snapshotHash, candidateHash and hunks; a mismatch pushes `allowlist-hash-moved`.
5. After the loop, every allowlist row not in `consumed` pushes `allowlist-stale`.
6. `summarize({ rows, counts, findings, measureFails, allowlist, ok })` where `ok = findings.length === 0 && measureFails.length === 0`.

**Where the verdict goes.** Inside `if (!pinned) { ... }`, before the `findings.push(content-drift)`: if the row's status is `DRIFT` or `SNAPSHOT_MISSING` and its source is known and not carried, push to a new `awaiting` list and `continue`. Putting it only in the `!pinned` branch makes "does not apply to an allowlisted function" true by construction (a pinned row never reaches it), and an uncarried redefinition of an allowlisted function falls into the existing `allowlist-hash-moved` path unchanged. `SNAPSHOT_ONLY` and `UNCOMPARABLE` never enter the branch.

**Result shape.** `summarize()` must return `awaiting: []` by default so `report()` and every early return stay valid. `FINDING_KINDS` is pinned to exactly four ids by `src/__tests__/baseline-content-drift-allowlist.test.ts` (test `pins the finding-kind id set EXACTLY`): `"content-drift", "allowlist-hash-moved", "allowlist-stale", "allowlist-malformed"`. An awaiting row is not a finding, so do not add it to `FINDING_KINDS`.

**Exact output today (measured, `node scripts/baseline-content-drift-check.mjs`, exit 0):**
```
baseline-content-drift: chain files 148 (supabase/schema/functions/*.sql, sorted)
baseline-content-drift: functions compared 150 — MATCH 147, DRIFT 3, SNAPSHOT_MISSING 0, SNAPSHOT_ONLY 0, UNCOMPARABLE 0
baseline-content-drift: allowlisted rows 3 — check_fan_in_ready/1, reject_sentinel_writes/0, retention_delete_guard/0
baseline-content-drift: findings 0
baseline-content-drift: SCOPE — this gate compares FUNCTION BODIES ONLY (...)
```
`report(result)` prints `::error::MEASURE_FAIL — ...` for each measureFail, then `::error file=<file>,line=<line>::<kind> — <message>` for each finding, then the five stdout lines above (it prints the summary even at zero), then a final `::error::baseline-content-drift FAILED. ...` when `!result.ok`. MEASURE_FAIL lines carry no `file=` by design.

**Self-test (measured, `--self-test`, exit 0):** `baseline-content-drift self-test OK: 41 assertions across 4 finding kinds (content-drift, allowlist-hash-moved, allowlist-stale, allowlist-malformed), plus UNCOMPARABLE->MEASURE_FAIL, the no-body-text output contract, and one all-green arm.`

**The "41 assertions" is not enforced anywhere.** `selfTest()` builds `checks` with `assert(cond, msg)` and prints `${checks.length} assertions`; it has no `EXPECTED_ASSERTIONS`. `grep -rnI "assertions across" scripts src .github` finds only that print. [VERIFIED: file read lines 1053-1254 and grep]. CONTEXT's "declared assertion count grows" has nothing to grow. Sibling gates do declare one (`scripts/check-baseline-currency.mjs`: `export const EXPECTED_ASSERTIONS = 49;`, `scripts/baseline-redump.mjs`: `export const EXPECTED_ASSERTIONS = 201;`). Recommendation: introduce `export const EXPECTED_ASSERTIONS` in the drift gate in this phase, same failure text as the siblings ("An arm was deleted, skipped, or added without updating EXPECTED_ASSERTIONS"), set to 41 plus the number of new `assert` calls. This is new mechanism, small, and the only way the "grows" sentence is real. Nothing parses the OK line (`classify-changed-paths.mjs` `syntheticDriftLog` uses its own literal `baseline-content-drift self-test: PASSED`), so rewording the OK line is safe.

**How the self-test can be given a marker and sources without files.** `checkContentDrift` is pure text-in, verdict-out and already takes an injectable `chainIndex` Map. Add two injectable inputs of the same kind: `chainSources` (a Map from `"<name>/<nargs>"` to the source basename) and `carried` (a value produced by the shared marker reader, either `{ ok: true, set }` or `{ ok: false, reason }`). The self-test arms then need no temp dir: build `snapshotSql` and `chainSql` with the existing `fn(name, body, args)` helper, hand-write the Map, and build `carried` by calling the shared reader on a synthetic marker string and a synthetic sha. The two MEASURE_FAIL arms (absent marker; marker bound to another sha) call the reader with `markerText: null` and with a mismatching `baselineSha`, then pass the result in. `checkRepo(opts)` already takes `snapshotFile`, `chainDir`, `allowlist`, `comparedFloor`; add `markerFile` (default `supabase/schema/baseline-carried-migrations.txt` under `REPO_ROOT`).

**Per-definition source map (new, in `buildChainSql` or beside it).** `buildChainSql(absDir)` today returns `{ sql, files, index }` where `index` maps a function name to the repo-relative file. A file with overloads holds one `-- source migration:` header per definition (measured: `_enqueue_compute_job_internal.sql` and `claim_compute_jobs_with_priority.sql` carry 2). Derive the map by splitting each file's text with `text.split(/^-- source migration: (.+)$/m)`, running `extractFunctionDefs` (imported from `./sql-body-normalize.mjs`, exported) on each segment, and recording `${def.name}/${def.nargs}` to the header's basename. If a segment does not yield exactly one definition, record nothing for it (fail closed: no source means no awaiting verdict). Measured on today's tree with a scratch script: 148 files, 150 definitions, 150 headers, every segment yields exactly one definition, per-file totals equal `extractFunctionDefs(file).length`, 0 files without a header.

## Q2. The `-- source migration:` header

- Writer: `scripts/dump-sql-functions.ts`, function `emitFiles`: `const parts = defs.map((d) => \`-- source migration: ${d.source}\n${d.body.trim()}\n\`);` [VERIFIED: scripts/dump-sql-functions.ts:303].
- What `source` names: `buildSnapshot` does `live.set(\`${name}/${argCount}\`, { name, argCount, body: stmt, source: file })` for every `CREATE [OR REPLACE] FUNCTION`, replaying `readMigrations()` (top-level `*.sql`, `.sort()`ed). `Map.set` overwrites, so `source` is the LAST migration in filename order that created or replaced that `name/argCount`. A later `DROP FUNCTION` deletes the key, so a dropped function has no file. [VERIFIED: scripts/dump-sql-functions.ts `buildSnapshot`, read this session].
- Reliability: measured 150 of 150 definitions carry a header; zero function files lack one. The header cannot be hand-forged without failing the separate `dump-sql-functions.ts --check` currency gate (it compares generated against committed text; the file header says `@generated ... DO NOT EDIT BY HAND`). [VERIFIED: probe over `supabase/schema/functions`; header text of `sanitize_user.sql`].
- Limit to state in the gate header: the key is `name/argCount`, the same pair the gate's rows carry (`r.name`, `r.nargs`); `extractFunctionDefs` counts arguments with its own `countArgs`, and the writer with its own `countArgs` (different code). They agreed on all 150 today; the self-test arm for a real overload file is the pin if a planner wants one.

## Q3. The marker reader and CI availability

- The marker format and reader: `supabase/schema/baseline-carried-migrations.txt` has `#` header lines, one `baseline-sha256: <hex>` line, then one basename per line (376 non-empty lines measured, tail `20261206120000_api_keys_venue_server_normal_form.sql`).
- The parser in `scripts/check-baseline-currency.mjs` is `function parseMarker(text)` and it is NOT exported [VERIFIED: line 804, `grep -n parseMarker`: used only at line 871 inside `judgeReplaySet`]. The binding logic is inline in `judgeReplaySet` (exported): defects `marker-unreadable`, `marker-sha-absent`, `marker-sha-mismatch`, `marker-empty`, `marker-malformed-entry` (including a second sha line), `marker-duplicate-entry`. `judgeReplaySet` cannot be called as-is by the drift gate: given a `migrations` listing it also emits `dump-ahead-of-checkout` and, for each replay file, `replay-file-unreadable` or `replay-meta-command` unless `migrationTexts` is supplied. A drift gate that fails on a psql meta-command in a PR's new migration is the wrong blast radius.
- Recommendation (single reader, no second parser, no duplicated binding): extract the marker half of `judgeReplaySet` (from the `markerText === null` check through the `seen`/duplicate loop) into a new exported pure function, for example `judgeCarriedMarker({ markerText, baselineSha, markerLabel, baselineLabel })` returning `{ carried: string[], markerSha, defects }`, and have `judgeReplaySet` call it. Preserve defect order: the `refdata-allowlist-unreadable` and `migrations-dir-unreadable` pushes come first today, so `judgeReplaySet` must push those, then spread the marker defects. The 14 replay-set self-test sections (R3-R7 cover unreadable, sha-absent, sha-mismatch, empty, malformed, duplicate) prove the refactor is behaviour-neutral, and `EXPECTED_ASSERTIONS = 49` stays 49 unless a new arm is added (if one is, bump it in the same change; measured today: `SELF-TEST PASSED: 49/49`). Minimal fallback: only `export` `parseMarker` and re-implement the 5-line sha comparison in the drift gate; this satisfies "no second parser" but duplicates the binding rule.
- Available to `sql-gate-lint` without npm: yes (see Standard Stack). The marker file is in the checked-out tree.
- sha of the dump: `createHash("sha256").update(readFileSync(path)).digest("hex")` over the raw bytes, exactly as `sha256OrNull` in `check-baseline-currency.mjs` does; the drift gate already reads the file as `readFileSync(snapPath, "utf8")`, so read it once as a Buffer and hash the Buffer.

## Q4. Measured now, and the LEFT-03 simulation

`node scripts/baseline-content-drift-check.mjs` and `--self-test`: output recorded in Q1 (exit 0 both). `node scripts/baseline-redump.mjs --self-test` ends `baseline-redump self-test OK: 201 assertion(s)` in about 10.6 s wall. `node scripts/check-baseline-currency.mjs --self-test` ends `=== SELF-TEST PASSED: 49/49 declared assertions across 9 default-mode + 14 replay-set sections`.

**What would classify as awaiting today: nothing.** Scratch probe: of 150 definitions, 0 have a source not listed in the marker (the marker's newest entries are the three newest migrations; the newest function sources are `20261206103400_ledger_fanout_key_ahead_releases_cap.sql` for `enqueue_ledger_refresh_for_strategies/0`, `20261202160000_ops_staleness_delivery_and_episodes.sql`, `20261201150000_sanitize_user_finite_ban.sql`, `20261128210000_deadleftovers_drop.sql`, `20261128120000_compute_job_seed_hold.sql`, all carried).

**Hermetic simulation of the window (scratch copy, repo untouched).** Copying `supabase/schema/functions`, mutating one statement into the dump's copy of `enqueue_ledger_refresh_for_strategies` and running today's `checkRepo({ snapshotFile, chainDir })` gave `ok = false` with one `content-drift DRIFT enqueue_ledger_refresh_for_strategies/0` finding: today's gate cannot tell this from real drift. (The mutated dump no longer matches the marker's sha, which is also the self-test fixture for "marker bound to another sha"; in the real window the dump is the committed one, unmodified, so the binding holds.)

**Historical proof of the predicate (measured with read-only `git show` over the six red merge shas from CONTEXT).**

| merge sha | red function | its `-- source migration:` at that sha | in marker at that sha | marker sha = dump sha |
|---|---|---|---|---|
| 416a2efb6 | enforce_api_keys_insert_writer_fence | 20261127220100_api_keys_insert_fence.sql | no (UNCARRIED) | BOUND |
| 9a6e30391 | set_compute_job_seed_hold | 20261128120000_compute_job_seed_hold.sql | no | BOUND |
| 07fd2c9c1 | first_hop_enqueue_sweep | 20261128210000_deadleftovers_drop.sql | no | BOUND |
| dc3d3dd7c | sanitize_user | 20261201150000_sanitize_user_finite_ban.sql | no | BOUND |
| d96d15669 | ops_staleness_check | 20261202160000_ops_staleness_delivery_and_episodes.sql | no | BOUND |
| 7b26ee804 | enqueue_ledger_refresh_for_strategies | 20261206103400_ledger_fanout_key_ahead_releases_cap.sql | no | BOUND |

All six reds are exactly the class the predicate names, so the planner can state in the gate header that the close was checked against the attribution table.

## Q5. `scripts/baseline-redump.mjs`: the compose path, DML-only failure, and the self-test

Symbols (cite by symbol; line numbers are today's and will move): `STAGED_PATHS` (:117), `judgeStagedSet` (:782), `DRIFT_FINDINGS_RE` (:687), `judgeDriftLine` (:689), `compose` (:1249), `composeAndPush` (:1475), `EXPECTED_ASSERTIONS` (:1529), `rewriteBaselineMd` (:467), `composeChangelogEntry` (:556), `composeRegeneratedSection` (:589), `composeCommitTitle` (:616), `composeCommitMessage` (:620), `markerBasenames` (:358), `buildMarker` (:347), `fetchMainTip` (:979), `pushToMain` (:956), `gateDump` (:1086).

Verbatim values:
- `export const STAGED_PATHS = ["CHANGELOG.md", "VERSION", "package.json", "supabase/schema/BASELINE.md", "supabase/schema/baseline-carried-migrations.txt", "supabase/schema/baseline.sql"];`
- `export const DRIFT_FINDINGS_RE = /^baseline-content-drift: findings (\d+)$/;`
- `export const EXPECTED_ASSERTIONS = 201;` and `export const EXPECTED_GITLEAKS_ASSERTIONS = 9;` (the 9 only run under `--with-gitleaks`, in `redump-dump`).
- Count mechanism: `selfTest` increments `asserted` inside every `ok(cond, msg)`; at the end `const expected = EXPECTED_ASSERTIONS + (withGitleaks ? EXPECTED_GITLEAKS_ASSERTIONS : 0); if (asserted !== expected) { ... return 1; }`.

**Why a DML-only dump fails today, exactly.** `gateDump` computes `const changed = !(dumpSha === committedDumpSha && marker === committedMarker);`. A DML-only migration leaves `dumpSha === committedDumpSha` but the rebuilt marker gains the new basename, so `changed = true`, the artifact is uploaded, and `redump-push` runs (`if: needs.redump-dump.result == 'success' && needs.redump-dump.outputs.changed == 'true' && github.ref == 'refs/heads/main'`; `redump-dump` exposes `changed: ${{ steps.gate.outputs.changed }}` [VERIFIED: .github/workflows/supabase-migrate.yml lines 1484 and 1679]). In `compose`: the no-op guard `if (oldSha === measured.dump_sha256 && oldMarker === newMarker)` does not trigger (markers differ). It writes the dump (identical bytes) and the marker, runs the gates (currency `marker-sha=match` holds because the marker's sha line is the unchanged dump sha), rewrites VERSION, package.json, CHANGELOG.md and BASELINE.md, then `git(repoRoot, ["add", "--", ...STAGED_PATHS])` and `const staged = git(repoRoot, ["diff", "--cached", "--name-only"])...`. `baseline.sql` has no diff, so it is absent from `staged`, and `judgeStagedSet(staged)` pushes `{ kind: "staged-missing", detail: "'supabase/schema/baseline.sql' is one of the six paths but is not staged" }`; `refuseWriterDefects(stagedDefects, "nothing was committed")` throws. That is the TODOS entry's log line.

**Marker-only design (recommended, inside `compose` only).**
- Detect: after the existing no-op guard, `const markerOnly = oldSha === measured.dump_sha256;` (the markers differ by construction at that point).
- Do not write `baseline.sql` in this branch; write the marker, run the same gates, then the same VERSION/package.json/CHANGELOG writers with marker-only composers.
- Staged set: add `STAGED_PATHS_MARKER_ONLY` (the six minus `supabase/schema/baseline.sql`, sorted) and give `judgeStagedSet` an optional second parameter defaulting to `STAGED_PATHS`. Existing arms (`STAGED_PATHS ... length === 6`, the `judgeStagedSet` arms around "staged-missing", `STAGED_PATHS.join(",")` in 4a, 4a2, 4e, 4f) then stay untouched. In marker-only, a staged `baseline.sql` is `staged-extra`.
- BASELINE.md: no gate needs it to change in a marker-only commit. `scripts/check-baseline-staleness.mjs` asserts only that the `| sha256 |` row equals the dump's sha256 (`RECORDED_SHA_RE`), and that sha is unchanged; `src/__tests__/baseline-wiring-claim.test.ts` pins the same equality. So the marker-only staged set is either four paths (without BASELINE.md) or five (with a section). CONTEXT leans to a BASELINE.md section; see Open Question 2 for the one structural constraint (the heading must start with `### Regenerated ` because `REGENERATED_HEADING_RE = /^### Regenerated /` and `rewriteBaselineMd` requires the first such heading to end the `## Provenance` span). Do not call `rewriteBaselineMd` with its capture rows in marker-only (it would move `Taken` and `Shape` for a dump that was not re-taken).
- Wording (CONTEXT): title like `chore(release): v<new> — carried-migrations marker advanced for a data-only migration, dump byte-equal, after the PROD apply of <merge8>`; the CHANGELOG heading and the BASELINE.md section say the same; none contains the phrase "baseline re-dump". Keep the existing skip-token judge (`judgeSkipTokens` over the message, entry and section) and `judgeVersionBump`; they are called on the composed text before the commit, so reuse them unchanged.
- Verdict line: print it by name, for example `baseline-redump compose: marker-only (dump byte-equal) VERSION a -> b newly-carried=N staged=M`, and a `::notice::`. Emit `committed=true` as today; `composeAndPush` then emits `pushed=true`. `compose` should return a `markerOnly` flag so the arm can assert it.

**The 4f harness.** `pushOrigin()` makes a fresh clone of `repo` at `head2`, a local bare repo `push-origin-N.git`, pushes the clone's HEAD to its `main`, and points `origin` at it; a push to a local path never invokes the credential helper, so the REAL `pushToMain` runs. `racingPush(bare, kinds)` is a push seam that first lands a human-style commit on the bare `main` when `kinds[i]` is defined, then calls the real `pushToMain({ repoRoot, token })`; `refusingPush()` returns `{ status: 1 }` without touching the remote; `pushRun(o, extra)` calls `composeAndPush` with `inDir: join(dir, "art2")`, `runner: fakeRunner`, `token: SENTINEL_TOKEN`, under `capture()` and returns `{ threw, text, res, outputs }`. The fixture dump at `head2` is the committed `realDump + "\n"`, and `art2` is gated from `realDump + "\n\n"`.

**Fixture for the OPSA-03 arm.** A marker-only artifact does not need `gateDump` or a new migration file: build an in-dir (reuse the `artVariant` pattern) whose `baseline.sql` is the clone's committed bytes (`git show HEAD:supabase/schema/baseline.sql`), whose `baseline-carried-migrations.txt` is `buildMarker({ headerLines: markerHeaderLines(committedMarker), sha: <same sha>, basenames: [...committed, "20260104000000_dml_only.sql"] })`, and whose `measured.json` is `art2`'s with `dump_sha256`, `dump_bytes`, `marker_sha256`, `carried_count` patched and `merge` = the clone's HEAD. `compose` only checks that newly carried names match `MIGRATION_BASENAME_STRICT_RE` (14 digits, `_[a-z0-9_]+\.sql`), not that the file exists. The arm calls `composeAndPush` with the real push on a `pushOrigin()` clone and asserts: `pushed === true`, attempts 1, the bare tip equals the clone's HEAD, the commit's `git diff --name-only` equals the marker-only path set (and does not contain `baseline.sql`), VERSION equals package.json's, the log carries the marker-only verdict, and `outputs` is `committed=true,pushed=true`. On today's code `compose` throws `staged-missing` and `threw !== null`, which is the RED.

**Wiring-test constraint that bites new production code.** `src/__tests__/baseline-redump-wiring.test.ts` (`scriptPushOffenders`) scans the production region (text before the line starting `// ── self-test` plus the text from `// ── CLI` on) and requires exactly one match of `/(["'`])push\1/g`, inside the `PUSH_ARGV` declaration, and exactly one spread of the argv constant. So in production code AND comments: never write the word push inside quotes, single quotes or backticks (write `redump-push` in backticks, which is fine, or write "the push" without quotes), and never spread `PUSH_ARGV` again. The OPSA-04 fix must therefore not add a second argv or a new push literal; it only needs `git rev-parse HEAD` and the existing `fetchMain` seam. The self-test region is exempt, so the new arm's seam can call `pushToMain` freely.

**`judgeDriftLine` and its output fixture.** `driftOut(findingsLines)` in the self-test builds "the REAL five-line shape" (chain files, functions compared, allowlisted rows, then the findings lines, then SCOPE). After this phase the real gate prints an `awaiting-redump N` line too, so update that helper (one place; ~20 arms use it) and its comment ("FIVE `baseline-content-drift:` lines"). Recommended `judgeDriftLine` rule: `findings 0` passes; additionally require exactly one line matching `/^baseline-content-drift: awaiting-redump (\d+)$/` and MEASURE_FAIL when it is absent or repeated, so a gate that stopped printing the verdict cannot read green (consistent with "a gate that printed nothing is not a green gate"). Give per-function awaiting lines a DIFFERENT prefix so the count regex stays unambiguous (for example `baseline-content-drift: awaiting <name>/<nargs> — ...`). Update the refusal detail text: after this phase `findings N > 0` means real drift, not "main holds a migration that has not applied to PROD yet". That sentence is pinned verbatim in three arms (judgeDriftLine arm near `driftOut(["baseline-content-drift: findings 2"])`, the 4a `driftRed` arm, and the 4f `migMerge` arm); change the text and all three in one edit. `compose` captures `driftFindingsLine` (the `findings` line) and `driftComparedLine` (prefix `baseline-content-drift: functions compared`) by prefix; a new `awaiting` line does not collide with either prefix, and the awaiting line should not be copied into the CHANGELOG entry or BASELINE.md section (their composers pin their own text).

## Q6. OPSA-03: does anything else need the marker or the commit to move?

- **Shared-TEST restore path: no marker.** `scripts/restore-test-from-baseline.sh` `refuse_stale_baseline()` runs `node "$CURRENCY_CHECK"` in DEFAULT mode with `BASELINE_FILE`, `MIGRATIONS_DIR` and `FRESHNESS_TS_CMD` (default `git log -1 --format=%ct --`). Default mode (`main()` in `check-baseline-currency.mjs`) compares `git log -1 --format=%ct -- supabase/schema/baseline.sql` against the same for `supabase/migrations`; `judge()` reports `baseline-stale` when `bEpoch < mEpoch`. Neither the script nor `judge()` reads `baseline-carried-migrations.txt` (grep of `restore-test-from-baseline.sh` for the marker: no hit). [VERIFIED: scripts/restore-test-from-baseline.sh:742-752, scripts/check-baseline-currency.mjs `judge`/`main`.]
- Consequence: after any DML-only merge, `baseline.sql` is not touched by anyone (its bytes cannot change), so the migrations epoch passes the baseline epoch and a manually dispatched TEST restore refuses `baseline-stale` until a later dump actually changes bytes. A marker-only commit touches neither `baseline.sql` nor `supabase/migrations`, so it neither fixes nor worsens that. This is a pre-existing limit (it already held after `ab428f2a8`). It is not a second reason for marker-only; CONTEXT asked the plan to record the answer: record "no". It is a restore-only (manual dispatch) refusal, outside this phase; see Open Question 4.
- **Local-stack lane: yes.** `scripts/local-stack/run.sh` reads the marker (`CARRIED_MARKER`) and replays every migration not listed; without a marker move a DML migration is replayed on every lane boot. That is the reason for marker-only.
- **BASELINE.md.** Not required by `check-baseline-staleness.mjs` or `baseline-wiring-claim.test.ts` when the sha is unchanged (see Q5). `src/lib/display-labels.test.ts` reads the marker's last entry for a label test (read-only consumer; a marker-only commit that appends a basename is the normal case).

## Q7. OPSA-04: trace and minimal change

Code (verbatim, `composeAndPush` loop):
```
const base = git(repoRoot, ["rev-parse", "HEAD"]).trim();
const { committed } = compose({ repoRoot, inDir, runner, emit: () => {}, date });
if (!committed) { ...emit("pushed", "false"); return { pushed: false, attempts: attempt }; }
const { status } = push({ repoRoot, token });
if (status === 0) { ... return { pushed: true, attempts: attempt }; }
const fresh = fetchMain({ repoRoot, remote });
if (fresh === base) { throw new Error(`the push to main was refused although origin/main did not move from ${short(base)}: not a race ...`); }
if (attempt === MAX_PUSH_ATTEMPTS) { throw new Error(`the push to main was refused ${MAX_PUSH_ATTEMPTS} time(s) and main moved each time ...`); }
... git(repoRoot, ["reset", "--hard", fresh]);
```
- Attempt 1, status 1 but the remote accepted: `fresh` is the run's own new commit, so `fresh !== base`; `attempt (1) !== 3`; it logs "the push was refused because main moved" and `git reset --hard fresh` (a no-op, HEAD already equals it). Attempt 2: `base` is now the own commit; `compose` sees the committed pair already on HEAD, `committed` is false, it prints `nothing was pushed: the composed pair is already on main`, emits `pushed=false`, and returns `{ pushed: false, attempts: 2 }`. The job is green and its log says nothing was pushed while `main` carries the bot commit.
- Attempt 3 (after two genuine races) with the same landed-but-non-zero push: `fresh !== base`, `attempt === MAX_PUSH_ATTEMPTS`, so it throws "refused 3 time(s) and main moved each time ... nothing was pushed": red, with the bot commit on `main`.
- Minimal change: after `const fresh = fetchMain(...)`, add `const head = git(repoRoot, ["rev-parse", "HEAD"]).trim(); if (fresh === head) { console.log(\`baseline-redump push: ${short(head)} pushed to main on attempt ${attempt} of ${MAX_PUSH_ATTEMPTS} (the push exited ${status} but origin/main's tip is this run's own commit)\`); emit("committed", "true"); emit("pushed", "true"); return { pushed: true, attempts: attempt }; }` BEFORE the `fresh === base` test. It is safe: HEAD is a commit created by this run, so it can equal the fetched tip only if the remote has it. `fetchMainTip` throws MEASURE_FAIL on a failed fetch, unchanged. It adds no push literal and no second `PUSH_ARGV` spread (wiring test).
- Self-test arm: in 4f, a seam `({ repoRoot, token }) => { const r = pushToMain({ repoRoot, token }); return { status: r.status === 0 ? 1 : r.status }; }` on a `pushOrigin()` clone; assert `res.pushed === true`, `res.attempts === 1`, the bare tip equals the clone's HEAD, `outputs` is `committed=true,pushed=true`, the log names the non-zero exit, and the seam was called exactly once. On today's code this reads `pushed === false, attempts === 2`: RED. That is exactly one new `ok()`, so `EXPECTED_ASSERTIONS` goes 201 -> 202 for OPSA-04 alone.

## Q8. Everything that pins these outputs (measured by grep)

| Pin | Where | Effect of this phase |
|---|---|---|
| `baseline-content-drift: findings (\d+)` parse | `scripts/classify-changed-paths.mjs` `parseBaselineDriftLog`; `DRIFT_STEP_RUN_LINE = "node scripts/baseline-content-drift-check.mjs"`; `TOLERATED_ROW_RE = /^##\[error\]content-drift — (DRIFT|SNAPSHOT_MISSING) (\S*)(?: |$)/` | It reads only `##[error]` lines and the one `findings N` line, requiring `N` = tolerated rows. New awaiting lines are plain stdout and are not `##[error]`, so a mixed red (real finding plus awaiting) still parses, because `findings N` excludes awaiting rows. Do NOT emit awaiting as `::error::`. `tolerateBaselineDrift` stays unchanged (CONTEXT). |
| `syntheticDriftLog` template and the splice test | `src/__tests__/lint-migration-role-switch.test.ts` (header literal `##[group]Run node scripts/baseline-content-drift-check.mjs --self-test`, `DRIFT_SELF_TEST_CMD`) | Unchanged: it pins the step order and the literal `run:` text in `ci.yml`, which this phase does not edit. |
| `DRIFT_STEP_RUN_LINE` against `ci.yml` | `src/__tests__/contracts/ci-docs-path-filter.contract.test.ts` (test "the `sql-gate-lint` job's drift step carries exactly the `run:` line ...") | Unchanged: no workflow edit. |
| allowlist size 3, names, `FINDING_KINDS` exact set, `COMPARED_FLOOR` equals the real corpus count (150), `checkRepo()` on synthetic corpora with no marker and no headers | `src/__tests__/baseline-content-drift-allowlist.test.ts` | Do not add a finding kind or an allowlist row. The synthetic-corpus tests (`FIRES: 120 chain files ...`, `AIM: does NOT fire ...`, `FIRES: comparing fewer than COMPARED_FLOOR ...`) call `checkRepo({ snapshotFile, chainDir, ... })` with no marker; see Open Question 1. |
| "is baseline-content-drift-check's question, not this one" | `src/__tests__/local-stack-lane-wiring.test.ts` (comment only) | None. |
| `judgeDriftLine`, `driftOut`, `FINDINGS_0` and the three pinned detail strings | `scripts/baseline-redump.mjs` self-test | Update together (Q5). |
| `EXPECTED_ASSERTIONS` | `scripts/baseline-redump.mjs` (201), `scripts/check-baseline-currency.mjs` (49), `scripts/check-baseline-staleness.mjs` (12), `scripts/sql-gate-subset.mjs` (99) | Only the first two may move this phase. |
| production-region push literal rules, `--self-test` spawn with a 110000 ms timeout and an OK-line regex that does not pin the count | `src/__tests__/baseline-redump-wiring.test.ts` | New arms add runtime (the self-test is 10.6 s today); keep new arms on the existing `pushOrigin()` fixtures rather than new clones of heavy fixtures. |
| `BASELINE.md` rows quoting the drift lines | `supabase/schema/BASELINE.md` (`| Body drift | ...functions compared 150 ...; ...findings 0 |`) | Human record only; not parsed. |
| `docs/ci-yml-notes.md#sql-gate-lint-2` | prose rationale | Update the note when the gate's header changes (its own text says a red corpus step is a regression, still true for real drift). |

Not pinned anywhere (so safe to change): the drift gate's self-test OK sentence, the number 41, and the exact `awaiting` line wording. `plan-anchor-verify` re-resolves every `file:line` anchor in a pending PLAN.md, so cite by symbol or re-measure line numbers at plan time.

## Architecture Patterns

### System flow for LEFT-03

```
merge to main (migration M redefines function f)
   |
   v
tree T = { migrations/M, schema/functions/f.sql (header: source M), baseline.sql (dump D, PROD before M), marker (binds D, lacks M) }
   |
   v  ci.yml sql-gate-lint: node scripts/baseline-content-drift-check.mjs
   |
   |-- diffFunctionBodies(D, chain) --> rows (MATCH / DRIFT / SNAPSHOT_MISSING / ...)
   |-- per non-MATCH row:
   |     allowlist row? --yes--> existing pinned/hash-moved logic (never awaiting)
   |     no --> source(f/nargs) from header map
   |            source known AND marker bound to D AND source not in marker --> awaiting-redump (printed, not a finding)
   |            else --> content-drift finding (red)
   v
exit 0 with "findings 0", "awaiting-redump N" and one line per awaiting function
   |
   (later, Supabase Migrate) apply-test -> apply -> redump-dump -> redump-push:
   compose writes new dump + marker (now lists M), runs this SAME gate -> must print findings 0 against its own marker
```

### Pattern: classify only in the `!pinned` branch
**What:** put the awaiting test after `const pinned = byIdentity.get(identity(r));` and inside `if (!pinned)`. **When:** always; it is what makes the allowlist case fail closed with no extra predicate. **Source:** the existing control flow of `checkContentDrift` (read this session).

### Pattern: lazy marker, loud when needed
Load and bind-check the marker only when a non-allowlisted DRIFT or SNAPSHOT_MISSING row exists. If it cannot be established, push a MEASURE_FAIL naming the shared reader's defect kind (`marker-unreadable`, `marker-sha-absent`, `marker-sha-mismatch`, ...), and keep the underlying rows as findings. A clean run needs no verdict and keeps the existing synthetic-corpus vitest arms valid. (Open Question 1 gives the eager alternative.)

### Anti-patterns to avoid
- **Counting awaiting in `findings N`** (CONTEXT: separate line) or emitting it as `::error`: breaks `parseBaselineDriftLog` consistency.
- **Adding a `FINDING_KINDS` id** for awaiting: the allowlist test pins the exact set.
- **Using git history or event name** to decide the verdict (CONTEXT: tree only).
- **A second marker parser** or a second sha comparison.
- **Editing `ci.yml`, `supabase-migrate.yml` or `CONTENT_DRIFT_ALLOWLIST`/`COMPARED_FLOOR`** (out of scope; `COMPARED_FLOOR` stays 150).

## Don't Hand-Roll

| Problem | Don't build | Use instead | Why |
|---|---|---|---|
| Parsing the marker and binding it to the dump | a new parser or sha compare in the drift gate | the extracted marker half of `judgeReplaySet` in `check-baseline-currency.mjs` | One definition of "bound" for the lane, `compose`'s currency gate and the drift gate |
| Finding function definitions per header segment | a regex for `CREATE FUNCTION` | `extractFunctionDefs` from `scripts/sql-body-normalize.mjs` | The declared single shared normalizer/parser (D-05); a second extractor is the coupling D-05 forbids |
| Staged-set judgement | a second ad-hoc check in `compose` | `judgeStagedSet(paths, expected)` with a default | Keeps every existing six-path arm unchanged |
| Version bump, CHANGELOG insert, skip-token scan | copies for the marker-only variant | `nextVersion`, `bumpPackageJson`, `insertChangelogEntry`, `judgeSkipTokens`, `judgeVersionBump` | They are the version-gate mirror and the skip-token fence |
| Landed-push detection | polling or a second remote read | the existing `fetchMain` seam | Anonymous, token-free, already injectable |

## Common Pitfalls

1. **Eager marker requirement breaks three vitest arms.** `checkRepo` on a synthetic corpus has no marker and no headers. Mitigation: lazy load (above), or pass an explicit opt in those arms.
2. **Quoted "push" in production code or comments** fails `baseline-redump-wiring.test.ts` (`expected exactly one quoted push literal`). Write prose without quotes around the word.
3. **`awaiting` on stderr or with `::error`** breaks the predecessor-log parser and `lint-migration-role-switch.test.ts`'s expectation that a green run prints no `::` lines before the drift step (that expectation is about the role-switch scan, but the same rule keeps the drift step's green output annotation-free).
4. **`judgeStagedSet` default parameter forgotten**: any existing arm calling `judgeStagedSet(paths)` with one argument must keep the six-path meaning.
5. **BASELINE.md capture rows rewritten in marker-only** moves `Taken` and `Shape` for a dump that was not re-taken; and a second full-64-hex row makes `check-baseline-staleness.mjs` read an ambiguous provenance table. Keep sha text in prefix form.
6. **`counts` still counts awaiting rows as DRIFT/SNAPSHOT_MISSING.** That is a status census and is also pasted verbatim into CHANGELOG/BASELINE.md by `compose`; state in the header that the census is raw and `awaiting-redump` is a disposition of some of those rows.
7. **Self-test runtime.** The wiring test spawns `--self-test` with a 110 s timeout; today 10.6 s. New arms should reuse `pushOrigin()`.
8. **A CHANGELOG, VERSION and package.json bump are mandatory in the ship** (CLAUDE.md "CHANGELOG discipline"); never write a skip token (even denying one) in a commit message, PR body or CHANGELOG; ship branch must change nothing under `.planning` (ship planning guard); delete `[259-REDUMP-DATA-ONLY-RED]` and `[258-PUSH-LANDED-MISREPORT]` from `TODOS.md` in the same PR and name them in the CHANGELOG.

## Code Examples

Awaiting classification skeleton (shape only; values derived from the real definitions read this session):
```js
// inside checkContentDrift, in place of the bare `findings.push(content-drift)` of the !pinned branch
const pinned = byIdentity.get(identity(r));
if (!pinned) {
  const src = chainSources.get(`${r.name}/${r.nargs}`);
  if ((r.status === "DRIFT" || r.status === "SNAPSHOT_MISSING") && src !== undefined && carried.ok && !carried.set.has(src)) {
    awaiting.push({ name: r.name, nargs: r.nargs, status: r.status, source: src });
    continue;
  }
  findings.push({ kind: "content-drift", /* unchanged */ });
  continue;
}
```
Self-test arms to add (each must be RED on pre-fix code first, and the two MEASURE_FAIL arms need a finding present because the marker is loaded lazily): uncarried SNAPSHOT_MISSING -> ok plus `awaiting-redump` 1 and `findings` 0; uncarried DRIFT -> ok; carried DRIFT -> `content-drift` red; one carried DRIFT beside one uncarried DRIFT -> red naming only the carried one (the CONTEXT "beside" arm); uncarried redefinition of an allowlisted function -> `allowlist-hash-moved`; marker bound to another sha -> MEASURE_FAIL; absent marker -> MEASURE_FAIL; function with no header -> stays a finding (fail closed); SNAPSHOT_ONLY with an uncarried source stays a finding; the output carries no body text.

## State of the Art

Not applicable (internal tooling). The two relevant "old behaviours" this phase retires: the red window between merge and re-dump (six CI runs, 2026-11-28 to 2026-12-06 per CONTEXT), and `compose` refusing while main holds a later unapplied migration.

## Assumptions Log

| # | Claim | Section | Risk if wrong |
|---|-------|---------|---------------|
| A1 | The restore-path refusal after a DML-only merge is acceptable to leave (manual dispatch only; no other gate reads it) | Q6 | If the founder wants TEST restorable after DML-only merges, a different mechanism (not marker-only) is needed; it is a separate item |
| A2 | `redump-push`'s node version can run the new code (only node built-ins are used) | Standard Stack | None expected; the workflow was not edited and the scripts already use these APIs |

Everything else in this document was read from the repository or measured by running a script this session.

## Open Questions (RESOLVED)

1. **Marker required eagerly or only when a finding needs it?** RESOLVED (plan 279-01): lazy. The marker is read only when a not-allowlisted DRIFT or SNAPSHOT_MISSING row with a known source needs classifying, as CONTEXT `### LEFT-03: consumers that read the gate's output` locks; the three synthetic-corpus vitest arms stay unchanged, and a clean tree with a deleted marker is left to the `--replay-set` currency gate (recorded as a known limit in plan 01).
   - Known: three existing vitest arms in `src/__tests__/baseline-content-drift-allowlist.test.ts` call `checkRepo` with synthetic corpora, no marker file and no headers, and one asserts `measureFails` has length 1. CONTEXT says an absent marker ends in MEASURE_FAIL, not green.
   - Unclear: whether a CLEAN tree with a deleted marker must also fail this gate.
   - Recommendation: lazy (marker needed only to classify a non-allowlisted DRIFT or SNAPSHOT_MISSING). A deleted marker on a clean tree is still caught by the currency gate (`--replay-set`) that `compose` and the lane boot run. If the founder wants eager, pass an explicit `markerFile` or a `carried` override in those three arms in the same change; say which in the plan.
2. **BASELINE.md in a marker-only commit: write a section, or leave it untouched?** RESOLVED (plan 279-02): the section is written. The marker-only commit stages five paths, including BASELINE.md; `rewriteBaselineMd` gains `captureRows: false`, so the `## Provenance` capture rows stay byte-identical and the file keeps exactly one full-sha row; the heading begins `### Regenerated ` and never says re-dump.
   - Known: no gate requires a change (sha unchanged). A new section must begin `### Regenerated ` (structural), which sits awkwardly beside "never say re-dump".
   - Recommendation: write it, headed `### Regenerated <date> — carried-migrations marker advanced, dump byte-equal (Supabase Migrate run <id>)`, body naming the newly carried basenames and the unchanged sha in prefix form, no capture-row rewrite. If the planner judges the heading prefix a violation of the CONTEXT wording, take the four-path variant (no BASELINE.md) and say so; both are valid under the CONTEXT's "as the gates need".
3. **Declared assertion count for the drift gate.** RESOLVED (plan 279-01): `export const EXPECTED_ASSERTIONS` is added to the drift gate with the sibling failure text, 41 → 46 (Task 1) → 61 (Task 2). CONTEXT assumes one exists; none does (Q1). Recommendation: add `EXPECTED_ASSERTIONS` there (41 plus the new arms) so the "grows" requirement is enforceable. Each plan must state its final number.
4. **TEST restore refuses `baseline-stale` after every DML-only merge** (Q6). RESOLVED (plan 279-02): recorded as a known limit in the plan 02 SUMMARY; pre-existing, manual-dispatch only, not closed by a marker-only commit, out of scope per CONTEXT `### OPSA-03: DML-only merge`. Pre-existing, manual-dispatch only, LOW in this repo's triage; not booked in `TODOS.md` per the TODOS rule unless the founder asks. Record in the plan SUMMARY as the answer to CONTEXT's "also check the restore path".

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| node | all scripts and self-tests | yes | v25.8.1 locally (CI `sql-gate-lint` uses 22) | none needed; use only built-ins |
| git | `baseline-redump.mjs` self-test (bare repos), read-only history proof | yes | 2.39.5 | none |
| vitest and `node_modules` | the five vitest files | NOT in this worktree (`node_modules` absent); present in the main checkout | n/a | run `npm ci` in the executing worktree, or run vitest where dependencies exist; the script self-tests need no dependencies |
| gitleaks binary | `--self-test --with-gitleaks` only (9 extra assertions in `redump-dump`) | not probed | n/a | plain `--self-test` needs none |

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | plain Node self-tests with declared counts (`--self-test`) plus vitest wiring tests |
| Config file | `vitest.config.ts` (repo root); self-tests need none |
| Quick run command | `node scripts/baseline-content-drift-check.mjs --self-test && node scripts/baseline-content-drift-check.mjs && node scripts/baseline-redump.mjs --self-test && node scripts/check-baseline-currency.mjs --self-test` |
| Full suite command | the quick run, plus `npx vitest run src/__tests__/baseline-content-drift-allowlist.test.ts src/__tests__/baseline-redump-wiring.test.ts src/__tests__/lint-migration-role-switch.test.ts src/__tests__/contracts/ci-docs-path-filter.contract.test.ts src/__tests__/local-stack-lane-wiring.test.ts src/__tests__/baseline-wiring-claim.test.ts` and `node scripts/check-baseline-staleness.mjs` |

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| LEFT-03 | uncarried DRIFT and SNAPSHOT_MISSING classify awaiting and exit 0; carried DRIFT, allowlisted function, SNAPSHOT_ONLY, headerless function stay red; absent or mismatched marker is MEASURE_FAIL | self-test | `node scripts/baseline-content-drift-check.mjs --self-test` | arms to add (Wave 0) |
| LEFT-03 | real corpus still `findings 0` and prints `awaiting-redump 0` | corpus run | `node scripts/baseline-content-drift-check.mjs` | exists |
| LEFT-03 | shared marker reader refactor is behaviour-neutral | self-test | `node scripts/check-baseline-currency.mjs --self-test` (49/49 or the new declared number) | exists |
| LEFT-03 | `judgeDriftLine` passes `findings 0` with the awaiting line, MEASURE_FAILs when the awaiting line is absent, refuses `findings N>0`; compose passes on a tree with an uncarried function | self-test | `node scripts/baseline-redump.mjs --self-test` | arms to add (Wave 0) |
| LEFT-03 | allowlist test, `FINDING_KINDS`, `COMPARED_FLOOR` unchanged | vitest | `npx vitest run src/__tests__/baseline-content-drift-allowlist.test.ts` | exists |
| OPSA-03 | unchanged `baseline.sql` plus moved marker ends green with the marker-only verdict, stages exactly the marker-only set, never `baseline.sql`, passes skip-token and version mirror | self-test | `node scripts/baseline-redump.mjs --self-test` | arm to add (Wave 0) |
| OPSA-04 | push seam that really pushes then returns status 1 is reported pushed on attempt 1 | self-test | `node scripts/baseline-redump.mjs --self-test` | arm to add (Wave 0) |
| all | no second quoted push literal, one PUSH_ARGV spread, self-test OK line | vitest | `npx vitest run src/__tests__/baseline-redump-wiring.test.ts` | exists |

### Sampling Rate
- **Per task commit:** the matching script's `--self-test` (about 1 s for the drift gate, about 11 s for the re-dump script).
- **Per wave merge:** the full suite command above.
- **Phase gate:** the full suite green before `/gsd-verify-work`; CI's `sql-gate-lint`, `redump-push` self-test step and the vitest shards are the same commands.

### Wave 0 Gaps
- [ ] New drift-gate arms and `EXPECTED_ASSERTIONS` constant in `scripts/baseline-content-drift-check.mjs`.
- [ ] Exported shared marker function in `scripts/check-baseline-currency.mjs` (and, if an export arm is added, its `EXPECTED_ASSERTIONS`).
- [ ] New `baseline-redump.mjs` arms: `judgeDriftLine`/`driftOut` update, a `composeAndPush` marker-only arm, a `judgeStagedSet` marker-only arm, wording and skip-token arms for the marker-only text, the OPSA-04 arm; final `EXPECTED_ASSERTIONS` stated per plan (201 + 1 for OPSA-04 + the LEFT-03 and OPSA-03 arms).
- [ ] Install: `npm ci` in the executing worktree before any vitest run.

### PROOF-01 (V-2): neuter, see RED, restore from a byte backup
Procedure for every item (never `git checkout`, `git restore` or `git stash`): `cp <file> <scratch>/<name>.bak`; apply the edit; run the named command and paste the RED line; `cp <scratch>/<name>.bak <file>`; `cmp <file> <scratch>/<name>.bak` (must print nothing); re-run the command and paste the GREEN line.

| Gate | Pre-fix RED (write the arm first, run on unmodified code) | Post-fix neuter (one edit each) | Expected RED line |
|---|---|---|---|
| uncarried SNAPSHOT_MISSING and DRIFT go green | the new drift arms fail on current code (the gate has no awaiting verdict): `SELF-TEST FAIL: ...` and exit 1 | make the awaiting test always false | `SELF-TEST FAIL:` naming the uncarried arm |
| carried DRIFT stays red | n/a (already red today) | make the test ignore `carried` (treat every source as uncarried) | `SELF-TEST FAIL:` naming the carried-source arm |
| allowlisted function fails closed | n/a | move the classification above the `pinned` lookup | `SELF-TEST FAIL:` naming the allowlisted-uncarried arm |
| marker sha binding | new arm fails on current code | skip the reader's binding check | `SELF-TEST FAIL:` naming the sha-mismatch arm |
| `judgeDriftLine` awaiting line contract | new arm fails on current code | remove the new line-count check | `FAIL —` naming the arm in `baseline-redump.mjs --self-test` |
| OPSA-03 | arm fails on current code: `compose` throws `staged-missing` | in the marker-only branch call `judgeStagedSet` with the six-path default, or stage `baseline.sql` | `FAIL —` naming the marker-only arm |
| OPSA-04 | arm fails on current code (`pushed false`, attempts 2) | delete the new `fresh === head` block | `FAIL —` naming the landed-push arm, then `=== SELF-TEST FAILED` |
| count enforcement | n/a | lower or raise `EXPECTED_ASSERTIONS` by one | `=== SELF-TEST FAILED: N assertion(s) ran, but this self-test declares M` (re-dump script); the new drift-gate constant should fail the same way |

For a corpus-level RED on the real tree, use the scratch pattern measured in Q4: copy `supabase/schema/functions`, `baseline.sql` and the marker into a scratch directory and call `checkRepo({ snapshotFile, chainDir, markerFile })` from a short script (the CLI itself takes no path arguments). Record the three-way table: pre-fix red; post-fix green with the verdict when the source is uncarried; post-fix red when the source is carried.

## Security Domain

`security_enforcement` is not disabled in config as far as this research read; the surface is CI scripts only.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | n/a |
| V3 Session Management | no | n/a |
| V4 Access Control | yes (the bot's write token) | `takePushToken(process.env)` removes `GH_TOKEN` and `GITHUB_TOKEN` before any child is spawned; `compose` and the gates run no third-party code and no `npm ci`; the new code must not read the token, and `fetchMainTip` stays anonymous |
| V5 Input Validation | yes | marker basenames are checked against `MIGRATION_BASENAME_STRICT_RE` before being interpolated into a commit message or CHANGELOG; the drift gate prints names, counts and hashes only, never body text (public repo) |
| V6 Cryptography | yes (integrity only) | `node:crypto` sha256, no hand-rolled hash |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| A PR edits the marker to remove a basename and force an awaiting verdict | Tampering | The marker is bound to the dump by sha; a hand edit to the basename list does not change that binding, so this path is open in principle. It is bounded: the lane would then replay an already-carried migration and fail, and review of `supabase/schema/**` applies. State it in the gate header as a named limit rather than claiming it closed |
| A PR hand-edits a `-- source migration:` header | Tampering | `dump-sql-functions.ts --check` (separate gate) compares generated against committed text |
| Skip token in the new commit title, CHANGELOG entry or section | Denial of CI | `judgeSkipTokens` runs on all three before the commit; keep the new templates token-free, even in denials |
| Secrets or home paths in tracked text | Information disclosure | no PROD ids, home paths or credential-shaped literals in the new self-test fixtures or the CHANGELOG entry (gitleaks scans the push to `main`) |

## Project Constraints (from CLAUDE.md)

- Read before write; match existing conventions (declared assertion counts, `::error::` MEASURE_FAIL without `file=`, names/counts/hashes only in output).
- The checkout's Supabase link is production: this phase touches no database. Do not run `supabase db push` or similar.
- Never write a CI skip token anywhere in a commit message, PR body or CHANGELOG, not even to deny it (squash carries it onto `main`).
- Every ship writes a CHANGELOG entry and bumps `VERSION` and `package.json` (byte-equal 4-digit strings; never `npm version`) in one `chore(release)` commit; cross-check every commit against a bullet.
- Delete the two closed TODOS entries in the ship PR and name them in the CHANGELOG; do not book LOW/Info survivors in `TODOS.md`.
- The ship branch must change nothing under `.planning/`.
- `ci.yml` and `supabase-migrate.yml` are not edited by this phase; do not touch `CONTENT_DRIFT_ALLOWLIST`, `COMPARED_FLOOR` or `FUNCTIONS_FLOOR`.
- PROOF-01: neuter, see RED, restore from a byte backup (`cp`, then `cmp`); never `git checkout`/`restore`/`stash` on uncommitted work. Use `grep -a`.
- `verified_at_sha` plus `drift_subjects` in the VERIFICATION (never `covered_digest`/`covered_files`); `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json` never belong in `drift_subjects`.
- Plans cite code by symbol (`plan-anchor-verify` re-resolves `file:line` anchors and named symbols).
- The AGENTS.md note about Next.js is not relevant to this phase (no application code).

## Sources

### Primary (HIGH confidence): files read in this session
- `scripts/baseline-content-drift-check.mjs` (whole file), `scripts/sql-body-normalize.mjs` (`extractFunctionDefs`, `diffFunctionBodies`), `scripts/check-baseline-currency.mjs` (`judge`, `parseMarker`, `judgeReplaySet`, `replayMain`, `main`), `scripts/dump-sql-functions.ts` (`buildSnapshot`, `emitFiles`), `scripts/baseline-redump.mjs` (constants, composers, `gateDump`, `compose`, `composeAndPush`, `selfTest` including 4e/4f), `scripts/classify-changed-paths.mjs` (`parseBaselineDriftLog`), `scripts/restore-test-from-baseline.sh` (`refuse_stale_baseline`), `scripts/check-baseline-staleness.mjs` (header).
- `.github/workflows/ci.yml` (`sql-gate-lint`), `.github/workflows/supabase-migrate.yml` (`redump-dump` outputs, `redump-push` condition and steps).
- `src/__tests__/baseline-content-drift-allowlist.test.ts`, `src/__tests__/baseline-redump-wiring.test.ts` (push-literal rules, self-test spawn), `src/__tests__/lint-migration-role-switch.test.ts`, `src/__tests__/contracts/ci-docs-path-filter.contract.test.ts` (grep), `src/__tests__/local-stack-lane-wiring.test.ts` (comment).
- `supabase/schema/baseline-carried-migrations.txt`, `supabase/schema/BASELINE.md` (provenance sections), `supabase/schema/functions/*.sql` headers, `TODOS.md` entries `[259-REDUMP-DATA-ONLY-RED]` and `[258-PUSH-LANDED-MISREPORT]`.
### Measured (run this session)
- The drift gate corpus run and `--self-test`, the re-dump `--self-test` (201), the currency `--self-test` (49/49); a scratch probe over all 148 function files; a scratch simulation through `checkRepo`; a read-only `git show` probe of the six red merge shas (markers, headers, sha binding). Scratch files lived outside the repository.

### Secondary / Tertiary
None. No web source was used; no external package is involved.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new dependency; imports verified.
- Architecture: HIGH, the insertion points and the six-sha predicate proof were read and measured.
- Pitfalls: HIGH for the wiring-test and vitest-arm conflicts (read); MEDIUM for the exact count of new self-test assertions (a planner choice).

**Research date:** 2026-12-09
**Valid until:** until any of the three scripts or their wiring tests change (re-measure the symbols above at plan time; these files change often in this repo).
