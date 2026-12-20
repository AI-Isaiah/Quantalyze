---
phase: 288-bookdesign-the-portfolio-screens-have-an-approved-design-bef
verified: 2026-12-20T00:00:00Z
status: passed
score: 5/5 must-haves verified
verified_at_sha: edc33ef0f99bdf67e4a14cd5d4185235ffd0cac2
drift_subjects:
  - .planning/phases/288-bookdesign-the-portfolio-screens-have-an-approved-design-bef/288-UI-SPEC.md
  - .planning/phases/288-bookdesign-the-portfolio-screens-have-an-approved-design-bef/288-CONTEXT.md
  - DESIGN.md
behavior_unverified: 0
overrides_applied: 0
---

# Phase 288: BOOKDESIGN Verification Report

**Phase Goal:** The portfolio screens get one designed layout, written as a UI-SPEC under `DESIGN.md`, and the founder approves it before any of them is built (P-16). The deliverable is a document, not code (ROADMAP `### Phase 288`, requirement DESIGN-01).
**Verified:** 2026-12-20, at `edc33ef0f99bdf67e4a14cd5d4185235ffd0cac2` on branch `phase-288-bookdesign`
**Status:** passed
**Re-verification:** No, initial verification

Phase 288 is design-only and has no PLAN.md files, by design (ROADMAP: `**Plans:** 0 plans`). Must-haves are the five ROADMAP success criteria. `288-SUMMARY.md` does not exist, so there was no summary claim to distrust. Every verdict below comes from reading the deliverable and from grep at HEAD.

## Goal Achievement

### Observable Truths

| # | Truth (ROADMAP SC) | Status | Evidence |
|---|---|---|---|
| SC-1 | A UI-SPEC using DESIGN.md tokens, type and spacing covers every listed portfolio screen, and each figure names its stored field. | VERIFIED | Details below. |
| SC-2 | Every screen has a one-strategy and a several-strategy state, for key and CSV-dailies strategies, including "no capital figure" and no holdings. | VERIFIED | Details below. |
| SC-3 | Each figure has a USD and an EUR reading; incomplete-day, basis-change and empty/refused states are stated; the acceptance matrix has no empty cell. | VERIFIED | Details below. |
| SC-4 | Founder approval recorded verbatim with its date; spec `status: approved`. | VERIFIED | Details below. |
| SC-5 | PROOF-01: a gate this phase adds goes RED then GREEN. | VERIFIED (vacuously met, no gate added) | Details below. |

**Score:** 5/5 truths verified. No truth is behavior-dependent (the deliverable has no runtime behavior), so `behavior_unverified` is 0.

### SC-1: coverage, tokens, and named stored fields

**Coverage of the goal's list** (the goal text names eight elements; each has a section):

| Goal element | UI-SPEC section |
|---|---|
| AUM headline, as-of date, incomplete-day note | S1 (lines 272-340) |
| Per-key breakdown and "Not in AUM" list | S2 (343-436), S3 (439-468) |
| The book's performance | S4 (472-511) |
| Holdings, exposure per key under the combined exposure | S6 (550-619); `KeyExposureTable` at 568-593 |
| Risk section on Overview (`#risk`) | S7 (622-655) |
| USD/EUR toggle | S0 (232-268) |
| Basis-change markers | S5 (514-546) |
| Key removal: delete dialog, include switch, recompute-note | S8.1-S8.5 (658-728) |
| Added by FQ-8: Profile → Exchanges key row | S9 (732-748) |

**DESIGN.md tokens, type and spacing.**
- Spacing scale (lines 122-139) uses the 4px base. Its exceptions are the shipped 12px `py-3` and the 44px touch target.
- Typography (143-159) declares four sizes and two weights.
- Colour (163-192) uses the 60/30/10 split and DESIGN.md's colour gates (amber only for recoverable states, red never for absence).
- The number formats extend the Numbers Contract. Check: `DESIGN.md` carries the new "Currency, EUR" row at line 167 and the Decisions Log row dated 2026-12-20 at line 523, and both agree with UI-SPEC lines 216-226.
- The spec reuses existing primitives. 25 `src/components/ui` components are enumerated and new components are named as new (lines 108-118).

**Each figure names its stored field.** Reads tables exist for S1 (314-323), S2 (409-422), S3's reason-to-source table (450-466), S6 (610-618), S7 (642-649), S8.4 (718-721) and S9 (734). Fields that do not exist yet are marked "added by Phase N (REQ-ID)", which the verification brief allows.

