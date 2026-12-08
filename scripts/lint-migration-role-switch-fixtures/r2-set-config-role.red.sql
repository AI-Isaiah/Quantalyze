-- FIXTURE (red) - R2-set-config-role.
--
-- Three set_config calls that can switch role: a 'role' literal, a 'role'
-- literal behind pg_catalog inside a body (variable value), and a variable
-- target, the last with no reset after it.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;

SELECT set_config('role', 'fixture_role', true);
SELECT public.fixture_fn(1);
RESET ROLE;

DO $fixture$
BEGIN
  PERFORM pg_catalog.set_config('role', v_target, true);
  PERFORM public.fixture_fn(1);
  RESET ROLE;
END
$fixture$;

DO $fixture$
BEGIN
  PERFORM set_config(v_name, 'fixture_role', true);
END
$fixture$;

COMMIT;
