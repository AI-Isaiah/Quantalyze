---
phase: 279-redump-main-stays-green-between-a-migration-s-merge-and-its
reviewed: 2026-12-09T00:00:00Z
round: 2
depth: standard
files_reviewed: 7
files_reviewed_list:
  - scripts/baseline-content-drift-check.mjs
  - scripts/baseline-redump.mjs
  - scripts/classify-changed-paths.mjs
  - scripts/sql-gate-subset.mjs
  - src/__tests__/contracts/ci-docs-path-filter.contract.test.ts
  - CLAUDE.md
  - docs/ci-yml-notes.md
findings:
  critical: 0
  warning: 0
  info: 0
  total: 0
  necessity: 0
status: clean
---

# Phase 279: Code Review Report (round 2)

**Reviewed:** 2026-12-09
**Depth:** standard
**Scope:** `git diff 780c8b7c1..HEAD -- scripts src CLAUDE.md` at HEAD `b5f2faa31` (the round-1 fixes), plus the unchanged round-1 files where a fix reaches into them.
**Status:** clean (no MEDIUM+ item)

## Summary

All four round-1 warnings are fixed. I found no MEDIUM+ regression. Each fix was proven able to fail: I applied each neuter to a scratch copy of the gate, and the named arm went red.

| Neuter | Arm(s) that went red |
|---|---|
| `if (onDisk?.has(source))` → `if (true)` | E2E-FILES(6) and both WR-03 arms |
| the WR-01 `if (err?.charsetRefusal) continue;` → `throw err;` | the WR-01 arm |
| delete `for (const key of ambiguous) sources.delete(key);` | WR-02a |
| `if (defs.length !== 1)` → `if (defs.length === 0)` | WR-02b |

Measured at HEAD:
- Drift-gate self-test: 67/67 (declared 67).
- Real corpus: `findings 0`, `awaiting-redump 0`, no MEASURE_FAIL.
- `baseline-redump.mjs --self-test`: 216.
- `sql-gate-subset.mjs --self-test`: 29/29 rows, 94/94 assertions.
- `classify-changed-paths.mjs --self-test`: 25/25.
- Vitest: `ci-docs-path-filter.contract.test.ts` and `baseline-content-drift-allowlist.test.ts` 85/85, `sql-mutation-scope-step.test.ts` 21/21.

Regression checks:
- **Callers of `checkContentDrift`.** The default `migrations` is a not-supplied `null`. So a caller that passes `carried` but no listing gets a MEASURE_FAIL instead of an awaiting row.
  - The only such production-adjacent caller is the `judgeDriftLine` contract arm in `scripts/baseline-redump.mjs`. It now passes `migrations: new Set([dSrc])`.
  - The vitest callers pass no `carried`, so they never reach the listing.
  - The CLI `checkRepo()` defaults `migrationsDir` to the repo's `supabase/migrations`. It holds 358 `.sql` files, and the committed marker carries 358.
- **WR-04 removed the tolerant opt-in.** No dangling references remain:
  - The `readJobLog` import is gone.
  - `LINT_JOB_ID` and `syntheticDriftLog` are still used by `driftScenario`.
  - `derivePush` lost its unused `fetchJobLog` parameter.
  - The contract test pins exactly one `predecessorVerdict(pushRange.sha, fetchPredecessor)` call, with no third argument.

## Round 1 dispositions

| ID | Round-1 finding | Disposition |
|---|---|---|
| WR-01 | A chain-side charset refusal escaped `checkRepo` as an uncaught throw | **Fixed.** `buildChainSql` (`scripts/baseline-content-drift-check.mjs:774-781`) skips a segment whose parse raises `charsetRefusal` and rethrows anything else. The refusal now surfaces as the named MEASURE_FAIL from `checkContentDrift`. The new WR-01 arm drives a headered `public.fú()` through `checkRepo` and asserts no throw, the named reason and `report()` exit 1. |
| WR-02 | The `ambiguous` and multi-definition fail-closed branches had no arm | **Fixed.** The WR-02a arm (two files, two sources for `alpha/0`) and the WR-02b arm (one header, two definitions) both go through the real `buildChainSql`. Each goes red when its branch is neutered. |
| WR-03 | The awaiting verdict trusted any header token | **Fixed.** A row is awaiting only if the source is uncarried AND present in the tree's top-level `supabase/migrations/*.sql` (lazy listing, read at most once). If the listing cannot be read, that is one MEASURE_FAIL and the row stays a finding. Pinned by the E2E-FILES(6) on-disk typo arm and the two in-memory WR-03 arms. |
| WR-04 | `tolerateBaselineDrift` tolerated exactly the real-drift reds left after this phase | **Fixed.** This goes further than the round-1 suggestion, which was to book it: `scripts/sql-gate-subset.mjs` now calls `predecessorVerdict` strictly, so a predecessor red for any reason runs FULL. The three tolerated-path arms were replaced by one FULL arm, and `EXPECTED_ASSERTIONS` moved from 99 to 94, which matches 94/94 measured. The contract test pins the absence of the opt-in. `CLAUDE.md` carries a dated CORRECTED note, and the option survives in `classify-changed-paths.mjs` only for its own self-test, as documented there. |
| IN-01 to IN-07 | Info | Not re-reviewed this round, per the round-2 brief. They stay recorded in round 1 (commit `780c8b7c1`). |

## Below threshold (recorded here only, not routed)

- `docs/ci-yml-notes.md` lines 788-795 still say that a predecessor red only with tolerated baseline drift "no longer forces a FULL run on the next push", through the opt-in taken by the SQL gate subset. Lines 112-121 explain the `actions: read` permission by that same tolerant log read. Both are now inaccurate. Neither has a dated correction like the one added to `CLAUDE.md`, and the job-log read that justified `actions: read` no longer happens on this path. This is documentation only, with no gate behaviour affected, so it is LOW.

---

_Reviewed: 2026-12-09_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
