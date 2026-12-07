---
phase: "261"
slug: "unitswitchedges-the-phase-256-unit-switch-survivors-re-point"
status: draft
nyquist_compliant: true
wave_0_complete: false
created: "2026-12-01"
---

# Phase 261 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `261-RESEARCH.md` "## Validation Architecture".

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (asyncio_mode = auto) for analytics-service; vitest for the TS line; mypy --strict |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`, `vitest.config.ts` |
| **Quick run command** | `cd analytics-service && python3 -m pytest tests/test_unit_switch_series.py tests/test_unit_switch_edges.py -q -p no:cacheprovider` |
| **Full suite command** | `cd analytics-service && python3 -m pytest tests/test_unit_switch.py tests/test_unit_switch_series.py tests/test_unit_switch_edges.py tests/test_okx_unit_switch_derive.py tests/test_okx_unit_switch_key_mode.py tests/test_okx_unit_switch_readers.py tests/test_okx_unit_switch_fetch.py tests/test_okx_unit_switch_edges.py tests/test_nav_twr.py -q -p no:cacheprovider` plus the CI mypy strict command |
| **Estimated runtime** | ~60 seconds |

---

## Sampling Rate

- **After every task commit:** the quick run command (builder tasks) or the one new derive file with `-k` (wiring tasks)
- **After every plan wave:** the full suite command plus `cd analytics-service && python3 -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`
- **Before `/gsd-verify-work`:** full suite, the vitest files, `npm run typecheck` and `npm run lint` green
- **Max feedback latency:** 60 seconds

---

## Per-Task Verification Map

Filled by the planner (2026-12-01). Every task in 261-01..07 carries an `<automated>` verify with a `<fails_when>`; the success-criterion map below names the gate file, the plan that lands it and its `-k` token.

| Criterion | Behavior | Plan | Test Type | Automated Command | File Exists | Status |
|-----------|----------|------|-----------|-------------------|-------------|--------|
| SC-1 R3-02 | same-account re-point inside / beyond the bills window keeps the switch; different account re-derives; unstamped key or no secret = key binding only; no uid in the record; the unbound warning names no id | 261-04 | derive | `cd analytics-service && python3 -m pytest tests/test_okx_unit_switch_edges.py -k repoint -q -p no:cacheprovider` | ❌ W1 (261-04 creates) | ⬜ pending |
| SC-1 R3-04 | first mark on a mixed day: estimated regime equals the oracle; non-estimated regime withholds the mark day and the next mark chains | 261-05 (builder), 261-06 (derive) | builder + apply_marks; derive | `... tests/test_unit_switch_edges.py tests/test_okx_unit_switch_edges.py -k first_mark_on_a_mixed_day` | ❌ W1/W2 | ⬜ pending |
| SC-1 R3-05 | a deposit before the first mark's read leaves pre-mark returns equal to the oracle | 261-05 (builder), 261-07 (derive) | builder; derive | `... tests/test_unit_switch_edges.py tests/test_okx_unit_switch_edges.py -k deposit_before_first_mark` | ❌ W1/W3 | ⬜ pending |
| SC-1 R3-07 | estimate equals an independent NAV oracle; a missing or unparseable holdings day means no estimate, mixed days withheld, `mixed_days_unvalued` set; estimated days never withheld | 261-05 (builder), 261-06 (derive) | builder; derive | `... tests/test_unit_switch_edges.py tests/test_okx_unit_switch_edges.py -k "estimate or unvalued"` | ❌ W1/W2 | ⬜ pending |
| SC-1 R3-07 key mode | fallback leaves key mode as 256 (benign flag, no `key_inputs_mismatch`), pinned against the real compose; estimated key states no unpriced day | 261-06 | key derive + compose | `... tests/test_okx_unit_switch_edges.py -k key_mode` | ❌ W2 | ⬜ pending |
| SC-1 SF3-01 | `mixed_from_day` persisted; survives the oldest coin bill leaving the window and an empty census (min rule); malformed reads as None | 261-07 | derive | `... tests/test_okx_unit_switch_edges.py -k mixed_from_day` | ❌ W3 | ⬜ pending |
| flag | `mixed_days_unvalued` is a guard key and promotes complete_with_warnings through the real runner | 261-02 | unit + runner | `... tests/test_mixed_days_unvalued_flag.py tests/test_nav_twr.py -k "mixed_days_unvalued or guard_keys"` | ❌ W1 (261-02 creates) | ⬜ pending |
| TS line | `estimated_days` parse, note and render; payload cache key one version up | 261-03 | vitest | `npx vitest run src/lib/factsheet/unit-segments.test.ts "src/app/factsheet/[id]/v2/FactsheetView.unit-switch.test.tsx"` | extend | ⬜ pending |
| SC-2 | founder shape unchanged (strategy, key, builder) against literals captured before the phase; RED under N1 (261-01) and N-SC2 (261-07) | 261-01 (pin), 261-07 (phase neuter) | builder + derive | `... tests/test_unit_switch_founder_pin.py -k founder_shape` | ❌ W1 (261-01 creates) | ⬜ pending |
| SC-3 | PROOF-01: each gate RED on 256 code or a neutered copy, byte-backup restore (cp, cmp), GREEN, verbatim in SUMMARY; the phase table in 261-07-SUMMARY | all | procedure | per plan | — | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/test_unit_switch_founder_pin.py` — SC-2 pins captured before the phase (261-01)
- [ ] `analytics-service/tests/test_unit_switch_edges.py` — oracle helpers and builder arms (261-05)
- [ ] `analytics-service/tests/test_okx_unit_switch_edges.py` — derive arms, harness extended additively (261-04 creates; 261-06, 261-07 append)
- [ ] `analytics-service/tests/test_mixed_days_unvalued_flag.py` — runner promotion (261-02)
- [ ] Pins that flip deliberately: `tests/test_okx_unit_switch_derive.py` (three no-mark mixed tests, 261-06), `tests/test_unit_switch_series.py` (the R3-04 builder test, 261-05), `tests/test_nav_twr.py` and `tests/test_tiny_base_realized.py` (guard-key census, 261-02)
- [ ] TS: `estimatedDays: []` in the three test literals; the payload cache key literal in its two pinning tests (261-03)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Founder account unchanged after deploy | SC-2 | PROD data | After the first nightly derive post-deploy, read the 3 switched strategies' `unit_segments` (segments, unpriced/withheld days) and headline rows (marker query first) and compare with the pre-ship reading |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references (no MISSING verify exists: every new test file is created by the first task that runs it)
- [x] No watch-mode flags
- [x] Feedback latency < 60s for the per-task `-k` commands (the per-wave census and the 261-07 phase gate run longer by design)
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
