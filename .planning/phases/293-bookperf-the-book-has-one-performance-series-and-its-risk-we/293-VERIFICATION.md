---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
verified: 2026-12-23T02:29:19Z
status: gaps_found
score: 4/5 success criteria verified in code; SC-5 (PROOF-01 records) is incomplete
verified_at_sha: 232a5b4869e0cb059993937cf4cb77c0e5e86205
drift_subjects:
  - analytics-service/services/allocator_equity_compose.py
  - src/lib/book-performance.ts
  - src/lib/book-asset-class.ts
  - src/lib/queries.ts
  - src/lib/return-stats.ts
  - src/lib/degrade-warnings.ts
  - src/lib/scenario.ts
  - src/lib/sample-basis-ratios.ts
  - src/lib/factsheet/allocator-portfolio-payload.ts
  - src/lib/factsheet/compute.ts
  - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
  - src/app/(dashboard)/allocations/RiskTabPanel.tsx
  - src/app/(dashboard)/allocations/lib/book-glance.ts
  - src/app/(dashboard)/allocations/components/GlancePanel.tsx
  - src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx
  - src/app/(dashboard)/allocations/widgets/lib/book-risk-input.ts
  - src/app/(dashboard)/allocations/widgets/risk/RiskDecomposition.tsx
  - src/app/(dashboard)/allocations/widgets/risk/CorrelationMatrix.tsx
  - src/app/(dashboard)/allocations/widgets/attribution/AlphaBetaDecomposition.tsx
  - src/app/(dashboard)/allocations/widgets/performance/EquityChart.tsx
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "SC-5 / PROOF-01: every gate this phase's requirements rely on goes RED on pre-fix code or a neutered copy, is restored and goes GREEN, with the edit, command, RED line and GREEN line recorded verbatim in the plan SUMMARY"
    status: partial
    reason: "Records N0 to N25b exist for the planned gates. The gates added by the review fixes (9848988ed, f57a2d89e, 97fbe1324, 9c8e68b7d) have no neuter, command, RED or GREEN line in any SUMMARY, REVIEW.md or commit body. The PR texts of #1609 and #1612 only assert that they were proven. One of them closes the HIGH finding on EXPO-03."
    artifacts:
      - path: ".planning/phases/293-bookperf-the-book-has-one-performance-series-and-its-risk-we/293-05-SUMMARY.md"
        issue: "no record for the cache-key move, the glance's YTD dash reason, or the compute time hidden while the series is withheld"
      - path: ".planning/phases/293-bookperf-the-book-has-one-performance-series-and-its-risk-we/293-09-SUMMARY.md"
        issue: "no record for the S2 Total year guard"
      - path: ".planning/phases/293-bookperf-the-book-has-one-performance-series-and-its-risk-we/293-07-SUMMARY.md"
        issue: "no record for the 10-shared-day floor, the sole strategy at 100%, the zero-capital key left out of the shared window, or two keys held with capital unknown"
      - path: ".planning/phases/293-bookperf-the-book-has-one-performance-series-and-its-risk-we/293-08-SUMMARY.md"
        issue: "no record for the key set that no longer needs contributingApiKeyIds, or for the soleStrategy caption rule"
    missing:
      - "One neuter per gate listed above: byte backup, neuter, RED with the named arm first, cp back, cmp, GREEN; recorded verbatim in the plan SUMMARY. If the records exist in an agent's log, copy them in. No product code change is expected."
