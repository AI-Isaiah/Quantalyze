---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
verified: 2026-12-21T00:00:00Z
status: gaps_found
score: 3/5 must-haves verified
verified_at_sha: 13478bd6557b27d8b5373fb38308b7d4438736fc
drift_subjects:
  - analytics-service/services/positions.py
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/price_rule.py
  - src/lib/holdings-supersession.ts
  - src/lib/queries.ts
  - src/lib/portfolio-exposure.ts
  - src/lib/latest-holdings-per-key.ts
  - "src/app/(dashboard)/allocations/HoldingsTabPanel.tsx"
  - "src/app/(dashboard)/allocations/ExposureSection.tsx"
  - "src/app/(dashboard)/allocations/lib/key-exposure.ts"
  - "src/app/(dashboard)/allocations/lib/key-toggle.ts"
  - "src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.tsx"
  - "src/app/(dashboard)/allocations/components/HoldingsTable.tsx"
  - "src/app/(dashboard)/allocations/components/OpenPositionsTable.tsx"
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "SC-1: The Holdings tab shows each live key's exposure, per key, under the combined exposure, and reads as the UI-SPEC lays out for a one-strategy and a several-strategy book (EXPO-01)"
    status: partial
    reason: "The exposure half is built and verified (Exposure by key table with Key, Gross, Net, Long, Short, Cash and a Total row that prints the card's own figures; section order; Recorded allocations rename and move). The half of the UI-SPEC that depends on Phase 289's per-key terminal is not built: the Capital column and its Total (S1 AUM), the Capital rounding caption, the S2 sort, the one-strategy heading `Exposure · {label}`, the tab badge, and the `—` row for a key with no reading. Plans 292-09 and 292-10 are not executed. 292-09's Task 1 gate printed BLOCKED: 289-BACKEND-NOT-ON-MAIN, and I re-ran that same gate against origin/main at c4b74f1c8 and it prints the same (no subject naming Phase 289, feat(289) or BOOKAUM in the last 400 commits)."
    artifacts:
      - path: "src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.tsx"
        issue: "No Capital column, no Capital Total, no rounding caption (deliberately absent until 292-09)"
      - path: "src/app/(dashboard)/allocations/lib/key-exposure.ts"
        issue: "Rows sort by key label (OI-2 interim), no capital field; a key with no reading has no row"
      - path: "src/app/(dashboard)/allocations/widgets/positions/ExposureByClass.tsx"
        issue: "Heading stays `Exposure by asset class`; the one-strategy heading `Exposure · {label}` is 292-10"
    missing:
      - "Execute 292-09 once Phase 289's per-key terminal is on origin/main (Capital column, Capital Total = S1 AUM, rounding caption, S2 sort), held under P-12"
      - "Execute 292-10 after its founder copy checkpoint (unruled dash reasons, unread strategy rows, one-strategy heading, badge)"
