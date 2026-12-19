---
phase: "272"
slug: "okxarchive-okx-fills-reads-reach-as-far-back-as-the-account"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-09"
---

# Phase 272 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest with pytest-asyncio (`asyncio_mode = auto`) |
| **Config file** | `analytics-service/pytest.ini` |
| **Quick run command** | `cd analytics-service && $PY -m pytest tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_job.py tests/test_okx_archive_fills_apply.py -q -p no:cacheprovider` |
| **Full suite command** | the named files in the map below plus CI's strict mypy (`$PY -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`) |
| **Estimated runtime** | ~30 seconds |

`$PY` is the shared venv at the main checkout's `analytics-service/.venv/bin/python` (mypy 2.4.0).

---

## Sampling Rate

- **After every task commit:** the quick command plus the file the task touched
- **After every plan wave:** every file in the map plus mypy
- **Before `/gsd-verify-work`:** all green and PROOF-01 neuters recorded
- **Max feedback latency:** 60 seconds

---

## Per-Task Verification Map

| Req | Behavior | Test Type | Automated Command | File Exists | Status |
|-----|----------|-----------|-------------------|-------------|--------|
| VROB-02 | exhausted `link_expired` holds the cooldown | unit | `$PY -m pytest tests/test_okx_archive_fills_chain.py -q -k cooldown` | ✅ (arm new) | ⬜ pending |
| VROB-01 | cursor, spend guard, walk step, remaining filter | unit | `$PY -m pytest tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_job.py tests/test_okx_archive_fills_apply.py -q` | ✅ (arms new) | ⬜ pending |
| VROB-01 | five quarters complete across two chained reads | integration (fakes) | `$PY -m pytest tests/test_okx_archive_fills_walk.py -q` | ❌ W0 | ⬜ pending |
| TODO-03 | clamp WARNING, floor pinned to the probed edge | unit | `$PY -m pytest tests/test_nullanchor_bound.py -q -k Okx` | ✅ (arms new) | ⬜ pending |
| TODO-03 | flag carried or cleared through prestamp, failed stamp, CSV rebuild | unit | `$PY -m pytest tests/test_binance_sync_flags.py tests/test_derive_broker_dailies_dualmode.py tests/test_csv_analytics_runner.py tests/test_binancefills_cursor.py -q` | ✅ (arms new) | ⬜ pending |
| TODO-03 | the probe is read-only and redacted | unit | `$PY -m pytest tests/test_okxbegin_probe.py -q` | ❌ W0 | ⬜ pending |
| AUDT-01 | docstring names every reader; reader census | unit | `$PY -m pytest tests/test_okx_archive_floor_readers.py -q` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `tests/test_okx_archive_fills_walk.py` — the chain-plus-job five-quarter arm (materialize a finished job row, advance both clocks)
- [ ] `tests/test_okx_archive_fills_chain.py` fake gains `gte` and `updated_at`
- [ ] `tests/test_okxbegin_probe.py` — probe tests
- [ ] `tests/test_okx_archive_floor_readers.py` — AST reader census and docstring arm

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The probe's live OKX answers | TODO-03 | a live venue read on the founder's key, run once on the Railway backfill worker | deploy fingerprint check, temporary start command, read the record lines from the service log, restore and confirm `worker-restored: yes` |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
