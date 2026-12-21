# Phase 292: KEYHOLDINGS — Holdings shows every live key's positions in USD, per key under the combined exposure - Context

**Gathered:** 2026-12-20
**Status:** Ready for planning

<domain>
## Phase Boundary

Holdings shows only the live keys' current positions, every value in USD, with exposure per key under the combined exposure (P-11). Requirements: FX-04, FX-05, EXPO-01, EXPO-04, and PROOF-01 (V-2).

- **FX-04.** OKX coin-margined (inverse) positions and BTC-native keys' rows are valued in USD and carry their quantity unit. A coin amount never sits in a USD column.
- **FX-05.** MT5 accounts denominated in USDT or USDC are included in the holdings poll, with their USD value.
- **EXPO-04.** A departed key's rows leave current holdings and exposure. The over-time charts follow the same rule through one shared supersession helper. Departed-key rows stay reachable behind the existing "Show revoked-key holdings" toggle.
- **EXPO-01.** Holdings shows exposure per key (`KeyExposureTable`) under the combined card (`ExposureByClass`). Capital and exposure stay in separate columns, and no exposure figure feeds AUM (289, EXPO-02).

Built to the approved 288 UI-SPEC §S6. Not in this phase:
- the Positions header `Positions · read {day}` (G2) and the dust caption and denominator (G4): Phase 289's UI PR claims both (289-CONTEXT);
- the EUR view of S6 (290, 291, 296);
- CSV-strategy rows of the per-key table (299, P-17), beyond leaving room for them;
- Deribit holdings (P-13);
- same-account dedupe across departed keys (295, KEY-04);
- tombstones (294).

</domain>

<decisions>
## Implementation Decisions

### Binding sources (quoted, not restated)
- `.planning/REQUIREMENTS.md` P-3, P-11, P-12 (widened 2026-12-20: "no change that moves any MT5 figure (AUM, holdings, performance, BTC or EUR conversion, annualisation) merges until 155.2 passes"), P-13, P-14, P-17 and V-2/V-3 bind this phase.
- The ROADMAP's Phase 292 section binds, including its "155.2 freeze" note ("the USDT/USDC MT5 holdings poll (FX-05) moves MT5 holdings figures") and its rule that OKX and MT5 work reads the venue API docs, the OKX positions doc included.
- The approved 288 UI-SPEC binds: §S6, § Corrections R6 and R7, rows G2, G4 and G11, and the S6 rows of the acceptance matrix and state table. It was approved by the founder on 2026-12-20 ("Design approved"). Its rulings FQ-2 ("Same tables, one row"), FQ-12 ("Stay in USD", which applies with the EUR view, not built here) and FQ-13 ("No, separate list", so the heading becomes `Recorded allocations`) apply.
- `287-FINDINGS.md` FIND-06 is routed here. Revoked Bybit keys' August 2026 holdings rows still count in the allocation-equity sum of books id-20 and id-22.

### PR split and the 155.2 freeze (P-12)
- **FX-05 ships in its own PR, held.** It is opened and kept green, but not merged until 155.2 passes, because it adds MT5 rows to holdings (the ROADMAP note). — **Reversibility:** costly. A merged poll change writes MT5 holdings rows on PROD at the next poll, and those rows feed every holdings reader.
- **Every other PR is classified by one test:** does it change a number on an MT5 row, or a total that includes one? Two cases must be MEASURED, not assumed:
  - a departed MT5 key whose rows leave the totals (EXPO-04);
  - any value change to a BTC-native MT5 row (FX-04).
- The PROD measurement goes through the Supabase MCP, with the marker query first. Any PR that moves an MT5 figure is held like FX-05, and the report says so.
- The expected shape, which the planner may revise with evidence:
  1. a Python PR for FX-04 (OKX inverse conversion and `quantity_unit` on every row);
  2. the held Python PR for FX-05;
  3. one TypeScript PR for EXPO-04 and EXPO-01.
- No migration is expected. If research finds one is needed, it ships alone and first (V-3), with `migration-reviewer` and `rls-policy-auditor` clean before the merge.

### Where the live-key filter lives (EXPO-04)
- **Not inside `fetchLatestHoldingsPerKey`, and not in the scenario commit.**
  - The shared reader feeds `src/app/api/allocator/scenario/commit/route.ts`.
  - Its fingerprint must hold the same row set that `commit_scenario_batch`'s `contributing` CTE recomputes in SQL.
  - Filtering in the shared read would change that contract, which means a migration.
