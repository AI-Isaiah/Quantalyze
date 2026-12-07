---
phase: 248-sqlgates2-sql-gate-censuses-fail-when-an-axis-drifts-and-app
plan: 01
subsystem: testing
tags: [census, anon-grants, proxy, public-routes, queries, vitest, proof-01]
requires: []
provides:
  - "anon strategies census with a route axis derived from PUBLIC_ROUTES, a reader axis derived from queries.ts hits, and exemptions pinned by select text"
affects: [248-02, 248-03, 248-04, 248-05]
tech-stack:
  added: []
  patterns:
    - "derive the axis from the source of truth (parsePublicRoutes) and pin the literals the derivation cannot see"
    - "exemptions keyed by file + normalised select text + auth literal above the select, each matched exactly once"
key-files:
  created: []
  modified:
    - src/lib/anon-strategies-projection.test.ts
key-decisions:
  - "PUBLIC_ROUTES is parsed with parsePublicRoutes, never exported (Next allows the proxy file one exported function)."
  - "Only routes with no src/app directory are named (today /strategy); directories that resolve but read no strategies are scanned, not named."
  - "All ten queries.ts readers are classified, getMyAllocationDashboard included."
  - "Lane B is pinned by its select text plus its if (!user) { precondition, not by a hit count."
requirements-completed: [SQLG-01]
status: complete
commits: 2
plan_head_before: c639eecde1e652dc181113f669d3a776a8ab9001
plan_head_after: 5b4cfaf88c0de5d83f73bc2202b34cb5d1122dc5
actuals:
  tokens: 6400
  tasks: 2
  commits: 2
completed: 2026-12-01
---

# Phase 248 Plan 01: SQLG-01 anon strategies census derived axes Summary

The anonymous strategies-projection census now derives its route axis from `PUBLIC_ROUTES` (via the tested `parsePublicRoutes`), its reader axis from every `.from("strategies")` hit in `src/lib/queries.ts` (all ten readers classified), and pins the Lane B exemption by select text plus its auth precondition instead of a hit count.

## Commits

| Task | Commit | Message |
| ---- | ------ | ------- |
| 1 (tracer) | `9be840001` | test(248-01): derive the anon census route axis from PUBLIC_ROUTES and pin exemptions by select text |
| 2 | `5b4cfaf88` | test(248-01): classify all ten queries.ts readers of strategies by enclosing declaration |

`plan_head_before` `c639eecde1e652dc181113f669d3a776a8ab9001`, `plan_head_after` `5b4cfaf88c0de5d83f73bc2202b34cb5d1122dc5`, 2 commits measured by `git rev-list --count`.

Final test line (`npx vitest run src/lib/anon-strategies-projection.test.ts`):

```
 Test Files  1 passed (1)
      Tests  40 passed (40)
```

`npm run typecheck` (`tsc --noEmit`) clean; `npx eslint src/lib/anon-strategies-projection.test.ts` exit 0, no warnings.
`git diff --quiet HEAD -- src/proxy.ts src/app next.config.ts src/lib/queries.ts` exits 0 after every restore.

## What changed (single file: `src/lib/anon-strategies-projection.test.ts`)

- Route axis: `parsePublicRoutes(readFileSync(PROXY_PATH))` (24 routes at HEAD) plus `IMPLICIT_PUBLIC_ROUTES` (`/` and `/auth/callback`, each pinned by its literal proxy text, exact match) and `ANON_GATE_LITERAL`. `appDirs()` and `filesForRoute()` resolve each route to its `src/app` directories with route groups and `@slots` dropped. A route with no directory and no reasoned `ROUTE_EXCLUSIONS` entry fails by name; `/strategy` is the sole exclusion (redirect-only). One `it.each` row per route (`route <r> -> <n> file(s)`).
- Exemptions: `ANON_ROUTE_EXEMPTIONS` is now `{ file, select, auth, reason }[]` with four entries (Lane B in `factsheet/[id]/v2/page.tsx`; `api/keys/feeds` GET; `api/keys/sync` POST x2). Matching uses `normaliseSelect`, requires `auth` above the select in the file, and each entry must match exactly one flagged select.
- Reader axis: `strategiesHolders()` attributes each hit to its enclosing top-level declaration (so `export const getMyAllocationDashboard = cache(` is seen). `READER_CLASSES` holds all ten symbols in four classes and is compared with the found set both ways; a non-exported holder fails by name; each class rule is enforced on every hit.
- Header doc block rewritten (item 4, HONEST SCOPE additions, Phase 248 SQLGATES2 named).

## PROOF-01 (verbatim, run on the FINAL committed file)

