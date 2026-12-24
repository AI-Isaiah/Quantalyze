# Phase 311: ROLEWALK - Context

**Gathered:** 2026-12-23
**Status:** Ready for planning
**Source:** the production role walk of 2026-12-22 (16 problems) and the coordinator's brief. Each claim was re-read in the code at `46abbb6b2` before it was accepted.

<domain>
## Phase Boundary

In: problems 1, 4 (PR-1); 5, 6, 7, 8, 10, 11, 12, 13, 14, 15 (PR-2); 9 (PR-3).
Report only: 2 (sign-up mail limit, a founder choice), 3 (My allocation contradicts itself: 289 and 293 own it), 16 (PostHog key, a founder item).
Out: account erasure (Phase 305), the dashboard payload and `queries.ts` (293), the exchange manager (294), any choice of a mail provider.
</domain>

<decisions>
## Implementation Decisions

### PR-1 scenario truth
- **D-01 One window rule.** The composer's window is `draft.window ?? defaultWindowFor(selected spans)`, derived on every render. The frozen local copy (`winStart` / `winEnd` / `windowTouched`) is deleted. `scenario-compare.ts` and `share-resolve.ts` already use exactly this rule, and the draft is saved without a window until the user sets one, so the frozen copy was the only place that could disagree. A window the user applied lives in `draft.window` and is never moved: the "sticky" rule was written for that window and still holds for it.
- **D-02 Calendar labels cover their period.** The strip's YTD TWR and Max DD 12m cells read `ytd_twr` and `max_drawdown_12m`, never `twr` / `max_drawdown`. Both come from the factsheet's `compute()` over the unrounded daily series, anchored to the series' last day (the 169 D-11 and 293 rule). A series that does not cover 1 January gives a dash and says why. Max DD 12m is not in the walk's list; it is the same defect in the next cell.
- **D-03 The compared side is real too.** The live operand of those two deltas is the allocator's composed series (`equityDailyReturns`), because `liveBaselineMetrics.ytdTwr` is itself a whole-period return. No series, no delta.
- **D-04 A left-out member is named.** The composer's blend header counts selected strategies that are not in the figures. The shared page names the ones it has a published series for and counts the rest without naming them, so it discloses nothing the link did not already carry. A strategy still loading is "loading", never "outside window".
- There is no share card image for a scenario link (no `opengraph-image`, no metadata), so there is nothing to align there.

### PR-2
- **D-05** The two ungated admin pages become server pages that call `isAdminUser` like the other 13, and a census test covers every `page.tsx` under `/admin`.
- **D-06** With no engine reason, the wording follows the score.
- **D-07** The page drops candidates that are no longer published, using the published-only read it already makes. No migration. An unreadable status is not treated as archived.
- **D-08** Admin access to an unpublished factsheet is decided per request, after `isAdminUser`, and never enters a shared cache.
- **D-10** The track-record length is the span of the strategy's own return series (`series_start` to `series_end`), the record the same row's Sharpe is judged on. `strategies.start_date` is a hand-entered field that nothing fills.
- **D-11** A CSV strategy's day basis follows its category until the user picks one: crypto categories 365, the others 252. The review step shows both.
- **D-12 to D-15** links go to a page that exists for every role; unknown categories answer not found.

### PR-3
- **D-09** Say what really happens on screen. No provider is chosen. The admin sees when an approval sent no mail.

### P-12 freeze
- No factsheet, book or key figure moves. A scenario that contains an MT5 strategy can show another window's figure in the composer, namely the one its shared page and its compare row already show.
</decisions>

<canonical_refs>
- `DESIGN.md`
- `src/lib/scenario-window.ts`, `src/app/(dashboard)/allocations/lib/scenario-compare.ts`, `src/app/scenario-share/[token]/share-resolve.ts`
- `src/lib/factsheet/compute.ts` (`recordCoversWindow`), `src/app/(dashboard)/allocations/lib/book-glance.ts`
</canonical_refs>
