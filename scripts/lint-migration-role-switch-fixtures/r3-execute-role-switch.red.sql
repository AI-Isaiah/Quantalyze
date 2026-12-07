-- FIXTURE (red) - R3-execute-role-switch.
--
-- Eight dynamic EXECUTE statements, each on its own line, each carrying a role
-- switch in its literal text, none followed by a scope end: a plain literal, a
-- format() template, the switch in a format() argument, a concatenation, a
-- segment after a semicolon, RETURN QUERY EXECUTE, FOR ... IN EXECUTE, and a
-- set_config role call with doubled quotes.
--
-- This file is a FIXTURE. It is never applied to any database.
DO $fixture$
BEGIN
  EXECUTE 'SET LOCAL ROLE fixture_role';
  EXECUTE format('SET ROLE %I', v_role);
  EXECUTE format('%s', 'SET ROLE fixture_role');
  EXECUTE 'SET ' || 'ROLE fixture_role';
  EXECUTE 'SELECT 1; SET ROLE fixture_role';
  RETURN QUERY EXECUTE 'SET ROLE fixture_role';
  FOR r IN EXECUTE 'SET ROLE fixture_role' LOOP NULL; END LOOP;
  EXECUTE 'SELECT set_config(''role'', ''fixture_role'', true)';
END
$fixture$;
