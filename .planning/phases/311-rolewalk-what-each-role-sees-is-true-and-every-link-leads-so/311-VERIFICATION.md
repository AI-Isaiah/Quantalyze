---
phase: 311-rolewalk
verified: 2026-12-23T02:22:00Z
status: human_needed
score: 7/7 success criteria verified
verified_at_sha: cb273a44358918742c9fda5319998fb64123d241
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 6/7
  previous_sha: 82c2af3f546b21ddd99548e441f0b8e9f1916a56
  gaps_closed:
    - "SC-2: the Max DD 12m cell no longer says it covers the last 12 months when the window is shorter"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "The seven checks under 'Checks after deploy'"
    expected: "Each reads as written there"
    why_human: "Nothing is merged or deployed yet. The verifier's verdict on the code is passed, 7/7; the phase lead set this status so the phase is not counted as complete before the production checks."
drift_subjects:
  - src/app/(dashboard)/allocations/components/ScenarioComposer.tsx
  - src/app/(dashboard)/allocations/components/ScenarioComparePanel.tsx
  - src/app/(dashboard)/allocations/components/ScenarioCompareTable.tsx
  - src/app/(dashboard)/allocations/components/BlendHeader.tsx
  - src/app/(dashboard)/allocations/components/KpiStrip.tsx
  - src/app/(dashboard)/allocations/components/GlancePanel.tsx
  - src/app/(dashboard)/allocations/components/WatchlistPanel.tsx
  - src/app/(dashboard)/allocations/lib/calendar-figures.ts
  - src/app/(dashboard)/allocations/lib/book-glance.ts
  - src/app/(dashboard)/allocations/lib/scenario-compare.ts
  - src/app/(dashboard)/allocations/widgets/outcomes/OutcomesWidget.tsx
  - src/app/scenario-share/[token]/page.tsx
  - src/app/scenario-share/[token]/share-resolve.ts
  - src/lib/scenario-window.ts
  - src/lib/factsheet/compute.ts
  - src/app/api/strategies/[id]/returns/route.ts
  - src/app/(dashboard)/admin/partner-import/page.tsx
  - src/app/(dashboard)/admin/partner-roi/page.tsx
  - src/app/(dashboard)/admin/csv-status/page.tsx
  - src/app/factsheet/[id]/v2/page.tsx
  - src/app/factsheet/[id]/v2/FactsheetView.tsx
  - src/app/factsheet/[id]/not-found.tsx
  - src/app/factsheet/[id]/error.tsx
  - src/app/factsheet/[id]/tearsheet/page.tsx
  - src/lib/admin.ts
  - src/app/(dashboard)/recommendations/page.tsx
  - analytics-service/routers/match.py
  - analytics-service/services/match_engine.py
  - analytics-service/services/metrics.py
  - src/app/(dashboard)/strategies/new/wizard/WizardClient.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/MetadataStep.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/ReviewStep.tsx
  - src/app/(dashboard)/strategies/new/wizard/steps/SubmitStep.tsx
  - src/app/(dashboard)/discovery/[slug]/page.tsx
  - src/app/browse/[slug]/page.tsx
  - src/components/strategy/StrategyTable.tsx
  - src/components/admin/AdminTabs.tsx
  - src/components/admin/AllocatorMatchQueue.tsx
  - src/components/admin/SendIntroPanel.tsx
  - src/components/admin/DeletionRequestActions.tsx
  - src/components/auth/DeleteAccountButton.tsx
  - src/app/api/admin/strategy-review/route.ts
  - src/app/api/admin/intro-request/route.ts
  - src/app/api/admin/match/send-intro/route.ts
  - src/app/api/admin/allocator-approve/route.ts
  - src/app/api/admin/manager-approve/route.ts
  - src/app/api/account/deletion-request/route.ts
  - src/lib/email.ts
  - src/lib/wizardErrors.ts
  - src/components/auth/OnboardingWizard.tsx
deferred:
  - truth: "SC-2 on the Overview glance: YTD TWR prints the whole-period return and Max DD 12m the whole-period drawdown"
    addressed_in: "Phase 293 (open, plan 293-05, held)"
    evidence: "293-05-PLAN: 'The glance's YTD TWR, Sharpe and Max DD 12m are read from bookGlanceFigures(factsheetPayload) ... the glance no longer reads liveBaselineMetrics'. 311-CONTEXT puts the dashboard payload and queries.ts out of this phase for that reason."
---

# Phase 311: ROLEWALK Verification Report

**Phase goal:** Every role sees figures that mean what their label says, only the pages meant for it, and links that open something. The contract is `### Phase 311` in `.planning/ROADMAP.md`.
**Verified at:** `cb273a44358918742c9fda5319998fb64123d241` (branch `phase-311-rolewalk`; not on `main`, not deployed)
**Status:** human_needed: 7/7 in code, the checks after deploy are open
**Re-verification:** Yes. The first verification, at `82c2af3f5`, found one gap, now closed. Criteria 1 and 3 to 6 rest on that reading: none of their source files changed since.

