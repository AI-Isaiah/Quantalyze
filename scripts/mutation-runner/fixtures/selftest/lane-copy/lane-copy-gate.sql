-- The mutation runner's self-test gate for lane copies (`--self-test`, family "lane copy").
--
-- The first three arms each leave something CLUSTER-WIDE behind: a role, a cron job, a server
-- setting. Each is RED for its own trace, so each check can fail. They run first on purpose: if one
-- lane's trace reached the next lane, every later arm would fail with the wrong name, and so would
-- the restore leg. LEAK checks only its own lane's cluster.
--
-- LATE 1 and LATE 2 change a file that is loaded after the copy. SHARED changes a file that is IN
-- the copy, so that arm has to build from zero: started from the copy, it would never see its change.

-- RED-UNDER-SETUP: {"apply":["scripts/mutation-runner/fixtures/selftest/lane-copy/first.sql","scripts/mutation-runner/fixtures/selftest/lane-copy/second.sql","scripts/mutation-runner/fixtures/selftest/lane-copy/third.sql"]}

  -- RED-UNDER: create a role.
  -- RED-UNDER-M: {"arm":"LEAK ROLE","apply":[{"kind":"sql","stmt":"CREATE ROLE lane_copy_leak NOLOGIN"}]}
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lane_copy_leak') THEN
    RAISE EXCEPTION 'TEST FAILED (LEAK ROLE): role lane_copy_leak exists.';
  END IF;
END $$;

  -- RED-UNDER: schedule a job.
  -- RED-UNDER-M: {"arm":"LEAK CRON","apply":[{"kind":"sql","stmt":"SELECT cron.schedule('lane-copy-leak', '36 * * * *', 'SELECT 1')"}]}
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'lane-copy-leak') THEN
    RAISE EXCEPTION 'TEST FAILED (LEAK CRON): cron job lane-copy-leak exists.';
  END IF;
END $$;

  -- RED-UNDER: change a server setting.
  -- RED-UNDER-M: {"arm":"LEAK SETTING","apply":[{"kind":"sql","stmt":"ALTER SYSTEM SET work_mem = '5MB'"}]}
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_file_settings WHERE name = 'work_mem') THEN
    RAISE EXCEPTION 'TEST FAILED (LEAK SETTING): the server configuration sets work_mem.';
  END IF;
END $$;

  -- RED-UNDER: let the id be NULL in third.sql.
  -- RED-UNDER-M: {"arm":"LATE 1","apply":[{"kind":"edit","file":"scripts/mutation-runner/fixtures/selftest/lane-copy/third.sql","find":"id BIGINT NOT NULL","replace":"id BIGINT","occurrences":1}]}
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lane_copy_c' AND column_name = 'id' AND is_nullable = 'YES') THEN
    RAISE EXCEPTION 'TEST FAILED (LATE 1): lane_copy_c.id is nullable.';
  END IF;
END $$;

  -- RED-UNDER: let the label be NULL in third.sql.
  -- RED-UNDER-M: {"arm":"LATE 2","apply":[{"kind":"edit","file":"scripts/mutation-runner/fixtures/selftest/lane-copy/third.sql","find":"label TEXT NOT NULL","replace":"label TEXT","occurrences":1}]}
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lane_copy_c' AND column_name = 'label' AND is_nullable = 'YES') THEN
    RAISE EXCEPTION 'TEST FAILED (LATE 2): lane_copy_c.label is nullable.';
  END IF;
END $$;

  -- RED-UNDER: drop the role from first.sql.
  -- RED-UNDER-M: {"arm":"SHARED","apply":[{"kind":"edit","file":"scripts/mutation-runner/fixtures/selftest/lane-copy/first.sql","find":"CREATE ROLE lane_copy_shared NOLOGIN;\n","replace":"","occurrences":1}]}
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lane_copy_shared') OR NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'lane-copy-shared') THEN
    RAISE EXCEPTION 'TEST FAILED (SHARED): the role or the cron job that first.sql creates is missing.';
  END IF;
END $$;
