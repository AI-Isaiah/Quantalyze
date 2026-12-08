-- FIXTURE (red) - R1-set-role.
--
-- A role switch followed by a statement that is not a privilege GRANT or REVOKE
-- before the switch is closed. The SELECT can call a function the switched role
-- is refused EXECUTE on, which kills the backend on the production image.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;
SET LOCAL ROLE fixture_role;
SELECT public.fixture_fn(1);
RESET ROLE;
COMMIT;
