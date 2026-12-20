---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 05
subsystem: allocations UI / glance panel (UI PR, held under P-12)
tags: [aum, key_terminals, glance, AumRow, strategies-cell, census, proof-01]
requires: [289-01, 289-02, 289-03, 289-04]
provides:
  - src/lib/aum-breakdown.ts (client-safe: KeyTerminal, readKeyTerminals, allocationAum, StrategyRow, buildStrategyRows, KEY_TERMINALS_FIELD, KEY_OMISSIONS_FIELD, AUM_BASIS_TOKENS)
  - MyAllocationDashboardPayload.keyTerminals (optional; null when the curve is hidden or the row predates 289)
  - AumRow, the first row of the glance (figure, two-part stamp, strategy line and the refused, partial and one-key readings)
  - the Strategies cell (G1) in place of Allocation equity
  - aum-breakdown-literal-pin.test.ts and aum-source-census.test.ts
affects: [289-06 to 289-13]
tech-stack:
  added: []
  patterns: [defensive JSONB reader modelled on readFailingKeyExits, cross-language literal pin, comment-stripped import census with a vacuity fence]
key-files:
  created:
    - src/lib/aum-breakdown.ts
    - src/lib/aum-breakdown.test.ts
    - src/__tests__/aum-breakdown-literal-pin.test.ts
    - src/__tests__/aum-source-census.test.ts
  modified:
    - src/lib/queries.ts
    - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
    - src/app/(dashboard)/allocations/components/GlancePanel.tsx
    - src/app/(dashboard)/allocations/components/GlancePanel.test.tsx
    - src/app/(dashboard)/allocations/components/GlancePanel.scenario-parity.test.tsx
    - src/app/(dashboard)/allocations/AllocationDashboardV2.unpriced-check.test.tsx
    - src/app/(dashboard)/allocations/HoldingsTabPanel.positions-header.test.tsx
key-decisions:
  - "The AUM figure is allocationAum(equityHistoryState, equityDailyPoints): the accepted curve's last point, formatted with formatUsd; no holdings or exposure value can reach it"
  - "keyTerminals is optional on the payload (as failingKeyExits is) so legacy fixtures compile; the producer always sets it, null while rebuilding or pre-289"
  - "A figure with zero strategy rows prints no strategy line and a dash in the Strategies cell, never '0 strategies' (no 288 reading exists)"
  - "The refused caption points at the note below and the 198-UAT-01 pin is narrowed to cells that print a value, not deleted"
requirements-completed: [BAUM-01, EXPO-02, PROOF-01]
status: complete
commits: 5
plan_head_before: e6bfe83a2f0fb66af45be64993eca42370da681a
plan_head_after: 649b01151632ae4ce9dc6f2417ed46163872c2ec
actuals:
  tokens: 15400   # chars/4 over the realized diff (61,458 chars), plan_head_before..plan_head_after
  tasks: 3
  commits: 5
duration: ~35min (approximate, from commit times)
completed: 2026-12-20
---

# Phase 289 Plan 05: The AUM headline row (UI tracer) Summary

My allocation's glance now opens with one AUM figure, the accepted equity curve's last point, with its "As of ... · computed ..." stamp and strategy line, and the holdings-sum "Allocation equity" cell gives way to a "Strategies" count. The holdings sum cannot reach the figure in any state. The UI PR is HELD under P-12: nothing here is merged.

## What changed

- `src/lib/aum-breakdown.ts` (new, client-safe: it imports only `captureToSentry` and `formatCloseDay`). `readKeyTerminals` returns null unless the payload is a version 2, trustworthy object with a `key_terminals` array; keeps only entries for keys the owner holds, with a finite `level_usd`, calendar-valid days and a basis in the closed set or null; sorts by id; reports a dropped entry once with counts only. `allocationAum` is the last curve point when the state is ready. `buildStrategyRows` joins terminals with the dated entries of `unpricedNativeAccounts` that hold no terminal, labelled by `apiKeyLabelById`.
- `queries.ts`: `keyTerminals` on `MyAllocationDashboardPayload`, in `derivePhase07Fields`' `Pick` and return, set by the producer as `equityHistoryState === "ready" ? readKeyTerminals(derivedPayload, apiKeys) : null`. Sites that name `failingKeyExits` and were CHECKED, not twinned: the three `keyDataGapsInput` / `deriveKeyDataGapsField` / `deriveSharedAccountFailingGroupsField` `Pick`s and its `phase07.failingKeyExits ?? []` line (they feed a gap computation `keyTerminals` has no part in). The two `...phase07` spreads carry the field.
- `AllocationDashboardV2.tsx`: `aum` and `strategyRows` memos, passed with `derivedCurveComputedAt` to `GlancePanel`.
- `GlancePanel.tsx`: `AumRow` inside the existing `@container` host above the groups grid, separated by an interior hairline; stamp right of the eyebrow at `@lg`, under the figure below it; `aria-describedby` only when the stamp renders. State precedence: no figure -> refused caption; figure, no rows known -> partial line; one row -> one-key line; several -> count line (`{n} strategies · {m} counted in AUM`, `{n} strategies` when `m = n`). The `Strategies` cell (`glance-strategies`) replaces `Allocation equity`; `bookEquityUsd`, `unreportedDerivativeCaption` and `unreportedDerivativeCount` left the file.
- Two tests that mount `GlancePanel` directly gained the three new props (`GlancePanel.scenario-parity.test.tsx`, `HoldingsTabPanel.positions-header.test.tsx`).

