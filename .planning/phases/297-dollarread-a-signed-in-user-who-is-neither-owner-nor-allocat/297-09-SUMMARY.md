---
phase: 297-dollarread
plan: 09
subsystem: signed-in dollar-figure readers (PR-2, part 4: last cookie-client wildcards)
tags: [dollar-figures, compare, wildcard-removal, census, dead-readers]
requires:
  - phase: 297-06
    provides: "the shared signed-in reader of the gated function; PR-2 pattern of explicit selects"
provides:
  - "/compare reads published strategies with `${STRATEGY_PUBLIC_COLUMNS}, api_key_id, strategy_analytics (...)`, no wildcard, no aum"
  - "getMyStrategies narrowed to the public projection, api_key_id and the ranking analytics projection (no wildcard, no blob)"
  - "getPortfolioStrategies' strategies embed no longer names aum"
  - "computed-at reader census with a synthetic-sample wildcard anti-vacuity arm and a live-zero assertion"
affects: [297-10, 297-11]
tech-stack:
  added: []
  patterns: ["top-level-item split of a select string in a test (commas inside parentheses are not items)", "census pattern proven on a synthetic sample once its live example is gone"]
key-files:
  created: []
  modified:
    - src/app/(dashboard)/compare/page.tsx
    - src/app/(dashboard)/compare/page.test.tsx
    - src/lib/queries.ts
    - src/__tests__/computed-at-reader-census.test.ts
key-decisions:
  - "Both dead readers narrowed, not deleted (plan's Rule 3 call, kept): 14 test files reference getMyStrategies"
  - "The rewritten getMyStrategies comment quotes `.eq(\"user_id\", userId)` on purpose: the anon census calibration test (plan 10's file) requires the scope literal to survive in a comment-only mutant"
status: complete
completed: 2026-12-20
commits: 2
plan_head_before: 09a7d87104eb490857086198536ba03604b1ce13
plan_head_after: eaedc5b3af5845a4fb392d1939b4289460032796
actuals:
  tokens: 3000
  tasks: 2
  commits: 2
---

# Phase 297 Plan 09: Compare and the two dead readers lose their wildcards Summary

**No cookie-client reader of `strategies` or `strategy_analytics` in the compare page or `src/lib/queries.ts` reads a wildcard or names a dollar-valued column any more, and the computed-at census that leaned on the old wildcard still proves its pattern can see one.**

## Commits

- `9af3dc29a` Task 1 (tracer): Compare reads published strategies with an explicit column list
- `eaedc5b3a` Task 2: narrow `getMyStrategies` and `getPortfolioStrategies`; move the computed-at census

## Task 1: Compare

Re-measured `aum` over the compare tree, non-test files (`grep -rn "aum" src/components/strategy/Compare* "src/app/(dashboard)/compare" | grep -v "\.test\."`): **no hits** (exit 1). Compare renders no dollar figure, so no gated read is needed. The page reads `strat.id`, `strat.asset_class` and the strategy's `name`; every one is in the public projection.

The strategies select now opens with `${STRATEGY_PUBLIC_COLUMNS}, api_key_id, strategy_analytics (...)`; the analytics embed and its appended aliases are byte-identical. `STRATEGY_PUBLIC_COLUMNS` is imported from `@/lib/constants`; a dated 297 sentence sits in the comment block above the select.

New pin in `page.test.tsx` (RANK-02 describe): splits the recorded select at the top level only, then asserts the first item is the public projection's first column, every public column plus `api_key_id` is present, and neither `*` nor `aum` is a top-level item.

### PROOF-01 (neuter, RED, byte restore, GREEN), verbatim

Neuter: the select's leading `${STRATEGY_PUBLIC_COLUMNS}, api_key_id` replaced by `*`:

```
FAIL  |jsdom| src/app/(dashboard)/compare/page.test.tsx > ComparePage — RANK-02 explicit analytics projection > 297: the strategies half is the public projection plus api_key_id, with no top-level wildcard and no aum
AssertionError: expected '*' to be 'id' // Object.is equality
      Tests  1 failed | 63 passed (64)
```

