---
phase: 297-dollarread
scope: PR-2 (readers only), git diff origin/main 65dfcfd4e -- . ':!.planning'
reviewed: 2026-12-20T09:53:17Z
depth: deep
files_reviewed: 29
files_reviewed_list:
  - scripts/live-db-lane-corpus.mjs
  - src/__tests__/computed-at-reader-census.test.ts
  - src/__tests__/phase-149-my-strategies-parity.test.ts
  - src/app/(dashboard)/compare/page.test.tsx
  - src/app/(dashboard)/compare/page.tsx
  - src/app/(dashboard)/discovery/[slug]/page.test.tsx
  - src/app/(dashboard)/discovery/[slug]/page.tsx
  - src/app/(dashboard)/strategies/StrategiesSection.tsx
  - src/app/(dashboard)/strategies/[id]/edit/page.test.tsx
  - src/app/(dashboard)/strategies/[id]/edit/page.tsx
  - src/app/(dashboard)/strategies/new/wizard/page.test.tsx
  - src/app/(dashboard)/strategies/page.key-pill.test.tsx
  - src/app/(dashboard)/strategies/page.merged.test.tsx
  - src/app/(dashboard)/strategies/page.table.test.tsx
  - src/app/(dashboard)/strategies/page.tsx
  - src/app/api/strategies/draft/[id]/route.test.ts
  - src/app/api/strategies/draft/[id]/route.ts
  - src/app/api/strategies/wizard-draft/route.test.ts
  - src/lib/anon-strategies-projection.test.ts
  - src/lib/authenticated-dollar-live-probe.test.ts
  - src/lib/dollar-figures.test.ts
  - src/lib/dollar-figures.ts
  - src/lib/factsheet/viewer-aum.parity.test.ts
  - src/lib/queries.trade-venues.test.ts
  - src/lib/queries.ts
  - src/lib/signed-in-dollar-census.test.ts
  - src/lib/wizard/draft-query.test.ts
  - src/lib/wizard/draft-query.ts
  - src/test/helpers/select-census.ts
findings:
  critical: 0
  medium: 2
  low: 5
  info: 4
  total: 11
  necessity: 1
status: findings
round_2:
  range: 7b671e7cb..d8473645e
  reviewed: 2026-12-20T10:40:00Z
  medium_resolved: [WR-01, WR-02]
  new_findings: { critical: 0, medium: 0, low: 2, info: 3 }
  verdict: no MEDIUM+ open
---

# Phase 297 PR-2: Code Review Report

**Reviewed:** 2026-12-20T09:53:17Z
**Depth:** deep (cross-file: StrategyTable / StrategyFilters / CustomizeDrawer / discovery-prefs, the wizard page and create-with-key, the PR-1 function body)
**Files Reviewed:** 29
**Status:** findings

## Summary

PR-2 does what it says for the live tree: no signed-in reader of `strategies` or `strategy_analytics`
names `aum` or one of the three dollar blobs, through a wildcard, a write-returning select or a
filter. The 30 + 2 column lists match the 32 measured columns, the fail-closed arms of the edit page
and the draft route are right, the import rule of `src/lib/dollar-figures.ts` keeps the client bundle
clean, and `tsc --noEmit` is clean. The nine key test files pass (190 passed, 8 live arms skipped
with no lane).

Nothing blocks the merge. Two MEDIUM findings:

1. **WR-01, user-facing.** Discovery is the first mount that has persisted view preferences (a
   `userId`) AND can run with `showAum` false. A non-allocator can still choose AUM as the default
   sort in the Customize drawer, and a stored AUM sort is still applied. The list is then sorted on a
   field no row carries, while the Sort control shows a different option.
2. **WR-02, test gate.** The signed-in census is fail-open for three read shapes, each proven with a
   scratch harness that ran the census's own `censusProblems` (0 problems for each). There is no
   instance in the live tree today: I resolved every non-literal select constant on a non-target
   table and grepped for the embed and filter forms. Today's tree is clean; the next reader is not
   protected.

Necessity rubric (`necessity-review.md`) was read and applied; one Info-level necessity finding.

## Narrative Findings (AI reviewer)

### Warnings (MEDIUM)

### WR-01: Discovery keeps an AUM sort that the hidden AUM column cannot honour (user-facing)

