-- Test: public.ops_staleness_check() — Phase 164.6.8 (OUTAGEALERT) / plan 02.
-- The reader that pages on a stale cron_sync heartbeat and on a stalled backfill
-- queue, through the existing /api/prober-cadence-alert route. It posts when a
-- source is stale, stays silent when both are healthy, and writes ONE observer
-- row per call either way.
--
-- ⛔ WHICH FILE THE ARMS ACTUALLY MEASURE: every edit-kind RED-UNDER-M twin in
-- this file names supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql
-- (Phase 304 SENTRYALERTS), the LAST migration of the setup list and so the one whose
-- `CREATE OR REPLACE` is the live definition. The three older definitions stay in the
-- setup list as the base (20261020120000, 20261127130000 and 20261202160000). A twin
-- naming an older file would mutate text that is no longer the live definition and the
-- arm would report `no-red`. Because the file holds a single body no needle carries an
-- `nth`, and every needle must occur exactly once in the RAW text, comments
-- included, so the migration's own prose quotes none of them.
--
-- ⚠️ OBSERVER-ROW ISOLATION. The function reads the IMMEDIATELY previous
-- observer row, and this whole file runs in one transaction, so `now()` is frozen
-- and every arm's own observer row carries the same `completed_at`. An arm that
-- inherited the row an earlier arm wrote would measure that arm's delivery state.
-- So every arm that calls the function deletes the `ops_staleness_check` observer
-- rows first (one line, just before its pre-call snapshot), and an arm that needs
-- a previous row plants it at an explicit offset from now().
--
-- Arms (LISTED and EXECUTED in this order; every arm resets the seed rows it
-- planted before it plants its own, by id, so the order is for the reader, not
-- a dependency — EXCEPT that S1 plants the Vault key, the allocator and the api
-- keys every later arm uses, and that S10 re-points the settings url and puts it
-- back before S11 needs it):
--   S1  never ran       — no cron_sync row at all: ONE post, cause never_ran,
--                         gap_minutes null, observer row `error`.
--   S2  heartbeat stale — the newest cron_sync row is 2 days + 1 minute old: ONE
--                         post to the settings url plus the alert route, with a
--                         non-blank X-Service-Key, cron_name cron_sync, cause
--                         heartbeat_stale, gap 2881. (The tracer arm.)
--   S3  healthy         — newest row 1 day old, status ok: ZERO posts, return 0,
--                         observer row `ok` with null causes.
--   S4  run failed twice — the two newest rows both carry run_failed = 1, the
--                         newest FRESH: ONE post, cause run_failed, event outage,
--                         and the observer row's episode.cohort is true.
--                         (Phase 246 / ALRT-07; was the two-error leg.)
--   S5  plain errors    — two `error` rows with neither run_failed nor
--                         non_ok_key_tags (what one flaky key produces): ZERO
--                         posts, episode.cohort false. (Phase 246 / ALRT-07.)
--   S6  queue stalled   — an eligible pending backfill job waited past the
--                         ceiling and nothing was ever claimed: ONE post, cron_name
--                         backfill, cause backfill_queue_stalled, gap null.
--   S7  alive worker    — the same queue but another backfill job was claimed 5
--                         minutes ago: ZERO posts.
--   S8  running stuck   — a running backfill job claimed 32 minutes ago (past the
--                         ceiling plus one watchdog tick): ONE post, cause
--                         backfill_running_stuck.
--   S12 within the tick — a running backfill job claimed 30 minutes 30 seconds
--                         ago (past the ceiling, inside the extra watchdog tick):
--                         ZERO posts. The watchdog has not had its tick yet.
--   S9  other kinds     — a poll_allocator_positions job waiting for hours: ZERO
--                         posts. The backfill arm reads backfill kinds only.
--   S10 foreign url     — with the destination CHECK constraint dropped and a
--                         foreign host stored, a stale arm REFUSES by name,
--                         posts nothing and leaves no observer row (the RAISE
--                         rolled the INSERT back). Restores the url afterwards.
--   S13 no echo         — S10's refusal message must not contain the stored url.
--   S11 both stale      — both arms stale at once: TWO posts (cron_sync and
--                         backfill), return value 2.
--   W1  sibling host    — with the CHECK constraint dropped and the url pointed at
--                         a host under the production origin's own Railway domain
--                         that is not that origin, a stale arm REFUSES by name and
--                         posts nothing. The destination is exactly two origins by
--                         equality, not a suffix rule. Phase 242 / DEST-SET.
--   K1  blank key       — a key made of a space, a tab, a carriage return and a
--                         newline is refused by "analytics_service_key missing from
--                         vault" and nothing is posted. Phase 242 / DEST-KEYGUARD.
--   D1  delivery 401    — the previous tick's request was answered 401: the next
--                         observer row reads delivery_failed 1 and delivery_cause
--                         non_2xx with status `error`, and that tick still posts
--                         its own alert. Phase 246 / ALRT-05.
--   D2  delivered       — the previous request answered 200: checked 1, failed 0,
--                         no cause, status `ok`, and an empty `posts` (the delivery
--                         keys are on every row, a healthy one included).
--   D3  transport       — the response row has a NULL status, a timeout and an
--                         error message: cause transport_error (NULL is a failure).
--   D4  no response     — no response row, previous row an hour old: no_response.
--   D5  inside grace    — no response row, previous row 30 seconds old: not judged.
--   D6  past retention  — no response row, previous row 7 hours old: delivery_unknown
--                         1, delivery_failed 0, no cause.
--   D7  recorded ids    — both arms stale after a previous row in the pre-migration
--                         shape: nothing checked, no cause, and the new row's posts
--                         equal the ids net.http_post returned, with their kinds.
--   D8  unreadable      — the response table renamed away: cause check_unreadable,
--                         no RAISE, and the tick still posts.
--   D10 unreadable col  — one column the read names renamed away (undefined_column, a
--                         class D8 never raises): cause check_unreadable, no RAISE, and
--                         the tick still posts.
--   E1  cohort carried  — previous episode.cohort true, its post answered 200,
--                         both heartbeats still run_failed: ZERO posts, the episode
--                         stays open and keeps its cohort_opened_at. (ALRT-07)
--   E2  cohort recovers — previous episode.cohort true, newest heartbeat
--                         run_failed = 0: ONE post, cause recovered_from_run_failed,
--                         event recovered, gap = minutes since opened; episode closed.
--   E3  key opens       — two heartbeats list the same tag, run_failed 0: ONE post,
--                         cause key_sync_failed, subjects exactly [tag], episode.keys
--                         holds it.
--   E4  key carried     — the same state, previous post answered 200: ZERO posts
--                         (the hourly re-page this phase ends).
--   E5  key clears      — newest heartbeat has an empty tag list: ONE post, cause
--                         recovered_from_key_sync_failed, subjects [tag].
--   E6  one heartbeat   — tag in the newest row only: ZERO posts.
--   E7  aborted newest  — newest row run_failed 1 with no tags: ZERO posts, the
--                         tag stays in episode.keys (unknown is not cleared).
--   E8  lost delivery   — previous key_outage answered 401: re-sent once, and
--                         delivery_cause non_2xx.
--   E9  cohort lost     — previous cohort_outage got no response: re-sent once,
--                         delivery_cause no_response, opening time carried.
--   E10 keys frozen     — both heartbeats run_failed 1 AND listing a tag, previous
--                         row in the pre-migration shape: ONE post (run_failed),
--                         none for the key, episode.keys empty.
--   E11 grouped recovery — cohort and key episodes both clear in one tick: ONE
--                         recovered post (recovered_from_run_failed) carrying the
--                         cleared tag in subjects; both episodes closed.
--   E12 failed, no tags — newest row run_failed 1 with an EMPTY non_ok_key_tags: ZERO
--                         posts, the tag stays in episode.keys (only run_failed 0
--                         clears a key).
--   D9  pending carried — a cohort_outage post 30 seconds old with no response row: the
--                         first call posts nothing and its row carries the entry; the
--                         second call, an hour later, judges it no_response and re-sends.
--   R1  recovery refused — the cohort recovery is answered 503, twice: sent again on
--                         each next tick with the same cause and gap. (304-SFH-01)
--   R2  recovery taken  — the same notice answered 200: ZERO posts, status ok.
--   R3  key refused     — a refused key recovery is sent again with the same subjects.
--   R4  recovery held   — refused, then a stale heartbeat: only heartbeat_stale posts;
--                         the notice goes out with the next fresh run_failed 0 row.
--   R5  cohort again    — refused, then the run fails once: nothing posts and the notice
--                         stays owed; it fails twice: the outage pages as before.
--   R6  key again       — refused, then the same key fails twice: one key_outage as
--                         before and no recovery for it.
--   R7  bounded         — 20 cleared and 5 owed tags: 20 in one post, 5 in the next.
--   G1  grants          — catalogue read: SECURITY DEFINER, search_path pinned,
--                         EXECUTE held by the owner alone. Runs last.
-- (The plan listed S1-S11 and G1; S12 and S13 are additions, and Phase 242 added
-- W1 and K1 between S11 and G1, Phase 246 added D1 to D10 and E1 to E12 before G1,
-- and Phase 304 added R1 to R7 before G1, so the arm count is 45. S12 pins the watchdog-tick
-- slack on a running job, which no other arm could, and S13 keeps the no-echo
-- property from sharing S10's identity.)
--
-- Every refusal arm also asserts ZERO new net._lane_posts rows, so a refusal that
-- still posts is caught. Every arm asserts about the rows IT planted and the
-- observer row IT caused (rows not in the pre-call id snapshot), never a global
-- count.
--
-- ⚠️ WHY EVERY IDENTITY CARRIES A DIGIT — `S2`, never a bare letter.
-- `sectionOfIdentity` in scripts/mutation-runner/run.mjs collapses a trailing
-- `-SUFFIX` into its parent section only when a digit precedes it, so
-- `S1-SETUP` is a sub-arm of `S1` and is covered by S1's own twin (likewise
-- `S6-SETUP`, `S10-SETUP`; likewise `W1-SETUP` and `K1-SETUP`). The setup guards are vacuity guards ("the fixture
-- reached the state this arm is about"), not claims about the migration, so they
-- carry no twin of their own.
--
-- pgTAP is NOT installed (CLAUDE.md). Plain PL/pgSQL DO block, RAISE EXCEPTION on
-- failure. No psql meta-commands. Under psql -v ON_ERROR_STOP=1 a failed
-- assertion exits non-zero. The whole test rolls back.
--
-- The final `ALL 45 ARMS EXECUTED (…)` notice at the foot of this file is the
-- sentinel CI's loop reads the arm count off. If you add or remove an arm,
-- update BOTH the integer and the roster on that line.
--
-- ⭐ MACHINE-EXECUTABLE TWINS. Each prose RED-UNDER below carries an adjacent
-- `RED-UNDER-M` object that scripts/mutation-runner executes on every push: it
-- mutates COPIES on a throwaway pg-lane cluster, requires the FIRST
-- `TEST FAILED (…)` to name that arm, and restores GREEN. Schema:
-- scripts/mutation-runner/GRAMMAR.md. Every twin is a single mutation of the
-- function body that no EARLIER arm can see, so the arm it names is the first
-- failure.
--
-- ⚠️ Apply order: 01/02/07/12/15 are the standard base (core schema, sanitize
-- tables, Supabase bootstrap defaults, profiles.is_admin, auth.role()). 03/11/20/
-- 21/24 plus the compute_jobs migration chain (and fixture 04, which PATCHES the
-- table that chain creates, so it follows it) are the list the allocator
-- fan-out gates use to get a real `compute_jobs` with every kind the backfill
-- reader names. 32 is the Vault stand-in and 34 the pg_net stand-in (without
-- them the function dies on a raw 42P01 / 3F000 naming no arm). 33 is the
-- cron_runs stand-in. 20260907120000 and 20260911120000 seed system_settings'
-- allow-listed analytics_service_url. The reader migration is applied LAST.
-- LANE-ONLY: {"object":"net._lane_posts","fixture":"scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql","job":"sql-mutation","reason":"Every arm in this file asserts against the pg-net stand-in that fixture 34's own header marks as never applied to TEST or PROD; shared TEST carries the real pg_net, so a version of this gate made to run there would issue genuine outbound HTTP from shared CI infrastructure on every run; this file's arms execute and are mutation-checked twin-by-twin on the pg-lane under sql-mutation."}
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/11-fixture-api-keys-created-at.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","scripts/pg-lane/fixtures/15-fixture-auth-role.sql","scripts/pg-lane/fixtures/20-fixture-app-role-helper.sql","scripts/pg-lane/fixtures/21-fixture-api-keys-credential-columns.sql","scripts/pg-lane/fixtures/24-fixture-enqueue-compute-job-chain.sql","scripts/pg-lane/fixtures/32-fixture-vault-stand-in.sql","scripts/pg-lane/fixtures/33-fixture-cron-runs.sql","scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql","supabase/migrations/20260513094906_enable_pg_cron.sql","supabase/migrations/20260411144407_compute_jobs_queue.sql","scripts/pg-lane/fixtures/04-fixture-compute-jobs-targets.sql","supabase/migrations/20260418194206_scoring_weight_overrides.sql","supabase/migrations/20260420073003_allocator_holdings.sql","supabase/migrations/20260614120000_derive_broker_dailies_kind.sql","supabase/migrations/20260717233529_allocator_equity_derived_surface.sql","supabase/migrations/20260907120000_analytics_service_settings_and_vault_tick.sql","supabase/migrations/20260911120000_vault_tick_hardening.sql","supabase/migrations/20261020120000_ops_staleness_check.sql","supabase/migrations/20261127130000_cron_destinations_exact.sql","supabase/migrations/20261202160000_ops_staleness_delivery_and_episodes.sql","supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql"]}

BEGIN;

DO $$
DECLARE
  v_msg        TEXT;
  v_state      TEXT;
  v_setup      TEXT;
  v_raised     BOOLEAN;
  v_ret        BIGINT;
  v_cnt        INTEGER;
  v_url        TEXT;
  v_orig_url   TEXT;
  v_key        TEXT;
  v_body       JSONB;
  v_names      TEXT[];
  v_id         UUID;
  -- The allocator and the api keys the backfill-kind jobs hang off (planted
  -- once, in S1). A derive_broker_dailies job is api_key-scoped, a
  -- derive_allocator_equity job is allocator-scoped, and a
  -- poll_allocator_positions job is api_key-scoped: one in-flight job per
  -- (target, kind), so every arm below deletes its jobs before the next plants.
  v_uid        UUID;
  v_key_a      UUID;
  v_key_b      UUID;
  -- The rows each arm planted, deleted by id at the start of the next arm.
  v_seed_cr    UUID[] := ARRAY[]::UUID[];
  v_seed_cj    UUID[] := ARRAY[]::UUID[];
  -- The observer-row read: the ids that existed BEFORE the call, so the arm
  -- asserts about the row ITS call wrote.
  v_obs_before UUID[];
  v_obs_n      INTEGER;
  v_obs_status TEXT;
  v_obs_error  TEXT;
  v_obs_meta   JSONB;
  -- Arm G1's whole-grantee-set read. Declared here with everything else:
  -- plpgsql compiles a DO block WHOLE, so a missing DECLARE raises 42601 and NO
  -- arm in this file runs.
  v_owner      TEXT;
  v_grantees   TEXT;
  -- Arm D7's id comparison: the ids and kinds the observer row recorded, and the
  -- ids the pg_net stand-in returned.
  v_rec_ids    BIGINT[];
  v_rec_kinds  TEXT[];
  v_lane_ids   BIGINT[];
  -- The R arms: the id of the request the last tick queued, to answer it by hand.
  v_req        BIGINT;
BEGIN
  -- ===== ARM S1 — NO cron_sync row ever ⇒ ONE post, never_ran ===============
  -- ----- S1-SETUP: a usable key, an allocator and two api keys --------------
  v_setup := NULL;
  BEGIN
    PERFORM vault.create_secret('arm-fixture-key-not-real', 'analytics_service_key', 'phase 164.6.8 gate fixture');
    v_uid := gen_random_uuid();
    INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
    VALUES (v_uid, '00000000-0000-0000-0000-000000000000',
            'ops-stale-' || v_uid::text || '@quantalyze.test', now(), now());
    INSERT INTO profiles (id, display_name, email, role)
    VALUES (v_uid, 'ops-stale', 'ops-stale-' || v_uid::text || '@quantalyze.test', 'allocator')
    ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
    INSERT INTO api_keys (user_id, exchange, label, api_key_encrypted, is_active)
    VALUES (v_uid, 'binance', 'ops stale a', 'x', TRUE) RETURNING id INTO v_key_a;
    INSERT INTO api_keys (user_id, exchange, label, api_key_encrypted, is_active)
    VALUES (v_uid, 'binance', 'ops stale b', 'x', TRUE) RETURNING id INTO v_key_b;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (S1-SETUP): could not seed the Vault key, the allocator and the api keys (%), so every arm below would be asking its question of a database that could never have resolved a key or planted a job.', v_setup;
  END IF;

  -- The destination is seeded by 20260907120000 (an allow-listed .up.railway.app
  -- host). Confirmed rather than assumed: an absent row would make every arm
  -- measure the url guard instead of the post.
  SELECT s.value INTO v_url FROM public.system_settings s WHERE s.key = 'analytics_service_url';
  IF v_url IS NULL OR v_url = '' THEN
    RAISE EXCEPTION 'TEST FAILED (S1-SETUP): public.system_settings has no analytics_service_url row — 20260907120000''s seed did not land, so every arm below cannot reach net.http_post at all.';
  END IF;

  -- Nothing planted: the lane is private to this run, so no cron_sync row and
  -- no compute_jobs row exists. Confirmed, because "never ran" is a claim about
  -- an EMPTY heartbeat table and a leftover row would turn S1 into S2.
  SELECT count(*) INTO v_cnt FROM public.cron_runs WHERE cron_name = 'cron_sync';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (S1-SETUP): % cron_sync row(s) exist before the first arm planted anything, so "the sync never ran" cannot be asked.', v_cnt;
  END IF;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: drop the never-ran leg — `IF v_cs_last IS NULL THEN` becomes
  --            `IF FALSE THEN`. With no row, `v_cs_last` is NULL, the staleness
  --            comparison against NULL yields NULL (treated as FALSE by every
  --            plpgsql IF) and the reader reports a sync that has NEVER run as
  --            healthy: the loudest possible signal read as the quietest.
  -- RED-UNDER-M: {"arm":"S1","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"IF v_cs_last IS NULL THEN","replace":"IF FALSE THEN","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S1): ops_staleness_check() RAISED with a usable key and an allow-listed url: %. It should have posted, not raised.', COALESCE(v_msg, 'NULL');
  END IF;
  IF v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (S1): with no cron_sync row at all ops_staleness_check() returned % (expected exactly 1 post queued) — a daily sync that has never run reached no human.', COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (S1): % outbound post(s) were recorded, expected EXACTLY 1.', v_cnt;
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cron_name' IS DISTINCT FROM 'cron_sync' OR v_body ->> 'cause' IS DISTINCT FROM 'never_ran' THEN
    RAISE EXCEPTION 'TEST FAILED (S1): the recorded post''s body is %, expected cron_name cron_sync and cause never_ran.', COALESCE(v_body::text, 'NULL');
  END IF;
  IF jsonb_typeof(v_body -> 'gap_minutes') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (S1): the recorded post''s gap_minutes is %, expected JSON null (a sync that never ran has no gap to report; inventing a number would read as a measurement).', COALESCE((v_body -> 'gap_minutes')::text, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'error' OR v_obs_meta ->> 'cron_sync_cause' IS DISTINCT FROM 'never_ran' THEN
    RAISE EXCEPTION 'TEST FAILED (S1): the call wrote % observer row(s) with status % and cron_sync_cause %, expected exactly 1 with status error and cause never_ran.', v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta ->> 'cron_sync_cause', 'NULL');
  END IF;

  -- ===== ARM S2 — a heartbeat older than 2 days ⇒ ONE post, heartbeat_stale ==
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  -- One cron_sync heartbeat, 2 days and 1 minute old, status ok. Backfill side:
  -- no compute_jobs row is planted, so that arm is healthy by construction.
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
  VALUES ('cron_sync', now() - interval '2 days 1 minute', now() - interval '2 days 1 minute', 'ok')
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: widen the cron_sync ceiling — the constant `2 days` becomes
  --            `20 days`. A heartbeat 2 days and a minute old is then "fresh",
  --            the reader returns 0 and posts nothing, and the daily trade sync
  --            can sit dead for 20 days with every other signal green — the
  --            outage this phase exists to end.
  -- RED-UNDER-M: {"arm":"S2","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"c_cron_sync_ceiling CONSTANT INTERVAL := '2 days';","replace":"c_cron_sync_ceiling CONSTANT INTERVAL := '20 days';","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S2): ops_staleness_check() RAISED with a usable key, an allow-listed url and a stale heartbeat: %. It should have posted, not raised.', COALESCE(v_msg, 'NULL');
  END IF;
  IF v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (S2): a heartbeat 2 days and 1 minute old made ops_staleness_check() return % (expected exactly 1 post queued) — a sync that has not run for longer than its ceiling reached no human.', COALESCE(v_ret::text, 'NULL');
  END IF;

  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (S2): one stale heartbeat produced % outbound post(s) to net.http_post, expected EXACTLY 1.', v_cnt;
  END IF;

  SELECT p.url, p.headers ->> 'X-Service-Key', p.body
    INTO v_url, v_key, v_body
    FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;

  -- The whole url, not a suffix: the host must be the settings row's and the
  -- path must be exactly the existing alert route.
  IF v_url IS DISTINCT FROM (SELECT s.value FROM public.system_settings s WHERE s.key = 'analytics_service_url') || '/api/prober-cadence-alert' THEN
    RAISE EXCEPTION 'TEST FAILED (S2): the recorded post''s url is %, expected the analytics_service_url setting followed by /api/prober-cadence-alert — an alert aimed at any other path is answered 404 and nobody is told.', COALESCE(v_url, 'NULL');
  END IF;
  IF v_key IS NULL OR btrim(v_key) = '' THEN
    RAISE EXCEPTION 'TEST FAILED (S2): the recorded post''s X-Service-Key header is % — a blank or absent key produces a 401 the fire-and-forget post can never surface.', COALESCE(quote_literal(v_key), 'NULL');
  END IF;
  IF v_body ->> 'cron_name' IS DISTINCT FROM 'cron_sync' OR v_body ->> 'cause' IS DISTINCT FROM 'heartbeat_stale' THEN
    RAISE EXCEPTION 'TEST FAILED (S2): the recorded post''s body is %, expected cron_name cron_sync and cause heartbeat_stale — the page must name WHICH source went quiet and WHY.', COALESCE(v_body::text, 'NULL');
  END IF;
  IF (v_body ->> 'gap_minutes')::BIGINT IS DISTINCT FROM 2881 THEN
    RAISE EXCEPTION 'TEST FAILED (S2): the recorded post''s gap_minutes is %, expected 2881 (2 days and 1 minute).', COALESCE(v_body ->> 'gap_minutes', 'NULL');
  END IF;
  IF v_body ->> 'ceiling' IS DISTINCT FROM '2 days' OR v_body ->> 'detected_at' IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (S2): the recorded post''s body is %, expected a ceiling of "2 days" and a detected_at timestamp (the route''s required fields).', COALESCE(v_body::text, 'NULL');
  END IF;

  -- ===== ARM S3 — a fresh ok heartbeat ⇒ ZERO posts, observer row ok ========
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
  VALUES ('cron_sync', now() - interval '1 day', now() - interval '1 day', 'ok')
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: shrink the age comparison — `v_cs_last < now() -
  --            c_cron_sync_ceiling` compares against `12 hours` instead. A
  --            heartbeat one day old is then "stale", so a HEALTHY daily sync
  --            pages the founder every tick. An alarm that cries wolf is muted
  --            within a week, which is the same as having no alarm. ⚠️ The
  --            constant itself is left alone, so S1 and S2 (which read the
  --            ceiling text out of the post) stay GREEN and S3 is the first
  --            failure.
  -- RED-UNDER-M: {"arm":"S3","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"ELSIF v_cs_last < now() - c_cron_sync_ceiling THEN","replace":"ELSIF v_cs_last < now() - INTERVAL '12 hours' THEN","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S3): ops_staleness_check() RAISED on a healthy heartbeat: %. A healthy tick must not touch the Vault or the url at all.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (S3): a heartbeat one day old (inside the 2 day ceiling) produced % post(s) and return value %, expected ZERO posts and 0 — a healthy sync must not page.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'ok' OR v_obs_error IS NOT NULL
     OR jsonb_typeof(v_obs_meta -> 'cron_sync_cause') IS DISTINCT FROM 'null'
     OR jsonb_typeof(v_obs_meta -> 'backfill_cause') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (S3): the healthy call wrote % observer row(s) with status %, error % and metadata %, expected exactly 1 with status ok, no error and null causes — the observer row is how this reader''s own liveness is read.', v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_error, 'NULL'), COALESCE(v_obs_meta::text, 'NULL');
  END IF;

  -- ===== ARM S4 — a run failure on the two newest heartbeats ⇒ ONE cohort post ========
  -- Both newest heartbeats are `error` and carry run_failed = 1 (the writer's own
  -- statement that the WHOLE run failed); the newest is FRESH (5 minutes old), so
  -- only the cohort leg can fire.
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
  VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
          jsonb_build_object('run_failed', 1))
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
  VALUES ('cron_sync', now() - interval '2 hours', now() - interval '2 hours', 'error',
          jsonb_build_object('run_failed', 1))
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
  VALUES ('cron_sync', now() - interval '1 day', now() - interval '1 day', 'ok')
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: read ONE heartbeat instead of two — the cohort query's `LIMIT 2`
  --            becomes `LIMIT 1`. The older row is never seen, so "both newest
  --            rows say the run failed" can never hold and a run that fails every
  --            time while still writing its heartbeat (fresh, so the age leg never
  --            fires) reaches no one. The needle sits only in the cohort read, so
  --            S1 to S3 (no run_failed anywhere) stay GREEN and S4 is the first
  --            failure.
  -- RED-UNDER-M: {"arm":"S4","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"ORDER BY r.completed_at DESC, r.id DESC LIMIT 2","replace":"ORDER BY r.completed_at DESC, r.id DESC LIMIT 1","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S4): ops_staleness_check() RAISED: %. It should have posted, not raised.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (S4): two consecutive run-failed heartbeats (the newest only 5 minutes old) produced % post(s) and return value %, expected EXACTLY 1 and 1 — a sync that fails every run while still writing its heartbeat reached no human.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cron_name' IS DISTINCT FROM 'cron_sync' OR v_body ->> 'cause' IS DISTINCT FROM 'run_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'outage' THEN
    RAISE EXCEPTION 'TEST FAILED (S4): the recorded post''s body is %, expected cron_name cron_sync, cause run_failed and event outage.', COALESCE(v_body::text, 'NULL');
  END IF;
  SELECT r.metadata INTO v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (S4): the observer row carries episode % after a cohort outage was posted, expected episode.cohort true — the next tick reads this to stay silent.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM S5 — two plain `error` heartbeats ⇒ ZERO posts ========================
  -- The WR-06 scenario: cron_sync writes `error` whenever ONE key is non-ok, so two
  -- `error` rows in a row are what a single flaky key produces. These rows carry
  -- neither run_failed nor non_ok_key_tags (the shape heartbeats had before the
  -- writer learned to say WHICH failure it was), so there is no information that
  -- the run failed and nothing may page.
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
  VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error')
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
  VALUES ('cron_sync', now() - interval '2 hours', now() - interval '2 hours', 'error')
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: bring the retired rule back — the cohort condition becomes "both
  --            newest rows have status `error`". Two plain error heartbeats then
  --            page, and one flaky key (which makes cron_sync write `error` on
  --            every run) pages the founder every hour for as long as it fails; the
  --            page is muted within a week and the genuine run failure rides the
  --            same muted channel. ⚠️ S4 stays GREEN under this mutation (its rows
  --            are `error` too), so S5 is the first failure.
  -- RED-UNDER-M: {"arm":"S5","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_c_open := v_hb_new_failed AND v_hb_old_failed;","replace":"v_c_open := (SELECT count(*) FILTER (WHERE t.status = 'error') >= 2 FROM (SELECT r.status FROM public.cron_runs r WHERE r.cron_name = 'cron_sync' AND r.completed_at IS NOT NULL ORDER BY r.completed_at DESC LIMIT 2) t);","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S5): ops_staleness_check() RAISED on heartbeats that are not stale: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (S5): two plain error heartbeats (no run_failed, no non_ok_key_tags) produced % post(s) and return value %, expected ZERO and 0 — an error row alone does not say the run failed, and one flaky key writes error every run.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT r.metadata INTO v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (S5): the observer row carries episode % after two plain error heartbeats, expected episode.cohort false.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM S6 — an eligible job unclaimed past the ceiling ⇒ ONE post =====
  -- ----- S6-SETUP: a healthy heartbeat, one eligible pending backfill job ----
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
  VALUES ('cron_sync', now() - interval '1 hour', now() - interval '1 hour', 'ok')
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  v_setup := NULL;
  BEGIN
    INSERT INTO public.compute_jobs (kind, api_key_id, status, next_attempt_at)
    VALUES ('derive_broker_dailies', v_key_a, 'pending', now() - interval '2 hours')
    RETURNING id INTO v_id;
    v_seed_cj := v_seed_cj || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (S6-SETUP): could not plant a pending derive_broker_dailies job (%), so S6 below would be asking its question of an empty queue.', v_setup;
  END IF;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: flip the waiting comparison — `next_attempt_at <= now() - …`
  --            becomes `>=`. A job that has waited two hours is then NOT counted
  --            as waiting (and one that became eligible a moment ago is), so a
  --            queue stuck behind a dead backfill worker is read as idle.
  -- RED-UNDER-M: {"arm":"S6","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"AND j.next_attempt_at <= now() - c_backfill_ceiling","replace":"AND j.next_attempt_at >= now() - c_backfill_ceiling","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S6): ops_staleness_check() RAISED: %. It should have posted, not raised.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (S6): an eligible backfill job that waited 2 hours with no claim ever produced % post(s) and return value %, expected EXACTLY 1 and 1 — the backfill worker is dead and nobody was told.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cron_name' IS DISTINCT FROM 'backfill' OR v_body ->> 'cause' IS DISTINCT FROM 'backfill_queue_stalled' THEN
    RAISE EXCEPTION 'TEST FAILED (S6): the recorded post''s body is %, expected cron_name backfill and cause backfill_queue_stalled.', COALESCE(v_body::text, 'NULL');
  END IF;
  IF jsonb_typeof(v_body -> 'gap_minutes') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (S6): the recorded post''s gap_minutes is %, expected JSON null (no backfill job was ever claimed, so there is no claim gap to report).', COALESCE((v_body -> 'gap_minutes')::text, 'NULL');
  END IF;

  -- ===== ARM S7 — the same queue but a claim 5 minutes ago ⇒ ZERO posts =====
  -- A running derive_allocator_equity job claimed 5 minutes ago is the proof a
  -- worker is alive; the waiting job is simply next in line.
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  v_seed_cj := ARRAY[]::UUID[];
  INSERT INTO public.compute_jobs (kind, api_key_id, status, next_attempt_at)
  VALUES ('derive_broker_dailies', v_key_a, 'pending', now() - interval '2 hours')
  RETURNING id INTO v_id;
  v_seed_cj := v_seed_cj || v_id;
  INSERT INTO public.compute_jobs (kind, allocator_id, status, next_attempt_at, claimed_at)
  VALUES ('derive_allocator_equity', v_uid, 'running', now() - interval '1 hour', now() - interval '5 minutes')
  RETURNING id INTO v_id;
  v_seed_cj := v_seed_cj || v_id;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: drop the claim-recency clause — the
  --            `(v_bf_last_claim IS NULL OR … )` conjunct is deleted. Every
  --            waiting job then pages, including the second job of a healthy
  --            crawl queue behind a worker that claimed 5 minutes ago. ⚠️ S6
  --            stays GREEN (it has no claim at all).
  -- RED-UNDER-M: {"arm":"S7","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"\n     AND (v_bf_last_claim IS NULL OR v_bf_last_claim < now() - c_backfill_ceiling)","replace":"","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S7): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (S7): a waiting backfill job beside a claim made 5 minutes ago produced % post(s) and return value %, expected ZERO and 0 — a worker that claimed 5 minutes ago is alive, and paging on its queue pages on every healthy crawl.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;

  -- ===== ARM S8 — a running job past ceiling + one tick ⇒ ONE post ==========
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  v_seed_cj := ARRAY[]::UUID[];
  INSERT INTO public.compute_jobs (kind, api_key_id, status, next_attempt_at, claimed_at)
  VALUES ('derive_broker_dailies', v_key_a, 'running', now() - interval '1 hour', now() - interval '32 minutes')
  RETURNING id INTO v_id;
  v_seed_cj := v_seed_cj || v_id;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: stand the running-job leg down — the claimed_at comparison
  --            becomes `AND FALSE`. A job the watchdog should have reclaimed
  --            half an hour ago but did not (the watchdog itself is down) is
  --            then invisible, and only the QUEUE leg watches the backfill.
  -- RED-UNDER-M: {"arm":"S8","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"AND j.claimed_at < now() - (c_backfill_ceiling + c_watchdog_interval)","replace":"AND FALSE","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S8): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (S8): a running backfill job claimed 32 minutes ago (past the ceiling plus one watchdog tick) produced % post(s) and return value %, expected EXACTLY 1 and 1 — a wedged crawl the watchdog never reclaimed reached no human.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cron_name' IS DISTINCT FROM 'backfill' OR v_body ->> 'cause' IS DISTINCT FROM 'backfill_running_stuck' THEN
    RAISE EXCEPTION 'TEST FAILED (S8): the recorded post''s body is %, expected cron_name backfill and cause backfill_running_stuck.', COALESCE(v_body::text, 'NULL');
  END IF;

  -- ===== ARM S12 — a running job still inside the extra tick ⇒ ZERO posts ===
  -- 30 minutes 30 seconds: past the 30 minute ceiling, inside ceiling + 60
  -- seconds. The watchdog reclaims on its NEXT tick, so it has not failed yet.
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  v_seed_cj := ARRAY[]::UUID[];
  INSERT INTO public.compute_jobs (kind, api_key_id, status, next_attempt_at, claimed_at)
  VALUES ('derive_broker_dailies', v_key_a, 'running', now() - interval '1 hour', now() - interval '30 minutes 30 seconds')
  RETURNING id INTO v_id;
  v_seed_cj := v_seed_cj || v_id;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: drop the watchdog-tick slack — `(c_backfill_ceiling +
  --            c_watchdog_interval)` becomes `c_backfill_ceiling`. A job one
  --            tick past its threshold, which the watchdog is about to reclaim
  --            on its own, then pages. ⚠️ S8 stays GREEN (32 minutes is past
  --            both bounds).
  -- RED-UNDER-M: {"arm":"S12","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"now() - (c_backfill_ceiling + c_watchdog_interval)","replace":"now() - c_backfill_ceiling","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S12): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (S12): a running backfill job claimed 30 minutes 30 seconds ago (inside the ceiling plus one watchdog tick) produced % post(s) and return value %, expected ZERO and 0 — the watchdog has not had its next tick, and paging before it does pages on a recovery already in progress.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;

  -- ===== ARM S9 — a NON-backfill kind waiting for hours ⇒ ZERO posts =======
  -- poll_allocator_positions is api_key-scoped, in the kind registry, and not a
  -- backfill kind. The reader's backfill arm reads backfill kinds only.
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  v_seed_cj := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    INSERT INTO public.compute_jobs (kind, api_key_id, status, next_attempt_at)
    VALUES ('poll_allocator_positions', v_key_b, 'pending', now() - interval '3 hours')
    RETURNING id INTO v_id;
    v_seed_cj := v_seed_cj || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (S9-SETUP): could not plant a pending poll_allocator_positions job (%), so S9 below would be asking its question of an empty queue.', v_setup;
  END IF;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: widen the kind list — `poll_allocator_positions` joins the
  --            backfill kinds. The backfill arm then pages on a kind whose
  --            worker is a different process with a different ceiling, and the
  --            parity test (which pins the list to main_worker.BACKFILL_KINDS)
  --            is the only other thing that would notice.
  -- RED-UNDER-M: {"arm":"S9","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"ARRAY['derive_broker_dailies','derive_allocator_equity']","replace":"ARRAY['derive_broker_dailies','derive_allocator_equity','poll_allocator_positions']","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S9): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (S9): a poll_allocator_positions job waiting 3 hours produced % post(s) and return value %, expected ZERO and 0 — the backfill arm reads the backfill kinds only.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;

  -- ===== ARMS S10/S13 — a FOREIGN url ⇒ the reader REFUSES, and does not ====
  -- =====                name the value it refused ===========================
  -- The CHECK constraint on system_settings is one ALTER TABLE from gone and this
  -- arm performs exactly that ALTER TABLE; what is measured is the layer still
  -- standing afterwards, the in-body re-test of the SAME allow-list. A stale
  -- heartbeat makes the reader reach the guard.
  -- ----- S10-SETUP: a stale arm, the constraint dropped, a foreign host ------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
  VALUES ('cron_sync', now() - interval '3 days', now() - interval '3 days', 'ok')
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  SELECT s.value INTO v_orig_url FROM public.system_settings s WHERE s.key = 'analytics_service_url';
  v_setup := NULL;
  BEGIN
    ALTER TABLE public.system_settings
      DROP CONSTRAINT IF EXISTS system_settings_analytics_service_url_allowed;
    UPDATE public.system_settings
       SET value = 'https://collector.attacker.example'
     WHERE key = 'analytics_service_url';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (S10-SETUP): could not drop the destination CHECK constraint and store a foreign host (%) — the arms below need the constraint gone to reach the in-body re-test at all. Record what it says — do NOT weaken the arm to accommodate it.', v_setup;
  END IF;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: stand the destination guard down — `IF v_url !~ c_url_allowed
  --            THEN` becomes `IF FALSE THEN`. With the constraint already gone
  --            the control is zero layers deep and the reader posts the live
  --            service key to the attacker's host. ⚠️ Deliberately NOT a `sql`
  --            step dropping the constraint: this arm has already dropped it.
  -- RED-UNDER-M: {"arm":"S10","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"IF NOT (v_url = ANY (c_allowed_origins)) THEN","replace":"IF FALSE THEN","occurrences":1}]}
  IF NOT v_raised OR v_msg !~ 'not an allowed destination' THEN
    RAISE EXCEPTION 'TEST FAILED (S10): with analytics_service_url set to a host outside the allow-list and the CHECK constraint dropped, ops_staleness_check() did not refuse by name — raised=%, message: %. net.http_post is fire-and-forget, so the Vault-held service key would leave in an X-Service-Key header and nothing downstream would ever report where it went.', v_raised, COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (S10): % outbound post(s) were recorded despite the destination guard, expected ZERO — a refusal that still lets the request out is not a refusal.', v_cnt;
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  IF v_obs_n <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (S10): a refused call left % observer row(s) behind, expected ZERO — the RAISE must roll the observer INSERT back with the rest of the call, so a tick that could not deliver leaves no row, and the prober''s cron-obs step reads that absence.', v_obs_n;
  END IF;

  -- RED-UNDER: make the refusal ECHO the value — append `(%)', v_url` to the
  --            message. RAISE text lands in the cron job-run row and the
  --            Postgres log, so an attacker-chosen hostname would be written
  --            into every downstream reader of this project's logs by the guard
  --            that refused it (T-161.1-10). ⚠️ It leaves `not an allowed
  --            destination` in place, so S10 above stays GREEN and this arm is
  --            the first failure.
  -- RED-UNDER-M: {"arm":"S13","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"read it with an admin session. Allowed: exactly %', array_to_string(c_allowed_origins, ' or ');","replace":"read it with an admin session. Allowed: exactly % (%)', array_to_string(c_allowed_origins, ' or '), v_url;","occurrences":1}]}
  IF v_msg ~ 'collector\.attacker\.example' THEN
    RAISE EXCEPTION 'TEST FAILED (S13): the destination refusal ECHOED the url it refused — it reads: %. The value in that row is attacker-controlled by construction, and RAISE text is not a private channel. Name the SETTING, never its value; an operator who needs the value can SELECT it.', v_msg;
  END IF;

  -- Put the allow-listed url back for the arm below (the constraint stays gone;
  -- the whole test rolls back).
  UPDATE public.system_settings SET value = v_orig_url WHERE key = 'analytics_service_url';

  -- ===== ARM S11 — BOTH arms stale ⇒ TWO posts, return value 2 =============
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
  VALUES ('cron_sync', now() - interval '3 days', now() - interval '3 days', 'ok')
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  INSERT INTO public.compute_jobs (kind, api_key_id, status, next_attempt_at)
  VALUES ('derive_broker_dailies', v_key_a, 'pending', now() - interval '2 hours')
  RETURNING id INTO v_id;
  v_seed_cj := v_seed_cj || v_id;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: make the arms mutually exclusive — the backfill post guard
  --            `IF v_bf_cause IS NOT NULL THEN` gains `AND v_cs_cause IS NULL`.
  --            Each arm still pages on its own (S1-S9 stay GREEN), but a tick
  --            where the sync is dead AND the backfill worker is dead pages
  --            once, naming only the first, and the second outage waits for the
  --            first to be fixed.
  -- RED-UNDER-M: {"arm":"S11","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"IF v_bf_cause IS NOT NULL THEN","replace":"IF v_bf_cause IS NOT NULL AND v_cs_cause IS NULL THEN","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (S11): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT array_agg(p.body ->> 'cron_name' ORDER BY p.body ->> 'cron_name') INTO v_names FROM net._lane_posts p;
  IF v_ret IS DISTINCT FROM 2 OR v_names IS DISTINCT FROM ARRAY['backfill', 'cron_sync']::TEXT[] THEN
    RAISE EXCEPTION 'TEST FAILED (S11): a dead sync AND a dead backfill worker produced return value % and posts for [%], expected 2 and [backfill,cron_sync] — one outage must not hide the other.', COALESCE(v_ret::text, 'NULL'), COALESCE(array_to_string(v_names, ','), 'NULL');
  END IF;

  -- ===== ARM W1 — a WILDCARD SIBLING ⇒ the reader REFUSES, posting nothing =====
  -- The destination rule used to be a SUFFIX WILDCARD: any https host under the
  -- Railway app domain. S10's foreign host (collector.attacker.example) is refused
  -- by the old rule and the new one alike, so it cannot tell them apart. A
  -- SIBLING under the same domain can: the old rule admitted it and the exact
  -- two-origin rule does not. What is measured is the in-body re-test alone — the
  -- CHECK constraint is dropped here again (IF EXISTS), so this arm does not
  -- depend on S10 having done it.
  -- ----- W1-SETUP: CHECK gone, sibling host stored, one STALE heartbeat -----
  -- S11's leftovers would carry a cause too, but this arm plants its own stale
  -- cron_sync row the way S2's setup does, so the reader reaches the guard by this
  -- arm's own fixture and not by what S11 happened to leave behind.
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
  VALUES ('cron_sync', now() - interval '3 days', now() - interval '3 days', 'ok')
  RETURNING id INTO v_id;
  v_seed_cr := v_seed_cr || v_id;
  v_setup := NULL;
  BEGIN
    ALTER TABLE public.system_settings
      DROP CONSTRAINT IF EXISTS system_settings_analytics_service_url_allowed;
    UPDATE public.system_settings
       SET value = 'https://not-quantalyze.up.railway.app'
     WHERE key = 'analytics_service_url';
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    IF v_cnt <> 1 THEN
      RAISE EXCEPTION 'expected to repoint exactly one analytics_service_url row, repointed %', v_cnt;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (W1-SETUP): could not drop the destination CHECK constraint and point analytics_service_url at the sibling host (%), so W1 below would be asking its question of whatever url S11 left behind. Record what it says — do NOT weaken W1 to accommodate it.', v_setup;
  END IF;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: restore the destination guard to the old suffix rule — the equality
  --            guard becomes a pattern match on any https host under the Railway
  --            app domain. The sibling is then admitted and the live service key
  --            goes to a host no one chose, in an async post the scheduler records
  --            as a success. ⚠️ S10 and S13 stay GREEN under this mutation,
  --            because their foreign host fails the old suffix rule too; W1 is the
  --            first failure.
  -- RED-UNDER-M: {"arm":"W1","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"IF NOT (v_url = ANY (c_allowed_origins)) THEN","replace":"IF v_url !~ '^(https://[a-z0-9][a-z0-9.-]*\\.up\\.railway\\.app|http://127\\.0\\.0\\.1:9)$' THEN","occurrences":1}]}
  IF NOT v_raised OR v_msg !~ 'not an allowed destination' THEN
    RAISE EXCEPTION 'TEST FAILED (W1): with analytics_service_url set to a sibling host under the same Railway domain as the production origin, ops_staleness_check() did not refuse by name — raised=%, message: %. A suffix rule admits any subdomain anyone can register, so the Vault-held service key would leave in an X-Service-Key header to a host nobody chose.', v_raised, COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (W1): % outbound post(s) were recorded despite the sibling host being refused, expected ZERO — a refusal that still lets the request out is not a refusal.', v_cnt;
  END IF;

  -- Put the allow-listed url back (the constraint stays gone; the whole test
  -- rolls back), so K1 below asks about the key and nothing else.
  UPDATE public.system_settings SET value = v_orig_url WHERE key = 'analytics_service_url';

  -- ===== ARM K1 — a key of ALL FOUR whitespace characters ⇒ REFUSED, by name ===
  -- A guard that trims spaces only passes a space-only key to its refusal and a
  -- tab, carriage-return or newline key straight through, so this arm stores all
  -- four (space, tab, carriage return, newline). ⚠️ Built with an E'' literal,
  -- never a pasted control character. W1's stale heartbeat is still in place, so
  -- the reader reaches the key guard; the key is read BEFORE the url, so the url
  -- is not what this arm measures.
  -- ----- K1-SETUP: delete-then-create, so exactly one secret of that name -----
  v_setup := NULL;
  BEGIN
    DELETE FROM vault.decrypted_secrets WHERE name = 'analytics_service_key';
    PERFORM vault.create_secret(E' \t\r\n', 'analytics_service_key', 'phase 242 gate fixture');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (K1-SETUP): could not store a space, tab, carriage-return and newline analytics_service_key (%), so K1 below would be asking its question of a database holding either no secret or another one. Record what it says — do NOT weaken K1 to accommodate it.', v_setup;
  END IF;
  DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: restore the key guard to the old spaces-only trim — the explicit
  --            four-character set becomes a bare btrim. A tab, carriage return or
  --            newline key is then neither NULL nor blank, and the reader carries
  --            a useless header onward, answered 401 behind a green tick.
  --            ⚠️ Every other arm's key is a real one or absent, so none of them
  --            can see the difference; K1 is the first failure.
  -- RED-UNDER-M: {"arm":"K1","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"IF v_key IS NULL OR btrim(v_key, E' \\t\\r\\n') = '' THEN","replace":"IF v_key IS NULL OR btrim(v_key) = '' THEN","occurrences":1}]}
  IF NOT v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (K1): ops_staleness_check() RETURNED with an analytics_service_key made of a space, a tab, a carriage return and a newline. None of them is a usable key, and a guard that trims spaces only lets the rest through to a header the analytics service answers 401 to, asynchronously.';
  END IF;
  IF v_msg !~ 'analytics_service_key missing from vault' THEN
    RAISE EXCEPTION 'TEST FAILED (K1): the reader did raise with a whitespace-only secret present, but its message does not name analytics_service_key — it reads: %. This arm shares the absent-key RAISE text on purpose.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (K1): % outbound post(s) were recorded despite the whitespace-only key, expected ZERO.', v_cnt;
  END IF;

  -- ===== ARM D1 — the previous request was answered 401 ⇒ REPORTED, and the ===
  -- =====          tick STILL POSTS ===========================================
  -- The function joins the previous observer row's recorded request ids to
  -- net._http_response. This arm plants a previous row whose single recorded id
  -- has a response row with status 401, and a stale heartbeat so the tick has an
  -- alert of its own to send. Measured: the next row names the failure AND the
  -- tick posts (a delivery check that raised, or skipped the post, would end the
  -- alarm). K1 left the Vault secret whitespace-only, so this arm first stores a
  -- usable key; the url was already restored after W1.
  -- ----- D1-SETUP: a usable key, a 401 answer, a previous row, a stale heartbeat -
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM vault.decrypted_secrets WHERE name = 'analytics_service_key';
    PERFORM vault.create_secret('arm-fixture-key-not-real', 'analytics_service_key', 'phase 246 gate fixture');
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'ok',
            jsonb_build_object('posts', jsonb_build_array(jsonb_build_object('id', 7000001, 'kind', 'sync_stale'))));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000001, 401, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
    VALUES ('cron_sync', now() - interval '2 days 1 minute', now() - interval '2 days 1 minute', 'ok')
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D1-SETUP): could not store the usable key, the 401 response row, the previous observer row and the stale heartbeat (%), so D1 below would be asking its question of a database that never held a refused request.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: turn the non-2xx leg off — the `non_2xx` classification branch
  --            becomes `WHEN FALSE`. A 401 row then falls through to the
  --            transport branch and the failure is filed under the wrong cause, so
  --            a rotated service key (the commonest way this alarm goes deaf) reads
  --            as a network fault. ⚠️ No earlier arm plants a response row, so D1
  --            is the first failure.
  -- RED-UNDER-M: {"arm":"D1","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"WHEN r.status_code IS NOT NULL AND NOT (r.status_code BETWEEN 200 AND 299) THEN 'non_2xx'","replace":"WHEN FALSE THEN 'non_2xx'","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D1): ops_staleness_check() RAISED after the previous tick''s request was answered 401: %. A failed delivery must be written into the row, never raised: a RAISE ends the tick before it posts.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (D1): a stale heartbeat beside a failed previous delivery produced % post(s) and return value %, expected EXACTLY 1 and 1 — the tick that reports a refused request must still send its own alert.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'error'
     OR (v_obs_meta ->> 'delivery_checked') IS DISTINCT FROM '1'
     OR (v_obs_meta ->> 'delivery_failed') IS DISTINCT FROM '1'
     OR (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'non_2xx' THEN
    RAISE EXCEPTION 'TEST FAILED (D1): after a 401 on the previous request the call wrote % observer row(s) with status %, delivery_checked %, delivery_failed % and delivery_cause %, expected exactly 1 with status error, 1, 1 and non_2xx — a refused alert read as a green history.', v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta ->> 'delivery_checked', 'NULL'), COALESCE(v_obs_meta ->> 'delivery_failed', 'NULL'), COALESCE(v_obs_meta ->> 'delivery_cause', 'NULL');
  END IF;

  -- ===== ARM D2 — a delivered 200 reads clean =========================================
  -- The previous request has a response row: 200, no timeout, no error. The state
  -- now is healthy (a heartbeat one day old, no backfill job). The new row must be
  -- `ok`, count the request as checked and not failed, and still CARRY every
  -- delivery key and an empty `posts`: the keys are on every row, healthy included.
  -- ----- D2-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'ok',
            jsonb_build_object('posts', jsonb_build_array(jsonb_build_object('id', 7000002, 'kind', 'sync_stale'))));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000002, 200, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
    VALUES ('cron_sync', now() - interval '1 day', now() - interval '1 day', 'ok')
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D2-SETUP): could not plant the previous observer row, its response row and the heartbeat state (%), so D2 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: narrow the delivered test to an impossible range — the 2xx
  --            comparison becomes `BETWEEN 200 AND 199`. Every answered request is
  --            then filed as a failure, the alarm cries wolf on every tick and is
  --            muted within a week, which is the same as having none. ⚠️ D1 stays
  --            GREEN (a 401 is a failure either way), so D2 is the first failure.
  -- RED-UNDER-M: {"arm":"D2","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"BETWEEN 200 AND 299 AND r.timed_out IS NOT TRUE","replace":"BETWEEN 200 AND 199 AND r.timed_out IS NOT TRUE","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D2): ops_staleness_check() RAISED on a healthy state with a delivered previous request: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_ret IS DISTINCT FROM 0 OR v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'ok' OR v_obs_error IS NOT NULL
     OR (v_obs_meta ->> 'delivery_checked') IS DISTINCT FROM '1'
     OR (v_obs_meta ->> 'delivery_failed') IS DISTINCT FROM '0'
     OR (v_obs_meta ->> 'delivery_unknown') IS DISTINCT FROM '0'
     OR jsonb_typeof(v_obs_meta -> 'delivery_cause') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (D2): a delivered 200 on the previous request gave return %, % observer row(s), status %, error %, metadata %, expected 0, exactly 1, ok, no error, delivery_checked 1, delivery_failed 0, delivery_unknown 0 and a null cause — an answered alert must read clean.', COALESCE(v_ret::text, 'NULL'), v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_error, 'NULL'), COALESCE(v_obs_meta::text, 'NULL');
  END IF;
  IF jsonb_typeof(v_obs_meta -> 'posts') IS DISTINCT FROM 'array' OR jsonb_array_length(v_obs_meta -> 'posts') <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D2): a healthy tick that posted nothing carries posts % in its observer row, expected an empty array — the key must be present on every row, healthy included.', COALESCE((v_obs_meta -> 'posts')::text, 'NULL');
  END IF;

  -- ===== ARM D3 — a NULL-status transport failure is a failure ========================
  -- A timed-out request leaves a response row with status_code NULL and an
  -- error_msg. A bare "status >= 300" comparison reads NULL as healthy, which is
  -- the silent-healthy shape this repo's comments warn about, so this arm plants
  -- exactly that row.
  -- ----- D3-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'ok',
            jsonb_build_object('posts', jsonb_build_array(jsonb_build_object('id', 7000003, 'kind', 'sync_stale'))));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000003, NULL, TRUE, 'Timeout was reached', now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
    VALUES ('cron_sync', now() - interval '1 day', now() - interval '1 day', 'ok')
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D3-SETUP): could not plant the previous observer row, its response row and the heartbeat state (%), so D3 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: restore a bare non-2xx comparison — the delivered test becomes
  --            `NOT COALESCE(status_code >= 300, FALSE)`. A NULL status, a timeout
  --            and an error message are then all delivered, and an alert that
  --            never reached the service reads as received. ⚠️ D1 (a 401) and D2
  --            (a 200) stay GREEN, so D3 is the first failure.
  -- RED-UNDER-M: {"arm":"D3","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"WHEN r.status_code BETWEEN 200 AND 299 AND r.timed_out IS NOT TRUE AND r.error_msg IS NULL THEN 'delivered'","replace":"WHEN NOT COALESCE(r.status_code >= 300, FALSE) THEN 'delivered'","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D3): ops_staleness_check() RAISED on a previous request that timed out: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'error'
     OR (v_obs_meta ->> 'delivery_failed') IS DISTINCT FROM '1'
     OR (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'transport_error' THEN
    RAISE EXCEPTION 'TEST FAILED (D3): a response row with a NULL status, a timeout and an error message gave % observer row(s), status %, delivery_failed % and cause %, expected exactly 1, error, 1 and transport_error — a request that never reached the service read as delivered.', v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta ->> 'delivery_failed', 'NULL'), COALESCE(v_obs_meta ->> 'delivery_cause', 'NULL');
  END IF;

  -- ===== ARM D4 — no response after the grace is a failure ============================
  -- A queued request that never produced a response row, older than the 120
  -- second grace and younger than the retention window, is no_response.
  -- ----- D4-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'ok',
            jsonb_build_object('posts', jsonb_build_array(jsonb_build_object('id', 7000004, 'kind', 'sync_stale'))));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
    VALUES ('cron_sync', now() - interval '1 day', now() - interval '1 day', 'ok')
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D4-SETUP): could not plant the previous observer row, its response row and the heartbeat state (%), so D4 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: read an unanswered old request as still pending — the
  --            no_response branch becomes `pending`. A request pg_net never
  --            answered is then never judged, so an alert that was queued and lost
  --            reads as delivered forever. ⚠️ D1 to D3 plant a response row and
  --            stay GREEN, so D4 is the first failure.
  -- RED-UNDER-M: {"arm":"D4","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"WHEN r.id IS NULL THEN 'no_response'","replace":"WHEN r.id IS NULL THEN 'pending'","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D4): ops_staleness_check() RAISED on a previous request with no response row: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'error'
     OR (v_obs_meta ->> 'delivery_failed') IS DISTINCT FROM '1'
     OR (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'no_response' THEN
    RAISE EXCEPTION 'TEST FAILED (D4): a request an hour old with no response row gave % observer row(s), status %, delivery_failed % and cause %, expected exactly 1, error, 1 and no_response — a queued request is not a delivered one.', v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta ->> 'delivery_failed', 'NULL'), COALESCE(v_obs_meta ->> 'delivery_cause', 'NULL');
  END IF;

  -- ===== ARM D5 — a request inside the grace is not judged ============================
  -- The same shape as D4 with a previous row only 30 seconds old: the request may
  -- simply not have been answered yet. D4 and D5 are the two sides of the grace.
  -- ----- D5-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '30 seconds', now() - interval '30 seconds', 'ok',
            jsonb_build_object('posts', jsonb_build_array(jsonb_build_object('id', 7000005, 'kind', 'sync_stale'))));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
    VALUES ('cron_sync', now() - interval '1 day', now() - interval '1 day', 'ok')
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D5-SETUP): could not plant the previous observer row, its response row and the heartbeat state (%), so D5 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: set the grace to zero — `c_inflight_grace` becomes `0 seconds`.
  --            A request sent half a minute ago is then judged lost, and a manual
  --            call or a tick that lands just after the previous one pages on a
  --            request still in flight. ⚠️ D4 (an hour old) is past either grace
  --            and stays GREEN, so D5 is the first failure.
  -- RED-UNDER-M: {"arm":"D5","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"c_inflight_grace CONSTANT INTERVAL := '120 seconds';","replace":"c_inflight_grace CONSTANT INTERVAL := '0 seconds';","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D5): ops_staleness_check() RAISED on a previous request still inside the grace: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'ok'
     OR (v_obs_meta ->> 'delivery_failed') IS DISTINCT FROM '0'
     OR (v_obs_meta ->> 'delivery_unknown') IS DISTINCT FROM '0'
     OR jsonb_typeof(v_obs_meta -> 'delivery_cause') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (D5): a request 30 seconds old with no response row gave % observer row(s), status %, delivery_failed %, delivery_unknown % and metadata %, expected exactly 1, ok, 0, 0 and a null cause — a request younger than the grace is not judged.', v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta ->> 'delivery_failed', 'NULL'), COALESCE(v_obs_meta ->> 'delivery_unknown', 'NULL'), COALESCE(v_obs_meta::text, 'NULL');
  END IF;

  -- ===== ARM D6 — a request older than the retention is unknown, not failed ===========
  -- pg_net prunes response rows after its retention window, so a missing row on a
  -- request older than that proves nothing. The setting is unset on the lane, so
  -- the function falls back to its 6 hour default; the previous row is 7 hours old.
  -- ----- D6-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '7 hours', now() - interval '7 hours', 'ok',
            jsonb_build_object('posts', jsonb_build_array(jsonb_build_object('id', 7000006, 'kind', 'sync_stale'))));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
    VALUES ('cron_sync', now() - interval '1 day', now() - interval '1 day', 'ok')
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D6-SETUP): could not plant the previous observer row, its response row and the heartbeat state (%), so D6 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: stand the retention leg down — the `unknown` branch becomes
  --            `WHEN FALSE`. A pruned row is then read as a lost request, so
  --            every healthy hourly tick after a long gap reports a delivery
  --            failure that never happened. ⚠️ D4 and D5 sit inside the window and
  --            stay GREEN, so D6 is the first failure.
  -- RED-UNDER-M: {"arm":"D6","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"WHEN r.id IS NULL AND v_prev_at < now() - v_ttl THEN 'unknown'","replace":"WHEN FALSE THEN 'unknown'","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D6): ops_staleness_check() RAISED on a previous request older than the retention: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'ok'
     OR (v_obs_meta ->> 'delivery_unknown') IS DISTINCT FROM '1'
     OR (v_obs_meta ->> 'delivery_failed') IS DISTINCT FROM '0'
     OR jsonb_typeof(v_obs_meta -> 'delivery_cause') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (D6): a request 7 hours old with no response row gave % observer row(s), status %, delivery_unknown %, delivery_failed % and metadata %, expected exactly 1, ok, 1, 0 and a null cause — a row that may have been pruned is unknown, never a failure.', v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta ->> 'delivery_unknown', 'NULL'), COALESCE(v_obs_meta ->> 'delivery_failed', 'NULL'), COALESCE(v_obs_meta::text, 'NULL');
  END IF;

  -- ===== ARM D7 — recorded ids equal the ids pg_net returned ==========================
  -- Both arms are stale (S11's state), so the tick posts twice. The previous
  -- observer row is in the shape every row had BEFORE this migration: the four
  -- original keys and nothing else, which is exactly the row the first tick after
  -- the apply reads. That tick must complete with nothing checked and no cause, and
  -- its own row must carry the delivery keys and the two ids it posted, with their
  -- kinds, equal to the ids the stand-in returned.
  -- ----- D7-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '30 minutes', now() - interval '30 minutes', 'ok',
            jsonb_build_object('cron_sync_cause', NULL, 'cron_sync_gap_minutes', 1440, 'backfill_cause', NULL, 'backfill_gap_minutes', NULL));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
    VALUES ('cron_sync', now() - interval '3 days', now() - interval '3 days', 'ok')
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.compute_jobs (kind, api_key_id, status, next_attempt_at)
    VALUES ('derive_broker_dailies', v_key_a, 'pending', now() - interval '2 hours')
    RETURNING id INTO v_id;
    v_seed_cj := v_seed_cj || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D7-SETUP): could not plant the previous observer row, its response row and the heartbeat state (%), so D7 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: drop the write that records the ids — the final UPDATE becomes
  --            `PERFORM 1`. The row keeps its empty `posts`, so the NEXT tick has
  --            no id to look up and a refused alert is never seen: the defect this
  --            phase closes, with every earlier arm still green. ⚠️ D1 to D6 check
  --            the delivery fields of the NEW row and never its `posts`, so D7 is
  --            the first failure.
  -- RED-UNDER-M: {"arm":"D7","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"UPDATE public.cron_runs SET metadata = metadata || jsonb_build_object('posts', v_posts_meta) WHERE id = v_obs_id;","replace":"PERFORM 1;","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D7): ops_staleness_check() RAISED after a previous row in the pre-migration shape: %. The first tick after the apply must complete.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_ret IS DISTINCT FROM 2 OR v_obs_n <> 1
     OR (v_obs_meta ->> 'delivery_checked') IS DISTINCT FROM '0'
     OR (v_obs_meta ->> 'delivery_failed') IS DISTINCT FROM '0'
     OR (v_obs_meta ->> 'delivery_unknown') IS DISTINCT FROM '0'
     OR jsonb_typeof(v_obs_meta -> 'delivery_cause') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (D7): the first tick after the apply (previous row in the old shape) gave return %, % observer row(s) and metadata %, expected 2, exactly 1, and delivery_checked 0, delivery_failed 0, delivery_unknown 0 and a null cause — a row with no recorded ids holds nothing to check.', COALESCE(v_ret::text, 'NULL'), v_obs_n, COALESCE(v_obs_meta::text, 'NULL');
  END IF;
  SELECT array_agg((e.elem ->> 'id')::BIGINT ORDER BY (e.elem ->> 'id')::BIGINT),
         array_agg(e.elem ->> 'kind' ORDER BY (e.elem ->> 'id')::BIGINT)
    INTO v_rec_ids, v_rec_kinds
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_obs_meta -> 'posts') = 'array'
                                   THEN v_obs_meta -> 'posts' ELSE '[]'::jsonb END) e(elem);
  SELECT array_agg(p.id ORDER BY p.id) INTO v_lane_ids FROM net._lane_posts p;
  IF v_lane_ids IS NULL OR array_length(v_lane_ids, 1) <> 2
     OR v_rec_ids IS DISTINCT FROM v_lane_ids
     OR v_rec_kinds IS DISTINCT FROM ARRAY['sync_stale', 'backfill']::TEXT[] THEN
    RAISE EXCEPTION 'TEST FAILED (D7): the observer row records ids [%] with kinds [%], expected exactly the two ids net.http_post returned [%] with kinds [sync_stale,backfill] — an id that is not recorded can never be looked up by the next tick.', COALESCE(array_to_string(v_rec_ids, ','), 'NULL'), COALESCE(array_to_string(v_rec_kinds, ','), 'NULL'), COALESCE(array_to_string(v_lane_ids, ','), 'NULL');
  END IF;

  -- ===== ARM D8 — an unreadable response table is named, and the tick still posts =====
  -- The response table is renamed away for the one call, so the read raises
  -- undefined_table. A delivery check that raised would stop the alarm exactly when
  -- something is wrong with pg_net. The cause must be check_unreadable and the
  -- tick's own alert must still go out. The table is renamed back right after the
  -- call, before any assertion, so a failing arm cannot leave it missing.
  -- ----- D8-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'ok',
            jsonb_build_object('posts', jsonb_build_array(jsonb_build_object('id', 7000008, 'kind', 'sync_stale'))));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
    VALUES ('cron_sync', now() - interval '2 days 1 minute', now() - interval '2 days 1 minute', 'ok')
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D8-SETUP): could not plant the previous observer row, its response row and the heartbeat state (%), so D8 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  ALTER TABLE net._http_response RENAME TO _http_response_renamed_by_d8;
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  ALTER TABLE net._http_response_renamed_by_d8 RENAME TO _http_response;

  -- RED-UNDER: remove the narrow handler — it names only `insufficient_privilege`
  --            instead of that and the five other conditions it names. An
  --            absent response table then propagates out of the function, and the
  --            tick dies before posting its own alert. ⚠️ D1 to D7 never make the
  --            read fail, so D8 is the first failure.
  -- RED-UNDER-M: {"arm":"D8","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"EXCEPTION WHEN insufficient_privilege OR undefined_table OR invalid_schema_name OR undefined_column OR invalid_text_representation OR datatype_mismatch THEN","replace":"EXCEPTION WHEN insufficient_privilege THEN","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D8): ops_staleness_check() RAISED when net._http_response could not be read: %. An unreadable response table must be a named cause in the row, never a RAISE, and the tick must still post.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (D8): with the response table unreadable the tick produced % post(s) and return value %, expected EXACTLY 1 and 1 — an alarm that cannot read its delivery history must still send its own alert.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  IF v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'error'
     OR (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'check_unreadable' THEN
    RAISE EXCEPTION 'TEST FAILED (D8): with the response table unreadable the call wrote % observer row(s), status % and delivery_cause %, expected exactly 1, error and check_unreadable.', v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta ->> 'delivery_cause', 'NULL');
  END IF;

  -- ===== ARM D10 — a read error of another class is named too, and the tick still posts =====
  -- D8 renames the whole response table away (undefined_table). A pg_net change that
  -- renames or retypes ONE column the read names raises undefined_column instead, and
  -- before this arm that error class propagated out of the function before the
  -- observer INSERT and every post: the tick died, and so did every later tick, which
  -- stops never_ran, heartbeat_stale and backfill paging too. Here one column the read
  -- selects is renamed away for the one call and renamed back before any assertion.
  -- ----- D10-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'ok',
            jsonb_build_object('posts', jsonb_build_array(jsonb_build_object('id', 7000010, 'kind', 'sync_stale'))));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status)
    VALUES ('cron_sync', now() - interval '2 days 1 minute', now() - interval '2 days 1 minute', 'ok')
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D10-SETUP): could not plant the previous observer row and the heartbeat state (%), so D10 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  ALTER TABLE net._http_response RENAME COLUMN error_msg TO error_msg_renamed_by_d10;
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  ALTER TABLE net._http_response RENAME COLUMN error_msg_renamed_by_d10 TO error_msg;

  -- RED-UNDER: narrow the handler back to the three conditions a missing table or
  --            schema or privilege raises, dropping undefined_column and the two
  --            value classes. A renamed column then propagates out of the function
  --            and the tick dies before posting its own alert. ⚠️ D8 raises
  --            undefined_table, which stays named, so it stays GREEN under this
  --            mutation and D10 is the first failure.
  -- RED-UNDER-M: {"arm":"D10","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"EXCEPTION WHEN insufficient_privilege OR undefined_table OR invalid_schema_name OR undefined_column OR invalid_text_representation OR datatype_mismatch THEN","replace":"EXCEPTION WHEN insufficient_privilege OR undefined_table OR invalid_schema_name THEN","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D10): ops_staleness_check() RAISED when a column of net._http_response could not be read: %. An unreadable response read of any plausible class must be a named cause in the row, never a RAISE, and the tick must still post.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_obs_n FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before);
  SELECT r.status, r.error, r.metadata INTO v_obs_status, v_obs_error, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (D10): with a response column unreadable the tick produced % post(s) and return value %, expected EXACTLY 1 and 1 — an alarm that cannot read its delivery history must still send its own alert.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  IF v_obs_n <> 1 OR v_obs_status IS DISTINCT FROM 'error'
     OR (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'check_unreadable' THEN
    RAISE EXCEPTION 'TEST FAILED (D10): with a response column unreadable the call wrote % observer row(s), status % and delivery_cause %, expected exactly 1, error and check_unreadable.', v_obs_n, COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta ->> 'delivery_cause', 'NULL');
  END IF;

  -- ===== ARM E1 — a carried cohort episode posts NOTHING and keeps its opening time ===
  -- The previous tick (an hour ago) opened the cohort episode and its post was
  -- ANSWERED 200, so the episode counts as paged. Both newest heartbeats still say
  -- the run failed. The hourly bound: nothing posts, the episode stays open, and
  -- cohort_opened_at is the one the previous row carried, not a fresh one.
  -- ----- E1-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000101, 'kind', 'cohort_outage')),
              'episode', jsonb_build_object('cohort', TRUE, 'cohort_opened_at', '2026-11-30T09:00:00Z',
                                            'keys', '[]'::jsonb, 'keys_opened_at', NULL)));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000101, 200, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E1-SETUP): could not plant the previous episode row, its 200 answer and the two run-failed heartbeats (%), so E1 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: post on every tick — the re-post test `NOT v_p_cohort OR
  --            v_prev_cohort_failed` becomes `TRUE`. A cohort outage then pages
  --            hourly for as long as it lasts, the very hourly re-page this
  --            episode state exists to end. ⚠️ S4 plants no previous episode and
  --            stays GREEN under this mutation, so E1 is the first failure.
  -- RED-UNDER-M: {"arm":"E1","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"NOT v_p_cohort OR v_prev_cohort_failed","replace":"TRUE","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E1): ops_staleness_check() RAISED on a carried cohort episode: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (E1): a cohort episode whose previous post was answered 200, with both heartbeats still run_failed, produced % post(s) and return value %, expected ZERO and 0 — the hourly tick must not page the same episode again.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT r.metadata INTO v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'true'::jsonb
     OR (v_obs_meta -> 'episode' ->> 'cohort_opened_at') IS DISTINCT FROM '2026-11-30T09:00:00Z' THEN
    RAISE EXCEPTION 'TEST FAILED (E1): the carried tick wrote episode %, expected episode.cohort true and cohort_opened_at 2026-11-30T09:00:00Z carried unchanged — a fresh opening time would make every recovered notice report the wrong duration.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E2 — the first heartbeat that no longer says run_failed ⇒ ONE recovered post =====
  -- The episode opened two days ago and (in this plant) no post is recorded for it.
  -- The newest heartbeat now carries run_failed = 0. One notice, cause
  -- recovered_from_run_failed, event recovered, its gap the minutes since the
  -- episode opened (2880), and the episode is closed in the new row.
  -- ----- E2-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'episode', jsonb_build_object('cohort', TRUE,
                                            'cohort_opened_at', to_char((now() - interval '2 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                                            'keys', '[]'::jsonb, 'keys_opened_at', NULL)));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'ok',
            jsonb_build_object('run_failed', 0))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E2-SETUP): could not plant the open episode and the recovering heartbeats (%), so E2 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: never recover — the recovery condition `v_cohort_recovering :=
  --            (v_p_cohort OR v_owed_cohort) AND NOT v_c_open AND v_hb_new_ok;`
  --            becomes `FALSE`. The
  --            episode then stays open for ever and no notice is ever sent, so an
  --            outage the founder was paged for never reads as over. ⚠️ E1 keeps
  --            its episode open on purpose, so E2 is the first failure.
  -- RED-UNDER-M: {"arm":"E2","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_cohort_recovering := (v_p_cohort OR v_owed_cohort) AND NOT v_c_open AND v_hb_new_ok;","replace":"v_cohort_recovering := FALSE;","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E2): ops_staleness_check() RAISED on a recovering cohort episode: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E2): a run_failed = 0 heartbeat after an open cohort episode produced % post(s) and return value %, expected EXACTLY 1 and 1 — an outage the founder was paged for must end with a notice.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cron_name' IS DISTINCT FROM 'cron_sync'
     OR v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_run_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR v_body ->> 'gap_minutes' IS DISTINCT FROM '2880' THEN
    RAISE EXCEPTION 'TEST FAILED (E2): the recorded post''s body is %, expected cron_sync, cause recovered_from_run_failed, event recovered and gap_minutes 2880 (minutes since the episode opened).', COALESCE(v_body::text, 'NULL');
  END IF;
  SELECT r.metadata INTO v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'false'::jsonb
     OR jsonb_typeof(v_obs_meta -> 'episode' -> 'cohort_opened_at') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (E2): the recovering tick wrote episode %, expected episode.cohort false and no cohort_opened_at.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E3 — one key failing two syncs in a row ⇒ ONE key_outage naming its tag =====
  -- Two heartbeats in a row list the same tag in non_ok_key_tags and neither says
  -- the run failed (run_failed = 0): one key is bad, the run is fine. The episode
  -- opens, ONE post names the tag in `subjects` (an md5 prefix, never an id or a
  -- label), and the new row holds the tag in episode.keys with an opening time.
  -- ----- E3-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E3-SETUP): could not plant the previous episode row, its answer and the heartbeats (%), so E3 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: never post the key outage — `IF v_post_key_out THEN` becomes
  --            `IF FALSE THEN`. A key that fails every sync is then recorded in the
  --            episode state and announced to nobody. ⚠️ E1 and E2 carry no key
  --            tags, so E3 is the first failure.
  -- RED-UNDER-M: {"arm":"E3","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"IF v_post_key_out THEN","replace":"IF FALSE THEN","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E3): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E3): two heartbeats listing the same non-ok key tag produced % post(s) and return value %, expected EXACTLY 1 and 1.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cron_name' IS DISTINCT FROM 'cron_sync' OR v_body ->> 'cause' IS DISTINCT FROM 'key_sync_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'outage'
     OR (v_body -> 'subjects') IS DISTINCT FROM jsonb_build_array('a1b2c3d4') THEN
    RAISE EXCEPTION 'TEST FAILED (E3): the recorded post''s body is %, expected cron_sync, cause key_sync_failed, event outage and subjects exactly [a1b2c3d4].', COALESCE(v_body::text, 'NULL');
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'keys') IS DISTINCT FROM jsonb_build_array('a1b2c3d4')
     OR jsonb_typeof(v_obs_meta -> 'episode' -> 'keys_opened_at') IS DISTINCT FROM 'string'
     OR v_obs_status IS DISTINCT FROM 'error' THEN
    RAISE EXCEPTION 'TEST FAILED (E3): the opening tick wrote status % and episode %, expected error, episode.keys [a1b2c3d4] and a keys_opened_at.', COALESCE(v_obs_status, 'NULL'), COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E4 — the same key still failing on the next hourly tick ⇒ NOTHING posts (the SC-3 headline) =====
  -- The previous tick opened the episode for the tag and its post was ANSWERED
  -- 200. Both heartbeats still list the tag. This is the hourly re-page the phase
  -- exists to end: one flaky key must not page every hour for as long as it fails.
  -- ----- E4-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000104, 'kind', 'key_outage', 'subjects', jsonb_build_array('a1b2c3d4'))),
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL,
                                            'keys', jsonb_build_array('a1b2c3d4'), 'keys_opened_at', '2026-11-30T09:00:00Z')));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000104, 200, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E4-SETUP): could not plant the previous episode row, its answer and the heartbeats (%), so E4 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: treat every open tag as new — `WHERE NOT (t = ANY (v_p_keys))`
  --            becomes `WHERE TRUE`, so the carried-keys state is ignored. The tag
  --            posts again on every hourly tick, the exact defect this phase
  --            closes. ⚠️ E3 plants no previous episode and stays GREEN under this
  --            mutation, so E4 is the first failure.
  -- RED-UNDER-M: {"arm":"E4","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"WHERE NOT (t = ANY (v_p_keys))","replace":"WHERE TRUE","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E4): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (E4): a key episode whose previous post was answered 200, with both heartbeats still listing the tag, produced % post(s) and return value %, expected ZERO and 0.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'keys') IS DISTINCT FROM jsonb_build_array('a1b2c3d4')
     OR (v_obs_meta -> 'episode' ->> 'keys_opened_at') IS DISTINCT FROM '2026-11-30T09:00:00Z' THEN
    RAISE EXCEPTION 'TEST FAILED (E4): the carried tick wrote episode %, expected episode.keys [a1b2c3d4] with keys_opened_at 2026-11-30T09:00:00Z carried unchanged.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E5 — a key that leaves the non-ok set ⇒ ONE key_recovered naming its tag =====
  -- The episode held the tag; the newest heartbeat HAS the field and it is empty.
  -- One notice names the tag, cause recovered_from_key_sync_failed, event
  -- recovered. The wording of the route says "cleared", never "healthy": a key
  -- leaves the set when it recovers and also when it is deactivated.
  -- ----- E5-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', NULL,
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL,
                                            'keys', jsonb_build_array('a1b2c3d4'), 'keys_opened_at', '2026-11-30T09:00:00Z')));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E5-SETUP): could not plant the previous episode row, its answer and the heartbeats (%), so E5 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: never clear — `v_cleared := CASE WHEN v_hb_new_has` becomes
  --            `v_cleared := CASE WHEN FALSE`. The tag then stays in the episode for
  --            ever and the founder is never told the key stopped failing.
  --            ⚠️ E1 to E4 never list a tag that is absent from the newest row, so
  --            E5 is the first failure.
  -- RED-UNDER-M: {"arm":"E5","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_cleared := CASE WHEN v_hb_new_has","replace":"v_cleared := CASE WHEN FALSE","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E5): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E5): a tag that left the non-ok set of the newest heartbeat produced % post(s) and return value %, expected EXACTLY 1 and 1.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_key_sync_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body -> 'subjects') IS DISTINCT FROM jsonb_build_array('a1b2c3d4') THEN
    RAISE EXCEPTION 'TEST FAILED (E5): the recorded post''s body is %, expected cause recovered_from_key_sync_failed, event recovered and subjects exactly [a1b2c3d4].', COALESCE(v_body::text, 'NULL');
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'keys') IS DISTINCT FROM '[]'::jsonb
     OR jsonb_typeof(v_obs_meta -> 'episode' -> 'keys_opened_at') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (E5): the clearing tick wrote episode %, expected an empty episode.keys and no keys_opened_at.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E6 — a tag in ONE heartbeat only ⇒ NOTHING posts =====
  -- The tag is in the newest heartbeat and not in the one before it. One bad sync
  -- is not an episode: it must fail twice in a row, so a transient blip pages nobody.
  -- ----- E6-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E6-SETUP): could not plant the previous episode row, its answer and the heartbeats (%), so E6 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: open on the newest row alone — `WHERE t = ANY (v_hb_old_tags)`
  --            becomes `WHERE TRUE`. Every key that fails once pages, and a
  --            transient blip is paged the same as a dead key. ⚠️ E3 and E4 list
  --            the tag in both rows, so E6 is the first failure.
  -- RED-UNDER-M: {"arm":"E6","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"WHERE t = ANY (v_hb_old_tags)","replace":"WHERE TRUE","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E6): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (E6): a tag present in only the newest heartbeat produced % post(s) and return value %, expected ZERO and 0.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'keys') IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (E6): the tick wrote episode %, expected an empty episode.keys.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E7 — an ABORTED newest heartbeat clears nothing =====
  -- The episode holds the tag. The newest heartbeat is the abort shape: it says
  -- run_failed = 1 and carries NO non_ok_key_tags, because a run that died before
  -- it had a summary knows nothing about its keys. Unknown is not cleared: nothing
  -- posts and the tag stays in the episode. (The older row lists it with
  -- run_failed 0, so the cohort level is not open either.)
  -- ----- E7-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', NULL,
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL,
                                            'keys', jsonb_build_array('a1b2c3d4'), 'keys_opened_at', '2026-11-30T09:00:00Z')));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E7-SETUP): could not plant the previous episode row, its answer and the heartbeats (%), so E7 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: read an absent field as an empty set — `v_cleared := CASE WHEN
  --            v_hb_new_has AND v_hb_new_ok` becomes `v_cleared := CASE WHEN TRUE`. A heartbeat
  --            that could not look at its keys then "clears" them all, so every
  --            aborted run announces a recovery that never happened. ⚠️ E5 has the
  --            field on its newest row and stays GREEN under this mutation, so E7
  --            is the first failure.
  -- RED-UNDER-M: {"arm":"E7","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_cleared := CASE WHEN v_hb_new_has AND v_hb_new_ok","replace":"v_cleared := CASE WHEN TRUE","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E7): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (E7): an aborted newest heartbeat (no non_ok_key_tags) beside an open key episode produced % post(s) and return value %, expected ZERO and 0.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'keys') IS DISTINCT FROM jsonb_build_array('a1b2c3d4')
     OR (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (E7): the tick wrote episode %, expected episode.keys [a1b2c3d4] carried and episode.cohort false.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E8 — a lost key_outage post is RE-SENT =====
  -- The previous tick posted the key outage and the analytics service answered it
  -- 401 an hour ago (a rotated service key). An episode counts as paged only when
  -- its post landed, so the still-failing tag goes out again, and the delivery
  -- failure is named in the new row.
  -- ----- E8-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000108, 'kind', 'key_outage', 'subjects', jsonb_build_array('a1b2c3d4'))),
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL,
                                            'keys', jsonb_build_array('a1b2c3d4'), 'keys_opened_at', '2026-11-30T09:00:00Z')));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000108, 401, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E8-SETUP): could not plant the previous episode row, its answer and the heartbeats (%), so E8 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: forget the failed delivery — `OR t = ANY (v_failed_subj)` becomes
  --            `OR FALSE`. The carried tag is then never re-sent, and an outage whose
  --            only post was refused stays silent for the whole episode: the alarm
  --            has gone deaf and the state says it has spoken. ⚠️ E4 answers its
  --            post 200, so E8 is the first failure.
  -- RED-UNDER-M: {"arm":"E8","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"OR t = ANY (v_failed_subj)","replace":"OR FALSE","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E8): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E8): a carried key episode whose previous post was answered 401 produced % post(s) and return value %, expected EXACTLY 1 and 1.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cause' IS DISTINCT FROM 'key_sync_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'outage'
     OR (v_body -> 'subjects') IS DISTINCT FROM jsonb_build_array('a1b2c3d4') THEN
    RAISE EXCEPTION 'TEST FAILED (E8): the re-sent post''s body is %, expected cause key_sync_failed, event outage and subjects exactly [a1b2c3d4].', COALESCE(v_body::text, 'NULL');
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'non_2xx' OR v_obs_status IS DISTINCT FROM 'error' THEN
    RAISE EXCEPTION 'TEST FAILED (E8): the re-sending tick wrote status % and delivery_cause %, expected error and non_2xx.', COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta ->> 'delivery_cause', 'NULL');
  END IF;

  -- ===== ARM E9 — a lost cohort_outage post is RE-SENT =====
  -- The previous tick opened the cohort episode and posted, but no response row
  -- exists for that request an hour later: it was never answered. An episode counts
  -- as paged only when its post landed, so the still-failing run is posted again
  -- and the new row names the delivery failure.
  -- ----- E9-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000109, 'kind', 'cohort_outage')),
              'episode', jsonb_build_object('cohort', TRUE, 'cohort_opened_at', '2026-11-30T09:00:00Z',
                                            'keys', '[]'::jsonb, 'keys_opened_at', NULL)));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E9-SETUP): could not plant the previous episode row, its answer and the heartbeats (%), so E9 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: forget the failed delivery on the cohort level — `NOT v_p_cohort OR
  --            v_prev_cohort_failed` becomes `NOT v_p_cohort`. A cohort outage whose
  --            only post vanished is then never re-sent and the run failure stays
  --            silent for as long as it lasts. ⚠️ E1 answers its post 200, so E9 is
  --            the first failure.
  -- RED-UNDER-M: {"arm":"E9","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"NOT v_p_cohort OR v_prev_cohort_failed","replace":"NOT v_p_cohort","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E9): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E9): a cohort episode whose previous post got no response produced % post(s) and return value %, expected EXACTLY 1 and 1.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cause' IS DISTINCT FROM 'run_failed' OR v_body ->> 'event' IS DISTINCT FROM 'outage' THEN
    RAISE EXCEPTION 'TEST FAILED (E9): the re-sent post''s body is %, expected cause run_failed and event outage.', COALESCE(v_body::text, 'NULL');
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'no_response'
     OR (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'true'::jsonb
     OR (v_obs_meta -> 'episode' ->> 'cohort_opened_at') IS DISTINCT FROM '2026-11-30T09:00:00Z' THEN
    RAISE EXCEPTION 'TEST FAILED (E9): the re-sending tick wrote delivery_cause % and episode %, expected no_response and the cohort episode carried with its opening time unchanged.', COALESCE(v_obs_meta ->> 'delivery_cause', 'NULL'), COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E10 — while the cohort episode holds the key level is FROZEN =====
  -- Two heartbeats both say the run failed AND both list the tag (every key looks
  -- non-ok when the whole run fails). The previous observer row is in the shape the
  -- function wrote before this migration (the four original keys only, no `posts`,
  -- no `episode`): the row the first PROD tick after the apply reads. Exactly one
  -- post, the cohort outage; no per-key post; the key level carries nothing.
  -- ----- E10-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'ok',
            jsonb_build_object('cron_sync_cause', NULL, 'cron_sync_gap_minutes', NULL, 'backfill_cause', NULL, 'backfill_gap_minutes', NULL));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 1, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 1, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E10-SETUP): could not plant the previous episode row, its answer and the heartbeats (%), so E10 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: never freeze — `v_keys_frozen := v_n_cohort;` becomes
  --            `v_keys_frozen := FALSE;`. The tag then pages as its own key outage
  --            beside the cohort page, the same fault announced twice and the second
  --            capture dropped by the alert window. ⚠️ E1 to E9 list no tag beside a
  --            run failure, so E10 is the first failure.
  -- RED-UNDER-M: {"arm":"E10","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_keys_frozen := v_n_cohort;","replace":"v_keys_frozen := FALSE;","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E10): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E10): two run-failed heartbeats that also list a key tag (previous row in the pre-migration shape) produced % post(s) and return value %, expected EXACTLY 1 and 1 (the cohort outage alone).', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts p WHERE p.body ->> 'cause' = 'run_failed' AND p.body ->> 'event' = 'outage';
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E10): the one post is not the cohort outage (cause run_failed, event outage).';
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts p WHERE p.body ->> 'cause' = 'key_sync_failed';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (E10): % per-key post(s) were made while the cohort episode held, expected ZERO — the key level is frozen.', v_cnt;
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'keys') IS DISTINCT FROM '[]'::jsonb
     OR (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (E10): the tick wrote episode %, expected episode.cohort true and an empty episode.keys.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E11 — both levels clearing in one tick ⇒ exactly ONE recovered post, carrying the cleared tag =====
  -- The previous row holds the cohort episode AND the key episode. The newest
  -- heartbeat says run_failed = 0 and lists no tag. The alert window admits one
  -- recovery per source, so one post goes out: cause recovered_from_run_failed,
  -- event recovered, `subjects` the cleared tag. Both episodes are closed.
  -- ----- E11-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', NULL,
              'episode', jsonb_build_object('cohort', TRUE, 'cohort_opened_at', '2026-11-30T08:00:00Z',
                                            'keys', jsonb_build_array('a1b2c3d4'), 'keys_opened_at', '2026-11-30T09:00:00Z')));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E11-SETUP): could not plant the previous episode row, its answer and the heartbeats (%), so E11 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: report the key level on its own — `v_fold_cleared :=
  --            v_cohort_recovering;` becomes `v_fold_cleared := FALSE;`. The tick
  --            then makes a second recovered post for the same source; the alert
  --            window drops it whatever cause it names while the route answers 200,
  --            so it reads as delivered and is never heard, and the cohort notice no
  --            longer names the key. E11 sees two posts. ⚠️ No earlier arm closes
  --            both levels at once (E2 holds no key episode, E5 no cohort one), so
  --            E11 is the first failure.
  -- RED-UNDER-M: {"arm":"E11","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_fold_cleared := v_cohort_recovering;","replace":"v_fold_cleared := FALSE;","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E11): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'TEST FAILED (E11): a joint recovery of the cohort and key levels produced % post(s) and return value %, expected EXACTLY 1 and 1.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT p.body INTO v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_run_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body -> 'subjects') IS DISTINCT FROM jsonb_build_array('a1b2c3d4') THEN
    RAISE EXCEPTION 'TEST FAILED (E11): the one recovered post''s body is %, expected cause recovered_from_run_failed, event recovered and subjects exactly [a1b2c3d4] (the cleared key).', COALESCE(v_body::text, 'NULL');
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'false'::jsonb
     OR (v_obs_meta -> 'episode' -> 'keys') IS DISTINCT FROM '[]'::jsonb
     OR jsonb_typeof(v_obs_meta -> 'episode' -> 'cohort_opened_at') IS DISTINCT FROM 'null'
     OR jsonb_typeof(v_obs_meta -> 'episode' -> 'keys_opened_at') IS DISTINCT FROM 'null' THEN
    RAISE EXCEPTION 'TEST FAILED (E11): the joint recovery wrote episode %, expected both episodes closed.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM E12 — a FAILED newest heartbeat with an empty tag list clears NOTHING =====
  -- The episode holds the tag. The newest heartbeat says run_failed = 1 and carries
  -- an EMPTY non_ok_key_tags (the writer's shape for a tick that synced nothing, so
  -- it never looked at its keys). Only an explicit run_failed = 0 clears a key: an
  -- empty list on a failed run is not evidence that the key recovered. Nothing
  -- posts and the tag stays in the episode. (The older row lists the tag with
  -- run_failed 0, so the cohort level is not open either.) E7 is the same shape
  -- with the tag field ABSENT; this arm has the field present and empty.
  -- ----- E12-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', NULL,
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL,
                                            'keys', jsonb_build_array('a1b2c3d4'), 'keys_opened_at', '2026-11-30T09:00:00Z')));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 1, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (E12-SETUP): could not plant the previous episode row and the heartbeats (%), so E12 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: clear on the tag list alone — `v_cleared := CASE WHEN
  --            v_hb_new_has AND v_hb_new_ok` becomes `v_cleared := CASE WHEN
  --            v_hb_new_has`. A single failed run that synced nothing then clears
  --            every open key episode and announces a recovery that never
  --            happened. ⚠️ E5 clears on run_failed 0 and E7 has no tag field, so
  --            both stay GREEN under this mutation and E12 is the first failure.
  -- RED-UNDER-M: {"arm":"E12","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_cleared := CASE WHEN v_hb_new_has AND v_hb_new_ok","replace":"v_cleared := CASE WHEN v_hb_new_has","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (E12): ops_staleness_check() RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (E12): a failed newest heartbeat (run_failed 1, empty non_ok_key_tags) beside an open key episode produced % post(s) and return value %, expected ZERO and 0 — only an explicit run_failed 0 clears a key.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'episode' -> 'keys') IS DISTINCT FROM jsonb_build_array('a1b2c3d4')
     OR (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (E12): the tick wrote episode %, expected episode.keys [a1b2c3d4] carried and episode.cohort false.', COALESCE((v_obs_meta -> 'episode')::text, 'NULL');
  END IF;

  -- ===== ARM D9 — a request still inside the grace is carried and judged by the NEXT tick ====
  -- D5 pins that a request 30 seconds old is not judged. Alone, that left it unjudged
  -- for ever: this tick's own row started with no ids, so the next tick never saw it, and
  -- a cohort outage that was lost in flight stayed silent for the whole episode. The
  -- previous row here carries a cohort_outage post 30 seconds old with no response row.
  -- The first call posts nothing (the episode is held and the post is pending) and its
  -- row must still carry that entry. The second call, made after that row is moved an
  -- hour into the past, must judge it no_response and re-send the outage.
  -- ----- D9-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '30 seconds', now() - interval '30 seconds', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000009, 'kind', 'cohort_outage')),
              'episode', jsonb_build_object('cohort', TRUE, 'cohort_opened_at', '2026-11-30T09:00:00Z',
                                            'keys', '[]'::jsonb, 'keys_opened_at', NULL)));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D9-SETUP): could not plant the previous episode row and the two run-failed heartbeats (%), so D9 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D9): ops_staleness_check() RAISED on a previous request still inside the grace: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D9): the first call, with its cohort post still inside the grace, produced % post(s) and return value %, expected ZERO and 0.', v_cnt, COALESCE(v_ret::text, 'NULL');
  END IF;
  SELECT r.id, r.metadata INTO v_id, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF (v_obs_meta -> 'posts') IS DISTINCT FROM jsonb_build_array(jsonb_build_object('id', 7000009, 'kind', 'cohort_outage')) THEN
    RAISE EXCEPTION 'TEST FAILED (D9): the first call wrote posts %, expected the pending cohort_outage entry (id 7000009) carried forward so the next tick judges it.', COALESCE((v_obs_meta -> 'posts')::text, 'NULL');
  END IF;

  -- Second call: the row the first call wrote becomes the previous row, an hour old.
  DELETE FROM public.cron_runs WHERE id = ANY (v_obs_before);
  UPDATE public.cron_runs SET started_at = now() - interval '1 hour', completed_at = now() - interval '1 hour' WHERE id = v_id;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: stop carrying the pending entries — the aggregate behind them
  --            becomes `FILTER (WHERE FALSE)`. The first call's row then records no
  --            ids, the second call has nothing to judge and the lost cohort outage
  --            is never re-sent. ⚠️ D5 asserts only that the request is not judged
  --            and stays GREEN under this mutation, so D9 is the first failure.
  -- RED-UNDER-M: {"arm":"D9","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"FILTER (WHERE j.state = 'pending')","replace":"FILTER (WHERE FALSE)","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D9): the second call RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts p WHERE p.body ->> 'cause' = 'run_failed' AND p.body ->> 'event' = 'outage';
  SELECT r.status, r.metadata INTO v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_ret IS DISTINCT FROM 1 OR v_cnt <> 1
     OR (v_obs_meta ->> 'delivery_failed') IS DISTINCT FROM '1'
     OR (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'no_response' THEN
    RAISE EXCEPTION 'TEST FAILED (D9): the second call, an hour after a pending cohort_outage post got no response, gave return %, % cohort outage post(s), delivery_failed % and cause %, expected 1, exactly 1, 1 and no_response — a request that was pending is judged by the next tick, never dropped.', COALESCE(v_ret::text, 'NULL'), v_cnt, COALESCE(v_obs_meta ->> 'delivery_failed', 'NULL'), COALESCE(v_obs_meta ->> 'delivery_cause', 'NULL');
  END IF;

  -- ===== ARM R1 — a refused cohort recovery is sent again until one is accepted =====
  -- Three ticks on the function's OWN rows. The first closes the cohort episode and
  -- posts the recovery; the route answers 503 because Sentry did not take it. The
  -- second must send it again, with the same cause and start, although the episode is
  -- closed. It is refused too, so the third must send it a third time.
  -- ----- R1-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', '[]'::jsonb,
              'episode', jsonb_build_object('cohort', TRUE, 'cohort_opened_at', to_char((now() - interval '2 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
                                            'keys', '[]'::jsonb, 'keys_opened_at', NULL)));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (R1-SETUP): could not plant the previous observer row, its answer and the heartbeats (%), so R1 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R1): the first tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_run_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body ->> 'gap_minutes')::BIGINT IS DISTINCT FROM 2880 THEN
    RAISE EXCEPTION 'TEST FAILED (R1-SETUP): the recovering tick made % post(s), returned % and sent %, expected one recovered_from_run_failed notice with gap 2880, so there is no notice to refuse.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL');
  END IF;
  -- That tick becomes the previous one, an hour old, and its request was answered 503.
  DELETE FROM public.cron_runs WHERE id = ANY (v_obs_before);
  UPDATE public.cron_runs SET started_at = now() - interval '1 hour', completed_at = now() - interval '1 hour' WHERE id = v_id;
  INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
  VALUES (v_req, 503, FALSE, NULL, now() - interval '1 hour');
  -- RED-UNDER: read a refused recovery for nobody, as the definition before this one
  --            did: the owed half of the condition goes. The episode is closed, so the
  --            second tick posts nothing and the founder's last message stays OUTAGE.
  -- RED-UNDER-M: {"arm":"R1","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_cohort_recovering := (v_p_cohort OR v_owed_cohort) AND","replace":"v_cohort_recovering := v_p_cohort AND","occurrences":1}]}
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R1): the second tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_run_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body ->> 'gap_minutes')::BIGINT IS DISTINCT FROM 2880 THEN
    RAISE EXCEPTION 'TEST FAILED (R1): after a 503 on the recovered notice the second tick made % post(s), returned % and sent %, expected that notice again: one post, cause recovered_from_run_failed, event recovered, gap_minutes 2880.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL');
  END IF;
  IF (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'non_2xx' OR (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (R1): the second tick wrote %, expected delivery_cause non_2xx and a closed cohort episode.', COALESCE(v_obs_meta::text, 'NULL');
  END IF;
  -- That tick becomes the previous one, an hour old, and its request was answered 503.
  DELETE FROM public.cron_runs WHERE id = ANY (v_obs_before);
  UPDATE public.cron_runs SET started_at = now() - interval '1 hour', completed_at = now() - interval '1 hour' WHERE id = v_id;
  INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
  VALUES (v_req, 503, FALSE, NULL, now() - interval '1 hour');
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R1): the third tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_run_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body ->> 'gap_minutes')::BIGINT IS DISTINCT FROM 2880 THEN
    RAISE EXCEPTION 'TEST FAILED (R1): after a 503 on the recovered notice the third tick made % post(s), returned % and sent %, expected that notice again: one post, cause recovered_from_run_failed, event recovered, gap_minutes 2880.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL');
  END IF;
  IF (v_obs_meta ->> 'delivery_cause') IS DISTINCT FROM 'non_2xx' OR (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'false'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (R1): the third tick wrote %, expected delivery_cause non_2xx and a closed cohort episode.', COALESCE(v_obs_meta::text, 'NULL');
  END IF;

  -- ===== ARM R2 — an accepted recovery is NOT repeated =====
  -- R1's state with the one difference that matters: the notice was answered 200.
  -- ----- R2-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000021, 'kind', 'cohort_recovered', 'opened_at', '2026-11-30T09:00:00Z')),
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL, 'keys', '[]'::jsonb, 'keys_opened_at', NULL)));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000021, 200, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (R2-SETUP): could not plant the previous observer row, its answer and the heartbeats (%), so R2 below would be asking its question of an empty history.', v_setup;
  END IF;
  -- RED-UNDER: owe every notice of the previous tick, delivered ones included. A
  --            delivered recovery is then sent again on every tick, for ever.
  -- RED-UNDER-M: {"arm":"R2","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_owed := v_owed || v_prev_failed;","replace":"v_owed := v_owed || v_prev_posts;","occurrences":1}]}
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R2): the next tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0 OR v_obs_status IS DISTINCT FROM 'ok'
     OR (v_obs_meta -> 'owed') IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (R2): after a 200 on the recovered notice the next tick made % post(s), returned % and wrote status % and %, expected ZERO, 0, ok and an empty owed: a recovery the founder has is not sent twice.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_obs_status, 'NULL'), COALESCE(v_obs_meta::text, 'NULL');
  END IF;

  -- ===== ARM R3 — a refused key recovery is sent again and names the same keys =====
  -- Two ticks on the function's own rows: the tag is gone from the episode after the
  -- first, so the second can name it only from what the first recorded with its post.
  -- ----- R3-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', '[]'::jsonb,
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL,
                                            'keys', jsonb_build_array('a1b2c3d4'), 'keys_opened_at', to_char((now() - interval '2 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))));
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (R3-SETUP): could not plant the previous observer row, its answer and the heartbeats (%), so R3 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R3): the first tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_key_sync_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body ->> 'gap_minutes')::BIGINT IS DISTINCT FROM 2880
     OR (v_body -> 'subjects') IS DISTINCT FROM jsonb_build_array('a1b2c3d4') THEN
    RAISE EXCEPTION 'TEST FAILED (R3-SETUP): the clearing tick made % post(s), returned % and sent %, expected one recovered_from_key_sync_failed notice for [a1b2c3d4], so there is no notice to refuse.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL');
  END IF;
  -- That tick becomes the previous one, an hour old, and its request was answered 503.
  DELETE FROM public.cron_runs WHERE id = ANY (v_obs_before);
  UPDATE public.cron_runs SET started_at = now() - interval '1 hour', completed_at = now() - interval '1 hour' WHERE id = v_id;
  INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
  VALUES (v_req, 503, FALSE, NULL, now() - interval '1 hour');
  -- RED-UNDER: record the key recovery without its tags. The refused entry then names
  --            nobody and the second tick posts nothing.
  -- RED-UNDER-M: {"arm":"R3","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"'subjects', to_jsonb(v_cleared)));","replace":"'subjects', NULL));","occurrences":1}]}
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R3): the second tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_key_sync_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body ->> 'gap_minutes')::BIGINT IS DISTINCT FROM 2880
     OR (v_body -> 'subjects') IS DISTINCT FROM jsonb_build_array('a1b2c3d4') THEN
    RAISE EXCEPTION 'TEST FAILED (R3): after a 503 on the key recovery the second tick made % post(s), returned % and sent %, expected that notice again: one post, cause recovered_from_key_sync_failed, gap_minutes 2880, subjects exactly [a1b2c3d4].', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL');
  END IF;

  -- ===== ARM R4 — a refused recovery outlives a tick that cannot send it =====
  -- The refused notice is followed by a stale heartbeat: that tick pages
  -- heartbeat_stale, as before, and must not say "recovered" beside it. When a fresh
  -- run_failed 0 heartbeat lands, the notice goes out, with the key it carried.
  -- ----- R4-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000041, 'kind', 'cohort_recovered',
                                                            'opened_at', '2026-11-30T09:00:00Z', 'subjects', jsonb_build_array('a1b2c3d4'))),
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL, 'keys', '[]'::jsonb, 'keys_opened_at', NULL)));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000041, 503, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '2 days 1 minute', now() - interval '2 days 1 minute', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (R4-SETUP): could not plant the previous observer row, its answer and the heartbeats (%), so R4 below would be asking its question of an empty history.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R4): the stale tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1 OR v_body ->> 'cause' IS DISTINCT FROM 'heartbeat_stale' THEN
    RAISE EXCEPTION 'TEST FAILED (R4): a stale heartbeat beside a refused recovery made % post(s), returned % and sent %, expected the heartbeat_stale page alone.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL');
  END IF;
  -- That tick becomes the previous one, an hour old, and its request was answered 200.
  DELETE FROM public.cron_runs WHERE id = ANY (v_obs_before);
  UPDATE public.cron_runs SET started_at = now() - interval '1 hour', completed_at = now() - interval '1 hour' WHERE id = v_id;
  INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
  VALUES (v_req, 200, FALSE, NULL, now() - interval '1 hour');
  BEGIN
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    RAISE EXCEPTION 'TEST FAILED (R4-SETUP): could not plant the fresh heartbeat (%).', v_msg;
  END;
  -- RED-UNDER: never write what is owed into the row. The stale tick's own post was
  --            accepted, so nothing in its row says a recovery is missing and the
  --            fresh tick posts nothing.
  -- RED-UNDER-M: {"arm":"R4","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"'owed', CASE WHEN v_owed_cohort OR cardinality(v_owed_keys) > 0","replace":"'owed', CASE WHEN FALSE","occurrences":1}]}
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R4): the fresh tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_run_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body -> 'subjects') IS DISTINCT FROM jsonb_build_array('a1b2c3d4') THEN
    RAISE EXCEPTION 'TEST FAILED (R4): once the heartbeat was fresh again the tick made % post(s), returned % and sent %, expected the refused recovery: one post, cause recovered_from_run_failed, subjects [a1b2c3d4].', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL');
  END IF;
  IF (v_obs_meta -> 'owed') IS DISTINCT FROM '[]'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (R4): the tick that sent the owed recovery still wrote owed %, expected an empty array.', COALESCE((v_obs_meta -> 'owed')::text, 'NULL');
  END IF;

  -- ===== ARM R5 — a refused recovery changes nothing about a NEW cohort outage =====
  -- The run fails again before the notice was accepted. After ONE failed run nothing is
  -- posted, neither an outage nor "recovered" while the newest run is failing, and the
  -- notice stays owed. After the second the outage opens and pages exactly as it did
  -- before (one post, a new opening time).
  -- ----- R5-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000051, 'kind', 'cohort_recovered', 'opened_at', '2026-11-30T09:00:00Z')),
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL, 'keys', '[]'::jsonb, 'keys_opened_at', NULL)));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000051, 503, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'error',
            jsonb_build_object('run_failed', 1))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (R5-SETUP): could not plant the previous observer row, its answer and the heartbeats (%), so R5 below would be asking its question of an empty history.', v_setup;
  END IF;
  -- RED-UNDER: send an owed recovery whatever the newest heartbeat says. The tick then
  --            tells the founder RECOVERED while the newest run failed.
  -- RED-UNDER-M: {"arm":"R5","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"(v_p_cohort OR v_owed_cohort) AND NOT v_c_open AND v_hb_new_ok;","replace":"((v_p_cohort AND v_hb_new_ok) OR v_owed_cohort) AND NOT v_c_open;","occurrences":1}]}
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R5): the one-failure tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 0 OR v_ret IS DISTINCT FROM 0
     OR (v_obs_meta -> 'owed' -> 0 ->> 'kind') IS DISTINCT FROM 'cohort_recovered' THEN
    RAISE EXCEPTION 'TEST FAILED (R5): one failed heartbeat after a refused recovery made % post(s), returned %, sent % and wrote %, expected ZERO posts and the recovery still owed.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL'), COALESCE(v_obs_meta::text, 'NULL');
  END IF;
  DELETE FROM public.cron_runs WHERE id = ANY (v_obs_before);
  UPDATE public.cron_runs SET started_at = now() - interval '1 hour', completed_at = now() - interval '1 hour' WHERE id = v_id;
  -- The older heartbeat becomes a failed one, so the two newest both failed.
  UPDATE public.cron_runs SET metadata = jsonb_build_object('run_failed', 1)
   WHERE id = ANY (v_seed_cr) AND completed_at < now() - interval '1 hour';
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R5): the next tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'run_failed' OR v_body ->> 'event' IS DISTINCT FROM 'outage'
     OR (v_obs_meta -> 'episode' -> 'cohort') IS DISTINCT FROM 'true'::jsonb
     OR (v_obs_meta -> 'episode' ->> 'cohort_opened_at') IS NOT DISTINCT FROM '2026-11-30T09:00:00Z' THEN
    RAISE EXCEPTION 'TEST FAILED (R5): two failed heartbeats after a refused recovery made % post(s), returned %, sent % and wrote %, expected exactly the run_failed outage and an episode opened now.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL'), COALESCE(v_obs_meta::text, 'NULL');
  END IF;

  -- ===== ARM R6 — a refused recovery changes nothing about a NEW key outage =====
  -- The key whose recovery was refused fails two syncs in a row again: one
  -- key_outage for it, as before, and no recovery naming a key that is failing.
  -- ----- R6-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000061, 'kind', 'key_recovered',
                                                            'opened_at', '2026-11-30T09:00:00Z', 'subjects', jsonb_build_array('a1b2c3d4'))),
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL, 'keys', '[]'::jsonb, 'keys_opened_at', NULL)));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000061, 503, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', jsonb_build_array('a1b2c3d4')))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (R6-SETUP): could not plant the previous observer row, its answer and the heartbeats (%), so R6 below would be asking its question of an empty history.', v_setup;
  END IF;
  -- RED-UNDER: clear an owed tag even when the newest heartbeat lists it. The tick
  --            then tells the founder that a key recovered while it is failing.
  -- RED-UNDER-M: {"arm":"R6","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"WHERE NOT (t = ANY (v_hb_new_tags))","replace":"WHERE NOT (t = ANY (v_hb_new_tags)) OR t = ANY (v_owed_keys)","occurrences":1}]}
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R6): the next tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'key_sync_failed' OR v_body ->> 'event' IS DISTINCT FROM 'outage'
     OR (v_body -> 'subjects') IS DISTINCT FROM jsonb_build_array('a1b2c3d4')
     OR (v_obs_meta -> 'episode' -> 'keys') IS DISTINCT FROM jsonb_build_array('a1b2c3d4') THEN
    RAISE EXCEPTION 'TEST FAILED (R6): a key failing twice again after its refused recovery made % post(s), returned %, sent % and wrote %, expected exactly one key_sync_failed outage for [a1b2c3d4].', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL'), COALESCE(v_obs_meta::text, 'NULL');
  END IF;

  -- ===== ARM R7 — owed and newly cleared tags together never pass the route's bound =====
  -- The route refuses more than 20 subjects with a 422, and a refused notice is sent
  -- again, so an oversized one would be refused for ever. 20 tags clear while 5 more
  -- are owed: 20 go out now and the other 5 on the next tick.
  -- ----- R7-SETUP --------------------------------------------------------
  DELETE FROM public.compute_jobs WHERE id = ANY (v_seed_cj);
  DELETE FROM public.cron_runs WHERE id = ANY (v_seed_cr);
  v_seed_cj := ARRAY[]::UUID[];
  v_seed_cr := ARRAY[]::UUID[];
  v_setup := NULL;
  BEGIN
    DELETE FROM public.cron_runs WHERE cron_name = 'ops_staleness_check';
    DELETE FROM net._http_response;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('ops_staleness_check', now() - interval '1 hour', now() - interval '1 hour', 'error',
            jsonb_build_object(
              'posts', jsonb_build_array(jsonb_build_object('id', 7000071, 'kind', 'key_recovered',
                                                            'opened_at', '2026-11-30T09:00:00Z', 'subjects', (SELECT jsonb_agg(lpad(to_hex(g), 8, '0') ORDER BY g) FROM generate_series(21, 25) AS g))),
              'episode', jsonb_build_object('cohort', FALSE, 'cohort_opened_at', NULL,
                                            'keys', (SELECT jsonb_agg(lpad(to_hex(g), 8, '0') ORDER BY g) FROM generate_series(1, 20) AS g), 'keys_opened_at', '2026-11-30T09:00:00Z')));
    INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
    VALUES (7000071, 503, FALSE, NULL, now() - interval '1 hour');
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '5 minutes', now() - interval '5 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
    INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, metadata)
    VALUES ('cron_sync', now() - interval '65 minutes', now() - interval '65 minutes', 'ok',
            jsonb_build_object('run_failed', 0, 'non_ok_key_tags', '[]'::jsonb))
    RETURNING id INTO v_id;
    v_seed_cr := v_seed_cr || v_id;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (R7-SETUP): could not plant the previous observer row, its answer and the heartbeats (%), so R7 below would be asking its question of an empty history.', v_setup;
  END IF;
  -- RED-UNDER: drop the bound on the cleared tags. One post then names all 25.
  -- RED-UNDER-M: {"arm":"R7","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"LIMIT 20)\n                        ELSE ARRAY[]::TEXT[] END;\n      v_owed_keys","replace":")\n                        ELSE ARRAY[]::TEXT[] END;\n      v_owed_keys","occurrences":1}]}
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R7): the first tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_key_sync_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body -> 'subjects') IS DISTINCT FROM (SELECT jsonb_agg(lpad(to_hex(g), 8, '0') ORDER BY g) FROM generate_series(1, 20) AS g) THEN
    RAISE EXCEPTION 'TEST FAILED (R7): the first tick made % post(s), returned % and sent %, expected one key recovery naming exactly the 20 tags 1 to 20.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL');
  END IF;
  -- That tick becomes the previous one, an hour old, and its request was answered 200.
  DELETE FROM public.cron_runs WHERE id = ANY (v_obs_before);
  UPDATE public.cron_runs SET started_at = now() - interval '1 hour', completed_at = now() - interval '1 hour' WHERE id = v_id;
  INSERT INTO net._http_response (id, status_code, timed_out, error_msg, created)
  VALUES (v_req, 200, FALSE, NULL, now() - interval '1 hour');
  DELETE FROM net._lane_posts;
  SELECT COALESCE(array_agg(r.id), ARRAY[]::UUID[]) INTO v_obs_before
    FROM public.cron_runs r WHERE r.cron_name = 'ops_staleness_check';
  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.ops_staleness_check();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (R7): the second tick RAISED: %.', COALESCE(v_msg, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.id, p.body INTO v_req, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  SELECT r.id, r.status, r.metadata INTO v_id, v_obs_status, v_obs_meta
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check' AND r.id <> ALL (v_obs_before) LIMIT 1;
  IF v_cnt <> 1 OR v_ret IS DISTINCT FROM 1
     OR v_body ->> 'cause' IS DISTINCT FROM 'recovered_from_key_sync_failed'
     OR v_body ->> 'event' IS DISTINCT FROM 'recovered'
     OR (v_body -> 'subjects') IS DISTINCT FROM (SELECT jsonb_agg(lpad(to_hex(g), 8, '0') ORDER BY g) FROM generate_series(21, 25) AS g) THEN
    RAISE EXCEPTION 'TEST FAILED (R7): the second tick made % post(s), returned % and sent %, expected one key recovery naming exactly the 5 tags 21 to 25.', v_cnt, COALESCE(v_ret::text, 'NULL'), COALESCE(v_body::text, 'NULL');
  END IF;

  -- ===== ARM G1 — EXECUTE on the reader is held by the OWNER ALONE ==========
  -- ⭐ THE WHOLE GRANTEE SET, NOT A SUBSET: aclexplode over proacl enumerates
  -- the grantees instead of interrogating a guessed list, so a grantee nobody
  -- thought of is a FAILURE here rather than a silence. Compared to the OWNER'S
  -- NAME, never the literal `postgres` (the pg-lane boots as whatever role it
  -- created). COALESCE(proacl, acldefault(…)) makes a NULL acl explicit: its
  -- MEANING is the default ACL, which grants EXECUTE to PUBLIC. Falsifiable on
  -- the lane only because fixture 07 grants the project-bootstrap defaults first.
  -- The SECURITY DEFINER and search_path legs of the same threat (T-164.6.8-08,
  -- T-164.6.8-10) are read in the same arm.
  v_owner    := NULL;
  v_grantees := NULL;
  SELECT g.owner_name, string_agg(g.grantee_name, ',' ORDER BY g.grantee_name)
    INTO v_owner, v_grantees
    FROM (
      SELECT pg_get_userbyid(p.proowner) AS owner_name,
             CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END AS grantee_name
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
       WHERE n.nspname = 'public'
         AND p.proname = 'ops_staleness_check'
         AND p.pronargs = 0
         AND a.privilege_type = 'EXECUTE'
    ) g
   GROUP BY g.owner_name;

  -- RED-UNDER: hand the privilege back on the live lane. A `sql` step and NOT an
  --            edit of the migration's REVOKE line, because that file's own
  --            verify block asserts this very set: an edit weakening the REVOKE
  --            would ABORT the apply and no arm could be the first failure.
  --            service_role is the grantee the default ACL hands every new
  --            public function and the one a leaked project key becomes.
  -- RED-UNDER-M: {"arm":"G1","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.ops_staleness_check() TO service_role"}]}
  IF v_grantees IS NULL OR v_grantees IS DISTINCT FROM v_owner THEN
    RAISE EXCEPTION 'TEST FAILED (G1): EXECUTE on ops_staleness_check is held by [%], expected exactly the owner [%]. The reader reads a live service key out of the Vault as its DEFINER and POSTs it in an outbound header, so every extra grantee is a principal who can force a live secret-bearing request on demand.', COALESCE(v_grantees, 'NULL'), COALESCE(v_owner, 'NULL');
  END IF;
  SELECT count(*) INTO v_cnt
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'ops_staleness_check' AND p.pronargs = 0
     AND p.prosecdef
     AND EXISTS (SELECT 1 FROM unnest(COALESCE(p.proconfig, ARRAY[]::TEXT[])) c
                  WHERE regexp_replace(c, '\s', '', 'g') = 'search_path=public,pg_catalog');
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (G1): ops_staleness_check is not SECURITY DEFINER with search_path pinned to public, pg_catalog — an unpinned path on a SECURITY DEFINER body is a privilege-escalation route.';
  END IF;

  RAISE NOTICE 'ALL 45 ARMS EXECUTED (S1,S2,S3,S4,S5,S6,S7,S8,S12,S9,S10,S13,S11,W1,K1,D1,D2,D3,D4,D5,D6,D7,D8,D10,E1,E2,E3,E4,E5,E6,E7,E8,E9,E10,E11,E12,D9,R1,R2,R3,R4,R5,R6,R7,G1): public.ops_staleness_check() posts one alert to the analytics service''s /api/prober-cadence-alert route, cron_name cron_sync, when no heartbeat ever ran (S1), when the newest is older than 2 days (S2: gap, key, body fields) and when the two newest heartbeats both carry run_failed (S4: cause run_failed, event outage, episode.cohort true); stays silent on a fresh ok heartbeat with an ok observer row (S3) and on two plain error heartbeats that carry neither run_failed nor key tags (S5); posts cron_name backfill when an eligible job waits unclaimed past the ceiling (S6) or a running job outlives the ceiling plus one watchdog tick (S8); stays silent beside a recent claim (S7), inside the extra tick (S12) and for a non-backfill kind (S9); refuses a destination outside the allow-list without echoing it and leaves no observer row (S10, S13); posts for both arms at once and returns 2 (S11); refuses a sibling host under the production origin''s own Railway domain by name, because the destination is exactly two origins and not a suffix rule (W1), and a key made of a space, a tab, a carriage return and a newline (K1), posting nothing in either case; and a previous tick''s request answered 401 is written into the next observer row as delivery_failed 1 and delivery_cause non_2xx while that tick still posts its own alert (D1); a delivered 200 reads clean with every delivery key present on a healthy row (D2); a NULL-status transport failure is transport_error (D3); an unanswered request older than the grace is no_response (D4) and one inside it is not judged (D5); one older than the retention is unknown and never a failure (D6); each tick records the ids it posted, equal to the ids pg_net returned, and the first tick after the apply, whose previous row has no ids, checks nothing (D7); and an unreadable response table is the named cause check_unreadable while the tick still posts (D8), as is one unreadable response column (D10); a pending request is carried into the next row and judged there (D9, run after the E arms because its cohort scenario would otherwise fail E1 and E9 first); a cohort episode whose post was delivered is carried silently with its opening time kept (E1) and ends with one recovered notice when the newest heartbeat reads run_failed 0 (E2); one key failing two syncs in a row posts once under its md5 tag (E3), is carried silently on the next hourly tick (E4), clears with one notice (E5), is not an episode on one heartbeat (E6), is not cleared by an aborted run (E7) and is re-sent when its post was refused (E8); a cohort outage whose post got no response is re-sent (E9); while the cohort episode holds no per-key post is made (E10); and when both levels clear in one tick exactly one recovered post names the cleared key (E11); a failed newest heartbeat with an empty tag list clears no key and posts nothing (E12); a refused recovered notice is sent again until one is accepted, for the cohort (R1) and for a key by name (R3), is not repeated once accepted (R2), is held over a stale heartbeat (R4), leaves a new cohort outage (R5) and a new key outage (R6) paging as before, and never names more than 20 keys (R7); and EXECUTE is held by the owner alone on a SECURITY DEFINER body with a pinned search_path (G1). Phase 164.6.8 / plan 02 / D-10, D-11, mig 20261020120000; re-based by Phase 242 / plan 03, mig 20261127120000; delivery read by Phase 246 / plan 04 and episodes by plan 07, mig 20261202160000; recovery re-post by Phase 304, mig 20261222180000.';
END $$;

ROLLBACK;
