---
phase: "292"
slug: "keyholdings-holdings-shows-every-live-key-s-positions-in-usd"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 292 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Seeded from `292-RESEARCH.md` § Validation Architecture, which holds the full requirement → test map, with the PROOF-01 neuter for each gate.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest + pytest-asyncio with mypy strict (analytics-service); vitest 5 + Testing Library (app) |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`, `vitest.config.ts` |
| **Quick run command (Python)** | from the plan worktree's `analytics-service/`, using the main checkout's venv interpreter: `python -m pytest tests/test_positions.py tests/test_allocator_positions.py tests/test_allocator_positions_non_ccxt.py tests/test_price_rule.py -q` |
| **Quick run command (TS)** | from the plan worktree root after `npm ci`: `npx vitest run src/lib/holdings-supersession.test.ts src/lib/portfolio-exposure.test.ts src/lib/latest-holdings-per-key.test.ts src/lib/queries.holdings-per-key.test.ts` |
| **Full suite command** | `python -m mypy --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, then `python -m pytest -q`; `npx vitest run`, `npx tsc --noEmit`, `npm run lint` |
| **Estimated runtime** | quick runs about 60 s each; full suites several minutes |

---

## Sampling Rate

- **After every task commit:** the touched file's quick command.
- **After every plan wave:** both quick runs, plus `npx tsc --noEmit` and mypy.
- **Before `/gsd-verify-work`:** the full suites must be green.
- **Max feedback latency:** 120 seconds.

---

## Per-Task Verification Map

