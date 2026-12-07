---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 06
subsystem: prod-prober cron-obs arm (ops_staleness_check observer rows)
tags: [prod-prober, cron-obs, ops-staleness-check, delivery, observer-row, manifest-binding, alrt-05]
status: complete

requires:
  - phase: 246
    provides: plan 03's cron-obs body-status judge, its table entry and scenario count; plan 04's observer-row delivery keys (delivery_cause on every row)
provides:
  - "cron-ops-staleness-absent: fewer than two ops_staleness_check observer rows completed in the last 3 hours"
  - "cron-ops-staleness-delivery-failed: an observer row in the last 11 hours naming non_2xx, transport_error, no_response or check_unreadable"
  - "OPS_STALENESS_JOB / OPS_STALENESS_FUNCTION / OPS_STALENESS_MIN_RUNS / OPS_STALENESS_SQL, bound to the manifest and the function snapshot by a wiring pin with calibration"
affects: [246-11]

actuals:
  tokens: 6410
  tasks: 2
  commits: 2
plan_head_before: d24bedda6ee2f1be4ef619ccad24e7b6af3d894a
plan_head_after: ab7f6ea6a65bf231d7aa22e8b925a656a43c728b

tech-stack:
  added: []
  patterns:
    - "a fifth step inside the existing cron-obs arm, awaited last and unconditionally, so an earlier measure-fail cannot hide it; ARMS_FLOOR and the workflow do not move"
    - "counts only leave the database: metadata is read through ->> inside FILTER predicates and never selected whole"

key-files:
  created:
    - scripts/prod-prober/fixtures/cron-obs/ops-staleness-absent.json
    - scripts/prod-prober/fixtures/cron-obs/ops-staleness-delivery-failed.json
  modified:
    - scripts/prod-prober/arms/cron-obs.mjs
    - scripts/prod-prober/run.mjs
    - src/__tests__/prod-prober-wiring.test.ts

key-decisions:
  - "delivery_failed counts non_2xx, transport_error and no_response; check_unreadable is its own count (delivery_unreadable). Both raise the one delivery-failed kind, with both counts in the detail."
  - "The two pre-existing per-step measure-fail scenarios were moved, not weakened: the all-queries-fail scenario now expects three independent measure-fails (pg_net.ttl, ledger_refresh_fanout, ops_staleness_check) and the earlier-step scenario expects three seam calls."

requirements-completed: [ALRT-05]

duration: 40min
completed: 2026-12-01
---

# Phase 246 Plan 06: the prober reads ops_staleness_check's own observer rows Summary

The prod-prober's cron-obs arm now reads the alarm's own observer rows every hour, from outside pg_net and the analytics route. Too few `ops_staleness_check` rows in three hours raises `cron-ops-staleness-absent` (a RAISE inside the function leaves no row, so absence is the evidence); any row in the last eleven hours whose `delivery_cause` names a failed delivery or an unreadable check raises `cron-ops-staleness-delivery-failed`, with both counts in the detail. A read that cannot be performed, or an answer that is not exactly three non-negative integers, is a `measure-fail` naming the job, never zero.

## Commits

| Task | Commit | Message |
|------|--------|---------|
| 1 (tracer) | c270431ea | feat(246-06): cron-obs reads ops_staleness_check's observer rows for absence and failed delivery |
| 2 | ab7f6ea6a | test(246-06): ops-staleness step boundaries, measure-fail and job binding |
| SUMMARY | (this file) | docs only |

`commits: 2` and `plan_head_after` count the two code commits; this SUMMARY's own commit comes after.

## RED first

Task 1, after the two red fixtures and their roster, table, `DEFECT_KINDS`, `KIND_ASSERTIONS` and wiring-roster entries were registered and before any arm edit (the new fixtures fire nothing):

```
SELF-TEST FAIL: ops-staleness-absent.json exits 1 (got 0)
SELF-TEST FAIL: ops-staleness-delivery-failed.json exits 1 (got 0)
=== SELF-TEST FAILED ===
```

