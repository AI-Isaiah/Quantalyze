---
phase: 311-rolewalk
plan: 02
subsystem: admin gates, recommendations, factsheet lanes, match engine, CSV wizard, in-app links
requires: []
provides:
  - "every page under /admin gates on isAdminUser, with a census read from disk"
  - "admin review lane on /factsheet/[id] (pending_review only, never cached)"
  - "track_record_days = span of the strategy's own return record; ENGINE_VERSION v2.5.0"
  - "census: every quoted in-app href opens a page"
status: complete
completed: 2026-12-23
---

# Phase 311 Plan 02: the walk's medium and small problems

## What changed, one commit per problem

| Problem | What a user sees now |
|---|---|
| 5 | A non-admin who opens Partner import or Partner ROI is sent to their home page; a visitor to sign-in. |
| 6 | With no engine reason a card reads "Among the closest matches available, but a weak fit." under a score of 50, and "Among the closest matches for you." from 50 up. The header says "The closest matches to your mandate, up to 3. Updated daily." |
| 7 | A strategy archived since the last batch is gone from the list and the rest are numbered 1, 2. If all are gone: "No current recommendations". |
| 8 | "View factsheet" on the review card opens the factsheet under a "Waiting for review" notice, with no share, print, compare, intro or allocation control. The CSV status page links pending rows too. |
| 10 | The match queue shows the real record length, and scores rise (below). |
| 11 | A CSV with category Crypto SMA starts on 365 days, CFD and TradFi on 252. With a connected key the class is locked to what the server stores. The review step shows Category and Asset class. |
| 12 | "Browse published strategies" opens /browse. The watchlist's "Browse strategies" opens the Discovery landing. "View Holdings" in the outcomes widget opens the Holdings tab (it went to /holdings, also a 404; the new census found it). |
| 13 | On a phone "View strategy" is a row under the text. |
| 14 | /browse/nope and /discovery/nope answer not found. |
| 15 | Enter in "Name this scenario" saves, once. The watchlist badge counts the rows its list can show. |

## The admin lane (T-311-02, T-311-03)

- Order: published probe, session read, owner probe, then `isAdminUser` for the session user, then the service-role read. The admin check does not depend on whether the row exists.
- The service-role read and the build are both limited to `status = 'pending_review'`, the admin queue's own membership. Draft, private and archived stay a 404 for an admin.
- The payload is built directly. `unstable_cache` is not called on this lane. Metadata stays noindex with the generic title.
- Residual: the data-source line reads "—" on this lane. The published signal is empty for a pending row, and the owner's tier read is limited to the request client by its own rule. Dollar figures follow the existing AUM rule, so an admin whose role is manager only does not see AUM there.

## How scores change (problem 10)

`track_record_days` was 0 for every strategy. It is now the covered days from the first to the last return day (from `headline_since` when that is later, the record the Sharpe is judged on). It feeds three places:

1. The track-record sub-score, `min(1, days / 730)`: weight 0.25 in screening mode, 0.15 in personalized mode.
2. One of the three parts of preference fit, `(days - minimum) / minimum` clamped to 0..1.
3. The minimum itself (`min_track_record_days`, default 180). With 0 days everybody failed it, so the filter was relaxed for every allocator who had not set the minimum to 0. Now it is relaxed only when fewer than 5 strategies pass. On relaxation every hard-eligible strategy is scored, as before.

Default preferences, no ticket data, measured with `score_candidates`:

| Strategy | Before | After |
|---|---|---|
| 13 months (397 days), Sharpe 0.98, max DD -28% | 38.1 | 63.7 |
| 13 months, Sharpe 2.0, max DD -10% | 51.5 | 77.1 |
| 13 months, Sharpe -0.2, max DD -40% | 31.5 | 57.1 |
| 60 days, Sharpe 0.98, max DD -28% | 38.1 | 40.1 |
| 3 years, Sharpe 0.98, max DD -28% | 38.1 | 75.1 |

A 13-month record gains 25.6 points in screening mode, and by the weights 14.2 in personalized mode (8.2 track record, 6.0 preference fit). Five such strategies in the universe: relaxed before, not relaxed after.

