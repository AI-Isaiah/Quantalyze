---
phase: 252-deribitoptions-a-deribit-options-strategy-s-published-figure
reviewed: 2026-12-01T11:41:51Z
depth: standard
scope: plan 252-12, gap G252-SMOOTHED-SEGMENT, diff ef3578446..434e5fb33 (src only)
files_reviewed: 11
files_reviewed_list:
  - src/lib/factsheet/composite-read-path.ts
  - src/lib/factsheet/types.ts
  - src/app/factsheet/[id]/v2/basis-context.tsx
  - src/app/factsheet/[id]/v2/page.tsx
  - src/lib/factsheet/fetch-and-build-payload.ts
  - src/__tests__/smoothed-segment-withheld.test.tsx
  - src/app/(dashboard)/compare/page.test.tsx
  - src/lib/factsheet/composite-read-path.test.ts
  - src/lib/factsheet/composite-read-path.headline-basis.test.ts
  - src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx
  - src/app/factsheet-share/[token]/page.cache-isolation.test.tsx
findings:
  critical: 0
  warning: 2
  info: 0
  total: 2
  necessity: 0
status: issues_found
---

# Phase 252: Code Review Report (gap 4, G252-SMOOTHED-SEGMENT, plan 12)

**Reviewed:** 2026-12-01T11:41:51Z
**Depth:** standard, plus cross-file tracing of every reader of the stored smoothed object
**Files Reviewed:** 11
**Status:** issues_found
**Threshold:** MEDIUM and above only, as briefed. LOW and Info observations are not listed.

## Summary

The read-path change in `readCompositeFactsheet` does what the founder decision of 2026-12-01 asks.
The trigger is `smoothedStored && isOptionsCashWalletBook(dqf)`. When it fires, the gate closes with
`smoothed_basis_withheld`, the `smoothed_mtm` key is left out of `metricsByBasis`, and
`readSmoothedSeries` is never called because it keys on `smoothedAvailable`. That leaves the payload
with no smoothed scalar, no series bundle and no series read. The withheld copy contains no internal
vocabulary, and `FactsheetView` renders it as both the segment's `title` and the muted paragraph
without any component change.

One MEDIUM: an owner-facing sentence in the wizard is now always false (WR-01).

### Trigger, checked row shape by row shape

- **Promoted** (`headline_basis = "smoothed_mtm"`, no reason): `isOptionsCashWalletBook` is false, so the row is not withheld. `smoothedAvailable` and `promotedMarker` both hold, so it still opens on smoothed (pinned by C1).
- **Reason plus marker**: withheld, and `isSmoothedHeadlineRow` is false, so there is no `headlineBasis` (C3). This is the safe direction, consistent with "the reason always wins".
- **Not computed** (reason, no stored smoothed object): `smoothedStored` is false, so the row keeps `smoothed_basis_unavailable` and the "has not been computed" sentence (C2).
- **Cash-only or non-options composite**: there is no reason, so behaviour is as at the base commit.
- **Untrusted reason variants**: strict `===` through the one predicate owner (C4).
- **Producer invariant, verified in Python and not taken from the plan**:
  - `mark_to_market_available` checks option activity first, so an option-active composite's only possible reason is `unsmoothed_options_book` (`stitch_composite.py`).
  - The flag merge in `run_stitch_composite_job` (`job_worker.py`, the `smoothed_promoted` if/else) pops the reason when it sets the marker, and pops the marker otherwise.
  - So "reason AND stored smoothed headline" does mean "not promoted".
- **Single-key arm (not edited)**: no single-key producer stamps `unsmoothed_options_book`.
  - The single-key derive stamps only anchor-race, option-row-field, summary-coverage, timeout and uncomputable reasons.
  - `analytics_runner.py` drops a composite-era reason on a composite-to-single transition (`_was_composite`).
  - The single-key smoothed gate therefore cannot meet this trigger today, which matches the CONTEXT deferral.
- **Held or snapshot flags**:
  - A composite that is updating returns `notBuildable("not_computed")` before the read path runs.
  - `last_success_snapshot.flags` is a full deep copy of the success flags (`_last_success_snapshot` in `job_worker.py`), so it carries `mtm_gated_reason`. The trigger does not go quiet in the snapshot window.
  - A failed row is never admitted.

### Readers of the stored smoothed object, outside the read path

- **OG route**: renders server-side to a PNG. It reads the by-basis aliases only for `storedCashHeadlineGate`, and the options-book verdict dashes the card on every path. No smoothed figure is printed or serialized.
- **Owner and share lanes**: both reach `readCompositeFactsheet` through the one resolve stage.
  - The share page has no `generateMetadata`.
  - The basis provider persists nothing (no localStorage, URL or cookie), so a reader who had chosen the smoothed basis before the deploy cannot be put back on it.
- **Cache**: `origin/main` is still at `factsheet-v2-payload-v32`, so the v33 bump is a real bust and does not collide.
  - The share route is uncached.
  - The OG card's CDN cache is unaffected, because the card was already dashed.
  - If main moves the key before merge, it must be re-keyed on merge, as the SUMMARY notes.
- **Compare**: its projection selects no by-basis object, and the new pin can fail.
- **`getMyStrategies`** (`strategy_analytics (*)`): it has no non-test caller.

### The tests can fail (measured in a scratch worktree, never in the reviewed tree)

