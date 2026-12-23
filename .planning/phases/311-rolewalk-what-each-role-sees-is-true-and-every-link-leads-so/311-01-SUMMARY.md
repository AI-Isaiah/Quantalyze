---
phase: 311-rolewalk
plan: 01
status: complete
completed: 2026-12-23
---
# 311-01 Summary: one scenario, one set of figures

## Root cause
The composer copied its default window into local state from the first render that had any span. Added strategies' returns are fetched one by one, so the copy held whichever arrived first and the later one fell out as "outside window". A window the user never chose is not saved, so `scenario-compare.ts` and `share-resolve.ts` derived the common period of all selected strategies from the same draft and showed other figures.

## What changed
- `ScenarioComposer.tsx`: the window is `draft.window ?? common period of the selected strategies`, on every render. The local copy, its reset paths and its invalidation effect are gone. A window the user applied lives in the draft and nothing moves it.
- `KpiStrip.tsx`: YTD TWR and Max DD 12m read `ytd_twr` and `max_drawdown_12m` (new `calendar-figures.ts`, on the factsheet's `compute()`), never the whole-period figures. A window that starts after 1 January shows a dash and says why. The "vs current allocation" side uses the allocator's composed daily returns.
- `BlendHeader.tsx` counts selected strategies that are not in the figures. The shared page names those with a published series and counts the others.
- A strategy still loading is no longer listed as "outside window".
- Found on the way: the shared page sent the browser the name of a strategy that is no longer published. It now carries a neutral label.

## RED / GREEN
- Frozen window put back (byte backup, restored, `cmp` clean): `same window, members and figures on all three` fails in both arrival orders with `expected 1 to be 2`; the loading arm fails too. GREEN with the fix.
- Whole-period figures put back into the strip: the two `311` strip tests fail. GREEN with the fix.

## Review rounds
- Code review: 0 HIGH, 3 MEDIUM, all fixed. The compare panel had no returns for a strategy outside the allocation and printed the rest of the blend as the scenario; it now loads them from the composer's route and prints no figure until they are in. The delta could subtract two different years. The shared page said "no longer published" about strategies that never were.
- Silent-failure review: 0 HIGH, 4 MEDIUM, all fixed. The compare column says how many selected strategies are left out. The returns route has its own 60/min limit (it shared the 5/min write budget, so a sixth strategy failed on every reload). The live side of the calendar deltas ends on the scenario's last day. The blend header no longer counts a strategy without returns.
- RED: with these fixes neutered, 3 compare-panel tests and the live-side test fail. GREEN with them.

- Round 3 (re-review of the fixes): 4 MEDIUM, all fixed. The left-out line also shows under the sample floor and counts a book key outside the window; the deltas cover one period on both sides, else a dash; a strategy that answers 404 is left out instead of asking for a reload. RED with the round 2 compare files: 2 failed, 4 passed. GREEN: 1041 passed.
- Verification gap: a 12-month drawdown over a shorter window keeps its figure (Phase 293 plan 02's rule for a short record) and its caption names the day it starts at. RED: 2 failed, 32 passed. GREEN: 1106 passed.
- Independent re-read of round 3 (coordinator's request): the new `calendarFiguresAlongside` tests fail on the round 2 logic (3 failed, 8 passed) and pass on the fix (11 passed). The review found 2 MEDIUM in #1604, both fixed: a failed probe in the returns route answered "not found", and a selected strategy without returns still set the day basis and the divisor in some readers. The PR-4 review found the last case of the second one, a strategy that was taken down. RED: Sharpe 2.562 against 2.128 in both cases, and 404 against 500. GREEN: 810 passed. #1606 was clean.

## Added on 2026-12-23: the sign-up form (own PR, ships first)
`OnboardingWizard.tsx` read its profile update back with a bare `.select()`. `authenticated` may not read email, telegram, linkedin, bio, years_trading or aum_range on `profiles` (measured on PROD, read only), so the save was refused with 42501 and an approved new user could not leave the form. It now asks for `id` only, and a refusal is reported. RED on the old form: 2 failed. A live-DB lane probe makes the same save as a signed-in user and shows the old request refused. No other user-client write in `src` reads all of `profiles` back.

## Known limits
- The Overview glance still prints the baseline's whole-period return as YTD until phase 293's glance change merges. `GlancePanel.scenario-parity.test.tsx` compares only the Sharpe until then.
- A scenario link has no share card image, so there was none to align.
