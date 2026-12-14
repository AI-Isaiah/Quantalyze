---
phase: "273"
slug: "syncfaults-a-lost-seed-hold-mark-or-a-moved-mt5-terminal-never-makes-the-next-run-skip-data"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-10"
---

# Phase 273 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `273-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (analytics-service, run only from `analytics-service/`); SQL gates via psql on the local-stack lane plus the mutation runner |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` |
| **Quick run command** | `cd analytics-service && python3 -m pytest tests/test_seedhold_bound.py -q -p no:cacheprovider` (TODO-02); `cd analytics-service && python3 -m pytest tests/test_mt5_concurrency.py tests/test_mt5_xlease.py tests/test_mt5_handover.py tests/test_mt5_read.py tests/test_mt5_two_process.py -q -p no:cacheprovider` (VROB-04) |
| **Full suite command** | `cd analytics-service && python3 -m pytest -q -p no:cacheprovider` plus `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` at mypy 2.4.0 |
| **Estimated runtime** | ~20 s (TODO-02 quick), ~140 s (VROB-04 quick) |

---

## Sampling Rate

- **After every task commit:** the matching quick run plus strict mypy 2.4.0
- **After every plan wave:** both quick runs, `node scripts/lint-sql-gates.mjs --self-test`
- **Before `/gsd-verify-work`:** full analytics suite, mypy 2.4.0 and the SQL lane green
- **Max feedback latency:** 150 seconds

---

## Per-Task Verification Map

Refined by the planner from each PLAN's `<automated>` verify blocks.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 273-01-* | 01 | 1 | TODO-02 | RPC ACL, claim-token fence | service_role-only fenced clear | SQL gate | `psql ... -f supabase/tests/test_clear_compute_job_seed_hold.sql` | ❌ W0 | ⬜ pending |
| 273-02-* | 02 | 2 | TODO-02 | skipped span | no seed past an unread span | unit | `python3 -m pytest tests/test_seedhold_bound.py -q` | ✅ | ⬜ pending |
| 273-03-* | 03 | 1 | VROB-04 | stale registry | history wait taken after a foreign hold | subprocess | `python3 -m pytest tests/test_mt5_two_process.py -q` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `analytics-service/tests/test_seedhold_bound.py` — clear RPC fake, `failed_final`-with-mark arm, triple-fault arm, clear arms
- [ ] `analytics-service/tests/test_mt5_two_process.py` with its child script; `peek` on the lease fakes
- [ ] `supabase/tests/test_clear_compute_job_seed_hold.sql` and its census edits

---

## Manual-Only Verifications

All phase behaviors have automated verification.

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 150s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