**Spot-check by grep at HEAD.** I checked about 45 cited symbols and fields. Absences are listed after the table.

| Cited | Found at HEAD |
|---|---|
| `bookEquityUsd` (R7) | `allocations/HoldingsTabPanel.tsx`, `AllocationsTabs.tsx` |
| `extractTrustworthyDerivedSeries` | `src/lib/queries.ts` consumers; `ScenarioComposer.tsx` |
| `derivedCurveComputedAt` (R2) | `AllocationsTabs*.tsx` |
| `unpricedNativeAccounts` | `AllocationDashboardV2.tsx` |
| `perKeyReturnsByApiKeyId` | `allocations/` |
| `departedHistoryInclusion` | `src/lib/departed-history.ts` |
| `accountIdentityTokens` | `AllocatorExchangeManager.tsx` |
| `apiKeyLabelById` | `HoldingsTabPanel.tsx`, `strategies/page.tsx` |
| `holdingsReadDay` | `HoldingsTabPanel.tsx`, `GlancePanel.tsx` |
| `exposureSnapshotFromHoldings` | `allocations/lib/exposure-snapshot.ts` |
| `DUST_RULE_CAPTION` | `HoldingsTabPanel.tsx` |
| `BOOK_FIGURES_SERIES_CAPTION` | `GlancePanel.tsx`, `lib/book-figures.ts` |
| `failingKeyExits` | `AllocationDashboardV2.tsx` |
| `unpriced_native_keys` | `src/lib/queries.ts` |
| `no_capital_exited_keys` | `analytics-service/tests/test_allocator_equity_no_capital_exit.py` and the compose |
| `anchor_null_reason` | `src/lib/departed-history.ts` |
| `USD_FLOORS` `dust_nav=100.0` (R10) | `analytics-service/services/account_unit.py:47` |
| `DELETE_REMOVES_HISTORY_HEAD`, `CASCADE_REMOVES_DERIVED_HISTORY` | `AllocatorExchangeManager.tsx` |
| `set_departed_key_history_inclusion`, `renderDepartedHistory` | `AllocatorExchangeManager.tsx` |
| `deleteFeedsNote` | `AllocatorExchangeManager.tsx`, `key-feeds-confirm.ts` |
| `bookRiskInput` | `widgets/lib/book-risk-input.ts` |
| `MARKS_LABEL_TRACKING_EM` | `TimeSeriesChart.tsx`, `EquityChart.tsx` |
| `EQUITY_CHART_KEYS` | `factsheet/[id]/v2/FactsheetView.tsx` |
| `HOLDINGS_ROW_CAP`, `CVAR_MIN_OBS`, `FactsheetWarmupNote`, `equitySlot` | present |
| `quantity_unit` | `database.types.ts:156`, `HoldingsTabPanel.tsx` |
| `allocated_amount`, `allocated_at` | `database.types.ts:2098-2099`, table `portfolio_strategies` |
| `csv_daily_returns` (`api_key_id`, `strategy_id`, `allocator_id`, `daily_return`) | `database.types.ts:1082-1090`, exactly as R-section states |
| `account_currency`, `account_balance_native` | `database.types.ts:418-421` |
| `history_inclusion`, `account_balance_usdt_close_date` | present |
| `csv_uploaded` pill | `TrustTierLabel.tsx` |
| `RISK_WIDGETS` six ids | `RiskTabPanel.tsx:31-38`, the six ids match S7 |
| `KeyFeed = {strategy_id, name, status, kind}`, `name: string \| null` (R9) | `src/lib/key-feeds.ts:20-25` |
| `GLOSSARY.aum.contexts = { discovery }` and `TermContext = "discovery" \| "last12m"` (R5) | `src/lib/glossary.ts:25,302-306` |
| `GlancePanel` cell `label="Allocation equity"` | `GlancePanel.tsx:215` |
| `FROZEN_ISLANDS` (R4) | `phase-52-frozen-spine-guards.test.ts:170-240`: holds only `useBreakpoint`, `montecarlo.worker`, `TouchTooltip`, `useTapPin` (and others); `EquityChart` and `TimeSeriesChart` are absent. R4 and the DESIGN.md correction are right. |
| `allocation.unpriced-dated`, `allocation.failing-key-sync-failing`, `allocation.unpriced-history` | `AllocationDashboardV2.tsx`, `degrade-warning-scan.test.ts` |
| `derive-allocator-key-dailies` cron | The migration comment says 05:30, but `20261124120400_first_hop_enqueue_sweep.sql` says 00:40, and the research file records a PROD `cron.job` measurement of `40 0 * * *`. The spec cites the research measurement and requires a pinning test (S8.4), so it is consistent. |

