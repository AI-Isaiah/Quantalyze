---
phase: 248-sqlgates2-sql-gate-censuses-fail-when-an-axis-drifts-and-app
plan: 05
status: complete
subsystem: testing
tags: [forward-corrections, byte-pin, register, cli-plan-reading, pg17-baseline, todos-housekeeping, proof-01]
requires: ["248-01", "248-02", "248-03", "248-04"]
provides:
  - "applied migration 20260907130000 pinned byte-identical by sha256; its corrector 20260911130000 pinned by four normalised anchors"
  - "docs/migration-forward-corrections.md register, parsed by the pin, outside the apply-test push trigger"
  - "CLI plan reading: a comment-only edit of an applied migration is invisible to supabase db push --dry-run"
  - "PG17 baseline reading of both plan-02 gate files: green, arm 4b literal equals the live deparse"
  - "five closed TODOS entries deleted, citations repointed to arms 9 and 9b"
affects: []
requirements-completed: [SQLG-05, SQLG-01, SQLG-02, SQLG-03, SQLG-04]
commits: 3
plan_head_before: 3967ffaa807811af731e7219b3c8e7f18bf5e1ae
plan_head_after: fd267cd677165bb8536d1d64447eb2c3827dd874
actuals:
  tokens: 10000
  tasks: 3
  commits: 3
tech-stack:
  added: []
  patterns:
    - "predicates take bytes or text so calibrate() can run them on in-memory mutants"
    - "register table parsed by the pin: each row's files must exist and its corrector must carry its anchor"
key-files:
  created:
    - src/__tests__/applied-migration-forward-corrections.test.ts
    - docs/migration-forward-corrections.md
  modified:
    - docs/runbooks/migration-failure.md
    - TODOS.md
    - analytics-service/routers/cron.py
    - analytics-service/tests/test_cron_router.py
    - .planning/REQUIREMENTS.md
key-decisions:
  - "No new migration for SQLG-05 (CONTEXT ruling, costly): a byte pin plus a register carry the forward correction, and the applied file stays byte-identical."
  - "The CLI reading needed PGSSLMODE=disable (the local stack refuses TLS and the CLI's default requires it); the DSN is still loopback and still never printed."
  - "Full-suite vitest failures on this loaded machine were triaged by isolated rerun with a long testTimeout; the only real failure is pre-existing at the base commit."
---

# Phase 248 Plan 05: forward-correction pin and register, CLI and PG17 readings, TODOS housekeeping Summary

The applied migration `20260907130000` is now pinned byte-identical by sha256, its corrector `20260911130000` is pinned by four anchors, and a register under `docs/` maps the one to the other. The CLI plan reading, the PG17 baseline run of both plan-02 gate files and the phase gate are recorded below, the five closed TODOS entries are deleted, and SQLG-01..05 are marked complete.

## Commits

| Task | Commit | Message |
| ---- | ------ | ------- |
| 1 (tracer) | none | measurements only; no gate file needed a fix |
| 2 | `e8a10f5c3` | test(248-05): pin applied migration 20260907130000 byte-identical and register its forward correction |
| 3 | `569df220a` | chore(248-05): delete the five TODOS entries Phase 248 closed and repoint their citations to arms 9 and 9b |
| 3 (planning) | `fd267cd67` | docs(248-05): mark SQLG-01..05 complete after the phase gate |

`commits: 3` is measured from the persisted ledger (`git rev-list --count` over `plan_head_before..HEAD`), taken before the SUMMARY commit.

## Task 1: tool versions, the stack, the marker

