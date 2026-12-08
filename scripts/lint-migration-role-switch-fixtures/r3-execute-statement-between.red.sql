-- FIXTURE (red) - R3-execute-role-switch, a statement INSIDE the literal.
--
-- Each EXECUTE carries the switch and a statement that is not a privilege GRANT
-- or REVOKE in one literal (PL/pgSQL runs a multi-command string in sequence),
-- and a static RESET ROLE follows. The reset looks like the documented remedy and
-- is not: the statement inside the literal runs under the switched role before it.
-- A plain literal, a format() template, and a privilege statement followed by a
-- call.
--
-- This file is a FIXTURE. It is never applied to any database.
DO $fixture$
BEGIN
  EXECUTE 'SET LOCAL ROLE fixture_role; SELECT public.fixture_fn()';
  RESET ROLE;
  EXECUTE format('SET ROLE %I; SELECT public.fixture_fn()', v_role);
  RESET ROLE;
  EXECUTE 'SET ROLE fixture_role; REVOKE ALL ON public.fixture_t FROM PUBLIC; SELECT 1';
  RESET ROLE;
END
$fixture$;