deferred: []
human_verification:
  - test: "CI e2e-seeded reports the six Exposure-by-key reflow cases (one-strategy and several-strategy book, V390 / V640 / V960) green on the PR head"
    expected: "No horizontal page overflow on /allocations?tab=holdings; the table scrolls inside its own ResponsiveTable region"
    why_human: "292-08's cases were written, listed (`--list`: 121 tests) and self-skip-checked but NOT RUN (no local Docker stack, orchestrator instruction). Only the seeded CI job can run them. PROOF-01 neuter N8-A (grid-cols-1 to grid) is UNRUN."
  - test: "CI e2e-seeded reports the nine Holdings-tab axe cases green (one-strategy, several-strategy toggle on, several-strategy toggle off with the departed row shown and hidden)"
    expected: "Zero axe violations under the strict all-impact gate; the departed row is `tr[data-departed=true]` with `Key revoked`"
    why_human: "Same reason. PROOF-01 neuter N8-B (empty Total row header, to be RED naming empty-table-header) is UNRUN, so it is also untested that the case reaches the new table."
  - test: "Founder answers COPY-Q1, COPY-Q2 and COPY-Q3 before PR-C is opened"
    expected: "COPY-Q1: sr-only text for the per-key Cash `—` (interim: renders exactly as the card's, no sr-only span). COPY-Q2: the Key cell for a key absent from apiKeys (interim: venueLabel plus the shipped `Sync status unknown` caption). COPY-Q3: the Open Positions hidden-count line (interim: the Holdings table's shipped string verbatim)."
    why_human: "Copy that 288 does not define and no shipped string covers; the plans record it as reported, never invented (292-05, 292-06 SUMMARYs)."
  - test: "Founder confirms the two interpretations recorded in CONTEXT: (1) the toggle keeps its shipped default (on), so departed keys' rows are listed with their chip by default and enter no total; (2) the over-time charts drop a departed key's rows on EVERY day, not only after it departed"
    expected: "Either confirmed, or the default flips / the series rule changes (each is one predicate or one helper)"
    why_human: "SC-4 says departed rows `count in neither current holdings nor exposure`. The code honours that for every total, but a departed row is still visible in the Holdings table while the toggle is on. CONTEXT rules this reading; the founder never ruled on it."
  - test: "Open /allocations?tab=holdings with a book that has a revoked key and two live keys, toggle on and off"
    expected: "Card, per-key table, Holdings total and Open Positions footer all agree on live rows; the departed row has its chip and is in no total; the per-key Total row equals the card"
    why_human: "Visual layout and the user flow (UI-SPEC S6) are not machine-checkable; the jsdom tests pin the figures but not the rendered page."
  - test: "PR sequencing and the 155.2 / P-12 hold: PR-A may merge now; PR-B and PR-C are held; the coordinator rules whether PR-C is held under the wide reading or the narrow one"
    expected: "PR-A (292-01, 02, 12) merges first. PR-B (292-03, FX-05) and PR-C (292-04, 05, 06, 07, 08, 11) stay green but unmerged until 155.2 passes. The Capital PR (292-09, 10) is also held."
    why_human: "A merge decision on a freeze, not a code fact. See the PR split section."
---

# Phase 292: KEYHOLDINGS Verification Report

**Phase Goal:** Holdings shows only the live keys' current positions, every value in USD, with exposure per key under the combined exposure (P-11). OKX coin-margined (inverse) positions and BTC-native keys' rows are valued in USD and carry their quantity unit. MT5 accounts denominated in USDT or USDC are included in the holdings poll. A departed key's rows leave current holdings and exposure, and the over-time charts follow the same rule through one shared supersession helper. Capital and exposure stay in separate columns, and no exposure figure feeds AUM (289).
**Verified:** 2026-12-21, at HEAD `13478bd6557b27d8b5373fb38308b7d4438736fc` (branch `phase-292-keyholdings`)
**Status:** gaps_found
**Re-verification:** No, initial verification

## Verdict in one paragraph

Four of the five roadmap criteria are met by code I read and tests I ran. The per-key exposure table and the departed-key rule are built, wired and green, and the OKX inverse fix and the MT5 USDT/USDC poll are built and RED on the pre-fix code. What is not met is the part of SC-1 that depends on Phase 289: the Capital column, its Total, the one-strategy heading and the badge live in plans 292-09 and 292-10, which were never executed because 289's per-key terminal is not on origin/main. That is an external block, not a defect in anything built, and per CONTEXT the exposure columns do not wait for it. Status is therefore `gaps_found` (SC-1 partial), with six human-verification items listed above, the largest being the unrun e2e reflow and axe cases.

## Goal Achievement

