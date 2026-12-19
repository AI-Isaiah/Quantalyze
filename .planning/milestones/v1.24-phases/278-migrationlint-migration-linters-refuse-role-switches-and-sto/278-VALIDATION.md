---
phase: "278"
slug: "migrationlint-migration-linters-refuse-role-switches-and-sto"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-07"
---

# Phase 278 — Validation Strategy

> Per-phase validation contract. The commands are taken from `278-RESEARCH.md` § Validation Architecture.

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest, plus each linter's own `--self-test` |
| **Config file** | `vitest.config.ts` |
| **Quick run command** | `node scripts/lint-migration-role-switch.mjs --self-test && node scripts/lint-migration-role-switch.mjs && node scripts/lint-migration-data-dependence.mjs --self-test && node scripts/lint-migration-data-dependence.mjs` |
| **Full suite command** | `npx vitest run src/__tests__/lint-migration-role-switch.test.ts src/__tests__/lint-migration-data-dependence.test.ts src/__tests__/test-restore-workflow-wiring.test.ts src/__tests__/workflow-size-gate.test.ts src/__tests__/lint-sql-gates.test.ts src/__tests__/refdata-allowlist.test.ts src/__tests__/contracts/ci-docs-path-filter.contract.test.ts` |
| **Estimated runtime** | ~120 seconds |

## Sampling Rate

- **After every task commit:** the quick run command plus the vitest file the task edited
- **After every plan wave:** the full suite command
- **Before `/gsd-verify-work`:** full suite, `npm run lint` and `npm run typecheck` green
- **Max feedback latency:** 120 seconds

## Per-Task Verification Map

Filled in per task by the plans. Every requirement maps as in `278-RESEARCH.md` "Phase Requirements -> Test Map". DEBT-11: self-test, corpus scan, temp-corpus red specimen, contract test, assert-step describe. LEFT-01: the data-dependence vitest file run with `TODOS.md` absent, `ENTRY_CEILING` in runner and vitest, the entry-shape arm.

## Wave 0 Requirements

- [ ] `scripts/lint-migration-role-switch.mjs` and its fixtures — DEBT-11
- [ ] `src/__tests__/lint-migration-role-switch.test.ts` — DEBT-11
- [ ] the new assert-step `describe` in `src/__tests__/test-restore-workflow-wiring.test.ts` — DEBT-11
- [ ] `ENTRY_CEILING` and the test edits — LEFT-01

## Manual-Only Verifications

All phase behaviors have automated verification. The PROOF-01 neuter runs are manual procedures whose output is recorded verbatim in each plan SUMMARY.

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] No watch-mode flags
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
