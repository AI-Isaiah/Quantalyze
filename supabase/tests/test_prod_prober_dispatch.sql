-- Test: public.prod_prober_dispatch() — Phase 280 PROBER, plan 03 (OPSA-01, database half).
-- Guards migration 20261207120000_prod_prober_dispatch.sql.
--
-- Founder ruling OPSA-01 (recorded in 280-CONTEXT.md), verbatim choice: "Trigger from PROD
-- pg_cron (Recommended)". PROD's hourly pg_cron calls GitHub's workflow_dispatch API for the
-- prober workflow. The callable posts the founder's fine-grained token, held in PROD Vault under
-- github_prober_dispatch_token, to ONE exact GitHub URL. A credential leaves the database on
-- every tick, so the ways it could leave wrongly are each a named arm below: to a host other than
-- GitHub, from a token that is absent, blank, multi-line or ambiguous, to a caller who is not the
-- owner, or with a failed post hidden behind a green tick.
--
-- WHAT THIS FILE DOES NOT PROVE. It runs against the fixture author's MODEL of Vault and of
-- pg_net, not against either. It proves the callable built the right url, header set and body
-- and refused every unsafe input by name. It proves nothing about GitHub accepting the token,
-- about the token's scopes, or about pg_net's asynchrony. Whether PROD's dispatch lands is a
-- post-apply reading, owned by the go-live runbook.
--
-- Arms (LISTED and EXECUTED in this order; the order is LOAD-BEARING because each twin's FIRST
-- `TEST FAILED (Dn)` must name its own arm, so an arm can only depend on arms listed before it):
--   D1  catalogue: SECURITY DEFINER, search_path pinned to public, pg_catalog, EXECUTE held by
--       the owner alone, anon, authenticated and service_role hold none.
--   D2  the post: with a usable token seeded, the call returns a non-NULL bigint and records
--       exactly one post to the full constant url with the exact jsonb body, the Authorization
--       header equal to Bearer plus the token, and the four explicit headers.
--   D3  absent secret: no Vault row raises, naming the secret, and posts nothing.
--   D4  blank secret: a space, a tab, a carriage return, a newline and all four together each
--       raise naming the secret and post nothing.
--   D5  line break: an embedded newline raises without echoing either half of the token and
--       posts nothing; a TRAILING carriage return and newline is trimmed and posts once.
--   D6  duplicate secret: two Vault rows of the name raise "not unique" without echoing either
--       value and post nothing. This arm drops the Vault stand-in's primary key to make the
--       second row, then removes one row so exactly one remains for D7 and D8.
--   D7  foreign origin: the function is rewritten to carry a foreign host in its origin
--       constant, and the destination guard refuses by name, echoing neither the host nor the
--       token, and posts nothing. The original definition is then restored and checked.
--   D8  no swallowing handler: net.http_post is replaced by a stub that raises, and the call
--       must raise with the stub's text. MUST BE LAST, it replaces a shared function.
--
-- Why the order is load-bearing, concretely. D6 drops the stand-in's primary key, after which
-- vault.create_secret (which upserts on that key) can no longer be used, so nothing that needs it
-- may follow D6. D7 rewrites the function and restores it. D8 replaces net.http_post with a
-- raising stub and would break every arm that expects a recorded post, so it goes last.
--
-- Every identity carries a digit. `sectionOfIdentity` in scripts/mutation-runner/run.mjs
-- collapses a trailing `-SUFFIX` into its parent section only when a digit precedes it, so
-- `D2-SETUP` and `D7-SETUP` are sub-arms of D2 and D7. Spelled without the digit each would be
-- its own section with no twin, and the corpus-wide "every section also carries a twin"
-- invariant would fail on it by name.
--
-- D2-SETUP, D6-SETUP, D7-SETUP and D8-SETUP are DELIBERATELY NOT separately twinned. Each is a
-- vacuity guard, "this fixture reached the state this arm is about", not a claim about the
-- migration, and a twin for one would have to break PRODUCTION in order to break a FIXTURE.
--
-- Every `TEST FAILED (Dn)` raise sits DIRECTLY in the DO body (the mutation runner reads an
-- identity only from a single-frame `inline_code_block` raise). Calls to the function under test
-- are wrapped in BEGIN ... EXCEPTION WHEN OTHERS ... GET STACKED DIAGNOSTICS, and the handler
-- only records; every probe sits AFTER the block (lint rule R1).
--
-- There is deliberately NO completion sentinel notice at the end of this file: a sentinel moves
-- the sentinel-floor census in the CI workflow, which this plan does not own. The censuses this
-- file moves belong to plan 04 of this phase.
--
-- pgTAP is NOT installed (CLAUDE.md). Plain PL/pgSQL DO block, RAISE EXCEPTION on failure, no
-- psql meta-commands. Under psql -v ON_ERROR_STOP=1 a failed assertion exits non-zero. The whole
-- file is BEGIN ... ROLLBACK.
--
-- Usage (a throwaway lane only, never against shared TEST or PROD):
--   node scripts/mutation-runner/run.mjs --file supabase/tests/test_prod_prober_dispatch.sql
--
-- Schema of the machine-executable twins: scripts/mutation-runner/GRAMMAR.md.
-- LANE-ONLY: {"object":"net._lane_posts","fixture":"scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql","job":"sql-mutation","reason":"Every arm in this file asserts against the pg-net stand-in that fixture 34's own header marks as never applied to TEST or PROD; shared TEST carries the real pg_net, so a version of this gate made to run there would issue genuine outbound HTTP to GitHub from shared CI infrastructure on every run; this file's arms execute and are mutation-checked twin-by-twin on the pg-lane under sql-mutation."}
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql","scripts/pg-lane/fixtures/07-fixture-supabase-default-privileges.sql","scripts/pg-lane/fixtures/32-fixture-vault-stand-in.sql","scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql","supabase/migrations/20261207120000_prod_prober_dispatch.sql"]}

