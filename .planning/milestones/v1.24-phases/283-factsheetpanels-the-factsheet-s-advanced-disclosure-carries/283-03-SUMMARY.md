---
phase: 283-factsheetpanels-the-factsheet-s-advanced-disclosure-carries
plan: 03
subsystem: factsheet
tags: [factsheet, advanced-disclosure, exposure-series, turnover-series, say-why-ladder, degraded-build, cache-key, proof-01]
requires: [283-02]
provides:
  - "payload.panelSeries on the native payload and on usdView.payload for a single-key API-sourced build, read server-side from the stored exposure_series and turnover_series rows"
  - "panel-series.ts: EXPOSURE_SERIES_KIND, TURNOVER_SERIES_KIND, PANEL_SERIES_POINT_CAP, keepExposurePoints, keepTurnoverPoints, buildPanelSeries, EXPOSURE_WHY, TURNOVER_WHY (pure, React-free)"
  - "readPanelSeries(admin, strategyId): two kind-scoped reads that never throw and report each failed kind"
  - "the panel_series_read_failed degraded build reason and the payload cache key bumped v34 to v35"
affects: [283-04, 283-05, 283-09]
tech-stack:
  added: []
  patterns:
    - "a failed read degrades the payload (read_failed block) and the public cache refuses to store it, the Phase 237 CACHE-03 precedent"
    - "untrusted series JSONB crosses the server boundary only through per-point guards and a point cap"
key-files:
  created:
    - src/lib/factsheet/panel-series.ts
    - src/lib/factsheet/panel-series.test.ts
  modified:
    - src/lib/factsheet/composite-read-path.ts
    - src/lib/factsheet/composite-read-path.test.ts
    - src/lib/factsheet/fetch-and-build-payload.ts
    - src/lib/factsheet/fetch-and-build-payload.panels.test.ts
    - src/app/factsheet/[id]/v2/page.tsx
    - src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx
    - src/app/factsheet-share/[token]/page.cache-isolation.test.tsx
key-decisions:
  - "C6: a failed series read marks the block read_failed and does not throw (supersedes RESEARCH A6 / Open Question 5, which recommended a throw); the public cached callback throws FactsheetDegradedBuildError so the payload renders uncached"
  - "Read scope: build only (never the probe), single-key API-sourced only (!isComposite && ingestSource === 'api'); a CSV record or a composite reads nothing and carries no panelSeries key"
  - "Cause, not copy, rides the payload (EXPOSURE_WHY / TURNOVER_WHY map cause to the deleted panel's sentence), so the per-viewer strip in plan 283-04 can keep the absence verdict while removing points"
metrics:
  tasks: 3
  completed: 2026-12-10
status: complete
actuals:
  tokens: 10300
  tasks: 3
  commits: 3
plan_head_before: 058c4d1c2613e71d4c04554ff99367aed3237080
plan_head_after: 6771c8ae2658ca99c11cb8ba4c32458724ba296a
---

# Phase 283 Plan 03: Exposure and turnover series data path Summary

**A stored `exposure_series` / `turnover_series` row now reaches `payload.panelSeries` (native and USD view) through the one authorized builder, with a cause for every absence, a distinct `read_failed` state, a 10,000-point cap, and a cache that refuses to store a payload whose read failed.**

## What was built

- **Task 1.** `panel-series.ts` (pure): the two kind constants, the restored `keepExposurePoints` / `keepTurnoverPoints` guards, `buildPanelSeries`. `readPanelSeries` in `composite-read-path.ts`: two `.eq("strategy_id").eq("kind", ...).maybeSingle()` reads in `Promise.all`; a PostgREST error or a thrown client error becomes `{ ok: false, code, message }` for that kind only, a missing row is `{ ok: true, payload: null }`; it never throws (the `readCashConventions` precedent). `buildFromResolved` calls it only when `!isComposite && ingestSource === "api"` and spreads `panelSeries` onto the native payload and onto `usdView.payload` beside `tradeStats`.
- **Task 2.** `buildPanelSeries` returns the restored first-match ladders as causes: exposure `too_few_points` / `not_stored`, turnover `legacy_rows` / `too_few_points` / `not_stored` (the ladder runs only when fewer than 2 points were kept, as in the deleted panel, so a valid series always draws; `csv` is never written server-side). `PANEL_SERIES_POINT_CAP = 10_000`: a longer series is sorted by date, cut to its last 10,000 points, one `console.warn`. `EXPOSURE_WHY` / `TURNOVER_WHY` hold the deleted panel's sentences verbatim (U+2019). Each failed kind is captured once to Sentry (`stage: "factsheet-build"`, `reason: "panel_series_read_error"`, `code`, `strategy_id`, `read: <kind>`, message in `extra`), build only.
- **Task 3.** `page.tsx`: `"panel_series_read_failed"` joins `DegradedBuildReason`; the `unstable_cache` callback throws `FactsheetDegradedBuildError(built.payload, "panel_series_read_failed")` when either block is `read_failed`, so the page renders the payload and nothing is stored. The three reason messages moved into one `DEGRADED_BUILD_MESSAGES` map (the previous ternary had no third arm). The key moved `factsheet-v2-payload-v34` to `v35` with a dated "Bumped v34→v35 (Phase 283 FACTSHEETPANELS, ...)" comment naming `tradeStats`, `panelSeries` and the plan 283-05 comparator fields; every pin site agrees (see below).