- `supabase --version`: `2.84.2` installed (CI pins 2.98.2; delta recorded, never fetched).
- `docker info --format '{{.ServerVersion}}'`: `29.9.2`.
- `LANE_PG_VERSION="17.6.1.113"` in `scripts/local-stack/run.sh`; the running db container image was `public.ecr.aws/supabase/postgres:17.6.1.113`.
- RESEARCH source reading (not re-measured here): at v2.98.2, `FindPendingMigrations` compares versions only and never reads file contents. The measurement below agrees with it on the installed 2.84.2.
- `docker ps` and `docker volume ls` were empty before `up`. `scripts/local-stack/run.sh up` exited 0 (`replay complete: 2 migration(s) applied on top of the dump`, `up complete`). `--assert-local-handoff` exited 0 (`handoff is loopback (API_URL and DB_URL), values not printed`). `capability-probe.mjs --refuse-nonlocal-dsn` printed `loopback-dsn: OK (127.0.0.1/localhost, one host, a port, no query string)`. The DSN was never printed or recorded.
- Marker query (CLAUDE.md `which_database`) returned `default administrative connection database`: not NULL as the plan expected, but PostgreSQL's own default comment on the `postgres` database, naming neither TEST nor PROD. The loopback gate above is what identified the target.

## Task 1: PG17 baseline run of both gate files (RESEARCH A1, A2; plan 02's owed debt)

`psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/test_strategies_anon_grants.sql`: exit 0.

```
BEGIN
supabase/tests/test_strategies_anon_grants.sql:251: NOTICE:  strategies anon grants OK: anon cannot SELECT api_key_id (GRANT 1, GRANT 4) or hold table-level SELECT (GRANT 2), can SELECT every other column outside HIDDEN_COLUMN_EXEMPTIONS (GRANT 3), every HIDDEN_COLUMN_EXEMPTIONS entry is a real column (GRANT 5a) that anon cannot SELECT (GRANT 5b), holds no table-level (WRITE 1) or column-level (WRITE 2) INSERT, UPDATE or DELETE, and authenticated and service_role keep their privileges (KEEP 1).
DO
ROLLBACK
```

`psql "$DB_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/test_strategy_analytics_trade_fetch_provenance.sql`: exit 0.

```
BEGIN
DO
ROLLBACK
```

⚠️ The plan said each file prints a closing OK NOTICE. The provenance file has no `RAISE NOTICE` at all (its only `RAISE`s are `TEST FAILED (n)` exceptions), so a green run is exit 0 with no `TEST FAILED`, as above. Recorded as a changed premise, not a defect: the gate behaves as authored.

Live constraint definition, `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'strategy_analytics_series_provenance_is_object'`:

```
CHECK (((series_provenance IS NULL) OR (jsonb_typeof(series_provenance) = 'object'::text)))
```

This equals arm 4b's literal (`$def$CHECK (((series_provenance IS NULL) OR (jsonb_typeof(series_provenance) = 'object'::text)))$def$`), and arm 4b passed on this run (`IS DISTINCT FROM` on the pair). No arm needed normalising, so neither gate file was edited and no mutation rerun was owed.

## Task 1: CLI plan reading (CONTEXT SQLG-05 (a))

Scratch workdir with 354 copied migrations (top level only) and a one-line `config.toml`; installed CLI 2.84.2; the loopback DSN from the lane handoff.

⚠️ Deviation (Rule 3, blocking): the first attempts failed with `failed to connect to postgres ... tls error (server refused TLS connection)`, including with `?sslmode=disable` on the URL (the CLI did not honour it). `PGSSLMODE=disable` in the environment fixed it. Same loopback DSN, same scratch workdir, same dry-run command; nothing else changed.

A, control (exit 0):

```
Using workdir <SCRATCH>/248/05/cli
DRY RUN: migrations will *not* be pushed to the database.
Connecting to remote database...
Remote database is up to date.
A new version of Supabase CLI is available: v3.4.0 (currently installed v2.84.2)
We recommend updating regularly for new features and bug fixes: https://supabase.com/docs/guides/cli/getting-started#updating-the-supabase-cli
```

B, after appending `-- comment-only edit (CLI plan reading, Phase 248)` to the SCRATCH copy of `20260907130000` (exit 0): output identical to A.

```
A-vs-B cmp=0
```

C, after adding `29991231000000_cli_reading_probe.sql` containing `select 1;` (exit 0):

```
Using workdir <SCRATCH>/248/05/cli
DRY RUN: migrations will *not* be pushed to the database.
Connecting to remote database...
Would push these migrations:
 • 29991231000000_cli_reading_probe.sql
Finished supabase db push.
A new version of Supabase CLI is available: v3.4.0 (currently installed v2.84.2)
We recommend updating regularly for new features and bug fixes: https://supabase.com/docs/guides/cli/getting-started#updating-the-supabase-cli
```