deferred: []
human_verification:
  - test: "Founder decision: the Overview's Equity curve card prints its own period return"
    expected: "Either the card's header return is computed from the composed daily returns, or the founder accepts that it is a change in dollar level"
    why_human: "The card prints last / first - 1 of the dollar curve, which includes deposits and withdrawals. Set to YTD it can disagree with the glance's YTD TWR above it. It is shipped behaviour and the approved 288 spec says the chart draws the dollar curve as percent, so it is a product decision."
  - test: "Founder decision: 252 periods over calendar-filled MT5 rows"
    expected: "One rule for the all-MT5 book and MT5 strategy factsheets"
    why_human: "SC-2's literal rule (252) is built. The review reports zero-return weekend rows in MT5 series, which makes Sharpe and volatility read about 17% low (square root of 252/365)."
  - test: "After 155.2 passes and #1564, #1609 and #1612 are deployed, and after one nightly compose: compare a PROD book's glance, factsheet and AUM by strategy with its stored payload"
    expected: "Glance YTD equals the factsheet's Year-to-date at 1 decimal and the compounded stored returns; the Total contribution equals it; return_legs and key_contributions are stored; an all-MT5 book annualises on 252; the caption and 'Factsheet computed' show the stored computed_at"
    why_human: "Nothing of plans 04 to 09 is deployed; both PRs are held under P-12"
  - test: "On the same deploy, open the Risk section of a book with a Deribit key"
    expected: "The Deribit key shows its capital share, not 0.0%, and appears in the correlation matrix"
    why_human: "Needs PROD terminals on a deployed build"
  - test: "View the six-column AUM by strategy table, the departed-keys caption, and the risk weight table with long labels at 320px"
    expected: "Tables scroll inside their own box, the caption and labels wrap, and the page never scrolls sideways"
    why_human: "Visual; plan truths marked backstop. No browser check was made."
  - test: "Founder UAT of the built screens and confirmation of the new copy and defaults"
    expected: "Confirms: the pending line, the 10-shared-day line, the two left-out lines, the departed caption, 'No contribution to show for this year yet.', Carino linking, the window anchor, 252 for a BTC-denominated MT5 account, legs including departed keys, the first-day drawdown rule, and the S2 Total dash between Jan 1 and the first return"
    why_human: "Copy and product judgement"
---

# Phase 293: BOOKPERF Verification Report

**Phase Goal:** The allocator sees one performance series for the book, annualised by its legs, stamped with its compute time, and its risk section weighs each key by its capital.
**Verified:** 2026-12-23, on the stacked branch at `232a5b486`
**Status:** gaps_found
**Re-verification:** No, initial verification

The product code meets SC-1 to SC-4. The one gap is SC-5: four review-fix commits added gates whose proof was never written down. The gap is records, not product code.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Glance and factsheet show one return; a test fails on another engine; contributions shown | VERIFIED | `AllocationDashboardV2` builds one `factsheetPayload` and passes `bookGlanceFigures(factsheetPayload)` to the glance; it no longer reads `liveBaselineMetrics`. The parity test uses the real builder and the real `FactsheetBody`, with a baseline that disagrees. The compose links contributions with Carino and stores them. The S2 column prints them, and its Total sums every stored entry. |
| 2 | Any crypto leg 365, pure MT5 252, from the legs | VERIFIED (literal rule) | `return_legs` to `readReturnLegs` to `bookAssetClass` to both the builder and `AlphaBetaDecomposition`. Absent, empty or unknown legs read crypto. There are tests for each arm at helper, payload, dashboard and widget level. |
| 3 | The stamp is the compute time, or says there is none | VERIFIED | The builder uses `computedAt ?? NEVER_COMPUTED_STAMP`; the clock fallback is gone. `derivedCurveComputedAt` comes from the stored row's `computed_at`. The fake-clock test finds the load day in neither the caption nor the Terms row, which prints a dash. |
| 4 | Risk weights are capital shares; a key with no holdings rows gets its weight; test failed first | VERIFIED | `bookRiskInput` takes weights from `buildStrategyRows` (the terminals) and never from holdings. The equal-weights branch is deleted. The SC-4 test expects 60.0% / 40.0%; plan 07 records `0.0%` on the old adapter. Correlation has no weights, so it covers the keys that hold capital, as CONTEXT reads this criterion. |
| 5 | PROOF-01 recorded for every gate | FAILED (partial) | N0 to N25b are recorded with edit, RED and GREEN lines. The review-fix gates are not. See Gaps. |

**Score:** 4/5

## Tests run by the verifier

