---
phase: "279"
slug: "redump-main-stays-green-between-a-migration-s-merge-and-its-baseline-re-dump"
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-12-09"
---

# Phase 279 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: 279-RESEARCH.md `## Validation Architecture`.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | plain Node `--self-test` modes with declared assertion counts, plus vitest wiring tests |
| **Config file** | `vitest.config.ts` (self-tests need none) |
| **Quick run command** | `node scripts/baseline-content-drift-check.mjs --self-test && node scripts/baseline-content-drift-check.mjs && node scripts/baseline-redump.mjs --self-test && node scripts/check-baseline-currency.mjs --self-test` |
| **Full suite command** | the quick run, plus `npx vitest run src/__tests__/baseline-content-drift-allowlist.test.ts src/__tests__/baseline-redump-wiring.test.ts src/__tests__/lint-migration-role-switch.test.ts src/__tests__/contracts/ci-docs-path-filter.contract.test.ts src/__tests__/local-stack-lane-wiring.test.ts src/__tests__/baseline-wiring-claim.test.ts` and `node scripts/check-baseline-staleness.mjs` |
| **Estimated runtime** | ~15 seconds quick, ~90 seconds full |

---

## Sampling Rate

- **After every task commit:** the matching script's `--self-test`
- **After every plan wave:** the full suite command
- **Before `/gsd-verify-work`:** full suite green
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

The planner fills this in per task. Requirement-level map:

| Requirement | Behavior | Test Type | Automated Command | File Exists | Status |
|-------------|----------|-----------|-------------------|-------------|--------|
| LEFT-03 | An uncarried DRIFT or SNAPSHOT_MISSING reads awaiting-redump and exits 0. A carried DRIFT, an allowlisted function, a SNAPSHOT_ONLY or a headerless function stays red. An absent or mismatched marker is MEASURE_FAIL. | self-test | `node scripts/baseline-content-drift-check.mjs --self-test` | ❌ W0 arms | ⬜ pending |
| LEFT-03 | The real corpus prints `findings 0` and `awaiting-redump 0` | corpus | `node scripts/baseline-content-drift-check.mjs` | ✅ | ⬜ pending |
| LEFT-03 | The shared marker reader changes no behaviour | self-test | `node scripts/check-baseline-currency.mjs --self-test` | ✅ | ⬜ pending |
| LEFT-03 | `judgeDriftLine` requires the awaiting line, passes `findings 0` and refuses `findings N>0` | self-test | `node scripts/baseline-redump.mjs --self-test` | ❌ W0 arms | ⬜ pending |
| OPSA-03 | An unchanged `baseline.sql` with a moved marker ends green with the marker-only verdict and never stages `baseline.sql` | self-test | `node scripts/baseline-redump.mjs --self-test` | ❌ W0 arm | ⬜ pending |
| OPSA-04 | A real push followed by status 1 is reported as pushed | self-test | `node scripts/baseline-redump.mjs --self-test` | ❌ W0 arm | ⬜ pending |
| all | Wiring pins hold (push literal, `PUSH_ARGV` spread, `FINDING_KINDS`) | vitest | the vitest files in the full suite above | ✅ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

Per-task map (filled at plan time, 2026-12-09; counts are the declared self-test totals each task ends on):

| Plan-Task | Wave | Requirement | Automated command (grep target) | Declared count after | Status |
|-----------|------|-------------|----------------------------------|----------------------|--------|
| 01-1 (tracer) | 1 | LEFT-03 | drift `--self-test` (`self-test OK: 46 assertions`); drift corpus (`awaiting-redump 0`); currency `--self-test` (`PASSED: 49/49`) | drift 46, currency 49 | ⬜ pending |
| 01-2 | 1 | LEFT-03 | drift `--self-test` (`self-test OK: 61 assertions`); drift corpus (`findings 0`) | drift 61 | ⬜ pending |
| 01-3 | 1 | LEFT-03 | vitest: allowlist, role-switch, ci-docs contract, lane wiring, workflow size; drift `--self-test` | drift 61 | ⬜ pending |
| 02-1 (tracer) | 1 | OPSA-04 | redump `--self-test` (`self-test OK: 202 assertion`) | redump 202 | ⬜ pending |
| 02-2 | 1 | OPSA-03 | redump `--self-test` (`self-test OK: 204 assertion`) | redump 204 | ⬜ pending |
| 02-3 | 1 | OPSA-03 | redump `--self-test` (`self-test OK: 211 assertion`); vitest: redump wiring, baseline-wiring-claim | redump 211 | ⬜ pending |
| 03-1 (tracer) | 2 | LEFT-03 | the real drift gate's stdout judged by the real `judgeDriftLine` (pass, awaiting 0); redump `--self-test` (`214`) | redump 214 | ⬜ pending |
| 03-2 | 2 | LEFT-03 | redump `--self-test` (`216`); vitest: redump wiring | redump 216 | ⬜ pending |

---

## Wave 0 Requirements

- [ ] New self-test arms are written first and shown RED on pre-fix code (PROOF-01).
- [ ] vitest needs `node_modules`: symlink the main checkout's shared `node_modules` into the worktree. Never run a fresh `npm ci`.

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| The next function-changing migration merged to `main` keeps `sql-gate-lint` green | LEFT-03 | needs a future merge | In that merge's push run, the content-drift step prints `awaiting-redump 1` and exits 0 |
| The next DML-only merge leaves `Supabase Migrate` green | OPSA-03 | needs a future merge | That run's `redump-push` log carries the marker-only verdict |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
