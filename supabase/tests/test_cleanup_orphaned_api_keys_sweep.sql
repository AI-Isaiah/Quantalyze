-- Test: CLEAN-02 orphaned-api_key sweep — five safety cases + pre-cascade capture
-- + sanitize-unaffected. Phase 96 (draft-key-hygiene-onboarding-polish), Wave-0.
--
-- ⚠️ DATA-DELETION DANGER ZONE. CLEAN-02 has the sweep RPC DELETE `api_keys` rows,
--    and the migration that ships it auto-applies to PROD on the milestone merge. A
--    too-broad predicate silently destroys a live allocator's or a published
--    composite's key. This file is the RED repro-gate: each safety case FAILS
--    without the correct predicate, so a careless sweep cannot land green.
--
-- WHAT THIS FILE PINS
--   Structural (the sweep predicate must count BOTH ref axes + exclude RESTRICT):
--     - body has all three reference checks, repeated between the row lock and the delete:
--       `strategies.api_key_id` (single key) and `strategy_keys` (composite membership), both
--       through `_api_key_feeds_strategy`, and allocator_holdings (the ON DELETE RESTRICT abort-guard);
--     - body does NOT set `sanitize_in_progress` (GDPR account-deletion unaffected);
--     - body does NOT reuse `delete_api_key_if_unreferenced` (that RPC checks only
--       `strategies` and is INCOMPLETE for composites — 96-VALIDATION decision 4);
--     - the GDPR/guard exemptions are intact: `enforce_api_keys_published_composite_
--       integrity` still carries its `sanitize_in_progress` exemption.
--   Behavioral (ALL five cases seeded together, ONE sweep call — this simultaneously
--   proves no 23503 statement-abort):
--     A. orphan key on a doomed 31-day draft, no other refs and NO history  → SWEPT
--        (key_h). Phase 294 split this case: the orphan key_a that carries
--        a key-mode csv_daily_returns row is now TOMBSTONED, never erased
--        (CONTEXT [C8, OQ-4]); see Case G.
--     B. key on a doomed composite draft that is ALSO a strategy_keys
--        member of a SURVIVING strategy                                → SPARED
--     C. key on a doomed draft that is ALSO a member of a status=
--        'published' composite (guard-protected superset)             → SPARED
--     D. key on a doomed draft that is ALSO strategies.api_key_id of a
--        surviving published single-key strategy                       → SPARED
--     E. key on a doomed draft ALSO referenced by allocator_holdings
--        (ON DELETE RESTRICT)                                          → SPARED,
--        and Case A is STILL swept in the same call (no statement abort).
--     F. pre-cascade capture: a member key of a doomed composite with NO surviving
--        refs → SWEPT. Only passes if member ids are captured BEFORE the draft-delete
--        CASCADE destroys the strategy_keys rows (96-VALIDATION decision 3).
--     B0/D0/E0. (PR1 review round 2, R2-01.) HISTORY-FREE copies of the three reference types B, D and E: a key that is a member of a
--        SURVIVING draft composite (B0), the single-key link of a surviving draft (D0), and referenced by allocator_holdings (E0)
--        → SPARED, asserted LIVE. B, C, D and E carry a book history (see below) and therefore never reach step 3's hard delete,
--        so they hold step 4; only a key WITHOUT a history reaches step 3, and B0/D0/E0 are the keys that hold its three
--        NOT EXISTS clauses.
--        (Since migration 20261224030000 steps 3 and 4 are one loop with one set of checks; read "step 3" and "step 4" here as its
--        hard-delete and tombstone branches.)
--     G. history and children. Phase 294 (KEYREMOVAL, CONTEXT [C8, OQ-4]) made this a
--        TOMBSTONE case: key_a carries a key-mode csv_daily_returns row (a book
--        history), a key_permission_audit row and a compute_jobs row, and is now
--        TOMBSTONED (row kept, deleted_at set, credentials NULL) with all three
--        children KEPT. The history-free key_h carries a key_permission_audit and a
--        compute_jobs row and is SWEPT: the sweep SUCCEEDS (no 23503) and CASCADE-
--        deletes them, which would redden if either FK were later flipped to RESTRICT.
--   Behavioral, sanitize-unaffected (MANDATORY — plan-checker Warning-3): a normal
--   `sanitize_user` run STILL deletes the user's api_keys. The sanitize path is
--   historically critical — a stray guard here would abort GDPR account deletion.
--
-- RED-UNTIL-96-02: `cleanup_abandoned_wizard_drafts` does not exist yet (lands in
--    migration 20260713120000, Phase 96 Plan 02). Part 1's first assertion RAISEs
--    'cleanup_abandoned_wizard_drafts ... missing' and, under `psql -v
--    ON_ERROR_STOP=1`, aborts the run there. Intended repro-gate: FAILS without the
--    96-02 change. 96-02 turns it GREEN.
--
-- Note on the sweep call: the RPC's return SHAPE is not locked (it is authored in
--    96-02 to satisfy these tests). We therefore call it with `PERFORM` and assert
--    every outcome via table state — Case A/F keys GONE is the observable proof a key
--    was swept — rather than coupling to an unspecified `swept_keys` return column.
--
-- CONVENTIONS (models: test_api_key_delete_atomicity.sql, test_strategy_keys_
--    publish_integrity.sql, test_sanitize_user_hardening.sql): pgTAP is not installed
--    (CLAUDE.md / Lane B) — assertions RAISE EXCEPTION on failure; a clean run prints
--    NOTICEs only. NO psql backslash meta-commands. Wrapped in BEGIN/ROLLBACK; all
--    ids gen_random_uuid(); every assertion targets seeded ids ONLY. Run order:
--    AFTER migration 20260713120000.
--
-- Usage:
--   psql "$TEST_SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f \
--     supabase/tests/test_cleanup_orphaned_api_keys_sweep.sql