## RED / GREEN records

Task 1 tracer (`GlancePanel.test.tsx`, before any source edit):

```
FAIL  GlancePanel.test.tsx > 289-05 S1: the AUM row opens the glance (BAUM-01, EXPO-02) > tracer: the figure is the curve's last point, with its two-part stamp and the one-key line, never the holdings sum
TestingLibraryElementError: Unable to find an element by: [data-testid="glance-aum-row"]
Tests  1 failed | 29 passed (30)
```
After Step 4: `Test Files  1 passed (1)  Tests  30 passed (30)`; `npm run typecheck` clean. `⚡ Tracer verified end-to-end — expanding` (the tracer verify was re-run after its commit).

Task 2 arms (test commit `ee76df5c7`, before the AumRow states): `Tests  5 failed | 34 passed (39)` — the five RED arms were `several strategies`, `several strategies, all counted`, `refused (rebuilding)`, `refused (ready with an empty curve)` and `partial`. After `aa271e1ab`: `Test Files  3 passed (3)  Tests  68 passed (68)`. (The reader and pin tests pass on first run because the reader was written in Task 1; they are made to bite by N5-B and N5-C.)

Task 3 G1 absence arm (`a75eec431`, RED): `Tests  13 failed | 53 passed (66)` over the four edited test files, including `Rule 9: the removed cell, its label and its holdings-sum figure are gone from the glance` and `prints the number of strategy rows in the shipped Cell value style`; the census arm failed alone with `GlancePanel.tsx names bookEquityUsd in code (EXPO-02): expected 2 to be +0` (HEAD count 2, as the planner measured). After `649b01151`: `-t '289-05 G1'` is `Tests  5 passed | 38 skipped (43)`, and the census is `Tests  4 passed (4)`.

## PROOF-01 records

Byte backups in the session scratchpad; restore by `cp`, verified by `cmp`; no git checkout, restore or stash.

| Id | Neuter | First RED | Restore | GREEN |
|---|---|---|---|---|
| N5-A holdings sum as AUM | `GlancePanel.tsx`: `aum={aum}` became `aum={aum ?? { usd: equity ?? Number.NaN, asOfDay: "2027-03-15" }}` (the holdings sum is 310,000 in the fixture, different from the 1,250,000 curve) | `FAIL ... > refused (rebuilding): the figure is a toneless dash ...` and `refused (ready with an empty curve)`; `AssertionError: expected '$310,000' to be '—'`; `Tests  2 failed \| 37 passed (39)` | `cmp ok` | `Tests  39 passed (39)` |
| N5-B reader trusts the row | `aum-breakdown.ts`: ` \|\| record.is_trustworthy !== true` removed | `FAIL aum-breakdown.test.ts > readKeyTerminals > is null for an untrustworthy payload (the figures are not the owner's to see)`; `1 failed \| 22 passed (23)` | `cmp ok` | `23 passed (23)` |
| N5-C pin drift | `KEY_TERMINALS_FIELD = "key_terminals"` became `"key_terminal_levels"` | `FAIL aum-breakdown-literal-pin.test.ts > ... > the reader's exported field names are the pinned names`; `1 failed \| 5 passed (6)` | `cmp ok` | `6 passed (6)` |
| N5-D census bites | `GlancePanel.tsx`: the `bookEquityUsd` import and one use re-added | `FAIL aum-source-census.test.ts > ... > GlancePanel.tsx names neither holdings-sum function in code`; `AssertionError: ... names bookEquityUsd in code (EXPO-02): expected 2 to be +0`; `1 failed \| 3 passed (4)` | `cmp ok` | `4 passed (4)` |
| N5-E narrowed 198-UAT-01 pin still bites (not in the plan; added because the pin was edited) | `GlancePanel.tsx`: `<span className="sr-only">See the note below.</span>` added inside the YTD cell | all nine `198-UAT-01 ... reason X` arms FAIL (among 17 failures: `Tests  17 failed \| 22 passed (39)`) | `cmp ok` | `39 passed (39)` |

