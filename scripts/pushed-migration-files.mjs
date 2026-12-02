#!/usr/bin/env node
/**
 * Every `supabase/migrations/` path changed in the pushed range, one per line.
 *
 * Phase 248 SQLGATES2, SQLG-04. The `Push migrations to TEST` step in
 * `.github/workflows/supabase-migrate.yml` (job `apply-test`) refuses a push run
 * whose TEST apply applied zero versions. Before it refuses, it needs to know WHICH
 * migration files the push changed, so it can look each one up in TEST's
 * `schema_migrations` ledger and tell a never-executed version from one that
 * already holds real SQL.
 *
 * A SECOND CALLER OF ONE DIFF, NEVER A SECOND IMPLEMENTATION. The range itself is
 * read by `pushRangeFiles` in `scripts/classify-changed-paths.mjs`, the same
 * function `scripts/sql-gate-subset.mjs` calls. It refuses a before-SHA that is
 * absent, not hex, all zeros, forced, not a commit in the clone, or not an ancestor
 * of HEAD, and it diffs two-dot with `--no-renames -z`, so a rename is a delete plus
 * an add. This file only filters its answer to the migrations directory.
 *
 * EXIT CONTRACT
 *   0   the range was read; stdout holds the changed paths, possibly NONE. An empty
 *       stdout is a fact ("no migration path changed"), and only exit 0 says so.
 *   2   the range cannot be determined; stderr carries `MEASURE_FAIL: ...` with the
 *       reason. A caller must read this as "unknown", never as "nothing changed".
 *
 * DELETED PATHS ARE KEPT. 248-CONTEXT defines the no-op as an exactly empty set of
 * CHANGED version files, and a deleted version file is a changed one, so it must
 * reach the ledger classification. Dropping it (as the research prototype did)
 * would let a push that REMOVED a migration read as "no version changed".
 *
 * It reads no database and writes nothing. Inputs come from the environment, never
 * from argv: PUSH_BEFORE_SHA (`github.event.before`) and PUSH_FORCED
 * (`github.event.forced`).
 */
import { pushRangeFiles } from "./classify-changed-paths.mjs";

const range = pushRangeFiles({
  before: process.env.PUSH_BEFORE_SHA,
  forced: process.env.PUSH_FORCED,
  cwd: process.cwd(),
});

if (!range.ok) {
  process.stderr.write(`MEASURE_FAIL: the pushed range cannot be determined: ${range.reason}\n`);
  process.exit(2);
}

for (const path of range.files) {
  if (path.startsWith("supabase/migrations/")) process.stdout.write(`${path}\n`);
}