Restored with `cp` from the byte backup, `cmp` clean (`RESTORED`). Green tail:

```
 Test Files  8 passed (8)
      Tests  288 passed (288)
```

(`npx vitest run "src/app/(dashboard)/compare/" src/__tests__/api-key-id-owner-read-pin.test.ts`; the DBACC-04 pin still finds `api_key_id` on the compare select.) `npm run typecheck` exit 0.

Acceptance grep: `grep -avE '^[[:space:]]*(//|\*|/\*)' 'src/app/(dashboard)/compare/page.tsx' | grep -acF '`*, strategy_analytics'` prints `0`.

## Task 2: the two dead readers and the census

Caller re-measurement (`grep -rn "getMyStrategies(\|getPortfolioStrategies(" src --include=*.ts --include=*.tsx | grep -v "\.test\."`): the only hits are the two definitions in `src/lib/queries.ts` (`:1312`, `:2218`). **Zero non-test callers.**

- `getMyStrategies` select: `${STRATEGY_PUBLIC_COLUMNS}, api_key_id, strategy_analytics (${CATEGORY_RANKING_ANALYTICS_COLUMNS})`, with `.eq("user_id", userId)` and `.neq("status", "archived")` kept. The RANK-02 / D-02 EXEMPTION comment is replaced by a dated 297 paragraph. A dated note was also added to the `series_end` derivation docblock (it said `getMyStrategies` carries no alias; it now does, and the derivation stays as the fallback).
- `getPortfolioStrategies`: `aum` removed from the `strategies (...)` embed, nothing else; dated comment line added. No `queries.test.ts` or `queries.audit-2026-05-07.test.ts` case pinned `aum` in that embed (`grep -n aum` shows only unrelated `aum_range` and `aum_not_positive_ceiling_0_5`), so nothing moved.

