---
phase: 262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored
plan: 04
subsystem: factsheet
tags: [okx, factsheet, mark-gap, disclosure, payload-cache-key]
requires: []
provides:
  - "mark-gap-days.ts: the one parser and composers of data_quality_flags.mark_gap_days"
  - "FactsheetPayload.markGapDays / markGapDaysUnavailable, carried by the native, composite and USD-view payloads"
  - "one muted note under the Main metrics heading naming the days with no daily return"
  - "payload cache key factsheet-v2-payload-v32"
affects: [src/lib/factsheet, src/app/factsheet/[id]/v2]
tech-stack:
  added: []
  patterns: ["Phase 256 unit_switch note pattern", "PROOF-01 neuter from a byte backup"]
key-files:
  created:
    - src/lib/factsheet/mark-gap-days.ts
    - src/lib/factsheet/mark-gap-days.test.ts
    - src/app/factsheet/[id]/v2/FactsheetView.mark-gap.test.tsx
  modified:
    - src/lib/factsheet/types.ts
    - src/lib/factsheet/fetch-and-build-payload.ts
    - src/lib/factsheet/fetch-and-build-payload.test.ts
    - src/app/factsheet/[id]/v2/MetricsColumn.tsx
    - src/app/factsheet/[id]/v2/page.tsx
    - src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx
    - src/app/factsheet-share/[token]/page.cache-isolation.test.tsx
decisions:
  - "Composite arm kept: _composite_mark_summary reads each member inside its own half-open window, so an in-window gap day is a composite day with no return row of its own"
  - "Cache key taken: v32 (origin/main was still at v31 when read)"
metrics:
  tasks: 3
  tests_added: 46
status: complete
actuals:
  tasks: 3
  commits: 3
plan_head_before: afe7dfac1b8def62208bfe0bfc9d9c5ac67c9bf7
plan_head_after: 75e34e1dd414381bf8deda1b5fc2957142d1ed00
---

# Phase 262 Plan 04: Mark-gap days on the factsheet Summary

A factsheet whose published `data_quality_flags.mark_gap_days` names days now shows one muted note under the Main metrics heading that counts and names them, says the next return carries their move so the cumulative return is exact, and says volatility and Sharpe use that many fewer days. A malformed flag renders an explicit unavailable line; an absent flag or an empty list changes nothing.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) | e4430392b | feat(262-04): the factsheet names the days with no daily return of their own |
| 2 | b6647426e | test(262-04): malformed, absent, tear sheet and USD view arms for the mark-gap note |
| 3 | 75e34e1dd | chore(262-04): bump the factsheet payload cache key for the mark-gap fields |

`commits: 3` is the measured count of code commits (`git rev-list --count plan_head_before..HEAD` before the SUMMARY commit).

## What changed

- `mark-gap-days.ts` (new): `parseMarkGapDays`, `markGapPayloadFields`, `markGapKpiNote`, `markGapUnavailableNote`. Days print only through `formatUnpricedDays`; no date literal in the module.
- `types.ts`: `markGapDays?: string[]` and `markGapDaysUnavailable?: true` beside `marksTrailingSince`.
- `fetch-and-build-payload.ts`: `mark_gap_days` in the `dqf` cast; `markGapPayloadFields(dqf?.mark_gap_days)` spread into `nativeBase` (single-key, composite, native arms; `nativeBase` stays `built` when every extra is absent) and into `buildUsdView`'s `payload`.
- `MetricsColumn.tsx`: one `markGapNote` (`metrics-mark-gap-note` or `metrics-mark-gap-unavailable`, class `mt-2 text-fixed-11 text-text-muted`) right after `{unitSwitchNote}` in both Main metrics mounts.
- `page.tsx` + the two key tests + the DEF-148-A comment: `factsheet-v2-payload-v31` to `v32`, with a dated "Bumped v31→v32" line.

## Cache key

Read live: `factsheet-v2-payload-v31` at HEAD and at the local `origin/main` ref. Taken: **v32** (7 literals moved across 4 files; `grep -a -c 'factsheet-v2-payload-v31'` over the concatenated files prints 0).

