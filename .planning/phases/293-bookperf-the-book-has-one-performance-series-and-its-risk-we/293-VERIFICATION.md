---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
verified: 2026-12-23T02:33:16Z
status: human_needed
score: 5/5 success criteria verified in code; 6 founder or deployed checks remain
verified_at_sha: 0f45e78b8f595e0ebe21e4d9143d9ebf0c312cdb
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
re_verification:
  previous_status: gaps_found
  previous_score: 4/5
  gaps_closed:
    - "SC-5 / PROOF-01: neuter records for the review-fix gates (N26 to N36)"
  gaps_remaining: []
  regressions: []
gaps: []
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
**Verified:** 2026-12-23, on the stacked branch at `0f45e78b8`
**Status:** human_needed
**Re-verification:** Yes, after the SC-5 gap was closed. Only planning files changed since the first run at `232a5b486`.

The code meets all five success criteria. The first run found one gap, missing proof records for the gates that four review-fix commits added. Records N26 to N36 close it. What remains needs the founder or a deployed build.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Glance and factsheet show one return; a test fails on another engine; contributions shown | VERIFIED | `AllocationDashboardV2` builds one `factsheetPayload` and passes `bookGlanceFigures(factsheetPayload)` to the glance; it no longer reads `liveBaselineMetrics`. The parity test uses the real builder and the real `FactsheetBody`, with a baseline that disagrees. The compose links contributions with Carino and stores them. The S2 column prints them, and its Total sums every stored entry. |
| 2 | Any crypto leg 365, pure MT5 252, from the legs | VERIFIED (literal rule) | `return_legs` to `readReturnLegs` to `bookAssetClass` to both the builder and `AlphaBetaDecomposition`. Absent, empty or unknown legs read crypto. There are tests for each arm at helper, payload, dashboard and widget level. |
| 3 | The stamp is the compute time, or says there is none | VERIFIED | The builder uses `computedAt ?? NEVER_COMPUTED_STAMP`; the clock fallback is gone. `derivedCurveComputedAt` comes from the stored row's `computed_at`. The fake-clock test finds the load day in neither the caption nor the Terms row, which prints a dash. |
| 4 | Risk weights are capital shares; a key with no holdings rows gets its weight; test failed first | VERIFIED | `bookRiskInput` takes weights from `buildStrategyRows` (the terminals) and never from holdings. The equal-weights branch is deleted. The SC-4 test expects 60.0% / 40.0%; plan 07 records `0.0%` on the old adapter. Correlation has no weights, so it covers the keys that hold capital, as CONTEXT reads this criterion. |
| 5 | PROOF-01 recorded for every gate | VERIFIED | N0 to N25b cover the planned gates and N26 to N36 the review-fix gates, each with edit, command, RED and GREEN lines. See SC-5 re-check. |

**Score:** 5/5

## Tests run by the verifier

| Command | Result |
|---|---|
| vitest, one run: the gates named in the request plus `book-performance` (with the Python name pin), `book-glance`, `allocator-portfolio-payload`, `compute.dd` | 15 files, 392 passed |
| `pytest tests/test_allocator_equity_contributions.py` | 31 passed |
| N26 and N34 repeated on re-verification, restored from a byte copy | both RED on the recorded arm, `cmp` 0, GREEN again |

The byte pin in `test_allocator_equity_writer_basis.py` was not run here. CI on #1609 and #1612 was still pending at the first run and was not read again.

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
| PROOF-01 | Satisfied for this phase; it stays open until the milestone audit |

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

## SC-5 re-check

Each neuter was compared with the diff of the fix it covers. No gate from the first run's list is missing.

| Commit | Gate | Record | Does the neuter remove the guard? |
|---|---|---|---|
| `9848988ed` | S2 Total year guard | N26 | Yes, the year comparison always passes, as before the fix. Repeated by the verifier. |
| `9848988ed` | reason on the glance's YTD dash | N27 | Yes, restores the pre-fix cell |
| `9848988ed` | no compute time under withheld figures | N28 | Yes, restores the pre-fix condition |
| `9c8e68b7d` | cache key moves with the drawdown rule | N29 | Yes, as far as a literal pin can: a key other than v40 is RED. No test can tell that a future rule change needs a new key. |
| `f57a2d89e` | a key with capital and returns stays in the risk section | N30 | Yes, restores the pre-fix filter |
| `f57a2d89e`, `97fbe1324` | the one-strategy caption waits for a real second strategy | N31, N32 | Yes, one drops the caption's condition, the other counts series instead of keys held |
| `97fbe1324` | capital unknown with two keys held reads pending | N33, N32 | Yes, N33 restores the pre-fix condition |
| `97fbe1324` | dashes below 10 shared days | N34 | Yes, restores the old floor of 2. The 9-day arm is RED and the 10-day arm stays green, so the boundary is pinned. Repeated by the verifier. |
| `97fbe1324` | one strategy carries 100% | N35 | Yes, flat and one-day series are both RED |
| `97fbe1324` | a zero-capital key does not narrow the window | N36 | Yes, removes the filter |

The raw run output agrees with the records: every neuter exited 1 with the named arm first, `cmp` was identical, and the rerun was green. The backups are also identical to the files at this commit.

One smaller note, not a gap: the opening-level fix in `scenario.ts` and `sample-basis-ratios.ts` (`a0e464faf`) has its RED and GREEN lines in the plan 05 close-out but no command. No Phase 293 requirement rests on the Scenario engine.

293-SECURITY.md now exists and reports 23 of 23 threats closed. It was not re-audited here.

## Records update 2026-12-24 (status unchanged)

- **Plans 04 to 09 are live.** #1609, #1612 and #1618 were merged as one run, #1618, v0.133.162.150 (`b2e6c7cdd`), with 27 of 27 checks green (2 skipped); Vercel and Railway reported it deployed the same day.
- **What changed at the refresh:** Max DD 12m in the glance has two decimals, as the factsheet strip has since Phase 313. The real year-to-date figure replaced U29's "Cumulative Return since". A finished year is named in the tile and the table. The factsheet shows a `Computed` row for an allocation, and leaves it out when no compute time exists.
- **Human item 1 is closed by #1618:** the return beside the equity curve now compounds the factsheet's daily returns.
- **Human item 3, stored-data side, measured 2026-12-24** (read-only, marker query first, the founder's six allocations, with his approval; before the merge, from the row the page reads now). Every stored row carries `return_legs` and `key_contributions`. In each allocation the stored contributions, linked in Python, add up to the compounded year-to-date return of the stored daily returns. Every allocation has a crypto leg, so all annualise on 365; the 252 rule applies to none of them today.
- **Human item 4, stored-data side:** in the three allocations with Deribit keys, the key without holdings rows holds 70 to 98 percent of the capital, and carries 1 to 4 percent of the risk over the days all keys share.
- **First-day drawdown rule:** the page's function equals `_max_drawdown_from_wealth` on 400 random series, half of them opening on a loss. A strategy's headline Max DD is the stored figure and does not move.
- **Still open, so the status stays `human_needed`:** items 3 and 4 on the rendered page, item 5 (the 320px view), item 6 (founder UAT, copy and defaults), and item 2 (252 periods over calendar-filled MT5 rows; no allocation is affected today).
- **New for the founder:** beside the equity curve, ALL prints a very large return for an allocation whose record began with a small, fast-growing account. It is the figure the factsheet prints.
- **Still to ship in this phase:** the scenario by capital (D2) and the first two days of a new account (D1b, waits for the founder's answer). See `293-MULTIKEY-FIXES.md`.

---

_Verified: 2026-12-23_
_Verifier: Claude (gsd-verifier)_
