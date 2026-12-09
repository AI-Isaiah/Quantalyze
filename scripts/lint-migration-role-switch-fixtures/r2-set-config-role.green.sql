-- FIXTURE (green) - R2-set-config-role.
--
-- Ordinary set_config calls on other parameters, and a role set_config closed
-- by the very next statement.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;

SELECT set_config('quantalyze.sanitize_in_progress', 'on', true);
SELECT pg_catalog.set_config('search_path', '', true);

SELECT set_config('role', 'fixture_role', true);
RESET ROLE;

COMMIT;