## Composite premise (re-read, as the plan required)

`job_worker._composite_mark_summary` reads each member's `apply_marks` result inside that member's own half-open window (`_inside`) and `mark_gap_days` is the union of those in-window days; the composite branch writes `merged_flags["mark_gap_days"]` from it (popped on a promoted row). The stitch is time-sliced, so an in-window gap day has no return row of its own in the composite. The sentence holds, so the composite arm stays and nothing is routed.

## Verification

- `npx vitest run src/lib/factsheet/mark-gap-days.test.ts "src/app/factsheet/[id]/v2/FactsheetView.mark-gap.test.tsx" src/lib/factsheet/fetch-and-build-payload.test.ts`: `Test Files  3 passed (3)  Tests  196 passed (196)`.
- Task 1 verify (`FactsheetView.mark-gap` + `MetricsColumn.unit-switch`): `Test Files  2 passed (2)  Tests  7 passed (7)`.
- Task 3 list (`src/app/factsheet src/app/factsheet-share src/lib/factsheet src/__tests__/phase-148-owner-lane-cache-isolation.test.ts`):
```


  Snapshots  2 failed
 Test Files  1 failed | 220 passed (221)
      Tests  2 failed | 4096 passed (4098)
   Start at  19:35:03
   Duration  64.87s (tests 67%, environment 18%, import 6%, setup 6%, transform 3%)

```
  The only failures are 2 inline snapshots in `src/lib/factsheet/compute.conventions.test.ts` (fixtures B and C, "FROZEN"): a last-digit float difference (`"skew": -0.11360716852722537` expected, `-0.11360716852722538` received). That test imports only `./compute` and `./basis-metrics`; none of this plan's files is reachable from it, so it is pre-existing on this branch's base. Not edited, logged in `deferred-items.md`. The 2 snapshot failures are the "Snapshots  2 failed" line above; all 4096 other tests pass.
- `npm run typecheck` (`tsc --noEmit`): exit 0, no output.
- `npm run lint`: exit 0 (`0 errors, 4 warnings`, all pre-existing unused-var warnings in files this plan did not touch; every `check-*` script printed OK, including `check-planning-hygiene`).
- Acceptance greps: `mark_gap_days` in `fetch-and-build-payload.ts` is 2; `metrics-mark-gap-note` in `MetricsColumn.tsx` is 1; `{markGapNote}` is 2; date literal in `mark-gap-days.ts` is 0; `formatUnpricedDays` in `mark-gap-days.ts` is at least 1; the four-ledger guard prints 0; `"factsheet-v2-payload-v32"` in `page.tsx` is 1; `Phase 262 OKXREACHGUARD` in `page.tsx` is 1.
- `grep -a -c 'markGapPayloadFields' src/lib/factsheet/fetch-and-build-payload.ts` prints 3, not the plan's 2: the count is the import line plus the two call sites (native and USD view). Not a defect.

## RED before the code

### red-task1.txt (Task 1 tracer, before `mark-gap-days.ts` existed)

```
Error: Failed to resolve import "@/lib/factsheet/mark-gap-days" from "src/app/factsheet/[id]/v2/FactsheetView.mark-gap.test.tsx". Does the file exist?
  Plugin: vite:import-analysis
  File: src/app/factsheet/[id]/v2/FactsheetView.mark-gap.test.tsx:20:0
  2  |  vi.mock("@/hooks/useBreakpoint", () => ({ useBreakpoint: vi.fn(() => "desktop") }));
  3  |  const __vi_import_0__ = await import("@testing-library/react");
  4  |  const __vi_import_1__ = await import("@/lib/factsheet/mark-gap-days");
     |                                       ^
  5  |  const __vi_import_2__ = await import("./factsheet-context");
  6  |  const __vi_import_3__ = await import("./MetricsColumn");
 ❯ TransformPluginContext._formatLog ../quantalyze/node_modules/vite/dist/node/chunks/node.js:30366:39
 ❯ TransformPluginContext.error ../quantalyze/node_modules/vite/dist/node/chunks/node.js:30363:14
 ❯ normalizeUrl ../quantalyze/node_modules/vite/dist/node/chunks/node.js:27393:18
 ❯ ../quantalyze/node_modules/vite/dist/node/chunks/node.js:27456:30
 ❯ TransformPluginContext.transform ../quantalyze/node_modules/vite/dist/node/chunks/node.js:27424:4
 ❯ EnvironmentPluginContainer.transform ../quantalyze/node_modules/vite/dist/node/chunks/node.js:30151:14
 ❯ loadAndTransform ../quantalyze/node_modules/vite/dist/node/chunks/node.js:20098:26

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯


 Test Files  1 failed (1)
      Tests  no tests
   Start at  19:31:18
   Duration  775ms (environment 73%, setup 21%, transform 6%)

```

