-- Test: internal columns are read by the server only, and two unused access rules are gone
-- (Phase 305 ACCESSLOCK, D-62, D-63, D-64). Guards migration 20261224090000_internal_columns_and_unused_rules.sql.
--
-- WHY THIS FILE EXISTS. The app reads these columns on the server, after an ownership check, but the
-- database API answers anon and authenticated on its own terms: grants and row policies are the only
-- control there. This gate asks the catalogue what those two roles hold.
--
-- THE FIVE ARMS, in the order they run (the mutation runner reads the arm that raised FIRST):
--   COLS-STRATEGY    neither client role can read the six internal columns of strategies.
--   COLS-ANALYTICS   nor the five about the last computation in strategy_analytics.
--   COLS-SERVER      service_role still reads all eleven.
--   INVITE-UPDATE    no client role and no row policy can change an organisation invite.
--   LEGACY-REQUESTS  neither client role reads or writes verification_requests_legacy, and no policy
--                    offers its rows to a client who is not an admin.
--
-- pgTAP is NOT installed (CLAUDE.md): plain PL/pgSQL with RAISE. One transaction, ending in ROLLBACK.
-- Usage: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_internal_columns_and_unused_rules.sql
--
-- Every twin is a post-apply `sql` step: an edit of the migration would trip its own check during the
-- apply. Schema: scripts/mutation-runner/GRAMMAR.md.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","scripts/pg-lane/fixtures/28-fixture-profiles-privileged-columns.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql","scripts/pg-lane/fixtures/48-fixture-anon-dollar-columns.sql","scripts/pg-lane/fixtures/57-fixture-internal-columns.sql","supabase/migrations/20261022120000_strategies_anon_api_key_id_revoke.sql","supabase/migrations/20261127220000_strategy_analytics_anon_column_revoke.sql","supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql","supabase/migrations/20261224090000_internal_columns_and_unused_rules.sql"]}

BEGIN;

DO $$
DECLARE
  c_strategy  CONSTANT text[] := ARRAY['review_note', 'wizard_session_id', 'public_contact_email', 'tenant_id', 'partner_tag', 'fingerprint'];
  c_analytics CONSTANT text[] := ARRAY['computation_error', 'computation_error_job_id', 'computation_error_source', 'computation_warned', 'computing_started_at'];
  v_n   integer;
  v_bad text;