Absent by design: `formatEur`, `formatEurSigned` and `formatEurPrice` (the spec says they are added, FQ-9), and every field marked "added by Phase N". `annualizedCell` is found in `allocations/components/GlancePanel.tsx`. `payload.inputs.composed_at` is at `allocator_equity_compose.py:1193` (R2).

One note on freshness: the spec says it was researched at `cb1825722`, whose `src/` equals the branch base. At HEAD the merge-base with `origin/main` is `0b67834adc95`, and 44 files under `src/` and `supabase/` differ from `cb1825722`. They are the strategies, wizard, `dollar-figures` and `queries.ts` areas plus a new migration, and none of them is a symbol the spec cites. Every cited symbol above was re-found at HEAD, so the staleness has no effect on SC-1. Info only.

### SC-2: one-strategy and several-strategy states, key and CSV

- S1 has a state table (lines 327-339) covering one key, one CSV with a capital figure, one CSV with no capital figure, several, and several with no capital figure.
- S2 handles a one-strategy allocation (FQ-2, lines 346-351), the CSV capital candidates (387-396) and the no-capital CSV row (429).
- S6 gives each strategy's exposure a place in `KeyExposureTable`, with the CSV row `no positions: daily returns uploaded as CSV` (593) and a Deribit key `no positions are read for this venue yet`.
- S7 has all six widgets for one strategy (a one-bar decomposition and a 1×1 correlation, 636-640) and the several-strategy form (627-634).
- Each strategy's contribution to AUM, performance and exposure has a named place: S2 Capital, Contribution YTD and Share, and S6's per-key columns.
- The matrix has four strategy-state columns (one key, one CSV, several keys, several keys plus CSV with no capital).

### SC-3: USD and EUR readings, incomplete day, basis change, empty or refused

