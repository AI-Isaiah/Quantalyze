-- FIXTURE (red) - R1-set-role, a switch that is never closed.
--
-- Nothing after the switch resets the role, so whatever runs next in the same
-- session runs under it. The scan cannot see what that is and counts it as a
-- call.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;
SET SESSION ROLE fixture_role;
COMMIT;
