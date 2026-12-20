# Phase 297: DOLLARREAD - Research

**Researched:** 2026-12-20
**Domain:** PostgreSQL column grants plus one SECURITY DEFINER batch read function (Supabase), the signed-in reader census of the Next.js app, and the repo's SQL gate, mutation-runner and census machinery
**Confidence:** HIGH for the reader census, the grant and policy facts and the gate machinery (each value was read in this session, with the exceptions tagged `[ASSUMED]` or `[CITED]`). MEDIUM for the pg-lane setup lists of the new gates (proposals that have to be measured) and for how PostgREST treats a wildcard under column grants for `authenticated` (measured for `anon` in 170.6.1.1, to be re-measured for `authenticated` in Wave 0).

<user_constraints>
## User Constraints (from CONTEXT.md)

Copied from `297-CONTEXT.md`. Locked decisions are binding; the sections that follow research THESE, not alternatives.

### Locked Decisions

#### Who may read (from recorded founder rulings, quoted)
- 194 D-22 (founder, 2026-11-08): AUM shows "only to an allocator or the strategy's own manager ... Anyone else, including an anonymous visitor and a search engine, sees no AUM." 194 D-12 (founder): "Admin gets the rule, no AUM" — an admin who is neither an allocator nor the owner does not see AUM.
- "Allocator" is the approved marketplace persona, exactly the rule `canViewAum` in `src/lib/factsheet/viewer-aum.ts` holds: `profiles.role` in (`allocator`, `both`) AND approved per `isProfileApproved` (`src/lib/approval.ts`: `is_admin` counts as approved; `allocator` needs `allocator_status='verified'`; `both` needs both statuses verified). The file records this as founder rulings 2026-12-14. The SQL form of the same predicate already exists in `supabase/migrations/20261110150000_intro_path_authz_hardening.sql` STEP 1 (Phase 204); reuse that shape. It is NOT `user_app_roles`.
- ROADMAP SC-2 extends the same rule to the three blobs: the owner and an approved allocator still read them; nobody else signed in does.

#### Mechanism
- Both halves of the TODOS fix direction, because a column grant cannot tell two `authenticated` users apart: (1) `authenticated` loses SELECT on the four columns, and (2) one owner/approved-allocator gated read path carries them for the users the rule admits. — **Reversibility:** one-way — it changes PROD grants on two core tables that every signed-in page reads, and undoing it is another migration through apply-on-merge.
- The grant change: PROD (measured 2026-12-20 through the MCP, marker first) shows `authenticated` holds TABLE-level SELECT on both `strategies` (32/32 columns) and `strategy_analytics` (37/37). A column REVOKE under a table-level grant does nothing, so the migration revokes table-level SELECT from `authenticated` and re-grants SELECT on the explicit column list minus the four. INSERT/UPDATE/DELETE grants and every RLS policy are untouched. — **Reversibility:** one-way — same reason.
- The read path: one `SECURITY DEFINER` function, `SET search_path = public, pg_temp`, `STABLE`, taking a BATCH of strategy ids (Discovery and My Strategies are lists; one call per row is not acceptable), returning per id the four figures only where the caller is the strategy's owner, or is an approved allocator AND the strategy is visible to them under the same visibility the `strategies` SELECT policies apply (published, or the org arm of `strategies_org_read`; the planner re-measures both policies). An id that is not visible and an id that is visible but not authorised return the same empty answer (no row, or nulls — the planner picks one and uses it for both), so the function leaks neither existence nor authorisation. EXECUTE to `authenticated` and `service_role` only, never `anon` or `PUBLIC` (it is not used in any `{public}` policy, so the SECDEF-helper anon-EXECUTE rule does not apply). Function name, signature and return shape are the planner's call. — **Reversibility:** costly — a published RPC contract the readers will call.
- One rule, two languages: the SQL predicate must answer exactly as `canViewAum` does for every role/status/is_admin combination, pinned by a parity test (truth table run through both). Whether `canViewAum` itself delegates to the new function is the planner's call; if it does not, the parity pin is mandatory.
- `fetch_strategy_lazy_metrics` needs NO change: 285.1 D-03 dropped its `'exposure'` arm for every caller, and its current body (`supabase/schema/functions/fetch_strategy_lazy_metrics.sql`, source `20261211120000_anon_dollar_columns_revoke.sql`) reads only `strategy_analytics_series` for the remaining arms. The TODOS wording "and EXECUTE on the function" describes the pre-285.1 state.

#### Order (285.1 D-01 applied: readers first, each migration in its own PR)
- The migration apply and the Vercel deploy both start at merge with nothing ordering them, and a column revoke turns any signed-in select naming the column into 42501 on the WHOLE select. And the readers cannot call the read function before it exists on PROD. So three PRs, merged by the main session in this order:
  - **PR-1 (migration alone):** creates the gated read function, with its SQL gate (both sides) and rollback. Additive: changes no grant on the two tables, breaks no reader.
  - **PR-2 (no migration):** every signed-in reader stops naming the four columns on the tables and reads them through the function instead; the census tests (standing) and the `[285.1-CENSUS-ALIAS-BLOB]` fix. Opened for merge only after PR-1 is applied on PROD.
  - **PR-3 (migration alone):** the `authenticated` grant change, its SQL gate refusal arms, the rewrite of the 285.1 gate arm that asserts `authenticated` still reads all four (`supabase/tests/test_anon_dollar_columns_revoke.sql`, 285.1 D-08 (c)), the rollback, and every census and floor the new arms move. Opened for merge only after PR-2's Vercel production deployment is READY on the PR-2 merge SHA.
- `migration-reviewer` and `rls-policy-auditor` both clean before PR-1 and PR-3 are reported (ROADMAP SC-3). Each PR is rebased and its VERSION re-picked from origin/main at push time.

#### What signed-in pages show
- 194 D-22 applied, no new product call: a surface shows AUM only to a viewer the rule admits. Discovery's AUM column, sort and filter (the existing `showAum` switch) appear only for an approved allocator; a manager who is not an allocator sees no AUM column, as `/browse` does since 285.1 D-05 (no column of dashes). The owner's own surfaces (My Strategies, the edit page, the draft route, the wizard) keep showing the owner's own figures, read through the function.
- If the census finds a surface where a signed-in user who is neither the owner nor an approved allocator is MEANT to see a dollar figure, stop and route it to the founder; do not decide it.

#### Proof (ROADMAP SC-2, SC-4)
- SQL gate (`supabase/tests`), class-level only in tracked text: (a) as a signed-in non-owner, non-allocator: refused (42501) on each of the four columns, and the function answers empty for each; (b) as the owner: the function returns all four for their own strategy (draft and published); (c) as an approved allocator: the function returns all four for a published strategy; (d) negative personas: an unapproved allocator, a `both` account with one status unverified, an admin with role `manager` — all refused; (e) non-vacuity: the same non-allocator still reads a neighbour column on each table; (f) `service_role` still reads all four; (g) `anon` cannot EXECUTE the function. Every arm carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
- PROOF-01 (V-2): every gate goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, all recorded verbatim in the plan SUMMARY.
- Request shapes that would demonstrate the leak stay at class level in tracked text (ROADMAP SC-3).

#### Decided autonomously
- [Order] Q: "Does PR-2 branch off PR-1?" → Selected: "Yes, stacked, so its local-stack lane replays the function migration; rebased onto main once PR-1 merges" — a branch base, changed with one rebase.
- [Guard] Q: "How is a later ADD COLUMN on either table kept readable for authenticated?" → Selected: "Extend the mechanism that keeps the anon column list honest today (the planner finds it) to authenticated, so a new column without an authenticated grant fails a test" — a test, changed locally.
- [Census] Q: "Close [285.1-CENSUS-ALIAS-BLOB] here?" → Selected: "Yes, in PR-2, with an aliased item, a cast item and an embedded blob each RED on the current census" — test-only change.

### Claude's Discretion
- Migration timestamps: after the newest on origin/main and on PROD (both `20261211120000` on 2026-12-20), re-checked right before each migration PR is pushed.
- The function's name, argument and return shape; how readers merge its answer into their rows; file layout of the gates.

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope.

(Also out of scope per the CONTEXT domain: `strategies.max_capacity` and `strategies.avg_daily_turnover` (founder ruling 2026-12-14, "Keep them public (Recommended)"), `metrics_json` keys, the writers, any Python change, the anon grants.)
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DOLLAR-01 | A signed-in user who is neither the owner nor an allocator cannot read a published strategy's `aum` or its three dollar-valued analytics blobs, while the owner and an allocator still can. (covers: 285.1-AUTHENTICATED-DOLLAR-READ) | Reader census (section "Signed-in reader census") bounds PR-2. Column and grant facts plus the derive-from-catalogue migration shape bound PR-3. The function shape, the two visibility predicates and the parity truth table bound PR-1. The gate, floor and census list bound the proof (SC-2 to SC-4). |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

Extracted from `CLAUDE.md`, `AGENTS.md` and the global `CLAUDE.md`. The planner verifies each against the plans.

- **Which database am I on.** This checkout's Supabase CLI is linked to PRODUCTION. Never `supabase db push`, `db reset --linked`, `--project-ref` or `--db-url` from here. Every write session starts with the marker query (`shobj_description(...)`); `current_database()` proves nothing. This research ran none of them.
- **Merging `supabase/migrations/**` applies to shared TEST first, then PROD auto-applies once `apply-test` succeeds.** There is no human stop, so `migration-reviewer` and `rls-policy-auditor` must be clean BEFORE the PR-1 and PR-3 merges.
- **TEST is schema-only.** A migration self-check must read the catalogue only (`pg_attribute`, `pg_proc`, `has_*_privilege`). `scripts/lint-migration-data-dependence.mjs` refuses a data-reading `DO` block that raises, with no opt-out marker.
- **Interim supautils rule (2026-12-01).** In any PROD or TEST session never `SET [LOCAL] ROLE` to `anon`, `authenticated` or `service_role` and then call a function that role may not EXECUTE; never `GRANT <role> TO CURRENT_USER`. `scripts/lint-migration-role-switch.mjs` refuses both in a migration. In SQL gate files, "anon cannot EXECUTE" is read by catalogue (`has_function_privilege`), never by a refused call.
- **SQL gate integrity.** Every arm carries a prose `RED-UNDER` plus a machine `RED-UNDER-M` twin; exactly one `RED-UNDER-SETUP` line per file; `WAIVED_CEILING` stays 0; floors are read by SYMBOL from `scripts/mutation-floors.mjs`, never restated; `sql-mutation`'s `timeout-minutes` ceiling is never raised; a non-zero mutation run is a regression.
- **Census and floors.** A new `supabase/tests` file or arm moves several censuses; grep them all (the list is in "SQL gate conventions", item 4).
- **Completion is historical.** Verification frontmatter uses `verified_at_sha` and `drift_subjects`, never `covered_digest` or `covered_files`.
- **CHANGELOG discipline.** Every ship writes a CHANGELOG entry in the same commit as the VERSION bump (4-digit, byte-equal `VERSION` and `package.json`, never `npm version`); the entry names the `TODOS.md` entries the ship closes (`[285.1-AUTHENTICATED-DOLLAR-READ]`, `[285.1-CENSUS-ALIAS-BLOB]`) and those entries are deleted from `TODOS.md` in the same PR.
- **No skip-trailer tokens** in any commit message or PR body, not even in a denial.
- **Design system.** Read `DESIGN.md` before any visual decision; this phase is meant to add no new visual element (UI hint: no).
- **AGENTS.md.** This Next.js has breaking changes; read `node_modules/next/dist/docs/` before writing Next code (relevant to the RSC pages edited in PR-2).
- **Tracked text.** Public repo with `.planning/` tracked: no secrets, PROD ids, home paths or account numbers; never quote a working exploit request shape (class level only); never quote a search pattern as proof of absence.
- **Global rules in force.** Rule 3 (surgical changes), Rule 8 (read callers before editing), Rule 9 (tests encode intent), Rule 12 (fail loud). Memory rules: data-integrity gates must be able to fail (neuter, see RED, restore from a byte backup, never `git checkout`/`stash` on uncommitted work); always `grep -a`; Docker cleanup after any local-stack use; subagent briefs name the mypy gate only for analytics-touching work (not this phase); no AI authorship trailers.
- **`.claude/skills/`** does not exist in this repo (measured), so there is no project skill to apply.

## Summary

The mechanism in CONTEXT is sound and the repo already holds nearly every part of it: a column-grant gate family (`test_strategies_anon_grants.sql`, `test_strategy_analytics_anon_grants.sql`, `test_anon_dollar_columns_revoke.sql`), a SECURITY DEFINER batch reader to copy (`get_published_trade_venues(uuid[])`), a SQL predicate and a TS predicate for "approved allocator" that agree on all 54 role/status/admin combinations, a source-text census to extend (`src/lib/anon-strategies-projection.test.ts`), and an authenticated signed-in test persona helper (`signInAsTestUser` in `src/lib/test-helpers/live-db.ts`). Findings that change the plan and are NOT in CONTEXT:

