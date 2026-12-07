---
phase: "224"
slug: "deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
# audit-milestone §5.5 distinguishes NOT-VALIDATED (draft) from PARTIAL (validated + nyquist_compliant: false) (#2117)
status: draft
nyquist_compliant: false
wave_0_complete: false
created: "2026-11-28"
---

# Phase 224 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Filled from the ten plans' verify map (2026-11-28).

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (TS), pytest + mypy strict (analytics-service, run only from `analytics-service/`), SQL gates on the throwaway pg-lane (`scripts/pg-lane/run.sh`, mutation runner) and CI's private `sql-tests` lane |
| **Config file** | `vitest.config.ts`, `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`, `scripts/mutation-floors.mjs` |
| **Quick run command** | `npx vitest run <files>`; `cd analytics-service && .venv/bin/python -m pytest <files> -q -p no:cacheprovider`; `node scripts/mutation-runner/run.mjs --file <gate.sql>` |
| **Full suite command** | `npx vitest run`; `cd analytics-service && .venv/bin/python -m pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80 -q -p no:cacheprovider`; `node scripts/mutation-runner/run.mjs` (FULL) |
| **Estimated runtime** | quick: under 60 s per command; full mutation run: tens of minutes (read the figure off the run) |

---

## Sampling Rate

- **After every task commit:** the narrowest command in that task's `<verify>`.
- **After every plan wave:** the touched-area vitest and pytest slices plus mypy strict.
- **Before `/gsd-verify-work`:** plan 07 Task 3 (PR-1) and plan 10 Task 2 (PR-2) whole-tree gates green; plan 10 Task 3 live catalogue reads recorded.
- **Max feedback latency:** 60 s for task-level commands; the FULL mutation run is a wave-level and phase-level check only.

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 224-01-01 | 01 | 1 | DEAD-04 | T-224-01, T-224-03 | worker never reads cap/marker code | pytest | `cd analytics-service && .venv/bin/python -m pytest tests/test_legacy_allocator_jobs_retired.py tests/test_readmit_ceiling_alert.py tests/test_job_worker.py -q -p no:cacheprovider` | ✅ (pin rewritten) | ⬜ pending |
| 224-01-02 | 01 | 1 | DEAD-04 | T-224-01, T-224-02 | queued retired-kind row still finishes DONE | pytest | `cd analytics-service && .venv/bin/python -m pytest tests/test_main_worker.py tests/test_okx_archive_fills_chain.py tests/test_live_db_reach_roster.py tests/test_equity_reconstruction.py -q -p no:cacheprovider` | ✅ | ⬜ pending |
| 224-01-03 | 01 | 1 | DEAD-04 | T-224-01 | no production string names a PR-2 object | pytest + mypy | `cd analytics-service && .venv/bin/python -m pytest tests/test_legacy_table_not_named.py -q -p no:cacheprovider` + mypy strict | ✅ | ⬜ pending |
| 224-02-01 | 02 | 1 | DEAD-04 | T-224-05 | TS price-gap oracle intact | vitest | `npx vitest run src/lib/holding-price-gap.parity.test.ts` | ✅ | ⬜ pending |
| 224-02-02 | 02 | 1 | DEAD-04 | T-224-04 | probe scripts still import | pytest + mypy | `cd analytics-service && .venv/bin/python -m pytest tests/test_closed_sets.py tests/test_dateday.py tests/test_price_rule.py tests/test_okx_opening_balance.py tests/test_okx_close_precision.py -q -p no:cacheprovider` | ✅ | ⬜ pending |
| 224-03-01 | 03 | 1 | DEAD-04 | T-224-06 | owner key list cannot select a dropped column | vitest | `npx vitest run src/lib/sec-005-api-keys-projection.test.ts src/__tests__/api-key-runtime-guard.test.ts` | ✅ (pin replaced) | ⬜ pending |
| 224-03-02 | 03 | 1 | DEAD-04 | T-224-06 | dashboard query unchanged on fixtures | vitest + tsc | `npx vitest run src/lib/queries.test.ts src/lib/queries.my-allocation.test.ts` | ✅ | ⬜ pending |
| 224-04-01 | 04 | 1 | DEAD-03 | T-224-09 | conservation invariant still bites | vitest | `npx vitest run "src/app/(dashboard)/allocations/lib/live-holdings-summary.test.ts"` | ✅ | ⬜ pending |
| 224-04-02 | 04 | 1 | DEAD-03 | — | N/A | vitest + tsc | `npx vitest run "src/app/(dashboard)/allocations"` | ✅ | ⬜ pending |
| 224-05-01 | 05 | 1 | DEAD-05 | T-224-10, T-224-11 | no declared function without a schema file | vitest | `npx vitest run src/__tests__/database-types-functions-have-schema-files.test.ts` | ❌ W0 (created by this task) | ⬜ pending |
| 224-05-02 | 05 | 1 | DEAD-05 | — | N/A | vitest + grep | same as 224-05-01; `grep -c '164.5-STALE-GENERATED-TYPES' TODOS.md` = 0 | ✅ | ⬜ pending |
| 224-06-01 | 06 | 1 | DEAD-02 | T-224-12 | moved arms still bite | mutation runner | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_set_compute_job_progress.sql` | ✅ | ⬜ pending |
| 224-06-02 | 06 | 1 | DEAD-02 | T-224-12, T-224-13 | no fixture writes the retired kind | mutation runner + lint | runner `--file` on three annotated gates; `node scripts/lint-sql-gates.mjs` | ✅ | ⬜ pending |
| 224-06-03 | 06 | 1 | DEAD-02 | T-224-13 | live tests claim only their own rows | vitest + pytest | `npx vitest run src/app/api/admin/compute-jobs/route.test.ts ...`; pytest on the two live files | ✅ | ⬜ pending |
| 224-07-01 | 07 | 2 | DEAD-03 | T-224-14, T-224-15 | no provenance claim without a derived curve | vitest | `npx vitest run src/lib/queries.test.ts "src/app/(dashboard)/allocations/widgets"` | ✅ | ⬜ pending |
| 224-07-02 | 07 | 2 | DEAD-03 | — | N/A | vitest | `npx vitest run src/lib "src/app/(dashboard)/allocations"` | ✅ | ⬜ pending |
| 224-07-03 | 07 | 2 | all PR-1 | T-224-01, T-224-06 | PR-1 green as a whole | full suites | `npx vitest run`; full pytest with coverage; mypy; tsc; lint | ✅ | ⬜ pending |
| 224-08-01 | 08 | 3 | DEAD-01, DEAD-05 | T-224-16, T-224-17, T-224-21 | dead SECDEF function gone, census first | pg-lane + runner + vitest | `node scripts/mutation-runner/run.mjs --file supabase/tests/test_deadleftovers_drop.sql`; `npm run schema:functions:check` | ❌ W0 (gate created by this task) | ⬜ pending |
| 224-08-02 | 08 | 3 | DEAD-02 | T-224-19, T-224-20 | retired kind refused, every other arm kept, registry row kept | runner + vitest + audit | runner `--file`; `npx vitest run src/__tests__/status-bridge-side-kinds-drift.test.ts src/lib/display-labels.test.ts`; `node scripts/extract-reference-inserts.mjs --audit` | ❌ W0 → ✅ | ⬜ pending |
| 224-08-03 | 08 | 3 | DEAD-04 | T-224-16, T-224-18 | columns, grants and tables gone; rollback proven | runner + lint + vitest | runner `--file` (9 arms biting); `node scripts/lint-migration-data-dependence.mjs`; `npx tsx scripts/check-gdpr-export-coverage.ts` | ❌ W0 → ✅ | ⬜ pending |
| 224-09-01 | 09 | 4 | DEAD-02 | T-224-23 | retired-kind gate cannot be masked by a substring | pg-lane + lint | lane run RED without / GREEN with the migration; `node scripts/lint-sql-gates.mjs` | ✅ | ⬜ pending |
| 224-09-02 | 09 | 4 | DEAD-02, DEAD-04 | T-224-24 | ci.yml does not grow | vitest + size gate | `npx vitest run src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts src/__tests__/drift-check-scripts.test.ts`; `node scripts/check-workflow-size.mjs` | ✅ | ⬜ pending |
| 224-09-03 | 09 | 4 | DEAD-02, DEAD-04 | T-224-22 | floors read off one full run, no waiver | runner FULL + vitest | `node scripts/mutation-runner/run.mjs`; `npx vitest run src/__tests__/mutation-annotation-parser.test.ts src/__tests__/mutation-runner-floors.test.ts src/__tests__/gate-family-meta.test.ts` | ✅ | ⬜ pending |
| 224-10-01 | 10 | 5 | all | T-224-28 | no dangling pointer to a closed id | grep census | `git grep -nE '<five closed ids>' -- . ':!.planning' ':!CHANGELOG.md'` exits 1 | ✅ | ⬜ pending |
| 224-10-02 | 10 | 5 | all PR-2 | T-224-16, T-224-20 | PR-2 green as a whole | full suites | full vitest, pytest, runner FULL, audit, snapshot and drift checks, plan-anchor verifier | ✅ | ⬜ pending |
| 224-10-03 | 10 | 5 | DEAD-01, DEAD-02 | T-224-25, T-224-26, T-224-27 | migration applied TEST then PROD only via merge, after PR-1 is live | checkpoint (orchestrator) | `gh run list --workflow supabase-migrate.yml` shows the merge SHA green; MCP catalogue reads on TEST and PROD | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] Worktree dependencies: every first task links `node_modules` and `analytics-service/.venv` from the main checkout (git-ignored, never staged).
- [ ] `src/__tests__/database-types-functions-have-schema-files.test.ts` — DEAD-05 (plan 05 Task 1 creates it, RED first).
- [ ] `supabase/tests/test_deadleftovers_drop.sql` — DEAD-01, DEAD-02, DEAD-04 (plan 08 Task 1 creates it, arms added in Tasks 2 and 3, each RED without the migration first).
- [ ] `.planning/phases/224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and/224-PR2-CENSUS.md` — written by the orchestrator through the Supabase MCP before plan 08 (precondition of plan 08 Task 1).

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| PROD and TEST census before the drop (cron commands, function bodies, views, zero-row counts, ledger tip) | DEAD-01, DEAD-02 (SC-6) | Executors never touch TEST or PROD; the orchestrator reads them via the Supabase MCP, marker query first | Plan 08 Task 1 precondition lists queries Q1 to Q7 |
| Zero-row re-take immediately before PR-2 merges; PR-1 deployed on Railway and Vercel | DEAD-02 (SC-2) | Live-state gate at ship time | Plan 10 Task 3, pre-merge steps (1) to (4) |
| Post-merge catalogue reads on TEST and PROD | DEAD-01, DEAD-02 (SC-1, SC-2) | Live databases, read-only, orchestrator via MCP | Plan 10 Task 3, steps (5) and (6) |
| Unannotated SQL gates touched by plan 06 | DEAD-02 | No local lane runs them without Docker; CI `sql-tests` on the PR head is the binding run | Read the `sql-tests` job bound to the PR-1 head SHA |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 60 s for task-level commands
- [ ] `nyquist_compliant: true` set in frontmatter (set by validate-phase after execution)

**Approval:** pending
