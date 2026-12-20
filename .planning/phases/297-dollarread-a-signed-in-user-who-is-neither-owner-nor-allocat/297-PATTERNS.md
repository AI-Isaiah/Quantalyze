# Phase 297: DOLLARREAD - Pattern Map

**Mapped:** 2026-12-20
**Files analyzed:** 27 (new or modified, grouped by PR: 5 in PR-1, 15 in PR-2, 7 in PR-3)
**Analogs found:** 27 / 27 (25 exact or role-match, 2 partial: see "No Analog Found")

Every path named in this file was checked with `git ls-files --error-unmatch` (tracked source, no install or runtime mirror), including the fixtures, `constants.ts`, `approval.ts`, `queries.ts`, `sentry-capture.ts` and the rollback siblings.
Line anchors were taken from `grep -n` on anchor strings in the worktree at the mapped date; `plan-anchor-verify` re-resolves them, so the planner re-reads a range before editing it.

**Reconciling CONTEXT and RESEARCH (read this first).**
- CONTEXT settled the visibility arm AFTER research: the function has **no organisation arm** (owner in any status; approved allocator for `status = 'published'` only). The RESEARCH Pattern 1 sketch still carries `is_org_member(...)` and `s.organization_id`. **Follow CONTEXT.** Dropping the arm also removes RESEARCH's "setup BLOCKER" for PR-1 (the pg-lane has neither `is_org_member` nor `strategies.organization_id`), so no new pg-lane fixture is needed for the org arm.
- `analytics_read` is `published OR owner`, so the three blobs and `aum` now follow the same visibility under the CONTEXT rule (published for the allocator arm, owner in any status). The RESEARCH Pitfall 6 split between `aum` and the blobs disappears with the org arm.
- RESEARCH Pitfall 1 records a repo conflict: `sec-005-api-keys-projection.test.ts` says a revoked-column wildcard returns NULL, the 285.1 census header says it fails 42501. Treat 42501 as authoritative and re-measure for `authenticated` in the Wave 0 simulated revoke (RESEARCH A3).

## File Classification

### PR-1 (migration alone: the gated read function)

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `supabase/migrations/<ts1>_<fn_slug>.sql` | migration (SECDEF batch read function + catalogue self-check) | request-response (batch read by id array) | `supabase/migrations/20261019120000_get_published_trade_venues.sql` | exact (shape) + `20261209150000_refresh_snapshot.sql` (anon revoke + verify) |
| `supabase/migrations/down/<ts1>-rollback.sql` | migration (rollback) | batch | `supabase/migrations/down/20261211120000-rollback.sql` (also `down/20261019120000-rollback.sql`, same function-drop shape, not excerpted) | role-match |
| `supabase/schema/functions/<fn_slug>.sql` | generated snapshot | transform | `supabase/schema/functions/get_published_trade_venues.sql` (`npm run schema:functions`) | exact (generated, never hand-edited) |
| `supabase/tests/test_<fn_slug>.sql` | test (SQL gate, function arms + 54-row parity) | request-response (persona calls) | `supabase/tests/test_contact_requests_insert_intro_authz.sql` (personas) + `supabase/tests/test_get_published_trade_venues.sql` (function catalogue arms) | exact (composite of two) |
| `scripts/mutation-floors.mjs`, `ci.yml` sentinel floors, parser and floor pins (`src/__tests__/mutation-runner-floors.test.ts`, `mutation-annotation-parser.test.ts`, `lint-sql-gates.test.ts`, `gate-family-meta.test.ts`), `docs/sql-gate-lineage.md` (census moves for the PR-1 gate file) | config (census moves) | n/a | RESEARCH "Floors and censuses" list; method in `285.1-07-SUMMARY.md` | role-match |

