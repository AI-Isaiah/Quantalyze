---
phase: "263"
slug: "okxreachedges-the-phase-262-routed-edges"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-01"
---

# Phase 263 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `263-RESEARCH.md` `## Validation Architecture`.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest + pytest-asyncio; mypy strict; SQL lane `scripts/pg-lane/run.sh` for the SC-1 kit |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` |
| **Quick run command** | from `analytics-service/`: `pytest tests/test_okx_composite_reach.py tests/test_okx_sparse_first_mark.py tests/test_nav_mark_before_refusal_venues.py tests/test_okx_reach_guard.py tests/test_nav_marks_derive_apply.py tests/test_tiny_base_reconcile.py tests/test_nav_mark_before_refusal.py tests/test_nav_marks_reads.py -q` |
| **Full suite command** | from `analytics-service/`: `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` |
| **Type gate** | from `analytics-service/`: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |
| **Estimated runtime** | quick ~25 s; full several minutes |

---

## Sampling Rate

- **After every task commit:** the quick run command.
- **After every plan wave:** quick command plus `test_okx_unit_switch_derive.py`, `test_unit_switch_series.py`, `test_derive_broker_dailies_dualmode.py`, `test_dailies_writer_no_hole.py`, `test_job_worker_deribit.py`, `test_stitch_composite_job.py`, `test_stitch_composite.py`, `test_composite_headline_parity.py`.
- **Before `/gsd-verify-work`:** full suite and the mypy gate green.
- **Max feedback latency:** 60 seconds for the quick command.

---

## Per-Task Verification Map

Filled by the planner per task (`<automated>` blocks). Coverage by success criterion:

| SC | Behavior | Test Type | Automated Command | File Exists | Status |
|----|----------|-----------|-------------------|-------------|--------|
| SC-1 | kit refuses each variant, writes exactly the planned rows and points on the lane, rolls back exactly | SQL lane | `bash scripts/pg-lane/run.sh ...` (untracked kit) | ❌ W0 | ⬜ pending |
| SC-2 | no funding-only member day before the reach; stored pre-reach composite rows survive all deletes; non-OKX composite unchanged | driven | `pytest tests/test_okx_composite_reach.py -q` | ❌ W0 | ⬜ pending |
| SC-3 | sparse first mark keeps its row; GC1-01 leading edge unchanged | driven | `pytest tests/test_okx_sparse_first_mark.py tests/test_tiny_base_reconcile.py tests/test_okx_reach_guard.py -q` | ❌ W0 | ⬜ pending |
| SC-4 | early mark write per reachable refusal site, one write per derive | driven | `pytest tests/test_nav_mark_before_refusal_venues.py -q` | ❌ W0 | ⬜ pending |
| SC-5 | each gate RED on pre-fix or neutered copy, `cp` restore, silent `cmp`, GREEN | neuter drill | per plan | recorded in SUMMARY | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/test_okx_composite_reach.py` with a private stateful csv fake
- [ ] `analytics-service/tests/test_okx_sparse_first_mark.py`
- [ ] `analytics-service/tests/test_nav_mark_before_refusal_venues.py`
- [ ] SC-1 lane fixture and gate (untracked; no ids enter the repo)

---

## Manual-Only Verifications

| Behavior | SC | Why Manual | Test Instructions |
|----------|----|------------|-------------------|
| SC-1 PROD write and its durability across the next nightly derive | SC-1 | PROD data write gated by the coordinator | marker first; read the 72 rows and 72 segment points after the write and again after 01:45 UTC the next night |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
