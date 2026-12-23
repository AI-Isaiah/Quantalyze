-- Test: a signed-in user cannot read the four dollar-valued columns directly, still reads every other
-- column, and the owner and an approved allocator still read the four figures through the gated read
-- (Phase 297 DOLLARREAD, plan 14, ROADMAP SC-2, requirement DOLLAR-01).
-- Guards migration 20261220150000_authenticated_dollar_columns_revoke.sql.
--
-- WHY THIS FILE EXISTS. Row-level security decides WHICH strategies and strategy_analytics rows a
-- signed-in user sees and never WHICH COLUMNS of them, and a column grant cannot tell two
-- `authenticated` users apart. Signing up is public, so until the migration any signed-in account,
-- neither owner nor allocator, could read a published strategy's AUM and its three dollar-valued
-- analytics blobs straight from the API. The migration takes table-level SELECT from `authenticated`
-- on both tables and grants back every column but those four; the figures reach the two parties
-- entitled to them through public.read_strategy_dollar_figures. The migration's own DO block proves
-- that state once, at apply. This gate re-reads it on every run, so a later migration that hands a
-- dollar-valued column back to `authenticated`, restores the table-level grant, drops the gated path,
-- or ADDS A COLUMN NOBODY GRANTED goes RED here instead of shipping.
--
-- THE NINETEEN ARMS, in the order they are listed AND executed. The order is LOAD-BEARING: the
-- mutation runner reads the arm that raised FIRST, so each arm's twin must make its own arm the first
-- to raise.
--   CA-AUM, CA-TRADE, CA-VOLUME, CA-EXPOSURE   catalogue: `authenticated` cannot SELECT
--             strategies.aum, nor strategy_analytics.trade_metrics, volume_metrics, exposure_metrics
--             (has_column_privilege, so a table-level grant, a PUBLIC grant and role inheritance all
--             count).
--   CA-TABLE  `authenticated` holds no table-level SELECT on either table. A table-level grant would
--             also carry every column a later migration adds.
--   SEED      as the connecting superuser: a persona owner and one published strategy it owns, with a
--             non-null aum and an analytics row whose three blobs are non-null. The arm raises unless
--             they read back non-null, so every later "can read it" arm is about a figure that exists.
--   BA-AUM, BA-TRADE, BA-VOLUME, BA-EXPOSURE   behavioural: a real read of the column as a verified
--             manager who is neither owner nor allocator is refused with SQLSTATE 42501 naming the
--             table, AND a read of neighbour columns of the same table succeeds, so the refusal is
--             not a whole-table outage. The catalogue arms and the real statement must agree. A BA
--             twin grants the column back, which would trip the matching CA arm first, so each BA
--             twin neuters that CA arm (GRAMMAR Shape 2).
--   SW-SETUP, SW-STRATEGIES, SW-ANALYTICS   the default-deny sweep (CONTEXT, decided [Guard]): every
--             non-dropped column of each table outside AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS is
--             SELECTable by `authenticated`, and the candidate set of each table is non-empty so an
--             empty set cannot pass. Since the migration, a column added to either table is
--             unreadable to every signed-in user until the migration that adds it grants it.
--   EX-EXISTS, EX-DENIED   exemption integrity, on BOTH tables: every exemption names a real
--             non-dropped column, and every exempted column is one `authenticated` CANNOT SELECT. An
--             entry that names nothing exempts nothing, and an entry the grants contradict is not a
--             decision. (The analytics anon gate lacks these two arms, 285.1 REVIEW IN-05; this gate
--             ports them to both tables rather than copying the gap.)
--   KEEP-WRITE   `authenticated` still holds table-level INSERT, UPDATE and DELETE on both tables
--             (the owner's AUM edit is an UPDATE with no returning select).
--   SVC       `service_role` can still SELECT all four columns (the analytics writer reads them).
--             K1 of test_anon_dollar_columns_revoke.sql also holds the service_role half.
--   OWNER-PATH, ALLOC-PATH   the other side of SC-2: after the revoke the owner of the seeded
--             strategy, and a verified allocator, each get one row from
--             public.read_strategy_dollar_figures carrying all four seeded figures.
--
-- AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS. One array per table, declared below, each entry with its
-- reason on its own comment line (the form test_strategies_anon_grants.sql uses). strategies holds
-- exactly `aum`, `draft_edited_at`, `review_version` and `figures_inputs_changed_at`; strategy_analytics holds exactly `trade_metrics`, `volume_metrics`,
-- `exposure_metrics`. The failure text of a sweep arm names both remedies: grant the new column to
-- `authenticated` in the migration that adds it, or add it to the array with a reason.
-- max_capacity and avg_daily_turnover are OUTSIDE scope (285.1 founder ruling, D-02): they stay
-- readable, so the sweep requires them.
--
-- ⛔ NO SKIP-WHEN-UNAPPLIED BRANCH. If the migration is absent `authenticated` still holds the
-- table-level SELECT and CA-AUM fails. That is the right reading: a gate that skipped when its
-- migration was missing would pass on exactly the database it exists to catch.
--
-- ⛔ SUPAUTILS. No twin revokes EXECUTE on the gated read from a role this gate then calls it as,
-- and no arm calls any function under SET ROLE as a role that may not EXECUTE it. EXECUTE is never
-- read by a refused call here; the path arms call the function as `authenticated`, which holds it.
-- The path arms' twins are `edit` steps on the body of the PR-1 migration instead. No GRANT <role>
-- TO CURRENT_USER appears anywhere.
--
-- ⛔ A COLUMN-REVOKE TWIN BITES ONLY BECAUSE THE LANE CARRIES THE MIGRATION. On the lane
-- `authenticated` holds column-level grants only (the migration is applied LAST), so a column
-- REVOKE or GRANT takes effect. Applied before the migration, the table-level grant would make
-- every column twin a silent no-op.
--
-- Personas. One auth user and profile per persona, the profile row made by ON CONFLICT DO UPDATE
-- (the local stack's signup trigger may already have created it), then a SEPARATE UPDATE of
-- allocator_status and manager_status as the connecting superuser BEFORE any role switch: the client
-- roles are locked out of those columns (fixture 28, migration 20260529150000). Emails sit on the
-- reserved test domain, ids come from gen_random_uuid(), and everything runs inside the
-- BEGIN ... ROLLBACK frame. TEST is shared: every assertion is about this file's own seeded ids or
-- reads the catalogue.
--
-- Lint R1: an exception handler only records state; every assertion is read after RESET ROLE.
-- pgTAP is NOT installed (CLAUDE.md). Plain PL/pgSQL `DO $$ ... $$` with RAISE EXCEPTION on failure.
--
-- Lanes. This file runs on BOTH lanes: the pg-lane under `sql-mutation` (with the setup list below)
-- and the local Supabase stack (the committed dump plus the replay of the migrations). It creates
-- no table and reads only columns both lanes carry.
--
-- ⭐ MACHINE-EXECUTABLE TWINS. Each prose RED-UNDER below carries an adjacent RED-UNDER-M object that
-- scripts/mutation-runner executes (schema in scripts/mutation-runner/GRAMMAR.md). The setup list is
-- what the lane applies before this gate, in order: 01 core fixture, 02 sanitize tables, 03
-- compute-jobs fixture (strategy_analytics), 07 Supabase default privileges, 12 profiles.is_admin, 28
-- the privileged profile columns, 10 the strategies RLS baseline and grants, 45 PROD's client grants
-- on strategy_analytics, 48 the four dollar-valued columns, then the three grant and gated-read
-- migrations in order (the two anon revokes derive anon's column list at apply time, and 48 must
-- precede them), and this phase's grant migration LAST, so scripts/sql-gate-subset.mjs selects this
-- gate on a push that changes it. Measured by plan 13 (297-13-SUMMARY.md): the list applies with
-- exit 0 and no ERROR line.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","scripts/pg-lane/fixtures/28-fixture-profiles-privileged-columns.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","scripts/pg-lane/fixtures/45-fixture-strategy-analytics-by-basis.sql","scripts/pg-lane/fixtures/48-fixture-anon-dollar-columns.sql","scripts/pg-lane/fixtures/57-fixture-internal-columns.sql","supabase/migrations/20261022120000_strategies_anon_api_key_id_revoke.sql","supabase/migrations/20261127220000_strategy_analytics_anon_column_revoke.sql","supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql","supabase/migrations/20261224055000_draft_sweep_spares_submitted_and_older_key.sql","supabase/migrations/20261224056040_approval_names_the_review_it_saw.sql","supabase/migrations/20261224090000_internal_columns_and_unused_rules.sql"]}
--
-- Usage:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_authenticated_dollar_columns_revoke.sql

BEGIN;

-- Seeds one auth user and its profile with the given role and statuses. The profile row is written
-- ON CONFLICT (an auth.users insert may already create it); the status columns are then set in a
-- separate UPDATE as the connecting superuser role, before any SET LOCAL ROLE. pg_temp functions
-- live and die with this transaction and raise no arm.
CREATE FUNCTION pg_temp.adr_user(p_tag text, p_role text, p_alloc text, p_mgr text)
RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000',
          'test-authdollar-' || p_tag || '-' || v_id || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name, email, role)
  VALUES (v_id, 'authdollar ' || p_tag, 'test-authdollar-' || p_tag || '-' || v_id || '@quantalyze.test', p_role)
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, display_name = EXCLUDED.display_name;
  UPDATE public.profiles
     SET allocator_status = p_alloc, manager_status = p_mgr
   WHERE id = v_id;
  RETURN v_id;
END
$f$;

-- One real read of the given columns of one table as `authenticated`, in the claims window of the
-- given user. The handler only records SQLSTATE and message (lint rule R1); the answer is read after
-- the role and the claims are reset. Returns {sqlstate, msg}, both null when the read was permitted.
CREATE FUNCTION pg_temp.adr_probe(p_sub uuid, p_cols text, p_table text) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_sqlstate text;
  v_msg      text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE format('SELECT %s FROM public.%I LIMIT 1', p_cols, p_table);
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', NULL, true);
  RETURN jsonb_build_object('sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

-- One call of the gated read as `authenticated` in the claims window of the given user. The handler
-- only assigns state (lint rule R1). Returns {rows: [<one object per returned row>], sqlstate, msg};
-- rows is [] on a raise. It raises no arm, so the caller's DO block holds every TEST FAILED raise.
CREATE FUNCTION pg_temp.adr_read(p_sub uuid, p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql AS $f$
DECLARE
  v_rows     jsonb := '[]'::jsonb;
  v_sqlstate text;
  v_msg      text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.strategy_id), '[]'::jsonb) INTO v_rows
      FROM public.read_strategy_dollar_figures(p_ids) r;
  EXCEPTION WHEN OTHERS THEN
    v_sqlstate := SQLSTATE;
    v_msg := SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', NULL, true);
  RETURN jsonb_build_object('rows', COALESCE(v_rows, '[]'::jsonb), 'sqlstate', v_sqlstate, 'msg', v_msg);
END
$f$;

DO $$
DECLARE
  v_strategies  regclass := 'public.strategies'::regclass;
  v_analytics   regclass := 'public.strategy_analytics'::regclass;
  v_seed_aum    numeric := 1250000.5;
  v_seed_owner  uuid;
  v_seed_strat  uuid;
  v_plain       uuid;
  v_seeded      integer;
  v_pr          jsonb;
  v_pr_ok       jsonb;
  -- AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS, strategies: columns deliberately hidden from
  -- authenticated. Each entry carries its reason as a comment on its own line.
  v_exempt_strategies TEXT[] := ARRAY[
    -- reason (Phase 294, migration 20261224055000): the sweep's own bookkeeping, when a draft was last edited.
    -- No screen reads it, so it carries no grant.
    'draft_edited_at',
    -- reason (Phase 305, migration 20261224056040): which content a review saw, and when the inputs of the figures
    -- last changed. Only the review page and its route read them, as service_role.
    'review_version',
    'figures_inputs_changed_at',
    -- reason (Phase 305, migration 20261224090000): review, wizard, contact and tenant details of a strategy.
    -- The server reads them, after an ownership check.
    'review_note',
    'wizard_session_id',
    'public_contact_email',
    'tenant_id',
    'partner_tag',
    'fingerprint',
    -- reason (Phase 297 DOLLARREAD): dollar-valued. authenticated holds no SELECT on aum since
    -- migration 20261220150000; 194 D-22, only the owner or an approved allocator sees AUM, through
    -- public.read_strategy_dollar_figures.
    'aum'
  ]::TEXT[];
  -- AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS, strategy_analytics.
  v_exempt_analytics TEXT[] := ARRAY[
    -- reason (Phase 305, migration 20261224090000): details of the last computation, for the owner's pages.
    -- The server reads them, after an ownership check.
    'computation_error',
    'computation_error_job_id',
    'computation_error_source',
    'computation_warned',
    'computing_started_at',
    -- reason (Phase 297 DOLLARREAD): dollar-valued; no authenticated SELECT since migration
    -- 20261220150000; served to the owner and an approved allocator by
    -- public.read_strategy_dollar_figures.
    'trade_metrics',
    -- reason: as trade_metrics.
    'volume_metrics',
    -- reason: as trade_metrics.
    'exposure_metrics'
  ]::TEXT[];
  v_cand_str    integer;
  v_cand_ana    integer;
  v_ungranted   TEXT;
  v_ex_missing  TEXT;
  v_ex_readable TEXT;
  v_write_missing TEXT;
  v_svc_missing TEXT;
  v_alloc       uuid;
  v_res         jsonb;
  v_n           integer;
BEGIN
  -- ===== ARM CA-AUM - authenticated cannot SELECT strategies.aum =========
  -- RED-UNDER: hand the column back to authenticated on the live lane —
  --            `GRANT SELECT (aum) ON public.strategies TO authenticated`. That is what a later
  --            migration re-granting the column would look like, and the catalogue read names it first.
  -- RED-UNDER-M: {"arm":"CA-AUM","apply":[{"kind":"sql","stmt":"GRANT SELECT (aum) ON public.strategies TO authenticated"}]}
  IF has_column_privilege('authenticated', v_strategies, 'aum', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (CA-AUM): authenticated can SELECT public.strategies.aum. The column is a dollar-valued strategy figure, row-level security never restricts columns and a column grant cannot tell two signed-in users apart, so any signed-in account can read it for a published strategy. Revoke the table-level SELECT and grant back every column but this one (migration 20261220150000 is the model); the figure reaches the owner and an approved allocator through public.read_strategy_dollar_figures. If a REVOKE printed nothing and changed nothing, the grantor is another role or PUBLIC holds the grant, so find it with aclexplode(attacl) and aclexplode(relacl).';
  END IF;

  -- ===== ARM CA-TRADE - authenticated cannot SELECT strategy_analytics.trade_metrics
  -- RED-UNDER: hand the column back to authenticated —
  --            `GRANT SELECT (trade_metrics) ON public.strategy_analytics TO authenticated`.
  -- RED-UNDER-M: {"arm":"CA-TRADE","apply":[{"kind":"sql","stmt":"GRANT SELECT (trade_metrics) ON public.strategy_analytics TO authenticated"}]}
  IF has_column_privilege('authenticated', v_analytics, 'trade_metrics', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (CA-TRADE): authenticated can SELECT public.strategy_analytics.trade_metrics. The column is a dollar-valued analytics blob and row-level security never restricts columns. Revoke it from authenticated (migration 20261220150000 is the model); the owner and an approved allocator read it through public.read_strategy_dollar_figures.';
  END IF;

  -- ===== ARM CA-VOLUME - authenticated cannot SELECT strategy_analytics.volume_metrics
  -- RED-UNDER: hand the column back to authenticated —
  --            `GRANT SELECT (volume_metrics) ON public.strategy_analytics TO authenticated`.
  -- RED-UNDER-M: {"arm":"CA-VOLUME","apply":[{"kind":"sql","stmt":"GRANT SELECT (volume_metrics) ON public.strategy_analytics TO authenticated"}]}
  IF has_column_privilege('authenticated', v_analytics, 'volume_metrics', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (CA-VOLUME): authenticated can SELECT public.strategy_analytics.volume_metrics. The column is a dollar-valued analytics blob and row-level security never restricts columns. Revoke it from authenticated (migration 20261220150000 is the model); the owner and an approved allocator read it through public.read_strategy_dollar_figures.';
  END IF;

  -- ===== ARM CA-EXPOSURE - authenticated cannot SELECT strategy_analytics.exposure_metrics
  -- RED-UNDER: hand the column back to authenticated —
  --            `GRANT SELECT (exposure_metrics) ON public.strategy_analytics TO authenticated`.
  -- RED-UNDER-M: {"arm":"CA-EXPOSURE","apply":[{"kind":"sql","stmt":"GRANT SELECT (exposure_metrics) ON public.strategy_analytics TO authenticated"}]}
  IF has_column_privilege('authenticated', v_analytics, 'exposure_metrics', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (CA-EXPOSURE): authenticated can SELECT public.strategy_analytics.exposure_metrics. The column is a dollar-valued analytics blob and row-level security never restricts columns. Revoke it from authenticated (migration 20261220150000 is the model); the owner and an approved allocator read it through public.read_strategy_dollar_figures.';
  END IF;

  -- ===== ARM CA-TABLE - authenticated holds no table-level SELECT on either table
  -- A table-level SELECT covers every column, the four included, and every column a later migration
  -- adds. It also makes CA-AUM raise first, so this arm is observed with CA-AUM neutered (GRAMMAR
  -- Shape 2): the table-level grant then reaches only this arm.
  -- RED-UNDER: restore the table-level grant on strategies —
  --            `GRANT SELECT ON public.strategies TO authenticated`.
  -- RED-UNDER-M: {"arm":"CA-TABLE","apply":[{"kind":"sql","stmt":"GRANT SELECT ON public.strategies TO authenticated"}],"neuter":[{"arm":"CA-AUM"}]}
  IF has_table_privilege('authenticated', v_strategies, 'SELECT') OR has_table_privilege('authenticated', v_analytics, 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (CA-TABLE): authenticated holds table-level SELECT on public.strategies (%) or public.strategy_analytics (%). A table-level privilege covers every column, the four dollar-valued ones and every column a later migration adds. Revoke it and grant column-level SELECT instead (migration 20261220150000).', has_table_privilege('authenticated', v_strategies, 'SELECT'), has_table_privilege('authenticated', v_analytics, 'SELECT');
  END IF;

  -- ----- SEED (connecting superuser role: bypasses RLS) ----------------------------------------------
  -- One persona owner and one published strategy it owns, with a non-null aum and an analytics row
  -- whose three blobs are non-null. strategy_analytics.strategy_id is unique on both lanes and a
  -- signup-side trigger may already have made the row, so the write is an upsert.
  v_seed_owner := pg_temp.adr_user('owner', 'manager', 'newbie', 'verified');
  INSERT INTO public.strategies (user_id, name, status, aum)
  VALUES (v_seed_owner, 'authdollar seed strategy', 'published', v_seed_aum)
  RETURNING id INTO v_seed_strat;
  INSERT INTO public.strategy_analytics (strategy_id, trade_metrics, volume_metrics, exposure_metrics)
  VALUES (v_seed_strat, '{"seed": "trade"}'::jsonb, '{"seed": "volume"}'::jsonb, '{"seed": "exposure"}'::jsonb)
  ON CONFLICT (strategy_id) DO UPDATE
    SET trade_metrics = EXCLUDED.trade_metrics,
        volume_metrics = EXCLUDED.volume_metrics,
        exposure_metrics = EXCLUDED.exposure_metrics;

  -- ===== ARM SEED - the seeded strategy really holds four non-null figures
  -- The seeded-row check keeps every later arm honest: a refusal read on a table that holds nothing
  -- would prove nothing, and an OWNER-PATH answer needs a figure to carry.
  -- RED-UNDER: seed the strategy with a NULL aum instead of its figure. The twin edits THIS gate file
  --            (GRAMMAR allows `"file":"supabase/tests/<gate>.sql"`) at the seed variable's
  --            declaration, which occurs once.
  -- RED-UNDER-M: {"arm":"SEED","apply":[{"kind":"edit","file":"supabase/tests/test_authenticated_dollar_columns_revoke.sql","find":"v_seed_aum    numeric := 1250000\u002e5;","replace":"v_seed_aum    numeric := NULL;","occurrences":1}]}
  SELECT count(*) INTO v_seeded
    FROM public.strategies s
    JOIN public.strategy_analytics a ON a.strategy_id = s.id
   WHERE s.id = v_seed_strat
     AND s.aum IS NOT NULL
     AND a.trade_metrics IS NOT NULL
     AND a.volume_metrics IS NOT NULL
     AND a.exposure_metrics IS NOT NULL;
  IF v_seeded <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (SEED): % of the 1 seeded strategies reads back with all four figures non-null, expected 1. A refusal or an answer read against a seed that holds nothing proves nothing.', v_seeded;
  END IF;

  -- The persona for the behavioural refusals: a verified manager who owns none of the seeded rows
  -- and is no allocator, the signed-in user the leak was open to.
  v_plain := pg_temp.adr_user('plain', 'manager', 'newbie', 'verified');

  -- ===== ARM BA-AUM - the grant layer refuses a real signed-in read of aum
  -- ⛔ pg_temp.adr_probe's handler records SQLSTATE and message and nothing else. The assertions are
  -- read AFTER the role is reset: probing inside an exception handler is lint rule R1, and a probe
  -- that runs as the denied role measures the wrong thing.
  v_pr := pg_temp.adr_probe(v_plain, 'aum', 'strategies');
  v_pr_ok := pg_temp.adr_probe(v_plain, 'id, status', 'strategies');
  -- RED-UNDER: hand the column back on the live lane —
  --            `GRANT SELECT (aum) ON public.strategies TO authenticated`. CA-AUM fires first on that
  --            grant, so this arm is observed with CA-AUM neutered (GRAMMAR Shape 2): the read then
  --            SUCCEEDS and the behavioural arm is what names it, which proves the catalogue read and
  --            the real statement agree.
  -- RED-UNDER-M: {"arm":"BA-AUM","apply":[{"kind":"sql","stmt":"GRANT SELECT (aum) ON public.strategies TO authenticated"}],"neuter":[{"arm":"CA-AUM"}]}
  IF v_pr ->> 'sqlstate' IS DISTINCT FROM '42501' OR COALESCE(v_pr ->> 'msg', '') NOT LIKE '%strategies%' THEN
    RAISE EXCEPTION 'TEST FAILED (BA-AUM): a signed-in read of public.strategies.aum by a user who is neither owner nor allocator was % (SQLSTATE %, message %), expected a 42501 refusal naming strategies. Row security was never consulted for the column: it is refused or allowed at the grant layer alone, and this is the statement any account created at /signup could issue.', CASE WHEN v_pr ->> 'sqlstate' IS NULL THEN 'permitted' ELSE 'refused' END, COALESCE(v_pr ->> 'sqlstate', 'none'), COALESCE(v_pr ->> 'msg', 'none');
  END IF;
  IF v_pr_ok ->> 'sqlstate' IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (BA-AUM): a signed-in read of public.strategies (id, status) was refused (SQLSTATE %, message %), expected it to succeed. The revoke went further than the dollar-valued column and every signed-in reader of the other columns is down.', v_pr_ok ->> 'sqlstate', v_pr_ok ->> 'msg';
  END IF;

  -- ===== ARM BA-TRADE - the grant layer refuses a real signed-in read of trade_metrics
  v_pr := pg_temp.adr_probe(v_plain, 'trade_metrics', 'strategy_analytics');
  v_pr_ok := pg_temp.adr_probe(v_plain, 'strategy_id, computed_at', 'strategy_analytics');
  -- RED-UNDER: hand the column back on the live lane —
  --            `GRANT SELECT (trade_metrics) ON public.strategy_analytics TO authenticated`. CA-TRADE
  --            fires first on that grant, so this arm is observed with CA-TRADE neutered (Shape 2).
  -- RED-UNDER-M: {"arm":"BA-TRADE","apply":[{"kind":"sql","stmt":"GRANT SELECT (trade_metrics) ON public.strategy_analytics TO authenticated"}],"neuter":[{"arm":"CA-TRADE"}]}
  IF v_pr ->> 'sqlstate' IS DISTINCT FROM '42501' OR COALESCE(v_pr ->> 'msg', '') NOT LIKE '%strategy_analytics%' THEN
    RAISE EXCEPTION 'TEST FAILED (BA-TRADE): a signed-in read of public.strategy_analytics.trade_metrics by a user who is neither owner nor allocator was % (SQLSTATE %, message %), expected a 42501 refusal naming strategy_analytics. The refusal is at the grant layer alone, and this is the statement any account created at /signup could issue.', CASE WHEN v_pr ->> 'sqlstate' IS NULL THEN 'permitted' ELSE 'refused' END, COALESCE(v_pr ->> 'sqlstate', 'none'), COALESCE(v_pr ->> 'msg', 'none');
  END IF;
  IF v_pr_ok ->> 'sqlstate' IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (BA-TRADE): a signed-in read of public.strategy_analytics (strategy_id, computed_at) was refused (SQLSTATE %, message %), expected it to succeed. The revoke went further than the dollar-valued columns and every signed-in reader of the other columns is down.', v_pr_ok ->> 'sqlstate', v_pr_ok ->> 'msg';
  END IF;

  -- ===== ARM BA-VOLUME - the grant layer refuses a real signed-in read of volume_metrics
  v_pr := pg_temp.adr_probe(v_plain, 'volume_metrics', 'strategy_analytics');
  v_pr_ok := pg_temp.adr_probe(v_plain, 'strategy_id, computed_at', 'strategy_analytics');
  -- RED-UNDER: hand the column back on the live lane —
  --            `GRANT SELECT (volume_metrics) ON public.strategy_analytics TO authenticated`.
  --            CA-VOLUME fires first, so it is neutered (Shape 2).
  -- RED-UNDER-M: {"arm":"BA-VOLUME","apply":[{"kind":"sql","stmt":"GRANT SELECT (volume_metrics) ON public.strategy_analytics TO authenticated"}],"neuter":[{"arm":"CA-VOLUME"}]}
  IF v_pr ->> 'sqlstate' IS DISTINCT FROM '42501' OR COALESCE(v_pr ->> 'msg', '') NOT LIKE '%strategy_analytics%' THEN
    RAISE EXCEPTION 'TEST FAILED (BA-VOLUME): a signed-in read of public.strategy_analytics.volume_metrics by a user who is neither owner nor allocator was % (SQLSTATE %, message %), expected a 42501 refusal naming strategy_analytics. The refusal is at the grant layer alone, and this is the statement any account created at /signup could issue.', CASE WHEN v_pr ->> 'sqlstate' IS NULL THEN 'permitted' ELSE 'refused' END, COALESCE(v_pr ->> 'sqlstate', 'none'), COALESCE(v_pr ->> 'msg', 'none');
  END IF;
  IF v_pr_ok ->> 'sqlstate' IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (BA-VOLUME): a signed-in read of public.strategy_analytics (strategy_id, computed_at) was refused (SQLSTATE %, message %), expected it to succeed. The revoke went further than the dollar-valued columns and every signed-in reader of the other columns is down.', v_pr_ok ->> 'sqlstate', v_pr_ok ->> 'msg';
  END IF;

  -- ===== ARM BA-EXPOSURE - the grant layer refuses a real signed-in read of exposure_metrics
  v_pr := pg_temp.adr_probe(v_plain, 'exposure_metrics', 'strategy_analytics');
  v_pr_ok := pg_temp.adr_probe(v_plain, 'strategy_id, computed_at', 'strategy_analytics');
  -- RED-UNDER: hand the column back on the live lane —
  --            `GRANT SELECT (exposure_metrics) ON public.strategy_analytics TO authenticated`.
  --            CA-EXPOSURE fires first, so it is neutered (Shape 2).
  -- RED-UNDER-M: {"arm":"BA-EXPOSURE","apply":[{"kind":"sql","stmt":"GRANT SELECT (exposure_metrics) ON public.strategy_analytics TO authenticated"}],"neuter":[{"arm":"CA-EXPOSURE"}]}
  IF v_pr ->> 'sqlstate' IS DISTINCT FROM '42501' OR COALESCE(v_pr ->> 'msg', '') NOT LIKE '%strategy_analytics%' THEN
    RAISE EXCEPTION 'TEST FAILED (BA-EXPOSURE): a signed-in read of public.strategy_analytics.exposure_metrics by a user who is neither owner nor allocator was % (SQLSTATE %, message %), expected a 42501 refusal naming strategy_analytics. The refusal is at the grant layer alone, and this is the statement any account created at /signup could issue.', CASE WHEN v_pr ->> 'sqlstate' IS NULL THEN 'permitted' ELSE 'refused' END, COALESCE(v_pr ->> 'sqlstate', 'none'), COALESCE(v_pr ->> 'msg', 'none');
  END IF;
  IF v_pr_ok ->> 'sqlstate' IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (BA-EXPOSURE): a signed-in read of public.strategy_analytics (strategy_id, computed_at) was refused (SQLSTATE %, message %), expected it to succeed. The revoke went further than the dollar-valued columns and every signed-in reader of the other columns is down.', v_pr_ok ->> 'sqlstate', v_pr_ok ->> 'msg';
  END IF;

  -- ===== ARM SW-SETUP - the sweep has candidate columns on BOTH tables ===
  -- The default-deny sweep below would pass on an empty candidate set, having looked at no column.
  -- This arm counts the non-dropped columns of each table outside its exemption array and raises
  -- when either count is zero, so an empty or mis-set-up catalogue cannot pass the sweep.
  SELECT count(*) FILTER (WHERE a.attrelid = v_strategies),
         count(*) FILTER (WHERE a.attrelid = v_analytics)
    INTO v_cand_str, v_cand_ana
    FROM pg_attribute a
   WHERE a.attrelid = ANY (ARRAY[v_strategies, v_analytics])
     AND a.attnum > 0 AND NOT a.attisdropped
     AND NOT (a.attname = ANY (CASE WHEN a.attrelid = v_strategies THEN v_exempt_strategies ELSE v_exempt_analytics END));
  -- RED-UNDER: make the candidate query select no table. The twin edits THIS gate file at the
  --            query's `attrelid = ANY (ARRAY[...])` predicate (the needle spells `[` as a JSON
  --            escape so it occurs once, here in the query only), turning it into an empty array.
  -- RED-UNDER-M: {"arm":"SW-SETUP","apply":[{"kind":"edit","file":"supabase/tests/test_authenticated_dollar_columns_revoke.sql","find":"a.attrelid = ANY (ARRAY\u005bv_strategies, v_analytics])","replace":"a.attrelid = ANY (ARRAY[]::regclass[])","occurrences":1}]}
  IF v_cand_str = 0 OR v_cand_ana = 0 THEN
    RAISE EXCEPTION 'TEST FAILED (SW-SETUP): the sweep for columns authenticated cannot read found % candidate column(s) on public.strategies and % on public.strategy_analytics outside AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS, expected both above zero. A sweep over an empty set would pass without having looked at any column. Check this gate''s apply list.', v_cand_str, v_cand_ana;
  END IF;

  -- ===== ARM SW-STRATEGIES - authenticated can SELECT every other strategies column
  SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) INTO v_ungranted
    FROM pg_attribute a
   WHERE a.attrelid = v_strategies AND a.attnum > 0 AND NOT a.attisdropped
     AND NOT (a.attname = ANY (v_exempt_strategies))
     AND NOT has_column_privilege('authenticated', v_strategies, a.attnum, 'SELECT');
  -- RED-UNDER: take one public column away from authenticated —
  --            `REVOKE SELECT (name) ON public.strategies FROM authenticated` — the shape of a
  --            column added later and never granted: no signed-in user can read it.
  -- RED-UNDER-M: {"arm":"SW-STRATEGIES","apply":[{"kind":"sql","stmt":"REVOKE SELECT (name) ON public.strategies FROM authenticated"}]}
  IF v_ungranted IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (SW-STRATEGIES): authenticated cannot SELECT public.strategies column(s): %. Since migration 20261220150000 every strategies column is unreadable to every signed-in user until it is granted. Decide for each: either grant it to authenticated in the migration that added it (GRANT SELECT (<column>) ON public.strategies TO authenticated), or add it to AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS in this gate with a reason, which records that a signed-in user must not read it directly.', v_ungranted;
  END IF;

  -- ===== ARM SW-ANALYTICS - authenticated can SELECT every other strategy_analytics column
  SELECT string_agg(a.attname, ', ' ORDER BY a.attnum) INTO v_ungranted
    FROM pg_attribute a
   WHERE a.attrelid = v_analytics AND a.attnum > 0 AND NOT a.attisdropped
     AND NOT (a.attname = ANY (v_exempt_analytics))
     AND NOT has_column_privilege('authenticated', v_analytics, a.attnum, 'SELECT');
  -- RED-UNDER: take one public column away from authenticated —
  --            `REVOKE SELECT (computation_status) ON public.strategy_analytics FROM authenticated`.
  --            Not computed_at: the BA arms above read it as the neighbour column, so revoking it
  --            would trip BA-TRADE first and this arm would never be the first to raise.
  -- RED-UNDER-M: {"arm":"SW-ANALYTICS","apply":[{"kind":"sql","stmt":"REVOKE SELECT (computation_status) ON public.strategy_analytics FROM authenticated"}]}
  IF v_ungranted IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (SW-ANALYTICS): authenticated cannot SELECT public.strategy_analytics column(s): %. Since migration 20261220150000 every strategy_analytics column is unreadable to every signed-in user until it is granted. Decide for each: either grant it to authenticated in the migration that added it (GRANT SELECT (<column>) ON public.strategy_analytics TO authenticated), or add it to AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS in this gate with a reason, which records that a signed-in user must not read it directly.', v_ungranted;
  END IF;

  -- ===== ARM EX-EXISTS - every exemption names a real column of its table (both tables)
  -- An entry that names a missing or dropped column exempts nothing and hides a typo. This runs
  -- BEFORE EX-DENIED: the column-name overload of has_column_privilege raises a raw 42703 on a
  -- missing column, and EX-DENIED reads by attnum from the same catalogue rows.
  SELECT string_agg(x.tbl || '.' || x.col, ', ' ORDER BY x.tbl, x.col) INTO v_ex_missing
    FROM (SELECT 'strategies'::text AS tbl, v_strategies AS rel, e.col FROM unnest(v_exempt_strategies) AS e(col)
          UNION ALL
          SELECT 'strategy_analytics'::text, v_analytics, e.col FROM unnest(v_exempt_analytics) AS e(col)) x
   WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = x.rel AND a.attname = x.col
                        AND a.attnum > 0 AND NOT a.attisdropped);
  -- RED-UNDER: add a second entry, a column that does not exist, to the strategies exemption array
  --            next to aum.
  -- RED-UNDER-M: {"arm":"EX-EXISTS","apply":[{"kind":"edit","file":"supabase/tests/test_authenticated_dollar_columns_revoke.sql","find":"'aum'\n  ]::TEXT[];\n  -- AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS, strategy_analytics.","replace":"'aum', 'no_such_column'\n  ]::TEXT[];\n  -- AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS, strategy_analytics.","occurrences":1}]}
  IF v_ex_missing IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (EX-EXISTS): AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS names column(s) that do not exist: %. An exemption for a missing or dropped column exempts nothing and hides a typo; fix the name or remove the entry.', v_ex_missing;
  END IF;

  -- ===== ARM EX-DENIED - every exempted column is one authenticated CANNOT SELECT (both tables)
  -- An exemption records "a signed-in user must not read this directly"; an entry the grants
  -- contradict is a decision the catalogue does not carry out. The attnum overload never errors, and
  -- EX-EXISTS already proved every entry has a live pg_attribute row.
  SELECT string_agg(x.tbl || '.' || a.attname, ', ' ORDER BY x.tbl, a.attname) INTO v_ex_readable
    FROM (SELECT 'strategies'::text AS tbl, v_strategies AS rel, e.col FROM unnest(v_exempt_strategies) AS e(col)
          UNION ALL
          SELECT 'strategy_analytics'::text, v_analytics, e.col FROM unnest(v_exempt_analytics) AS e(col)) x
         JOIN pg_attribute a ON a.attrelid = x.rel AND a.attname = x.col
                            AND a.attnum > 0 AND NOT a.attisdropped
   WHERE has_column_privilege('authenticated', x.rel, a.attnum, 'SELECT');
  -- RED-UNDER: add a second entry, a readable column (name), to the strategies exemption array next
  --            to aum. SW-STRATEGIES stays green (the exempted column leaves its candidate set), so
  --            this arm is the first to raise.
  -- RED-UNDER-M: {"arm":"EX-DENIED","apply":[{"kind":"edit","file":"supabase/tests/test_authenticated_dollar_columns_revoke.sql","find":"'aum'\n  ]::TEXT[];\n  -- AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS, strategy_analytics.","replace":"'aum', 'name'\n  ]::TEXT[];\n  -- AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS, strategy_analytics.","occurrences":1}]}
  IF v_ex_readable IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (EX-DENIED): AUTHENTICATED_HIDDEN_COLUMN_EXEMPTIONS lists column(s) authenticated CAN SELECT: %. An exemption records that a signed-in user must not read the column directly, so either revoke authenticated''s SELECT on it or remove the entry.', v_ex_readable;
  END IF;

  -- ===== ARM KEEP-WRITE - the revoke took SELECT and nothing else
  SELECT string_agg(c.relname || '/' || vb.verb, ', ' ORDER BY c.relname, vb.verb) INTO v_write_missing
    FROM (VALUES (v_strategies), (v_analytics)) AS t(oid)
         JOIN pg_class c ON c.oid = t.oid
         CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) AS vb(verb)
   WHERE NOT has_table_privilege('authenticated', t.oid, vb.verb);
  -- RED-UNDER: take a verb from authenticated —
  --            `REVOKE UPDATE ON public.strategies FROM authenticated` — the shape of a REVOKE
  --            widened to a privilege it was not written for; the owner's AUM edit is an UPDATE.
  -- RED-UNDER-M: {"arm":"KEEP-WRITE","apply":[{"kind":"sql","stmt":"REVOKE UPDATE ON public.strategies FROM authenticated"}]}
  IF v_write_missing IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-WRITE): authenticated lost a table-level write privilege it must keep (missing table/verb: %). The revoke removes SELECT and nothing else: the owner edits a strategy and the wizard writes its analytics row as authenticated.', v_write_missing;
  END IF;

  -- ===== ARM SVC - service_role still reads all four columns
  SELECT string_agg(r.tbl || '.' || r.col, ', ' ORDER BY r.tbl, r.col) INTO v_svc_missing
    FROM (VALUES ('strategies', 'aum'),
                 ('strategy_analytics', 'trade_metrics'),
                 ('strategy_analytics', 'volume_metrics'),
                 ('strategy_analytics', 'exposure_metrics')) AS r(tbl, col)
   WHERE NOT has_column_privilege('service_role', ('public.' || r.tbl)::regclass, r.col, 'SELECT');
  -- RED-UNDER: take table-level SELECT from service_role —
  --            `REVOKE SELECT ON public.strategy_analytics FROM service_role` — the shape of a
  --            REVOKE widened to a role it was not written for; the analytics writer would lose its
  --            read of the columns it computes.
  -- RED-UNDER-M: {"arm":"SVC","apply":[{"kind":"sql","stmt":"REVOKE SELECT ON public.strategy_analytics FROM service_role"}]}
  IF v_svc_missing IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (SVC): service_role cannot SELECT dollar-valued column(s): %. The analytics service writes and reads these as service_role; the revoke removes authenticated''s grants and nobody else''s.', v_svc_missing;
  END IF;

  -- ===== ARM OWNER-PATH - the owner still reads all four figures, through the gated read
  -- The other side of SC-2: the table grant is gone and the owner of the strategy reads its figures
  -- through public.read_strategy_dollar_figures, which runs as its owner and so is untouched by the
  -- revoke. The owner persona's role is manager, so no allocator branch admits it: only the owner arm.
  v_res := pg_temp.adr_read(v_seed_owner, ARRAY[v_seed_strat]);
  SELECT count(*) INTO v_n
    FROM jsonb_array_elements(v_res -> 'rows') e
   WHERE e ->> 'strategy_id' = v_seed_strat::text
     AND (e ->> 'aum')::numeric IS NOT DISTINCT FROM v_seed_aum
     AND e -> 'trade_metrics' = '{"seed": "trade"}'::jsonb
     AND e -> 'volume_metrics' = '{"seed": "volume"}'::jsonb
     AND e -> 'exposure_metrics' = '{"seed": "exposure"}'::jsonb;
  -- RED-UNDER: remove the owner arm from the gated read's body in the PR-1 migration
  --            (`s.user_id = auth.uid()` becomes `false`). An `edit` of the body, never a revoke of
  --            EXECUTE: the call is made as authenticated, and a refused EXECUTE under SET ROLE is
  --            the supautils crash shape. The PR-1 migration's verify block asserts no body text, so
  --            the apply still passes and the owner then gets no row.
  -- RED-UNDER-M: {"arm":"OWNER-PATH","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"s.user_id = auth.uid()","replace":"false","occurrences":1}]}
  IF v_res ->> 'sqlstate' IS NOT NULL OR jsonb_array_length(v_res -> 'rows') <> 1 OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (OWNER-PATH): the owner of a published strategy got % row(s) for it through public.read_strategy_dollar_figures, % matching all four seeded figures (SQLSTATE %, message %), expected exactly one row carrying all four. With authenticated''s table grant gone this is the only path by which the owner page reads its own AUM.', jsonb_array_length(v_res -> 'rows'), v_n, COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  -- ===== ARM ALLOC-PATH - an approved allocator still reads all four figures, through the gated read
  v_alloc := pg_temp.adr_user('alloc', 'allocator', 'verified', 'newbie');
  v_res := pg_temp.adr_read(v_alloc, ARRAY[v_seed_strat]);
  SELECT count(*) INTO v_n
    FROM jsonb_array_elements(v_res -> 'rows') e
   WHERE e ->> 'strategy_id' = v_seed_strat::text
     AND (e ->> 'aum')::numeric IS NOT DISTINCT FROM v_seed_aum
     AND e -> 'trade_metrics' = '{"seed": "trade"}'::jsonb
     AND e -> 'volume_metrics' = '{"seed": "volume"}'::jsonb
     AND e -> 'exposure_metrics' = '{"seed": "exposure"}'::jsonb;
  -- RED-UNDER: make the allocator branch of the PR-1 migration unreachable
  --            (`p.role = 'allocator' AND p.allocator_status = 'verified'` gets an allocator status
  --            no row carries). The verified allocator is then admitted by no branch. OWNER-PATH
  --            stays green: the owner arm is untouched.
  -- RED-UNDER-M: {"arm":"ALLOC-PATH","apply":[{"kind":"edit","file":"supabase/migrations/20261220120000_read_strategy_dollar_figures.sql","find":"p.role = 'allocator' AND p.allocator_status = 'verified'","replace":"p.role = 'allocator' AND p.allocator_status = 'verified_never'","occurrences":1}]}
  IF v_res ->> 'sqlstate' IS NOT NULL OR jsonb_array_length(v_res -> 'rows') <> 1 OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (ALLOC-PATH): a verified allocator got % row(s) for another owner''s published strategy through public.read_strategy_dollar_figures, % matching all four seeded figures (SQLSTATE %, message %), expected exactly one row carrying all four. With authenticated''s table grant gone this is the only path by which the allocator surfaces read a strategy''s AUM.', jsonb_array_length(v_res -> 'rows'), v_n, COALESCE(v_res ->> 'sqlstate', 'none'), COALESCE(v_res ->> 'msg', 'none');
  END IF;

  RAISE NOTICE 'ALL 19 ARMS EXECUTED (CA-AUM, CA-TRADE, CA-VOLUME, CA-EXPOSURE, CA-TABLE, SEED, BA-AUM, BA-TRADE, BA-VOLUME, BA-EXPOSURE, SW-SETUP, SW-STRATEGIES, SW-ANALYTICS, EX-EXISTS, EX-DENIED, KEEP-WRITE, SVC, OWNER-PATH, ALLOC-PATH): authenticated cannot SELECT strategies.aum or strategy_analytics.trade_metrics, volume_metrics, exposure_metrics and holds no table-level SELECT (CA-*), the seed holds four non-null figures (SEED), a real signed-in read of a revoked column is refused 42501 naming its table while neighbour columns still read (BA-*), every other column of both tables is authenticated-SELECTable outside the exemptions (SW-*) and every exemption is a real, denied column (EX-*), authenticated keeps INSERT, UPDATE and DELETE (KEEP-WRITE), service_role keeps all four (SVC), and the owner and an approved allocator read all four through the gated read (OWNER-PATH, ALLOC-PATH).';
  RAISE NOTICE 'authenticated dollar-valued column grants OK.';
END $$;

ROLLBACK;
