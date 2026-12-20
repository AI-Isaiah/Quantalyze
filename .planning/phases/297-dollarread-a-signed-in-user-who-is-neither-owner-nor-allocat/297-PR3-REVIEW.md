---
phase: 297-dollarread
scope: PR-3 (the authenticated grant change), git diff origin/main HEAD -- . ':!.planning'
head: 93c66351c
base: origin/main 9194cbb16
reviewed: 2026-12-20T15:45:00Z
depth: deep
files_reviewed: 15
files_reviewed_list:
  - .github/workflows/ci.yml
  - docs/sql-gate-lineage.md
  - scripts/mutation-floors.mjs
  - src/__tests__/drift-check-scripts.test.ts
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/lint-sql-gates.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - src/lib/authenticated-dollar-live-probe.test.ts
  - supabase/migrations/20261220150000_authenticated_dollar_columns_revoke.sql
  - supabase/migrations/down/20261220150000-rollback.sql
  - supabase/tests/test_anon_dollar_columns_revoke.sql
  - supabase/tests/test_authenticated_dollar_columns_revoke.sql
  - supabase/tests/test_strategies_anon_grants.sql
  - supabase/tests/test_strategy_analytics_anon_grants.sql
findings:
  critical: 0
  medium: 0
  low: 1
  info: 3
  total: 4
  necessity: 0
status: clean
---

# Phase 297 PR-3: Code Review Report

**Reviewed:** 2026-12-20T15:45:00Z
**Depth:** deep
**Files Reviewed:** 15
**Status:** clean (no MEDIUM+)

## Summary

No MEDIUM or higher finding. The migration, the rollback and the gate bodies were already cleared by
migration-reviewer and rls-policy-auditor. This review covers the TS arms, the census moves, `ci.yml`,
whether the gate arms can fail, and what could turn CI or main red after merge.

**The gate arms can fail. Independently re-measured on a throwaway local pg-lane** (127.0.0.1, never
TEST or PROD):
- `node scripts/mutation-runner/run.mjs --file supabase/tests/test_authenticated_dollar_columns_revoke.sql`
  printed `arms: 19/19/0`, `biting: 19` and `lane-invocations: 19`. Every arm went RED on its own
  arm first, and baseline and restore both exited 0.
- The three rewritten 285.1 gates did the same: `test_anon_dollar_columns_revoke.sql` 10/10 (K1
  RED), `test_strategies_anon_grants.sql` 9/9 (KEEP 1 RED) and `test_strategy_analytics_anon_grants.sql`
  7/7 (KEEP 1 RED, which needs the PR-3 migration on its setup list).
- The worktree was clean afterwards.

**The census moves are measured and honest, not vacuous pins:**
- `node scripts/lint-sql-gates.mjs` printed `scanned 136 file(s); 0 finding(s)`.
- `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 109/136` and 1269
  annotated arms.
- `grep -a -o -m1 'ALL [0-9]* ARMS EXECUTED'` on the new gate printed `ALL 19 ARMS EXECUTED`.
- These agree with the moved values in `mutation-floors.mjs`, the parser pins, the synthetic runner
  logs, `KNOWN_THRESHOLD_SITES`, and `ci.yml`'s `SENTINEL_FLOOR` and `ARMS_FLOOR` (698 + 19 = 717).
- 11 test files passed (1628 tests passed, 13 skipped): `drift-check-scripts`, `gate-family-meta`,
  `lint-sql-gates`, `mutation-annotation-parser`, `mutation-runner-floors`,
  `contracts/ci-anti-skip-gate.contract`, `sql-mutation-nightly-parity`, `critical-regressions`, the
  live probe (lane arms skip), and the signed-in and anon censuses.

**Main after merge.** The branch is current with origin/main (merge-base equals origin/main
`9194cbb16`). The two commits since the measured tree `78b99a19d` touch no migration, gate, floor,
census or workflow file, so the dated readings in `docs/sql-gate-lineage.md` and in the `ci.yml`
derivation still hold. The migration lints pass:
- `lint-migration-role-switch`: 0 refusals.
- `lint-migration-data-dependence`: 0 NEW.
- `lint-app-guc`: 0 findings.

The local-stack `acl-fidelity` gate runs before the replay and does not compare column ACLs, so it is
not affected before the re-dump. The new gate switches role only to `authenticated` and calls only a
function that role may EXECUTE, which complies with the CLAUDE.md interim role-switch rule. The floors
are cited by symbol in the lineage paragraph. The restated numbers sit only in the lineage and
derivation records, as the house style has it.

## Narrative Findings (AI reviewer)

### Low

### LR-01: The live-probe header claims arm (j) proves more than it checks

**File:** `src/lib/authenticated-dollar-live-probe.test.ts:21-24` (header) and the arm (j) body
**Issue:** The header says the refused persona "still reads every other column of both tables". Arm
(j) does read every `strategies` column but `aum` (the public projection plus `api_key_id`). On
`strategy_analytics`, though, it reads only `COMPARE_ANALYTICS_COLUMNS`, three JSON-path aliases,
`strategy_id` and `computed_at`, not every non-dollar column. The full-column claim is true and is
proven by the SQL gate's `SW-ANALYTICS` sweep, not by this arm.
**Fix:** Re-word the header to "still reads the compare page's columns and an analytics neighbour
column (the column sweep in `test_authenticated_dollar_columns_revoke.sql` proves the rest)".

### Info

- **IN-01:** The `CA-TABLE` arm asserts "no table-level SELECT on either table", but its one twin
  restores the grant on `strategies` only. A table-level grant on `strategy_analytics` would be
  caught first by `CA-TRADE`, so it is still caught, just not reported as `CA-TABLE`. No change is
  needed.
- **IN-02:** The diff has no `VERSION`, `package.json` or `CHANGELOG.md` change. Per CLAUDE.md
  "CHANGELOG discipline", the ship step must add them in one `chore(release)` commit before the push,
  and the entry must name the `TODOS.md` ids this PR closes (`[285.1-AUTHENTICATED-DOLLAR-READ]`) and
  delete them in the same PR.
- **IN-03:** The refusal arms (i) and the gate's BA-* arms assert the PostgreSQL message text
  `permission denied for table <t>` as well as SQLSTATE 42501. That is correct for the lane's
  PostgreSQL, but a wording change in a future major release would red them while the refusal itself
  still holds. This is accepted precedent from the 285.1 anon probe.

---

_Reviewed: 2026-12-20T15:45:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
