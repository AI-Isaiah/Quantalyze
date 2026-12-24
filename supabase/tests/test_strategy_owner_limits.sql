-- Test: what the owner of a strategy may do on their own (Phase 305 ACCESSLOCK).
-- Guards migrations 20261224056010_reviewed_strategy_columns_locked.sql and
-- 20261224056020_approval_before_strategy_and_share.sql.
--
-- WHY THIS FILE EXISTS. A strategy is reviewed before it is published, and an account is approved before it
-- creates one. The pages and routes keep both rules. The database API answers the same user on its own
-- terms, so both rules have to hold there too. The KEEP arms hold every legitimate writer open.
--
-- THE TWENTY-FOUR ARMS, in the order they run (the mutation runner reads the arm that raised FIRST):
--   LOCK-PUBLISHED, LOCK-PENDING, KEEP-FORM, LOCK-CATEGORY, KEEP-RENEWAL, LOCK-ACCOUNT, KEEP-ARCHIVE, VERSION-REINSERT,
--   VERSION-RESUBMIT, VERSION-EDIT, KEEP-VERSION, INPUTS-CHANGED, KEEP-INPUTS, KEEP-DRAFT,
--   KEEP-SERVER, MEMBERS, APPROVE-CREATE, APPROVE-RPC, APPROVE-SHARE, APPROVE-RESTORE, KEEP-REVOKE,
--   APPROVE-BOTH, KEEP-APPROVED, KEEP-NO-USER. Each arm's heading says what it holds.
--
-- pgTAP is NOT installed (CLAUDE.md): plain PL/pgSQL with RAISE. One transaction, ending in ROLLBACK,
-- so nothing is left behind.
--
-- Usage: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_strategy_owner_limits.sql
--
-- Twin schema: scripts/mutation-runner/GRAMMAR.md.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/03-fixture-compute-jobs.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql","scripts/pg-lane/fixtures/28-fixture-profiles-privileged-columns.sql","scripts/pg-lane/fixtures/10-fixture-strategies-rls-baseline.sql","supabase/migrations/20260405061912_rls_policies.sql","scripts/pg-lane/fixtures/55-fixture-strategy-reviewed-columns.sql","supabase/migrations/20260710120000_strategy_keys.sql","supabase/migrations/20260827120000_strategy_shares_generation_model.sql","supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","supabase/migrations/20261224056020_approval_before_strategy_and_share.sql","supabase/migrations/20261224056040_approval_names_the_review_it_saw.sql"]}

BEGIN;

CREATE FUNCTION pg_temp.ol_user(p_role text, p_alloc text, p_mgr text, p_admin boolean) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_id, '00000000-0000-0000-0000-000000000000', 'test-ownerlimits-' || v_id || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name, email, role)
  VALUES (v_id, 'ownerlimits', 'test-ownerlimits-' || v_id || '@quantalyze.test', p_role)
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, display_name = EXCLUDED.display_name;
  UPDATE public.profiles SET allocator_status = p_alloc, manager_status = p_mgr, is_admin = p_admin WHERE id = v_id;
  RETURN v_id;
END
$f$;

CREATE FUNCTION pg_temp.ol_strategy(p_owner uuid, p_status text) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.strategies (user_id, name, status, strategy_types, subtypes, markets, supported_exchanges, source)
  VALUES (p_owner, 'ownerlimits strategy', p_status, '{}', '{}', '{}', ARRAY['binance'], 'csv')
  RETURNING id INTO v_id;
  RETURN v_id;
END
$f$;

-- Runs one statement as a signed-in user, or as the connecting role when p_sub is NULL. Returns 'ok:' and
-- the row count, or SQLSTATE and hint. The handler only assigns; it raises no arm.
CREATE FUNCTION pg_temp.ol_run(p_sub uuid, p_role text, p_sql text) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
  v_res  text;
  v_hint text;
  v_n    bigint;
BEGIN
  IF p_sub IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_sub::text, 'role', 'authenticated')::text, true);
  END IF;
  IF p_role IS NOT NULL THEN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
  END IF;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_res := 'ok:' || v_n;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    v_res := SQLSTATE || ':' || v_hint;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v_res;
