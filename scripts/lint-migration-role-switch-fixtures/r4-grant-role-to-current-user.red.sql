-- FIXTURE (red) - R4-grant-role-to-current-user.
--
-- A role granted to the current user (no ON clause, so a role grant and not a
-- privilege grant): at top level, with CURRENT_ROLE and a list, in a DO body, and
-- inside a dynamic EXECUTE, and inside a single-quoted DO body, and inside an E body split by `\n`. Refused
-- unconditionally.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;

GRANT authenticated TO CURRENT_USER;
GRANT fixture_a, fixture_b TO current_role WITH ADMIN OPTION;

DO $fixture$
BEGIN
  GRANT fixture_role TO CURRENT_USER;
END
$fixture$;

DO $fixture$
BEGIN
  EXECUTE 'GRANT fixture_role TO CURRENT_USER';
END
$fixture$;

-- A role granted to the current user inside a single-quoted DO body, through a
-- dynamic EXECUTE whose literal carries doubled quotes.
DO 'BEGIN EXECUTE ''GRANT fixture_role TO CURRENT_USER''; END';

-- The same grant in an `E` body whose lines are separated by a `\n` escape.
DO E'BEGIN\nGRANT fixture_role TO CURRENT_USER;\nEND';

COMMIT;
