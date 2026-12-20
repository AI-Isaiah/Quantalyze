# Phase 292: KEYHOLDINGS - Research

**Researched:** 2026-12-20
**Domain:** allocator holdings poll (Python, ccxt/OKX/MT5), the dashboard's holdings read and Holdings tab (TypeScript/React), over-time exposure series
**Confidence:** HIGH for the code findings and the venue-doc quotes; MEDIUM for two venue behaviours that no recorded response in this repo shows (see Assumptions Log A1, A2)
**Researched at:** worktree `/Users/helios-mammut/claude-projects/quantalyze-292`, branch `phase-292-keyholdings`, HEAD `6426ffb67`. Cite code by symbol: line numbers drift.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

(Copied verbatim from `292-CONTEXT.md` `## Implementation Decisions`, including its section "Resolved after UI research (2026-12-20, phase agent)", which supersedes the lines it names.)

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

### Decided autonomously
- [PR split] Q: "How many plans and in what order?" → Selected: "planner's choice within the PR split above" — plan grouping only.
- [Tests] Q: "Where do the FX-04 and FX-05 gates live?" → Selected: "analytics-service pytest through the real normalize and poll functions with recorded venue response shapes, never a live venue call; mypy strict" — test files only.
- [Tests] Q: "Where do the EXPO gates live?" → Selected: "vitest beside the helper, the agreement test and the series reads, with figures typed by hand from fixtures" — test files only.
- [Gates] Q: "PROOF-01 for each new gate?" → Selected: "byte backup, neuter, RED with the named arm first, cp back, cmp, GREEN, recorded verbatim in the plan SUMMARY" — the repo rule, no choice.
- [Helper] Q: "Name and home of the shared supersession helper?" → Selected: "planner's choice, beside `holdings-account-day.ts` in `src/lib`, imported by both the dashboard path and `portfolio-exposure.ts`" — not merged yet, so renaming costs nothing.

### Claude's Discretion
- The exact order of sections inside the Holdings tab, beyond S6's top-to-bottom list.
- Plan boundaries inside the TypeScript PR, as long as each plan builds to S6's text and states.

### Deferred Ideas (OUT OF SCOPE)
- The scenario commit's persisted `size_at_decision_usd` keeps departed keys' rows, which is the SQL `contributing` CTE contract. Changing it needs a migration and is outside FX-04/FX-05/EXPO-01/EXPO-04. It is reported to the coordinator.
- EURR and DAI MT5 accounts in the holdings poll: EURR is deferred to a later milestone (P-5, P-13), and DAI is not in FX-05.
- Net exposure per underlying across venues (FEATURES, HIGH cost): not in the requirements.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FX-04 | OKX coin-margined (inverse) positions and BTC-native keys are valued in USD, never as coin amounts in USD columns. | Q1 below: OKX doc quotes, ccxt `parse_position` source, the measured wrong output on HEAD (`size_usd` 0.002 for the P-3 fixture), the Bybit/Deribit rule to reuse, the market-lookup seam, the symbol and quantity traps, the strategy-side caller finding. BTC-native (MT5) rows need no value change (CONTEXT PROD reading). |
| FX-05 | MT5 accounts denominated in USDT or USDC are included in the holdings poll. | Q2 below: the exact gate in `_fetch_mt5_account_rows`, the two-member set, the unit write, the derive's 1:1 evidence, MQL5 doc quotes, the two pins that move. Held PR (155.2). |
| EXPO-01 | Holdings shows exposure per key under the combined exposure (P-11). | Q5 below: per-key split over `exposureSnapshotFromHoldings`, the read signal, the `apiKeys` finding, the mount, the 289 hunk separation, the Capital column's dependency on 289. |
| EXPO-04 | Departed keys' holdings do not count in current holdings or exposure, and the over-time charts follow the same rule. | Q3 and Q4 below: the exact insertion point in `derivePhase07Fields`, the separate payload field, the consumer table, the fingerprint contract read in SQL, the shared helper and its call sites in both the card path and the series, the side-by-side rule table, the re-pin list. |
| PROOF-01 | Every gate shown able to fail. | Validation Architecture: the neuter, the named first-RED arm and the command for every gate. |
</phase_requirements>

## Summary

The phase is three independent change sets with one shared discovery: **the shipped normalizer does not know the unit of any number it stores, and the shipped dashboard read does not know that "current holdings" excludes departed keys.**

**FX-04 (Python).** On the pinned ccxt 4.5.89, an OKX coin-margined swap at `markPx` 100,000, 2 contracts, `ctVal` 100 USD goes through today's `_normalize_ccxt_position` and comes out as `size_usd 0.002`, `unrealized_pnl 0.000222222222` (a BTC amount), `size_base 200.0` (the USD face, not a coin quantity) and `symbol "BTCUSD:BTC"` (a colon, which the commit route's `HOLDING_REF_RE` rejects). `[VERIFIED: probe run 2026-12-20 against the extracted ccxt-4.5.89 wheel, probe4 output pasted in Q1]`. The OKX doc gives the venue's own USD figure (`notionalUsd`), says `upl` is "denominated in the instrument's settlement currency", and gives the exact inverse notional rule (`sz × ctVal`, in USD, fixed). Bybit inverse and Deribit already convert with one rule (USD notional from the venue's USD field or `coin × mark`; coin P&L × the row's own USD rate; refuse by name when the rate is unusable). OKX joins that rule. The inverse flag must come from the ccxt **market** (`inverse: True`, `settle: BTC`, `contractSize: 100`), not from the position dict and never from the symbol; the normalizer needs a `market` seam, and `fetch_positions` supplies `exchange.markets`. The strategy-side poll (`run_poll_positions_job` → `persist_position_snapshots`) shares the normalizer, so **its stored `position_snapshots` rows change for OKX inverse legs** (symbol, `size_base`, `size_usd`, `unrealized_pnl`); the derived strategy figures do **not** move, because the panel writer already refuses any leg whose symbol is not linear USDT/USDC (`_is_linear_usd_symbol`, `panel_inverse_leg_unsupported`). That is a finding to report.

**FX-05 (Python, held).** The admission is one condition in `_fetch_mt5_account_rows` (`if ccy != "USD" and not unit.native`) plus a named two-member set `{"USDT","USDC"}`. The row is identical to the USD row except `quantity_unit = unit.code`. The derive already values these accounts 1:1 (`classify_account_currency` returns `native=False` for the USD family and every `_mt5_unit.native` gate in `job_worker` is false for them). Two existing pins move by design: `test_mt5_poll_values_only_usd_so_every_other_code_stays_skipped` splits (EURR and DAI stay skipped), and the USD-row "no `quantity_unit` key" pin is kept untouched.

**EXPO-04 / EXPO-01 (TypeScript).** The filter goes in `derivePhase07Fields` between `holdingsFingerprintRows` and `oneKeyPerAccountDay`, through one new helper (`src/lib/holdings-supersession.ts`) that both the dashboard read and `fetchHoldings` (per `asof` day) call, so the ordering "departed first, then one key per account day" exists once. The scenario fingerprint stays byte-identical because `holdingsFingerprintRows` is built before the filter and the SQL `contributing` CTE (re-based on `20261125151936_commit_scenario_batch_venue_server_identity.sql`) reads `owner_keys` with no liveness predicate. **Four things the CONTEXT did not name:** (1) the reader's account-supersession (`newestByAccount`) includes departed keys, so a departed key with a strictly newer reading than a live sibling on the same account removes the live key's rows before the display filter runs (latent on PROD, report it); (2) `OpenPositionsTable` has no toggle at all today, so "departed rows under the toggle" needs new props there; (3) `historyGate` would change to `no_eligible_key` for an allocator whose only keys are departed unless it also reads the new departed field; (4) the series' `fetchHoldings` selects exactly `KEY_IDENTITY_COLUMNS`, which a test pins, so the three liveness columns need their own select constant and a re-pin to the exact union.

**Primary recommendation:** Build three PRs as CONTEXT sketches: PR-A (FX-04, merge normally; it touches no MT5 code path), PR-B (FX-05, open and hold), PR-C (EXPO-04 and EXPO-01 without the Capital column), then a separate held Capital plan after 289's backend PR lands. **PR-C's hold status is an open coordinator decision, not settled:** CONTEXT's "no MT5 key is departed, so no MT5 figure moves" holds for MT5 rows but not for totals that include them (PROD book id-7 holds MT5 keys and a revoked Bybit key with rows; Q6). Plan PR-C so it can open and stay green either way. Put the venue-evidence seam (`market`) in PR-A first, because it is what lets the failing-first fixture run through the real normalizer.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Value an OKX inverse position in USD, write its coin quantity and unit | API / Backend (analytics-service worker) | Database (`allocator_holdings` row, `position_snapshots` row) | Only the worker holds the venue response and the ccxt market; the UI must never infer a unit (`allocator_holdings.quantity_unit` column comment). |
| Admit USDT/USDC MT5 accounts to the poll | API / Backend (`_fetch_mt5_account_rows`) | Database | The poll writes the row; the derive already values the account. |
| Departed-key filter for current holdings | Frontend Server (SSR read, `derivePhase07Fields` in `queries.ts`) | — | One server-side rule so every surface reads one array; the scenario commit reader stays unfiltered. |
| Departed-key filter for the over-time series | Frontend Server (`portfolio-exposure.ts` server read) | — | The series is a server read; it calls the same helper per day. |
| Per-key exposure split and its Total row | Browser / Client (pure builder over the payload, rendered in `HoldingsTabPanel`) | Frontend Server (supplies the live-only rows and the read signal) | The card is already a client-side pure builder over `holdingsSummary`; the table reuses it per key. |
| Per-key read signal (`$0` vs `—`) | Frontend Server (`fetchLatestHoldingsPerKey`, dashboard mode only) | Database (`audit_log` poll events, service-written) | The evidence is the reader's own clean-empty-poll reading. |
| Departed rows under the toggle | Browser / Client (`HoldingsTable`, `OpenPositionsTable` filters) | Frontend Server (separate payload field) | The toggle is client state; the rows come from the server field. |
| Capital column | Frontend Server (reads 289's per-key terminal) | API / Backend (289's compose) | Held; waits for 289. |

## Standard Stack

### Core (all already in the repo; no new package)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| ccxt | 4.5.89 (pinned in `analytics-service/requirements.txt`) | OKX `parse_position`/`parse_market`, `exchange.markets` | The repo's venue layer. `[VERIFIED: analytics-service/requirements.txt line 33 "ccxt==4.5.89"]` The local `.venv` has 4.5.85; the OKX `parse_position` notional/contracts/upl logic is identical in both (diffed), and every probe below was re-run against the extracted 4.5.89 wheel. |
| pytest + pytest-asyncio | repo pins | Python gates | `analytics-service/pytest.ini` `asyncio_mode = auto`. |
| mypy | 2.4.0 in the venv, strict via `pyproject.toml` | Python type gate | CI `python` job; `make typecheck` path set. |
| vitest | 5.0.5 | TS gates | `package.json` `"test": "vitest run"`. |
| React / Next | repo versions | Holdings tab | AGENTS.md: "This is NOT the Next.js you know"; this phase adds no Next API, only plain React components and server-side TS. |

### Supporting
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `src/lib/factsheet/returns-unit.ts` (`parseReturnsUnit`, `nativeAmount`, `RETURNS_UNIT_RE`) | repo | print a unit-bearing quantity | Both Positions tables. |
| `src/lib/departed-history.ts` (`isLiveKey`) | repo | the one departed predicate | The new helper. |
| `src/lib/holdings-account-day.ts` (`oneKeyPerAccountDay`) | repo | one key per account per day | Inside the new helper, called after the filter. |
| `src/lib/api-key-label.ts` (`apiKeyLabelById`) | repo | `{Exchange} — {nickname}` key label | Key cell of the per-key table. |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `market` seam for the inverse flag | A rule on `info.ccy` (margin currency is a coin, not USD-family) | `ccy` is "Currency used for margin" (OKX doc) and can differ from the contract's settlement currency in multi-currency modes; the ccxt market's `inverse` is `baseId == settleId` from `settleCcy`, which equals the doc's `ctType: inverse`. Use the market. |
| Convert coin P&L at `markPx` (CONTEXT lock) | `usdPx` ("Latest USD price of the ccy on the market", positions doc) | `usdPx` is the strictly right USD price of the settlement coin; the difference to `markPx` is the basis on a dated future and is second order on a P&L figure. Keep CONTEXT's lock; record the difference (Assumptions A6). |