END
$f$;
CREATE FUNCTION pg_temp.ol_key(p_owner uuid, p_exchange text, p_account text, p_server text, p_shares uuid) RETURNS uuid
LANGUAGE sql AS $f$
  INSERT INTO public.api_keys (user_id, exchange, label, api_key_encrypted, venue_account_id, venue_server, account_shared_with_api_key_id, account_share_kind)
  VALUES (p_owner, p_exchange, 'ownerlimits', 'x', p_account, p_server, p_shares, CASE WHEN p_shares IS NOT NULL THEN 'duplicate' END) RETURNING id
$f$;
CREATE FUNCTION pg_temp.ol_try(p_sub uuid, p_sql text) RETURNS text
LANGUAGE sql AS $f$ SELECT pg_temp.ol_run(p_sub, CASE WHEN p_sub IS NULL THEN NULL ELSE 'authenticated' END, p_sql) $f$;
CREATE FUNCTION pg_temp.ol_try_as_owner(p_sub uuid, p_sql text) RETURNS text
LANGUAGE sql AS $f$ SELECT pg_temp.ol_run(p_sub, NULL, p_sql) $f$;

-- The approving UPDATE of /api/admin/strategy-review, with the version the reviewer saw.
CREATE FUNCTION pg_temp.ol_approve(p_strategy uuid, p_seen uuid) RETURNS text
LANGUAGE sql AS $f$
  SELECT pg_temp.ol_run(NULL, NULL, format('UPDATE public.strategies SET status = ''published'', review_note = NULL WHERE id = %L AND status = ''pending_review'' AND review_version = %L', p_strategy, p_seen))
$f$;

-- The reviewed columns the owner could change after all. NULL when every one was refused by the lock.
CREATE FUNCTION pg_temp.ol_unlocked(p_owner uuid, p_strategy uuid) RETURNS text
LANGUAGE sql AS $f$
  SELECT string_agg(c.col || '=' || c.res, ', ' ORDER BY c.col)
    FROM (SELECT v.col, pg_temp.ol_try(p_owner, format('UPDATE public.strategies SET %I = %s WHERE id = %L', v.col, v.val, p_strategy)) AS res
            FROM (VALUES ('api_key_id', 'NULL'), ('asset_class', '''crypto'''), ('returns_denominator_config', '''{"a":1}'''),
                         ('start_date', '''2020-01-01'''), ('benchmark', '''ETH'''), ('avg_daily_turnover', '7'), ('name', '''other'''),
                         ('codename', '''other'''), ('source', '''okx'''), ('is_example', 'true'), ('disclosure_tier', '''institutional'''),
                         ('partner_tag', '''other''')) AS v(col, val)) c
   WHERE c.res <> '42501:strategy_reviewed_locked'
$f$;

DO $$
DECLARE
  u_manager   uuid := pg_temp.ol_user('manager', 'newbie', 'verified', false);
  u_allocator uuid := pg_temp.ol_user('allocator', 'verified', 'newbie', false);
  u_both      uuid := pg_temp.ol_user('both', 'verified', 'verified', false);
  u_half      uuid := pg_temp.ol_user('both', 'newbie', 'verified', false);
  u_admin     uuid := pg_temp.ol_user('manager', 'newbie', 'newbie', true);
  u_waiting   uuid := pg_temp.ol_user('manager', 'newbie', 'newbie', false);
  s_pub    uuid := pg_temp.ol_strategy(u_manager, 'published');
  s_pend   uuid := pg_temp.ol_strategy(u_manager, 'pending_review');
  s_ver    uuid := pg_temp.ol_strategy(u_manager, 'pending_review');
  s_arch   uuid := pg_temp.ol_strategy(u_manager, 'archived');
  s_draft  uuid := pg_temp.ol_strategy(u_manager, 'draft');
  s_wait_a uuid := pg_temp.ol_strategy(u_waiting, 'draft');
  s_wait_b uuid := pg_temp.ol_strategy(u_waiting, 'draft');
  s_wait_c uuid := pg_temp.ol_strategy(u_waiting, 'draft');
  c_new CONSTANT text := 'INSERT INTO public.strategies (user_id, name, status, strategy_types, subtypes, markets, supported_exchanges, source) VALUES (%L, ''ownerlimits new'', ''draft'', ''{}'', ''{}'', ''{}'', ''{binance}'', ''csv'')';
  k_linked uuid;
  k_same   uuid;
  k_shared uuid;
  k_mt5    uuid;
  v_key    uuid;
  v_seen   uuid;
  v_at     timestamptz;
  v_next   timestamptz;
  c_one    uuid;
  c_two    uuid;
  v_bad text;
  v_res text;
