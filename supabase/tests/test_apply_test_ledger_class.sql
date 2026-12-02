-- Test: the ledger-class CASE that `apply-test` runs against TEST's migration ledger
-- classifies every row shape correctly (Phase 248 SQLGATES2, SQLG-04, review SFH-2).
--
-- WHY THIS FILE EXISTS. The `Push migrations to TEST` step in
-- .github/workflows/supabase-migrate.yml decides which migration versions crossed TEST by
-- reading each `supabase_migrations.schema_migrations` row's `statements` column and
-- classifying it: `applied` (real SQL), `seeded` (a restore or local-lane provenance
-- sentence) or `recorded-only` (NULL, empty or blank). Only `applied` rows join
-- `proven_versions`, the set the PROD apply gates on. The executed wiring tests stub psql
-- and print `version|class` rows, so they never run that CASE; before this gate it was
-- text-pinned only, and a change that kept the pinned substrings but moved an arm or a
-- THEN target would have passed CI while mislabelling a seeded row as applied.
--
-- WHAT IT DOES. It builds a temp table of fixture rows, one per shape, classifies them
-- with the IDENTICAL CASE expression the workflow runs, and raises on any
-- misclassification. A vitest pin (src/__tests__/supabase-migrate-test-first.test.ts,
-- "the ledger-class CASE in the workflow and in the gate are the same text") asserts the
-- CASE text here equals the workflow's after whitespace normalisation. Edit one and the
-- pin goes RED until the other matches.
--
-- THE FIVE ARMS, one per fixture group:
--   LEDGER-CLASS 1a  a row whose first statement starts with SEEDED is seeded.
--   LEDGER-CLASS 1b  a row whose first statement says it was not executed on a stack is
--                    seeded, even without the SEEDED prefix (the local-lane writer).
--   LEDGER-CLASS 2a  a NULL statements column is recorded-only.
--   LEDGER-CLASS 2b  an empty array, an array holding only an empty or blank string, and
--                    an array holding only NULL are recorded-only.
--   LEDGER-CLASS 3   real SQL is applied, including a real first statement that starts
--                    with a comment.
-- Every arm also refuses an empty fixture group, so a gate that lost its rows cannot pass.
--
-- Reads nothing from the catalogue: the fixture lives in a temp table, so the gate runs the
-- same on the pg-lane, the local-stack lane and any other database. One transaction.
--
-- ⭐ MACHINE-EXECUTABLE TWINS. Each arm carries a RED-UNDER-M twin that
-- scripts/mutation-runner executes on a throwaway pg-lane cluster. Every twin is an `edit`
-- on this file's own CASE copy (schema in scripts/mutation-runner/GRAMMAR.md). Each
-- needle also appears once inside its own annotation, so every twin carries
-- `occurrences` 2 and mutates the first match, the CASE.
--
-- Usage:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_apply_test_ledger_class.sql
--
-- RED-UNDER-SETUP: {"apply":["scripts/pg-lane/fixtures/01-fixture-core.sql"]}

BEGIN;

CREATE TEMP TABLE ledger_class_fixture (
  version    text PRIMARY KEY,
  arm        text NOT NULL,
  statements text[],
  expected   text NOT NULL
);

INSERT INTO ledger_class_fixture (version, arm, statements, expected) VALUES
  ('20990101000001', '1a', ARRAY['SEEDED by a restore, never run here'], 'seeded'),
  ('20990101000002', '1a', ARRAY['SEEDED from the baseline dump. This migration was NOT executed on TEST.'], 'seeded'),
  ('20990101000003', '1b', ARRAY['carried by the local lane: this migration was NOT executed on this stack'], 'seeded'),
  ('20990101000004', '2a', NULL, 'recorded-only'),
  ('20990101000005', '2b', '{}'::text[], 'recorded-only'),
  ('20990101000006', '2b', ARRAY[''], 'recorded-only'),
  ('20990101000007', '2b', ARRAY['   '], 'recorded-only'),
  ('20990101000008', '2b', ARRAY[NULL]::text[], 'recorded-only'),
  ('20990101000009', '3', ARRAY['CREATE TABLE public.ledger_class_probe (id integer)'], 'applied'),
  ('20990101000010', '3', ARRAY[E'-- add a column\nALTER TABLE public.ledger_class_probe ADD COLUMN c integer', 'SELECT 1'], 'applied');

