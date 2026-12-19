---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
reviewed: 2026-12-09T18:35:00Z
depth: standard
round: 3
reviewed_head: a00d7ad2db365dcbc797e7bc088b61bf42dbea30
files_reviewed: 7
files_reviewed_list:
  - .github/workflows/prod-prober.yml
  - docs/runbooks/prod-prober-cadence-go-live.md
  - docs/runbooks/prod-prober-dispatch-go-live.md
  - scripts/prod-prober/arms/cron-obs.mjs
  - scripts/prod-prober/fixtures/cron-obs/dispatch-silent.json
  - scripts/prod-prober/run.mjs
  - src/__tests__/prod-prober-wiring.test.ts
findings:
  critical: 0
  warning: 0
  info: 2
  total: 2
  necessity: 0
status: clean
---

# Phase 280: Code Review Report, round 3 (after review fixer round 2)

**Reviewed:** 2026-12-09T18:35:00Z
**Depth:** standard, with cross-file tracing into every self-test `runProber` call that passes or omits `manifestPath`, every vitest that reads the committed `cron-manifest.json`, and every runbook, workflow and remedy sentence that states the dispatch threshold.
**Files Reviewed:** 7 (`git diff 8562f0b45..HEAD -- . ':!.planning'`)
**Status:** clean. There are no MEDIUM+ findings. The two Info items below are recorded here only, per the repo's TODOS rule (a).

## Summary

Round 2's CR-01 and WR-01 are resolved, and nothing in the 7-file diff regressed. The workflow change is comment-only. No PROD or TEST access was used.

### Round-2 findings: resolution status

| Finding | Status | Evidence |
|---|---|---|
| CR-01 (self-test reads the committed manifest, so go-live Step 2 turns it red) | **Resolved** | The three sites that defaulted to the committed manifest now pass `SELFTEST_MANIFEST_PATH`: the `runCronObs` helper (`run.mjs:1803`), hand scenario (a) (`run.mjs:2011`) and the failing-psql scenario (`run.mjs:3095`). Production `runProber` still defaults to `MANIFEST_PATH` (`run.mjs:593`). **Independently reproduced** in a scratch copy made with `git archive HEAD scripts supabase/schema/functions`. Its committed manifest carries a captured-shape `prod_prober_dispatch` row: `5 * * * *`, active, the runbook's command and a real `command_sha256`, which is richer than the pin's row. The self-test passed there, 142/142. I then reverted each of the three fix sites one at a time in that copy. Each revert printed exactly one round-2 failure line and `SELF-TEST FAILED`, and I restored the copy after each, confirmed with `cmp`. So all three sites are load-bearing. The new `[280 CR-01]` vitest pin runs the same real self-test on such a copy and therefore catches each revert. Other committed-manifest readers survive an added job: the `[164.5.1-07]`, `[164.6-R2 WR-02]`, `[246 ALRT-08]` and `[246 ALRT-05]` blocks look up named jobs or top-level keys, the oracle-hygiene scenario (`run.mjs:4485-4550`) judges the added command cleanly, and `prod-prober-dispatch-wiring` explicitly accepts the row when it equals the runbook's statement. |
| WR-01 (threshold "fewer than 2" contradicts CONTEXT's "no contact") | **Resolved** | `DISPATCH_MIN_CONTACTS = 1` (`cron-obs.mjs:386`), and the judge fires on `contacts < 1`, which means only at 0. The red fixture now carries `dispatchContacts: 0`. The self-test boundary uses literal counts (1 green, 0 red) and pins the floor to exactly 1. With a mutation of `<` to `<=`, the `at` case goes red, so the pair can fail. The remedy, the workflow header (`prod-prober.yml:106-114`), dispatch runbook lines 110, 307-311 and 475, and cadence runbook line 12 all say "no `trigger=pg_cron` contact in 3 h". A grep over `scripts/ src/ docs/ .github/ supabase/tests` for the old "fewer than 2 / at least 2 / first two hours / third hourly tick" wording returns nothing. The code now matches `280-CONTEXT.md`, so no correction note is needed. Round-2 IN-01 ("raise it once") is fixed in the same edit. |
| WR-02 (FIX-A home path) | **Resolved before this range** | `npx tsx scripts/check-planning-hygiene.ts` at HEAD: `OK — 13351 tracked files scanned`. Rules 6 and 7 OK. |

### Verified locally at `a00d7ad2d`

- `node scripts/prod-prober/run.mjs --self-test`: `=== SELF-TEST PASSED: 142/142 ===`.
- `npx vitest run src/__tests__/prod-prober-wiring.test.ts src/__tests__/prod-prober-incident.test.ts src/__tests__/prod-prober-dispatch-wiring.test.ts`: 3 files, **170 passed (170)**. That includes both `[280 CR-01]` pins.
- Scratch-copy neuters (described above): 1 green control and 3 reds, each restored with `cmp`.
- Not run: the SQL gate `test_prod_prober_dispatch.sql` (no pg-lane on this host, and the diff does not touch SQL), and `test-restore-workflow-wiring` (round 2 recorded it as an unrelated timeout).

Round-2 Info items IN-02 to IN-05 were outside the fixer's brief and are unchanged. They stay recorded in `280-REVIEW-2.md` and are not re-listed here.

Reference rubrics: `necessity-review.md` and `cicd-review-patterns.md` were applied as in rounds 1 and 2. No necessity finding met the evidence rule.

## Narrative Findings (AI reviewer)

## Info

### IN-01 (LOW): the remedy says "three in a row do", which implies two consecutive missed dispatches never fire. They can.

**File:** `scripts/prod-prober/arms/cron-obs.mjs:429` (the `prober-dispatch-silent` remedy).

**Issue:** The check runs mid-run, and its window is `completed_at > now() - interval '3 hours'`. When dispatches h-1 and h-2 are both missed, the window still holds the h-3 contact only if that run completed later in its hour than the current run's check. Otherwise the count is 0 and the defect fires. So two in a row fire or not depending on start jitter, and three in a row always fire. The workflow header and both runbooks claim only that a single miss does not fire, which holds. A single miss leaves the h-2 contact inside the window unless the current check is delayed by more than an hour.

**Fix:** "a single missed or cancelled hourly dispatch does not fire this; two in a row may, three in a row always do".

### IN-02 (LOW): the cron-obs registry-entry comment becomes false at go-live

**File:** `scripts/prod-prober/run.mjs:1315-1318`

**Issue:** "the committed manifest has no active prod_prober_dispatch job, so the check is disarmed there and a real run issues four". After go-live Step 2 the committed manifest does list the job, and a real run issues five reads. The entry itself is unaffected, because it uses `SELFTEST_ARMED_MANIFEST_PATH` explicitly.

**Fix:** "until go-live Step 2 the committed manifest has no active prod_prober_dispatch job, so a real run issues four; afterwards five".

---

_Reviewed: 2026-12-09T18:35:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
