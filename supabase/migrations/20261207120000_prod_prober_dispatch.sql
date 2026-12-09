-- ==========================================================================
-- Migration 20261207120000: public.prod_prober_dispatch(), the PROD-side callable that starts
-- the prober through GitHub's workflow_dispatch API.
-- Phase 280 PROBER, plan 03 (requirement OPSA-01, database half).
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- GitHub's own `schedule:` trigger delivers the prober best-effort, so the contact gap
-- watchdog (public.prod_prober_cadence_check, whose c_contact_ceiling is deliberately NOT
-- touched here) keeps measuring gaps the schedule produces. Founder ruling OPSA-01
-- (recorded in 280-CONTEXT.md), verbatim choice: "Trigger from PROD pg_cron (Recommended)".
-- PROD's hourly pg_cron calls GitHub's workflow_dispatch API for the prober workflow, so the
-- prober runs when PROD says it should, not when GitHub's scheduler gets to it. The founder
-- creates a fine-grained token and stores it in PROD Vault under the name
-- github_prober_dispatch_token. No agent ever handles its value.
--
-- WHAT IT DOES
-- ------------
-- One new owner-only function:
--   public.prod_prober_dispatch() RETURNS bigint
-- It reads the Vault secret, refuses an absent, blank, line-broken or non-unique secret by
-- RAISE, checks its destination by EQUALITY against a constant allow-list holding exactly the
-- GitHub origin, and posts ONE request through net.http_post to the prober workflow's
-- dispatches endpoint. The body names the branch and two workflow inputs: the run mode, and
-- a trigger input saying the call came from pg_cron. That trigger input is what lets the
-- workflow take its unattended exit-0 posture (plan 05 of this phase declares the input and
-- honours it; the body's input keys must be declared workflow_dispatch inputs, or GitHub
-- answers 422 behind a green tick, because net.http_post is fire-and-forget).
-- It returns the pg_net request id. That id is NOT an HTTP status.
--
-- WHAT IT DOES NOT DO
-- -------------------
-- It schedules nothing, reads no table row, calls nothing and does not require the Vault
-- secret to exist at apply time. The live cron.schedule is a runbook-driven live operation
-- (docs/runbooks/prod-prober-dispatch-go-live.md, plan 05), run after the founder has stored
-- the secret. This file auto-applies to shared TEST and then to PROD on merge with no human
-- stop, so everything it contains has to be safe on a database that has no secret yet.
--
-- THE TOKEN'S BLAST RADIUS. A fine-grained token with Actions write on the repository can
-- dispatch ANY workflow_dispatch workflow in it, not only the prober. That is why the secret
-- is read here and nowhere else, why the destination is a constant, why EXECUTE is held by the
-- owner alone, and why no RAISE below ever echoes the token or the destination.
--
-- THE ORIGIN CROSS-CHECK IS UNTOUCHED. Migration 20261127130000 pins the analytics destination
-- to its own set of origins and cross-checks five spellings of it. That migration is not
-- edited: adding the GitHub origin there would let the Railway analytics service key be
-- posted to GitHub. This function carries its own one-element allow-list.
--
-- HOW EACH INPUT IS REFUSED
-- -------------------------
--   * more than one Vault row of that name: RAISE naming the secret and the row count;
--   * NULL, or blank over space, tab, carriage return and newline: RAISE naming the secret;
--   * a value that still carries a carriage return or newline after the TRAILING ones are
--     trimmed: RAISE. A pasted trailing line break is trimmed, an embedded one is refused,
--     so no header can be built from a multi-line value (header injection);
--   * a destination outside the allow-list: RAISE that never echoes the destination.
-- No exception handler wraps the post. If net.http_post is absent or errors, this function
-- RAISES and the cron tick is red. A caught post failure would read as a green tick for a
-- request nobody sent.
--
-- ACL. Supabase default privileges grant EXECUTE on new functions to anon and authenticated
-- directly, so a revoke from PUBLIC alone leaves them with it: the REVOKE names every role.
-- Nothing is granted back. pg_cron runs the job as the owner.
--
-- Plain CREATE FUNCTION, not CREATE OR REPLACE: the name is new, so a collision must fail
-- loud instead of replacing someone else's body.
--
-- The verify block is CATALOGUE-ONLY (pg_proc, proconfig, aclexplode, has_function_privilege,
-- pg_get_functiondef). It reads no table and calls no function, so it applies on schema-only
-- shared TEST exactly as on PROD. It deliberately asserts nothing the gate's twins edit: the
-- endpoint path, the three refusal guards, the destination guard and the post statement. An
-- assertion over any of them would abort a mutated apply, which the mutation runner scores as
-- a defect instead of a bite. The behavioural proof lives in
-- supabase/tests/test_prod_prober_dispatch.sql.
--
-- Rollback: supabase/migrations/down/20261207120000-rollback.sql (manual, never auto-applied).
-- ==========================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- ==========================================================================
-- STEP 1: prod_prober_dispatch, the owner-only dispatcher
-- ==========================================================================
CREATE FUNCTION public.prod_prober_dispatch()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $dispatch$
DECLARE
  v_tok TEXT;
  -- DECLAREd because plpgsql compiles the body WHOLE: a missing DECLARE does not weaken the
  -- statement that uses it, it raises 42601 and the function does not compile at all.
  v_cnt INTEGER;
  v_req BIGINT;
  -- THE DESTINATION, three constants each on its own line. The origin and the path are
  -- joined only at the post. The allow-list is one element, compared by EQUALITY and never
  -- by pattern, so the guard below refuses the post if a later edit moves the origin.
  c_origin CONSTANT TEXT := 'https://api.github.com';
  c_path CONSTANT TEXT := '/repos/AI-Isaiah/Quantalyze/actions/workflows/prod-prober.yml/dispatches';
  c_allowed_origins CONSTANT TEXT[] := ARRAY['https://api.github.com'];