The planner fills in task ids. Each row is one gate, and its named first-RED arm is the one in RESEARCH § Validation Architecture.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 292-01-T1 | 01 | 1 | FX-04 | T-292-01 | a coin amount never sits in a USD column | unit | `cd analytics-service && "$PY" -m pytest tests/test_okx_inverse_positions.py tests/test_positions.py tests/test_allocator_positions.py -q` | ❌ W0 (new `tests/test_okx_inverse_positions.py`) | ⬜ pending |
| 292-01-T2 | 01 | 1 | FX-04 | T-292-04 | `quantity_unit` never reaches `position_snapshots`; refusal and linear arms | unit | `cd analytics-service && "$PY" -m pytest tests/test_okx_inverse_positions.py tests/test_positions.py -q` | ❌ W0 | ⬜ pending |
| 292-01-T3 | 01 | 1 | FX-04 | T-292-03 | a code that fails the CHECK writes no unit and never fails the batch | unit | `cd analytics-service && "$PY" -m pytest tests/test_allocator_positions.py tests/test_price_rule.py tests/test_allocator_positions_non_ccxt.py -q` | ✅ | ⬜ pending |
| 292-12-T1, T2 | 12 | 2 | FX-04 | T-292-31 | OKX refusals follow the Bybit retry rule by reason | unit | `cd analytics-service && "$PY" -m pytest tests/test_job_worker.py -k ClassifyException -q` | ✅ | ⬜ pending |
| 292-02-T1 | 02 | 1 | FX-04 | T-292-07 | the stored unit reaches the Open Positions Quantity cell | unit | `npx vitest run "src/app/(dashboard)/allocations/HoldingsTabPanel.spot-derivative-split.test.tsx" "src/app/(dashboard)/allocations/components/OpenPositionsTable.all-columns.test.tsx"` | ✅ | ⬜ pending |
| 292-02-T2 | 02 | 1 | FX-04 | T-292-06 | the stored-close hover renders only on the MT5 stored-close path | unit | `npx vitest run "src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx"` | ✅ | ⬜ pending |
| 292-03-T1, T2 | 03 | 2 | FX-05 | T-292-08 | USDT/USDC valued 1:1; EURR and DAI stay skipped | unit | `cd analytics-service && "$PY" -m pytest tests/test_allocator_positions_non_ccxt.py tests/test_allocator_positions.py -q` | ✅ | ⬜ pending |
| 292-04-T1 | 04 | 1 | EXPO-04 | T-292-11 | departed rows enter no total; order is drop-then-account-day; card equals live table totals | unit + integration | `npx vitest run src/lib/holdings-supersession.test.ts src/lib/queries.holdings-per-key.test.ts "src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx"` | ❌ W0 (new `src/lib/holdings-supersession.test.ts`) | ⬜ pending |
| 292-04-T1 | 04 | 1 | EXPO-04 | T-292-12 | scenario contract unchanged: fingerprint parity and scenario commit route tests byte-unchanged | unit | the plan's `git diff --quiet` merge-base command over those files, plus their vitest run | ✅ | ⬜ pending |
| 292-11-T1, T2 | 11 | 2 | EXPO-04 | T-292-30 | departed rows leave both series on every day | unit | `npx vitest run src/lib/portfolio-exposure.test.ts src/lib/holdings-supersession.test.ts` | ✅ | ⬜ pending |
| 292-04-T2 | 04 | 1 | EXPO-04 | T-292-15 | `holdingsSummary` live-only; history gate byte-identical | unit | `npx vitest run "src/app/(dashboard)/allocations/lib/history-gate.test.ts" src/lib/queries.my-allocation.test.ts src/lib/queries.test.ts src/lib/__tests__/getMyAllocationDashboard.scenario.test.ts` | ✅ | ⬜ pending |
| 292-05-T1, T2 | 05 | 2 | EXPO-01 | T-292-17 | each per-key column sums to the card; `$0` vs `—` | unit | `npx vitest run src/lib/latest-holdings-per-key.test.ts "src/app/(dashboard)/allocations/lib/key-exposure.test.ts" src/lib/queries.holdings-per-key.test.ts` | ❌ W0 (new `lib/key-exposure.test.ts`) | ⬜ pending |
| 292-05-T3 | 05 | 2 | EXPO-01 | T-292-18 | the Total row prints the card's figures, never a re-sum | unit | `npx vitest run "src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.test.tsx"` | ❌ W0 (new) | ⬜ pending |
| 292-06-T1..T3 | 06 | 2 | EXPO-04 | T-292-19 | departed rows show under the toggle with a chip and sit in no footer total | unit + integration | `npx vitest run "src/app/(dashboard)/allocations"` | ❌ W0 (new `OpenPositionsTable.departed.test.tsx`) | ⬜ pending |
| 292-07-T1, T2 | 07 | 3 | EXPO-01 | T-292-21 | per-key table under the card; Total row equals the card through the real read; S6 order | integration | `npx vitest run "src/app/(dashboard)/allocations"` | ✅ | ⬜ pending |
| 292-08-T1, T2 | 08 | 4 | EXPO-01, EXPO-04 | T-292-23 | reflow and axe cover the Holdings tab with a departed row | e2e | `npx playwright test e2e/reflow-sweep-authed.spec.ts e2e/axe-app-wide.spec.ts --list` (full run in CI `e2e-seeded`) | ✅ | ⬜ pending |
| 292-09-T1..T3 | 09 | 4 | EXPO-01 | T-292-25 | Capital reads 289's terminal only; Capital Total = S1 AUM; gate stops on a missing field | unit | `npx vitest run "src/app/(dashboard)/allocations"` | ✅ | ⬜ pending |
| 292-10-T2, T3 | 10 | 5 | EXPO-01 | T-292-28 | an unread S2 strategy prints `—`, never `$0` | unit | `npx vitest run "src/app/(dashboard)/allocations"` | ✅ | ⬜ pending |

`$PY` is the main checkout's venv interpreter, resolved as each plan writes it (no home path in tracked text).

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] FX-04 arms and a real `ccxt.okx()` `parse_market`/`parse_position` helper, in `analytics-service/tests/test_positions.py` or a new `tests/test_okx_inverse_positions.py`.
- [ ] `src/lib/holdings-supersession.test.ts`, `src/app/(dashboard)/allocations/lib/key-exposure.test.ts`, `src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.test.tsx`.
- [ ] Plan worktree `node_modules` (`npm ci`); pytest through the main checkout's venv.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Holdings tab reads as S6 lays out, for a one-strategy and a several-strategy allocation | EXPO-01 SC-1 | visual layout | After deploy, open the Holdings tab in the founder's signed-in admin browser. Compare it with 292-UI-SPEC. |
| 320px reflow and axe on the Holdings tab | EXPO-01 | needs the seeded e2e stack | `e2e/reflow-sweep-authed.spec.ts`, `e2e/axe-app-wide.spec.ts` in CI |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