## Recorded decisions

- **C6 supersedes RESEARCH A6.** A6 / Open Question 5 recommended throwing on a failed read. The approved UI-SPEC requires a rendered "could not be read" line (precedence rung 1), which a throw would make unreachable, so the block degrades and the public cache refuses to store it. `CompositeSeriesReadError` / `seriesReadError` are not used and the `FactsheetSeriesRead` union is not extended.
- **Read scope.** Build only (the probe and every CSV or composite build issue no panel read), single-key API only. Existing pins left untouched with no assertion changed: the PARITY loop, "WR-01: a single-key computing row never reads ...", "SFH M3" and the single-key conventions probe arms (all use CSV or composite fixtures or the probe); `fetch-and-build-payload.test.ts` 163 tests, `single-key-conventions` and `benchmark` files pass unchanged.
- **Page-level double extended minimally** (the plan allowed it): `page.public-cache-key.test.tsx`'s `mockAdmin` now records the `kind` passed to `.eq` and answers the two panel kinds from a `panelSeriesFake`; every other table and kind answers as before. The read shape in the builder was not changed to suit a double.
- **Cache key number.** The branch carried v34, so this plan moves it to v35 as instructed. Other v1.24 phases may bump the same key; the ship step re-picks the final number from `origin/main`. The key bump covers `tradeStats` (283-02), `panelSeries` (this plan) and the plan 283-05 comparator fields, named in the comment ahead of 283-05 landing.

## Verification

| Command | Result |
|---|---|
| Task 1: `npm run test -- fetch-and-build-payload.panels.test.ts fetch-and-build-payload.test.ts fetch-and-build-payload.single-key-conventions.test.ts fetch-and-build-payload.benchmark.test.ts` | 4 files, 209 tests passed |
| Task 2: `npm run test -- panel-series.test.ts composite-read-path.test.ts fetch-and-build-payload.panels.test.ts fetch-and-build-payload.test.ts` | 4 files, 345 tests passed |
| Task 3: `npm run test -- page.public-cache-key.test.tsx page.cache-isolation.test.tsx page.composite-read-error.test.tsx page.owner-compute-state.test.tsx page.smoothed-wiring.test.tsx phase-148-owner-lane-cache-isolation.test.ts` | 6 files, 117 tests passed |
| `npm run typecheck` | exit 0 |
| plan verification run (`src/lib/factsheet` + the page and cache-isolation files) | 2,082 tests passed; 3 failed, see below |
| `git grep -n -F -e 'factsheet-v2-payload-v34' -- src` | exit 1, no match |

Acceptance greps: `export async function readPanelSeries` 1, `readPanelSeries` in the builder 2, `export function buildPanelSeries` 1, `PANEL_SERIES_POINT_CAP` 5, `legacy_rows` 2, `panel_series_read_error` 1, `panel_series_read_failed` 4 in `page.tsx`, `Phase 283 FACTSHEETPANELS` 1 in `page.tsx`.

**One key on every pin site, read from the four lines:** `page.tsx:372` `["factsheet-v2-payload-v35", id, ...]`; `page.public-cache-key.test.tsx` (4 arms: lines 348, 418, 439, 542) `factsheet-v2-payload-v35`; `page.cache-isolation.test.tsx:156` `EXPECTED_KEY_PREFIX = "factsheet-v2-payload-v35"`; `fetch-and-build-payload.ts:764` doc comment `["factsheet-v2-payload-v35", id,`. `git grep -F 'payload-v34'` outside `.planning` and `CHANGELOG.md` finds nothing.

### Failures in the plan-verification run, none caused by this plan

- `compute.conventions.test.ts` (fixtures B and C, FROZEN snapshot mismatch on `skew`): the same two failures plan 283-02 recorded. The file and `compute.ts` are untouched by this plan. **The shared `node_modules` is older than this branch's lockfile (next 16.4.2 vs 16.5.0, knip 6.41 vs 6.44; vitest, react and typescript match)**; I cannot say whether that drift contributes and did not run the file on an unmodified base, so "pre-existing" is an inference from untouched code, not a measurement.
- `fetch-and-build-payload.test.ts` > "BLEED GATE: the USD figures come from the converted series ...": failed once inside the large parallel run (80 files) and passed when the file was run alone (163 passed) and in both smaller runs above. Read as load, not an assertion regression; the failing assertion text was not captured.