## PROOF (N1 to N4): neutered, seen RED by name, restored by `cp` from a byte backup, `cmp` 0, seen GREEN

Backup: `cron-obs.mjs.bak` in the session scratchpad (`246/06/`), taken after Task 2's commit. Each neuter was a one-line `sed` edit of the arm; the restore was `cp` from the backup, then `cmp`, then a GREEN re-run.

| Row | Neuter | Command | First RED line (verbatim) | cmp | GREEN |
|-----|--------|---------|---------------------------|-----|-------|
| N1 | `c.runs < OPS_STALENESS_MIN_RUNS` changed to `<=` | `node scripts/prod-prober/run.mjs --self-test` | `SELF-TEST FAIL: runs at the floor (2) is green (got cron-ops-staleness-absent)` | `cmp=0` | `=== SELF-TEST PASSED: 122/122 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===` |
| N2 | defect condition counts only `c.deliveryFailed` (the unreadable count dropped) | same | under header `=== SELF-TEST 48/122: cron-obs ops_staleness_check: an unreadable delivery check alone fires cron-ops-staleness-delivery-failed, with its count ===`: `SELF-TEST FAIL: exits 1 (got 0)` | `cmp=0` | same PASSED line, 122/122 |
| N3 | `parseOpsStalenessRow` returns zeros instead of null on a malformed answer | same | `SELF-TEST FAIL: two integers: exactly one measure-fail naming ops_staleness_check (got cron-ops-staleness-absent)` | `cmp=0` | same PASSED line, 122/122 |
| N4 | `OPS_STALENESS_JOB` changed to `ops_staleness_check_x` | `npx vitest run src/__tests__/prod-prober-wiring.test.ts --testTimeout=120000` | `AssertionError: no manifest job is named ops_staleness_check_x: expected undefined to be defined` (also `AssertionError: expected '-- @generated by scripts/dump-sql-fun…' to match /INSERT INTO public\.cron_runs[^;]*?VA…/` for the snapshot binding and a red self-test header-count test; `Tests  4 failed \| 127 passed (131)`) | `cmp=0` | `Test Files  1 passed (1)` and `Tests  131 passed (131)` |

N1 is caught by the boundary scenario (a), not by a fixture: the red fixtures carry runs 1 and 3, neither of which sits on the floor, so only the at-the-floor control can tell `<` from `<=`. N2 and N3 are each caught by their own hand scenario (b) and (e); the red fixtures cannot see either because they drive the failed-delivery count and a well-formed row.

## Suite

```
node scripts/prod-prober/run.mjs --self-test
  ok — the counted scenario set is complete: 122 header(s) printed, SELF_TEST_SCENARIOS is 122
=== SELF-TEST PASSED: 122/122 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===
npx vitest run src/__tests__/prod-prober-wiring.test.ts --testTimeout=120000
 Test Files  1 passed (1)
      Tests  131 passed (131)
npx eslint src/__tests__/prod-prober-wiring.test.ts   (exit 0, no output)
node scripts/verify-plan-anchors.mjs <this plan>      OK: 1 plan file(s), no stale claims.
```

