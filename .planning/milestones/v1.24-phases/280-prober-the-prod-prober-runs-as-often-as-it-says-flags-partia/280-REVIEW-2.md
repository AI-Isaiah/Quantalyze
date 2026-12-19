---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
reviewed: 2026-12-09T15:50:00Z
depth: standard
round: 2
reviewed_head: 1fe9eddf7164db039e727ca11ccdbb5e1a4fa111
files_reviewed: 9
files_reviewed_list:
  - .github/workflows/prod-prober.yml
  - docs/runbooks/prod-prober-cadence-go-live.md
  - docs/runbooks/prod-prober-dispatch-go-live.md
  - scripts/prod-prober/arms/cron-obs.mjs
  - scripts/prod-prober/fixtures/cron-obs/body-allocator-failed-disabled.json
  - scripts/prod-prober/fixtures/cron-obs/dispatch-silent.json
  - scripts/prod-prober/fixtures/cron-obs/manifest-dispatch-armed.json
  - scripts/prod-prober/run.mjs
  - src/__tests__/prod-prober-wiring.test.ts
findings:
  critical: 1
  warning: 2
  info: 5
  total: 8
  necessity: 0
status: issues_found
---

# Phase 280: Code Review Report, round 2 (after review fixer round 1)

**Reviewed:** 2026-12-09T15:50:00Z
**Depth:** standard, with cross-file tracing into `analytics-service/routers/match.py` (`cron_recompute`, `_early_return`, the mid-run kill-switch return), the self-test's manifest plumbing in `run.mjs`, and the workflow's step gating.
**Files Reviewed:** 9 (the fixer diff `fbfef13df..HEAD`, `.planning` excluded), plus a regression pass over the full phase diff `5633b72da..HEAD`.
**Status:** issues_found

## Summary

Scope: `git diff fbfef13df..HEAD -- . ':!.planning'`. The head moved during the review from `5b5d03c55` to `1fe9eddf7`; that commit (the first-tick contact check now filters `trigger = 'pg_cron'`) is included. Regression pass: `git diff 5633b72da..HEAD -- . ':!.planning'`. It rests on this: `git diff --stat fbfef13df..HEAD` lists 9 files, so the other 19 phase files are byte-identical to what round 1 reviewed. For those 19 I re-checked only their interaction with the 9 changed files: the contact-row shape against the `cron_runs` DDL, the `match.py` return shapes against the stricter `failed` read, and the runbook and workflow readers. The SQL gate `test_prod_prober_dispatch.sql` was again NOT run (no pg-lane on this host).

Round 1's three MEDIUMs and the silent-failure MEDIUM are fixed in substance (table below). But the SFH-M1 fix adds a new BLOCKER (severity HIGH). It blocks go-live from Step 2 onward, not the phase merge. Three `--self-test` scenarios read the COMMITTED `scripts/prod-prober/cron-manifest.json` and assume it lists no active `prod_prober_dispatch` job. Go-live Step 2 adds exactly that row. So the manifest PR that the runbook requires turns the prober self-test red, through the vitest `prod-prober-wiring` test that runs `selfTest()`. That PR cannot go green while PROD already carries the job, so `cron-drift` fires on every hourly run. If the PR were merged on red, the workflow's own self-test step, which gates the live probe, would leave the prober dark. I reproduced this.

One WARNING is a decision drift. CONTEXT records "fires when no `trigger=pg_cron` contact exists in the last 3 h", but the code, the remedy string, the workflow header and both runbooks ship "fewer than 2". The drift is not recorded anywhere. The second WARNING is a planning-hygiene lint failure in a fixer report (it fails `npm run lint`).

### Round-1 findings: resolution status

