---
phase: "293"
slug: "bookperf-the-book-has-one-performance-series-and-its-risk-we"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-21"
---

# Phase 293 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Seeded from `293-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (analytics-service, run only from `analytics-service/`); vitest (jsdom); mypy `--strict` |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`, `vitest.config.ts` |
| **Quick run command** | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_contributions.py -q` ; `npx vitest run src/lib/book-asset-class.test.ts` |
| **Full suite command** | `cd analytics-service && python3 -m pytest -q` ; `npm run test` ; `npm run typecheck` ; mypy strict as CI runs it |
| **Estimated runtime** | ~60 seconds quick; full suite several minutes |

---

## Sampling Rate

- **After every task commit:** the new file's quick command plus its neighbouring existing test file
- **After every plan wave:** Python wave: the five compose test files + mypy; TS waves: `npm run typecheck` + `npx vitest run "src/app/(dashboard)/allocations" src/lib/factsheet`
- **Before `/gsd-verify-work`:** full suite green, each PROOF-01 record in its plan SUMMARY
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

Task ids are filled by the planner; rows map requirements to commands.

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|----------|-----------|-------------------|-------------|--------|
| PERF-01 | Σ stored contributions = Π(1+r)−1 over YTD of stored returns (relative tol); one-key = own YTD; hand literal; refusal arm; unit fold; carried/joined/undefined/skipped arms; `returns`/`curve` unchanged | unit | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_contributions.py -q` | ❌ W0 | ⬜ pending |
| PERF-01 | existing payload pins green with new fields in the strip list (never re-pin the sha) | unit | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_writer_basis.py tests/test_allocator_equity_returns.py tests/test_allocator_equity_terminals.py -q` | ✅ | ⬜ pending |
| PERF-01 | glance strings equal factsheet cells from one payload; wrong-engine RED; rebuilding/warm-up/stale/gate/mid-year states | component | `npx vitest run "src/app/(dashboard)/allocations/components/GlancePanel.factsheet-parity.test.tsx"` | ❌ W0 | ⬜ pending |
| PERF-02 | leg-clock helper arms (pure MT5 → 252; any crypto → 365; unknown id → 365; empty/absent → 365); builder and AlphaBeta share it; roster definition | unit | `npx vitest run src/lib/book-asset-class.test.ts src/lib/factsheet/allocator-portfolio-payload.test.ts` ; `cd analytics-service && python3 -m pytest tests/test_allocator_equity_contributions.py -k roster -q` | ❌ W0 | ⬜ pending |
| PERF-03 | builder returns `NEVER_COMPUTED_STAMP` without a time; Terms row and caption print `derivedCurveComputedAt`; nothing prints the load time | unit + component | `npx vitest run src/lib/factsheet/allocator-portfolio-payload.test.ts "src/app/(dashboard)/allocations/AllocationDashboardV2.freshness.test.tsx"` | ❌ W0 | ⬜ pending |
| EXPO-03 | weights = terminal share; capital key without holdings gets its share (RED on HEAD); pre-289 payload → pending, never holdings/equal weights | unit + component | `npx vitest run "src/app/(dashboard)/allocations/widgets/lib/book-risk-input.test.ts" "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.weights.test.tsx"` | partly | ⬜ pending |
| PERF-01 (S2) | Contribution YTD column states; Total = glance | component | `npx vitest run "src/app/(dashboard)/allocations/components/AumByStrategyTable.contribution.test.tsx"` | after 289 | ⬜ pending |
| all | Python field names pinned to TS constants | unit | `npx vitest run src/__tests__/book-performance-literal-pin.test.ts` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

### Plan and task map (planner, 2026-12-21)

| Plan | Task | Requirement | Command | PROOF-01 neuters |
|------|------|-------------|---------|------------------|
| 293-01 | T1 tracer | PERF-01, PERF-02 | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_contributions.py tests/test_allocator_equity_writer_basis.py -q` + CI mypy | N0 |
| 293-01 | T2 | PERF-01 | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_contributions.py -q` | N1-N4 |
| 293-01 | T3 | PERF-02 | `cd analytics-service && python3 -m pytest tests/test_allocator_equity_contributions.py -k roster -q` | N5 |
| 293-02 | T1 tracer | PERF-01 | `npx vitest run "src/app/(dashboard)/allocations/lib/book-glance.test.ts"` | N6 |
| 293-02 | T2 | PERF-02 | `npx vitest run src/lib/book-asset-class.test.ts` | N7a, N7b |
| 293-03 | T1 tracer, T2 | PERF-01, PERF-02 | `npx vitest run src/__tests__/book-performance-literal-pin.test.ts src/lib/book-performance.test.ts` | N8, N9 |
| 293-04 | T0 gate, T1 tracer, T2 | PERF-02, PERF-03 | `npx vitest run src/lib/queries.test.ts src/lib/factsheet/allocator-portfolio-payload.test.ts "src/app/(dashboard)/allocations/AllocationDashboardV2.freshness.test.tsx" "src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.book-btc.test.tsx"` | N10, N10b, N11, N12, N12b |
| 293-05 | T0 gate, T1 tracer, T2 | PERF-01 | `npx vitest run "src/app/(dashboard)/allocations/components/GlancePanel.factsheet-parity.test.tsx"` | N13-N15 |
| 293-06 | T0 gate, T1 tracer, T2 | PERF-01, PERF-03 | `npx vitest run "src/app/(dashboard)/allocations/components/GlancePanel.test.tsx" "src/app/(dashboard)/allocations/AllocationDashboardV2.freshness.test.tsx"` | N16, N17 |
| 293-07 | T0 gate, T1 tracer, T2 | EXPO-03 | `npx vitest run "src/app/(dashboard)/allocations/widgets/lib/book-risk-input.test.ts" "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.weights.test.tsx"` | N18, N19 (+ pre-fix SC-4 RED) |
| 293-08 | T0 gate, T1 tracer, T2 | EXPO-03 | `npx vitest run "src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.excluded.test.tsx" "src/app/(dashboard)/allocations/widgets/risk/CorrelationMatrix.one-strategy.test.tsx"` | N20-N22 |
| 293-09 | T0 gate, T1 tracer, T2 | PERF-01 | `npx vitest run "src/app/(dashboard)/allocations/components/AumByStrategyTable.contribution.test.tsx"` | N23, N23b, N24, N25 |

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/test_allocator_equity_contributions.py`
- [ ] `src/lib/book-asset-class.test.ts`, `book-glance.test.ts`, `GlancePanel.factsheet-parity.test.tsx`, `AllocationDashboardV2.freshness.test.tsx`, `RiskDecomposition.weights.test.tsx`, `book-performance-literal-pin.test.ts`
- [ ] `npm ci` in the 293 worktree before any vitest command
- [ ] PROOF-01 neuters (RED with named arm → `cp` back → `cmp` → GREEN), seven listed in RESEARCH

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Overview glance and factsheet print the same YTD on a PROD book after deploy and a nightly compose | PERF-01 | needs the deployed build and a compose on it; PRs held by P-12 | read the Overview of a PROD book and its stored `payload.returns` YTD; equal at 1dp |
| Departed-keys caption wraps at 320px | PERF-01 | visual | narrow viewport check |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