### Observable Truths (roadmap Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | Holdings shows each live key's exposure per key under the combined exposure, laid out per the UI-SPEC for a one-strategy and a several-strategy book (EXPO-01) | PARTIAL, FAILED on the Capital half | Built: `KeyExposureTable` (Key, Gross, Net, Long, Short, Cash, Total) mounted by `ExposureSection` under `ExposureByClass`, in the S6 order; Total prints `keyExposureTotals(snapshot)`, the card's own figures. Not built: Capital column and Total, rounding caption, S2 sort, `Exposure · {label}` heading, badge, `—` row for an unread key (292-09, 292-10, blocked on 289). See gap above. |
| SC-2 | An OKX coin-margined position and a BTC-native key's rows carry USD values and their quantity unit; an inverse-swap fixture fails first on today's code (FX-04) | VERIFIED | The P-3 fixture (markPx 100,000, 2 contracts, ctVal 100) through ccxt's real `parse_market` / `parse_position` and the real normalizer: on the base commit `9194cbb1` I measured `size_usd 0.002, size_base 200.0, no quantity_unit` (coin in a USD column); at HEAD the 16 arms in `test_okx_inverse_positions.py` pass with `size_usd 200`, `size_base 0.002`, unit `BTC`, P&L 22.2222. OKX spot rows carry their asset code as unit. The Open Positions Quantity cell prints the stored unit (`0.002 BTC`) through `parseReturnsUnit` + `nativeAmount`; the stored-close hover is limited to MT5 rows whose mark is not 1. The MT5 BTC-native rows already carried USD value and `BTC` unit (shipped before this phase). WR-01 (the FUTURES half had no arm) is closed by `test_inverse_futures_notional_is_usd_not_coin` with a recorded neuter. |
| SC-3 | An MT5 account denominated in USDT or USDC appears in the holdings poll with its USD value (FX-05) | VERIFIED | `MT5_PAR_VALUED_CODES = frozenset({"USDT","USDC"})`; skip condition `ccy != "USD" and ccy not in MT5_PAR_VALUED_CODES and not unit.native`; one 1:1 row with `quantity_unit` = the deposit currency; EURR and DAI keep `MT5_NON_USD_NOTE`; an exact-set pin test; `USD_FAMILY` is not imported. Base code skipped both (read in the diff). Tests green. Held PR (P-12). |
| SC-4 | A departed key's holdings count in neither current holdings nor exposure, the over-time charts apply the same rule, and a test with a revoked key's old rows fails first on today's code (EXPO-04) | VERIFIED, with one interpretation flagged for the founder | `supersedeHoldings` (partition by `isLiveKey` BEFORE `oneKeyPerAccountDay`) is the one helper, used by `queries.ts` (`holdingsSummary`, with `holdingsFingerprintRows` built first from every key so the Scenario token set is unchanged) and `portfolio-exposure.ts` (`fetchHoldings`, per `asof` day). Departed rows travel in `departedHoldings`, which no total reads (card, per-key table, `bookEquityUsd`, Holdings total, Open Positions footer). I ran the new tests against a copy with base `portfolio-exposure.ts`: `a revoked key's old rows are not in the net series`, `...allocation series` and `...honest empty shape` all RED. Against base `queries.ts`: FIND-06 `a revoked key's rows are not in holdingsSummary`, the exposure-agreement departed-key arms and the per-key table sum arm all RED (18 failed on base, green at HEAD). The parity tests (`fingerprint-*-parity`, `route.holdings-identity`) are untouched by the diff. Flag: with the toggle at its shipped default (on) the departed rows are still LISTED, with their chip, in the tables; they are in no total. CONTEXT rules this; the founder has not. |
| SC-5 | PROOF-01 (V-2): every gate this phase's requirements rely on goes RED, restored with `cp` and `cmp`, GREEN, recorded verbatim in the SUMMARY | UNCERTAIN (human) | Verbatim neuter / RED / `CMP_OK` / GREEN records exist in 292-01 (N1-A to N, 14), 02 (N2-A to F), 03 (N3-A to D), 04 (N4-A to H), 05 (N5-A to K), 06 (N6-A to G), 07 (N7-A to F), 11, 12 (N12-A, B) and the review fix (WR-01 neuter). Plan 292-08's two e2e neuters, N8-A and N8-B, are recorded `UNRUN`, so the reflow and axe gates have never been seen RED. 292-09 and 292-10 add no gates yet. |