All seven criteria hold in the code this phase owns. The Overview glance still breaks criterion 2, and Phase 293 owns that change.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | One window and one member set for author, saved scenario and shared page | VERIFIED | `ScenarioComposer.tsx:3585-3599`: `coverageWindow = draft.window ?? commonPeriodWindow`, derived on every render. The local copy (`winStart`, `winEnd`, `windowTouched`) has no hit left in the file. `scenario-compare.ts` and `share-resolve.ts` apply the same rule through `defaultWindowFor`. The test runs the real composer, the real `resolveSharedScenario` and the real `computeMetricsForDraft` on one fixture, takes the draft the composer itself saved, and compares return, drawdown, day count, window and members, in both arrival orders. A second test sets a window by hand, delivers a late series, and checks the window did not move and that all three readers leave out the same strategy. |
| 2 | Year-to-date and 12-month labels cover their period | VERIFIED | Year-to-date: `compute().ytd` is null when the series does not cover 1 January, and `KpiStrip.tsx` no longer falls back to `twr`; the cell shows a dash and the reason. Max DD 12m: the trailing 12 months, never the whole period. When the series is shorter, `calendarFigures` sets `max_drawdown_since` and the caption under the figure reads "worst peak-to-trough since (day), less than 12 months". See Closed gap. The Overview glance is deferred to Phase 293. |
| 3 | Admin pages refuse a non-admin; an admin can open a waiting strategy | VERIFIED | All 15 `page.tsx` files under `/admin` call `isAdminUser` on the server. The census reads the pages from disk and has no exception list. On the factsheet, `page.tsx` checks `isAdminUser` for the session user before it builds a service-role client, reads only `status = 'pending_review'`, and builds the payload outside the shared cache. Draft, private and archived stay a 404 for an admin; another user and a visitor get the same 404 as for an unknown id. |
| 4 | Recommendations, track record, CSV day basis | VERIFIED | `fallbackReason(score)` calls a score under 50 a weak fit and never claims a fit above it. Unpublished candidates are dropped only when the published read succeeded, and the rest are renumbered. `track_record_days` is the span of the strategy's own record (`match.py:523-535`), and the select does carry those columns. A crypto category gives 365 until the user picks; the value reaches `csv-finalize` as `asset_class`. CFD is 252 by decision D-11. |
| 5 | No dead link from the walk's list; unknown category is not found | VERIFIED | `/discovery` became `/browse` or the Discovery landing, `/holdings` became `/allocations?tab=holdings` (a real tab). `/browse/<unknown>` and `/discovery/<unknown>` call `notFound()` in the page and in the metadata. The link census checks every quoted in-app link against the routes on disk. |
| 6 | No promise of a mail; the admin is told | VERIFIED | The four promises are gone. I also read the remaining mail wording by hand: what is left is sign-in mail from Supabase Auth, replies a person writes, and legal text. All approval answers carry `email_warning` when no sender exists (`allocator-approve` and `manager-approve` through the throw in `send()`, the others through `isEmailConfigured`), and `AdminTabs` and `AllocatorMatchQueue` show it in a note that survives the row's removal and a tab switch. |
| 7 | PROOF-01 | VERIFIED | All three plans now record their RED runs, round 3 included. At the first verification I ran the matching rules of the three census tests over the base commit's sources: both ungated admin pages, all five dead links and the four mail promises are reported there, and none at HEAD. By reading, the new caption, day and sign-up tests fail on the code before them. Plan 03's first-round RED is still not written down; the census run above covers its wording gate. |

**Score:** 7/7

## Closed gap

**Max DD 12m on a window under 12 months.** The strip printed the drawdown of a 112-day window with the text "worst peak-to-trough in last 12 months". The decision was to keep Phase 293 plan 02's rule, where a short record still shows its drawdown, and to make the text true.

I judge that this meets the criterion. `recordCoversWindow(dates, 365)` decides, which is the same coverage rule the factsheet's return windows use. The day reaches the cell on both paths, scenario and live book, and the caption is visible text in the layout the composer uses, not a tooltip. So the cell states the period it really covers, and no 12-month claim is made for a shorter one. The tests cover both sides: a 400-day series keeps the 12-month text, a 112-day series names 2026-09-01.

One limit remains: the short label above the figure is still `Max DD 12m`, and the caption qualifies it.

## Added since the first verification: the sign-up form

Not one of the seven criteria. `OnboardingWizard.tsx` read its profile update back with a bare `.select()`. The schema dump confirms the cause: `authenticated` may update `telegram` but may not read it, or `email` and four other columns, so the database refused the whole save. The form now asks for `id` only, which that role may read, and a refused save stays on the form and is reported. The unit test applies the column grants, so it fails on the old form. The live-database test makes the same save as a signed-in user and shows the old request refused; it skips on this laptop and runs in CI's live-database lane.

