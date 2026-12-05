---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
verified: 2026-12-05T22:30:00Z
status: passed
score: 5/5 must-haves verified
verified_at_sha: d8ade055edca4f0f7a1bd9ed690da33a8eaad05e
drift_subjects:
  - supabase/migrations/20261202160000_ops_staleness_delivery_and_episodes.sql
  - supabase/migrations/down/20261202160000-rollback.sql
  - supabase/schema/functions/ops_staleness_check.sql
  - supabase/tests/test_ops_staleness_check.sql
  - analytics-service/routers/cron.py
  - analytics-service/services/mt5_validation_liveness.py
  - analytics-service/services/mt5_session_monitor.py
  - analytics-service/services/ops_alert.py
  - scripts/prod-prober/arms/cron-obs.mjs
  - scripts/prod-prober/arms/freshness.mjs
  - scripts/prod-prober/run.mjs
  - scripts/prod-prober/cron-manifest.json
  - scripts/mutation-floors.mjs
behavior_unverified: 0
overrides_applied: 0
---

# Phase 246: ALERTREADERS Verification Report

**Phase Goal:** Every alert reader sees every row and reports its own failures: delivery read from `net._http_response`, the scrub reader reads every row since its last tick and pages a second same-cause failure, paging at account or cohort level with one recovered notice, and a readable signal for a failed match-engine cron run. Also closes `[233-STRATEGY-FRESHNESS-UNWATCHED]`.
**Verified:** 2026-12-05
**Status:** passed
**Re-verification:** No, initial verification