Other vitest files that import from `scripts/prod-prober/` (found with `grep -al "scripts/prod-prober" src/__tests__/*.ts`), each run alone: `accounttruth-census` (54 passed), `computed-at-reader-census` (17 passed), `gitleaks-allowlist` (21 passed, 1 skipped; the skip is in the test file's own gating, not touched here), `lint-app-guc` (65 passed), `readmit-exhaustion-predicate-parity` (4 passed), `prod-prober-incident` (17 passed).

Scenario count: 115 to 122. Two come from the table loop (the two new red fixtures), five are the new hand scenarios: (a) the floor boundary pair, (b) an unreadable check alone raises delivery-failed with its count, (c) no rows plus failed deliveries raise both kinds, (d) a failed read is one measure-fail on subject `ops_staleness_check` and no other kind, (e) a two-integer or empty raw answer is a measure-fail. The wiring pin moved with dated comment lines naming this plan (`115 -> 117`, then `117 -> 122`).

Plan-scope guard: `git diff --quiet d24bedda6 HEAD -- scripts/prod-prober/cron-manifest.json supabase analytics-service scripts/prod-prober/arms/freshness.mjs TODOS.md CHANGELOG.md VERSION package.json` exits 0 (nothing outside scope moved during this plan). The manifest is also byte-equal to its base: `git diff --quiet "$(git merge-base HEAD origin/main)" -- scripts/prod-prober/cron-manifest.json` exits 0. See deviation 3 for the literal plan guard.

## Behaviour before PR-2 applies (by design)

Before plan 04's migration is applied the `delivery_cause` key does not exist on any PROD row, so `metadata->>'delivery_cause'` answers NULL, which matches neither IN list, and the delivery count reads 0 and nothing pages. The absence leg already works on the hourly rows the deployed function writes. This plan has no ship-order constraint (it ships in PR-1).

## TODOS

This plan, together with plans 04 and 07, closes `164.6.8-F5-READER-DELIVERY-UNOBSERVED`. The orchestrator deletes the entry at ship. No TODOS edit here.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] two pre-existing per-step scenarios counted two independent cron-obs steps**
- **Found during:** Task 1 step 3 (first full self-test after the arm edit).
- **Issue:** `a psql failure is a measure-fail on the SQL arm, never a cron verdict` expected exactly two measure-fails (pg_net.ttl, ledger_refresh_fanout) and `an EARLIER step's measure-fail does not hide a failing fan-out` expected two seam calls, both true before a third independent step existed.
- **Fix:** the first now expects three measure-fails, names `ops_staleness_check` among the subjects and lists the two new kinds in its no-verdict set; the second passes `opsStaleness` through its own `fixtureSql` call and expects three seam calls. The assertions were extended, none removed.
- **Files modified:** `scripts/prod-prober/run.mjs`
- **Commit:** c270431ea

**2. [Rule 2 - Missing critical functionality] the wiring pin also asserts the observer row's cron_name and the no-whole-metadata rule with a firing calibration**
- The plan asks for "every `metadata` occurrence is followed by `->>`". The pin states it as a negative-lookahead regex and the CALIBRATION case proves the regex fires on `SELECT metadata FROM ...` and `SELECT c.metadata, c.id ...` and passes `c.metadata->>'delivery_cause'`, so the assertion cannot be vacuous. It also asserts the SQL does not name a `status` column.
- **Commit:** ab7f6ea6a

**3. [Plan acceptance guard, base] the whole-scope guard against `merge-base HEAD origin/main` is red on this branch for a reason outside this plan**
- Against origin/main's merge base the combined guard exits 1 because earlier plans in this phase (01, 02, 04) changed `analytics-service` and `supabase`. Measured against this plan's own start (`d24bedda6`) it exits 0, which is the intent of the guard; the manifest alone is byte-equal to the merge base (exit 0). Same shape as plan 03's recorded deviation.

**4. [Remedy wording] the absence remedy names the real refusals**
- The plan's remedy sketch was checked against the RAISE texts in plan 04's migration: a missing or non-unique vault secret, a missing or disallowed service url setting. The remedy says exactly that and names no environment variable.
- **Commit:** c270431ea

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change; the prober gains one more SELECT over `public.cron_runs` that returns three integers. T-246-18 is covered by the wiring pin (counts only, `metadata` only through `->>`).

## Self-Check: PASSED

- `scripts/prod-prober/fixtures/cron-obs/ops-staleness-absent.json`, `scripts/prod-prober/fixtures/cron-obs/ops-staleness-delivery-failed.json`, `scripts/prod-prober/arms/cron-obs.mjs`, `scripts/prod-prober/run.mjs` and `src/__tests__/prod-prober-wiring.test.ts` exist and carry the changes above.
- Commits `c270431ea` and `ab7f6ea6a` are ancestors of HEAD.
- `STATE.md` and `ROADMAP.md` were not touched.
