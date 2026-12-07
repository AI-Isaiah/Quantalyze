---
phase: "249"
slug: "testlanes"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-01"
---

# Phase 249 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: 249-RESEARCH.md "## Validation Architecture".

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (root + live-DB lane config), pytest (analytics-service) |
| **Config file** | `vitest.config.ts`, `vitest.livedb.config.ts`, `analytics-service/pytest.ini` |
| **Quick run command** | `node scripts/live-db-execution-ledger.mjs --self-test`; `npx vitest run src/__tests__/live-db-execution-ledger.contract.test.ts src/__tests__/lint-gate-cache-free.test.ts`; `cd analytics-service && python3 -m pytest tests/test_compute_jobs_fencing.py -k rpc_retry_timeout -p no:cacheprovider` |
| **Full suite command** | `bash scripts/local-stack/run.sh up && npm run test:live-db:ledger`, then `bash scripts/local-stack/run.sh down`; `npm run lint`; `cd analytics-service && python3 -m pytest` |
| **Estimated runtime** | quick ~60 s; lane ~10 min |

---

## Sampling Rate

- **After every task commit:** the quick command of the touched requirement
- **After every plan wave:** contract + lint-gate vitest files, pytest unit arms, ledger `--self-test`
- **Before `/gsd-verify-work`:** lane up, ledger gate green at `0/0`, cold `npm run lint`, lane down + `--assert-teardown`
- **Max feedback latency:** 120 seconds (quick set)

---

## Per-Task Verification Map

Filled by the plans (each task carries `<automated>` + `<fails_when>`). Requirement → proof:

| Requirement | Proof | Test Type |
|-------------|-------|-----------|
| LANE-01 | `npm run test:live-db:ledger` prints the failing set equals the empty ledger (0/0); contract test green at 0 | lane gate + unit |
| LANE-02 | helper unit arms: sustained timeout FAILS, one call, non-timeout re-raises; `[rpc]` non-idempotent pin | unit |
| LANE-03 | `src/__tests__/lint-gate-cache-free.test.ts` structural + behavioural arms | unit |
| LANE-04 | verbatim `.104` and `.113` container readings recorded in the SUMMARY | manual measurement |

---

## Wave 0 Requirements

- [ ] LANE-02 helper unit arms in `analytics-service/tests/test_compute_jobs_fencing.py`
- [ ] `src/__tests__/lint-gate-cache-free.test.ts`
- [ ] contract-test non-vacuity arm (`parseLedger`) and an empty-ledger `--self-test` case

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| supautils function-denial crash on PROD's image version | LANE-04 | needs a throwaway local container of a specific image; never against PROD | RESEARCH.md Pattern 6 recipe |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
