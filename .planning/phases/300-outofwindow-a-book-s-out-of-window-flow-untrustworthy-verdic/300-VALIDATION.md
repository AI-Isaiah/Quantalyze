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
| 300-01-xx | 01 | 1 | SC-2 / PROOF-01 | — | Pre-mark series of a Bybit key with stored marks is byte-identical whatever the live wallet's composition or a non-stable coin's price | unit (derive harness) | `cd analytics-service && pytest tests/test_bybit_first_mark_freeze.py -q` | ❌ W0 | ⬜ pending |
| 300-01-xx | 01 | 1 | SC-2 / PROOF-01 | — | Composed fixture of such a key carries no `out_of_window_flow`; opening flows stay in window | unit (combine + `replay_key_equity`) | `cd analytics-service && pytest tests/test_bybit_first_mark_freeze.py -k out_of_window -q` | ❌ W0 | ⬜ pending |
| 300-01-xx | 01 | 1 | SC-2 | — | A flow dated S and S+1 is placed exactly as `apply_marks` places it on the frozen chain | unit | `cd analytics-service && pytest tests/test_bybit_first_mark_freeze.py -k flow_on -q` | ❌ W0 | ⬜ pending |
| 300-01-xx | 01 | 1 | SC-3 / P-12 | — | OKX, Binance, sFOX, Deribit and MT5 calls to the combine and to `apply_marks` are argument-identical with marks present; key-mode and strategy-mode Bybit rows equal | spy unit | `cd analytics-service && pytest tests/test_bybit_first_mark_freeze.py -k other_venues -q` | ❌ W0 | ⬜ pending |
| 300-01-xx | 01 | 1 | SC-1 | — | The 254 / D-13 rule is untouched | unit | `cd analytics-service && pytest tests/test_allocator_equity_inception.py -q` | ✅ | ⬜ pending |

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