- The filter is one display-side helper, applied to the dashboard's holdings (the combined card, the per-key table and the tables' totals) and to the two over-time series (`getNetExposureSeries`, `getAllocationSeries` in `src/lib/portfolio-exposure.ts`). This is the "one shared supersession helper" of the ROADMAP goal.
- **The order inside the helper is load-bearing.** Departed keys are dropped BEFORE `oneKeyPerAccountDay` (`src/lib/holdings-account-day.ts`). Otherwise a departed key could win an account-day tie and take a live key's rows out with it. A test arm pins this.
- The researcher confirms the dashboard path can apply the filter before its account-day grouping without touching the scenario mode. One way is an option on the reader that the scenario commit never passes. The parity tests (`fingerprint-*-parity`, `route.holdings-identity.test.ts`) must stay green and unchanged.
- **Known limit, recorded and not fixed:** the scenario commit's persisted `size_at_decision_usd` still sums departed keys' rows, as today. Changing it moves a SQL contract and is not in this phase's requirements. It is reported to the coordinator.
- **Reversibility:** costly. The helper is read by the card, the per-key table, both series and their tests.

### One "departed" predicate (Rule 7)
- **Departed means `!isLiveKey`** (`src/lib/departed-history.ts`): not active, or `sync_status = 'revoked'`, or `disconnected_at` set. This is the derive's `eligible_key_predicate`, so holdings and the equity curve agree on which keys are departed.
- A 294 tombstone is also disconnected and inactive (294-CONTEXT), so no `deleted_at` read is needed.
- The wider `keyNeedsAttention` (`src/lib/closed-sets.ts`), which also covers `sign_in_failed` and the other untrusted statuses, keeps driving the chip only.
- A key whose sign-in is failing is still live. Its last rows stay in the totals, with their chip, as the derive still counts the key.
- The other predicate stays, and is flagged in the plan as the chip's predicate, not the totals'.

### The toggle and the totals (interpretation of approved copy, reported to the coordinator)
- S6 says a departed key's rows "stay reachable behind the shipped 'Show revoked-key holdings' toggle and never enter the totals". This phase reads "behind" as hidden until the toggle is turned on:
  - The toggle's filter becomes the departed predicate above.
  - Its default becomes off, so the default view's rows and totals agree.
  - With the toggle on, departed rows render with their shipped chip and are added to no total: not the card, not the per-key table, not a table total.
- `HoldingsTabPanel.exposure-agreement.test.tsx` keeps its invariant, restated over live rows: card Gross plus Cash equals the live rows of the Holdings table plus the live Open Positions notional. A departed-key fixture row is added. It must fail first on today's code.
- This is reversible display logic. If the founder reads "behind" as the shipped default (on), only the default flips.

### The over-time charts on past days (interpretation, reported to the coordinator)
- EXPO-04 says the charts "follow the same rule".
- This phase takes the plain reading: a departed key's rows leave both series on every day, not only after its departure.
  - This is what lets SC-4's chart half fail first on today's code, since a departed key writes no rows after it departs.
- Alternatives the founder may prefer:
  - (a) count a departed key on the days it was live;
  - (b) count a departed key's past rows only where the equity curve counts its history (`departedHistoryInclusion`).
- Recommendation: the plain reading now. It is one predicate in one helper, so a later ruling changes one function and its tests.
- The charts also gain the card's other supersession rules through the same helper wherever research finds they differ (P-23). Research lists each rule, the card's and the series', side by side.

### FX-04 valuation and unit
- **OKX inverse rows.**
  - `value_usd` and `unrealized_pnl_usd` are USD on the venue's own USD fields where the doc gives one (`notionalUsd`), and the coin P&L (`upl` in the settlement currency) is converted at the same mark the row uses.
  - Branch on the instrument's inverse flag or settle currency per row. Never on a symbol pattern.
  - The researcher reads the OKX v5 Get positions doc in full and quotes the field definitions. The milestone research stopped partway and marked the inverse claim as inferred.
- **`quantity_unit` is written on every holdings row the touched paths write** (OKX spot and derivatives, BTC-native rows).
  - Stored OKX rows have NULL `quantity_unit` until their next poll. The UI prints a NULL unit as no unit, never as a guessed one.
