-- FIXTURE (green) - R4-grant-role-to-current-user.
--
-- Privilege grants to the current user. An ON clause makes each one a privilege
-- grant and not a role grant, so none is refused. This file deliberately carries
-- no membership grant to a named role: that shape is unmeasured and out of scope.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;

GRANT SELECT ON public.fixture_t TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION public.fixture_fn(integer) TO CURRENT_USER;
GRANT SELECT ON public.fixture_t TO authenticated WITH GRANT OPTION;

COMMIT;
