-- Test: a trade written for a user whose account was erased is not stored (Phase 308 TRUEPANELS).
-- Guards migration 20261224058900_drop_erased_strategy_write.sql.
--
-- WHY THIS FILE EXISTS. The worker writes trades with no user involved, and a job can still run while
-- an account is erased. The rule sits on the table, so it holds for every writer.
--
-- THE 4 ARMS: TE-INSERT (a batch for an erased owner leaves no row, another owner's stays), TE-UPSERT
-- (an upsert does not write into an existing row of an erased owner), TE-LOCK (a write locks its owner's
-- profiles row, which orders it against sanitize_user), TE-ACL (nobody but the owner may call the function).
--
-- pgTAP is NOT installed (CLAUDE.md): plain PL/pgSQL with RAISE. One transaction, ending in ROLLBACK,
-- so nothing is left behind.
--
-- Usage: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_trades_erased_owner.sql
--
-- Twin schema: scripts/mutation-runner/GRAMMAR.md.
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/02-fixture-sanitize-tables.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/58-fixture-trades-fill-columns.sql","supabase/migrations/20261224058900_drop_erased_strategy_write.sql"]}

BEGIN;

-- A user with one strategy; answers the strategy. Plain INSERTs: an ON CONFLICT DO UPDATE would lock the profiles row.
CREATE FUNCTION pg_temp.te_strategy(p_user uuid) RETURNS uuid
LANGUAGE plpgsql AS $f$
DECLARE
  v_s uuid;
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (p_user, '00000000-0000-0000-0000-000000000000', 'test-tradeserased-' || p_user || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name)
  SELECT p_user, 'trades erased ' || p_user WHERE NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user);
  INSERT INTO public.strategies (user_id, name, status, strategy_types, subtypes, markets, supported_exchanges)
  VALUES (p_user, 'trades erased', 'published', '{}', '{}', '{}', ARRAY['bybit']) RETURNING id INTO v_s;
  RETURN v_s;
END
$f$;

-- The worker's write: a batch of fills, as an upsert that also updates when p_update says so.
CREATE FUNCTION pg_temp.te_write(p_s uuid, p_fills text[], p_update boolean) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  IF p_update THEN
    INSERT INTO public.trades (strategy_id, exchange, symbol, side, price, quantity, "timestamp", is_fill, exchange_order_id, exchange_fill_id, raw_data)
    SELECT p_s, 'bybit', 'BTCUSDT', 'buy', 1, 1, now(), true, 'order', f, '{"id":"1"}' FROM unnest(p_fills) AS f
    ON CONFLICT (strategy_id, exchange, exchange_fill_id) DO UPDATE SET raw_data = EXCLUDED.raw_data, exchange_order_id = EXCLUDED.exchange_order_id;
  ELSE
    INSERT INTO public.trades (strategy_id, exchange, symbol, side, price, quantity, "timestamp", is_fill, exchange_order_id, exchange_fill_id, raw_data)
    SELECT p_s, 'bybit', 'BTCUSDT', 'buy', 1, 1, now(), true, 'order', f, '{"id":"1"}' FROM unnest(p_fills) AS f
    ON CONFLICT (strategy_id, exchange, exchange_fill_id) DO NOTHING;
  END IF;
END
$f$;

DO $$
DECLARE
  u_gone  uuid := gen_random_uuid();
  u_stays uuid := gen_random_uuid();
  u_lock  uuid := gen_random_uuid();
  s_gone  uuid := pg_temp.te_strategy(u_gone);
  s_stays uuid := pg_temp.te_strategy(u_stays);
  s_lock  uuid := pg_temp.te_strategy(u_lock);
  v_n     integer;
  v_m     integer;
  v_a     text;
  v_b     text;