BEGIN
  INSERT INTO public.api_keys (user_id, exchange, label, api_key_encrypted) VALUES (u_manager, 'binance', 'ownerlimits', 'x') RETURNING id INTO k_linked;
  INSERT INTO public.discovery_categories (name, slug) VALUES ('ownerlimits one', 'ownerlimits-one') RETURNING id INTO c_one;
  INSERT INTO public.discovery_categories (name, slug) VALUES ('ownerlimits two', 'ownerlimits-two') RETURNING id INTO c_two;
  UPDATE public.strategies SET api_key_id = k_linked, category_id = c_one WHERE id IN (s_pub, s_pend);
  INSERT INTO public.strategy_shares (strategy_id, created_by) VALUES (s_wait_b, u_waiting), (s_wait_c, u_waiting);
  UPDATE public.strategy_shares SET revoked_at = now(), generation = generation + 1 WHERE strategy_id = s_wait_b;

  -- ===== ARM LOCK-PUBLISHED - the owner of a published strategy changes none of the reviewed columns =====
  -- RED-UNDER: let the owner edit one more column.
  -- RED-UNDER-M: {"arm":"LOCK-PUBLISHED","apply":[{"kind":"edit","file":"supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","find":"'draft_edited_at'];","replace":"'draft_edited_at', 'asset_class'];","occurrences":1}]}
  v_bad := pg_temp.ol_unlocked(u_manager, s_pub);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (LOCK-PUBLISHED): the owner of a published strategy could change: %', v_bad;
  END IF;

  -- ===== ARM LOCK-PENDING - nor does the owner of one that is in review =====
  -- RED-UNDER: lock published strategies only.
  -- RED-UNDER-M: {"arm":"LOCK-PENDING","apply":[{"kind":"edit","file":"supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","find":"OLD.status IN ('published', 'pending_review')","replace":"OLD.status IN ('published')","occurrences":1}]}
  v_bad := pg_temp.ol_unlocked(u_manager, s_pend);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (LOCK-PENDING): the owner of a strategy in review could change: %', v_bad;
  END IF;

  -- ===== ARM KEEP-FORM - the owner still saves the edit form and the ownership mark on a published strategy =====
  -- RED-UNDER: take one form field off the list.
  -- RED-UNDER-M: {"arm":"KEEP-FORM","apply":[{"kind":"edit","file":"supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","find":"'aum', ","replace":"","occurrences":1}]}
  v_res := pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET description = ''x'', category_id = %L, strategy_types = ''{a}'', subtypes = ''{a}'', markets = ''{a}'', supported_exchanges = ''{okx}'', leverage_range = ''1x'', aum = 5, max_capacity = 6, public_contact_email = ''a@b.test'', review_note = NULL, capital_ownership = ''own_capital'' WHERE id = %L', c_two, s_pub));
  IF v_res <> 'ok:1' THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-FORM): saving the edit form on a published strategy answered %, expected one row', v_res;
  END IF;

  -- ===== ARM LOCK-CATEGORY - nor does the owner empty the category, which would reopen the CSV classification =====
  -- RED-UNDER: drop the category condition.
  -- RED-UNDER-M: {"arm":"LOCK-CATEGORY","apply":[{"kind":"edit","file":"supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","find":"OR (OLD.category_id IS NOT NULL AND NEW.category_id IS NULL)","replace":"","occurrences":1}]}
  v_res := pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET category_id = NULL WHERE id = %L', s_pub))
        || ' ' || pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET category_id = NULL WHERE id = %L', s_pend));
  IF v_res <> '42501:strategy_reviewed_locked 42501:strategy_reviewed_locked' THEN
    RAISE EXCEPTION 'TEST FAILED (LOCK-CATEGORY): emptying the category of a published and of a pending strategy answered %, expected two refusals', v_res;
  END IF;

  -- ===== ARM KEEP-RENEWAL - an expired key is replaced by a new key of the same account, without archiving =====
  -- The same stored account id, then a key marked as sharing that account, then back to the key it is marked against.
  -- RED-UNDER: drop the renewal exception.
  -- RED-UNDER-M: {"arm":"KEEP-RENEWAL","apply":[{"kind":"edit","file":"supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","find":"v_owner_may := v_owner_may || 'api_key_id'::text;","replace":"NULL;","occurrences":1}]}
  -- The old key is disconnected: one owner has one connected key per account.
  UPDATE public.api_keys SET venue_account_id = 'acct-1', is_active = false, disconnected_at = now() WHERE id = k_linked;
  k_same   := pg_temp.ol_key(u_manager, 'binance', 'acct-1', NULL, NULL);
  k_shared := pg_temp.ol_key(u_manager, 'binance', NULL, NULL, k_same);
  v_res := '';
  FOREACH v_key IN ARRAY ARRAY[k_same, k_shared, k_same] LOOP
    v_res := v_res || pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET api_key_id = %L WHERE id = %L', v_key, s_pub))
          || ' ' || pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET api_key_id = %L WHERE id = %L', v_key, s_pend)) || ' ';
  END LOOP;
  IF v_res <> repeat('ok:1 ', 6) THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-RENEWAL): linking a new key of the same account to a published and to a pending strategy answered %, expected one row each', v_res;
  END IF;

  -- ===== ARM LOCK-ACCOUNT - a key of another account, or of one the server does not know, is refused =====
  -- Another account, an unknown one, the same id on another exchange; for MT5 the same login on
  -- another broker server and on an unknown one.
  -- RED-UNDER: accept any key of the same exchange.
  -- RED-UNDER-M: {"arm":"LOCK-ACCOUNT","apply":[{"kind":"edit","file":"supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","find":"OR (n.venue_account_id = o.venue_account_id\n                AND (n.exchange <> 'mt5' OR n.venue_server = o.venue_server))","replace":"OR true","occurrences":1}]}
  k_mt5 := pg_temp.ol_key(u_manager, 'mt5', '1001', 'broker-a', NULL);
  UPDATE public.strategies SET api_key_id = k_mt5 WHERE id = s_pend;
  SELECT string_agg(r.res, ' ') INTO v_res FROM (
    SELECT pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET api_key_id = %L WHERE id = %L', t.k, t.s)) AS res
      FROM (VALUES (pg_temp.ol_key(u_manager, 'binance', 'acct-2', NULL, NULL), s_pub),
                   (pg_temp.ol_key(u_manager, 'binance', NULL, NULL, NULL), s_pub),
                   (pg_temp.ol_key(u_manager, 'okx', 'acct-1', NULL, NULL), s_pub),
                   (pg_temp.ol_key(u_manager, 'mt5', '1001', 'broker-b', NULL), s_pend),
                   (pg_temp.ol_key(u_manager, 'mt5', '1001', NULL, NULL), s_pend)) AS t(k, s)) r
   WHERE r.res <> '42501:strategy_reviewed_locked';
  IF v_res IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (LOCK-ACCOUNT): linking a key of another account answered %, expected five refusals', v_res;
  END IF;
  UPDATE public.strategies SET api_key_id = k_linked WHERE id IN (s_pub, s_pend);

  -- ===== ARM KEEP-ARCHIVE - archive, change, submit again is open: the way to change a locked column =====
  -- RED-UNDER: lock archived strategies too.
  -- RED-UNDER-M: {"arm":"KEEP-ARCHIVE","apply":[{"kind":"edit","file":"supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","find":"OLD.status IN ('published', 'pending_review')","replace":"OLD.status IN ('published', 'pending_review', 'archived')","occurrences":1}]}
  v_res := pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET status = ''archived'', review_note = NULL WHERE id = %L', s_pub))
        || ' ' || pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET asset_class = ''crypto'', api_key_id = NULL WHERE id = %L', s_pub))
        || ' ' || pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET status = ''pending_review'' WHERE id = %L', s_pub));
  IF v_res <> 'ok:1 ok:1 ok:1' THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-ARCHIVE): archive, change and submit again answered %, expected one row each', v_res;
  END IF;

  -- ===== ARM VERSION-REINSERT - an approval never meets another strategy that took the same id =====
  -- RED-UNDER: keep the version the caller inserts.
  -- RED-UNDER-M: {"arm":"VERSION-REINSERT","apply":[{"kind":"edit","file":"supabase/migrations/20261224056040_approval_names_the_review_it_saw.sql","find":"  ELSE\n    NEW.review_version := gen_random_uuid();","replace":"  ELSIF TG_OP = 'UPDATE' THEN\n    NEW.review_version := gen_random_uuid();","occurrences":1}]}
  -- The owner may choose the id and send the old version along (only this test can know it).
  SELECT review_version INTO v_seen FROM public.strategies WHERE id = s_ver;
  v_res := pg_temp.ol_try(u_manager, format('DELETE FROM public.strategies WHERE id = %L', s_ver))
        || ' ' || pg_temp.ol_try(u_manager, format('INSERT INTO public.strategies (id, user_id, name, status, strategy_types, subtypes, markets, supported_exchanges, source, review_version) VALUES (%L, %L, ''ownerlimits other'', ''pending_review'', ''{}'', ''{}'', ''{}'', ''{binance}'', ''csv'', %L)', s_ver, u_manager, v_seen))
        || ' ' || pg_temp.ol_approve(s_ver, v_seen);
  IF v_res <> 'ok:1 ok:1 ok:0' THEN
    RAISE EXCEPTION 'TEST FAILED (VERSION-REINSERT): delete, insert with the same id and approve with the version of the old one answered %, expected the approval to find no row', v_res;
  END IF;

  -- ===== ARM VERSION-RESUBMIT - nor one that was withdrawn, changed and submitted again =====
  -- RED-UNDER: draw no new version when a strategy enters review.
  -- RED-UNDER-M: {"arm":"VERSION-RESUBMIT","apply":[{"kind":"edit","file":"supabase/migrations/20261224056040_approval_names_the_review_it_saw.sql","find":"NEW.status = 'pending_review'\n","replace":"FALSE\n","occurrences":1}]}
  SELECT review_version INTO v_seen FROM public.strategies WHERE id = s_ver;
  v_res := pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET status = ''archived'' WHERE id = %L', s_ver))
        || ' ' || pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET asset_class = ''crypto'' WHERE id = %L', s_ver))
        || ' ' || pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET status = ''pending_review'', review_version = %L WHERE id = %L', v_seen, s_ver))
        || ' ' || pg_temp.ol_approve(s_ver, v_seen);
  IF v_res <> 'ok:1 ok:1 ok:1 ok:0' THEN
    RAISE EXCEPTION 'TEST FAILED (VERSION-RESUBMIT): withdraw, change, submit again and approve with the old version answered %, expected the approval to find no row', v_res;
  END IF;

  -- ===== ARM VERSION-EDIT - nor one that was edited while it was in review =====
  -- RED-UNDER: draw a new version only when the status changes.
  -- RED-UNDER-M: {"arm":"VERSION-EDIT","apply":[{"kind":"edit","file":"supabase/migrations/20261224056040_approval_names_the_review_it_saw.sql","find":"v_new - c_not_reviewed IS DISTINCT FROM v_old - c_not_reviewed","replace":"NEW.status IS DISTINCT FROM OLD.status","occurrences":1}]}
  SELECT review_version INTO v_seen FROM public.strategies WHERE id = s_ver;
  v_res := pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET description = ''another text'' WHERE id = %L', s_ver))
        || ' ' || pg_temp.ol_approve(s_ver, v_seen);
  IF v_res <> 'ok:1 ok:0' THEN
    RAISE EXCEPTION 'TEST FAILED (VERSION-EDIT): edit the text and approve with the version from before answered %, expected the approval to find no row', v_res;
  END IF;

  -- ===== ARM KEEP-VERSION - the bookkeeping of a job is no change: the approval goes through =====
  -- RED-UNDER: count the fingerprint as content.
  -- RED-UNDER-M: {"arm":"KEEP-VERSION","apply":[{"kind":"edit","file":"supabase/migrations/20261224056040_approval_names_the_review_it_saw.sql","find":"'fingerprint', ","replace":"","occurrences":1}]}
  SELECT review_version INTO v_seen FROM public.strategies WHERE id = s_ver;
  v_res := pg_temp.ol_try(NULL, format('UPDATE public.strategies SET fingerprint = ''{"version":1}'' WHERE id = %L', s_ver))
        || ' ' || pg_temp.ol_approve(s_ver, v_seen);
  IF v_res <> 'ok:1 ok:1' THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-VERSION): a job stored the fingerprint and the approval with the version from before answered %, expected one row each', v_res;
  END IF;

  -- ===== ARM INPUTS-CHANGED - a change of what the figures are computed from is stamped, whatever the owner sends =====
  -- RED-UNDER: forget the return basis.
  -- RED-UNDER-M: {"arm":"INPUTS-CHANGED","apply":[{"kind":"edit","file":"supabase/migrations/20261224056040_approval_names_the_review_it_saw.sql","find":"      OR v_new -> 'returns_denominator_config' IS DISTINCT FROM v_old -> 'returns_denominator_config'\n","replace":"","occurrences":1}]}
  v_bad := NULL;
  v_at := '2001-01-01';
  FOREACH v_res IN ARRAY ARRAY['asset_class = ''crypto''', 'returns_denominator_config = ''{"a":1}''', format('api_key_id = %L', k_linked)] LOOP
    PERFORM pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET %s, figures_inputs_changed_at = ''2000-01-01'' WHERE id = %L', v_res, s_arch));
    SELECT figures_inputs_changed_at INTO v_next FROM public.strategies WHERE id = s_arch;
    IF v_next IS NULL OR v_next <= v_at THEN
      v_bad := concat_ws(', ', v_bad, v_res);
    END IF;
    v_at := COALESCE(v_next, v_at);
  END LOOP;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (INPUTS-CHANGED): no new figures_inputs_changed_at after: %', v_bad;
  END IF;

  -- ===== ARM KEEP-INPUTS - a text edit and the removal of a key change no figure =====
  -- RED-UNDER: count the removal of the key.
  -- RED-UNDER-M: {"arm":"KEEP-INPUTS","apply":[{"kind":"edit","file":"supabase/migrations/20261224056040_approval_names_the_review_it_saw.sql","find":"v_new ->> 'api_key_id' IS NOT NULL AND ","replace":"","occurrences":1}]}
  v_res := pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET description = ''x'' WHERE id = %L', s_arch))
        || ' ' || pg_temp.ol_try(NULL, format('UPDATE public.strategies SET api_key_id = NULL WHERE id = %L', s_arch));
  SELECT figures_inputs_changed_at INTO v_next FROM public.strategies WHERE id = s_arch;
  IF v_res <> 'ok:1 ok:1' OR v_next IS DISTINCT FROM v_at THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-INPUTS): a text edit and a key removal answered % and moved figures_inputs_changed_at from % to %', v_res, v_at, v_next;
  END IF;

  -- ===== ARM KEEP-DRAFT - a draft stays open: the wizard and the key card write it as the owner =====
  -- RED-UNDER: lock drafts too.
  -- RED-UNDER-M: {"arm":"KEEP-DRAFT","apply":[{"kind":"edit","file":"supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","find":"OLD.status IN ('published', 'pending_review')\n     AND","replace":"OLD.status IN ('published', 'pending_review', 'draft')\n     AND","occurrences":1}]}
  v_res := pg_temp.ol_try(u_manager, format('UPDATE public.strategies SET asset_class = ''crypto'', name = ''n2'' WHERE id = %L', s_draft));
  IF v_res <> 'ok:1' THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-DRAFT): changing a draft answered %, expected one row', v_res;
  END IF;

  -- ===== ARM KEEP-SERVER - server code is not limited: review, key removal, nightly jobs, erasure =====
  -- RED-UNDER: let the role check miss this arm's write.
  -- RED-UNDER-M: {"arm":"KEEP-SERVER","apply":[{"kind":"edit","file":"supabase/migrations/20261224056010_reviewed_strategy_columns_locked.sql","find":"IF current_user NOT IN ('authenticated', 'anon') THEN","replace":"IF current_user NOT IN ('authenticated', 'anon') AND NEW.name <> 'n3' THEN","occurrences":1}]}
  v_res := pg_temp.ol_try(NULL, format('UPDATE public.strategies SET asset_class = ''traditional'', name = ''n3'', start_date = ''2025-01-01'' WHERE id = %L', s_pend));
  IF v_res <> 'ok:1' THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-SERVER): a server write on a strategy in review answered %, expected one row', v_res;
  END IF;

  -- ===== ARM MEMBERS - the owner reads the member keys of a composite and writes none =====
  -- RED-UNDER: GRANT INSERT on the table TO authenticated.
  -- RED-UNDER-M: {"arm":"MEMBERS","apply":[{"kind":"sql","stmt":"GRANT INSERT ON TABLE public.strategy_keys TO authenticated"}]}
  IF has_any_column_privilege('authenticated', 'public.strategy_keys', 'INSERT, UPDATE')
     OR has_table_privilege('authenticated', 'public.strategy_keys', 'DELETE')
     OR NOT has_table_privilege('authenticated', 'public.strategy_keys', 'SELECT') THEN
    RAISE EXCEPTION 'TEST FAILED (MEMBERS): authenticated must hold SELECT and no write privilege on public.strategy_keys';
  END IF;

  -- ===== ARM APPROVE-CREATE - an account that waits for approval creates no strategy =====
  -- RED-UNDER: drop the trigger on strategies.
  -- RED-UNDER-M: {"arm":"APPROVE-CREATE","apply":[{"kind":"sql","stmt":"DROP TRIGGER strategies_require_approved_caller ON public.strategies"}]}
  v_res := pg_temp.ol_try(u_waiting, format(c_new, u_waiting));
  IF v_res <> '42501:account_not_approved' THEN
    RAISE EXCEPTION 'TEST FAILED (APPROVE-CREATE): an account that waits for approval created a strategy: %, expected 42501:account_not_approved', v_res;
  END IF;

  -- ===== ARM APPROVE-RPC - nor through a function that runs with its owner rights =====
  -- RED-UNDER: look at the role instead of the signed-in user.
  -- RED-UNDER-M: {"arm":"APPROVE-RPC","apply":[{"kind":"edit","file":"supabase/migrations/20261224056020_approval_before_strategy_and_share.sql","find":"IF v_caller IS NOT NULL\n","replace":"IF current_setting('role') = 'authenticated'\n","occurrences":1}]}
  -- finalize_csv_strategy_with_returns inserts as its owner while the session still names the caller.
  v_res := pg_temp.ol_try_as_owner(u_waiting, format(c_new, u_waiting));
  IF v_res <> '42501:account_not_approved' THEN
    RAISE EXCEPTION 'TEST FAILED (APPROVE-RPC): an owner-rights insert for an account that waits for approval answered %, expected 42501:account_not_approved', v_res;
  END IF;

  -- ===== ARM APPROVE-SHARE - nor a share link for a strategy it already has =====
  -- RED-UNDER: drop the trigger on strategy_shares.
  -- RED-UNDER-M: {"arm":"APPROVE-SHARE","apply":[{"kind":"sql","stmt":"DROP TRIGGER strategy_shares_require_approved_caller ON public.strategy_shares"}]}
  v_res := pg_temp.ol_try(u_waiting, format('SELECT * FROM public.create_strategy_share(%L)', s_wait_a));
  IF v_res <> '42501:account_not_approved' THEN
    RAISE EXCEPTION 'TEST FAILED (APPROVE-SHARE): an account that waits for approval created a share link: %, expected 42501:account_not_approved', v_res;
  END IF;

  -- ===== ARM APPROVE-RESTORE - nor does it switch a revoked link on again =====
  -- RED-UNDER: recreate the trigger for INSERT only.
  -- RED-UNDER-M: {"arm":"APPROVE-RESTORE","apply":[{"kind":"sql","stmt":"DROP TRIGGER strategy_shares_require_approved_caller ON public.strategy_shares"},{"kind":"sql","stmt":"CREATE TRIGGER strategy_shares_require_approved_caller BEFORE INSERT ON public.strategy_shares FOR EACH ROW EXECUTE FUNCTION public.require_approved_caller()"}]}
  v_res := pg_temp.ol_try(u_waiting, format('UPDATE public.strategy_shares SET revoked_at = NULL WHERE strategy_id = %L', s_wait_b));
  IF v_res <> '42501:account_not_approved' THEN
    RAISE EXCEPTION 'TEST FAILED (APPROVE-RESTORE): an account that waits for approval switched a revoked link on: %, expected 42501:account_not_approved', v_res;
  END IF;

  -- ===== ARM KEEP-REVOKE - it still revokes a link =====
  -- RED-UNDER: check approval on every change of revoked_at.
  -- RED-UNDER-M: {"arm":"KEEP-REVOKE","apply":[{"kind":"edit","file":"supabase/migrations/20261224056020_approval_before_strategy_and_share.sql","find":"FOR EACH ROW WHEN (NEW.revoked_at IS NULL) EXECUTE","replace":"FOR EACH ROW EXECUTE","occurrences":1}]}
  v_res := pg_temp.ol_try(u_waiting, format('SELECT * FROM public.revoke_strategy_share(%L)', s_wait_c));
  IF v_res <> 'ok:1' THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-REVOKE): an account that waits for approval could not revoke its link (%)', v_res;
  END IF;

  -- ===== ARM APPROVE-BOTH - the role `both` needs both approvals =====
  -- RED-UNDER: accept either approval for `both`.
  -- RED-UNDER-M: {"arm":"APPROVE-BOTH","apply":[{"kind":"edit","file":"supabase/migrations/20261224056020_approval_before_strategy_and_share.sql","find":"p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status","replace":"p.role = 'both' AND p.allocator_status = 'verified' OR p.manager_status","occurrences":1}]}
  v_res := pg_temp.ol_try(u_half, format(c_new, u_half));
  IF v_res <> '42501:account_not_approved' THEN
    RAISE EXCEPTION 'TEST FAILED (APPROVE-BOTH): a `both` account with one approval created a strategy: %, expected 42501:account_not_approved', v_res;
  END IF;

  -- ===== ARM KEEP-APPROVED - an admin and every approved role still create =====
  -- RED-UNDER: forget the admin.
  -- RED-UNDER-M: {"arm":"KEEP-APPROVED","apply":[{"kind":"edit","file":"supabase/migrations/20261224056020_approval_before_strategy_and_share.sql","find":"(p.is_admin\n               OR (p.role","replace":"(FALSE\n               OR (p.role","occurrences":1}]}
  SELECT string_agg(x.who || '=' || x.res, ', ' ORDER BY x.who) INTO v_bad
    FROM (SELECT w.who, pg_temp.ol_try(w.id, format(c_new, w.id)) AS res
            FROM (VALUES ('admin', u_admin), ('allocator', u_allocator), ('both', u_both), ('manager', u_manager)) AS w(who, id)) x
   WHERE x.res <> 'ok:1';
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-APPROVED): an approved account could not create a strategy: %', v_bad;
  END IF;

  -- ===== ARM KEEP-NO-USER - a session with no signed-in user is not limited: admin import, service role =====
  -- RED-UNDER: require a caller always.
  -- RED-UNDER-M: {"arm":"KEEP-NO-USER","apply":[{"kind":"edit","file":"supabase/migrations/20261224056020_approval_before_strategy_and_share.sql","find":"IF v_caller IS NOT NULL\n     AND NOT","replace":"IF (v_caller IS NOT NULL OR to_jsonb(NEW) ->> 'name' = 'ownerlimits new')\n     AND NOT","occurrences":1}]}
  v_res := pg_temp.ol_try(NULL, format(c_new, u_waiting));
  IF v_res <> 'ok:1' THEN
    RAISE EXCEPTION 'TEST FAILED (KEEP-NO-USER): a server insert for an account that waits for approval answered %, expected one row', v_res;
  END IF;

  RAISE NOTICE 'ALL 24 ARMS EXECUTED (LOCK-PUBLISHED, LOCK-PENDING, KEEP-FORM, LOCK-CATEGORY, KEEP-RENEWAL, LOCK-ACCOUNT, KEEP-ARCHIVE, VERSION-REINSERT, VERSION-RESUBMIT, VERSION-EDIT, KEEP-VERSION, INPUTS-CHANGED, KEEP-INPUTS, KEEP-DRAFT, KEEP-SERVER, MEMBERS, APPROVE-CREATE, APPROVE-RPC, APPROVE-SHARE, APPROVE-RESTORE, KEEP-REVOKE, APPROVE-BOTH, KEEP-APPROVED, KEEP-NO-USER)';
END $$;

ROLLBACK;