**File:** `src/components/strategy/StrategyTable.tsx:938-944` (prefs mirror), `src/components/strategy/StrategyTable.tsx:2610-2617` (drawer mount), `src/components/strategy/CustomizeDrawer.tsx:18-26`, `src/lib/discovery-prefs.ts:29-37`, `src/components/strategy/StrategyFilters.tsx:419-430`; triggered by `src/app/(dashboard)/discovery/[slug]/page.tsx:76,117`
**Issue:** Before PR-2, only `/browse` passed `showAum={false}`, and `/browse` has no `userId`, so it
has no persisted prefs and no Customize drawer. PR-2 makes Discovery pass `showAum={false}` to every
signed-in viewer who is not admitted for every listed row, and Discovery does persist prefs. Traced
at `65dfcfd4e`:
- `VALID_SORT_KEYS` still accepts `aum`, and the prefs mirror applies `prefs.sort.key` to `sortKey`
  and `tableSortKey` without checking `showAum`.
- `CustomizeDrawer` gets no `showAum` prop and always offers "AUM" in `SORT_KEY_OPTIONS`. A manager
  who is not an allocator can pick it and save it today.
- With the key set to `aum`, `getSortValue` returns `s.aum ?? null`, which is null for every row
  because `mergeListAum` adds no `aum` key when it hides the column. The list falls back to read
  order, not to Sharpe.
- The Sort `<select>` has `value="aum"` but no matching `<option>` (it is filtered out when
  `showAum` is false). The browser shows the first option, so the control names a sort the list is
  not using.

The same happens to an approved allocator whenever the gated read fails or comes back partial, which
is the case `mergeListAum` is built to handle.
**Fix:** Make the table's own state follow `showAum`, not just its visible controls:
```tsx
// StrategyTable prefs mirror (and the drawer's onSave path)
const sortKeyOk = (k: SortKey) => showAum || k !== "aum";
if (!initialSort) {
  const k = sortKeyOk(prefs.sort.key) ? prefs.sort.key : DEFAULTS.sort.key;
  setSortKey(k); setTableSortKey(k);
  setSortDir(prefs.sort.dir); setTableSortDir(prefs.sort.dir);
}
// and pass showAum to <CustomizeDrawer>, filtering SORT_KEY_OPTIONS the way StrategyFilters does
```
Add a StrategyTable test that mounts with `userId`, `showAum={false}` and a stored `aum` sort, and
asserts the rows come out in Sharpe order.

### WR-02: The signed-in census reads three shapes as clean (fail-open test gate)

**File:** `src/lib/signed-in-dollar-census.test.ts:347,356`, `src/test/helpers/select-census.ts:300,463`
**Issue:** Probe: I copied the census file to the scratchpad and fed each shape below through its
own `cookieProblems` / `censusProblems`. Every one returned **0 problems**:
- **(a) A non-literal or interpolated select on a NON-target table.** Line 347 asks for a
  `NONLITERAL_READS` entry only when `target` is true. Line 356 tests the PRE-substitution text with
  `\b(strategies|strategy_analytics)\b`. So a `portfolio_strategies` read whose select is a constant,
  or a template whose embed sits inside a `${...}`, is never resolved and never needs listing.
  (`portfolio_strategies` does not match `\bstrategies\b`, because `_` is a word character.) This
  contradicts the header's "embeds from ANY table recursed".
- **(b) An embed spelled with the foreign-key column** (`alias:<fk_column>(...)`), a form PostgREST
  accepts. The embed regex at `select-census.ts:300` takes the column name as the table name, so a
  `*` or `aum` leaf inside it is judged against a table that is not a target. This happens with
  either a target or a non-target outer table.
- **(c) Filter methods outside the call regex at `select-census.ts:463`.** `.contains`,
  `.containedBy`, `.overlaps` and `.textSearch` are not read. They are the natural operators on the
  three JSON blobs.

