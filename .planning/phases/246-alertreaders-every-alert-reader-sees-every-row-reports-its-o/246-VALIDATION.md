---
phase: "246"
slug: "alertreaders-every-alert-reader-sees-every-row-reports-its-o"
status: draft
nyquist_compliant: false
wave_0_complete: true
created: "2026-12-01"
---

# Phase 246 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. The requirement-to-test map is in `246-RESEARCH.md` § Validation Architecture; this file is its execution contract.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | pytest (from `analytics-service/` only), vitest, the prod-prober self-test, the pg-lane mutation runner |
| **Config file** | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`, `vitest.config.ts` |
| **Quick run command** | per plan: `cd analytics-service && pytest <files> -x`; `node scripts/prod-prober/run.mjs --self-test`; `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ops_staleness_check.sql` |
| **Full suite command** | `cd analytics-service && pytest -n auto --dist loadgroup` + CI mypy strict command + `node scripts/prod-prober/run.mjs --self-test` + `node scripts/mutation-runner/run.mjs` + `npm run lint` + the vitest pins named in RESEARCH |
| **Estimated runtime** | ~900 seconds full, under 120 seconds per quick run |

---

## Sampling Rate

- **After every task commit:** Run the plan's quick command
- **After every plan wave:** Run the full suite command
- **Before `/gsd-verify-work`:** Full suite must be green
- **Max feedback latency:** 120 seconds per quick run

---

## Per-Task Verification Map

Filled by the planner per task (each task carries `<automated>` plus `<fails_when>`). Requirement coverage: ALRT-05 (SQL gate + prober), ALRT-06 (pytest + AST pin), ALRT-07 (SQL gate + route pytest), ALRT-08 (prober self-test), strategy freshness (prober self-test).

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [x] PROD pg_net facts (A1, A3) measured 2026-12-01: owner postgres can SELECT `net._http_response`, pg_net 0.20.0, ttl 6 hours (RESEARCH § Wave 0 PROD reading). A2 unmeasurable from retention; safe failure direction.
- Existing infrastructure covers all phase requirements (lane fixture 34 gains an additive `net._http_response` model inside the SQL plan).

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Post-apply PROD reading of the new body and the first observer row carrying the delivery keys | ALRT-05, ALRT-07 | Needs the merged migration applied to PROD by CI | Supabase MCP, marker query first, read-only: body hash vs snapshot, newest `ops_staleness_check` observer row metadata keys |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