**Installation:** none. No package is added. **Package legitimacy gate:** not applicable (nothing installed); no banned package (`react-native-international-phone-number`, `react-native-country-select`) is touched.

## Package Legitimacy Audit

No external package is installed by this phase.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| (none) | — | — | — | — | — | — |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
                 WRITE SIDE (analytics-service, Python)                          READ SIDE (Next.js server + client)
 ┌──────────────────────────────────────────────────────────┐   ┌──────────────────────────────────────────────────────────────┐
 │ OKX GET /api/v5/account/positions  (ccxt.fetch_positions) │   │ allocator_holdings rows (all owned keys, departed included)  │
 │      │ parse_position(raw, market)                        │   │      │                                                       │
 │      ▼                                                    │   │      ▼ fetchLatestHoldingsPerKey(opts.auditEvidence)         │
 │ positions.fetch_positions(name, exchange)                 │   │  per key: latest asof │ native-unpriced │ clean-poll         │
 │      │  markets = exchange.markets   <── NEW seam         │   │  account supersession (departed keys count here)            │
 │      ▼                                                    │   │      │  data, accountByKey, partialReads,                    │
 │ _normalize_ccxt_position(pos, name, market=...)           │   │      │  emptyReadKeyIds  <── NEW, dashboard mode only        │
 │   inverse SWAP/FUTURES ► USD value, coin qty + unit       │   │      ▼                                                       │
 │   everything else unchanged                               │   │ derivePhase07Fields(apiKeys, rows, ..., emptyReadKeyIds)     │
 │      │                       │                            │   │   perKeyRows ─► holdingsFingerprintRows (EVERY key, unchanged)│
 │      ▼                       ▼                            │   │      │                                                       │
 │ persist_position_snapshots  _fetch_derivative_rows        │   │      ▼  NEW helper supersede(): drop !isLiveKey FIRST        │
 │  (drops quantity_unit)      (writes quantity_unit)        │   │      │            then oneKeyPerAccountDay(live rows)        │
 │      ▼                       ▼                            │   │      ├─► holdingsSummary (live only)    ─► card, per-key     │
 │ position_snapshots     allocator_holdings                 │   │      │                                     table, tables,    │
 │ (strategy side)        (allocator side)                   │   │      │                                     Allocation equity │
 │                                                           │   │      └─► departedHoldings (NEW field)  ─► tables, toggle only │
 │ MT5: _fetch_mt5_account_rows                              │   │                                                              │
 │   USD ► row, no unit │ BTC ► row + unit │ USDT/USDC ► row   │   │ getNetExposureSeries / getAllocationSeries                   │
 │   + unit (FX-05, held) │ EURR/DAI/other ► skip note       │   │   per asof day: supersede(dayRows, keys, accountOf)          │
 └──────────────────────────────────────────────────────────┘   └──────────────────────────────────────────────────────────────┘
```

### Recommended Project Structure
```
analytics-service/
├── services/positions.py                 # market seam, OKX inverse branch, quantity_unit key, persist allow-list
├── services/allocator_positions.py       # _fetch_derivative_rows (+unit), _fetch_spot_rows (OKX unit), MT5 gate (FX-05, held PR)
└── tests/test_positions.py, test_allocator_positions.py, test_allocator_positions_non_ccxt.py, test_price_rule.py
src/lib/
├── holdings-supersession.ts (+ .test.ts)         # NEW: the one helper, beside holdings-account-day.ts
├── latest-holdings-per-key.ts                    # + emptyReadKeyIds (dashboard mode only)
├── queries.ts                                    # derivePhase07Fields: filter, departedHoldings, emptyReadKeyIds, corrected comment
└── portfolio-exposure.ts                         # fetchHoldings: liveness select + helper per day
src/app/(dashboard)/allocations/
├── lib/key-exposure.ts (+ .test.ts)              # NEW: per-key rows over exposureSnapshotFromHoldings
├── widgets/positions/KeyExposureTable.tsx        # NEW
├── ExposureSection.tsx                           # NEW: card + table + charts (keeps HoldingsTabPanel hunks small)
├── HoldingsTabPanel.tsx                          # mount, section order, departed rows, toggle wiring
└── components/HoldingsTable.tsx, OpenPositionsTable.tsx
```

### Pattern 1: one helper owns the ordering (Q3, Q4)
**What:** `supersede(rows, keys, accountOf)` returns `{ counted, departed }`: it partitions by key liveness first, then applies `oneKeyPerAccountDay` to the live rows only. Both call sites use it; nobody else calls `oneKeyPerAccountDay` directly for a dollar total.
**When to use:** the dashboard collapse (once, over the per-key rows) and `fetchHoldings` (once per `asof` day).
**Example:**
```typescript
// Source: design for this phase; consumes src/lib/departed-history.ts isLiveKey and
// src/lib/holdings-account-day.ts oneKeyPerAccountDay (both read this session).
import { isLiveKey } from "@/lib/departed-history";
import { oneKeyPerAccountDay } from "@/lib/holdings-account-day";

type LivenessKey = { id: string; is_active: boolean; sync_status: string | null; disconnected_at: string | null };

export function supersede<T extends { api_key_id: string; asof: string; updated_at: string; holding_type: string }>(
  rows: readonly T[],
  keys: ReadonlyArray<LivenessKey>,
  accountOf: (keyId: string) => string,
): { counted: T[]; departed: T[] } {
  const byId = new Map(keys.map((k) => [k.id, k]));
  const live: T[] = [];
  const departed: T[] = [];
  for (const r of rows) {
    const key = byId.get(r.api_key_id);
    // A key ABSENT from the list is not departed: it stays in the live set so the
    // shipped source_key_missing path and strictAccountOf's HoldingsIdentityError
    // keep failing loud (Phase 235 HOLD-01). Only a key we can see and judge !isLiveKey leaves.
    (key !== undefined && !isLiveKey(key) ? departed : live).push(r);
  }
  return { counted: oneKeyPerAccountDay(live, accountOf), departed };
}
```

### Pattern 2: venue evidence seam instead of a symbol pattern (Q1)
**What:** `_normalize_ccxt_position(pos, exchange_name, *, bybit_category=None, market=None)`. `market` is the ccxt market dict for `pos["symbol"]`, looked up from `exchange.markets` (a dict keyed by unified symbol, `[VERIFIED: probe4 "markets keys: ['BTC/USD:BTC']"]`) by `fetch_positions`. The inverse branch fires only when `exchange_name == "okx"` and `info.instType in ("SWAP","FUTURES")` and `market["inverse"] is True`. `instType` in `info` with no market for that symbol raises a named `OkxPositionReadRefused` (fail loud, like `BybitPositionReadRefused`); a position dict with no `instType` (every existing hand-built OKX fixture carries only `info: {"posSide": …}`) takes today's path unchanged.

### Anti-Patterns to Avoid
- **Branching on the symbol string** (`":BTC"`, `"-USD-"`): forbidden by CONTEXT; also wrong for dated futures.
- **Putting the departed filter inside `fetchLatestHoldingsPerKey` or filtering `holdingsFingerprintRows`:** breaks the scenario fingerprint contract (Q3).
- **Applying `oneKeyPerAccountDay` and then filtering:** a departed key that wins the account-day tie takes the live key's rows out with it. The helper's order is the gate.
- **Adding `quantity_unit` to the normalizer dict and letting it reach `position_snapshots`:** the table has no such column; PostgREST rejects the upsert and the strategy-side poll breaks (Pitfall 3).
- **Summing `key_inputs` or holdings for the Capital column:** 288 R1; the Capital plan reads 289's per-key terminal only.

## Q1 - FX-04: OKX inverse positions

### Venue docs, read in full (founder rule)
OKX v5 "Get positions" (`GET /api/v5/account/positions`), fetched 2026-12-20 from `https://www.okx.com/docs-v5/en/` and the section extracted from the full page. `[CITED: https://www.okx.com/docs-v5/en/#trading-account-rest-api-get-positions]` Verbatim field definitions (response parameters):

- `instType`: "Instrument type MARGIN SWAP FUTURES OPTION EVENTS"
- `pos`: "Position quantity. Unit: number of contracts for SWAP/FUTURES/OPTIONS; base currency amount for MARGIN. Sign (net mode): positive = long, negative = short. In long/short mode, separate records are returned per side — check posSide."
- `posSide`: "long, pos is positive; short, pos is positive; net (FUTURES/SWAP/OPTION: positive pos means long position and negative pos means short position. For MARGIN, pos is always positive …)"
- `avgPx`: "Volume-weighted average entry price of the current open position. Denominated in quote currency for linear contracts (e.g., USDT for BTC-USDT-SWAP) and in USD for inverse contracts (e.g., BTC-USD-SWAP)."
- `markPx`: "Latest Mark price"
- `upl`: "Unrealized PnL for this position, denominated in the instrument's settlement currency (see ccy). Formula: (markPx − avgPx) × pos × ctVal for linear; (1/avgPx − 1/markPx) × pos × ctVal for inverse. For account-level USD total, see upl in GET /api/v5/account/balance."
- `notionalUsd`: "Notional value of positions in USD"
- `ccy`: "Currency used for margin"
- `usdPx`: "Latest USD price of the ccy on the market, only applicable to FUTURES/SWAP/OPTION"
- `idxPx`: "Latest underlying index price"

`ctVal`, `ctValCcy`, `ctType`, `settleCcy` are **not** in the positions response; they are instrument fields. OKX v5 "Get instruments" (Public Data), same page: `[CITED: https://www.okx.com/docs-v5/en/#public-data-rest-api-get-instruments]`
- `settleCcy`: "Settlement and margin currency, e.g. BTC Only applicable to FUTURES/SWAP/OPTION"
- `ctVal`: "Face value of one contract. Denomination depends on ctType: for linear contracts, ctVal is in the base currency (e.g., ctVal=0.01 BTC for BTC-USDT-SWAP); for inverse contracts, ctVal is in USD (e.g., ctVal=100 USD for BTC-USD-SWAP). Notional: linear = sz × ctVal × markPx (in quote ccy); inverse = sz × ctVal (in USD, fixed). Only applicable to FUTURES/SWAP/OPTION"
- `ctValCcy`: "Contract value currency Only applicable to FUTURES/SWAP/OPTION"
- `ctType`: "Contract type linear: linear contract — margin, P&L, and settlement in the quote currency (e.g., USDT for BTC-USDT-SWAP). inverse: inverse contract — margin, P&L, and settlement in the base currency (e.g., BTC for BTC-USD-SWAP). For inverse contracts, P&L in USD terms is non-linear: the USD value of a fixed BTC gain changes with the BTC price. Only applicable to FUTURES/SWAP"

**The inverse claim is now doc-confirmed, not inferred:** `upl` is a coin amount for inverse contracts; `notionalUsd` and the fixed `sz × ctVal` are USD. The P-3 fixture's expected USD notional is `2 × 100 = $200`. The doc's own example response is a `MARGIN` BTC-USDT row, so **no inverse sample in the doc shows what `notionalUsd` holds for an inverse swap** (Assumptions A1).

### ccxt source, corroborating (`okx.parse_position`, ccxt 4.5.85 and 4.5.89; the function is identical for these lines)
`[VERIFIED: analytics-service .venv ccxt/async_support/okx.py parse_position, and ccxt-4.5.89 wheel okx.py]`
```python
contractSize = self.safe_number(marketResolved, 'contractSize')
markPriceString = self.safe_string(position, 'markPx')
notionalString = self.safe_string(position, 'notionalUsd')
if marketResolved['inverse'] is True:
    notionalString = Precise.string_div(Precise.string_mul(contractsAbs, contractSizeString), markPriceString)
...
unrealizedPnlString = self.safe_string(position, 'upl')
...  'contracts': contracts, 'contractSize': contractSize, 'notional': notional, 'unrealizedPnl': parse_number(unrealizedPnlString)
```
For an inverse market ccxt **overwrites** `notionalUsd` with `contracts × contractSize / markPx`, a coin amount, and passes `upl` through as the raw coin figure. `parse_market` sets `inverse = (baseId == settleId)` and `contractSize = ctVal`; **OPTION markets on OKX come out `inverse: True` too** (probe: `BTC/USD:BTC-270327-100000-C`, `inverse True`, `contractSize 0.01`), which is why the branch must also test `instType`.

