-- Migration: authenticated no longer reads the dollar-valued columns public.strategies.aum and
-- public.strategy_analytics.trade_metrics, volume_metrics, exposure_metrics. The figures reach
-- the strategy's owner and an approved allocator through public.read_strategy_dollar_figures.
-- Phase 297 DOLLARREAD, PR-3 (part 1: the migration). Closes [285.1-AUTHENTICATED-DOLLAR-READ].
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- Why this migration exists
-- -------------------------
-- 194 D-22: a strategy's dollar figures show only to an approved allocator or to the
-- strategy's own manager. Row-level security decides WHICH rows a signed-in user sees, never
-- WHICH COLUMNS, so the grant layer is the only column control. `authenticated` held
-- table-level SELECT on both tables, and signing up is public (/signup), so any signed-in
-- account, neither owner nor allocator, could read these four columns for any published
-- strategy straight from the API. Phase 285.1 closed the same hole for `anon`
-- (20261211120000) and booked this half. A column grant cannot tell two `authenticated` users
-- apart, so the revoke applies to EVERY signed-in user, the owner included; the gated read
-- function carries the figure for the two parties entitled to it.
--
-- D-01: THE READERS WERE MOVED AND DEPLOYED FIRST (PR-2)
-- ------------------------------------------------------
-- After this migration any signed-in query that names one of the four columns answers 42501 on
-- the WHOLE select. PR-1 shipped public.read_strategy_dollar_figures and PR-2 moved every
-- signed-in reader onto it; PR-2 is the live production deploy, confirmed before this file
-- was written. APPLYING THIS MIGRATION BEFORE THAT DEPLOY IS LIVE IS THE OUTAGE THAT ORDER
-- EXISTS TO PREVENT: a migration applies to PROD on the merge push in parallel with the Vercel
-- build.
--
-- The grant shape, and why the column list is DERIVED
-- ---------------------------------------------------
-- `authenticated` holds a TABLE-level SELECT, and a column-level REVOKE under a table-level
-- grant is a silent no-op (a table-level privilege covers every column). So the statements are:
--   REVOKE SELECT ON TABLE public.strategies FROM authenticated;
--   REVOKE SELECT ON TABLE public.strategy_analytics FROM authenticated;
-- A table-level REVOKE also removes that role's column-level SELECT grants on the table, so
-- the columns it may still read are granted back in the same block:
--   GRANT SELECT (<every column authenticated could SELECT before, minus the four>)
--     ON TABLE public.<table> TO authenticated;
-- That list is READ FROM THE CATALOGUE at apply time (the columns `authenticated` can SELECT
-- before the revoke, minus the four) and never typed. A typed list would be a second copy of
-- two tables' schemas that goes stale with the next ADD COLUMN and differs between PROD, TEST
-- and every lane. A derived list is exact on each of them and can only NARROW what
-- `authenticated` reads, never widen it. A table the lane grants nothing on yields an empty
-- list, and a GRANT with no column is a syntax error, so that GRANT is skipped.
--
-- CONSEQUENCE FOR LATER SCHEMA WORK: a column added to either table AFTER this migration is
-- unreadable to every signed-in user until the migration that adds it grants SELECT on it to
-- `authenticated`. A SQL gate arm in this phase enforces that.
--
-- What is deliberately NOT changed
-- --------------------------------
--   * INSERT, UPDATE, DELETE, REFERENCES, TRUNCATE and TRIGGER of `authenticated` on both
--     tables (the owner's AUM edit is an UPDATE with no returning select and keeps working).
--   * Every privilege of anon and service_role, every RLS policy, public.read_strategy_dollar_figures
--     and its EXECUTE grants, and fetch_strategy_lazy_metrics.
--   The self-check below proves each of these relatively (before = after) rather than against
--   a typed expectation, so it holds on every database shape.
--
-- ⛔ A NON-MATCHING REVOKE IS A SILENT WARNING. REVOKE removes only grants made by the current
-- user or a role it is a member of, and on a grantor mismatch it prints REVOKE, exits 0 and the
-- privilege survives (MEASURED 2026-09-12, migration 20260911130000). A PUBLIC grant also
-- survives a REVOKE from one role. A statement that cannot fail loudly is not a proof. So the
-- REVOKEs and their proof live in ONE DO block: after the statements, has_column_privilege and
-- has_table_privilege (which count PUBLIC grants and role inheritance) are asked, and each
-- failure raises `migration 20261220150000 failed: ...` and aborts the apply.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP. The DO block reads pg_attribute, pg_class and the
-- has_*_privilege functions and NOTHING else. No row of any table is read, so the schema-only
-- shared TEST database behaves exactly like PROD ([164.8-DATA-DEPENDENT-MIGRATION-ESCAPE]
-- class). It also asserts NOTHING about the four columns existing and NOTHING about
-- `authenticated` having held a table-level grant: a narrow lane gives it none, and the
-- relative checks hold on any shape.
--
-- Rollback: supabase/migrations/down/20261220150000-rollback.sql restores the table-level
-- SELECT. It is a manual file, off the auto-apply path.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migrate$
DECLARE
  v_strategies    regclass;
  v_analytics     regclass;
  v_cols_str      text;
  v_cols_ana      text;
  v_auth_before   text[];
  v_auth_after    text[];
  v_other_before  text[];
  v_other_after   text[];
  v_priv_before   text[];
  v_priv_after    text[];
  v_expected      text[];
  v_lost          text;
  v_gained        text;
BEGIN
  -- (1) Preconditions: both tables exist. Nothing about the four columns or about the
  -- existing grants of `authenticated` (see the header).
  v_strategies := to_regclass('public.strategies');
  v_analytics  := to_regclass('public.strategy_analytics');
  IF v_strategies IS NULL OR v_analytics IS NULL THEN
    RAISE EXCEPTION 'migration 20261220150000 failed: public.strategies or public.strategy_analytics does not exist; this migration is running against the wrong shape';
  END IF;

  -- (2) BEFORE snapshots, all read from the catalogue. has_column_privilege reads the
  -- effective privilege, PUBLIC grants and role inheritance included.
  -- (2a) the columns authenticated can SELECT, per table, as a sorted role-less
  -- table/column array, and the re-grant lists (the same set minus the four, by attnum).
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_auth_before
    FROM (
      SELECT c.relname || '/' || a.attname AS x
        FROM (VALUES (v_strategies), (v_analytics)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE has_column_privilege('authenticated', t.oid, a.attnum, 'SELECT')
    ) s;

  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols_str
    FROM pg_attribute a
   WHERE a.attrelid = v_strategies AND a.attnum > 0 AND NOT a.attisdropped
     AND has_column_privilege('authenticated', v_strategies, a.attnum, 'SELECT')
     AND a.attname NOT IN ('aum');

  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols_ana
    FROM pg_attribute a
   WHERE a.attrelid = v_analytics AND a.attnum > 0 AND NOT a.attisdropped
     AND has_column_privilege('authenticated', v_analytics, a.attnum, 'SELECT')
     AND a.attname NOT IN ('trade_metrics', 'volume_metrics', 'exposure_metrics');

  -- (2b) what anon and service_role can SELECT on both tables: nothing here may move.
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_other_before
    FROM (
      SELECT r.rolname || '/' || c.relname || '/' || a.attname AS x
        FROM unnest(ARRAY['anon', 'service_role']) AS r(rolname)
        CROSS JOIN (VALUES (v_strategies), (v_analytics)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE has_column_privilege(r.rolname, t.oid, a.attnum, 'SELECT')
    ) s;

  -- (2c) authenticated's other privileges on both tables: the table-level ones, and the
  -- column-level INSERT, UPDATE and REFERENCES (has_any_column_privilege also counts a
  -- table-level grant). None of them may move.
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_priv_before
    FROM (
      SELECT c.relname || '/' || p.verb AS x
        FROM (VALUES (v_strategies), (v_analytics)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'REFERENCES', 'TRUNCATE', 'TRIGGER']) AS p(verb)
       WHERE has_table_privilege('authenticated', t.oid, p.verb)
      UNION ALL
      SELECT c.relname || '/col-' || p.verb
        FROM (VALUES (v_strategies), (v_analytics)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'REFERENCES']) AS p(verb)
       WHERE has_any_column_privilege('authenticated', t.oid, p.verb)
    ) s;

  -- (3) The revokes. A table-level REVOKE also removes authenticated's column SELECT grants.
  -- Each is a warning, not an error, when it matches nothing.
  REVOKE SELECT ON TABLE public.strategies FROM authenticated;
  REVOKE SELECT ON TABLE public.strategy_analytics FROM authenticated;

  -- (4) The derived re-grants. Skipped when the list is empty: a column-list GRANT with no
  -- column is a syntax error.
  IF v_cols_str IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (%s) ON TABLE public.strategies TO authenticated', v_cols_str);
  END IF;
  IF v_cols_ana IS NOT NULL THEN
    EXECUTE format('GRANT SELECT (%s) ON TABLE public.strategy_analytics TO authenticated', v_cols_ana);
  END IF;

  -- (5) ABSOLUTE checks: no table-level SELECT survives, and none of the four columns that
  -- exist is readable by authenticated.
  IF has_table_privilege('authenticated', v_strategies, 'SELECT')
     OR has_table_privilege('authenticated', v_analytics, 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261220150000 failed: authenticated still holds table-level SELECT on public.strategies or public.strategy_analytics after the REVOKE. REVOKE removes only grants made by the current user or a role it is a member of and prints nothing on a grantor mismatch (MEASURED, 20260911130000); find the grantor with aclexplode(relacl) and re-run the REVOKE under that grantor, or look for a PUBLIC grant';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_attribute a
     WHERE a.attnum > 0 AND NOT a.attisdropped
       AND ((a.attrelid = v_strategies AND a.attname = 'aum')
         OR (a.attrelid = v_analytics AND a.attname IN ('trade_metrics', 'volume_metrics', 'exposure_metrics')))
       AND has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')
  ) THEN
    RAISE EXCEPTION 'migration 20261220150000 failed: authenticated can still SELECT public.strategies.aum or one of public.strategy_analytics.trade_metrics, volume_metrics, exposure_metrics. The two ways a REVOKE silently fails are a PUBLIC grant (it survives a REVOKE from one role; find it with aclexplode(attacl) and aclexplode(relacl) where grantee = 0) and a grantor mismatch (REVOKE removes only grants made by the current user or a role it is a member of; MEASURED, 20260911130000)';
  END IF;

  -- (6) RELATIVE checks. The column SELECT set of authenticated equals the BEFORE set minus
  -- exactly the four, so it lost nothing else and gained nothing.
  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_auth_after
    FROM (
      SELECT c.relname || '/' || a.attname AS x
        FROM (VALUES (v_strategies), (v_analytics)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE has_column_privilege('authenticated', t.oid, a.attnum, 'SELECT')
    ) s;

  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_expected
    FROM (
      SELECT unnest(v_auth_before) AS x
      EXCEPT
      SELECT unnest(ARRAY['strategies/aum', 'strategy_analytics/trade_metrics',
                          'strategy_analytics/volume_metrics', 'strategy_analytics/exposure_metrics'])
    ) s;

  IF v_auth_after IS DISTINCT FROM v_expected THEN
    SELECT string_agg(x, ', ' ORDER BY x) INTO v_lost FROM (SELECT unnest(v_expected) EXCEPT SELECT unnest(v_auth_after)) d(x);
    SELECT string_agg(x, ', ' ORDER BY x) INTO v_gained FROM (SELECT unnest(v_auth_after) EXCEPT SELECT unnest(v_expected)) d(x);
    RAISE EXCEPTION 'migration 20261220150000 failed: authenticated column SELECT moved beyond the four dollar-valued columns (lost: %, gained: %)', coalesce(v_lost, 'none'), coalesce(v_gained, 'none');
  END IF;

  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_other_after
    FROM (
      SELECT r.rolname || '/' || c.relname || '/' || a.attname AS x
        FROM unnest(ARRAY['anon', 'service_role']) AS r(rolname)
        CROSS JOIN (VALUES (v_strategies), (v_analytics)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE has_column_privilege(r.rolname, t.oid, a.attnum, 'SELECT')
    ) s;

  IF v_other_after IS DISTINCT FROM v_other_before THEN
    SELECT string_agg(x, ', ' ORDER BY x) INTO v_lost FROM (SELECT unnest(v_other_before) EXCEPT SELECT unnest(v_other_after)) d(x);
    SELECT string_agg(x, ', ' ORDER BY x) INTO v_gained FROM (SELECT unnest(v_other_after) EXCEPT SELECT unnest(v_other_before)) d(x);
    RAISE EXCEPTION 'migration 20261220150000 failed: an anon or service_role column SELECT privilege moved (lost: %, gained: %)', coalesce(v_lost, 'none'), coalesce(v_gained, 'none');
  END IF;

  SELECT coalesce(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_priv_after
    FROM (
      SELECT c.relname || '/' || p.verb AS x
        FROM (VALUES (v_strategies), (v_analytics)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'REFERENCES', 'TRUNCATE', 'TRIGGER']) AS p(verb)
       WHERE has_table_privilege('authenticated', t.oid, p.verb)
      UNION ALL
      SELECT c.relname || '/col-' || p.verb
        FROM (VALUES (v_strategies), (v_analytics)) AS t(oid)
        JOIN pg_class c ON c.oid = t.oid
        CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'REFERENCES']) AS p(verb)
       WHERE has_any_column_privilege('authenticated', t.oid, p.verb)
    ) s;

  IF v_priv_after IS DISTINCT FROM v_priv_before THEN
    SELECT string_agg(x, ', ' ORDER BY x) INTO v_lost FROM (SELECT unnest(v_priv_before) EXCEPT SELECT unnest(v_priv_after)) d(x);
    SELECT string_agg(x, ', ' ORDER BY x) INTO v_gained FROM (SELECT unnest(v_priv_after) EXCEPT SELECT unnest(v_priv_before)) d(x);
    RAISE EXCEPTION 'migration 20261220150000 failed: an authenticated write or other table-level privilege moved (lost: %, gained: %)', coalesce(v_lost, 'none'), coalesce(v_gained, 'none');
  END IF;
END
$migrate$;

COMMIT;
