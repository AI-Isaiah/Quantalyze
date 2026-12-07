-- FIXTURE (red) - R1-set-role, the scope rule refusing in the middle of the
-- privilege-statement remedy.
--
-- Two switches. The first runs a privilege REVOKE and then a SELECT before the
-- reset, so the SELECT is refused. The second runs a role REVOKE with no ON
-- clause (a membership change, not a privilege statement), which is refused too.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;
SET ROLE fixture_grantor;
REVOKE TRUNCATE ON public.fixture_t FROM anon;
SELECT public.fixture_fn(1);
RESET ROLE;
SET ROLE fixture_grantor;
REVOKE fixture_role FROM fixture_owner;
RESET ROLE;
COMMIT;
