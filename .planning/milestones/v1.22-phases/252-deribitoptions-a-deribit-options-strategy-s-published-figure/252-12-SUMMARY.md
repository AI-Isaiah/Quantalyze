---
phase: 252-deribitoptions-a-deribit-options-strategy-s-published-figure
plan: 12
subsystem: factsheet read path, share page, Compare
tags: [options-book, smoothed-mtm, withheld-figures, share-link, gap-closure, G252-SMOOTHED-SEGMENT]
requires:
  - phase: 252 plan 10
    provides: "smoothedHeadline / promotedMarker in readCompositeFactsheet; headline_basis marker"
provides:
  - "smoothed_basis_withheld: closed-set smoothed gate reason, stamped by readCompositeFactsheet on an unpromoted options composite"
  - "smoothed withheld sentence (DRAFT, founder copy check)"
  - "payload cache key v33"
affects: [factsheet, factsheet-share, compare]
tech-stack:
  added: []
  patterns: ["withhold by omission: a withheld basis key is left out of the payload, not only gated"]
key-files:
  created:
    - src/__tests__/smoothed-segment-withheld.test.tsx
  modified:
    - src/lib/factsheet/composite-read-path.ts
    - src/app/factsheet/[id]/v2/basis-context.tsx
    - src/lib/factsheet/types.ts
    - src/app/factsheet/[id]/v2/page.tsx
    - src/lib/factsheet/fetch-and-build-payload.ts
    - src/lib/factsheet/composite-read-path.test.ts
    - src/lib/factsheet/composite-read-path.headline-basis.test.ts
    - src/app/(dashboard)/compare/page.test.tsx
    - src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx
    - src/app/factsheet-share/[token]/page.cache-isolation.test.tsx
key-decisions:
  - "Trigger is the options reason (strict, through isOptionsCashWalletBook) AND a stored smoothed headline; no figure, no threshold (Phase 194 D-05)"
  - "A withheld smoothed basis is omitted from metricsByBasis and its series row is never read"
  - "Compare is pinned, not edited: it reads no smoothed basis"
requirements-completed: []
status: complete
commits: 3
plan_head_before: ef3578446c4893f152d6ffe074d77b6ddf61db78
plan_head_after: f29a275ebb991e9b2805afcdc106d7c1ab45e69f
actuals:
  tokens: 10557
  tasks: 3
  commits: 3
duration: ~25 min
completed: 2026-12-01
---

# Phase 252 Plan 12: The smoothed segment is withheld when the stored smoothed series fails promotion

**On an unpromoted options composite the "Smoothed mark-to-market" segment is now disabled with a withheld sentence on the owner factsheet and the share page, no smoothed figure is in the payload, and Compare is pinned never to ask for the smoothed object.**

## Founder decision answered (2026-12-01, "Fix in 252 (Recommended)")

"When the stored smoothed series fails P4 (or any promotion criterion), the smoothed segment is disabled and carries the withheld sentence, like the Mark-to-market segment, on every surface: factsheet, share page and Compare. Prove it RED-then-GREEN." The PROD defect it answers: on the unpromoted Quantum Drift composite the smoothed segment was enabled with the flag on and printed chain-broken smoothed figures, and the strategy has a live private share link.

## What changed

| Where | Change |
|---|---|
| `readCompositeFactsheet` | raw read renamed `smoothedStored`; `smoothedWithheld = smoothedStored && isOptionsCashWalletBook(dqf)`; `smoothedAvailable = smoothedStored && !smoothedWithheld`; the effective by-basis map OMITS `smoothed_mtm` when withheld; gate reason `smoothed_basis_withheld`; the Phase 133 "OPENS what the MTM gate keeps closed" comment rewritten to cite the decision and the promotion invariant. The series read keys off `smoothedAvailable`, so a withheld row issues no `smoothed_mtm_daily_returns` read. |
| `smoothedDisabledReasonCopy` | one case, `smoothed_basis_withheld` (DRAFT sentence below), docblock updated |
| `FactsheetCommon.smoothedGate` (types.ts) | docblock names both reasons; union carries the new literal |
| cache key | `factsheet-v2-payload-v32` to `v33` (page.tsx keyParts and dated bump comment, fetch-and-build-payload docblock, both pins) |
| tests | new `src/__tests__/smoothed-segment-withheld.test.tsx`; two superseded cases flipped; one Compare case appended; two key literals |