BEGIN
  -- THE VAULT READ: ONE statement, count and value off the SAME scan. Not INTO STRICT:
  -- STRICT raises NO_DATA_FOUND on zero rows, which would replace the by-name message the
  -- gate asserts with a generic P0002. The count form refuses a duplicate BY NAME and leaves
  -- the absent-secret message intact. count = 0 leaves v_tok NULL and the blank guard fires.
  SELECT count(*), max(decrypted_secret) INTO v_cnt, v_tok
    FROM vault.decrypted_secrets
   WHERE name = 'github_prober_dispatch_token';
  IF v_cnt > 1 THEN
    RAISE EXCEPTION 'github_prober_dispatch_token is not unique in vault (% rows) — refusing to pick one', v_cnt;
  END IF;
  -- The trim names its character set: space, tab, carriage return and newline. btrim() with
  -- no set trims spaces only, so a token of tabs or newlines would pass this guard and build
  -- a useless Authorization header that GitHub answers 401 to behind a green tick.
  IF v_tok IS NULL OR btrim(v_tok, E' \t\r\n') = '' THEN
    RAISE EXCEPTION 'github_prober_dispatch_token missing or blank in vault — refusing to send a null or empty Authorization header';
  END IF;
  -- A token pasted into the dashboard commonly carries a trailing line break. Trim it, then
  -- refuse a value that still holds a line break INSIDE it: a header built from that would
  -- carry whatever follows the break as a header of its own.
  v_tok := btrim(v_tok, E' \t\r\n');
  IF v_tok ~ E'[\r\n]' THEN
    RAISE EXCEPTION 'github_prober_dispatch_token carries a line break — refusing to build a header from it';
  END IF;

  -- THE DESTINATION MUST BE ONE THIS FILE ALLOWS. The message does not echo the destination
  -- and never the token: RAISE text lands in cron.job_run_details, the Postgres log and
  -- whatever ships those onward, and this repository is public.
  IF NOT (c_origin = ANY (c_allowed_origins)) THEN
    RAISE EXCEPTION 'prod_prober_dispatch destination is not an allowed destination — refusing to post the GitHub dispatch token. The offending value is deliberately NOT echoed here. Allowed: exactly %', array_to_string(c_allowed_origins, ' or ');
  END IF;

  -- NOTHING BELOW IS WRAPPED IN AN EXCEPTION HANDLER THAT SWALLOWS. net.http_post is ASYNC:
  -- the BIGINT it returns is a REQUEST ID, not an HTTP status, so a request that ends in a
  -- 401, a 422 or a timeout still returns an ordinary id. Do not add a success message here,
  -- nothing at this point knows whether the dispatch landed.
  SELECT net.http_post(
           url := c_origin || c_path,
           headers := jsonb_build_object(
                        'Content-Type', 'application/json',
                        'Accept', 'application/vnd.github+json',
                        'X-GitHub-Api-Version', '2022-11-28',
                        'User-Agent', 'quantalyze-prod-prober-dispatch',
                        'Authorization', 'Bearer ' || v_tok
                      ),
           body := '{"ref":"main","inputs":{"mode":"probe","trigger":"pg_cron"}}'::jsonb,
           timeout_milliseconds := 10000
         ) INTO v_req;
  RETURN v_req;
END
$dispatch$;

-- The owner-alone ACL. Nothing is granted.
REVOKE ALL ON FUNCTION public.prod_prober_dispatch() FROM PUBLIC, anon, authenticated, service_role;