## Deferred to Phase 293

The Overview glance (`GlancePanel.tsx:118-120`, fed by `queries.ts:4005-4007`) still prints the whole-period return as `YTD TWR` and the whole-period drawdown as `Max DD 12m`. Until 293-05 merges, Overview and Scenario can show different numbers under the same two labels for the same book. This phase narrowed `GlancePanel.scenario-parity.test.tsx` to the Sharpe for that reason, so no test reports the difference in the meantime.

## Warnings (not blocking)

- **A loss on the first day of the 12-month window is missed.** `drawdowns()` in `compute.ts:606-608` starts its peak at the first day's closing level. This is finding WR-01 of the Phase 293 review, routed to 293-05. The Scenario strip now has the same defect, because it slices the trailing year. A fix in `compute.ts` covers both.
- **Links to an archived strategy that still lead to a 404:** the outcomes widget, the strategies listed in the composer, and stored optimizer suggestions. Fixed in plan 04 (#1616), which is not on main yet.
- **The shared page counts an unpublished strategy instead of naming it.** This is decision D-04 (it keeps a private name off a public link) and not a gap.

## Tests run for this report

One batch, 17 files, two workers: `Test Files 17 passed (17)`, `Tests 895 passed (895)`, exit 0. It covers the composer, compare panel, calendar figures, KPI strip, shared page and resolver, the three censuses, the admin review lane, recommendations, `MetadataStep`, `AdminTabs`, the deletion and strategy-review routes, and both category pages. The Python tests were read, not run.

At the new head, a second batch of 5 files (calendar figures, KPI strip, sign-up form, its live-database test, mail wording): `Test Files 5 passed (5)`, `Tests 39 passed | 2 skipped (41)`. The two skipped tests are the live-database ones.

## Requirements

None are mapped to this phase. PROOF-01 is criterion 7.

## Checks after deploy

None of these need a decision; they confirm the code on production.

1. Open a shared scenario link and the same scenario in the composer: same window, members and return.
2. As an allocator or manager, open `/admin/partner-import` and `/admin/partner-roi`: both go to the home page.
3. As an admin, open "View factsheet" on a strategy waiting for review: the page opens with the "Waiting for review" notice. The same link signed out is a 404.
4. After the first matching run on the new analytics service: new batches carry `v2.5.0`, the match queue shows real record lengths, and the number of holdings flagged for replacement is still plausible, because scores rise.
5. Approve an account or a strategy: the note says no email went out and names the person.
6. On a phone, `/recommendations`: the "View strategy" button sits below the text.
7. Sign up as a new user, get approved, fill in the last form with a Telegram name and press "Get started": it saves and opens the role's home page. No "Onboarding profile save failed" event appears in Sentry.
8. As an admin, press "Mark Complete" and "Save Note" on an "Intro made" request: both save. After a manager accepts an introduction, a Sentry alert "A manager accepted an introduction" arrives.

Check 8 belongs to plan 04, which was reviewed twice but came after this verification.

## State on 2026-12-24

The verdict above is unchanged: passed in code, `human_needed` for the production checks. Shipped since: #1610, #1608, #1606 (inside #1641), the introduction part of plan 04 (inside #1647) and the Admin role question (inside #1650). Not on main: #1604 and the rest of #1616.

| Check | Result on production | Build |
|---|---|---|
| 1 shared scenario | open, needs #1604 | - |
| 2 partner pages | passed: a manager is sent to their own page, signed out goes to the sign-in, the admin opens both | `368ebf6f4` |
| 3 waiting strategy | passed: the admin reads it under "Waiting for review" without share, print, compare, introduction or allocation controls; two allocators and a visitor get a 404 | `368ebf6f4`, `6faf5ecf4` |
| 4 matching run | partly: the match page shows 10 months of record where it showed 0. Not checked: the number of holdings flagged for replacement. A later change moved the engine on to v2.6.0 | `368ebf6f4` |
| 5 no-mail note | partly: seen after a strategy was sent back, with name and address. Not seen after an account approval, an introduction or a rejected deletion | `000bef973` |
| 6 recommendations on a phone | open | - |
| 7 sign-up form to the end | open: the sign-in service's mail limit stopped a new sign-up after two people | - |
| 8 accepted introduction | passed for the note and "Mark Complete". The Sentry alert needs #1616 | `5287e5c9c` |
| 9 Admin role question (added 2026-12-23) | partly: "Grant" opens the question, Escape and Cancel send nothing and change nothing. Confirming and revoking were not run | `fe2ad482c` |

Also seen on production: "Browse published strategies" opens the list, `/browse/<unknown>` is a 404, and `/discovery/<unknown>` shows the not-found page to an allocator, although with status 200. The no-mail wording on the CSV submit step, the deletion receipt and the tear sheet is live.

---

_Verifier: Claude (gsd-verifier)_
