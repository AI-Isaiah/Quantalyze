---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
plan: 05
subsystem: holdings
tags: [EXPO-01, EXPO-04, holdings, per-key-exposure, emptyReadKeyIds]
requires: ["292-04"]
provides:
  - fetchLatestHoldingsPerKey(...).emptyReadKeyIds (dashboard mode; [] in scenario mode)
  - derivePhase07Fields trailing parameter emptyReadKeyIds and MyAllocationDashboardPayload.emptyReadKeyIds?
  - longShortOf(snapshot)
  - keyExposureRows({ holdings, apiKeys, emptyReadKeyIds }), keyExposureTotals(snapshot), KeyExposureRow
  - KeyExposureTable ({ rows, totals })
affects: [292-07, 292-09, 292-10]
tech-stack:
  added: []
  patterns: ["one shared long/short rule for the card and the per-key table", "display-only read signal from evidence the reader already holds"]
key-files:
  created:
    - src/app/(dashboard)/allocations/lib/key-exposure.ts
    - src/app/(dashboard)/allocations/lib/key-exposure.test.ts
    - src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.tsx
    - src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.test.tsx
  modified:
    - src/lib/latest-holdings-per-key.ts
    - src/lib/latest-holdings-per-key.test.ts
    - src/lib/queries.ts
    - src/app/(dashboard)/allocations/lib/exposure-snapshot.ts
    - src/app/(dashboard)/allocations/widgets/positions/ExposureByClass.tsx
decisions:
  - "emptyReadKeyIds is an empty read only for a clean poll that read exactly zero rows (same-day branch, or later-clean-poll branch with row_count 0), and only at the key's account's newest reading day"
  - "Total row prints the combined card's own figures via keyExposureTotals, never a re-sum"
  - "A key absent from apiKeys keeps its row (columns still sum to the card) with label null; the cell prints the venue and the shipped UNKNOWN_KEY_STATUS_ROW_LABEL"
metrics:
  duration: "one session under heavy machine load (load average 19 to 26)"
  completed: 2026-12-21
status: complete
commits: 4
plan_head_before: 7bce495a559dd4ee3dd14930c879955b42f8ece9
plan_head_after: af3a139e4c32b43545e16f78a88990a61d0bdd62
actuals:
  tokens: 14600
  tasks: 3
  commits: 4
---

# Phase 292 Plan 05: Exposure by key (data and component) Summary

A key whose newest clean poll read no positions now reaches the per-key rows as `$0`, each per-key column sums exactly to the combined card through one shared `longShortOf`, and `KeyExposureTable` prints the rows with a Total row that is the card's own figures. Nothing is mounted yet (292-07 mounts it).

`commits: 4` is the count measured before this SUMMARY's own commit (three task commits plus one comment-only follow-up). `plan_head_after` is the last code commit. `actuals.tokens` is chars/4 over the realized diff (58,405 chars, including tests).

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `1321d21d7` | `emptyReadKeyIds` from the reader, the derive's trailing parameter and payload field, `keyExposureRows`, reader and tracer arms |
| 2 | `1a68b15ce` | `longShortOf` extracted from `ExposureByClass`, `keyExposureTotals`, integer-dollar sum arms |
| 3 | `4e96880a9` | `KeyExposureTable` and its arms |
| 3 (follow-up) | `af3a139e4` | the docblock no longer names the held Capital column, so the plan's `grep -c Capital` gate reads 0 |

## What changed

- `latest-holdings-per-key.ts`: each key's step-2 reading records `emptyRead` (true only for the same-day clean-empty branch, or the later-clean-poll branch whose event has `row_count` exactly 0 via `cleanEmptyPollDay`). `emptyReadKeyIds` keeps the keys whose `emptyRead` reading day equals their account's `newestByAccount`. Every return carries the field, `[]` on the error and empty-book returns. In the scenario mode the audit reads are stubbed, so no branch can fire and the list is `[]` by construction. `newestByAccount`, `toRead`, `partialReads` and `accountByKey` are untouched.
- `queries.ts`: `derivePhase07Fields(..., emptyReadKeyIds = [])` as the new trailing defaulted parameter, in its `Pick` and return as a copied array, `emptyReadKeyIds?: string[]` on the payload type, and `getMyAllocationDashboard` passes `phase07HoldingsRes.emptyReadKeyIds`.
- `exposure-snapshot.ts`: `longShortOf(snapshot)`, the two reduces moved verbatim from `ExposureByClass`, which now calls it (rendered output unchanged; `ExposureByClass.test.tsx` is byte-unchanged and green).
- `key-exposure.ts` (new): per-key rows through `exposureSnapshotFromHoldings` and `longShortOf`, `$0` rows for live empty-read keys that hold no row, labels via `apiKeyLabelById`, label-ascending sort with null labels last then by id; `keyExposureTotals`. Type-only payload imports, no Supabase client.
- `KeyExposureTable.tsx` (new): `<h4>` eyebrow, `ResponsiveTable label="Exposure by key"`, six `scope="col"` headers (no Capital), Geist Mono tabular-nums figures in `text-text-primary` through `formatUsd`, `<tfoot>` with `<th scope="row">Total</th>`. Renders null for no rows.

