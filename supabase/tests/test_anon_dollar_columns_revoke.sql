-- Test: anon cannot read the four dollar-valued columns, service_role still can, and the
-- lazy-metrics function no longer serves its exposure panel to anyone (Phase 285.1
-- ANONGRANTS, plan 07, SC-2 and D-08).
--
-- 2026-12-20 (Phase 297 DOLLARREAD, plan 15): this gate used to say that authenticated ALSO
-- still reads all four columns (285.1 D-08 (c)). Migration 20261220150000 took that read, so
-- K1 now asserts service_role only. The authenticated reading moved to
-- test_authenticated_dollar_columns_revoke.sql, where it is asserted as REFUSALS (CA-*, BA-*).
-- Guards migration 20261211120000_anon_dollar_columns_revoke.sql.
--
-- WHY THIS FILE EXISTS. Row-level security decides WHICH strategies and strategy_analytics rows an
-- anonymous visitor sees (the published ones) and never WHICH COLUMNS of them, so the grant layer is
-- the only column control. The migration takes anon's column SELECT on a dollar-valued column of
-- each table (the strategy-level AUM figure and the three dollar-valued analytics blobs) and
-- re-creates the lazy-metrics function without its exposure panel. Its own DO blocks prove that
-- state once, at apply. This gate re-reads it on every run, so a later migration that hands a
-- dollar-valued column back to anon, takes it from an authorised role, or puts the exposure arm back
-- goes RED here instead of shipping.
--
-- THE TEN ARMS, in the order they are listed AND executed. The order is LOAD-BEARING: the mutation
-- runner reads the arm that raised FIRST, so each arm's twin must make its own arm the first to
-- raise.
--   C1 to C4  catalogue: anon cannot SELECT strategies.aum, nor strategy_analytics.trade_metrics,
--             volume_metrics, exposure_metrics (has_column_privilege, so a table-level grant, a
--             PUBLIC grant and role inheritance all count).
--   B1, B2    behavioural: a real anon read of a revoked column on each table is refused with
--             SQLSTATE 42501 naming the table, AND a read of a neighbour column on the same table
--             succeeds, so the refusal is not a whole-table outage. The catalogue arms and the real
--             statement must agree. A B twin grants the column back, which would trip the matching C
--             arm first, so each B twin neuters that C arm (GRAMMAR Shape 2).
--   K1        service_role still SELECTs all four columns (the analytics writer writes them as
--             service_role). authenticated is deliberately NOT listed: since Phase 297 migration
--             20261220150000 it is refused all four, and the gate that says so is
--             test_authenticated_dollar_columns_revoke.sql.
--   F3        the function's posture is unchanged: exactly one overload, SECURITY DEFINER, STABLE, a
--             pinned search_path, and EXECUTE for anon, authenticated and service_role. EXECUTE is
--             read by catalogue (has_function_privilege), never by a refused call. F3 runs BEFORE F1
--             because its twin (SECURITY INVOKER) would break F1's reads if F1 ran first.
--   F1        for a seeded PUBLISHED strategy that HAS exposure and turnover series rows, the
--             exposure panel returns an empty object as anon, as authenticated and as service_role.
--             The seeded rows are what make this non-vacuous: an empty answer from an empty table
--             would prove nothing.
--   F2        the equity panel still returns an object holding the log-returns kind for anon, so F1's
--             empty answer is the exposure arm gone and not the whole function broken.
--
-- Not covered here, on purpose: strategies.max_capacity and strategies.avg_daily_turnover stay
-- anon-readable (D-02, founder ruling 2026-12-14), and test_strategies_anon_grants.sql's GRANT 3
-- sweep covers them.
--
-- ⛔ NO SKIP-WHEN-UNAPPLIED BRANCH. If the migration is absent anon still holds the four column
-- grants and C1 fails. That is the right reading: a gate that skipped when its migration was missing
-- would pass on exactly the database it exists to catch.
--
-- ⛔ FIXTURES AND THEIR ORDER. The sql-mutation pg-lane builds both tables from stand-ins, and the
-- stand-ins carry none of the four columns. 48-fixture-anon-dollar-columns.sql adds them, and it must
-- be applied BEFORE migrations 20261022120000 and 20261127220000: those two derive anon's column
-- SELECT list from pg_attribute at apply time, so a column that exists by then is granted to anon,
-- and the revoke migration then has something real to remove. Applied after them, the new columns
-- carry no anon grant and every refusal arm here would be green with the migration absent.
-- 46-fixture-strategy-analytics-series-payload.sql adds the payload column the seeded series rows
-- fill. The setup list below ends with migration 20261220150000 (Phase 297, authenticated loses
-- the four columns), listed after the 285.1 migration it follows, so scripts/sql-gate-subset.mjs
-- selects this gate on a push that changes either.
--
-- ⛔ THE F1 TRAP. The migration's second DO block asserts that the stored function body names no
-- exposure series kind. An `edit` twin that put the exposure arm back into the migration file would
-- therefore abort the apply and score NO-IDENTITY. F1's twin is instead a post-apply `sql` step that
-- re-creates the function WITH the exposure arm, keeping the SECURITY DEFINER, STABLE and search_path
-- posture so F3 still passes and F1 is the first arm to raise. F2's twin may edit the migration
-- because that self-check does not assert the equity arm.
--
-- ⛔ SUPAUTILS. No twin revokes EXECUTE from a role the gate then calls the function as; that is the
-- shape that crashes the backend on older images (see the local-stack image pin). F3 reads EXECUTE by
-- catalogue and the behavioural reads only run after it.
--
-- Lanes. This file runs on BOTH lanes: the pg-lane under `sql-mutation` (with the setup list below)
-- and the local Supabase stack (the committed dump plus the replay of the migration). The seed copies
-- the dual-lane shape of test_refresh_snapshot_capture_restore.sql: one auth user, profile, strategy
-- and three series rows, ids from gen_random_uuid(), emails ending @invalid.local. Every assertion is
-- about this file's own seeded strategy or reads the catalogue (shared-DB hygiene: TEST is shared
-- with other people's CI). It creates no table. The whole file is BEGIN ... ROLLBACK.
--
-- pgTAP is NOT installed (CLAUDE.md). Plain PL/pgSQL DO block, RAISE EXCEPTION on failure.
--
-- ⭐ MACHINE-EXECUTABLE TWINS. Each prose RED-UNDER below carries an adjacent RED-UNDER-M object that
-- scripts/mutation-runner executes (schema in scripts/mutation-runner/GRAMMAR.md). The setup list is
-- what the lane applies before this gate, in order: 01 core fixture, 02 sanitize tables, 03
-- compute-jobs fixture (strategy_analytics and the series stand-in), 10 the strategies RLS baseline
-- and grants, 45 the by-basis column and PROD's client grants on strategy_analytics, 46 the series
-- payload column, 48 the four dollar-valued columns, the two grant migrations that derive anon's
-- column list, the 285.1 migration, and migration 20261220150000 LAST. K1's twin does not depend
-- on that last entry (it revokes a service_role table grant the migration never touches), but
-- listing it keeps this gate's lane the same shape as the local stack, where it is replayed.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql","scripts/pg-lane/fixtures/46-fixture-strategy-analytics-series-payload.sql","scripts/pg-lane/fixtures/48-fixture-anon-dollar-columns.sql","supabase/migrations/20261022120000_strategies_anon_api_key_id_revoke.sql","supabase/migrations/20261127220000_strategy_analytics_anon_column_revoke.sql","supabase/migrations/20261211120000_anon_dollar_columns_revoke.sql","supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql"]}
--
-- Usage:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_anon_dollar_columns_revoke.sql

