# Phase 294: KEYREMOVAL - Pattern Map

**Mapped:** 2026-12-20
**Base:** worktree HEAD `ee94b9ef6` (every line number below was read at this sha; RESEARCH was written at `85c903cb1`, so re-grep the symbol before copying a range)
**Files analyzed:** 58 new or modified (PR1 31, PR2 15, PR3 12)
**Analogs found:** 52 / 58 (6 have no analog, listed at the end)

All paths are repo-relative and git-TRACKED (verified with one batched `git ls-files` over every analog named here). `supabase/schema/functions/*.sql` are GENERATED snapshots; where an excerpt comes from one, the migration that owns the text is named, and the migration is the thing to copy.

Anchors: line ranges are a convenience. Where a file moves fast (`job_worker.py`, `ci.yml`, `mutation-floors.mjs`), a grep symbol is given beside the range and is the real anchor. `plan-anchor-verify` fails a PLAN that asserts a drifted `file:line`.

## Conflicts between analogs (named, one side picked, per Rule 7)

| # | Analog A | Analog B | Pick | Why |
|---|----------|----------|------|-----|
| X1 | `20261123180000_api_keys_venue_server.sql:97` uses `DROP FUNCTION IF EXISTS` | `20261104120000_drop_allocator_equity_snapshots.sql:74-83` forbids `IF EXISTS` and `CASCADE` on purpose; `20261128210000_deadleftovers_drop.sql:123,131` are bare drops | **Bare `DROP FUNCTION public.<fn>(<exact arg types>);`, no `IF EXISTS`, no `CASCADE`** | `IF EXISTS` turns a signature mismatch into a vacuous pass, and PROD plus TEST are both applied by this file. The two newest drops (Nov 4 and Nov 28) agree; the Nov 23 file is older. |
| X2 | `20261220120000`, `20261211120000`, `20260927180000` open `BEGIN;` and end `COMMIT;` | `20261123180000:63-65`, `20261125132334:53-54`, `20261126140500:53-55`, `20261104120000:92-95` say "NO explicit transaction statements (migration-reviewer invariant 14; Supabase wraps each migration)" | **No explicit `BEGIN`/`COMMIT`; first statement `SET LOCAL lock_timeout = '3s';`** | Four api_keys-family files cite the reviewer's own numbered invariant, and `migration-reviewer` must be clean before this merge. The Dec 20 file is the newer shape but cites no rule. The invariant text is not in the repo, so the migration plan should state the choice and let `migration-reviewer` confirm it. |
| X3 | `supabase/tests/test_api_keys_account_identity.sql`: `DO $x$` blocks, DELETE cleanup at the end, NO `ALL N ARMS EXECUTED` sentinel | `supabase/tests/test_read_strategy_dollar_figures.sql`: one `BEGIN; ... ROLLBACK;` frame, `ALL N ARMS EXECUTED` sentinel | **Take the frame, sentinel, catalogue and ACL arms from the second; take caller impersonation from the first (`request.jwt.claims` only, no `SET ROLE`)** | The `ci.yml` anti-skip table and `ci-anti-skip-gate.contract.test.ts` count sentinels; a file without one is invisible to them. The second file's `rsd_read` helper uses `SET LOCAL ROLE authenticated`, which is legal only because `authenticated` HOLDS EXECUTE on that function. Do not copy that helper for the lifecycle RPCs' private helpers (revoked from `authenticated`). |
| X4 | RESEARCH puts `database.types.ts` in PR2 | commit `2b326b45d` (Phase 297 PR-1) regenerated it in the migration PR | **PR2**, as CONTEXT locks | CONTEXT assigns "the `database.types.ts` change" to the app-backend PR. Phase 297 is precedent for the other order, which is harmless (no CI gate compares it). Say so in the PR1 plan so a reviewer is not surprised. |

---

## File Classification

### PR1 (migration PR, alone and first)

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `supabase/migrations/<ts>_key_lifecycle_tombstone.sql` (one file; ts > `20261220120000`) | migration (DDL + 4 SECDEF functions + 1 read RPC + 2 trigger fns + grants) | CRUD + event-driven (enqueue in same txn) | `20261220120000_read_strategy_dollar_figures.sql` (frame, ACL, verify), `20261104120000_drop_allocator_equity_snapshots.sql` (delete re-base), `20261126140500_api_keys_venue_server_index.sql` (reconnect re-base), `20261123180000_api_keys_venue_server.sql` (DROP+CREATE+ACL), `20261125132334_api_keys_venue_server_owner_read.sql` (column GRANT), `20260810120000_lock_api_keys_exchange_column.sql` (table REVOKE), `20260927180000_working_holder_rule_d18.sql` (failed_retry flip + enqueue), `20260422101911_api_keys_disconnected_at.sql` (disconnect body) | composite of exact role-matches |
| `supabase/migrations/down/<ts>-rollback.sql` | migration (manual rollback) | n/a | `supabase/migrations/down/20261220120000-rollback.sql` | exact |
| `supabase/schema/functions/*.sql` (disconnect, delete, reconnect, helper, status read, 2 link trigger fns, new predicate fn) | generated snapshot | transform | regenerate with `npm run schema:functions`; commit `2b326b45d` shows `read_strategy_dollar_figures.sql` added the same way | generated |
| `supabase/tests/test_key_lifecycle_*.sql` (new gate file(s)) | test (SQL gate) | request-response + event-driven | `test_read_strategy_dollar_figures.sql` (frame, catalogue, ACL, sentinel), `test_api_keys_account_identity.sql` (HIST-* enqueue and failed_retry arms, claims impersonation), `test_enqueue_race_loss_40001.sql` (trigger induction) | exact |
| `supabase/tests/test_api_key_delete_atomicity.sql` | test (modify, re-base) | request-response | self | self |
| `supabase/tests/test_api_key_flow_prices.sql` (arm 6) | test (modify, re-base) | request-response | self | self |
| `supabase/tests/test_api_key_nav_marks.sql` (arm 6) | test (modify, re-base) | request-response | self | self |
| `supabase/tests/test_api_keys_account_identity.sql` (ACCT-j; 9 `RECON-*` twins re-pointed) | test (modify, re-base) | request-response | self | self |
| `supabase/tests/test_mt5_server_clock_readings.sql` | test (modify, re-base) | request-response | self | self |
| `supabase/tests/test_api_keys_exchange_not_user_writable.sql` (arm 4 and its twin) | test (modify, re-base) | request-response | self | self |
| `.github/workflows/ci.yml` (anti-skip table, `SENTINEL_FLOOR`, `ARMS_FLOOR`) | config | batch | commit `2b326b45d` | exact |
| `scripts/mutation-floors.mjs` (`FILES_FLOOR`, `ARMS_FLOOR`) | config | batch | commit `2b326b45d` | exact |
| `scripts/dump-sql-functions.ts` (`NAME_SET_RATCHET` rows) | config | batch | commit `2b326b45d` | exact |
| `scripts/baseline-content-drift-check.mjs` (`COMPARED_FLOOR`) | config | batch | commit `2b326b45d` | exact |
| `src/__tests__/mutation-runner-floors.test.ts`, `drift-check-scripts.test.ts`, `gate-family-meta.test.ts`, `mutation-annotation-parser.test.ts`, `lint-sql-gates.test.ts` | test (census pins) | batch | commit `2b326b45d` | exact |
| `docs/sql-gate-lineage.md` | doc | n/a | commit `2b326b45d` entry "Phase 297 DOLLARREAD, plan 04" | exact |
| `src/__tests__/oneaccountonce-delete-sql-exec.test.ts`, `holdings-history-reader-census.test.ts`, `delete-allocator-api-key-rpc.test.ts`, `audit-coverage.test.ts`, `legacyretire-runbook-forms.test.ts` | test (modify, re-base) | transform | self | self |
| `CHANGELOG.md`, `VERSION`, `package.json` | config | n/a | commit `2b326b45d` (entry + byte-equal bump, never `npm version`) | exact |

