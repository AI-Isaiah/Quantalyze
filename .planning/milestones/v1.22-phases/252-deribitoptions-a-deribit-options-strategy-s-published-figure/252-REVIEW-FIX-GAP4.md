---
phase: 252-deribitoptions-a-deribit-options-strategy-s-published-figure
fixed_at: 2026-12-01T13:00:00Z
review_path: .planning/phases/252-deribitoptions-a-deribit-options-strategy-s-published-figure/252-REVIEW-GAP4.md
iteration: 1
findings_in_scope: 2
fixed: 2
skipped: 0
status: all_fixed
---

# Phase 252: Code Review Fix Report (gap 4, G252-SMOOTHED-SEGMENT)

**Fixed at:** 2026-12-01
**Source review:** 252-REVIEW-GAP4.md
**Iteration:** 1
**Branch:** gsd/phase-252-smgate, edited in the pinned worktree (no extra fixer worktree, per the brief)

**Summary:**
- Findings in scope: 2 (WR-01, SF-01, both MEDIUM)
- Fixed: 2
- Skipped: 0

## Fixed Issues

### SF-01: the withhold keys on "headline usable", not "object present"

**Files modified:** `src/lib/factsheet/composite-read-path.ts`, `src/__tests__/smoothed-segment-withheld.test.tsx`
**Commit:** aa8221b79
**Status:** fixed: requires human verification (logic condition)
**Applied fix:** `smoothedWithheld` is now `smoothedObj != null && isOptionsCashWalletBook(dqf)`. `smoothedAvailable` stays on the headline check (`smoothedStored && !smoothedWithheld`). A degenerate stored smoothed object (null `cumulative_return`, finite other values) on an options-reason composite is now omitted from `metricsByBasis`, never read as a series, and reads `smoothed_basis_withheld` instead of "not computed".

New test C5 in `smoothed-segment-withheld.test.tsx`: PROD flags plus `smoothed_mtm: { ...SMOOTHED, cumulative_return: null }`. It reuses `expectPayloadWithheld` (gate equals `{ available: false, reason: "smoothed_basis_withheld" }`, no `metricsByBasis.smoothed_mtm`, no smoothed series, no smoothed Sharpe or cumulative figure in the serialized payload, no series read) and `expectDomWithheld`. It has a Rule 9 docstring.

RED before the fix (test written first):

```
 × C5 degenerate object: the reason AND a stored smoothed object with no usable headline is withheld, not 'not computed'
AssertionError: expected { available: false, …(1) } to deeply equal { available: false, …(1) }
  "available": false,
- "reason": "smoothed_basis_withheld",
+ "reason": "smoothed_basis_unavailable",
 Tests  1 failed | 8 passed (9)
```

GREEN after the fix: `smoothed-segment-withheld.test.tsx` 9 passed (9). `composite-read-path.test.ts` 139 passed, `composite-read-path.headline-basis.test.ts` 53 passed.

### WR-01: the wizard composite preview promised a smoothed view the factsheet withholds

**Files modified:** `src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx`, `src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.composite.render.test.tsx`
**Commit:** bc6d9e63a
**Applied fix:** Removed the sentence "A Smoothed mark-to-market view is available on the published factsheet." from the composite Data-quality box. Removed the `smoothedMtmAvailable` threading that existed only for it: the snapshot type field, its derivation from `metrics_json_by_basis`, the assignment into the composite snapshot, and the now-unused `hasBasisHeadline` import. No other reference to `smoothedMtmAvailable` remains in `src`.

The IN-03 render test for the Quantum Drift shape (reason `unsmoothed_options_book` plus a full stored `smoothed_mtm` object) is flipped to assert the sentence is absent. It carries a Rule 9 docstring citing the 2026-12-01 founder decision. The sibling "no persisted smoothed headline, no addendum" case is unchanged.

RED check of the flipped test against the old component (a byte backup, with the HEAD copy of `SyncPreviewStep.tsx` temporarily swapped in, then restored and compared with `cmp`):

```
 × WR-01: an options composite with a stored smoothed headline gets NO 'available on the published factsheet' sentence
 Tests  1 failed | 48 passed (49)
```

GREEN with the fix: `SyncPreviewStep.composite.render.test.tsx` 49 passed (49).

## Not touched, as briefed

- The raw `composite.mtmGatedReason` interpolation in the same `<p>` ("Mark-to-market view unavailable — unsmoothed_options_book.") and its test pin are unchanged. It is flag vocabulary reaching wizard UI, but it predates this diff and the review did not count it.
- The wizard's `metrics_json_by_basis` column select is unchanged. It is owner-scoped and the object is not rendered.

## Verification

Run in the pinned worktree `quantalyze-wt-252d`, so the numbers are reproducible from the tree a reader sees. The root pin script passed before the first edit and before each commit.

- `npx tsc --noEmit`: exit 0, no output.
- `npm run lint`: exit 0. 0 errors, 4 warnings, all pre-existing and in lines this fix did not edit (`MetricsColumn.tsx` `nativeUnitReason`, `composite-read-path.ts:21` `isRankableAnalyticsRow`, `queries.stale-analytics-detail.test.ts` `WARNED_ROW` and `COMPUTING_ROW`). All repo check scripts OK, including planning hygiene.
- Vitest, one file at a time, all green: `smoothed-segment-withheld` 9, `composite-read-path` 139, `composite-read-path.headline-basis` 53, `SyncPreviewStep.composite.render` 49, `compare/page` 63, `page.public-cache-key` 23, `page.cache-isolation` 4, plus every other test file that references `SyncPreviewStep` (about 40 files; none failed).

---

_Fixed: 2026-12-01_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
