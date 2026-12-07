-- FIXTURE (green) - R1-set-role.
--
-- Everything here spells SET and ROLE near each other and is NOT a role switch:
-- column assignments, message strings, comments, an ALTER COLUMN, a function
-- clause that sets another parameter, and two switches closed at once.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;

-- SET ROLE fixture_role;
/* SET LOCAL ROLE fixture_role; */

UPDATE public.profiles SET role = 'both' WHERE id = 1;

INSERT INTO public.profiles (id, role) VALUES (1, 'both')
ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;

WITH c AS (SELECT 1)
UPDATE public.profiles SET role = 'both' FROM c;

DO $fixture$
BEGIN
  IF true THEN UPDATE public.profiles SET role = 'both' WHERE id = 1; END IF;
  RAISE EXCEPTION 'do not SET ROLE here';
END
$fixture$;

ALTER TABLE public.fixture_t ALTER COLUMN role SET NOT NULL;

CREATE FUNCTION public.fixture_sp() RETURNS void LANGUAGE sql SET search_path = '' AS $$ SELECT 1 $$;

SET LOCAL ROLE fixture_role;
RESET ROLE;

SET ROLE fixture_role;
SET ROLE NONE;

-- A quoted target is blanked by the masking lexer, quotes included, so the
-- switch statement ends right after the word ROLE. It must still be closed.
SET ROLE 'fixture_role';
RESET ROLE;

-- `E` bodies with backslash escapes, decoded the way PostgreSQL reads them: `\n` is
-- whitespace and `\'` is a quote, so the first is a column assignment and the
-- second is a switch closed by the reset on its next line.
DO E'BEGIN\nUPDATE t SET role = \'a\';\nEND';
DO E'BEGIN SET ROLE fixture_role;\nRESET ROLE; END';

COMMIT;
