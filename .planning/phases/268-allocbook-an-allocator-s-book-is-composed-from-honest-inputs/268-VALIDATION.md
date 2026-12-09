---
phase: "268"
slug: "allocbook-an-allocator-s-book-is-composed-from-honest-inputs"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-07"
---

# Phase 268 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Derived from `268-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (TS, jsdom component tests) and pytest with pytest-asyncio (Python) |
| **Config file** | `vitest.config.ts`, `analytics-service/pytest.ini` |
| **Quick run command** | TS: `node_modules/.bin/vitest run src/lib/portfolio-exposure.test.ts "src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.test.tsx" "src/app/(dashboard)/allocations/widgets/lib/chart-gaps.test.tsx"`; Python (from `analytics-service/`): `python3 -m pytest tests/test_allocator_equity_writer_basis.py tests/test_allocator_equity_departed.py tests/test_allocator_equity_native_unpriced.py tests/test_persist_holdings_conflict_target.py -q -p no:cacheprovider` |
| **Full suite command** | `npm run test`, `npm run typecheck`, `npm run lint`; from `analytics-service/`: the CI pytest line and `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |
| **Estimated runtime** | ~60 seconds for the quick sets |

---

## Sampling Rate

- **After every task commit:** the quick command of the touched side.
- **After every plan wave:** both quick commands plus `copy-census`, `display-sign-single-source`, `marksource-okx-census-sql.test.ts`, `holding-compare-adapter.test.ts` and mypy.
- **Before `/gsd-verify-work`:** full suite green.
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|----------|-----------|-------------------|-------------|--------|
| DEBT-01 | pre-cutoff OKX cash day withheld: no point, named gap kind, no weight; 10-28 vs 10-29 boundary | unit | `vitest run src/lib/portfolio-exposure.test.ts` | ✅ (arms W0) | ⬜ pending |
| DEBT-01 | net exposure series unchanged for the same rows | unit | same | ✅ (arm W0) | ⬜ pending |
| DEBT-01 | named band title; no zero-notional copy for withheld-only gaps | component | `vitest run AllocationOverTime.test.tsx chart-gaps.test.tsx` | ✅ (arms W0) | ⬜ pending |
| DEBT-01 | no unclassified `allocator_holdings` history reader | static census | new census test | ❌ W0 | ⬜ pending |
| DEBT-08 | all-empty stitched account raises `writer_basis_absent_stitched`; non-stitched empty basis raises the new flag | integration | `python3 -m pytest tests/test_allocator_equity_writer_basis.py -q` | ✅ (arms W0) | ⬜ pending |
| DEBT-09 | departed BTC key with a hole equals the counted key; joined stitch source with an interior hole blocks `key_inputs_mismatch` | integration | `python3 -m pytest tests/test_allocator_equity_departed.py tests/test_allocator_equity_writer_basis.py -q` | ✅ (arms W0) | ⬜ pending |
| DEBT-13 | 42P10 propagates after one call; constant gone; index pin kept; down header says writer first | unit | `python3 -m pytest tests/test_persist_holdings_conflict_target.py -q` | ✅ (arm W0) | ⬜ pending |
| all | strict typing | gate | the mypy command above | ✅ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] DEBT-01 arms in `portfolio-exposure.test.ts`, `AllocationOverTime.test.tsx`, `chart-gaps.test.tsx`
- [ ] reader census test with an anti-vacuity arm
- [ ] DEBT-08 and DEBT-09 arms in the analytics equity test files
- [ ] DEBT-13 "42P10 propagates" arm and the file trim

Framework install: none.

---

## Manual-Only Verifications

All phase behaviors have automated verification. PROOF-01 neuter-RED-restore runs are recorded verbatim in each plan SUMMARY.

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