### PR2 (app-backend PR, after the PROD apply)

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `analytics-service/services/job_worker.py` (`run_derive_allocator_equity_job`: `_load_keys`, step 5a, refusal exits) | service | event-driven + batch | self (the 5a marker re-read, Phase 183 D-05) | self |
| `analytics-service/services/allocator_equity_derive.py` (`refusal_payload`, watermark field) | service | transform | self | self |
| `analytics-service/tests/test_derive_allocator_equity_job.py` | test (pytest) | event-driven | `test_a_marker_that_lands_mid_compose_is_recomposed_before_the_curve_is_saved` | exact |
| `src/lib/database.types.ts` | config (generated) | transform | commit `2b326b45d` added `read_strategy_dollar_figures` the same way | generated |
| `src/lib/constants.ts` (`API_KEY_USER_COLUMNS_ARR` + string literal) | config | transform | `venue_server` entry (`20261125132334` comment block) | exact |
| `src/lib/types.ts` (api key row type) | model | transform | self | self |
| `src/lib/queries.ts` (`getMyAllocationDashboard`: raw `computed_at`, status read, watermark) | service | request-response | self (`allocator_equity_derived` read, `DERIVED_ROW_READ_FAILED`) | self |
| `src/lib/recompute-state.ts` (new: owner status read caller) | service | request-response | `src/lib/dollar-figures.ts` (never throws, report-then-null), `src/lib/compute-jobs-read.ts` (owner RPC read) | role-match |
| `src/lib/recompute-schedule.ts` (new) + `recompute-schedule.test.ts` | utility | transform | **no analog** (see end); pin test uses `prod-prober-dispatch-wiring.test.ts` manifest reader | partial |
| `src/__tests__/recompute-schedule-pin.test.ts` (new) | test | batch | `src/__tests__/prod-prober-dispatch-wiring.test.ts:308-362` (`readManifest`, named-throw lookups) | role-match |
| `src/__tests__/key-feeds-sql-parity.test.ts` (new) | test | transform | `src/lib/factsheet/viewer-aum.parity.test.ts` (literal oracle in the SQL gate, two consumers) | role-match; flag, see below |
| `src/app/api/keys/[id]/rotate-secret/route.ts`, `src/lib/api/rotate-key-secret.ts` | controller + service | request-response | self | self |
| `src/components/strategy/ApiKeyManager.tsx` (manager list hides tombstones) | component | CRUD | self | self |
| `src/lib/gdpr-export-manifest.ts` (doc comment only) | config | transform | self (`API_KEYS_REDACTED_COLUMNS` denylist) | self |

### PR3 (UI PR, after PR2)

| New/Modified File | Role | Data Flow | Closest Analog | Match |
|---|---|---|---|---|
| `src/components/exchanges/AllocatorExchangeManager.tsx` (dialog S8.1-S8.3, tombstone row S8.5, key-row label) | component | request-response | self (`openDeleteConfirm` -> `runDeleteChecks` -> `handleDeleteKey`, `handleReconnect`) | self |
| `src/components/exchanges/AllocatorExchangeManager.test.tsx`, `.feeds.test.tsx`, `.departed-history.test.tsx` | test | request-response | self (existing literal pins) | self |
| `src/lib/degrade-warnings.ts` (`allocation.recompute.pending`, `.failed`) | config (registry) | transform | `allocation.holdings-unpriced-check-failed` (`:962-975`), `allocation.book.awaiting-derivation` (`:706-716`) | exact |
| `src/lib/degrade-warnings.test.tsx` | test | transform | self (renders a sample per entry) | self |
| `src/__tests__/degrade-warning-scan.test.ts` (`SCAN_LEDGER` rows) | test | batch | self | self |
| `src/app/(dashboard)/allocations/components/RecomputeNote.tsx` (new) + test | component | request-response | the `dashboard-holdings-unpriced-check-note` `<p role="status">` in `AllocationDashboardV2.tsx:~322-327`; `DefaultChangeNote.tsx` for a standalone status component | role-match |
| `src/app/(dashboard)/allocations/AllocationDashboardV2.tsx`, `HoldingsTabPanel.tsx` | component | request-response | self | self |
| `src/app/(dashboard)/strategies/StrategiesSection.tsx` | component | request-response | self (copy parity only) | self |
| `e2e/axe-app-wide.spec.ts`, `e2e/reflow-sweep-authed.spec.ts` | test (e2e) | request-response | self | self |

---

## Pattern Assignments

### 1. `supabase/migrations/<ts>_key_lifecycle_tombstone.sql` (migration, CRUD + event-driven)

The file is one migration made of six parts. Each part has its own analog; copy only what is labelled COPY.

**1a. Header and frame.** Analog `supabase/migrations/20261220120000_read_strategy_dollar_figures.sql` lines 1-82 (ops warning, "Why", "What this migration does", "What is deliberately NOT changed", "Rollback:" line). COPY the section layout and the `OPS: merging supabase/migrations/** ... NO human stop` paragraph (lines 5-8). COPY the `prod-body-ack` pragma SHAPE from `20261104120000:1-14` but DO NOT copy any hash: it must be re-derived with `node scripts/sql-body-normalize.mjs --diff-bodies <snapshot> <scratch>` against the snapshot `origin/main` carries, per `20261126140500:57-67`. This migration changes three existing bodies (disconnect, delete, reconnect) plus two trigger functions, so it needs one pragma per changed function that VAC-04 reports.

Frame (X2 pick, from `20261126140500:73` and `20261125132334:60`):
```sql
SET LOCAL lock_timeout = '3s';
-- STEP 1 ... STEP n, each with a banner comment, then the verify DO block.
```

**1b. Schema: columns, CHECKs, column grant.** Analog `20261123180000_api_keys_venue_server.sql:84-91` for ADD COLUMN + named CHECK + COMMENT ON COLUMN, and `20261125132334_api_keys_venue_server_owner_read.sql:60-66` for the grant.
```sql
-- 20261123180000:84-88
ALTER TABLE public.api_keys ADD COLUMN venue_server text NULL;
ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_venue_server_valid
  CHECK (venue_server IS NULL OR (btrim(venue_server, E' \t\r\n') <> '' AND char_length(venue_server) <= 128));
```
```sql
-- 20261125132334:66   (DEPLOY ORDER header, lines 32-40, applies verbatim: PR1 carries the GRANT and nothing that reads it)
GRANT SELECT (venue_server) ON public.api_keys TO authenticated;
```
For 294: `ADD COLUMN deleted_at timestamptz, ADD COLUMN reconnected_at timestamptz`; `ALTER COLUMN api_key_encrypted DROP NOT NULL`; the three CHECKs named in RESEARCH Q9 (`api_keys_credential_required_unless_deleted`, `api_keys_tombstone_is_departed`, `api_keys_tombstone_has_no_credentials`); `GRANT SELECT (deleted_at, reconnected_at) ON public.api_keys TO authenticated;`. Re-stamp `COMMENT ON COLUMN` per `20261125132334:72-73`. NO `NOT VALID` (RESEARCH Q9). The migration reads no `api_keys` row (every existing row already satisfies all three predicates).

**1c. REVOKE table DELETE (C7, OQ-3).** Analog `20260810120000_lock_api_keys_exchange_column.sql:104`: `REVOKE UPDATE ON public.api_keys FROM anon, authenticated;` and its post-checks at `:160-200` (`has_table_privilege`, `has_any_column_privilege`; the comment at `:162-163` says why, "a silent no-op REVOKE shipped twice before"). Write `REVOKE DELETE ON public.api_keys FROM authenticated, anon;` and assert it in the verify block with `has_table_privilege(... 'DELETE')` for both roles. That same file's `:187-194` verify asserts `authenticated` STILL HAS `DELETE`; that check lives in the 2026-08 migration's own verify, not in a later one, so it does not abort this apply. The gate that pins it is arm 4 of `test_api_keys_exchange_not_user_writable.sql` (see section 5).

**1d. DROP + CREATE with a new optional argument, ACL re-issued.** Analog `20261123180000_api_keys_venue_server.sql`: header reasoning `:31-42`, DROP `:97-99`, ACL `:227-232`, COMMENT with the "EXACTLY ONE OVERLOAD" sentence `:234-237`, verify `:247-292`. Use the X1 pick for the DROP.
```sql
-- STEP: the drop. Exact arg types, no IF EXISTS, no CASCADE (X1).
DROP FUNCTION public.disconnect_allocator_api_key(uuid);
DROP FUNCTION public.delete_allocator_api_key(uuid, boolean);
-- CREATE FUNCTION (NOT "CREATE OR REPLACE": a defaulted trailing parameter mints a 2nd overload
-- and every call is then 42725 / PGRST203; RESEARCH Q1 probe).
```
```sql
-- ACL pair, re-issued because the DROP destroys it (pg_default_acl re-grants anon).
-- disconnect, reconnect: 20260422101911:102-105   delete: 20261104120000:221-222
REVOKE ALL ON FUNCTION public.disconnect_allocator_api_key(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.disconnect_allocator_api_key(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_allocator_api_key(uuid, boolean, text) TO authenticated, service_role;
```
Keep `p_api_key_id` first and `p_cascade_holdings` second, byte-identical names and order, so a named-argument call from the shipped UI still resolves (CONTEXT C4/C5). The new `p_history_inclusion text DEFAULT NULL` goes LAST.