| Finding | Status | Evidence |
|---|---|---|
| WR-01 (Data API pre-flight missing) | **Resolved** | `docs/runbooks/prod-prober-dispatch-go-live.md` gains F0 (blocking, ordered before the token exists, click path, abort rule). The residual `[280-PGNET-QUEUE-PUBLIC-READ]` is named. Blast radius item 2 now cites the measured PUBLIC ACL. |
| WR-02 (`disabled` mid-run abort reads green) | **Resolved** | `cron-obs.mjs` `judgeCronObs` reads `bodyFailed` for all four healthy statuses. I read every `cron_recompute` return in `routers/match.py`: `_early_return` (`:3183-3211`), the mid-run return (`:3476-3486`), the batch-boundary `partial` (`:3518-3526`) and the final return (`:3562-3570`). All four carry `failed` as the fourth key. So the stricter read cannot turn a real `disabled` or `no_allocators` tick into `cron-body-unreadable`. The only bare `{"status":"disabled","disabled":true}` (`:2640`) belongs to a different endpoint. The comments are corrected with dated notes. A red fixture was added. IN-01's wording is fixed as well. |
| WR-03 (SC-1 never measures the trailing gap) | **Resolved** | The query now uses a closed `[start, end)` window with sentinel rows at both ends and counts `trigger = 'pg_cron'` only. **Executed** on a throwaway local PostgreSQL 16 cluster (no PROD or TEST): healthy 48 h gives 100.0 % and `max_gap` 01:00. Dispatch dying at hour 45 while `schedule:` contacts continue gives 93.8 % and `max_gap` **03:48** (correctly FAILS the 2 h arm, the exact case round 1 described). Empty gives 0.0 % and `max_gap` 2 days. One miss every 10 h gives 87.5 % (fails) and `max_gap` 02:00. |
| SFH-M1 (dead dispatch masked by `schedule:` fallback) | **Resolved in design, with a BLOCKER in its self-test (CR-01) and a threshold drift (WR-01)** | The contact row records `metadata.trigger` from a closed four-token list (`contactTrigger`, no env text reaches SQL). `prober-dispatch-silent` counts only `pg_cron` contacts and is armed by the committed manifest. Production `runProber` defaults `manifestPath` to `MANIFEST_PATH` and passes it to every arm (`run.mjs:593, 667`). The probe step carries `TRIGGER: ${{ inputs.trigger }}` (`prod-prober.yml:297`). The changed INSERT has only met fixtures, so I checked the database side. `public.cron_runs` (`supabase/schema/baseline.sql:15066-15075`) has `metadata jsonb` with no constraint: its only CHECK is on `status`. No trigger is defined on the table in the baseline, and no later migration adds one (grep over `supabase/migrations`). No SQL in `supabase/` reads or pins the `prod_prober` row's `metadata`. So the added `'trigger'` key cannot make the contact write fail. The rosters (`DEFECT_KINDS`, `kinds:`, red map, `KIND_ASSERTIONS`, `REMEDIES`, `EXPECTED_DEFECT_KINDS`) agree. The false "the watchdog is the alarm" sentences are corrected in the workflow header and both runbooks, with lineage kept. |

Verified locally, re-run after HEAD moved, with `git rev-parse HEAD` = `1fe9eddf7` at the time of the run:
- `node scripts/prod-prober/run.mjs --self-test`: 142/142 PASSED.
- `npx vitest run` on 11 files: `prod-prober-wiring`, `prod-prober-incident`, `prod-prober-dispatch-wiring`, `adr-0008`, `drift-check-scripts`, `gitleaks-allowlist`, `legacyretire-runbook-forms`, `supabase-migrate-test-first`, `test-restore-workflow-wiring`, `computed-at-reader-census` and `lint-app-guc`. Result: 1638 passed, 1 skipped, **1 failed**. The failure is `test-restore-workflow-wiring` "F-R2-02 … an undecided PROD check never passes", a 5000 ms timeout of an executed script. It also times out alone. That test names `prod-prober` only in comments, and nothing it executes is in the phase diff, so I record it as unrelated and not verified green.
- The workflow-reading contracts `ghcr-login-before-image-pull`, `ci-apt-bounded` and `ci-anti-skip-gate`: 118/118. That run was at `5b5d03c55`; `1fe9eddf7` changes only a runbook paragraph those contracts do not read.
- Not run: `accounttruth-census` (throwaway PostgreSQL cluster; it timed out under load in the fixer round) and `marksource-*`, `readmit-*` and `restore-test-from-baseline` (they match `prod-prober` only by name).
- `npx tsx scripts/check-planning-hygiene.ts`, re-run with this file present: **2 violations**, both on `280-FIX-A.md:33` (WR-02 below).