The header's honest scope disclaims split statements and run-time column lists. It does not disclaim
these three. No live instance exists at `65dfcfd4e`: every non-literal select constant on a
non-target table (`KEY_STATUS_COLUMNS`, `PORTFOLIO_ANALYTICS_SELECT`, `KEY_IDENTITY_COLUMNS`,
`LEAD_SELECT`, `ALLOCATOR_PREFERENCES_COLUMNS`, `ENGINE_PREFERENCE_FIELDS`, the holdings `columns`
parameter) names no strategies embed, there is no foreign-key-column embed in `src/`, and none of the
(c) methods is called on a target chain. Plan 11's simulated revoke was a one-off on the lane, not a
standing gate, so the census is the only standing guard that PR-3 will not turn a future reader into
a 42501 outage.
**Fix:** (a) Resolve and check EVERY select. Require a `NONLITERAL_READS` entry for a non-literal
argument on any table, and run the `relevant` test on the substituted text, or simply always run
`selectViolations`. (b) Treat an embed name that is not a known table (for example one ending in
`_id`, or one outside a short allowlist of embeddable tables) as unresolved, and fail it by name.
(c) Add `contains|containedBy|overlaps|textSearch|rangeGt|rangeGte|rangeLt|rangeLte|rangeAdjacent`
to the call regex. Add one fixture per shape to the `CASES` table, so each goes RED first.

### Low

### LR-01: An empty Discovery category shows the AUM controls to any viewer

**File:** `src/lib/dollar-figures.ts:139`, `src/app/(dashboard)/discovery/[slug]/page.tsx:76`
**Issue:** `mergeListAum([], map)` answers `showAum: true` ("nothing to contradict"), so a manager who
is not an allocator, on an empty category, gets the AUM sort option and the AUM filter (and the header
too, if the empty table renders one). That breaks CONTEXT's "a manager who is not an allocator sees no
AUM column". No figure leaks.
**Fix:** In `mergeListAum`, answer `showAum: rows.length > 0 && …`, or have Discovery pass
`showAum && listedStrategies.length > 0`.

### LR-02: The draft route keys its lookup on the URL parameter, not the row

**File:** `src/app/api/strategies/draft/[id]/route.ts:123-124,133`
**Issue:** `readViewerAum(supabase, [id])` and `aumById.has(id)` use the raw route param. The row
lookup `.eq("id", id)` is a uuid comparison, so an uppercase or otherwise non-canonical UUID finds the
draft. The function then answers `strategy_id` in canonical form, `has(id)` is false, and the route
answers 500 `draft_lookup_failed` for the owner's own draft. The edit page and `draft-query.ts`
correctly use the row's id.
**Fix:** Use `data.id` in both calls and in the merge.

### LR-03: Live probe arms (g) and (h) cannot fail before PR-3, and (h) re-types the page selects

**File:** `src/lib/authenticated-dollar-live-probe.test.ts:292-366`
**Issue:** Until PR-3, `authenticated` holds table-level SELECT, so a wildcard would also pass both
arms. Arm (h) also re-builds the My Strategies, edit and compare selects as literals rather than
running the page code, so a page that drifts back to a wildcard leaves (h) green even after PR-3.
Only the census guards the pages statically.
**Fix:** Export each page's select string as a named constant that both the page and the probe use,
or drive the page module with the persona client the way arm (c) drives `getStrategiesByCategory`.

### LR-04: Comments the diff made stale point at the removed signed-in lane

**File:** `src/components/strategy/StrategyTable.tsx:79,427-430`, `src/components/strategy/StrategyGrid.tsx:40`, `src/lib/constants.ts:240`
**Issue:** These comments say "the signed-in lane ... still fill[s]" `aum`, that `showAum={false}` "is
passed ONLY by the public `/browse/[slug]` mount", and that it "is keyed on the mount, never on
missing data". After PR-2 the lane is gone, Discovery and My Strategies pass `showAum`, and the value
is decided from the gated answer. The comments now describe the opposite of the code.
**Fix:** Re-word them to point at `mergeListAum` and `readViewerAum` by symbol.

### LR-05: Row types still claim an `aum` the selects no longer carry

**File:** `src/app/(dashboard)/strategies/[id]/edit/page.tsx:72`, `src/lib/queries.ts` (`getMyStrategies`)
**Issue:** `.single<Strategy & { source: string | null }>()` types `strategy.aum` as present. It is
`undefined` at run time, and `ownerStrategy` is the only thing that makes the form correct.
`getMyStrategies` still returns `RankedStrategyRow` (with `aum`) from a select without it. A future
consumer that reads `strategy.aum` directly compiles cleanly and shows "stated none".
**Fix:** Type the edit read as `Omit<Strategy, "aum"> & { source: string | null }`, and
`getMyStrategies` as `PublicRankedStrategyRow`.

