-- ============================================================================
-- ROLLBACK for 20261222180000_ops_staleness_recovery_repost.sql
-- ============================================================================
-- Manual, off the auto-apply path. Run it as ONE transaction (this file carries no
-- transaction statements, like a migration):
--
--   psql --single-transaction -v ON_ERROR_STOP=1 -f <this file>
--
-- against the database the marker query in CLAUDE.md names. Run that query FIRST:
--
--   SELECT shobj_description(oid, 'pg_database') AS which_database
--     FROM pg_database WHERE datname = current_database();
--
-- What it undoes: it re-issues public.ops_staleness_check() with the body the migration
-- replaced, 20261202160000's, byte for byte, and restates the owner-alone REVOKE.
--
-- ⚠️ ROLLING BACK RE-OPENS THE DEFECT: a recovered notice Sentry did not take is never sent
-- again. A recovery owed in the newest observer row (metadata.owed) is dropped: the older body
-- does not read that key. Outages page the same under both bodies.
--
-- ⚠️ THE MIGRATION LEDGER ROW IS LEFT IN PLACE. To re-apply the migration, delete the ledger row
-- for version 20261222180000 in the same change.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.ops_staleness_check()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $ops$
DECLARE
  -- ══════════════════════════════════════════════════════════════════════
  -- THE CONSTANTS. Each is declared ONCE, here. Every other reference in this
  -- tree is by SYMBOL, never by a restated value ([164.7-CITATION-DRIFT-01]).
  -- ══════════════════════════════════════════════════════════════════════
  -- D-11: the TODOS gate value, and the same ceiling as D-05 of 167.1.2.2.2.
  c_cron_sync_ceiling CONSTANT INTERVAL := '2 days';
  -- Pinned to main_worker.BACKFILL_KINDS by the parity test.
  c_backfill_kinds CONSTANT TEXT[] := ARRAY['derive_broker_dailies','derive_allocator_equity'];
  -- The largest watchdog threshold over c_backfill_kinds (see the header).
  c_backfill_ceiling CONSTANT INTERVAL := '30 minutes';
  -- Source: the `interval` default of main_worker.watchdog_loop (60.0 seconds).
  c_watchdog_interval CONSTANT INTERVAL := '60 seconds';
  -- Source: the request's own 60 second timeout (timeout_milliseconds := 60000 at
  -- each post below) plus dispatch headroom; the same boundary as the prober's
  -- in-flight grace in its cron-obs arm. A request younger than this may simply
  -- not have been answered yet, so it is not judged.
  c_inflight_grace CONSTANT INTERVAL := '120 seconds';
  -- Source: pg_net's documented retention of response rows (6 hours). Used only
  -- when the pg_net.ttl setting is unset or unreadable as an interval.
  c_pgnet_ttl_default CONSTANT INTERVAL := '6 hours';

  v_cs_last       TIMESTAMPTZ;
  v_cs_cause      TEXT;
  v_cs_gap        BIGINT;
  v_bf_last_claim TIMESTAMPTZ;
  v_bf_waiting    BOOLEAN;
  v_bf_stuck      BOOLEAN;
  v_bf_cause      TEXT;
  v_bf_gap        BIGINT;
  v_posts         BIGINT := 0;

  -- The delivery read (see the DELIVERY block below). Every variable is DECLAREd
  -- up front.
  v_obs_id        UUID;
  v_prev_at       TIMESTAMPTZ;
  v_prev_posts    JSONB;
  v_ttl           INTERVAL;
  v_del_checked   INTEGER := 0;
  v_del_failed    INTEGER := 0;
  v_del_unknown   INTEGER := 0;
  v_del_non2xx    INTEGER := 0;
  v_del_transport INTEGER := 0;
  v_del_noresp    INTEGER := 0;
  v_del_cause     TEXT;
  -- The failed entries of the previous row's posts, kind and subjects intact.
  -- Kept so a later change can re-post an episode whose own request failed.
  v_prev_failed   JSONB := '[]'::jsonb;
  -- The requests THIS tick's observer row records, {id, kind}: first the previous
  -- row's entries that were still inside the in-flight grace (carried forward so a
  -- later tick judges them), then the ones this tick posts.
  v_posts_meta    JSONB := '[]'::jsonb;

  -- The episode state (see the EPISODES block). P is the previous observer row's
  -- state, read with that row; C is derived from the two newest closed heartbeats.
  v_p_episode     JSONB;
  v_p_cohort      BOOLEAN := FALSE;
  v_p_cohort_at   TEXT;
  v_p_keys        TEXT[] := ARRAY[]::TEXT[];
  v_p_keys_at     TEXT;
  v_hb            RECORD;
  v_hb_n          INTEGER := 0;
  v_hb_new_failed BOOLEAN := FALSE;
  v_hb_new_ok     BOOLEAN := FALSE;
  v_hb_old_failed BOOLEAN := FALSE;
  v_hb_new_has    BOOLEAN := FALSE;
  v_hb_new_tags   TEXT[] := ARRAY[]::TEXT[];
  v_hb_old_tags   TEXT[] := ARRAY[]::TEXT[];
  v_open_tags     TEXT[] := ARRAY[]::TEXT[];
  v_failed_subj   TEXT[] := ARRAY[]::TEXT[];
  v_out_tags      TEXT[] := ARRAY[]::TEXT[];
  v_cleared       TEXT[] := ARRAY[]::TEXT[];
  v_keys_frozen   BOOLEAN := FALSE;
  v_post_key_out  BOOLEAN := FALSE;
  v_post_key_rec  BOOLEAN := FALSE;
  v_fold_cleared  BOOLEAN := FALSE;
  v_keys_gap      BIGINT;
  v_c_open        BOOLEAN := FALSE;
  v_prev_cohort_failed BOOLEAN := FALSE;
  v_post_cohort_out    BOOLEAN := FALSE;
  v_cohort_recovering  BOOLEAN := FALSE;
  v_cohort_gap    BIGINT;
  -- The state THIS tick writes. It starts as P and changes only where an episode
  -- opens, closes or is re-posted.
  v_n_cohort      BOOLEAN := FALSE;
  v_n_cohort_at   TEXT;
  v_n_keys        TEXT[] := ARRAY[]::TEXT[];
  v_n_keys_at     TEXT;

  -- The Vault + system_settings + pg_net read, copied from cron_sync_tick().
  v_key TEXT;
  v_cnt INTEGER;
  v_url TEXT;
  v_req BIGINT;
  -- ⛔ THE DESTINATION ALLOW-LIST, layer (b): exactly two origins, compared by
  --    EQUALITY and never by pattern, the same two the CHECK constraint on
  --    system_settings admits and the same two the other three ticks carry.
  c_allowed_origins CONSTANT TEXT[] := ARRAY['https://quantalyze-analytics-production.up.railway.app', 'http://127.0.0.1:9'];