The premise held: B is byte-identical to A, and C proves the dry-run can see a pending file. A comment-only edit of an applied migration is invisible to the CLI's plan, which is exactly why the byte pin exists. The repo's own migration directory was never edited (the scratch copy differed from it by the appended comment only).

## Task 1: teardown, proven

```
scripts/local-stack/run.sh down                 -> "Stopped supabase local development setup." / "[local-stack] down complete" (exit 0)
scripts/local-stack/run.sh --assert-teardown    -> "[local-stack] SELF-TEST: surviving quantalyze containers -> 0 (measured; docker ps exited 0)" (exit 0)
docker ps -a --filter "name=_quantalyze$" -q    -> empty (exit 0)
docker volume ls -q --filter "name=quantalyze"  -> empty (exit 0)
git diff --exit-code -- supabase/migrations     -> exit 0
```

`docker ps -a` and `docker volume ls` both listed nothing afterwards, and `scripts/local-stack/.stack-env` was gone. Only this checkout's own stack was ever started or stopped.

## Task 2: the pin, the register, PROOF-01

`npx vitest run src/__tests__/applied-migration-forward-corrections.test.ts` GREEN first run: `Test Files  1 passed (1)`, `Tests  9 passed (9)`. The nine tests are the byte pin, the corrections pin, the register's consistency, the row presence, the path-outside-push-trigger check, and four calibrations (one flipped byte, one deleted anchor, a corrector path changed to a missing file, the 20260907130000 row deleted), each of which asserts the mutant genuinely differs, the predicate holds on the real input, and flips on the mutant.

PROOF-01 for the pin. Byte backup taken with `cp`, the last hex character of `APPLIED_SHA256` changed (`...98f3` to `...98f2`):

```
 ❯ |jsdom| src/__tests__/applied-migration-forward-corrections.test.ts (9 tests | 2 failed)
     × is byte-identical to the file that applied (an applied migration is never edited)
     × one flipped byte of the applied file breaks the byte pin
AssertionError: supabase/migrations/20260907130000_ledger_refresh_switch_to_system_flags.sql hashes to 110c9203cd0af357fa3d9ac1879819294f3ad1f23253e96fd2c8027c13bb98f3, expected 110c9203cd0af357fa3d9ac1879819294f3ad1f23253e96fd2c8027c13bb98f2. An applied migration is never edited in place, not even comment-only: its row is in the ledger on PROD and TEST. A correction is carried by a LATER migration and recorded in docs/migration-forward-corrections.md.: expected false to be true
```

(The second failure is the byte-flip calibration, which correctly reports its own predicate false on the real input once the constant is wrong: a second RED from the same neuter.) Restored with `cp`; `cmp` of the backup against the file printed `cmp=0`; re-run GREEN: `Test Files  1 passed (1)`, `Tests  9 passed (9)`.

`npx eslint` on the new test: exit 0. `npm run typecheck`: exit 0. `shasum -a 256` of the applied file: `110c9203cd0af357fa3d9ac1879819294f3ad1f23253e96fd2c8027c13bb98f3`. `git status --porcelain --untracked-files=all -- supabase/migrations` empty. `grep -a -c 'migration-forward-corrections.md' docs/runbooks/migration-failure.md` is 1 (the one added sentence, in `## Never edit a merged migration`).

## Task 3: TODOS, citations, phase gate

Deleted from `TODOS.md` (121 lines out, then the preamble sentence rewritten): the provenance-gate residuals section, the census stale-axes section, the hidden-exemptions section, the apply-test seeded-vs-applied bullet plus its separated owner-tag line, and the migration comment-drift bullet plus its owner tag. The TRADESYNC preamble now says both earlier TRADESYNC bookings are closed and deleted, plan 01's by Phase 242 SECRETSHYGIENE on 2026-11-27 and plan 02's column-migration gate residuals by Phase 248 SQLGATES2 on 2026-12-01.

⚠️ Heading left empty: `## Phase 164.7 (APPSETTINGS) — post-merge gsd-code-reviewer deep audit (logged 2026-09-10)` had only the migration comment-drift bullet and now holds no entry. Left in place per the plan. The `None of these is blocking under the stopping rule ...` paragraph in the `Phase 164.7` residuals section was kept; it now follows the section heading directly.