1. **The new test file run at base `ef3578446`**: S1, F1 and C3 went RED on `smoothedGate`, which was `{ available: true, reason: undefined }`.
2. **HEAD read path with the omission block removed**: S1, F1 and C3 went RED on `metricsByBasis.smoothed_mtm`, which was still present (`expected { cumulative_return: 12713.7381, … } to be undefined`).
3. **HEAD with the `smoothed_basis_withheld` copy case removed**: S1 and F1 went RED on the segment `title`, which fell through to the default sentence. This proves `expectDomWithheld` can fail.
4. **Compare's select with `metrics_json_by_basis` added**: the new Compare pin went RED (`expected '*, strategy_analytics (…' not to contain 'metrics_json_by_basis'`).

The scratch worktree was removed afterwards. All 7 related files are green at HEAD (339 tests).

Necessity reference read; no necessity finding at MEDIUM or above.

## Warnings

### WR-01 (MEDIUM, owner-facing): the wizard composite preview now promises a smoothed view that the factsheet withholds

**File:** `src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx:3024-3025`, with `smoothedMtmAvailable` derived at `:1841-1847`. Pinned green by `src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.composite.render.test.tsx:1068-1073`.

**Issue:** The wizard's composite Data-quality box appends this sentence when the composite carries an
`mtm_gated_reason` AND a stored `smoothed_mtm` headline:

```
" A Smoothed mark-to-market view is available on the published factsheet."
```

Phase 133 (IN-03) added it on the premise that the smoothed basis "opens what MTM keeps closed". This
plan supersedes that premise. The sentence fires only when both of these hold:

- `hasMtmCaveat = composite.mtmGatedReason != null`, line `:2807`;
- `composite.smoothedMtmAvailable`, which is a raw `hasBasisHeadline` of the stored object.

On an option-active composite, the only reason the producer can stamp is `unsmoothed_options_book`,
because `mark_to_market_available` checks option activity first. A promoted row has the reason popped,
so the box never shows on it. So every time the sentence now renders, the factsheet and share page
show that segment disabled with "...its figures are withheld". The manager is told a view exists that
the published factsheet refuses to show. The render test at `:1068-1073` pins exactly the PROD
Quantum Drift shape (reason `unsmoothed_options_book` plus a full `smoothed_mtm` object) and asserts
the false sentence is present, so CI stays green on the contradiction.

CONTEXT ("Decided at planning") scopes "the wizard preview" out of phase 252. That scoping was about
where the cash withhold applies. It did not cover leaving an affirmative claim about the factsheet
standing once the factsheet stops honouring it, and the SUMMARY's reader audit classifies this file
"(iii) out of scope by CONTEXT" without noting the sentence. The orchestrator should decide whether
to fix it in 252 or route it.

**Fix:** The minimal fix removes the addendum and its now-unreachable threading. A wizard composite
preview is option-active exactly when the reason is present, and in that state the smoothed basis
is never offered:

```tsx
{hasMtmCaveat && (
  <p>
    Mark-to-market view unavailable — {composite.mtmGatedReason}
    . Cash-settlement basis shown.
  </p>
)}
```

Then:

- drop `smoothedMtmAvailable` from the snapshot type and its derivation;
- flip the IN-03 render test so it asserts the addendum is ABSENT for the reason-plus-stored-smoothed row, with a Rule 9 docstring citing the 2026-12-01 decision;
- keep the sibling "NO persisted smoothed headline → no addendum" case.

**Pre-existing, same line, not caused by this diff and not counted:** the first half of that
sentence interpolates the raw `composite.mtmGatedReason`, so the manager reads
`Mark-to-market view unavailable — unsmoothed_options_book.` That is flag vocabulary reaching UI
text, which T-252-04 forbids on the published surfaces. Since the fixer will touch this `<p>`
anyway, the founder may want it mapped through `mtmDisabledReasonCopy` in the same edit, but that
is a scope call, not part of this finding.

**Also noted, not counted:** this client component selects the whole `metrics_json_by_basis` column
(`:1487`), so the owner's own browser receives the stored smoothed object in the wizard. It is not
rendered, and the read is owner-scoped. The founder decision names factsheet, share page and Compare,
so this is recorded for completeness only.

---

_Reviewed: 2026-12-01T11:41:51Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_


### SF-01 (MEDIUM, data integrity; silent-failure hunt, added by the orchestrator): the withhold keys on "headline usable", not "object present"

**File:** `src/lib/factsheet/composite-read-path.ts` (the `smoothedStored` / `smoothedWithheld` trigger and the omission that follows it).

`smoothedWithheld = smoothedStored && isOptionsCashWalletBook(dqf)`, where `smoothedStored = hasBasisHeadline(smoothed_mtm)` needs a finite `cumulative_return` (`basis-metrics.ts`). `rebuildMetricsJsonByBasis` (`by-basis-projection.ts`) keeps the basis when any one of its values is finite and nulls the rest. Consider an options-reason composite whose stored smoothed object has a null or non-finite `cumulative_return` but a finite `cagr`, `sharpe` or similar, which is plausible for the same blown-up series. That row is not withheld:
- the `smoothed_mtm` object stays in the payload and is serialized to the owner and to every share-link recipient;
- the gate reads `smoothed_basis_unavailable` ("not computed"), which is false.

**Fix:** decide the withhold on object presence plus the options reason, and keep availability on the headline check:

```ts
const smoothedObj = (metricsByBasis as { smoothed_mtm?: unknown } | undefined)?.smoothed_mtm;
const smoothedStored = hasBasisHeadline(smoothedObj);
const smoothedWithheld = smoothedObj != null && isOptionsCashWalletBook(dqf);
const smoothedAvailable = smoothedStored && !smoothedWithheld;
```

Add a case to `src/__tests__/smoothed-segment-withheld.test.tsx`: the PROD flags with `smoothed_mtm: { ...SMOOTHED, cumulative_return: null }`. It asserts:
- the gate is `{ available: false, reason: "smoothed_basis_withheld" }`;
- there is no `metricsByBasis.smoothed_mtm`;
- no smoothed figure appears in the serialized payload.

It must be RED before the fix.
