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
| 292-TBD | TBD | TBD | FX-04 | — | a coin amount never sits in a USD column | unit | `pytest tests/test_positions.py -k inverse -q` | ❌ W0 | ⬜ pending |
| 292-TBD | TBD | TBD | FX-04 | — | `quantity_unit` never reaches `position_snapshots`; a code that fails the CHECK writes no unit | unit | `pytest tests/test_positions.py tests/test_allocator_positions.py -k "persist or unit" -q` | ❌ W0 | ⬜ pending |
| 292-TBD | TBD | TBD | FX-05 | — | USDT/USDC valued 1:1; EURR and DAI stay skipped | unit | `pytest tests/test_allocator_positions_non_ccxt.py -k "one_to_one or par or skipped" -q` | ✅ | ⬜ pending |
| 292-TBD | TBD | TBD | EXPO-04 | — | departed rows enter no total; order is drop-then-account-day | unit | `npx vitest run src/lib/holdings-supersession.test.ts` | ❌ W0 | ⬜ pending |
| 292-TBD | TBD | TBD | EXPO-04 | — | `holdingsSummary` live-only; fingerprint rows unchanged | unit | `npx vitest run src/lib/queries.holdings-per-key.test.ts src/lib/queries.my-allocation.test.ts` | ✅ | ⬜ pending |
| 292-TBD | TBD | TBD | EXPO-04 | — | scenario contract unchanged | unit | the `fingerprint-*-parity` and `route.*` scenario tests, with an empty `git diff --stat` on them | ✅ | ⬜ pending |
| 292-TBD | TBD | TBD | EXPO-04 | — | departed rows leave both series on every day | unit | `npx vitest run src/lib/portfolio-exposure.test.ts` | ✅ | ⬜ pending |
| 292-TBD | TBD | TBD | EXPO-04 | — | card equals live table totals | integration | `npx vitest run "src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx"` | ✅ | ⬜ pending |
| 292-TBD | TBD | TBD | EXPO-01 | — | each per-key column sums to the card; `$0` vs `—` | unit | `npx vitest run "src/app/(dashboard)/allocations/lib/key-exposure.test.ts" src/lib/latest-holdings-per-key.test.ts` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] FX-04 arms and a real `ccxt.okx()` `parse_market`/`parse_position` helper, in `analytics-service/tests/test_positions.py` or a new `tests/test_okx_inverse_positions.py`.
- [ ] `src/lib/holdings-supersession.test.ts`, `src/app/(dashboard)/allocations/lib/key-exposure.test.ts`, `src/app/(dashboard)/allocations/components/KeyExposureTable.test.tsx`.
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