BEGIN
  -- One stored fill each, then the ban sanitize_user sets and the blanked fields it leaves.
  PERFORM pg_temp.te_write(s_gone, ARRAY['kept'], false);
  PERFORM pg_temp.te_write(s_stays, ARRAY['kept'], false);
  UPDATE auth.users SET banned_until = '9999-12-31 00:00:00+00'::timestamptz WHERE id = u_gone;
  UPDATE public.trades SET raw_data = NULL, exchange_order_id = NULL WHERE strategy_id = s_gone;

  -- ===== ARM TE-INSERT - a batch for an erased owner leaves no row, another owner's stays =====
  -- RED-UNDER: remove the trigger from trades.
  -- RED-UNDER-M: {"arm": "TE-INSERT", "apply": [{"kind": "sql", "stmt": "DROP TRIGGER trades_drop_erased ON public.trades"}]}
  PERFORM pg_temp.te_write(s_gone, ARRAY['new-1', 'new-2'], false);
  PERFORM pg_temp.te_write(s_stays, ARRAY['new-1', 'new-2'], false);
  SELECT count(*) INTO v_n FROM public.trades WHERE strategy_id = s_gone;
  SELECT count(*) INTO v_m FROM public.trades WHERE strategy_id = s_stays;
  IF v_n <> 1 OR v_m <> 3 THEN
    RAISE EXCEPTION 'TEST FAILED (TE-INSERT): after a batch of 2 the erased owner has % trades (expected 1) and the other owner % (expected 3)', v_n, v_m;
  END IF;

  -- ===== ARM TE-UPSERT - an upsert does not write into an existing row of an erased owner =====
  -- RED-UNDER: let a write pass when the row already exists.
  -- RED-UNDER-M: {"arm": "TE-UPSERT", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058900_drop_erased_strategy_write.sql", "find": "    RETURN NULL;\n  END IF;\n  RETURN NEW;", "replace": "    IF NOT EXISTS (SELECT 1 FROM trades WHERE strategy_id = NEW.strategy_id AND exchange_fill_id = NEW.exchange_fill_id) THEN RETURN NULL; END IF;\n  END IF;\n  RETURN NEW;", "occurrences": 1}]}
  PERFORM pg_temp.te_write(s_gone, ARRAY['kept'], true);
  PERFORM pg_temp.te_write(s_stays, ARRAY['kept'], true);
  SELECT count(*) INTO v_n FROM public.trades WHERE strategy_id = s_gone AND (raw_data IS NOT NULL OR exchange_order_id IS NOT NULL);
  SELECT count(*) INTO v_m FROM public.trades WHERE strategy_id = s_stays AND raw_data IS NOT NULL;
  IF v_n <> 0 OR v_m <> 3 THEN
    RAISE EXCEPTION 'TEST FAILED (TE-UPSERT): an upsert wrote into % rows of the erased owner (expected 0); the other owner has % rows with a payload (expected 3)', v_n, v_m;
  END IF;

  -- ===== ARM TE-LOCK - a write locks its owner's profiles row =====
  -- Without the lock a write still open while sanitize_user runs is invisible to it and commits afterwards. One session
  -- cannot show the wait, so the arm reads the lock: xmax of the profiles row changes with the write. The strategy's
  -- foreign key has locked the row in this transaction already, so the write runs in a subtransaction, whose lock is a
  -- new one. xmax cannot tell the strength, and FOR KEY SHARE does not conflict with sanitize_user's update, so the arm
  -- also reads that the body, comments stripped, says FOR SHARE.
  -- RED-UNDER: remove FOR SHARE from the trigger's read.
  -- RED-UNDER-M: {"arm": "TE-LOCK", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058900_drop_erased_strategy_write.sql", "find": "WHERE id = v_owner FOR SHARE;", "replace": "WHERE id = v_owner;", "occurrences": 1}]}
  SELECT xmax::text INTO v_a FROM public.profiles WHERE id = u_lock;
  BEGIN
    PERFORM pg_temp.te_write(s_lock, ARRAY['one'], false);
  EXCEPTION WHEN division_by_zero THEN RAISE;  -- only there to open a subtransaction
  END;
  SELECT xmax::text INTO v_b FROM public.profiles WHERE id = u_lock;
  SELECT count(*) INTO v_n FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.drop_erased_strategy_write()')
     AND position('FOR SHARE;' IN regexp_replace(p.prosrc, '--[^' || chr(10) || ']*', '', 'g')) > 0;
  IF v_a IS NOT DISTINCT FROM v_b OR v_n <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (TE-LOCK): a write did not lock its owner''s profiles row (xmax before %, after % expected another one, bodies that say FOR SHARE % expected 1)', v_a, v_b, v_n;
  END IF;

  -- ===== ARM TE-ACL - nobody but the function's owner may call it =====
  -- RED-UNDER: leave out the REVOKE.
  -- RED-UNDER-M: {"arm": "TE-ACL", "apply": [{"kind": "edit", "file": "supabase/migrations/20261224058900_drop_erased_strategy_write.sql", "find": "REVOKE ALL ON FUNCTION public.drop_erased_strategy_write() FROM PUBLIC, anon, authenticated, service_role;\n", "replace": "", "occurrences": 1}]}
  SELECT count(*) INTO v_n FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) AS a
   WHERE p.oid = to_regprocedure('public.drop_erased_strategy_write()') AND a.grantee <> p.proowner;
  SELECT count(*) INTO v_m FROM pg_proc WHERE oid = to_regprocedure('public.drop_erased_strategy_write()') AND prosecdef;
  IF v_n <> 0 OR v_m <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (TE-ACL): % roles besides the owner may call the trigger function (expected 0), and % SECURITY DEFINER functions of that name exist (expected 1)', v_n, v_m;
  END IF;

  RAISE NOTICE 'ALL 4 ARMS EXECUTED (TE-INSERT, TE-UPSERT, TE-LOCK, TE-ACL)';
END
$$;

ROLLBACK;