1. **Every `authenticated` wildcard on either table breaks at PR-3, owner or not, because `*` includes `aum` (and, on `strategy_analytics`, the three blobs).** Four wildcard sites, three of which CONTEXT's starting list names only in part: `src/app/(dashboard)/strategies/[id]/edit/page.tsx:61` (`select("*")`), `src/app/(dashboard)/strategies/page.tsx:564` (`*, strategy_analytics (...)`, the My Strategies list, which mounts `StrategyTable` and so DOES render the AUM column), `src/lib/queries.ts:1326` (`*, strategy_analytics (*)`, dead code), and **`src/app/(dashboard)/compare/page.tsx:111`** (`*, strategy_analytics (...)` over PUBLISHED strategies of any owner, an allocator surface that CONTEXT's list does not have). Named or embedded sites: `src/app/api/strategies/draft/[id]/route.ts:82` (GET, no in-repo UI caller), `WIZARD_DRAFT_COLUMNS` in `src/lib/wizard/draft-query.ts:94` (two callers through one single-sourced helper), the signed-in lane of `getStrategiesByCategory` (`queries.ts:773`, `:802`), and the `portfolio_strategies -> strategies (... aum ...)` embed at `queries.ts:2222` (dead code). **Measured: no non-test caller of `getMyStrategies` or `getPortfolioStrategies` exists, and no live `authenticated` reader selects any of the three blobs.** The three blobs are read only through the service role (factsheet payload) and by dead code.
2. **PR-3 turns THREE existing gate arms RED, not one**: K1 in `test_anon_dollar_columns_revoke.sql`, and the KEEP 1 arm of BOTH anon-grant gates, because each asserts `authenticated` still holds table-level SELECT. The analytics gate's KEEP 1 twin is literally the PR-3 statement (`REVOKE SELECT ON public.strategy_analytics FROM authenticated`). Their setup lists, twins and notices move with them.
3. **PR-3 must derive its re-grant list from `pg_attribute` at apply time, not type a literal list.** CONTEXT says "re-grants SELECT on the explicit column list minus the four". A typed list fails on the pg-lane, whose stand-in tables lack most columns (a column-list GRANT naming a missing column is a hard 42703; documented in fixture 28), and drifts on TEST or PROD if a column landed between authoring and apply. The house idiom (`20261022120000`) builds the list from the catalogue and the "explicit list" is then what the catalogue holds, minus the four. The self-check must be relative (before = after for `anon` and `service_role`) plus postconditions that hold on every lane.
4. **A new function gets EXECUTE for `anon` from default privileges, not only from `PUBLIC`** (`ALTER DEFAULT PRIVILEGES ... GRANT ALL ON FUNCTIONS TO "anon"`, baseline `:21804`). PR-1 must `REVOKE ALL ... FROM PUBLIC, anon` and then `GRANT EXECUTE ... TO authenticated, service_role`. The pg-lane only reproduces that default through fixture 07, so the gate's setup list needs fixture 07 or the "anon cannot EXECUTE" arm is vacuous.
5. **Two parity traps for the function's predicate.** (a) `analytics_read` has NO org arm, so the visibility of the three blobs (published OR owner) is narrower than the visibility of `aum` (published OR owner OR org member). (b) The Phase 204 policy also carries an `investor_attestations` `EXISTS` that `canViewAum` lacks: reuse only the `profiles` half of that predicate.
6. **The cookie client is typed with `Database`.** The new RPC needs a hand-written `Functions` entry in `src/lib/database.types.ts`, and `src/__tests__/database-types-functions-have-schema-files.test.ts` ties each declared function to a file under `supabase/schema/functions/` (which PR-1 regenerates).
7. **`/strategies` (My Strategies) renders the AUM column for the owner today** (`StrategiesSection.tsx:322` mounts `StrategyTable` with the default `showAum`), and `strategiesOwner` is a byte-pinned entry of `StrategyTable.default-mounts.test.tsx`. The owner's `aum` must therefore come back through the function and be merged into the rows so that entry stays byte-equal.
8. **Static census cannot prove SC-1 alone.** Two Wave-0 tasks are recommended in "Validation Architecture": a simulated PR-3 revoke on the local stack (285.1 plan 04 precedent) running `sql-tests`, the live-DB lane and `e2e-seeded` behaviour, and a live arm in which the owner edits `aum` after the revoke.

**Primary recommendation:** PR-1 adds `public.<fn>(uuid[])` (recommended name `read_strategy_dollar_figures`) returning one row per AUTHORISED id with the four figures, `SECURITY DEFINER`, `STABLE`, `SET search_path = public, pg_temp`, owner arm OR (approved-allocator arm AND visibility), grants `authenticated, service_role` only. PR-2 routes every signed-in reader in the census table through one shared server helper that chunks ids, calls the function and merges `aum` onto rows, replaces the four wildcards with explicit column lists, and turns the anon-route census into a standing signed-in census with alias, cast and embed resolution. PR-3 derives the column grants for `authenticated` from the catalogue, and rewrites K1 and both KEEP 1 arms.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Refuse the four columns to a non-owner, non-allocator `authenticated` user | Database (column ACL) | — | RLS restricts rows, never columns, so the grant layer is the only column control (every anon gate header says so). |
| Serve the four figures to the owner and an approved allocator | Database (SECURITY DEFINER function) | API/Backend (shared reader helper) | The function bypasses the revoked grant and is the only place the rule lives in SQL. The helper only batches, chunks and merges. |
| One rule in two languages (`canViewAum` and the SQL predicate) | Database (SQL predicate) | Frontend server (`canViewAum`, kept) | The factsheet pages apply `canViewAum` at render time on a service-role payload; the function applies the SQL form at read time. A parity pin keeps them equal. |
| Discovery shows the AUM column only to an approved allocator | Frontend server (RSC `/discovery/[slug]`) | Browser (`StrategyTable` `showAum`) | The page already requires role `allocator` or `both` (`requireRolePage`) and approval (dashboard layout), so `showAum` is decided server-side from the function's answer and passed down. |
| My Strategies, edit page, wizard draft, draft route show the owner's own AUM | API/Backend (server readers) | Frontend server (RSC pages) | Owner-scoped reads (`.eq("user_id", ...)`) keep their projection; `aum` is merged from the function's owner arm. |
| Keep a later `ADD COLUMN` readable for `authenticated` | Database (grant gate, default-deny sweep) | CI (`sql-tests` local-stack replay) | The table-level grant that carried new columns is gone after PR-3; a sweep arm turns the next ungranted column RED. |
| Keep a signed-in reader from naming a revoked column | CI (static census test) | Live probe (local stack) | A source-text scan fails a unit test before a 42501 reaches a page; the live probe is the behavioural backstop. |

## Standard Stack

No new library and no new package is installed in any of the three PRs.

### Core
| Tool | Version | Purpose | Why Standard |
|------|---------|---------|--------------|
| `@supabase/supabase-js` and `@supabase/ssr` (repo pin) | repo `package.json` | Cookie client `createClient()` from `src/lib/supabase/server.ts`; service client `createAdminClient()` from `src/lib/supabase/admin.ts`; browser client `src/lib/supabase/client.ts` | The only three client factories in `src/` (measured). The cookie client is typed with `Database` (`createServerClient<Database>`). |
| PostgreSQL column privileges, `has_column_privilege`, `pg_attribute` | PG 17 (PROD image `17.6.1.104`, local lane pinned `17.6.1.113`) | Column ACL and its catalogue proof | Used by `20261022120000`, `20261127220000` and `20261211120000`. |
| `scripts/pg-lane/run.sh`, `scripts/mutation-runner/run.mjs`, `scripts/local-stack/run.sh` | repo | pg-lane for `sql-mutation` twins; local stack for `sql-tests`, live-DB lane and `e2e-seeded` | The repo's two SQL lanes. |
| vitest | repo pin | Unit, census and live-DB specs | Existing. |
| `src/lib/test-helpers/live-db.ts` (`createLiveAdminClient`, `createTestUser`, `signInAsTestUser`) | repo | Signed-in personas for an authenticated live probe | `signInAsTestUser` exists at `live-db.ts:222` (measured). |

### Supporting
| Tool | Purpose | When to Use |
|------|---------|-------------|
| `npm run schema:functions` / `schema:functions:check` | Regenerate and check `supabase/schema/functions/*.sql` | PR-1 (new function file). |
| `node scripts/sql-body-normalize.mjs` | Body hash for a VAC-04 acknowledgement | Only if a function BODY is replaced. PR-1 creates a NEW function, which VAC-04 treats as new (see Pitfall 9), so no `prod-body-ack` is expected. |
| `node scripts/lint-sql-gates.mjs`, `lint-app-guc.mjs`, `lint-migration-data-dependence.mjs`, `lint-migration-role-switch.mjs`, `baseline-content-drift-check.mjs`, `check-baseline-currency.mjs` | Static gates | Every migration PR. |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| One shared server helper for all readers | Per-reader RPC calls | The census and the chunking rule then live in six places. Use the helper. |
| `RETURNS TABLE` (recommended) | `RETURNS jsonb` keyed by id | A scalar is not capped by PostgREST `max_rows`; a table return matches `get_published_trade_venues` and types cleanly. With a client-side chunk of at most 500 ids both are safe. |
| Delete the dead `getMyStrategies` and `getPortfolioStrategies` | Narrow them to explicit lists | Deleting removes a census entry and two test files' worth of pins. Narrowing keeps dead code alive. Recommendation: delete, but it is a planner call (Rule 3). |

**Installation:** none.

**Version verification:** not applicable (no package). Node v24.24.0, Supabase CLI 2.84.2, Docker 29.9.2 were probed in this session.

## Package Legitimacy Audit

No external package is installed in any PR, so the Package Legitimacy Gate is not applicable.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| none | — | — | — | — | — | — |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
 signed-in users (cookie JWT, role authenticated)                       service role
 ---------------------------------------------------                    ------------
   allocator            owner (manager or both)        any signed-in    factsheet payload build, landing sum,
   /discovery/[slug]    /strategies, /strategies/     /compare          admin match, GDPR export, Python service
                         [id]/edit, wizard, draft API                    (all read the four columns directly)
        |                        |                          |                      |
        v                        v                          v                      |
   getStrategiesByCategory   server readers          compare page read             |
   (signed-in lane)          (owner-scoped)          (published, any owner)        |
        | ids                    | ids                      | no dollar figure     |
        v                        v                          | needed: explicit     |
   +-------------- shared helper: chunk ids (<= 500), rpc, merge aum onto rows -+  | column list, no aum
                         |                                                       |
                         v  one call per chunk                                   |
   public.<fn>(p_strategy_ids uuid[])   SECURITY DEFINER, STABLE, search_path     |
     viewer = auth.uid(); approved_allocator = profiles predicate                  |
     row only when owner OR (approved_allocator AND visible)                       |
     (aum: visible = published OR owner OR org member; blobs: published OR owner)  |
        |                                                                          v
        +--------------------> strategies, strategy_analytics  <-------- direct table read (service_role keeps ALL)
                                 ^
        authenticated: column SELECT on every column but the four, table-level SELECT REVOKED (PR-3)
        INSERT / UPDATE / DELETE / REFERENCES unchanged; RLS policies unchanged