Method: the verdict rests on the code at `d8ade055e` (the merged phase code from PR #1460 plus the baseline re-dump), on checks I ran locally and on CI check runs bound to the PR head SHA. PROD facts come only from the orchestrator's plan 11 evidence, which I could not and did not re-query. SUMMARY claims were treated as leads, not evidence.

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC-1 (ALRT-05): `ops_staleness_check` reads its own delivery outcome from `net._http_response` and reports a failed delivery; a test drives a pg_net 401 | VERIFIED | The migration records each tick's request ids in its own observer row (`metadata.posts`) and the next tick joins the previous row's ids to `net._http_response` (named columns only: id, status_code, timed_out, error_msg, created; headers and content are never selected). Classification: 2xx without timeout or error is delivered; another status is `non_2xx`; null status, timeout or error is `transport_error`; no row older than the 120 s grace and younger than the pg_net TTL is `no_response`; younger than the grace is pending and carried forward; older than the TTL is `unknown`, never a failure. A failure writes `delivery_cause` and `status = error` on the observer row, without a RAISE (the migration header gives the reason: pg_net sends at commit, so a RAISE would discard the alerts and the row). Arm D1 plants `status_code 401` and asserts one row with status error, `delivery_checked 1`, `delivery_failed 1` and `delivery_cause non_2xx` while the tick still posts. D1 has a RED-UNDER twin that turns the non-2xx branch into `WHEN FALSE`. Companions: D2 to D8, D10 (clean 200, NULL status, no response, in-grace, past-TTL, id recording, unreadable table and column, each with a twin). Outside reader: the prober's cron-obs arm raises `cron-ops-staleness-absent` (fewer than 2 observer rows in 3 h) and `cron-ops-staleness-delivery-failed` (an observer row in 11 h naming a failed or unreadable delivery); both have fixtures and the prober self-test passes 131/131. CI at the PR head: `sql-tests` success, `sql-mutation` success. |
| 2 | SC-2 (ALRT-06): the scrub reader reads every row since its last tick; a second same-cause failure within an hour is paged, not dropped | VERIFIED | `_read_scrub_rows` is a cursor read on `(completed_at, id)`: oldest first, `_SCRUB_BATCH_LIMIT` rows a tick, cold start bounded by `_COLD_LOOKBACK_S`, ties at the cursor timestamp not re-counted against the batch. Each non-scrubbed row pages under `_row_cause` = `<kind>:<md5-8 of row id>`, so row B is a new window key, a new Sentry credit key and a new issue (no `ops_alert.py` window edit was needed, and the test runs the real window and credit logic). `test_a_second_same_kind_failure_twenty_minutes_later_is_admitted_and_credited` asserts two captures and two distinct causes; other tests cover multiple rows between ticks, same-timestamp rows, a failed read leaving the cursor in place. Read failures are logged at ERROR and counted; three in a row page `reader_failed`, then one recovered notice follows. Local run: `test_mt5_validation_liveness.py`, `test_ops_alert.py`, `test_alert_path_handlers_log_at_error.py` and the others in the 204-test batch all pass. Limits (documented in code): state is process-local, so a redeploy can re-page the unrecovered tail inside the lookback once; a cold start keeps at most one batch. |
| 3 | SC-3 (ALRT-07): one key failing two syncs in a row does not page every hour; paging is per account or cohort, followed by one recovered notice | VERIFIED | Writer side (`cron.py`): every `cron_sync` heartbeat carries `run_failed` (0 or 1) and a summary row carries `non_ok_key_tags` (md5-8, sorted, capped at 20); an aborted row carries no tags (absent means no information). Reader side (migration): the retired two-error leg is gone. Cohort episode opens when both newest closed heartbeats say `run_failed = 1`; a key tag opens when both carry it. One outage post per opening, a carried tick posts nothing, a cleared episode posts one recovered notice (a cohort close folds the cleared tags into its single recovered post); the key level is frozen while the cohort episode holds; an episode whose previous post was classified failed is re-posted; a heartbeat that says nothing clears nothing. Route: `ProberCadenceAlert.event` (outage or recovered, default outage) and `subjects` (at most 20 eight-hex tags, schema-validated); an undelivered page answers 503 so the SQL delivery read sees it. Gate arms E1 to E12 (carried cohort silent, recovered notice, one key posts once, the same key on the next hourly tick posts nothing (E4, the headline), key clears, one heartbeat is no episode, aborted run clears nothing, lost post re-sent for key and cohort, key level frozen under a cohort episode, both levels clearing in one tick make one post, a failed run with an empty tag list clears nothing) each carry a twin. `sql-tests` and `sql-mutation` green at the PR head. Local: `test_cron_router.py` (heartbeat fields), `test_prober_cadence_alert.py` (event, subjects, 503) pass. Documented limit: the two-heartbeat legs need two daily `cron_sync` heartbeats on PROD (the job runs once a day), so the first live episode cannot be observed yet. The code and the gate arms prove the behaviour, so this is a time limit and not a gap. |
| 4 | SC-4 (ALRT-08): a failed match-engine cron run produces a readable signal outside the cron, and the check is in the prober cadence manifest so its absence pages | VERIFIED (manifest clause read against the MANIFEST decision, see below) | `cron-obs.mjs` now parses the 2xx body's `status` (first-key fallback regex that survives the 200-character cap) under the founder ruling of 2026-12-01: `total_failure`, `degraded`, `kill_switch_unavailable`, `empty_universe` raise `cron-body-failed`; `ok`, `partial`, `disabled`, `no_allocators` are healthy (`processed:0` included); anything unreadable or outside the eight statuses raises `cron-body-unreadable`, never green. I checked the vocabulary against `routers/match.py`: the statuses the engine returns are covered. The signal is a prober defect, reported outside pg_cron and outside the analytics route; non-2xx, timeout and no response were already paged by the same arm. Fixtures `body-failed.json`, `body-unreadable.json` and a green `ok.json` drive it; prober self-test 131/131. The accepted limit (`partial` with `failed > 0` is healthy under the ruling) is recorded in the arm header. |
| 5 | SC-5 (PROOF-01): each gate goes RED on a neutered copy with its named arm first, is restored from a byte backup (`cp`, `cmp`) and goes GREEN, recorded in the plan SUMMARY; new SQL arms carry `RED-UNDER` twins; migration-reviewer and rls-policy-auditor with no MEDIUM+; one serial migration lane | VERIFIED (one traceability caveat) | Plan SUMMARYs 01 to 10 each carry a PROOF table or block with the neuter, the first RED line naming the test or arm, `cmp=0` and the GREEN line (spot-checked 04, 07, 10 in full). The gate declares 38 arms (`ALL 38 ARMS EXECUTED` sentinel), the `ci.yml` sentinel table row for it reads 38, `ARMS_FLOOR` is 1167 against `WAIVED_CEILING` 0, and the file holds 38 `RED-UNDER:` twin annotations plus their `RED-UNDER-M` edit twins. `sql-mutation` (mutates every annotated arm) is green on the PR head. One migration file only, alone under `supabase/migrations/` for this phase, with a lane-proven rollback. Reviewer clause: the CHANGELOG and PR body record migration-reviewer flagged a backdated stamp (the migration was renumbered, as the REVIEW file also records) and rls-policy-auditor clean. The reviewer reports themselves are not stored in the phase directory, so this clause is attested by the CHANGELOG and PR text only. |

**Score:** 5/5 truths verified (0 behavior-unverified).

Behavior-dependent truths (SC-1 delivery classification, SC-2 cursor and window, SC-3 episode transitions) each have behavioral tests that exercise the transition, not just symbol presence: the SQL arms run in the `sql-tests` lane and are mutated by `sql-mutation` (both success on PR head `5f49a06f0`), and the Python behaviour tests pass locally.

### Manifest clause of SC-4, stated plainly

`scripts/prod-prober/cron-manifest.json` is unchanged by this phase (`git diff` of the merge commit is empty for it), as the MANIFEST decision in CONTEXT requires: no pg_cron job was added or changed. The manifest lists pg_cron jobs, not prober checks. The two jobs the new checks observe are already there and active: `match_engine_cron` (jobid 1, hourly) and `ops_staleness_check` (jobid 44, `40 * * * *`, command `SELECT public.ops_staleness_check();`). Absence is covered three ways: the cron-obs arm raises `cron-no-observation` when no match-engine run is old enough to judge, it raises `cron-ops-staleness-absent` for the observer rows, and `prod_prober_cadence_check` pages when the prober itself goes silent. The job and function names the arm reads are exported constants (`MATCH_ENGINE_JOB`, `OPS_STALENESS_JOB` and their functions) bound to the manifest by a wiring pin in `src/__tests__/prod-prober-wiring.test.ts`, so a renamed job fails a test instead of reading zero rows. I read SC-4's "check is in the prober cadence manifest" as satisfied by those existing rows plus the pin. A reading that demands a new manifest row would contradict the MANIFEST decision, since no new job exists; I found no such row and no reason for one.

### Strategy freshness (`[233-STRATEGY-FRESHNESS-UNWATCHED]`, in goal, not a numbered SC)

`judgeFreshnessStrategies` in `freshness.mjs` pages `freshness-stale` with subject `strategy#<tag>` when a non-archived strategy's newest strategy-mode day trails its key's newest key-mode day by more than `FRESHNESS_BOUND_DAYS` (2), skips a strategy whose key already raised the key-level stale in the same run, counts (does not page) strategies with no series, and raises a measure-fail when nothing in scope was judged. Fixture `strategy-trails-key.json` and the plan 08 neuter table cover it; self-test passes. VERIFIED.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `supabase/migrations/20261202160000_ops_staleness_delivery_and_episodes.sql` | delivery read, episodes, verify block | VERIFIED | 926 lines, one function body, catalogue-only verify block that checks the five `net._http_response` columns and the owner's SELECT; applied to TEST and PROD per plan 11 evidence |
| `supabase/migrations/down/20261202160000-rollback.sql` | manual rollback | VERIFIED | present; lane proof recorded in plan 09 SUMMARY |
| `supabase/schema/functions/ops_staleness_check.sql` | snapshot of the new body | VERIFIED | `--diff-bodies` against the re-dumped baseline: MATCH, hash `16da2e82…` (I re-ran it locally) |
| `supabase/tests/test_ops_staleness_check.sql` | 38 arms with twins | VERIFIED | sentinel names 38 arms; D1 and E1 to E12 inspected |
| `analytics-service/routers/cron.py` | heartbeat fields, route event and subjects, 503 | VERIFIED | diff read in full |
| `analytics-service/services/mt5_validation_liveness.py` | cursor reader, row cause, reader_failed | VERIFIED | code and tests read |
| `scripts/prod-prober/arms/cron-obs.mjs`, `freshness.mjs`, `run.mjs` | body status, ops-staleness reader, strategy freshness | VERIFIED | self-test 131/131 |
| `scripts/mutation-floors.mjs` | floor moved with the arms | VERIFIED | `ARMS_FLOOR` 1167, `FILES_FLOOR` 103, `WAIVED_CEILING` 0 |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| cron_sync heartbeat (`cron.py`) | `ops_staleness_check` episodes | `metadata.run_failed`, `metadata.non_ok_key_tags` | WIRED | writer keys match the keys the SQL reads (`run_failed` compared as integer 0 or 1, tags matched against `^[0-9a-f]{8}$`) |
| `ops_staleness_check` posts | `/api/prober-cadence-alert` | `event`, `subjects`, `cause` body fields | WIRED | body fields match `ProberCadenceAlert`; route 503 is read back by the next tick as `non_2xx` |
| observer row `delivery_cause` | prober cron-obs arm | `OPS_STALENESS_SQL` over `public.cron_runs` | WIRED | counts only, 11 h window, bound to manifest and snapshot by the wiring pin |
| scrub row id | page cause | `_row_cause` md5-8 | WIRED | tested through the real window and credit logic |

### Data-Flow Trace (Level 4)

| Artifact | Data variable | Source | Real data | Status |
|----------|---------------|--------|-----------|--------|
| delivery block | `v_prev_posts` and response rows | previous observer row plus `net._http_response` | yes (PROD plan 11: live body carries the new constants; TTL read) | FLOWING |
| episodes | `v_hb_*` | two newest closed `cron_sync` rows | yes, once the new writer has run on PROD | FLOWING (see limit) |
| cron-obs body arm | `content_head` status | `net._http_response` joined to match runs | yes | FLOWING |

### Behavioral Spot-Checks and Local Runs

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Prober self-test (all arms and fixtures) | `node scripts/prod-prober/run.mjs --self-test` | `SELF-TEST PASSED: 131/131 scenarios` | PASS |
| Alert route, scrub reader, ops_alert, ALRT-04 pin, parity, raw-5xx census | pytest from `analytics-service/` | 204 passed | PASS |
| Cron router, session monitor, terminal scrub | pytest from `analytics-service/` | 335 passed | PASS |
| SQL gate lint, app-guc lint, baseline-content-drift, data-dependence lint (self-tests and corpus) | `node scripts/<lint>.mjs --self-test` and plain | all OK; `baseline-content-drift: findings 0`; `83 refusal(s), 83 allowlisted, 0 NEW` | PASS |
| Snapshot against re-dumped baseline | `node scripts/sql-body-normalize.mjs --diff-bodies …` | `MATCH ops_staleness_check 16da2e82…` | PASS |
| Vitest | not run locally (the worktree has no `node_modules`) | covered by CI `frontend-test (1)` and `(2)`, `frontend-coverage` success on the PR head | SKIPPED locally |
| SQL gate arms | not run locally (needs the Docker lane) | CI `sql-tests`, `sql-mutation` success on the PR head | SKIPPED locally |

### Probe Execution

No phase-declared `probe-*.sh`; the prober self-test above is the runnable probe. N/A.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| ALRT-05 | 246-04, 06, 09, 10, 11 | delivery outcome read from `net._http_response`, failed delivery reported | SATISFIED | SC-1 |
| ALRT-06 | 246-02, 05 | scrub reader reads every row; second same-cause failure paged | SATISFIED | SC-2 |
| ALRT-07 | 246-01, 07, 09, 10, 11 | cohort or account paging once per episode plus one recovered notice | SATISFIED | SC-3 |
| ALRT-08 | 246-03 | failed match-engine run readable outside the cron | SATISFIED | SC-4 |

No orphaned requirements: ALRT-05 to ALRT-08 are the only ones mapped to Phase 246 and all four are claimed by plans. (The REQUIREMENTS tracking table still reads Pending, which is the orchestrator's close-out edit.)

### TODOS closure

The five named ids (F5, F6, N3, WR06, `[233-STRATEGY-FRESHNESS-UNWATCHED]`) have zero hits across `TODOS.md`, `CLAUDE.md`, `docs`, `src`, `scripts`, `analytics-service` and `supabase`. The id-less "Match-engine cron health check missing" bullet is gone, and `167.1.2.2.2-CRONOBS-SCOPE` correctly stays open.

### Anti-Patterns Found

None blocking. No `TBD`, `FIXME` or `XXX` on added lines of any non-planning file in the merge commit. No stubs found in the read paths.

### Post-merge state (plan 11 evidence supplied by the orchestrator, not re-queried)

Both applies succeeded for the merge SHA, the PROD marker named PRODUCTION, the live body carries the new constants, `pg_net.ttl` is 6 hours, the re-dump landed on main and I independently confirmed MATCH locally, and Railway reports the new git sha. The PR-head `sql-gate-lint` red (and the `frontend` aggregator red that follows it) was the expected `baseline-content-drift` row for `ops_staleness_check` before the re-dump (I read the check annotation: `DRIFT ops_staleness_check/0 … no CONTEXT_DRIFT_ALLOWLIST row pins this disagreement`). At `d8ade055e` that step reads `findings 0`. The CI run on the merge SHA was still in progress when I looked, and its `sql-gate-lint` already read red for the same pre-re-dump reason.

### Documented limits (not gaps)

- The two-heartbeat episode legs (cohort and per-key outage and recovered) need two daily `cron_sync` heartbeats carrying the new fields on PROD, so they cannot occur before the day after next. The behaviour is proven by arms E1 to E12 and the Python writer tests; no success criterion depends on observing a live episode.
- The first post-apply observer tick row and the next prober run's reading are plan 11's own evidence and are recorded by the orchestrator in `246-11-SUMMARY.md`. They check the apply, not a success criterion.
- Accepted limits recorded in code and CONTEXT: `partial` with `failed > 0` is healthy under the founder ruling; scrub reader state is process-local and a redeploy may re-page the unrecovered tail once; a sustained outage re-pages about every second hourly tick (3720 s horizon, review R2-M1); `prod_prober_cadence_check`'s own posts are still read by nobody (named as out of scope in CONTEXT).

### Advisory observations (WARNING-level, no action required for the verdict)

1. SC-5's migration-reviewer and rls-policy-auditor clause is attested by the CHANGELOG and PR body only; the reports are not in the phase directory. A reader who wants the raw reports must find them in the session record.
2. `REQUIREMENTS.md` still lists ALRT-05 to ALRT-08 as Pending and the ROADMAP plan rows are unticked; both are the close-out edit.

### Human Verification Required

None. No success criterion needs a human judgement beyond what the code, gates and recorded CI results show.

### Gaps Summary

No gaps. All five success criteria hold in the code at `d8ade055e`. The phase goal is achieved: each alert reader named in the goal now reads its full input and reports its own failures, with behaviour proven by gate arms and tests that were each shown to fail when neutered.

---

_Verified: 2026-12-05_
_Verifier: Claude (gsd-verifier)_

## Addendum 2026-12-05 (orchestrator): plan 11 evidence completed after this report

`246-11-SUMMARY.md` was written after this verification. It adds two post-apply readings that this report took as pending. Neither changes a verdict.
- First observer row after the apply (21:40Z tick): status `ok`, carrying every contract (c) key: `posts`, `delivery_checked`, `delivery_failed`, `delivery_unknown`, `delivery_cause` and `episode`. This supports SC-1 on PROD.
- First prober run after the apply (`47572347017`): `ops_staleness_check` shows 0 failed-delivery and 0 unreadable rows, and there is no `cron-ops-staleness-*` or `cron-body-*` defect. The new strategy-mode check fired 3 `freshness-stale` defects on real stale MT5 strategy series: newest strategy day 2026-11-25 against a key day of 2026-12-04. That is the signal `[233-STRATEGY-FRESHNESS-UNWATCHED]` asked for, and it supports the strategy-freshness verdict. The stale series themselves are routed outside this phase.
