---
phase: "245"
slug: "alertpage-an-mt5-outage-pages-once-recovers-once-and-closes"
status: validated
nyquist_compliant: true
wave_0_complete: true
created: "2026-11-28"
---

# Phase 245 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: 245-RESEARCH.md "## Validation Architecture".

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest 9 + pytest-asyncio (`asyncio_mode = auto`) |
| **Config file** | `analytics-service/pytest.ini` |
| **Quick run command** | from `analytics-service/`: `python -m pytest tests/test_ops_alert.py tests/test_mt5_outage_alert.py tests/test_ops_alert_open.py tests/test_mt5_validation_liveness.py tests/test_mt5_session_monitor.py tests/test_mt5_relaunch_debt_alert.py tests/test_sentry_init.py -q -p no:cacheprovider` |
| **Full suite command** | CI python job (`pytest -n auto --dist loadgroup ... --cov-fail-under=80`), plus `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |
| **Estimated runtime** | ~15 seconds (quick) |

---

## Sampling Rate

- **After every task commit:** quick run command
- **After every plan wave:** quick run command + mypy line
- **Before `/gsd-verify-work`:** CI full suite green
- **Max feedback latency:** 30 seconds

---

## Per-Task Verification Map

Filled by the planner per task (see each PLAN's `<verify>` blocks). Requirement map. The planner replaced the researcher's `-k` selectors with explicit node ids (2026-11-28): `-k held`, `-k debt` and `-k tick_bounds` each already match existing tests that are green at HEAD, so those selectors could not fail before the new tests existed. All commands run from `analytics-service/` with the primary checkout's 3.12 venv interpreter (spelled out in each PLAN).

| Plan / Task | Requirement | Test Type | Automated Command (node ids) | File Exists | Status |
|-------------|-------------|-----------|------------------------------|-------------|--------|
| 01 / 1 | ALRT-01 (duplicate recovery) | unit, several readings | `tests/test_mt5_outage_alert.py::test_a_second_healthy_reading_during_the_held_wait_sends_no_second_recovered`, `::test_a_held_recovery_cancelled_before_it_starts_leaves_no_source_in_flight` | ❌ W0 | ⬜ pending |
| 01 / 2 | ALRT-01 (debt settle) | integration, heal ticks | `tests/test_mt5_relaunch_debt_alert.py::test_a_debt_paid_outside_the_heal_check_sends_one_recovered_at_the_next_tick`, `::test_a_held_debt_settle_is_not_duplicated_by_the_same_ticks_healthy_reading`, `tests/test_mt5_outage_alert.py::test_the_level_triggered_settle_acts_only_on_a_paged_debt_that_is_no_longer_owed` | ❌ W0 | ⬜ pending |
| 01 / 3 | ALRT-01 (relapse) | integration, real open-page record | `tests/test_mt5_outage_alert.py::test_a_relapse_inside_the_hour_opens_and_closes_one_row_per_episode` | ❌ W0 | ⬜ pending |
| 02 / 1 | ALRT-02 | unit, fake clock | `tests/test_ops_alert.py::test_a_relapse_inside_the_rule_interval_is_not_credited_and_a_failed_email_retries` and four siblings (see 245-02-PLAN) | ❌ W0 | ⬜ pending |
| 02 / 2 | ALRT-02 (startup), ALRT-01 x ALRT-02 | unit | `tests/test_sentry_init.py::TestInitSentry::test_an_unset_dsn_in_production_logs_one_ERROR` and two siblings; `tests/test_mt5_outage_alert.py::test_a_recovered_notice_inside_the_rule_interval_is_held_and_a_second_healthy_reading_adds_no_duplicate` | ❌ W0 | ⬜ pending |
| 02 / 3 | ALRT-03 | unit, call count and arithmetic | `tests/test_mt5_validation_liveness.py::test_the_probe_bound_covers_every_open_page_call_a_credited_post_restart_recovery_makes` | ❌ W0 | ⬜ pending |
| 03 / 1 | ALRT-04 (WR05 feed) | integration, monitor ticks | `tests/test_mt5_validation_liveness.py::test_a_validation_probe_that_always_overruns_its_tick_bound_pages_at_the_threshold` | ❌ W0 | ⬜ pending |
| 03 / 2-3 | ALRT-04 | AST pin with mutants | `tests/test_alert_path_handlers_log_at_error.py` | ❌ W0 | ⬜ pending |
| 04 / 1-3 | success criterion 5 | PROD drill, human check | marker and response `DO` blocks via `supabase db query --linked -f` from the primary checkout; founder arrival check | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] new fake-clock tests per row above
- [ ] `analytics-service/tests/test_alert_path_handlers_log_at_error.py` with a mutant calibration case

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| A real outage page reaches the founder (dated drill reading) | success criterion 5 | real delivery is PROD-only; arrival is seen in the founder's Sentry/email | see the drill plan |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 30s
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** approved 2026-11-28