Stale comment pointers left as they are (outside this plan's files, Rule 3): `src/components/strategy/StrategyTable.tsx:87`, `:1134` (and `:112`, `:1915` name the function), `src/components/strategy/StrategyTable.test.tsx:1125`, `:1535`. They say `getMyStrategies` keeps its wildcard embed under the D-02 exemption; they describe a fallback that stays harmless.

### Computed-at census

RED lines before the census edit (after the queries.ts edit):

```
FAIL  ... > every TypeScript reader of the column is classified, with an exact count and a pinned NULL arm
AssertionError: stale: TS CENSUS row src/lib/queries.ts strategy_analytics(*) (plumbing, 1) names a pair the walk no longer finds: expected [ Array(1) ] to deeply equal []
FAIL  ... > anti-vacuity: the class set the maps use is exactly the legal set, and the live wildcard embed is seen
AssertionError: expected undefined to be 1 // Object.is equality
 Tests  2 failed | 15 passed (17)
```

Edit: the `src/lib/queries.ts::strategy_analytics(*)` entry is removed; the old "live embed is seen" assertion is replaced by (a) the class-set check kept alone and (b) a new anti-vacuity `it` that proves the `strategy_analytics(*)` pattern of `TS_WILDCARDS` matches a plain `strategy_analytics (*)` string and a `strategy_analytics!hint ( * )` string, does not match a projection list, and asserts no live TS key ends with `::strategy_analytics(*)`. The `src/lib/queries.ts::computed_at` count (21) did not move.

### PROOF-01 for the census arms, verbatim

Neuter A, the wildcard pattern made blind (a stray `Z` appended to the regex), RED:

```
FAIL  ... > anti-vacuity: the strategy_analytics(*) pattern sees a plain and a hinted wildcard embed, and the live TS tree holds none
AssertionError: expected undefined to be 1 // Object.is equality
FAIL  ... > self-test: the census can fire (planted files in a temp directory) > a planted wildcard embed, table-level select, hinted embed and SQL alias wildcard each fail
AssertionError: expected 'unclassified: src/lib/wild-table.ts n…' to contain 'src/lib/wild-embed.ts names computed_…'
      Tests  2 failed | 16 passed (18)
```
`RESTORED_A` (`cp` back, `cmp` clean).

Neuter B, `getMyStrategies`' analytics half put back to `strategy_analytics (*)`, RED:

```
FAIL  ... > every TypeScript reader of the column is classified, with an exact count and a pinned NULL arm
AssertionError: unclassified: src/lib/queries.ts names computed_at through strategy_analytics(*) 1x and has no TS CENSUS row; ...
FAIL  ... > anti-vacuity: the strategy_analytics(*) pattern sees a plain and a hinted wildcard embed, and the live TS tree holds none
AssertionError: no live TS file may embed strategy_analytics through a wildcard: expected [ Array(1) ] to deeply equal []
      Tests  2 failed | 16 passed (18)
```
`RESTORED_B` (`cp` back, `cmp` clean). Green after restore: `Test Files  1 passed (1)`, `Tests  18 passed (18)`.

### Task 2 verify set (the plan's command)

`npx vitest run` over the computed-at census, `queries.test.ts`, `queries.audit-2026-05-07.test.ts`, the 149 parity, DBACC-04, the compile guard, the anon census, `queries.trade-venues.test.ts` and the 147 guards:

```
 Test Files  9 passed (9)
      Tests  293 passed (293)
```
`npm run typecheck` exit 0, `npm run lint` exit 0.

Acceptance greps: `grep -avE '^[[:space:]]*(//|\*|/\*)' src/lib/queries.ts | grep -acE 'strategy_analytics \(\*\)'` prints `0`; `grep -a 'getPortfolioStrategies' -A8 src/lib/queries.ts | grep -acE 'start_date, aum'` prints `0`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Test premise] The rewritten getMyStrategies comment had to keep quoting the owner scope**
- **Found during:** Task 2 verify
- **Issue:** `src/lib/anon-strategies-projection.test.ts` (plan 10's file) calibrates its owner-scope predicate with a comment-only mutant that must still contain `.eq("user_id", userId)` in a comment. My first rewrite of the comment dropped the literal, so `calibration: the owner-scope predicate reads the real getMyStrategies green and a comment-only mutant red` failed with `the mutant must still QUOTE the scope in the comment`.
- **Fix:** the comment now reads "(scoped by `.eq("user_id", userId)` below)". No edit to the anon census file.
- **Files modified:** src/lib/queries.ts
- **Commit:** eaedc5b3a (the failing state never reached a commit)

### Plan files not touched

`src/lib/queries.test.ts` is listed in `files_modified` but needed no change: no case pinned `aum` in the portfolio embed.

## Known Stubs

None. No placeholder or empty-value data path was introduced.

## Threat Flags

None. No endpoint, table or auth path added. T-297-32 (explicit compare select, seen RED), T-297-33 (both dead readers narrowed) and T-297-34 (synthetic-sample arm plus live-zero assertion, each seen RED) are mitigated as the plan states them.

## Notes for later plans

- AGENTS.md asks for the Next.js guide before a Next.js code change: this plan changed only a select string inside an existing async server page (no new Next API), so no guide applied.
- No Docker or local stack was used; nothing to tear down. No PROD or TEST read or write, no push, no change under `supabase/`, `.github/` or `scripts/`; STATE.md and ROADMAP.md untouched.
- No `.planning/WINDOWS.md` entry written: no stub, skipped test or unrun verify was left behind.
- `src/__tests__/baseline-content-drift-allowlist.test.ts` was not run or touched (known RED on this branch, out of scope).

## Self-Check: PASSED

- FOUND: src/app/(dashboard)/compare/page.tsx, src/app/(dashboard)/compare/page.test.tsx, src/lib/queries.ts, src/__tests__/computed-at-reader-census.test.ts
- FOUND commits `9af3dc29a` and `eaedc5b3a` as ancestors of HEAD
