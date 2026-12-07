-- FIXTURE (red) - R1-set-role, every spelling of the switch.
--
-- Each shape sits on its own line and is followed by a call before a reset, so
-- each is refused for the scope rule and not for its spelling alone: the
-- `role =` and `role TO` forms, a quoted "role", a quoted target, bodies,
-- a dollar-quoted EXECUTE, the two clause-level forms, and a canonical switch
-- wrapped in marker-shaped comments (no marker changes anything).
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;

SET role = 'fixture_role';
SELECT public.fixture_fn(1);
RESET ROLE;

SET LOCAL role TO fixture_role;
SELECT public.fixture_fn(1);
RESET ROLE;

SET "role" = fixture_role;
SELECT public.fixture_fn(1);
RESET ROLE;

SET ROLE 'fixture_role';
SELECT public.fixture_fn(1);
RESET ROLE;

SET LOCAL ROLE 'fixture_role';
SELECT public.fixture_fn(1);
RESET ROLE;

DO $fixture$
BEGIN
  SET LOCAL ROLE fixture_role;
  PERFORM public.fixture_fn(1);
  RESET ROLE;
END
$fixture$;

CREATE FUNCTION public.fixture_body() RETURNS void LANGUAGE plpgsql AS $fixture$
BEGIN
  SET LOCAL ROLE fixture_role;
  PERFORM public.fixture_fn(1);
  RESET ROLE;
END
$fixture$;

DO $fixture$
BEGIN
  EXECUTE $q$SET ROLE fixture_role$q$;
  PERFORM public.fixture_fn(1);
  RESET ROLE;
END
$fixture$;

CREATE FUNCTION public.fixture_clause() RETURNS void LANGUAGE sql SET role = 'fixture_role' AS $$ SELECT 1 $$;
SELECT public.fixture_fn(1);
RESET ROLE;

ALTER ROLE fixture_owner SET role TO 'fixture_role';
SELECT public.fixture_fn(1);
RESET ROLE;

-- lint-disable
-- role-switch: allow
SET LOCAL ROLE fixture_role; /* noqa */
SELECT public.fixture_fn(1);
RESET ROLE;

COMMIT;