BEGIN
  -- ----- SETUP CHECK (untwinned control): a renamed column would make the arms below pass on nothing.
  SELECT count(*) INTO v_n FROM pg_attribute a
   WHERE a.attnum > 0 AND NOT a.attisdropped
     AND ((a.attrelid = 'public.strategies'::regclass AND a.attname = ANY (c_strategy))
       OR (a.attrelid = 'public.strategy_analytics'::regclass AND a.attname = ANY (c_analytics)));
  IF v_n <> 11 THEN
    RAISE EXCEPTION 'ARM 0 FAILED (control): % of the 11 internal columns exist', v_n;
  END IF;

  -- ===== ARM COLS-STRATEGY - no client role reads the internal columns of strategies =====
  -- WHY: a column grant cannot tell the owner from another signed-in user or a visitor.
  -- RED-UNDER: grant one of them back.
  -- RED-UNDER-M: {"arm":"COLS-STRATEGY","apply":[{"kind":"sql","stmt":"GRANT SELECT (review_note) ON TABLE public.strategies TO authenticated"}]}
  SELECT string_agg(r.role || '.' || a.attname, ', ' ORDER BY r.role, a.attnum) INTO v_bad
    FROM pg_attribute a CROSS JOIN unnest(ARRAY['anon', 'authenticated']) AS r(role)
   WHERE a.attrelid = 'public.strategies'::regclass AND a.attname = ANY (c_strategy)
     AND has_column_privilege(r.role, a.attrelid, a.attnum, 'SELECT');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (COLS-STRATEGY): a client role can read internal columns of strategies: %', v_bad;
  END IF;

  -- ===== ARM COLS-ANALYTICS - no client role reads the details of the last computation =====
  -- RED-UNDER: grant one of them back.
  -- RED-UNDER-M: {"arm":"COLS-ANALYTICS","apply":[{"kind":"sql","stmt":"GRANT SELECT (computation_error) ON TABLE public.strategy_analytics TO anon"}]}
  SELECT string_agg(r.role || '.' || a.attname, ', ' ORDER BY r.role, a.attnum) INTO v_bad
    FROM pg_attribute a CROSS JOIN unnest(ARRAY['anon', 'authenticated']) AS r(role)
   WHERE a.attrelid = 'public.strategy_analytics'::regclass AND a.attname = ANY (c_analytics)
     AND has_column_privilege(r.role, a.attrelid, a.attnum, 'SELECT');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (COLS-ANALYTICS): a client role can read internal columns of strategy_analytics: %', v_bad;
  END IF;

  -- ===== ARM COLS-SERVER - the server still reads all eleven =====
  -- WHY: the owner's sync status and the review pages are served from them.
  -- RED-UNDER: take the table read from service_role.
  -- RED-UNDER-M: {"arm":"COLS-SERVER","apply":[{"kind":"sql","stmt":"REVOKE SELECT ON TABLE public.strategy_analytics FROM service_role"}]}
  SELECT string_agg(a.attname, ', ' ORDER BY a.attname) INTO v_bad
    FROM pg_attribute a
   WHERE ((a.attrelid = 'public.strategies'::regclass AND a.attname = ANY (c_strategy))
       OR (a.attrelid = 'public.strategy_analytics'::regclass AND a.attname = ANY (c_analytics)))
     AND NOT has_column_privilege('service_role', a.attrelid, a.attnum, 'SELECT');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (COLS-SERVER): service_role cannot read %', v_bad;
  END IF;

  -- ===== ARM INVITE-UPDATE - nobody changes an organisation invite directly =====
  -- WHY: the old rule let the invited person change every column of the invite, not only the answer.
  -- RED-UNDER: put an UPDATE policy back.
  -- RED-UNDER-M: {"arm":"INVITE-UPDATE","apply":[{"kind":"sql","stmt":"CREATE POLICY org_invites_update ON public.organization_invites FOR UPDATE USING (invited_by = auth.uid())"}]}
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.organization_invites'::regclass AND polcmd IN ('w', '*'))
     OR has_any_column_privilege('anon', 'public.organization_invites', 'UPDATE')
     OR has_any_column_privilege('authenticated', 'public.organization_invites', 'UPDATE') THEN
    RAISE EXCEPTION 'TEST FAILED (INVITE-UPDATE): a policy or a grant lets a client change organization_invites. Limit which columns an answer may change before bringing it back';
  END IF;

  -- ===== ARM LEGACY-REQUESTS - the old verification requests are closed to clients =====
  -- WHY: the rows hold email addresses, tokens and results of people who asked for a check. The
  -- dropped policy asked for no matching token, so a SELECT grant next to one like it would show
  -- every row. No screen reads this table.
  -- RED-UNDER: hand the read back to anon.
  -- RED-UNDER-M: {"arm":"LEGACY-REQUESTS","apply":[{"kind":"sql","stmt":"GRANT SELECT ON TABLE public.verification_requests_legacy TO anon"}]}
  SELECT string_agg(r.role || ' ' || p.verb, ', ' ORDER BY r.role, p.verb) INTO v_bad
    FROM unnest(ARRAY['anon', 'authenticated']) AS r(role)
    CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(verb)
   WHERE CASE WHEN p.verb = 'DELETE' THEN has_table_privilege(r.role, 'public.verification_requests_legacy', 'DELETE')
              ELSE has_any_column_privilege(r.role, 'public.verification_requests_legacy', p.verb) END;
  SELECT concat_ws(', ', v_bad, string_agg('policy ' || polname, ', ' ORDER BY polname)) INTO v_bad
    FROM pg_policy
   WHERE polrelid = 'public.verification_requests_legacy'::regclass AND polpermissive AND polcmd IN ('r', '*')
     AND polname NOT IN ('verification_requests_legacy_admin_select', 'verification_requests_service_all');
  IF v_bad <> '' THEN
    RAISE EXCEPTION 'TEST FAILED (LEGACY-REQUESTS): verification_requests_legacy is open to a client role again: %', v_bad;
  END IF;

  RAISE NOTICE 'ALL 5 ARMS EXECUTED (COLS-STRATEGY, COLS-ANALYTICS, COLS-SERVER, INVITE-UPDATE, LEGACY-REQUESTS)';
END $$;

ROLLBACK;
