-- FIXTURE (green) - R1-set-role, the documented remedy.
--
-- A switch to the grantor, privilege GRANT and REVOKE statements only (each
-- carries an ON clause and neither can invoke a function), then the scope end.
-- The rule must not fight this shape.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;
SET ROLE fixture_grantor;
REVOKE TRUNCATE ON public.fixture_t FROM anon, authenticated;
RESET ROLE;
SET LOCAL ROLE fixture_grantor;
GRANT SELECT ON public.fixture_t TO authenticated;
REVOKE EXECUTE ON FUNCTION public.fixture_fn(integer) FROM PUBLIC;
SET ROLE NONE;
COMMIT;
