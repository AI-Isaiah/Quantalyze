---
phase: "283"
slug: "factsheetpanels-the-factsheet-s-advanced-disclosure-carries"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-09"
---

# Phase 283 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest 5.0.5 (jsdom default project; node project for the files in `vitest.node-env.ts`) |
| **Config file** | `vitest.config.ts` (coverage thresholds are a ratchet; read live values there) |
| **Quick run command** | `npm run test -- <the task's named test files>` (each task's `<verify>` lists them; for example `npm run test -- src/lib/factsheet/align.test.ts`, confirmed runnable at `35a1f2594`: 13 passed) |
| **Full suite command** | `npm test` plus `npm run typecheck` and `npm run lint` (lint runs `check-planning-hygiene.ts`) |
| **Estimated runtime** | per-task commands from a few seconds (one unit file) to about 100 seconds (a long component list; a seven-file `.planning`-reading run measured 96 s at plan time); the full suite several minutes |

---

## Sampling Rate

- **After every task commit:** Run the task's own `<automated>` command(s)
- **After every plan wave:** Run `npm run test -- src/lib/factsheet "src/app/factsheet" "src/app/(dashboard)/allocations/lib" src/__tests__/display-sign-single-source.test.ts src/__tests__/copy-census.test.ts` and `npm run typecheck`
- **Before `/gsd-verify-work`:** `npm test`, `npm run typecheck`, `npm run lint` and the plan 283-10 knip gate must be green
- **Max feedback latency:** about 100 seconds per task command (not measured per command at plan time)

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 283-01-01 | 01 | 1 | VROB-03 | T-283-01 | a bridged BTC move at day one is unpaired and null | unit | `npm run test -- src/lib/factsheet/align.test.ts "src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts"` | ❌ W0 (arms added by the task, RED at HEAD) | ⬜ pending |
| 283-01-02 | 01 | 1 | VROB-03 | T-283-02 | the overlay equals the close ratio across a missing day; prevDate stamped | unit | `npm run test -- src/lib/factsheet/comparator-block.coverage.test.ts src/lib/factsheet/benchmark-source.test.ts src/lib/factsheet/align.test.ts "src/app/(dashboard)/allocations/lib/scenario-benchmark.pairing.test.ts"` | ❌ W0 (arms added; overlay GREEN at HEAD, proven by neuters) | ⬜ pending |
| 283-02-01 | 02 | 1 | UPKP-02 | T-283-03, T-283-06 | trade_metrics reaches the payload only through the allowlist; the section mounts only inside Advanced | component + unit | `npm run test -- src/lib/factsheet/fetch-and-build-payload.panels.test.ts "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx"` | ❌ W0 (two new files) | ⬜ pending |
| 283-02-02 | 02 | 1 | UPKP-02 | T-283-03, T-283-04, T-283-05 | no record gate on trade figures; unit views identical; dollar gated state shows no digit | component + unit | `npm run test -- src/lib/factsheet/trade-stats.test.ts src/lib/factsheet/fetch-and-build-payload.panels.test.ts "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx"` | ❌ W0 (`trade-stats.test.ts` new) | ⬜ pending |
| 283-03-01 | 03 | 2 | UPKP-02 | T-283-09 | series read build-only, single-key API only, behind the visibility gate | unit | `npm run test -- src/lib/factsheet/fetch-and-build-payload.panels.test.ts src/lib/factsheet/fetch-and-build-payload.test.ts src/lib/factsheet/fetch-and-build-payload.single-key-conventions.test.ts src/lib/factsheet/fetch-and-build-payload.benchmark.test.ts` | ✅ | ⬜ pending |
| 283-03-02 | 03 | 2 | UPKP-02 | T-283-07, T-283-08 | a failed read is read_failed, never an absence; point cap | unit | `npm run test -- src/lib/factsheet/panel-series.test.ts src/lib/factsheet/composite-read-path.test.ts src/lib/factsheet/fetch-and-build-payload.panels.test.ts src/lib/factsheet/fetch-and-build-payload.test.ts` | ❌ W0 (`panel-series.test.ts` restored from history) | ⬜ pending |
| 283-03-03 | 03 | 2 | UPKP-02 | T-283-07, T-283-10 | a read-failed payload renders uncached; cache key bumped at every pin site | unit (page) | `npm run test -- "src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx" "src/app/factsheet-share/[token]/page.cache-isolation.test.tsx" "src/app/factsheet/[id]/v2/page.composite-read-error.test.tsx" "src/app/factsheet/[id]/v2/page.owner-compute-state.test.tsx" "src/app/factsheet/[id]/v2/page.smoothed-wiring.test.tsx" src/__tests__/phase-148-owner-lane-cache-isolation.test.ts` | ✅ | ⬜ pending |
| 283-04-01 | 04 | 2 | UPKP-02 | T-283-11, T-283-12 | dollar figures and exposure points stripped per viewer, verdict kept, no mutation | unit | `npm run test -- src/lib/factsheet/viewer-aum.test.ts` | ❌ W0 (new file) | ⬜ pending |
| 283-04-02 | 04 | 2 | UPKP-02 | T-283-11 | the anonymous request (the LP-report PDF's shape) gets the stripped fields | unit (page) | `npm run test -- "src/app/factsheet/[id]/v2/page.aum-gate.test.tsx" src/lib/factsheet/viewer-aum.test.ts` | ✅ | ⬜ pending |
| 283-05-01 | 05 | 2 | UPKP-02 | T-283-13 | rolling correlation over paired days only, null never 0; the three SC-4 snapshots change additively only (two BTC-block keys) | unit + snapshot | `npm run test -- src/lib/factsheet/comparator-block.rolling-corr.test.ts src/lib/factsheet/comparator-block.coverage.test.ts src/lib/factsheet/comparator-block.d14.test.ts src/lib/factsheet/build-payload.test.ts` and the additive snapshot check in plan 283-05 Task 1 `<verify>` | ❌ W0 (new file) | ⬜ pending |
| 283-05-02 | 05 | 2 | UPKP-02 | T-283-14 | BTC-pinned config outside CHART_CONFIGS | component | `npm run test -- "src/app/factsheet/[id]/v2/TimeSeriesChart.pin-comparator.test.tsx" "src/app/factsheet/[id]/v2/TimeSeriesChart.unit-switch.test.tsx" "src/app/factsheet/[id]/v2/TimeSeriesChart.marks-start.test.tsx" "src/app/factsheet/[id]/v2/FactsheetView.rolling-gate.test.tsx"` | ❌ W0 (new file) | ⬜ pending |
| 283-05-03 | 05 | 2 | UPKP-02 | — | 13 tokens and 2 constants deleted, window constant read | static + unit | `git grep -q -w -e 'CORRELATION_90D_MIN_DAYS' -e 'WORST_DRAWDOWNS_MIN_DAYS' -- src scripts e2e; test $? -eq 1` and the token gate in the plan; `npm run test -- src/__tests__/display-sign-single-source.test.ts src/components/charts src/lib/factsheet/comparator-block.rolling-corr.test.ts` | ✅ | ⬜ pending |
| 283-06-01 | 06 | 2 | UPKP-02 | T-283-15 | one selector states every rail sentence and the strip predicate | unit | `npm run test -- "src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts"` | ❌ W0 (new file) | ⬜ pending |
| 283-06-02 | 06 | 2 | UPKP-02 | T-283-15 | rail and strip unchanged through the selector | component | the 15-file list in plan 283-06 Task 2 `<verify>` | ✅ | ⬜ pending |
| 283-07-01 | 07 | 2 | UPKP-02 | T-283-20 | Trade mix two/four buckets with share and count; no notional read | component | `npm run test -- "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx"` | ✅ (file exists after 02-01) | ⬜ pending |
| 283-07-02 | 07 | 2 | UPKP-02 | T-283-21 | approximation note; say-why on zero fills, never a NaN share; census unchanged | component | `npm run test -- "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx" src/__tests__/display-sign-single-source.test.ts src/__tests__/copy-census.test.ts` | ✅ | ⬜ pending |
| 283-08-01 | 08 | 3 | VROB-03 | T-283-22, T-283-23 | the one-day flag, seven-day comparators only; BTC's own summary, rolling series and vol-match scale from exactly-one-day returns; SPX's own figures and every level figure unchanged | unit | `npm run test -- src/lib/factsheet/align.test.ts src/lib/factsheet/comparator-block.one-day.test.ts src/lib/factsheet/comparator-block.coverage.test.ts` | ❌ W0 (`comparator-block.one-day.test.ts` new; arms RED at HEAD) | ⬜ pending |
| 283-08-02 | 08 | 3 | VROB-03 | T-283-22, T-283-23 | seven-day dailyReturns one-day only; EoY bars and table on the close level from cumulative (SPX EoY unchanged) | component + unit | `npm run test -- "src/app/factsheet/[id]/v2/EoyComparatorCoverage.test.tsx" src/lib/factsheet/comparator-block.one-day.test.ts src/lib/factsheet/comparator-block.coverage.test.ts` | ✅ | ⬜ pending |
| 283-09-01 | 09 | 3 | UPKP-02 | T-283-18 | greeks table == rail (3 cells, reason) and == strip (2 cells); record-gate (trade figures unchanged on the same record) and whole-record arms; census names the 5 allowed repeats | component | `npm run test -- "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.advanced.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx" "src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx" "src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts"` | ❌ W0 (new file) | ⬜ pending |
| 283-09-02 | 09 | 3 | UPKP-02 | T-283-16, T-283-17 | exposure gated line with no number in the DOM; read failure before absence; time-proportional axis | component | `npm run test -- "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx" "src/app/factsheet/[id]/v2/FactsheetBody.census.test.tsx" src/__tests__/display-sign-single-source.test.ts src/__tests__/copy-census.test.ts` | ✅ | ⬜ pending |
| 283-10-01 | 10 | 4 | UPKP-02 | T-283-24 | correlation draws from the BTC block on the one W + 1 rule, or states BTC unavailable or short history | component | `npm run test -- "src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx"` | ✅ | ⬜ pending |
| 283-10-02 | 10 | 4 | UPKP-02, VROB-03 | T-283-24 | native-unit and not-computed rungs; phase-wide knip, display-sign, copy, census, critical regressions, full suite, typecheck, lint | component + static | plan 283-10 Task 2 `<verify>` (five commands, the knip gate and `npm test` included) | ✅ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

PROOF-01 (V-2) applies to every row: each gate goes RED on pre-fix code or a neutered byte copy with its named arm, is restored with `cp` and `cmp` (never git checkout, restore or stash), and goes GREEN; the edit, command, RED line, `cmp` result and GREEN line are recorded verbatim in that plan's SUMMARY. Each task's `<action>` names its neuters.

---

## Wave 0 Requirements

Test-first inside each task (every task writes its RED arm before the change); no separate Wave 0 plan is needed and no framework is installed.

- [ ] `src/lib/factsheet/fetch-and-build-payload.panels.test.ts` — created by 283-02 Task 1 (builder end-to-end arms), extended by 283-03
- [ ] `src/app/factsheet/[id]/v2/TradesAndPositionsPanel.test.tsx` — created by 283-02 Task 1
- [ ] `src/lib/factsheet/trade-stats.test.ts` — created by 283-02 Task 2
- [ ] `src/lib/factsheet/panel-series.test.ts` — restored from `git show f4a2ab4ce~1:src/components/strategy-v2/panel7-series.test.ts` by 283-03 Task 2
- [ ] `src/lib/factsheet/viewer-aum.test.ts` — created by 283-04 Task 1 (no unit file existed at HEAD)
- [ ] `src/lib/factsheet/comparator-block.rolling-corr.test.ts` — created by 283-05 Task 1
- [ ] `src/app/factsheet/[id]/v2/TimeSeriesChart.pin-comparator.test.tsx` — created by 283-05 Task 2
- [ ] `src/app/factsheet/[id]/v2/benchmark-joint-state.test.ts` — created by 283-06 Task 1
- [ ] `src/lib/factsheet/comparator-block.one-day.test.ts` — created by 283-08 Task 1 (RED at HEAD)
- [ ] `src/app/factsheet/[id]/v2/ExposureAndGreeksPanel.test.tsx` — created by 283-09 Task 1

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Greeks grid at 320px (3 columns) and 1440px (5 columns) with Advanced open | UPKP-02 | layout overflow is a visual property jsdom does not compute (UI-SPEC UI Considerations backstop) | open `/factsheet/<id>` of an API strategy, open Advanced, check both widths for overflow |
| The nine-name Advanced contents line wraps under the title, never truncated | UPKP-02 | wrapping is visual | same page with every section mounted; read the contents line at 320px |
| Longest say-why and reason lines wrap inside the figure | UPKP-02 | wrapping is visual | a CSV strategy (exposure CSV sentence) and a short BTC record (correlation short-history line) at 320px |
| Static chart tick labels at 320px do not overlap or clip | UPKP-02 | tick fitting is visual | a strategy with a stored exposure series, mobile width |

All other phase behaviors have automated verification.

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify (each runnable command has a `<fails_when>`; every command parsed with `bash -n`)
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references (each new test file is created test-first by the task that needs it)
- [x] No watch-mode flags
- [ ] Feedback latency: not measured per command at plan time (a seven-file run took 96 s); measure during execution
- [ ] `nyquist_compliant: true` set in frontmatter (set by validate-phase after execution)

**Approval:** pending