-- ==========================================================================
-- STEP 2: self-verifying DO block (catalogue only)
-- ==========================================================================
-- House style: RAISE EXCEPTION, never a silent NOTICE-skip. Asserts SHAPE, never behaviour and
-- never data, and nothing a gate twin mutates (see the header).
DO $verify$
DECLARE
  -- Every variable is DECLAREd up front: plpgsql compiles a DO block whole.
  v_overloads INTEGER;
  v_fn        OID;
  v_rettype   TEXT;
  v_secdef    BOOLEAN;
  v_config    TEXT[];
  v_srchpath  TEXT;
  v_extra     INTEGER;
  v_body      TEXT;
  -- THE NEEDLE, assembled by CONCATENATION so it is not a second raw copy of the text it
  -- asserts is present. Do NOT tidy it into a single literal.
  v_allow_needle TEXT := 'c_allowed_origins CONSTANT TEXT[] := ARRAY[''https://api.' || 'github.com'']';
BEGIN
  -- 0. The name resolves to EXACTLY ONE function. A SECURITY DEFINER overload created without
  --    an explicit REVOKE carries the default ACL, which grants EXECUTE to PUBLIC.
  SELECT count(*) INTO v_overloads
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'prod_prober_dispatch';
  IF v_overloads <> 1 THEN
    RAISE EXCEPTION 'Migration 20261207120000: public.prod_prober_dispatch resolves to % functions in schema public, expected exactly 1', v_overloads;
  END IF;

  -- 1. It takes NO arguments: a caller-supplied url or token on a SECURITY DEFINER function is
  --    the attack surface.
  v_fn := to_regprocedure('public.prod_prober_dispatch()');
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'Migration 20261207120000: public.prod_prober_dispatch() takes arguments or is missing';
  END IF;

  -- 2. It returns bigint, the request id.
  SELECT pg_get_function_result(v_fn) INTO v_rettype;
  IF v_rettype IS DISTINCT FROM 'bigint' THEN
    RAISE EXCEPTION 'Migration 20261207120000: prod_prober_dispatch returns % (expected bigint)', v_rettype;
  END IF;

  -- 3. SECURITY DEFINER with a pinned search_path, compared BY VALUE.
  SELECT p.prosecdef, p.proconfig INTO v_secdef, v_config FROM pg_proc p WHERE p.oid = v_fn;
  IF NOT v_secdef THEN
    RAISE EXCEPTION 'Migration 20261207120000: prod_prober_dispatch is not SECURITY DEFINER, so it reads the secret store as the caller';
  END IF;
  SELECT c INTO v_srchpath
    FROM unnest(COALESCE(v_config, ARRAY[]::TEXT[])) AS c
   WHERE c LIKE 'search_path=%';
  IF v_srchpath IS NULL OR regexp_replace(v_srchpath, '\s', '', 'g') <> 'search_path=public,pg_catalog' THEN
    RAISE EXCEPTION 'Migration 20261207120000: prod_prober_dispatch must pin search_path to public, pg_catalog (found %)', v_srchpath;
  END IF;

  -- 4. EXECUTE is held by the OWNER ALONE. aclexplode over proacl enumerates the grantees
  --    instead of interrogating a guessed list; COALESCE(proacl, acldefault(...)) makes a NULL
  --    acl explicit, because its MEANING is the default ACL, which grants EXECUTE to PUBLIC.
  SELECT count(*) INTO v_extra
    FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.oid = v_fn AND a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner;
  IF v_extra <> 0 THEN
    RAISE EXCEPTION 'Migration 20261207120000: prod_prober_dispatch grants EXECUTE to % role(s) besides its owner. It reads a live GitHub token out of the Vault as its DEFINER and posts it in an outbound header, so every extra grantee can force a live secret-bearing request on demand', v_extra;
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'Migration 20261207120000: anon, authenticated or service_role holds EXECUTE on prod_prober_dispatch';
  END IF;

  -- 5. The EXECUTABLE text, comments stripped so prose describing a rule cannot satisfy it,
  --    carries the allow-list declaration with exactly the GitHub origin. position(), not a
  --    pattern match: the claim is byte presence.
  v_body := regexp_replace(regexp_replace(pg_get_functiondef(v_fn), '/\*.*?\*/', '', 'gs'), '--.*', '', 'gn');
  IF v_body IS NULL OR length(v_body) < 500 THEN
    RAISE EXCEPTION 'Migration 20261207120000: the comment-stripped definition of prod_prober_dispatch is % character(s), so the check below would pass over nothing', COALESCE(length(v_body), 0);
  END IF;
  IF position(v_allow_needle IN v_body) = 0 THEN
    RAISE EXCEPTION 'Migration 20261207120000: the body of prod_prober_dispatch does not declare its allow-list as exactly the one GitHub origin';
  END IF;

  RAISE NOTICE 'Migration 20261207120000: prod_prober_dispatch installed (catalogue verified: no-argument bigint SECDEF, pinned search_path, owner-only EXECUTE, one-origin allow-list).';
END
$verify$;

COMMIT;

-- ==========================================================================
-- END OF MIGRATION 20261207120000
-- ==========================================================================
-- Downstream consumers (later plans of Phase 280): the workflow_dispatch trigger input and the
-- go-live runbook that schedules this function. Nothing calls it until that runbook runs.