Every neuter was applied to one file at a time, restored with `cp` from a byte backup in the session scratchpad, and checked with `cmp` (`cmpN=0`). Lines are the reporter output captured by the runner; a few long lines are cut at 300 characters by the capture, and the N12 failure list is capped at the first 6 rows (the floor line is recorded separately below).

```
=== N1
     × route /zz-census-probe -> 0 file(s)
     × every PUBLIC_ROUTES entry resolves or is excluded with a reason
AssertionError: /zz-census-probe resolves to no src/app file and has no ROUTE_EXCLUSIONS entry: expected false to be true // Object.is equality
AssertionError: PUBLIC_ROUTES entr(y/ies) with no src/app directory and no reasoned entry in ROUTE_EXCLUSIONS: /zz-census-probe: expected [ '/zz-census-probe' ] to deeply equal []
      Tests  2 failed | 39 passed (41)
N1 cmp=0
=== N2
     × no unexempted from("strategies") selects a wildcard or names api_key_id
AssertionError: an anonymous-route file reads strategies with a wildcard or api_key_id. After the revoke that is a 42501 outage. Project STRATEGY_PUBLIC_COLUMNS, or add a reasoned { file, select, auth, reason } entry to ANON_ROUTE_EXEMPTIONS if the read is authenticated.
  src/app/api/trades/upload/route.ts:80  select("*"): expected [ Array(1) ] to deeply equal []
      Tests  1 failed | 39 passed (40)
N2 cmp=0
=== N3
     × no unexempted from("strategies") selects a wildcard or names api_key_id
AssertionError: an anonymous-route file reads strategies with a wildcard or api_key_id. After the revoke that is a 42501 outage. Project STRATEGY_PUBLIC_COLUMNS, or add a reasoned { file, select, auth, reason } entry to ANON_ROUTE_EXEMPTIONS if the read is authenticated.
  src/app/factsheet/[id]/v2/page.tsx:634  select("id, user_id, name, codename, disclosure_tier, status, capital_ownership, api_key_id, strategy_analytics ( computed_at, computation_status, trades_fetched_at, series_provenance )")
ANON_ROUTE_EXEMPTIONS entry src/app/factsheet/[id]/v2/page.tsx select(id, user_id, name, codename, disclosure_tier, status, capital_ownership, source, api_key_id, strategy_analytics ( computed_at, computation_status, trades_fetched_at, series_provenance )) must match exactly one flagged select, matc
      Tests  1 failed | 39 passed (40)
N3 cmp=0
=== N4
     × no unexempted from("strategies") selects a wildcard or names api_key_id
AssertionError: an anonymous-route file reads strategies with a wildcard or api_key_id. After the revoke that is a 42501 outage. Project STRATEGY_PUBLIC_COLUMNS, or add a reasoned { file, select, auth, reason } entry to ANON_ROUTE_EXEMPTIONS if the read is authenticated.
  src/app/factsheet/[id]/v2/page.tsx:634  select("*")
ANON_ROUTE_EXEMPTIONS entry src/app/factsheet/[id]/v2/page.tsx select(id, user_id, name, codename, disclosure_tier, status, capital_ownership, source, api_key_id, strategy_analytics ( computed_at, computation_status, trades_fetched_at, series_provenance )) must match exactly one flagged select, matc
      Tests  1 failed | 39 passed (40)
N4 cmp=0
=== N5
     × no unexempted from("strategies") selects a wildcard or names api_key_id
AssertionError: an anonymous-route file reads strategies with a wildcard or api_key_id. After the revoke that is a 42501 outage. Project STRATEGY_PUBLIC_COLUMNS, or add a reasoned { file, select, auth, reason } entry to ANON_ROUTE_EXEMPTIONS if the read is authenticated.
  src/app/api/keys/feeds/route.ts:118  select("id, name, status, api_key_id")
ANON_ROUTE_EXEMPTIONS entry src/app/api/keys/feeds/route.ts select(id, name, status, api_key_id) must match exactly one flagged select, matched 0 (0 = stale, 2+ = duplicated): expected [ …(2) ] to deeply equal []
      Tests  1 failed | 39 passed (40)
N5 cmp=0
=== N6
     × no unexempted from("strategies") selects a wildcard or names api_key_id
AssertionError: ANON_ROUTE_EXEMPTIONS entry src/app/api/keys/feeds/route.ts select(id, name, status, api_key_id) must match exactly one flagged select, matched 0 (0 = stale, 2+ = duplicated): expected [ Array(1) ] to deeply equal []
      Tests  1 failed | 39 passed (40)
N6 cmp=0
=== N7
     × the anon gate and its two implicit pass-throughs are the ones this census knows
AssertionError: src/proxy.ts no longer contains the anon gate `if (!session && !isPublicRoute && !isAuthCallbackRoute) {`. A new pass-through added to the anon gate must also be added to IMPLICIT_PUBLIC_ROUTES.: expected false to be true // Object.is equality
      Tests  1 failed | 39 passed (40)
N7 cmp=0
=== N8
     × the anon gate and its two implicit pass-throughs are the ones this census knows
AssertionError: src/proxy.ts no longer contains the implicit route / literal `path === "/" ||`. If the pass-through widened or moved, update IMPLICIT_PUBLIC_ROUTES.: expected false to be true // Object.is equality
      Tests  1 failed | 39 passed (40)
N8 cmp=0
=== N9
     × the anon gate and its two implicit pass-throughs are the ones this census knows
AssertionError: src/proxy.ts no longer contains the implicit route /auth/callback literal `const isAuthCallbackRoute = path === "/auth/callback";`. If the pass-through widened or moved, update IMPLICIT_PUBLIC_ROUTES.: expected false to be true // Object.is equality
      Tests  1 failed | 39 passed (40)
N9 cmp=0
=== N10
     × no ROUTE_EXCLUSIONS entry is stale
AssertionError: stale ROUTE_EXCLUSIONS entr(y/ies): /strategy (not in PUBLIC_ROUTES): expected [ '/strategy (not in PUBLIC_ROUTES)' ] to deeply equal []
      Tests  1 failed | 38 passed (39)
N10 cmp=0
=== N11
     × parses a non-trivial PUBLIC_ROUTES (an empty parse must never read as clean)
     × no ROUTE_EXCLUSIONS entry is stale
     × walks a non-trivial file set (a wrong root must not read as clean)
     × no unexempted from("strategies") selects a wildcard or names api_key_id
AssertionError: parsePublicRoutes(src/proxy.ts) returned too few routes: expected 0 to be greater than or equal to 20
AssertionError: stale ROUTE_EXCLUSIONS entr(y/ies): /strategy (not in PUBLIC_ROUTES): expected [ '/strategy (not in PUBLIC_ROUTES)' ] to deeply equal []
AssertionError: expected 12 to be greater than 20
      Tests  4 failed | 12 passed (16)
N11 cmp=0
=== N12
     × route /api/health -> 0 file(s)
     × route /factsheet -> 0 file(s)
     (23 tests red in total; the capture lists the route rows first)
      Tests  23 failed | 17 passed (40)
N12 cmp=0
N12 floor line (separate run, same neuter, restored, cmp=0):
     × walks a non-trivial file set (a wrong root must not read as clean)
AssertionError: expected 6 to be greater than 20
N12-floor cmp=0
=== R1
     × the readers found equal READER_CLASSES, both ways
AssertionError: UNCLASSIFIED reader(s) of strategies in src/lib/queries.ts: zzCensusProbe: expected [ Array(1) ] to deeply equal []
      Tests  1 failed | 39 passed (40)
R1 cmp=0
=== R2
     × every hit obeys its class's projection rule
AssertionError: a queries.ts strategies reader breaks its READER_CLASSES rule:
getMyAllocationDashboard (authenticated-cross-owner) names api_key_id. Select: "id, name, codename, disclosure_tier, api_key_id": expected [ Array(1) ] to deeply equal []
      Tests  1 failed | 39 passed (40)
R2 cmp=0
=== R3
     × every holder of a strategies read is an exported declaration
     × the readers found equal READER_CLASSES, both ways
AssertionError: non-exported holder(s) of a .from("strategies") read in src/lib/queries.ts: zzHelper. The reader axis classifies exported entry points only: export it and classify it in READER_CLASSES, or move the read behind an exported reader.: expected [ 'zzHelper' ] to deeply equal []
AssertionError: UNCLASSIFIED reader(s) of strategies in src/lib/queries.ts: zzHelper: expected [ Array(1) ] to deeply equal []
      Tests  2 failed | 38 passed (40)
R3 cmp=0
=== R4
     × the readers found equal READER_CLASSES, both ways
AssertionError: UNCLASSIFIED reader(s) of strategies in src/lib/queries.ts: hasAnyOwnStrategiesX
stale READER_CLASSES entr(y/ies): hasAnyOwnStrategies: expected [ …(2) ] to deeply equal []
      Tests  1 failed | 39 passed (40)
R4 cmp=0
=== R5
     × every hit obeys its class's projection rule
AssertionError: a queries.ts strategies reader breaks its READER_CLASSES rule:
getStrategylessActiveKeys (authenticated-owner): the owner-scope literal `.eq("user_id", userId)` does not follow its .from("strategies"): expected [ Array(1) ] to deeply equal []
      Tests  1 failed | 39 passed (40)
R5 cmp=0
=== R6
     × getFactsheetDetail selects STRATEGY_PUBLIC_COLUMNS, no wildcard, no api_key_id
     × every hit obeys its class's projection rule
AssertionError: getFactsheetDetail must project STRATEGY_PUBLIC_COLUMNS. Select: 
        `id, name, strategy_analytics (${PUBLIC_ANALYTICS_COLUMNS}, monthly_returns, metrics_json), discovery_categories (slug)`,
      : expected '\n        `id, name, strategy_analytics…' to contain 'STRATEGY_PUBLIC_COLUMNS'
AssertionError: a queries.ts strategies reader breaks its READER_CLASSES rule:
getFactsheetDetail (anon-public-columns) must project STRATEGY_PUBLIC_COLUMNS. Select: 
        `id, name, strategy_analytics (${PUBLIC_ANALYTICS_COLUMNS}, monthly_returns, metrics_json), discovery_categories (slug)`,
      : expected [ Array(1) ] to deeply equal []
      Tests  2 failed | 38 passed (40)
R6 cmp=0
```

Final GREEN line after all restores: `Test Files  1 passed (1)` / `Tests  40 passed (40)`.

R6: the untouched per-reader test (`getFactsheetDetail selects STRATEGY_PUBLIC_COLUMNS, no wildcard, no api_key_id`) is the first red, listed before the new class-rule test; both go red.
N5: the offender line fires because `withAuth(` is no longer above the select; the same assertion also names the now-unmatched exemption (the two lists are collected into one message).

## Findings

- No fifth flagged select appeared (Task 1 step 7): the derived route axis finds exactly the four listed selects. The three `api/keys` selects the old hand list never walked are covered by reasoned entries pinned by `withAuth(`.
- No owner reader lacked owner scoping (Task 2 step 2): all four `authenticated-owner` readers (`getMyStrategies`, `hasAnyOwnStrategies`, `getStrategylessActiveKeys`, `getOwnCapitalStrategies`) use the literal `.eq("user_id", userId)`, so no reader was demoted to `authenticated-cross-owner`.
- `getMyStrategies` keeps a wildcard and `getStrategylessActiveKeys` names `api_key_id`; both are legitimate under the `authenticated-owner` class (the scope literal is what the class enforces). The classes do not look inside `percentileSelect(...)`: its column constants are outside this census.
- TODOS `170.6.1.1-CENSUS-STALE-AXES` is closed by this plan; plan 05's last task deletes the entry and the ship CHANGELOG names it. No `TODOS.md`, `CHANGELOG.md`, `VERSION` or `package.json` edit was made here.

## Deviations from Plan

**1. [Rule 1 - Dead code] Removed the `walk` helper and the `realpathSync` import**
- **Found during:** Task 1 step 9 (eslint)
- **Issue:** the plan lists `walk` as "KEPT byte-identical", but its only caller was the deleted route-directory list, so eslint reported `'walk' is defined but never used` (warning). No other plan of this phase references `walk`.
- **Fix:** deleted `walk` and the `realpathSync` import it alone used (my own orphan, Rule 3 of the user's guidelines). eslint is now silent.
- **Commit:** `5b4cfaf88`

**2. [Rule 2 - Fail loud] Combined the paired assertions so both arms are named in one message**
- **Found during:** Task 2 PROOF-01 (R4) and Task 1 N3/N4
- **Issue:** the plan expects R4 to name both the unclassified `hasAnyOwnStrategiesX` and the stale `hasAnyOwnStrategies`, and N3 to name the unmatched select plus the stale exemption. With two sequential `expect` calls only the first was reported.
- **Fix:** collect both lists into one `problems` array and assert once (both-ways reader test and the route-axis exemption test). Because this changed the Task 1 test after its commit, the full N1-N12 and R1-R6 set was re-run on the final file; the transcript above is from that final run.
- **Commit:** `5b4cfaf88`

**3. [Tightening] `authenticated-owner` scope check is bounded to the read's own chain**
- The scope literal must occur between the hit and the next `.from(` call, never past the holder's end (plan: "after the hit in the holder's body"). A later unrelated `.eq("user_id", userId)` in the same function can no longer mask a removed scope. `bodyStart` was added to the `strategiesHolders` result to compute the window. R5 proves it bites.

## Known Stubs

None.

## Threat Flags

None. Test-only change; no new endpoint, auth path or schema surface.

## Self-Check: PASSED

- FOUND: `src/lib/anon-strategies-projection.test.ts` (modified, committed)
- FOUND commit `9be840001`, FOUND commit `5b4cfaf88`
- STATE.md and ROADMAP.md untouched (per the sequential-execution instruction; the orchestrator owns them).