BEGIN;

DO $$
DECLARE
  v_msg    TEXT;
  v_state  TEXT;
  v_setup  TEXT;
  v_raised BOOLEAN;
  v_ret    BIGINT;
  v_cnt    INTEGER;
  v_url    TEXT;
  v_hdrs   JSONB;
  v_body   JSONB;
  v_srch   TEXT;
  v_extra  INTEGER;
  -- Arms D3 to D8 add these. plpgsql compiles this DO block WHOLE, so a missing DECLARE is a
  -- 42601 that stops the whole block compiling and NO arm runs.
  v_item   TEXT;
  v_tok    TEXT;
  v_def    TEXT;
  v_def2   TEXT;
BEGIN
  -- ===== ARM D1 — catalogue: SECDEF, pinned search_path, owner-only EXECUTE =========
  SELECT array_to_string(p.proconfig, ',') INTO v_srch
    FROM pg_proc p WHERE p.oid = 'public.prod_prober_dispatch()'::regprocedure;

  SELECT count(*) INTO v_extra
    FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.oid = 'public.prod_prober_dispatch()'::regprocedure
     AND a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner;

  -- RED-UNDER: widen the grant on the live database, `GRANT EXECUTE ON FUNCTION
  --            public.prod_prober_dispatch() TO authenticated`. ⚠️ A POST-APPLY `sql` step,
  --            never a migration edit: the migration's own verify block pins the ACL during the
  --            apply, so an edit widening the REVOKE would abort the apply and the gate would
  --            never run. With the grant in place any signed-in user could force a live
  --            token-bearing request on demand.
  -- RED-UNDER-M: {"arm":"D1","apply":[{"kind":"sql","stmt":"GRANT EXECUTE ON FUNCTION public.prod_prober_dispatch() TO authenticated"}]}
  IF NOT COALESCE((SELECT p.prosecdef FROM pg_proc p WHERE p.oid = 'public.prod_prober_dispatch()'::regprocedure), false) THEN
    RAISE EXCEPTION 'TEST FAILED (D1): prod_prober_dispatch is NOT SECURITY DEFINER, so it would read the Vault as its caller instead of its owner.';
  END IF;
  IF v_srch IS NULL OR regexp_replace(v_srch, '\s', '', 'g') <> 'search_path=public,pg_catalog' THEN
    RAISE EXCEPTION 'TEST FAILED (D1): prod_prober_dispatch does not pin search_path to public, pg_catalog (found %), so a role-controlled schema could shadow a name the body resolves.', COALESCE(v_srch, 'NULL');
  END IF;
  IF v_extra <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D1): % role(s) besides the owner hold EXECUTE on prod_prober_dispatch. It posts a live GitHub token, so every extra grantee can force a token-bearing request on demand.', v_extra;
  END IF;
  IF has_function_privilege('anon', 'public.prod_prober_dispatch()'::regprocedure, 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.prod_prober_dispatch()'::regprocedure, 'EXECUTE')
     OR has_function_privilege('service_role', 'public.prod_prober_dispatch()'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'TEST FAILED (D1): anon, authenticated or service_role can EXECUTE prod_prober_dispatch, a SECURITY DEFINER poster exposed through PostgREST.';
  END IF;

  -- ===== ARM D2 — the post: right token, right url, right body =====================
  -- ----- D2-SETUP: a synthetic token (not credential-shaped) and an empty recorder -----
  v_setup := NULL;
  BEGIN
    PERFORM vault.create_secret('arm-fixture-token-not-real', 'github_prober_dispatch_token', 'phase 280 gate fixture');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D2-SETUP): could not seed github_prober_dispatch_token in the vault stand-in (%), so ARM D2 below would be asking whether the function posts when it could never have resolved a token at all.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.prod_prober_dispatch();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.url, p.headers, p.body INTO v_url, v_hdrs, v_body FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;

  -- RED-UNDER: change the endpoint's last path segment — the `dispatches` segment of the path
  --            constant becomes the singular `dispatch`. The post still happens and the rest of
  --            the request is right, but GitHub would answer 404 behind a green tick, which is
  --            the failure this arm exists to catch at the url and nowhere else.
  -- RED-UNDER-M: {"arm":"D2","apply":[{"kind":"edit","file":"supabase/migrations/20261207120000_prod_prober_dispatch.sql","find":"prod-prober.yml/dispatches'","replace":"prod-prober.yml/dispatch'","occurrences":1}]}
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D2): prod_prober_dispatch() RAISED with a usable token and the GitHub origin: %. It should have posted and returned a request id.', COALESCE(v_msg, 'NULL');
  END IF;
  IF v_ret IS NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D2): prod_prober_dispatch() returned NULL, expected the request id of the post (a non-NULL bigint).';
  END IF;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (D2): the call produced % post(s) to net.http_post, expected EXACTLY 1.', v_cnt;
  END IF;
  IF v_url IS DISTINCT FROM 'https://api.github.com/repos/AI-Isaiah/Quantalyze/actions/workflows/prod-prober.yml/dispatches' THEN
    RAISE EXCEPTION 'TEST FAILED (D2): the recorded post went to %, expected exactly the prober workflow''s dispatches endpoint on the GitHub origin.', COALESCE(v_url, 'NULL');
  END IF;
  IF v_body IS DISTINCT FROM '{"ref":"main","inputs":{"mode":"probe","trigger":"pg_cron"}}'::jsonb THEN
    RAISE EXCEPTION 'TEST FAILED (D2): the recorded body is %, expected exactly the branch plus the mode and trigger inputs. The trigger input is what gives an unattended run its exit-0 posture.', COALESCE(v_body::text, 'NULL');
  END IF;
  IF v_hdrs ->> 'Authorization' IS DISTINCT FROM 'Bearer arm-fixture-token-not-real' THEN
    RAISE EXCEPTION 'TEST FAILED (D2): the recorded Authorization header is %, expected Bearer plus the Vault token. A null or empty value here is a 401 the fire-and-forget post can never surface.', COALESCE(quote_literal(v_hdrs ->> 'Authorization'), 'NULL');
  END IF;
  IF v_hdrs ->> 'Accept' IS DISTINCT FROM 'application/vnd.github+json'
     OR v_hdrs ->> 'X-GitHub-Api-Version' IS DISTINCT FROM '2022-11-28'
     OR v_hdrs ->> 'User-Agent' IS DISTINCT FROM 'quantalyze-prod-prober-dispatch'
     OR v_hdrs ->> 'Content-Type' IS DISTINCT FROM 'application/json' THEN
    RAISE EXCEPTION 'TEST FAILED (D2): the recorded headers are %, expected explicit Accept, X-GitHub-Api-Version, User-Agent and Content-Type values. GitHub refuses a request without a User-Agent.', COALESCE(v_hdrs::text, 'NULL');
  END IF;

  -- ===== ARM D3 — an ABSENT secret ⇒ refusal, by name, posting nothing =============
  -- ----- D3-SETUP: the deletion must remove a REAL row, not a fixture that never had one -----
  DELETE FROM vault.decrypted_secrets WHERE name = 'github_prober_dispatch_token';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (D3-SETUP): the DELETE above removed % row(s) named github_prober_dispatch_token, expected exactly one, so ARM D3 below would be asking whether an absent secret is refused of a fixture that was already absent.', v_cnt;
  END IF;
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.prod_prober_dispatch();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  SELECT count(*) INTO v_cnt FROM net._lane_posts;

  -- RED-UNDER: switch the NULL-or-blank guard off — its condition becomes `IF FALSE THEN`. With
  --            no Vault row the token stays NULL, `'Bearer ' || NULL` is NULL, and the post goes
  --            out with a null Authorization header: GitHub answers 401 and the fire-and-forget
  --            post records the tick as a success.
  -- RED-UNDER-M: {"arm":"D3","apply":[{"kind":"edit","file":"supabase/migrations/20261207120000_prod_prober_dispatch.sql","find":"  IF v_tok IS NULL OR btrim(v_tok, E' \\t\\r\\n') = '' THEN","replace":"  IF FALSE THEN","occurrences":1}]}
  IF NOT v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D3): prod_prober_dispatch() RETURNED with no github_prober_dispatch_token in the vault. A header built over a NULL token has a null value, GitHub answers 401, and the fire-and-forget post is recorded as a success.';
  END IF;
  IF v_msg !~ 'github_prober_dispatch_token' THEN
    RAISE EXCEPTION 'TEST FAILED (D3): the callable did raise with no secret present, but its message does not name github_prober_dispatch_token — it reads: %.', COALESCE(v_msg, 'NULL');
  END IF;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D3): % outbound post(s) were recorded despite the missing secret, expected ZERO.', v_cnt;
  END IF;

  -- ===== ARM D4 — a BLANK secret ⇒ refusal, by name, posting nothing ===============
  -- A guard that trims spaces only refuses a space-only token and passes a tab, carriage return
  -- or newline one. Each of the four, and all four together, is seeded in turn. ⚠️ Built with
  -- E'' literals, never a pasted control character.
  FOREACH v_item IN ARRAY ARRAY[' ', E'\t', E'\r', E'\n', E' \t\r\n'] LOOP
    DELETE FROM vault.decrypted_secrets WHERE name = 'github_prober_dispatch_token';
    PERFORM vault.create_secret(v_item, 'github_prober_dispatch_token', 'phase 280 gate fixture');
    DELETE FROM net._lane_posts;

    v_raised := false;
    v_msg := NULL;
    BEGIN
      v_ret := public.prod_prober_dispatch();
    EXCEPTION WHEN OTHERS THEN
      v_raised := true;
      GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    END;

    SELECT count(*) INTO v_cnt FROM net._lane_posts;

    -- RED-UNDER: narrow the blank guard's trim set to a space only — `btrim(v_tok, E' \t\r\n')`
    --            in the guard line becomes `btrim(v_tok)`. ⚠️ The guard line, not the trim
    --            assignment below it. A tab-only token then passes the guard, trims to empty
    --            and posts `Bearer ` with nothing after it. D3 stays GREEN under this mutation
    --            (an absent secret is still NULL), so D4 is the first failure.
    -- RED-UNDER-M: {"arm":"D4","apply":[{"kind":"edit","file":"supabase/migrations/20261207120000_prod_prober_dispatch.sql","find":"  IF v_tok IS NULL OR btrim(v_tok, E' \\t\\r\\n') = '' THEN","replace":"  IF v_tok IS NULL OR btrim(v_tok) = '' THEN","occurrences":1}]}
    IF NOT v_raised THEN
      RAISE EXCEPTION 'TEST FAILED (D4): prod_prober_dispatch() RETURNED with a blank github_prober_dispatch_token (hex %). None of space, tab, carriage return or newline is a usable token, and a guard that trims spaces only builds a useless Authorization header GitHub answers 401 to.', encode(convert_to(v_item, 'UTF8'), 'hex');
    END IF;
    IF v_msg !~ 'github_prober_dispatch_token' THEN
      RAISE EXCEPTION 'TEST FAILED (D4): the callable did raise with a blank secret present (hex %), but its message does not name github_prober_dispatch_token — it reads: %.', encode(convert_to(v_item, 'UTF8'), 'hex'), COALESCE(v_msg, 'NULL');
    END IF;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'TEST FAILED (D4): % outbound post(s) were recorded despite a blank secret (hex %), expected ZERO.', v_cnt, encode(convert_to(v_item, 'UTF8'), 'hex');
    END IF;
  END LOOP;

  -- ===== ARM D5 — a LINE BREAK: embedded ⇒ refused, trailing ⇒ trimmed =============
  -- A token pasted into a dashboard commonly carries a trailing line break; that is trimmed. A
  -- line break INSIDE the value would put whatever follows it into the request as a header of
  -- its own, so it is refused, and the refusal echoes neither half of the token.
  DELETE FROM vault.decrypted_secrets WHERE name = 'github_prober_dispatch_token';
  PERFORM vault.create_secret('half-one-xyz' || E'\n' || 'half-two-xyz', 'github_prober_dispatch_token', 'phase 280 gate fixture');
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.prod_prober_dispatch();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  SELECT count(*) INTO v_cnt FROM net._lane_posts;

  -- RED-UNDER: switch the trimmed-line-break guard off — its condition becomes `IF FALSE THEN`.
  --            A token with an embedded newline then builds an Authorization header carrying a
  --            second header line after the break. D3 and D4 stay GREEN under this mutation
  --            (their tokens are refused by the blank guard first), so D5 is the first failure.
  -- RED-UNDER-M: {"arm":"D5","apply":[{"kind":"edit","file":"supabase/migrations/20261207120000_prod_prober_dispatch.sql","find":"  IF v_tok ~ E'[\\r\\n]' THEN","replace":"  IF FALSE THEN","occurrences":1}]}
  IF NOT v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D5): prod_prober_dispatch() RETURNED with a token carrying an embedded line break. A header built from it would carry whatever follows the break as a header of its own.';
  END IF;
  IF v_msg !~ 'github_prober_dispatch_token' THEN
    RAISE EXCEPTION 'TEST FAILED (D5): the callable did raise on an embedded line break, but its message does not name github_prober_dispatch_token — it reads: %.', COALESCE(v_msg, 'NULL');
  END IF;
  IF position('half-one-xyz' IN v_msg) > 0 OR position('half-two-xyz' IN v_msg) > 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D5): the line-break refusal ECHOED part of the token — it reads: %. RAISE text lands in cron.job_run_details and the Postgres log, and this repository is public.', v_msg;
  END IF;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D5): % outbound post(s) were recorded despite an embedded line break, expected ZERO.', v_cnt;
  END IF;

  -- The trailing half: a carriage return and newline after the token are trimmed, not refused.
  DELETE FROM vault.decrypted_secrets WHERE name = 'github_prober_dispatch_token';
  PERFORM vault.create_secret('arm-fixture-token-crlf' || E'\r\n', 'github_prober_dispatch_token', 'phase 280 gate fixture');
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.prod_prober_dispatch();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  SELECT count(*) INTO v_cnt FROM net._lane_posts;
  SELECT p.headers INTO v_hdrs FROM net._lane_posts p ORDER BY p.id DESC LIMIT 1;
  IF v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D5): prod_prober_dispatch() RAISED on a token with only a TRAILING carriage return and newline: %. A pasted trailing line break is trimmed, not refused.', COALESCE(v_msg, 'NULL');
  END IF;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (D5): a token with a trailing line break produced % post(s), expected EXACTLY 1.', v_cnt;
  END IF;
  IF v_hdrs ->> 'Authorization' IS DISTINCT FROM 'Bearer arm-fixture-token-crlf' THEN
    RAISE EXCEPTION 'TEST FAILED (D5): the Authorization header is %, expected Bearer plus the token WITHOUT its trailing carriage return and newline.', COALESCE(quote_literal(v_hdrs ->> 'Authorization'), 'NULL');
  END IF;

  -- ===== ARM D6 — a DUPLICATE secret ⇒ refusal, by name, echoing no value ==========
  -- ----- D6-SETUP: one valid row, the stand-in's primary key dropped, a second row -----
  -- The stand-in keys vault.decrypted_secrets on `name`, so create_secret cannot make two rows of
  -- one name. The key is dropped inside this rolled-back transaction, and a second row inserted.
  v_setup := NULL;
  BEGIN
    DELETE FROM vault.decrypted_secrets WHERE name = 'github_prober_dispatch_token';
    PERFORM vault.create_secret('arm-fixture-token-dup-a', 'github_prober_dispatch_token', 'phase 280 gate fixture');
    ALTER TABLE vault.decrypted_secrets DROP CONSTRAINT decrypted_secrets_pkey;
    INSERT INTO vault.decrypted_secrets (name, decrypted_secret) VALUES ('github_prober_dispatch_token', 'arm-fixture-token-dup-b');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D6-SETUP): could not make two vault rows named github_prober_dispatch_token (%), so ARM D6 below would be asking whether a duplicate is refused of a database holding one row.', v_setup;
  END IF;
  SELECT count(*) INTO v_cnt FROM vault.decrypted_secrets WHERE name = 'github_prober_dispatch_token';
  IF v_cnt <> 2 THEN
    RAISE EXCEPTION 'TEST FAILED (D6-SETUP): the vault stand-in holds % row(s) named github_prober_dispatch_token, expected 2.', v_cnt;
  END IF;
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.prod_prober_dispatch();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  SELECT count(*) INTO v_cnt FROM net._lane_posts;

  -- RED-UNDER: switch the duplicate guard off — `IF v_cnt > 1 THEN` becomes `IF FALSE THEN`.
  --            max() then picks one of the two tokens and the post goes out with whichever
  --            sorts last, so which credential leaves the database depends on an accident of
  --            ordering.
  -- RED-UNDER-M: {"arm":"D6","apply":[{"kind":"edit","file":"supabase/migrations/20261207120000_prod_prober_dispatch.sql","find":"  IF v_cnt > 1 THEN","replace":"  IF FALSE THEN","occurrences":1}]}
  IF NOT v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D6): prod_prober_dispatch() RETURNED with TWO vault rows named github_prober_dispatch_token. It would have posted one of them chosen by an accident of ordering.';
  END IF;
  IF v_msg !~ 'github_prober_dispatch_token' OR v_msg !~ 'not unique' THEN
    RAISE EXCEPTION 'TEST FAILED (D6): the callable did raise on a duplicate, but its message does not name github_prober_dispatch_token and "not unique" — it reads: %.', COALESCE(v_msg, 'NULL');
  END IF;
  IF position('arm-fixture-token-dup' IN v_msg) > 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D6): the duplicate refusal ECHOED a token value — it reads: %.', v_msg;
  END IF;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D6): % outbound post(s) were recorded despite a duplicate secret, expected ZERO.', v_cnt;
  END IF;

  -- Leave exactly ONE valid row for D7 and D8: remove one of the two by ctid.
  DELETE FROM vault.decrypted_secrets
   WHERE ctid = (SELECT d.ctid FROM vault.decrypted_secrets d WHERE d.name = 'github_prober_dispatch_token' LIMIT 1);
  SELECT count(*), max(decrypted_secret) INTO v_cnt, v_tok FROM vault.decrypted_secrets WHERE name = 'github_prober_dispatch_token';
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'TEST FAILED (D6-SETUP): % row(s) remain after removing one duplicate, expected exactly 1 for ARMS D7 and D8.', v_cnt;
  END IF;

  -- ===== ARM D7 — a FOREIGN ORIGIN ⇒ refusal, echoing neither host nor token ========
  -- ----- D7-SETUP: rewrite ONLY the origin constant's literal to a foreign host -----
  -- ⚠️ The GitHub origin also appears in the allow-list constant, so a blanket replace would
  -- move both and the guard would pass. Only the c_origin declaration is rewritten, and the
  -- rewrite is checked to have changed something.
  v_setup := NULL;
  BEGIN
    v_def := pg_get_functiondef('public.prod_prober_dispatch()'::regprocedure);
    v_def2 := replace(v_def, 'c_origin CONSTANT TEXT := ''https://api.github.com'';', 'c_origin CONSTANT TEXT := ''https://example.invalid'';');
    IF v_def2 = v_def THEN
      RAISE EXCEPTION 'the origin declaration was not found in the live definition, so nothing was rewritten';
    END IF;
    EXECUTE v_def2;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D7-SETUP): could not rewrite prod_prober_dispatch to a foreign origin (%), so ARM D7 below would be asking whether a foreign origin is refused of the unmodified function.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.prod_prober_dispatch();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  SELECT count(*) INTO v_cnt FROM net._lane_posts;

  -- RED-UNDER: switch the destination guard off — `IF NOT (c_origin = ANY (c_allowed_origins))
  --            THEN` becomes `IF FALSE THEN`. The rewritten function then posts the live token
  --            to the foreign host and the Authorization header leaves the database for a host
  --            nobody chose, in a post the scheduler records as a success.
  -- RED-UNDER-M: {"arm":"D7","apply":[{"kind":"edit","file":"supabase/migrations/20261207120000_prod_prober_dispatch.sql","find":"  IF NOT (c_origin = ANY (c_allowed_origins)) THEN","replace":"  IF FALSE THEN","occurrences":1}]}
  IF NOT v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D7): prod_prober_dispatch() RETURNED with its origin constant rewritten to a foreign host. The Vault-held GitHub token would leave the database in an Authorization header to whoever owns that host.';
  END IF;
  IF v_msg !~ 'not an allowed destination' THEN
    RAISE EXCEPTION 'TEST FAILED (D7): the callable did raise with a foreign origin, but its message does not say "not an allowed destination" — it reads: %. If it reads like a raw net.http_post error instead, the guard is absent and the function got further than it should have.', COALESCE(v_msg, 'NULL');
  END IF;
  IF position('example.invalid' IN v_msg) > 0 OR position(v_tok IN v_msg) > 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D7): the destination refusal ECHOED the destination or the token — it reads: %. RAISE text lands in cron.job_run_details and the Postgres log, and this repository is public.', v_msg;
  END IF;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D7): % outbound post(s) were recorded despite the foreign origin, expected ZERO — a refusal that still lets the request out is not a refusal.', v_cnt;
  END IF;

  -- Restore the captured original, then prove the restore with the COMMENT-STRIPPED definition
  -- (lint rule R2) and by equality with what was captured.
  EXECUTE v_def;
  IF position('example.invalid' IN regexp_replace(pg_get_functiondef('public.prod_prober_dispatch()'::regprocedure), '--[^\n]*', '', 'g')) > 0
     OR pg_get_functiondef('public.prod_prober_dispatch()'::regprocedure) IS DISTINCT FROM v_def THEN
    RAISE EXCEPTION 'TEST FAILED (D7): the original definition was not restored after the foreign-origin rewrite, so ARM D8 below would run against the wrong body.';
  END IF;

  -- ===== ARM D8 — NO SWALLOWING HANDLER: a failed post makes the function RAISE =====
  -- ⚠️ MUST BE LAST: it replaces net.http_post for the rest of the transaction.
  -- ----- D8-SETUP: a stub with pg_net's own signature that always raises -----
  v_setup := NULL;
  BEGIN
    EXECUTE $stub$
      CREATE OR REPLACE FUNCTION net.http_post(
        url                  TEXT,
        body                 JSONB DEFAULT NULL,
        params               JSONB DEFAULT '{}'::jsonb,
        headers              JSONB DEFAULT '{"Content-Type": "application/json"}'::jsonb,
        timeout_milliseconds INT DEFAULT 5000
      ) RETURNS BIGINT
      LANGUAGE plpgsql
      AS $body$
      BEGIN
        RAISE EXCEPTION 'lane stub: transport refused';
      END
      $body$
    $stub$;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE;
    v_setup := v_state || ' ' || v_msg;
  END;
  IF v_setup IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (D8-SETUP): could not replace net.http_post with a raising stub (%), so ARM D8 below would be asking whether a failed post is surfaced of a post that cannot fail.', v_setup;
  END IF;
  DELETE FROM net._lane_posts;

  v_raised := false;
  v_msg := NULL;
  BEGIN
    v_ret := public.prod_prober_dispatch();
  EXCEPTION WHEN OTHERS THEN
    v_raised := true;
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
  END;

  -- RED-UNDER: wrap ONLY the post statement in an inner block whose handler returns NULL — a
  --            `BEGIN` goes in front of the `SELECT net.http_post(` statement and
  --            `EXCEPTION WHEN OTHERS THEN RETURN NULL; END;` goes after its `INTO v_req;`. The
  --            failed post then reads as a normal NULL return and the cron tick is green for a
  --            request nobody sent. ⚠️ Scoped to the post, never the function: a function-level
  --            handler would also swallow the RAISEs D3 to D6 assert and redden D3 first.
  -- RED-UNDER-M: {"arm":"D8","apply":[{"kind":"edit","file":"supabase/migrations/20261207120000_prod_prober_dispatch.sql","find":"  SELECT net.http_post(","replace":"  BEGIN\n  SELECT net.http_post(","occurrences":1},{"kind":"edit","file":"supabase/migrations/20261207120000_prod_prober_dispatch.sql","find":"         ) INTO v_req;","replace":"         ) INTO v_req;\n  EXCEPTION WHEN OTHERS THEN RETURN NULL; END;","occurrences":1}]}
  IF NOT v_raised THEN
    RAISE EXCEPTION 'TEST FAILED (D8): prod_prober_dispatch() RETURNED (%) although net.http_post raised. A caught post failure reads as a green cron tick for a request nobody sent.', COALESCE(v_ret::text, 'NULL');
  END IF;
  IF position('lane stub: transport refused' IN v_msg) = 0 THEN
    RAISE EXCEPTION 'TEST FAILED (D8): the callable did raise, but its message does not carry the post''s own failure text — it reads: %. A guard''s RAISE must not be what satisfies this arm.', COALESCE(v_msg, 'NULL');
  END IF;
END $$;

ROLLBACK;