**Score:** 3/5 truths verified (SC-2, SC-3, SC-4). SC-1 partial, SC-5 awaiting CI.

### Which success criteria depend on 292-09 and 292-10

- **SC-1 depends on them** for the Capital half. Nothing else does.
- SC-2, SC-3, SC-4 do not. SC-5 depends on them only in that any gate they add (none yet) would need a record.
- CONTEXT is explicit that "the exposure columns do not wait", and the code agrees: the Capital column is absent, not printed as `—` and not filled from holdings, which keeps the rule that no exposure figure feeds AUM (`key-exposure` is imported only by the panel, `ExposureSection` and its own table; `book-figures.ts` was not touched).

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `src/lib/holdings-supersession.ts` | the shared helper, partition before account-day | VERIFIED | read in full; order pinned by N4-A |
| `src/lib/queries.ts` (`derivePhase07Fields`) | fingerprint rows from every key, then live-only `holdingsSummary`, `departedHoldings`, `emptyReadKeyIds`; false comment corrected | VERIFIED | diff read; the comment now says the read keeps every owned key |
| `src/lib/portfolio-exposure.ts` | both series via the helper per day | VERIFIED | `SERIES_KEY_COLUMNS` adds the three liveness columns; `supersedeHoldings` in the per-day loop |
| `src/lib/latest-holdings-per-key.ts` | clean-empty-read signal, dashboard only | VERIFIED | N5-A to C; scenario mode returns none |
| `.../lib/key-exposure.ts`, `KeyExposureTable.tsx`, `ExposureSection.tsx`, `lib/key-toggle.ts` | per-key rows, table, section, one toggle predicate | VERIFIED | read in full; wired from `HoldingsTabPanel` |
| `analytics-service/services/positions.py` | OKX inverse branch keyed on `info.instType` and `market.inverse`, never a symbol pattern | VERIFIED | read in full; refuses by static reason when no market or mark |
| `analytics-service/services/allocator_positions.py` | USDT/USDC admission, OKX spot and derivative `quantity_unit` | VERIFIED | `_fetch_mt5_account_rows` hunk is only the admission arm and the unit write |
| `analytics-service/services/job_worker.py` | OKX unknown-instrument refusal is permanent, the other two reasons retried | VERIFIED | mirrors the Bybit arm |
| Capital column and one-strategy heading | from 289's terminal | MISSING | 292-09 and 292-10 |

### Key Link Verification

| From | To | Via | Status |
|---|---|---|---|
| `queries.ts` | `holdings-supersession.ts` | `supersedeHoldings(perKeyRows, apiKeys, strictAccountOf(...))` | WIRED |
| `portfolio-exposure.ts` | `holdings-supersession.ts` | per-`asof` call in `fetchHoldings` | WIRED |
| `getMyAllocationDashboard` | `derivePhase07Fields` | passes `phase07HoldingsRes.emptyReadKeyIds` | WIRED |
| `HoldingsTabPanel` | `keyExposureRows` / `ExposureSection` / `rowIsHiddenByToggle` | memo over `holdingsSummary`, `apiKeys`, `emptyReadKeyIds` | WIRED |
| `HoldingsTable`, `OpenPositionsTable`, panel flag map | `key-toggle.ts` | one predicate at every filter and every counter | WIRED (D-16, N6-E) |
| `fetch_positions` (OKX) | `_okx_inverse_position` | `exchange.markets` read after the awaited fetch (ccxt loads markets inside it) | WIRED (N1-C) |
| `_fetch_derivative_rows` / `_fetch_spot_rows` | `allocator_holdings.quantity_unit` | key copied only when present | WIRED |
| `persist_position_snapshots` | `position_snapshots` | `POSITION_SNAPSHOT_COLUMNS` allow-list (unit never reaches the strategy table) | WIRED (N1-E) |
| Capital column | 289 per-key terminal | n/a | NOT_WIRED (blocked, 292-09) |

### Data-Flow Trace (Level 4)

