---
phase: "282"
slug: "allocsurfaces-the-allocator-workspace-says-what-is-true-lays"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-14"
---

# Phase 282 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Seeded from `282-RESEARCH.md` § Validation Architecture; the planner fills the per-task map.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest 5.0.5 (unit and component, jsdom or node per file pragma); Playwright 1.64.1 (seeded geometry and flow arms on the local-stack lane) |
| **Config file** | `vitest.config.ts` (coverage thresholds are a ratchet; read the live values there), `playwright.config.ts` |
| **Quick run command** | `npx vitest run "<the task's named test files>"` |
| **Full suite command** | `npx vitest run`, `npm run typecheck`, `npm run lint` (includes `check-planning-hygiene`), plus the seeded Playwright batch on the local-stack lane |
| **Estimated runtime** | under 30 s per single test file; the full suite takes several minutes |

---

## Sampling Rate

- **After every task commit:** run the task's own `<automated>` command(s).
- **After every plan wave:** run every file in the research requirement-to-test map, plus `npx vitest run src/__tests__/copy-census.test.ts` and `npm run lint`.
- **Before `/gsd-verify-work`:** full vitest, typecheck, lint and the seeded Playwright arms must be green.
- **Max feedback latency:** about 60 seconds per task command.

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 282-01-01 | 01 | 1 | UPKP-01 | T-282-01 | "Add allocation" is a link to `/allocations?add=` in both builders, allocator-only, never `aria-current` | unit | `npx vitest run src/components/layout/Sidebar.test.tsx src/components/layout/MobileNav.test.tsx src/components/layout/DashboardChrome.test.tsx "src/app/(dashboard)/allocations/AllocationsTabs.add-param.test.tsx"` | ✅ (pins rewritten) | ⬜ pending |
| 282-01-02 | 01 | 1 | UPKP-01 | T-282-02 | a drawer link closes the drawer at pathname `/allocations`; no chrome overlay host | component | `npx vitest run src/components/layout/DashboardChrome.test.tsx src/components/layout/Sidebar.test.tsx src/components/layout/MobileNav.test.tsx src/components/layout/MobileSidebarDrawer.test.tsx` | ✅ (MD-01 replaced) | ⬜ pending |
| 282-01-03 | 01 | 1 | UPKP-01 | T-282-01, T-282-02 | PROOF-01 neuters A to C; chrome-adjacent suites; lint | unit + lint | `npx vitest run src/components/layout ...` (Task 3 list), then `npm run lint` | ✅ | ⬜ pending |
| 282-02-01 | 02 | 1 | COPY-01 | T-282-04 | zero engine units: four tiles `—` + "Add strategies to the scenario first.", no pill, no tone | unit + component | `npx vitest run "src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx" "src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx" -t "COPY-01"` | ❌ W0 (new `KpiStrip.blank-slate.test.tsx`) | ⬜ pending |
| 282-02-02 | 02 | 1 | COPY-01 | T-282-04 | precedence blank > stale > warm-up > default; live mode unchanged; predicate is "no strategy", not a day count | unit + component | the five `KpiStrip.*.test.tsx` files + `src/__tests__/copy-census.test.ts`; the five `ScenarioComposer*.test.tsx` files + `scenario-shared-window.test.tsx`; `npx vitest run "src/app/(dashboard)/allocations/AllocationsTabs"` | ✅ | ⬜ pending |
| 282-03-01 | 03 | 2 | COPY-01 | T-282-05 | blank slate: `EmptyStateCard` replaces the factsheet chart, no BTC toggle | component | `npx vitest run "src/app/(dashboard)/allocations/components/ScenarioComposer.test.tsx" -t "COPY-01"` | ✅ | ⬜ pending |
| 282-03-02 | 03 | 2 | COPY-01 | T-282-05 | zero-unit fixtures repaired with real constituents; PROOF-01 neuters A to C | component | the five `ScenarioComposer*.test.tsx` files + `scenario-shared-window.test.tsx` + copy census; `npx vitest run "src/app/(dashboard)/allocations/AllocationsTabs"` | ✅ | ⬜ pending |
| 282-04-01 | 04 | 1 | COPY-02 | T-282-06 | connected key: "No strategies linked yet."; no key: connect prompt byte-identical; shared flag forwarded once | component + integration | `npx vitest run "src/app/(dashboard)/allocations/components/HoldingsTable.strategy-rows.test.tsx" "src/app/(dashboard)/allocations/components/HoldingsTable.degraded-strategies-read.test.tsx" "src/app/(dashboard)/allocations/AllocationsTabs.connect-key-predicate.test.tsx"` | ✅ (arms added) | ⬜ pending |
| 282-04-02 | 04 | 1 | COPY-05 | T-282-07 | "(1 row)" for one real row, "(N rows)" otherwise, no count for pseudo-rows | unit | `npx vitest run "src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.test.tsx" "src/app/(dashboard)/strategies/new/wizard/steps/CsvValidationEnvelope.producer-parity.test.tsx"` | ✅ (four pins flipped) | ⬜ pending |
| 282-05-01 | 05 | 2 | COPY-03, COPY-04 | T-282-08 | before readings on the real page, no CSS change; lane loopback-only | e2e (seeded) | `npx playwright test e2e/layout-narrow.spec.ts -g "COPY-03\|COPY-04" --list` | ❌ W0 (new arms) | ⬜ pending |
| 282-05-02 | 05 | 2 | COPY-03, COPY-04 | T-282-09 | flush within 1 px at 500/735/390; summary clear of Reset at 390; Commit uncovered; the nav sweeps stay green | e2e (seeded) + unit | env prefix + `npx playwright test e2e/layout-narrow.spec.ts -g "COPY-03\|COPY-04\|N-FOOT" --workers=1 --reporter=list`; `npx vitest run "src/app/(dashboard)/allocations/components/ScenarioFooter.test.tsx" src/components/layout/MobileNav.test.tsx`; env prefix + the five nav-sweep specs | ✅ after 282-05-01 | ⬜ pending |
| 282-05-03 | 05 | 2 | COPY-03, COPY-04 | T-282-08, T-282-09 | PROOF-01 neuters; lane torn down | unit + teardown | `npx vitest run ...ScenarioFooter.test.tsx ...MobileNav.test.tsx ...DashboardChrome.test.tsx`; `bash scripts/local-stack/run.sh --assert-teardown` | ✅ | ⬜ pending |
| 282-06-01 | 06 | 3 | UPKP-01 | T-282-11, T-282-12 | the sidebar link opens the flow from another route; a second activation reopens it (OQ-1; failure returns a checkpoint) | e2e (seeded) | env prefix + `npx playwright test e2e/allocations-add.spec.ts -g "UPKP-01 (desktop\|reopen)" --workers=1 --reporter=list` | ❌ W0 (new arms) | ⬜ pending |
| 282-06-02 | 06 | 3 | UPKP-01 | T-282-10 | the drawer closes and focus stays in the flow at `/allocations`; the bottom nav opens the flow | e2e (seeded) | env prefix + `npx playwright test e2e/allocations-add.spec.ts --workers=1 --reporter=list` | ✅ after 282-06-01 | ⬜ pending |
| 282-06-03 | 06 | 3 | UPKP-01 | T-282-10, T-282-12 | PROOF-01 neuters A to C on rebuilt apps; lane torn down | unit + teardown | the four nav/tabs vitest files; `bash scripts/local-stack/run.sh --assert-teardown` | ✅ | ⬜ pending |
| 282-07-01 | 07 | 4 | UPKP-01 | T-282-14, T-282-15 | wizard-resume reaches the overlay through the Browse drawer and resumes its own draft | e2e (seeded) | env prefix + `npx playwright test e2e/wizard-resume.spec.ts --workers=1 --reporter=list` | ✅ (re-routed) | ⬜ pending |
| 282-07-02 | 07 | 4 | UPKP-01 | T-282-13 | OQ-1: the Scenario draft survives the nav entry's tab change | e2e (seeded) | env prefix + `npx playwright test e2e/allocations-add.spec.ts -g "OQ-1" --workers=1 --reporter=list` | ❌ W0 (new arm) | ⬜ pending |
| 282-07-03 | 07 | 4 | UPKP-01 (phase gate) | T-282-13, T-282-15 | PROOF-01 neuters; all browser gates green on one build; lane torn down | e2e (seeded) + teardown | env prefix + `npx playwright test e2e/layout-narrow.spec.ts e2e/allocations-add.spec.ts e2e/wizard-resume.spec.ts -g "COPY-03\|COPY-04\|N-FOOT\|ROUTE-06\|UPKP-01\|WIZCONT-01" --workers=1 --reporter=list`; `npx playwright test e2e/mobile-drawer-keyboard.spec.ts`; the CI sweeps (`target-size`, `no-clip-sweep`, `reflow-sweep-authed`, `axe-app-wide`); `npm run test:coverage`; `npm run lint`; `npx tsc --noEmit`; `bash scripts/local-stack/run.sh --assert-teardown` | ✅ | ⬜ pending |

"env prefix" = `set -a && . "${TMPDIR:-/tmp}/282-0N-e2e.env" && set +a &&`, the env file each lane plan writes outside the repo (plan 282-05 "Lane procedure"). The lane plans run one at a time (05 → 06 → 07): the local-stack lane and port 3000 are host singletons.

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `npm ci` in the worktree (it has no `node_modules`): plan 282-01 Task 1 Step 0; every other plan's first task runs it only when `node_modules/.bin/vitest` is absent
- [ ] `src/app/(dashboard)/allocations/components/KpiStrip.blank-slate.test.tsx`: new, COPY-01 (plan 282-02 Task 1)
- [ ] Real-page COPY-03 and COPY-04 "before" measurement recorded verbatim in a plan SUMMARY, before any CSS change (plan 282-05 Task 1)
- [ ] New e2e arms in `e2e/layout-narrow.spec.ts` (COPY-03 and COPY-04, plan 282-05) and `e2e/allocations-add.spec.ts` (UPKP-01: nav opens the flow, a second click reopens it, the drawer closes, plan 282-06; the draft survives, plan 282-07)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| (none planned: the geometry and flow arms are automated in seeded Playwright. If an arm has no honest neuter, the SUMMARY says so) | | | |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