Consequences:
- A poor strategy with a long record can pass 50. That is why the fallback text from 50 up claims only a place in the list, never a fit.
- `FLAG_COMPOSITE_THRESHOLD` (50) also decides which holdings are flagged for a replacement. Higher candidate scores can flag more holdings.
- Once 5 strategies pass an allocator's own limits, those limits (Sharpe, drawdown, type, style) start to exclude again.
- The reasons "Comfortably above the minimum track record" and "Long track record" can appear again. "High-conviction screening pick" is removed: it was a verdict given on Sharpe and length whatever the score.
- `ENGINE_VERSION` v2.4.0 to v2.5.0, so cached batches are scored again on the first cron run after the deploy. No weight changed.

## RED / GREEN

RED was measured by writing the base version of the sources over the fixed ones and restoring from byte copies (checked equal).

- Python, base `match.py` and `match_engine.py`: `5 failed, 1 passed`. Fixed: `619 passed`; mypy strict `no issues found in 156 source files`.
- TypeScript, 14 sources at base: `37 failed | 260 passed`, with at least one failure for each of problems 5, 6, 7, 8, 11, 12, 13, 14 and 15.
- Admin lane mutations: no admin check, 2 failed; through the shared cache, 4 failed; any status, 3 failed.
- GREEN, on the committed tree: tsc and eslint clean; vitest `2304 passed | 30 skipped | 1 failed` over 99 files; pytest `890 passed, 1 skipped`.
- The one failure is `StrategyTable.default-mounts.test.tsx` (Discovery mount). It fails the same way with every source at the base commit: the rendered tab list has `outline: medium` where the fixture has `outline: none`, in this laptop's shared node_modules. CI's own install decides it.

## Not done, or doubtful

- Links to an archived strategy that still 404, each needs more than a small change: outcomes widget (the row carries no status, `queries.ts`), scenario composer constituents, and stored optimizer suggestions. The watchlist and Compare read under RLS / published-only and are clean.
- When every watched strategy is hidden, the watchlist tab shows no badge, and its list says "No strategies match your filters."
- If the read of a single key's venue comes back empty, the wizard cannot name the class: the select is then editable, as on a CSV, and the server still decides by the attested venue.
- `StrategyGrid`'s health score reads the same unfilled `start_date`, so its track-record part (a quarter of the score) is 0 for every strategy. The fix changes `computeHealthScore`'s input, more than one line. `StrategyHeader`'s "Live since" reads it too, but no page mounts that component.

## Review round 1 (four MEDIUM)

| Finding | Fix |
|---|---|
| A pick equal to its category's class was lost after Review | The draft carries `assetClassPicked`, wizard state only, never sent |
| Review named a class the server does not store | `WizardClient` passes `serverAssetClass`: a composite is crypto, a single key takes `assetClassForExchange(venue)`. `MetadataStep` locks the select to it. Only the CSV mount passes null and follows the category |
| CFD defaulted to 365 | The `cfd` slug is excluded: 252, like every CFD venue |
| "Min track record" read `start_date` and emptied every list | It is one more range filter on the span the Track column sorts on. A row with no readable record is excluded and counted in the "Not shown" line |

The admin census now reads each top-level declaration of a page, so a service-role read in `generateMetadata` needs its own check first.

RED, base sources (`MetadataStep`, `WizardClient`, `StrategyTable`) under the new tests:
`8 failed | 194 passed`: pick survives Review; CFD on 252; the server's class for crypto and traditional (`MetadataStep`); composite, MT5 and crypto key (`WizardClient`); Min Track Record (`StrategyTable`).
RED, the metadata gate removed from the real `admin/match/[allocator_id]` page: `1 failed | 8 passed`.

GREEN: `211 passed` over the four files; tsc and eslint clean. Reference run over 125 files: `2722 passed | 30 skipped | 2 failed`. One was the copy census: the new "Track" label was typed by hand. It now comes from the glossary (`termLabel`), and the census is green on a rerun with its exception list unchanged. The other is the `StrategyTable.default-mounts` failure described above.