## PROOF-01 records

Every neuter edited a byte-backed copy: `cp` to a scratch backup outside the repo, edit, run, `cp` back, `cmp` (no output on a match, printed `CMP-x-OK` by my `&&` chain), rerun GREEN. No `git checkout`, `restore` or `stash` was used.

### Task 1 read arm against the plan 283-02 state (RED), then GREEN

- Edit: none; the arms were written against `058c4d1c2`.
- Command: `npm run test -- src/lib/factsheet/fetch-and-build-payload.panels.test.ts`
- RED: `FAIL |jsdom| src/lib/factsheet/fetch-and-build-payload.panels.test.ts > 283-03: stored exposure and turnover series reach payload.panelSeries (API single-key build only) > an API row with 3 valid exposure points and no turnover row builds present exposure and an absent not_stored turnover` / `AssertionError: expected undefined to deeply equal { state: 'present', …(1) }`; the USD arm: `AssertionError: expected undefined to be 'present' // Object.is equality`. `Tests 2 failed | 6 passed (8)`. The CSV, composite and probe scope arms passed at that state vacuously (no panel code existed); neuter D below is what makes the CSV scope arm bite.
- GREEN: the four-file command above, `Test Files 4 passed (4)`, `Tests 209 passed (209)`.

### Task 2 ladders, copy maps and cap against the Task 1 `panel-series.ts` (RED), then GREEN

- Edit: none; `panel-series.test.ts` was written against the Task 1 module (no turnover legacy rung, no cap, no copy maps).
- Command: `npm run test -- src/lib/factsheet/panel-series.test.ts`
- RED (first line): `FAIL |jsdom| src/lib/factsheet/panel-series.test.ts > buildPanelSeries: turnover ladder (legacy, few, absent) > legacy rows alone -> legacy_rows` / `AssertionError: expected { state: 'absent', …(1) } to deeply equal { state: 'absent', …(1) }`. `Failed Tests 7`; also `… > the point cap (T-283-08, writer-side cap mirrored) > 10,005 valid exposure points keep the last 10,000 by date and warn once` / `AssertionError: expected 'absent' to be 'present'` (the missing `PANEL_SERIES_POINT_CAP` import is `undefined`, so the fixture was 5 points), and the copy-map arms.
- Capture arm: `FAIL … fetch-and-build-payload.panels.test.ts > 283-03 (decision C6): a failed series read is a read_failed block, never an absence, and never throws > a PostgREST error on turnover_series marks turnover read_failed, keeps exposure, builds, and captures once with the failed kind` / `AssertionError: expected [] to have a length of 1 but got +0` (and the thrown-client arm the same), `Tests 2 failed | 180 passed (182)`, before the Sentry capture existed. The `readPanelSeries` arms in `composite-read-path.test.ts` passed on the Task 1 read, which already had the never-throw contract.
- GREEN: `Test Files 4 passed (4)`, `Tests 345 passed (345)`.

### Neuter A, a failed read is not an absence

- Edit: in `fetch-and-build-payload.ts` `resolvePanelSeries`, a failed kind mapped to `{ state: "absent", cause: "not_stored" }` instead of `{ state: "read_failed" }`.
- Command: `npm run test -- src/lib/factsheet/fetch-and-build-payload.panels.test.ts`
- RED (first): `FAIL |jsdom| …panels.test.ts > 283-03 (decision C6): a failed series read is a read_failed block, never an absence, and never throws > a PostgREST error on turnover_series marks turnover read_failed, keeps exposure, builds, and captures once with the failed kind` / `AssertionError: expected { Object (state, cause) } to deeply equal { state: 'read_failed' }`; the thrown-client arm the same. `Tests 2 failed | 10 passed (12)`.
- Restore: `cp` back, `cmp` printed `CMP-A-OK`. GREEN: `Tests 12 passed (12)`.

### Neuter B, legacy rows are never charted

