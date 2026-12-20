---
phase: "301"
slug: "utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-20"
---

# Phase 301 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. This covers plan 01 (the probe) only. The fix plans add their rows when they are planned after the probe output.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (`asyncio_mode = auto`), `analytics-service/pytest.ini` |
| **Config file** | `analytics-service/pytest.ini` |
| **Quick run command** | `cd analytics-service && <main-venv-python> -m pytest tests/test_utamark_probe.py -q -p no:cacheprovider` |
| **Full suite command** | `cd analytics-service && <main-venv-python> -m pytest tests/test_utamark_probe.py tests/test_bybit_upnl_probe.py tests/test_bybitreads_probe.py tests/test_derivegaps_probe.py tests/test_ccxt_implicit_contract.py -q -p no:cacheprovider --deselect tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin` (that one test is red locally only: venv ccxt 4.5.85 against the 4.5.89 pin) |
| **Type check** | `cd analytics-service && <main-venv-python> -m mypy --strict --follow-imports=silent --config-file=pyproject.toml scripts/utamark_probe.py` (CI's mypy surface does not include `scripts/`; run locally for parity) |
| **Estimated runtime** | ~30 seconds |

`<main-venv-python>` is the main checkout's analytics-service `.venv/bin/python`, run with the cwd at the worktree's `analytics-service/`.

---

## Sampling Rate

- **After every task commit:** Run the quick run command
- **After every plan wave:** Run the full suite command plus the type check
- **Before `/gsd-verify-work`:** Full suite must be green
- **Max feedback latency:** 60 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 301-01-G1 | 01 | 1 | PROOF-01 | redaction | a planted amount (float, rounded float, int, hostile message) never reaches stdout or stderr | unit | quick run, `-k planted_amount` | ❌ W0 | ⬜ pending |
| 301-01-G2 | 01 | 1 | PROOF-01 | read-only | no write method resolves on the view; the source names none | unit | quick run, `-k "write"` | ❌ W0 | ⬜ pending |
| 301-01-G3 | 01 | 1 | PROOF-01 | — | each synthetic response yields its own verdict token | unit | quick run, `-k verdict` | ❌ W0 | ⬜ pending |
| 301-01-G4 | 01 | 1 | PROOF-01 | — | our wallet prices the non-stable coin; an unpriced coin never yields a comparison | unit | quick run, `-k "prices or unpriced"` | ❌ W0 | ⬜ pending |
| 301-01-G5 | 01 | 1 | PROOF-01 | — | each venue read goes out once; the gate replay reads the same snapshot | unit | quick run, `-k "once or replay"` | ❌ W0 | ⬜ pending |
| 301-01-G6 | 01 | 1 | PROOF-01 | wrong code on worker | the fingerprint is one line and moves with the vocabulary | unit | quick run, `-k fingerprint` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/scripts/utamark_probe.py`
- [ ] `analytics-service/tests/test_utamark_probe.py`

No framework install; no shared fixture changes.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The probe's one run on the Railway backfill worker | SC-1 | Keys decrypt only on the worker; the run is a founder-approved production step the main session performs | The plan's run step list: merge, fingerprint, temporary start-command wrapper, read records from the log, restore, paste into `301-PROBE-RESULT.md` |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 60s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