**1e. Re-base delete, disconnect, reconnect.**
- **Delete.** COPY from `20261104120000:154-219`: signature shape, `SECURITY DEFINER`, `SET search_path = public, pg_temp`, `SET lock_timeout = '3s'`, `pg_advisory_xact_lock(hashtext('alloc:' || auth.uid()::text))` (`:176`), the ownership `42501` raise (`:182-185`), return type `integer`. DO NOT COPY steps 2 to 4 (`:187-215`: the holdings cascade `DELETE`, the `DELETE FROM api_keys`, the last-key `allocator_equity_derived` wipe): the tombstone deletes nothing. The ownership read becomes `SELECT ... FROM public.api_keys WHERE id = p_api_key_id AND user_id = v_uid FOR UPDATE` (the lock form is copied from `20260927180000:155-160`; it must WAIT, never `SKIP LOCKED`).
- **Disconnect.** Body analog `20260422101911:58-97`: `v_uid UUID := auth.uid()`, the `not_authenticated` 42501 raise, the ownership check, the idempotent `IF v_already_disc IS NOT NULL THEN RETURN false;`. Add the enqueue call after the `UPDATE`. A tombstone already has `disconnected_at`, so it returns false at that same idempotent branch with no change.
- **Reconnect.** Analog `20261126140500:90-165`. **Byte-identical except the lines you add** (the nine `RECON-*` twins in `test_api_keys_account_identity.sql` each carry a `find` string over exactly these lines; any rewrite turns them `no-red`, RESEARCH Pitfall 2). Additions only: select `deleted_at` in the existing `SELECT ... INTO` (`:111-113`); after the ownership check (`:115-118`) add `IF v_deleted_at IS NOT NULL THEN RAISE EXCEPTION 'KEY_DELETED' USING ERRCODE = '55000'; END IF;`; set `reconnected_at = now()` in the existing `UPDATE` (`:151-158`); enqueue `derive_broker_dailies` for the key. DO NOT touch the refusal block `:136-149` or the `history_inclusion = NULL` line `:155`. The `KEY_DELETED` errcode is `55000` (not `23505`: the shipped reconnect UI maps `23505` to "already connected", `AllocatorExchangeManager.tsx` `handleReconnect`, symbol `RECONNECT_ACCOUNT_ALREADY_CONNECTED`).

**1f. The private enqueue helper (`_enqueue_lifecycle_recompute`).** Analog `20260927180000_working_holder_rule_d18.sql` (`set_departed_key_history_inclusion`). Copy list and do-not-copy list, so the planner does not re-derive it:

COPY (lock, flip, enqueue):
```sql
-- :211-216  lock the claimable rows. RESEARCH Pattern 1 narrows this to ('pending','failed_retry'):
PERFORM 1
   FROM public.compute_jobs
  WHERE allocator_id = v_uid
    AND kind = 'derive_allocator_equity'
    AND status IN ('pending', 'failed_retry', 'running', 'done_pending_children')   -- 294: DROP 'running','done_pending_children'
    FOR UPDATE;
```
```sql
-- :330-362  the failed_retry promotion (a SOLE failed_retry row is reused, never given a pending twin)
    SELECT cj.id INTO v_job
      FROM public.compute_jobs cj
     WHERE cj.allocator_id = v_uid AND cj.kind = 'derive_allocator_equity'
       AND cj.status = 'failed_retry'
       AND NOT EXISTS (SELECT 1 FROM public.compute_jobs o
                        WHERE o.allocator_id = v_uid AND o.kind = 'derive_allocator_equity'
                          AND o.status IN ('pending', 'running', 'done_pending_children'))
     ORDER BY cj.next_attempt_at, cj.id LIMIT 1;
    -- then UPDATE ... SET status='pending', next_attempt_at=now(), claimed_at=NULL, claimed_by=NULL, claim_token=NULL
    --      WHERE id = v_job AND status = 'failed_retry' RETURNING id INTO v_job;
```
```sql
-- :375-380  the enqueue call. NO p_metadata (RESEARCH anti-pattern: it writes a dedup event row).
        v_job := enqueue_compute_job(
          p_strategy_id  := NULL,
          p_kind         := 'derive_allocator_equity',
          p_allocator_id := v_uid
        );
```
DO NOT COPY (each is a refusal this phase forbids, CONTEXT "A lifecycle action is NEVER refused because a compose is running"):
- `:218-240` the Step 2 `HISTORY_RECOMPOSE_IN_PROGRESS` 55006 refusal and the `running` lookup before it;
- `:357-360` the `EXCEPTION WHEN unique_violation THEN RAISE ... HISTORY_RECOMPOSE_REQUEUED` (55006). On a unique_violation at the flip, FALL THROUGH to the enqueue, whose dedup hands the winner back;
- `:381-386` the `serialization_failure -> HISTORY_RECOMPOSE_RACED` 55006 mapping. 294's rule is: retry once, then raise a NEW named error that is not 55006 and roll the whole action back;
- `:395-418` the Step 3 re-lock and the `IF v_job_status = 'running' THEN RAISE ... 55006`, the `EXIT WHEN`, and the second-pass `RAISE`;
- the `KEY_NOT_DEPARTED` raise `:183-188`: satisfied by construction because the same statement makes the key departed.
The only part of the retry LOOP worth keeping is its shape (`FOR v_attempt IN 1..2 LOOP`, `:330`) for the "retry once on serialization_failure" requirement.

The helper must be `SECURITY DEFINER`, `SET search_path = public, pg_catalog`, and `REVOKE ALL ... FROM PUBLIC, anon, authenticated` (a new function inherits default EXECUTE for `anon`, `authenticated`, `service_role` from `pg_default_acl`; fixture `scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql` reproduces that on the lane). Analog for a revoke-from-every-API-role ACL with `service_role`-only grant: `20261123180000:227-232`; the helper takes NO `service_role` grant (it is called only from definer RPCs).