Reference rubrics: `necessity-review.md` and `cicd-review-patterns.md` were applied as in round 1. No necessity finding met the evidence rule, and the workflow change is comment-only.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01 (BLOCKER, HIGH): go-live Step 2's manifest PR turns the prober self-test red, because three self-test scenarios read the committed manifest and assume the dispatch job is absent

**File:** `scripts/prod-prober/run.mjs:2004` (hand scenario (a) passes `CRON_DRIFT_MOD.MANIFEST_PATH` and calls it "disarmed on the committed manifest"), `scripts/prod-prober/run.mjs:1799` (`runCronObs`, asserted at `:1873`) and `:3082-3088` (asserted at `:3097`): cron-obs-only `runProber` calls that omit `manifestPath`, so they default to the committed `MANIFEST_PATH`, `scripts/prod-prober/arms/cron-obs.mjs:983-990` (`dispatchArmed`).

**Issue:** `judgeDispatchSilent` arms itself from whatever manifest `runProber` passes it. In production that is the right behaviour. In the self-test, three scenarios run cron-obs against the committed `scripts/prod-prober/cron-manifest.json` and hard-code the assumption that the dispatch job is absent:
- scenario (a) at `:2004` asserts "disarmed: green, no defect" while feeding `dispatchContacts: 0`;
- the `runCronObs` scenario at `:1873` (helper at `:1799`) asserts an exact seam-call count of 3 ("skipped only the pg_net join");
- the failing-psql scenario at `:3097` asserts "exactly three measure-fail defects, one per independent step".

The go-live runbook's Step 2 (`docs/runbooks/prod-prober-dispatch-go-live.md`, "Step 2 — the manifest, in the SAME session") commits exactly the row that flips the committed manifest to armed.

**Reproduced.** I copied `scripts/` and `supabase/schema/functions` into a scratch directory with `git archive HEAD`. I appended to the copy's `cron-manifest.json` one row: `{jobname: "prod_prober_dispatch", schedule: "5 * * * *", active: true, command: "SELECT public.prod_prober_dispatch();"}`, which is what Step 2 commits. Then I ran `node scripts/prod-prober/run.mjs --self-test` there:

```
SELF-TEST FAIL: the arm issued the TTL read, the fan-out read and the observer read, and skipped only the pg_net join (got 4)
SELF-TEST FAIL: disarmed: green, no defect (got exit 1, prober-dispatch-silent)
SELF-TEST FAIL: exactly three measure-fail defects, one per independent step (got 4: measure-fail, measure-fail, measure-fail, measure-fail)
=== SELF-TEST FAILED ===
exit=1
```

The control is the same copy with the unmodified manifest restored: `=== SELF-TEST PASSED: 142/142 ===`, exit 0. These are the same three lines the fixer's own PROOF-01 neuter 2 printed ("`dispatchArmed` returns `true`", see `280-FIX-A.md`). They were read as proof the neuter is caught, when they also show what the go-live commit will do.

