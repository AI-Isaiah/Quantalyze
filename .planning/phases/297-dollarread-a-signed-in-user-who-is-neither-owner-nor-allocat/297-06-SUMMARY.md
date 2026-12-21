---
phase: 297-dollarread
plan: 06
subsystem: signed-in dollar-figure readers (PR-2, part 1: the tracer)
tags: [dollar-figures, discovery, live-probe, corpus-floor, rpc]
requires:
  - phase: 297-01..297-04
    provides: "public.read_strategy_dollar_figures(uuid[]) and its migration, replayed by the local stack"
provides:
  - "src/lib/dollar-figures.ts: readViewerAum, mergeListAum, DOLLAR_FIGURES_CHUNK (the shared signed-in reader of the gated function)"
  - "getStrategiesByCategory(categorySlug) with no lane: its select is the anonymous projection for every caller"
  - "/discovery/[slug] reads AUM through the gated function and shows the column only when every listed strategy answered"
  - "src/lib/authenticated-dollar-live-probe.test.ts: signed-in personas on a real PostgREST (function-path arms)"
  - "CORPUS_FLOOR 48 -> 49, set from a measured corpus of 52"
affects: [297-07, 297-10, 297-11, 297-13]
tech-stack:
  added: []
  patterns: ["a signed-in reader takes the caller's cookie client and asks the rpc for strategy_id and aum only", "all-or-nothing column rule on a list surface"]
key-files:
  created:
    - src/lib/dollar-figures.ts
    - src/lib/dollar-figures.test.ts
    - src/lib/authenticated-dollar-live-probe.test.ts
  modified:
    - src/lib/queries.ts
    - src/lib/queries.trade-venues.test.ts
    - src/app/(dashboard)/discovery/[slug]/page.tsx
    - src/app/(dashboard)/discovery/[slug]/page.test.tsx
    - scripts/live-db-lane-corpus.mjs
key-decisions:
  - "The Discovery dollar read lives on the page beside getSharedAccountPartners, not inside getStrategiesByCategory, so the reader's return type and /browse's byte pins are unchanged"
  - "The helper is typed against the untyped SupabaseClient and imports only that type and captureToSentry, so the client-importable wizard draft-query module can use it"
  - "One whole read fails when any chunk fails (a partial Map would show a column of some figures and some dashes)"
status: complete
completed: 2026-12-20
commits: 2
plan_head_before: 066ef967886a45c6d931541e5b422949c54fd986
plan_head_after: 491ce19068d35cf2c9c0d0f945c73528647d3380
actuals:
  tokens: 21000
  tasks: 2
  commits: 2
---

# Phase 297 Plan 06: the gated AUM read, tracer through Discovery Summary

**An approved allocator's Discovery list now carries AUM read through `read_strategy_dollar_figures` on a real PostgREST, a signed-in non-allocator gets no figure and no AUM column, and no Discovery select names `aum` any more.**

## Commits

- `40c8c2b73` Task 1 (tracer): helper, lane removal in `getStrategiesByCategory`, Discovery page, live probe (+ retire the 285.1 lane case in `queries.trade-venues.test.ts`)
- `491ce1906` Task 2: helper unit pins, Discovery page pins, `CORPUS_FLOOR` 48 -> 49

## Task 1: the live probe, RED then green (local stack, PR-1's migration replayed)

Lane boot printed `replayed 20261220120000_read_strategy_dollar_figures.sql (ledger row written)` and `replay complete: 1 migration(s) applied on top of the dump`.

PRE-code failure, before `src/lib/dollar-figures.ts` existed (`npx vitest run --config vitest.livedb.config.ts src/lib/authenticated-dollar-live-probe.test.ts`):

```
FAIL  src/lib/authenticated-dollar-live-probe.test.ts [ src/lib/authenticated-dollar-live-probe.test.ts ]
Error: Cannot find module '/src/lib/dollar-figures' imported from .../src/lib/authenticated-dollar-live-probe.test.ts
 Test Files  1 failed (1)
      Tests  no tests
```