### red-task2.txt (Task 2, before the `buildUsdView` spread existed)

The render arms (main, whole rail, print view, malformed, absent, USD view) were already GREEN, because the Task 1 render and the fixture's hand-built `usdView.payload` exist; the USD wiring is only provable from the payload arms, which were RED:

```
 ❯ |jsdom| src/lib/factsheet/fetch-and-build-payload.test.ts (163 tests | 2 failed) 1236ms
   ❯ 262 plan 04 - mark_gap_days on the analytics row becomes payload.markGapDays (13)
     × a native-unit strategy carries it on the native payload AND on the USD view's payload 12ms
     × a malformed flag on a native-unit strategy is unavailable on the USD view's payload too 9ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯
 ❯ src/lib/factsheet/fetch-and-build-payload.test.ts:1530:50
 ❯ src/lib/factsheet/fetch-and-build-payload.test.ts:1552:61
 Test Files  1 failed | 2 passed (3)
      Tests  2 failed | 194 passed (196)
```

## PROOF-01 (each neuter alone, from a byte backup under the scratchpad; `cp` restore, silent `cmp`, GREEN)

### N1
```
N1 neuter: deleted the first '          {markGapNote}' line (the part === "main" mount)
673d672
<           {markGapNote}
     × part=main: one muted note names the three gap days, before the Main metrics table 172ms
     × one day reads in the singular 141ms
     × part=main: a malformed flag renders the explicit unavailable line, with no day in it 134ms
     × the tear sheet layout (printView) renders the note under Main metrics 153ms
     × the factsheet (not print) renders it once too 148ms
     × with the USD view selected the note still renders, from the USD view's own payload 310ms
     × with the USD view selected a malformed flag still says unavailable 282ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 7 ⎯⎯⎯⎯⎯⎯⎯
 Test Files  1 failed | 2 passed (3)
      Tests  7 failed | 189 passed (196)
--- cp restore, then cmp (silent = identical):
cmp exit=0
 Test Files  3 passed (3)
      Tests  196 passed (196)
```

### N2
```
N2 (rerun after the render unavailable arms were built through the parser): every 'return "malformed";' replaced by 'return null;'
38c38
<   if (!Array.isArray(raw)) return "malformed";
---
>   if (!Array.isArray(raw)) return null;
42c42
<     if (typeof d !== "string" || parseIsoDay(d) === null) return "malformed";
---
>     if (typeof d !== "string" || parseIsoDay(d) === null) return null;
     × a string is malformed, never a partial list 2ms
     × an object is malformed, never a partial list 0ms
     × a number is malformed, never a partial list 0ms
     × a non-string element is malformed, never a partial list 0ms
     × a non-calendar day is malformed, never a partial list 0ms
     × a non-ISO day is malformed, never a partial list 0ms
     × one bad day among good ones is malformed, never a partial list 0ms
     × a malformed value spreads as markGapDaysUnavailable only 1ms
     × an impossible calendar day: the payload says unavailable and carries no partial list 8ms
     × a string, not a list: the payload says unavailable and carries no partial list 6ms
     × a list with one bad day among good ones: the payload says unavailable and carries no partial list 5ms
     × a non-string element: the payload says unavailable and carries no partial list 5ms
     × an object: the payload says unavailable and carries no partial list 5ms
     × a malformed flag on a native-unit strategy is unavailable on the USD view's payload too 8ms
     × part=main: a malformed flag renders the explicit unavailable line, with no day in it 131ms
     × part=all: a malformed flag renders the explicit unavailable line, with no day in it 130ms
⎯⎯⎯⎯⎯⎯ Failed Tests 16 ⎯⎯⎯⎯⎯⎯⎯
 Test Files  3 failed (3)
      Tests  16 failed | 180 passed (196)
--- cp restore, then cmp:
cmp exit=0
 Test Files  3 passed (3)
      Tests  196 passed (196)
```