## Deviations from Plan

**1. [Rule 3 - Blocking] The 198-UAT-01 pin collides with the approved S1 caption.**
- **Found during:** Task 2 (planning, before writing code).
- **Issue:** `GlancePanel.test.tsx` asserted `document.body.textContent` does not match `/note below/i` for every rebuilding reason. The approved S1 refused caption ends "See the note below." and renders in exactly those states, so all nine arms would go RED. The copy is verbatim and cannot change.
- **Fix:** the assertion now removes the AUM row's own text before applying the original `/note below/i` rule to the rest of the body, so the 198-UAT-01 invariant (a cell that prints a value never points at the note) is kept for everything else. N5-E shows it still bites. The comment in the test names this plan and the reason.
- **Files:** `GlancePanel.test.tsx`. **Commit:** `ee76df5c7`.

**2. [Rule 3 - Blocking] Pins outside the plan's file list followed G1 and the new props.**
- `HoldingsTabPanel.positions-header.test.tsx` mounted `GlancePanel` (needed the three new props) and pinned the Positions header byte-equal to the glance's `glance-book-equity` and the derivative caption in both places. Both assertions now say the glance no longer prints them; the header assertions are unchanged. `AllocationDashboardV2.unpriced-check.test.tsx` U4's non-vacuity guard moved from `glance-book-equity` to `glance-strategies`. Commits `003ce0796`, `a75eec431`.

**3. [Rule 2 - correctness] Two edge readings the plan does not cover.**
- A figure with zero rows (the reader dropped every entry, or an empty `key_terminals`) prints no strategy line (never "0 strategies") and a dash in the Strategies cell (never a 0 beside a printed AUM). Pinned by arms in both describes. Also, the Strategies cell is a dash whenever AUM is refused, even if stale terminals are in props: S2 does not render when AUM is refused.
- The refused caption carries its own testid (`glance-aum-caption`); `glance-aum-line` is the strategy line only.

**Total deviations:** 3 (2 blocking test follow-ups, 1 correctness edge). **Impact:** none on the contract; all copy is verbatim from the UI-SPEC.

## For 289-12's checkpoint (flagged interims, none ruled here)

- The S1 eyebrow is plain `AUM` text; wrapping it in `Term k="aum" context="allocation"` needs the glossary length ruling (the approved definition is 211 characters, the shipped limit 200).
- OI-8: the Strategies cell prints a dash when S2 is not rendered, and also for a figure with zero rows.
- OI-1: the `Excludes {n} derivative position(s) ...` caption left the glance with the removed cell; the Holdings Positions header keeps it as shipped.
- The refused caption says "See the note below." even when no note renders (a ready curve that is empty, with no missing-data line). Copy is verbatim; the dangling pointer in that one state is the founder's call.
- The "n" count is key rows only (OI-11) and includes a dated-unpriced key without a terminal as a row with no capital (OI-12).

## Known Stubs

None. `strategyRows` feeds only the strategy line and the Strategies count; S2 and S3 are 289-06 to 289-08.

## Self-Check: PASSED

- Acceptance greps: `readKeyTerminals` export = 1, `keyTerminals` in queries.ts = 4, `AumRow` in GlancePanel = 2, `server-only|supabase/server` in aum-breakdown.ts = 0, partial line = 1, refused caption = 1, `glance-strategies` = 1, `glance-book-equity` in GlancePanel = 0.
- `npx vitest run 'src/app/(dashboard)/allocations' src/lib/aum-breakdown.test.ts src/lib/degrade-warnings.test.tsx src/__tests__/aum-breakdown-literal-pin.test.ts src/__tests__/aum-source-census.test.ts src/__tests__/copy-census.test.ts src/__tests__/degrade-warning-scan.test.ts src/__tests__/computed-at-reader-census.test.ts`: all pass except `RiskTabPanel.book-series.test.tsx` once under full-directory load (a lazy-widget loading race, "Loading var-expected-shortfall"); it passes alone (`Tests  3 passed (3)`) and does not touch this plan's files.
- `src/lib` full run also failed `upstash-ratelimit.pin.test.ts` (4 tests; reads the symlinked `node_modules`, touches no file of this plan) and timed out once in `return-stats.single-source.test.ts` (5000 ms under load; passes alone). Not fixed, out of scope.
- `npm run typecheck`: clean. `eslint` on every file this plan changed: clean. `npm run lint` (eslint over `src/` plus the five scripts): exit 0.
- The UI PR is not opened or merged here (P-12).