## Step 0 and baselines

- `npm ci` was not run (the plan worktree symlinks a fresh `npm ci` install of the phase branch's lockfile; the task prompt forbids it). `node scripts/verify-plan-anchors.mjs` on this plan, run at the end: `claims: 16 checked`, `OK: 1 plan file(s), no stale claims.`, exit 0.
- HEAD baseline of the plan's reader command, taken from the RED runs (before any production edit): the reader file failed 21 of 100 tests (16 re-pinned whole-object expectations plus the 5 new arms), the tracer file failed to load (`Failed to resolve import "./key-exposure"`). There was no clean pre-plan run to diff against; the end state below is the gate.
- AGENTS.md: no Next API is used (plain React and pure TS). `node_modules/next/dist/docs/` was listed (`app`, `architecture`, `community`, `pages`, `index.md`, `llms.txt`, `messages`) and nothing in it was needed.

## Verification at the end state

- Task 1 command (3 files): 118 tests passed. Task 2 command (3 files): 44 passed. Task 3 command: `KeyExposureTable.test.tsx` 8 passed.
- Final combined run of the six touched test files: 167 of 169 passed under load average 25; the two that failed, `renders the eyebrow and the six headers` (9.4 s) and `gives the bar container role=img and a 1-decimal aria-label` (5.3 s), exceeded the 5 s default timeout. Re-run once alone with `--testTimeout=90000`: 2 files, 26 tests passed.
- `npx tsc --noEmit`: exit 0, no output (run at the end of Task 3, before the comment-only follow-up).
- `npm run lint` (eslint over `src/` plus the five check scripts): exit 0.
- Acceptance greps: `emptyReadKeyIds` is 7 in the reader and 7 in `queries.ts`; `longShortOf` is 1 in `exposure-snapshot.ts` and 2 in `ExposureByClass.tsx`; `toBeCloseTo` is 0 in `key-exposure.test.ts`; `scope="row"` is 1 and `Capital` is 0 in `KeyExposureTable.tsx`. The scenario contract files and `ExposureByClass.test.tsx` are byte-unchanged against the merge base (`git diff --quiet` exit 0).
- Plan-level `npx vitest run src/lib "src/app/(dashboard)/allocations" src/app/api/allocator/scenario`: 539 files, 12,757 tests. First pass under load: 37 files and 77 tests failed, all 5 s default timeouts and 1 s `findBy` timeouts. Re-run of those 37 files with `--testTimeout=90000 --maxWorkers=3`: 33 passed, 4 files (7 tests) still failed. Those 4 files (`AllocationsTabs.connect-key-predicate`, `AllocationsTabs.scenario-state-preservation`, `RiskTabPanel.book-series`, `ContributionWizardOverlay`) were then run once alone with the four source files this plan edited swapped for their merge-base versions (byte backups, restored and `cmp`-checked): the same 4 files still failed (8 tests). They fail without this plan's changes, so they are load flakes, not regressions. `upstash-ratelimit.pin.test.ts`, the one failing file recorded by 292-04, was not in the failed list this time.

## PROOF-01 records

Backups under `/private/tmp/claude-501/s/552213121432/scratchpad/292-p05/` (`lhpk.bak`, `ke.bak`, `es.bak`, `ket.bak`). Each neuter: edit a byte copy's original in place, run, record RED, `cp` the backup back, `cmp` (all printed `CMP_OK`), GREEN.

Task 1, `npx vitest run src/lib/latest-holdings-per-key.test.ts` (100 tests):
- **N5-A** (reader, branch (b) uses `cleanPollDay` instead of `cleanEmptyPollDay`). RED: `× WR-02 not-worse: a clean poll that wrote rows the key no longer owns does not bring back its older rows`, `× only a clean poll that read zero rows is an empty read`, `× the scenario mode returns no empty-read keys`, `Tests  3 failed | 97 passed (100)`. Restored, `CMP_OK`. GREEN: `Tests  100 passed (100)`.
- **N5-B** (reader, drop the `reading.day === newestByAccount.get(...)` condition). RED: `× a superseded key is not an empty read`, `Tests  1 failed | 99 passed (100)`. Restored, `CMP_OK`.
- **N5-C** (reader, `const auditEvidence = true;`, bypassing the scenario stub). RED: `× issues no audit_log read at all`, `× KNOWN LIMIT: a newer clean empty poll supersedes the key's rows on the dashboard (default) and cannot in the commit's mode`, `× KNOWN LIMIT, same day (D-02): ...`, `× names no partial read even when a partial poll event wrote the rows' day`, `× the scenario mode returns no empty-read keys`, `Tests  5 failed | 95 passed (100)`. Restored, `CMP_OK`. GREEN: `Tests  100 passed (100)`.

Task 2, `npx vitest run key-exposure.test.ts exposure-snapshot.test.ts ExposureByClass.test.tsx` (44 tests; N5-D was run on `key-exposure.test.ts` alone, 15 tests):
- **N5-D** (`keyExposureRows`: the last group's Short is 0). First attempt left the plan's "skip the last group" green because the last group in my fixture was the MT5 key, whose Short is already 0, so the fixture was reordered (key-Y, the one holding the short, now last) and the neuter re-run. RED: `× each column's sum equals the combined card`, `× each key's own cells are the card's rule over that key's rows`, `Tests  2 failed | 13 passed (15)`. Restored, `CMP_OK`. GREEN: `Tests  44 passed (44)` across the three files.
- **N5-E** (admit departed keys: `isCounted` returns true and the empty-read branch drops its `isLiveKey` check). RED: `× a departed key has no row`, `Tests  1 failed | 43 passed (44)`. Restored, `CMP_OK`. Run before the fixture reorder; the arm does not depend on fixture order.
- **N5-F** (`longShortOf`: flip the sign test of the Long reduce, `> 0` to `< 0`). First RED line is from the card's own test: `× renders GROSS/NET/LONG/SHORT in whole dollars for a hedged book with a 'net long' caption` (`ExposureByClass.test.tsx`), then `× renders '-$200,000' + 'net short' when the book is net short`, and the sum arms `× each column's sum equals the combined card`, `× long is the positive signed values, short the magnitude of the negative ones`; `Tests  8 failed | 36 passed (44)`. Restored, `CMP_OK`.
- **N5-I** (`keyExposureRows` skips rows whose venue is `mt5`). RED: `× each column's sum equals the combined card`, `× each key's own cells are the card's rule over that key's rows`, `× an MT5 key's Gross cell is its Holdings row`, `Tests  3 failed | 41 passed (44)`. Restored, `CMP_OK`.
- **N5-J** (skips rows whose venue is `deribit`). RED: `× a Deribit key's rows are a normal row`, `Tests  1 failed | 43 passed (44)`. Restored, `CMP_OK`.
- **N5-K** (`keyExposureTotals(null)` returns null for Gross, Net, Long, Short). RED: `× keyExposureTotals(null) is the zero-position book`, `Tests  1 failed | 43 passed (44)`. Restored, `CMP_OK`. GREEN: `Tests  44 passed (44)`.
- N5-E, N5-I, N5-J and N5-K were run before the fixture reorder in this task's test file, which changed no arm they rely on.

Task 3, `npx vitest run KeyExposureTable.test.tsx` (8 tests):
- **N5-G** (Total row prints a sum of the rows: `formatUsd(rows.reduce(...))`). RED: `× the Total row prints the card's figures, not a sum of the rows`, `Tests  1 failed | 7 passed (8)`. Restored, `CMP_OK`.
- **N5-H** (null-label Key cell prints `r.apiKeyId`). RED: `× a null-label row shows the venue and the shipped unknown-status caption, never the id`, `Tests  1 failed | 7 passed (8)`. Restored, `CMP_OK`. GREEN: `Tests  8 passed (8)`.

Step 1 RED records (pre-implementation): reader `Tests  21 failed | 79 passed (100)`; tracer file `Error: Failed to resolve import "./key-exposure"`; Task 2 arms `× each column's sum equals the combined card`, `× is the card's own figures, never a re-sum`, `× keyExposureTotals(null) is the zero-position book`, `× long is the positive signed values, short the magnitude of the negative ones` (`TypeError: longShortOf is not a function`, `TypeError: keyExposureTotals is not a function`), `Tests  4 failed | 11 passed (15)`; Task 3 `Failed to resolve import "./KeyExposureTable"`.

## Founder copy questions (reported, not invented)

PR-C does not merge until COPY-Q1, COPY-Q2 and COPY-Q3 (292-06) are answered. The phase agent asks them at PR-C time, before PR-C is opened. If the founder supplies a different string, it is applied in PR-C (an edit to `KeyExposureTable.tsx` with its arm re-pinned to the founder's words).

- **COPY-Q1 (per-key Cash `—`):** 288 says a `—` cell carries sr-only text naming why, but no shipped or 288 string exists for a key with no cash row. Interim: the per-key Cash `—` renders exactly as the card's does (`formatUsd(null)`, no sr-only span).
- **COPY-Q2 (Key cell for a key absent from `apiKeys`):** `apiKeyLabelById` gives no label for it. Interim: the cell prints `venueLabel(venue)` with `UNKNOWN_KEY_STATUS_ROW_LABEL` ("Sync status unknown") as its muted caption line. Two shipped strings composed in a cell 288 does not define for this case.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug in plan] The reader re-pins are not all `emptyReadKeyIds: []`**
- **Found during:** Task 1, Step 1
- **Issue:** The plan says each of the 10 whole-object expectations gains `emptyReadKeyIds: []`. Six of those worlds are genuinely clean-empty reads (the Case A and Case A2 arms, `a clean, empty poll after the key's latest rows`, Case I2, and the two `SFH-C4-01` arms that poll clean and empty), so `[]` would assert a false value.
- **Fix:** Each expectation carries the value the world implies (`["key-d"]`, `["key-a"]`, `["key-new"]`, or `[]`), and the shared `EMPTY` constant became `EMPTY(emptyReadKeyIds)`. Nine inline `toEqual` literals and the four call sites of the shared constant were re-pinned (the plan counted 10).
- **Files modified:** `src/lib/latest-holdings-per-key.test.ts`
- **Commit:** `1321d21d7`

**2. [Rule 3 - gate] The docblock named the held column**
- **Found during:** Task 3 acceptance
- **Issue:** `grep -c 'Capital'` on `KeyExposureTable.tsx` must be 0; the docblock said "No Capital column".
- **Fix:** Reworded the comment.
- **Files modified:** `KeyExposureTable.tsx`
- **Commit:** `af3a139e4`

**3. [PROOF-01 fixture] N5-D needed a fixture reorder to bite** (recorded above).

## Known limits

- `keyExposureRows` shows an empty-read id only when it is in `apiKeys`; an empty-read id with no `apiKeys` entry has no venue to print and gets no row.
- The Total row for an allocation whose rows are all empty-read keys uses the null-snapshot reading (`$0` for Gross, Net, Long and Short, `—` for Cash), a planner reading that is reversible (plan EDGE).
- Sorting uses `localeCompare(..., "en")` on the label; two labels equal under that comparison fall to the key id.
- Edges pinned by hand (EDGE-UNCLASSIFIED): one key, several keys, an empty-read key, a cash-only key, a key absent from `apiKeys`, a departed key, an MT5 key and a Deribit key. Anything else is unprobed.
- Not mounted: 292-07 mounts the table and passes `payload.emptyReadKeyIds`.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path or schema change. T-292-16 (a forged poll event turning a key into `$0`) is accepted per the plan: the evidence is the service-written `allocator.holdings.sync_completed` event, display only, deletes nothing.

## Self-Check: PASSED

Files found: `src/app/(dashboard)/allocations/lib/key-exposure.ts`, `src/app/(dashboard)/allocations/lib/key-exposure.test.ts`, `src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.tsx`, `src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.test.tsx`. Commits `1321d21d7`, `1a68b15ce`, `4e96880a9` and `af3a139e4` are ancestors of HEAD. STATE.md and ROADMAP.md were not touched.