| Command | Result |
|---|---|
| vitest, one run: the gates named in the request plus `book-performance` (with the Python name pin), `book-glance`, `allocator-portfolio-payload`, `compute.dd` | 15 files, 392 passed |
| `pytest tests/test_allocator_equity_contributions.py` | 31 passed |

No neuter was run: this verification may not edit the tree. The byte pin in `test_allocator_equity_writer_basis.py` was not run here. CI on #1609 and #1612 was still pending when read.

## Plan must-haves

| Plans | Artifacts | Key links | Note |
|---|---|---|---|
| 01, 02, 03 | 10/10 | 6/6 | on main (#1565) |
| 04, 05, 06, 09 | 11/11 | 6/7 | plan 05's `totalYtdTwr={glance…` pattern no longer matches because the year guard wraps it; read by hand, the link is wired |
| 07, 08 | 8/8 | 3/4 | plan 07's `levelUsd` pattern does not match because the level now arrives as `capitalUsd` through `buildStrategyRows`; read by hand, the link is wired |

Every source and test file changed by the UI plans is identical to its copy in #1609 or #1612. No debt marker was found in those files. Test-only wording differences from the plan truths:

- Plan 07 says a non-finite level prints the empty line. A `NaN` prints the widget's error card instead. The stored-terminal reader drops such values, so the page cannot reach it.
- Plan 07's "one key" with capital unknown is now narrower: the account must hold exactly one key. Any other account reads the pending line.

## Requirements

| Requirement | Status |
|---|---|
| PERF-01 | Satisfied in code; not deployed. See the Equity curve finding. |
| PERF-02 | Satisfied in code; not deployed |
| PERF-03 | Satisfied in code; not deployed |
| EXPO-03 | Satisfied in code; not deployed |
| PROOF-01 | Not satisfied for this phase until the gap is closed |

No requirement mapped to Phase 293 is missing from the plans.

## Finding to decide: a third book return on the same page

The Equity curve card sits between the glance and the factsheet KPIs. Its header prints a return for the chosen period. `EquityChartWidgetInner` computes it as `last / base - 1` over `equityDailyPoints`, and the compose writes that curve from `equity_usd`, the dollar level. Two consequences:

- A deposit or withdrawal inside the period counts as return. The glance and the factsheet use flow-neutral returns.
- With YTD selected, the base is the first point of the year, so that day's own return is left out even with no flows.

The parity test mocks this card, so it cannot see the difference, and no plan or review mentions it. The card is unchanged by this phase, opens on 6M, and SC-1 names only the glance and the factsheet. The approved 288 spec also says the chart draws the dollar curve as percent. For those reasons it is not counted as a gap, but the goal says "one performance series". Recommendation: compute the card's period return from `equityDailyReturns` before the UAT.

## Known decisions reviewed

| Decision | View |
|---|---|
| First-day drawdown rule, extended to `scenario.ts` and `sample-basis-ratios.ts` | Agree. It matches the Python metric, and every caller of `drawdowns` passes an index that opens at 1. |
| S2 Total is a dash between Jan 1 and the first return | Agree. In that window the Total differs from the glance, which departs from UI-SPEC S2; it is recorded only in REVIEW.md. |
| 10-shared-day floor | Agree. It reuses the Alpha/Beta floor. The copy needs confirmation. |
| 252 over calendar-filled MT5 rows | Open founder question; not a gap against SC-2 as written. |

## Gaps

**SC-5 is incomplete.** These gates have no neuter record:

| Commit | Gate |
|---|---|
| `9848988ed` | S2 Total year guard; reason on the glance's YTD dash; no compute time under withheld figures |
| `f57a2d89e` | a key with capital and returns stays in the risk section; the one-strategy caption waits for a real second strategy |
| `97fbe1324` | dashes below 10 shared days; one strategy carries 100%; a zero-capital key does not narrow the window; capital unknown with two keys held reads pending |
| `9c8e68b7d` | the factsheet cache key moves with the drawdown rule |

By reading, the new tests assert exact output that the old code would not have produced, so they look able to fail. PROOF-01 asks for the recorded proof.

---

_Verified: 2026-12-23_
_Verifier: Claude (gsd-verifier)_