| Artifact | Variable | Source | Real data | Status |
|---|---|---|---|---|
| `KeyExposureTable` rows | `keyRows` | `holdingsSummary` (live `allocator_holdings` rows) + `emptyReadKeyIds` (audit evidence the reader already holds) | yes | FLOWING |
| `KeyExposureTable` Total | `keyExposureTotals(snapshot)` | the card's own snapshot | yes | FLOWING |
| Open Positions Quantity cell | `quantity_unit` | `allocator_holdings.quantity_unit` through the panel mapper | yes, NULL until the next poll for stored OKX rows (prints no unit, never a guess) | FLOWING |
| Series | `fetchHoldings` | `allocator_holdings` pages + `api_keys` liveness columns | yes | FLOWING |

### Behavioral Spot-Checks and Test Runs

| Behavior | Command | Result | Status |
|---|---|---|---|
| Python phase files | `.venv/bin/python -m pytest tests/test_okx_inverse_positions.py tests/test_price_rule.py tests/test_allocator_positions_non_ccxt.py tests/test_allocator_positions.py tests/test_job_worker.py -q -p no:cacheprovider` (from `analytics-service/`) | `412 passed, 1 skipped, 8 warnings in 321.13s` | PASS |
| mypy strict, CI path set | `.venv/bin/python -m mypy --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 153 source files` | PASS |
| Vitest, 6 `src/lib` files plus all of `src/app/(dashboard)/allocations` (202 files) | `npx vitest run ...` | first run under load: `9 failed \| 193 passed`, every failure a 6 to 10 s timeout. Re-run of the 8 failing allocations files with `--testTimeout=90000`: 132 passed, 3 failed, all in `RiskTabPanel.book-series`. `signed-in-dollar-census.test.ts` re-run alone: 37 passed | PASS for this phase |
| `RiskTabPanel.book-series` | same file on a copy of `origin/main` src | `VaR renders a value...` fails identically on main. The other two arms failed in the loaded full run and in one main run, then passed (2 of 3 passed on the phase tree twice, 2 of 3 on main). Load-flaky, untouched by this phase's diff | NOT THIS PHASE |
| Base-code RED, FX-04 | the fixture through the real normalizer on `git archive 9194cbb1` | `BASE size_usd 0.002 size_base 200.0 upnl 0.000222222222 has unit False` | RED on base, as required |
| Base-code RED, EXPO-04 series | HEAD `portfolio-exposure.test.ts` against base `portfolio-exposure.ts` (scratch copy) | 4 failed: the three 292-11 arms and the key-identity-columns pin | RED on base |
| Base-code RED, EXPO-04 holdings | HEAD `queries.my-allocation`, `queries.holdings-per-key`, `exposure-agreement` tests against base `queries.ts` (scratch copy) | 18 failed, including FIND-06 and the sum-to-card arm | RED on base |
| 289 gate | `git log origin/main --format=%s -n 400 \| grep -a -E '(Phase 289\|feat\(289\)\|BOOKAUM)'` | no match, prints `BLOCKED: 289-BACKEND-NOT-ON-MAIN` | BLOCKED, as recorded |

The scratch copies (`git archive`, source only, no worktree) were built under the scratchpad directory. No source file in the repository was edited.

### Probe Execution

Step 7c: SKIPPED. The phase declares no `probe-*.sh`.

### Requirements Coverage

| Requirement | Source plans | Status | Evidence |
|---|---|---|---|
| FX-04 | 292-01, 292-02 | SATISFIED | SC-2 |
| FX-05 | 292-03 | SATISFIED in code, held (P-12); latent on PROD (0 USDT or USDC MT5 accounts, per the 2026-12-20 reading in CONTEXT) | SC-3 |
| EXPO-04 | 292-04, 06, 11 | SATISFIED | SC-4 |
| EXPO-01 | 292-05, 07, 08, 09, 10 | PARTIALLY SATISFIED | exposure columns, Total row, order and rename verified; Capital column and one-strategy heading not built; reflow and axe unrun |

