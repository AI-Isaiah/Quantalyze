# Phase 248: SQLGATES2 — SQL gate censuses fail when an axis drifts, and apply-test tells a seeded ledger row from an applied migration - Context

**Gathered:** 2026-12-01
**Status:** Ready for planning

<domain>
## Phase Boundary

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
</domain>

<decisions>
## Implementation Decisions

### SQLG-05 vehicle (Q1, ruled 2026-12-01 by the main session, "A'")
- No new migration. Re-measured at HEAD: applied migration `20260911130000_ledger_fanout_grantees_and_dormancy.sql` (section "TWO CORRECTIONS TO 20260907130000, CARRIED HERE RATHER THAN MADE THERE", around lines 103-137) already carries both corrections. (1) The `:10-11` pragmas are right, and the "DELIBERATELY ABSENT / `<measured in plan 06>`" block is stale; the hashes were earned in run 34138679709. (2) The comment-strip residual's direction depends on the check kind, and check 6 is an absence check. The gap that remains is the missing forward pointer. — **Reversibility:** costly — a migration auto-applies to PROD with no human stop, so a redundant pointer migration could not be taken back.
- SQLG-05 closes with three pieces. (a) The CLI plan reading: whether a comment-only edit to an applied migration changes what `supabase db push --dry-run` plans. It is measured on the local stack (`scripts/local-stack/run.sh`), never on TEST or PROD, and recorded verbatim in the plan SUMMARY. Docker is stopped and cleaned up afterwards. (b) A vitest pin that `20260907130000` is byte-identical (sha256) and that `20260911130000` still carries both corrections. (c) A forward-corrections register that maps each corrected applied migration to the file that corrects it, so a reader of `20260907130000` finds the correction. The pin must go RED on a neutered copy (PROOF-01).
- SC-5's clause "the forward correction passes migration-reviewer and rls-policy-auditor in the one serial migration lane" is recorded as N/A in VERIFICATION, with this reason: no migration ships in this phase.

### SQLG-04 apply-test (Q2, founder ruling relayed by the main session: "Accept (a)+(b) (Recommended)")
- (a) On a `push` event, the refusal on an empty applied set stays hard. Before refusing, the step classifies the migration versions the push changed (`supabase/migrations/*.sql`, `github.event.before..github.sha`) by their TEST ledger rows (`supabase_migrations.schema_migrations.statements`). A seeded provenance sentence, NULL or empty statements, or no row means recorded but never executed, and the step refuses as it does today. A row holding real SQL means the migration already crossed TEST, so the step tolerates it and prints each version with its classification by name. A version that cannot be classified (read failure, unparseable row) is a refusal, never a pass. — **Reversibility:** costly — this gate sits in front of the PROD apply.
- (b) apply-test publishes, as a job output, the set of versions proven on TEST: applied by this run, or present on TEST with real SQL. The PROD `apply` job refuses any version in its own dry-run plan that is not in that set, so a `workflow_dispatch` re-run can never send a migration to PROD that did not cross TEST. The error texts stop recommending a dispatch re-run as a way past the refusal. The refusal is not loosened. — **Reversibility:** costly — this gates every PROD migration apply.
- EXTENSION of (a)/(b), approved by the main session on 2026-12-01 as within the founder's (a)+(b) intent. Reason: SQLG-03 edits supabase/migrations/down/20261010130000-rollback.sql, and the push trigger `supabase/migrations/**` matches down/, so this phase's own merge applies zero versions and would trip both ZERO refusals. Rule: apply-test reads the push range (fetch-depth 0, through the existing `pushRangeFiles` seam) and computes the changed `supabase/migrations/<14-digit>_*.sql` files. When the range was read without error and that set is EXACTLY empty, the push is tolerated as `noop_verdict=no-version-changed`, printed by name with the changed paths listed. apply-test exports the verdict as a job output, and PROD's ZERO guard tolerates only that exact verdict string. An unreadable range, a missing or non-ancestor before-sha, or any read error is a refusal. A push that changes a version file still goes through the (a) ledger classification unchanged, so nothing unexecuted can reach PROD. A push that edits an already-applied version (TEST row holds real SQL) is tolerated at TEST under (a). PROD's ZERO guard still refuses it, because only `no-version-changed` is tolerated there. Applied migrations are never edited in place, so that refusal is the conservative, accepted outcome, and it is tested. The tolerated path and every refusal arm each carry a test that goes RED on a neutered copy. SQLG-03 stays whole. — **Reversibility:** costly — this gates the PROD apply.
- Research open questions, decided by the orchestrator (reversible): derived route directories with no strategies reads are scanned but not named. Item 5 uses the real stamp-trigger chain on the pg-lane. The SQLG-04 range read reuses `pushRangeFiles`. Seeded rows match the `SEEDED %` family, and NULL or empty statements count as unexecuted.
- Measured on TEST 2026-12-01 (marker query: TEST): 279 ledger rows hold the SEEDED provenance sentence (versions up to 20260926120000) and 75 hold real SQL.
- The wiring tests that pin `supabase-migrate.yml` move with it. Both states, seeded and applied, are proven by fixture, and every new arm is neutered to RED and then restored from a byte backup.

