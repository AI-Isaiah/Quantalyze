---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 07
subsystem: ops_staleness_check episode state (database half of ALRT-07)
tags: [ops-staleness-check, episodes, cohort, key-tags, recovered-notice, delivery-confirm, sql-gate, mutation-twins, alrt-07]
status: complete

requires:
  - phase: 246
    provides: plan 04's migration, delivery classification and v_prev_failed; plan 01's heartbeat fields run_failed and non_ok_key_tags and the route fields event and subjects
provides:
  - "ops_staleness_check pages a cron_sync run failure once per episode at cohort level and one non-ok key once per episode under its md5-8 tag, each ending in one recovered notice"
  - "observer row key `episode` ({cohort, cohort_opened_at, keys, keys_opened_at}) on every row, and post kinds cohort_outage, cohort_recovered, key_outage, key_recovered"
  - "an episode whose previous post was classified failed is re-posted; one delivered or pending is not"
  - "gate arms S4 and S5 rewritten, E1 to E11 added, each with a RED-UNDER twin (35 arms)"
affects: [246-09, 246-10, 246-11]

actuals:
  tokens: 22300
  tasks: 3
  commits: 3
plan_head_before: 752dd67e4fbd73bd1d20fa8bec01a1082ae8fe8d
plan_head_after: ae3a3f8be32e07c946334e33df41caa2c04aa743

tech-stack:
  added: []
  patterns:
    - "episode state is decided before the observer INSERT, so the row carries the post-decision state and a refusal RAISE still rolls it back with everything else"
    - "an absent heartbeat field reads NULL and is no information: both `failed` and `ok` are TRUE only on an explicit 1 or 0"
    - "tags are filtered to the writer's own shape (eight lowercase hex, at most 20) on read, so nothing odd can reach a post body the route would answer 4xx"

key-files:
  created: []
  modified:
    - supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql
    - supabase/tests/test_ops_staleness_check.sql

key-decisions:
  - "Episodes are judged only while the heartbeat is present and fresh. never_ran and heartbeat_stale post exactly as before and carry the previous episode state unchanged (contract (e) is silent on the overlap; the louder signal wins, as the old ELSIF chain did)."
  - "REFINE-GROUPED implemented exactly as the contract: keys are frozen while the cohort holds (open now, or open and not yet explicitly recovered); a joint clearing makes ONE cohort_recovered post carrying the cleared tags; new open tags in that tick still go out as one key_outage."
  - "Post order within a tick: sync_stale, backfill, cohort_outage, cohort_recovered, key_recovered, key_outage (a recovery never follows an outage of the same tick)."

requirements-completed: [ALRT-07]

duration: 2h
completed: 2026-12-01
---

# Phase 246 Plan 07: ops_staleness_check pages once per episode Summary

`ops_staleness_check()` no longer pages on any two `error` cron_sync heartbeats (the leg that made one flaky key page every hour). It reads `run_failed` and `non_ok_key_tags` from the two newest closed heartbeats, carries the episode state in its own observer row, pages once when an episode opens, stays silent while it is carried, re-posts only when the previous post for it was classified failed, and posts one recovered notice when it ends.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | 35d1ebec9 | feat(246-07): a run failure pages once per episode at cohort level and recovers once |
| 2 | 77bf9fc3b | feat(246-07): one non-ok key pages once for its episode and clears once |
| 3 | ae3a3f8be | test(246-07): cohort re-post, frozen keys and one grouped recovered notice |
| SUMMARY | (this file) | docs only |

## What changed

