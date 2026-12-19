---
phase: "270"
slug: "switchedkeys"
status: validated
nyquist_compliant: true
wave_0_complete: true
created: "2026-12-07"
---

# Phase 270 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `270-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (`asyncio_mode = auto`) |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` (mypy) |
| **Quick run command** | `cd analytics-service && python3 -m pytest tests/test_okx_switched_late_close.py tests/test_benchmark_since_census.py -q` |
| **Full suite command** | `cd analytics-service && python3 -m pytest -n auto --dist loadgroup -q` plus `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |
| **Estimated runtime** | ~60 seconds quick; full suite several minutes |

---

## Sampling Rate

- **After every task commit:** quick run command
- **After every plan wave:** every harness-using switched-derive test file, `tests/test_job_worker.py`, `tests/test_main_worker.py`
- **Before `/gsd-verify-work`:** full suite and strict mypy green
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|---|---|---|---|---|---|
| DEBT-03 SC-1 | Writer named, arrival measured | recorded | manual-only (CONTEXT measurements) | n/a | ✅ recorded |
| DEBT-03 SC-2 arm A | Close lands after the old budget: `done` (pre-fix `failed_final`) | integration | `pytest "tests/test_okx_switched_late_close.py::test_late_close" -q` | ❌ W0 | ⬜ pending |
| DEBT-03 SC-2 arm B | Close never lands: loud `failed_final` after the cutoff, bounded | integration | `pytest "tests/test_okx_switched_late_close.py::test_never_arrives" -q` | ❌ W0 | ⬜ pending |
| DEBT-03 SC-2 arm C | Writer lands the close on attempt 1: `done`, no defer | integration | `pytest "tests/test_okx_switched_late_close.py::test_writer_lands" -q` | ❌ W0 | ⬜ pending |
| DEBT-03 boundaries | anchor cause never defers; empty store unchanged; writer failure or timeout = missing; lost ownership; defer payload; no marker on defer; D-A transfer; strategy-mode bridge | integration | `pytest tests/test_okx_switched_late_close.py -q -k "test_anchor or test_empty_store or test_writer_fails or test_lost_ownership or test_defer_failure_reraises or test_defer_payload or test_no_marker or test_transfer or test_late_close_strategy"` | ❌ W0 | ⬜ pending |
| DEBT-03 queue model | fake queue pinned to `baseline.sql` | source pin | `pytest "tests/test_okx_switched_late_close.py::test_queue_model_pins_baseline" -q` | ❌ W0 | ⬜ pending |
| DEBT-03 census | new writer caller rostered | static | `pytest tests/test_benchmark_since_census.py -q` | ✅ edit | ⬜ pending |
| VROB-06 | verdict + public-data sizing recorded | recorded | manual-only | n/a | ⬜ pending |
| V-2 PROOF-01 | each arm RED under its neuter, restored by `cp`/`cmp`, GREEN | proof | per plan 02 Task 2 (N0b, N1 to N24), each run by its arm's node id | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

⛔ **Selectors (plan check, 2026-12-07):** pytest's `-k` also matches substrings of the module file name, so a bare `-k late_close` selects every test in `test_okx_switched_late_close.py` (measured: 6 of 6). Select a single arm by its node id (`tests/test_okx_switched_late_close.py::<function>[<id>]`). Select several arms with `-k` terms made only of `test_`-prefixed function names, which the file name does not contain.

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/test_okx_switched_late_close.py` — arms A/B/C and boundaries
- [ ] private harness copy for the late-close arms (fake queue + `baseline.sql` pins)
- [ ] edit `tests/test_okx_unit_switch_derive.py` latest-close test (clock + writer pin)
- [ ] edit `tests/test_benchmark_since_census.py` (one row)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Close arrival measurement | DEBT-03 SC-1 | PROD logs and DB, read by the orchestrator | CONTEXT § SC-1 |
| Per-day attribution | VROB-06 | PROD reads plus public candles | CONTEXT § SC-3; executor re-runs the public candle reads |
| First nightlies after deploy | DEBT-03 | needs PROD | marker query, every switched key `done` |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