```

### Recommended Project Structure
```
supabase/migrations/<ts1>_<fn_slug>.sql                 # PR-1: the function, grants, catalogue self-check
supabase/migrations/down/<ts1>-rollback.sql             # PR-1 rollback (DROP FUNCTION, verify)
supabase/migrations/<ts3>_authenticated_dollar_columns_revoke.sql   # PR-3
supabase/migrations/down/<ts3>-rollback.sql             # PR-3 rollback (re-grant table-level SELECT)
supabase/schema/functions/<fn>.sql                      # regenerated by npm run schema:functions (PR-1)
supabase/tests/test_<fn_slug>.sql                       # PR-1 gate: function arms
supabase/tests/test_authenticated_dollar_columns_revoke.sql   # PR-3 gate: refusal + sweep arms
scripts/pg-lane/fixtures/49-fixture-<slug>.sql          # only if the measured setup list needs one (org arm)
src/lib/dollar-figures.ts                               # shared helper (chunk, rpc, merge, fail posture); NOT server-only, client passed in
src/lib/signed-in-dollar-census.test.ts                 # standing census (or extend anon-strategies-projection.test.ts)
src/lib/factsheet/viewer-aum.parity.test.ts             # TS half of the parity pin
```

### Pattern 1: The function (PR-1) — shape recommendation

**What:** one batch read, one row per AUTHORISED id, no row otherwise. The unauthorised answer and the not-visible answer are the same (no row), and the function never raises on either, so it leaks neither existence nor authorisation. This is recommended over "nulls" because a null `aum` is also a legitimate stored value (a manager who stated none), and a null row would make "refused" and "stated none" indistinguishable to the reader; a missing row is unambiguous and also lets the page derive `showAum` (at least one row answered).

**Predicate (profiles half of Phase 204 STEP 1, verbatim shape):**
```sql
-- Source: supabase/migrations/20261110150000_intro_path_authz_hardening.sql:43-48 [VERIFIED, quoted]
--   SELECT 1 FROM public.profiles p
--   WHERE p.id = auth.uid()
--     AND p.role IN ('allocator', 'both')
--     AND (p.is_admin
--          OR (p.role = 'allocator' AND p.allocator_status = 'verified')
--          OR (p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status = 'verified'))
-- The attestation EXISTS at :49-51 is NOT part of canViewAum and must NOT be copied.
```

**Sketch (illustrative, `[ASSUMED]`: not yet run on any lane; the planner measures it):**
```sql
CREATE OR REPLACE FUNCTION public.read_strategy_dollar_figures(p_strategy_ids uuid[])
RETURNS TABLE (strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH viewer AS (
    SELECT auth.uid() AS uid,
           EXISTS (SELECT 1 FROM public.profiles p
                    WHERE p.id = auth.uid()
                      AND p.role IN ('allocator','both')
                      AND (p.is_admin
                           OR (p.role = 'allocator' AND p.allocator_status = 'verified')
                           OR (p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status = 'verified'))) AS approved
  )
  SELECT s.id,
         s.aum,
         CASE WHEN s.status = 'published' OR s.user_id = v.uid THEN a.trade_metrics END,
         CASE WHEN s.status = 'published' OR s.user_id = v.uid THEN a.volume_metrics END,
         CASE WHEN s.status = 'published' OR s.user_id = v.uid THEN a.exposure_metrics END
    FROM viewer v
    JOIN public.strategies s ON s.id = ANY (p_strategy_ids)
    LEFT JOIN public.strategy_analytics a ON a.strategy_id = s.id      -- UNIQUE (strategy_id), so no fan-out
   WHERE v.uid IS NOT NULL
     AND ( s.user_id = v.uid
           OR (v.approved AND ( s.status = 'published'
                                OR (s.organization_id IS NOT NULL AND public.is_org_member(s.organization_id)) )) )
$$;
REVOKE ALL ON FUNCTION public.read_strategy_dollar_figures(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_strategy_dollar_figures(uuid[]) TO authenticated, service_role;
```
Notes the planner must carry: (a) `strategy_analytics_strategy_id_key UNIQUE ("strategy_id")` is at `baseline.sql:17404` (measured), so the LEFT JOIN cannot duplicate a strategy row; (b) schema-qualify every object and keep `auth.uid()` schema-qualified (the pinned `search_path = public, pg_temp` is the defence the migration-reviewer checks); (c) `is_org_member` is itself SECURITY DEFINER with `SET search_path = public` (`supabase/schema/functions/is_org_member.sql`), safe to call from a definer body; (d) cap the array (a `plpgsql` body that raises on `cardinality(p_strategy_ids) > 1000`, or an unbounded-array DoS note in the review) is a planner choice, the client chunk already bounds honest callers; (e) whether the org arm is kept is an open question for the orchestrator (see Open Questions 1); (f) `p.is_admin` is `NOT NULL` (`baseline.sql:15142`, quoted below), so there is no three-valued-logic surprise in the OR chain.

**Why a pure table return and a chunk of at most 500 ids:** `supabase/config.toml` carries `max_rows = 1000` (`:18`, measured locally); PostgREST applies `max_rows` to set-returning RPC results too `[ASSUMED]`, which would silently truncate a longer answer. The existing `readPublishedTradeVenues` passes every id in one call without chunking (existing exposure for a category over 1000 strategies, not this phase's to fix). The shared helper chunks and fails loud.

**Unused-blob payload.** No signed-in list path reads any of the three blobs (measured; health score gets `trade_metrics` null on every list path, 285.1 D-07). Returning all four on every list call ships large JSON for nothing. Recommendation: add a second argument `p_with_blobs boolean DEFAULT false`, so a list call returns `aum` only and a future owner or allocator surface asks for the blobs by name. CONTEXT says "the four figures", so the function must be able to return them; the flag keeps list payloads small. Planner's call.

### Pattern 2: The shared reader helper (PR-2)

**⛔ NOT server-only, and takes the client as an argument.** `src/lib/wizard/draft-query.ts` is imported as a VALUE by a client component: `ContributionWizardOverlay.tsx:33-37` [VERIFIED, read] imports `draftMatchesSource` (plus two types) from `@/lib/wizard/draft-query`, so that module is in the browser bundle, and the aum merge for the wizard draft lives inside `readLatestWizardDraft` (the single-source pin forbids a second copy). A helper that imports `server-only` (or `createAdminClient`) and is imported by `draft-query.ts` would break the client bundle, and a `server-only` import also throws under vitest unless mocked (285.1 research finding 4). `draft-query.ts` today imports only types from `@supabase/supabase-js`. So: no `server-only`, no factory import, the caller passes the already-built cookie client, and the only imports are `captureToSentry` from `@/lib/sentry-capture` (isomorphic: its one import is `./seam-redaction`; the file notes that `after()` lives at server-only call sites) and types. Never let the helper construct a client.

**What:** `src/lib/dollar-figures.ts` exporting one function, for example `readDollarFigures(supabase, ids, { blobs?: boolean })`, returning `{ byId: Map<string, {...}>, answered: boolean } | null`. It dedupes ids, chunks at 500, calls the RPC per chunk, validates the payload shape (the `readPublishedTradeVenues` idiom: array check, malformed row count, Sentry once per call, console first), and returns `null` on any failure so the caller can fail closed. `answered` is true when at least one row came back for a non-empty id list; Discovery uses it for `showAum`. A reader that gets `null` must not render a column of dashes: for Discovery drop the column (`showAum={false}`, the 285.1 D-05 precedent), for an owner surface show the field empty with the existing error posture. Callers pass the cookie client; the helper never takes the admin client.

### Pattern 3: PR-3 migration shape (derive, do not type)

```sql
-- Source shape: supabase/migrations/20261022120000_strategies_anon_api_key_id_revoke.sql [VERIFIED by read]
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $verify$
DECLARE ...
BEGIN
  -- (1) preconditions: the four columns exist (pg_attribute); NO assertion that authenticated
  --     held a table-level grant (a narrow pg-lane gives it none).
  -- (2) BEFORE snapshot, sorted role/table/column strings, for service_role and anon on both tables,
  --     and for authenticated on every column EXCEPT the four.
  REVOKE SELECT ON TABLE public.strategies FROM authenticated;
  REVOKE SELECT ON TABLE public.strategy_analytics FROM authenticated;
  -- (3) derive the lists from pg_attribute at apply time, minus the four, then
  EXECUTE format('GRANT SELECT (%s) ON TABLE public.strategies TO authenticated', v_cols_strategies);
  EXECUTE format('GRANT SELECT (%s) ON TABLE public.strategy_analytics TO authenticated', v_cols_analytics);
  -- (4) postconditions true on every lane: authenticated cannot SELECT the four (has_column_privilege)
  --     and holds no table-level SELECT; authenticated CAN SELECT every other column (our own GRANT);
  --     authenticated still holds table-level INSERT/UPDATE/DELETE exactly where it held them before
  --     (relative); AFTER snapshot = BEFORE snapshot for service_role and anon.
END $verify$;
COMMIT;
```
`REVOKE SELECT ON TABLE` also removes column-level SELECT of the same verb held by that role `[ASSUMED: PostgreSQL REVOKE documentation from training; the 20261022120000 header relies on the same statement for anon, and the self-check proves the result either way]`, and a non-matching REVOKE is a silent warning (grantor mismatch, measured 2026-09-12, migration `20260911130000`), so the `has_column_privilege` postcondition, not the statement, is the proof. Catalogue only (no row read), so it behaves identically on schema-only TEST.

### Pattern 4: Parity of the SQL and TS predicates

See "Predicate parity" below for the 54-row truth table and the two-place pin.

### Anti-Patterns to Avoid
- **Typing the column list in the PR-3 migration:** fails on the pg-lane and drifts on TEST/PROD. Derive it.
- **A column-REVOKE twin while a table-level grant stands:** a silent no-op, the twin cannot bite. Any twin that revokes a column from `authenticated` needs the lane to carry PR-3's migration so `authenticated` is column-level only (see Pitfall 4).
- **Calling the function as `anon` or as a role refused EXECUTE under `SET ROLE` in a gate:** the supautils crash shape. Read EXECUTE by `has_function_privilege`.
- **Returning nulls for the unauthorised answer:** indistinguishable from "stated none". Return no row.
- **Letting `canViewAum` and the function drift:** one rule, two languages, one pin.
- **Rendering a dash column when the helper returns `null`:** reads as "stated none". Remove the column or the value.
- **Editing `StrategyTable.default-mounts` fixtures:** the `strategiesOwner` and discovery entries must stay byte-equal; the aum arrives as a prop value, so no fixture edit is needed.
- **Putting the function's result into a shared id-keyed cache:** the answer is per viewer (the `viewer-aum.ts` header says so for `canViewAum`; the same applies here).

## Signed-in reader census (SC-1)

Method: `node` source scanners (kept in the session scratchpad, not in the repo) over every non-test `.ts`/`.tsx` under `src/` for (i) each `.from("strategies" | "strategy_analytics")` chain, (ii) each `.select(` call with constants resolved, flagging a name of the four columns, a top-level `*`, an empty `.select()` and an embed wildcard, (iii) each embed of `strategies` or `strategy_analytics` from another table; plus `grep -a` for the four names across `src`, `supabase/functions`, `analytics-service` and the schema snapshot. Client kind is proven by the factory: `createClient()` from `@/lib/supabase/server` is the cookie client (role `authenticated`, or `anon` with no session); `createAdminClient()` from `@/lib/supabase/admin` is the service role (`createSupabaseClient(url, serviceKey)`, `admin.ts`); `src/lib/supabase/client.ts` is the browser client. Only three factories exist (measured: the only `@supabase/ssr` and `@supabase/supabase-js` value imports in non-test `src` are `server.ts`, `client.ts`, `admin.ts`, `proxy.ts` and an email verifier client in `src/app/api/account/email/route.ts`).

### A. Signed-in readers that BREAK at PR-3 and must change in PR-2

| # | file:line | Client (factory) | Names / reads | Who reaches it | Needs from the function | Change |
|---|-----------|------------------|---------------|----------------|-------------------------|--------|
| A1 | `src/lib/queries.ts:773` and `:802` (`getStrategiesByCategory`, lane `"signed-in"`) | `await createClient()` (`:772`), cookie | names `aum` through `${signedInColumns}` | `/discovery/[slug]` only, called with `"signed-in"` (`page.tsx:53`): role `allocator` or `both` (`requireRolePage`) plus the dashboard approval gate plus the accredited-investor gate | `aum` for every published row (approved allocator arm) | drop `signedInColumns`; after the paged read call the helper with the row ids; merge `aum`; set `showAum` from the helper's `answered` |
| A2 | `src/app/(dashboard)/strategies/page.tsx:564` (`*, strategy_analytics (CATEGORY_RANKING_ANALYTICS_COLUMNS)`), consumed by `StrategiesSection.tsx:322` | `await createClient()` (`:491`), cookie | wildcard on `strategies` (includes `aum`); the embed is already an explicit list with no blob | the signed-in owner; `.eq("user_id", user.id)` | `aum` for the owner's own ids (owner arm), rendered in the table's AUM column | replace `*` with an explicit list (all columns but `aum`, see "Column lists"); merge `aum` from the helper; `OwnerListRow` stays `Strategy & {...}` |
| A3 | `src/app/(dashboard)/strategies/[id]/edit/page.tsx:61` (`select("*")`) | `const supabase = await createClient();` (`:56`, above the select), cookie | wildcard on `strategies` | the owner of that id (`.eq("user_id", user.id)`) | `aum` for one id (owner arm) feeding `StrategyForm` (`strategy.aum`, `StrategyForm.tsx:101`) | explicit list plus a one-id helper call; the `generateMetadata` read at `:36` selects `"name"` only (unaffected) |
| A4 | `src/app/api/strategies/draft/[id]/route.ts:82` (GET by id, `select("id, ..., aum, max_capacity, api_key_id, created_at")`) | `await createClient()` (`:79`), cookie | names `aum` | the owner (`.eq("user_id", userId)`); **measured: the only in-repo caller of this path is the DELETE in `WizardClient.tsx:1216`; no UI calls GET** | `aum` for one id | drop `aum` from the select, merge from the helper (the endpoint is still live HTTP and has `route.test.ts`) |
| A5 | `src/lib/wizard/draft-query.ts:94` (`WIZARD_DRAFT_COLUMNS` names `aum`), read at `:190` | the caller-supplied cookie client (`readLatestWizardDraft(supabase, userId)`; docblock says never admin) | names `aum` | the owner, through TWO callers of ONE helper: the SSR page `strategies/new/wizard/page.tsx` and `api/strategies/wizard-draft/route.ts` (field-by-field response includes `aum: draft.aum`) | `aum` for the latest draft id | drop `aum` from the constant; merge inside `readLatestWizardDraft` (the single-source pin `wizard-draft-query-single-source.test.ts` forbids a second copy of the read) |
| A6 | `src/app/(dashboard)/compare/page.tsx:104-111` (`*, strategy_analytics (...)` under `withPublishedOnly`) | `await createClient()` (`:64`), cookie | wildcard on `strategies` (includes `aum`); the page hands `strat as Strategy` to client components | any signed-in `allocator` or `both` (`requireRolePage`, `:69`); published rows of ANY owner | **none**: measured, no compare component renders `aum` (no `aum` in `CompareTable.tsx` or the page) | replace `*` with an explicit list (the 30-column `STRATEGY_PUBLIC_COLUMNS` plus whatever the page reads; `api_key_id` is not read in the compare tree except an unrelated holdings adapter field) |
| A7 | `src/lib/queries.ts:1326` (`getMyStrategies`: `*, strategy_analytics (*)`) | `await createClient()` | wildcard on BOTH tables (includes `aum` and all three blobs) | **no non-test caller** (measured: only `queries.trade-venues.test.ts:446` calls it; `strategies/page.table.test.tsx:689` asserts the page does NOT) | none | delete (recommended) or narrow to explicit lists and keep its `READER_CLASSES` row |
| A8 | `src/lib/queries.ts:2218-2224` (`getPortfolioStrategies`: `portfolio_strategies` select `*, strategies (..., aum, strategy_analytics (...))`) | `await createClient()` | embed names `aum` | **no non-test caller** (measured: `queries.test.ts:575` and `queries.audit-2026-05-07.test.ts:1004` only) | none | delete (recommended) or drop `aum` from the embed |
| A9 | `src/lib/visibility.ts:72`, `:101` | doc comments inside a JSDoc block, not code | `select("*")` in an example | — | — | none (the scanner flags them; the census must strip comments, the existing `stripComments` does) |

### B. Writers and returning selects (unaffected, with the one rule to keep)

`.insert/.update/.upsert(...)` chains on `strategies`/`strategy_analytics` found: `StrategyForm.tsx:303` (`insert`) and `:306` (`update`) with no `.select()` (supabase-js sends no representation request for a write without `.select()`, so PostgREST answers minimal and no SELECT is needed for the returned row `[ASSUMED: library behaviour from training; the PR-2 live arm where the owner edits aum after the revoke settles it]`); `StrategyActions.tsx:26`, `ApiKeyManager.tsx:917`, `strategies/[id]/name/route.ts:202`, `strategies/[id]/ownership/route.ts:385`, `finalize-wizard/route.ts:1372`, `:2120`, `csv-finalize/route.ts:2297`, `create-with-key/route.ts:2754`, `keys/sync/route.ts:332` and `admin/strategy-review/route.ts:474` with `.select("id")` at most (returns `id`, which stays granted). No chain returns `aum` or a blob. `finalize_wizard_strategy` (`supabase/schema/functions/finalize_wizard_strategy.sql`, `SECURITY DEFINER`, `:23`) writes `aum = p_aum` and runs as its owner. **Rule to keep standing in the census:** an `.insert/.update/.upsert` chain that is followed by a `.select(...)` is a READ of whatever it selects (return=representation needs SELECT on the returned columns); only `"id"`-class projections are allowed on these two tables.

### C. Service-role reads (unaffected; classified, not changed)

| file:line | Reads | Why unaffected |
|-----------|-------|----------------|
| `src/lib/factsheet/fetch-and-build-payload.ts:311-332` (`aum`, `trade_metrics`) | the factsheet payload | parameter typed `ReturnType<typeof createAdminClient>`; built with `createAdminClient()` at `:863`, `:1437`. `canViewAum`/`withViewerAum` apply per viewer at render. |
| `src/app/(marketing)/page.tsx:92-93` | landing "AUM tracked" sum | `admin.from("strategies").select("id, aum")` under `withPublishedOnly` (285.1 D-06) |
| `src/lib/admin/match.ts:177-180` | candidate strategies' `aum` for the admin match queue | `admin` client; route `src/app/api/admin/match/[allocator_id]/route.ts` imports `createAdminClient` and `isAdminUser` |
| `src/lib/gdpr-export.ts:1010`, `:1090`, `:1137`, `:1317` (dynamic table, `select("*")`) | the subject's own rows for the export bundle | `admin` client (`admin.from(spec.table)`) |
| every other `admin.from("strategies" or "strategy_analytics")` in the first scanner's output | named columns, none of the four | service role |

### D. Everything else swept and found clean

- **Embeds from other tables** (`strategies (...)`, `strategy_analytics (...)`, `strategy:strategies!inner (...)`) in `intro-response`, `keys/feeds`, `keys/[id]/memberships`, `admin/page.tsx`, `admin/csv-status`, `admin/allocators/[id]/holdings`, `watchlist-read.ts`, `lib/intro/snapshot.ts`, `queries.ts:5497` and `:6299`: explicit column lists naming none of the four (the second scanner flags only A1, A2-A8 and the service-role rows). `queries.ts:6299` is an `admin` read.
- **Filters and ordering on the four** (`.order`, `.gte`, `.not`, `.or`, `.filter`): the only hit is `.not("aum", "is", null)` in the landing admin read. `StrategyTable` sorts and filters `aum` client-side on the merged row value.
- **RPC and SQL functions running SECURITY INVOKER**: in `supabase/schema/functions/` (152 files) only `finalize_wizard_strategy.sql` names any of the four. The SECURITY INVOKER functions that touch the two tables (`apply_okx_archive_rebuild`, `computation_error_copy`) name none and use no `*`. The `SELECT *`, `to_jsonb(` and `%ROWTYPE` hits (`get_shared_scenario`, `commit_scenario_batch`, `restore_refresh_snapshot`, `record_reconcile_readmit_exhaustions`) are SECURITY DEFINER or read other tables. No view names any of the four columns (the four `public` views are `compute_jobs_admin`, `ledger_refresh_staleness`, `public_profiles`, `verification_requests`; the four names occur in `baseline.sql` only in the two table definitions, one function body and two column comments).
- **Edge functions** (`supabase/functions/notify-admin`): no name of the four and no `strategies` read.
- **Python** (`analytics-service`): service role only. `services/db.py:84` `get_user_scoped_supabase` (user-JWT client) exists, has **no caller** (measured: only its own definition and tests; `routers/process_key.py:636-650` records that the forward was removed in Phase 146.1 and `tests/test_process_key.py:2221` pins the non-use). Confirmed: expected result holds. The four names appear in `routers/portfolio.py`, `routers/match.py`, `services/position_reconstruction.py`, `services/job_worker.py`, `services/analytics_runner.py` on the service-role client path.
- **Realtime** (`postgres_changes`, `.channel(`): no use in `src`.
- **Browser-client components** (`SyncPreviewStep`, `ApiKeyManager`, `SyncProgress`, `StrategyActions`, `StrategyForm`, `useStrategySyncPoller`): named columns outside the four, or writes without a returning select.
- **`e2e/` and `scripts/` seeds**: service-role clients (`e2e/helpers/seed-test-project.ts` uses the service-role JWT; the seed scripts under `scripts/seed-*.ts` likewise).
- **SQL gates under `supabase/tests` that run as `authenticated`**: 30 files mention the two tables and a role switch; none reads `SELECT *`, `to_jsonb(`, or one of the four as `authenticated` by static reading (the `SELECT *` at `test_capital_ownership_allocation_guard.sql:400` is inside a `--` comment; `to_jsonb(sa)` in `test_strategy_analytics_trade_fetch_provenance.sql:319-322` runs before the role switch at `:366`). Static reading cannot prove the corpus, so the proof is the full `sql-tests` replay of PR-3's migration (Validation Architecture).

### E. Unit and live tests that seed or assert these reads

Move with PR-2 (mocks of the changed selects or reader bodies): `src/lib/queries.trade-venues.test.ts` (pins the default-lane select at `:368-370`, calls `getMyStrategies` at `:446`), `src/lib/queries.test.ts:575` and `src/lib/queries.audit-2026-05-07.test.ts:1004` (`getPortfolioStrategies`), `src/__tests__/phase-149-my-strategies-parity.test.ts` (copy of `functionBody`), `src/lib/anon-strategies-projection.test.ts` (READER_CLASSES rows), `src/app/(dashboard)/strategies/page.table.test.tsx`, `page.merged.test.tsx` and the other `strategies/page.*.test.tsx` that mock `createClient`, `src/app/(dashboard)/strategies/[id]/edit/page.test.tsx`, `src/app/(dashboard)/compare/page.test.tsx`, `src/lib/wizard/draft-query.test.ts`, `src/app/api/strategies/wizard-draft/route.test.ts`, `src/app/api/strategies/draft/[id]/route.test.ts`, `src/app/(dashboard)/strategies/new/wizard/page.test.tsx`, `src/__tests__/wizard-draft-query-single-source.test.ts`, `src/app/(dashboard)/discovery/[slug]/page.test.tsx`, `src/__tests__/api-key-id-compile-guard.test.ts` (row types). **Live-DB lane** (51-file derived corpus): none seeds or reads `aum` or a blob through an authenticated client (the only authenticated-plus-strategies files with a `select("*")` read `compute_jobs` or `strategy_verifications`); `src/lib/anon-strategies-live-probe.test.ts` seeds `aum: 12_345_678` through the admin client and is anon-only. **e2e (`e2e/*.spec.ts`)**: no spec asserts an AUM figure; the edit, wizard and discovery flows exercise the changed readers as navigation.

## Column lists, grants and the guard mechanism

### Current column lists (from the dump, which carries every migration through `20261211120000`)

`strategies` has 32 columns [VERIFIED: `supabase/schema/baseline.sql:15191-15223`]. In table order, quoted: `id`, `user_id`, `category_id`, `api_key_id`, `name`, `description`, `strategy_types`, `subtypes`, `markets`, `supported_exchanges`, `leverage_range`, `avg_daily_turnover`, `aum`, `max_capacity`, `start_date`, `status`, `is_example`, `benchmark`, `created_at`, `review_note`, `organization_id`, `disclosure_tier`, `public_contact_email`, `tenant_id`, `codename`, `partner_tag`, `source`, `fingerprint`, `wizard_session_id`, `returns_denominator_config`, `asset_class`, `capital_ownership`. The re-grant set for `authenticated` is these 31 (all but `aum`), `api_key_id` included: it is the 30-entry `STRATEGY_PUBLIC_COLUMNS_ARR` (`src/lib/constants.ts`, no `api_key_id`, no `aum`) plus `api_key_id`.

`strategy_analytics` has 37 columns [VERIFIED: `supabase/schema/baseline.sql:15664-15701`]. Quoted: `id`, `strategy_id`, `computed_at`, `computation_status`, `computation_error`, `benchmark`, `cumulative_return`, `cagr`, `volatility`, `sharpe`, `sortino`, `calmar`, `max_drawdown`, `max_drawdown_duration_days`, `six_month_return`, `sparkline_returns`, `sparkline_drawdown`, `metrics_json`, `returns_series`, `drawdown_series`, `monthly_returns`, `daily_returns`, `rolling_metrics`, `return_quantiles`, `trade_metrics`, `data_quality_flags`, `volume_metrics`, `exposure_metrics`, `computation_warned`, `metrics_json_by_basis`, `computing_started_at`, `series_completeness`, `computation_error_source`, `computation_error_job_id`, `trades_fetched_at`, `series_provenance`, `unit_segments`. The re-grant set for `authenticated` is these 34 (all but the three blobs), `metrics_json_by_basis` included (anon lacks it; authenticated keeps it).

### Existing grants on both tables [VERIFIED: `baseline.sql:21178-21180` and `:21390-21392`, both ranges read this session and quoted]

```
GRANT REFERENCES ON TABLE "public"."strategies" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,UPDATE ON TABLE "public"."strategies" TO "authenticated";
GRANT ALL ON TABLE "public"."strategies" TO "service_role";
GRANT REFERENCES ON TABLE "public"."strategy_analytics" TO "anon";
GRANT SELECT,INSERT,REFERENCES,DELETE,UPDATE ON TABLE "public"."strategy_analytics" TO "authenticated";
GRANT ALL ON TABLE "public"."strategy_analytics" TO "service_role";
```
`anon` also holds column-level `GRANT SELECT("<col>")` rows: 30 on `strategies`, 33 on `strategy_analytics` (the dump lists them one per column after the table grants). `authenticated` holds no column-level grant on either table in the dump. Table-level default privileges for FUTURE tables [VERIFIED: `baseline.sql:21813-21816`]: `GRANT SELECT,INSERT,REFERENCES,DELETE,UPDATE ON TABLES TO "authenticated"`; for functions [VERIFIED: `:21803-21806`]: `GRANT ALL ON FUNCTIONS TO "anon"` / `"authenticated"` / `"service_role"`. These default privileges apply to NEW objects only; an `ADD COLUMN` on an existing table inherits nothing at the column level.

### How the repo keeps the anon column list honest today, and the extension

Two layers exist; there is no TS-versus-catalogue test.
1. **SQL default-deny sweep (the real guard).** GRANT 3 in each anon gate fails when any non-dropped column outside `HIDDEN_COLUMN_EXEMPTIONS` is not anon-readable (`test_strategies_anon_grants.sql:12-14` header, `v_ungranted` sweep; with a non-empty-set guard `GRANT 3-SETUP`). It runs on the `sql-tests` local-stack lane, which replays every migration newer than the dump, so a later migration that adds a column and does not grant it goes RED there. Its remedies are written into the failure text: grant it, or list it in `HIDDEN_COLUMN_EXEMPTIONS` with a reason. GRANT 5a and 5b keep that exemption list honest (every entry exists, every entry is denied to anon).
2. **TS side:** `STRATEGY_PUBLIC_COLUMNS_ARR` (30 entries, length-pinned at 30 in `anon-strategies-projection.test.ts`) and the explicit analytics projections (`CATEGORY_RANKING_ANALYTICS_COLUMNS`, `PUBLIC_ANALYTICS_COLUMNS`), pinned against blob names by the D-07 test.
3. **Precedent for an `authenticated` column regime:** `api_keys`. Migration 027 revoked the encrypted columns from `anon` and `authenticated`; each added column needs a follow-up grant (`20260420103151_api_keys_last_429_at_grant.sql`: `GRANT SELECT (last_429_at) ON api_keys TO authenticated;` plus a `has_column_privilege` DO check); `API_KEY_USER_COLUMNS_ARR` in `constants.ts` is the TS allowlist; `src/lib/sec-005-api-keys-projection.test.ts` scans user-scoped call sites for `.from("api_keys").select("*")` and `src/lib/sec-005-live-probe.test.ts` asks a live database as an authenticated user which columns are readable and cross-references the constant against the live grants.

**Extension for `authenticated` (decided autonomously in CONTEXT, shape proposed here):** in the PR-3 gate add (a) a catalogue arm per table: `authenticated` holds no table-level SELECT; (b) a default-deny sweep arm per table: every non-dropped column except an `AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS` array (initially exactly the four, each with a reason line) is `authenticated`-SELECTable, with a non-empty-set guard so an empty set cannot pass; (c) the two exemption-integrity arms the strategies anon gate has (5a: each entry exists; 5b: each entry is denied to `authenticated`), ported to BOTH tables (the analytics anon gate lacks them today, 285.1 REVIEW IN-05, so do not copy that gap). The remedy text for a failing sweep mirrors the anon gates: grant the column to `authenticated` in the migration that added it, or exempt it with a reason. This catches the next `ADD COLUMN` on the `sql-tests` replay lane before it ships, because a column added after PR-3 is unreadable to every signed-in user (including through the owner's explicit-list selects) until granted.

### Parallel in-flight phases that touch these tables

Measured: no sibling worktree branch (`feat/286-writers`, `records/287-bookbaseline`, `phase-288-bookdesign`, `phase-290-fxrates`, `feat/271-balchg`, others) carries a migration file touching `strategies` or `strategy_analytics`. ROADMAP v1.25 text: 290 FXRATES adds a rates store with a script-seeded history, 294 KEYREMOVAL adds disconnect/delete/reconnect RPCs, 289 BOOKAUM and 293 BOOKPERF write composed book rows. **Coupling to book in the plan:** (a) any v1.25 phase that adds a `strategies` or `strategy_analytics` column AFTER PR-3 must grant it to `authenticated` in the same migration or the PR-3 sweep arm goes RED (the intended behaviour, but a phase that does not know of it will be surprised); (b) **299 CSVBOOK** says a CSV-dailies strategy "that carries a capital figure counts in AUM"; if its reader is an `authenticated` select of `strategies.aum`, it must use the new function or a service-role compose; 297's standing census is what stops it from re-opening the leak. Record both in the 297 handback so 299's plan-time reading finds them.

## Visibility policies and predicate parity

### The three SELECT policies [VERIFIED: `supabase/schema/baseline.sql:19605`, `:19609`, `:18975-18977`; no other SELECT policy on either table, `:19597-19613` list delete/insert/org_read/read/update]

```
CREATE POLICY "strategies_org_read" ON "public"."strategies" FOR SELECT USING (((("organization_id" IS NULL) AND (("status" = 'published'::"text") OR ("user_id" = "auth"."uid"()))) OR (("organization_id" IS NOT NULL) AND "public"."is_org_member"("organization_id"))));
CREATE POLICY "strategies_read" ON "public"."strategies" FOR SELECT USING ((("status" = 'published'::"text") OR ("user_id" = "auth"."uid"())));
CREATE POLICY "analytics_read" ON "public"."strategy_analytics" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."strategies" "s"
  WHERE (("s"."id" = "strategy_analytics"."strategy_id") AND (("s"."status" = 'published'::"text") OR ("s"."user_id" = "auth"."uid"()))))));
```
Permissive policies OR together, so a `strategies` row is visible to a caller when `status = 'published'` OR `user_id = auth.uid()` OR (`organization_id IS NOT NULL` AND `is_org_member(organization_id)`). The first arm of `strategies_org_read` is a subset of `strategies_read`. `analytics_read` has no org arm, and its subquery runs under the caller's own `strategies` RLS and adds its own `status`/`user_id` condition, so an org member who is neither owner nor viewing a published strategy can see the `strategies` row (including `aum`) but not the analytics row. **Visibility to mirror:** `aum` follows `strategies` visibility; the three blobs follow `analytics_read` (published OR owner). The Pattern 1 sketch does exactly this.

### Truth table: the SQL predicate against `canViewAum` / `isProfileApproved`

SQL [VERIFIED: `supabase/migrations/20261110150000_intro_path_authz_hardening.sql:43-48`, quoted in Pattern 1]. TS [VERIFIED: `src/lib/factsheet/viewer-aum.ts:76-77`, quoted]: `const isAllocator = profile.role === "allocator" || profile.role === "both";` then `return isAllocator && isProfileApproved({ ...profile, is_admin: profile.is_admin === true });`. `isProfileApproved` [VERIFIED: `src/lib/approval.ts:33-48`]: `if (profile.is_admin) return true;` then `allocator` returns `allocatorOk`, `manager` returns `managerOk`, `both` returns `allocatorOk && managerOk`, default `false`. `profiles` columns are [VERIFIED: `baseline.sql:15138-15142`, quoted] `"role" "text" DEFAULT 'manager'::"text" NOT NULL`, `"manager_status" "text" DEFAULT 'newbie'::"text" NOT NULL`, `"allocator_status" "text" DEFAULT 'newbie'::"text" NOT NULL`, `"is_admin" boolean DEFAULT false NOT NULL`; the three CHECK constraints [VERIFIED: `baseline.sql:15149-15152`, quoted] `CHECK (("allocator_status" = ANY (ARRAY['newbie'::"text", 'pending'::"text", 'verified'::"text"])))`, the same for `manager_status`, and `CHECK (("role" = ANY (ARRAY['manager'::"text", 'allocator'::"text", 'both'::"text"])))`. So the full domain is 3 roles x 3 allocator statuses x 3 manager statuses x 2 admin values = 54 rows, and no NULL arises.

Both functions agree on all 54: allowed exactly when `role = 'allocator'` and (`is_admin` or `allocator_status = 'verified'`), or `role = 'both'` and (`is_admin` or both statuses `verified`); `role = 'manager'` is denied in every row, admin included (194 D-12). Differences that are NOT predicate differences and must stay in the right place: (i) the TS rule's owner short-circuit (`viewerId === strategyOwnerId`) is the function's owner arm and applies without any approval, as in TS; (ii) the TS rule fails closed on a profile read error or a missing profile, while the SQL form returns no row for a missing profile (same observable answer); (iii) the SQL form also needs row visibility, which `canViewAum` does not decide (the factsheet resolves visibility separately).

**Recommendation: `canViewAum` does NOT delegate to the function.** It runs per page on a service-role payload with throttled Sentry capture on every failure kind (`reportGateFailure`) and answers a different question (per viewer and owner id, no row visibility). Keep it, and pin parity.

**Parity test shape (two places, one table):** (1) an inline expected-row table in the PR-1 SQL gate: for each of the 54 combinations seed a user and a `profiles` row, set `request.jwt.claims` for that user, `SET LOCAL ROLE authenticated`, call the function for a PUBLISHED strategy owned by a separate fixed user, and record row-count 1 or 0 (handlers record state only, assertions after `RESET ROLE`, lint R1); (2) a vitest `viewer-aum.parity.test.ts` that builds a stub `supabase` returning each of the same 54 profiles and asserts `canViewAum` against the SAME expected values; (3) a pin test that reads the SQL gate's `-- PARITY-TABLE` comment block as text and asserts it equals the TS constant, so changing one side alone is RED. State the expected values as literal rows in the test (an independent oracle: "manager never; allocator needs allocator verified; both needs both; admin only with role allocator or both"), not as a re-implementation of either predicate.

## SQL gate conventions (item 4)

**File shape.** `-- Test: ...` header, then `-- RED-UNDER-SETUP: {"apply":[...]}` (exactly one line-start marker per file; list the fixtures and migrations the pg-lane applies, in order, with the migration under test LAST so `scripts/sql-gate-subset.mjs` selects the gate when that migration changes), then `BEGIN; DO $$ ... END $$; ROLLBACK;` with `RAISE EXCEPTION 'TEST FAILED (<ARM>): ...'` per arm, an `ALL N ARMS EXECUTED (...)` notice (the `ci.yml` sql-tests anti-skip sentinel counts it) and no skip-when-unapplied branch (all of this is the structure of `test_anon_dollar_columns_revoke.sql`, read in full). Each arm has a prose `-- RED-UNDER:` and an adjacent `-- RED-UNDER-M: {...}` twin; twin step kinds are `sql`, `edit` (`file`, `find`, `replace`, `occurrences`), `insert-after`; `"neuter":[{"arm":"X"}]` (GRAMMAR Shape 2) observes an arm that a lower arm would pre-empt. The runner reads the arm that raised FIRST, so arm ORDER is load-bearing.

**Signed-in personas without the forbidden shapes.** The idiom, from `test_strategy_analytics_trade_fetch_provenance.sql:362-367` [VERIFIED, quoted]:
```
PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
SELECT count(*) INTO v_n FROM public.strategy_analytics WHERE strategy_id = v_sid7 AND (...);
RESET ROLE;
```
`auth.uid()` on the pg-lane is the fixture-01 stand-in that reads `request.jwt.claims` (`01-fixture-core.sql:34-44`, `NULLIF` before the cast). **Seeding a verified allocator on both lanes** follows the `pg_temp.ia_user` helper of `supabase/tests/test_contact_requests_insert_intro_authz.sql` [VERIFIED: `:52-71`, read this session; the file's own comment at `:50-51` says the status and admin columns "are set as the connecting superuser role before any SET LOCAL ROLE"]. Quoted body:
```
INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
VALUES (v_id, '00000000-0000-0000-0000-000000000000', 'test-introauth-' || p_tag || '-' || v_id || '@quantalyze.test', now(), now());
INSERT INTO public.profiles (id, display_name, email, role)
VALUES (v_id, 'introauth ' || p_tag, 'test-introauth-' || p_tag || '-' || v_id || '@quantalyze.test', p_role)
ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, display_name = EXCLUDED.display_name;
UPDATE public.profiles SET allocator_status = p_alloc, manager_status = p_mgr, is_admin = p_admin WHERE id = v_id;
```
The two traps this idiom answers: on the local stack an `auth.users` insert may already create the `profiles` row (hence `ON CONFLICT ... DO UPDATE`, not `DO NOTHING`, which would leave a stale role), and the privileged columns are written by a separate `UPDATE` as the superuser BEFORE any `SET LOCAL ROLE` (fixture 28 and migration `20260529150000` lock `authenticated` out of writing them, so a status write after the role switch would be refused). Use a `pg_temp` seed function per persona (it dies with the transaction and raises no arm), emails on a reserved test domain, ids from `gen_random_uuid()`, everything inside the `ROLLBACK` frame, assertions only about the file's own rows (TEST is shared). The 54-row parity arm calls that helper 54 times. This complies with the interim rule because `authenticated` HOLDS EXECUTE on the new function, so no call is refused; "`anon` cannot EXECUTE" is a `has_function_privilege('anon', fn, 'EXECUTE')` read, and the persona arm for `anon` is never a `SET ROLE anon` call of the function. `scripts/lint-migration-role-switch.mjs` scans `supabase/migrations/*.sql` only, so gate files are outside it; the migrations themselves must contain no `SET ROLE` and no `GRANT <role> TO CURRENT_USER`.

**pg-lane setup for the new gates (UNMEASURED proposals; measure with `node scripts/mutation-runner/run.mjs --file <gate>` and `node scripts/lint-sql-gates.mjs`).** The profiles personas need `role` (fixture 01 has `role`), `is_admin` (fixture 12) and `manager_status`/`allocator_status` (fixture 28, which also adds CHECKs; apply AFTER 02). Default privileges come from fixture 07 (so a fresh function starts with the same ACL as PROD and the `anon` EXECUTE arm is non-vacuous). `strategies` baseline grants and RLS: fixture 10 (drops the stand-in policy, `GRANT ALL ON strategies TO anon, authenticated, service_role`), with the real policies from `supabase/migrations/20260405061912_rls_policies.sql`. The four dollar columns: fixture 48 (before the two column-grant migrations `20261022120000` and `20261127220000`, then PR-1's migration LAST for the function gate; PR-3's migration LAST for the refusal gate). `strategy_analytics`: fixtures 03 and 45 (45 grants `authenticated` and carries the by-basis column). **The org arm is the open setup question:** `is_org_member` and `strategies.organization_id` are NOT on the pg-lane today (no fixture defines `is_org_member`; fixture 02 creates stand-in `organizations` / `organization_members` tables and `strategies.organization_id` is added by migration `20260405180928_organizations.sql:30`, which would collide with fixture 02's stand-ins under lint rule R5). **This is a setup BLOCKER for PR-1's migration, not only an open question.** A `LANGUAGE sql` function body is parsed and its table, column and function names are resolved when the function is CREATED (`check_function_bodies` defaults to on) `[ASSUMED: PostgreSQL behaviour from training; the repo's own precedent is a plpgsql body for the lazy-metrics function and a sql body for get_published_trade_venues, whose gate lists fixtures that create api_keys and strategy_keys]`. So on every lane that applies PR-1's migration, `strategies.organization_id`, `public.is_org_member(uuid)`, `profiles.is_admin`, `profiles.allocator_status`, `profiles.manager_status`, `strategies.aum`, `strategy_analytics.trade_metrics`, `volume_metrics`, `exposure_metrics` and `strategy_analytics.strategy_id` must already exist, or the APPLY aborts and every arm of the gate scores NO-IDENTITY. Alternatives: (a) a `LANGUAGE plpgsql` body, which resolves names at first call, moving the failure from apply to the first arm that calls the function (the lane then still needs the objects, but a missing one fails one named arm instead of the whole file); (b) a small new fixture adding `strategies.organization_id` and a stand-in `is_org_member`, applied before the migration and listed in the gate's setup (watch lint R5 against `20260405180928_organizations.sql`, which adds the same column); (c) leave the org arm out of PR-1 (Open Question 1). Mark the whole list UNMEASURED.

**PR-3 precondition posture (decide against 285.1's).** The 285.1 migration refuses to run unless the four columns exist (its STEP 1 precondition, `20261211120000_anon_dollar_columns_revoke.sql`), which is why fixture 48 appears in the gates' setup lists. For PR-3 prefer a derive-by-EXCLUSION migration with NO existence precondition on the four: build each table's grant list from `pg_attribute` minus the four names, `REVOKE` table-level SELECT, `GRANT` the derived list, and run the "`authenticated` cannot SELECT the four" postcondition only over the names that exist in `pg_attribute` (the column-name overload of `has_column_privilege` raises 42703 on a missing column; use the `attnum` overload or guard with `pg_attribute`). Then the two anon gates' lanes need PR-3's migration LAST in their setup but NOT fixture 48 (the analytics anon gate's list lacks it today, see 285.1 REVIEW IN-05), and the new PR-3 gate lists fixture 48 only for its own refusal arms.

**Which 285.1 arms flip at PR-3, and the rewrites they need.**
- `test_anon_dollar_columns_revoke.sql` **K1** asserts `has_column_privilege` SELECT for `authenticated` on all four [VERIFIED: `:223-233`, rows quoted: `('authenticated', 'strategies', 'aum'), ('authenticated', 'strategy_analytics', 'trade_metrics'), ('authenticated', 'strategy_analytics', 'volume_metrics'), ('authenticated', 'strategy_analytics', 'exposure_metrics')`]. Rewrite: keep the four `service_role` rows (twin `REVOKE SELECT ON public.strategy_analytics FROM service_role` keeps biting), move the four `authenticated` rows to the PR-3 gate as refusals.
- `test_strategies_anon_grants.sql` **KEEP 1** [VERIFIED: `:257-268`]: its verb list `ARRAY['SELECT','INSERT','UPDATE','DELETE']` is checked with `has_table_privilege` for `authenticated` and `service_role`, so `authenticated/SELECT` goes RED. Rewrite the verb list per role (authenticated: `INSERT, UPDATE, DELETE`; service_role: all four); keep `has_column_privilege('authenticated', v_rel, 'api_key_id', 'SELECT')` (still true through the column grant). The twin `REVOKE UPDATE ON public.strategies FROM authenticated` still bites.
- `test_strategy_analytics_anon_grants.sql` **KEEP 1** [VERIFIED: `:214-227`]: `FROM (VALUES ('authenticated', 'SELECT'), ('service_role', 'SELECT'), ...)` with `has_table_privilege`; its twin `REVOKE SELECT ON public.strategy_analytics FROM authenticated` is the PR-3 statement and becomes a no-op. Rewrite the `authenticated` row to a column-level assertion on a column the lane carries (for example `computed_at`), with the twin `REVOKE SELECT (computed_at) ON public.strategy_analytics FROM authenticated`, valid only when the lane carries PR-3's migration (next point).
- **Setup lists:** a column-REVOKE twin on `authenticated` bites only if `authenticated` holds column-level grants, so each rewritten gate's `RED-UNDER-SETUP` must append PR-3's migration LAST (and fixture 48 / 45 where the migration's precondition needs the four columns). Their `ALL N ARMS EXECUTED` counts do not change if arms are rewritten in place.

**Floors and censuses a new gate file and new arms move (read every value by symbol or command, never from this file).** At HEAD (orientation only, measured): `FILES_FLOOR = 107` (`scripts/mutation-floors.mjs:1419`), `ARMS_FLOOR = 1225` (`:3645`), `WAIVED_CEILING = 0` (`:3763`); `ci.yml` `SENTINEL_FLOOR=43` and `ARMS_FLOOR=673` in the sql-tests step; `lint-sql-gates` prints `scanned 134 file(s)`. Each new gate file moves: `FILES_FLOOR` (+1 each), `ARMS_FLOOR` (+ its twins), `totalAnchored` and the by-name annotated list (`src/__tests__/mutation-runner-floors.test.ts`, whose synthetic FULL/SUBSET log literals also move), the parser pins (`src/__tests__/mutation-annotation-parser.test.ts`: `armsSeen`, `stepsSeen`, needle count, `filesTotal`, `filesAnnotated`), the `scanned N file` pin (`src/__tests__/lint-sql-gates.test.ts`), the `KNOWN_THRESHOLD_SITES` keys in `src/__tests__/gate-family-meta.test.ts`, `ci.yml`'s `SENTINEL_FLOOR`, `ARMS_FLOOR` and derivation-table row (re-derived by `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts`), the `drift-check-scripts.test.ts` pin of those two `ci.yml` values, and a dated paragraph in `docs/sql-gate-lineage.md`. 285.1 plan 07 and plan 09 SUMMARY list the exact set and the RED-then-set method ("each value is set from a printed figure after being seen RED at the old one"). Also re-run, expecting unmoved: `node scripts/lint-app-guc.mjs --self-test` then the corpus run, `node scripts/baseline-content-drift-check.mjs` (expect an `awaiting-redump` row for the new function and no finding), `npm run schema:functions:check`, `node scripts/lint-migration-data-dependence.mjs`, `node scripts/lint-migration-role-switch.mjs`.

**Other lint rules a new gate meets:** R1 (no probe inside an exception handler: handlers record state, assertions after `RESET ROLE`), R5/R6/R7 (fixture shadows migration table, fixture, policy: a fixture applied AFTER a migration that creates the same object is a finding), the data-dependence lint (any `DO` block in a MIGRATION that reads an app table and raises is refused; catalogue-only blocks pass, which is why both migrations here read `pg_attribute`, `pg_proc` and `has_*_privilege` only; a TEST-only schema means a data arm cannot be in the migration, only in the gate).

### PROOF-01 (V-2) recording precedent to reuse verbatim

The recording shape is in `285.1-01-SUMMARY.md` (Task 1 and Task 2) and `285.1-07-SUMMARY.md`, both under `.planning/milestones/v1.24-phases/285.1-anongrants-.../`. Quoted shape from 01-SUMMARY: "Projection pin: length 30, `not.toContain("aum")`. Neutered by putting `"aum"` back (byte backup in the session scratchpad): `AssertionError: expected [ 'id', 'user_id', ...(29) ] to have a length of 30 but got 31`; restored from the backup, 41 green." and "Neuter RED lines, each restored from a byte backup (`cmp` confirmed): (a) ... (b) ... (c) ... (d) ...". From 07-SUMMARY, for a SQL gate: the runner block (`baseline ... exit 0 ; arm C1 C2 ... each: exit 3  RED (identity ok) ; restore exit 0`, `arms: 10/10/0`, `biting: 10`, `lane-invocations: 10`, `No defects in the narrowed scope.`), plus "RED without the migration (pg-lane, apply list minus the new migration): `TEST FAILED (C1): ...`" and the local-stack GREEN line (`NOTICE:  ALL 10 ARMS EXECUTED (...)`). Each plan SUMMARY records, per gate: the neuter edit, the command, the RED line naming the arm FIRST, the `cp` restore and `cmp`, and the GREEN line. The pg-lane diagnostic run exits 2 by design; read `arms:` and `biting:`.

## The `[285.1-CENSUS-ALIAS-BLOB]` fix and the standing signed-in census (item 5)

**Current blind spot [VERIFIED: `src/lib/anon-strategies-projection.test.ts`]:** `bareItem(item)` strips quotes and whitespace and the checks compare `bareItem(it) === "aum"`; `isWildcard` compares `bareItem(it) === "*"`. An item `stated:aum` or `aum::text` therefore passes, and the blob names are only checked in two `queries.ts` constants and two reader bodies (the D-07 `BLOB` regex test), never inside an embedded `strategy_analytics ( ... )` of an anonymous-route select.

**Resolution step (adopt the 285.1 REVIEW WR-01 sketch, extended to embeds).** Parse each select argument into items with a depth-aware splitter (the file's `topLevelItems` already splits on top-level commas), then resolve each item to what it reads:
1. Strip an `alias:` prefix (`/^[A-Za-z_]\w*:(?!:)/`), a `::cast` suffix, a `->`/`->>` JSON path (a path off `trade_metrics` still needs SELECT on `trade_metrics`), and a leading spread `...`.
2. If the remaining text has the shape `name(` or `name!hint(`/`name!inner(` it is an EMBED: recurse into its body with `table = name` (resolve a hint-only alias like `strategy_analytics:strategy_analytics (` too). Else it is a column of the current table.
3. A leaf is a violation when `(table, column)` is `("strategies", "aum")` or `("strategy_analytics", trade_metrics | volume_metrics | exposure_metrics)`, or `column === "*"` on either table (an embed `strategy_analytics ( * )` and a top-level `*` on a `strategies` read both count), or the argument is empty (`.select()` after a write returns every column).
4. Filters and orders: for a chain that starts at `.from("strategies" | "strategy_analytics")`, test every string literal passed to `.eq/.neq/.gt/.gte/.lt/.lte/.in/.is/.not/.like/.ilike/.order/.filter/.match` (first argument) and every `.or("...")` string (split on `,` and `(`; each clause's first dotted segment) for the four names, including the `strategy_analytics.trade_metrics` form.
5. Writes: an `.insert/.update/.upsert` chain followed by `.select(` is classified by its select argument, not skipped.

**Red fixtures the entry's Gate line requires, one each, proven RED on the CURRENT census first:** an aliased item (`stated:aum`), a cast item (`aum::text`), an embedded blob (`strategy_analytics ( ..., trade_metrics )`) on an anonymous-route select, plus the new ones the signed-in census adds (an embed wildcard `strategy_analytics ( * )`, a `.select()` after `.update(...)`, an `.order("aum")`). Follow the file's own pattern for proving a pin can fail (the `bareItem` cases, the comment-only scope mutant calibration).

**Same machinery as the standing census for PR-2.** Generalise `strategiesHolders`/`selectArgAfter` to both tables and to embeds from any table, and classify each flagged read by client kind: resolve the receiver to the nearest `const x = await createClient()` (cookie), `createAdminClient()` (service) or a function parameter (unknown: must have an exemption). The standing rule is: an `authenticated` read must not hit a violation; a service-role read is exempt WITH a reasoned entry keyed by `{file, normalised select, auth literal above the select}` exactly like `ANON_ROUTE_EXEMPTIONS` (no hit-count key; an entry that matches zero or two selects fails). It scans every non-test `src` file (not only anonymous route directories), because the signed-in surface is the whole app. A new `READER_CLASSES`-style row set is only needed for `src/lib/queries.ts` (the `anon-public-columns`/`authenticated-owner` classes). `authenticated-owner` stops being "may keep a wildcard"; after PR-3 it means "owner-scoped explicit list". Keep the honest-scope header (this reads SOURCE TEXT; dynamic table names such as `gdpr-export.ts` `.from(spec.table)` and helper-built column lists are invisible, which is why the live probe and the simulated revoke stay).

## UI plumbing (item 6)

- **`showAum` today** (`StrategyTable.tsx:432` prop, `:717` default `true`, `:727` `visibleColumns`, `:1144-1145` the `rangeSpecs` entry, `:1370` `emptyRowColSpan` minus one, `:2192` cell, `:2503` forwarded to the grid; `StrategyGrid.tsx:90`, `:109`, `:251`; `StrategyFilters.tsx:117`, `:324`, `:425` sort option, `:579` filter input). Only `/browse` passes `false` (`browse/[slug]/page.tsx:81`). The stored `advancedFilters.aum` and a stored `"aum"` sort are left as they are when `showAum` is false (`StrategyFilters.tsx:114` comment), so an allocator whose prefs hold `aum` and who is later refused sees a clean table (no dash column).
- **Discovery:** pass `showAum` from the page, derived from the helper's `answered`; for an approved allocator it is true and the page is unchanged. A refusal (helper `null` or `answered` false with rows present) drops the column (285.1 D-05), never dashes it. `getStrategiesByCategory(slug, "signed-in")` keeps its closed union; the merge happens after the paged read, and the helper's `answered` must reach the page (return a small wrapper or a parallel read from the page; planner's call).
- **My Strategies (`/strategies`):** `ownerList` becomes an explicit 31-column list plus the existing explicit analytics embed; rows get `aum` from the helper for their ids; the table mount is unchanged, so the `strategiesOwner` fixture entry stays byte-equal. The My Strategies page also carries the `.or("source.neq.wizard,status.neq.draft")` manager filter; none of it touches the four.
- **Edit page and `StrategyForm`:** one id; the form seeds `useState(strategy?.aum?.toString() ?? "")` (`StrategyForm.tsx:101`) and writes `aum: aum ? parseFloat(aum) : null` (`:292`) through `.update(payload).eq("id", strategy.id)` with no returning select, which needs no SELECT grant on `aum`. **The regression most likely to slip past a select-list census (CONTEXT specifics):** after PR-3 the owner's edit page must still show and save `aum`. Prove it with a live arm (below).
- **Draft route (GET by id):** `aum` out of the select, merged for one id; no UI caller (measured).
- **Wizard:** `readLatestWizardDraft` returns `InitialDraft` with `aum: number | null` (`draft-query.ts:42`); merge inside the helper after the main select and before the `strategy_keys` membership probe or after it, never in a second copy of the query. `WizardClient.tsx:339` reads `initialDraft.aum?.toString() ?? ""`; `wizard-draft/route.ts` copies `aum: draft.aum` field by field. `MetadataStep` writes `aum` through finalize routes (writers, unaffected).
- **Fail posture for every owner surface:** on a helper failure render the field empty with the existing read-error posture (`captureToSentry`, console first), never a placeholder that reads as a stored value.
- **DESIGN.md:** no new element; UI hint is `no`. No visual decision to take.

## Migration conventions (item 7)

- **Timestamps.** Both new files sort after `20261211120000_anon_dollar_columns_revoke.sql` (the newest at HEAD and at `origin/main` after `git fetch`, measured). Today is 2026-12-20, so use `202612xx...` values ordered ts1 < ts3, re-check right before each push; `migration-policy.yml` refuses a backdated file `[CITED: 285.1 RESEARCH, Pattern 5]`.
- **Rollbacks** live in `supabase/migrations/down/<ts>-rollback.sql`: `BEGIN; SET LOCAL lock_timeout = '5s'; <reverse statements>; <verify DO>; COMMIT;`, a header warning ("APPLYING THIS FILE REOPENS ..."), the marker-query reminder, and the note that the ledger row stays. Model: `down/20261211120000-rollback.sql` (read in full). PR-1 rollback: `DROP FUNCTION` plus a verify; PR-3 rollback: `GRANT SELECT ON TABLE ... TO authenticated` on both tables (restores today's state) plus a verify. They are invisible to `schema:functions` and to VAC-04 (both read top-level `*.sql` only).
- **`supabase/schema/functions/`**: run `npm run schema:functions` in PR-1 and commit the new `<fn>.sql` (`@generated`, never hand-edited); `npm run schema:functions:check` must pass. PR-3 changes no function. Do not touch `supabase/schema/baseline.sql` in either PR.
- **Baseline carried-migrations marker.** `supabase/schema/baseline-carried-migrations.txt` currently ends at `20261211120000_anon_dollar_columns_revoke.sql` [VERIFIED: last line]. The two new migrations are NOT carried until the post-apply re-dump; until then the local-stack lane REPLAYS them on top of the dump (D-F) and `baseline-content-drift-check.mjs` prints `awaiting-redump` for the new function (Phase 279). The re-dump PR is pre-authorised (MEMORY) and must regenerate the marker in the same commit; plan one after each PROD apply. The grant change is not a function body, so it is invisible to the content-drift check; the dump will show column-level `authenticated` grants after the re-dump.
- **VAC-04.** A shipped precedent: `supabase/migrations/20261209150000_refresh_snapshot.sql` creates two NEW functions with a plain `CREATE FUNCTION` (`:250` comment "Plain CREATE FUNCTION, not OR REPLACE: the name is new, so a collision fails loud."; `:254` `CREATE FUNCTION public.capture_refresh_snapshot(`; `:331` `CREATE FUNCTION public.restore_refresh_snapshot(`) and carries zero `prod-body-ack` lines [VERIFIED: `grep -ac prod-body-ack` printed `0` on that file]. So PR-1, which also creates a name absent from PROD, needs no `prod-body-ack`. The mechanism is described in the `scripts/prod-body-drift-check.sh` header (a name measured absent in PROD is treated as a new function `[CITED: header, lines 90-116]`), but that text records a past defect, so the shipped migration is the evidence. If PR-1 instead replaced an existing body it would need the ack. Use plain `CREATE FUNCTION` (not `OR REPLACE`) so a name collision fails loud.
- **SECDEF hardening the migration-reviewer checks (the function):** `SET search_path = public, pg_temp`; every object schema-qualified; `REVOKE ALL ... FROM PUBLIC, anon` then `GRANT EXECUTE ... TO authenticated, service_role` (the default-privilege `anon` grant, `baseline.sql:21804`, is why `PUBLIC` alone is not enough); `STABLE`; no dynamic SQL; no `SET ROLE`; a catalogue self-check (`prosecdef`, `provolatile = 's'`, `'search_path=public, pg_temp' = ANY (proconfig)`, one overload, `has_function_privilege` true for the two roles and false for `anon`, and no `PUBLIC` ACL entry via `aclexplode(COALESCE(proacl, acldefault('f', proowner)))` as in `20261110150000` STEP 3). It must not assert pre-existence of the function or read rows.
- **SECDEF census:** none found. No test under `src/__tests__`, `scripts` or `.github` enumerates SECURITY DEFINER functions or their grants. The coverage that touches a new function is: `src/__tests__/database-types-functions-have-schema-files.test.ts` (each `Functions` entry of `database.types.ts` needs a schema file; MIN_DECLARED 80), the schema-snapshot `--check`, VAC-08 (`test-db-drift`: repo ledger and function bodies against shared TEST after the apply) and `baseline-content-drift`. A hand-written `Functions` entry for the new RPC in `src/lib/database.types.ts` (PR-2) is required for the typed `supabase.rpc("<fn>", { p_strategy_ids })` call, in the shape of the `get_published_trade_venues` entry at `:4141`.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Column list for the re-grant | A typed literal list | `pg_attribute` derivation (`20261022120000` idiom) | Typed lists fail on the pg-lane (42703) and drift on TEST/PROD |
| Batch read RPC shape | A new pattern | `get_published_trade_venues(uuid[])` (`RETURNS TABLE`, `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `SET search_path = public, pg_temp`) | Same trust-boundary idiom the repo already reviews |
| RPC payload validation and failure posture | An ad-hoc `try/catch` | The `readPublishedTradeVenues` idiom (array check, malformed count, console first then Sentry once per call, `null` on failure) | Fail-soft but loud, one distinguishable "unavailable" answer |
| Paging a list past `max_rows` | A manual loop | `readAllPages` / `src/test/helpers/postgrest-pages.ts` `createPostgrestPages` for tests | Phase 277 contract: a failed page is an error, never a partial list |
| Published predicate | `.eq("status","published")` | `withPublishedOnly` | eslint `quantalyze/no-raw-published-predicate` |
| Signed-in test persona (live) | A hand-built JWT | `createTestUser` + `signInAsTestUser` (`src/lib/test-helpers/live-db.ts`) | Real PostgREST path, role `authenticated` |
| Signed-in persona (SQL gate) | `GRANT <role> TO CURRENT_USER` or a refused-EXECUTE call under `SET ROLE` | `set_config('request.jwt.claims', ...)` + `SET LOCAL ROLE authenticated` for a role that HOLDS the privilege | The interim supautils rule |
| Proving a gate arm can fail | A manual neuter only | `RED-UNDER-M` twins run by `scripts/mutation-runner`, plus a byte-backup neuter for TS and live arms | Floors ratchet on the runner's count |
| Static source scanner | A new walker | The `anon-strategies-projection.test.ts` helpers (`selectArgAfter`, `topLevelItems`, `stripComments`, `strategiesHolders`) | Already calibrated against comment traps |

**Key insight:** every control this phase needs already has a house mechanism. The work is fitting three PRs into those mechanisms without leaving one census silently stale.

## Runtime State Inventory

Not a rename or refactor phase. The categories that apply to a grant change:

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | None. No row of any table changes. | None |
| Live service config | PROD and TEST ACLs on `public.strategies` and `public.strategy_analytics` (PR-3) and one new function (PR-1), applied on merge (`apply-test` then PROD). | Migration (code). After each apply, read the grants and function posture on PROD through the MCP, marker query first, never from this file. Then the re-dump PR. |
| OS-registered state | None: no cron or scheduler names the four columns. | None |
| Secrets/env vars | None new. The readers use the cookie client; no service key is added to a page. | None |
| Build artifacts | `supabase/schema/functions/<fn>.sql` (regenerated in PR-1), `supabase/schema/baseline.sql` and the carried-migrations marker (stale until the re-dump, `awaiting-redump`), `src/lib/database.types.ts` (hand edit in PR-2). | `npm run schema:functions` in PR-1; re-dump after each PROD apply; types edit in PR-2. |

## Common Pitfalls

### Pitfall 1: A wildcard read is a 42501 outage at PR-3, not a "silent NULL"
**What goes wrong:** the edit page, My Strategies and Compare return an error for the whole select.
**Why it happens:** `*` expands to every column and a column the role lacks is refused. 170.6.1.1 measured this for `anon` on the local stack (the census header: "a HEAD count expands a wildcard against the column grants too (measured on the simulated revoke: HTTP 401)"; the 285.1 census header: "a `select(\"*\")` ... fails with 42501"). **Conflict to surface (Rule 7):** `src/lib/sec-005-api-keys-projection.test.ts` says a wildcard on `api_keys` "will silently return NULL for those columns ... not an error". The two repo records disagree; the 285.1 measurement is newer and concerned `strategies`.
**How to avoid:** treat the 42501 reading as authoritative and re-measure for `authenticated` in Wave 0 (the simulated revoke).
**Warning signs:** a page that renders its unreadable arm for an owner with live strategies.

### Pitfall 2: Three existing gate arms turn RED at PR-3
K1 and both KEEP 1 arms (see item 4). The failure appears on the `sql-tests` local-stack lane, which replays PR-3's migration, not on the pg-lane.

### Pitfall 3: A typed column list in the migration
Fails with 42703 on the pg-lane stand-ins and drifts on real databases. Derive from `pg_attribute`; keep the self-check relative or true-by-construction (Pitfall 3b of 285.1: an absolute check such as "service_role can read all four" aborts the apply on a lane that carries no grants; the gate owns the absolute reading).

### Pitfall 4: A column-REVOKE twin is a silent no-op while a table-level grant stands
Fixture 10 does `GRANT ALL ON strategies TO anon, authenticated, service_role`, and fixture 45 grants table-level on `strategy_analytics`. A twin `REVOKE SELECT (col) ON ... FROM authenticated` does nothing until the lane has applied PR-3's migration. List it last in the gate's setup, and see the twin bite under the runner before trusting it.

### Pitfall 5: `anon` EXECUTE through default privileges
Revoke from `PUBLIC` AND `anon`. Include fixture 07 in the gate so the arm is not vacuous; read it by `has_function_privilege`, never by a refused call.

### Pitfall 6: Visibility drift between `aum` and the blobs
`analytics_read` has no org arm. Mirror the two visibilities separately, and test an org-member-allocator persona if the org arm is kept.

### Pitfall 7: The attestation `EXISTS` is not part of the approval rule
Copy the `profiles` half of Phase 204 STEP 1 only.

### Pitfall 8: PostgREST `max_rows` on the RPC result and on id lists
Chunk at most 500 ids in the helper; a list of 1000-plus strategies would otherwise lose figures silently. `[ASSUMED]` that `max_rows` caps RPC set results; the helper's unit test should include a 501-id boundary regardless.

### Pitfall 9: VAC-04 on a new function
A function absent from PROD is "new" and needs no ack; a replaced body does. Do not add an ack pragma for a new function.

### Pitfall 10: The `strategiesOwner` and discovery fixture entries are byte-pinned
`StrategyTable.default-mounts.test.tsx` pins `innerHTML`; the aum value must arrive as a prop so the entries do not move. The `/browse` entry already moved in 285.1 and stays.

### Pitfall 11: `STRATEGY_PUBLIC_COLUMNS_ARR` is not the owner projection
The owner needs `api_key_id`; the anon list lacks it. Define a separate owner/authenticated projection constant (31 columns) rather than reusing the anon list and then adding by hand.

### Pitfall 12: A future `ADD COLUMN` is unreadable to every signed-in user after PR-3
Intended. The sweep arm and its remedy text must name the fix, and the CHANGELOG entry must say so for the next phase.

## Code Examples

### The persona idiom (SQL gate)
```sql
-- Source: supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql:362-367 [VERIFIED]
PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
-- ... statements as that user ...
RESET ROLE;
```

### Refusal arm shape (state recorded in the handler, asserted after RESET ROLE)
```sql
-- Source: supabase/tests/test_anon_dollar_columns_revoke.sql ARM B1 [VERIFIED by read]
SET LOCAL ROLE authenticated;   -- for PR-3's arm, with a non-owner persona's claims set first
v_state := NULL; v_sqlstate := NULL; v_msg := NULL;
BEGIN
  PERFORM aum FROM public.strategies LIMIT 1;
EXCEPTION WHEN OTHERS THEN
  v_state := 'denied'; v_sqlstate := SQLSTATE; v_msg := SQLERRM;
END;
RESET ROLE;
IF v_state IS DISTINCT FROM 'denied' OR v_sqlstate IS DISTINCT FROM '42501' OR v_msg NOT LIKE '%strategies%' THEN
  RAISE EXCEPTION 'TEST FAILED (AB1): ...';
END IF;
```

### The anon-EXECUTE arm (catalogue, never a call)
```sql
IF has_function_privilege('anon', to_regprocedure('public.read_strategy_dollar_figures(uuid[])'), 'EXECUTE') THEN
  RAISE EXCEPTION 'TEST FAILED (X1): anon can EXECUTE the dollar read function ...';
END IF;
-- RED-UNDER-M twin (sql step): GRANT EXECUTE ON FUNCTION public.read_strategy_dollar_figures(uuid[]) TO anon
```

### Typed RPC call in the helper (types entry modelled on `database.types.ts:4141`)
```typescript
// Source shape: src/lib/queries.ts:1968 (readPublishedTradeVenues), adapted [VERIFIED by read]
const { data, error } = await supabase.rpc("read_strategy_dollar_figures", { p_strategy_ids: chunk });
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `anon` table-level SELECT on both tables | Column-level SELECT, default-deny for new columns | 170.6.1.1 (2026-10-15), 243, 285.1 (2026-12-14) | A column REVOKE bites; new columns are hidden until granted |
| `authenticated` table-level SELECT (this phase's subject) | Column-level SELECT minus the four, plus a gated function | 297 (this phase) | New columns need an explicit `authenticated` grant, enforced by a sweep arm |
| Content drift red on any uncarried function | `awaiting-redump` | Phase 279 | PR-1 is not red on baseline drift |

**Deprecated/outdated:** the TODOS wording "and EXECUTE on the function" for `fetch_strategy_lazy_metrics` (no longer true since 285.1); `getMyStrategies` and `getPortfolioStrategies` (no caller).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | PostgREST applies `max_rows` (1000 locally) to set-returning RPC results as well as table reads | Pattern 1, Pitfall 8 | If it does not, chunking is harmless; if it does and the helper does not chunk, figures are silently lost past 1000 ids |
| A2 | The Pattern 1 function sketch (including `LEFT JOIN`, the `CASE` blob gating and the org arm) is correct as written | Pattern 1 | The planner must run it on the pg-lane and the local stack; this research did not execute it |
| A3 | A wildcard select as `authenticated` fails 42501 under column grants exactly as it does for `anon` (measured for `anon` in 170.6.1.1) | Pitfall 1 | If PostgREST returns NULLs instead, the failure mode is a silent NULL aum, which is worse for the owner edit page; Wave 0's simulated revoke settles it |
| A4 | The proposed pg-lane setup lists (fixtures 01, 02, 03, 07, 10, 12, 28, 45, 48 plus migrations) apply cleanly and make every arm "RED without the migration" | SQL gate conventions | Adjust the list until the runner prints N/N biting; the org arm needs its own fixture |
| A5 | A hand-written `database.types.ts` `Functions` entry is enough for the typed `.rpc()` call and the DEAD-05 test | Migration conventions | If the typed client rejects the call, add the entry's `Args`/`Returns` exactly as for `get_published_trade_venues` |
| A6 | Deleting `getMyStrategies` and `getPortfolioStrategies` is acceptable (no non-test caller exists) | Census A7, A8 | If the founder wants the code kept, narrow it to explicit lists instead and keep its `READER_CLASSES` row |
| A7 | `canViewAum` should not delegate to the function | Predicate parity | If delegating is preferred, the parity pin is still needed for the factsheet's own tests |
| A8 | The org arm of the visibility mirrors `strategies_org_read` and matters only if PROD holds a strategy with `organization_id` set and an approved-allocator org member who is not the owner | Pattern 1 | If PROD has none, the arm can be dropped to cut setup cost (Open Question 1) |
| A9 | The re-dump PR after each PROD apply is pre-authorised for these two migrations (MEMORY: "Re-dumps pre-authorized") | Migration conventions | If not, the planner schedules a founder step |
| A10 | A `LANGUAGE sql` function body is name-resolved at CREATE (`check_function_bodies` on), so PR-1's apply needs `organization_id`, `is_org_member`, the profiles columns and the four columns on every lane that applies it | SQL gate conventions | If wrong, the setup list is smaller; if right and ignored, every arm scores NO-IDENTITY |
| A11 | A table-level `REVOKE SELECT` also strips that role's column-level SELECT | Pattern 3 | The postcondition catches it either way; only the explanation changes |
| A12 | supabase-js sends no representation request for an insert or update without `.select()` | Census B | If wrong, `StrategyForm`'s update would need SELECT on the returned columns after PR-3; the live owner-edit arm settles it in Wave 0 |
| A13 | `captureToSentry` and the other imports of the helper are safe in the client bundle | Pattern 2 | Read `src/lib/sentry-capture.ts` imports (one import, `./seam-redaction`); a bundler check or a unit import under the client project confirms |

## Open Questions (RESOLVED)

1. **Keep the org arm of the visibility predicate?**
   - What we know: `strategies_org_read` lets an org member read an org strategy row (including `aum`) even when it is unpublished; `analytics_read` does not. CONTEXT says the planner re-measures both policies and mirrors "published, or the org arm". The pg-lane has no `is_org_member` nor `strategies.organization_id`, so mirroring it costs a fixture.
   - What's unclear (a PROD fact the orchestrator can measure, marker first): whether any `strategies` row carries a non-null `organization_id` and whether `organization_members` holds any row for an approved allocator who is not that strategy's owner.
   - Recommendation: if both are zero, keep the arm anyway only if the founder wants exact policy parity; otherwise drop it and record the decision. If non-zero, keep it.
   - **RESOLVED (CONTEXT § Mechanism, visibility arm, 2026-12-20):** dropped. PROD measured through the MCP (marker first): 0 `organizations`, 0 `organization_members`, 0 strategies with `organization_id`. The function has no organisation arm (plans 01 and 02).

1b. **FOUNDER-ROUTE (CONTEXT: "stop and route it to the founder; do not decide it").** The admin match queue shows `strategies.aum` to an admin who may be neither the strategy's owner nor an allocator: `src/lib/admin/match.ts:177-180` reads `aum` and `max_capacity` through the service role and `src/components/admin/CandidateDetail.tsx:117` renders `fmtUsd(strategy?.aum)`; the route `src/app/api/admin/match/[allocator_id]/route.ts` is admin-gated. 194 D-12 ("Admin gets the rule, no AUM") says an admin who is neither allocator nor owner sees no AUM. It is a service-role read, so PR-3 does not touch it and this research did not change it. Whether the admin match queue is MEANT to show AUM (an operator surface for matching) is a founder ruling; carry it in the handback, do not decide it in a plan.
   - **ROUTED to the founder (CONTEXT § Known limits).** No plan changes it; plans 10 (its service-role census exemption names the question), 11, 16 and 17 carry it in their handback notes.

2. **Function name, `p_with_blobs` flag, array cap.** Recommended `read_strategy_dollar_figures(p_strategy_ids uuid[], p_with_blobs boolean DEFAULT false)`; planner's discretion per CONTEXT. A 1000-id cap raised from a `plpgsql` body is optional hardening.
   - **RESOLVED (plan 01, Claude's Discretion):** `read_strategy_dollar_figures(p_strategy_ids uuid[])`, `LANGUAGE sql`, no `p_with_blobs` flag and no array cap. The helper asks PostgREST for `strategy_id, aum` only (vertical filtering on the table-returning rpc), so the blobs never cross the wire, and it chunks at 500 ids (plan 06).

3. **PROD facts the repo cannot give.** The current ACL of `authenticated` on both tables at apply time (CONTEXT measured 32/32 and 37/37 table-level SELECT on 2026-12-20), whether any column-level `authenticated` grant exists on either table, and whether any PUBLIC grant exists. The PR-3 self-check is built to be correct without these, but the orchestrator should re-read them (marker query first) immediately before PR-3 is reported, not trust the 2026-12-20 reading.
   - **RESOLVED (plan 16 Task 3):** PROD's `authenticated` ACL on both tables, its column-level grant counts, any PUBLIC grant and the ledger tip are re-read through the Supabase MCP (marker first) immediately before PR-3 is reported; plan 17 reads the post-apply shape.

4. **Delete or narrow `getMyStrategies` and `getPortfolioStrategies`.** Recommendation: delete both with their tests and their `READER_CLASSES`/`functionBody` references (`phase-149-my-strategies-parity.test.ts`); a planner decision under Rule 3.
   - **RESOLVED (plan 09): narrow, not delete.** Measured: 14 test files reference `getMyStrategies` (seven in code); deleting it breaks the DBACC-04 owner-read pin's invariant, the anon census calibration and the `OwnerRow` compile guard. Narrowing touches one select and one census pin each. The caller count is re-measured in the task.

5. **Wizard `aum` merge position.** Inside `readLatestWizardDraft`, once the draft id is known (single-source pin). Whether the merge precedes the composite membership probe has no effect on the result.
   - **RESOLVED (plan 08):** the merge sits inside `readLatestWizardDraft`, the single-sourced read, once the draft id is known; a failed or partial gated read throws there, the same posture as its unknowable-membership throw.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Docker daemon | local-stack lane (`sql-tests`, live-DB lane, `e2e-seeded`) | ✓ (CLI present; daemon not started in this session) | Docker 29.9.2 | — |
| Supabase CLI | local-stack lane | ✓ | 2.84.2 | — |
| pg-lane PostgreSQL binaries | mutation runner | ✓ | Homebrew `postgresql@16` bin dir (`scripts/pg-lane/run.sh --print-pgbin`) | — |
| psql | lanes | ✓ | Homebrew | — |
| Node / npm | vitest, scripts | ✓ | Node v24.24.0 (CI pins 22) | — |

**Missing dependencies with no fallback:** none.
**Reminder:** after any local-stack use, `scripts/local-stack/run.sh down` then `--assert-teardown` (MEMORY: Docker cleanup); put that line in every brief that boots it.

## Validation Architecture

`workflow.nyquist_validation` is `true` in `.planning/config.json` (measured), so this section is required.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest (unit, census, live-DB lane) plus PL/pgSQL gates on the pg-lane (`sql-mutation`) and the local stack (`sql-tests`) |
| Config file | `vitest.config.ts`, `vitest.livedb.config.ts`; `scripts/mutation-floors.mjs` for floors |
| Quick run command | `npx vitest run src/lib/anon-strategies-projection.test.ts src/lib/signed-in-dollar-census.test.ts src/lib/factsheet/viewer-aum.parity.test.ts src/lib/dollar-figures.test.ts` |
| Full suite command | `npm test`, `npm run typecheck`, `npm run lint`, `node scripts/mutation-runner/run.mjs` (full, exit 0), the `sql-tests` lane |

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| DOLLAR-01 / SC-1 | No signed-in reader names, wildcards, filters on or returns the four columns (alias, cast, embed resolved) | static census | `npx vitest run src/lib/signed-in-dollar-census.test.ts` | ❌ Wave 0 |
| DOLLAR-01 / SC-1 | Alias, cast and embedded-blob fixtures are RED on the current census | static (RED fixtures) | same file plus `anon-strategies-projection.test.ts` | ❌ Wave 0 (closes `[285.1-CENSUS-ALIAS-BLOB]`) |
| DOLLAR-01 / SC-1 | Every changed reader returns the same rows and the merged `aum` for owner and allocator | unit | `npx vitest run` over the E-list tests | ✅ (edit) / ❌ helper test |
| DOLLAR-01 / SC-1 | Helper chunks ids at 500, dedupes, validates the payload, returns null on failure, never uses the admin client | unit | `npx vitest run src/lib/dollar-figures.test.ts` | ❌ Wave 0 |
| DOLLAR-01 / SC-1 | Simulated PR-3 revoke on the local stack: `sql-tests`, `frontend-live-db-lane` and `e2e-seeded` behaviour stay green | integration (manual, 285.1 plan 04 precedent) | `scripts/local-stack/run.sh up`, apply a scratch revoke with `psql -X -v ON_ERROR_STOP=1`, run the lanes, then `run.sh down` and `--assert-teardown` | ❌ Wave 0 task |
| DOLLAR-01 / SC-2 | Function returns all four to owner (draft and published) and to an approved allocator (published); no row for every negative persona; no row for an invisible id | SQL gate (PR-1) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_<fn_slug>.sql` (diagnostic, exit 2 by design: read `arms:` and `biting:`) | ❌ Wave 0 |
| DOLLAR-01 / SC-2 | Parity: 54-row truth table in SQL and in `canViewAum`, and the text pin | SQL gate + vitest | gate above plus `npx vitest run src/lib/factsheet/viewer-aum.parity.test.ts` | ❌ Wave 0 |
| DOLLAR-01 / SC-2 | `anon` cannot EXECUTE (catalogue); `authenticated` and `service_role` can | SQL gate (PR-1) | same | ❌ Wave 0 |
| DOLLAR-01 / SC-2 | Non-owner non-allocator persona is refused 42501 on each of the four columns, and still reads a neighbour column on each table | SQL gate (PR-3) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_authenticated_dollar_columns_revoke.sql` | ❌ Wave 0 |
| DOLLAR-01 / SC-2 | `authenticated` holds no table-level SELECT; default-deny sweep over every other column (non-empty guard); exemption integrity (5a/5b ported to both tables); `service_role` keeps all four | SQL gate (PR-3) | same | ❌ Wave 0 |
| DOLLAR-01 / SC-2 | The three rewritten arms (K1, two KEEP 1) are green and their twins still bite | SQL gate (PR-3) | runner `--file` on each of the three files | ✅ (edit) |
| DOLLAR-01 / SC-2 | A signed-in owner (real PostgREST path) edits and re-reads `aum` after the revoke; a signed-in non-allocator non-owner is refused the four columns | live (local stack) | `npm run test:live-db -- src/lib/authenticated-dollar-live-probe.test.ts` (A7 of 285.1: the positional filter narrows the derived corpus, else run the whole lane) | ❌ Wave 0 |
| DOLLAR-01 / SC-3 | `migration-reviewer` and `rls-policy-auditor` clean on PR-1 and PR-3; class-level text only | review | agents run by the main session before the PRs are reported | — |
| DOLLAR-01 / SC-4 | PROOF-01: each gate RED on neutered or pre-fix code with its named arm first, restored from a byte backup, GREEN | recorded in plan SUMMARY | neuter, run, `cp` back, `cmp`, run | — |

### Sampling Rate
- **Per task commit:** the quick run plus `npm run typecheck`.
- **Per PR:** full vitest suite, `npm run lint`, `node scripts/lint-sql-gates.mjs`, the app-guc lint pair, the two migration lints, `npm run schema:functions:check`, `node scripts/baseline-content-drift-check.mjs`; one FULL mutation run for each migration PR; the local-stack lanes for PR-2 (against the PR-1 replay) and PR-3 (against the PR-3 replay).
- **Phase gate:** CI green bound to the head SHA with the expected check count; after each PROD apply read the grants and the function posture on PROD through the MCP (marker query first); PR-3 opens for merge only after PR-2's Vercel production deployment is READY on its merge SHA.

### Wave 0 Gaps
- [ ] `supabase/tests/test_<fn_slug>.sql` and any pg-lane fixture its measured setup needs (covers SC-2 function side)
- [ ] `supabase/tests/test_authenticated_dollar_columns_revoke.sql` (covers SC-2 grant side) and the K1 / KEEP 1 rewrites
- [ ] `src/lib/dollar-figures.ts` and its test; `src/lib/signed-in-dollar-census.test.ts`; the extended `anon-strategies-projection.test.ts` RED fixtures
- [ ] `src/lib/factsheet/viewer-aum.parity.test.ts` (54 rows)
- [ ] `src/lib/authenticated-dollar-live-probe.test.ts` (owner edits `aum`, non-owner refused) using `signInAsTestUser`
- [ ] The simulated PR-3 revoke recorded in the PR-2 SUMMARY before PR-2 is reported (what the static census cannot prove: dynamic names, helper-built lists, a wildcard hidden behind a type cast)
- [ ] Census moves (floors, parser pins, `lint-sql-gates` count, `ci.yml` sentinel floors, lineage doc), each set from a printed figure after being seen RED at the old value

## Security Domain

`security_enforcement` is absent from `.planning/config.json` (so enabled); this phase is an access-control change.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | Supabase Auth unchanged |
| V3 Session Management | no | cookie session unchanged |
| V4 Access Control | **yes** | Column ACL (the only column control), SECURITY DEFINER function with `auth.uid()` owner and approval predicate, pinned `search_path`, explicit EXECUTE grants |
| V5 Input Validation | yes (low) | `p_strategy_ids uuid[]` typed; chunk and cap length; no dynamic SQL |
| V6 Cryptography | no | none |
| V8 Data Protection | **yes** | Dollar-valued figures leave the database only to the owner or an approved allocator |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| A signed-in non-owner non-allocator reads the four columns directly (class: any authenticated select naming or wildcarding them) | Information disclosure | PR-3 column grants minus the four, proven by catalogue and behavioural gate arms |
| The function answers "refused" differently from "does not exist" (existence or authorisation oracle) | Information disclosure | Same empty answer (no row) for both; never raise on either; gate arms compare both cases |
| A SECURITY DEFINER body with a mutable `search_path` | Elevation of privilege | `SET search_path = public, pg_temp`, schema-qualified objects, `migration-reviewer` check |
| The function is callable by `anon` or `PUBLIC` through default privileges | Elevation of privilege | `REVOKE ALL ... FROM PUBLIC, anon`; catalogue arm and a twin that grants it back |
| A reader still names a column at revoke (outage) | Denial of service | Readers-first order, standing census, simulated revoke, live probe |
| Predicate drift between `canViewAum` and SQL | Tampering / repudiation | 54-row parity pin in both languages plus the text pin |
| An allocator enumerates every published strategy's `aum` in one call | Information disclosure | Intended by rule (194 D-22: allocators see AUM); bounded by the id-array cap; no new exposure |
| The revoke widens (loses `service_role` or INSERT/UPDATE for `authenticated`) | Denial of service | Relative before/after snapshot in the migration plus gate KEEP arms |
| A later `ADD COLUMN` silently unreadable (or, if someone re-adds a table-level grant, silently readable) | Tampering | Sweep arm with exemption integrity; table-level-SELECT arm |
| The rollback reopens the leak | Information disclosure | Rollback header warning, manual and off the auto-apply path (285.1 model) |
| Class-level text rule broken in tracked files | Information disclosure | Review check on the diff; no working request shape in code comments, SUMMARYs or CHANGELOG |

## Sources

### Primary (HIGH confidence, read in this session)
- `297-CONTEXT.md`, `.planning/REQUIREMENTS.md` (DOLLAR-01), `.planning/ROADMAP.md` Phase 297, `.planning/STATE.md` (head), `.planning/config.json`, `TODOS.md` entries `[285.1-AUTHENTICATED-DOLLAR-READ]` and `[285.1-CENSUS-ALIAS-BLOB]`, `.planning/research/v1.25-CODEBASE-RESEARCH.md` (grep).
- 285.1 precedent: `285.1-RESEARCH.md` (full), `285.1-REVIEW.md` (WR-01), `285.1-SECURITY.md` (threat table), `285.1-07-SUMMARY.md`, `285.1-09-SUMMARY.md`, `285.1-04-SUMMARY.md` (simulated revoke), `supabase/migrations/20261211120000_anon_dollar_columns_revoke.sql` (full), `supabase/migrations/down/20261211120000-rollback.sql`, `supabase/tests/test_anon_dollar_columns_revoke.sql` (full), `test_strategies_anon_grants.sql` (full), `test_strategy_analytics_anon_grants.sql` (KEEP 1 and header), `supabase/migrations/20261022120000_strategies_anon_api_key_id_revoke.sql`.
- `supabase/schema/baseline.sql` (table definitions, grants, default privileges, three policies, `profiles` columns, `strategy_analytics_strategy_id_key`), `supabase/schema/baseline-carried-migrations.txt` (last line), `supabase/schema/functions/*.sql` (function sweep), `supabase/migrations/20261110150000_intro_path_authz_hardening.sql`, `20260409212457_fix_organization_rls_recursion.sql`, `20260420103151_api_keys_last_429_at_grant.sql`.
- `src/lib/factsheet/viewer-aum.ts`, `src/lib/approval.ts`, `src/lib/queries.ts` (reader bodies, `readPublishedTradeVenues`), `src/lib/wizard/draft-query.ts`, `src/lib/constants.ts`, `src/lib/anon-strategies-projection.test.ts` (full), `src/lib/sec-005-api-keys-projection.test.ts` and `sec-005-live-probe.test.ts` (headers), all reader files in the census table, `analytics-service/services/db.py`, `scripts/pg-lane/fixtures/*` (01, 02, 10, 28, 43, 46, 48 and listing), `scripts/mutation-floors.mjs` (symbols), `scripts/prod-body-drift-check.sh` and `scripts/baseline-content-drift-check.mjs` (headers).

### Secondary (MEDIUM confidence)
- Source-text scanners written for this research (session scratchpad, not committed) over `src/`; their output was spot-checked against the files cited. A scanner reads text, so the dynamic-name caveat applies.

### Tertiary (LOW confidence, `[ASSUMED]`)
- PostgREST `max_rows` on RPC results (A1); a wildcard as `authenticated` failing with 42501 rather than returning nulls (A3).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH. No new dependency.
- Reader census: HIGH for the named, wildcard and embed sites (each read); MEDIUM for "nothing else" because the scanners read source text.
- Grant, policy and predicate facts: HIGH (read from the dump and the migration).
- Gate machinery and census list: HIGH for what moves; MEDIUM for the exact pg-lane setup lists (UNMEASURED).
- Pitfalls: HIGH, each traced to a line.

**Research date:** 2026-12-20
**Valid until:** 2026-12-27 (fast-moving repo: re-read the newest migration timestamp, the floors by symbol and `SENTINEL_FLOOR` at plan time, never from this file)