BEGIN
  -- ----- DELIVERY: what became of the PREVIOUS tick's requests ----------
  -- net.http_post is fire-and-forget: the id it returns says a request was queued
  -- and nothing about whether anybody received it. Each tick therefore records
  -- the ids it posted in its own observer row (the UPDATE at the foot), and this
  -- tick joins the IMMEDIATELY previous observer row's ids to net._http_response
  -- and writes what it finds into ITS row. Read BEFORE this tick's INSERT, so the
  -- previous row is not this tick's own.
  SELECT r.completed_at,
         CASE WHEN jsonb_typeof(r.metadata -> 'posts') = 'array'
              THEN r.metadata -> 'posts' ELSE '[]'::jsonb END,
         r.metadata -> 'episode'
    INTO v_prev_at, v_prev_posts, v_p_episode
    FROM public.cron_runs r
   WHERE r.cron_name = 'ops_staleness_check'
     AND r.completed_at IS NOT NULL
   ORDER BY r.completed_at DESC, r.id DESC
   LIMIT 1;
  -- No previous row, or one written before this column existed, holds nothing to
  -- check: zero ids read as zero checked, never as a failure.
  v_prev_posts := COALESCE(v_prev_posts, '[]'::jsonb);

  -- The previous episode state, read defensively: an absent or malformed value is
  -- the EMPTY state, and a tag is admitted only in the writer's own shape (eight
  -- lowercase hex), at most 20, so nothing odd can reach a post body the route
  -- would answer with a 4xx.
  IF jsonb_typeof(v_p_episode) = 'object' THEN
    v_p_cohort := COALESCE((v_p_episode -> 'cohort') = 'true'::jsonb, FALSE);
    IF jsonb_typeof(v_p_episode -> 'cohort_opened_at') = 'string' THEN
      v_p_cohort_at := v_p_episode ->> 'cohort_opened_at';
    END IF;
    IF jsonb_typeof(v_p_episode -> 'keys') = 'array' THEN
      v_p_keys := ARRAY(SELECT DISTINCT k
                          FROM jsonb_array_elements_text(v_p_episode -> 'keys') AS k
                         WHERE k ~ '^[0-9a-f]{8}$'
                         ORDER BY k
                         LIMIT 20);
    END IF;
    IF jsonb_typeof(v_p_episode -> 'keys_opened_at') = 'string' THEN
      v_p_keys_at := v_p_episode ->> 'keys_opened_at';
    END IF;
  END IF;

  IF jsonb_array_length(v_prev_posts) > 0 THEN
    -- The retention window. An unset setting is NULL and falls back; an unreadable
    -- value raises a data_exception, which would end this function exactly as a
    -- failed delivery check would, so the fallback is taken inside a handler.
    BEGIN
      v_ttl := COALESCE(NULLIF(btrim(current_setting('pg_net.ttl', true)), '')::INTERVAL, c_pgnet_ttl_default);
    EXCEPTION WHEN data_exception THEN
      v_ttl := c_pgnet_ttl_default;
    END;

    -- ⛔ THE ONE NARROW HANDLER IN THIS FUNCTION. It guards the read of
    -- net._http_response and names exactly six conditions (a table that is
    -- absent, a schema that is absent, a privilege this role lacks, and a column
    -- or value this read can no longer parse after a pg_net change). It exists to
    -- protect the alarm's ability to POST: a delivery check that raised would end
    -- the tick before its own alerts left, so an unreadable response table is a
    -- named cause in this tick's row instead, and the prober reads that cause. It
    -- never wraps a post and never swallows anything else.
    -- Only id, status_code, timed_out, error_msg and created are named; the
    -- headers and content columns can carry the request's service key and are
    -- never selected.
    BEGIN
      WITH prev AS (
        SELECT e.elem, (e.elem ->> 'id')::BIGINT AS req_id
          FROM jsonb_array_elements(v_prev_posts) AS e(elem)
         WHERE (e.elem ->> 'id') ~ '^[0-9]{1,18}$'
      ), judged AS (
        SELECT p.elem,
               CASE
                 WHEN r.id IS NULL AND v_prev_at > now() - c_inflight_grace THEN 'pending'
                 WHEN r.id IS NULL AND v_prev_at < now() - v_ttl THEN 'unknown'
                 WHEN r.id IS NULL THEN 'no_response'
                 WHEN r.status_code BETWEEN 200 AND 299 AND r.timed_out IS NOT TRUE AND r.error_msg IS NULL THEN 'delivered'
                 WHEN r.status_code IS NOT NULL AND NOT (r.status_code BETWEEN 200 AND 299) THEN 'non_2xx'
                 ELSE 'transport_error'
               END AS state
          FROM prev p
          LEFT JOIN (SELECT n.id, n.status_code, n.timed_out, n.error_msg, n.created
                       FROM net._http_response n) r ON r.id = p.req_id
      )
      SELECT count(*) FILTER (WHERE j.state IN ('delivered', 'non_2xx', 'transport_error', 'no_response')),
             count(*) FILTER (WHERE j.state IN ('non_2xx', 'transport_error', 'no_response')),
             count(*) FILTER (WHERE j.state = 'unknown'),
             count(*) FILTER (WHERE j.state = 'non_2xx'),
             count(*) FILTER (WHERE j.state = 'transport_error'),
             count(*) FILTER (WHERE j.state = 'no_response'),
             COALESCE(jsonb_agg(j.elem) FILTER (WHERE j.state IN ('non_2xx', 'transport_error', 'no_response')), '[]'::jsonb),
             COALESCE(jsonb_agg(j.elem) FILTER (WHERE j.state = 'pending'), '[]'::jsonb)
        INTO v_del_checked, v_del_failed, v_del_unknown,
             v_del_non2xx, v_del_transport, v_del_noresp, v_prev_failed, v_posts_meta
        FROM judged j;

      -- First match in this order, so one cause names a tick that saw several.
      v_del_cause := CASE
                       WHEN v_del_non2xx > 0 THEN 'non_2xx'
                       WHEN v_del_transport > 0 THEN 'transport_error'
                       WHEN v_del_noresp > 0 THEN 'no_response'
                     END;
    EXCEPTION WHEN insufficient_privilege OR undefined_table OR invalid_schema_name OR undefined_column OR invalid_text_representation OR datatype_mismatch THEN
      v_del_cause := 'check_unreadable';
    END;
  END IF;

  -- ----- ARM 1: the cron_sync heartbeat --------------------------------
  -- Narrowed by cron_name, and by a CLOSED row: a heartbeat is a completed run.
  SELECT max(r.completed_at) INTO v_cs_last
    FROM public.cron_runs r
   WHERE r.cron_name = 'cron_sync'
     AND r.completed_at IS NOT NULL;

  -- ⛔ THE NULL LEG IS WRITTEN FIRST AND EXPLICITLY. An absent heartbeat is the
  -- LOUDEST signal (the sync has never run), and a bare interval comparison
  -- against NULL yields NULL, which every IF in plpgsql treats as FALSE, i.e.
  -- reports healthy. That silent-healthy shape is the defect class this phase
  -- exists to remove.
  IF v_cs_last IS NULL THEN
    v_cs_cause := 'never_ran';
  ELSIF v_cs_last < now() - c_cron_sync_ceiling THEN
    v_cs_cause := 'heartbeat_stale';
  END IF;

  -- A DURATION in whole minutes, null when the sync never ran.
  v_cs_gap := CASE
                WHEN v_cs_last IS NULL THEN NULL
                ELSE floor(extract(epoch FROM (now() - v_cs_last)) / 60)::BIGINT
              END;

  -- ----- ARM 2: the backfill queue -------------------------------------
  -- The newest claim over the backfill kinds, any status: a claim is the proof
  -- a worker is alive. Null when none was ever claimed.
  SELECT max(j.claimed_at) INTO v_bf_last_claim
    FROM public.compute_jobs j
   WHERE j.kind = ANY (c_backfill_kinds);

  -- An ELIGIBLE job is one the worker could claim now and has not, for longer
  -- than the ceiling. `done_pending_children` is waiting on a parent, not on a
  -- worker, so it is not eligible.
  SELECT EXISTS (
           SELECT 1
             FROM public.compute_jobs j
            WHERE j.kind = ANY (c_backfill_kinds)
              AND j.status IN ('pending', 'failed_retry')
              AND j.next_attempt_at <= now() - c_backfill_ceiling
         ) INTO v_bf_waiting;

  -- A running job past the ceiling PLUS one watchdog tick: the watchdog should
  -- already have reclaimed it.
  SELECT EXISTS (
           SELECT 1
             FROM public.compute_jobs j
            WHERE j.kind = ANY (c_backfill_kinds)
              AND j.status = 'running'
              AND j.claimed_at < now() - (c_backfill_ceiling + c_watchdog_interval)
         ) INTO v_bf_stuck;

  IF v_bf_waiting
     AND (v_bf_last_claim IS NULL OR v_bf_last_claim < now() - c_backfill_ceiling) THEN
    v_bf_cause := 'backfill_queue_stalled';
  ELSIF v_bf_stuck THEN
    v_bf_cause := 'backfill_running_stuck';
  END IF;

  v_bf_gap := CASE
                WHEN v_bf_last_claim IS NULL THEN NULL
                ELSE floor(extract(epoch FROM (now() - v_bf_last_claim)) / 60)::BIGINT
              END;

  -- ----- EPISODES: what the cron_sync heartbeats say about the run and its keys ----
  -- The state starts as the previous row's (P) and changes only where an episode
  -- opens, closes or is re-posted. It is decided HERE, before the observer INSERT,
  -- so the row carries the post-decision state; the posts themselves are made
  -- below, after the destination checks.
  -- Judged only while the heartbeat is present and fresh: never_ran and
  -- heartbeat_stale are the louder signals and post as before, carrying P.
  v_n_cohort    := v_p_cohort;
  v_n_cohort_at := v_p_cohort_at;
  v_n_keys      := v_p_keys;
  v_n_keys_at   := v_p_keys_at;

  IF v_cs_cause IS NULL THEN
    -- The two newest CLOSED heartbeats. `failed` and `ok` are TRUE only on an
    -- explicit run_failed of 1 or 0; an absent field reads NULL and is no
    -- information, never a confirmed failure and never a recovery.
    FOR v_hb IN
      SELECT COALESCE((r.metadata -> 'run_failed') = '1'::jsonb, FALSE) AS hb_failed,
             COALESCE((r.metadata -> 'run_failed') = '0'::jsonb, FALSE) AS hb_ok,
             COALESCE(jsonb_typeof(r.metadata -> 'non_ok_key_tags') = 'array', FALSE) AS hb_has_tags,
             CASE WHEN jsonb_typeof(r.metadata -> 'non_ok_key_tags') = 'array'
                  THEN ARRAY(SELECT DISTINCT t
                               FROM jsonb_array_elements_text(r.metadata -> 'non_ok_key_tags') AS t
                              WHERE t ~ '^[0-9a-f]{8}$'
                              ORDER BY t
                              LIMIT 20)
                  ELSE ARRAY[]::TEXT[]
             END AS hb_tags
        FROM public.cron_runs r
       WHERE r.cron_name = 'cron_sync'
         AND r.completed_at IS NOT NULL
       ORDER BY r.completed_at DESC, r.id DESC LIMIT 2
    LOOP
      v_hb_n := v_hb_n + 1;
      IF v_hb_n = 1 THEN
        v_hb_new_failed := v_hb.hb_failed;
        v_hb_new_ok     := v_hb.hb_ok;
        v_hb_new_has    := v_hb.hb_has_tags;
        v_hb_new_tags   := v_hb.hb_tags;
      ELSE
        v_hb_old_failed := v_hb.hb_failed;
        v_hb_old_tags   := v_hb.hb_tags;
      END IF;
    END LOOP;

    -- Was the previous tick's cohort outage post classified failed?
    SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(v_prev_failed) f WHERE f ->> 'kind' = 'cohort_outage')
      INTO v_prev_cohort_failed;

    -- ----- cohort level ------------------------------------------------
    -- Open while BOTH newest rows say the run failed.
    v_c_open := v_hb_new_failed AND v_hb_old_failed;
    -- Closes only on an explicit run_failed of 0 on the newest row.
    v_cohort_recovering := v_p_cohort AND NOT v_c_open AND v_hb_new_ok;
    v_n_cohort := v_c_open OR (v_p_cohort AND NOT v_cohort_recovering);
    -- Post once on opening; on a carried tick only when the last post was lost.
    v_post_cohort_out := v_c_open AND (NOT v_p_cohort OR v_prev_cohort_failed);

    IF v_c_open AND NOT v_p_cohort THEN
      v_n_cohort_at := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
    ELSIF NOT v_n_cohort THEN
      v_n_cohort_at := NULL;
    END IF;

    -- Minutes since the episode opened, for the recovered notice. The stored text
    -- is this function's own, but an unreadable value must not end the tick.
    IF v_cohort_recovering THEN
      BEGIN
        v_cohort_gap := floor(extract(epoch FROM (now() - v_p_cohort_at::TIMESTAMPTZ)) / 60)::BIGINT;
      EXCEPTION WHEN data_exception THEN
        v_cohort_gap := NULL;
      END;
    END IF;

    -- ----- key level ---------------------------------------------------
    -- While the cohort episode holds (open now, or open and not yet explicitly
    -- recovered) the key level is FROZEN: every key looks non-ok when the whole run
    -- fails, so a per-key page would be the same fault paged twice. State carried,
    -- nothing posted.
    v_keys_frozen := v_n_cohort;
    IF NOT v_keys_frozen THEN
      -- A tag is open when BOTH newest rows carry it. A row without the field
      -- contributes an empty set, so it opens nothing.
      v_open_tags := ARRAY(SELECT t FROM unnest(v_hb_new_tags) AS t
                            WHERE t = ANY (v_hb_old_tags)
                            ORDER BY t);

      -- The subjects of the previous tick's key_outage posts that were classified
      -- failed: those tags are re-posted even though they are carried.
      v_failed_subj := ARRAY(SELECT DISTINCT s
                               FROM jsonb_array_elements(v_prev_failed) AS f(elem),
                                    jsonb_array_elements_text(CASE WHEN jsonb_typeof(f.elem -> 'subjects') = 'array'
                                                                   THEN f.elem -> 'subjects' ELSE '[]'::jsonb END) AS s
                              WHERE f.elem ->> 'kind' = 'key_outage'
                              ORDER BY s);

      -- ONE outage post for the tags that are new, plus the carried ones whose
      -- own post was lost.
      v_out_tags := ARRAY(SELECT t FROM unnest(v_open_tags) AS t
                           WHERE NOT (t = ANY (v_p_keys))
                              OR t = ANY (v_failed_subj)
                           ORDER BY t);

      -- Tags the episode holds that the newest row no longer lists. Only a newest
      -- row that HAS the field AND says run_failed = 0 can clear anything: an
      -- aborted run writes no tags, and a failed run (run_failed = 1) can write an
      -- empty list because it synced nothing, which is no evidence that a key
      -- recovered. Unknown is not cleared.
      v_cleared := CASE WHEN v_hb_new_has AND v_hb_new_ok
                        THEN ARRAY(SELECT t FROM unnest(v_p_keys) AS t
                                    WHERE NOT (t = ANY (v_hb_new_tags))
                                    ORDER BY t)
                        ELSE ARRAY[]::TEXT[] END;

      -- ONE recovered post per tick for this source. When the cohort episode
      -- closes in this same tick, its recovered post carries the cleared tags and
      -- no separate key recovery is made: the alert window admits one recovery per
      -- source and drops a second one whatever cause it names, while the route
      -- answers 200 either way, so a second post would read as delivered and never
      -- be heard.
      v_fold_cleared := v_cohort_recovering;
      v_post_key_out := cardinality(v_out_tags) > 0;
      v_post_key_rec := cardinality(v_cleared) > 0 AND NOT v_fold_cleared;

      -- The state this tick writes: what was held, less what cleared, plus what is
      -- open now. Both sets are at most 20 (the writer's cap), so the post bodies
      -- stay inside the route's bound.
      v_n_keys := ARRAY(SELECT DISTINCT t FROM unnest(v_p_keys || v_open_tags) AS t
                         WHERE NOT (t = ANY (v_cleared))
                         ORDER BY t);
      IF cardinality(v_n_keys) = 0 THEN
        v_n_keys_at := NULL;
      ELSIF cardinality(v_p_keys) = 0 THEN
        v_n_keys_at := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
      END IF;

      -- Minutes since the key episode opened, for the recovered notice.
      IF v_post_key_rec THEN
        BEGIN
          v_keys_gap := floor(extract(epoch FROM (now() - v_p_keys_at::TIMESTAMPTZ)) / 60)::BIGINT;
        EXCEPTION WHEN data_exception THEN
          v_keys_gap := NULL;
        END;
      END IF;
    END IF;
  END IF;

  -- ----- THE OBSERVER'S OWN ROW, BEFORE any outbound call --------------
  -- The row carries the five delivery keys and the episode state on EVERY tick,
  -- a healthy one included. `posts` starts as the carried pending entries (empty when
  -- there are none): this tick's own ids exist only after the posts below, which the
  -- UPDATE at the foot adds to this same row.
  INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, error, metadata)
  VALUES (
    'ops_staleness_check',
    now(),
    now(),
    CASE WHEN v_cs_cause IS NOT NULL OR v_bf_cause IS NOT NULL OR v_del_cause IS NOT NULL
              OR v_n_cohort OR cardinality(v_n_keys) > 0 THEN 'error' ELSE 'ok' END,
    CASE
      WHEN v_cs_cause IS NOT NULL OR v_bf_cause IS NOT NULL OR v_del_cause IS NOT NULL
           OR v_n_cohort OR cardinality(v_n_keys) > 0
        THEN format('ops_staleness_check: cron_sync=%s backfill=%s delivery=%s episode=%s',
                    COALESCE(v_cs_cause, 'ok'), COALESCE(v_bf_cause, 'ok'), COALESCE(v_del_cause, 'ok'),
                    CASE WHEN v_n_cohort AND cardinality(v_n_keys) > 0 THEN 'cohort+keys'
                         WHEN v_n_cohort THEN 'cohort'
                         WHEN cardinality(v_n_keys) > 0 THEN 'keys'
                         ELSE 'ok' END)
      ELSE NULL
    END,
    jsonb_build_object(
      'cron_sync_cause', v_cs_cause,
      'cron_sync_gap_minutes', v_cs_gap,
      'backfill_cause', v_bf_cause,
      'backfill_gap_minutes', v_bf_gap,
      'posts', v_posts_meta,
      'delivery_checked', v_del_checked,
      'delivery_failed', v_del_failed,
      'delivery_unknown', v_del_unknown,
      'delivery_cause', v_del_cause,
      'episode', jsonb_build_object(
                   'cohort', v_n_cohort,
                   'cohort_opened_at', v_n_cohort_at,
                   'keys', to_jsonb(v_n_keys),
                   'keys_opened_at', v_n_keys_at
                 )
    )
  )
  RETURNING id INTO v_obs_id;

  -- No post of any kind is due: nothing to send, and the row already carries the carried
  -- pending entries, so a request still inside the grace is judged by a later tick.
  IF v_cs_cause IS NULL AND v_bf_cause IS NULL
     AND NOT v_post_cohort_out AND NOT v_cohort_recovering
     AND NOT v_post_key_rec AND NOT v_post_key_out THEN
    RETURN 0;
  END IF;

  -- ----- A page is due: resolve the key and the destination ------------
  -- THE VAULT READ — ONE statement, count and value off the SAME scan. Not
  -- `INTO STRICT`: STRICT would replace the by-name absent-key message with a
  -- generic P0002.
  SELECT count(*), max(decrypted_secret) INTO v_cnt, v_key
    FROM vault.decrypted_secrets
   WHERE name = 'analytics_service_key';
  IF v_cnt > 1 THEN
    RAISE EXCEPTION 'analytics_service_key is not unique in vault (% rows) — refusing to pick one', v_cnt;
  END IF;
  IF v_key IS NULL OR btrim(v_key, E' \t\r\n') = '' THEN
    RAISE EXCEPTION 'analytics_service_key missing from vault — refusing to send a null header';
  END IF;

  SELECT s.value INTO v_url
    FROM public.system_settings s
   WHERE s.key = 'analytics_service_url';
  IF v_url IS NULL OR v_url = '' THEN
    RAISE EXCEPTION 'analytics_service_url missing from system_settings — refusing to post to a null url';
  END IF;

  -- ⛔ AND IT MUST BE A DESTINATION THE ALLOW-LIST PERMITS (T-164.7-06, layer
  -- (b)). This re-test is the last thing between an admin-writable row and a
  -- live service key in an outbound header.
  --
  -- ⚠️ THE MESSAGE DOES NOT ECHO THE OFFENDING URL. RAISE text lands in the cron
  -- job-run row, the Postgres log and whatever ships those onward; echoing an
  -- attacker-chosen string writes their collector's hostname into every
  -- downstream reader. Name the SETTING, never its value (T-161.1-10).
  IF NOT (v_url = ANY (c_allowed_origins)) THEN
    RAISE EXCEPTION 'analytics_service_url in system_settings is not an allowed destination — refusing to post the analytics service key. The offending value is deliberately NOT echoed here; read it with an admin session. Allowed: exactly %', array_to_string(c_allowed_origins, ' or ');
  END IF;

  -- ⚠️ net.http_post is ASYNC. The BIGINT it returns is a REQUEST ID, not an HTTP
  -- status, and pg_net sends nothing until this transaction commits. NOTHING below
  -- swallows a post failure: if net.http_post is absent or errors, this function
  -- RAISES and the tick is red. Each request id is recorded in this tick's own
  -- observer row, and the NEXT tick reads that request's outcome from
  -- net._http_response into ITS observer row (the DELIVERY block above), so a
  -- request answered 401 or never answered is named there instead of reading as
  -- a green tick. A failed delivery never raises, and no RAISE may follow a post:
  -- it would discard this tick's own alerts and its observer row along with them.
  -- A refusal RAISE above this point still rolls the row back, and that absence
  -- is what the prober's cron-obs step reads.
  IF v_cs_cause IS NOT NULL THEN
    SELECT net.http_post(
             url := v_url || '/api/prober-cadence-alert',
             headers := jsonb_build_object(
                          'Content-Type', 'application/json',
                          'X-Service-Key', v_key
                        ),
             body := jsonb_build_object(
                       'cron_name', 'cron_sync',
                       'gap_minutes', v_cs_gap,
                       'ceiling', c_cron_sync_ceiling::text,
                       'detected_at', now(),
                       'cause', v_cs_cause
                     ),
             timeout_milliseconds := 60000
           ) INTO v_req;
    v_posts := v_posts + 1;
    v_posts_meta := v_posts_meta || jsonb_build_array(jsonb_build_object('id', v_req, 'kind', 'sync_stale'));
  END IF;

  IF v_bf_cause IS NOT NULL THEN
    SELECT net.http_post(
             url := v_url || '/api/prober-cadence-alert',
             headers := jsonb_build_object(
                          'Content-Type', 'application/json',
                          'X-Service-Key', v_key
                        ),
             body := jsonb_build_object(
                       'cron_name', 'backfill',
                       'gap_minutes', v_bf_gap,
                       'ceiling', c_backfill_ceiling::text,
                       'detected_at', now(),
                       'cause', v_bf_cause
                     ),
             timeout_milliseconds := 60000
           ) INTO v_req;
    v_posts := v_posts + 1;
    v_posts_meta := v_posts_meta || jsonb_build_array(jsonb_build_object('id', v_req, 'kind', 'backfill'));
  END IF;

  -- ----- the episode posts ---------------------------------------------
  -- Same route, same key, same destination as above. `event` tells the route which
  -- way to page (outage or recovered). The gap is minutes since the newest
  -- heartbeat for an outage and minutes since the episode opened for a recovery.
  IF v_post_cohort_out THEN
    SELECT net.http_post(
             url := v_url || '/api/prober-cadence-alert',
             headers := jsonb_build_object(
                          'Content-Type', 'application/json',
                          'X-Service-Key', v_key
                        ),
             body := jsonb_build_object(
                       'cron_name', 'cron_sync',
                       'gap_minutes', v_cs_gap,
                       'ceiling', c_cron_sync_ceiling::text,
                       'detected_at', now(),
                       'cause', 'run_failed',
                       'event', 'outage'
                     ),
             timeout_milliseconds := 60000
           ) INTO v_req;
    v_posts := v_posts + 1;
    v_posts_meta := v_posts_meta || jsonb_build_array(jsonb_build_object('id', v_req, 'kind', 'cohort_outage'));
  END IF;

  IF v_cohort_recovering THEN
    SELECT net.http_post(
             url := v_url || '/api/prober-cadence-alert',
             headers := jsonb_build_object(
                          'Content-Type', 'application/json',
                          'X-Service-Key', v_key
                        ),
             body := jsonb_build_object(
                       'cron_name', 'cron_sync',
                       'gap_minutes', v_cohort_gap,
                       'ceiling', c_cron_sync_ceiling::text,
                       'detected_at', now(),
                       'cause', 'recovered_from_run_failed',
                       'event', 'recovered'
                     )
                     || CASE WHEN v_fold_cleared AND cardinality(v_cleared) > 0
                             THEN jsonb_build_object('subjects', to_jsonb(v_cleared))
                             ELSE '{}'::jsonb END,
             timeout_milliseconds := 60000
           ) INTO v_req;
    v_posts := v_posts + 1;
    v_posts_meta := v_posts_meta || jsonb_build_array(
                      jsonb_build_object('id', v_req, 'kind', 'cohort_recovered')
                      || CASE WHEN v_fold_cleared AND cardinality(v_cleared) > 0
                              THEN jsonb_build_object('subjects', to_jsonb(v_cleared))
                              ELSE '{}'::jsonb END);
  END IF;

  -- Key level. `subjects` carries the tags (md5-8, never a raw id or label) as the
  -- route's own Sentry tag; the posts entry repeats them so the NEXT tick can
  -- re-post exactly the tags whose request was lost.
  IF v_post_key_rec THEN
    SELECT net.http_post(
             url := v_url || '/api/prober-cadence-alert',
             headers := jsonb_build_object(
                          'Content-Type', 'application/json',
                          'X-Service-Key', v_key
                        ),
             body := jsonb_build_object(
                       'cron_name', 'cron_sync',
                       'gap_minutes', v_keys_gap,
                       'ceiling', c_cron_sync_ceiling::text,
                       'detected_at', now(),
                       'cause', 'recovered_from_key_sync_failed',
                       'event', 'recovered',
                       'subjects', to_jsonb(v_cleared)
                     ),
             timeout_milliseconds := 60000
           ) INTO v_req;
    v_posts := v_posts + 1;
    v_posts_meta := v_posts_meta || jsonb_build_array(jsonb_build_object('id', v_req, 'kind', 'key_recovered'));
  END IF;

  IF v_post_key_out THEN
    SELECT net.http_post(
             url := v_url || '/api/prober-cadence-alert',
             headers := jsonb_build_object(
                          'Content-Type', 'application/json',
                          'X-Service-Key', v_key
                        ),
             body := jsonb_build_object(
                       'cron_name', 'cron_sync',
                       'gap_minutes', v_cs_gap,
                       'ceiling', c_cron_sync_ceiling::text,
                       'detected_at', now(),
                       'cause', 'key_sync_failed',
                       'event', 'outage',
                       'subjects', to_jsonb(v_out_tags)
                     ),
             timeout_milliseconds := 60000
           ) INTO v_req;
    v_posts := v_posts + 1;
    v_posts_meta := v_posts_meta || jsonb_build_array(
                      jsonb_build_object('id', v_req, 'kind', 'key_outage', 'subjects', to_jsonb(v_out_tags)));
  END IF;

  -- The ids this tick queued, into the row written above. Same transaction; the
  -- function's owner is exempt from the table's row security, as the INSERT above
  -- already relies on.
  UPDATE public.cron_runs SET metadata = metadata || jsonb_build_object('posts', v_posts_meta) WHERE id = v_obs_id;

  RETURN v_posts;
END
$ops$;

REVOKE ALL ON FUNCTION public.ops_staleness_check() FROM PUBLIC, anon, authenticated, service_role;