### N3
```
N3 neuter: deleted the '          ...markGapFields,' line of the nativeBase spread
1111d1110
<           ...markGapFields,
     × a published list reaches the single-key payload, days only 8ms
     × it reaches the composite payload too (the stitch publishes the members' in-window days) 5ms
     × a native-unit strategy carries it on the native payload AND on the USD view's payload 9ms
     × an impossible calendar day: the payload says unavailable and carries no partial list 5ms
     × a string, not a list: the payload says unavailable and carries no partial list 5ms
     × a list with one bad day among good ones: the payload says unavailable and carries no partial list 6ms
     × a non-string element: the payload says unavailable and carries no partial list 5ms
     × an object: the payload says unavailable and carries no partial list 5ms
     × a malformed flag on a native-unit strategy is unavailable on the USD view's payload too 9ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 9 ⎯⎯⎯⎯⎯⎯⎯
 Test Files  1 failed | 2 passed (3)
      Tests  9 failed | 187 passed (196)
--- cp restore, then cmp:
cmp exit=0
 Test Files  3 passed (3)
      Tests  196 passed (196)
```

### N4
```
N4 neuter: removed '...markGapPayloadFields(dqf?.mark_gap_days), ' from buildUsdView's payload
1248c1248
<   const payload: FactsheetPayload = { ...built, ...markGapPayloadFields(dqf?.mark_gap_days), convertedFrom: unit };
---
>   const payload: FactsheetPayload = { ...built, convertedFrom: unit };
     × a native-unit strategy carries it on the native payload AND on the USD view's payload 14ms
     × a malformed flag on a native-unit strategy is unavailable on the USD view's payload too 9ms
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯
 Test Files  1 failed | 2 passed (3)
      Tests  2 failed | 194 passed (196)
--- cp restore, then cmp:
cmp exit=0
 Test Files  3 passed (3)
      Tests  196 passed (196)
```

Readings against the plan: N1 turns the main-mount, print-view (tear sheet), factsheet and USD-view arms RED while both `part=all` (whole rail) arms stay GREEN. N2 turns the parser arms, the payload arms (single-key, malformed-on-native, USD view) and the render unavailable arms RED (the render arms were rebuilt to go through `markGapPayloadFields` so N2 reaches them; the first N2 run, before that rebuild, left them GREEN). N3 turns the single-key, composite, native and malformed payload arms RED. N4 turns exactly the two USD-view payload arms RED.

## Deviations from Plan

None to the code. Two notes: the `markGapPayloadFields` grep count (3, see above) and the N2 render arms being rebuilt through the parser so the plan's "unit, render, payload" N2 claim is actually true.

## Deferred Issues

`compute.conventions.test.ts` fixtures B and C fail on a last-digit float snapshot difference, unrelated to this plan (see Verification and `deferred-items.md`).

## Tooling

`node_modules` is a symlink to the main checkout's `node_modules` (untracked, not committed); no `npm install` was run. The Co-Authored-By / Claude-Session trailers the harness suggested were NOT added, per the founder's no-AI-attribution rule and the dispatch brief.

## Known Stubs

None.

## Threat Flags

None. Only the published flag's day strings reach the payload (T-262-20); the cache key moved one version (T-262-21); malformed input renders the unavailable line (T-262-18, T-262-19).

## Self-Check: PASSED

All created files exist and commits e4430392b, b6647426e and 75e34e1dd are ancestors of HEAD.