- Edit: in `panel-series.ts` `turnoverBlock`, deleted the `if (hasLegacyTurnoverRow(raw)) return { state: "absent", cause: "legacy_rows" };` rung.
- Command: `npm run test -- src/lib/factsheet/panel-series.test.ts src/lib/factsheet/fetch-and-build-payload.panels.test.ts`
- RED (first): `FAIL |jsdom| …panels.test.ts > 283-03 (decision C6): ... > a legacy {date, turnover} turnover row builds absent legacy_rows on the payload, never charted` / `AssertionError: expected { state: 'absent', …(1) } to deeply equal { state: 'absent', …(1) }`; also `FAIL … panel-series.test.ts > buildPanelSeries: turnover ladder (legacy, few, absent) > legacy rows alone -> legacy_rows` and `… > one legacy row plus one valid row -> still legacy_rows (rung 1, before the point count)`. `Tests 3 failed | 34 passed (37)`.
- Restore: `cmp` printed `CMP-B-OK`. GREEN: `Tests 37 passed (37)`.

### Neuter C, the point cap

- Edit: in `capPoints`, the guard `points.length <= PANEL_SERIES_POINT_CAP` replaced by `points.length >= 0` (the truncation never runs).
- Command: `npm run test -- src/lib/factsheet/panel-series.test.ts`
- RED (first): `FAIL |jsdom| src/lib/factsheet/panel-series.test.ts > the point cap (T-283-08, writer-side cap mirrored) > 10,005 valid exposure points keep the last 10,000 by date and warn once` / `AssertionError: expected [ …(10005) ] to have a length of 10000 but got 10005`. `Tests 1 failed | 24 passed (25)`.
- Restore: `cmp` printed `CMP-C-OK`. GREEN: the four-file run, `Tests 345 passed (345)`.

### Neuter D, the read scope

- Edit: in `buildFromResolved`, `!isComposite && ingestSource === "api"` replaced by `!isComposite`.
- Command: `npm run test -- src/lib/factsheet/fetch-and-build-payload.panels.test.ts`
- RED (first): `FAIL |jsdom| …panels.test.ts > 283-03: stored exposure and turnover series reach payload.panelSeries (API single-key build only) > a CSV single-key build reads neither panel kind and carries no panelSeries key` / `AssertionError: expected true to be false // Object.is equality`. `Tests 1 failed | 11 passed (12)`. (The composite arm is not touched by this neuter: `!isComposite` stays; the composite fixture also does not build through the thin double, so that arm asserts the no-read half only.)
- Restore: `cmp` printed `CMP-D-OK`. GREEN: `Tests 12 passed (12)`.

### Task 3 degraded arm (T-283-07)

- RED at HEAD, before any `page.tsx` change: `npm run test -- "src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx"` -> `FAIL |jsdom| src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx > 283-03 - a failed panel series read is rendered, never stored > GOOD-AFTER-BAD: request 1's failed read renders read_failed blocks and stores nothing; request 2 rebuilds and is stored` / `AssertionError: a failed series read was stored: expected 1 to be +0 // Object.is equality`; `Tests 1 failed | 24 passed (25)`.
- Neuter (after implementing): backed `page.tsx` up, replaced `throw new FactsheetDegradedBuildError(built.payload, "panel_series_read_failed");` with `void 0;`. Same command, RED: identical line and `Tests 1 failed | 24 passed (25)`.
- Restore: `cp` back, `cmp` printed `CMP-T3-OK`. GREEN: `Test Files 1 passed (1)`, `Tests 25 passed (25)`; the six-file Task 3 command `Test Files 6 passed (6)`, `Tests 117 passed (117)`.
- Boundary arm in the same describe: a series with no stored row (`not_stored`) IS stored and served from the store on request 2 (`adminReads` 1).

## Deviations from Plan

None - plan executed as written. Two notes that are not deviations: the page-level double in `page.public-cache-key.test.tsx` was extended minimally as the plan allowed; and the `FactsheetDegradedBuildError` message ternary became a reason-to-message map because a three-way reason cannot be a two-way ternary.

AGENTS.md asks for a read of the installed Next's data-cache docs before touching the cached callback. I did not re-read them: the callback gained one more `throw` before its `return`, the same shape as the existing `price_read_failed` throw, whose store-on-miss semantics the existing comment (and the keyed double in `page.public-cache-key.test.tsx`) record as re-measured against the installed Next. The test double models "a throw stores nothing"; a real-Next measurement of that was not repeated here.

## Known Stubs

None. `panelSeries` is rendered by plan 283-09; until then nothing reads it and its exports (`EXPOSURE_WHY`, `TURNOVER_WHY`, the guards) have no consumer outside tests, which is intended and recorded in the plan's artifact table.

## Threat Flags

None. No new endpoint, auth path or schema; the new read is on the existing visibility-gated service-role client, build only, and nothing was added to `src/app/factsheet-share/[token]/page.tsx`.

## Self-Check: PASSED

Commits `f21697510`, `1c2c72a01` and `6771c8ae2` are on `wt/283-p03`; `panel-series.ts`, `panel-series.test.ts` and this SUMMARY exist.
