---
phase: "280"
slug: "prober-the-prod-prober-runs-as-often-as-it-says-flags-partial-match-runs-and-copies-no-remote-text-into-public-issues"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-07"
---

# Phase 280 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest; prober self-test (`node scripts/prod-prober/run.mjs --self-test`); SQL mutation runner (`node scripts/mutation-runner/run.mjs`) |
| **Config file** | `vitest.config.ts`; `scripts/mutation-runner/GRAMMAR.md` |
| **Quick run command** | `node scripts/prod-prober/run.mjs --self-test` |
| **Full suite command** | `npx vitest run src/__tests__/prod-prober-wiring.test.ts src/__tests__/prod-prober-incident.test.ts src/__tests__/mutation-annotation-parser.test.ts src/__tests__/mutation-runner-floors.test.ts src/__tests__/lint-sql-gates.test.ts src/__tests__/gate-family-meta.test.ts src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts` + `node scripts/mutation-runner/run.mjs --file supabase/tests/test_prod_prober_dispatch.sql` + `node scripts/lint-sql-gates.mjs` |
| **Estimated runtime** | ~120 seconds |

---

## Sampling Rate

- **After every task commit:** Run `node scripts/prod-prober/run.mjs --self-test` (SQL plan: the mutation runner on the new gate file)
- **After every plan wave:** Run the full suite command plus `node scripts/mutation-runner/run.mjs --parse-only`, `node scripts/baseline-content-drift-check.mjs`, `npm run schema:functions:check`
- **Before `/gsd-verify-work`:** Full suite must be green; CI `sql-mutation` green
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 280-01-* | 01 | 1 | OPSA-02 | T-280-* | no remote body / error_msg / status text reaches a defect line | self-test scenario | `node scripts/prod-prober/run.mjs --self-test` | ❌ W0 | ⬜ pending |
| 280-02-* | 02 | 2 | OPSA-05 | — | ok/partial with failed > 0 raises a named defect; unreadable failed is unreadable | self-test + fixtures | `node scripts/prod-prober/run.mjs --self-test` | ❌ W0 | ⬜ pending |
| 280-03-* | 03 | 1 | OPSA-01 | T-280-* | dispatch posts only to the exact GitHub URL; refuses absent/blank/duplicate token; owner-only EXECUTE | SQL gate (lane) | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_prod_prober_dispatch.sql` | ❌ W0 | ⬜ pending |
| 280-04-* | 04 | 2 | OPSA-01 | — | censuses, snapshot and ratchet rows move with the new gate and function | vitest + scripts | full suite command + `npm run schema:functions:check` | ✅ | ⬜ pending |
| 280-05-* | 05 | 3 | OPSA-01 | T-280-* | pg_cron dispatch keeps the exit-0 posture; trigger read via env only | vitest pins | `npx vitest run src/__tests__/prod-prober-wiring.test.ts src/__tests__/prod-prober-incident.test.ts src/__tests__/prod-prober-dispatch-wiring.test.ts` | ❌ W0 | ⬜ pending |
| 280-06-* | 06 | 4 | OPSA-01 | — | founder token + Vault secret; cron row + manifest re-capture; first tick 2xx | live op (manual) | runbook | n/a | ⬜ pending |
| 280-07-* | 07 | 5 | OPSA-01 | — | delivered cadence ≥ 90 % hourly, no gap > 2 h over ≥ 48 h | live measurement | `gh run list` + PROD read-only `cron_runs` | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `supabase/tests/test_prod_prober_dispatch.sql` — LANE-ONLY twinned gate for the dispatch function
- [ ] new prober self-test scenarios + two red fixtures; `fixtures/cron-obs/ok.json` corrected to failed:0
- [ ] key-order pin for `failed` in `analytics-service/routers/match.py` cron_recompute dicts

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Founder creates the token and Vault secret; live `cron.schedule` + manifest re-capture | OPSA-01 | founder-gated live PROD op; token never handled by an agent | `docs/runbooks/` dispatch go-live runbook |
| Post-go-live delivered cadence | OPSA-01 | needs ≥ 48 h of live runs | compare contacts vs hourly ticks; SC-1 threshold in CONTEXT |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