- **Retired leg**: `v_cs_errs`, its count query and its ELSIF are gone; the cause name `two_consecutive_errors` no longer appears in the function body (`grep -a -v '^[[:space:]]*--' <migration> | grep -a -c v_cs_errs` prints 0). `never_ran` and `heartbeat_stale` are byte for byte as before.
- **Previous-row read** gains `episode` (absent or malformed reads as the empty state; keys admitted only as eight lowercase hex, at most 20).
- **EPISODES block** before the observer INSERT: cohort condition `v_c_open` (both newest closed rows `run_failed = 1`), `v_cohort_recovering` (previous cohort, not open, newest row an explicit `run_failed = 0`), the key level (open set = tags in both newest rows; new plus failed-carried tags go in ONE `key_outage`; tags absent from a newest row that HAS the field go in ONE `key_recovered`; an absent field clears nothing), the freeze, and the fold.
- **Observer INSERT** writes `episode` on every row; status is `error` when any cause is non-null or `episode.cohort` is true or `episode.keys` is non-empty; the error text gains `episode=<ok|cohort|keys|cohort+keys>`. The early `RETURN 0` now means no post of any kind is due.
- **Posts**: `cohort_outage` (cause `run_failed`, event outage, gap = minutes since the newest heartbeat), `cohort_recovered` (cause `recovered_from_run_failed`, event recovered, gap = minutes since `cohort_opened_at`, `subjects` when it carries cleared tags), `key_recovered` (cause `recovered_from_key_sync_failed`, gap since `keys_opened_at`), `key_outage` (cause `key_sync_failed`, `subjects` sorted tags, repeated in the `posts` entry so the next tick can re-post exactly the lost tags).
- **Header** gains items 4 to 7 (the retired leg and why, the episode state, the confirmed-delivery rule, the freeze and the fold, the stale/absent carry). No line a twin uses is quoted in prose.
- **Gate**: S4 and S5 rewritten; E1 to E11 added between D8 and G1; header arm list, arm count and the sentinel updated (`ALL 35 ARMS EXECUTED`). The S10 failure message no longer repeats the retired "absence is the next tick's evidence" sentence (it now says the prober's cron-obs step reads the absence), as plan 04 flagged; message text only, S10's twin is unchanged.

## Verification (verbatim)

`node scripts/mutation-runner/run.mjs --parse-only`: "No static defects. Every prose marker has a twin and every needle still matches." after each task. Every `--file supabase/tests/test_ops_staleness_check.sql` run exited 2 (the narrowed-run exit) and printed "No defects in the narrowed scope."

| After | arms (executed/annotated/waived) | biting | lane-invocations | twin verdicts |
|-------|----------------------------------|--------|------------------|---------------|
| Task 1 | 26/26/0 | 26 | 26 | every arm `exit 3  RED (identity ok)` (S4, S5, E1, E2 new) |
| Task 2 | 32/32/0 | 32 | 32 | every arm `exit 3  RED (identity ok)` (E3 to E8 new) |
| Task 3 | 35/35/0 | 35 | 35 | every arm `exit 3  RED (identity ok)` (E9 to E11 new) |

Task 3 run, the per-file line: `file test_ops_staleness_check.sql: sections 35 / judged 35 / annotated 35 / waived 0 / biting 35`. Baseline before the plan was `arms: 24/24/0`.

Twin per new or rewritten arm (each reddened its OWN arm first):

| Arm | Twin (single edit of the migration) |
|-----|--------------------------------------|
| S4 | the cohort read's `LIMIT 2` becomes `LIMIT 1` (the older row is never seen) |
| S5 | the cohort condition counts `error` statuses over the two newest rows (the retired rule) |
| E1 | the re-post test becomes `TRUE` (posts on every tick) |
| E2 | `v_cohort_recovering` becomes `FALSE` (never recovers) |
| E3 | `IF v_post_key_out THEN` becomes `IF FALSE THEN` |
| E4 | `WHERE NOT (t = ANY (v_p_keys))` becomes `WHERE TRUE` (carried state ignored) |
| E5 | `v_cleared := CASE WHEN v_hb_new_has` becomes `... WHEN FALSE` (never clears) |
| E6 | `WHERE t = ANY (v_hb_old_tags)` becomes `WHERE TRUE` (opens on the newest row alone) |
| E7 | `v_cleared := CASE WHEN v_hb_new_has` becomes `... WHEN TRUE` (absent field read as empty) |
| E8 | `OR t = ANY (v_failed_subj)` becomes `OR FALSE` (a lost key post is never re-sent) |
| E9 | `NOT v_p_cohort OR v_prev_cohort_failed` becomes `NOT v_p_cohort` (a lost cohort post is never re-sent) |
| E10 | `v_keys_frozen := v_n_cohort;` becomes `v_keys_frozen := FALSE;` |
| E11 | `v_fold_cleared := v_cohort_recovering;` becomes `v_fold_cleared := FALSE;` (a second recovered post) |

### PROOF-01 hand proof for S5 (neuter, RED naming S5, cp restore, cmp, GREEN)

Backup by `cp` to the scratchpad, then with the Edit tool the cohort condition was made to count `error` statuses over the two newest rows. The lane was run with the gate's RED-UNDER-SETUP list in order.

First failure, neutered (lane exit 3):

```
psql:supabase/tests/test_ops_staleness_check.sql:2379: ERROR:  P0001: TEST FAILED (S5): two plain error heartbeats (no run_failed, no non_ok_key_tags) produced 1 post(s) and return value 1, expected ZERO and 0 — an error row alone does not say the run failed, and one flaky key writes error every run.
```

Restore by `cp`, then `cmp`:

```
cmp=0
```

Re-run, exit 0, sentinel (line truncated after the roster):

```
psql:supabase/tests/test_ops_staleness_check.sql:2379: NOTICE:  00000: ALL 35 ARMS EXECUTED (S1,S2,S3,S4,S5,S6,S7,S8,S12,S9,S10,S13,S11,W1,K1,D1,D2,D3,D4,D5,D6,D7,D8,E1,E2,E3,E4,E5,E6,E7,E8,E9,E10,E11,G1): public.ops_staleness_check() posts one alert to the an
```

### PROOF-01 hand proof for E4, the SC-3 headline (a carried key episode posts nothing on a later hourly tick)

From a fresh `cp` backup, the Edit tool made the function ignore the previous row's `episode.keys` carry (`WHERE NOT (t = ANY (v_p_keys))` replaced by `WHERE TRUE`, so every non-ok key is treated as new).

First failure, neutered (lane exit 3):

```
psql:supabase/tests/test_ops_staleness_check.sql:2379: ERROR:  P0001: TEST FAILED (E4): a key episode whose previous post was answered 200, with both heartbeats still listing the tag, produced 1 post(s) and return value 1, expected ZERO and 0.
```

Restore by `cp`, then `cmp` (against that backup, and against the first backup, so both equal the committed-to-be bytes):

```
cmp=0
cmp-vs-first-backup=0
```

Re-run, exit 0, sentinel (line truncated after the roster):

```
psql:supabase/tests/test_ops_staleness_check.sql:2379: NOTICE:  00000: ALL 35 ARMS EXECUTED (S1,S2,S3,S4,S5,S6,S7,S8,S12,S9,S10,S13,S11,W1,K1,D1,D2,D3,D4,D5,D6,D7,D8,E1,E2,E3,E4,E5,E6,E7,E8,E9,E10,E11,G1): public.ops_staleness_check() posts one alert to the an
```

The final Task 3 `--file` run was taken before the hand proofs on the same bytes the proofs restored to (`cmp` 0), so the committed state is the one measured.

### Linters (all exit 0)

```
lint-sql-gates: scanned 129 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).
lint-sql-gates self-test OK: 7 rules, red+green each.
lint-migration-data-dependence self-test OK (5 refusals, red+green each.)
lint-migration-data-dependence: corpus 355 migration(s), 437 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.
```

## REFINE-GROUPED (recorded refinement, 2026-12-01, reversible)

At most ONE recovered post per tick for cron_sync, and while the cohort condition holds the key level is frozen. When both levels clear in one tick the single cohort recovered post carries the cleared key tags in `subjects` (E11), and the key level, unfrozen by that recovery, may still open new tags as one `key_outage` in the same tick. Evidence read in planning (phase contract): `ops_alert._admit_through_window` suppresses a second recovery of a source inside `OPS_ALERT_WINDOW_S` whatever cause it names, hourly ticks land about that far apart, and the route `prober_cadence_alert` always answers 200, so a deferred second recovered post would read as delivered while the window dropped it. E10 pins the freeze, E11 pins the fold, and E11's twin (a separate `key_recovered`) is seen RED on its own arm.

## Documented limits

- A failed recovered post is not retried (an unannounced recovery costs less than a second page about nothing); the failure is still recorded in the next row's `delivery_cause`.
- Keys beyond the writer's cap (20 tags per heartbeat) are not paged individually; when every key fails the cohort level covers it.
- Until PROD holds two closed cron_sync rows that carry `run_failed` (written by plan 01's writer), the cohort leg reads no information and opens nothing. Until two rows carry `non_ok_key_tags` the key level opens nothing. The recommended PR-2 merge condition in the phase contract covers this.
- While the heartbeat is absent or stale the episode state is carried unchanged and nothing episodic posts; `never_ran` and `heartbeat_stale` page as before.
- A tag with `fetch_degraded` but an ok status, and any tag outside the writer's capped `results` list, inherit plan 01's limit.

## TODOS id this plan helps close

`164.6.8-WR06-CRON-SYNC-ERRORS-PAGE-ON-PER-KEY-FAULTS`, together with plan 01 (the writer half). Not deleted here; the orchestrator owns TODOS.md.

## Deviations from Plan

**1. [Design gap in contract (e), recorded] Episodes are not judged while the heartbeat is absent or stale.** The contract does not say how the cohort and key legs interact with `never_ran` and `heartbeat_stale`. The old two-error leg sat behind them in an ELSIF chain, so the louder signal won; the episode block keeps that order and carries the previous state. Header item 7 states it.

**2. [Rule 2 - alarm protection] Defensive reads that cannot raise.** The previous `episode` is read defensively (malformed reads as empty), heartbeat tags are filtered to `^[0-9a-f]{8}$` and capped at 20 on read, and the two `opened_at` casts sit in `data_exception` handlers falling back to a NULL gap. A malformed row would otherwise either end the tick before it posts or put a body in front of a route that answers it 4xx for ever. Files: the migration.

**3. [Staging] Task 3 "confirm (or add)" was an add.** The fold was not in Task 2's commit (a Task 2 tick that cleared both levels would have posted two recoveries); it was added in Task 3 with E10 and E11, as the plan's task split implies.

**4. [Measurement] The plan's `git diff --quiet "$(git merge-base HEAD origin/main)" -- analytics-service scripts src ...` acceptance check cannot exit 0 on this branch** (plans 01 to 03 and 05, 06 already committed under `analytics-service`, `scripts` and `src`; it printed `guard-vs-merge-base=1`). Measured against this plan's own ledger base (`752dd67e4`) the same check exits 0 (`guard-vs-plan-base=0`), and `git diff --name-only` from that base lists exactly the migration and the gate (before this SUMMARY). Same deviation plan 04 recorded.

**5. [Scope, recorded] The S10 message edit.** Plan 04 left the S10 failure message repeating the retired "next tick's evidence" sentence for this plan; only the message string changed (no twin, needle or assertion).

## Owed to other plans (not done here, by plan scope)

- Censuses that move with 11 more biting arms (35 now, 24 at plan 04's tip): `ARMS_FLOOR` in `scripts/mutation-floors.mjs` (read by symbol), the per-file row in `src/__tests__/mutation-runner-floors.test.ts`, the `armsSeen`/`stepsSeen` totals, the `test_ops_staleness_check.sql` row in the `sql-tests` sentinel table in `.github/workflows/ci.yml`, and the contract tests that re-derive it. Run the full runner once and read the figures; do not do arithmetic. This plan could not touch `scripts`, `src` or `.github` (its scope and guard).
- The rollback file, the function snapshot regeneration (`supabase/schema/functions/ops_staleness_check.sql` still carries the retired cause), the parity test retarget and the baseline: plans 09 and 10.
- Known PR-2 reds that are not defects: `baseline-content-drift-check` DRIFT for `ops_staleness_check` until the post-apply re-dump; `test-db-drift` (VAC-08) for the new ledger row until `apply-test` runs.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change. The reader selects no id, label or account number: key identity reaches the observer row and the post bodies only as the writer's md5-8 tags (T-246-23), a second `cohort_outage` or `key_outage` is posted only on a classified-failed previous post (T-246-21), and an absent field never reads as recovered (T-246-22, E7 and S5).

## Self-Check: PASSED

- FOUND: `supabase/migrations/20261201120000_ops_staleness_delivery_and_episodes.sql` (modified), `supabase/tests/test_ops_staleness_check.sql` (modified)
- FOUND commits `35d1ebec9`, `77bf9fc3b`, `ae3a3f8be` (ancestors of HEAD)
- `git diff --name-only 752dd67e4` listed exactly the two code files before this SUMMARY; STATE.md and ROADMAP.md untouched.
- No Docker was started; no remote database or linked CLI command was used; nothing was pushed.
