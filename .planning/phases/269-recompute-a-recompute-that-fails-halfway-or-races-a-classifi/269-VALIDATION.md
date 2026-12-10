---
phase: "269"
slug: "recompute-a-recompute-that-fails-halfway-or-races-a-classifi"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-09"
---

# Phase 269 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (analytics-service), vitest (root), SQL gate files (pg-lane `sql-mutation`, local-stack `sql-tests`) |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`, `vitest.config.ts` |
| **Quick run command** | `cd analytics-service && pytest tests/<file>.py -x` / `npx vitest run <file>` |
| **Full suite command** | CI jobs `python`, `frontend`, `sql-tests`, `sql-mutation`, `sql-gate-lint`; mypy strict 2.4.0 per `.github/workflows/ci.yml` |
| **Estimated runtime** | ~269 seconds |

---

## Sampling Rate

- **After every task commit:** Run the touched test file
- **After every plan wave:** Run the ledger/csv pytest files, the JOB-01 census and the csv-finalize vitest set
- **Before `/gsd-verify-work`:** Full suite must be green
- **Max feedback latency:** 269 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 269-01-T1 | 01 | 1 | DEBT-10 | T-269-01..04 | capture then overwrite then restore returns every snapshotted column and series row | SQL gate (pg-lane) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_refresh_snapshot_capture_restore.sql` | ❌ W0 | ⬜ pending |
| 269-01-T2 | 01 | 1 | DEBT-10 | T-269-05..08 | once per chain; chain-owned restore; service_role-only EXECUTE; deny-all table | SQL gate (pg-lane) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_refresh_snapshot_capture_restore.sql` | ❌ W0 | ⬜ pending |
| 269-01-T3 | 01 | 1 | DEBT-10 | T-269-01..08 | rollback, function snapshots, ratchet rows, manual neuter | schema check | `npm run schema:functions:check` | ✅ | ⬜ pending |
| 269-02-T1 | 02 | 1 | DEBT-12 | T-269-09 | a case-3 fill lands and its enqueue is awaited after the UPDATE | vitest | `npx vitest run src/__tests__/csv-finalize-cross-submission-merge.test.ts` | ✅ | ⬜ pending |
| 269-02-T2 | 02 | 1 | DEBT-12 | T-269-10..14 | a failed fill enqueue is a 503 with no placeholder; kept refusals stay | vitest | `npx vitest run src/__tests__/csv-finalize-cross-submission-merge.test.ts` | ✅ | ⬜ pending |
| 269-03-T1 | 03 | 1 | DEBT-10 | T-269-15..17 | hop 1 captures before its first snapshotted write and forwards the chain id | pytest | `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_capture.py -x -q` | ❌ W0 | ⬜ pending |
| 269-03-T2 | 03 | 1 | DEBT-10 | T-269-15..18 | an unconfirmed capture fails TRANSIENT before any write; retry keeps the chain | pytest | `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_capture.py -q` | ❌ W0 | ⬜ pending |
| 269-04-T1 | 04 | 2 | DEBT-10 | T-269-19..21 | a permanent protected hop-2 failure restores after the failed mark landed | pytest | `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_restore.py -x -q` | ❌ W0 | ⬜ pending |
| 269-04-T2 | 04 | 2 | DEBT-10 | T-269-19..25 | no restore on non-final, unprotected, retracted, teardown or unlanded mark; never masks | pytest | `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_restore.py tests/test_main_worker.py -q` | ❌ W0 | ⬜ pending |
| 269-04-T3 | 04 | 2 | DEBT-10 | T-269-19..25 | mypy strict, full suite, PROOF-01 neuters | pytest + mypy | `cd analytics-service && .venv/bin/python -m pytest -n auto -q` | ✅ | ⬜ pending |
| 269-05-T1 | 05 | 3 | DEBT-12 | T-269-26 | a mid-compute fill ends on the new class through the real handler and check | pytest (model) | `cd analytics-service && .venv/bin/python -m pytest tests/test_asset_class_fill_interleaving.py -x -q` | ❌ W0 | ⬜ pending |
| 269-05-T2 | 05 | 3 | DEBT-12 | T-269-26..31 | every interleaving converges; the real runner persists the compared basis; hook only on a landed done-mark | pytest | `cd analytics-service && .venv/bin/python -m pytest tests/test_asset_class_fill_interleaving.py tests/test_csv_analytics_runner.py tests/test_main_worker.py -q` | ❌ W0 | ⬜ pending |
| 269-05-T3 | 05 | 3 | DEBT-12 | T-269-26..31 | mypy strict, full suite, PROOF-01 neuters | pytest + mypy | `cd analytics-service && .venv/bin/python -m pytest -n auto -q` | ✅ | ⬜ pending |
| 269-06-T1 | 06 | 4 | DEBT-10 | T-269-32 | end-to-end restore on real SQL over real PostgREST (local-stack lane) | pytest (live lane) | `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_restore_live.py -q -rs` | ❌ W0 | ⬜ pending |
| 269-06-T2 | 06 | 4 | DEBT-10 | T-269-33..34 | SQL-to-worker contract pin; censuses at measured values | pytest + vitest | `cd analytics-service && .venv/bin/python -m pytest tests/test_refresh_snapshot_contract.py -q` | ❌ W0 | ⬜ pending |
| 269-06-T3 | 06 | 4 | DEBT-10, DEBT-12 | T-269-35..36 | TODOS closure, runbook note, phase gate | full suite + lint | `npm run lint` | ✅ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `supabase/tests/test_refresh_snapshot_capture_restore.sql` — DEBT-10 SQL arms with RED-UNDER twins and RED-UNDER-SETUP
- [ ] a pytest interleaving harness for DEBT-12
- [ ] no framework install needed

*If none: "Existing infrastructure covers all phase requirements."*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| none | — | — | — |

*If none: "All phase behaviors have automated verification."*

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 269s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** {pending / approved YYYY-MM-DD}