- **The fixture that fails first on today's code** (PITFALLS P-3): an inverse BTC swap with `markPx` 100,000, 2 contracts and `ctVal` 100 USD. Its notional must be $200, not 0.002. It is routed through the real normalize function and a recorded response shape, never a pre-built row.
- **Every caller of `_normalize_ccxt_position`** (`analytics-service/services/positions.py`) is listed by the researcher. If a strategy-side figure could move, that is a finding to report, not a side effect to ship.

### FX-05 scope
- **USDT and USDC only**, as the requirement says. They are valued 1:1 as USD, as the derive values them.
- EURR and DAI keep the shipped `MT5_NON_USD_NOTE` skip:
  - EURR at $1 is a known wrong rate (P-5, deferred by P-13, "not made worse");
  - DAI is not in the requirement.
- `classify_account_currency`'s `USD_FAMILY` is not reused wholesale for this reason. The poll names its own two-member set and pins it against the requirement.
- MT5 work reads the MQL5 `AccountInfo` docs (`ACCOUNT_CURRENCY`, `ACCOUNT_EQUITY`, "in the deposit currency").

### EXPO-01 — the per-key table and its Capital column
- `KeyExposureTable` renders under `ExposureByClass` for every allocation with at least one strategy (FQ-2: one row plus the Total row).
- Gross, Net, Long, Short and Cash per key come from the same `exposureSnapshotFromHoldings` rule over that key's live rows.
- The Total row prints the combined card's figures. A test pins that each column's sum equals the card.
- **The Capital column reads Phase 289's per-key terminal.**
  - That field is not on main, and 289 has not fixed its name yet (289-CONTEXT, "Field names: planner's choice").
  - The Capital plan is ordered after 289's backend PR reaches origin/main and reads the field by the name 289's plan writes. This phase never invents the name, and never sums `key_inputs` rows (288 R1).
  - If 289's backend PR has not landed when that plan's turn comes, the plan waits and the report says so. The exposure columns do not wait.
  - ⛔ **CORRECTED 2026-12-21 (gap closure after verification) — the two bullets above are kept as lineage.** 289's backend PR landed (#1555, `a57be48e5`), and it is Python only: it writes `payload["key_terminals"]` and `git grep key_terminals origin/main -- src` has 0 hits. The TypeScript reader the Capital column needs (`readKeyTerminals`, `keyTerminals` on the dashboard payload, `allocationAum`, `buildStrategyRows` in `src/lib/aum-breakdown.ts`) is in 289's UI PR, which is not on main and is itself held under 155.2. So the Capital plan (292-09, then 292-10) gates on 289's UI-side reader being on origin/main, or on a coordinator ruling that stacks the Capital PR on 289's UI branch; its gate prints `BLOCKED: 289-UI-READER-NOT-ON-MAIN` otherwise. This phase still writes no reader of its own.
- Displaying per-key capital shows MT5 AUM figures that are not on screen today. That is the reason 289's UI PR is held, so the Capital plan is classified held under the same test.
- **G11.** The heading `Strategies` becomes `Recorded allocations` (FQ-13), and that section moves below Positions (S6 order). The tab badge's count of S2 strategies is 289's S2 concept, so it travels with the Capital plan.
- G2 and G4 are not built here (289 owns them).


### Resolved after UI research (2026-12-20, phase agent)
Each ruling below supersedes the CONTEXT line it names. The superseded line is kept above as lineage. All of them are reported to the coordinator.

- **[Filter at the source; supersedes "Where the live-key filter lives" in part.]** The dashboard's `holdingsSummary` (`src/lib/queries.ts`, the per-key collapse above `oneKeyPerAccountDay`) carries live keys' rows only.
  - **Order:**
    1. Build `holdingsFingerprintRows` from every key's rows, unchanged, so the client token set still equals `commit_scenario_batch`'s `contributing` CTE.
    2. Drop departed keys' rows (`!isLiveKey`).
    3. Then apply `oneKeyPerAccountDay` for the dollar rows.
  - **Effect:** every holdings-derived surface reads current holdings with no per-consumer edit. That covers the card, the per-key table, `bookEquityUsd` (the `Allocation equity` cell and header, so FIND-06's figure leaves the screen before 289's G2 lands) and the dust denominator. This is the root-cause fix (Rule 6). It avoids editing 289's in-flight `book-figures.ts`.
  - **Departed keys' rows travel in a separate payload field.** Only the tables read it, and only while the toggle shows them. No total reads it.
  - **The researcher lists every `holdingsSummary` consumer** (Scenario default weights, `mandate-gates`, `book-risk-input`, `history-gate`, `GlancePanel` among them) and says what each one does with live-only rows. A consumer whose figure must keep departed rows is a finding to report, not a reason to widen the field.
  - **The false comment at the collapse is corrected in the same change.** It reads "Departed and superseded keys are already removed by the read", and FIND-06 measures the opposite.
