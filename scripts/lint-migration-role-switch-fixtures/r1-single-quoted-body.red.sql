-- FIXTURE (red) - R1-set-role inside a SINGLE-QUOTED body.
--
-- A `DO '...'` block and a `CREATE FUNCTION ... AS '...'` body written as plain
-- string literals instead of dollar quotes. The lexer blanks every plain literal,
-- so the body is invisible to a code scan unless its text is classified on its own:
-- a DO body, a DO LANGUAGE body spanning lines, and a function body that resets
-- the role after a call (a statement between the switch and the reset).
--
-- This file is a FIXTURE. It is never applied to any database.
DO 'BEGIN SET ROLE fixture_role; PERFORM public.fixture_fn(); END';

DO LANGUAGE plpgsql '
BEGIN
  SET LOCAL ROLE fixture_role;
  PERFORM public.fixture_fn();
END';

CREATE FUNCTION public.fixture_wrapper() RETURNS void LANGUAGE plpgsql
AS 'begin set role fixture_role; perform public.fixture_fn(); reset role; end';

-- The LANGUAGE clause may come AFTER the body (DO options are order-free), and its
-- name may be a quoted identifier or a literal instead of a bare word.
DO 'BEGIN SET ROLE fixture_role; PERFORM public.fixture_fn(); END' LANGUAGE plpgsql;

DO
'BEGIN
  SET ROLE fixture_role;
  PERFORM public.fixture_fn();
END'
LANGUAGE plpgsql;

DO LANGUAGE "plpgsql" 'BEGIN SET ROLE fixture_role; PERFORM public.fixture_fn(); END';

DO LANGUAGE 'plpgsql' 'BEGIN SET ROLE fixture_role; PERFORM public.fixture_fn(); END';

-- A `U&` or `E` prefix before the body quote (the body is read as an ordinary literal).
CREATE FUNCTION public.fixture_unicode() RETURNS void LANGUAGE plpgsql
AS U&'begin set role fixture_role; perform public.fixture_fn(); end';

DO E'BEGIN SET ROLE fixture_role; PERFORM public.fixture_fn(); END';

-- A DO body nested inside a dynamic EXECUTE literal, written with doubled quotes and
-- with a dollar-quote.
DO $fixture$
BEGIN
  EXECUTE 'DO ''BEGIN SET ROLE fixture_role; PERFORM public.fixture_fn(); END''';
END
$fixture$;

DO $fixture$
BEGIN
  EXECUTE 'DO $q$ BEGIN SET ROLE fixture_role; PERFORM public.fixture_fn(); END $q$';
END
$fixture$;
