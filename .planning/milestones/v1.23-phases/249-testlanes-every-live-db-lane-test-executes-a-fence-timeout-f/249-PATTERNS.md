# Phase 249: TESTLANES - Pattern Map

**Mapped:** 2026-12-01
**Files analyzed:** 17 new/modified (plus ship-time bookkeeping)
**Analogs found:** 16 / 17 (LANE-04 has a recipe, not a code analog; its only tracked artifact is the probe SQL that already exists)

Tracked-source gate: every analog path named in this file was checked in ONE batched `git ls-files --error-unmatch` pass (38 paths, zero `UNTRACKED` lines). None is a gitignored mirror. Note `scripts/local-stack/.stack/` holds untracked, gitignored lane output (e.g. `replay/acl-catalogue.txt` names `sanitize_user`); never cite it. Line numbers are anchors at this commit (`8fca6e3fb`); cite by symbol if they drift.

## RULING THAT SHAPES THIS MAP

CONTEXT.md overrides RESEARCH.md on P916 (`sanitize-user-rpc`): **Route C**, ONE migration that re-bases `sanitize_user` on its latest definition and changes ONLY the ban value to a finite far-future timestamp. There is NO Route B (no psql/DSN pass-through in `vitest.livedb.globalsetup.ts` / `vitest.livedb.config.ts`, no edit to `sanitize-user-rpc.test.ts`). The P916 arm stays byte-for-byte as it is and goes GREEN on its own once the migration is applied to the lane (the lane replays migrations newer than its dump).

## File Classification

| New/Modified File | Role | Data Flow | Closest Analog | Match Quality |
|---|---|---|---|---|
| `supabase/migrations/<ts>_sanitize_user_finite_ban.sql` (NEW; ts must sort after `20261201090000`) | migration | request-response (SECDEF RPC re-base) | `supabase/migrations/20261124120700_sanitize_user_attempt_failures.sql` | exact (it IS the latest definition) |
| `supabase/migrations/down/<ts>-rollback.sql` (NEW) | migration (manual rollback) | batch | `supabase/migrations/down/20261124120700-rollback.sql` | exact |
| `supabase/schema/functions/sanitize_user.sql` (REGENERATED via `npm run schema:functions`, never hand-edited) | generated snapshot | transform | itself | exact |
| `src/__tests__/sanitize-user-finite-ban.test.ts` (NEW; the finite-ban pin, recommended) | test (text pin) | transform | `src/__tests__/jobledger-migrations-schedule-nothing.test.ts` + `calibrate()` from `src/__tests__/baseline-redump-wiring.test.ts` | role-match |
| `supabase/tests/test_sanitize_finite_ban.sql` (ALTERNATIVE, heavier; see section 2) | test (SQL gate) | request-response | body-pin: `supabase/tests/test_api_keys_insert_not_client_writable.sql` arms 2w/2w-q; behavioural: `supabase/tests/test_compute_job_attempt_failures.sql` arms E11..E11d | role-match |
| `src/__tests__/wizard-rpcs-live-db.test.ts` (MOD) | test (live-DB) | request-response | itself (`admin = createLiveAdminClient()` already in the file) | exact |
| `scripts/live-db-execution-ledger.txt` (MOD) | config (shrink-only ledger) | batch | itself, SHRUNK-note idiom at lines 85-101 | exact |
| `scripts/live-db-execution-ledger.mjs` (MOD) | utility (gate) | batch | itself (`ENTRY_CEILING` block, `K3_ARMS`, `selfTest`) | exact |
| `src/__tests__/live-db-execution-ledger.contract.test.ts` (MOD) | test (contract) | transform | itself, arms at lines 90-145 | exact |
| `analytics-service/tests/test_compute_jobs_fencing.py` (MOD: `_rpc_retry_timeout` + new unit arms) | test helper + tests | request-response | itself (helper) + `analytics-service/tests/test_live_db_transport.py` (unit-arm style) | exact |
| `package.json` `lint` script (MOD) | config | batch | itself | exact |
| `.github/workflows/ci.yml` `frontend-lint` (MOD, delete `Cache ESLint` step) | config | batch | itself | exact |
| `.github/workflows/contracts.yml` (MOD, line 60) | config | batch | itself | exact |
| `src/__tests__/lint-gate-cache-free.test.ts` (NEW) | test (workflow/package pin) | transform | `src/__tests__/baseline-redump-wiring.test.ts` (`jobBlock`, `liveLines`, `calibrate`, `mutateInJob`) | role-match |
| `docs/ci-yml-notes.md` (MOD, stale "18 arms" prose near line 255-258) | docs | n/a | itself | exact |
| LANE-04 measurement | measurement recipe | n/a | `scripts/local-stack/function-denial-probe.sql` (probe shape) + `164.4.2-08-SUMMARY.md` (verdict format) | partial (recipe in RESEARCH Pattern 6) |
| `TODOS.md`, `CLAUDE.md`, `CHANGELOG.md`, `VERSION`, `package.json` version (ship-time) | bookkeeping | n/a | CLAUDE.md "TODOS.md holds open work only" + "CHANGELOG discipline" | n/a |

---

## Pattern Assignments

### 1. `supabase/migrations/<ts>_sanitize_user_finite_ban.sql` (migration, SECDEF re-base)

**Analog:** `supabase/migrations/20261124120700_sanitize_user_attempt_failures.sql` (314 lines, tracked).