- **[The toggle; supersedes "The toggle and the totals".]** The shipped toggle is kept as it is: its label, its `keyNeedsAttention` filter and its default (on). The first reading changed the toggle's noun ("keys needing attention") and the set it hides, which the UI research measured to be wrong (OI-1). Now:
  - Departed rows render in the tables when the toggle shows attention rows, with their shipped chip.
  - Departed rows enter no total. That covers the card, the per-key table, the Holdings table's total, and the Open Positions footer (EXPO-04).
  - A live key needing attention (failing sign-in) renders and counts, as shipped.
  - Open Positions lists departed derivative rows under the same panel-level toggle state.
  - An inactive-only departed key, which has no chip, renders under the toggle with no chip. That is an edge with 0 such keys on PROD (2026-12-20 reading).
- **[Deribit, OI-5; corrects 288 §S6 against the code.]** The poll reads Deribit derivative positions, and PROD holds Deribit rows. A Deribit key's exposure cells therefore print its rows like any key's, so the columns still sum to the card (288's own invariant wins). The caption `no positions are read for this venue yet` is for a key on a venue with no positions path at all. P-13 says Deribit is not made worse.
- **[Per-key table rows, OI-2/OI-3/OI-6.]**
  - Until the Capital plan, the rows are the live keys of the allocation that hold rows in `holdingsSummary`, or that the reader says were read with no positions. The Total row equals the card.
  - The Capital column, the `Exposure · {label}` one-strategy heading and the badge wait for the Capital plan (289's per-key terminal). The researcher confirms what the dashboard `apiKeys` list is (every owned key, or the allocation's keys) and filters to the allocation's keys by the rule the reader already uses.
- **[$0 or —, OI-4.]**
  - A key whose newest clean poll read no positions (the reader's existing clean-empty-poll evidence) prints `$0`.
  - A key with no reading prints `—`.
  - The per-key read signal is added to the dashboard payload from evidence the reader already holds. It is NOT added to the scenario mode (`auditEvidence: false`).
- **[Cash, OI-10.]** Per-key Cash follows the card's shipped rule: `—` when that key has no cash row. The Total row prints the card's figure. The sum test treats `—` as no amount.
- **[Units, OI-7/OI-8.]**
  - Derivative rows print their quantity with its unit by the spot table's shipped `nativeAmount(quantity, unit)` rule, with no unit when the unit is NULL or does not parse.
  - The conversion hover text ("converted from {unit} at the stored daily {unit} close") is shown only on rows our code converted from a native unit at a stored close. An OKX row valued at the venue's own USD field gets no such hover.
  - The FX-05 poll writes the account's deposit currency (`USDT` or `USDC`) into `quantity_unit`. That is MQL5 `ACCOUNT_CURRENCY`, so it is the truthful unit. The researcher confirms `parseReturnsUnit` / `nativeAmount` accept it, or the plan says how they are widened.

- **[UI-SPEC open items, ruled after the checker approved the spec on 2026-12-20.]**
  - OI-1: departed rows render only while the toggle shows attention rows, an inactive-only departed key included.
  - OI-2: the per-key table sorts by key label until the Capital plan, then by the S2 rule.
  - OI-3: the `ResponsiveTable` labels are `Recorded allocations` and `Exposure by key`.
  - OI-6: the read-day notes date every row the tables show, departed rows included. An undated claim fails DESIGN.md.
  - OI-4: every `—` cell carries sr-only text naming why, per 288's rule. The planner reuses the shipped strings: 198's cash `—` rule, and 288's `no capital figure` and `not priced for {day}`. If a `—` has no shipped or 288 string, that is a founder copy question. It is reported and never invented.

- **[After phase research, 2026-12-20, phase agent.]**
  - **PROD reading, second pass** (MCP, PRODUCTION marker first). It counted books by the keys that have rows: 1 book has neither departed rows nor live MT5 rows; 2 have live MT5 rows and no departed rows; 2 have departed rows and no live MT5 rows; 1 has both. OKX strategy-side `position_snapshots`: 1,136 rows, 0 with an inverse-like symbol (last day 2026-12-04).
  - **155.2 classification.**
    - **PR-A (FX-04): NOT held.** It changes no MT5 code or row. No strategy-side OKX inverse leg exists on PROD, and `_is_linear_usd_symbol` already refuses an inverse leg in the analytics runner.
    - **PR-B (FX-05): held,** per the ROADMAP note.
    - **PR-C (EXPO-04 + EXPO-01): held under this CONTEXT's test** ("a total that includes one"), because one PROD book has both departed rows and live MT5 rows. Its holdings total and Scenario default weights move. The MT5 rows' own values do not. Reported to the coordinator, who may rule the narrower reading (no MT5 row's value moves) instead.
  - **Reader supersession across a departed and a live key on one account** (research finding 3): routed to Phase 295 (KEY-04, "departed keys with unknown identity, never counted twice"). It is latent on PROD: 287-FINDINGS says no key shares a login identity inside any book. Fixing it inside the reader would change the dashboard's fingerprint token set against `commit_scenario_batch`'s CTE. No test asserts the wrong outcome as desired. The limit is recorded in the plan and reported.
  - **`historyGate` stays byte-identical.** It also reads the departed-rows field, so an allocation whose only rows are departed keys' rows keeps today's state.
  - **`OpenPositionsTable`** gains the panel's toggle state. At the default (on), today's display is unchanged; off hides departed and attention rows, as the spot table does. The footer total never includes departed rows.
  - **Per-key row label** for a live key absent from `apiKeys`: the shipped `apiKeyLabelById` fallback. Its fail-loud `HoldingsIdentityError` path is unchanged.
  - **Executors' environment:** run `npm ci` in the plan worktree before vitest. Run pytest from the worktree's `analytics-service/` with the main checkout's venv interpreter. mypy strict before every push.

### Decided autonomously
- [PR split] Q: "How many plans and in what order?" → Selected: "planner's choice within the PR split above" — plan grouping only.
- [Tests] Q: "Where do the FX-04 and FX-05 gates live?" → Selected: "analytics-service pytest through the real normalize and poll functions with recorded venue response shapes, never a live venue call; mypy strict" — test files only.
- [Tests] Q: "Where do the EXPO gates live?" → Selected: "vitest beside the helper, the agreement test and the series reads, with figures typed by hand from fixtures" — test files only.
- [Gates] Q: "PROOF-01 for each new gate?" → Selected: "byte backup, neuter, RED with the named arm first, cp back, cmp, GREEN, recorded verbatim in the plan SUMMARY" — the repo rule, no choice.
- [Helper] Q: "Name and home of the shared supersession helper?" → Selected: "planner's choice, beside `holdings-account-day.ts` in `src/lib`, imported by both the dashboard path and `portfolio-exposure.ts`" — not merged yet, so renaming costs nothing.

### Claude's Discretion
- The exact order of sections inside the Holdings tab, beyond S6's top-to-bottom list.
- Plan boundaries inside the TypeScript PR, as long as each plan builds to S6's text and states.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `src/lib/departed-history.ts` `isLiveKey` / `isDepartedKey`: the TS twin of the derive's eligible-key predicate. `departedHistoryInclusion` is the curve's history rule (alternative (b) above).
- `src/lib/holdings-account-day.ts` `oneKeyPerAccountDay`: the one-key-per-account tie-break the card and the series both apply.
- `src/lib/latest-holdings-per-key.ts` `fetchLatestHoldingsPerKey`: each key at its own latest `asof`, clean-empty-poll and native-unpriced supersession, and `opts.auditEvidence` as the precedent for a dashboard-only option.
- `src/app/(dashboard)/allocations/lib/exposure-snapshot.ts` `exposureSnapshotFromHoldings`: the card's builder. The per-key split reuses it per key.
- `src/lib/portfolio-exposure.ts` `fetchHoldings` / `getNetExposureSeries` / `getAllocationSeries`: the series sum each `asof` day's rows after `oneKeyPerAccountDay`. They have no live-key filter and no per-key carry.
- `analytics-service/services/positions.py` `_normalize_ccxt_position`: Bybit inverse and Deribit already convert coin to USD here, and OKX does not.
- `analytics-service/services/allocator_positions.py` `MT5_NON_USD_NOTE` and the MT5 account-row path: only exact `USD` or BTC are valued today.
- `src/lib/closed-sets.ts` `keyNeedsAttention`, `keyAttentionChipLabel`: the chip predicate.

### Established Patterns
- No USD magnitude in a log or a raise string (T-115-05). mypy strict. pytest only from `analytics-service/`.
- Cross-surface agreement tests pin hand-typed figures from fixtures, never values the code computed (`HoldingsTabPanel.exposure-agreement.test.tsx`).
- Fail loud: a read error throws to `allocations/error.tsx`. It is never an empty card.

### Integration Points
- `src/app/(dashboard)/allocations/HoldingsTabPanel.tsx`: `showRevoked` (default `true` today), `exposureSnapshot`, the `ExposureByClass` / `NetExposureChart` / `AllocationOverTime` mounts. ⚠️ Phase 289's UI PR also edits this file (G1, G2, G4, G5). Rebase on origin/main before each push and keep the hunks apart.
- `src/app/(dashboard)/allocations/components/HoldingsTable.tsx`: the two toggle filter sites (legacy and design mode), which must move in lockstep.
- `src/lib/queries.ts` `MyAllocationDashboardPayload.holdingsSummary`, and `apiKeys` (`is_active`, `sync_status`, `disconnected_at` are already on the payload, per 288 R6).
- Parallel phases: 289 (its backend payload and UI PR, `HoldingsTabPanel.tsx`, `book-figures.ts`) and 294 (lifecycle RPCs, `AllocatorExchangeManager.tsx`). This phase does not edit their in-flight files beyond the shared `HoldingsTabPanel.tsx` mounts above.

</code_context>

<specifics>
## Specific Ideas

- **PROD reading, 2026-12-20.** Taken through the Supabase MCP. The marker query returned the PRODUCTION marker first. Counts only, no ids. Departed means `!isLiveKey`.

  **Departed keys:**

  | Venue | Departed keys | With rows | Latest `asof` of those rows |
  |---|---|---|---|
  | Bybit | 4 | 4 | 2026-08-02 to 2026-08-06 (FIND-06 reproduces) |
  | Deribit | 1 | 0 | — |
  | MT5 | 0 | — | — |
  | OKX | 0 | — | — |

  **MT5 key currencies:** 8 USD, 2 BTC, 1 NULL. None is USDT or USDC.

  **`quantity_unit` on each key's latest rows:**

  | Venue / rows | Rows | `quantity_unit` |
  |---|---|---|
  | MT5 BTC | 2 | `BTC` (already set) |
  | MT5 USD and NULL-currency | 9 | NULL |
  | OKX, spot only | 9 | NULL |
  | Bybit | 213 | NULL |
  | Deribit | 6 | NULL |

  **Consequences for the 155.2 classification:**
  - EXPO-04 moves no MT5 figure on PROD today, because no MT5 key is departed. The code rule still applies to MT5 keys in principle, and the report says both.
  - FX-04 needs no value change on MT5 BTC rows.
  - FX-05 is latent on PROD (no USDT or USDC MT5 account) and stays held by the ROADMAP note.

- S6 copy is used verbatim:
  - `Exposure · {key label}` for a one-strategy allocation;
  - `no positions: daily returns uploaded as CSV`;
  - `no positions are read for this venue yet` (for a Deribit key);
  - `$0` for a key read with zero positions, and `—` for a key not read.
- The PROD measurement for FIND-06 is re-taken before the EXPO-04 plan is written, through the Supabase MCP with the marker query first. It reads which departed keys still have rows in a current view, per venue, MT5 included, so the 155.2 classification rests on a reading.

</specifics>

<deferred>
## Deferred Ideas

- The scenario commit's persisted `size_at_decision_usd` keeps departed keys' rows, which is the SQL `contributing` CTE contract. Changing it needs a migration and is outside FX-04/FX-05/EXPO-01/EXPO-04. It is reported to the coordinator.
- EURR and DAI MT5 accounts in the holdings poll: EURR is deferred to a later milestone (P-5, P-13), and DAI is not in FX-05.
- Net exposure per underlying across venues (FEATURES, HIGH cost): not in the requirements.

</deferred>