### Info

### IN-01: A restated config constant in a doc comment

**File:** `src/lib/dollar-figures.ts:25-26`
**Issue:** "`max_rows` (1000 in supabase/config.toml)" restates a config value in prose (CLAUDE.md:
cite by symbol, never restate). **Fix:** Say "under `max_rows` in `supabase/config.toml`".

### IN-02: Overclaimed guard — the wizard draft's AUM throw (necessity, judgment)

**File:** `src/lib/wizard/draft-query.ts:244-262`
**Category:** necessity
**Issue:** The throw is meant to stop a draft from being finalized with NULL over its stored AUM.
`finalize_wizard_strategy` writes `aum` and moves `status` off `draft` in one UPDATE
(`supabase/schema/functions/finalize_wizard_strategy.sql:97-99`), so on the paths read, a wizard
draft holds no AUM the wizard wrote. Separately, the wizard page catches the throw and renders a fresh
wizard (`src/app/(dashboard)/strategies/new/wizard/page.tsx:96-106`). A reconnect then dedupes onto
the same draft (create-with-key's draft resolver) and finalizes the fresh form's values, so the claim
"Both callers already treat a throw as no draft" does not give the protection the comment implies.
The guard's real cost: a transient RPC failure hides the resume offer. This is Info because a
non-wizard writer of a draft's `aum` (CSV, admin) was not fully excluded.
**Fix:** Correct the comment to state the protection for the draft route only, or degrade to
offering the draft with `aum: null` for wizard drafts. That decision belongs to a human.

### IN-03: A redundant alias

**File:** `src/app/(dashboard)/strategies/page.tsx:1098`
**Issue:** `const rows = unmergedRows;` exists only to keep the old name. **Fix:** Rename at the use
sites or drop the alias.

### IN-04: `getMyStrategies` has no caller

**File:** `src/lib/queries.ts` (`getMyStrategies`, comment at ~:1322-1329)
**Issue:** The function was narrowed and kept only because pins and a type reference it. It is dead
runtime code (category 3, not necessity). **Fix:** Retire it together with its pins in a later phase.

---

_Reviewed: 2026-12-20T09:53:17Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 2 (fix range `git diff 7b671e7cb d8473645e`, 23 files)

**Verdict: both round-1 MEDIUMs are resolved and the fix range adds no new MEDIUM+.** The working
tree's HEAD (`0f7df19c3`) differs from `d8473645e` only by the origin/main merge (CHANGELOG, VERSION,
package.json, `scripts/dump-sql-functions.ts`), so the tests below ran against the reviewed source.
15 test files, 291 passed and 8 skipped (the live arms, no lane). `tsc --noEmit` is clean. The
census reads the real tree clean.

### Round-1 MEDIUMs

- **WR-01: RESOLVED (`2f467e990`).** `sortWithoutHiddenAum` coerces a stored `aum` sort to
  `DEFAULTS.sort` in the prefs mirror and in `handleOpenCustomize`. `CustomizeDrawer` gets `showAum`
  and filters out the AUM option. The saved sort can only be one the drawer offers. The new test
  (`StrategyTable.browse-no-aum.test.tsx`) mounts with a `userId`, `showAum={false}` and a stored
  `aum` sort. It asserts the Sort menu reads `sharpe` and that the rows come out in Sharpe order,
  which a tie on `aum` would not produce, so the test can fail.
- **WR-02: RESOLVED (`1f82655a4`).** I re-ran my round-1 scratch probes against the new census. All
  five shapes that read clean in round 1 now fail by name:
  - a foreign-key-column embed from a non-target table, and one from `strategy_analytics`, each fail
    as "the embed strategy_id is not a table of database.types.ts";
  - an interpolation on a non-target table fails as "RESOLVERS does not resolve";
  - a non-literal select on a non-target table fails as "not in NONLITERAL_READS";
  - `.contains` on a blob is now a violation.

  A nested `portfolios → portfolio_strategies → strategies(*)` embed is flagged too. The new
  `NONLITERAL_READS` entries resolve from source. `holdingsColumnsFromCallers` fails closed when a
  caller passes a non-literal. The one remaining miss (an order split across statements) is
  disclaimed in the header.