**What it blocks:** go-live from Step 2 onward (plan 06's live session), not the merge of this phase. The phase can ship. The founder cannot finish go-live without first landing the fix.

**Consequences, likelier first:**
1. **Pre-merge (the likely outcome).** `src/__tests__/prod-prober-wiring.test.ts:374` runs `selfTest()` and expects exit 0, so the Step 2 PR goes red in CI for a reason unrelated to its diff. Meanwhile Step 1 has already scheduled the job in PROD, so `cron-drift` fires on every prober run (Blast radius item 3) until that PR can merge.
2. **If merged on red (less likely).** The workflow's `Self-test (fixtures only, no network)` step (`.github/workflows/prod-prober.yml:279-280`) has no `continue-on-error`, and the probe step's `if: inputs.mode != 'capture-manifest'` carries the implicit `success()`. So every prober run, `pg_cron` and `schedule` alike, would fail before probing. No arm runs and no contact row is written. The incident step is skipped (`steps.probe.outcome != 'skipped'`). The run concludes `failure` on main's head SHA, which defeats the exit-0 posture that keeps Railway's wait-for-CI from skipping a deploy.

Go-live would leave the prober dark.

**Fix:** Make the self-test independent of the committed manifest's dispatch row. Every cron-obs self-test `runProber` call should pass an explicit fixture manifest:
- add a disarmed fixture (for example `fixtures/cron-obs/manifest-dispatch-disarmed.json`, or reuse `SELFTEST_MANIFEST_PATH`, which carries no `prod_prober_dispatch` row) and use it in scenario (a), in `runCronObs` (`:1799`) and in the failing-psql call at `:3082`, plus any other cron-obs-only call that relies on the default;
- rename scenario (a)'s label from "disarmed on the committed manifest" to "disarmed on a manifest with no dispatch job";
- give full-registry self-test runs an explicit `manifestPath` too, or confirm that their assertions do not depend on the seam count. My simulation shows only the three scenarios above break.

Add a RED-first pin, for example a vitest that runs `selfTest()` with `MANIFEST_PATH` pointed at a copy carrying an active `prod_prober_dispatch` row and expects exit 0. Then the go-live commit is proven green before it is needed.

## Warnings

### WR-01 (WARNING, MEDIUM): the dispatch-silent threshold is "fewer than 2" while the recorded decision says "no contact", and nothing records the drift

**File:** `scripts/prod-prober/arms/cron-obs.mjs:379` (`DISPATCH_MIN_CONTACTS = 2`), the remedy at `:421-422`, `.github/workflows/prod-prober.yml:109-110`, `docs/runbooks/prod-prober-dispatch-go-live.md` (founder step 2 correction, the Step 2 warm-up note, "deliberately does not cover"), `docs/runbooks/prod-prober-cadence-go-live.md:12`.

**Issue:** `280-CONTEXT.md` "Review fixer round decisions (2026-12-08, phase agent)" records: "a named prober defect fires when **no** `trigger=pg_cron` contact exists in the last 3 h". Every shipped artifact says fewer than **2**. `280-FIX-A.md` does not mention the change, and CONTEXT has no correction note. That breaks the repo's deviation policy: a decision the code contradicts must be corrected where the phase records decisions.

The difference is not cosmetic. The check runs mid-run in cron-obs (the second arm in `ARMS`), and the current run's own contact is written after all arms (`run.mjs` step 5b). So the 3 h window holds the h-1 and h-2 contacts, and holds the h-3 contact only when that run's contact completed later in its hour than the current run's check. With one missed or cancelled dispatch, the count is 2 (green) or 1 (an incident issue opened and emailed). Which one depends on intra-hour start jitter, for example a `pg_cron` run queued behind a late `schedule:` run in the shared `prod-prober` concurrency group.

The CONTEXT threshold (0 contacts in 3 h) does not page on a single miss. I do not claim SC-1 tolerates a single miss. One missed tick gives a gap of about 2 h, plus or minus completion jitter, so SC-1's "no gap exceeds 2 h" arm fails it about half the time (IN-05). The finding rests on the unrecorded drift and the timing-dependent paging.

The drift also connects to round 1's IN-06. It warned that a pending run can be cancelled in the shared `prod-prober` concurrency group (`cancel-in-progress: false` keeps at most one pending run), and conditioned the concern on SC-1 counting only `pg_cron` contacts. The fixer has now made that condition true. A cancelled pending `pg_cron` run is a missed contact, which under threshold 2 can page.

**Fix:** Pick one and make the record agree.
- (a) Set `DISPATCH_MIN_CONTACTS = 1`, matching CONTEXT. Update the remedy, the workflow header, both runbook sentences and the warm-up note ("first hour" instead of "first two hours"). Move the self-test boundary pair (it is written against the constant, so only the fixture `dispatch-silent.json` needs `dispatchContacts: 0`).
- (b) Keep 2, and add a dated correction to CONTEXT's decision line with the reason. Then accept, and state in the runbook, that a single missed dispatch can open and close an incident.

Either way, state the relation to SC-1's 2 h and 90 % acceptance.

### WR-02 (WARNING, MEDIUM): `280-FIX-A.md` carries a local absolute home path and username, which fails `npm run lint` and leaks a local identity into a public repo

**File:** `.planning/phases/280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia/280-FIX-A.md:33` (committed in `d15afdb01`).

**Issue:** The pytest command in PROOF-01 names the venv by its absolute home-directory path. `npx tsx scripts/check-planning-hygiene.ts` reports `ABSOLUTE-HOME-PATH` and `LOCAL-USERNAME` on that line (2 violations, exit 1). `.planning/` is tracked on a public repo. The `-pr` ship branch filters `.planning`, but the bookkeeping that later goes to `main` would red `npm run lint` there. This sits outside the source scope (`.planning` is excluded from the review diff) and is reported because it fails a repo gate.

**Fix:** Rewrite the command repo-relative, from `analytics-service/`: `.venv/bin/python -m pytest tests/test_match_router.py -q -p no:cacheprovider -k kill_switch_flip_mid_run_does_not_write_cursor`. Re-run `npx tsx scripts/check-planning-hygiene.ts` until it reports 0.

## Info

### IN-01 (LOW): the Step 2 warm-up note says the defect can be raised "once"

**File:** `docs/runbooks/prod-prober-dispatch-go-live.md`, the "Merging this PR arms `prober-dispatch-silent`" note.

**Issue:** Every prober run inside the warm-up raises it, `pg_cron` and `schedule:` runs alike, so with threshold 2 that can be two or three runs. Each comments on the same open incident. "Can raise it once" understates this. It becomes moot if WR-01 picks option (a).

**Fix:** "Every prober run in that warm-up raises it; it must clear by the third hourly tick."

### IN-02 (LOW): F0 says re-run on every token rotation, but the Rotation section does not include it

**File:** `docs/runbooks/prod-prober-dispatch-go-live.md`, F0's last paragraph and "## Rotation".

**Fix:** Add "re-run F0" as the first step of Rotation.

### IN-03 (LOW): F0's click path omits the newer "Integrations → Data API" dashboard layout that round 1 named

**File:** `docs/runbooks/prod-prober-dispatch-go-live.md`, F0 step 2.

**Fix:** Add the alternative path, or tell the founder to search the dashboard for "Exposed schemas" if neither path matches.

### IN-04 (Info): a hand dispatch with `trigger=pg_cron` writes a `pg_cron` contact

**File:** `scripts/prod-prober/run.mjs` `contactTrigger`.

**Issue:** Any manual `workflow_dispatch` run that sets `trigger=pg_cron` counts toward both `prober-dispatch-silent` and the SC-1 measurement. The workflow already documents that a hand dispatch can soften one run's exit (`prod-prober.yml:379`). The same softening now reaches the dispatch-liveness signal. This is not reachable unattended.

**Fix:** None required. Optionally note it beside the SC-1 measurement ("do not hand-dispatch with `trigger=pg_cron` during the window").

### IN-05 (LOW): SC-1's "no gap exceeds 2 h" is a knife-edge for one missed tick

**File:** `docs/runbooks/prod-prober-dispatch-go-live.md`, "Watching it — the SC-1 measurement".

**Issue:** With hourly contacts, one missed tick gives a gap of 2 h plus or minus run-time jitter. On synthetic rows at identical offsets the query reads exactly `02:00:00` (pass). On real rows the same event reads `02:00:07` or `01:59:53`, so the same health state passes or fails by seconds. The 90 % arm already tolerates misses, so the 2 h arm is effectively "no two consecutive misses" applied with a coin-flip on one miss.

**Fix:** State the intent and a margin, for example "no gap exceeds 2 h 30 m" (one miss tolerated, two not), or "under 2 h" (no miss tolerated at all). Write it down before the window opens, as the runbook already requires.

---

_Reviewed: 2026-12-09T15:50:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
