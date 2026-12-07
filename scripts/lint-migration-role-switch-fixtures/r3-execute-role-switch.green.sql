-- FIXTURE (green) - R3-execute-role-switch.
--
-- Dynamic EXECUTE statements that are not role switches (including one with a
-- comment inside it that names a switch and a literal that only mentions one
-- mid-statement), the EXECUTE privilege statements and the trigger form, a
-- dynamic switch closed by the very next statement, and a switch whose own
-- literal carries only a privilege REVOKE before the reset.
--
-- This file is a FIXTURE. It is never applied to any database.
BEGIN;

DO $fixture$
BEGIN
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_table);
  EXECUTE 'COMMENT ON TABLE public.fixture_t IS ''never SET ROLE here''';
  EXECUTE format('ALTER TABLE %I ADD COLUMN c integer', -- SET ROLE fixture_role;
                 v_table);
END
$fixture$;

GRANT EXECUTE ON FUNCTION public.fixture_fn(integer) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.fixture_fn(integer) FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
CREATE TRIGGER fixture_trg BEFORE INSERT ON public.fixture_t
  FOR EACH ROW EXECUTE FUNCTION public.fixture_trg_fn();

DO $fixture$
BEGIN
  EXECUTE 'SET LOCAL ROLE fixture_role';
  RESET ROLE;
  EXECUTE 'SET LOCAL ROLE fixture_role; REVOKE ALL ON public.fixture_t FROM PUBLIC';
  RESET ROLE;
END
$fixture$;

COMMIT;