### The four checks requested

- **DESIGN.md, new copy.** "We couldn't load your saved draft. Reload to try again." is sentence
  case, declarative and active (Voice / microcopy section), and uses the caption tier. Tone is LR-06
  below.
- **`after()` legality.** `holdCapture` is imported only by two Server Component pages (Discovery
  and My Strategies), the edit page, the wizard page, and two Route Handlers (the draft GET and the
  wizard-draft route). The bundled Next docs (`node_modules/next/dist/docs/app/api-reference/functions/after.md:8`)
  allow `after` in all of those. Its callback reads no `cookies()` or `headers()` (forbidden inside
  `after` in a Server Component, `:124`). It still runs when the edit page throws after scheduling
  it (`:58`). No `"use client"` module imports it: `dollar-figures.ts` and `draft-query.ts` name it
  only in comments and take it as a parameter, and `ContributionWizardOverlay.tsx` does not import
  it. The `queueMicrotask` fallback covers the no-request-scope case (vitest, the live probe).
- **Double Sentry reports.** None. Each failure is reported once:
  - `readViewerAum` reports a failed read or malformed rows once and returns `null`. A wholly
    malformed answer returns `null` after its one report.
  - The owner-empty capture in `draft-query.ts` and in the draft GET route fires only when
    `aumById !== null`, which is exactly the case `readViewerAum` did not report.
  - The draft GET route calls `readViewerAum` directly and not through `readLatestWizardDraft`, so
    no path reaches both captures.
  - The wizard-draft route's catch and the wizard page's catch only log to the console.
  - `holdCapture` flushes but never captures again.
- **Census on the real tree.** Green (the "no signed-in read ..." arm passes).

### New findings in the fix range

#### LR-06 (LOW): The draft-read failure line uses the muted tone, but DESIGN.md's gate says amber

**File:** `src/app/(dashboard)/strategies/new/wizard/page.tsx:150-156`, `src/app/(dashboard)/allocations/components/ContributionWizardOverlay.tsx:306-312`
**Issue:** DESIGN.md's normative semantic-color gate reserves Muted for "steady-state, honest-empty
... nothing to flag" and gives a user-recoverable disclosure the Amber tone. A failed read that a
reload may recover is the amber case. The in-repo precedent agrees: `FactsheetView.tsx:3316` renders
a `price_read_failed` reason in `text-warning` and a steady absence in `text-text-muted`. The copy
is fine.
**Fix:** `text-caption text-warning` on both lines.

#### LR-07 (LOW): The census's embed-name check also rejects a bare `count()` item

**File:** `src/lib/signed-in-dollar-census.test.ts` (the embed-name check in `scanSource`), `src/test/helpers/select-census.ts:304`
**Issue:** A top-level aggregate item such as `count()` matches the embed regex, so it is reported
as "the embed count is not a table" (my probe). This fails closed, and no live read uses the form
today. A future legitimate aggregate select would get a misleading message.
**Fix:** Skip `count|sum|avg|min|max` followed by `()` with an empty body before the embed regex.

#### Info

- **IN-05.** With a stored `aum` sort and `showAum` false, `handleOpenCustomize` seeds the draft
  with the coerced sort while `persisted` still holds `aum`. The drawer therefore opens "dirty"
  (`CustomizeDrawer.tsx:147-150`), and Save writes the default. This is harmless, and it erases the
  stale key.
- **IN-06.** `sortWithoutHiddenAum` runs only in the once-per-mount mirror and when the drawer
  opens. If a refresh flips `showAum` from true to false without remounting (the table is keyed on
  `user:slug`, not on `showAum`), a LIVE `aum` sort chosen while the column showed stays applied.
  This needs a gated-read failure on a refresh after a successful load, so it is rare.
- **IN-07.** LR-02 from round 1 (the draft GET route keys its lookup on the raw param `id`) is still
  open, and the new owner-empty capture reports `extra: { id }` from the same param. It is LOW and
  unchanged.

_Round 2 reviewed: 2026-12-20T10:40:00Z (gsd-code-reviewer, deep)_
