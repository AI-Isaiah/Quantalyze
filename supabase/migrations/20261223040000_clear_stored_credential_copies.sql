-- Migration: a stored credential copy goes when its strategy's link to the key goes. Phase 305 ACCESSLOCK, PR-2.
--
-- ⚠️ OPS: merging supabase/migrations/** to main applies this file to shared TEST FIRST
-- (supabase-migrate.yml `apply-test`) and then AUTO-APPLIES it to PROD once that TEST apply
-- succeeds. There is NO human stop between the merge and the PROD apply, so every review
-- this file needs happens BEFORE the merge.
--
-- strategy_verifications.encrypted_credentials
-- --------------------------------------------
-- Cleared when a strategy stops using a key. The app deletes a key only once no strategy uses it, so the
-- clear belongs to the moment the link goes: strategies.api_key_id changes, or a strategy_keys row is
-- removed. The foreign keys do both when a key row is deleted, which is also how an erasure clears the
-- copies of the strategies a key feeds. No code reads the column, the analytics service stops writing it
-- in the same release, and no client role can select it any more.
--
-- ⛔ DELIBERATELY NO DATA-READING STEP in the self-check: only the catalogue is read, so the
-- schema-only shared TEST database behaves exactly like PROD.
--
-- Rollback: supabase/migrations/down/20261223040000-rollback.sql (manual, off the apply path).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── Cleared with the link ─────────────────────────────────────────────
CREATE FUNCTION public.clear_verification_credentials()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_strategy UUID;
BEGIN
  IF TG_TABLE_NAME = 'strategies' THEN
    v_strategy := OLD.id;
  ELSE
    v_strategy := OLD.strategy_id;
  END IF;
  UPDATE public.strategy_verifications v
     SET encrypted_credentials = NULL
   WHERE v.strategy_id = v_strategy
     AND v.encrypted_credentials IS NOT NULL;
  RETURN NULL;
END;
$$;
COMMENT ON FUNCTION public.clear_verification_credentials() IS
  'Clears the credential copies on a strategy''s verifications when the strategy stops using a key. On strategies and strategy_keys. Phase 305.';
REVOKE ALL ON FUNCTION public.clear_verification_credentials() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER strategies_clear_verification_credentials
  AFTER UPDATE OF api_key_id ON public.strategies
  FOR EACH ROW WHEN (OLD.api_key_id IS NOT NULL AND NEW.api_key_id IS DISTINCT FROM OLD.api_key_id)
  EXECUTE FUNCTION public.clear_verification_credentials();
CREATE TRIGGER strategy_keys_clear_verification_credentials
  AFTER DELETE ON public.strategy_keys
  FOR EACH ROW EXECUTE FUNCTION public.clear_verification_credentials();

DO $grants$
DECLARE
  v_role text;
  v_cols text;
BEGIN
  -- A column REVOKE under a table-level grant does nothing, so the table grant goes and every other
  -- column the role could read comes back. The list is read from the catalogue.
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
      FROM pg_attribute a
     WHERE a.attrelid = 'public.strategy_verifications'::regclass AND a.attnum > 0 AND NOT a.attisdropped
       AND a.attname <> 'encrypted_credentials'
       AND has_column_privilege(v_role, a.attrelid, a.attnum, 'SELECT');
    EXECUTE format('REVOKE SELECT ON TABLE public.strategy_verifications FROM %I', v_role);
    IF v_cols IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON TABLE public.strategy_verifications TO %I', v_cols, v_role);
    END IF;
  END LOOP;
END
$grants$;

-- ── Proof, catalogue only ────────────────────────────────────────────────────
DO $verify$
BEGIN
  IF has_column_privilege('anon', 'public.strategy_verifications', 'encrypted_credentials', 'SELECT')
     OR has_column_privilege('authenticated', 'public.strategy_verifications', 'encrypted_credentials', 'SELECT') THEN
    RAISE EXCEPTION 'migration 20261223040000 failed: a client role can still SELECT strategy_verifications.encrypted_credentials';
  END IF;
END
$verify$;

COMMIT;