**LATEST DEFINITION, re-measured at HEAD:** `grep -a -n -i -E "create (or replace )?function +(\"?public\"?\.)?\"?sanitize_user\"?\(" supabase/migrations/*.sql` returns eight definitions (`20260417110538`, `20260513073518`, `20260515114310`, `20260515210100`, `20260516160100`, `20260517013100`, `20260827130000`, `20261124120700`); the newest by filename is `20261124120700_sanitize_user_attempt_failures.sql:35`. No later migration redefines it (newest migration on the tree is `20261201090000_okx_legacy_fill_fee_sign.sql`). It is carried by `supabase/schema/baseline-carried-migrations.txt` (line 354) and `supabase/schema/baseline.sql:10545`, and the generated snapshot `supabase/schema/functions/sanitize_user.sql` (279 lines: the migration's header comments plus the function statement, NO self-verify block) says `-- source migration: 20261124120700_sanitize_user_attempt_failures.sql`. Re-run the grep at write time; if a later definition has appeared, re-base on THAT.

**Header convention** (analog lines 1-33): dated phase header, the defect, `-- Body identical to <prior migration> (the latest full definition; no later migration redefines the function, re-grepped on this tree) EXCEPT <marked block>.`, a `VAC-04 ACKNOWLEDGEMENT` paragraph with pragma, a `Rollback:` pointer, and "Catalogue-only self-verify at the foot reads no table row.":

```sql
-- Body identical to 20260827130000_sanitize_user_revoke_strategy_shares.sql (the latest full
-- definition; no later migration redefines the function, re-grepped on this tree) EXCEPT the
-- block marked "GDPR-ERASE". CREATE OR REPLACE keeps the existing ACL and COMMENT.
--
-- VAC-04 ACKNOWLEDGEMENT. This migration changes ONE existing function body. The pragma below
-- is the `live` column of the row of
--   git show origin/main:supabase/schema/functions/sanitize_user.sql > <scratch>
--   node scripts/sql-body-normalize.mjs --diff-bodies \
--     supabase/schema/functions/sanitize_user.sql <scratch>
-- derived LOCALLY, aiming `live` at the committed snapshot origin/main carries. It is
-- ORIGIN/MAIN'S BODY STANDING IN FOR PROD: the ack is EARNED only if VAC-04 on the PR reports
-- that SAME hash for PROD. If it reports another, fold the difference into this migration and
-- re-derive; never edit a pragma to match a gate log.
--
-- prod-body-ack: 287e4fd75edd12162d1d78517ab39d2800529377b04b941117675865ff8d7fc9
--
-- Rollback: supabase/migrations/down/20261124120700-rollback.sql (manual, never auto-applied).
-- Catalogue-only self-verify at the foot reads no table row.
```

For the new file the `prod-body-ack` hash MUST be re-derived by the recipe above (PROD now holds the 20261124120700 body, so the old hash is wrong; do not copy it). The pragma is matched by `scripts/prod-body-drift-check.sh` (`grep -aqF -- "-- prod-body-ack: ${live_hash}"`).

**FULL CURRENT BODY (analog lines 35-274, verbatim).** The new migration reproduces this byte for byte EXCEPT the one marked statement (and the stale in-body comment at the `strategy_shares` arm, see note below):

```sql
CREATE OR REPLACE FUNCTION public.sanitize_user(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_already_sanitized BOOLEAN;
  v_target_email      TEXT;
  v_orphan_count      INTEGER := 0;
  v_orphan_org_id     UUID;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'sanitize_user: p_user_id is required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- audit-2026-05-07 H-0900 (preserved): advisory lock so concurrent admin
  -- clicks serialize on the same user.
  PERFORM pg_advisory_xact_lock(hashtext('sanitize_user:' || p_user_id::text));

  -- mig 120 P911 (preserved): signal the sentinel-rejection triggers.
  PERFORM set_config('quantalyze.sanitize_in_progress', 'on', true);

  SELECT (display_name = '[deleted]') INTO v_already_sanitized
  FROM profiles WHERE id = p_user_id;

  IF v_already_sanitized IS NULL THEN
    RETURN FALSE;
  END IF;

  IF v_already_sanitized THEN
    RETURN FALSE;
  END IF;

  SELECT email INTO v_target_email FROM profiles WHERE id = p_user_id;

  -- audit-2026-05-07 H-0908 + H-0909 (preserved): sole-admin organization
  -- detection with audit emission.
  BEGIN
    FOR v_orphan_org_id IN
      SELECT om1.organization_id
        FROM organization_members om1
       WHERE om1.user_id = p_user_id
         AND om1.role IN ('owner', 'admin')
         AND NOT EXISTS (
           SELECT 1 FROM organization_members om2
            WHERE om2.organization_id = om1.organization_id
              AND om2.user_id <> p_user_id
              AND om2.role IN ('owner', 'admin')
         )
    LOOP
      PERFORM public.log_audit_event_service(
        p_user_id,
        'organization.orphaned_by_sanitize',
        'organization',
        v_orphan_org_id,
        jsonb_build_object(
          'reason',           'sole_admin_sanitized',
          'organization_id',  v_orphan_org_id,
          'sanitized_user_id', p_user_id
        )
      );
      v_orphan_count := v_orphan_count + 1;
    END LOOP;
  EXCEPTION
    WHEN unique_violation
      OR check_violation
      OR string_data_right_truncation
      OR numeric_value_out_of_range
      OR insufficient_privilege THEN
      RAISE NOTICE 'audit-2026-05-07 H-0908/H-0909: orphan-organization audit emission failed for user % (sqlstate=%, msg=%); sanitize continues',
        p_user_id, SQLSTATE, SQLERRM;
  END;

  UPDATE profiles SET
    display_name  = '[deleted]',
    company       = NULL,
    description   = NULL,
    email         = NULL,
    telegram      = NULL,
    website       = NULL,
    linkedin      = NULL,
    avatar_url    = NULL,
    bio           = NULL,
    years_trading = NULL,
    aum_range     = NULL,
    partner_tag   = NULL
  WHERE id = p_user_id
    AND display_name IS DISTINCT FROM '[deleted]';

  -- GDPR-ERASE (Phase 227 JOBLEDGER review): compute_job_attempt_failures keeps error_text
  -- that can name a broker account. Its owner FKs cascade only when the OWNER ROW IS DELETED,
  -- and this function deletes api_keys but only ANONYMIZES strategies, portfolios and
  -- auth.users, so the strategy_id, portfolio_id and allocator_id cascades never fire here.
  -- Delete the subject's records explicitly, for all four owner keys, before the api_keys
  -- delete below (whose cascade would take the api_key_id rows anyway). The ledger holds no
  -- counter anything depends on, so unlike strategy_shares a DELETE is the right erasure.
  DELETE FROM compute_job_attempt_failures
   WHERE allocator_id = p_user_id
      OR strategy_id  IN (SELECT id FROM strategies WHERE user_id = p_user_id)
      OR portfolio_id IN (SELECT id FROM portfolios WHERE user_id = p_user_id)
      OR api_key_id   IN (SELECT id FROM api_keys   WHERE user_id = p_user_id);

  DELETE FROM api_keys WHERE user_id = p_user_id;

  UPDATE strategies SET
    name                 = '[deleted strategy]',
    description          = NULL,
    codename             = NULL,
    public_contact_email = NULL,
    partner_tag          = NULL,
    review_note          = NULL
  WHERE user_id = p_user_id
    AND name IS DISTINCT FROM '[deleted strategy]';

  UPDATE trades SET
    raw_data          = NULL,
    exchange_order_id = NULL,
    exchange_fill_id  = NULL
  WHERE strategy_id IN (SELECT id FROM strategies WHERE user_id = p_user_id)
    AND (raw_data IS NOT NULL OR exchange_order_id IS NOT NULL OR exchange_fill_id IS NOT NULL);

  -- Phase 164 / B1 (2026-08-27) — kill every share link the subject minted.
  -- `strategy_shares` (migration 20260827120000) holds a `generation` counter
  -- from which an anonymous capability URL to an UNPUBLISHED factsheet is
  -- derived in Node. The anonymize above does NOT empty the factsheet, and
  -- neither FK cascade fires here because this function deletes neither
  -- `profiles` nor `auth.users` — so without this statement every link the
  -- subject ever handed out keeps working forever after their Art. 17 erasure,
  -- and the `banned_until = 'infinity'` below means they can never log back in
  -- to revoke it themselves.
  --
  -- Bumping `generation` is what actually kills the links: the token is
  -- HMAC(secret, strategy_id || generation), so +1 invalidates every url ever
  -- copied, at once. Stamping `revoked_at` alone would be COSMETIC.
  --
  -- REVOKE, NEVER DELETE. A delete discards the counter; the next mint for that
  -- strategy would restart at generation 1 and RESURRECT every token minted at
  -- generation 1, including ones already revoked. The row holds no PII, so
  -- retaining it costs the subject nothing.
  UPDATE strategy_shares
     SET revoked_at = now(),
         generation = generation + 1
   WHERE created_by = p_user_id
     AND revoked_at IS NULL;

  IF v_target_email IS NOT NULL THEN
    -- ⛔ verification_requests_legacy IS THE TABLE. `verification_requests` is a
    -- VIEW (relkind 'v', 13 cols) that 20260620120000_verification_requests_view_shim_apply.sql
    -- repointed this DELETE away from — MANDATORY, because erasure aimed at the
    -- view hits its INSTEAD OF trigger instead of the rows. That shim was a
    -- SURGICAL in-place patch, so it matches no grep for this function and the
    -- repo held no copy of it; re-basing on the newest FULL body in the repo
    -- (20260517013100) therefore silently REVERTED it. See DRIFT-02 in root
    -- TODOS.md. Corrected 2026-08-27 against PROD's live pg_get_functiondef
    -- (md5 2f4ccf13db95b93464e028e5bce1e0f4) — the diff proved this identifier
    -- was the ONLY substantive drift in the whole 193-line body.
    DELETE FROM verification_requests_legacy WHERE email = v_target_email;

    -- audit-2026-05-07 M-0796 + PR #182 retro audit (Task #57): purge
    -- notification_dispatches rows keyed to the target user's email. The
    -- retention cron's 180d wall is too slow for GDPR Art. 17 — explicit
    -- erasure must remove recipient PII immediately. Filter by
    -- recipient_email (the only PII surface on notification_dispatches)
    -- instead of user_id (the table has no user_id column per mig
    -- 20260409002118). v_target_email is captured before the profiles
    -- UPDATE that nulls profiles.email.
    --
    -- Retro fix: case-insensitive LOWER(...) match. Per RFC 5321 email
    -- domain is always case-insensitive, and the local-part is case-
    -- insensitive in mainstream MTAs. A case-sensitive match could miss
    -- rows where profiles.email and notification_dispatches.recipient_email
    -- differ only in casing — silently breaching the GDPR Art. 17
    -- invariant this DELETE upholds.
    DELETE FROM notification_dispatches
     WHERE LOWER(recipient_email) = LOWER(v_target_email);
  END IF;

  UPDATE portfolios SET
    name        = '[deleted portfolio]',
    description = NULL
  WHERE user_id = p_user_id
    AND name IS DISTINCT FROM '[deleted portfolio]';

  DELETE FROM allocator_preferences WHERE user_id = p_user_id;
  DELETE FROM user_favorites        WHERE user_id = p_user_id;
  DELETE FROM user_notes            WHERE user_id = p_user_id;
  DELETE FROM investor_attestations WHERE user_id = p_user_id;
  DELETE FROM user_app_roles        WHERE user_id = p_user_id;
  DELETE FROM organization_members  WHERE user_id = p_user_id;

  DELETE FROM match_batches WHERE allocator_id = p_user_id;
  DELETE FROM organization_invites WHERE invited_by = p_user_id;

  UPDATE organizations
    SET created_by = NULL
    WHERE created_by = p_user_id
      AND created_by IS NOT NULL;

  DELETE FROM auth.refresh_tokens WHERE user_id::text = p_user_id::text;
  DELETE FROM auth.sessions       WHERE user_id = p_user_id;

  UPDATE auth.users SET
    email               = NULL,
    encrypted_password  = NULL,
    raw_user_meta_data  = '{}'::jsonb,
    raw_app_meta_data   = '{}'::jsonb,
    banned_until        = 'infinity'::timestamptz,      -- <== THE ONLY STATEMENT THAT CHANGES
    email_confirmed_at  = NULL,
    phone               = NULL,
    phone_confirmed_at  = NULL
  WHERE id = p_user_id;

  -- audit-2026-05-07 H-0899 + H-0905 (preserved): emit the audit-of-the-sanitize.
  BEGIN
    PERFORM public.log_audit_event_service(
      p_user_id,
      'gdpr.sanitize_user',
      'profile',
      p_user_id,
      jsonb_build_object(
        'orphaned_organizations', v_orphan_count,
        'sanitize_path',          'sanitize_user_rpc',
        'completed_at',           now()
      )
    );
  EXCEPTION
    WHEN unique_violation
      OR check_violation
      OR string_data_right_truncation
      OR numeric_value_out_of_range
      OR insufficient_privilege THEN
      RAISE NOTICE 'audit-2026-05-07 H-0899/H-0905: sanitize audit emission failed for user % (sqlstate=%, msg=%); sanitize succeeded',
        p_user_id, SQLSTATE, SQLERRM;
  END;

  RETURN TRUE;
END;
$$;
```

**What the plan picks and writes at the changed line:** ONE finite literal. RESEARCH falsified `'9999-12-31 00:00:00+00'::timestamptz` (GoTrue read the row: HTTP 200, `"email":""`); use that measured value unless the plan measures another. Put a `--` comment at the changed line saying why `'infinity'` breaks GoTrue (its reader scans `banned_until` into a Go `time.Time`; `getUserById`, `listUsers` and `GET /user` then fail; verdict only, no log specimen, public repo). The in-body comment at the `strategy_shares` arm ("and the `banned_until = 'infinity'` below means ...") becomes stale after the change; reword that comment (comment-only, `--` line, so the self-verify's comment strip removes it) in the same re-base and say in the header that it is the one non-statement edit. The `quantalyze.sanitize_in_progress` set_config line (analog line 57) is the deletion-cascade exemption signal and must stay verbatim, third argument `true` (transaction-local).

**Self-verify DO block convention** (analog lines 277-314, verbatim shape; keep it CATALOGUE-ONLY):

```sql
DO $verify$
DECLARE
  v_oid    oid := to_regprocedure('public.sanitize_user(uuid)');
  v_body   text;
  v_secdef boolean;
  v_cfg    text[];
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Migration 20261124120700: public.sanitize_user(uuid) does not exist, so no account can be erased';
  END IF;
  SELECT p.prosecdef, p.proconfig INTO v_secdef, v_cfg FROM pg_proc p WHERE p.oid = v_oid;
  IF NOT v_secdef OR NOT (COALESCE(v_cfg, ARRAY[]::text[]) @> ARRAY['search_path=public, pg_catalog']) THEN
    RAISE EXCEPTION 'Migration 20261124120700: sanitize_user must stay SECURITY DEFINER with search_path pinned to public, pg_catalog, otherwise erasure runs as the caller or resolves names through the caller''s path';
  END IF;
  v_body := regexp_replace(pg_get_functiondef(v_oid), '--[^\n]*', '', 'g');
  -- ... prior block's ordering and four-owner-key checks, then:
  IF v_body NOT LIKE '%UPDATE strategy_shares%' OR v_body NOT LIKE '%DELETE FROM verification_requests_legacy%'
     OR v_body NOT LIKE '%DELETE FROM notification_dispatches%' THEN
    RAISE EXCEPTION 'Migration 20261124120700: sanitize_user lost an erasure arm it carried before (...), so this re-base reverted an earlier erasure fix';
  END IF;
  RAISE NOTICE 'Migration 20261124120700: sanitize_user verified (...).';
END
$verify$;
```

New arms to add for this migration (all read only `pg_proc`/`pg_get_functiondef`): (a) `v_body NOT LIKE '%''infinity''%'` (finite ban); (b) `v_body LIKE '%banned_until%'` and the chosen literal present; (c) `v_body LIKE '%quantalyze.sanitize_in_progress%'` (exemption signal survived the re-base); (d) keep the prior block's four "earlier erasure arms intact" checks and the `DELETE FROM compute_job_attempt_failures` before `DELETE FROM api_keys` ordering check. Note arm (a)'s own text contains `'infinity'` in EXECUTABLE migration text outside the function body; this matters for the pin in section 2 (it must scope to the function body, not the whole file).

**Data-dependence lint rule a new DO block must not trip** (`scripts/lint-migration-data-dependence.mjs` header, lines 1-60): refused = an anonymous `DO $tag$` block that BOTH reads a relation in the APPLICATION schema AND raises (`RAISE EXCEPTION` under a condition derived from the read, `SELECT ... INTO STRICT`, `IF NOT FOUND THEN RAISE`, `ASSERT`) under a condition derived from that read. There is NO opt-out marker, and a new refusal cannot be added to `scripts/lint-migration-data-dependence-baseline.txt` (it only shrinks; aim zero). TEST is schema-only so such a guard can refuse on TEST and withhold the PROD apply. The block above reads only the system catalogue, so it is allowed. Do NOT add a block that selects from `auth.users` or `public.profiles` and raises on the result (e.g. "no user is infinity-banned"); the "0 of 37 PROD rows infinity-banned" fact is already measured and needs no data guard. Run `node scripts/lint-migration-data-dependence.mjs` before pushing.

**Other conventions to carry / censuses a re-based `sanitize_user` can touch (checked this session):**
- Filename `YYYYMMDDHHMMSS_<snake>.sql` containing `sanitize_user`. `scripts/check-gdpr-export-coverage.ts` `scanSanitizeUserCoverage` reads every `*.sql` in the migrations dir whose name matches `/sanitize_user/i` and unions into ONE `Set` (matrix rows `^--\s+table\s+\|\s+(ANONYMIZE|PURGE|PRESERVE|CASCADE|SKIPPED)` from raw text, plus `DELETE FROM|UPDATE <table>` from prose-stripped text via `stripSqlProse`). VERIFIED by reading the scan: a migration with no matrix rows adds nothing from the matrix, and repeated statements only re-add names to a `Set`, so the re-based body is harmless there. Do not add a matrix block to the new header. `src/__tests__/gdpr-export-coverage-hook.test.ts:1090-1104` (`liveSanitizeCoverage`) uses the same file filter; no count or file name is pinned by it (grep).
- Other readers of `sanitize_user` grepped, none pins a body hash, file count or migration name that this change moves: `src/__tests__/audit-coverage.test.ts:383` lists `sanitize_user` in `MUTATING_RPC_NAMES` (a name list, unaffected); `sql-body-normalize.test.ts:203`, `vac04-reader-guards.test.ts:160/196` and `drift-check-scripts.test.ts:889/1781` use synthetic `sanitize_user$v2` fixtures; `baseline-content-drift-allowlist.test.ts:400` and `scripts/baseline-content-drift-check.mjs:107` mention the `$v2` measurement in prose. NOT verified beyond the grep hits: whether `scripts/baseline-content-drift-check.mjs` flags drift between a repo body and the (not-yet-re-dumped) baseline after merge; it compares migration-derived bodies to the committed snapshot, so run it (and `scripts/test-ledger-drift-check.sh`, whose `BODY_CHECK_FUNCTIONS` includes `sanitize_user` for VAC-08 repo-vs-TEST body drift) before the PR and accept a known baseline-lag DRIFT row only as the repo already tolerates (CLAUDE.md: "stale-baseline drift red counts as green").
- Timestamp must sort after the PROD ledger tip. No `cron.schedule`/`cron.unschedule` tokens. Never write the CI skip-trailer tokens in commit or PR text.
- Run `npm run schema:functions` in the same commit so `supabase/schema/functions/sanitize_user.sql` carries the new `-- source migration:` line (`npm run schema:functions:check` is the gate; `.github/workflows/sql-function-snapshot.yml`). Do NOT re-dump `supabase/schema/baseline.sql` in the ship PR; the baseline re-dump after the PROD apply is a separate pre-authorized bot PR, and the marker `baseline-carried-migrations.txt` regenerates with it.
- Do NOT add the new migration to the `RED-UNDER-SETUP` `apply` lists of existing gates. `supabase/tests/test_compute_job_attempt_failures.sql` arms E11..E11d `edit` the OLD file (`"file":"supabase/migrations/20261124120700_sanitize_user_attempt_failures.sql"`, find strings such as `DELETE FROM compute_job_attempt_failures\n   WHERE allocator_id = p_user_id`); if the re-base were also applied in that gate's setup it would overwrite the mutated body and those arms would stop biting. The new migration is therefore loaded by no existing gate, which per CLAUDE.md makes a push to `main` run `sql-mutation` FULL with the reason printed ("a migration no gate loads"). Accepted, named fallback; say so in the SUMMARY.
- Reviews required before merge: migration-reviewer and rls-policy-auditor clean. It auto-applies to TEST then PROD on merge with no human gate, so every review happens before the merge.

---

### 1b. `supabase/migrations/down/<ts>-rollback.sql` (manual rollback)

**Analog:** `supabase/migrations/down/20261124120700-rollback.sql` (tracked). Copy the banner (lines 1-16: "Manual, off the auto-apply path", `psql --single-transaction -v ON_ERROR_STOP=1 -f <this file>`, run the CLAUDE.md marker query FIRST, what the file restores, "The migration ledger row is left in place"), then `SET LOCAL lock_timeout = '3s';`, then the PRIOR body (the 20261124120700 body above, with `'infinity'::timestamptz`) as `CREATE OR REPLACE FUNCTION public.sanitize_user`. State in the banner that a rollback re-introduces the GoTrue read failure for sanitized users.

---

### 2. The finite-ban pin: "must go RED when `'infinity'` returns"

**Finding:** `supabase/tests/test_sanitize_user_hardening.sql` already holds a `banned_until` body check (Test 3, lines 187-189, `IF fn_body NOT LIKE '%banned_until%'`), but it is the WRONG site:
- it is in the 27-file `unreachable:` set (`src/__tests__/mutation-annotation-parser.test.ts:3214` lists it), so no `RED-UNDER` annotation can be attached to it;
- `scripts/lint-sql-gates.mjs:297` baselines its R2 findings at exactly 6, and `src/__tests__/lint-sql-gates.test.ts:534` pins `...test_sanitize_user_hardening.sql::R2-functiondef-comment-strip::6`. A new raw `fn_body LIKE` line there moves that count and reds `sql-gate-lint`.
Do not edit it.

**Recommended cheaper pin site: a vitest text pin, new file `src/__tests__/sanitize-user-finite-ban.test.ts`.** It moves no SQL-corpus count, no mutation floor, no live-DB corpus count. Shape from `src/__tests__/jobledger-migrations-schedule-nothing.test.ts` (header and lines 1-70: `const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations")`, `readdirSync` + `readFileSync` of migration text) and `calibrate()` from `src/__tests__/baseline-redump-wiring.test.ts` lines 184-203 (copied by symbol; the repo's pins never share helpers):

```typescript
function calibrate(
  label: string,
  mutate: (s: string) => string,
  predicate: (s: string) => boolean,
  text: string,
): void {
  const mutant = mutate(text);
  expect(mutant, `CALIBRATION ${label}: the mutation produced an identical string, so the twin proves nothing`).not.toBe(text);
  expect(predicate(text), `${label}: the predicate is FALSE on the real file`).toBe(true);
  expect(predicate(mutant), `CALIBRATION ${label}: the predicate did NOT flip on the mutant — it cannot fail, so it is not evidence`).toBe(false);
}
```

⚠️ **Scope the predicate to the FUNCTION BODY, not the whole migration.** The migration's own self-verify block carries `'infinity'` in executable text (`NOT LIKE '%''infinity''%'`) and the RAISE message may too, and the manual rollback under `down/` legitimately carries `'infinity'`. So:
- Candidate files are TOP-LEVEL `supabase/migrations/*.sql` only (`readdirSync(...).filter((f) => f.endsWith(".sql"))`; the `down` entry is a directory and has no `.sql` suffix, and the rollback files live inside it, so they are never scanned; assert that `down/` entries are not in the candidate list to make the scope explicit).
- The latest definition = max filename among files whose text matches `/CREATE OR REPLACE FUNCTION public\.sanitize_user\(/`.
- Extract the body: from the `AS $$` that follows that `CREATE OR REPLACE FUNCTION public.sanitize_user(` statement to the next line that is exactly `$$;`, then strip comments with `replace(/--[^\n]*/g, "")` (the same strip the self-verify uses, so prose naming the value cannot satisfy or fail the match).
- Arms: (a) that body has no `'infinity'` and its `banned_until =` assignment is a finite literal; (b) the same predicate over `supabase/schema/functions/sanitize_user.sql` (VERIFIED: that snapshot is the migration's header comments plus the function statement only, no self-verify block, so it carries one `AS $$ ... $$;` and the same extraction works); (c) a `calibrate` twin swapping the finite literal for `'infinity'::timestamptz` in the extracted body, proving (a) flips; (d) the body still contains `quantalyze.sanitize_in_progress` (exemption signal survived), calibrated the same way. Resolving "latest definition" by filename means a FUTURE migration that re-bases `sanitize_user` back onto an `'infinity'` body is caught.
- Keep it directly under `src/__tests__/` (not `src/__tests__/contracts/`, RESEARCH Pitfall 7).

**Behavioural backstop that already exists (no new file):** the unchanged P916 arm in `src/__tests__/sanitize-user-rpc.test.ts` (lines 265-326) goes RED on the lane if `'infinity'` returns (`admin.getUserById failed: Database error loading user`); with the ledger at `ENTRY_COUNT = 0` any failing arm fails the gate (`NEW: 1 failing arm(s) the ledger does not carry`). Prove it in PROOF-01 by running the arm on the lane with a copy of the migration carrying the literal swapped back, then restore by `cp` from a byte backup and `cmp`.

**Alternative: an annotated SQL gate (heavier; it moves censuses).**
- True body-pin analog (reads `pg_get_functiondef`, comment-stripped, and carries `RED-UNDER` + `RED-UNDER-M`): `supabase/tests/test_api_keys_insert_not_client_writable.sql` arms 2w and 2w-q (lines ~489-540). Core idiom:

```sql
  -- RED-UNDER: create a plpgsql function that inserts into public.api_keys. It is not in
  --            the pinned set.
  -- RED-UNDER-M: {"arm":"2w","apply":[{"kind":"sql","stmt":"CREATE FUNCTION public.zz_dbbackstop_rogue_writer() RETURNS void LANGUAGE plpgsql AS '...'"}]}
  ... CASE WHEN p.prokind IN ('f', 'p')
           THEN regexp_replace(regexp_replace(pg_get_functiondef(p.oid), '--[^\n]*', '', 'g'), '/\*.*?\*/', '', 'g')
       END AS body ...
  IF v_writers IS DISTINCT FROM v_writers_want THEN RAISE EXCEPTION 'TEST FAILED (2w): ...'; END IF;
```

  For this phase the twin is an `edit` step on the NEW migration (as E11 does on the old one):
  `-- RED-UNDER-M: {"arm":"F1","apply":[{"kind":"edit","file":"supabase/migrations/<ts>_sanitize_user_finite_ban.sql","find":"banned_until        = '9999-12-31 00:00:00+00'::timestamptz","replace":"banned_until        = 'infinity'::timestamptz","occurrences":1}]}`, followed by a trailing file-level `-- RED-UNDER-SETUP: {"apply":[fixtures..., migrations...]}` after the closing `ROLLBACK;`. The setup list must apply `scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql` (adds `auth.users.banned_until`) plus the whole sanitize_user chain and the new migration in order; copy `test_compute_job_attempt_failures.sql`'s list (line ~105).
- Behavioural analog (REAL `sanitize_user` on seeded rows, capture-then-assert for lint R1): `test_compute_job_attempt_failures.sql` E11 setup, `BEGIN v_san := public.sanitize_user(uid); EXCEPTION WHEN OTHERS THEN v_state := SQLSTATE; v_msg := SQLERRM; END; IF v_state IS NOT NULL OR v_san IS NOT TRUE THEN RAISE EXCEPTION 'TEST FAILED (E11-SETUP): ...'`, then arm lines `-- ===== ARM E11 — ... =====` / `-- RED-UNDER:` / `-- RED-UNDER-M:`.
- Censuses a NEW `supabase/tests/*.sql` file with N arms moves (re-measure each with `grep -a`, never trust prose): `FILES_FLOOR` 102 -> 103 and `ARMS_FLOOR` 1128 -> 1128+N in `scripts/mutation-floors.mjs` (each with a dated RAISED comment quoting `--parse-only` and a diagnostic `--file` run; precedent block "RAISED 101 -> 102 2026-11-28 (Phase 257 SEEDHOLD, plan 02)"); `src/__tests__/mutation-annotation-parser.test.ts`: `expect(armsSeen).toBe(1128)` (~1142), `expect(corpus.filesTotal).toBe(129)` (~2831 and ~3568), `expect(corpus.filesAnnotated).toBe(102)` (~2937), and the by-name list near ~3696; `src/__tests__/mutation-runner-floors.test.ts` re-derives the floors independently and reds on a stale-low floor; a floors edit forces `sql-mutation` FULL. On-disk corpus today: 129 files (`ls supabase/tests/*.sql | wc -l`). This is why the vitest pin is recommended.

---

### 3. `src/__tests__/wizard-rpcs-live-db.test.ts` (live-DB test, re-seed edits)

**Analog:** itself. RESEARCH measured the re-seed GREEN on the lane (7 passed; the one failure was the mismatch arm, handled below). Seed sites at HEAD (re-resolve with `grep -a -n 'ownerClient.rpc("create_wizard_strategy"'`): arm 1's call under test at line 206, mismatch arm at 266, and the finalize/stranger/UPDATE/Migration-126/Migration-127 arms in lines 298-630 seed through `ownerClient.rpc("create_wizard_strategy"`. Early-return guards at lines 204, 265, 301, 368, 437, 501, 572. The service_role client is already built in `beforeAll` (`admin = createLiveAdminClient();`, line ~127, from `@/lib/test-helpers/live-db`). Re-seeding = swap the receiver:

```typescript
// before (fails 42501 at the GRANT layer; Migration B 20260814120000 withdrew authenticated EXECUTE)
const { data: createData, error: createErr } = await ownerClient.rpc("create_wizard_strategy", { ...same 11-key payload... });
// after (service_role; p_venue_account_id / p_venue_server default, so the payload stays valid)
const { data: createData, error: createErr } = await admin!.rpc("create_wizard_strategy", { ...same payload... });
```

Per-arm edits (founder ruling "Re-seed as service"):
- Arm 1 "happy path (as `authenticated` ...)": the call under test moves to `admin.rpc`; retitle to a service_role happy path; keep every assertion; add `!admin` to the early-return guard (arms 1, 4, 6 guard only `ownerClient`/`ownerId` today).
- Arms 2, 3, 5 (finalize): seed via `admin`; the `finalize_wizard_strategy` call stays `ownerClient` / `strangerClient` (its grant still includes `authenticated`; body still compares `auth.uid()`).
- Arms 4, 6 (direct UPDATE blocked by `guard_wizard_draft_updates`): seed via `admin`; the UPDATE stays `ownerClient`.
- **Invariant + mismatch arm (ONE existing arm, no new `it()`, no new `skipIf`; collected arms stay 517):** keep it calling as `ownerClient`, retitle to what it proves (the old title says "⚠️ becomes a false green after 20260814120000"), and assert the grant refusal WITH the message for both a matching and a mismatching `p_user_id`, plus a no-write check. Code is in RESEARCH Pattern 1 (the `for (const target of [ownerId, strangerId])` loop asserting `code` `42501`, message `/permission denied for function create_wizard_strategy/`, and zero `api_keys` rows via `admin`). The regex is the one the ledger classifier keys on (`evidence: /permission denied for function create_wizard_strategy\b/` in `K3_ARMS`).
- Do NOT re-point the mismatch arm to `admin` (as service_role the call succeeds; Migration B deleted the `auth.uid()` comparison).
- Rewrite stale prose in the same edit: the module header (lines 1-80) says "THIS FILE IS NOT A GATE ... none of it has ever run in CI" (false since Phase 164.9 put the file in the lane corpus) and prescribes the very closing act being done.
- The silent-early-return hazard (RESEARCH Pitfall 4) is optional hardening at the planner's discretion.

---

### 4. Ledger + contract test at zero

**`scripts/live-db-execution-ledger.txt`:** keep EXACTLY ONE line matching `^# ENTRY_COUNT = (\d+)$` (the contract test takes the first match; `parseLedger` accepts `^#\s*ENTRY_COUNT\s*=\s*(\d+)\s*$`). Today `# ENTRY_COUNT = 7` (line ~103) is followed by seven TAB lines (5 TAB fields; last field `# [164.9-LIVEDB-LANE-EXECUTION-CENSUS]`). Edit: `# ENTRY_COUNT = 0`, delete the seven lines, add a dated shrink note in the established idiom (analog lines 85-101):

```text
# ⭐ SHRUNK 2026-09-25 (Phase 164.9.1 JOBRPCTRUTH plan 10): 10 -> 7. The lane was
# rebooted from clean with the phase's three migrations replayed by its own loop,
# and the gate, run against the unchanged ledger, measured
#     executed: 399 (392 passed, 7 failed), NEW 0, STALE 3.
#   The three STALE entries are exactly the three K3 arms this phase fixed, and
#   they are DELETED here, in the commit that records them as no longer true:
#   ...
#   ENTRY_CEILING moved 10 -> 7 in the same commit, and the three arm tokens left
#   K3_ARMS. Nothing was added and nothing was re-kinded.
#
# ENTRY_COUNT = 7
```

New note: `SHRUNK 2026-12-01 (Phase 249 TESTLANES): 7 -> 0`, naming both closing acts (six wizard arms re-seeded through service_role by founder ruling; the P916 arm closed by the finite-ban migration, kind K1 was wrong: the cause was GoTrue's reader and the infinity ban). Verbatim gate readings go in the plan SUMMARY. Older header counts ("18 below", K1/K2/K3 entry counts) are lineage; leave them, do not restate counts.

**`scripts/live-db-execution-ledger.mjs`:**
- `ENTRY_CEILING` (line ~131; dated `// SHRUNK ...` comment lines above it, lines ~100-130): add `// SHRUNK 2026-12-01 (Phase 249 TESTLANES): 7 -> 0, ...` and `export const ENTRY_CEILING = 0;` (`evaluate` only does `ledger.entries.length > Number(ceiling)`; `Number.isFinite(0)` is true, so GATE MISCONFIGURED does not trip).
- `K3_ARMS` (lines ~206-226): KEEP the wizard evidence-keyed rule and its two self-test classifier cases (the branch comment already says it "stays for any future entry"); rewrite only the now-false `why` string (nothing in `routeKind` reads it). Do not empty `K3_ARMS`: it would red the self-test case "a GRANT-layer refusal of create_wizard_strategy in the wizard module routes to K3".
- `DESTINATION = "[164.9-LIVEDB-LANE-EXECUTION-CENSUS]"` (line 99; mirrored at `live-db-execution-ledger.contract.test.ts:77`): keep as a class label; the TODOS entry is deleted at ship, so add a dated `⛔ CORRECTED` note in CLAUDE.md in the same PR.
- ADD one `selfTest()` case: GREEN for an empty ledger against a zero-failure artifact, `evaluate(artifactOf([]), parseLedger(ledgerOf([])), ctx).ok === true` (`ledgerOf([])` already renders `# ENTRY_COUNT = 0`). Copy the shape of the neighbouring GREEN cases.

**`src/__tests__/live-db-execution-ledger.contract.test.ts`** (lines 90-145):
- arm "every entry is well-formed and routes to the one campaign destination" (line ~121): delete `expect(entries.length).toBeGreaterThan(0);` (false by design at zero) and replace the lost anti-vacuity guarantee: import `parseLedger` (already exported by the gate) and prove the validator can fail: a synthetic well-formed 5-field line parses to 1 entry, a 3-field line throws `LEDGER MALFORMED`.
- arm "ENTRY_CEILING ... not STALE" (lines ~125-145) holds at zero unchanged (`entries <= ENTRY_CEILING` and `ENTRY_CEILING toBe(entries)`: 0 and 0). Its stale-direction message is the PROOF-01 RED: set the ceiling back to 7 in a copy and expect `RATCHET STALE: the ledger is down to 0 entr(y/ies) but ENTRY_CEILING is still 7`.
- arm "header's ENTRY_COUNT literal agrees" (line ~101) and the specimen scan arm are unchanged.
- The gate's success line becomes `OK — the failing set is EXACTLY the ledger (0/0).`

---

### 5. `analytics-service/tests/test_compute_jobs_fencing.py` (pytest unit arms for `_rpc_retry_timeout`)

**Analog:** the helper itself (`def _rpc_retry_timeout(fn, attempts: int = 2):` at line 767; its tail loops `for attempt in range(attempts)` and ends `pytest.skip(` at ~line 827) and `analytics-service/tests/test_live_db_transport.py` for unit-arm style. Six callers: `mark_compute_job_failed` (~1257), `defer_compute_job` (~1359, 1380, 1417), `advance_sync_cursor` (~3106, 3176). Nobody passes `attempts=`.

**Imports:** the fence file imports `concurrent.futures, logging, os, re, time, uuid`, `pytest` (lines 41-52) and `from tests.live_db_transport import wrap_live_db_client` (~line 699). The edit adds `import httpx` and extends the transport import to `from tests.live_db_transport import TransportRetryExhausted, wrap_live_db_client`. `TransportRetryExhausted` (`live_db_transport.py:186-203`) takes keyword-only `attempts` and `last_exc_type` and renders only the type name:

```python
class TransportRetryExhausted(RuntimeError):
    def __init__(self, *, attempts: int, last_exc_type: type[BaseException]) -> None:
        self.attempts = attempts
        self.last_exc_type = last_exc_type
        super().__init__(
            f"live-DB transport retry exhausted after {attempts} attempt(s); "
            f"last exception type: {last_exc_type.__name__}"
        )
```

**Replacement helper** (single call, never replayed, fails on timeout; type-only message per T-164.9-05-01):

```python
def _rpc_retry_timeout(fn):
    """Call a live-DB RPC exactly once. A read timeout FAILS the test; it never skips it
    and the call is never replayed (rpc is non-idempotent in live_db_transport.py)."""
    try:
        return fn()
    except Exception as exc:  # noqa: BLE001
        if isinstance(exc, httpx.TimeoutException) or (
            isinstance(exc, TransportRetryExhausted)
            and issubclass(exc.last_exc_type, httpx.TimeoutException)
        ):
            # TYPE ONLY, never the rendered exception: this log is public (T-164.9-05-01).
            pytest.fail(
                f"live-DB RPC read timed out; last exception type: {type(exc).__name__}",
                pytrace=False,
            )
        raise
```

Rewrite the docstring (drop the superseded skip paragraphs). `rpc` stays in `_NON_IDEMPOTENT_BUILDER_METHODS = frozenset({"insert", "upsert", "update", "delete", "rpc"})` (`live_db_transport.py:147-149`); the existing pin `test_non_idempotent_chains_execute_exactly_once_and_do_not_retry` has an `id="rpc"` parameter (`test_live_db_transport.py:324-330`), cite it and add no new pin.

**Unit arms** (no `admin` fixture, so they run everywhere; place near the helper, NOT behind a live-DB skip). Four arms (RESEARCH Pattern 4): (1) `fn` raising `httpx.ReadTimeout("The read operation timed out")` makes `with pytest.raises(BaseException) as ei:` hold `isinstance(ei.value, pytest.fail.Exception)` (use `BaseException`, NOT `pytest.raises(Failed)`: the old helper raises `Skipped`, which would read as SKIPPED instead of RED); (2) a call counter equals 1; (3) a non-timeout `postgrest.exceptions.APIError` (code `55006`) re-raises unchanged on the first call; (4) `TransportRetryExhausted(attempts=3, last_exc_type=httpx.ReadTimeout)` fails with a message containing `ReadTimeout` and no host. Name them with `rpc_retry_timeout` in the function name so `-k rpc_retry_timeout` selects them.

**Roster interplay:** `analytics-service/tests/test_live_db_reach_roster.py` `CANNOT_RUN_ON_LANE` (size floor `_ROSTER_SIZE_FLOOR = 9`) keys three permanently skipped fence tests by NAME; do not edit its keys. Their skip-reason strings in the fence file (~1455, ~1554, ~1985: "re-enable via the `_rpc_retry_timeout` guard", "a genuine timeout becomes pytest.skip") go stale; reword them in the fence file only. The roster only checks the named tests still exist.

Run from `analytics-service/` only: `python3 -m pytest tests/test_compute_jobs_fencing.py -k rpc_retry_timeout -p no:cacheprovider`. CI mypy strict does not cover `tests/`, but keep it in the brief.

---

### 6. LANE-03: `package.json` + `ci.yml` + `contracts.yml` + the vitest pin

**Edits:**

`package.json:11` currently:
```json
"lint": "eslint --cache --cache-location node_modules/.cache/.eslintcache src/ && tsx scripts/check-admin-route-manifest.ts && tsx scripts/check-route-contract.ts && tsx scripts/check-planning-hygiene.ts && tsx scripts/check-canonical-domain.ts && tsx scripts/check-demo-credential-digests.ts"
```
becomes `"lint": "eslint --no-cache src/ && tsx scripts/check-admin-route-manifest.ts && ...unchanged tail"`.

`.github/workflows/ci.yml` `frontend-lint` (lines ~285-295): delete the `# PR-C: cache ESLint's per-file result cache...` comment block and the whole step, keep `- run: npm run lint`:
```yaml
      - name: Cache ESLint
        uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9  # v6.1.0
        with:
          path: node_modules/.cache/.eslintcache
          key: ${{ runner.os }}-eslintcache-${{ hashFiles('package-lock.json', 'eslint.config.*', '.eslintrc*') }}-${{ hashFiles('src/**') }}
          restore-keys: |
            ${{ runner.os }}-eslintcache-${{ hashFiles('package-lock.json', 'eslint.config.*', '.eslintrc*') }}-
      - run: npm run lint
```
The same `actions/cache` SHA is used by `contracts.yml` and `sql-function-snapshot.yml`, so no SHA census moves. Keep the edit to this one job (Phase 248 SQLGATES2 also edits ci.yml; rebase on `origin/main` right before the single CI run). The edit removes bytes (ci.yml ~406 KB against the 460,800-byte ceiling in `scripts/check-workflow-size.mjs`).

`.github/workflows/contracts.yml:60`: `run: npx eslint --cache --cache-location node_modules/.cache/.eslintcache src/` becomes `run: npx eslint --no-cache src/`.

A repo-wide grep (excluding CHANGELOG, TODOS, `.planning`) finds `eslintcache` / `Cache ESLint` / `eslint --cache` only in these three files.

**Pin test analog:** `src/__tests__/baseline-redump-wiring.test.ts`. Copy BY SYMBOL (the repo's workflow pins deliberately do not share helpers): `jobBlock(text, job)` (lines 81-103, with the `NEXT_JOB_RE`/`ANY_JOB_KEY_RE` safety throw), `liveLines(block)` (105-107: `block.split("\n").filter((l) => !/^\s*#/.test(l))`), `calibrate(label, mutate, predicate, text)` (184-203), `mutateInJob(text, job, from, to)` (130-141). Absence checks must first require a non-empty block (an absent job is an offender, never a clean scan).

Arms for `src/__tests__/lint-gate-cache-free.test.ts` (directly under `src/__tests__/`, not `contracts/`):
1. structural: `scripts.lint` in `package.json` contains `eslint --no-cache` and no `--cache`; no `.github/workflows/*.yml` live line contains `.eslintcache`, and no `eslint` live line contains `--cache `; `jobBlock(ci, "frontend-lint")` is non-empty and has no `actions/cache` step; `contracts.yml`'s eslint line carries `--no-cache`. Each predicate gets a `calibrate` twin whose mutant restores `--cache`.
2. behavioural "cold equals warm": take the gate's eslint command from `package.json` (segment before the first `&&`), swap the leading `eslint` for absolute `node_modules/.bin/eslint`, run it twice in a temp directory (`mkdtempSync(join(tmpdir(), ...))`) holding a one-file `src/`, a flat config and a local plugin, editing the plugin's rule between runs without touching the source file; assert the second run reports the edited rule's finding. RED if `--cache` returns (RESEARCH measured: warm 3 problems vs cold 6). 30 s timeout. Never write the main checkout's `node_modules/.cache` (in this worktree `node_modules` is a symlink to it).
No existing test pins the cache step (grep `eslintcache|Cache ESLint|actions/cache@` over `src` and `scripts` found nothing); `contracts-registry.test.ts` only asserts `contracts.yml` contains the substring `eslint`.

---

### 7. LANE-04 measurement artifacts

**Nothing new is tracked for the measurement itself.** Existing tracked artifacts to reuse, not copy:
- `scripts/local-stack/function-denial-probe.sql` (V1 probe, run verbatim, do not edit). Shape (lines 14-30): `\set ON_ERROR_STOP 1; BEGIN; CREATE FUNCTION public.lane_function_denial_probe() RETURNS integer LANGUAGE sql AS 'SELECT 1'; REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon, authenticated; SET LOCAL ROLE authenticated; DO $$ BEGIN PERFORM ...; RAISE EXCEPTION '... measured nothing'; EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'function-denial-probe: EXECUTE refused (42501) and the backend survived'; END $$; ROLLBACK;`.
- `scripts/local-stack/run.sh`: `LANE_PG_VERSION="17.6.1.113"` (line 158; never lower it) and `probe_function_denial_survives` (line 785) as the `.113` control (the lane prints the survived line at every boot).
- The recipe: RESEARCH Pattern 6 (V1 3x, V2 PostgREST-shaped `authenticator` + `set_config('role', ..., true)`, V3 `GRANT <role> TO CURRENT_USER` on `.104` AND `.113`, `hint_roles`-emptied control, `.113` control, cleanup `docker rm -f -v` + `docker rmi`). CRASH = psql non-zero exit AND a NEW `terminated by signal 11` line in `docker logs` during that attempt; anything else is "no observation".

**Where the verdict is recorded (nothing under `scripts/` carries it):**
1. The plan SUMMARY in the phase directory (`249-NN-SUMMARY.md`, under `.planning/`, which the ship branch must not carry). Format precedent: `.planning/milestones/v1.20-phases/164.4.2-subsetsplit-sql-mutation-runs-only-the-changed-gate-files-on/164.4.2-08-SUMMARY.md`, sections `### RED 2 — the backend crash: root cause` and `### Measured on the lane` (per-attempt outcomes, image tag, the `terminated by signal 11` log line as a verdict; no hosts, ids or paths; public repo).
2. `CLAUDE.md` (survives the planning filter): replace the sentence ending "...is UNMEASURED; `TODOS.md` `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` owns it." (CLAUDE.md lines ~195-197, the `2026-09-23 (Phase 164.4.2) — the local-stack lane PINS its Postgres image` bullet) with a dated `⛔ CORRECTED` note carrying the measured verdict, original kept as lineage.
3. `TODOS.md`: CONTEXT.md says the verdict goes to the main session FIRST ("bring me the verdict"); the PROD upgrade is a founder infra decision. If it crashes and the founder routes the upgrade rather than doing it, do NOT delete the entry; convert it to a founder-owned infra entry (id, trigger, owner). Delete `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` (and its lead-in near TODOS.md ~line 4267) only once measured and fixed or explicitly routed.
4. Docker cleanup after the run (user memory rule): stop and remove the container, `docker rmi` the image; put it in the executor brief.

---

## Shared Patterns

### PROOF-01 (neuter on a copy, RED named, restore byte-exact, GREEN)
**Source:** CONTEXT.md "Decided autonomously" PROOF-01; table in RESEARCH "PROOF-01: RED then GREEN, per gate".
**Apply to:** every gate this phase touches (ledger NEW/GREW, contract ratchet, invariant arm, mismatch arm, finite-ban pin and P916 arm, LANE-02 helper, LANE-03 pin).
```bash
cp <file> $SCRATCH/<file>.orig        # byte backup
# neuter, run, capture the RED line naming the arm
cp $SCRATCH/<file>.orig <file>; cmp <file> $SCRATCH/<file>.orig    # silent = identical
# run GREEN
```
Never `git checkout/restore/stash` on uncommitted work. Quote readings verbatim in the plan SUMMARY.

### Dated shrink-only notes beside every constant that moves
**Source:** `scripts/live-db-execution-ledger.mjs` (`// SHRUNK 2026-09-23 ...` / `// SHRUNK 2026-09-25 ...` above `ENTRY_CEILING`) and `scripts/mutation-floors.mjs` (`// RAISED 101 -> 102 2026-11-28 (Phase 257 ...)`).
**Apply to:** ledger ceiling, and any floor a new SQL gate would move. Always state the MEASURED line the number was read from; never restate a number from prose.

### Catalogue-only migration self-verify
**Source:** `supabase/migrations/20261124120700_sanitize_user_attempt_failures.sql:277-314`; rule in `scripts/lint-migration-data-dependence.mjs` header.
**Apply to:** the one new migration. Read `pg_proc` / `pg_get_functiondef` only, strip `--` comments before pattern checks, never read an application table and raise.

### Public-repo hygiene
**Apply to:** every tracked text this phase writes (verdicts, never specimens; no PROD ids/hosts/DSNs/home paths; no credential-shaped literals; no CI skip-trailer tokens in commit or PR text; no AI-attribution trailers per user memory). The ledger contract test's specimen scan reads the ledger file.

### Ship-time bookkeeping (one PR, nothing under `.planning/`)
**Source:** CLAUDE.md "CHANGELOG discipline" and "TODOS.md holds open work only".
**Apply to:** the ship commit. `CHANGELOG.md` `## [X.Y.Z.B] - YYYY-MM-DD` using this repo's section vocabulary, one bullet per branch commit (enumerate and count first), `### Root cause` stating the LANE-03 "exit 1 at zero-warning tolerance" premise is not reproducible and the real mask was a local-plugin edit invisible to the cache hash; `VERSION` and `package.json` byte-equal 4-digit strings, never `npm version`. Delete from `TODOS.md`: `[164.9-LIVEDB-LANE-EXECUTION-CENSUS]` (RESEARCH: ~line 1234, regenerate with grep), `[164.4.2-WIZARD-ARMS-SEED-AS-AUTHENTICATED]` (~4311), `[164.9-RPC-RETRY-NARROWED-SKIP-REOPENED]` (~2514), `[LINT-CACHE-MASKS-WARNINGS]` (~4139), and `[164.4.2-PROD-SUPAUTILS-FUNCTION-DENIAL-CRASH]` only per LANE-04 above; name them in the CHANGELOG; fix pointers that cite a deleted id in the same PR (a dated `⛔ CORRECTED` note in CLAUDE.md for the census id that survives in code as a class label; refresh the stale "18 arms ... exactly those 18" prose in `docs/ci-yml-notes.md` near lines 255-258).

---

## No Analog Found

| File | Role | Data Flow | Reason |
|---|---|---|---|
| LANE-04 probe wrapper script | measurement | batch | No tracked script drives a throwaway `.104` container; the probe SQL exists and the recipe is manual by design (founder: "measure it, then bring me the verdict"). Do not add a tracked script unless the plan wants one; recording the verdict is the deliverable. |

## Unverified / not checked (disclosure)

- `scripts/baseline-content-drift-check.mjs` and `scripts/test-ledger-drift-check.sh` (VAC-08 body check lists `sanitize_user`) were grepped, not run; their behaviour on a repo body newer than the committed baseline is not measured here. Run them on the branch.
- No `RED-UNDER-M` gate was found that pins a literal VALUE inside a function body specifically (the 2w/2w-q arms pin a function SET via `pg_get_functiondef`); the `edit`-kind twin shown in section 2 follows E11's mechanism but is a new combination.
- The `prod-body-ack` hash and the exact finite literal were not derived (planner/executor steps). The in-body comment reword at the `strategy_shares` arm is a recommendation (comment-only), not a requirement of the ruling.
- Line numbers are anchors at `8fca6e3fb`; census values (`129` files, `102/1128` floors, `517` arms, `51` live-DB files) are as of the research and this session's greps and must be re-measured before any edit.

## Metadata

**Analog search scope:** `supabase/migrations/`, `supabase/migrations/down/`, `supabase/schema/`, `supabase/tests/`, `scripts/` (ledger, mutation floors/runner, lint-migration-data-dependence, local-stack, pg-lane fixtures), `src/__tests__/`, `analytics-service/tests/`, `.github/workflows/`, `package.json`, `docs/ci-yml-notes.md`, `.planning/milestones/v1.20-phases/164.4.2-*`.
**Files scanned:** about 55 read in whole or in part, plus repo-wide greps (`grep -a`, quoted `--include` globs because the shell expands unquoted ones).
**Pattern extraction date:** 2026-12-01