BEGIN;

-- ==========================================================================
-- Part 1 — structural: sweep predicate covers both ref axes + RESTRICT guard,
-- does not touch the sanitize GUC / the incomplete RPC, exemptions intact.
-- (RED lever: the missing-RPC assertion below runs first.)
-- ==========================================================================
DO $$
DECLARE
  v_src   text;
  v_san   text;
  v_guard text;
BEGIN
  -- (a) RED lever — the sweep RPC must exist.
  SELECT prosrc INTO v_src
    FROM pg_proc WHERE proname = 'cleanup_abandoned_wizard_drafts';
  IF v_src IS NULL THEN
    RAISE EXCEPTION
      'CLEAN-02: cleanup_abandoned_wizard_drafts() missing — apply migration 20260713120000 (RED until Phase 96 Plan 02)';
  END IF;

  -- (b) all three reference checks present.
  --     Since 20261224030000 the two link checks are the shared helper, and all of them run
  --     again AFTER the key row is locked: a check made before the lock misses a link that commits
  --     while the sweep waits for it (test_key_link_race.sql, KR7).
  IF v_src !~ 'FOR UPDATE OF k;.*_api_key_feeds_strategy\(v_key\).*FROM allocator_holdings.*DELETE FROM api_keys' THEN
    RAISE EXCEPTION 'CLEAN-02: sweep does not check strategy links and holdings between locking the key row and deleting it';
  END IF;
  IF v_src NOT LIKE '%strategies%' THEN
    RAISE EXCEPTION 'CLEAN-02: sweep does not check strategies.api_key_id (single-key link)';
  END IF;
  IF v_src NOT LIKE '%strategy_keys%' THEN
    RAISE EXCEPTION 'CLEAN-02: sweep does not check strategy_keys membership (composite drafts have NULL strategies.api_key_id — 96-VALIDATION decision 4)';
  END IF;
  IF v_src NOT LIKE '%allocator_holdings%' THEN
    RAISE EXCEPTION 'CLEAN-02: sweep does not exclude allocator_holdings keys — a set DELETE would abort 23503 on the ON DELETE RESTRICT FK';
  END IF;

  -- (c) must NOT reuse the INCOMPLETE delete_api_key_if_unreferenced RPC (it checks
  --     only strategies, missing the strategy_keys axis — 96-VALIDATION decision 4).
  IF v_src LIKE '%delete_api_key_if_unreferenced%' THEN
    RAISE EXCEPTION 'CLEAN-02: sweep reuses delete_api_key_if_unreferenced — that RPC is composite-blind (INCOMPLETE); the sweep must check strategy_keys itself';
  END IF;

  -- (d) must NOT set the sanitize GUC (GDPR account-deletion path unaffected).
  IF v_src LIKE '%sanitize_in_progress%' THEN
    RAISE EXCEPTION 'CLEAN-02: sweep sets/reads sanitize_in_progress — it must not touch the GDPR sanitize GUC';
  END IF;

  -- (e) exemption intact: the published-composite delete guard still exempts the
  --     sanitize GUC (a new guard that aborted sanitize is exactly the failure mode
  --     the reference note warns about).
  SELECT prosrc INTO v_guard
    FROM pg_proc WHERE proname = 'enforce_api_keys_published_composite_integrity';
  IF v_guard IS NULL THEN
    RAISE EXCEPTION 'CLEAN-02: enforce_api_keys_published_composite_integrity missing (published-composite guard gone)';
  END IF;
  IF v_guard NOT LIKE '%sanitize_in_progress%' THEN
    RAISE EXCEPTION 'CLEAN-02: published-composite guard lost its sanitize_in_progress exemption — GDPR account deletion would abort';
  END IF;

  -- (f) sanitize_user still carries its own sanitize GUC set_config. Tolerant NOTICE
  --     rather than a hard fail: the shared test project may lag prod on the
  --     sanitize_user re-sync (documented in test_sanitize_user_hardening.sql), and
  --     the MANDATORY behavioral proof lives in Part 3 below.
  SELECT prosrc INTO v_san FROM pg_proc WHERE proname = 'sanitize_user';
  IF v_san IS NULL THEN
    RAISE EXCEPTION 'CLEAN-02: sanitize_user missing — cannot reason about the GDPR account-deletion path';
  END IF;
  IF v_san NOT LIKE '%sanitize_in_progress%' THEN
    RAISE NOTICE 'CLEAN-02 NOTE: sanitize_user body does not reference sanitize_in_progress (test DB may pre-date the GUC re-sync); Part 3 behaviorally proves account deletion still deletes keys.';
  END IF;

  RAISE NOTICE 'CLEAN-02 Part 1 OK: sweep checks strategies + strategy_keys + allocator_holdings, no sanitize GUC, no incomplete-RPC reuse; published-composite guard exemption intact.';
