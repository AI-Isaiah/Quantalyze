---
phase: "277"
slug: "paginate-no-read-of-a-growing-table-silently-stops-at-postgrest-s-1000-row-cap"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-07"
---

# Phase 277 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (TS), pytest with xdist (Python) |
| **Config file** | `vitest.config.ts`, `analytics-service/pytest.ini` |
| **Quick run command** | `npx vitest run scripts/unbounded-select-census src/__tests__/unbounded-select-census.test.ts src/lib/read-all-pages.test.ts` ; `cd analytics-service && pytest tests/test_unbounded_select_census.py -x` |
| **Full suite command** | `npx vitest run` ; `cd analytics-service && pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-fail-under=80` plus strict mypy as CI runs it |
| **Estimated runtime** | ~600 seconds full; ~30 seconds quick |

---

## Sampling Rate

- **After every task commit:** Run the quick run command for the touched layer
- **After every plan wave:** Run the full suite command (Python plus mypy only when `analytics-service/` changed)
- **Before `/gsd-verify-work`:** Full suite must be green
- **Max feedback latency:** 60 seconds for the quick command

---

## Per-Task Verification Map

Filled by the planner per plan. The requirement-level map is in `277-RESEARCH.md` § Validation Architecture.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 277-01-* | 01 | 1 | DEBT-04 | — | N/A | static gate + unit | `npx vitest run scripts/unbounded-select-census src/__tests__/unbounded-select-census.test.ts` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] TS gate: scanner, policy, ledger, red/green fixture test, live-tree test
- [ ] Python gate: `analytics-service/tests/test_unbounded_select_census.py`
- [ ] `src/lib/read-all-pages.ts` + test, and a cap-honouring PostgREST test double
- [ ] Legacy chain doubles migrated where a fix changes the read shape

---

## Manual-Only Verifications

All phase behaviors have automated verification. PROOF-01 neuter/restore runs are a recorded procedure in each plan SUMMARY.

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