The sentence (DRAFT, owned by the founder's copy and tone check): "Smoothed mark-to-market unavailable: the smoothed valuation of this strategy's open option positions could not be confirmed across its whole record, so its figures are withheld."

Not edited, as planned: `FactsheetView.tsx`, `headline-basis.ts`, the single-key arm, the Compare page, `queries.ts`, `og-metrics.ts`, the OG route, the share route and its test, anything under `analytics-service` or `supabase`. Verified by `git diff --name-only 8b2601533 -- <those paths>` printing 0 lines.

## Commits

| Task | Commit | Subject |
|---|---|---|
| 1 (tracer) | `bb4a1f1d7` | fix(252-12): withhold a stored smoothed basis on an unpromoted options composite (G252-SMOOTHED-SEGMENT) |
| 2 | `508373b79` | test(252-12): Compare pin for a flagged row that also stores a smoothed basis (G252-SMOOTHED-SEGMENT) |
| 3 | `f29a275eb` | chore(252-12): bump the public factsheet payload cache key v32 to v33 and type the withheld smoothed reason |

`commits: 3` is measured from the persisted ledger (`plan_head_before` to HEAD), not narrated.

## HEAD REDs (verbatim)

**S1 at HEAD** (new test file, production code untouched; harness reaches the stored object and the gate is open):

```
 FAIL  |jsdom| src/__tests__/smoothed-segment-withheld.test.tsx > G252-SMOOTHED-SEGMENT S1 — the share route (recipient lane), through the real builder and the real body > an unpromoted options composite's smoothed segment is disabled with the withheld sentence, and no smoothed figure is in the payload
AssertionError: expected { available: true, reason: undefined } to deeply equal { available: false, …(1) }
 FAIL  |jsdom| ... F1 — the owner lane's own builder call, no recipientShare > the owner factsheet withholds the smoothed segment exactly as the share page does
AssertionError: expected { available: true, reason: undefined } to deeply equal { available: false, …(1) }
 FAIL  |jsdom| ... C1-C4 — the controls that pin what does NOT change > C3 fail-safe: the reason AND the marker AND a stored smoothed object is withheld, with no headline basis
AssertionError: expected { available: true, reason: undefined } to deeply equal { available: false, …(1) }
      Tests  3 failed | 5 passed (8)
```

C1, C2, C4 and the vocabulary case are green at HEAD, as controls should be (S1 red for the right reason: the gate is open, so the harness did reach the stored smoothed object).

**Factsheet surface RED (F1 under N1)** is the F1 line of the N1 block below: the owner-lane builder call, with `smoothedWithheld` forced false, gives `{ available: true, reason: undefined }`.

**Compare pin: green at HEAD by construction.** Compare reads no smoothed basis (measured: no Compare file names `metrics_json_by_basis` or `smoothed_mtm`, and its `strategies` projection selects no by-basis object), so there is no HEAD RED to claim. The pin exists to go RED if Compare ever asks for the smoothed object; N6 proves it can.

## Existing tests whose intent changed (founder decision 2026-12-01 as the reason)

1. `src/lib/factsheet/composite-read-path.test.ts`, "the FLAGSHIP options case": was "MTM gated OFF but smoothed OPEN" (Phase 133 intent). Now "MTM stays gated with the options reason and the stored smoothed basis is WITHHELD": gate `{ available: false, reason: "smoothed_basis_withheld" }`, no `smoothedSeries` in the opts, `smoothedReads()` is 0. Rule 9 docstring added.
2. `src/lib/factsheet/composite-read-path.headline-basis.test.ts`, "basis carve-out": was "a stored smoothed_mtm object is left as stored" (the CONTEXT wave-1 sentence). Now the stored object of an unpromoted options composite is omitted (`opts.metricsByBasis` has no `smoothed_mtm` key); its three coverage-note assertions are unchanged. Rule 9 docstring added.

These two were the only existing cases that went red (checked by running `composite-read-path.test.ts`, `composite-read-path.headline-basis.test.ts`, `FactsheetBody.basis.test.tsx`, `FactsheetBody.smoothed-killswitch.test.tsx` and `basis-context.test.tsx` one file at a time after the implementation).

**UI fixtures flagged for cleanup (not edited, per plan):** `fixtureCompositeSmoothedFlagship` in `FactsheetBody.basis.test.tsx` and its sibling in `FactsheetBody.smoothed-killswitch.test.tsx` hand-build "options reason plus an open smoothed gate". They stay green as a UI contract ("the control renders what the gate says"), but the composite read path no longer produces that payload. Their docstrings should be reworded in a later cleanup so they do not read as a producible state.

## PROOF-01 neuters (each on a byte copy in the session scratchpad, restored by `cp`, `cmp` exit 0, then GREEN)

Run one file at a time: the S1 file, `composite-read-path.test.ts`, `composite-read-path.headline-basis.test.ts` for N1 to N3 and N7; the S1 file, `compare/page.test.tsx`, `factsheet-share/[token]/page.test.tsx` for N4 to N6. Output lines are the vitest output filtered to failures and totals, verbatim apart from long test titles being truncated by the filter.

### N1 (trigger): `const smoothedWithheld = false;`

```
RED
 FAIL ... S1 — the share route ... > an unpromoted options composite's smoothed segment is disabled with the withheld sentence, and no smoothed figure is in the payload
AssertionError: expected { available: true, reason: undefined } to deeply equal { available: false, …(1) }
 FAIL ... F1 — the owner lane's own builder call, no recipientShare > the owner factsheet withholds the smoothed segment exactly as the share page does
AssertionError: expected { available: true, reason: undefined } to deeply equal { available: false, …(1) }
 FAIL ... C1-C4 ... > C3 fail-safe: the reason AND the marker AND a stored smoothed object is withheld, with no headline basis
AssertionError: expected { available: true, reason: undefined } to deeply equal { available: false, …(1) }
      Tests  3 failed | 5 passed (8)
 FAIL src/lib/factsheet/composite-read-path.test.ts > ... > the FLAGSHIP options case: MTM stays gated with the options reason and the stored smoothed basis is WITHHELD
AssertionError: expected { available: true, reason: undefined } to deeply equal { available: false, …(1) }
      Tests  1 failed | 138 passed (139)
 FAIL src/lib/factsheet/composite-read-path.headline-basis.test.ts > ... > basis carve-out: a stored smoothed_mtm object of an unpromoted options composite is withheld (omitted), and the note is null off the cash basis
AssertionError: expected { cash_settlement: { …(7) }, …(1) } to not have property "smoothed_mtm"
      Tests  1 failed | 52 passed (53)
cmp crp exit 0
cmp bc exit 0
GREEN:  Tests  8 passed (8) | Tests  139 passed (139) | Tests  53 passed (53)
```

### N2 (data): gate kept closed, the stored `smoothed_mtm` key left in the effective map (the omission branch disabled)

```
RED
 FAIL ... S1 ... AssertionError: expected { cumulative_return: 12713.7381, …(6) } to be undefined
 FAIL ... F1 ... AssertionError: expected { cumulative_return: 12713.7381, …(6) } to be undefined
 FAIL ... C3 fail-safe ... AssertionError: expected { cumulative_return: 12713.7381, …(6) } to be undefined
      Tests  3 failed | 5 passed (8)
      Tests  139 passed (139)
 FAIL src/lib/factsheet/composite-read-path.headline-basis.test.ts > ... basis carve-out ...
AssertionError: expected { cash_settlement: { …(7) }, …(1) } to not have property "smoothed_mtm"
      Tests  1 failed | 52 passed (53)
cmp crp exit 0
cmp bc exit 0
GREEN:  Tests  8 passed (8) | Tests  139 passed (139) | Tests  53 passed (53)
```

### N3 (copy): the `smoothed_basis_withheld` case deleted from `smoothedDisabledReasonCopy`

```
RED
 FAIL ... S1 ... AssertionError: expected 'Smoothed mark-to-market unavailable f…' to be 'Smoothed mark-to-market unavailable: …' // Object.is equality
 FAIL ... F1 ... AssertionError: expected 'Smoothed mark-to-market unavailable f…' to be 'Smoothed mark-to-market unavailable: …' // Object.is equality
      Tests  2 failed | 6 passed (8)
      Tests  139 passed (139)
      Tests  53 passed (53)
cmp crp exit 0
cmp bc exit 0
GREEN:  Tests  8 passed (8) | Tests  139 passed (139) | Tests  53 passed (53)
```

The tooltip assertion fires first; the paragraph assertion sits behind it in the same case.

### N4 (promoted unchanged): `const smoothedWithheld = smoothedStored;` (drops the reason test)

```
RED
 FAIL ... C1 promoted: the marker with no reason still opens on the smoothed basis, segment enabled and active
AssertionError: expected false to be true // Object.is equality
 FAIL ... C4 strictness: the untrusted reason "Unsmoothed_Options_Book" is not the book, so the gate stays open as at HEAD
 FAIL ... C4 strictness: the untrusted reason " unsmoothed_options_book" is not the book, so the gate stays open as at HEAD
AssertionError: expected false to be true // Object.is equality
      Tests  3 failed | 5 passed (8)
      Tests  63 passed (63)
      Tests  54 passed (54)
cmp crp exit 0
cmp compare-page exit 0
GREEN:  Tests  8 passed (8) | Tests  63 passed (63) | Tests  54 passed (54)
```

### N5 (stored conjunct): `const smoothedWithheld = isOptionsCashWalletBook(dqf);` (drops the `smoothedStored` test)

```
RED
 FAIL ... C2 not computed: the reason with no stored smoothed object keeps the 'has not been computed' sentence
AssertionError: expected { available: false, …(1) } to deeply equal { available: false, …(1) }
      Tests  1 failed | 7 passed (8)
      Tests  63 passed (63)
      Tests  54 passed (54)
cmp crp exit 0
cmp compare-page exit 0
GREEN:  Tests  8 passed (8) | Tests  63 passed (63) | Tests  54 passed (54)
```

### N6 (Compare): `smoothed_sharpe:metrics_json_by_basis->smoothed_mtm->>sharpe` appended to the `strategy_analytics` embed in `src/app/(dashboard)/compare/page.tsx`

```
RED
      Tests  8 passed (8)
 FAIL src/app/(dashboard)/compare/page.test.tsx > ComparePage — RANK-02 explicit analytics projection > never projects daily_returns, metrics_json, or the data_quality_flags blob
AssertionError: expected 'cumulative_return, cagr, sharpe, sort…' not to match /metrics_json(?!->)/
 FAIL src/app/(dashboard)/compare/page.test.tsx > ComparePage — an options book's column shows no figure and says why (252 plan 05) > G252-SMOOTHED-SEGMENT: a flagged row that also stores a smoothed basis stays withheld, and Compare never asks for the smoothed object
AssertionError: expected '*, strategy_analytics (cumulative_ret…' not to contain 'metrics_json_by_basis'
      Tests  2 failed | 61 passed (63)
      Tests  54 passed (54)
cmp crp exit 0
cmp compare-page exit 0
GREEN:  Tests  8 passed (8) | Tests  63 passed (63) | Tests  54 passed (54)
```

The new Compare case fails by name on the projection assertion. The pre-existing RANK-02 projection pin fails too, which is a second, independent bite on the same mutation.

### N7 (series read): the `readSmoothedSeries` call keyed on `smoothedStored` instead of `smoothedAvailable` (gate closed and key omitted)

```
RED
 FAIL ... S1 ... AssertionError: expected { Object (dates, strategyReturns, ...) } to be undefined
 FAIL ... F1 ... AssertionError: expected { Object (dates, strategyReturns, ...) } to be undefined
 FAIL ... C3 fail-safe ... AssertionError: expected { Object (dates, strategyReturns, ...) } to be undefined
      Tests  3 failed | 5 passed (8)
 FAIL src/lib/factsheet/composite-read-path.test.ts > ... > the FLAGSHIP options case: MTM stays gated with the options reason and the stored smoothed basis is WITHHELD
AssertionError: expected true to be false // Object.is equality
      Tests  1 failed | 138 passed (139)
      Tests  53 passed (53)
cmp crp exit 0
cmp bc exit 0
GREEN:  Tests  8 passed (8) | Tests  139 passed (139) | Tests  53 passed (53)
```

The first assertion to fire is `seriesByBasis.smoothed_mtm` (a series row read for a withheld basis builds a bundle); the "no `smoothed_mtm_daily_returns` read recorded" assertion sits behind it. The flipped read-path case catches the read itself (`"smoothedSeries" in opts` is true).

## Cache key

The key page.tsx carried when Task 3 began was `factsheet-v2-payload-v32` (the planning value), so no substitution. Bumped to `v33` in `page.tsx`, the `fetch-and-build-payload.ts` docblock, `page.public-cache-key.test.tsx` and `page.cache-isolation.test.tsx`. `grep -a -rl '"factsheet-v2-payload-v32"' src` now prints nothing; `v33` appears once in `page.tsx`. If main moves the key before merge, re-key on merging main as the file's earlier comments do.

## Reader audit (non-test readers under `src/` of `smoothedGate`, `smoothed_mtm`, `seriesByBasis`, `by_basis_smoothed`, the series kind)

| Reader | Class | Note |
|---|---|---|
| `src/lib/factsheet/composite-read-path.ts` | (ii) source / decision | the one place a stored smoothed object becomes payload; now withholds on an unpromoted options composite |
| `src/lib/factsheet/build-payload.ts` | (ii) | emits `seriesByBasis.smoothed_mtm` only from a series the read path threaded; a withheld row threads none |
| `src/lib/factsheet/by-basis-projection.ts`, `fetch-and-build-payload.ts` | (ii) | the projection (21 aliases) and the builder, upstream of the decision |
| `src/lib/factsheet/types.ts`, `src/lib/types.ts`, `src/lib/closed-sets.ts`, `src/lib/factsheet/headline-basis.ts`, `src/lib/metrics-parity-helper.ts` | (ii) | types, constants, flag, marker owner; none prints a figure |
| `src/app/factsheet/[id]/v2/basis-context.tsx`, `FactsheetView.tsx`, `factsheet-context.tsx`, `range-dates.ts`, `TimeSeriesChart.tsx`, `BatchDPanels.tsx` | (i) | basis-keyed inside the factsheet tree; reached only when the smoothed gate is open or `headlineBasis` names smoothed |
| `src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx` | (iii) | wizard preview, out of scope by CONTEXT |
| `src/app/api/og/factsheet/[id]/route.tsx`, `src/lib/factsheet/og-metrics.ts` | (ii), not a printer | reads the by-basis aliases only to ask `storedCashHeadlineGate` (cash applicability); prints Sharpe, CAGR, Max DD computed from the series and withheld by the options verdict. Re-measured as expected. |
| `src/app/(dashboard)/strategies/page.tsx` | none | names the column in comments only. Re-measured as expected. |
| Compare (`src/app/(dashboard)/compare/**`) | none | no file reads a smoothed basis; pinned by the new case and N6 |

No class (iv) reader on the factsheet, the share page or Compare. The composite read path is the only route from a stored smoothed object to a named surface.

## Phase gates

- `npx vitest run` per directory: `src/lib/factsheet` 1895 passed, 2 failed (the known Node 25 float failures `compute.conventions.test.ts` fixtures B and C, not edited); `src/app/factsheet` 2184 passed, 1 failed (`FactsheetBody.advanced.test.tsx`, "writes 'open' and 'closed' under the registered factsheet-collapse: key on a toggle", a localStorage persistence case that failed under the whole-directory load and passes alone, 26 of 26; it touches neither the smoothed gate nor any file this plan changed); `src/app/factsheet-share` 80 passed; `src/app/(dashboard)/compare` 281 passed.
- `page.public-cache-key.test.tsx` 23 passed, `page.cache-isolation.test.tsx` 4 passed, `phase-148-owner-lane-cache-isolation.test.ts` 19 passed, `options-cash-wallet-withhold.census.test.ts` 39 passed, `smoothed-segment-withheld.test.tsx` 8 passed.
- `npx tsc --noEmit` exit 0. `npm run lint` exit 0 (0 errors; 4 pre-existing warnings, none in changed lines).
- `node scripts/verify-plan-anchors.mjs --pending`: "claims: 39 checked, OK: 10 plan file(s), no stale claims."
- Guard greps: no edit to `FactsheetView.tsx`, `headline-basis.ts`, Compare page, `queries.ts`, `og-metrics.ts`, the OG route, the share route or its test, `analytics-service` or `supabase` (each `git diff --name-only 8b2601533 -- ...` printed 0 lines).

## Deviations from Plan

None to the design. Three small notes:

1. **`types.ts` committed with Task 3**, as the plan's file list says, although its docblock and union were edited while Task 1's code was fresh. Task 1's commit compiles without it because the union already had the `| string` arm.
2. **S1's first failing assertion is the gate.** The plan lists the failing assertion by name; the gate assertion fires before the payload, DOM and series assertions. All of them are exercised green after the fix, and N2, N3 and N7 each isolate one of the later groups.
3. **N6 also reddens a pre-existing pin** (RANK-02 "never projects ... metrics_json"). Recorded above; it is a second bite, not a conflict.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema change; the share route's payload only loses a field.

## Orchestrator-owned items (recorded for the verifier; NOT executor tasks)

- **Post-deploy owner check.** With `NEXT_PUBLIC_SMOOTHED_MTM_ENABLED` on in the PROD web environment, open the Quantum Drift owner factsheet and its live share link. Expect: the "Smoothed mark-to-market" segment disabled with the withheld sentence as its tooltip and as a muted line under the control; "Cash settlement" active with em dashes and the options-book sentence; no smoothed cumulative, CAGR or Sharpe anywhere; Compare shows the withheld cells. No re-stitch is needed: the change is read-path only and the stored rows already carry the trigger. The public cache key moved to v33, so entries built before the deploy drain without serving the enabled segment.
- **Founder copy and tone check** of the new sentence, joining human item 2.
- **CONTEXT wave-1 sentence this decision narrows**, flagged for the orchestrator: "Where a non-cash basis series (MTM or smoothed) is actually stored and shown behind the basis toggle, it is not withheld by this rule" no longer holds for the smoothed basis of an UNPROMOTED options composite (recorded as a precedence line in CONTEXT on 2026-12-01). Phase 133's read-path intent ("smoothed OPENS what the MTM gate keeps closed") is narrowed the same way; a promoted composite still opens on smoothed.
- **UI fixture docstrings** in `FactsheetBody.basis.test.tsx` and `FactsheetBody.smoothed-killswitch.test.tsx` to be reworded (see above).

## Self-Check: PASSED

- Files exist: `src/__tests__/smoothed-segment-withheld.test.tsx`, `composite-read-path.ts`, `basis-context.tsx`, `types.ts`.
- Commits `bb4a1f1d7`, `508373b79`, `f29a275eb` are ancestors of HEAD.
- Every neuter file restored with `cmp` exit 0 before its GREEN rerun; working tree clean apart from this SUMMARY.
