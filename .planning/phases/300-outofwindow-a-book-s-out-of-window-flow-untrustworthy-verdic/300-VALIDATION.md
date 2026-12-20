---
phase: "300"
slug: "outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 300 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.
> Scope: the Bybit pre-mark freeze only (300-CONTEXT.md "Scope after research"). The anchor widening and its pins (300-RESEARCH.md gates 1 and 5) are routed to Phase 301 and are NOT validated here.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (analytics-service), mypy --strict in CI |
| **Config file** | `analytics-service/pyproject.toml` |
| **Quick run command** | `cd analytics-service && pytest tests/test_bybit_first_mark_freeze.py tests/test_allocator_equity_inception.py tests/test_nav_marks_apply.py tests/test_nav_marks_l4_read.py -q` |
| **Full suite command** | `cd analytics-service && pytest -q` plus `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` |
| **Estimated runtime** | quick ~60 s; full several minutes |

---

## Sampling Rate

- **After every task commit:** Run the quick run command
- **After every plan wave:** Run the full suite command
- **Before `/gsd-verify-work`:** Full suite must be green, mypy clean
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 300-01-02 | 01 | 1 | SC-2 / PROOF-01 | T-300-04 | Pre-mark series of a Bybit key with stored marks is byte-identical whatever the live wallet reads (conversion, 0.7x, 1.3x, failed read) | unit (derive harness) | `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k pre_mark_rows` | ❌ W0 | ⬜ pending |
| 300-01-01 | 01 | 1 | SC-2 / PROOF-01 | — | Composed fixture of such a key carries no `out_of_window_flow`; opening flows stay in window (tracer) | unit (derive + compose + `replay_key_equity`) | `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k out_of_window` | ❌ W0 | ⬜ pending |
| 300-01-02 | 01 | 1 | SC-2 | — | A flow dated S and S+1 is placed exactly as `apply_marks` places it on the frozen chain | unit | `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k flow_on` | ❌ W0 | ⬜ pending |
| 300-04-01 | 04 | 2 | SC-2 | T-300-01, T-300-03, T-300-04 | Helper cut, fallbacks to the live call, count-only log line, full crawl counts in the completion line | unit | `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "helper_cuts or falls_back or log_line"` | ❌ W0 | ⬜ pending |
| 300-04-02 | 04 | 2 | SC-2 / PROOF-01 | T-300-04, T-300-13 | In id-17's refused-mark state (last stored mark older than the label day) the key composes with no `out_of_window_flow`, and the key_inputs anchor is the one today's code derives from the live read (sound: last stored mark; dust: `dust`; failed: `balance_error`), also read on the base sha | unit (derive + compose) | `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k trails_the_label_day` | ❌ W0 | ⬜ pending |
| 300-04-02 | 04 | 2 | SC-1 / SC-2 | T-300-14 | Existing pins on the shared derive block pass unedited (stop and report on a pin encoding the live anchor for a Bybit key with stored marks); mypy strict clean | regression net + type gate | the regression-net and mypy commands in 300-04-PLAN.md Task 2 | ✅ | ⬜ pending |
| 300-02-01 | 02 | 3 | SC-3 / P-12 / P-13 | T-300-06, T-300-07, T-300-08 | OKX and Binance combine args unchanged with marks present and still live-anchored; Deribit, sFOX and MT5 never reach the freeze; the apply gets the full flows | spy unit | `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k "other_venues or full_flows"` | ❌ W0 | ⬜ pending |
| 300-02-02 | 02 | 3 | SC-3 | — | Key-mode and strategy-mode Bybit rows equal | unit | `cd analytics-service && .venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py -q -p no:cacheprovider -k same_rows` | ❌ W0 | ⬜ pending |
| 300-01-02 | 01 | 1 | SC-1 | T-300-05 | The 254 / D-13 rule is untouched | unit | `cd analytics-service && .venv/bin/python -m pytest tests/test_allocator_equity_inception.py -q -p no:cacheprovider` | ✅ | ⬜ pending |
| 300-03-01 | 03 | 4 | SC-4 / PROOF-01 | T-300-11 | Every gate RED under its own neuter, byte-restored, GREEN | neuter runs | per-neuter commands in 300-03-PLAN.md Task 1 | n/a | ⬜ pending |
| 300-03-02 | 03 | 4 | SC-1 / SC-2 / SC-3 | T-300-09, T-300-10 | id-17-BYBIT-1 before arm reproduces the verdict on real values; after arm through the shipped helper has no `out_of_window_flow`; criterion 3 recorded from the MCP census, by construction and by plan 02's spies (300-CONTEXT.md "Criterion 3 evidence") | local replay (scratchpad) | `freeze_replay.py` in the session scratchpad (300-03-PLAN.md Task 2) | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/test_bybit_first_mark_freeze.py` — synthetic fixtures only (no PROD value), no wall-clock read for any window

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| id-17's `equity_curve` no longer carries `out_of_window_flow` after the next nightly derive and compose | SC-2 | Needs the merged code deployed on Railway and a PROD nightly run; PROD writes are not made by agents | Phase agent reads the row through the Supabase MCP after the next compose |
| The other five books keep their verdict and curve | SC-3 | Same | Before/after MCP reading of all six `equity_curve` rows |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