No orphaned requirement: the four IDs map to this phase and each appears in a plan.

### PR split and the 155.2 / P-12 hold (recorded from CONTEXT and the plans)

| PR | Plans | Held? | Why |
|---|---|---|---|
| PR-A | 292-01 (OKX inverse in USD, unit), 292-02 (unit in Open Positions, hover only on MT5 stored-close), 292-12 (OKX refusal classification) | NOT held | Changes no MT5 code or row. No strategy-side OKX inverse leg exists on PROD, and `_is_linear_usd_symbol` already refuses one, so no derived strategy figure moves. I confirmed `_fetch_mt5_account_rows` carries no hunk from these plans. |
| PR-B | 292-03 (FX-05) | HELD until 155.2 passes | Adds MT5 rows to holdings (ROADMAP note). The accepted limit (a stablecoin depeg is invisible, T-292-09) must be named in the CHANGELOG at ship. |
| PR-C | 292-04, 05, 06, 07, 08, 11 | HELD under CONTEXT's test ("a total that includes one") | One PROD book holds both departed rows and live MT5 rows, so its holdings total and Scenario default weights move. No MT5 row's own value moves; the coordinator may rule the narrower reading. |
| Capital PR | 292-09, 292-10 | Not started; HELD when built | Shows per-key MT5 capital that is not on screen today. |

Known limits recorded by the plans and confirmed in the diff, not fixed:
- The Scenario commit's persisted `size_at_decision_usd` still sums departed keys' rows (SQL `contributing` CTE contract; needs a migration; out of this phase's requirements).
- Reader supersession when a departed key's reading is strictly newer than a live sibling on one account is routed to Phase 295 (KEY-04); latent on PROD.
- `cost_basis_usd` for an OKX inverse row stays `entry x |quantity|` (nothing displays it).
- The `allocator_holdings.quantity_unit` column COMMENT still says MT5-only; changing it needs a migration (V-3).
- A departed key's partial-read note leaves the page with its rows; the Scenario composer's disclosure parts lose departed keys' holdings.

### Anti-Patterns Found

Debt-marker scan (`TBD`, `FIXME`, `XXX`) over the phase's non-test source files: none introduced by this phase. No stub or hardcoded-empty value reaches a render path; the absent Capital column is a documented, tested absence, not a placeholder.

| File | Pattern | Severity | Impact |
|---|---|---|---|
| `KeyExposureTable.tsx` | per-key Cash `—` has no sr-only reason (COPY-Q1), unknown-key caption composed from two shipped strings (COPY-Q2) | Warning | Interim copy awaiting a founder answer; recorded, not invented |

### Code review

`292-REVIEW.md`: 45 files, 1 MEDIUM (WR-01, FUTURES half of the OKX inverse branch untested). Fixed in `99df21e5a` (test-only), re-reviewed round 2: 0 findings at MEDIUM or above. I re-checked that the new arm is hand-typed and that its neuter path (dropping `"FUTURES"`) falls to ccxt's coin `notional` 0.002.

### Gaps Summary

One gap, and it is the whole of the shortfall: **SC-1's Capital half** (and the one-strategy heading, the badge, the rounding caption and the S2 sort with it). It is blocked by an external dependency, Phase 289's backend PR, which is not on origin/main. Plans 292-09 and 292-10 are written and ready; 292-09's own gate refuses to start until the field exists, and that is the right behavior since the field name is 289's to choose. Closing the gap needs 289 to land, then 292-09, then the founder copy checkpoint of 292-10. Everything else the roadmap asks for is built and green, and the unrun e2e cases plus the copy questions are routed to human verification rather than counted as passed.

The phase is not `passed` and should not be closed with `phase complete` until 292-09 and 292-10 run, or the founder rules that the Capital column moves out of this phase. If the founder does rule it out, SC-1 is re-judged against the exposure half alone and the status would become `human_needed` on the six items above.

---

_Verified: 2026-12-21_
_Verifier: Claude (gsd-verifier)_