-- The CASE below is byte-for-byte (after whitespace normalisation) the expression in the
-- `Push migrations to TEST` step. Do not edit it here without editing the workflow.
CREATE TEMP TABLE ledger_class_result AS
SELECT version,
       CASE
         WHEN statements IS NULL OR cardinality(statements) = 0 THEN 'recorded-only'
         WHEN statements[1] LIKE 'SEEDED %' OR statements[1] ~* 'NOT executed on' THEN 'seeded'
         WHEN btrim(array_to_string(statements, '')) = '' THEN 'recorded-only'
         ELSE 'applied'
       END AS class
  FROM ledger_class_fixture;

-- ==========================================================================
-- ARM LEDGER-CLASS 1a — a first statement that starts with SEEDED is seeded.
-- ==========================================================================
DO $c1a$
DECLARE
  v_n   integer;
  v_bad text;
BEGIN
  -- ARM LEDGER-CLASS 1a BEGIN
  -- RED-UNDER: delete the SEEDED-prefix test from the CASE, so a row that only starts
  --            with SEEDED reads as applied.
  -- RED-UNDER-M: {"arm":"LEDGER-CLASS 1a","apply":[{"kind":"edit","file":"supabase/tests/test_apply_test_ledger_class.sql","find":"statements[1] LIKE 'SEEDED %' OR ","replace":"","occurrences":2,"nth":1}]}
  SELECT count(*),
         string_agg(f.version || '=' || r.class, ', ' ORDER BY f.version) FILTER (WHERE r.class IS DISTINCT FROM f.expected)
    INTO v_n, v_bad
    FROM ledger_class_fixture f
    JOIN ledger_class_result r USING (version)
   WHERE f.arm = '1a';
  IF v_n < 1 OR v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (LEDGER-CLASS 1a): a row starting with SEEDED must classify as seeded; fixture rows in the group: % (at least 1 expected), misclassified: [%].', v_n, v_bad;
  END IF;
  -- ARM LEDGER-CLASS 1a END
END $c1a$;

-- ==========================================================================
-- ARM LEDGER-CLASS 1b — a first statement saying it was not executed is seeded.
-- ==========================================================================
DO $c1b$
DECLARE
  v_n   integer;
  v_bad text;
BEGIN
  -- ARM LEDGER-CLASS 1b BEGIN
  -- RED-UNDER: delete the not-executed test from the CASE, so the local-lane provenance
  --            sentence (no SEEDED prefix) reads as applied.
  -- RED-UNDER-M: {"arm":"LEDGER-CLASS 1b","apply":[{"kind":"edit","file":"supabase/tests/test_apply_test_ledger_class.sql","find":" OR statements[1] ~* 'NOT executed on'","replace":"","occurrences":2,"nth":1}]}
  SELECT count(*),
         string_agg(f.version || '=' || r.class, ', ' ORDER BY f.version) FILTER (WHERE r.class IS DISTINCT FROM f.expected)
    INTO v_n, v_bad
    FROM ledger_class_fixture f
    JOIN ledger_class_result r USING (version)
   WHERE f.arm = '1b';
  IF v_n < 1 OR v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (LEDGER-CLASS 1b): a row saying it was not executed must classify as seeded; fixture rows in the group: % (at least 1 expected), misclassified: [%].', v_n, v_bad;
  END IF;
  -- ARM LEDGER-CLASS 1b END
END $c1b$;

-- ==========================================================================
-- ARM LEDGER-CLASS 2a — a NULL statements column is recorded-only.
-- ==========================================================================
DO $c2a$
DECLARE
  v_n   integer;
  v_bad text;