### Measured on HEAD (the failing-first fixture)
Fixture: a real OKX `Get instruments` row for `BTC-USD-SWAP` (ctVal "100", ctValCcy "USD", ctType "inverse", settleCcy "BTC") through `ccxt.okx().parse_market`, and a position row with the doc's field set (`instId BTC-USD-SWAP`, `instType SWAP`, `ccy BTC`, `pos "2"`, `posSide net`, `avgPx "90000"`, `markPx "100000"`, `notionalUsd "200"`, `upl "0.000222222222"`) through `ex.parse_position`, then today's `_normalize_ccxt_position`. The fixture values are hand-typed from the doc's field set, not a live capture; the doc formula gives `upl = (1/90000 − 1/100000) × 2 × 100 = 0.000222222… BTC`, which is `$22.2222` at mark 100,000 (an independent hand-computed oracle).
```
ccxt 4.5.89 .../ccxt-4.5.89/.../ccxt/__init__.py
{'id': 'BTC-USD-SWAP', 'symbol': 'BTC/USD:BTC', 'base': 'BTC', 'quote': 'USD', 'settle': 'BTC', 'type': 'swap', 'contract': True, 'linear': False, 'inverse': True, 'contractSize': 100.0}
{'symbol': 'BTC/USD:BTC', 'side': 'long', 'contracts': 2.0, 'contractSize': 100.0, 'notional': 0.002, 'unrealizedPnl': 0.000222222222, 'markPrice': 100000.0, 'entryPrice': 90000.0}
{'symbol': 'BTCUSD:BTC', 'side': 'long', 'size_base': 200.0, 'size_usd': 0.002, 'entry_price': 90000.0, 'mark_price': 100000.0, 'unrealized_pnl': 0.000222222222, 'exchange': 'okx'}
```
`[VERIFIED: probe4.py run 2026-12-20, scratchpad /private/tmp/claude-501/s/552213121432/scratchpad/ccxtprobe/probe4.py against ccxt 4.5.89]`. So on HEAD `size_usd` is **0.002** (the P-3 claim, reproduced), `unrealized_pnl` is a BTC amount, `size_base` is the USD face value 200 (not a coin quantity), and the symbol keeps a colon.