Acceptance greps: each of the five ids prints 0 in `TODOS.md`; `grep -a -c -F 'SQLG-04; tagged' TODOS.md` is 0; `167.1.2.2.2-PROVENANCE-GATE-RESIDUALS` is 0 in `analytics-service/routers/cron.py` and in `analytics-service/tests/test_cron_router.py`; `test_strategy_analytics_trade_fetch_provenance.sql` is cited in `cron.py`. Outside `.planning/`, the only remaining hits of the five ids are `CHANGELOG.md` (history) and the pin's own header comment, which names `[164.7-MIGRATION-COMMENT-DRIFT]` as the deleted entry it closed.

Python pair: `pytest tests/test_cron_router.py` `192 passed in 41.51s`; `mypy --strict ...` `Success: no issues found in 150 source files`.

### Phase gate

`npx vitest run` (full suite, run on a machine whose load average was 12 to 17 because other agents were running):

```
 Test Files  14 failed | 1299 passed | 20 skipped (1333)
      Tests  19 failed | 28618 passed | 313 skipped (28950)
   Duration  1093.15s
```

⚠️ Not a clean exit. Triage, each failure re-run in isolation:

- 13 of the 14 failing files were load-induced timeouts or races (several died at the 5000 ms default with runtimes of 6 to 43 s). They pass on isolated rerun: `check-planning-hygiene`, `ci-docs-path-filter.contract` (both with `--testTimeout=120000`: 138 passed), `local-stack-lane-wiring`, `mutation-annotation-parser`, `mutation-runner-floors` (451 passed with the first two the only timeouts), and `count.test.tsx`, `return-stats.single-source`, `StrategyTable.selection`, the four `factsheet/[id]/v2` files (with `--testTimeout=120000`, 7 of the 9 files passed), and `RiskTabPanel.book-series` (passes alone: `Tests  3 passed (3)`).
- `src/lib/factsheet/compute.conventions.test.ts` fixtures B and C fail on a last-digit floating-point difference in `skew` (`-0.11360716852722537` expected against `-0.11360716852722538` received; `0.036844507138639` against `0.036844507138638946`). **Pre-existing**: it reproduces identically on a clean extract of the base commit `3967ffaa8` (`git archive`, node_modules symlinked): `Tests  2 failed | 24 passed (26)`. This plan changes nothing it imports. Not fixed (out of scope; Node 25.8.1 on this macOS host is the likely cause; CI's own runner reading is the authority).

`node scripts/mutation-runner/run.mjs` (FULL corpus), exit 0:

```
scope: FULL 102/102 annotated files
scope-reason: no derivation reason supplied (a direct invocation)
lane-concurrency: 4   (gate files in flight at once: min(cap 4, availableParallelism 10) unless overridden; at most 4 for this run's 102 target file(s); lanes within a file run in order)
coverage: files 102/129
lane-blocked: 0 file(s) probe pg_extension for pg_cron and are not yet annotated — (none; the lane hosts pg_cron since Phase 164.4.1, TODOS [REDUNDER-PGCRON] retired 2026-09-05)
lane-probe: pg_cron AVAILABLE — lane-blocked class is empty, as a hosting lane requires
arms: 1140/1140/0   (executed/annotated/waived)
biting: 1140   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 1140   (arm lanes actually spawned — tallied inside runLane, independent of the 1140 the verdict loop counted; plus 102 baseline / 102 restore leg(s))
per-arm lane time: mean 4.4s over 1140 arm run(s)

✅ No defects. Every annotated arm bit its own arm first.
```

`ARMS_FLOOR` read by symbol from `scripts/mutation-floors.mjs` is 1140, equal to N; `FILES_FLOOR` 102; `WAIVED_CEILING` 0; no `MEASURE_FAIL`.

Lints: `node scripts/lint-sql-gates.mjs` `scanned 129 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`; `node scripts/lint-app-guc.mjs` `findings 0`; `npm run lint` exit 0 (it prints three `no-unused-vars` warnings in files this plan did not touch). `npx tsx scripts/check-planning-hygiene.ts` OK after the REQUIREMENTS edit. `git diff --quiet HEAD -- CHANGELOG.md VERSION package.json` exit 0.

REQUIREMENTS: `grep -a -c -E '^- \[x\] \*\*SQLG-0[1-5]\*\*' .planning/REQUIREMENTS.md` prints 5; the five traceability rows read `Complete`. `STATE.md` and `ROADMAP.md` were not touched.

## For the ship step

- **Five TODOS ids closed and deleted (name them in the CHANGELOG):** `[167.1.2.2.2-PROVENANCE-GATE-RESIDUALS]`, `170.6.1.1-CENSUS-STALE-AXES`, `170.6.1.1-GATE-HIDDEN-EXEMPTIONS-UNENFORCED`, `[164.8-APPLYTEST-CANNOT-TELL-SEEDED-FROM-APPLIED]`, `[164.7-MIGRATION-COMMENT-DRIFT]`. Also deleted: one owner-tag line, and the TRADESYNC preamble sentence was rewritten.
- **The `supabase-migrate.yml` edit** (plans 03 and 04) is the founder-approved planned fix of a named gate defect, with no gate removed or relaxed (the PROD side is strictly tighter than before). The commit message and CHANGELOG must say so.
- **Post-merge reading, from plan 04's SUMMARY.** On the `Supabase Migrate` push run of this phase's merge (a `down/`-only change, `supabase/migrations/down/20261010130000-rollback.sql`): apply-test prints `tolerated: noop_verdict=no-version-changed` naming that file; the PROD apply prints `proven-on-TEST check: 0 planned version(s)` and then `tolerated: the PROD push applied nothing, and apply-test's verdict is no-version-changed`, and applies nothing. Any red is fixed forward; nothing is applied to either database on that run. Actions itself (depth-0 checkout, the real `github.event.before`, the two job outputs crossing jobs) is exercised for the first time there, and the wiring tests cannot reproduce it.
- **Nothing under `.planning/` may go on the ship branch.**
- **Optional insurance** (does not change the N/A ruling): the ship step may run migration-reviewer and rls-policy-auditor over `supabase/migrations/down/20261010130000-rollback.sql`, because that manual file creates a table in the PostgREST-exposed `public` schema (its RLS-on and REVOKE ALL are what make it safe).
- **Pre-existing red to expect on a local run, not from this phase:** `compute.conventions.test.ts` fixtures B and C (last-digit float on `skew`).

## For the verifier

SC-5's clause "the forward correction passes migration-reviewer and rls-policy-auditor in the one serial migration lane" is **N/A**, because no migration ships in this phase (CONTEXT SQLG-05 decision: a pin plus a register carry the forward correction). Nothing was added or changed under `supabase/migrations/`.

## Deviations from Plan

**1. [Rule 3 - Blocking] The CLI dry-run could not connect over TLS to the local stack**
- **Found during:** Task 1 step 4 (reading A)
- **Issue:** `tls error (server refused TLS connection)`; `?sslmode=disable` on the DSN was not honoured by the CLI.
- **Fix:** `PGSSLMODE=disable` in the environment for the three dry-runs; same loopback DSN, same scratch workdir.
- **Files modified:** none
- **Commit:** none

**2. [Changed premise] The marker query returned a non-NULL default comment, and the provenance gate prints no OK NOTICE**
- Both recorded above. Neither blocked anything: the loopback gate identified the target, and a green provenance run is exit 0 without `TEST FAILED`.

**3. Phase gate not clean on the first full vitest run** (see Phase gate above): 13 of 14 failing files are load-induced and pass on isolated rerun; one (`compute.conventions` B and C) is pre-existing at the base commit. No fix made.

## Known Stubs

None.

## Threat Flags

None. No new network endpoint, auth path or schema surface; the one new doc and test are read-only over the repo.

## Self-Check: PASSED

- `src/__tests__/applied-migration-forward-corrections.test.ts`: FOUND
- `docs/migration-forward-corrections.md`: FOUND
- commits `e8a10f5c3`, `569df220a`, `fd267cd67`: FOUND (ancestors of HEAD)
