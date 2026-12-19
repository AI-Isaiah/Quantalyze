---
phase: 267-provenance-every-strategy-analytics-row-carries-a-true-prove
plan: 03
subsystem: ledger
tags: [todos, v-4-closure, phase-gate]
requires:
  - phase: 267-01
    provides: the positive CSV-upload identity that closes DEF-142.2-15 (a) and (c)
  - phase: 267-02
    provides: the sFOX interior-hole pins that evidence DEF-142.2-15 (b)
provides:
  - "TODOS.md without the closed DEF-142.2-15 sub-bullets (a), (b) and (c)"
  - "phase-gate record on the merged tree"
affects: [267-04]
status: complete
commits: 1
plan_head_before: fcc4d0b83
plan_head_after: a56dd07d0
actuals:
  tokens: 1500
  tasks: 2
  commits: 1
requirements-completed: [DEBT-05, DEBT-06, DEBT-07]
---

# Phase 267 Plan 03: close the DEF-142.2-15 sub-bullets and gate the merged phase Summary

`TODOS.md` now holds only the open DEF-142.2-15 sub-bullets (e) and (f); (a), (b) and (c) are deleted in commit `a56dd07d0`, and the merged tree passes strict mypy and the TypeScript pins. The full pytest run is green on everything this phase touches and red on 18 tests in an unrelated module family, from a stale shared venv (see Deviations).

Anchor check (`node scripts/verify-plan-anchors.mjs`) exited 0 before Task 1. Precondition: `_is_csv_upload` count 3, `def test_sfox_late_start_` count 1.

## Items deleted from TODOS.md (for the ship's CHANGELOG entry)

**DEF-142.2-15 (a), (b) and (c).**

- (a) closed by plan 267-01 (DEBT-05, positive CSV-upload identity instead of a null `api_key_id` test).
- (c) closed by plan 267-01 (DEBT-07, run-time `strategy_keys` membership instead of the `composite` marker).
- (b) closed as already satisfied on the founder's DEBT-06 ruling of 2026-12-10 (CONTEXT, "take your recommendation"): `combine_sfox_balance_history` already counts interior holes only, `broker_dailies.py` is unchanged, and plan 267-02's three pins (late start, early end, out-of-span flows plus one interior hole) are the evidence, shown RED on a neutered copy and GREEN restored (see 267-02-SUMMARY, PROOF-01 records).

The entry's heading and intro (which still says "the six"), sub-bullets (e) and (f), and the DEF-142.2-09 entry are byte-identical. **DEF-142.2-09 is closed by plan 267-04 after the post-deploy PROD read, in a follow-up PR.**

`git diff --stat -- TODOS.md`: 12 deletions, 0 additions. Guard counts after the edit: (a) text 0, (b) text 0, (c) text 0, (e) 1, (f) 1, `DEF-142.2-09` 1.

`git grep -a -n -E "DEF-142\.2-(09|15)" -- . ':!.planning'` hits: `TODOS.md:1862` (DEF-142.2-09 entry), `TODOS.md:1874` (DEF-142.2-15 heading) and one `CHANGELOG.md:5757` history line. No code, test or runbook cites a closed item.

## Phase-gate results (merged tree, head `a56dd07d0`)

- Strict mypy (CI invocation, from `analytics-service/`, shared venv): `mypy 2.4.0 (compiled: yes)`, `Success: no issues found in 151 source files`.
- vitest (`computed-at-reader-census`, `metrics-parity`, `nav-marks-start-literal-pin`, `tiny-base-literal-pin`): `Test Files  4 passed (4)`, `Tests  57 passed (57)`.
- Phase-arm set (`tests/test_analytics_runner.py tests/test_broker_dailies.py -k "deleted_key_broker_row or composite_members_present or composite_cascade_marker_cleared or members_read_fails or late_start or early_end"`): `6 passed, 164 deselected`.
- Full pytest (`-n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80`, no `CI=true`): `= 18 failed, 18754 passed, 104 skipped, 2 xfailed, 956 warnings in 218.07s (0:03:38) =`, `Required test coverage of 80% reached. Total coverage: 95.31%`, pytest exit 1 on the 18 failures only.

## Deviations from Plan

**1. [Environment, not fixed] 18 pytest failures from a stale shared venv.** All 18 are in `tests/test_metrics.py` (17) and `tests/test_qstats_gate.py` (1): the shared venv at the main checkout's `analytics-service/.venv` has quantstats `0.0.81`, while the repo pins `0.0.86` (`requirements-dev.txt`). First failing assertion: `AssertionError: quantstats pin moved to 0.0.81; the RANK-05 and Q166 inline mirrors cite 0.0.86 source ...` (`test_rank05_quantstats_pin_is_still_0_0_86`); the rest are `TypeError: cvar() got an unexpected keyword argument 'method'` and live-parity comparison failures against 0.0.86 behaviour. This phase changed only `analytics_runner.py`, `test_analytics_runner.py`, `test_broker_dailies.py` and `TODOS.md` (none import the metrics mirrors), so the failures are not caused by it. Per the plan I did not re-pin, skip or loosen anything, and per the package-install rule I did not install anything into the shared venv. The gate's intent on these 18 needs a venv with quantstats 0.0.86 (CI's); the orchestrator should confirm they are green there. The 104 skips were not itemized by name: the run printed no per-module skip list for the live-DB modules.

**2. Plan ledger file.** The `gsd-plan-head-before-267-03` ledger was not written (the shared git dir refuses writes from this worktree-isolated agent, as in 267-01); `plan_head_before` is HEAD at start (`fcc4d0b83`), `commits: 1` is `git rev-list --count fcc4d0b83..HEAD` before this SUMMARY commit.

Otherwise the plan was executed as written. The `node_modules` symlink into the main checkout is untracked and ignored (`git status` clean after it).

## Known Stubs

None.

## Threat Flags

None. A ledger edit only, deletions only.

## Self-Check: PASSED

- `TODOS.md` holds `DEF-142.2-09` (1), `(e)` text (1), `(f)` text (1); the three closed texts are absent.
- Commit `a56dd07d0` is an ancestor of HEAD.
