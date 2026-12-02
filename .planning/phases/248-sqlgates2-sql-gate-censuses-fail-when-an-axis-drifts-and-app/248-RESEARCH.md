# Phase 248: SQLGATES2 - Research

**Researched:** 2026-12-01
**Domain:** SQL gate hygiene (pg-lane mutation twins, vitest source censuses) and the TEST-first migration workflow (`supabase-migrate.yml`)
**Confidence:** HIGH on SQLG-01, SQLG-02, SQLG-03 (each design was prototyped and run against the real mutation runner and the real vitest census files); MEDIUM on SQLG-04 (logic proven by a bash harness over real git, not yet by the repo's wiring tests or by Actions); MEDIUM on SQLG-05 (source-cited, the CLI reading is not yet taken).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Phase boundary (verbatim)**

Five gate defects are closed, each one proven able to fail (PROOF-01):

- **SQLG-01:** `src/lib/anon-strategies-projection.test.ts` derives every census axis from its source of truth. The route list comes from `PUBLIC_ROUTES` in `src/proxy.ts`. Every exported `src/lib/queries.ts` reader of `strategies` is classified. The factsheet v2 Lane B exemption is pinned by its select text, not by a hit count. TODOS `170.6.1.1-CENSUS-STALE-AXES`.
- **SQLG-02:** `supabase/tests/test_strategies_anon_grants.sql` gets a GRANT 5 arm. Every `HIDDEN_COLUMN_EXEMPTIONS` entry must exist and must be denied to anon, and the arm has a biting `RED-UNDER-M` twin. TODOS `170.6.1.1-GATE-HIDDEN-EXEMPTIONS-UNENFORCED`.
- **SQLG-03:** `supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql` gets four things:
  - `series_provenance`-half twins for arms 1 to 3;
  - a CHECK-definition arm that compares `pg_get_constraintdef` with the object-or-NULL predicate. The applied migration's verify block cannot be edited, so this lives in the gate;
  - read-boundary and write-denial arms for the two columns.

  `supabase/migrations/down/20261010130000-rollback.sql` takes a counted backup of `series_provenance` before the DROP. Items 1 to 4 of TODOS `[167.1.2.2.2-PROVENANCE-GATE-RESIDUALS]` are in scope. Item 5 belonged to plan 05 of Phase 167.1.2.2.2. Re-check it at HEAD, and close it only if it is already closed.
- **SQLG-04:** the `Push migrations to TEST` step in `apply-test` (`.github/workflows/supabase-migrate.yml`) tells a seeded or recorded-only ledger row apart from an applied migration. It does not loosen its refusal. Its documented remedy never sends a migration to PROD without crossing TEST. TODOS `164.8-APPLYTEST-CANNOT-TELL-SEEDED-FROM-APPLIED`.
- **SQLG-05:** the contradictory VAC-04 acknowledgement blocks (`:7-11` against `:141-146`, with unfilled `<measured in plan 06>` placeholders) and the inverted check-6 comment-strip note in applied migration `20260907130000_ledger_refresh_switch_to_system_flags.sql` are corrected forward. The applied file stays byte-identical. This comes after the CLI plan reading and after SQLG-04. TODOS `[164.7-MIGRATION-COMMENT-DRIFT]`.

Out of scope: any other gate, any edit to an applied migration, and any change to RLS or grants on PROD.

**SQLG-05 vehicle (Q1, ruled 2026-12-01 by the main session, "A'")**
- No new migration. Re-measured at HEAD: applied migration `20260911130000_ledger_fanout_grantees_and_dormancy.sql` (section "TWO CORRECTIONS TO 20260907130000, CARRIED HERE RATHER THAN MADE THERE", around lines 103-137) already carries both corrections. (1) The `:10-11` pragmas are right, and the "DELIBERATELY ABSENT / `<measured in plan 06>`" block is stale; the hashes were earned in run 34138679709. (2) The comment-strip residual's direction depends on the check kind, and check 6 is an absence check. The gap that remains is the missing forward pointer. — **Reversibility:** costly — a migration auto-applies to PROD with no human stop, so a redundant pointer migration could not be taken back.
- SQLG-05 closes with three pieces. (a) The CLI plan reading: whether a comment-only edit to an applied migration changes what `supabase db push --dry-run` plans. It is measured on the local stack (`scripts/local-stack/run.sh`), never on TEST or PROD, and recorded verbatim in the plan SUMMARY. Docker is stopped and cleaned up afterwards. (b) A vitest pin that `20260907130000` is byte-identical (sha256) and that `20260911130000` still carries both corrections. (c) A forward-corrections register that maps each corrected applied migration to the file that corrects it, so a reader of `20260907130000` finds the correction. The pin must go RED on a neutered copy (PROOF-01).
- SC-5's clause "the forward correction passes migration-reviewer and rls-policy-auditor in the one serial migration lane" is recorded as N/A in VERIFICATION, with this reason: no migration ships in this phase.

**SQLG-04 apply-test (Q2, founder ruling relayed by the main session: "Accept (a)+(b) (Recommended)")**
- (a) On a `push` event, the refusal on an empty applied set stays hard. Before refusing, the step classifies the migration versions the push changed (`supabase/migrations/*.sql`, `github.event.before..github.sha`) by their TEST ledger rows (`supabase_migrations.schema_migrations.statements`). A seeded provenance sentence, NULL or empty statements, or no row means recorded but never executed, and the step refuses as it does today. A row holding real SQL means the migration already crossed TEST, so the step tolerates it and prints each version with its classification by name. A version that cannot be classified (read failure, unparseable row) is a refusal, never a pass. — **Reversibility:** costly — this gate sits in front of the PROD apply.
- (b) apply-test publishes, as a job output, the set of versions proven on TEST: applied by this run, or present on TEST with real SQL. The PROD `apply` job refuses any version in its own dry-run plan that is not in that set, so a `workflow_dispatch` re-run can never send a migration to PROD that did not cross TEST. The error texts stop recommending a dispatch re-run as a way past the refusal. The refusal is not loosened. — **Reversibility:** costly — this gates every PROD migration apply.
- Measured on TEST 2026-12-01 (marker query: TEST): 279 ledger rows hold the SEEDED provenance sentence (versions up to 20260926120000) and 75 hold real SQL.
- The wiring tests that pin `supabase-migrate.yml` move with it. Both states, seeded and applied, are proven by fixture, and every new arm is neutered to RED and then restored from a byte backup.

**Shipping (Q3)**
- One PR carries SQLG-01 to SQLG-05. The mutation floors (`scripts/mutation-floors.mjs`) and the gate-family registries move in the same PR. Nothing under `.planning/` goes on the ship branch.

### Claude's Discretion

**Decided autonomously (these were Claude's calls in discuss; the planner may refine within the repo conventions)**
- [SQLG-01] Q: 'How is the route axis derived?' → Selected: 'Read PUBLIC_ROUTES from src/proxy.ts (export it or parse the source text) and resolve each route to its src/app directory, ignoring route groups. A route with no directory (for example /strategy today) or a directory with no strategies read must be named in a reasoned exclusion list, and an unresolvable, unlisted route fails by name.' — test-only code, local to one file
- [SQLG-01] Q: 'How is the reader axis covered?' → Selected: 'Every exported src/lib/queries.ts function that reads from("strategies") is classified as either an anonymous reader (pinned to STRATEGY_PUBLIC_COLUMNS) or an authenticated reader with a reason. An unclassified one fails by name.' — test-only
- [SQLG-01] Q: 'How is Lane B pinned?' → Selected: 'By its select text plus its auth precondition, not by a hit count.' — test-only
- [SQLG-02] Q: 'GRANT 5 shape' → Selected: 'Each HIDDEN_COLUMN_EXEMPTIONS entry must exist (non-dropped) and must be denied anon SELECT. A biting RED-UNDER-M edit twin adds an anon-readable column (for example name) to the array. The arm runs before GRANT 3 or neuters what fires first, per GRAMMAR rules 3a and 3b.' — gate-file edit only
- [SQLG-03] Q: 'Where does the CHECK-definition check live?' → Selected: 'A new gate arm comparing pg_get_constraintdef with the expected predicate. The applied migration verify block is never edited.' — gate-file edit only
- [SQLG-03] Q: 'Rollback backup' → Selected: 'down/20261010130000-rollback.sql copies the non-NULL series_provenance rows into a named backup table (and counts trades_fetched_at) before the DROP, and prints the count. It is a manual file, off the auto-apply path.' — file is not applied by the CLI
- [SQLG-03] Q: 'Item 5 (trigger states)' → Selected: 'Add the lane arm over computing and non-computing states if the baseline triggers are reachable on the lane that runs the file; otherwise record why.' — gate-file edit only

**Claude's Discretion (verbatim)**
- Arm names, error texts, and how the census helpers are split, within the repo conventions (RED-UNDER and RED-UNDER-M grammar, lint rules R1 to R7, the app-GUC linter).

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| SQLG-01 | The anon strategies-projection census derives every axis from its source of truth (the route list from `PUBLIC_ROUTES`), so adding a public route without the census fails CI by name. | Section "SQLG-01": `parsePublicRoutes` is already exported and tested; 24 entries resolve to 23 directory sets plus one no-directory route (`/strategy`); a derived census flags 3 NEW authenticated selects (all withAuth) that the hand list never scanned; 10 reader symbols (not 9) include an `export const ... = cache(` the old function regex cannot see; prototype run: 22 tests green, 6 neuters RED by name. |
| SQLG-02 | Every hidden-column exemption in the anon grants gate is asserted to be denied to anon. | Section "SQLG-02": arms `GRANT 5a` (entry exists) and `GRANT 5b` (entry denied to anon), two edit twins on the declaration line, the unique-needle trap, prototype: 9/9 arms bite under the real runner. |
| SQLG-03 | The trade-fetch provenance gate carries `RED-UNDER` twins, a CHECK-definition check, a rollback backup, and read and write denial arms. | Section "SQLG-03": arms `1b 2b 3b 4b 7 7b 8 8b 9 9b` all bite (17/17 under the real runner, on the real trigger chain); rollback backup prototype run on the lane; item 5 is NOT closed at HEAD. |
| SQLG-04 | `apply-test` tells a seeded ledger row apart from an applied migration without loosening its refusal, and its documented remedy never sends a migration to PROD without crossing TEST. | Section "SQLG-04": ledger shape and the exact seeded sentence, classification SQL, pushed-version computation, proven-set job output, PROD subset check, 13 fixture scenarios, and the wiring-test edits it forces. |
| SQLG-05 | The contradictory VAC-04 acknowledgement blocks and the inverted check-6 note in applied migration `20260907130000` are corrected forward, after the CLI plan reading and after SQLG-04. The applied file is never edited. | Section "SQLG-05": anchors quoted, sha256 pinned, register location outside the migrations path filter, local-stack procedure with the exact commands and expected readings. |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

Extracted directives the plan must obey (same authority as locked decisions):

- **Marker query before any write to a database.** The CLI link in the main checkout is PRODUCTION. This phase does not need any PROD or TEST write; TEST reads are not needed either (the ledger shape was measured in discuss). Use the local stack and the throwaway pg-lane only.
- **PROOF-01 neuter discipline:** neuter, see RED, restore from a byte backup (`cp` back, then `cmp`), see GREEN. Never `git checkout` / `git restore` / `git stash` on uncommitted work (memory rule).
- **SQL gate integrity:** read `FILES_FLOOR`, `ARMS_FLOOR`, `WAIVED_CEILING` by symbol from `scripts/mutation-floors.mjs`, never from a number restated in prose. `WAIVED_CEILING` is 0; do not add a waiver. Every census a new arm moves moves in the same PR.
- **`|| true` and its siblings are banned in the `apply-test` job** (`SOFTENING_TOKENS`, `src/__tests__/supabase-migrate-test-first.test.ts:273-283`), and `grep -a` is mandatory repo-wide. `2>/dev/null` is banned there too (capture stderr to `${RUNNER_TEMP}` and redact).
- **Never write the CI skip trailer tokens in a commit message or PR body**, not even to deny them. Count checks bound to the head SHA.
- **CHANGELOG entry for every ship**, written before the push in the same commit as the VERSION bump (4-digit, VERSION and package.json byte-equal; never `npm version`).
- **TODOS.md holds open work only:** the ship deletes the entries it closed (`[167.1.2.2.2-PROVENANCE-GATE-RESIDUALS]`, `170.6.1.1-CENSUS-STALE-AXES`, `170.6.1.1-GATE-HIDDEN-EXEMPTIONS-UNENFORCED`, `[164.8-APPLYTEST-CANNOT-TELL-SEEDED-FROM-APPLIED]`, `[164.7-MIGRATION-COMMENT-DRIFT]`) in the same PR and names them in the CHANGELOG entry. Outside `.planning/`, the first of these is cited by `analytics-service/routers/cron.py` and `analytics-service/tests/test_cron_router.py` (comment prose, "owned by the TODOS entry above"); those pointers must be repointed in the same PR. `CHANGELOG.md` cites all five and is history.
- **`.planning/` is tracked in a public repo:** no secrets, PROD ids, home paths or project refs in any tracked text, and never quote a search pattern as proof of absence.
- **Docker:** after any Docker Desktop use, stop the stack and clean up; put that in the executor brief (memory rule).
- **Subagents ignore CONTEXT WARNING hooks;** one executor per plan; agents that share a checkout use explicit `git add` paths.
- Banned packages (CLAUDE.md global): this phase installs no package.
- **`supabase-migrate.yml` rule:** "Never edit `supabase-migrate.yml` to get a deploy out." SQLG-04 is the founder-approved planned fix of a named gate defect (TODOS `[164.8-APPLYTEST-CANNOT-TELL-SEEDED-FROM-APPLIED]`), the same shape as the planned-isolation edit the file already records beside `Announce the schema apply as in flight`. Keep that distinction in the commit message and the CHANGELOG (no gate is removed or relaxed).

## Summary

Five independent gate repairs, all in files the repo already treats as gates. Everything below was **prototyped in a throwaway local clone of this worktree and executed**, not only designed: the real `scripts/mutation-runner/run.mjs` ran both SQL gates (anon grants 9/9 arms bite, provenance 17/17 bite on a lane carrying the REAL stamp-trigger migration chain), the four census vitest files went from 4 red pins to 4 passed files after exactly the edits listed in "Floors and registries", the SQLG-01 census prototype passed 22 tests and went RED by name on six neuters, and the SQLG-04 classification step ran green/red on 13 scenarios over a real temp git repo. The worktree itself was not modified.

Six findings change the plan and are not in CONTEXT.md:

1. **This phase's own merge push trips both ZERO-applied guards.** SQLG-03 edits `supabase/migrations/down/20261010130000-rollback.sql`; the push trigger's path filter is `'supabase/migrations/**'` (`.github/workflows/supabase-migrate.yml:157-160`), which matches `down/`. Such a push changes no migration VERSION, `apply-test` applies zero, and the `IS_PUSH ... applied_n -eq 0` refusal (`:1014`) fires; then, if TEST tolerated it, `apply` would fire its twin refusal (`:1648`). Neither guard has seen this case (the last 30 commits touching `down/` all also touched a top-level migration), so this is a reading, not an observation. It needs a ruling (Open Questions 1 and 2) and the design below proposes the answer.
2. **The route axis has 3 authenticated selects the hand list never scanned.** A census over all 23 resolved directory sets flags `src/app/api/keys/feeds/route.ts`, and two selects in `src/app/api/keys/sync/route.ts`; all sit behind `withAuth`. They need reasoned exemptions. `/api/keys`, `/api/trades` and `/api/verify-strategy` are anon-reachable at the proxy; the handlers authenticate themselves.
3. **`getMyAllocationDashboard` is a tenth strategies reader** that an `export function` regex cannot see (`export const getMyAllocationDashboard = cache(`). The classification must enumerate by `.from("strategies")` hit and enclosing top-level declaration, not by `export function`.
4. **A twin needle that quotes the file's own text is counted by `occurrences`.** The declaration `v_hidden_column_exemptions TEXT[] := ARRAY[]::TEXT[];` occurs 3 times once two twins quote it. Use a newline-anchored needle (unique, `occurrences: 1`).
5. **`apply-test`'s checkout is shallow.** `github.event.before` is not in the clone, so any range reader refuses every time. Add `fetch-depth: 0` (migration-policy.yml precedent) and, if the repo's own `pushRangeFiles` is reused, a pinned `actions/setup-node` (the job has no node today; precedent in `redump-dump`).
6. **Item 5 of `[167.1.2.2.2-PROVENANCE-GATE-RESIDUALS]` is NOT closed at HEAD.** The gate seeds one `'complete'` row (`supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql:160`), the only `computing` text in the file is a comment (`:35`), and `analytics-service/routers/cron.py` still says "The behavioural proof is a lane arm over those states, owned by the TODOS entry above". The real stamp trigger IS reachable on the pg-lane: applying the reaper gate's 29-entry setup chain (ending in `20260803120000_...`) makes arms 9 and 9b bite against the real trigger.

**Primary recommendation:** Land SQLG-01..03 as pure test/gate edits using the prototypes in "Code Examples" (they already pass the runner and the census); land SQLG-04 as one in-step classification (psql ledger read + the repo's `pushRangeFiles` seam) with a `proven_versions` plus `noop_verdict` job output and a PROD subset check between the dry-run and the real push; do SQLG-05 last (CLI reading, sha256 + anchor pin, register under `docs/`, never under `supabase/migrations/`). Move the floors and the four census pins in the same PR exactly as listed.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Route/reader census (SQLG-01) | Test tier (vitest, source text) | Live probe (`src/lib/anon-strategies-live-probe.test.ts`, behavioural backstop) | Reads TypeScript source; cannot see helper-composed selects, which the existing file header states as honest scope |
| Column-grant deny assertions (SQLG-02) | Database grant layer, asserted by a SQL gate | Mutation runner (proves the arm bites) | Row security never restricts columns; the grant layer is the only control |
| Read boundary / write denial of new columns (SQLG-03) | Database RLS policies (`analytics_read`, `analytics_update_deny`) asserted by SQL gate | pg-lane (policies from `20260405061912_rls_policies.sql`), local-stack lane (PROD baseline policies) | RLS is the barrier; `authenticated` holds table-level UPDATE on PROD, so the update policy alone denies |
| Rollback backup (SQLG-03) | Manual DB script off the auto-apply path | — | `down/*.sql` is never applied by the CLI |
| Seeded-vs-applied classification (SQLG-04) | CI workflow step (`apply-test`) reading TEST's ledger | Repo script seam (`pushRangeFiles`) for the pushed range | TEST's ledger is the only record of what executed on TEST |
| Proven-on-TEST subset gate (SQLG-04b) | CI workflow step (`apply`, PROD job) | Job output from `apply-test` | PROD has no TEST connectivity or credential; a job output is the only channel |
| Applied-migration byte pin and register (SQLG-05) | Test tier (vitest reads repo files) | `docs/` register | Applied file cannot be edited; the pin + register carry the correction |

## Standard Stack

No new dependency. Everything runs on what the repo already has.

### Core
| Tool | Version | Purpose | Why Standard |
|------|---------|---------|--------------|
| vitest | repo-pinned (`node_modules`) | census tests, wiring tests | existing runner for every file touched |
| `scripts/mutation-runner/run.mjs` | repo | proves each SQL arm bites (`RED (identity ok)`) | PROOF-01 mechanism for SQL gates |
| `scripts/pg-lane/run.sh` | repo | throwaway cluster for gates | local PG 16.13 here; CI lane is PG 16 (`ci.yml` comment: "`!= 16`") |
| `scripts/local-stack/run.sh` | repo, image pinned `17.6.1.113` | PG17 baseline lane, CLI plan reading | the only lane that carries the PROD baseline policies and real triggers |
| `scripts/classify-changed-paths.mjs` `pushRangeFiles` | repo | pushed-range file list with fail-safe | "a second CALLER of one diff, never a second implementation" (its own header) |
| supabase CLI | CI pins 2.98.2; local box has 2.84.2 | `db push --dry-run` reading | version-only pending logic, see SQLG-05 |

### Supporting
| Tool | Purpose | When to Use |
|------|---------|-------------|
| `scripts/check-route-contract.ts` `parsePublicRoutes` | read `PUBLIC_ROUTES` from `src/proxy.ts` text | SQLG-01 route axis (exported, tested by `src/__tests__/check-route-contract.test.ts`) |
| `psql` (client) | TEST ledger read in `apply-test` | already installed by the `Install psql client` step |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `parsePublicRoutes` | export `PUBLIC_ROUTES` from `src/proxy.ts` | Next docs: "The file must export a single function, either as a default export or named `proxy`" (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md:58`); an extra export is a build risk with no gain. Nothing imports it today (`src/proxy.test.ts:645` states it asserts behaviour instead). **Do not export.** |
| real stamp-trigger migration chain (arms 9/9b) | hand-copied stand-in fixture | The fixture proves the copy, not the object (GRAMMAR rule 4's own point). The real chain bit 17/17 at +1.1 s per arm. **Use the chain.** |
| reuse `pushRangeFiles` | ~15 lines of bash around `git diff` | Reuse needs `node` on the runner; bash needs the same `fetch-depth: 0`. The repo's rule favours reuse. |

**Installation:** none.

## Package Legitimacy Audit

No external package is installed or recommended by this phase. `gsd-tools query package-legitimacy check` was therefore not run. Packages removed (SLOP): none. Packages flagged (SUS): none.

## Architecture Patterns

### System Architecture Diagram

```
 SQLG-04 data flow (push to main touching supabase/migrations/**)

 git push ──► [apply-test job, shared-TEST mutex held]
               │ checkout (fetch-depth: 0)        ◄── NEW (was shallow)
               ├─ dry-run (tee test-dry-run.txt)  ─► planned set
               ├─ db push (tee test-push.txt)     ─► applied set ("Applying migration" lines only)
               │     planned != applied ─────────────► exit 1 (unchanged)
               ├─ NEW: psql read TEST ledger ─► version|class  (applied | seeded | recorded-only)
               │        unreadable / unparseable / 0 rows ─► MEASURE_FAIL exit 1
               │        proven = applied-this-run  UNION  {class = applied}
               ├─ applied_n == 0 on a push?
               │     ├─ pushRangeFiles(before, forced) unreadable ─► exit 1 (as today)
               │     ├─ a .sql under supabase/migrations/ whose name is not <14 digits>_x.sql ─► exit 1
               │     ├─ zero changed VERSIONS (down/ only) ─► tolerated-noop   [needs ruling, OQ2]
               │     ├─ any changed version class != applied ─► exit 1, versions named by class
               │     └─ all changed versions class = applied ─► tolerated-noop (named per version)
               ├─ GITHUB_OUTPUT: proven_versions, noop_verdict
               └─ migration list floor + reverted grep (unchanged)
                          │ needs.apply-test.outputs.*
                          ▼
 [apply job, PROD] link ─► dry-run (tee /tmp/prod-dry-run.txt)
               ├─ NEW: every planned version in PROVEN_ON_TEST? else exit 1 BEFORE the real push
               ├─ db push (tee /tmp/prod-push.txt)
               ├─ planned != applied ─► exit 1 (unchanged)
               └─ push && applied_n == 0 ─► refuse unless NOOP_VERDICT == tolerated-noop   [OQ1]
```

### Recommended Project Structure (files this phase touches)

```
src/lib/anon-strategies-projection.test.ts            # SQLG-01 (rewrite of the axis half)
supabase/tests/test_strategies_anon_grants.sql         # SQLG-02 (+2 arms, 2 twins)
supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql   # SQLG-03 (+10 arms, setup list)
supabase/migrations/down/20261010130000-rollback.sql   # SQLG-03 backup (manual file; triggers apply-test, see OQ2)
.github/workflows/supabase-migrate.yml                 # SQLG-04 (apply-test + apply)
scripts/pushed-migration-files.mjs                     # SQLG-04 thin caller of pushRangeFiles (new)
src/__tests__/supabase-migrate-test-first.test.ts      # SQLG-04 wiring tests move
src/__tests__/applied-migration-forward-corrections.test.ts   # SQLG-05 pin (new)
docs/migration-forward-corrections.md                  # SQLG-05 register (new; NOT under supabase/migrations/)
docs/runbooks/migration-failure.md                     # pointer + the new remedy text
scripts/mutation-floors.mjs, src/__tests__/{mutation-annotation-parser,mutation-runner-floors,gate-family-meta}.test.ts   # census moves
TODOS.md, CHANGELOG.md, VERSION, package.json, analytics-service/routers/cron.py + tests/test_cron_router.py (pointer comments)
```
`.github/workflows/ci.yml` needs NO edit (see "Floors and registries").

### Pattern 1: derive the axis, enumerate by source hit, fail by name
**What:** never keep a hand list that "is a subset of" a source of truth. Parse the source, enumerate every member, and require each member to be scanned or named in a reasoned list that is itself checked for staleness in both directions.
**When to use:** SQLG-01 (routes, readers) and the exemption lists (SQLG-01, SQLG-02).

### Pattern 2: a twin whose first failure is its own arm
**What:** the runner requires the FIRST `TEST FAILED (<arm>)` to name the annotated arm; shadowed arms carry `"neuter":[{"arm":"..."}]`.
**Example (measured):** arm `8b` (series_provenance write denial) is shadowed by arm `8` because both are defeated by one row policy, so its twin neuters `8`; arm `7b` avoids the neuter by adding a policy `TO anon` only, which leaves arm `7` (authenticated) green.

### Pattern 3: layered twin for a migration verified at apply time
**What:** a twin that mutates a column shape also removes the matching term of the migration's own verify block, else the apply aborts and the gate never runs (GRAMMAR "Shape 3"). Arm `1b` needs THREE edits (type, the CHECK's `jsonb_typeof` which has no `json` overload, the verify term).

### Anti-Patterns to Avoid
- **A wildcard/`api_key_id` exemption keyed by a hit count.** Deleting the real read and adding a wildcard elsewhere in the file keeps `hits: 1` green (the exact hole in `170.6.1.1-CENSUS-STALE-AXES`(c)). Key by select text plus an auth precondition literal that must appear above the select (neuter N4 below proves the new pin reds).
- **`UPDATE` in a setup path that has BEFORE UPDATE triggers.** The baseline carries `guard_wizard_draft_updates_trigger` on strategies and three BEFORE UPDATE triggers on `strategy_analytics` (`supabase/schema/baseline.sql:17346`, `:17390`, `:17398`, `:17406`). Seed with INSERTs (an INSERT fires none of the `strategy_analytics` ones).
- **`EXCEPTION WHEN OTHERS` in a denial probe.** It reads any exception, including a typo, as "denied". Narrow to `insufficient_privilege` (42501) so a wrong statement fails raw.
- **A probe inside the exception handler** is lint rule R1; the handler only assigns state, the assertion follows `RESET ROLE`.
- **Putting the register or any new file under `supabase/migrations/`.** The workflow's trigger is `paths: 'supabase/migrations/**'`; anything there starts a run that applies nothing.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Read `PUBLIC_ROUTES` | a regex over `src/proxy.ts` | `parsePublicRoutes` (`scripts/check-route-contract.ts:268`) | strips comments and strings first, bracket-balanced, tested; a naive regex re-opens the comment-bypass it closed |
| Pushed-range file list | `git diff` with ad-hoc validation | `pushRangeFiles` (`scripts/classify-changed-paths.mjs:245`) | already refuses a missing/zero/forced/non-ancestor `before`; used by `sql-gate-subset.mjs` |
| Gate first-failure attribution | grep of the gate output | the mutation runner | rules 3a/3b/3c exist because every text rule was re-spelled around |
| Floors / census | restating counts in prose | read by symbol, move the pins listed below | prose and constant diverged four times |
| Version scrape from CLI logs | `grep -o ... \|\| true` | the existing awk functions | `grep` exits 1 on no match, `set -e` aborts, and `\|\| true` is a banned token in this job |

**Key insight:** every defect in this phase is "a control that reads green when its input is absent or stale". The fix in each case is to make the absence itself a named failure, then prove it with a neuter.

## Evidence by requirement

### SQLG-01 — census axes

**Route resolution (measured, 2026-12-01).** `PUBLIC_ROUTES` at `src/proxy.ts:19` is quoted in full:
`["/login", "/signup", "/forgot-password", "/reset-password", "/api/health", "/strategy", "/factsheet", "/api/factsheet", "/api/og/factsheet", "/browse", "/api/keys", "/api/trades", "/api/verify-strategy", "/api/alert-digest", "/portfolio-pdf", "/scenario-share", "/factsheet-share", "/api/benchmark/btc", "/legal", "/for-quants", "/api/for-quants-lead", "/security", "/contact", "/home"]`.
The proxy also lets two more paths through without listing them: `path === "/" ||` (`src/proxy.ts:78`) and `const isAuthCallbackRoute = path === "/auth/callback";` (`:88`).

| Route | src/app directory (route groups dropped) | files | `from("strategies")` reads in own dir |
|---|---|---|---|
| /login /signup /forgot-password /reset-password | `src/app/(auth)/<seg>` | 1 each | 0 |
| /api/health | `src/app/api/health` | 1 | 0 |
| **/strategy** | **none** (no directory named `strategy` exists under `src/app`; `src/app/api/strategies` and `src/app/(dashboard)/strategies` are different URLs) | 0 | 0 |
| /factsheet | `src/app/factsheet` | 36 | 3 |
| /api/factsheet | `src/app/api/factsheet` | 2 | 2 |
| /api/og/factsheet | `src/app/api/og/factsheet` | 1 | 2 |
| /browse | `src/app/browse` | 6 | 0 (reads via `queries.ts`) |
| /api/keys | `src/app/api/keys` | 6 | 5 |
| /api/trades | `src/app/api/trades` | 1 | 1 |
| /api/verify-strategy, /api/alert-digest, /portfolio-pdf, /factsheet-share, /api/benchmark/btc, /api/for-quants-lead, /home | one dir each | 1-2 | 0 |
| /scenario-share | `src/app/scenario-share` | 2 | 1 |
| /legal /for-quants /security /contact | `src/app/(marketing)/<seg>` | 1-4 | 0 |

`/strategy` resolves to no directory: `next.config.ts` carries only the redirects `source: "/strategy/:id"` and `source: "/strategy/:id/v2"` (both to `/factsheet/:id`), and `proxy.ts` has `const isStrategyRoute = path === "/strategy" || path.startsWith("/strategy/");`. So it needs a reasoned exclusion ("redirect-only"). 17 of the 23 resolvable entries have zero `from("strategies")` in their own directory; they read through `src/lib` helpers (the reader axis covers `queries.ts`; other lib files stay the documented honest scope). The CONTEXT text asks that a no-read directory "must be named in a reasoned exclusion list"; naming 17 entries is cheap but adds little (Open Question 3).

**What a census over ALL derived directories flags today** (same scanner, `selectArgAfter`/`isWildcard`):

| file:line | select | verdict |
|---|---|---|
| `src/app/factsheet/[id]/v2/page.tsx:634` | `"id, user_id, name, codename, disclosure_tier, status, capital_ownership, source, api_key_id, strategy_analytics ( computed_at, computation_status, trades_fetched_at, series_provenance )"` | Lane B, authenticated: `if (!user)` branch calls `notFound()` before it (`:601-616`), `user.id` is session-only |
| `src/app/api/keys/feeds/route.ts:118` | `"id, name, status, api_key_id"` | authenticated: `export const GET = withAuth(`, service-role read scoped by `.eq("user_id", user.id)` |
| `src/app/api/keys/sync/route.ts:228` | `"id, user_id, api_key_id"` | authenticated: `export const POST = withAuth(`, session client ownership read |
| `src/app/api/keys/sync/route.ts:498` | `"api_key_id"` | authenticated: same handler, key of a strategy just proven owned |

The existing hand list (`ANON_ROUTE_DIRS`, 8 entries) never walked `api/keys`, `api/trades` or `api/verify-strategy`; the three new flags are the proof that "a subset of PUBLIC_ROUTES" goes stale silently. All three new entries are authenticated, so the right exemption is a reasoned one pinned by select text and by the literal `withAuth(` above it.

**Reader axis.** Eleven `.from("strategies")` hits in `src/lib/queries.ts` belong to ten top-level exported symbols (a measured enclosing-declaration scan; none inside a non-exported helper):

| Symbol | Hit line(s) | Select | Class |
|---|---|---|---|
| `getPercentiles` | 403, 407 | `percentileSelect(...)` | anon-published-narrow |
| `getStrategiesByCategory` | 705 | `` `${STRATEGY_PUBLIC_COLUMNS}, discovery_categories!inner(slug), strategy_analytics (...)` `` | anon, pinned to `STRATEGY_PUBLIC_COLUMNS` |
| `getMyStrategies` | 1216 | `` `*, strategy_analytics (*)` `` | authenticated, owner-scoped (RANK-02 / D-02 exemption beside it) |
| `hasAnyOwnStrategies` | 1272 | `"id"` | authenticated, owner-scoped |
| `getStrategylessActiveKeys` | 1458 | `"id, api_key_id, status"` | authenticated, owner-scoped |
| `getOwnRowPercentiles` | 1577 | `percentileSelect()` | anon-published-narrow (`withPublishedOnly`) |
| `getPopulatedCategorySlugs` | 1661 | `"discovery_categories!inner(slug)"` | anon-published-narrow |
| `getFactsheetDetail` | 1920 | `STRATEGY_PUBLIC_COLUMNS` + embeds | anon, pinned |
| `getOwnCapitalStrategies` | 2309 | explicit list, no `api_key_id` | authenticated, owner-scoped |
| **`getMyAllocationDashboard`** | 5757 | `"id, name, codename, disclosure_tier"` under `withPublishedOnly` | authenticated; **`export const ... = cache(`** at line 5166 |

CONTEXT lists nine; `getMyAllocationDashboard` is the tenth and is declared `export const getMyAllocationDashboard = cache(`, which the test file's own `functionBody` regex (`^export (?:async )?function NAME`) cannot find. `getStrategyDetail` no longer exists (TODOS stale; CONTEXT already says so). `percentileSelect` (line 368) composes `` `id, asset_class, ${embedPrefix}strategy_analytics (...)` `` and is a function call, so `isWildcard` reads it as non-wildcard; its own source carries no `api_key_id`.

**Cleanest way to read `PUBLIC_ROUTES`:** `import { parsePublicRoutes } from "../../scripts/check-route-contract";` (the same import `src/__tests__/check-route-contract.test.ts` makes; the script's `main()` is guarded so importing is side-effect free) and call it on `readFileSync("src/proxy.ts")`. It returns `[]` when the array is not found, so the test must assert `length >= 20` and `toContain("/factsheet")` (an empty parse must not read as a pass). No importer breaks: `PUBLIC_ROUTES` has no importer; `src/proxy.test.ts` imports `config, proxy` only.

**Prototype result** (clone, then removed from consideration): `npx vitest run src/lib/anon-strategies-projection.test.ts` -> 22 passed. Neuters, each RED by name: (N1) `"/zz-new"` appended to `PUBLIC_ROUTES` -> "PUBLIC_ROUTES entr(y/ies) with no src/app directory and no reasoned entry in ROUTE_EXCLUSIONS: /zz-new"; (N2) `select("*")` in `src/app/api/trades/upload/route.ts` (a directory the OLD census never walked) -> offender; (N3) Lane B select text altered -> offender + stale exemption; (N4) Lane B deleted and a wildcard put in its place in the same file (green under a hit count) -> RED; (R1) a new exported wildcard reader -> "UNCLASSIFIED reader(s) of strategies"; (R2) `getMyAllocationDashboard` select gains `api_key_id` -> "names api_key_id".

### SQLG-02 — GRANT 5

**Where the arm sits.** The twin edits the declaration `v_hidden_column_exemptions TEXT[] := ARRAY[]::TEXT[];` (`supabase/tests/test_strategies_anon_grants.sql:86`), which is not inside a failure branch, so GRAMMAR rule 3b (failure branches must survive byte-identical) is untouched, and the edit injects no `TEST FAILED (` literal (3a) and targets no fixture (rule 4). With `'name'` (an anon-readable column) in the array, GRANT 1, 2, 3 and 4 all still pass (GRANT 3's sweep only excludes the entry; `name` is readable anyway), so a GRANT 5 arm placed after GRANT 4 fires FIRST with **no neuter needed**. The prose "run before GRANT 3 or neuter" in CONTEXT is a safe superset; neither is required.

**Two arms, not one.** A missing entry makes `has_column_privilege('anon', rel, 'no_such_column', 'SELECT')` raise 42703 as a raw error, not a named failure, so existence is its own arm placed first: `GRANT 5a` (entry exists, non-dropped) then `GRANT 5b` (entry denied to anon; use the `attnum` overload, which never errors). `sectionOfIdentity("GRANT 5a")` is `GRANT 5` (`scripts/mutation-runner/run.mjs:965`: `id.replace(/(\d)[a-z]*(-[A-Za-z]+)?$/, "$1")`), so both share a section and the file goes from 7 to 8 sections, 9 annotated arms.

**Measured:** `node scripts/mutation-runner/run.mjs --file supabase/tests/test_strategies_anon_grants.sql` -> `arms: 9/9/0`, `biting: 9`, `file test_strategies_anon_grants.sql: sections 8 / judged 9 / annotated 9 / waived 0 / biting 9`, `GRANT 5a` and `GRANT 5b` both `RED (identity ok)`. `node scripts/lint-sql-gates.mjs` -> `0 finding(s)` (R1-R7 clean; the arm uses no handler, no arithmetic on table-read values, no fixture). `node scripts/lint-app-guc.mjs` -> `findings 0`.

**The unique-needle trap (measured).** With the natural needle the runner reported `MEASURE_FAIL: "v_hidden_column_exemptions TEXT[] := ARRAY[]::TEXT[];" occurs 3x ... annotation claims 1x`, because each twin's `find` JSON quotes the needle. Use a needle that crosses a newline: `"find":"ARRAY[]::TEXT[];\n  v_ungranted"` (a literal newline cannot occur inside the one-line twin JSON, so it matches the declaration only; `occurrences: 1`).

### SQLG-03 — provenance gate

**Lane facts (measured, PG 16.13 pg-lane):** the lane carries the three policies (`analytics_read,analytics_insert_deny,analytics_update_deny`, from `supabase/migrations/20260405061912_rls_policies.sql:36,43,44`), `authenticated` holds UPDATE and SELECT, `anon` holds SELECT, and the lane has NO trigger on `strategy_analytics` (stand-in table). The baseline (`supabase/schema/baseline.sql:20500`) grants `authenticated` `SELECT,INSERT,REFERENCES,DELETE,UPDATE` at table level, so on PROD the UPDATE policy is the only barrier: an `authenticated` UPDATE under `analytics_update_deny USING (false)` affects 0 rows and raises nothing. The write-denial arm therefore asserts `ROW_COUNT = 0` and an unchanged re-read, and accepts a 42501 as an equally valid denial.

**(a) series_provenance-half twins for arms 1 to 3.** Split each composite `IF ... OR ...` into a `t` raise and a new `b` raise, and add a twin per `b` arm. `sectionOfIdentity` allows `1b`/`2b`/`3b` (they collapse to `1`/`2`/`3`; the file header already documents that a digit must precede a suffix). The migration's verify block is layered, so each twin carries the matching verify-term edit:
- `1b`: THREE edits (`series_provenance jsonb NULL;` -> `json NULL;`; the CHECK's `jsonb_typeof(series_provenance) = 'object');` -> `json_typeof(...)` because `jsonb_typeof(json)` does not exist and the apply would abort at STEP 2; the verify term `OR (c.column_name = 'series_provenance' AND c.data_type <> 'jsonb'))` -> `AND FALSE))`).
- `2b`: `jsonb NULL;` -> `jsonb NOT NULL;` plus the existing `AND c.is_nullable <> 'YES';` -> `AND FALSE;` (shared needle, occurrences 1).
- `3b`: `jsonb NULL;` -> `jsonb NULL DEFAULT '{}'::jsonb;` plus `AND c.column_default IS NOT NULL;` -> `AND FALSE;`.

**(b) CHECK-definition arm `4b`.** Exact text measured on the lane, PG 16.13: `CHECK (((series_provenance IS NULL) OR (jsonb_typeof(series_provenance) = 'object'::text)))`. The migration source is `supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql:91`: `CHECK (series_provenance IS NULL OR jsonb_typeof(series_provenance) = 'object');`. PG 17 corroboration: the PG17 `pg_dump` rendering in `supabase/schema/baseline.sql:14940` is `CHECK ((("series_provenance" IS NULL) OR ("jsonb_typeof"("series_provenance") = 'object'::"text")))`; removing `pg_dump`'s `quote_all_identifiers` quoting gives the PG16 string byte for byte with the same parenthesisation. The live PG17 `pg_get_constraintdef` string has not been read (A2); the executor reads it on the local stack (command below). Twin: widen to `jsonb_typeof(series_provenance) IN ('object', 'number')`; arm 4 probes only an array and a string so it stays green and `4b` is the first failure, with no neuter and no reorder. (A `CHECK (true)` twin would also red arm 4, which is why the def arm sits AFTER arm 4 and uses a predicate widening that arm 4 cannot see.) Repo precedent for exact constraint-text arms: `supabase/tests/test_api_keys_sync_status_sign_in_failed.sql:34`.

**(c) Read-boundary and write-denial arms** (identity numbers continue after arm 6): `7-SETUP` (INSERT an unpublished strategy `status = 'draft'` and an analytics row holding BOTH values; INSERTs only, so no UPDATE trigger runs on either lane), `7-OWN` (positive control: the owner reads its own unpublished values, else the non-owner arms pass over a policy that hides everything from everyone), `7` (authenticated non-owner reads 0), `7b` (anon reads 0), `8` (authenticated owner UPDATE of `trades_fetched_at` affects 0 rows and leaves the value), `8b` (same for `series_provenance`). Twins are `sql` steps adding a permissive policy (`FOR SELECT TO authenticated USING (true)`, `... TO anon ...`, `FOR UPDATE TO authenticated USING (true)`); `8b` carries `"neuter":[{"arm":"8"}]` because one policy defeats both writes. Handlers record `SQLSTATE` only and are narrowed to `EXCEPTION WHEN insufficient_privilege`, so a typo fails raw instead of reading as "denied" (R1: no probe inside the handler).

**(d) Item 5, trigger states.** NOT closed at HEAD (evidence in Summary finding 6). The two real BEFORE UPDATE triggers named in the header (`strategy_analytics_drop_stale_error_provenance_trigger`, `strategy_analytics_stamp_computing_started_trigger`) are in `supabase/schema/baseline.sql:17390` and `:17406`, so `sql-tests` on the local-stack lane (the baseline) exercises the real ones. On the pg-lane they are reachable only by applying the migration: the stamp trigger is defined solely by `supabase/migrations/20260803120000_strategy_analytics_stamp_trigger_null_stamp_clock_start.sql` and the reaper gate (`supabase/tests/test_strategy_analytics_stuck_computing_reaper.sql`) applies it with a 25-entry setup list (its STEP 4 needs pg_cron and the compute_jobs chain; applying it alone fails `0A000: D-11: pg_cron extension is NOT installed`). **Measured:** this gate's setup list rebuilt as fixtures 01, 07, 02, 03, 10 + `20260405061912_rls_policies.sql` + the reaper chain (29 entries) + the provenance migration LAST makes arm `9` (no other column moves in a `computing` row) and `9b` (computing_started_at moves only as the trigger documents: repair-stamped when NULL, kept when present, cleared on a non-computing row) pass on the pg-lane against the REAL trigger and bite 2/2. Per-arm lane time rises from 1.9 s to 3.0 s. A hand-copied stand-in fixture also works (17/17) but proves only the copy; prefer the chain, record the cost. The provenance trigger (`...drop_stale_error_provenance`) reacts only to a `computation_error` change, which a `trades_fetched_at`-only UPDATE never makes, so item 5's text (the stamp trigger) is what arms 9/9b pin.

Arm `9` twin: a second BEFORE UPDATE trigger that rewrites `computation_status` only when `OLD.computation_status = 'computing'` (arm 5 seeds a `complete` row and stays green). Arm `9b` twin: `DROP TRIGGER strategy_analytics_stamp_computing_started_trigger ON public.strategy_analytics`.

**(e) Rollback backup.** `supabase/migrations/down/20261010130000-rollback.sql` is not applied by the CLI. It is excluded from VAC-04 (`scripts/prod-body-drift-check.sh:626`: "`:(glob)` keeps `*` from crossing `/`. A plain pathspec `*` also matched supabase/migrations/down/*-rollback.sql"), and from the Phase 29 frozen-spine guard. No test pins its bytes (searched `src/__tests__`, `scripts`, `.github`); `scripts/lint-app-guc.mjs` scans it as raw text (0 findings with the prototype) and `scripts/lint-migration-data-dependence.mjs` did not flag the prototype's count-checking DO block (`83 refusal(s), 83 allowlisted, 0 NEW`; it scans the 354 top-level migrations). Block placement: AFTER the existing column-presence precondition, BEFORE the first DROP. Security: the backup table lands in `public`, which PostgREST exposes, so the same transaction must `ENABLE ROW LEVEL SECURITY` and `REVOKE ALL ... FROM PUBLIC, anon, authenticated` (measured: `anon can read backup=f`). Plain `CREATE TABLE` (never `IF NOT EXISTS`) so a backup left by an earlier rollback fails loud. Prototype run on the lane with 3 seeded rows: `backed up 2 series_provenance value(s) and 1 trades_fetched_at value(s) ...`, backup rows 2, columns dropped.

### SQLG-04 — apply-test classification and PROD subset check

**What the step does today** (`.github/workflows/supabase-migrate.yml`, read in full): `Push migrations to TEST` begins at `:980`; `supabase db push --include-all --db-url "${dsn}" 2>&1 | tee "${RUNNER_TEMP}/test-push.txt"`; `versions_of()` scrapes every 14-digit run of the dry-run log (`planned`), `applied_versions_of()` only `Applying migration` lines (`applied`, because the prompt echo restates the plan); `planned != applied` -> `exit 1`; then `if [ "${IS_PUSH}" = "true" ] && [ "${applied_n}" -eq 0 ]; then ... exit 1` whose message ends "re-run via 'gh workflow run supabase-migrate.yml --ref main', where an empty set is tolerated." (`:1014`). The PROD `apply` job (`:1528`) has `needs: [plan, apply-test]` and `if: needs.plan.outputs.configured == 'true' && needs.apply-test.result == 'success'` (`:1535-1536`), runs `supabase db push --include-all --dry-run 2>&1 | tee /tmp/prod-dry-run.txt` (`:1625`) immediately followed by the real push (`:1626`), and carries the same ZERO refusal with the same dispatch advice (`:1648`).

**Ledger shape.** The seeded row is written by `scripts/restore-test-from-baseline.sh:1330`: `provenance="SEEDED ${seed_date} by scripts/restore-test-from-baseline.sh from ${BASELINE_FILE} sha256 ${BASELINE_SHA}: schema restored from the PROD dump; this file's SQL was NOT executed on TEST"`, inserted as `ARRAY['<provenance>']` into `supabase_migrations.schema_migrations (version text NOT NULL PRIMARY KEY, statements text[], name text)` (`:1861`, `:1869`). The restore script itself counts seeded rows with `statements[1] LIKE '%was NOT executed on TEST'` (`:3106`). The local-stack lane writes different non-executed sentences (`carried by the committed dump ... NOT executed on the local-stack lane`, `scripts/local-stack/run.sh:656`), which is why the seeded test should be a family match, not one literal.

**Classification SQL** (read-only, prints `version|class` and never the statements; run through the existing `timeout` + `psql ... -X -q -A -t -v ON_ERROR_STOP=1` idiom, stderr to `${RUNNER_TEMP}` and redacted with `scripts/redact-psql-stderr.sed`, never `2>/dev/null`):

```sql
SELECT version,
  CASE
    WHEN statements IS NULL OR cardinality(statements) = 0 THEN 'recorded-only'
    WHEN statements[1] LIKE 'SEEDED %' OR statements[1] ~* 'NOT executed on' THEN 'seeded'
    WHEN btrim(array_to_string(statements, '')) = '' THEN 'recorded-only'
    ELSE 'applied'
  END
FROM supabase_migrations.schema_migrations ORDER BY version;
```
Fail closed: every non-empty line must match `^[0-9]{14}\|(applied|seeded|recorded-only)$` (awk count of misfits must be 0) and the row count must be above 0 (an empty ledger is a MEASURE_FAIL, the same positive-floor idiom as `list_rows`); a psql failure is `MEASURE_FAIL`, never "all applied". `TEST` carries 354 rows today (279 seeded + 75 real, CONTEXT 2026-12-01), so the 0-row floor can never fire on a healthy ledger.

**Pushed versions.** Use the repo's seam: a thin `scripts/pushed-migration-files.mjs` that calls `pushRangeFiles({ before: PUSH_BEFORE_SHA, forced: PUSH_FORCED })` and prints files under `supabase/migrations/` that EXIST at HEAD (a deleted file is dropped: nothing can apply it, and the CLI itself errors on a remote version with no local file). `pushRangeFiles` is two-dot, `--no-renames` (a rename is D + A, the A side is a new version `db push` applies, so applied_n > 0 and the ZERO branch is never reached), and refuses with a reason when `before` is absent, all zeros, forced, not a commit in the clone, or not an ancestor of HEAD. **Prerequisite (measured by reading, not run in Actions):** `apply-test`'s checkout is `uses: actions/checkout@... with: persist-credentials: false` (`:380-383`), i.e. depth 1, so `before` is never in the clone and `pushRangeFiles` would refuse every time; add `fetch-depth: 0` as `.github/workflows/migration-policy.yml` does (`:107`). `classify-changed-paths.mjs` imports only `node:` builtins, but `apply-test` has no node step: add the SHA-pinned `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1  # v7.1.0` with `node-version: 22` exactly as `redump-dump` does (`:1330-1332`). `critical-regressions.test.ts` requires `persist-credentials: false` on every checkout; `fetch-depth` is not pinned anywhere in the wiring tests.

Changed-file classification: `^supabase/migrations/[0-9]{14}_[^/]+\.sql$` -> a version; `^supabase/migrations/down/` -> ignored (never applied); any other top-level `.sql` (a name the CLI could still read as a version) -> `unclassifiable`, refused; non-`.sql` files -> ignored. The A/M (new vs edited) distinction does not change a verdict (the ledger class does) and is only worth printing.

**Verdicts (13 scenarios run over a real temp git repo with stubbed `psql`/`timeout`, exit code and `GITHUB_OUTPUT` checked):**

| Scenario (push, applied_n = 0 unless noted) | Result |
|---|---|
| edited version, TEST row `seeded` | exit 1, "pushed 20260907130000: TEST ledger row is 'seeded'" named |
| edited version, row `applied` | exit 0, `noop_verdict=tolerated-noop`, version named `applied` |
| two versions, one seeded one applied | exit 1, the seeded one named (any non-applied refuses) |
| new version with no ledger row | exit 1, `no-row` |
| row NULL/empty statements (`recorded-only`) | exit 1 |
| only `down/...-rollback.sql` changed | exit 0, `tolerated-noop`, files named (needs ruling OQ2) |
| `notaversion.sql` top-level | exit 1 (unclassifiable) |
| ledger has an unparseable row | exit 1 MEASURE_FAIL |
| ledger returns 0 rows | exit 1 MEASURE_FAIL |
| psql exits non-zero | exit 1 MEASURE_FAIL, stderr redacted |
| forced push | exit 1, "a forced push" |
| `workflow_dispatch`, applied_n = 0 | exit 0, `noop_verdict=dispatch-noop`, `proven_versions` still published |
| push, applied_n = 1 | exit 0, `proven_versions` = applied union ledger-applied |

**The proven-on-TEST output and the PROD check.**
- `apply-test` gets a step `id` (for example `push-test`) and job-level `outputs:` `proven_versions: ${{ steps.push-test.outputs.proven_versions }}` and `noop_verdict: ${{ steps.push-test.outputs.noop_verdict }}`. `proven` = this run's `applied` set UNION every ledger row of class `applied` (not only the pushed versions: a PROD-pending version that crossed TEST in an earlier merge must stay provable, or a deploy wedges). Written as `proven_versions=<space-separated 14-digit versions>` (digits only, one line, ~5 KB at 354 rows) and `noop_verdict=applied|tolerated-noop|dispatch-noop`.
- The `apply` PROD step receives them through `env:` (`PROVEN_ON_TEST: ${{ needs.apply-test.outputs.proven_versions }}`, never inline expansion in `run:`, per the file's own convention) and, BETWEEN the dry-run and the real push, runs: scrape the dry-run log with an awk function (keep it a NEW name such as `plan_versions_of`, see pitfall 6), and `exit 1` naming every planned version not in the proof set. An empty plan passes; a non-empty plan with an empty proof set refuses (fail closed). Measured on 4 fixtures: all proven -> 0; one unproven -> 1 with the version named; empty plan -> 0; plan with empty proof -> 1.
- `workflow_dispatch`: `apply-test` still runs on a `main` dispatch (`if: github.event_name != 'workflow_dispatch' || github.ref == 'refs/heads/main'`, `:376`) and publishes the proof set, so a dispatch re-run cannot send a version to PROD that TEST holds only as `seeded`/`recorded-only`. That is exactly the 2026-09-12 incident path (TODOS closing gate): dispatch run applied two migrations to PROD while its own apply-test reported zero.
- Error text: drop "re-run via 'gh workflow run ...'" from `:1014` and `:1648`; keep the `dispatch-ref-guard` message (`:252`) and the verdict job's cause (1) (`:1192`), which tell a wrong-ref dispatcher the correct command and are not a way past a refusal. Name the real remedy instead: ship the change as a NEW migration version (a new version applies to TEST on its push), never edit the workflow, and for a seeded-era (<= 20260926120000) version a comment edit has no sanctioned path. Add the same sentence to `docs/runbooks/migration-failure.md`.

**PROD's own ZERO guard (Open Question 1).** If TEST tolerates an already-applied edit (or a down-only edit), `apply` runs, applies zero on a push, and its own `IS_PUSH ... applied_n -eq 0` refusal (`:1648`) fires, reddening main. The design above publishes `noop_verdict`; the PROD guard then reads `NOOP_VERDICT` and tolerates zero applied only when it equals `tolerated-noop`. This goes beyond locked (b); it is the minimum that keeps (a) from being a TEST-only change that PROD immediately reverses.

**Wiring tests that move** (`src/__tests__/supabase-migrate-test-first.test.ts`, 2982 lines; read in the regions below):
- `EXECUTED (TEST)` (the `it` title is at `:1898`): runs the WHOLE `Push migrations to TEST` script with only a `supabase` stub. The new tail calls `psql`, `timeout`, `node` and `git` and writes `${GITHUB_OUTPUT}`. Add stubs `psql` (prints a ledger fixture), `timeout` (`TIMEOUT_STUB` already exists at `:490`), env `GITHUB_OUTPUT` (a file in the throwaway dir), `PUSH_BEFORE_SHA`, `PUSH_FORCED`, `GITHUB_WORKSPACE` (already set to the repo root by `runScript`, so `"${GITHUB_WORKSPACE}/scripts/pushed-migration-files.mjs"` resolves), and a throwaway git repo in the scenario cwd (a script prelude that inits a repo and exports `PUSH_BEFORE_SHA`). Without them every scenario that expects exit 0 fails on a real `psql` connecting to `pooler.example.invalid`.
- Its calibration `defanged` regex (`/if \[ "\$\{IS_PUSH\}" = "true" \] && \[ "\$\{applied_n\}" -eq 0 \]; then\n[\s\S]*?\nfi\n/`, `:1977-1980`) stops at the FIRST `\nfi\n`; the new block nests `fi`s, so the regex must be re-anchored or the calibration will mutate the wrong span.
- `nothingOnPush` asserts exit 1 with output containing `ZERO migrations` and `schema_migrations`; keep both substrings in the new refusal text or move the assertion. `nothingOnDispatch` expects exit 0 and the word `tolerated`.
- `EXECUTED (PROD)` (title at `:2475`): add `PROVEN_ON_TEST` and `NOOP_VERDICT` env (the script runs under `set -u`); add arms: seeded planned version refused BEFORE the push (assert the stub's push was never reached), applied version passes, empty plan passes, `workflow_dispatch` with an unproven version refuses.
- `extractScrapeFragment` (`:2644`) slices from the line whose trim equals `versions_of() {` to the first line starting `applied="$(`. Do NOT relocate `versions_of`/`planned=` above the push (the slice would then contain `supabase db push`); give the new subset check its own function name.
- The softening scan (`SOFTENING_TOKENS`, `:273-283`, over `apply-test` minus the acquire/release copies) rejects `|| true`, `|| :`, `exit 0`, `2>/dev/null`, `set +e`, `::warning`; the prototype uses only `|| rc=$?` style captures.
- `critical-regressions.test.ts` pins `needs`/`if`/`environment` of both jobs; none of them moves.
- New arms for: classification both states (seeded refuses, applied tolerates), each MEASURE_FAIL path, the proven-set output text, the PROD subset check, the removed dispatch advice (assert the string `gh workflow run supabase-migrate.yml --ref main` is gone from the two ZERO messages and still present in `dispatch-ref-guard`), and a text pin that the subset check sits between the PROD dry-run line and the PROD push line (the existing `liveCommandIndex` helpers do this).

**Live exercise risk.** `.github/workflows/supabase-migrate.yml` edits do not trigger the workflow, so the new code first runs on this phase's own merge push (because of the `down/` edit): the tolerated-noop path. A bug there reds main's head SHA; recovery is a fix-forward, nothing is applied to either database on that run.

### SQLG-05 — forward correction, pin, register, CLI reading

**Both corrections are present in `20260911130000`** (`supabase/migrations/20260911130000_ledger_fanout_grantees_and_dormancy.sql`, quoted verbatim):
- `:104` `-- TWO CORRECTIONS TO 20260907130000, CARRIED HERE RATHER THAN MADE THERE`
- `:113` `--   1. ITS VAC-04 BLOCK CONTRADICTS ITS OWN MASTHEAD. The block at`
- `:125` `--   2. ITS COMMENT-STRIP RESIDUAL NAMES ONE DIRECTION WHERE THERE ARE TWO.`
- `:132` `--      presence, its check 6 is absence — so the flat claim is wrong for exactly`

**The applied file, unchanged, still carries the defects** (`supabase/migrations/20260907130000_ledger_refresh_switch_to_system_flags.sql`): `:10` `-- prod-body-ack: 88e6af8472e4e48175a62b1ee189f7411407b14827d948c81aa015f511ae6e36`, `:11` `-- prod-body-ack: 7c3d33e96f1cbe5a864750ff083670e23ab4c586b8529d48da005006b4d81ac4`; `:133-140` six `<measured in plan 06>` placeholders; `:144` `-- is DELIBERATELY ABSENT from this file today. A placeholder hash matches`; `:880-885` "RESIDUAL, RECORDED not closed, and it is the FALSE-PASS direction". Its sha256 at HEAD: `110c9203cd0af357fa3d9ac1879819294f3ad1f23253e96fd2c8027c13bb98f3` (last touched by commit `14b3b6c34`; the forward vehicle `ce7ac08a5`).

**Pin shape** (new `src/__tests__/applied-migration-forward-corrections.test.ts`): `createHash("sha256")` over the file BYTES of `20260907130000` compared to the constant; for `20260911130000`, whitespace- and `--`-normalised text (the repo idiom of `c0331Comment` in `supabase-migrate-test-first.test.ts`) must contain each anchor above; the register file is parsed, and each row's corrector file must exist and contain that row's anchor, so the register cannot rot. PROOF-01 without touching an applied file on disk: run the same predicate over in-memory mutated text (one flipped byte; one deleted anchor), the repo's `calibrate(label, mutate, predicate)` idiom, and neuter the test's own sha constant from a byte backup (`cp` back, `cmp`). `git diff --exit-code -- supabase/migrations/20260907130000_*.sql` must stay empty.

**Register location:** `docs/migration-forward-corrections.md` (a table: applied migration, defect, corrected in, where, pin), plus one pointer sentence in the "Never edit a merged migration" section of `docs/runbooks/migration-failure.md` (`:68`). It must NOT live under `supabase/migrations/`: that directory is the push trigger's path filter, and an edit there starts `apply-test` for a non-migration change. `docs/sql-gate-lineage.md` is a header-stated HISTORY file ("This file is HISTORY, not instructions"), not the register's home. No existing test pins applied-migration bytes (searched: only `baseline-wiring-claim`, `check-baseline-*`, `sql-body-normalize` hash other things), so a new pin is the precedent.

**CLI plan reading — expected behaviour is source-cited, the measurement is still to be taken.** Upstream v2.98.2 (`pkg/migration/apply.go`, `FindPendingMigrations`): each local filename is reduced to its version by `migrateFilePattern.FindStringSubmatch(filename)[1]` and only that version is compared to the remote version with `==` and `<`; file contents are never read. `pkg/migration/list.go`: "We query the version string only for backwards compatibility" (the remote side lists `version` only). So a comment-only edit should not change `db push --dry-run`. [CITED: raw.githubusercontent.com/supabase/cli/v2.98.2/pkg/migration/apply.go and list.go, fetched 2026-12-01]. The local-stack ledger carries a row for EVERY repo migration, carried (`supabase/schema/baseline-carried-migrations.txt`, which lists both `20260907130000_...` at line 283 and `20260911130000_...` at line 286) or replayed (`scripts/local-stack/run.sh:628-690`), so the reading has a complete ledger to compare against.

**Procedure for the executor** (Docker is the executor's, not the researcher's; the Docker daemon state was not measured here). Target safety: the main checkout's CLI link is PRODUCTION, so never rely on the linked default; use a scratch `--workdir` with no link, and refuse unless the lane handoff is loopback.

```bash
# 0. use the pinned CLI version the workflow uses (the box has 2.84.2; CI pins 2.98.2)
supabase --version                       # record it; if it is not 2.98.2, run `npx supabase@2.98.2 ...` instead and record that
# 1. boot the lane (image pinned 17.6.1.113 in scripts/local-stack/run.sh)
scripts/local-stack/run.sh up
scripts/local-stack/run.sh --assert-local-handoff        # must exit 0: API_URL and DB_URL loopback
DB_URL="$(sed -n 's/^DB_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' scripts/local-stack/.stack-env | head -1)"
case "${DB_URL}" in postgres://*@127.0.0.1:*|postgresql://*@127.0.0.1:*|*@localhost:*) ;; *) echo REFUSE; exit 1;; esac
# 2. scratch workdir: copies of the migrations, never the applied file in the repo
W="$(mktemp -d)"; mkdir -p "${W}/supabase/migrations"
cp supabase/migrations/*.sql "${W}/supabase/migrations/"          # top-level only, `down/` is not copied
printf 'project_id = "cli-reading"\n' > "${W}/supabase/config.toml"
# 3. A: control (pristine copies)
supabase db push --include-all --dry-run --db-url "${DB_URL}" --workdir "${W}" 2>&1 | tee "${W}/A.txt"
# 4. B: comment-only edit of the APPLIED migration, in the SCRATCH copy only
printf '\n-- comment-only edit (CLI plan reading)\n' >> "${W}/supabase/migrations/20260907130000_ledger_refresh_switch_to_system_flags.sql"
supabase db push --include-all --dry-run --db-url "${DB_URL}" --workdir "${W}" 2>&1 | tee "${W}/B.txt"
cmp "${W}/A.txt" "${W}/B.txt" && echo "B == A"
# 5. C: positive control, a NEW version in the scratch copy must be listed (proves the dry-run can see a pending file)
printf 'select 1;\n' > "${W}/supabase/migrations/29991231000000_cli_reading_probe.sql"
supabase db push --include-all --dry-run --db-url "${DB_URL}" --workdir "${W}" 2>&1 | tee "${W}/C.txt"
# 6. teardown, then prove it
scripts/local-stack/run.sh down
scripts/local-stack/run.sh --assert-teardown
docker ps -a --format '{{.Names}}' | grep -a supabase || echo "no supabase containers"
docker volume ls -q | grep -a supabase || echo "no supabase volumes"
```
**Expected readings [ASSUMED until measured]:** A prints `Remote database is up to date.`; B is byte-identical to A (a comment-only edit changes nothing); C lists `29991231000000_cli_reading_probe.sql` under `Would push these migrations:`. Record all three verbatim, the CLI version, and the image tag in the plan SUMMARY. If B differs from A, stop: SQLG-05's forward-only vehicle is unaffected (the applied file is never edited either way), but the TODOS premise changes and must be recorded.

## Floors and registries (Q6)

**Current values, read by symbol:** `scripts/mutation-floors.mjs:1410` `export const FILES_FLOOR = 102;`, `:3612` `export const ARMS_FLOOR = 1128;`, `:3730` `export const WAIVED_CEILING = 0;`. `node scripts/mutation-runner/run.mjs --parse-only` prints `coverage: files 102/129` and `arms: 0/1128/0` (annotated equals the floor at HEAD).

**How adding arms moves them:** `src/__tests__/mutation-runner-floors.test.ts` ("equals the number of NON-WAIVED twins") requires `ARMS_FLOOR === twins - waivers`, so every added twin raises `ARMS_FLOOR` by one. `FILES_FLOOR` does not move (both gate files are already annotated; no new gate file). `WAIVED_CEILING` stays 0.

**Measured with the prototype** (+2 arms in the anon grants gate, +10 in the provenance gate, +10 file-edit steps, 0 new files): `--parse-only` -> `arms: 0/1140/0`; ARMS_FLOOR 1128 -> **1140**. Four tests went red exactly where predicted and green again after exactly these edits (4 files, 336 tests passed):

| File | Edit |
|---|---|
| `scripts/mutation-floors.mjs` | `ARMS_FLOOR` 1128 -> 1140, with a dated `RAISED 1128 -> 1140 <date> (Phase 248 ...) ... MEASURED: ...` comment directly above it (the `gate-family-meta` justification window is the contiguous comment block above the site and needs `MEASURED` and a `YYYY-MM-DD`, `src/__tests__/gate-family-meta.test.ts:576-577`) |
| `src/__tests__/mutation-annotation-parser.test.ts` | `expect(armsSeen).toBe(1128)` -> 1140 (`:1142`); `expect(stepsSeen).toBe(1267)` -> 1277 (`:1217`); `expect(needles.length).toBe(1267)` -> 1277 (`:2206`). `stepsSeen`/`needles` count `edit` and `insert-after` steps only (sql steps are skipped, `:699`), so they rise by the 10 edit steps (1b: 3, 2b: 2, 3b: 2, 4b: 1, 5a: 1, 5b: 1) |
| `src/__tests__/mutation-runner-floors.test.ts` | `totalAnchored` `toBe(1128)` -> 1140 (`:785`); 17 more literals in the synthetic FULL log and its derived assertions (every 1127/1128/1129 on lines `2254, 2265, 2276, 2541, 2591, 2921, 2931, 2986, 3006, 3060, 3073, 3105, 3166, 3250, 3266, 3279, 3469` -> 1139/1140/1141); and the two per-file rows `"  file test_strategies_anon_grants.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7"` -> `sections 8 / judged 9 / annotated 9 / waived 0 / biting 9`, `"  file test_strategy_analytics_trade_fetch_provenance.sql: sections 7 / judged 7 ..."` -> `sections 10 / judged 17 / annotated 17 / waived 0 / biting 17` (the rows' biting column must sum to the aggregate) |
| `src/__tests__/gate-family-meta.test.ts` | the registry key `"scripts/mutation-floors.mjs :: ARMS_FLOOR=1128"` -> `...=1140` (`:945`), with a dated CURRENCY note |

These exact numbers are for the prototype's design; if the plan adds or drops an arm, recompute with `--parse-only` and the sed-free edit list above. Moved by file additions only (not by this phase): `lint-sql-gates.test.ts` expected-file count, `FILES_FLOOR`, the by-name annotated-file list in the parser test, `docs/sql-gate-lineage.md`. A dated reading in `docs/sql-gate-lineage.md` is optional history. `sql-mutation-nightly-parity.test.ts`, `ci-anti-skip-gate.contract.test.ts` and `scripts/sql-gate-subset.mjs --self-test` (31/31 rows, 99/99 assertions) did not move.

**Whole-suite status of the prototype:** the 26 files that read gates, floors, proxy, route contract or the workflow (contracts, critical-regressions, drift-check-scripts, nightly parity, scope-step, neuter, vac06, local-stack wiring, phase-29, check-route-contract, proxy, the anon census, lint, gate-family-meta, parser, floors) ran 2339 passed, 2 failed: `mutation-runner-floors ... GREEN: a FULL log passes ...` (5294 ms against the 5 s default under 26-file parallel load; passes alone, 133/133) and `ci-apt-bounded ... R4: scripts/ci-apt.sh --self-test exits 0` (55 s, an apt script on macOS, unrelated to this phase; not re-run in isolation). The complete vitest suite (several thousand tests) was NOT run.

**`ci.yml` needs no edit.** It reads the floors by symbol (`node -e 'import("./scripts/mutation-floors.mjs")...'`, `.github/workflows/ci.yml:2196`) and holds no arm count (`grep` for `1128` in `ci.yml` finds none). It is 406,544 bytes against `CEILING = 460_800` (`scripts/check-workflow-size.mjs:52`); `supabase-migrate.yml` is 112,504 bytes. Phase 249 TESTLANES can therefore edit `ci.yml` independently. Side effect to plan for: a PR that edits `scripts/mutation-floors.mjs` is "machinery" on a pull request and runs the FULL `sql-mutation` corpus (`sql-mutation`'s `timeout-minutes: 20` is a declared ceiling; per-arm lane time on this box is about 1.7-3.0 s at concurrency 4). A subset run is the cheap local gate: `node scripts/mutation-runner/run.mjs --subset-from <list>` with both gate paths (whitespace-separated, `GATE_FILE_RE`) exited 0 with `arms: 26/26/0` and `ARMS_FLOOR (static upper bound): 1140 annotated-unwaived >= floor 1140`.

## Common Pitfalls

### Pitfall 1: the twin needle is counted against the gate's own text
**What goes wrong:** `MEASURE_FAIL ... occurs 3x ... annotation claims 1x`; the mutation is not applied and the arm is scored a measurement failure, not a bite.
**Why it happens:** the RED-UNDER-M JSON quotes `find` verbatim inside the same file.
**How to avoid:** a newline-anchored needle (`ARRAY[]::TEXT[];\n  v_ungranted`), `occurrences: 1`; or count the self-quotes and use `nth: 1`.
**Warning signs:** `--parse-only` reports `occurrence-mismatch`.

### Pitfall 2: layered twin aborts the apply
**What goes wrong:** the gate never runs, the arm is `wrong-first-failure` or a baseline failure.
**Why:** the migration's verify block (and for `1b` its own CHECK) re-asserts the mutated shape. **Avoid:** edit the verify term in the same twin; for a type change also re-point `jsonb_typeof` to `json_typeof`.

### Pitfall 3: a denial probe that reads any exception as "denied"
**Avoid:** `EXCEPTION WHEN insufficient_privilege THEN v_state := SQLSTATE;`, assertions after `RESET ROLE`, and a positive control (`7-OWN`) so a policy that hides everything cannot pass the negative arms.

### Pitfall 4: baseline vs pg-lane differences
`authenticated` holds table-level UPDATE on the baseline, so the UPDATE policy denies by filtering to 0 rows (no error). Seed with INSERTs (baseline has BEFORE UPDATE triggers on both tables). The CHECK text and arms `4b`, `7`-`9b` have run only on the PG16 pg-lane; run the file on the local stack (command in Validation Architecture).

### Pitfall 5: shallow checkout + no node on the runner
`pushRangeFiles` refuses a `before` it cannot find. Add `fetch-depth: 0` and a pinned `setup-node`, or the new step fails every push run closed.

### Pitfall 6: the scrape-fragment test slices by function name
Moving `versions_of`/`planned=` above the PROD push breaks `extractScrapeFragment`; use a distinct function name for the pre-push check.

### Pitfall 7: the existing EXECUTED arms call real `psql`
Without a `psql` stub and `GITHUB_OUTPUT` they fail for a reason that has nothing to do with the property under test.

### Pitfall 8: a register under `supabase/migrations/**` triggers apply-test
Keep it in `docs/`.

### Pitfall 9: the backup table is internet-readable by default
`public` + Supabase default privileges grant anon/authenticated. RLS on and `REVOKE ALL` in the same transaction.

### Pitfall 10: stale pointers when the TODOS entries are deleted
`analytics-service/routers/cron.py` and `analytics-service/tests/test_cron_router.py` cite `[167.1.2.2.2-PROVENANCE-GATE-RESIDUALS]`; repoint them (the arms are `9` and `9b`) in the same PR, which also runs the python lane.

## Code Examples

All blocks below are the prototypes that were executed. Replace nothing but names.

### SQLG-02: GRANT 5a / 5b (insert before the `WRITE 1` arm; declare `v_hidden_missing TEXT; v_hidden_readable TEXT;`)

```sql
  -- ===== ARM GRANT 5a — every HIDDEN_COLUMN_EXEMPTIONS entry still exists ====
  SELECT string_agg(e.col, ', ' ORDER BY e.col) INTO v_hidden_missing
    FROM unnest(v_hidden_column_exemptions) AS e(col)
   WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = v_rel AND a.attname = e.col
                        AND a.attnum > 0 AND NOT a.attisdropped);
  -- RED-UNDER: name a column that does not exist in the exemption array.
  -- RED-UNDER-M: {"arm":"GRANT 5a","apply":[{"kind":"edit","file":"supabase/tests/test_strategies_anon_grants.sql","find":"ARRAY[]::TEXT[];\n  v_ungranted","replace":"ARRAY['no_such_column']::TEXT[];\n  v_ungranted","occurrences":1}]}
  IF v_hidden_missing IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (GRANT 5a): HIDDEN_COLUMN_EXEMPTIONS names column(s) that do not exist on public.strategies: %.', v_hidden_missing;
  END IF;

  -- ===== ARM GRANT 5b — every HIDDEN_COLUMN_EXEMPTIONS entry is denied to anon
  SELECT string_agg(e.col, ', ' ORDER BY e.col) INTO v_hidden_readable
    FROM unnest(v_hidden_column_exemptions) AS e(col)
    JOIN pg_attribute a ON a.attrelid = v_rel AND a.attname = e.col AND a.attnum > 0 AND NOT a.attisdropped
   WHERE has_column_privilege('anon', v_rel, a.attnum, 'SELECT');
  -- RED-UNDER: add an anon-readable column (name) to the exemption array.
  -- RED-UNDER-M: {"arm":"GRANT 5b","apply":[{"kind":"edit","file":"supabase/tests/test_strategies_anon_grants.sql","find":"ARRAY[]::TEXT[];\n  v_ungranted","replace":"ARRAY['name']::TEXT[];\n  v_ungranted","occurrences":1}]}
  IF v_hidden_readable IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (GRANT 5b): HIDDEN_COLUMN_EXEMPTIONS lists column(s) anon CAN SELECT: %.', v_hidden_readable;
  END IF;
```
Update the header ("THE SEVEN ARMS" -> nine) and the closing `RAISE NOTICE`.

### SQLG-03: provenance gate additions (shape; full text was run in the clone)

Split of arm 1 (arms 2 and 3 are the same shape):
```sql
  IF v_type_t <> 'timestamp with time zone' THEN
    RAISE EXCEPTION 'TEST FAILED (1): trades_fetched_at must be timestamp with time zone, got %', v_type_t;
  END IF;
  -- RED-UNDER: type series_provenance `json` in the ADD COLUMN of 20261010130000 (LAYERED TWICE, see pitfall 2).
  -- RED-UNDER-M: {"arm":"1b","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"ADD COLUMN IF NOT EXISTS series_provenance jsonb NULL;","replace":"ADD COLUMN IF NOT EXISTS series_provenance json NULL;","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"jsonb_typeof(series_provenance) = 'object');","replace":"json_typeof(series_provenance) = 'object');","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"OR (c.column_name = 'series_provenance' AND c.data_type <> 'jsonb'))","replace":"OR (c.column_name = 'series_provenance' AND FALSE))","occurrences":1}]}
  IF v_type_s <> 'jsonb' THEN
    RAISE EXCEPTION 'TEST FAILED (1b): series_provenance must be jsonb, got %', v_type_s;
  END IF;
```
Arm `4b`, after arm 4(c):
```sql
  SELECT pg_get_constraintdef(c.oid) INTO v_def FROM pg_constraint c
   WHERE c.conrelid = 'public.strategy_analytics'::regclass
     AND c.conname = 'strategy_analytics_series_provenance_is_object';
  -- RED-UNDER-M: {"arm":"4b","apply":[{"kind":"edit","file":"supabase/migrations/20261010130000_strategy_analytics_trade_fetch_provenance.sql","find":"jsonb_typeof(series_provenance) = 'object');","replace":"jsonb_typeof(series_provenance) IN ('object', 'number'));","occurrences":1}]}
  IF v_def IS DISTINCT FROM $d$CHECK (((series_provenance IS NULL) OR (jsonb_typeof(series_provenance) = 'object'::text)))$d$ THEN
    RAISE EXCEPTION 'TEST FAILED (4b): the CHECK strategy_analytics_series_provenance_is_object is defined as %, expected the object-or-NULL predicate', COALESCE(v_def, 'ABSENT');
  END IF;
```
Read boundary and write denial (after arm 6):
```sql
  INSERT INTO public.strategies (user_id, name, status) VALUES (v_user, 'sa-tfp-arm-7', 'draft') RETURNING id INTO v_sid;
  v_before_s := date_trunc('second', now() - interval '2 hours');
  INSERT INTO public.strategy_analytics (strategy_id, computation_status, trades_fetched_at, series_provenance)
    VALUES (v_sid, 'complete', v_before_s, '{"unrecovered_gaps":[]}'::jsonb);
  -- 7-OWN (positive control), then arm 7: non-owner authenticated
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  v_n := NULL; v_state := NULL;
  BEGIN
    SELECT count(*) INTO v_n FROM public.strategy_analytics
     WHERE strategy_id = v_sid AND (trades_fetched_at IS NOT NULL OR series_provenance IS NOT NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_state := SQLSTATE;
  END;
  RESET ROLE;
  -- RED-UNDER-M: {"arm":"7","apply":[{"kind":"sql","stmt":"CREATE POLICY zz_twin_read_leak ON public.strategy_analytics FOR SELECT TO authenticated USING (true)"}]}
  IF v_state IS NULL AND v_n IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (7): an authenticated non-owner read % row(s) of an unpublished strategy_analytics row, expected 0', v_n;
  END IF;
  -- 7b: same with `SET LOCAL ROLE anon` and `set_config('request.jwt.claims', NULL, true)`; twin `... FOR SELECT TO anon USING (true)`
  -- 8: owner UPDATE of trades_fetched_at as authenticated, GET DIAGNOSTICS v_n = ROW_COUNT; twin `... FOR UPDATE TO authenticated USING (true)`
  -- 8b: series_provenance; same twin plus "neuter":[{"arm":"8"}]
```
Item 5 (arms 9/9b), seeds are INSERTs (computing + NULL stamp; computing + stamp `now() - 1 hour`; complete + stale stamp):
```sql
  -- 9: SELECT to_jsonb(sa) - 'trades_fetched_at' - 'computing_started_at' before and after a trades_fetched_at-only UPDATE of the computing row; equal
  -- twin: CREATE FUNCTION zz_twin_tfp_react_computing() ... IF OLD.computation_status = 'computing' AND NEW.trades_fetched_at IS DISTINCT FROM OLD.trades_fetched_at THEN NEW.computation_status := 'twin-moved'; ... plus the BEFORE UPDATE trigger
  -- 9b: computing+NULL stamp -> stamped; computing+stamp -> unchanged; complete+stale stamp -> NULL
  -- twin: DROP TRIGGER strategy_analytics_stamp_computing_started_trigger ON public.strategy_analytics
```
RED-UNDER-SETUP for this gate becomes the 29-entry list: fixtures `01, 07, 02, 03, 10`, `20260405061912_rls_policies.sql`, then the reaper gate's chain (every entry of the `RED-UNDER-SETUP` of `supabase/tests/test_strategy_analytics_stuck_computing_reaper.sql` not already listed, in its order), and `20261010130000_strategy_analytics_trade_fetch_provenance.sql` LAST.

### SQLG-03: rollback backup (insert after the precondition DO block, before the first DROP)

```sql
CREATE TABLE public.strategy_analytics_provenance_backup_20261010130000 AS
  SELECT strategy_id, trades_fetched_at, series_provenance, now() AS backed_up_at
    FROM public.strategy_analytics
   WHERE series_provenance IS NOT NULL OR trades_fetched_at IS NOT NULL;
ALTER TABLE public.strategy_analytics_provenance_backup_20261010130000 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.strategy_analytics_provenance_backup_20261010130000 FROM PUBLIC, anon, authenticated;
DO $backup$
DECLARE v_src_prov bigint; v_src_fetch bigint; v_bak_prov bigint; v_bak_fetch bigint;
BEGIN
  SELECT count(*) FILTER (WHERE series_provenance IS NOT NULL), count(*) FILTER (WHERE trades_fetched_at IS NOT NULL)
    INTO v_src_prov, v_src_fetch FROM public.strategy_analytics;
  SELECT count(*) FILTER (WHERE series_provenance IS NOT NULL), count(*) FILTER (WHERE trades_fetched_at IS NOT NULL)
    INTO v_bak_prov, v_bak_fetch FROM public.strategy_analytics_provenance_backup_20261010130000;
  IF v_bak_prov IS DISTINCT FROM v_src_prov OR v_bak_fetch IS DISTINCT FROM v_src_fetch THEN
    RAISE EXCEPTION 'Rollback 20261010130000 refused: the backup holds % series_provenance / % trades_fetched_at value(s) but the table holds % / %. Nothing was dropped.', v_bak_prov, v_bak_fetch, v_src_prov, v_src_fetch;
  END IF;
  RAISE NOTICE 'Rollback 20261010130000: backed up % series_provenance value(s) and % trades_fetched_at value(s) to public.strategy_analytics_provenance_backup_20261010130000 before dropping them.', v_bak_prov, v_bak_fetch;
END
$backup$;
```
Update the file's `⚠️ DATA` header (the data is no longer lost) and add the backup table to "What it drops / creates".

### SQLG-04: new tail of `Push migrations to TEST` (executed over 13 scenarios; add `id: push-test` to the step, `fetch-depth: 0` + setup-node, job `outputs:`)

```bash
echo "::group::Ledger classification (seeded vs applied)"
rc=0
PGCONNECT_TIMEOUT=15 timeout 60 psql "${dsn}" -X -q -A -t -F '|' -v ON_ERROR_STOP=1 -c "SELECT version, CASE WHEN statements IS NULL OR cardinality(statements) = 0 THEN 'recorded-only' WHEN statements[1] LIKE 'SEEDED %' OR statements[1] ~* 'NOT executed on' THEN 'seeded' WHEN btrim(array_to_string(statements, '')) = '' THEN 'recorded-only' ELSE 'applied' END FROM supabase_migrations.schema_migrations ORDER BY version;" >"${RUNNER_TEMP}/ledger-classes.txt" 2>"${RUNNER_TEMP}/ledger.err" || rc=$?
if [ "${rc}" -ne 0 ]; then
  echo "::error::MEASURE_FAIL: the TEST migration ledger could not be read (psql exited ${rc}). Which versions crossed TEST is UNKNOWN, not 'all of them'."
  sed -E -f "${GITHUB_WORKSPACE}/scripts/redact-psql-stderr.sed" "${RUNNER_TEMP}/ledger.err" >&2 || echo "::error::psql's stderr could not be redacted and is withheld." >&2
  exit 1
fi
bad_rc=0
bad="$(awk -F'|' 'NF { if (!($1 ~ /^[0-9]{14}$/ && ($2 == "applied" || $2 == "seeded" || $2 == "recorded-only"))) n++ } END { print n + 0 }' "${RUNNER_TEMP}/ledger-classes.txt")" || bad_rc=$?
rows="$(awk 'NF { n++ } END { print n + 0 }' "${RUNNER_TEMP}/ledger-classes.txt")"
if [ "${bad_rc}" -ne 0 ] || [ "${bad}" -ne 0 ] || [ "${rows}" -eq 0 ]; then
  echo "::error::MEASURE_FAIL: the TEST ledger read returned ${rows} row(s) of which ${bad} are unparseable. An unreadable row is not an applied one."
  exit 1
fi
proven="$({ printf '%s\n' "${applied}"; awk -F'|' '$2 == "applied" { print $1 }' "${RUNNER_TEMP}/ledger-classes.txt"; } | awk 'NF' | sort -u)"
noop_verdict="applied"; if [ "${applied_n}" -eq 0 ]; then noop_verdict="dispatch-noop"; fi
if [ "${IS_PUSH}" = "true" ] && [ "${applied_n}" -eq 0 ]; then
  files_rc=0
  pushed_files="$(node "${GITHUB_WORKSPACE}/scripts/pushed-migration-files.mjs" 2>"${RUNNER_TEMP}/range.err")" || files_rc=$?
  if [ "${files_rc}" -ne 0 ]; then
    echo "::error::the TEST push applied ZERO migrations on a push-to-main run and the pushed range could not be read, so no changed migration can be classified. Refusing."
    cat "${RUNNER_TEMP}/range.err" >&2
    exit 1
  fi
  unclassifiable="$(printf '%s\n' "${pushed_files}" | awk '/^supabase\/migrations\/[^\/]+\.sql$/ && !/^supabase\/migrations\/[0-9]{14}_[^\/]+\.sql$/ { print }')"
  versions="$(printf '%s\n' "${pushed_files}" | awk '/^supabase\/migrations\/[0-9]{14}_[^\/]+\.sql$/ { print substr($0, 21, 14) }' | sort -u)"
  if [ -n "${unclassifiable}" ]; then echo "::error::a pushed migration file has a name the classifier cannot read as a version:"; printf '%s\n' "${unclassifiable}"; exit 1; fi
  refused=""
  while IFS= read -r v; do
    [ -n "${v}" ] || continue
    cls="$(awk -F'|' -v v="${v}" '$1 == v { print $2; found = 1 } END { if (!found) print "no-row" }' "${RUNNER_TEMP}/ledger-classes.txt")"
    echo "  pushed ${v}: TEST ledger row is '${cls}'"
    if [ "${cls}" != "applied" ]; then refused="${refused} ${v}(${cls})"; fi
  done <<<"${versions}"
  if [ -n "${refused}" ]; then
    echo "::error::the TEST push applied ZERO migrations on a push-to-main run and these pushed versions never executed on TEST:${refused}. Refusing to green-light the PROD apply on a stage nothing crossed (schema_migrations records them, the SQL never ran). A dispatch run is held to the same proven-on-TEST set. Ship the change as a NEW migration version, which applies to TEST on its push."
    exit 1
  fi
  noop_verdict="tolerated-noop"
fi
printf 'proven_versions=%s\n' "$(printf '%s\n' "${proven}" | awk 'NF { printf "%s%s", sep, $0; sep = " " }')" >> "${GITHUB_OUTPUT}"
printf 'noop_verdict=%s\n' "${noop_verdict}" >> "${GITHUB_OUTPUT}"
echo "::endgroup::"
```
`scripts/pushed-migration-files.mjs` (new, a caller of the existing seam, never a second diff):
```js
import { existsSync } from "node:fs";
import { pushRangeFiles } from "./classify-changed-paths.mjs";
const r = pushRangeFiles({ before: process.env.PUSH_BEFORE_SHA, forced: process.env.PUSH_FORCED, cwd: process.cwd() });
if (!r.ok) { console.error(`MEASURE_FAIL: the pushed range cannot be determined: ${r.reason}`); process.exit(2); }
const kept = r.files.filter((f) => f.startsWith("supabase/migrations/") && existsSync(f));
process.stdout.write(kept.join("\n") + (kept.length ? "\n" : ""));
```
(Env `PUSH_BEFORE_SHA: ${{ github.event.before }}` and `PUSH_FORCED: ${{ github.event.forced }}` go through `env:`, exactly like the `classify` step in `ci.yml`.)

PROD, between `supabase db push --include-all --dry-run 2>&1 | tee /tmp/prod-dry-run.txt` and the real push (new env `PROVEN_ON_TEST`, `NOOP_VERDICT`):
```bash
plan_versions_of() {
  awk '{ while (match($0, /[0-9]{14}/)) { print substr($0, RSTART, RLENGTH); $0 = substr($0, RSTART + RLENGTH) } }' "$1" | sort -u
}
plan_now="$(plan_versions_of /tmp/prod-dry-run.txt)"
unproven="$(printf '%s\n' "${plan_now}" | awk -v proven="${PROVEN_ON_TEST}" 'BEGIN { n = split(proven, a, " "); for (i = 1; i <= n; i++) ok[a[i]] = 1 } NF && !($1 in ok) { print $1 }')"
if [ -n "${unproven}" ]; then
  echo "::error::the PROD dry-run plans version(s) that are not proven on TEST (applied by this run's TEST apply, or real SQL in TEST's ledger). The PROD push has NOT run:"
  printf '%s\n' "${unproven}"
  exit 1
fi
```
and the PROD zero guard becomes `if [ "${IS_PUSH}" = "true" ] && [ "${applied_n}" -eq 0 ] && [ "${NOOP_VERDICT}" != "tolerated-noop" ]; then ... exit 1`.

### SQLG-01: census skeleton (executed; `ANON_ROUTE_DIRS` is deleted)

```ts
import { parsePublicRoutes } from "../../scripts/check-route-contract";
const ROUTE_EXCLUSIONS: Record<string, string> = {
  "/strategy": "redirect-only: next.config.ts 308s /strategy/:id and /strategy/:id/v2 to /factsheet/:id, so no src/app directory serves it",
};
const IMPLICIT_PUBLIC_ROUTES = {
  "/": { proxyLiteral: 'path === "/"', exact: true },
  "/auth/callback": { proxyLiteral: 'path === "/auth/callback"', exact: false },
};
// appDirs(): every dir under src/app with its URL, route groups `(g)` dropped
// filesForRoute(route, exact): files directly in every dir whose URL === route, or startsWith(route + "/") when !exact
//   (this also catches a same-prefix directory under a DIFFERENT route group, which a path-prefix walk misses)
type Exemption = { file: string; select: string; auth: string; reason: string };
const ANON_ROUTE_EXEMPTIONS: Exemption[] = [
  { file: "src/app/factsheet/[id]/v2/page.tsx", auth: "if (!user) {", select: "id, user_id, name, codename, disclosure_tier, status, capital_ownership, source, api_key_id, strategy_analytics ( computed_at, computation_status, trades_fetched_at, series_provenance )", reason: "Lane B ..." },
  { file: "src/app/api/keys/feeds/route.ts", auth: "export const GET = withAuth(", select: "id, name, status, api_key_id", reason: "..." },
  { file: "src/app/api/keys/sync/route.ts", auth: "export const POST = withAuth(", select: "id, user_id, api_key_id", reason: "..." },
  { file: "src/app/api/keys/sync/route.ts", auth: "export const POST = withAuth(", select: "api_key_id", reason: "..." },
];
// scan: every flagged select must match an exemption by (file, normalised select text); the auth literal must appear ABOVE it;
// every exemption must be matched (stale entry fails by name). The reader axis enumerates `.from("strategies")` hits by
// enclosing top-level declaration (/^(export )?(async )?(function|const|let|class) (\w+)/gm), asserts no non-exported holder,
// and requires the found set to EQUAL READER_CLASSES in both directions (10 symbols).
```
Keep the two existing per-reader tests (`getStrategiesByCategory`, `getFactsheetDetail`, landing count) and add the classification tests; the file header "HONEST SCOPE" paragraph stays true and should name the new axes.

### SQLG-05: pin shape

```ts
const APPLIED = "supabase/migrations/20260907130000_ledger_refresh_switch_to_system_flags.sql";
const SHA256 = "110c9203cd0af357fa3d9ac1879819294f3ad1f23253e96fd2c8027c13bb98f3";
const CORRECTOR = "supabase/migrations/20260911130000_ledger_fanout_grantees_and_dormancy.sql";
const ANCHORS = [
  "TWO CORRECTIONS TO 20260907130000, CARRIED HERE RATHER THAN MADE THERE",
  "1. ITS VAC-04 BLOCK CONTRADICTS ITS OWN MASTHEAD.",
  "2. ITS COMMENT-STRIP RESIDUAL NAMES ONE DIRECTION WHERE THERE ARE TWO.",
  "its check 6 is absence",
];
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const norm = (s: string) => s.replace(/^\s*--\s?/gm, "").replace(/\s+/g, " ").trim();
// predicates take TEXT/BYTES so calibrate() can run them on a mutant
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| hand list of anon route dirs by hit count | axes derived from `PUBLIC_ROUTES`, exemptions pinned by select text + auth literal | this phase | adding a public route cannot read clean |
| guard infers "ledger shadow" from an empty applied set | guard classifies the pushed versions by ledger `statements` and publishes a proof set | this phase | the dispatch escape no longer routes to PROD |

**Deprecated/outdated:** the documented remedy "`gh workflow run supabase-migrate.yml --ref main`" for an empty applied set (removed from both ZERO messages). `getStrategyDetail` (cited in TODOS) no longer exists.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The new arms `4b`, `7`-`9b` pass on the local-stack baseline lane (`sql-tests`, PG17). They ran only on the PG16 pg-lane. The Docker daemon was not used. | SQLG-03 | `sql-tests` red on the PR; fix is an arm tweak, not a design change |
| A2 | PG17's live `pg_get_constraintdef` for the CHECK equals the PG16 string. Corroborated structurally by the PG17 `pg_dump` line `baseline.sql:14940`, not read live. | SQLG-03 (b) | arm `4b` red on `sql-tests` only; executor reads the live string and, if it differs, de-quotes/normalises |
| A3 | The merge push of this phase triggers `supabase-migrate.yml` through the `down/` edit and hits both ZERO guards. Inferred from the paths filter and the guard code; no past down-only push exists in the last 30 `down/` commits. | Summary, SQLG-04 | if wrong, OQ1/OQ2 are moot but harmless |
| A4 | `ubuntu-latest` has no node dependency we can rely on (job has no node step today), hence the pinned `setup-node`; a runner-preinstalled node would also work. | SQLG-04 | step fails closed on a missing `node` (loud, not silent) |
| A5 | `fetch-depth: 0` is sufficient for `pushRangeFiles` to find `before` on a push event. Logic read, not run in Actions. | SQLG-04 | step refuses closed every push; caught on the first merge push |
| A6 | A GitHub job output of ~5 KB (354 versions) is within Actions output limits. | SQLG-04 | output truncated -> PROD check refuses closed |
| A7 | CLI 2.98.2 dry-run is unchanged by a comment-only edit (source-cited; not measured). | SQLG-05 | the TODOS premise changes; forward-only vehicle still correct |
| A8 | The figures 1140 / 1277 / sections 8 and 10 are for the prototype's exact arm set; the final plan may differ. | Floors | recompute with `--parse-only` |
| A9 | The complete vitest suite was not run; only 26 relevant files. | Floors | an unrelated census pin could still move |

## Open Questions (RESOLVED)

All six were resolved in `248-CONTEXT.md` on 2026-12-01: Q1 and Q2 by the approved noop-verdict extension of SQLG-04 (a)/(b), and Q3 to Q6 by "Research open questions, decided by the orchestrator".

1. **Does PROD's own ZERO-applied refusal tolerate a TEST-tolerated no-op?** RESOLVED: PROD tolerates only the exact `no-version-changed` verdict (CONTEXT, extension).
   - Known: locked (b) covers the subset check only; `apply`'s twin guard at `:1648` would fire after a tolerated TEST no-op and red main.
   - Unclear: whether the founder wants PROD's zero guard keyed on a TEST verdict.
   - Recommendation: publish `noop_verdict` and key the PROD guard on `tolerated-noop` (design above). Flag as beyond locked (b) in the plan.
2. **Tolerate a push that changes no migration VERSION (a `down/`-only or non-version edit)?** RESOLVED: yes, as `no-version-changed`, with any range-read error refusing (CONTEXT, extension).
   - Known: this phase's own SQLG-03 edit is exactly that; locked (a) says the refusal on an empty applied set stays hard and classifies versions, silent on zero versions.
   - Recommendation: tolerate when the range is readable and no version file changed, naming the files (the prototype does). The alternative (refuse) reds this phase's own merge and re-creates the dispatch escape the phase removes. Needs an explicit ruling because it is not in (a)'s text.
3. **Name the 17 no-read route directories in the exclusion list?** CONTEXT's autonomous decision says yes; measured value is low (they read through `src/lib`). Recommendation: require exclusions only for unresolvable entries (`/strategy`), print the scanned-route table, and keep the "non-trivial file set" floor; if the literal reading is wanted, a 17-entry reasoned map is test-only and cheap. RESOLVED: scanned, not named; only no-directory routes such as `/strategy` are named (CONTEXT).
4. **Item 5 setup: real chain or stand-in fixture?** Recommendation: the real 29-entry chain (measured +1.1 s per arm, ~+19 s serial for the file); record the choice per the locked "otherwise record why". RESOLVED: the real chain (CONTEXT).
5. **Range reader: reuse `pushRangeFiles` (needs node + deep checkout) or inline bash?** Recommendation: reuse via the thin script. RESOLVED: reuse `pushRangeFiles` (CONTEXT).
6. **Seeded-class definition.** `statements[1] LIKE 'SEEDED %' OR ~* 'NOT executed on'` covers TEST's sentence and the local lane's. A future provenance sentence outside this family would classify as `applied` (the unsafe direction). Mitigation: the restore script owns the sentence; add a pin that the SQL's family match still matches the exact sentence at `scripts/restore-test-from-baseline.sh:1330`. RESOLVED: the `SEEDED %` family plus NULL or empty treated as unexecuted, with a pin against the restore script's sentence (CONTEXT, plan 03).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| node | vitest, runner, scripts | yes | v25.8.1 | — |
| psql client | pg-lane, ledger read | yes | 18.6 | — |
| PostgreSQL server binaries (pg-lane) | mutation runner, `--file` runs | yes | 16.13 (Homebrew; CI pg-lane is PG 16) | — |
| Docker (client) | local stack, SQLG-05 reading | client present, 29.9.2; daemon state NOT measured | — | executor starts it; `scripts/local-stack/run.sh` fails loud |
| supabase CLI | local stack, SQLG-05 reading | yes | 2.84.2 locally; CI pins 2.98.2 | `npx supabase@2.98.2` |
| git | pushed-range seam, fixtures | yes | — | — |

**Missing dependencies with no fallback:** none. **Missing with fallback:** supabase CLI 2.98.2 (use `npx`).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest (repo-pinned), SQL gates via `scripts/mutation-runner/run.mjs` on `scripts/pg-lane/run.sh` |
| Config file | `vitest.config.ts` |
| Quick run command | `npx vitest run src/lib/anon-strategies-projection.test.ts src/__tests__/supabase-migrate-test-first.test.ts src/__tests__/applied-migration-forward-corrections.test.ts` |
| Full suite command | `npx vitest run`, plus `node scripts/mutation-runner/run.mjs` (full corpus), `node scripts/lint-sql-gates.mjs`, `node scripts/lint-app-guc.mjs` |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| SQLG-01 | route axis derived; reader axis classified; Lane B pinned by select text | unit (source census) | `npx vitest run src/lib/anon-strategies-projection.test.ts` | exists, rewritten |
| SQLG-02 | exemptions exist and are denied to anon | SQL gate + runner | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_strategies_anon_grants.sql` | exists, +2 arms |
| SQLG-03 | twins 1b-3b, def 4b, read 7/7b, write 8/8b, trigger states 9/9b | SQL gate + runner | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql` | exists, +10 arms |
| SQLG-03 | rollback backup counted | manual lane run | seed + rollback on `scripts/pg-lane/run.sh` (below) | new run recipe |
| SQLG-04 | classification both states, proof set, PROD subset | wiring test (executed shell) | `npx vitest run src/__tests__/supabase-migrate-test-first.test.ts` | exists, moves |
| SQLG-04 | pushed-range helper | unit with temp git repos | `npx vitest run src/__tests__/pushed-migration-files.test.ts` | Wave 0 |
| SQLG-05 | applied file byte-identical, corrections survive, register consistent | unit | `npx vitest run src/__tests__/applied-migration-forward-corrections.test.ts` | Wave 0 |
| SQLG-05 | CLI plan reading | manual (Docker) | procedure in SQLG-05 | — |
| Floors | arms/steps/needles/anchors pins | unit | `npx vitest run src/__tests__/mutation-annotation-parser.test.ts src/__tests__/mutation-runner-floors.test.ts src/__tests__/gate-family-meta.test.ts src/__tests__/lint-sql-gates.test.ts` | exists, moves |

Single SQL file on the bare lane (apply list = the gate's own `RED-UNDER-SETUP`, in order):
`bash scripts/pg-lane/run.sh --workdir "$(mktemp -d)" --apply <setup files...> --gate supabase/tests/<gate>.sql` (exit 0 = pass). On the PG17 baseline lane: `scripts/local-stack/run.sh up`, then `psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql` (and the anon grants file), then `scripts/local-stack/run.sh down`; this is the A1/A2 measurement.

Mutation runner variants: `--parse-only` (static, prints `arms: 0/N/0`), `--file <gate>` and `--arm "<ID>"` (diagnostic, exit 2 on no defect by design), `--subset-from <list>` (exit 0 gate over named files), no flag (full corpus). `node scripts/lint-sql-gates.mjs` and `node scripts/lint-sql-gates.mjs --self-test`; `node scripts/lint-app-guc.mjs` and `--self-test`; `node scripts/sql-gate-subset.mjs --self-test`.

### PROOF-01 per gate (neuter -> RED -> `cp` back -> `cmp` -> GREEN; never `git checkout`)
- **SQL gates (SQLG-02, SQLG-03):** the runner copies the corpus to scratch and mutates only the copies (`git status --porcelain` stays clean; a dirty checkout is itself a defect), so its output IS the proof: every new arm `RED (identity ok)`, the `restore` leg exit 0. Paste the `--file` run verbatim. For each `neuter` twin (`8b`) the log must show the neutered arm absent.
- **Rollback backup:** byte-back-up the file (`cp`), delete the `CREATE TABLE ... AS` statement (the count DO block then fails on a missing relation), run the seed + rollback recipe -> RED; `cp` back, `cmp`, rerun -> GREEN with the `backed up N ...` NOTICE.
- **SQLG-01 census:** byte-back-up `src/proxy.ts`, append a fake route to `PUBLIC_ROUTES` -> RED naming it; restore, `cmp`. Repeat with a wildcard `select("*")` in `src/app/api/trades/upload/route.ts`, an altered Lane B select, and a fake exported wildcard reader in `src/lib/queries.ts` (each measured RED by name in the prototype).
- **SQLG-04 wiring:** in-test `calibrate()` mutants and `defanged` script variants (the file's idiom) for every new predicate; manually, byte-back-up `supabase-migrate.yml`, remove the tolerance or the subset check -> the wiring test RED; restore, `cmp`.
- **SQLG-05 pin:** flip one hex character of the sha constant in the test (byte backup, restore, `cmp`); in-memory `calibrate` mutants for the applied-file byte and each anchor. The applied migrations are never edited on disk.

### Sampling Rate
- **Per task commit:** the single relevant quick command above.
- **Per wave merge:** the four census files + `--subset-from` over both gates + lint scripts.
- **Phase gate:** full vitest, full `node scripts/mutation-runner/run.mjs`, local-stack run of both gate files (A1/A2), SQLG-05 reading recorded, before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `src/__tests__/pushed-migration-files.test.ts` — temp git repos: absent/zero/forced/non-ancestor `before`, deleted file dropped, `down/` kept.
- [ ] `src/__tests__/applied-migration-forward-corrections.test.ts` and `docs/migration-forward-corrections.md`.
- [ ] A throwaway-git-repo prelude (and `psql`/`timeout` stubs, `GITHUB_OUTPUT`) in the wiring test's `runScript` helper.
- Framework install: none.

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | yes | RLS + grant-layer assertions (SQLG-02, SQLG-03 arms 7-8b); the backup table's RLS + REVOKE |
| V5 Input Validation | yes | the ledger read prints only `version|class`; the proof set is digits-only; outputs via `env:` never inline `${{ }}` in `run:` |
| V6 Cryptography | no (sha256 via `node:crypto` in the pin) | — |
| V14 Configuration | yes | CI gate integrity: no softening tokens, `grep -a`, MEASURE_FAIL on unreadable input, fail closed |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| A migration reaches PROD without crossing TEST via a dispatch re-run | Elevation / Tampering | proven-on-TEST subset check before the PROD push |
| An unreadable ledger read treated as "all applied" | Tampering | MEASURE_FAIL, exit 1, stderr redacted (host and DB user never printed; the log is public) |
| Rollback backup exposed through PostgREST | Information disclosure | RLS on, `REVOKE ALL FROM PUBLIC, anon, authenticated` in the same transaction |
| Hidden column granted to anon by a re-applied migration | Information disclosure | GRANT 5a/5b |
| Non-owner reads an unpublished `series_provenance` / `trades_fetched_at` | Information disclosure | arms 7/7b with a positive control |
| Workflow script injection via event fields | Tampering | `github.event.before`/`forced` and the proof set pass through `env:` only |

## Sources

### Primary (HIGH confidence)
- In-repo files read this session, cited by path:line above (`src/proxy.ts`, `src/lib/queries.ts`, `src/lib/anon-strategies-projection.test.ts`, `scripts/check-route-contract.ts`, `supabase/tests/test_strategies_anon_grants.sql`, `supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql`, `supabase/migrations/20261010130000_*.sql` and its `down/` file, `scripts/mutation-runner/GRAMMAR.md` and `run.mjs`, `scripts/mutation-floors.mjs`, `.github/workflows/supabase-migrate.yml`, `src/__tests__/supabase-migrate-test-first.test.ts`, `scripts/restore-test-from-baseline.sh`, `scripts/local-stack/run.sh`, `scripts/classify-changed-paths.mjs`, `supabase/schema/baseline.sql`, `20260907130000` and `20260911130000`).
- Executed prototypes (this session, in a local clone of the worktree, which was not modified): mutation runner `--file` runs on both gates, `--subset-from`, four census vitest files, the SQLG-01 census with 6 neuters, the SQLG-04 13-scenario harness, the rollback backup lane run.

### Secondary (MEDIUM confidence)
- [CITED: raw.githubusercontent.com/supabase/cli/v2.98.2/pkg/migration/apply.go] `FindPendingMigrations` compares versions only; [CITED: .../pkg/migration/list.go] "We query the version string only for backwards compatibility" (fetched 2026-12-01).
- [CITED: node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md:58] "The file must export a single function".

### Tertiary (LOW confidence)
- none; every unverified claim is in the Assumptions Log.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — nothing new.
- Architecture: HIGH for SQLG-01/02/03 (executed), MEDIUM for SQLG-04 (harness-proven, not Actions-proven), MEDIUM for SQLG-05 (reading not yet taken).
- Pitfalls: HIGH — each was hit or measured.

**Research date:** 2026-12-01
**Valid until:** 2026-12-15 (the floors, `ARMS_FLOOR`, and line numbers drift with every phase that adds an arm; re-run `--parse-only` and re-grep before planning)
