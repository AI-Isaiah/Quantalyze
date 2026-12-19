---
phase: "267"
slug: "provenance-every-strategy-analytics-row-carries-a-true-provenance-and-completeness-stamp"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-10"
---

# Phase 267 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9.1.1 with pytest-asyncio, mock-based, no DB |
| **Config file** | `analytics-service/pyproject.toml` |
| **Quick run command** | `cd analytics-service && <shared venv>/bin/pytest tests/test_analytics_runner.py tests/test_broker_dailies.py -p no:cacheprovider -q` |
| **Full suite command** | `cd analytics-service && pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` |
| **Type gate** | `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (mypy 2.4.0) |
| **Estimated runtime** | ~60 seconds quick, several minutes full |

---

## Sampling Rate

- **After every task commit:** Run the quick command plus strict mypy over the touched module
- **After every plan wave:** Run `tests/test_analytics_runner.py tests/test_csv_analytics_runner.py tests/test_broker_dailies.py tests/test_sfox_reconstruct.py` plus the census modules named in RESEARCH Q7
- **Before `/gsd-verify-work`:** Full suite and strict mypy must be green
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

Filled by the planner from RESEARCH.md "Phase Requirements -> Test Map". Every DEBT-05 / DEBT-07 / DEBT-06 arm carries a PROOF-01 neuter (RED on a neutered copy, byte-backup restore, GREEN).

| Req ID | Behavior | Test Type | Automated Command | File Exists | Status |
|--------|----------|-----------|-------------------|-------------|--------|
| DEBT-05 | deleted-key `wizard` keyless row gets no verdict; keyed `fill_derived_unproven` survives (D-15) | unit | `pytest tests/test_analytics_runner.py -k deleted_key -q` | ❌ W0 | ⬜ pending |
| DEBT-05 | `source='csv'` keyless zero members stamps `user_supplied` | unit | `pytest tests/test_analytics_runner.py::test_csv_keyless_run_stamps_user_supplied -q` | ✅ (row needs `source`) | ⬜ pending |
| DEBT-07 | marker cleared + members present: no verdict | unit | `pytest tests/test_analytics_runner.py -k composite_members -q` | ❌ W0 | ⬜ pending |
| DEBT-07 | marker cleared + zero members + `source='wizard'`: no verdict | unit | `pytest tests/test_analytics_runner.py -k composite_cascade -q` | ❌ W0 | ⬜ pending |
| DEBT-07 | `strategy_keys` read failure: no verdict, never `user_supplied` | unit | `pytest tests/test_analytics_runner.py -k members_read_fails -q` | ❌ W0 | ⬜ pending |
| DEBT-06 | late-start / early-end stay `ledger_complete`; interior hole stays `sampled_gapped` | unit | `pytest tests/test_broker_dailies.py -k sfox -q` | ❌ W0 | ⬜ pending |
| DEBT-02 | zero NULL rows, or each named by the selecting query with its reason | manual | Supabase MCP: marker query, then census query | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/test_analytics_runner.py` — a member-aware table router for the stamping arms; re-aim the existing stamp tests so none passes vacuously
- [ ] `analytics-service/tests/test_broker_dailies.py` — late-start and early-end pinning tests

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| PROD NULL `series_completeness` census | DEBT-02 | PROD read after the Railway deploy; no test can reach PROD | Supabase MCP, marker query first, then the census and class queries from RESEARCH.md; no ids in tracked text |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