### What the inverse row must be (reuse the Bybit and Deribit rule)
The two venues that already convert follow one rule `[VERIFIED: Read of positions.py `_bybit_inverse_position` and `_normalize_deribit_position`]`:
- **Bybit inverse** (`_bybit_inverse_position`): `size_base = positionValue` (coin), `size_usd = coin × markPrice`, `unrealized_pnl = coin_pnl × markPrice`, `None` P&L stays `None`; a mark that is absent/zero/negative/non-finite refuses by name (`BybitPositionReadRefused`, static reason strings with no number).
- **Deribit** (`_normalize_deribit_position`): `size_usd = |size|` (the venue's own USD field), `size_base = size_currency` (coin), coin P&L × `index_price`, raise `ValueError` when no usable rate.

OKX inverse SWAP/FUTURES, same rule, with OKX's own USD field:

| Row field | Value | Source |
|---|---|---|
| `size_usd` → `value_usd` | `float(info["notionalUsd"])`; when blank, `contracts × contractSize` (doc: "inverse = sz × ctVal (in USD, fixed)"); refuse by name when neither is usable | CONTEXT lock + doc |
| `unrealized_pnl` → `unrealized_pnl_usd` | `reported_pnl(info["upl"]) × mark`; `None` stays `None`; a reported 0 stays 0.0 | CONTEXT lock ("the same mark the row uses") |
| `size_base` → `quantity` | coin quantity `contracts × contractSize / mark` (= what ccxt calls `notional`; 0.002 for the fixture), so `value_usd ≈ quantity × mark_price` like every spot row | Bybit/Deribit convention: `size_base` is the coin amount |
| `quantity_unit` | `market["settle"]` (here `BTC`), accepted only if it matches `^[A-Z]{2,10}$` (the DB CHECK), else `None` | the unit the quantity is counted in |
| `symbol` | `info["instId"]` (`BTC-USD-SWAP`) | the colon in ccxt's stripped symbol fails `_HOLDING_SYMBOL_RE` and `HOLDING_REF_RE` (Pitfall 2); Bybit inverse and Deribit already use the venue's own id |
| `mark_price` | `usable_price(pos["markPrice"])`, refuse by name if `None` | `price_rule.usable_price` |

Linear OKX swaps keep today's values (`notionalUsd` as `size_usd`, `upl` as P&L, `contracts × contractSize` as `size_base`) and gain `quantity_unit = market["base"]` (for `BTC-USDT-SWAP` `contracts × ctVal` is a BTC amount `[CITED: ctVal doc]`). OKX `OPTION` and `MARGIN` positions keep today's path (an option's `markPx` is a premium and its ccxt market is `inverse: True`, so converting would be wrong; none exists on PROD: 9 OKX rows, spot only, CONTEXT reading); leave them unchanged and say so.

**`cost_basis_usd` for an inverse row.** `_fetch_derivative_rows` computes `entry × |quantity|`. With the coin quantity that is `90000 × 0.002 = 180` against a $200 face, an approximation, not the position's cost basis. Its only reader is the MT5 parity capture's column list (`grep -rln cost_basis_usd src analytics-service` finds only `mt5_parity_capture.py` and `allocator_positions.py`), so nothing displays it. Keep the formula unchanged and say so in the PR; do not invent a basis.

### Where `quantity_unit` is written today
`[VERIFIED: grep of analytics-service, then Read]` Exactly one writer: `row["quantity_unit"] = unit.code` in `_fetch_mt5_account_rows` (`services/allocator_positions.py`, the `if native_close is not None:` arm, MT5 BTC only). `mt5_parity_capture.py` lists the column name in a capture tuple and writes nothing. So on HEAD every OKX, Bybit, Binance, Deribit and MT5-USD row writes no `quantity_unit` key; the column is NULL. CONTEXT PROD reading (2026-12-20): MT5 BTC 2 rows `BTC`; MT5 USD/NULL-currency 9 NULL; OKX 9 NULL; Bybit 213 NULL; Deribit 6 NULL.

**The unit guard applies to every writer, not only the derivative one.** `persist_allocator_holdings` makes ONE upsert for a key's whole batch, so a single row whose `quantity_unit` violates `allocator_holdings_quantity_unit_code` (`^[A-Z]{2,10}$`) fails the entire key's write. A spot asset code can fail that pattern (a digit, e.g. a leveraged token, or more than 10 letters), so `_fetch_spot_rows` must write the key **only when the asset code matches the pattern, and otherwise write no `quantity_unit` key** (never refuse the row, never truncate the code). Same for the derivative `settle`/`base`. One shared helper, e.g. `unit_code_or_none(code)`, owns the pattern. Named test arms: `test_okx_spot_row_with_a_non_conforming_asset_code_writes_no_unit` (an asset like `1INCH3L` or `ABCDEFGHIJK` next to a `BTC` row: the batch still has both rows, only `BTC` carries a unit) and the same for a derivative market whose `settle` is not a conforming code.

**Scope of the unit write (recommendation):** OKX derivative rows (market `settle`/`base`), OKX spot rows (the asset code that already is the row `symbol`, `_fetch_spot_rows`), MT5 USDT/USDC (FX-05). Do **not** widen to Bybit, Binance or Deribit: it is not in CONTEXT's list ("OKX spot and derivatives, BTC-native rows"), it would change 213 Bybit rows' display, and Deribit must not be made worse (P-13). Add the key only when a unit exists (`if "quantity_unit" in s`), so every other venue's row dict stays byte-identical.

### Every caller of `_normalize_ccxt_position` / `_normalize_ccxt_positions`
`[VERIFIED: grep of analytics-service/*.py, Read of each site]`
| Caller | Path | Notes |
|---|---|---|
| `_normalize_ccxt_positions` (positions.py) | the batch loop; Deribit skips a bad position, other venues fail loud | one call site of the single-position function per branch |
| `fetch_positions` (positions.py) | binance, okx: `_normalize_ccxt_positions(raw_positions, exchange_name)` | gets the `markets` seam |
| `_fetch_positions_bybit` (positions.py) | `_normalize_ccxt_positions(raw, "bybit", bybit_category=label)` (3 categories) | unchanged; Bybit never takes the OKX branch |
| `run_poll_positions_job` (`job_worker.py`) → `fetch_positions` → `persist_position_snapshots` | **strategy side**, writes `position_snapshots` | finding below |
| `_fetch_derivative_rows` (`allocator_positions.py`) → `fetch_positions` | **allocator side**, writes `allocator_holdings` | the holdings figures |
Not callers: `services/exchange.py` and `services/equity_reconstruction.py` call `exchange.fetch_positions()` directly (ccxt, not our normalizer); OKX's anchor skips position uPnL entirely (`_UNIFIED_MARGIN_VENUES = frozenset({"okx"})`, uses `totalEq`).

### Finding: could an OKX inverse conversion move a strategy-side figure?
- **The stored rows move, the derived figures do not.** The strategy-side poll writes the normalizer's dict straight into `position_snapshots` (`persist_position_snapshots` spreads `{**snap, ...}`), so for an OKX inverse leg the stored `symbol` (`BTCUSD:BTC` → `BTC-USD-SWAP`), `size_base`, `size_usd` (0.002 → 200) and `unrealized_pnl` change. New rows key on `(strategy_id, snapshot_date, symbol, side)`, so the next poll adds rows under the new symbol; the old rows stay as history.
- **Why no derived strategy figure moves** `[VERIFIED: Read of analytics_runner.py `_is_linear_usd_symbol`, the `inverse_leg` block, `_usd_grid_to_quantity_grid` call]`: the Phase 286 panel writer refuses any held leg whose symbol is not provably linear USD (`_LINEAR_USD_SYMBOL = re.compile(r"(USDT|USDC)$")` over the letters-and-digits-only symbol): "anything not provably linear is refused (fail closed): the inverse forms (`BTCUSD`, `BTCUSD:BTC`, `BTC-PERPETUAL`)". Both `BTCUSD:BTC` and `BTC-USD-SWAP` fail that test, so a strategy holding an OKX inverse leg stores no exposure column, series or turnover series (`panel_inverse_leg_unsupported`) before and after. The legacy aggregates `compute_exposure_metrics` computes are discarded in that branch.
- **Report:** the change is correct and figure-neutral for strategies, but it is a behaviour change to stored snapshot rows; CONTEXT says report it, not ship it silently. Whether any PROD OKX strategy holds an inverse leg is a PROD reading (Open Question 1).

## Q2 - FX-05: MT5 USDT and USDC accounts

### MQL5 docs `[CITED: https://www.mql5.com/en/docs/constants/environment_state/accountinformation]`
- `ACCOUNT_BALANCE`: "Account balance in the deposit currency" (double)
- `ACCOUNT_EQUITY`: "Account equity in the deposit currency" (double)
- `ACCOUNT_CURRENCY`: "Account currency" (string)
- `ACCOUNT_PROFIT`: "Current profit of an account in the deposit currency"
The Python `account_info()` doc page (`https://www.mql5.com/en/docs/python_metatrader5/mt5accountinfo_py`) only states "The function returns all data that can be obtained using AccountInfoInteger, AccountInfoDouble and AccountInfoString". So `equity` is a number of the account's deposit currency, and a USDT account's equity is a number of USDT.

### The gate (`_fetch_mt5_account_rows`, `services/allocator_positions.py`)
`[VERIFIED: Read lines 1246-1292]` Today: `unit = classify_account_currency(raw_ccy)`; then
```python
ccy = unit.code
if ccy != "USD" and not unit.native:
    ... return ([], MT5_NON_USD_NOTE.format(ccy=ccy))
```
`MT5_NON_USD_NOTE` is `"MT5 account currency is {ccy} — USD conversion isn't supported yet, so this account was skipped."` (lines 156-159). `classify_account_currency` returns `native=False` for every member of `USD_FAMILY = frozenset({"USD", "USDC", "USDT", "EURR", "DAI"})` (`external_flows.py:42`), so USDT, USDC, EURR and DAI all reach this skip.

**Change:** a named constant beside `MT5_NON_USD_NOTE`, e.g. `MT5_PAR_VALUED_CODES: Final[frozenset[str]] = frozenset({"USDT", "USDC"})`, and the skip condition becomes `ccy != "USD" and ccy not in MT5_PAR_VALUED_CODES and not unit.native`. Never `USD_FAMILY` (EURR at $1 is the known wrong rate, P-5). Then the existing USD row build runs unchanged (`quantity = equity_usd`, `value_usd = equity_usd`, `mark_price 1.0`), and one addition: `if ccy in MT5_PAR_VALUED_CODES: row["quantity_unit"] = unit.code`. A plain USD row stays byte-identical (no `quantity_unit` key; the existing test `test_mt5_poll_still_values_a_usd_account` asserts `"quantity_unit" not in rows[0]` and must be left untouched). A pin test asserts the set equals exactly `{"USDT","USDC"}`.

### The derive values them 1:1 (so holdings would agree with the anchor)
`[VERIFIED: Read of account_unit.py classify_account_currency and grep/Read of job_worker]`: `classify_account_currency` returns `AccountUnit(code, native=False, floors=USD_FLOORS)` for a USD-family code; the derive's native branches (`_mt5_unit.native and _mt5_unit.code == _BTC_PRICED_UNIT`, `_persist_account_unit`) all test `.native`, so a USDT/USDC account takes the USD path with `equity` as the USD level (the sync balance snapshot likewise skips only `_balance_unit.native`). The poll's `value_usd = equity` therefore equals the derive's USD level; no FX is involved. Accepted limit (PITFALLS "USD stablecoins at exactly $1"): a depeg is invisible; name it in the CHANGELOG entry.

`quantity_unit` for the row is `USDT` or `USDC` (the account's `ACCOUNT_CURRENCY`), which matches `RETURNS_UNIT_RE = /^[A-Z]{2,10}$/` (exported from `src/lib/factsheet/returns-unit.ts`, cited by symbol) and the DB CHECK `("quantity_unit" ~ '^[A-Z]{2,10}$')` (`baseline.sql:14503`). `parseReturnsUnit` and `nativeAmount` therefore accept both with no widening (`nativeAmount(1000, "USDT")` prints `1,000.00 USDT`).

### Tests that pin `MT5_NON_USD_NOTE` behaviour (`tests/test_allocator_positions_non_ccxt.py`)
- `test_mt5_poll_values_only_usd_so_every_other_code_stays_skipped` is parametrized `["USDT","USDC","EURR","DAI"]`. Its own docstring names the neuter ("replace the `!= "USD"` valuation test with a USD-family membership test and the four family codes go red"). **Split it:** keep the identical assertion for `["EURR","DAI"]` (same test name or a renamed one, same `rows == []` and `warning == MT5_NON_USD_NOTE.format(ccy=code)`), and add `test_mt5_poll_values_usdt_and_usdc_one_to_one[USDT|USDC]` asserting `quantity == equity`, `value_usd == equity`, `mark_price == 1.0`, `quantity_unit == code`, `warning is None`. This narrows an expectation because the requirement says so; it is not a loosened gate as long as EURR/DAI keep the exact assertion and USDT/USDC gain an exact positive one.
- `test_mt5_poll_still_values_a_usd_account` (no `quantity_unit` key on a USD row): untouched.
- Also unchanged and still green: `test_mt5_poll_still_skips_an_unsupported_code_with_a_native_price_source` (EUR, ETH), `CLASS_PROBES` (EUR), the EURR arm near line 1121.
- Guard: the module's `_SpecConstrainedClient` and `BANNED_INTERNALS` forbid the MT5 path from touching any ccxt attribute. Any `exchange.markets` read added for FX-04 must live only in the ccxt body (`fetch_positions` in positions.py), never in `_fetch_mt5_account_rows`.

### What FX-05 moves besides rows
Previously a USDT/USDC MT5 key was "in the curve but not in Allocation equity, and has weight 0 in the glance blend" (v1.25-CODEBASE-RESEARCH §4). After FX-05 it has holdings rows, so the TS glance blend's holdings weights, `bookEquityUsd` and the card all change for such a key. That is a performance and holdings figure moving on an MT5 key, so the PR is held under P-12. It is latent on PROD (MT5 currencies 8 USD, 2 BTC, 1 NULL; none USDT/USDC, CONTEXT reading).

## Q3 - EXPO-04 at the source (`src/lib/queries.ts`)

### The shipped collapse, read
`derivePhase07Fields` (`queries.ts`): `perKeyMap` keys rows by `${api_key_id}|${holdingScopeKey(r)}` and keeps the newest `asof` per key and scope; `perKeyRows = Array.from(perKeyMap.values())`; `holdingsFingerprintRows = perKeyRows.map(({symbol, venue, holding_type}))`; `dollarRows = oneKeyPerAccountDay(perKeyRows, strictAccountOf(accountByKey))`; `holdingsSummary = dollarRows.map(...)`; `shownKeyIds = new Set(holdingsSummary.map(h => h.api_key_id))` feeds `partialPositionReads`. The comment above the collapse says "Departed and superseded keys are already removed by the read, so no cross-key dedup is needed here." That is false for departed keys: `fetchLatestHoldingsPerKey` reads "the owner's keys with their account identity columns" (`api_keys` `.eq("user_id", userId)`, no liveness predicate) and its header says "every key the allocator owns counts, departed ones included". Correct the comment in the same change.

### Exact insertion point
After `holdingsFingerprintRows` and before `dollarRows`:
```typescript
const holdingsFingerprintRows = perKeyRows.map(...);          // UNCHANGED, every key
const { counted, departed } = supersede(perKeyRows, apiKeys, strictAccountOf(accountByKey)); // NEW, replaces the bare oneKeyPerAccountDay call
const holdingsSummary = counted.map(toSummaryRow);            // live only
const departedHoldings = departed.map(toSummaryRow);          // NEW field; no account-day grouping (295's dedupe is not this phase)
```
`apiKeys` is already a parameter of `derivePhase07Fields` with `is_active`, `sync_status`, `disconnected_at` (all three required in its type). It is `getUserApiKeys` output: `select(API_KEY_USER_COLUMNS).eq("user_id", userId)` `[VERIFIED: Read]`, every key the user owns, manager-only keys included, so it does not by itself name the allocation's keys.
- `shownKeyIds` and `partialPositionReads` now describe live rows only; a departed key's partial-read note leaves the page. The departed rows shown under the toggle then carry no partial-read sentence (UI-SPEC OI-6 covers dating; this is the sibling note). Report.
- The return type `Pick<MyAllocationDashboardPayload, …>` and **both** return literals of `getMyAllocationDashboard` (the portfolio and `!portfolio` branches spread `phase07`) gain the new fields; fields are optional on the payload so hand-built fixtures compile. Suggested names (planner writes them once): `departedHoldings?: Array<HoldingsSummaryRow>` and `emptyReadKeyIds?: string[]`.

### The scenario fingerprint contract, read in the source of truth (not assumed)
`[VERIFIED: Read of supabase/migrations/20261125151936_commit_scenario_batch_venue_server_identity.sql lines 222-281, 340-508]` The newest `commit_scenario_batch` definition (it re-bases `20260929120000`, `20261011120100`, `20261027120000`) builds `owner_keys` from the owner's `api_keys` with no liveness predicate (its own comment: "1. the owner's keys, departed ones included"), then `key_day` (native-unpriced, clean-poll-after-rows, same-day-empty), `account_newest`, and `contributing = key_day ⋈ account_newest WHERE d.has_rows`; the token set is `symbol || ':' || venue || ':' || holding_type` over the contributing keys' rows. The TS twin is `fetchLatestHoldingsPerKey` → `perKeyRows` → `holdingsFingerprintRows`. Because the helper runs **after** `holdingsFingerprintRows` and the reader is untouched, the client token set still equals `contributing`. The scenario commit route calls `fetchLatestHoldingsPerKey(..., { auditEvidence: false })` itself and never `derivePhase07Fields`, so it is untouched. Files that must stay **byte-unchanged** (assert with `git diff --stat origin/main -- <paths>` empty at the end, and run them): `src/lib/fingerprint-unpriced-parity.test.ts`, `src/lib/fingerprint-venue-server-parity.test.ts`, `src/lib/fingerprint-sameday-empty-parity.test.ts`, `src/app/api/allocator/scenario/commit/route.holdings-identity.test.ts`, `route.per-key-aum.test.ts`, `route.test.ts`, `percent-allocated-parity.test.ts`. No migration is needed.

### Finding: the reader's account supersession counts departed keys
`fetchLatestHoldingsPerKey` computes `newestByAccount` over every key including departed ones, and only keys whose reading equals the account's newest reading enter `toRead`; the SQL twin does the same over `owner_keys`. So when a **departed** key's reading is strictly newer than a **live** sibling's on the same exchange account (the D-09 identity), the live key's rows are dropped by the reader, and the display filter then drops the departed key's rows too: the account shows nothing until the live key polls. Same-day ties (the CONTEXT concern) are handled by the helper's order; this strictly-newer case is not reachable from the helper. It also cuts against a locked ruling (a live key whose sign-in is failing keeps its last rows in the totals): here a live key's last rows vanish because a departed sibling read later. **Two options, coordinator to choose:** (a) *a dashboard-only extra output from the reader* (the `auditEvidence` precedent): `fetchLatestHoldingsPerKey` returns, outside `data` and only when `auditEvidence !== false`, the rows of live keys it superseded in favour of a departed sibling, and `derivePhase07Fields` counts them; `data`, `holdingsFingerprintRows` and the SQL `contributing` CTE are untouched, so no migration and no parity-test change (this corrects an earlier, too strong "needs a migration"); (b) *route it to Phase 295 KEY-04* ("same-account dedupe across departed keys"), pin today's behaviour in a named test arm, and report. Research recommends (b): the case is latent, (a) adds reader surface outside the four requirements, and 295 owns same-account semantics. Latent on PROD today: the four departed Bybit keys' latest rows are 2026-08-02 to 2026-08-06 (CONTEXT reading) and live keys poll daily; the Deribit departed key has 0 rows. Whether any PROD account has a departed and a live key is Open Question 2. Pin it with an agreement-test world (below) so the behaviour is stated, not accidental.

### Every `holdingsSummary` consumer and its effect with live-only rows
`[VERIFIED: grep of src for non-test `holdingsSummary`, Read of history-gate.ts, mandate-gates.ts, queries.ts liveBaseline helpers]` The UI-SPEC's list is confirmed with these corrections and additions:
| Consumer | Effect | Note |
|---|---|---|
| `HoldingsTabPanel` | card, tables, `bookEquityUsd`, `holdingsReadDay`, `unreportedDerivativeCount`, dust set, notes all read live rows | departed rows come from `departedHoldings` |
| `GlancePanel` | `bookEquityUsd` and the positions count drop departed rows | FIND-06's figure leaves the screen |
| `AllocationsTabs` | `bookEquityUsd` for the `AddAllocationFlow` share line; passes `holdingsSummary` on | denominator drops departed rows |
| `ScenarioComposer`, `useScenarioState`, `ScenarioComparePanel` | Scenario default weights and `liveHoldingsSum`/`scenarioAum` fallback drop departed rows | `fingerprintHoldings` stays `holdingsFingerprintRows`, so the commit contract is intact. **Report:** FIND-06's books id-20 and id-22 get different default weights; a book whose only holdings are departed has a zero live sum, which can trip the commit's `scenarioAum <= 0` refusal for voluntary adds. |
| `history-gate.ts` `historyGate` | **Finding, differs from the UI-SPEC's "consistent with EXPO-04".** `bookEmpty = holdingsSummary.length === 0`, then `if (empty && hasConnectedKeys !== true) return "no_eligible_key"` runs **before** the `equityHistoryState` check. Today an allocator whose only keys are departed has non-empty `holdingsSummary` (the departed rows), so the gate falls through to `ready` when the departed-key history is ready. With live-only rows it returns `no_eligible_key` and the Overview shows the connect-a-key `EmptyState` instead of the history. That is a user-visible change not required by EXPO-04 and it contradicts the file's own text ("A ready history renders them whether or not the book holds positions"). **Recommendation:** make `historyGate` read `holdingsSummary` plus `departedHoldings` (`HistoryGateInput` already takes the whole payload via `historyGate(props)` in `AllocationDashboardV2`), so its behaviour is byte-identical. Ask the coordinator (Open Question 3). |
| `mandate-gates.ts` `minAumGate` | **No production caller.** `deriveMandateGates` is exported and tested only (grep: its only non-test occurrence is its definition), so the UI-SPEC's "mandate's minimum-AUM gate drops departed rows" has no runtime effect today. |
| `widgets/lib/book-risk-input.ts` | **No effect.** `perKeyStrategies` builds weights from `holdingsSummary`, but its output loop is gated by `contributingApiKeyIds`, which never contains a departed key; 293 (EXPO-03) retires this read | `[VERIFIED: Read]` (the UI-SPEC row "Departed keys get no risk weight" is true before and after) |
| `live-holdings-summary.ts` | the composer's `excludedUntrusted` and inactive-key parts lose departed keys' holdings; its comment "`holdingsSummary` is not filtered by key eligibility" becomes false; correct it in the same change | report: the composer's disclosure line for revoked keys ("Excludes $… from keys needing attention") shrinks |
| `AllocationDashboardV2` | gates `holdingsUnpricedCheckFailed` note on `length > 0` | live rows only |
| `queries.ts` `emptyLiveBaselineMetrics(phase07.holdingsSummary)` (gate-false arm) | **Addition.** `liveBaselineMetrics.aum` sums live rows only; the per-key arm already narrows to `contributingHoldings` (eligible keys, so live) and is unchanged | pinned by `queries.my-allocation.test.ts` (re-pin below) |
| `holdings-adapter`, `exposure-snapshot`, `book-figures` | helpers over the rows given | no change; **do not edit `book-figures.ts`** (289's in-flight file) |
| `src/app/api/allocator/scenario/commit/route.ts` | a comment only; reads the reader itself | no change; `size_at_decision_usd` keeps departed rows (the known limit) |

### Tests that move, and whether any re-pin loosens a gate
A re-pin is legitimate only when it replaces an expected value with the new exact hand-typed value **and keeps a discriminating arm** that can still fail. Three groups:
1. `src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx`, describe "167.1.1 SC-1: two keys, one venue and asset, in the AUM, Open Positions and the marker" (key-b has `sync_status: "revoked"`): its four arms pin the **opposite** of EXPO-04 (Holdings `65000` with both keys; Open Positions `150000` with the revoked key's part disclosed; the marker `total` 65900 and `untrusted` 24700 over 2 rows; the narrowed branch). Rewrite to: Holdings total `40000` (key-a only), Open Positions `100000`, the marker arms recomputed on live-only `byRef` (their `untrusted` part is now empty for a revoked key), **plus** new arms that key-b's rows are in `departedHoldings` (spot 25000, swap `-300`) and render under the toggle without entering any total. The `mixedBook` and later describes already have departed keys whose rows are superseded by the reader, so they should not move; confirm by running. Add the departed-newer-than-live world (key-live asof 2026-10-01 and key-departed `disconnected_at` set with asof 2026-10-02 on one account) pinning "no rows counted, fingerprint tokens unchanged".
2. `src/lib/queries.my-allocation.test.ts`: the arms that call `result.holdingsSummary.reduce(...)` as the "custody total" (the `50_000` arm near the C1 regression and the `125_000` arm near AUM-04 [5]) lose their non-vacuity because `holdingsSummary` equals the live set. They need a **new discriminating fixture**, not just new numbers: assert `holdingsSummary` sums to `30_000` / `105_000`, **and** that `departedHoldings` is non-empty and sums to the hand-typed `20_000`, so removing the filter turns both RED. The "buggy blend that folds in the revoked key-B" arms (near RT1 parity) build their rival from `result.holdingsSummary`; rebuild the rival with explicit hand-typed weights. `queries.test.ts` (holder matrix) and `getMyAllocationDashboard.scenario.test.ts` fixtures with `disconnected_at`/`revoked` are about eligibility and `hasConnectedKeys`; run them, expect no change.
3. `src/lib/portfolio-exposure.test.ts`: the key-identity read test asserts the `select` argument's column set **equals** `KEY_IDENTITY_COLUMNS`. Widening that set is a re-pin to the exact union with the three liveness columns (still an exact-set assertion plus the secret-material regex), not a loosening. Existing `KeyRow` fixtures lack liveness fields; `isLiveKey` reads absent as live (`(key.is_active ?? true) === true`, `disconnected_at == null`), so existing arms stay green and new arms add the liveness fields.
Also `HoldingsTable.strategy-rows.test.tsx` (`expect(screen.getByText("Strategies"))`) goes RED first on the rename and is re-pinned to `Recorded allocations` (Rule 9).

## Q4 - EXPO-04 on the charts

### The card's rules vs the series' rules, side by side
`[VERIFIED: Read of latest-holdings-per-key.ts, queries.ts derivePhase07Fields, portfolio-exposure.ts fetchHoldings/getNetExposureSeries/getAllocationSeries]`
| # | Rule | Card (reader + derive) | Series (`fetchHoldings`) | Meaningful on a past day? | Phase 292 |
|---|---|---|---|---|---|
| 1 | Departed key's rows leave | none today (FIND-06) | none | yes (plain reading, CONTEXT) | **add in the shared helper** |
| 2 | One key per account per day (`oneKeyPerAccountDay`) | over the per-key rows | per `asof` day over that day's rows | already the same rule | **one call site, inside the helper** |
| 3 | Account supersession by newest reading (SFH-C4-01, `newestByAccount`) | reader | none | no: "newest reading" is a currency rule; rule 2 already covers same-day | none |
| 4 | Each key at its own latest `asof` (D-16 carry) | reader | none: a point exists only for a day with rows (no-zero-fill, D-03) | no: carrying invents points | none |
| 5 | Clean-empty-poll supersession | reader (needs `audit_log` evidence) | none | no: evidence says what is current now | none |
| 6 | Native-unpriced marker supersession | reader | none | no, same reason | none |
| 7 | DEBT-01 pre-fix OKX cash day withheld | none | allocation series only | series-only by design | unchanged |
| 8 | ROUTE-08 cash excluded from exposure | card, net series | net series only (allocation keeps cash) | by design | unchanged |
**Conclusion:** the only card rules that apply to a dated day are 1 and 2; P-23's "share one supersession helper" is delivered by rules 1 and 2. Applying 3-6 to the series would change the days a live key draws, including live MT5 days, which would be an MT5 figure move held under 155.2 and is not requested by EXPO-04. Do not add them.

### Design: one helper, two call sites
`supersede(rows, keys, accountOf)` (Pattern 1). Call sites:
- `derivePhase07Fields`: once over `perKeyRows` with `strictAccountOf(accountByKey)`.
- `fetchHoldings`: inside the existing per-day loop, `counted.push(...supersede(byDay.get(asof)!, keys, accountOf).counted)`, with `accountOf = keyAccountOf(keys)` unchanged. Per day, never over the window (the existing D-11 comment).

### How the liveness columns reach the series
`fetchHoldings` selects exactly `KEY_IDENTITY_COLUMNS` and `portfolio-exposure.test.ts` pins that set. **Do not widen `KEY_IDENTITY_COLUMNS`** (the per-key reader shares it and its own tests pin it). Add a local `SERIES_KEY_COLUMNS = \`${KEY_IDENTITY_COLUMNS}, is_active, sync_status, disconnected_at\`` in `portfolio-exposure.ts`. All three are in `API_KEY_USER_COLUMNS_ARR` (`src/lib/constants.ts`, read), so the user-scoped client may select them. Re-pin the select test to the exact union. Because `isLiveKey` treats absent as live, a mistyped column name would silently keep everything live: type the helper's key parameter with the three fields required (nullable, not optional) and add an arm that fails when the select string lacks them.

### What a removed day becomes
A day whose only rows were departed keys' disappears from `byDay`, hence from `distinctSortedAsofs`. In `getNetExposureSeries`, `computeAsofGaps` marks an **interior** removed day as a `kind: "gap"` span; a **leading or trailing** run just shortens the series with no marker. `getAllocationSeries` uses `computeCoverageGaps(observed[0], observed[last], covered)` over the remaining domain, same behaviour. When nothing is left both return `{ points: [], gaps: [] }` and the shipped honest-empty cards render. **Beside the locked plain reading:** a rotated account (old key departed, new live key on the same account) loses its pre-rotation history in both series, while the equity curve keeps that history through `departedHistoryInclusion`; so the charts and the curve will disagree about past days of a rotated account. This is the cost of the plain reading (alternatives (a) and (b) in CONTEXT address it); report it with the reading. On PROD the four departed Bybit keys' rows (to 2026-08-06) leave the series entirely; interior or boundary effect depends on whether live rows overlap those days (Open Question 2 covers the PROD reading).

## Q5 - EXPO-01: per-key exposure

- **The split.** `exposureSnapshotFromHoldings(rowsOfKey)` per key (grain `(api_key_id, holding_type, venue, symbol, side)`, "never merges two keys", so per-key sums equal the card by construction). Long and Short are computed **inside `ExposureByClass`** from the slices (positive signed value and the magnitude of negative); extract that into a shared `longShortOf(snapshot)` in `exposure-snapshot.ts` so card and table cannot drift, and keep the card's rendered output byte-identical (its tests unchanged). An empty-read key has a `null` snapshot: print `$0` for Gross, Net, Long, Short and `—` for Cash.
- **Pure builder.** New `allocations/lib/key-exposure.ts`: `keyExposureRows({ holdings, apiKeys, emptyReadKeyIds })` → rows `{ apiKeyId, label, gross, net, long, short, cash | null, read: "rows" | "empty" }`, rows = live keys (`isLiveKey`) that hold rows in `holdings` or are in `emptyReadKeyIds`, sorted by label ascending (UI-SPEC OI-2 reading). A row whose key is absent from `apiKeys` must still get a row (otherwise the columns stop summing to the card); its label needs a ruling (the shipped `UNKNOWN_KEY_STATUS_ROW_LABEL` is the candidate; Open Question 5). The Total row prints the card's `totalGrossUsd`, `totalNetUsd`, long, short, `cashUsd`.
- **Sum test (hand-typed, integer-dollar fixtures).** Floating point makes `sum(per-key) === card` unsafe for non-integers; use fixtures whose values are integer dollars so the equality is exact and the test needs no tolerance (a tolerance would be a loosened gate). Cash: the sum treats `—` as no amount; the Total is `null` only if every key is `null`.
- **The `$0` / `—` signal, from the reader's existing evidence.** In `fetchLatestHoldingsPerKey` the per-key reading is `{ day, hasRows }`. `hasRows: false` covers three different facts: a clean poll that read zero rows, a native-unpriced marker, and a clean poll dated after the rows whose `row_count` may be non-zero. **Only the first is "read with no positions".** So add `emptyReadKeyIds`: a key counts only when its reading came from (a) `cleanEmptyPollDay(newestPollRes metadata) === latestAsof` (same-day, exactly `row_count === 0`), or (b) the later-clean-poll branch **and** `cleanEmptyPollDay(pollRes metadata) !== null` (the same helper, so `row_count` is exactly 0), and only when `reading.day === newestByAccount.get(accountOf(key.id))` (a superseded key is not "read empty"). Native-unpriced keys are not in it. With `auditEvidence: false` both audit reads are `noAudit`, so the list is `[]` by construction in the scenario mode; pin that with a test. The key row set is `isLiveKey` keys with rows or in `emptyReadKeyIds`; keys with neither get no row until the Capital plan (`—` arises then).
- **Mount.** New `ExposureSection.tsx` holds the heading, `ExposureByClass`, `KeyExposureTable`, `NetExposureChart`, `AllocationOverTime` in one column (`grid grid-cols-1 gap-4`, UI-SPEC). In `HoldingsTabPanel` the old 11-line Exposure `<section>` is replaced by the **Recorded allocations** block (the strategy-row `HoldingsTable` plus the `AllocateDialog` host), and `<ExposureSection …/>` is inserted as the first child of the root `grid`. Resulting order: Exposure, Positions, Recorded allocations, Outcomes, Watchlist, Notes (S6).
- **Hunk separation from Phase 289's UI PR** (it edits G1, G2, G4, G5 in `HoldingsTabPanel.tsx` and `book-figures.ts`): 292's panel hunks are (a) one insertion at the top of the root `grid`, (b) deletion of the old strategy-row block at the top, (c) replacement of the old Exposure section's lines with the Recorded allocations block, plus prop wiring above the `return`. None touches the Positions header span, the dust control or the notes between them, which is where G2 and G4 land. Moving the strategy block to **the old Exposure slot** instead of directly after Positions keeps (c) away from the dust-control hunk. Do not edit `book-figures.ts`. `queries.ts`: 292 edits `derivePhase07Fields` and the type; 289's UI PR edits the payload read of the compose row; rebase on `origin/main` before each push.
- **Toggle wiring** (`HoldingsTable` legacy mode is the only mounted mode; `toDesignHoldings` has no production caller, so `DesignHoldingsTable` is unmounted. CONTEXT says the filter sites move in lockstep, so **prescriptively apply the same predicate to `DesignHoldingsTable`'s `visibleRows` filter and `hiddenCount`** through one shared helper (`rowIsHiddenByToggle`), even though no production path reaches it, so the two cannot drift.) The two lockstep sites are `LegacyHoldingsTable`'s `visibleHoldings` filter and its `hiddenCount` (D-16 sites 1 and 2); add `departed?: boolean` to `HoldingRow` and hide a row when `keyNeedsAttention(row) || row.departed === true`, in both. `HoldingsTabPanel` passes `[...spotHoldingRows, ...departedSpotRows]`; departed rows are built by the same mapper with `departed: true`, never enter `dustIds` (they are not passed to the dust loop), and `flagByRowId`'s `renderedIds` must include the departed rows that are shown (the shipped "a filter that hides a row a counter does not count" rule). **`OpenPositionsTable` has no toggle today** (it takes only `rows`, `hiddenRowIds`, `flagged`; it always shows revoked-key rows with chip and strikethrough): add `departedRows?: OpenPositionRow[]` and `showDeparted?: boolean`; the footer loop (`totalUnrealized`, `reported`, the untrusted and unknown parts) iterates only `rows`; the body renders live (minus dust) then departed when shown; the empty state tests `rows.length === 0 && shownDeparted.length === 0`. This is new behaviour for an existing table: with the toggle off, revoked-key derivative rows that are shown today disappear, which is the intended EXPO-04 reading. Read-day notes take the departed rows only while they are shown (`showRevoked ? departed : []`), so every shown row is dated (UI-SPEC OI-6).
- **The unit cell and the hover.** `OpenPositionRow` gains `quantity_unit?: string | null` and the cell prints `nativeAmount(quantity, parseReturnsUnit(unit))` when the unit parses, else the shipped `formatQuantity`. In `HoldingsTable`, `nativeValueBasis(h, unit)` fires on any parsed unit with a finite mark, so after PR-A/PR-B the OKX spot rows (unit `BTC`, mark from a ticker) and the USDT row would all say "converted from X at the stored daily X close", which is false for them. Discriminator (planner picks one, tagged Assumptions A4): the hover is shown only when `h.venue.toLowerCase() === "mt5"` and the mark is not exactly 1 (the MT5 native path is the only writer that converts at a stored daily close; a par-valued USDT/USDC row has mark 1.0). Pin that the MT5 BTC row keeps its hover (that cell's text and value must not change) and that OKX and USDT rows have none.
- **The Capital column and 289.** The branch `phase-289-bookaum` has docs only (`git log origin/main..phase-289-bookaum`: 4 planning commits; no PLAN file yet). The only name evidence is 289-RESEARCH/PATTERNS' recommendation: a top-level `key_terminals` list in the `equity_curve` payload with entries `{api_key_id, level_usd, priced_through, reading_day, basis}` `[ASSUMED: a recommendation in 289's research, "planner names it once"; not a fixed plan]`. 292's Capital plan must read the name 289's PLAN writes; this research does not fix it. Until then PR-C ships without the Capital column, the one-strategy heading and the badge.

## Q6 - 155.2 (P-12) classification

Test: does the change alter a number on an MT5 row, or a total that includes one? Using the CONTEXT PROD reading (2026-12-20: no MT5 key is departed; MT5 key currencies 8 USD, 2 BTC, 1 NULL; no USDT/USDC; the two MT5 BTC rows already carry `BTC`).
| Change | Moves an MT5 number? | Classification |
|---|---|---|
| FX-04 PR-A: OKX inverse branch, OKX unit, `persist` allow-list, symbol | No. OKX venue only; `_fetch_mt5_account_rows` is not touched; MT5 BTC rows already carry `BTC` and need no value change (CONTEXT) | **Not held** |
| FX-05 PR-B | Yes: adds MT5 rows and moves `bookEquityUsd`, the card and the TS glance blend weights for a USDT/USDC key (latent on PROD) | **Held** (ROADMAP note) |
| EXPO-04 filter and series (PR-C) | **Two readings of CONTEXT's own test, and they disagree.** (R1) No MT5 *row* changes: no MT5 key is departed on PROD (CONTEXT reading), so no MT5 key's own figure moves. (R2) A *total that includes an MT5 row* changes: the source filter lowers `bookEquityUsd` ("Allocation equity") and re-normalises the Scenario default weights for any book that holds both a departed key and an MT5 key. PROD has such a book: CODEBASE-RESEARCH §1.1 lists [id-7] with 3 MT5-USD keys and "1 Bybit revoked+disconnected 11-14", and `287-FINDINGS.md` FIND-15 names four revoked Bybit keys (id-7: 1, id-20: 1, id-22: 2) while CONTEXT's PROD reading says all 4 departed Bybit keys hold rows `[INFERRED: the fourth key's rows belong to id-7; the book-to-key mapping is from the two research files, not re-read on PROD]`. FIND-06 names only id-20 and id-22 (neither holds an MT5 key per §1.1). So under R2 the filter drops id-7's Allocation equity by that Bybit key's August rows and raises each of its MT5 keys' default scenario weight. `book-risk-input.ts` is **not** affected (read: its loop is gated by `contributingApiKeyIds`, which excludes departed keys, so departed rows never carried a risk weight). | **Put it to the coordinator.** CONTEXT's "no MT5 key is departed on PROD, so no MT5 figure moves" is R1 only. Under the literal P-12 text ("any MT5 figure (AUM, holdings, …)") R2 makes PR-C **held** until 155.2 passes. Research recommends reporting both and holding PR-C unless the coordinator rules R1; PR-A is unaffected either way. The PROD reading (Open Question 2) should add per book: departed-key row sums and whether the book holds an MT5 key |
| EXPO-01 per-key exposure columns (PR-C) | The MT5 key's per-key cells print the value of its single `ACCOUNT-…` row, a number already in the Holdings table and the card; nothing new about AUM | **Not held**, with a pin: an MT5 key's Gross cell equals its Holdings-table row Value |
| Unit cell and hover discriminator (PR-C) | Changes the text of no MT5 BTC figure; pin that the MT5 BTC row's Quantity and hover are unchanged | **Not held** |
| Capital column and badge (later plan) | Shows per-key MT5 capital not on screen today (CONTEXT) | **Held** |
Any rule added beyond the departed filter to the series (Q4 rules 3-6) would move live MT5 history and would also be held.

## Runtime State Inventory

> Not a rename phase, but PR-A changes what is written under a stored key (the symbol of an OKX inverse leg) and starts writing a column that is NULL on every stored row. These are the stored-state consequences.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | `allocator_holdings` and `position_snapshots` are **upsert-only** (`persist_allocator_holdings` never deletes; `persist_position_snapshots` upserts on `(strategy_id, snapshot_date, symbol, side)`). On the deploy day an OKX inverse leg's old row (`BTCUSD:BTC`, `size_usd 0.002`) and its new row (`BTC-USD-SWAP`, `size_usd 200`) can both exist at the same `asof`, in both tables. PROD has 0 OKX derivative rows on the allocator side (9 OKX rows, spot only, CONTEXT reading); the strategy side is Open Question 1. | none for the allocator side; for the strategy side, count first. Old-symbol rows are history, not a defect to migrate. No data migration |
| Live service config | none | none |
| OS-registered state | none | none |
| Secrets/env vars | none | none |
| Build artifacts | Stored OKX spot rows keep NULL `quantity_unit` until their next poll; the UI prints no unit for NULL (CONTEXT) | none; do not backfill |

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Which keys are departed | a second predicate | `isLiveKey` (`src/lib/departed-history.ts`) | one predicate, the derive's `eligible_key_predicate` (Rule 7) |
| One key per account per day | a new tie-break | `oneKeyPerAccountDay` | already the twin of the Python derive, replayed against a shared case table |
| Per-key exposure arithmetic | new Gross/Net/Long/Short math | `exposureSnapshotFromHoldings` + the extracted `longShortOf` | the card's own rule; sums equal by construction |
| Printing a unit-bearing quantity | a new formatter | `parseReturnsUnit` + `nativeAmount` | shipped, accepts `USDT`/`USDC`/`BTC` |
| Key label | string concatenation | `apiKeyLabelById` | the one `{Exchange} — {nickname}` rule |
| Inverse USD conversion for OKX | a symbol parser or a coin-price lookup | ccxt `market["inverse"]`/`["settle"]`, OKX `notionalUsd`, `usable_price` | the venue states the USD figure and the market states the flag |
| Refusing an unpriced inverse leg | a silent 0 | a named refusal like `BybitPositionReadRefused` (static reason, no number) | T-115-05: no USD magnitude in a log or raise string |
| Unit-code validation | a second regex | the DB CHECK pattern `^[A-Z]{2,10}$` (mirror `RETURNS_UNIT_RE`) | a value the DB refuses must be refused before the write |

**Key insight:** every figure here already has an owner; the defects are missing evidence (unit, instrument type, key liveness), not missing arithmetic.

## Common Pitfalls

### Pitfall 1: the coin lands in a USD column again through a second path
**What goes wrong:** converting `size_usd` but leaving `size_base` as the USD face (200) with a `BTC` unit; the Positions table then prints `200.00 BTC` beside a `$200` value.
**Why:** ccxt's `contracts × contractSize` is the face in `ctValCcy` (USD for inverse), not a coin amount.
**How to avoid:** the row's quantity is the coin amount (`contracts × contractSize / mark`) whenever the unit is a coin; a pytest arm asserts `quantity × mark_price ≈ value_usd` and that `quantity_unit == "BTC"`.
**Warning signs:** `quantity` is 200 or 100× the expected coin amount.

### Pitfall 2: the symbol keeps a colon
**What goes wrong:** `symbol = "BTCUSD:BTC"` reaches `allocator_holdings`; `holding_ref` `holding:okx:BTCUSD:BTC:derivative` fails `HOLDING_REF_RE = /^holding:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:(spot|derivative)$/` (`route.ts:87`, read) and `_HOLDING_SYMBOL_RE = [A-Za-z0-9_-]+` (`allocator_positions.py`), so notes, flags and scenario refs for the row break.
**How to avoid:** inverse rows use `info["instId"]`; a pytest arm asserts the symbol fullmatches `[A-Za-z0-9_-]+`. Dated inverse futures (`BTC/USD:BTC-270327`) have the same colon, the same fix applies.

### Pitfall 3: `quantity_unit` reaches `position_snapshots`
**What goes wrong:** the normalizer dict is spread into the strategy-side upsert; the table has no `quantity_unit` column; PostgREST refuses the whole batch and every OKX strategy's `poll_positions` fails.
**How to avoid:** `persist_position_snapshots` projects the row to the table's eight columns plus `strategy_id`/`snapshot_date` (a `POSITION_SNAPSHOT_COLUMNS` constant); a pytest arm asserts the upserted payload has no `quantity_unit` and still equals today's payload for a Binance row byte for byte.

### Pitfall 4: markets absent means silent pass-through
**What goes wrong:** a caller forgets `markets`, the inverse flag is unknown, and an inverse leg is stored as 0.002 again.
**How to avoid:** `info.instType in ("SWAP","FUTURES")` with no market raises `OkxPositionReadRefused`; `fetch_positions` passes `exchange.markets` only when it is a `Mapping` (an `AsyncMock` exchange in tests has a non-Mapping `markets`, treated as absent); a hand-built position with no `instType` keeps today's path so existing fixtures stay green.

### Pitfall 5: the strategy-side symbol set changes under Binance discovery
`services/exchange.py` builds a cold-start symbol set from `position_snapshots.symbol` for **Binance** only; OKX symbol changes do not reach it. Mention in the PR report, no action.

### Pitfall 6: filter order and absent keys
Applying `oneKeyPerAccountDay` first and filtering after can drop a live key's rows (a departed key that polled later the same day wins). A row whose key is absent from `apiKeys` must stay (fail loud), not vanish.

### Pitfall 7: a fixture sum that needs a tolerance
Per-key sums versus the card in floating point can differ in the last bit. Use integer-dollar fixtures; never add `toBeCloseTo` to make a sum test pass.

### Pitfall 8: CI skip trailer and CHANGELOG
Never write the CI skip tokens in a commit or PR text, even to deny them (CLAUDE.md). Every ship writes a CHANGELOG entry before the push with the VERSION bump; the ship deletes the `TODOS.md` entries it closes (CLAUDE.md).

## Code Examples

### The failing-first FX-04 fixture, through the real ccxt parsers and the real normalizer
```python
# Source: probe4.py (this session) + the OKX "Get positions" and "Get instruments" field sets.
# Values are hand-typed from the doc's field set (not a live capture). No network call.
import ccxt
from services.positions import _normalize_ccxt_position, fetch_positions  # real functions

INST = {"instType": "SWAP", "instId": "BTC-USD-SWAP", "instFamily": "BTC-USD", "uly": "BTC-USD",
        "settleCcy": "BTC", "ctVal": "100", "ctValCcy": "USD", "ctMult": "1", "ctType": "inverse",
        "state": "live", "lotSz": "1", "minSz": "1", "tickSz": "0.1", "lever": "100",
        "listTime": "1611916828000", "expTime": "", "alias": "", "optType": "", "stk": "",
        "baseCcy": "", "quoteCcy": "", "maxMktSz": "1000000", "instIdCode": 10}
POS = {"instType": "SWAP", "instId": "BTC-USD-SWAP", "ccy": "BTC", "pos": "2", "posSide": "net",
       "avgPx": "90000", "markPx": "100000", "notionalUsd": "200", "upl": "0.000222222222",
       "usdPx": "100000", "idxPx": "100000", "mgnMode": "cross", "lever": "5", "imr": "0.0004",
       "mmr": "0.00002", "liqPx": "72000", "uplRatio": "0.1111", "posId": "1752810569801498626",
       "cTime": "1724740225685", "uTime": "1724742632153", "margin": "", "optVal": ""}

def _okx_inverse_position():
    ex = ccxt.okx({})
    ex.set_markets([ex.parse_market(INST)])
    return ex, ex.parse_position(POS)          # the REAL parse_position; ex.markets is keyed by unified symbol

def test_inverse_swap_notional_is_usd_not_coin():   # RED on HEAD: size_usd == 0.002
    ex, pos = _okx_inverse_position()
    out = _normalize_ccxt_position(pos, "okx", market=ex.markets[pos["symbol"]])
    assert out is not None
    assert out["size_usd"] == pytest.approx(200.0)                 # hand-typed: 2 contracts x ctVal 100 USD
    assert out["unrealized_pnl"] == pytest.approx(22.2222, abs=1e-3)  # 0.000222222222 BTC x 100000
    assert out["size_base"] == pytest.approx(0.002)                # coin quantity: 2 x 100 / 100000
    assert out["quantity_unit"] == "BTC"
    assert out["symbol"] == "BTC-USD-SWAP"
```
Also run it through `fetch_positions("okx", mock_exchange)` (mock with `fetch_positions` and `markets = ex.markets`) and through `_fetch_derivative_rows`, asserting `value_usd == 200.0`, `quantity == 0.002`, `quantity_unit == "BTC"`, `unrealized_pnl_usd == 22.22`, and that the rows from a Binance position keep **no** `quantity_unit` key. `abs=1e-3` on a P&L of a coin-denominated reading is the fixture's rounding of `0.000222222222`, not a loosened gate; the primary assertions are exact.

### The per-key read signal (reader)
```typescript
// Source: design; consumes cleanEmptyPollDay / cleanPollDay (latest-holdings-per-key.ts, read this session).
// Inside the step-2 per-key reading: record WHY a key has hasRows:false.
const emptyByPoll =
  (cleanPollAsof !== null && (latestAsof === null || cleanPollAsof > latestAsof) &&
     cleanEmptyPollDay(pollRes.data?.[0]?.metadata ?? null) !== null) ||
  (latestAsof !== null && cleanEmptyPollDay(newestPollRes.data?.[0]?.metadata ?? null) === latestAsof);
// returned with the reading; after newestByAccount is known:
// emptyReadKeyIds = keys where emptyByPoll && reading.day === newestByAccount.get(accountOf(key.id))
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| OKX inverse stored as ccxt `notional` (coin) in a USD column | USD from the venue's `notionalUsd`, coin quantity and unit, P&L × mark | this phase | closes P-3 for OKX |
| `holdingsSummary` carries departed keys' last rows ("disclosed") | live keys only; departed rows in a separate field | this phase (founder rulings 1 and 6, PITFALLS "no longer acceptable") | AUM ≠ curve (P-8) for holdings |
| Series count every key's rows | one shared supersession helper | this phase | P-23 closed for rules 1 and 2 |

**Deprecated/outdated:** the UI-SPEC's "`historyGate` ... consistent with EXPO-04" (see Q3 consumer table); the comment "Departed and superseded keys are already removed by the read" in `queries.ts`; the comment "`holdingsSummary` is not filtered by key eligibility" in `live-holdings-summary.ts`.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | OKX `notionalUsd` for an inverse SWAP equals the fixed `pos × ctVal` USD face (the doc says "Notional value of positions in USD" and the instruments doc gives `inverse = sz × ctVal (in USD, fixed)`, but no inverse response sample exists) | Q1 | `value_usd` differs from the face by a small factor. Mitigation: the fixture arm with `notionalUsd` blank asserts the `contracts × contractSize` fallback; a founder/coordinator read of one real inverse position (none exists on PROD) would confirm |
| A2 | `info["instType"]` is present on every real OKX position (the doc's response lists it) while existing hand-built fixtures omit it | Q1, Pitfall 4 | If a real row lacked it the inverse branch would silently not fire; the arm "SWAP row with no market raises" and a recorded-shape fixture with `instType` guard it |
| A3 | OKX OPTION and MARGIN positions are not held on PROD (9 OKX rows, spot only) and keep today's path | Q1 | an inverse OKX option would still be mis-valued by ccxt's `notional`; unchanged from HEAD, not worse |
| A4 | Hover discriminator "venue is mt5 and mark is not exactly 1" | Q5 | a future MT5 row priced at exactly 1.0 by a close would lose its hover (BTC at 1.0 is impossible); the planner may pick a payload flag instead |
| A5 | 289's terminal list is named `key_terminals` with `level_usd` | Q5 | the Capital plan reads the name 289's PLAN writes; this is only a recommendation in 289's research |
| A6 | Coin P&L converted at `markPx` (CONTEXT lock) rather than `usdPx` | Q1 | second-order basis error on a dated future's P&L; recorded for the coordinator |
| A7 | A departed key's reading strictly newer than a live sibling on one account does not occur on PROD today | Q3 | live rows would be missing until the live key polls; needs a PROD count (Open Question 2) |
| A8 | The fourth departed Bybit key with rows belongs to book id-7, which also holds three MT5-USD keys (inferred from CODEBASE-RESEARCH §1.1 and FIND-15 counts, not re-read on PROD) | Q6 | if wrong, R2 collapses to R1 and PR-C needs no hold; if right, PR-C moves a total that includes MT5 rows |

## Open Questions

1. **Does any PROD strategy (strategy-side `poll_positions`) hold an OKX inverse leg?**
   - Known: the stored-row change is correct and the derived figures stay withheld (`panel_inverse_leg_unsupported`); allocator-side OKX rows are 9 spot rows (CONTEXT).
   - Unclear: `position_snapshots` OKX rows with a symbol containing `:`.
   - Recommendation: one read-only PROD count through the Supabase MCP (marker query first, counts only, no ids). Needed by the orchestrator before PR-A is described as "no strategy-side effect"; not needed to write the plan.
2. **PROD reading to re-take before the EXPO-04 plan is written** (CONTEXT specifics): per venue (MT5 included), which departed keys still have rows in a current view; **per book, whether the book holds both a departed key with rows and an MT5 key** (the R2 reading in Q6; CODEBASE-RESEARCH names [id-7]); and whether any exchange account has both a departed and a live key (Q3 finding). Counts and row sums only, no ids.
   - **Decision needed from the coordinator with it:** is PR-C held under 155.2 (R2) or merged (R1)?
7. **Reader supersession of a live key by a newer departed sibling** (Q3 finding): option (a) a dashboard-only reader output, or option (b) route to 295 KEY-04 with a pinned arm. Research recommends (b).
3. **`historyGate` for an allocator whose only keys are departed.** Recommendation: keep behaviour byte-identical by letting the gate read `departedHoldings` too. The UI-SPEC says the change is consistent with EXPO-04; research finds it hides a ready history. Coordinator to confirm.
4. **Leading and trailing removed days leave no gap marker** in the series (Q4). Acceptable under "honest empty", but the founder may want a marker; not required by EXPO-04.
5. **Label and row for a live key absent from `apiKeys`** in the per-key table (needed so columns sum to the card). Candidate: the shipped `UNKNOWN_KEY_STATUS_ROW_LABEL`. No 288 string exists; do not invent copy without a ruling.
6. **UI-SPEC OI-1, OI-2, OI-4 reasons**, still open there (toggle-off view of an inactive-only departed key, sort order, sr-only reasons). Not research questions; the planner takes the UI-SPEC's stated reading and flags it.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python 3.12 venv with ccxt, pytest, mypy | FX-04/05 gates | ✓ in the main checkout only: `/Users/helios-mammut/claude-projects/quantalyze/analytics-service/.venv` | Python 3.12.13, ccxt 4.5.85 (pin is 4.5.89), mypy 2.4.0 | the worktree has **no** `analytics-service/.venv`; run `/Users/helios-mammut/claude-projects/quantalyze/analytics-service/.venv/bin/python -m pytest …` with the worktree's `analytics-service` as the cwd (measured: `tests/test_positions.py` 115 passed in 14.5 s) or `make install` |
| Node 24, vitest 5.0.5 | TS gates | ✓ main checkout `node_modules` | node v24.24.0 | the worktree has **no** `node_modules`; executors run `npm ci` in the worktree (not run here) |
| OKX and MQL5 docs | doc quotes | ✓ (fetched this session) | page of 2026-12-20 | — |
| ccxt 4.5.89 wheel | provenance | ✓ extracted to the scratchpad | 4.5.89 | — |
| Live venue API | — | not used and not allowed | — | recorded shapes only |
| PROD database | Open Questions 1 and 2 | not accessed | — | orchestrator reading through the Supabase MCP, marker query first |
| Docker / local Supabase | none (no SQL test, no migration) | not needed | — | — |

**Missing dependencies with no fallback:** none.
**Missing dependencies with fallback:** worktree `.venv` and `node_modules` (above).

## Validation Architecture

`workflow.nyquist_validation` is `true` in `.planning/config.json` (read). Test infrastructure exists on both sides; no Wave 0 framework install.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest + pytest-asyncio (`asyncio_mode = auto`), mypy strict; vitest 5.0.5 + Testing Library |
| Config file | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`; `vitest.config.ts` |
| Quick run (Python) | `cd /Users/helios-mammut/claude-projects/quantalyze-292/analytics-service && <venv>/bin/python -m pytest tests/test_positions.py tests/test_allocator_positions.py tests/test_allocator_positions_non_ccxt.py tests/test_price_rule.py -q` |
| Quick run (TS) | `cd /Users/helios-mammut/claude-projects/quantalyze-292 && npx vitest run src/lib/holdings-supersession.test.ts src/lib/portfolio-exposure.test.ts src/lib/latest-holdings-per-key.test.ts src/lib/queries.holdings-per-key.test.ts` |
| Full suites | `<venv>/bin/python -m mypy --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` then `<venv>/bin/python -m pytest -q`; `npx vitest run` and `npx tsc --noEmit` and `npm run lint` |

### Phase Requirements → Test Map (and the PROOF-01 neuter for each gate)
| Req | Behaviour | Type | Command | Named first-RED arm | Neuter (byte backup, edit, RED, `cp` back, `cmp`, GREEN) |
|---|---|---|---|---|---|
| FX-04 | inverse swap value is USD not coin | pytest | `pytest tests/test_positions.py -k inverse -q` | `test_inverse_swap_notional_is_usd_not_coin` (RED on HEAD: `size_usd == 0.002`) | in `positions.py` make the OKX branch return `float(pos.get("notional") or 0)` again |
| FX-04 | quantity is coin, unit BTC, symbol is the venue id, short sign | pytest | same | `test_inverse_quantity_unit_symbol_and_sign` | return `size_base = contracts × contract_size`; or use the ccxt symbol |
| FX-04 | linear OKX, Binance, Bybit, Deribit rows byte-identical (no `quantity_unit` key off OKX) | pytest | existing `test_positions.py`, `test_allocator_positions.py` | `test_non_okx_rows_carry_no_quantity_unit` | write the key for every venue |
| FX-04 | unknown market for a SWAP position refuses by name; unusable mark refuses; blank `notionalUsd` falls back to `contracts × ctVal` | pytest | `-k okx_refus` | `test_okx_swap_without_market_refuses_by_name` | make the refusal return today's row |
| FX-04 | `persist_position_snapshots` drops `quantity_unit` | pytest | `-k persist` | `test_persist_snapshots_drops_quantity_unit` | remove the allow-list |
| FX-04 | OKX spot rows carry the asset code as unit; Bybit spot rows do not | pytest | `tests/test_allocator_positions.py -k okx_spot_unit` | `test_okx_spot_rows_carry_unit_bybit_does_not` | write the unit for every venue |
| FX-04 | a non-conforming asset or settle code writes no unit and never fails the batch | pytest | `tests/test_allocator_positions.py -k non_conforming` | `test_okx_spot_row_with_a_non_conforming_asset_code_writes_no_unit` | write `quantity_unit = asset` unguarded |
| FX-04 | path census | pytest | `tests/test_price_rule.py` (add the OKX inverse path beside `test_price_rule_derivative_keeps_venue_mark`, update its docstring census) | `test_price_rule_okx_inverse_converts_at_the_row_mark` | convert at 1.0 |
| FX-04 | typing | mypy | `make typecheck` equivalent | — | — |
| FX-05 | USDT/USDC valued 1:1 with unit | pytest | `pytest tests/test_allocator_positions_non_ccxt.py -k "one_to_one or par" -q` | `test_mt5_poll_values_usdt_and_usdc_one_to_one[USDT]` | restore `ccy != "USD" and not unit.native` (RED: skip note) |
| FX-05 | EURR/DAI stay skipped | pytest | same file | `…stay_skipped[EURR]` | replace the two-member set with `USD_FAMILY` membership (RED on EURR and DAI) |
| FX-05 | the set is exactly `{"USDT","USDC"}` | pytest | same | `test_par_valued_codes_are_exactly_the_requirement` | add `"DAI"` |
| FX-05 | USD row unchanged, MT5 path touches no ccxt surface | pytest | existing arms | `test_mt5_poll_still_values_a_usd_account` | write the unit for USD |
| EXPO-04 | helper: departed dropped; absent key stays; **order** | vitest | `npx vitest run src/lib/holdings-supersession.test.ts` | `a departed key that would win the account-day tie does not take the live key's rows` | swap to `oneKeyPerAccountDay` then filter |
| EXPO-04 | liveness matrix (inactive, revoked, disconnected, sign_in_failed stays live) | vitest | same | `liveness matrix` | make `isLiveKey` always true |
| EXPO-04 | `derivePhase07Fields`: `holdingsSummary` live only, `departedHoldings` carries the rest, **`holdingsFingerprintRows` still holds every key** | vitest | `npx vitest run src/lib/queries.holdings-per-key.test.ts src/lib/queries.my-allocation.test.ts` | `FIND-06: a revoked key's rows are not in holdingsSummary` (RED on HEAD) | move the filter above `holdingsFingerprintRows` (the fingerprint arm goes RED) |
| EXPO-04 | scenario contract | vitest | the three `fingerprint-*-parity` tests, `route.holdings-identity.test.ts`, `route.per-key-aum.test.ts`, `route.test.ts` | unchanged files, must stay GREEN and `git diff --stat` empty | — |
| EXPO-04 | series: departed rows leave every day, order, select pin | vitest | `npx vitest run src/lib/portfolio-exposure.test.ts` | `a revoked key's old rows are not in the net series` (RED on HEAD) | drop the helper call in `fetchHoldings` |
| EXPO-04 | agreement | vitest | `npx vitest run "src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx"` | `the departed key's row leaves the card and both table totals` (RED on HEAD) | revert the filter in `derivePhase07Fields` |
| EXPO-04 | toggle: departed rows render under the toggle, in no total (card, per-key table, Holdings, Open Positions footer); chip; counters in lockstep | vitest | `npx vitest run "src/app/(dashboard)/allocations/HoldingsTabPanel.per-key-rows.test.tsx" "…/components/HoldingsTable.test.tsx" "…/components/OpenPositionsTable.all-columns.test.tsx"` | `departed rows count in no footer total` | include `departedRows` in the footer loop |
| EXPO-04 | `historyGate` unchanged for an all-departed book (if the recommendation is taken) | vitest | `…/lib/history-gate.test.ts` | `an allocator whose only keys are departed keeps its ready history` | drop `departedHoldings` from `bookEmpty` |
| EXPO-01 | per-key rows, each column sums to the card (integer fixtures), `—` as no amount | vitest | `npx vitest run "src/app/(dashboard)/allocations/lib/key-exposure.test.ts"` | `each column's sum equals the combined card` | drop one key's slices from a column |
| EXPO-01 | `$0` vs `—` signal from clean-empty evidence only; unpriced marker and later non-empty poll do not count; scenario mode returns `[]` | vitest | `npx vitest run src/lib/latest-holdings-per-key.test.ts` | `only a clean poll that read zero rows is an empty read` | use `cleanPollDay` instead of `cleanEmptyPollDay` |
| EXPO-01 | MT5 key's per-key Gross equals its Holdings row Value (155.2 classification pin) | vitest | key-exposure or panel test | `an MT5 key's Gross cell is its Holdings row` | — |
| G11 | `Strategies` heading leaves, `Recorded allocations` arrives, section order | vitest | `…/components/HoldingsTable.strategy-rows.test.tsx` | RED on the rename first (Rule 9), then re-pin | — |
| Units | cell prints `nativeAmount`, hover only on MT5 native rows | vitest | `HoldingsTable.test.tsx`, `OpenPositionsTable.all-columns.test.tsx` | `an OKX row has no stored-close hover` | restore the any-unit hover |
| Layout | 320px reflow, axe | playwright | `e2e/reflow-sweep-authed.spec.ts`, `e2e/axe-app-wide.spec.ts` (need the seeded stack; list as a human/CI check) | — | — |

### Sampling Rate
- **Per task commit:** the touched file's quick command above.
- **Per wave merge:** both quick runs plus `npx tsc --noEmit` and the mypy command.
- **Phase gate:** full pytest, full vitest, `npm run lint` (includes `scripts/check-planning-hygiene.ts`), then `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `analytics-service/tests/test_okx_inverse_positions.py` (or additions to `tests/test_positions.py`): FX-04 arms and the `ccxt.okx().parse_market/parse_position` helper (precedent: `real_okx_parse_balance` in `tests/test_allocator_positions.py`)
- [ ] `src/lib/holdings-supersession.test.ts`, `…/lib/key-exposure.test.ts`, `…/components/KeyExposureTable.test.tsx`
- [ ] a worktree `node_modules` and `.venv` or the main-checkout invocations above
- Framework install: none.

## Security Domain

`security_enforcement` is not set in `.planning/config.json` (the key is absent), so it is treated as enabled.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | no auth change |
| V3 Session Management | no | — |
| V4 Access Control | yes | owner-scoped reads on the user client with an explicit `.eq("allocator_id"/"user_id", userId)`; the new series select and the reader's new field add no admin read |
| V5 Input Validation | yes | `quantity_unit` validated against `^[A-Z]{2,10}$` before the write (the DB CHECK); the symbol alphabet `[A-Za-z0-9_-]+`; venue text never echoed into a user-visible string |
| V6 Cryptography | no | — |
| V7 Logging | yes | no USD magnitude and no ids in a log or raise string (T-115-05); static refusal reasons like `BybitPositionReadRefused` |
| V8 Data Protection | yes | no secrets, PROD ids, account numbers or home paths in tracked text (public repo with `.planning/` tracked); the researcher's PROD counts carry no ids |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Venue text reaching a user surface (an instrument id or error) | Tampering / Info disclosure | allow-list the unit and symbol alphabet; refusal strings are fixed sentences |
| A coin amount presented as dollars (integrity of a money figure) | Tampering | USD from the venue's USD field; unit written beside the quantity; test that `value_usd ≈ quantity × mark` |
| Client trusting a forged poll event for the `$0` signal | Spoofing | the evidence is the service-written `audit_log` event (since migration `20261014120100` `log_audit_event` refuses `allocator.holdings.sync_completed` to non-service callers, per the reader's own note); the signal is display-only and deletes nothing |
| Cross-tenant read through the series | Information disclosure | user client + RLS + explicit owner filter, unchanged; the new columns are the owner's own key liveness |

## Project Constraints (from CLAUDE.md and AGENTS.md)
- AGENTS.md: "This is NOT the Next.js you know": read the relevant guide in `node_modules/next/dist/docs/` before any Next-specific code; this phase adds no Next API (plain components and server TS), note it in each plan.
- DESIGN.md before any visual decision; the UI-SPEC already carries the tokens. Tables are square data panels; no new colour or font.
- mypy strict on `analytics-service`; pytest only from `analytics-service/`; `grep -a`; a new test file or arm moves several censuses: grep them all (e.g. the `test_price_rule` path census).
- Cite code by symbol, never by line number, in plans and prose that will outlive the commit.
- PROOF-01: byte backup, neuter, RED with the named arm first, `cp` back, `cmp`, GREEN, recorded verbatim in the plan SUMMARY; never `git checkout`, `restore` or `stash` on uncommitted work.
- No migration is expected; if one appears it ships alone and first with `migration-reviewer` and `rls-policy-auditor` clean.
- CHANGELOG entry in the same commit as the VERSION bump, repo vocabulary (`### Fixed`, `### Added`, `### Changed`, `### Tests`, `### Notes`); VERSION and `package.json` byte-equal 4-digit strings; never run `npm version`; never write the CI skip tokens in a commit or PR text.
- Every ship deletes the `TODOS.md` entries it closes and names them in the CHANGELOG entry; LOW and Info review survivors are not booked in `TODOS.md`.
- Verification frontmatter: `status`, `verified_at_sha`, `drift_subjects` (never `covered_digest` or `covered_files`); `TODOS.md`, `CHANGELOG.md`, `VERSION` and `package.json` never in `drift_subjects`.
- gsd-tools state handlers: `git diff` after every run; hand-edit `STATE.md`/`ROADMAP.md` when in doubt.
- Test data: on shared TEST assert about your own rows; PROD reads through the Supabase MCP with the marker query first.
- Never import `USD_FAMILY` wholesale for FX-05; never EURR at $1.

## Sources

### Primary (HIGH confidence)
- OKX v5 API docs, "Get positions" and "Get instruments": `https://www.okx.com/docs-v5/en/` (fetched in full 2026-12-20, section text extracted and quoted above)
- MQL5 docs `AccountInfo` constants: `https://www.mql5.com/en/docs/constants/environment_state/accountinformation`; `mt5accountinfo_py`
- ccxt 4.5.85 (`analytics-service/.venv`) and 4.5.89 (PyPI wheel, extracted to the scratchpad) `okx.py` `parse_position`, `parse_market`; probe scripts `probe.py`..`probe4.py` run in the scratchpad
- Repo files read this session: `analytics-service/services/positions.py`, `allocator_positions.py` (spot, derivative, MT5 paths), `account_unit.py`, `external_flows.py`, `analytics_runner.py` (`_is_linear_usd_symbol`, inverse-leg guard), `job_worker.py` (poll and derive MT5 branches), `src/lib/queries.ts` (`derivePhase07Fields`, payload types, liveBaseline helpers), `latest-holdings-per-key.ts`, `holdings-account-day.ts`, `departed-history.ts`, `portfolio-exposure.ts`, `HoldingsTabPanel.tsx`, `HoldingsTable.tsx`, `OpenPositionsTable.tsx`, `exposure-snapshot.ts`, `ExposureByClass.tsx`, `history-gate.ts`, `route.ts` (`HOLDING_REF_RE`), `supabase/migrations/20261125151936_commit_scenario_batch_venue_server_identity.sql`, `supabase/schema/baseline.sql` (`quantity_unit` CHECK), `src/lib/constants.ts`, the existing test files named above
- `.planning` files: `292-CONTEXT.md`, `292-UI-SPEC.md`, `REQUIREMENTS.md`, `STATE.md` (top), `PITFALLS.md` P-3, P-12, P-23, `v1.25-CODEBASE-RESEARCH.md` §4-§5, ROADMAP Phase 292, `config.json`

### Secondary (MEDIUM confidence)
- 289's `289-CONTEXT.md`, `289-RESEARCH.md`, `289-PATTERNS.md`, `289-UI-SPEC.md` on branch `phase-289-bookaum` (docs only; no plan yet)

### Tertiary (LOW confidence)
- none

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new package; versions read from the repo and the registry listing.
- Architecture: HIGH for the TS pipeline and the Python seam (read end to end, probed); MEDIUM for the OKX inverse `notionalUsd` value on a real inverse position (A1).
- Pitfalls: HIGH, most reproduced by probe or read in the source.

**Research date:** 2026-12-20
**Valid until:** 2026-12-27 (fast-moving: 289's backend PR, the 288/289 hunks in `HoldingsTabPanel.tsx`, and the ccxt pin)