**1g. Owner-scoped status read RPC (`get_allocator_recompute_state` or planner's name).** Analog `supabase/schema/functions/get_user_compute_jobs.sql` (owner migration `20260826140000_compute_jobs_error_kind_orphaned.sql`; its structure comes from `20260516104201`): `LANGUAGE plpgsql`, `SECURITY DEFINER`, `SET search_path = public, pg_catalog`, `STABLE`, `v_auth_uid UUID := auth.uid(); IF v_auth_uid IS NULL THEN RETURN; END IF;`, `RETURN QUERY SELECT` with `NULL::TEXT AS last_error` (redacted). COPY: the `auth.uid() IS NULL -> empty` early return, the redaction, the STABLE/search_path attributes, and return only the columns the note needs. DO NOT copy its `LEFT JOIN strategies/portfolios` (an allocator or api-key scoped job has neither; that is the reason a new RPC exists). Scope by `allocator_id = auth.uid()` and `api_key_id IN (SELECT id FROM public.api_keys WHERE user_id = auth.uid())`. ACL pair: `REVOKE ALL ... FROM PUBLIC, anon; GRANT EXECUTE ... TO authenticated;` exactly as `20261220120000:130-131` (that file also grants `service_role`; a status read for the owner needs only `authenticated`).

Verify-block layout analog `20261220120000:136-195` (one-overload count via `pg_proc`/`pronamespace = 'public'::regnamespace`, `to_regprocedure`, `prosecdef`, `provolatile`, `proconfig` search_path, `has_function_privilege` for `authenticated`/`anon`, `aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner)))` grantee `0` for PUBLIC).

**1h. Link-writer triggers (tombstone check).** Two functions are re-based: `check_strategy_api_key_ownership` and `enforce_strategy_keys_owner_coherence`. Both snapshots are generated; the TEXT TO COPY is in their source migrations (`20260410225610_sec005_follow_ups.sql` STEP 3 and `20260710120000_strategy_keys.sql` section 3). Existing shape, snapshot `supabase/schema/functions/check_strategy_api_key_ownership.sql`:
```sql
  IF NOT EXISTS (
    SELECT 1 FROM public.api_keys
    WHERE id = NEW.api_key_id AND user_id = NEW.user_id
    FOR SHARE
  ) THEN
    RAISE EXCEPTION 'api_key_id % does not belong to user % (cross-tenant linkage blocked by migration 028/029)', ...
      USING ERRCODE = 'insufficient_privilege';
```
Add `AND deleted_at IS NULL` INSIDE that locking read (RESEARCH Q7). For `enforce_strategy_keys_owner_coherence` the existing key read is a PLAIN `SELECT user_id INTO v_key_owner FROM api_keys WHERE id = NEW.api_key_id;` and must become a locking read (`FOR SHARE`) that also reads `deleted_at`, applied only on `TG_OP = 'INSERT' OR NEW.api_key_id IS DISTINCT FROM OLD.api_key_id`. KEEP the least-disclosure rule in its comment block (ADR-0020: echo only caller-supplied `NEW.*`, never a resolved owner id, and keep the `must match` / `cross-tenant` arms distinct, pinned by `test_strategy_keys_rls.sql`). The refusal for a tombstone must be a constant message with no id or name. Do NOT re-base `set_departed_key_history_inclusion` or `enforce_api_keys_account_share_same_owner` (their ~25 `RED-UNDER-M` twins edit `20260927180000` and `20260925120000`).

**1i. The strategy-link predicate.** One named SQL function `public._api_key_feeds_strategy(uuid) RETURNS boolean` (STABLE, SECDEF, revoked from API roles), body exactly the two EXISTS in RESEARCH Q7, called from the delete RPC and both link triggers. Its TS twin is `src/app/api/keys/feeds/route.ts:~101-124` (reads `strategy_keys` with NO status filter, then `strategies` by `user_id` + `api_key_id`). Analog for an owner of "one predicate used in three places": none in the repo; follow the `20261220120000` function style.

**1j. Error names.** Pattern is `RAISE EXCEPTION '<NAME>' USING ERRCODE = '<code>', DETAIL = '...'` as `20260927180000:183-188`. Spellings fixed by CONTEXT: `KEY_DELETED` (`55000`), `KEY_LINKED_TO_STRATEGY` (`23503`, constant message, no strategy name, UI-SPEC S8.3 R9), plus one queue-race name that is NOT `55006` (planner picks; mirror `HISTORY_RECOMPOSE_RACED`'s role without its code).

**Verify block warning (applies to the whole file).** CATALOGUE ONLY, no row read (lint `scripts/lint-migration-data-dependence.mjs`; `20261126140500:47-49,173-180`: "Deliberately NOT asserted: the reconnect body text ... A verify block that read them would abort the apply of a mutated copy before the gate could go RED"). Do not assert any function body text, because the gate twins edit exactly that text.

---

### 2. `supabase/migrations/down/<ts>-rollback.sql`

**Analog:** `supabase/migrations/down/20261220120000-rollback.sql`. COPY the header layout: "Manual, off the auto-apply path", "WHAT IT UNDOES", "WHAT ROLLING BACK COSTS", "ORDER AFTER PR-n", the ledger-row warning. For 294 the order warning is the reverse of that file's: roll back the PR3 UI and PR2 readers first (the column grant and the `deleted_at` column must outlive the code that selects them, `20261125132334:42-44`), and say plainly that a credential wipe on PROD is not undone by any rollback.

---

### 3. `supabase/tests/test_key_lifecycle_*.sql` (new gate file(s), request-response + event-driven)

**Frame, sentinel, catalogue and ACL arms.** Analog `supabase/tests/test_read_strategy_dollar_figures.sql`. Take: the header block (WHY, THE LOCKED CONTRACT, THE ARMS in execution order, "ORDER IS LOAD-BEARING" `:26-28`, THE SUPAUTILS RULE `:53-57`, NO SKIP-WHEN-UNAPPLIED `:59-61`), `BEGIN; ... ROLLBACK;` (`:95`, last line), `pg_temp` seeding helpers (`:101-139`), one outer `DO $$ ... $$` ending in the sentinel notice (`RAISE NOTICE 'ALL N ARMS EXECUTED (<names>): ...'`).

Catalogue arm shape, COPY (post-apply `sql` twins because the migration's own verify block would abort an `edit` twin's apply):
```sql
  -- ===== ARM FN-ONE ...   (:229-245)
  -- RED-UNDER: ... CREATE a second overload ... A post-apply `sql` step ...
  -- RED-UNDER-M: {"arm":"FN-ONE","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public.read_strategy_dollar_figures(p_a uuid[], p_b boolean) RETURNS integer LANGUAGE sql AS $f$ SELECT 1 $f$"}]}
  v_oid := to_regprocedure('public.read_strategy_dollar_figures(uuid[])');
  SELECT count(*) INTO v_n_fn FROM pg_proc p
   WHERE p.proname = 'read_strategy_dollar_figures' AND p.pronamespace = 'public'::regnamespace;
  IF v_oid IS NULL OR v_n_fn <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (FN-ONE): ...';
```
ACL arms COPY (`:295-333`): `aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner)))` with `a.grantee = 0` for PUBLIC; `has_function_privilege('anon'|'authenticated'|'service_role', v_oid, 'EXECUTE')`; twins are `{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION ... TO PUBLIC"}` etc. For 294 add one ACL arm per helper asserting all four roles hold NO execute on the private helper (RESEARCH Pitfall 4), and the arity arms for `pronargs` (disconnect 2, delete 3) plus the "exactly 1 overload per name" arm (RESEARCH Pitfall 1).

**Impersonation and the enqueue behaviour arms.** Analog `supabase/tests/test_api_keys_account_identity.sql` (`$hist$` block). COPY the impersonation idiom WITHOUT any `SET ROLE` (X3):
```sql
-- test_api_keys_account_identity.sql:552-553  (header :62-64 states the rule)
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', uid_a::text, 'role', 'authenticated')::text, true);
  ...
  PERFORM set_config('request.jwt.claims', '', true);   -- :813
```
Call the lifecycle RPCs directly as the session owner after setting claims. Never call a `REVOKE`d helper under a switched role. Assert the helper's denial through `has_function_privilege` only.

COPY the state-seeding shapes for the KR arms (these are one-to-one with `HIST-*`):
- worker claims the pending job: `:801-804` (`UPDATE compute_jobs SET status='running', claimed_at=now(), claimed_by='...', claim_token=gen_random_uuid() WHERE allocator_id = uid_a AND kind='derive_allocator_equity' AND status='pending'`) -> arm `KR-fold-running` (294 expectation is the OPPOSITE of `HIST-running`: NO 55006, state change committed, row count stays 1);
- `failed_retry` seed: `:845-850` -> `KR-failed-retry-reuse` (assert the same row id back to `pending`, `next_attempt_at <= now()`, `claimed_at/by/claim_token` NULL, exactly one non-terminal row; copy the long assertion `:893-902`);
- another tenant's `failed_retry` row left untouched: `:852-886` (`HIST-tenant`) -> `KR-tenant`.
Twin form to copy: `-- RED-UNDER-M: {"arm":"HIST-retry","apply":[{"kind":"edit","file":"supabase/migrations/20260927180000_working_holder_rule_d18.sql","find":"     AND cj.status = 'failed_retry'","replace":"     AND FALSE","occurrences":1}]}` (`:841`) retargeted at the NEW migration file with a `find` that occurs exactly once there.

**Race arms (`KR-race-once`, `KR-race-twice`).** Two analogs; combine as follows.
- `HIST-requeued` (`test_api_keys_account_identity.sql:906-968`) is the single-session stand-in with a test-local trigger created inside the arm and dropped BEFORE any assertion (`:932-956`). COPY that discipline. Its trigger fires on `BEFORE UPDATE` for the flip; 294 needs a trigger that raises `serialization_failure` on `BEFORE INSERT` into `compute_jobs`, once (`KR-race-once`) or always (`KR-race-twice`).
- `test_enqueue_race_loss_40001.sql:115-150`: use sequences as the once-only arm and the counter, because "a sequence is not rolled back with the inner exception block that captures the raise" (header `:60-70`). COPY `CREATE SCHEMA ...; CREATE SEQUENCE ...shots;` and `IF nextval('<seq>') > 1 THEN RETURN NEW; END IF;`. DO NOT copy that file's `SET LOCAL ROLE service_role` calls (`:164-174`): call the RPC under claims only.
- `KR-race-twice` asserts BOTH that the RPC raises the named non-55006 error AND that `api_keys` is unchanged (the plpgsql sub-transaction rolled the `UPDATE` back): this is the proof of "the action and its recompute commit together or not at all".
- Header comment to copy in spirit (`test_api_keys_account_identity.sql:920-922`): "WHAT THIS DOES NOT SHOW: a real second backend ... That wait is reasoned; the trigger reproduces the collision and the handler's answer." Also keep the repo's wording `REASONED, NOT MEASURED` for the two-backend lock claims (`20260927180000:320-329`).

**Annotation grammar and setup list.**
- `RED-UNDER-SETUP`: copy the line from `test_api_keys_account_identity.sql:69` (it already carries fixtures 01, 15, 02, 03, 05, 07, 11, 20, 21, 24, 36, 04 and every migration through `20261126140500`), append the new migration LAST, and add whatever the history-kept arms need (`20260624120000` per-key `csv_daily_returns`, `20261029120000` `api_key_nav_marks`, `20261101120000` flow prices). Measure, do not guess: `node scripts/mutation-runner/run.mjs --file supabase/tests/<new>.sql` (a narrowed diagnostic run that never exits 0). The lane builds `api_keys` from FIXTURES `03` and `21`, so the `DROP NOT NULL` and the three CHECKs replay only if those fixtures precede the migration.
- A twin of kind `edit` mutates a COPY of the migration (`find` must occur exactly once, `occurrences: 1`); kind `sql` runs a statement after the apply. Use `sql` for every catalogue/ACL/CHECK arm (twin = `ALTER TABLE public.api_keys DROP CONSTRAINT <name>`, as `ACCT-a` at `test_api_keys_account_identity.sql:176`) and `edit` for body-behaviour arms. A layered twin that must also stand down the migration's own verify uses two `edit` steps (`FN-SHAPE` `:284-289`; `R1` of `test_enqueue_race_loss_40001.sql:129`).
- Grammar reference: `scripts/mutation-runner/GRAMMAR.md`. Lint rules for the file: `node scripts/lint-sql-gates.mjs --self-test` then the corpus scan. R1: handlers only record `SQLSTATE`/message/constraint, every probe runs after the handler's `END`. Capture with `GET STACKED DIAGNOSTICS v_err = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT` (`:811`).

**Erasure arm (`KD-erasure`).** Analog `test_api_key_flow_prices.sql` arm 6 (`:410-470`: one key deleted through the owner path, one through `DELETE FROM auth.users WHERE id = v_b`, a control user untouched) and `test_sanitize_user_hardening.sql:301` (`PERFORM set_config('quantalyze.sanitize_in_progress', 'on', true);`). Seed an `allocator_holdings` row ON the tombstone (FK is RESTRICT, RESEARCH Q6), exercise both real paths, and MEASURE the result on the lane rather than assuming it.

**Hard-delete arm re-basing.** See section 5; the new file must not use `delete_allocator_api_key` as its hard-delete.

---

### 4. Census edits that a new sentinel-bearing gate file moves (PR1)

**Analog: commit `2b326b45d` (Phase 297 PR-1), the whole diff.** The files it touched are the exact list for 294. Copy the SHAPE of each edit, never the numbers.

| File | What moved there | Anchor (grep, do not restate values) |
|---|---|---|
| `.github/workflows/ci.yml` | anti-skip table row `#   test_<new>.sql   <N>` placed in the contiguous equally-indented block; one dated "Re-measured" paragraph above it; `SENTINEL_FLOOR=` and `ARMS_FLOOR=` plus the `+ N` term in the sum comment | `grep -n 'SENTINEL_FLOOR=\|ARMS_FLOOR=' .github/workflows/ci.yml` and the table row for `test_read_strategy_dollar_figures.sql` |
| `scripts/mutation-floors.mjs` | `FILES_FLOOR` raised by the count of new annotated files; `ARMS_FLOOR` raised by the new twin count; each with a dated RAISED + MEASURED comment from ONE full runner run | `grep -nE '^export const (FILES_FLOOR\|ARMS_FLOOR\|WAIVED_CEILING)' scripts/mutation-floors.mjs` |
| `scripts/dump-sql-functions.ts` | one `NAME_SET_RATCHET` row per NEW function (`side: "snapshot-only"`, `capturedAt`, `clearedBy: "a re-dump of supabase/schema/baseline.sql taken after its migration applied to PROD"`, `reason`) | `grep -n 'export const NAME_SET_RATCHET' scripts/dump-sql-functions.ts`; read the Phase 297 row right under it |
| `scripts/baseline-content-drift-check.mjs` | `COMPARED_FLOOR` raised for each NEW function; a CHANGED ARITY changes the name/arity identity, so measure the rows with the script itself | `grep -n 'COMPARED_FLOOR =' scripts/baseline-content-drift-check.mjs` |
| `src/__tests__/drift-check-scripts.test.ts`, `gate-family-meta.test.ts`, `mutation-annotation-parser.test.ts`, `lint-sql-gates.test.ts`, `mutation-runner-floors.test.ts` | pins that carry the same floor numbers or corpus counts; each seen RED at its old value first | run the file; the failing assertion names the value |
| `docs/sql-gate-lineage.md` | one dated entry per gate file | the "Phase 297 DOLLARREAD, plan 04" entry |

Rules that bind this section: `WAIVED_CEILING` stays 0; floors are read by symbol and raised only to a value measured by ONE full `node scripts/mutation-runner/run.mjs` run on the final SQL bytes; the narrowed `--file` run enforces no floor. `ci-anti-skip-gate.contract.test.ts` re-derives the table from the corpus and goes red on a mismatch. The post-apply baseline re-dump PR (pre-authorized) deletes the `NAME_SET_RATCHET` rows it clears and regenerates `supabase/schema/baseline-carried-migrations.txt` in the SAME commit.

---

### 5. Existing gates re-based in the same commit as the migration (PR1)

All are self-analog edits; the pattern to copy is the guard for WHICH delete they use.

| File | Today's hard-delete use | Re-base |
|---|---|---|
| `supabase/tests/test_api_key_flow_prices.sql` arm 6 | `PERFORM public.delete_allocator_api_key(v_ka, false);` under `SET LOCAL ROLE authenticated` (`:441`), then `count(*) FROM api_keys WHERE id = v_ka` = 0 and price rows gone through FK CASCADE; twin edits `20261101120000` `ON DELETE CASCADE -> NO ACTION` (`:410-417`) | the "key is deleted" step becomes a TRUE delete (`DELETE FROM public.api_keys WHERE id = v_ka` as the table owner) so the FK-cascade twin still bites; add a NEW arm that the RPC KEEPS the price rows. Keep the second half (`DELETE FROM auth.users`, `:~460-470`) as is. |
| `supabase/tests/test_api_key_nav_marks.sql` arm 6 (`~:402-428`) | same shape for `api_key_nav_marks` | same |
| `supabase/tests/test_api_keys_account_identity.sql` ACCT-j (`~:364-387`) | `delete_allocator_api_key` and "leave the dependent with holder AND kind NULL" (the `ON DELETE SET NULL` action) | true delete for the SET NULL arm; the RPC path gets its own arm (a tombstone keeps `account_shared_with_api_key_id` pointing at it). Also re-point the nine `RECON-*` twins at the NEW migration file (their `find` strings are the reconnect refusal block and the `history_inclusion = NULL` line, which section 1e keeps byte-identical). |
| `supabase/tests/test_mt5_server_clock_readings.sql` (`~:647-690`) | `delete_allocator_api_key(v_ka, false)` "still erase the readings" through the cascade | true delete; RPC arm asserts the readings are KEPT |
| `supabase/tests/test_api_key_delete_atomicity.sql` | Part 1 `pronargs = 2` (`:69-77`), `has_function_privilege(... 'public.delete_allocator_api_key(uuid, boolean)', 'EXECUTE')` (`:103-108`), `hashtext('alloc:'` lock pin (`:81-84`), lock_timeout pin (`:96`); Part 3 last-key cascade (`:226+`) | arity 3 and the 3-arg signature in the privilege probes; keep the lock and `lock_timeout` pins; Part 3 becomes tombstone shape + history kept + NO last-key wipe. It has no `RED-UNDER` markers, so it runs on `sql-tests` only. |
| `supabase/tests/test_api_keys_exchange_not_user_writable.sql` arm 4 (`:315-332`, header `:35-37`) | asserts the owner CAN `DELETE` ("DELETE is a live client path (ApiKeyManager)") and its twin | with `REVOKE DELETE` the owner CANNOT; invert the arm (positive control stays SELECT), keep the header honest: no browser code deletes `api_keys` (the two compensating deletes in `src/app/api/strategies/create-with-key/route.ts` and `src/app/api/keys/validate-and-encrypt/route.ts` run on the service client). Its migration's own verify (`20260810120000:187-194`) asserts `has_table_privilege('authenticated','public.api_keys','DELETE')` at ITS apply time and is not re-run. |
| `src/__tests__/oneaccountonce-delete-sql-exec.test.ts`, `holdings-history-reader-census.test.ts`, `delete-allocator-api-key-rpc.test.ts`, `audit-coverage.test.ts`, `legacyretire-runbook-forms.test.ts` | read `supabase/schema/functions/delete_allocator_api_key.sql` by name or assert the migration 069 semantics | regenerate the snapshot first, then update expected symbols; rewrite `delete-allocator-api-key-rpc.test.ts` to the tombstone contract |

---

### 6. `analytics-service/services/job_worker.py` (PR2; service, event-driven)

**Self-analog.** Symbol anchors: `async def run_derive_allocator_equity_job`, `_markers_rechecked`, `def _load_keys`, `markers_at_load`, `markers_now`, `async def _persist_refusal`. Line ranges at `ee94b9ef6`: function starts `20523`; `_persist_refusal` `20592-20622`; `_load_keys` `20625-20639`; `markers_at_load` `20644-20647`; step 5a `22474-22509`; `_upsert_curve` `22513-22524`.

Current `_load_keys` select list (`:20629-20634`), to which `deleted_at` is added (deploy order: PR2 only, PostgREST answers 400 for an unknown column):
```python
.select(
    "id,is_active,sync_status,disconnected_at,"
    "exchange,venue_account_id,venue_server,"
    "account_shared_with_api_key_id,account_share_kind,"
    "history_inclusion"
)
.eq("user_id", allocator_id)
```
Current marker tuple and re-read (`:20644-20647`, `:22485-22509`), the code to extend. Keep the recursion contract (redo once, second change ends `FAILED` `error_kind="transient"`):
```python
markers_now = {
    (r["id"], r.get("account_shared_with_api_key_id"), r.get("account_share_kind"))
    for r in await db_execute(_load_keys)
}
if markers_now != markers_at_load:
    if _markers_rechecked:
        ...
        return DispatchResult(outcome=DispatchOutcome.FAILED, error_message=("derive_allocator_equity: share markers changed again during the recompose; retrying so the curve is built from the current markers"), error_kind="transient")
    ...
    return await run_derive_allocator_equity_job(job, _markers_rechecked=True)
```
Extension rules (RESEARCH Q4 / C1 / C2, CONTEXT "Resolved after research"):
- tuple becomes `(id, share_with, share_kind, bool(is_active), disconnected_at, deleted_at, history_inclusion, sync_status in NOT_WORKING_SYNC_STATUSES)`. `NOT_WORKING_SYNC_STATUSES = frozenset({"revoked","sign_in_failed","error"})` already exists in `services/allocator_equity_derive.py` (`grep -n NOT_WORKING_SYNC_STATUSES`). Collapsing status to that boolean is what stops `idle`/`syncing`/`complete` churn from triggering recompose.
- Factor 5a into ONE local coroutine and call it ahead of EVERY persist: the eight `_persist_refusal(...)` call sites (`grep -n "_persist_refusal(" analytics-service/services/job_worker.py`; at `ee94b9ef6` lines 20765, 20962, 21006, 21071, 22099, 22282, 22456, 22461) and `_upsert_curve`. Today 5a runs only on the success path, after every refusal exit (C2).
- It must be fully typed: CI runs mypy strict on `analytics-service/` (memory rule "agent gates include mypy").

**Watermark (C3 / OQ-2).** `refusal_payload` in `analytics-service/services/allocator_equity_derive.py` (`grep -n "def refusal_payload"`, `:308` at HEAD) and the curve payload are the two writers; a new optional field in both. Check the TS reader tolerates an extra key before shipping (`extractTrustworthyDerivedSeries` / `derivedPayloadRejection` in `src/lib/queries.ts`, assumption A3).

---

### 7. `analytics-service/tests/test_derive_allocator_equity_job.py` (PR2; pytest, event-driven)

**Analog:** `test_a_marker_that_lands_mid_compose_is_recomposed_before_the_curve_is_saved` (`:1617-1663`) and its sibling `test_a_marker_that_lands_during_the_redo_ends_transient_without_a_curve` (`:1666-1710`). COPY the fixture helpers `_gate_key` (`:1361`), `_series_rows` (`:1388`), `_run_gate` (`:1413`), `_curve_upserts` (`:1423`), `_refusal_upserts` (`:1430`), `_assert_refusal_recorded` (`:1446`) and the injection idiom (the `fake.on_read` hook that mutates `fake.rows["api_keys"]` when the compose reads `csv_daily_returns`, `:1639-1652`).
```python
def _stamper_marks_b_after_the_compose_read_its_returns(table: str) -> None:
    nonlocal marked
    if table == "api_keys":
        api_key_reads.append(1)
    elif table == "csv_daily_returns" and not marked:
        marked = True
        for row in fake.rows["api_keys"]:
            if row["id"] == "key-B":
                row["account_share_kind"] = "duplicate"
                row["account_shared_with_api_key_id"] = "key-H"
fake.on_read = _stamper_marks_b_after_the_compose_read_its_returns
...
assert len(api_key_reads) == 4, ("first load, the re-read that sees the marker, the redo's own load, then the redo's re-read ...")
```
New cases (RESEARCH Q4): a disconnect landing mid-compose sets `disconnected_at`; a delete landing mid-compose sets `deleted_at` + `is_active=False`; a sibling `sync_status` `idle -> syncing` flip causes NO recompose (`api_key_reads` stays 2); a change landing before a refusal exit (use a refusal seed such as `_refusal_case_compose_empty` `:1912`) is re-read before `_persist_refusal`; a second change ends `FAILED`/`transient`. Run only from `analytics-service/`, never `importlib.reload`. Each test must go RED when the production line it protects is neutered (byte backup, `cmp`, restore; PROOF-01).

---

### 8. `src/lib/recompute-state.ts` (new server reader) and queries.ts wiring (PR2; request-response)

**Analog for the reader:** `src/lib/dollar-figures.ts` (module header `:1-22`, `readViewerAum` `:52-129`). COPY: the import rule (only the `SupabaseClient` TYPE and `captureToSentry`), the caller passes its request client (never builds one; an admin client would defeat owner scoping), "Never throws. Every failure logs to the console first, then reports to Sentry once per call", null on failure vs empty on "none" (a failed read is not "no recompute pending"), `hold?: (capture: Promise<unknown>) => void` for server callers (`src/lib/hold-capture.ts`).
```ts
// dollar-figures.ts:79-83
supabase
  .rpc("read_strategy_dollar_figures", { p_strategy_ids: chunk })
  .select("strategy_id, aum"),
// :88-94  error -> reportFailure(...); return null;
// :95-102 non-array -> reportFailure(...); return null;
// :103-114 per-row shape check, malformed rows counted, all-malformed -> null
```
**Second analog (owner RPC, no-uid trap):** `src/lib/compute-jobs-read.ts:49-66` (`rpcOnce`) and its PRECONDITION comment `:15-20`: the RPC answers `[]` with NO error when `auth.uid()` is null, the same bytes as "no jobs", so call it only after the session resolved a user. COPY that warning into the new reader's header.

**queries.ts.** Self-analog: `getMyAllocationDashboard` (`src/lib/queries.ts`, grep `allocator_equity_derived`). The derived-row read (`:5575-5601`) selects `payload, computed_at` as the USER client with `.eq("allocator_id", userId)` (owner RLS plus defence-in-depth). The note needs the RAW `derivedRow.computed_at`, NOT `derivedCurveComputedAt`, which is `curveForSource !== null ? (derivedRow?.computed_at ?? null) : null` (`:5229-5230`) and is null on a refusal row (RESEARCH Pitfall 6). Expose it as a new payload field. Keep the failure path pattern: log, `scheduleDerivedRowCapture(captureToSentry(...))`, return the failed sentinel (`DERIVED_ROW_READ_FAILED`, `:5582-5596`).

**constants.ts.** Self-analog: the `venue_server` entry (`src/lib/constants.ts:200-208`) and the string-literal type at `:212-213`. Add `"deleted_at"` and `"reconnected_at"` to BOTH `API_KEY_USER_COLUMNS_ARR` and the `as "id, user_id, ..."` literal, with a comment block in the same form ("Migration <ts> ... GRANT SELECT (deleted_at, reconnected_at) ... Code PR only: PROD applied the GRANT before this list gained the columns"). Ordering rule: the GRANT merges in PR1; this list moves only after the PROD apply (RESEARCH Pitfall 3, else 42501 on every user-scoped `api_keys` select).

---

### 9. `src/__tests__/recompute-schedule-pin.test.ts` and `src/lib/recompute-schedule.ts` (PR2)

**Pin analog:** `src/__tests__/prod-prober-dispatch-wiring.test.ts:308-362`.
```ts
const MANIFEST_PATH = join(REPO_ROOT, "scripts", "prod-prober", "cron-manifest.json");
interface ManifestJob { jobname: string; schedule: string; command: string; active: boolean; }
function readManifest(): Manifest { return JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as Manifest; }
function hourlyMinute(manifest: Manifest, jobname: string): number {
  const job = manifest.jobs.find((j) => j.jobname === jobname);
  if (!job) throw new Error(`MANIFEST JOB MISSING: ${jobname} is not a job in scripts/prod-prober/cron-manifest.json`);
```
COPY the named-throw discipline (a missing job THROWS by name; an absent subject is never an empty pass). The job is `derive-allocator-key-dailies` (a hyphenated jobname; `schedule` `"40 0 * * *"` at `scripts/prod-prober/cron-manifest.json` around the `jobid: 42` row). The constant `DAILY_RECOMPUTE_CRON` is pinned EQUAL to the manifest entry; do not read a migration body (PROD was moved by hand). No time literal in copy or component.

---

### 10. `src/__tests__/key-feeds-sql-parity.test.ts` (PR2) - flag for the planner

Two reasonable shapes. RESEARCH proposes a live-lane parity run (seed fixture, run the SQL predicate and the `/api/keys/feeds` handler, compare linked sets). The repo's existing SQL-to-TS parity pattern is different and needs no live database: **`src/lib/factsheet/viewer-aum.parity.test.ts`**, which parses a literal oracle out of the SQL gate between `-- PARITY-TABLE BEGIN` / `-- PARITY-TABLE END` (`:1-60`), fails by name on a missing/duplicate marker, a non-parsing line, a wrong row count, or a duplicate combination, and runs the TS rule over the same rows. Recommended for the planner (flagged choice): put a literal fixture table in the new SQL gate (rows of "single-key link / composite member of an archived strategy / neither" -> linked yes/no), run the SQL predicate over it in the gate, and have the TS test run the `/api/keys/feeds` classification over the same rows (use the route's exported helpers in `src/lib/key-feeds.ts`). Pick one and say why in the plan; do not blend.

---

### 11. `src/app/api/keys/[id]/rotate-secret/route.ts` and `src/lib/api/rotate-key-secret.ts` (PR2)

**Self-analog.** `persistRotatedSecret` update (`rotate-key-secret.ts:~104-124`, grep `attemptPersist`) filters `.eq("id").eq("user_id").eq("exchange","mt5")` and writes all five ciphertext columns; the route's pre-read is `.select("id, user_id, exchange, venue_account_id, disconnected_at, is_active")` at `route.ts:~238`. Add `deleted_at` to the pre-read, answer a named 409 before the seam call when set, and add `.is("deleted_at", null)` to the update (RESEARCH C6 defence in depth; the reverse CHECK is the backstop). Mirror the route's existing named-error response style (read the neighbouring `exchange !== "mt5"` branch at `route.ts:~259` for the shape).

---

### 12. `src/components/exchanges/AllocatorExchangeManager.tsx` (PR3; component, request-response)

**Self-analog.** Symbols: `openDeleteConfirm`, `runDeleteChecks`, `handleDeleteKey`, `handleReconnect`, `renderDepartedHistory`, `offersDeleteKey`, the `<Modal` at `:2085` (title `:2095`, body `:2096-2100`). Line numbers at `ee94b9ef6`: file 2292 lines; literals `DELETE_REMOVES_HISTORY_HEAD` / `DELETE_REMOVES_HISTORY` `:411-412`, `MANAGER_KEY_HAS_HOLDINGS_ERROR` `:425-426`, `OWNER_KEY_HAS_HOLDINGS_ERROR` `:430-431`, `CASCADE_REMOVES_DERIVED_HISTORY` `:432-433`; `openDeleteConfirm` `:1021`; `runDeleteChecks` `:1031`; `handleDeleteKey` `:1066`; `handleReconnect` `:1173`.

The two-branch RPC call that PR3 collapses (`:1076-1090`):
```tsx
if (cascadeHoldings || hardDelete) {
  const { error } = await supabase.rpc(
    "delete_allocator_api_key",
    cascadeHoldings
      ? { p_api_key_id: keyId, p_cascade_holdings: true }
      : { p_api_key_id: keyId, p_cascade_holdings: false },
  );
  ...
  if (hardDelete && error.code === "23503" && !managerOnly) void runDeleteChecks(keyId);
```
The shipped error mapping to keep and re-aim: `error.code === "23503"` answers by re-running `runDeleteChecks`, which re-reads the feeds and names the strategy; the refusal SENTENCE is the UI's, built from the feeds read (no strategy name comes from the server, UI-SPEC S8.3 R9). The sentence appears as `role="alert"` and amber, never red. `handleReconnect`'s code map (`:1228-1243`): only `23505` -> `RECONNECT_ACCOUNT_ALREADY_CONNECTED`, everything else -> `RECONNECT_FAILED_HELPER`; `KEY_DELETED` is `55000` so it falls to the generic line, which is honest enough until the tombstone row stops offering `Reconnect` (S8.5).

**Literals S8.1 removes (UI-SPEC "Removed literals"), with the test that must go RED first.** Existing pins of those exact strings: `AllocatorExchangeManager.test.tsx:3239` (`"Deleting also removes this account's history."`), `:3240` (`Disconnect instead`), `:3241` (`We'll stop syncing this key`), `:1019` and `:1034` (`Also delete 5 historical holdings from this key`), and `AllocatorExchangeManager.departed-history.test.tsx:481`. Existing call-shape pins to re-base: `expect(rpcMock).toHaveBeenCalledWith("delete_allocator_api_key", { p_api_key_id: "key-binance-1", p_cascade_holdings: false })` (`AllocatorExchangeManager.test.tsx:~3247-3250`). The shipped `.feeds.test.tsx` holds the `Delete key` disabled-on-unchecked-read pin (`:318-331`), which survives with `Retry` renamed to `Retry check`. Rule 9 shape: write the new-literal assertion and a `queryByText(<old literal>)` NOT-present assertion; show the old-literal one RED against the unremoved component, then remove the literal.

---

### 13. Degrade registry and `RecomputeNote` (PR3; config + component)

**Registry entry shape (copy):** `allocation.holdings-unpriced-check-failed` (`src/lib/degrade-warnings.ts:962-975`):
```ts
  {
    id: "allocation.holdings-unpriced-check-failed",
    surface: "my-allocation",
    class: "read_failure",
    scope: "none",
    action: "A-RELOAD",
    text: (): DegradeSegment[] => [
      "We could not check ... ",
      { action: "A-RELOAD" },
    ],
  },
```
and a text builder with args: `allocation.staleness` (`:433-444`: `text: (a: { day: string }): DegradeSegment[] => [ \`...\${formatCloseDay(a.day)}. \`, { action: "A-RECONNECT-ANY-OR-WAIT" } ]`). For 294 add `allocation.recompute.pending` (class `in_progress`, scope `key`, ends on the shipped `A-OWNER-RELOAD` `:206-209`) and `allocation.recompute.failed` (class `degrade`, scope `key_day` or `key`, ends on shipped `A-CONTACT-CHECK` `:143-147`). Copy the UI-SPEC S8.4 sentences VERBATIM; the registry test fails a degrade-class sample that names neither its fixture key label nor its fixture day, or lacks its action sentence verbatim. The vocabulary is CLOSED (`:21-23`): no new action id; both closing actions already exist. Day and time formatting: `formatDay` (`src/lib/utils.ts:158`) and `formatDayTime` (`:180`); key labels render through `labelSegments`.

**Component (copy):** the status paragraph wrapping a registry line, `AllocationDashboardV2.tsx:~319-328`:
```tsx
{props.holdingsUnpricedCheckFailed === true && (props.holdingsSummary ?? []).length > 0 && (
  <p role="status" data-testid="dashboard-holdings-unpriced-check-note" className="mt-3 mb-3 px-1 text-sm text-text-secondary">
    <DegradeLine id="allocation.holdings-unpriced-check-failed" segments={degradeSegments("allocation.holdings-unpriced-check-failed", undefined)} />
  </p>
)}
```
`DegradeLine` (`src/components/degrade/DegradeLine.tsx`) writes `data-degrade-id`, takes `segments`, never composes copy; no client directive, no fetch. For a standalone status component with its own `data-testid`/`data-degrade-id`, see `src/app/(dashboard)/allocations/components/DefaultChangeNote.tsx` (the `role="status" aria-live="polite" data-degrade-id=...` root, "never the assertive alert role, which DESIGN.md reserves for blocking errors"). One line per change, ordered by enqueue time; a muted paragraph, never a spinner, never a relative age (S8.4).

**Scan ledger (do not forget).** A new file containing `role="status"` or an id literal needs a `SCAN_LEDGER` row, and a registry id added to a scanned surface moves the rows that name it. `src/__tests__/degrade-warning-scan.test.ts`: header `:1-35`; `TRIP_SOURCE` `:46` matches `role="status"|WarningBanner|ScopedBanner|InfoBanner|text-warning|border-warning-border|warning-bg`; `SCAN_LEDGER` rows `:94+` of shape `{ tripHits, ids: [...], reason }` keyed by path (constants `DASHBOARD`, `HOLDINGS_PANEL`, `A` for the allocations root). Adding `RecomputeNote.tsx` under `src/app/(dashboard)/allocations/components/` needs its own row; adding it to `AllocationDashboardV2.tsx` / `HoldingsTabPanel.tsx` moves their `tripHits`/`ids` only if the id literal appears in that file (a component that takes the registry id internally does not). Run the scan test first to see exactly which rows move. The `exchanges`-page mount (`AllocatorExchangeManager.tsx`) is under `src/components/exchanges/`, outside the walked roots: verify with the scan test rather than assuming.

---

## Shared Patterns

### Authentication and ownership inside a SECDEF RPC
**Source:** `20260422101911_api_keys_disconnected_at.sql:58-97` (disconnect), `20261126140500:90-118` (reconnect), `20260927180000:149-165` (set_departed)
**Apply to:** every function in section 1 that a user calls.
```sql
  v_uid UUID := auth.uid();
  IF v_uid IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  ... WHERE id = p_api_key_id AND user_id = v_uid ...
  IF v_owner IS NULL OR v_owner <> v_uid THEN
    RAISE EXCEPTION '<fn>: caller does not own api_key %', p_api_key_id USING ERRCODE = '42501';
  END IF;
```
`enqueue_compute_job`'s allocator branch requires `p_allocator_id = auth.uid()` unless `auth.role() = 'service_role'` (generated snapshot `supabase/schema/functions/enqueue_compute_job.sql`, owner migration `20260515210300_scoring_weight_overrides_high_hardening.sql` STEP 3); passing `p_allocator_id := v_uid` inside a definer passes that gate. The `api_key` branch has NO ownership check, so the RPC's own check is the only one: do it BEFORE the enqueue.

### ACL discipline for every created or re-created function
**Source:** `20261123180000:38-42,227-232`, `20261126140500:167-171`, `20261220120000:130-131`
Re-issue `REVOKE ALL ... FROM PUBLIC, anon` plus an explicit `GRANT EXECUTE` after every `DROP`+`CREATE` or `CREATE OR REPLACE`, and assert `has_function_privilege` for `anon`, `authenticated`, `service_role` and the PUBLIC grantee-0 `aclexplode` row in the verify block. Private helpers: `FROM PUBLIC, anon, authenticated`, no re-grant.

### Error handling and error codes
**Source:** `20260927180000:169-188` (named raise with `ERRCODE` and `DETAIL`)
Constant messages with no id, owner or strategy name (ADR-0020 least disclosure; `enforce_strategy_keys_owner_coherence` comment block). Codes fixed by CONTEXT: `KEY_DELETED` `55000`, `KEY_LINKED_TO_STRATEGY` `23503`, history-inclusion invalid `22023 HISTORY_INCLUSION_INVALID`, ownership `42501`. No `55006` anywhere on a lifecycle path.

### SQL gate integrity (PROOF-01 / V-2)
**Source:** headers of `test_read_strategy_dollar_figures.sql`, `test_api_keys_account_identity.sql`
Each arm: prose `RED-UNDER:` + machine twin `RED-UNDER-M:`, the migration in `RED-UNDER-SETUP`, arm order load-bearing (each twin must make ITS arm the first failure), every action whose success an arm asserts is captured so a mutation reddens that arm by name instead of aborting the file, no skip-when-unapplied branch (`to_regprocedure` answers NULL and the first arm fails by name), assertions about this file's own seeded ids only (TEST is shared), no `SET ROLE` followed by a call the role cannot execute and no `GRANT <role> TO CURRENT_USER` (CLAUDE.md interim operating rule; `lint-migration-role-switch.mjs` for migrations, the gate header for tests).

### Frontend reads that must not throw
**Source:** `src/lib/dollar-figures.ts:61-69,125-128`, `src/lib/compute-jobs-read.ts:29-66`
`reportFailure` = `console.error` then `captureToSentry` with a `tags.op`, `hold?.(capture)` for server callers; return `null`/`{ ok: false }` so a failed read is never rendered as "nothing pending".

---

## No Analog Found

| File | Role | Data Flow | Reason |
|------|------|-----------|--------|
| `supabase/schema/functions/*.sql` | generated snapshot | transform | produced by `npm run schema:functions`, never hand-written; verify with `npm run schema:functions:check` |
| `src/lib/database.types.ts` | generated types | transform | regenerated from the applied schema (PR2); no CI gate compares it, so write the step into the PR2 plan explicitly |
| `src/lib/recompute-schedule.ts` (`DAILY_RECOMPUTE_CRON` + `nextDailyRecomputeDay(now)`) | utility | transform | no existing pure "next cron day" helper; search not extended. Take the cron-manifest reading from section 9 and write a small pure function with an injected `now` |
| `public._api_key_feeds_strategy(uuid)` (shared link predicate) | SQL function | request-response | no existing "one predicate used by an RPC and two triggers" function; follow the `20261220120000` function frame. The TS twin is `src/app/api/keys/feeds/route.ts` |
| `RecomputeNote` watermark and per-change line list | component logic | transform | no existing component that lists one status line per change; copy only the status-paragraph and `DegradeLine` shape in section 13 |
| a two-backend concurrent-lock arm | test | event-driven | the gate corpus runs one session; the repo's own wording is `REASONED, NOT MEASURED` (`20260927180000:320-329`). State that in the gate header and do not claim a measured two-backend result |

## Metadata

**Analog search scope:** `supabase/migrations/` (latest 15 files plus the api_keys family), `supabase/tests/` (135 files; five read closely), `supabase/schema/functions/` (generated, read for the current bodies only), `analytics-service/services/job_worker.py` and `tests/test_derive_allocator_equity_job.py`, `src/lib/` (`dollar-figures.ts`, `compute-jobs-read.ts`, `degrade-warnings.ts`, `constants.ts`, `queries.ts`, `key-feeds.ts`, `departed-history.ts`, `utils.ts`), `src/components/exchanges/`, `src/components/degrade/`, `src/app/(dashboard)/allocations/`, `src/__tests__/` (scan, parity and manifest tests), and commit `2b326b45d` for the census diff.
**Files scanned:** about 70 (reads and targeted greps), all analogs confirmed git-tracked.
**Pattern extraction date:** 2026-12-20
**Not re-read from RESEARCH, taken as stated there (re-measure at plan time):** twin counts per migration (9 `RECON-*`, 9 `ACCT-*` on `20260925120000`, 16 on `20260927180000`), the current floor values, and the migration timestamp ordering (`20261220120000` is the newest at this HEAD).