END $$;

-- ==========================================================================
-- Part 2 — five safety cases + pre-cascade capture, ONE sweep call.
-- ==========================================================================
DO $$
DECLARE
  v_user   uuid := gen_random_uuid();
  -- keys
  v_key_a  uuid := gen_random_uuid();  -- orphan WITH a csv_daily_returns history → TOMBSTONED (Phase 294)
  v_key_b  uuid := gen_random_uuid();  -- also member of a surviving strategy → SPARED
  v_key_c  uuid := gen_random_uuid();  -- also member of a published composite → SPARED
  v_key_d  uuid := gen_random_uuid();  -- also single-key of a surviving strategy → SPARED
  v_key_e  uuid := gen_random_uuid();  -- also referenced by allocator_holdings → SPARED
  v_key_f  uuid := gen_random_uuid();  -- composite member, no other refs → SWEPT (capture)
  v_key_h  uuid := gen_random_uuid();  -- orphan, NO history → SWEPT (Phase 294: the old Case A)
  v_key_b0 uuid := gen_random_uuid();  -- NO history, also member of a surviving draft composite → SPARED (holds step 3 strategy_keys)
  v_key_d0 uuid := gen_random_uuid();  -- NO history, also single-key of a surviving draft → SPARED (holds step 3 strategies)
  v_key_e0 uuid := gen_random_uuid();  -- NO history, referenced by allocator_holdings → SPARED (holds step 3 allocator_holdings)
  -- doomed 8d wizard drafts
  v_da     uuid := gen_random_uuid();
  v_db     uuid := gen_random_uuid();
  v_dc     uuid := gen_random_uuid();
  v_dd     uuid := gen_random_uuid();
  v_de     uuid := gen_random_uuid();
  v_df     uuid := gen_random_uuid();
  v_dh     uuid := gen_random_uuid();
  v_db0    uuid := gen_random_uuid();
  v_dd0    uuid := gen_random_uuid();
  v_de0    uuid := gen_random_uuid();
  -- surviving (non-doomed) strategies
  v_sb     uuid := gen_random_uuid();  -- surviving composite for key_b
  v_sc     uuid := gen_random_uuid();  -- published composite for key_c
  v_sd     uuid := gen_random_uuid();  -- published single-key for key_d
  v_sb0    uuid := gen_random_uuid();  -- surviving draft composite for key_b0
  v_sd0    uuid := gen_random_uuid();  -- surviving draft single-key for key_d0
  v_cnt    integer;
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_user, '00000000-0000-0000-0000-000000000000',
          'clean02-' || v_user || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name, email, role)
  VALUES (v_user, 'clean02 sweep', 'clean02-' || v_user || '@quantalyze.test', 'manager')
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;

  INSERT INTO public.api_keys (id, user_id, exchange, label, api_key_encrypted) VALUES
    (v_key_a, v_user, 'binance', 'clean02-a', 'x'),
    (v_key_b, v_user, 'binance', 'clean02-b', 'x'),
    (v_key_c, v_user, 'binance', 'clean02-c', 'x'),
    (v_key_d, v_user, 'binance', 'clean02-d', 'x'),
    (v_key_e, v_user, 'binance', 'clean02-e', 'x'),
    (v_key_f, v_user, 'binance', 'clean02-f', 'x'),
    (v_key_h, v_user, 'binance', 'clean02-h', 'x'),
    (v_key_b0, v_user, 'binance', 'clean02-b0', 'x'),
    (v_key_d0, v_user, 'binance', 'clean02-d0', 'x'),
    (v_key_e0, v_user, 'binance', 'clean02-e0', 'x');

  -- ---- doomed 31-day wizard drafts (source=wizard, status=draft, review_note NULL) --
  -- A: single-key doomed draft linking key_a.
  INSERT INTO public.strategies (id, user_id, api_key_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges, created_at)
  VALUES (v_da, v_user, v_key_a, 'clean02 A', 'draft', 'wizard',
    '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days');
  -- H: single-key doomed draft linking key_h (no history).
  INSERT INTO public.strategies (id, user_id, api_key_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges, created_at)
  VALUES (v_dh, v_user, v_key_h, 'clean02 H', 'draft', 'wizard',
    '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days');
  -- B, C, F: composite doomed drafts (api_key_id NULL, membership via strategy_keys).
  INSERT INTO public.strategies (id, user_id, api_key_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges, created_at)
  VALUES
    (v_db, v_user, NULL, 'clean02 B', 'draft', 'wizard', '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days'),
    (v_dc, v_user, NULL, 'clean02 C', 'draft', 'wizard', '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days'),
    (v_df, v_user, NULL, 'clean02 F', 'draft', 'wizard', '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days');
  -- D: single-key doomed draft linking key_d (also linked by a survivor below).
  INSERT INTO public.strategies (id, user_id, api_key_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges, created_at)
  VALUES (v_dd, v_user, v_key_d, 'clean02 D', 'draft', 'wizard',
    '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days');
  -- E: single-key doomed draft linking key_e (also in allocator_holdings below).
  INSERT INTO public.strategies (id, user_id, api_key_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges, created_at)
  VALUES (v_de, v_user, v_key_e, 'clean02 E', 'draft', 'wizard',
    '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days');

  INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq) VALUES
    (v_db, v_key_b, v_user, DATE '2025-08-01', 0),
    (v_dc, v_key_c, v_user, DATE '2025-08-01', 0),
    (v_df, v_key_f, v_user, DATE '2025-08-01', 0);

  -- ---- R2-01: the history-free copies B0, D0, E0 (no csv_daily_returns row is seeded for them, ever) ------------------
  -- B0: a doomed composite draft AND a surviving (fresh) draft composite both list key_b0.
  -- D0: a doomed single-key draft AND a surviving (fresh) single-key draft both link key_d0.
  -- E0: a doomed single-key draft links key_e0, which allocator_holdings also references.
  INSERT INTO public.strategies (id, user_id, api_key_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges, created_at)
  VALUES
    (v_db0, v_user, NULL,     'clean02 B0', 'draft', 'wizard', '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days'),
    (v_dd0, v_user, v_key_d0, 'clean02 D0', 'draft', 'wizard', '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days'),
    (v_de0, v_user, v_key_e0, 'clean02 E0', 'draft', 'wizard', '{}', '{}', '{}', ARRAY['binance'], now() - interval '31 days');
  INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq)
  VALUES (v_db0, v_key_b0, v_user, DATE '2025-08-01', 0);
  INSERT INTO public.strategies (id, user_id, api_key_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges)
  VALUES
    (v_sb0, v_user, NULL,     'clean02 B0 survivor', 'draft', 'wizard', '{}', '{}', '{}', ARRAY['binance']),
    (v_sd0, v_user, v_key_d0, 'clean02 D0 survivor', 'draft', 'wizard', '{}', '{}', '{}', ARRAY['binance']);
  INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq)
  VALUES (v_sb0, v_key_b0, v_user, DATE '2025-08-01', 0);
  INSERT INTO public.allocator_holdings (
    allocator_id, api_key_id, venue, symbol, asof, holding_type, side,
    quantity, value_usd, mark_price)
  VALUES (v_user, v_key_e0, 'binance', 'ETHUSDT', DATE '2026-01-01', 'derivative', 'long',
    1, 3000, 3000);

  -- ---- surviving (non-doomed) strategies that keep B/C/D referenced ----------------
  -- B survivor: a published composite that also carries key_b.
  INSERT INTO public.strategies (id, user_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges)
  VALUES (v_sb, v_user, 'clean02 B survivor', 'published', 'wizard',
    '{}', '{}', '{}', ARRAY['binance']);
  INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq)
  VALUES (v_sb, v_key_b, v_user, DATE '2025-08-01', 0);
  -- C survivor: a published composite that also carries key_c (guard-protected set).
  INSERT INTO public.strategies (id, user_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges)
  VALUES (v_sc, v_user, 'clean02 C survivor', 'published', 'wizard',
    '{}', '{}', '{}', ARRAY['binance']);
  INSERT INTO public.strategy_keys (strategy_id, api_key_id, owner_id, window_start, seq)
  VALUES (v_sc, v_key_c, v_user, DATE '2025-08-01', 0);
  -- D survivor: a published single-key strategy linking key_d via strategies.api_key_id.
  INSERT INTO public.strategies (id, user_id, api_key_id, name, status, source,
    strategy_types, subtypes, markets, supported_exchanges)
  VALUES (v_sd, v_user, v_key_d, 'clean02 D survivor', 'published', 'wizard',
    '{}', '{}', '{}', ARRAY['binance']);

  -- E: allocator_holdings row referencing key_e (ON DELETE RESTRICT). All NOT NULL
  -- columns satisfied; allocator_id = the key's user_id (owner-coherence trigger).
  INSERT INTO public.allocator_holdings (
    allocator_id, api_key_id, venue, symbol, asof, holding_type, side,
    quantity, value_usd, mark_price)
  VALUES (v_user, v_key_e, 'binance', 'BTCUSDT', DATE '2026-01-01', 'derivative', 'long',
    1, 50000, 50000);

  -- ---- Case G: CASCADE children on the SWEPT orphan key_a ----------------------
  -- api_keys has 3 UNGUARDED ON DELETE CASCADE children keyed on api_key_id:
  -- csv_daily_returns (per-key axis), key_permission_audit, compute_jobs. They are
  -- safe-by-construction (a swept key has no live strategy), but no other case here
  -- attaches a CASCADE child to a swept key, so the proof never exercises what
  -- happens when a swept key HAS cascade children. Attach one of each to key_a and
  -- assert below the sweep SUCCEEDS (no 23503) and CASCADE-deletes them. A future
  -- FK-action change to RESTRICT would abort the real cron (23503) and now reddens
  -- here. (compute_jobs.api_key_id admits only kind='poll_allocator_positions' per
  -- compute_jobs_kind_target_coherence; the FK is plain api_keys(id), so any key
  -- kind is valid.)
  INSERT INTO public.csv_daily_returns (api_key_id, allocator_id, date, daily_return)
  VALUES (v_key_a, v_user, DATE '2026-01-02', 0.0055);
  INSERT INTO public.key_permission_audit (api_key_id, caller_ip)
  VALUES (v_key_a, '203.0.113.7');
  INSERT INTO public.compute_jobs (api_key_id, kind, status)
  VALUES (v_key_a, 'poll_allocator_positions', 'pending');
  -- Phase 294: the history-free key_h carries the two bookkeeping children, so the
  -- cascade-on-swept-key proof is kept on a key that IS erased.
  INSERT INTO public.key_permission_audit (api_key_id, caller_ip)
  VALUES (v_key_h, '203.0.113.8');
  INSERT INTO public.compute_jobs (api_key_id, kind, status)
  VALUES (v_key_h, 'poll_allocator_positions', 'pending');

  -- Phase 294 (PR1 review WR-02): the four SPARED keys carry a book history too. Without one, step 4 of the sweep never
  -- selects them (a key with no history is never a tombstone candidate), so no assertion below could tell a key the sweep
  -- spared from a key it wrongly tombstoned. With one, each key is a tombstone candidate that only a probe can save.
  INSERT INTO public.csv_daily_returns (api_key_id, allocator_id, date, daily_return) VALUES
    (v_key_b, v_user, DATE '2026-01-02', 0.0011),
    (v_key_c, v_user, DATE '2026-01-02', 0.0012),
    (v_key_d, v_user, DATE '2026-01-02', 0.0013),
    (v_key_e, v_user, DATE '2026-01-02', 0.0014);

  -- ---- ONE sweep call: deletes the doomed drafts + sweeps their orphaned keys -----
  -- Untouched for 31 days. The stamp trigger owns draft_edited_at, so it is switched off for this one write.
  ALTER TABLE public.strategies DISABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE public.strategies SET draft_edited_at = now() - interval '31 days' WHERE user_id = v_user AND created_at < now();
  ALTER TABLE public.strategies ENABLE TRIGGER stamp_strategy_draft_edit_trigger;
  UPDATE public.api_keys SET created_at = now() - interval '31 days' WHERE user_id = v_user;
  UPDATE public.strategy_keys SET created_at = now() - interval '31 days'
   WHERE strategy_id IN (SELECT id FROM public.strategies WHERE user_id = v_user AND created_at < now());
  PERFORM public.cleanup_abandoned_wizard_drafts();

  -- All six doomed drafts must be gone (CLEAN-01 arm ran).
  SELECT count(*) INTO v_cnt FROM public.strategies
    WHERE id IN (v_da, v_db, v_dc, v_dd, v_de, v_df, v_dh, v_db0, v_dd0, v_de0);
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'CLEAN-02 Part 2: not all doomed drafts were swept (remaining=%)', v_cnt;
  END IF;

  -- Case A: orphan with NO history → SWEPT. (Phase 294: this was key_a; key_a carries a
  -- csv_daily_returns history and is TOMBSTONED, see Case G.)
  SELECT count(*) INTO v_cnt FROM public.api_keys WHERE id = v_key_h;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'CLEAN-02 Case A: history-free orphan key was NOT swept (count=%)', v_cnt;
  END IF;

  -- Case B: still a member of a surviving strategy → SPARED. Phase 294: "spared" means LIVE (deleted_at NULL, credentials
  -- kept), not merely present: a tombstone also leaves its row, and every spared key here carries a history.
  SELECT count(*) INTO v_cnt FROM public.api_keys
   WHERE id = v_key_b AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case B: key of a surviving composite member was swept or tombstoned (live keys with credentials=%)', v_cnt;
  END IF;

  -- Case C: member of a published composite → SPARED.
  SELECT count(*) INTO v_cnt FROM public.api_keys
   WHERE id = v_key_c AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case C: published-composite member key was swept or tombstoned (guard superset breached, live keys with credentials=%)', v_cnt;
  END IF;

  -- Case D: single-key of a surviving published strategy → SPARED.
  SELECT count(*) INTO v_cnt FROM public.api_keys
   WHERE id = v_key_d AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case D: key still linked via strategies.api_key_id was swept or tombstoned (live keys with credentials=%)', v_cnt;
  END IF;

  -- Case E: referenced by allocator_holdings (RESTRICT) → SPARED, no 23503 abort.
  SELECT count(*) INTO v_cnt FROM public.api_keys
   WHERE id = v_key_e AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case E: allocator_holdings-referenced key was swept or tombstoned (live keys with credentials=%)', v_cnt;
  END IF;

  -- Cases B0, D0, E0 (R2-01): the history-free copies. Step 3's hard delete is the only thing that can erase them, and its
  -- three NOT EXISTS clauses are all that stop it; "spared" means LIVE with credentials, and the reference itself still there.
  SELECT count(*) INTO v_cnt FROM public.api_keys
   WHERE id = v_key_b0 AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case B0: history-free key of a surviving composite member was swept or tombstoned (live keys with credentials=%)', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.strategy_keys WHERE strategy_id = v_sb0 AND api_key_id = v_key_b0;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case B0: the surviving composite lost its member row (count=%)', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.api_keys
   WHERE id = v_key_d0 AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case D0: history-free key still linked via strategies.api_key_id was swept or tombstoned (live keys with credentials=%)', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.strategies WHERE id = v_sd0 AND api_key_id = v_key_d0;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case D0: the surviving strategy lost its api_key_id link (count=%)', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.api_keys
   WHERE id = v_key_e0 AND deleted_at IS NULL AND api_key_encrypted IS NOT NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case E0: history-free allocator_holdings-referenced key was swept or tombstoned (live keys with credentials=%)', v_cnt;
  END IF;

  -- Case F: composite member with no surviving refs → SWEPT (proves pre-cascade
  -- capture — key_f is reachable ONLY if member ids were captured before the
  -- draft-delete CASCADE removed the strategy_keys row).
  SELECT count(*) INTO v_cnt FROM public.api_keys WHERE id = v_key_f;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'CLEAN-02 Case F: doomed-composite member with no surviving refs was NOT swept — pre-cascade capture missing (count=%)', v_cnt;
  END IF;

  -- Case G (Phase 294, CONTEXT [C8, OQ-4]: a draft sweep never erases a book history).
  -- key_a carries a key-mode csv_daily_returns row, so the sweep TOMBSTONED it through
  -- the private writer (_tombstone_api_key): the row is kept with deleted_at set,
  -- disconnected_at stamped and the credential columns NULL, and ALL THREE children
  -- (csv_daily_returns, key_permission_audit, compute_jobs) are KEPT, because nothing
  -- was deleted. The history-free key_h, by contrast, is erased and its two
  -- bookkeeping children are CASCADE-deleted: that proves the sweep did NOT abort (a
  -- RESTRICT FK would raise 23503 and abort the whole call, so Case A would also
  -- survive) AND that the CASCADE fired.
  SELECT count(*) INTO v_cnt FROM public.api_keys
   WHERE id = v_key_a AND deleted_at IS NOT NULL AND disconnected_at IS NOT NULL
     AND api_key_encrypted IS NULL AND api_secret_encrypted IS NULL
     AND passphrase_encrypted IS NULL AND dek_encrypted IS NULL AND nonce IS NULL;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case G: key_a (csv_daily_returns history) was not TOMBSTONED with its credentials wiped (matching rows=%)', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.csv_daily_returns WHERE api_key_id = v_key_a;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case G: csv_daily_returns history of the tombstoned key_a was erased (count=%)', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.key_permission_audit WHERE api_key_id = v_key_a;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case G: key_permission_audit child of the tombstoned key_a was not kept (count=%)', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.compute_jobs WHERE api_key_id = v_key_a;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'CLEAN-02 Case G: compute_jobs child of the tombstoned key_a was not kept (count=%)', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.key_permission_audit WHERE api_key_id = v_key_h;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'CLEAN-02 Case G: key_permission_audit child of swept key_h not CASCADE-deleted (count=%)', v_cnt;
  END IF;
  SELECT count(*) INTO v_cnt FROM public.compute_jobs WHERE api_key_id = v_key_h;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'CLEAN-02 Case G: compute_jobs child of swept key_h not CASCADE-deleted (count=%)', v_cnt;
  END IF;

  RAISE NOTICE 'CLEAN-02 Part 2 OK: A (history-free) and F swept, G key_a (csv history) TOMBSTONED with its three children kept, B/C/D/E (history) and B0/D0/E0 (no history) spared, no 23503 abort, pre-cascade capture proven, key_h CASCADE children (key_permission_audit/compute_jobs) purged.';