BEGIN;

DO $$
DECLARE
  v_strategies  regclass := 'public.strategies'::regclass;
  v_analytics   regclass := 'public.strategy_analytics'::regclass;
  v_fn          regprocedure;
  v_proc        pg_proc%ROWTYPE;
  v_n_fn        INTEGER;
  v_missing     TEXT;
  v_user        UUID := gen_random_uuid();
  v_strat       UUID;
  v_series_n    INTEGER;
  -- B1 / B2 state, recorded in the handlers and asserted after RESET ROLE (lint rule R1).
  v_b1_state    TEXT;
  v_b1_sqlstate TEXT;
  v_b1_msg      TEXT;
  v_b1_ok       TEXT;
  v_b1_ok_state TEXT;
  v_b2_state    TEXT;
  v_b2_sqlstate TEXT;
  v_b2_msg      TEXT;
  v_b2_ok       TEXT;
  v_b2_ok_state TEXT;
  -- F1 / F2 answers, one per caller.
  v_f1_anon     JSONB;
  v_f1_auth     JSONB;
  v_f1_service  JSONB;
  v_f2_anon     JSONB;
BEGIN
  -- ===== ARM C1 - anon cannot SELECT strategies.aum =====================
  -- RED-UNDER: hand the column back to anon on the live lane —
  --            `GRANT SELECT (aum) ON public.strategies TO anon`. That is what a later migration
  --            re-granting the column would look like, and the catalogue read names it first.
  -- RED-UNDER-M: {"arm":"C1","apply":[{"kind":"sql","stmt":"GRANT SELECT (aum) ON public.strategies TO anon"}]}
  IF has_column_privilege('anon', v_strategies, 'aum', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (C1): anon can SELECT public.strategies.aum. The column is a dollar-valued strategy figure and row-level security never restricts columns, so the grant layer is the only control. Revoke the column SELECT from anon (migration 20261211120000 is the model); if a REVOKE printed nothing and changed nothing, the grantor is another role, so find it with aclexplode(attacl).';
  END IF;

  -- ===== ARM C2 - anon cannot SELECT strategy_analytics.trade_metrics ===
  -- RED-UNDER: hand the column back to anon —
  --            `GRANT SELECT (trade_metrics) ON public.strategy_analytics TO anon`.
  -- RED-UNDER-M: {"arm":"C2","apply":[{"kind":"sql","stmt":"GRANT SELECT (trade_metrics) ON public.strategy_analytics TO anon"}]}
  IF has_column_privilege('anon', v_analytics, 'trade_metrics', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (C2): anon can SELECT public.strategy_analytics.trade_metrics. The column is a dollar-valued analytics blob and row-level security never restricts columns. Revoke the column SELECT from anon (migration 20261211120000 is the model).';
  END IF;

  -- ===== ARM C3 - anon cannot SELECT strategy_analytics.volume_metrics ==
  -- RED-UNDER: hand the column back to anon —
  --            `GRANT SELECT (volume_metrics) ON public.strategy_analytics TO anon`.
  -- RED-UNDER-M: {"arm":"C3","apply":[{"kind":"sql","stmt":"GRANT SELECT (volume_metrics) ON public.strategy_analytics TO anon"}]}
  IF has_column_privilege('anon', v_analytics, 'volume_metrics', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (C3): anon can SELECT public.strategy_analytics.volume_metrics. The column is a dollar-valued analytics blob and row-level security never restricts columns. Revoke the column SELECT from anon (migration 20261211120000 is the model).';
  END IF;

  -- ===== ARM C4 - anon cannot SELECT strategy_analytics.exposure_metrics
  -- RED-UNDER: hand the column back to anon —
  --            `GRANT SELECT (exposure_metrics) ON public.strategy_analytics TO anon`.
  -- RED-UNDER-M: {"arm":"C4","apply":[{"kind":"sql","stmt":"GRANT SELECT (exposure_metrics) ON public.strategy_analytics TO anon"}]}
  IF has_column_privilege('anon', v_analytics, 'exposure_metrics', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (C4): anon can SELECT public.strategy_analytics.exposure_metrics. The column is a dollar-valued analytics blob and row-level security never restricts columns. Revoke the column SELECT from anon (migration 20261211120000 is the model).';
  END IF;

  -- ===== ARM B1 - the grant layer refuses a real anon read of aum =======
  -- ⛔ The handlers record state, SQLSTATE and message and nothing else. The assertions are read
  -- AFTER RESET ROLE: probing inside an exception handler is lint rule R1, and a probe that runs as
  -- the denied role measures the wrong thing.
  SET LOCAL ROLE anon;
  v_b1_state := NULL;
  v_b1_sqlstate := NULL;
  v_b1_msg := NULL;
  BEGIN
    PERFORM aum FROM public.strategies LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_b1_state := 'denied';
    v_b1_sqlstate := SQLSTATE;
    v_b1_msg := SQLERRM;
  END;
  v_b1_ok := NULL;
  v_b1_ok_state := NULL;
  BEGIN
    PERFORM id, status FROM public.strategies LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_b1_ok := 'denied';
    v_b1_ok_state := SQLSTATE;
  END;
  RESET ROLE;

  -- RED-UNDER: hand the column back on the live lane —
  --            `GRANT SELECT (aum) ON public.strategies TO anon`. C1 fires first on that grant, so
  --            this arm is observed with C1 neutered (GRAMMAR Shape 2): the read then SUCCEEDS and the
  --            behavioural arm is what names it, which proves the catalogue read and the real
  --            statement agree.
  -- RED-UNDER-M: {"arm":"B1","apply":[{"kind":"sql","stmt":"GRANT SELECT (aum) ON public.strategies TO anon"}],"neuter":[{"arm":"C1"}]}
  IF v_b1_state IS DISTINCT FROM 'denied' OR v_b1_sqlstate IS DISTINCT FROM '42501' OR v_b1_msg NOT LIKE '%strategies%' THEN
    RAISE EXCEPTION 'TEST FAILED (B1): an anon read of public.strategies.aum was % (SQLSTATE %, message %), expected a 42501 refusal naming strategies. Row security was never consulted for the column: it is refused or allowed at the grant layer alone, and this is the statement a visitor holding the publishable key would issue.', COALESCE(v_b1_state, 'permitted'), COALESCE(v_b1_sqlstate, 'none'), COALESCE(v_b1_msg, 'none');
  END IF;
  IF v_b1_ok IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (B1): an anon read of public.strategies (id, status) was refused (SQLSTATE %), expected it to succeed. The revoke went further than the dollar-valued column and every anonymous reader of the other columns is down.', v_b1_ok_state;
  END IF;

  -- ===== ARM B2 - the grant layer refuses a real anon read of trade_metrics
  SET LOCAL ROLE anon;
  v_b2_state := NULL;
  v_b2_sqlstate := NULL;
  v_b2_msg := NULL;
  BEGIN
    PERFORM trade_metrics FROM public.strategy_analytics LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_b2_state := 'denied';
    v_b2_sqlstate := SQLSTATE;
    v_b2_msg := SQLERRM;
  END;
  v_b2_ok := NULL;
  v_b2_ok_state := NULL;
  BEGIN
    PERFORM strategy_id, computed_at FROM public.strategy_analytics LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_b2_ok := 'denied';
    v_b2_ok_state := SQLSTATE;
  END;
  RESET ROLE;

  -- RED-UNDER: hand the column back on the live lane —
  --            `GRANT SELECT (trade_metrics) ON public.strategy_analytics TO anon`. C2 fires first on
  --            that grant, so this arm is observed with C2 neutered (GRAMMAR Shape 2).
  -- RED-UNDER-M: {"arm":"B2","apply":[{"kind":"sql","stmt":"GRANT SELECT (trade_metrics) ON public.strategy_analytics TO anon"}],"neuter":[{"arm":"C2"}]}
  IF v_b2_state IS DISTINCT FROM 'denied' OR v_b2_sqlstate IS DISTINCT FROM '42501' OR v_b2_msg NOT LIKE '%strategy_analytics%' THEN
    RAISE EXCEPTION 'TEST FAILED (B2): an anon read of public.strategy_analytics.trade_metrics was % (SQLSTATE %, message %), expected a 42501 refusal naming strategy_analytics. The refusal is at the grant layer alone, and this is the statement a visitor holding the publishable key would issue.', COALESCE(v_b2_state, 'permitted'), COALESCE(v_b2_sqlstate, 'none'), COALESCE(v_b2_msg, 'none');
  END IF;
  IF v_b2_ok IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (B2): an anon read of public.strategy_analytics (strategy_id, computed_at) was refused (SQLSTATE %), expected it to succeed. The revoke went further than the dollar-valued columns and every anonymous reader of the other columns is down.', v_b2_ok_state;
  END IF;

  -- ===== ARM K1 - service_role keeps all four columns ==================
  -- 2026-12-20 (Phase 297 plan 15): the four ('authenticated', ...) rows are gone, because
  -- migration 20261220150000 revoked authenticated's SELECT on them. Where that reading lives
  -- now: test_authenticated_dollar_columns_revoke.sql asserts it as refusals.
  SELECT string_agg(r.rolname || '/' || r.tbl || '.' || r.col, ', ' ORDER BY r.rolname, r.tbl, r.col) INTO v_missing
    FROM (VALUES ('service_role', 'strategies', 'aum'),
                 ('service_role', 'strategy_analytics', 'trade_metrics'),
                 ('service_role', 'strategy_analytics', 'volume_metrics'),
                 ('service_role', 'strategy_analytics', 'exposure_metrics')) AS r(rolname, tbl, col)
   WHERE NOT has_column_privilege(r.rolname, ('public.' || r.tbl)::regclass, r.col, 'SELECT');
  -- RED-UNDER: take table-level SELECT from service_role —
  --            `REVOKE SELECT ON public.strategy_analytics FROM service_role` — the shape of a
  --            REVOKE widened to a role it was not written for; the analytics writer would then lose
  --            its read of the columns it computes.
  -- RED-UNDER-M: {"arm":"K1","apply":[{"kind":"sql","stmt":"REVOKE SELECT ON public.strategy_analytics FROM service_role"}]}
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (K1): service_role lost SELECT on a dollar-valued column it must keep (missing role/table.column: %). The analytics service writes these columns as service_role and the signed-in readers reach them through public.read_strategy_dollar_figures, which runs as its owner; the revokes remove anon''s grants and authenticated''s and service_role''s nothing.', v_missing;
  END IF;

  -- ===== ARM F3 - the function's posture is unchanged ===================
  -- to_regprocedure, not a ::regprocedure cast: a database without the function must fail this
  -- arm with its name, never abort the file on a raw undefined_function error.
  v_fn := to_regprocedure('public.fetch_strategy_lazy_metrics(uuid, text)');
  SELECT count(*) INTO v_n_fn
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname = 'fetch_strategy_lazy_metrics';
  SELECT p.* INTO v_proc FROM pg_proc p WHERE p.oid = v_fn;
  -- RED-UNDER: make the function run as its caller —
  --            `ALTER FUNCTION public.fetch_strategy_lazy_metrics(uuid, text) SECURITY INVOKER`.
  --            It would then read the series table as anon and answer nothing for every panel, the
  --            whole-function outage this arm exists to name.
  -- RED-UNDER-M: {"arm":"F3","apply":[{"kind":"sql","stmt":"ALTER FUNCTION public.fetch_strategy_lazy_metrics(uuid, text) SECURITY INVOKER"}]}
  IF v_n_fn <> 1
     OR NOT v_proc.prosecdef
     OR v_proc.provolatile <> 's'
     OR v_proc.proconfig IS NULL OR NOT ('search_path=public, pg_temp' = ANY (v_proc.proconfig))
     OR NOT has_function_privilege('anon', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (F3): public.fetch_strategy_lazy_metrics(uuid, text) changed posture (overloads %, security definer %, volatility %, config %). It must stay SECURITY DEFINER, STABLE, with search_path = public, pg_temp, and keep EXECUTE for anon, authenticated and service_role: the signed-out factsheet panels call it as anon.', v_n_fn, v_proc.prosecdef, v_proc.provolatile, v_proc.proconfig;
  END IF;

  -- ===== SEED - one published strategy that HAS exposure and turnover rows
  -- Seeded as the session role before any SET ROLE. The three series rows are what make F1 and F2
  -- non-vacuous.
  INSERT INTO auth.users (id, email)
    VALUES (v_user, 'adc-' || v_user || '@invalid.local');
  INSERT INTO public.profiles (id, display_name)
    VALUES (v_user, 'adc') ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.strategies (user_id, name, status)
    VALUES (v_user, 'adc-strat', 'published') RETURNING id INTO v_strat;
  INSERT INTO public.strategy_analytics_series (strategy_id, kind, payload, computed_at)
    VALUES (v_strat, 'exposure_series', '[{"date": "2026-01-02", "value": 0.5}]'::jsonb, '2026-01-04T00:00:00Z'),
           (v_strat, 'turnover_series', '[{"date": "2026-01-02", "value": 0.1}]'::jsonb, '2026-01-04T00:00:00Z'),
           (v_strat, 'log_returns_series', '[{"date": "2026-01-02", "value": 0.01}]'::jsonb, '2026-01-04T00:00:00Z');
  SELECT count(*) INTO v_series_n
    FROM public.strategy_analytics_series
   WHERE strategy_id = v_strat AND kind IN ('exposure_series', 'turnover_series', 'log_returns_series');
  IF v_series_n <> 3 THEN
    RAISE EXCEPTION 'TEST FAILED (F1-SETUP): the seeded strategy owns % of its 3 series rows, so an empty exposure answer would prove nothing. Check this gate''s apply list and the lane''s series table.', v_series_n;
  END IF;

  -- ===== ARM F1 - the exposure panel answers an empty object to every caller
  SET LOCAL ROLE anon;
  v_f1_anon := public.fetch_strategy_lazy_metrics(v_strat, 'exposure');
  v_f2_anon := public.fetch_strategy_lazy_metrics(v_strat, 'equity');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  v_f1_auth := public.fetch_strategy_lazy_metrics(v_strat, 'exposure');
  RESET ROLE;
  SET LOCAL ROLE service_role;
  v_f1_service := public.fetch_strategy_lazy_metrics(v_strat, 'exposure');
  RESET ROLE;

  -- RED-UNDER: re-create the function WITH the exposure arm on the live lane, after the migration
  --            applied (a post-apply `sql` step: editing the migration instead would trip its own
  --            self-check, which refuses a body naming an exposure kind, and the apply would abort).
  --            The re-created body keeps SECURITY DEFINER, STABLE and the pinned search_path so F3 stays
  --            green and this arm is the first to raise: the seeded exposure and turnover rows then
  --            come back.
  -- RED-UNDER-M: {"arm":"F1","apply":[{"kind":"sql","stmt":"CREATE OR REPLACE FUNCTION public.fetch_strategy_lazy_metrics(p_strategy_id uuid, p_panel_id text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp STABLE AS $f$ BEGIN RETURN COALESCE((SELECT jsonb_object_agg(kind, payload) FROM strategy_analytics_series WHERE strategy_id = p_strategy_id AND kind = ANY (CASE p_panel_id WHEN 'exposure' THEN ARRAY['exposure_series', 'turnover_series'] WHEN 'equity' THEN ARRAY['log_returns_series'] ELSE ARRAY[]::text[] END)), jsonb_build_object()); END $f$"}]}
  IF v_f1_anon IS DISTINCT FROM '{}'::jsonb OR v_f1_auth IS DISTINCT FROM '{}'::jsonb OR v_f1_service IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (F1): the exposure panel answered a published strategy that has exposure and turnover rows with anon %, authenticated %, service_role %, expected an empty object for every caller. The panel hands a dollar-valued series to anyone who calls the function with the publishable key.', v_f1_anon, v_f1_auth, v_f1_service;
  END IF;

  -- ===== ARM F2 - the equity panel still answers with the log-returns kind
  -- RED-UNDER: empty the equity panel's kind list in the migration —
  --            `WHEN 'equity' THEN ARRAY['log_returns_series']` becomes `ARRAY[]::TEXT[]`. The
  --            migration's self-check does not assert the equity arm, so the apply succeeds and F3
  --            and F1 stay green: F2 is the first to raise, which proves an empty exposure answer is
  --            the exposure arm gone and not the whole function broken.
  -- RED-UNDER-M: {"arm":"F2","apply":[{"kind":"edit","file":"supabase/migrations/20261211120000_anon_dollar_columns_revoke.sql","find":"WHEN 'equity'       THEN ARRAY['log_returns_series']","replace":"WHEN 'equity'       THEN ARRAY[]::TEXT[]","occurrences":1}]}
  IF v_f2_anon IS NULL OR jsonb_typeof(v_f2_anon) <> 'object' OR NOT (v_f2_anon ? 'log_returns_series') THEN
    RAISE EXCEPTION 'TEST FAILED (F2): the equity panel answered anon with % for a published strategy that has a log-returns row, expected an object holding the log-returns kind. The revoke emptied more than the exposure panel and the factsheet equity chart is down.', v_f2_anon;
  END IF;

  RAISE NOTICE 'ALL 10 ARMS EXECUTED (C1, C2, C3, C4, B1, B2, K1, F3, F1, F2): anon cannot SELECT strategies.aum or strategy_analytics.trade_metrics, volume_metrics, exposure_metrics (C1 to C4), a real anon read of a revoked column is refused 42501 naming its table while a neighbour column still reads (B1, B2), service_role keeps all four (K1), the lazy-metrics function keeps its posture (F3), the exposure panel is empty for anon, authenticated and service_role with series rows seeded (F1), and the equity panel still answers (F2).';
  RAISE NOTICE 'anon dollar-valued column grants OK.';
END $$;

ROLLBACK;