### PR-2 (no migration: readers move onto the function)

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `src/lib/dollar-figures.ts` (new shared helper) | service/utility | request-response (chunked RPC, merge) | `readPublishedTradeVenues` in `src/lib/queries.ts:1950-2030` + `src/lib/compute-jobs-read.ts` (client passed in) + `chunk` in `src/lib/discovery/shared-account-partners.ts:138` | role-match (composite) |
| `src/lib/dollar-figures.test.ts` | test | request-response | `src/lib/queries.trade-venues.test.ts` (rpc recorder mock) | role-match |
| `src/lib/database.types.ts` (add one `Functions` entry) | config/types | n/a | `get_published_trade_venues` entry at `:4141-4147` | exact |
| `src/app/(dashboard)/discovery/[slug]/page.tsx` (mounts `StrategyTable` with the default `showAum`; derive `showAum` from the helper's `answered`) | component (RSC page) | request-response | `src/app/browse/[slug]/page.tsx:81` (`showAum={false}` with the 285.1 D-05 comment) | role-match |
| `src/lib/queries.ts` (`getStrategiesByCategory` signed-in lane `:773`, `:802`; delete or narrow dead `getMyStrategies` `:1326` and `getPortfolioStrategies` `:2222`) | service | CRUD read + merge | the same function's own venue merge `:848-858` | exact (self) |
| `src/app/(dashboard)/strategies/page.tsx` (`:564` wildcard) | component (RSC page) | CRUD read | `STRATEGY_PUBLIC_COLUMNS_ARR` projection idiom, `src/lib/constants.ts:243-277` | role-match |
| `src/app/(dashboard)/strategies/[id]/edit/page.tsx` (`:61` wildcard) | component (RSC page) | CRUD read | same explicit-list idiom | role-match |
| `src/app/(dashboard)/compare/page.tsx` (`:104-111` wildcard) | component (RSC page) | CRUD read | same explicit-list idiom | role-match |
| `src/app/api/strategies/draft/[id]/route.ts` (`:82` names `aum`) | route | request-response | `src/lib/wizard/draft-query.ts` `readLatestWizardDraft` | role-match |
| `src/lib/wizard/draft-query.ts` (`WIZARD_DRAFT_COLUMNS :94`, read `:191`) | service | CRUD read + merge | itself (single-source pin) | exact (self) |
| `src/lib/anon-strategies-projection.test.ts` (alias, cast, embed fixes; `[285.1-CENSUS-ALIAS-BLOB]`) | test (static census) | transform | itself | exact (self) |
| `src/lib/signed-in-dollar-census.test.ts` (new, or extend the file above) | test (static census) | transform | `src/lib/anon-strategies-projection.test.ts` helpers | exact |
| `src/lib/factsheet/viewer-aum.parity.test.ts` (new) | test (truth table) | transform | `src/lib/factsheet/viewer-aum.test.ts` `client()` stub `:160-197` | role-match |
| `src/lib/authenticated-dollar-live-probe.test.ts` (new in PR-2 with the function-path arms only; the 42501 refusal arms are added in PR-3, as 285.1 split absence arms from refusal arms) | test (live-DB lane) | request-response | `src/lib/anon-strategies-live-probe.test.ts` + `signInAsTestUser` in `src/lib/test-helpers/live-db.ts:222` | role-match |
| `src/lib/factsheet/viewer-aum.ts` (only if `canViewAum` delegates; CONTEXT leaves it open, RESEARCH recommends no) | utility | request-response | itself | exact (self) |

### PR-3 (migration alone: the authenticated grant change)

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `supabase/migrations/<ts3>_authenticated_dollar_columns_revoke.sql` | migration (grant change + catalogue self-check) | batch | `supabase/migrations/20261022120000_strategies_anon_api_key_id_revoke.sql` (derive from `pg_attribute`) + `20261211120000_anon_dollar_columns_revoke.sql` (before/after snapshot) | exact |
| `supabase/migrations/down/<ts3>-rollback.sql` | migration (rollback) | batch | `supabase/migrations/down/20261211120000-rollback.sql` | exact |
| `supabase/tests/test_authenticated_dollar_columns_revoke.sql` (new gate) | test (SQL gate) | request-response | `supabase/tests/test_anon_dollar_columns_revoke.sql` + sweep arms of `test_strategies_anon_grants.sql` | exact |
| `supabase/tests/test_anon_dollar_columns_revoke.sql` (rewrite arm K1) | test | request-response | itself `:223-241` | exact (self) |
| `supabase/tests/test_strategies_anon_grants.sql` (rewrite KEEP 1) | test | request-response | itself `:257-268` | exact (self) |
| `supabase/tests/test_strategy_analytics_anon_grants.sql` (rewrite KEEP 1) | test | request-response | itself `:214-227` | exact (self) |
| the same census files again for the PR-3 gate file and its new arms (each value read by symbol and set from a printed figure after being seen RED at the old one) | config (census moves) | n/a | RESEARCH "Floors and censuses" list; method in `285.1-07-SUMMARY.md` | role-match |

---

## Pattern Assignments

### `supabase/migrations/<ts1>_<fn_slug>.sql` (migration, SECDEF batch read)

**Primary analog:** `supabase/migrations/20261019120000_get_published_trade_venues.sql`
**Secondary analogs:** `20261209150000_refresh_snapshot.sql` (anon revoke, `has_function_privilege` verify), `20261110150000_intro_path_authz_hardening.sql` (the predicate), `20261211120000_anon_dollar_columns_revoke.sql` (header voice, ops warning, hardening notes).

**Function shape** (`20261019120000...:64-85`, `RETURNS TABLE` is the allow-list, alias-qualified columns so OUT names never shadow a source column):
```sql
CREATE FUNCTION public.get_published_trade_venues(p_strategy_ids uuid[])
RETURNS TABLE (strategy_id uuid, exchange text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.id, lower(k.exchange)
    FROM public.strategies s
    JOIN public.api_keys k ON k.id = s.api_key_id
   WHERE s.status = 'published'
     AND s.id = ANY(p_strategy_ids)
  ...
$$;
```
Use plain `CREATE FUNCTION`, not `OR REPLACE` (`20261209150000...:250` comment: "Plain CREATE FUNCTION, not OR REPLACE: the name is new, so a collision fails loud"). A new name needs no `prod-body-ack` (that migration carries zero).

**The approval predicate** (copy ONLY the `profiles` half; the `investor_attestations` `EXISTS` that follows it in `20261110150000...` is not part of `canViewAum`). `20261110150000_intro_path_authz_hardening.sql:44-48`:
```sql
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('allocator', 'both')
      AND (p.is_admin
           OR (p.role = 'allocator' AND p.allocator_status = 'verified')
           OR (p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status = 'verified'))
```
Visibility per CONTEXT (no org arm): `s.user_id = auth.uid()` (any status) OR (approved AND `s.status = 'published'`). Return no row (not NULLs) for both "not visible" and "not authorised" (RESEARCH Pattern 1: a missing row is unambiguous, NULL aum is a legitimate stored value). `strategy_analytics` is `UNIQUE (strategy_id)` so a LEFT JOIN cannot fan out.

**ACL (the load-bearing difference from the venues analog).** The venues migration only does `REVOKE ALL ... FROM PUBLIC` because it WANTS anon (`:93-94`). This function must also strip anon, because default privileges grant `anon` EXECUTE (baseline `:21804`). Copy the shape of `20261209150000...:443-451`, adjusting the grantees:
```sql
REVOKE ALL ON FUNCTION public.capture_refresh_snapshot(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.capture_refresh_snapshot(uuid, uuid)
  TO service_role;
```
For this phase: `REVOKE ALL ... FROM PUBLIC, anon;` then `GRANT EXECUTE ... TO authenticated, service_role;`.

**Catalogue-only self-check** (reads `pg_proc` and `has_*_privilege`, no table row; passes on schema-only TEST). Combine `20261019120000...:99-142` (secdef, pinned `search_path`, result shape, PUBLIC `aclexplode`) with `20261209150000...:487-502` (anon denied):
```sql
IF NOT COALESCE((SELECT 'search_path=public, pg_temp' = ANY(proconfig) FROM pg_proc WHERE oid = v_fn_oid), false) THEN
  RAISE EXCEPTION 'Migration <ts1>: ... missing SET search_path = public, pg_temp';
END IF;
IF has_function_privilege('anon', v_fn_oid, 'EXECUTE') THEN
  RAISE EXCEPTION 'Migration <ts1>: anon can EXECUTE ... (a SECURITY DEFINER function exposed through PostgREST)';
END IF;
IF EXISTS (SELECT 1
             FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
            WHERE p.oid = v_fn_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
  RAISE EXCEPTION 'Migration <ts1>: PUBLIC still holds EXECUTE on ...';
END IF;
```
Also assert `prosecdef`, `provolatile = 's'`, exactly one overload (`20261211120000...:295-324` shows the `pg_proc%ROWTYPE` form), and `pg_get_function_result` equals the exact `TABLE(...)` string. `lint-migration-data-dependence` refuses a data-reading `DO` that raises, and `lint-migration-role-switch` refuses `SET ROLE`; neither is present here.

**File frame:** `BEGIN; SET LOCAL lock_timeout = '5s'; ... COMMIT;` (`20261211120000...:126-127`), a header with the ops warning (merge applies to TEST then PROD with no human stop), "why this migration exists", "what is deliberately NOT changed" (no grant change on the two tables in PR-1), rollback pointer, and a `COMMENT ON FUNCTION` (`20261019120000...:87`). Class-level text only: no request shape that demonstrates the leak.

---

### `supabase/migrations/down/<ts1>-rollback.sql` and `<ts3>-rollback.sql`

**Analog:** `supabase/migrations/down/20261211120000-rollback.sql`

**Frame to copy** (`:1-45`, `:108-134`): header comment with "APPLYING THIS FILE REOPENS ..." warning, ledger-row note, marker-query reminder; then
```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
-- reverse statements
DO $verify$ ... RAISE EXCEPTION 'rollback <ts> failed: ...'; ... END $verify$;
COMMIT;
```
- PR-1 rollback: `DROP FUNCTION public.<fn>(uuid[], ...)` + `to_regprocedure(...) IS NOT NULL` verify.
- PR-3 rollback: `GRANT SELECT ON TABLE public.strategies TO authenticated;` and the same for `strategy_analytics` (restores today's table-level SELECT, `baseline.sql:21179`, `:21391`) + `has_column_privilege` verify on the four columns. State the reopening of the leak in the header.
- Both live under `down/`, so `schema:functions` and VAC-04 (top-level `*.sql` only) never read them.

---

### `supabase/migrations/<ts3>_authenticated_dollar_columns_revoke.sql` (migration, grant change)

**Primary analog:** `supabase/migrations/20261022120000_strategies_anon_api_key_id_revoke.sql` (derive the grant list from the catalogue)
**Secondary analog:** `20261211120000_anon_dollar_columns_revoke.sql` STEP 1 (before/after snapshot as sorted `role/table/column` strings)

**Derive, never type the list** (`20261022120000...:135-143`):
```sql
SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
  FROM pg_attribute a
 WHERE a.attrelid = v_rel AND a.attnum > 0 AND NOT a.attisdropped AND a.attname <> 'api_key_id';
IF v_cols IS NULL THEN RAISE EXCEPTION 'migration 20261022120000 failed: ...'; END IF;
EXECUTE format('GRANT SELECT (%s) ON TABLE public.strategies TO anon', v_cols);
```
Adapt: `REVOKE SELECT ON TABLE public.strategies FROM authenticated;` (table-level, because a column REVOKE under a table-level grant is a silent no-op, `20261211120000...:30-40`), then `GRANT SELECT (<derived list minus the four>) TO authenticated`, same for `strategy_analytics`. Exclusion is by name list, so the migration carries NO existence precondition on the four (RESEARCH "PR-3 precondition posture"); run the "authenticated cannot SELECT the four" postcondition only over names present in `pg_attribute` (the column-name overload of `has_column_privilege` raises 42703 on a missing column; use the `attnum` overload).

**Snapshot and relative check** (`20261211120000...:169-180` BEFORE, `:205-222` AFTER; copy the query verbatim, change the `NOT (r.rolname = 'anon' AND ...)` exclusion to `r.rolname = 'authenticated'` and the role list to `anon`, `service_role`, `authenticated`):
```sql
SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_before
  FROM (
    SELECT r.rolname || '/' || c.relname || '/' || a.attname AS x
      FROM unnest(ARRAY['authenticated', 'service_role', 'anon']) AS r(rolname)
      CROSS JOIN (VALUES ('public.strategies'::regclass), ('public.strategy_analytics'::regclass)) AS t(oid)
      JOIN pg_class c ON c.oid = t.oid
      JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE has_column_privilege(r.rolname, t.oid, a.attnum, 'SELECT')
       AND NOT (...)
  ) s;
```
After the statements: absolute postcondition (`has_column_privilege('authenticated', ..., 'SELECT')` false for the four, `has_table_privilege('authenticated', ..., 'SELECT')` false, error text names the grantor-mismatch trap `20261211120000...:189`), `authenticated` INSERT/UPDATE/DELETE relative before = after (`20261022120000...:125-129` before and `:173-179` after, the sorted role/verb string idiom), then the AFTER snapshot equals BEFORE (`20261211120000...:218-222` reports `lost`/`gained`). Do not assert that `authenticated` held a table-level grant (a narrow pg-lane gives it none) and do not assert absolute service_role reads (`20261211120000...:91-95`: the gate owns the absolute reading).

---

### `supabase/tests/test_<fn_slug>.sql` (PR-1 SQL gate)

**Primary analogs:** `supabase/tests/test_contact_requests_insert_intro_authz.sql` (personas, ACL arms), `supabase/tests/test_get_published_trade_venues.sql` (Part 1 catalogue arms ordered before behavioural arms), `supabase/tests/test_anon_dollar_columns_revoke.sql` (frame, notice sentinel).

**Frame** (`test_anon_dollar_columns_revoke.sql:84`, `:89-91`, `:320-325`): exactly one line-start `-- RED-UNDER-SETUP: {"apply":[...]}` (migration under test LAST), `BEGIN; DO $$ ... END $$; ROLLBACK;`, one `RAISE EXCEPTION 'TEST FAILED (<ARM>): ...'` per arm, and a closing `RAISE NOTICE 'ALL N ARMS EXECUTED (...)'` that the `ci.yml` anti-skip sentinel counts. No skip-when-unapplied branch (`:43-45`). Every arm has a prose `-- RED-UNDER:` and an adjacent `-- RED-UNDER-M: {...}` twin; arm ORDER is load-bearing (the runner reads the arm that raised first).

**Setup list proposal for this gate** (UNMEASURED, from RESEARCH; the contact-requests gate's list at `test_contact_requests_insert_intro_authz.sql:46` is the closest working example): fixtures 01, 02, 03, **07** (default privileges, else the "anon cannot EXECUTE" arm is vacuous), 10, 12, 28 (`profiles.is_admin`, status columns and CHECKs), 45, 46, 48 (the four columns), then the PR-1 migration LAST. No org fixture (CONTEXT dropped the arm). Measure with `node scripts/mutation-runner/run.mjs --file <gate>`.

**Persona seeding** (`test_contact_requests_insert_intro_authz.sql:55-76`; the `ON CONFLICT ... DO UPDATE` and the separate superuser `UPDATE` before any `SET LOCAL ROLE` are both load-bearing; drop the attestation branch, this phase has no attestation):
```sql
CREATE FUNCTION pg_temp.ia_user(p_tag text, p_role text, p_alloc text, p_mgr text,
                                p_admin boolean, p_attested boolean) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000',
          'test-introauth-' || p_tag || '-' || v_id || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name, email, role)
  VALUES (v_id, 'introauth ' || p_tag, 'test-introauth-' || p_tag || '-' || v_id || '@quantalyze.test', p_role)
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, display_name = EXCLUDED.display_name;
  UPDATE public.profiles
     SET allocator_status = p_alloc, manager_status = p_mgr, is_admin = p_admin
   WHERE id = v_id;
  RETURN v_id;
END $f$;
```
Persona matrix to seed (mirrors `test_contact_requests_insert_intro_authz.sql:157-165`, the persona list CONTEXT (b)-(d) asks for): owner (role `manager`), verified allocator, verified `both`, admin with role `allocator`, unapproved allocator (`pending`), `both` with one status unverified, verified manager non-owner, admin with role `manager`. Plus the 54-row parity arm: 3 roles x 3 allocator statuses x 3 manager statuses x 2 admin values, each via the same helper, expected values written as literal rows (independent oracle), with a `-- PARITY-TABLE` comment block the TS parity test pins as text.

**Calling the function as a persona** (idiom `test_contact_requests_insert_intro_authz.sql:231-250`; `authenticated` HOLDS EXECUTE here, so no call is refused and the supautils crash shape does not apply; handler records state only, assertions after `RESET ROLE`, lint R1):
```sql
PERFORM set_config('request.jwt.claims',
  json_build_object('sub', u_alloc::text, 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
v_state := NULL; v_sqlstate := NULL; v_msg := NULL;
BEGIN
  PERFORM ...;  -- the call under test
  v_state := 'permitted';
EXCEPTION WHEN OTHERS THEN
  v_state := 'denied'; v_sqlstate := SQLSTATE; v_msg := SQLERRM;
END;
RESET ROLE;
PERFORM set_config('request.jwt.claims', NULL, true);
```
(To read the function's rows, `SELECT count(*) INTO v_n FROM public.<fn>(ARRAY[...])` inside the role window, then assert after `RESET ROLE`.)

**ACL arms by catalogue, never by a refused call** (`test_contact_requests_insert_intro_authz.sql:190-224`, four arms ACL-PUBLIC, ACL-ANON, ACL-AUTH, ACL-SVC, PUBLIC first because a PUBLIC grant is inherited by anon). For this function the arms are inverted for `authenticated`:
```sql
-- RED-UNDER-M: {"arm":"ACL-ANON","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.<fn>(uuid[]) TO anon"}]}
IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
  RAISE EXCEPTION 'TEST FAILED (ACL-ANON): ...';
END IF;
```
Each ACL twin is a post-apply `sql` step: an `edit` of the migration would trip the migration's own verify block and the gate would never run (`:42-45` of that file).

**Catalogue arms first, in order** (`test_get_published_trade_venues.sql:71-112`: TV-secdef at `:71`, TV-searchpath `:83`, TV-shape `:94`, TV-anon-exec after it; the twins are `ALTER FUNCTION ... SECURITY INVOKER`, `ALTER FUNCTION ... RESET search_path`, a layered `edit` that also re-baselines the self-check's expected shape string). Order matters because behavioural arms call the function as `authenticated` and die on a raw 42501 that names no arm if a grant arm has not run first.

**Behavioural arms (CONTEXT a-g):** owner reads all four for a draft and a published strategy of their own; verified allocator reads all four for a published strategy of another owner and gets no row for another owner's draft; every negative persona gets no row; an id that does not exist and an id that is not visible return the same empty answer (compare both); seed non-null values in all four columns (`test_anon_dollar_columns_revoke.sql:267-285` shows seeding as the session role before any `SET ROLE`, with a `*-SETUP` arm that fails if the seed did not land, so an empty answer cannot pass for a refusal). All assertions about the gate's own seeded ids (TEST is shared).

---

### `supabase/tests/test_authenticated_dollar_columns_revoke.sql` (PR-3 SQL gate)

**Primary analog:** `supabase/tests/test_anon_dollar_columns_revoke.sql`

**Catalogue arms C1-C4** (`:119-150`, one per column, each with its own twin; change the role to `authenticated` and the twin to `GRANT SELECT (aum) ON public.strategies TO authenticated`). A twin that revokes a column from `authenticated` only bites if the lane already applied PR-3's migration (column-level grants only): list PR-3's migration LAST in `RED-UNDER-SETUP` (RESEARCH Pitfall 4).

**Behavioural refusal arms B1/B2** (`:152-221`), with a non-owner non-allocator persona's claims set first and `SET LOCAL ROLE authenticated`; a neighbour-column read in the same role window proves the refusal is not a whole-table outage; B twins `neuter` the matching C arm (`"neuter":[{"arm":"C1"}]`, GRAMMAR Shape 2):
```sql
SET LOCAL ROLE authenticated;
v_b1_state := NULL; v_b1_sqlstate := NULL; v_b1_msg := NULL;
BEGIN
  PERFORM aum FROM public.strategies LIMIT 1;
EXCEPTION WHEN OTHERS THEN
  v_b1_state := 'denied'; v_b1_sqlstate := SQLSTATE; v_b1_msg := SQLERRM;
END;
...
RESET ROLE;
IF v_b1_state IS DISTINCT FROM 'denied' OR v_b1_sqlstate IS DISTINCT FROM '42501' OR v_b1_msg NOT LIKE '%strategies%' THEN
  RAISE EXCEPTION 'TEST FAILED (B1): ...';
END IF;
```
Keep the `service_role` rows of K1 here too (`REVOKE SELECT ON public.strategy_analytics FROM service_role` twin, `:238`).

**Default-deny sweep and exemption-integrity arms to port for `authenticated`, on BOTH tables** (`test_strategies_anon_grants.sql:100-110, :144-163, :205-233`): an `AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS` array (exactly the four, each with a reason comment on its own line), a non-empty-set guard (`GRANT 3-SETUP`), the sweep (`NOT has_column_privilege('authenticated', v_rel, a.attnum, 'SELECT')` over non-exempt columns), `5a` (each entry exists) and `5b` (each entry is denied). The failure text carries both remedies (grant it to `authenticated` in the migration that added it, or exempt it with a reason). Twins: `REVOKE SELECT (name) ON public.strategies FROM authenticated`; the `edit` twins on the exemption array (`find` `'aum'\n  ]::TEXT[];\n  v_ungranted`). The analytics anon gate lacks 5a/5b today (285.1 REVIEW IN-05): port them to both tables, do not copy that gap.

Add an arm "authenticated holds no table-level SELECT on either table" (catalogue), the non-vacuity arm (same persona still reads a neighbour column on each table), and a service_role keeps-all-four arm.

---

### Rewrites of three existing arms (PR-3)

All three assert `authenticated` still holds table-level SELECT, so PR-3 turns them RED (RESEARCH finding 2). Only the analytics KEEP 1 rewrite needs PR-3's migration LAST in its setup list, because its new column-revoke twin bites only when `authenticated` holds column-level grants (and fixtures 48 / 45 where the migration needs the four columns). K1 (service_role rows only) and the strategies KEEP 1 twin (`REVOKE UPDATE`) do not need it for their twins; measure rather than assume.

- `supabase/tests/test_anon_dollar_columns_revoke.sql` **K1** `:223-241`: delete the four `('authenticated', ...)` rows from the `VALUES` list, keep the four `service_role` rows and the `REVOKE SELECT ON public.strategy_analytics FROM service_role` twin; the `authenticated` reading moves to the new PR-3 gate as refusals. Update the `ALL 10 ARMS EXECUTED` notice text only if an arm count changes (in-place rewrite keeps 10).
- `supabase/tests/test_strategies_anon_grants.sql` **KEEP 1** `:257-268`: the verb loop `unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE'])` with `has_table_privilege` for both roles becomes per-role (authenticated: `INSERT, UPDATE, DELETE`; service_role: all four). Keep `has_column_privilege('authenticated', v_rel, 'api_key_id', 'SELECT')` (still true through the column grant). Twin `REVOKE UPDATE ON public.strategies FROM authenticated` still bites.
- `supabase/tests/test_strategy_analytics_anon_grants.sql` **KEEP 1** `:214-227`: the `('authenticated', 'SELECT')` row of the `VALUES` list is a table-level read that no longer holds; replace with a column-level assertion on a column the lane carries (for example `computed_at`) and change the twin to `REVOKE SELECT (computed_at) ON public.strategy_analytics FROM authenticated`. The current twin (`REVOKE SELECT ON public.strategy_analytics FROM authenticated`) is literally the PR-3 statement and becomes a no-op.

---

### `src/lib/dollar-figures.ts` (shared helper, request-response, chunked RPC)

**Composite analog.** Three small parts, each from a real file:

1. **Fail posture, payload validation, loud-but-soft errors:** `readPublishedTradeVenues`, `src/lib/queries.ts:1950-2030`. Copy: dedupe ids (`Array.from(new Set(ids.filter(Boolean)))`), empty list returns an empty result without a call, `console.error` FIRST then `captureToSentry` at `level: "error"` once per call (never per row), `null` on any failure so the caller fails closed, non-array payload check, malformed-row count with "wholly malformed means unavailable":
```typescript
const { data, error } = await supabase.rpc("get_published_trade_venues", { p_strategy_ids: ids });
if (error) { reportFailure("... RPC failed ...:", error); return null; }
if (data != null && !Array.isArray(data)) { reportFailure("... not a row list ...:", new Error("... non-array payload"), { payloadType: typeof data }); return null; }
```
Do NOT copy its `await createClient()` inside the reader, and do not copy its single un-chunked call (RESEARCH Pitfall 8).

2. **Client passed in as an argument, no `server-only`, no factory import:** `src/lib/compute-jobs-read.ts:46-61` (`client: SupabaseClient` first parameter, `client.rpc(...)`, error becomes a typed `{ ok: false, ... }`). Required because `src/lib/wizard/draft-query.ts` is imported as a value by a client component (RESEARCH Pattern 2), so the helper may import only `captureToSentry` from `@/lib/sentry-capture` and types. Never let it construct a client.

3. **Chunking:** `src/lib/discovery/shared-account-partners.ts:138-142`:
```typescript
function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
```
Use a chunk size of at most 500 (RESEARCH Pitfall 8; `max_rows = 1000` in `supabase/config.toml`). Return shape suggested by RESEARCH: `{ byId: Map<string, {...}>, answered: boolean } | null`. The result is per viewer: never put it in a shared id-keyed cache (`viewer-aum.ts` header says the same of `canViewAum`).

---

### `src/lib/database.types.ts` (one hand-written `Functions` entry)

**Analog:** `src/lib/database.types.ts:4141-4147`. Keep alphabetical order among the `Functions` keys.
```typescript
      get_published_trade_venues: {
        Args: { p_strategy_ids: string[] }
        Returns: {
          exchange: string
          strategy_id: string
        }[]
      }
```
`src/__tests__/database-types-functions-have-schema-files.test.ts` requires each declared function to have a file under `supabase/schema/functions/` (PR-1 generates it with `npm run schema:functions`; `npm run schema:functions:check` must pass). A numeric column returns `number | null`; a jsonb blob `Json | null` (match the style of neighbouring entries).

---

### `src/lib/queries.ts` (`getStrategiesByCategory` signed-in lane)

**Analog (self):** the venues merge at `:848-858`, run in parallel with the row shaper:
```typescript
const [shaped, venues] = await Promise.all([
  shapeRankingRows(listRows),
  readPublishedTradeVenues(listRows.map((s) => s.id)),
]);
return shaped.map((row) => {
  if (venues === null) return { ...row, tradeVenuesUnavailable: true as const };
  ...
});
```
Change: drop `signedInColumns` (`:773`) from the select template at `:802`; for lane `"signed-in"` call the new helper with the cookie client `supabase` already built at `:772` (ids from `listRows`), merge `aum` onto rows after the paged read, and expose `answered` so the page can set `showAum`. A helper `null` means no AUM column (285.1 D-05, not a column of dashes). Keep the lane a closed union (`:769`). The signed-in lane is the only one that reaches the helper; the anon lane must stay unchanged.

**Dead code (RESEARCH A7, A8):** `getMyStrategies` `:1326` (`*, strategy_analytics (*)`) and `getPortfolioStrategies` `:2222` have no non-test caller. RESEARCH recommends deleting them with their tests and `READER_CLASSES` rows (a planner call under Rule 3); narrowing is the alternative.

---

### `src/app/(dashboard)/discovery/[slug]/page.tsx` (RSC page, `showAum` decided server-side)

**Analog:** `src/app/browse/[slug]/page.tsx:75-83`, the one existing `showAum` pass (the public list, 285.1 D-05):
```tsx
<StrategyTable
  key={`browse:${slug}`}
  strategies={strategies}
  categorySlug={slug}
  basePath="/browse"
  // 194 D-22 / Phase 285.1 D-05: the public list renders no AUM (anonymous rows carry none).
  showAum={false}
  percentiles={percentiles ?? undefined}
/>
```
The discovery page (`:106-117`) mounts the same `StrategyTable` with no `showAum` prop (default `true`), reading `getStrategiesByCategory(slug, "signed-in")` at `:53`. Change: pass `showAum` computed from the helper's `answered` (via whatever `getStrategiesByCategory` returns or a parallel read; planner's call), with an explanatory comment in the same voice. A refusal or a `null` helper drops the column, never dashes it. The page is already reachable only by role `allocator` or `both` plus the dashboard approval gate, so for an approved allocator the page renders unchanged. `src/app/(dashboard)/discovery/[slug]/page.test.tsx` moves with it.

---

### Owner and compare readers (`strategies/page.tsx:564`, `strategies/[id]/edit/page.tsx:61`, `compare/page.tsx:104-111`, `api/strategies/draft/[id]/route.ts:82`, `wizard/draft-query.ts:94`)

**Explicit column list idiom:** `src/lib/constants.ts:243-277`, a `readonly` tuple joined once:
```typescript
export const STRATEGY_PUBLIC_COLUMNS_ARR = [ "id", "user_id", ... "capital_ownership" ] as const;
export const STRATEGY_PUBLIC_COLUMNS = STRATEGY_PUBLIC_COLUMNS_ARR.join(", ");
```
The owner projection is the 31 columns of `strategies` minus `aum` (this tuple plus `api_key_id`; RESEARCH Pitfall 11: define a SEPARATE owner constant, do not reuse the anon list and add by hand). The compare page needs no dollar figure (measured), so it takes the explicit list with no helper call. `strategiesOwner` in `StrategyTable.default-mounts.test.tsx` is byte-pinned: `aum` must arrive as a prop value merged onto the row so that entry stays equal.

**Wizard single-source:** `src/lib/wizard/draft-query.ts:94` (`WIZARD_DRAFT_COLUMNS`, a literal string, "do not reorder or reformat") and the read at `:191-197`. Drop `aum` from the constant and merge inside `readLatestWizardDraft` once `row.id` is known (the single-source pin `wizard-draft-query-single-source.test.ts` forbids a second copy of the read). The function takes `supabase: SupabaseClient` as its first parameter (`:185-186`), which is exactly why the helper must not be server-only. Fail posture: on helper failure show the field empty with the existing read-error posture, never a placeholder that reads as a stored value.

---

### `src/lib/anon-strategies-projection.test.ts` (census fix) and `src/lib/signed-in-dollar-census.test.ts`

**Analog (self):** helpers to reuse, not rewrite: `selectArgAfter` `:145`, `stripComments` `:193`, `topLevelItems` `:233`, `bareItem` `:252`, `isWildcard` `:257`, `strategiesHolders` `:288`, `chainHoldsScope` `:327`, `normaliseSelect` `:335`, and the `ANON_ROUTE_EXEMPTIONS` array keyed by `{file, select, auth}` with no hit-count key (`:96`, matching assertion near `:616`). Entries are matched exactly once or the test fails (zero is stale, two is a duplicated read).

**The blind spot to close** (`[285.1-CENSUS-ALIAS-BLOB]`): the checks compare `bareItem(it) === "aum"` and `bareItem(it) === "*"`, so an aliased item or a cast item passes and the blob names are checked only in two `queries.ts` constants. Follow RESEARCH "Resolution step": depth-aware split with the existing `topLevelItems`, strip an `alias:` prefix (`/^[A-Za-z_]\w*:(?!:)/`), a `::cast` suffix, a `->`/`->>` path and a leading `...`; recurse into `name(`/`name!hint(` embeds with `table = name`; a leaf is a violation for `(strategies, aum)`, `(strategy_analytics, trade_metrics | volume_metrics | exposure_metrics)`, a `*` leaf on either table, or an empty `.select()`; also scan filter and order string arguments and treat an `.insert/.update/.upsert` chain followed by `.select(` as a read of its select. One RED fixture each (aliased item, cast item, embedded blob, embed wildcard, empty select after a write, `.order("aum")`), each proven RED on the CURRENT census first (the file's own calibration style: the `calibration: the owner-scope predicate ...` test at `:663` shows the comment-only mutant that must stay red).

**Client-kind classification for the standing signed-in census:** resolve the receiver to the nearest `const x = await createClient()` (cookie, `authenticated`), `createAdminClient()` (service role, exempt WITH a reasoned entry), or a parameter (unknown: must have an exemption). Scan every non-test `src` file (the signed-in surface is the whole app), not only the anonymous route directories. Keep the honest-scope header (source text only; `gdpr-export.ts` dynamic table names are invisible, which is why the live probe stays).

---

### `src/lib/factsheet/viewer-aum.parity.test.ts` (new, TS half of the parity pin)

**Analog:** `src/lib/factsheet/viewer-aum.test.ts`. Reuse its fake client (`:160-197`, serves ONLY `profiles`, throws on any other table so a regression to `user_app_roles` fails) and its `row()` override helper:
```typescript
type ProfileRow = { role: string; allocator_status: string; manager_status: string; is_admin: boolean };
function client(read: { data: ProfileRow | null; error: unknown }) { ... maybeSingle: () => Promise.resolve(read) ... }
const row = (o: Partial<ProfileRow>): ProfileRow => ({ role: "allocator", allocator_status: "verified", manager_status: "newbie", is_admin: false, ...o });
```
and its call shape `await canViewAum(c.supabase, VIEWER, OWNER)` (a non-owner viewer so the owner short-circuit `viewerId === strategyOwnerId` does not fire). The test also needs the `vi.mock("@/lib/sentry-capture", ...)` stub from `viewer-aum.test.ts:16`. Run the SAME 54 literal expected rows as the SQL gate's `-- PARITY-TABLE` block and pin the block as text. Expected values are literal rows, not a re-implementation of either predicate.

---

### `src/lib/authenticated-dollar-live-probe.test.ts` (new, live-DB lane)

**Analog:** `src/lib/anon-strategies-live-probe.test.ts` for structure, gating and seeding; `src/lib/test-helpers/live-db.ts:222` `signInAsTestUser(admin, prefix, onCleanup?)` for the signed-in persona (returns `{ client, userId, email }`, role `authenticated` through real PostgREST).

**Gate and skip idiom** (`:113`, `:266`): `const HAS_ANON_PROBE = HAS_LIVE_DB && Boolean(LIVE_DB_ANON_KEY);` and `it.skipIf(!HAS_ANON_PROBE)(...)`; a final arm that `advertiseLiveDbSkipReason("<label>")` and asserts the key is present so an all-skipped file cannot read green (`:630-638`). Referencing `HAS_LIVE_DB` is what makes `scripts/live-db-lane-corpus.mjs` derive the file into the lane.

**Seeding with NON-NULL values in all four columns, so a refusal cannot pass for an empty read** (`:157-247`): admin client inserts a published strategy with `aum: 12_345_678` and an analytics row with `trade_metrics: { trade_count: 42 }`, `volume_metrics: { total_volume: 1_000_000 }`, `exposure_metrics: { avg_gross_exposure: 1.2 }`; `cleanupLiveDbRow(admin, { strategyIds, userIds })` in `afterAll`.

**Refusal arm shape** (`:570-582`):
```typescript
const { data, error } = await client.from(table).select(column).eq(key, seeded.strategyId!);
expect(error, `... refused outright; data was returned`).not.toBeNull();
expect(error!.code).toBe("42501");
expect(error!.message).toMatch(new RegExp(`permission denied for table ${table}`));
expect(data).toBeNull();
```
**Split across PRs (285.1 precedent: absence arms in PR-A, refusal arms in PR-B, same file, `anon-strategies-live-probe.test.ts:29-36`).** The 42501 refusal arms can only be green once PR-3's migration is replayed on the lane, so PR-2 creates the file with the function-path arms (owner and approved allocator read through the function, non-allocator gets no row, an owner edit of `aum` round-trips, neighbour columns still readable) and PR-3 adds the refusal arms and the owner-edit-after-revoke arm. Arms to write: a signed-in non-owner non-allocator is refused each of the four (PR-3); the same persona still reads a neighbour column (the `(z)` arm `:618-628` shape); the OWNER edits `aum` and re-reads it through the function after the revoke (CONTEXT "specifics", the regression most likely to slip past a census); an approved allocator reads the published figures through the function. Persona status columns are set by the admin client as the superuser path (fixture 28 and migration `20260529150000` lock `authenticated` out of writing them).

**Do not copy** the `vi.mock("@/lib/supabase/server", ...)` anon visitor: here the cookie client mock must return the signed-in client from `signInAsTestUser`. A related, older authenticated live probe is `src/lib/sec-005-live-probe.test.ts:48-` (authenticated client reading a revoked column; note its comment says a wildcard returns NULL, which conflicts with the 285.1 42501 reading, see the reconciling note above).

---

### `src/lib/dollar-figures.test.ts` (new unit test)

**Analog:** `src/lib/queries.trade-venues.test.ts` `:25-60`: a `vi.hoisted` recorder (`rpcCalls: [string, Record<string, unknown>][]`, a canned response, an `rpcThrow` slot, a `sentry` list), the client double exposing only `rpc`, and cases that can fail: called once per chunk with the exact ids, a 501-id boundary yields two calls, an RPC error is loud (`console.error` naming the RPC, Sentry at `error`) and returns `null`, a non-array payload returns `null`, the admin client is never touched. The first docblock lines (`:1-21`) show the "what each case defends" voice.

---

## Shared Patterns

### The SECDEF hardening checklist (apply to the PR-1 migration and verify in its gate)
**Source:** `20261019120000_get_published_trade_venues.sql:64-70, :93-94, :99-142` and `20261209150000_refresh_snapshot.sql:443-451, :487-502`.
`SECURITY DEFINER`, `STABLE`, `SET search_path = public, pg_temp`, every object schema-qualified (`public.`, `auth.uid()`), no dynamic SQL, no `SET ROLE`, `REVOKE ALL ... FROM PUBLIC, anon`, `GRANT EXECUTE ... TO authenticated, service_role`, catalogue-only self-check. `migration-reviewer` and `rls-policy-auditor` both clean before PR-1 and PR-3 are reported.

### One rule, two languages
**Source:** SQL `20261110150000_intro_path_authz_hardening.sql:44-48`; TS `src/lib/factsheet/viewer-aum.ts:76-77` and `src/lib/approval.ts:33-48`:
```typescript
const isAllocator = profile.role === "allocator" || profile.role === "both";
return isAllocator && isProfileApproved({ ...profile, is_admin: profile.is_admin === true });
```
Admin at role `manager` is denied in every row (194 D-12). Pin parity with the 54-row table in SQL gate and vitest plus a text pin. Delegation of `canViewAum` to the function is the planner's call; RESEARCH recommends not delegating (it answers per viewer and owner without row visibility, with throttled Sentry capture on each failure kind).

### Fail-closed, loud, soft
**Source:** `src/lib/queries.ts:1950-2030` (`readPublishedTradeVenues`) and `src/lib/factsheet/viewer-aum.ts:43-96` (`reportGateFailure`, throttled via `shouldCaptureNow`). Console first, then `captureToSentry`; a failed read answers closed (no figure), never a placeholder that reads as a stored value.

### SQL gate integrity (every new or edited gate)
**Source:** `supabase/tests/test_anon_dollar_columns_revoke.sql:15-18, :43-45, :64-66, :77-84`.
Prose `RED-UNDER` + machine `RED-UNDER-M` twin per arm; exactly one `RED-UNDER-SETUP` line per file; arm order load-bearing; no skip-when-unapplied branch; handlers record state and assertions follow `RESET ROLE` (lint R1); no probe of a refused-EXECUTE role under `SET ROLE` (read EXECUTE by catalogue); `WAIVED_CEILING` stays 0; seed as the session role before any `SET ROLE`; assertions only about the gate's own ids. Every floor and census that a new gate file or arm moves is listed in RESEARCH "Floors and censuses a new gate file and new arms move" and is read by symbol from `scripts/mutation-floors.mjs` and `ci.yml`, never restated.

### Catalogue-only migration self-checks (schema-only TEST)
**Source:** `20261211120000_anon_dollar_columns_revoke.sql:86-95`. Read `pg_attribute`, `pg_proc`, `has_*_privilege`, nothing else; a data-reading `DO` that raises is refused by `scripts/lint-migration-data-dependence.mjs`. A non-matching REVOKE prints a warning and exits 0 (grantor mismatch, measured 2026-09-12): the `has_*_privilege` postcondition, not the statement, is the proof.

### PROOF-01 (V-2) recording
Each plan SUMMARY records, per gate: the neuter edit, the command, the RED line naming the arm FIRST, the `cp` restore from a byte backup and `cmp`, and the GREEN line (shape quoted in RESEARCH "PROOF-01 (V-2) recording precedent"; source `285.1-01-SUMMARY.md` and `285.1-07-SUMMARY.md` under `.planning/milestones/v1.24-phases/285.1-anongrants-.../`).

### Tracked-text rule
Class-level only: no request shape that demonstrates the leak, no PROD ids, no home paths, no credential-shaped literals in migration comments, SUMMARYs or CHANGELOG. No skip-trailer token in any commit message or PR body.

---

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| `supabase/migrations/<ts3>_authenticated_dollar_columns_revoke.sql` (the table-level REVOKE then column-GRANT for `authenticated`) | migration | batch | Partial only. `20261022120000` does exactly this for `anon` on one table; there is no precedent for `authenticated`, nor for two tables in one migration. The nearest `authenticated` column regime is `api_keys` (`20260420103151_api_keys_last_429_at_grant.sql`: `GRANT SELECT (last_429_at) ON api_keys TO authenticated;` plus a `has_column_privilege` DO check), which grants one column at a time and is not a derive-from-catalogue migration. |
| Standing signed-in census (client-kind resolution: cookie vs service role vs parameter) | test | transform | Partial only. `anon-strategies-projection.test.ts` classifies by ROUTE directory and by `queries.ts` holder, never by client factory over every `src` file. Build the client-kind resolver new, on the same helpers. |
| SQL-gate sweep for `authenticated` | test arm | request-response | Analog exists for `anon` (`test_strategies_anon_grants.sql` GRANT 3/5a/5b) and is listed above; classified as found. No file today runs it for `authenticated`. |

## Metadata

**Analog search scope:** `supabase/migrations/`, `supabase/migrations/down/`, `supabase/tests/`, `supabase/schema/functions/`, `scripts/pg-lane/fixtures/`, `src/lib/` (including `factsheet/`, `wizard/`, `discovery/`, `test-helpers/`), `src/app/(dashboard)/`, `src/__tests__/`.
**Files read for excerpts:** 22 (the 285.1 migration, rollback and gate; `get_published_trade_venues` migration, gate, schema file and types entry; `refresh_snapshot` migration; Phase 204 migration and gate; the two anon-grant gates; `20261022120000`; `queries.ts` ranges; `draft-query.ts`; `viewer-aum.ts`, its test and `approval.ts`; `compute-jobs-read.ts`; `shared-account-partners.ts`; both anon census/live-probe files; `live-db.ts`; `constants.ts`).
**Not re-measured here (carry into planning):** the pg-lane setup lists (UNMEASURED), the floors and sentinel values (read by symbol at plan time), PostgREST `max_rows` on RPC results (RESEARCH A1), a wildcard as `authenticated` under column grants (RESEARCH A3).
**Pattern extraction date:** 2026-12-20