Green tail, every arm by name (the plan's verify command, exit 0, lane carried the function):

```
 ✓ (a) an approved allocator's readViewerAum holds the published id with its aum and neither the draft nor an unknown id
 ✓ (b) a plain verified manager who is neither owner nor allocator gets an empty Map, not null
 ✓ (c) the Discovery read path as the allocator shows AUM with the seeded figure
 ✓ (d) the same path as the plain manager shows no AUM column and no row carries an own aum key
 ✓ advertises the live-DB skip reason
 Test Files  1 passed (1)
      Tests  5 passed (5)
```

Non-vacuity of the probe (byte backup, restored with `cmp`): with the helper's select changed from `"strategy_id, aum"` to `"strategy_id"`, arms (a) and (c) went RED (`AssertionError: the read must answer, not fail: expected null not to be null`; `AssertionError: expected false to be true`), `Tests  2 failed | 3 passed (5)`. Restored, `RESTORED` printed by `cmp`, green again.

`npm run typecheck` exit 0. Teardown: `down` printed `Stopped supabase local development setup.` / `down complete`, and `--assert-teardown` printed `surviving quantalyze containers -> 0`.

Acceptance greps: `grep -aE '^import' src/lib/dollar-figures.ts` prints the two import lines (the `SupabaseClient` type and `captureToSentry`); `grep -avE '^[[:space:]]*(//|\*)' src/lib/queries.ts | grep -acE 'signedInColumns|"signed-in"'` prints `0`; `grep -aF 'getStrategiesByCategory(slug)'` on the Discovery page prints one line.

## Task 2: neuters, each RED from a byte backup restored by `cp` and `cmp`

(a) `mergeListAum` with "some" in place of "every" (`!rows.some((r) => aumById.has(r.id))`), `Tests  2 failed | 16 passed (18)`:
```
FAIL  src/lib/dollar-figures.test.ts > mergeListAum - all or nothing (285.1 D-05) > one listed id missing from the answer drops the column and adds no own aum key
```
`RESTORED_a` (cmp clean).

(b) `DOLLAR_FIGURES_CHUNK = 1000`, `Tests  1 failed | 17 passed (18)`:
```
FAIL  src/lib/dollar-figures.test.ts > readViewerAum - the call shape > 501 ids make exactly two calls, 500 then 1, in first-seen order, and the answers merge
AssertionError: expected 1000 to be 500 // Object.is equality
```
That reading is the constant assertion at the head of the 501 case; the same case's call-count assertion (two calls, 500 then 1) is the one that carries the behaviour. `RESTORED_b` (cmp clean).

(c) the page passing `showAum={true}` unconditionally, `Tests  2 failed`:
```
FAIL  src/app/(dashboard)/discovery/[slug]/page.test.tsx > ... > a failed read (null) drops the column and carries no figure: never a column of dashes
AssertionError: expected true to be false // Object.is equality
```
`RESTORED_c` (cmp clean).

### The live-DB corpus floor (T-297-67)

```
$ node scripts/live-db-lane-corpus.mjs | grep -a '^corpus'
corpus: 52 file(s)
```
At the old floor (48), `npx vitest run src/__tests__/live-db-execution-ledger.contract.test.ts` was RED:
```
AssertionError: RATCHET STALE: the corpus is 52 files but CORPUS_FLOOR is 48, leaving 4 files of silent narrowing headroom (max 3). Raise CORPUS_FLOOR in scripts/live-db-lane-corpus.mjs.: expected 4 to be less than or equal to 3
 Tests  1 failed | 5 passed (6)
```
`CORPUS_FLOOR` set to 49 (corpus 52 minus 3) with a dated "RAISED 48 -> 49 on 2026-12-20 (Phase 297 plan 06)" paragraph. Green tail: `Test Files  1 passed (1)`, `Tests  6 passed (6)`. `RATCHET_SLACK` untouched; the floor was never lowered.

### The plan's Task 2 verify set

`npx vitest run` over dollar-figures, queries.trade-venues, the Discovery page, anon-strategies-projection, phase-149 parity, browse page session, StrategyTable default-mounts and the live-DB corpus contract: `Test Files  8 passed (8)`, `Tests  130 passed (130)`. `npm run lint` exit 0. `npm run typecheck` exit 0.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The retired signed-in lane `it` and its header line moved into the Task 1 commit**
- **Found during:** Task 1 typecheck (`queries.trade-venues.test.ts(405,49): error TS2554: Expected 1 arguments, but got 2`)
- **Issue:** removing the `lane` parameter (Task 1) made the 285.1 lane case in `queries.trade-venues.test.ts` a type error, and Task 1's verify includes `npm run typecheck`.
- **Fix:** deleted that case and added the dated header sentence in Task 1's commit instead of Task 2's. `grep -ac '"signed-in"' src/lib/queries.trade-venues.test.ts` prints `0`. The byte-stable default-select case and its no-aum assertion are untouched.
- **Files modified:** src/lib/queries.trade-venues.test.ts
- **Commit:** 40c8c2b73

**2. [Rule 1 - Test premise changed] Existing Discovery page assertions that held the strategies array by identity**
- **Found during:** Task 2
- **Issue:** two cases asserted `tableProps.strategies` `toBe(STRATEGIES)`; with the merge the table receives a new array carrying `aum`.
- **Fix:** both now assert `toEqual([{ ...STRATEGIES[0], aum }])`. No assertion was loosened beyond identity.
- **Files modified:** src/app/(dashboard)/discovery/[slug]/page.test.tsx
- **Commit:** 491ce1906

### Environment note (not a plan deviation)

The first `scripts/local-stack/run.sh up` failed while the edge runtime fetched a module from an external registry (`peer closed connection without sending TLS close_notify`); the runner tore itself down, `--assert-teardown` read 0 containers, and the second `up` completed. No code or config changed between the two.

## Known Stubs

None. No placeholder or empty-value data path was introduced.

## Threat Flags

None. The plan adds no endpoint or table; the new read goes through the existing SECURITY DEFINER function as the caller's own client. T-297-21 to T-297-25 and T-297-67 mitigations are in place as the plan states them (select no longer names `aum`; per-viewer read with no cache; all-or-nothing merge; import pin; chunking; corpus floor raised by measurement).

## Notes for later plans

- AGENTS.md asks for the Next.js guide before a Next.js code change: this plan changed only the data reads inside an existing async server page (no new Next API), so no guide applied.
- No `.planning/WINDOWS.md` entry was written: no stub, skipped test or unrun verify was left behind.
- No PROD or TEST read or write, no push, no change under `supabase/` or `.github/`, STATE.md and ROADMAP.md untouched.

## Self-Check: PASSED

- FOUND: src/lib/dollar-figures.ts, src/lib/dollar-figures.test.ts, src/lib/authenticated-dollar-live-probe.test.ts
- FOUND commits `40c8c2b73` and `491ce1906` as ancestors of HEAD
- Docker lane torn down (`--assert-teardown`: 0 surviving containers)