- **EUR rules:** lines 752-760. Point-in-time amounts convert at their own fixing, series are recomputed on the EUR series, and incomplete days differ by view. There is no 1:1 fallback.
- **Acceptance matrix** (lines 789-803): I parsed it. It has 13 rows and 10 columns, and every one of the 130 cells is non-empty. Its 13 rows match the 13 rows in CONTEXT's "Specifics" skeleton. All 18 `n/a` cells carry a reason after a colon or "because". None is a bare `n/a`.
- Empty and refused states: the per-screen state tables, and the UI Considerations table (lines 909-987) with explicit rows for empty, loading, error, populated and partial.
- No "made-up zero" is permitted: the em-dash rule is repeated for each figure (for example S6's `$0` only for a key that was read).

### SC-4: founder approval

- `288-CONTEXT.md:101` records the SC-4 approval gate dated 2026-12-20, verbatim `"Design approved"`. The Status line (line 4) agrees.
- `288-UI-SPEC.md` frontmatter says `status: approved` and `reviewed_at: "2026-12-20"` (lines 4-5). The verbatim quote is repeated at lines 13, 21 and 1035.
- `DESIGN.md` Decisions Log, 2026-12-20 row, cites the approval.
- The approval commit `edc33ef0f` precedes any screen-phase UI plan, and no UI plan exists in this branch.
- Limit: the approval was relayed in chat by the coordinator session, and the repo records it as such. The record cannot prove that the founder said it. The ROADMAP SC-4 asks only that it be recorded verbatim with its date, and it is.

### SC-5: PROOF-01

`git diff --name-only origin/main...HEAD` (after `git fetch`) returns exactly five files:

```
.planning/ROADMAP.md
.planning/phases/288-.../288-CONTEXT.md
.planning/phases/288-.../288-DISCUSSION-LOG.md
.planning/phases/288-.../288-UI-SPEC.md
DESIGN.md
```

Nothing under `src/`, `analytics-service/`, `supabase/`, `scripts/`, `.github/`, `e2e/` or any test path changed. Five commits sit on the branch. No test, CI job or script was added or changed. The SC-5 wording is conditional ("a gate this phase adds"), so with no gate added, **SC-5 is vacuously met**. The founder's approval is not a gate (ROADMAP SC-5, last sentence).

### Founder rulings FQ-1..FQ-15 and G3 followed by the spec

I compared each CONTEXT ruling (lines 85-100) with the spec body and with UI-SPEC § Founder rulings (1004-1021):

| Ruling | Spec follows | Where |
|---|---|---|
| FQ-1 top of Overview, amber | yes | S1 place and amber line |
| FQ-2 same tables, one row (differs from provisional) | yes | S2 346-351, S6 568-572, S7 636-640 |
| FQ-3 own return + contribution YTD | yes | S2 columns |
| FQ-4 `+ Allocation`, amount grown | yes | S2 387-396 |
| FQ-5 own row, not blended | yes | S2 429, S4 487, S7 631-634 |
| FQ-6 Scenario stays USD with a note | yes | S0 249-253 |
| FQ-7 this visit only | yes | S0 255-258 |
| FQ-8 key row in spec | yes | S9 |
| FQ-9 euro format | yes | lines 216-226 and the DESIGN.md row |
| FQ-10 every role | yes | S8.3 incl. manager-only form |
| FQ-11 hairline + list | yes | S5 |
| FQ-12 prices stay USD | yes | S6 606 |
| FQ-13 separate list | yes | S6 558 |
| FQ-14 BTC in USD (chat correction governs; differs from first pick) | yes | S7 645-647, 1019. `vs BTC (in EUR)` and "BTC valued in EUR" occur only as the superseded pick. |
| FQ-15 new labels | yes | S8.1, Copywriting |
| G3 1 decimal, match factsheet | yes | G3 row 772, S4 483 |

The CONTEXT approval-gate paragraph and the spec's ruling table quote the same strings.

### DESIGN.md changes

`git diff origin/main...HEAD -- DESIGN.md` shows three edits, as the brief described: the EUR row in the Numbers Contract, the corrected chart-island paragraph, and one Decisions Log row. The chart-island correction matches the code: the `FROZEN_ISLANDS` array in `phase-52-frozen-spine-guards.test.ts` holds `TouchTooltip.tsx` and `useTapPin.ts` but neither `EquityChart.tsx` nor `TimeSeriesChart.tsx`. No token value, colour or font changed.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|---|---|---|---|---|
| UI-SPEC, CONTEXT | n/a | `TBD`, `FIXME`, `XXX` markers | none found | grep returned 0 in both files |
| `DESIGN.md` | 133 and 152 | Still says "documented frozen-chart islands" and "the frozen islands excepted" beside the corrected paragraph | Info | Not wrong: `TouchTooltip` and `useTapPin` still are frozen. The corrected paragraph carries a dated CORRECTED note. |
| `288-CONTEXT.md` | 118, 130 | Pre-research claims (EquityChart frozen; `equity_curve` carries `key_inputs`) remain in `<code_context>` | Info | Lineage: the correction block at lines 6-9 disproves both and says the text below is kept as lineage. |
| `288-DISCUSSION-LOG.md` | whole file | Reads "pending, founder at the approval gate" for every FQ and was not updated after approval | Info | The file says it is an audit trail only and is not an input. The rulings live in CONTEXT and the spec. |
| `288-UI-SPEC.md` | 772 vs 226 | G3's row says the glance prints "at the factsheet's 1-decimal precision". The Percentages paragraph and the S1 mockup keep tail risk (Max DD) at 2dp, as DESIGN.md and `MetricsColumn.tsx` (`pct(m.max_dd, 2)`) do | Info | Resolved by "must equal the factsheet" and by line 226 ("This includes the glance"). Wording only. |

None of these is a blocker. No LOW or Info item belongs in TODOS.md (repo rule).

### Human Verification Required

None for this phase. The spec's UI Considerations table marks 8 rows `backstop` (S2, S3 and S6 overflow, S5 and S8 long-text, S9 populated and partial) and states that the verifier routes unevidenced backstop rows to `human_needed`. Those rows are acceptance checks on built UI (a 320px reflow sweep, visual wrapping, the 289 fixture tests and the founder's UAT in Phase 298). Phase 288 builds no UI, so the checks cannot run here, and they are not among its five success criteria. I treated them as carried forward to the screen phases (289, 292, 294, 296, 298) rather than as open human items for 288. If the caller wants them routed to `human_needed`, say so, because that reading would block 288 on checks that cannot exist until the screens do.

### Gaps Summary

No gaps. All five success criteria hold against the files at HEAD, the deliverable follows every founder ruling, and the phase added no code, test, script or CI change. The info items above need no action.

---

_Verified: 2026-12-20_
_Verifier: Claude (gsd-verifier)_