### Shipping (Q3)
- One PR carries SQLG-01 to SQLG-05. The mutation floors (`scripts/mutation-floors.mjs`) and the gate-family registries move in the same PR. Nothing under `.planning/` goes on the ship branch.

### Decided autonomously
- [SQLG-01] Q: 'How is the route axis derived?' → Selected: 'Read PUBLIC_ROUTES from src/proxy.ts (export it or parse the source text) and resolve each route to its src/app directory, ignoring route groups. A route with no directory (for example /strategy today) must be named in a reasoned exclusion list, and an unresolvable, unlisted route fails by name. Directories that resolve but hold no strategies read are scanned and not named (superseded by the research ruling below).' — test-only code, local to one file
- [SQLG-01] Q: 'How is the reader axis covered?' (all 10 readers, including getMyAllocationDashboard declared as export const ... = cache(; enumerate by .from("strategies") hit and its enclosing top-level declaration) → Selected: 'Every exported src/lib/queries.ts function that reads from("strategies") is classified as either an anonymous reader (pinned to STRATEGY_PUBLIC_COLUMNS) or an authenticated reader with a reason. An unclassified one fails by name.' — test-only
- [SQLG-01] Q: 'How is Lane B pinned?' → Selected: 'By its select text plus its auth precondition, not by a hit count.' — test-only
- [SQLG-02] Q: 'GRANT 5 shape' → Selected: 'Each HIDDEN_COLUMN_EXEMPTIONS entry must exist (non-dropped) and must be denied anon SELECT. A biting RED-UNDER-M edit twin adds an anon-readable column (for example name) to the array. The arm runs before GRANT 3 or neuters what fires first, per GRAMMAR rules 3a and 3b.' — gate-file edit only
- [SQLG-03] Q: 'Where does the CHECK-definition check live?' → Selected: 'A new gate arm comparing pg_get_constraintdef with the expected predicate. The applied migration verify block is never edited.' — gate-file edit only
- [SQLG-03] Q: 'Rollback backup' → Selected: 'down/20261010130000-rollback.sql copies the non-NULL series_provenance rows into a named backup table (and counts trades_fetched_at) before the DROP, and prints the count. It is a manual file, off the auto-apply path.' — file is not applied by the CLI
- [SQLG-03] Q: 'Item 5 (trigger states)' → Selected: 'Add the lane arm over computing and non-computing states if the baseline triggers are reachable on the lane that runs the file; otherwise record why.' — gate-file edit only

### Claude's Discretion
- Arm names, error texts, and how the census helpers are split, within the repo conventions (RED-UNDER and RED-UNDER-M grammar, lint rules R1 to R7, the app-GUC linter).
</decisions>

<code_context>
## Existing Code Insights
- Census: `src/lib/anon-strategies-projection.test.ts` (hand lists ANON_ROUTE_DIRS, ANON_READERS, ANON_ROUTE_EXEMPTIONS keyed by hit count). `PUBLIC_ROUTES` is a non-exported const in `src/proxy.ts`. The queries.ts strategies readers at HEAD are getPercentiles, getStrategiesByCategory, getMyStrategies, hasAnyOwnStrategies, getStrategylessActiveKeys, getOwnRowPercentiles, getPopulatedCategorySlugs, getFactsheetDetail and getOwnCapitalStrategies. `getStrategyDetail` no longer exists.
- Gates: `supabase/tests/test_strategies_anon_grants.sql` (7 arms), `supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql` (arms 0 to 6). Twin grammar is in `scripts/mutation-runner/GRAMMAR.md` (kinds edit, insert-after, sql; neuter).
- Floors: read `FILES_FLOOR`, `ARMS_FLOOR` and `WAIVED_CEILING` by symbol from `scripts/mutation-floors.mjs`. The ratchet test is `src/__tests__/mutation-runner-floors.test.ts`; the registries are `src/__tests__/gate-family-meta.test.ts`, `src/__tests__/mutation-annotation-parser.test.ts`, `src/__tests__/lint-sql-gates.test.ts` and `docs/sql-gate-lineage.md`.
- apply-test: the `Push migrations to TEST` step in `.github/workflows/supabase-migrate.yml`. Its planned and applied awk scrapes, `IS_PUSH`, the error text recommending `gh workflow run`, and the PROD `apply` job's twin ZERO check. The workflow already installs psql in apply-test.
- ci.yml is about 406 KB; the workflow-size gate fails above 460,800 bytes. Coordinate any ci.yml edit with Phase 249 TESTLANES.
</code_context>

<specifics>
## Specific Ideas
- PROOF-01: every new or changed gate goes RED on a neutered copy, or on a fake member added to its source of truth, with its named arm first. It is restored with `cp` from a byte backup and checked with `cmp`, then goes GREEN, and the run is recorded verbatim in the plan SUMMARY.
- Shared TEST: read-only from this phase. Assert only about this phase's own rows. Run the marker query before any write.
</specifics>

<deferred>
## Deferred Ideas
None — discussion stayed within phase scope.
</deferred>