END $$;

-- ==========================================================================
-- Part 3 — sanitize-unaffected (MANDATORY, plan-checker Warning-3): a normal
-- sanitize_user run STILL deletes the user's api_keys (GDPR account deletion is
-- not blocked by the CLEAN-02 sweep machinery).
-- ==========================================================================
DO $$
DECLARE
  v_user  uuid := gen_random_uuid();
  v_key   uuid := gen_random_uuid();
  v_cnt   integer;
BEGIN
  INSERT INTO auth.users (id, instance_id, email, created_at, updated_at)
  VALUES (v_user, '00000000-0000-0000-0000-000000000000',
          'clean02-san-' || v_user || '@quantalyze.test', now(), now());
  INSERT INTO public.profiles (id, display_name, email, role)
  VALUES (v_user, 'clean02 sanitize', 'clean02-san-' || v_user || '@quantalyze.test', 'manager')
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
  INSERT INTO public.api_keys (id, user_id, exchange, label, api_key_encrypted)
  VALUES (v_key, v_user, 'binance', 'clean02-san', 'x');

  -- The account-deletion path deletes api_keys before archiving strategies. If a
  -- CLEAN-02 change had (wrongly) added a blocking guard without the sanitize
  -- exemption, this DELETE would abort — the assertion below would catch it.
  PERFORM public.sanitize_user(v_user);

  SELECT count(*) INTO v_cnt FROM public.api_keys WHERE id = v_key;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'CLEAN-02 Part 3: sanitize_user did NOT delete the user''s api_key — account deletion regressed (count=%)', v_cnt;
  END IF;

  RAISE NOTICE 'CLEAN-02 Part 3 OK: sanitize_user still deletes api_keys (GDPR account deletion unaffected by the sweep).';
END $$;

ROLLBACK;