BEGIN
  -- ARM LEDGER-CLASS 2a BEGIN
  -- RED-UNDER: delete the NULL test from the CASE's first WHEN, so a NULL column falls
  --            through every WHEN and reads as applied.
  -- RED-UNDER-M: {"arm":"LEDGER-CLASS 2a","apply":[{"kind":"edit","file":"supabase/tests/test_apply_test_ledger_class.sql","find":"statements IS NULL OR ","replace":"","occurrences":2,"nth":1}]}
  SELECT count(*),
         string_agg(f.version || '=' || r.class, ', ' ORDER BY f.version) FILTER (WHERE r.class IS DISTINCT FROM f.expected)
    INTO v_n, v_bad
    FROM ledger_class_fixture f
    JOIN ledger_class_result r USING (version)
   WHERE f.arm = '2a';
  IF v_n < 1 OR v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (LEDGER-CLASS 2a): a NULL statements column must classify as recorded-only; fixture rows in the group: % (at least 1 expected), misclassified: [%].', v_n, v_bad;
  END IF;
  -- ARM LEDGER-CLASS 2a END
END $c2a$;

-- ==========================================================================
-- ARM LEDGER-CLASS 2b — empty, blank and NULL-only arrays are recorded-only.
-- ==========================================================================
DO $c2b$
DECLARE
  v_n   integer;
  v_bad text;
BEGIN
  -- ARM LEDGER-CLASS 2b BEGIN
  -- RED-UNDER: delete the blank-content WHEN from the CASE, so an array holding only an
  --            empty or blank string, or only NULL, reads as applied.
  -- RED-UNDER-M: {"arm":"LEDGER-CLASS 2b","apply":[{"kind":"edit","file":"supabase/tests/test_apply_test_ledger_class.sql","find":"WHEN btrim(array_to_string(statements, '')) = '' THEN 'recorded-only'\n         ELSE","replace":"ELSE","occurrences":1,"nth":1}]}
  SELECT count(*),
         string_agg(f.version || '=' || r.class, ', ' ORDER BY f.version) FILTER (WHERE r.class IS DISTINCT FROM f.expected)
    INTO v_n, v_bad
    FROM ledger_class_fixture f
    JOIN ledger_class_result r USING (version)
   WHERE f.arm = '2b';
  IF v_n < 1 OR v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (LEDGER-CLASS 2b): an empty array, a blank string and a NULL-only array must classify as recorded-only; fixture rows in the group: % (at least 1 expected), misclassified: [%].', v_n, v_bad;
  END IF;
  -- ARM LEDGER-CLASS 2b END
END $c2b$;

-- ==========================================================================
-- ARM LEDGER-CLASS 3 — real SQL is applied, including one that opens with a comment.
-- ==========================================================================
DO $c3$
DECLARE
  v_n   integer;
  v_bad text;
BEGIN
  -- ARM LEDGER-CLASS 3 BEGIN
  -- RED-UNDER: point the CASE's final ELSE at seeded, so real SQL stops reading as
  --            applied and no version could ever join the proof set.
  -- RED-UNDER-M: {"arm":"LEDGER-CLASS 3","apply":[{"kind":"edit","file":"supabase/tests/test_apply_test_ledger_class.sql","find":"ELSE 'applied'","replace":"ELSE 'seeded'","occurrences":2,"nth":1}]}
  SELECT count(*),
         string_agg(f.version || '=' || r.class, ', ' ORDER BY f.version) FILTER (WHERE r.class IS DISTINCT FROM f.expected)
    INTO v_n, v_bad
    FROM ledger_class_fixture f
    JOIN ledger_class_result r USING (version)
   WHERE f.arm = '3';
  IF v_n < 1 OR v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'TEST FAILED (LEDGER-CLASS 3): real SQL, including a first statement that opens with a comment, must classify as applied; fixture rows in the group: % (at least 1 expected), misclassified: [%].', v_n, v_bad;
  END IF;
  -- ARM LEDGER-CLASS 3 END
END $c3$;

ROLLBACK;
