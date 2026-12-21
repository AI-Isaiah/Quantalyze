---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
verified: 2026-12-21T12:55:00Z
status: gaps_found
score: 4/5 must-haves verified
verified_at_sha: d81e6b874dd88baf388741e9ce4eb07f1021ca2a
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
  - "src/app/(dashboard)/allocations/widgets/positions/ExposureByClass.tsx"
  - "src/app/(dashboard)/allocations/components/HoldingsTable.tsx"
  - "src/app/(dashboard)/allocations/components/OpenPositionsTable.tsx"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 3/5
  previous_verified_at_sha: 13478bd6557b27d8b5373fb38308b7d4438736fc
  gaps_closed:
    - "SC-5 (PROOF-01): the two e2e neuters N8-A and N8-B were UNRUN; now recorded RED / cmp / GREEN on a local-stack lane (292-08-SUMMARY addendum). N8-A as written did not bite; N8-A-prime did"
  gaps_remaining:
    - "SC-1 Capital half (292-09, 292-10), externally blocked on 289's UI-side reader"
  regressions: []
gaps:
  - truth: "SC-1: The Holdings tab shows each live key's exposure, per key, under the combined exposure, and reads as the UI-SPEC lays out for a one-strategy and a several-strategy book (EXPO-01)"
    status: partial
    reason: "Exposure half built and verified (Exposure by key table, Total row printing the card's own figures, section order, Recorded allocations rename and move). Capital half unbuilt: Capital column and Total (S1 AUM), rounding caption, S2 sort, one-strategy heading `Exposure · {label}`, tab badge, and the `—` row for an unread key (plans 292-09 and 292-10, not executed). 292-09 Task 1's own <automated> gate, run by me at d81e6b874 against origin/main a57be48e5, printed `289 UI reader names present: 0/10` and `BLOCKED: 289-UI-READER-NOT-ON-MAIN`. Phase 289's backend PR #1555 is on main but is Python only (`git grep key_terminals origin/main -- src` has 0 hits); the TypeScript reader (`src/lib/aum-breakdown.ts`, `keyTerminals`, the two `aumUsd` memos) exists only on 289's UI branch."
    artifacts:
      - path: "src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.tsx"
        issue: "No Capital column, Total or rounding caption (deliberately absent until 292-09)"
      - path: "src/app/(dashboard)/allocations/lib/key-exposure.ts"
        issue: "Rows sort by key label (OI-2 interim), no capital field; a key with no reading has no row"
      - path: "src/app/(dashboard)/allocations/widgets/positions/ExposureByClass.tsx"
        issue: "Heading stays `Exposure by asset class`; the one-strategy heading is 292-10"
    missing:
      - "Coordinator ruling: the Capital PR stacks on 289's UI branch, or waits for 289's UI PR on main (292-09 reads CAPITAL_GATE_REF only under a ruling quoted in its dispatch)"
      - "Execute 292-09 once its Task 1 gate prints OK: 289-UI-READER-PRESENT"
      - "Execute 292-10 after its founder copy checkpoint (unruled dash reasons, unread strategy rows, one-strategy heading, badge)"
deferred: []
human_verification:
  - test: "Founder answers COPY-Q1, COPY-Q2 and COPY-Q3 before PR-C is opened"
    expected: "COPY-Q1: sr-only text for the per-key Cash `—` (interim: renders exactly as the card's, no sr-only span). COPY-Q2: the Key cell for a key absent from apiKeys (interim: venueLabel plus the shipped `Sync status unknown` caption). COPY-Q3: the Open Positions hidden-count line (interim: the Holdings table's shipped string verbatim)."
    why_human: "Copy that 288 does not define and no shipped string covers; recorded as reported, never invented (292-05, 292-06 SUMMARYs)."
  - test: "Founder confirms the two interpretations recorded in CONTEXT: (1) the toggle keeps its shipped default (on), so a departed key's rows are listed with their chip by default and enter no total; (2) the over-time charts drop a departed key's rows on EVERY day, not only after it departed"
    expected: "Either confirmed, or the default flips / the series rule changes (each is one predicate or one helper)"
    why_human: "SC-4 says departed rows `count in neither current holdings nor exposure`. Every total honours that; a departed row is still visible in the Holdings table while the toggle is on. CONTEXT rules this reading; the founder never ruled on it."
  - test: "Coordinator rulings: (a) the Capital PR stacks on 289's UI branch now, or waits for 289's UI PR on main; (b) 292-10 arm A or B for a departed key that has an S2 row; (c) PR-C held under the wide reading (anything touching a total that includes MT5) or the narrow one"
    expected: "Each ruling quoted in the dispatch of the plan it governs (292-09 Task 1 needs (a) quoted verbatim to set CAPITAL_GATE_REF)"
    why_human: "Merge-order and scope decisions on the 155.2 / P-12 freeze, not code facts."
  - test: "Open /allocations?tab=holdings with a book that has a revoked key and two live keys, toggle on and off"
    expected: "Card, per-key table, Holdings total and Open Positions footer agree on live rows; the departed row has its chip and is in no total; the per-key Total row equals the card; the outline reads h2 sections with h3 cards"
    why_human: "Visual layout and the user flow (UI-SPEC S6). jsdom pins the figures and the e2e axe and reflow cases pin overflow and violations, not how the page reads."
---

# Phase 292: KEYHOLDINGS Verification Report

**Phase Goal:** Holdings shows only the live keys' current positions, every value in USD, with exposure per key under the combined exposure (P-11). OKX coin-margined (inverse) positions and BTC-native keys' rows are valued in USD and carry their quantity unit. MT5 accounts denominated in USDT or USDC are included in the holdings poll. A departed key's rows leave current holdings and exposure, and the over-time charts follow the same rule through one shared supersession helper. Capital and exposure stay in separate columns, and no exposure figure feeds AUM (289).
**Verified:** 2026-12-21, at HEAD `d81e6b874dd88baf388741e9ce4eb07f1021ca2a` (branch `phase-292-keyholdings`)
**Status:** gaps_found
**Re-verification:** Yes. Prior verdict `gaps_found`, 3/5, at `13478bd6557b27d8b5373fb38308b7d4438736fc`. The prior evidence for SC-2, SC-3 and SC-4 is kept below as lineage where I re-confirmed it.

## What changed since the prior verification, and what I measured about each

| Change | My check | Result |
|---|---|---|
| `origin/main` merged in (`2e8868449`), bringing Phase 289 backend PR #1555 (`a57be48e5`) | `git grep key_terminals origin/main` | 5+ hits under `analytics-service/services/allocator_equity_compose.py` (`payload["key_terminals"]`), **0 hits under `src/`**. The prior claim "289 not on main" is stale for the backend and still true for the TypeScript reader |
| 292-09 Task 1 gate, run as written | the `<automated>` block of `292-09-PLAN.md`, extracted and run from the repo root after `git fetch` | see the quote below |
| `70c623d17` Notes header sr-only text | diff read; new arm `every legacy column header holds real text, none is an empty <th>` in `HoldingsTable.all-columns.test.tsx` | built and green |
| `9b3fbefa4` Holdings tab headings h3 to h2, cards h4 to h3 | diff read across `ExposureSection`, `HoldingsTabPanel` (lines 826, 984, 1002 are `<h2`), `KeyExposureTable` (`<h3`), `ExposureByClass`, `NetExposureChart`, `AllocationOverTime`, `DashboardNoteCard`, `HoldingsTable`; tests and both e2e specs updated in the same commit | built and green |
| 292-08 SUMMARY addendum | read in full (below, SC-5) | e2e cases and neuters recorded |
| PRs #1557 (PR-A), #1560 (PR-B), #1562 (PR-C) | `gh pr list` | all OPEN. #1562 head `5dc193b8a`: 24 SUCCESS, `e2e-seeded` IN_PROGRESS at the time I read it. #1557 and #1560: all SUCCESS. CI is the orchestrator's; I did not block on it |
| UI-SPEC heading-level lines | grep | out of date, see Doc gap |

### 292-09 Task 1 gate, quoted

```
missing at origin/main: export readKeyTerminals in src/lib/aum-breakdown.ts
missing at origin/main: export allocationAum in src/lib/aum-breakdown.ts
missing at origin/main: export buildStrategyRows in src/lib/aum-breakdown.ts
missing at origin/main: export KeyTerminal in src/lib/aum-breakdown.ts
missing at origin/main: export KEY_TERMINALS_FIELD in src/lib/aum-breakdown.ts
missing at origin/main: the keyTerminals payload field in src/lib/queries.ts
missing at origin/main: the readKeyTerminals( producer call in src/lib/queries.ts
missing at origin/main: the allocation.aum-by-strategy.not-priced entry in src/lib/degrade-warnings.ts
missing at origin/main: the aumUsd memo in src/app/(dashboard)/allocations/HoldingsTabPanel.tsx
missing at origin/main: the aumUsd memo in src/app/(dashboard)/allocations/AllocationsTabs.tsx
ref=origin/main sha=a57be48e5 289 UI reader names present: 0/10
BLOCKED: 289-UI-READER-NOT-ON-MAIN
exit=1
```

The gate behaves as the revised plan intends: the backend PR on main does not unblock the Capital column, because no TypeScript reader of `key_terminals` exists on main. The plan stops with BLOCKED and writes no SUMMARY, so the deferred state is honest.

## Goal Achievement

### Observable Truths (roadmap Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | Holdings shows each live key's exposure per key under the combined exposure, laid out per the UI-SPEC for a one-strategy and a several-strategy book (EXPO-01) | PARTIAL, FAILED on the Capital half | Built (lineage, re-checked by test run): `KeyExposureTable` (Key, Gross, Net, Long, Short, Cash, Total) mounted by `ExposureSection` under `ExposureByClass` in the S6 order; its Total prints `keyExposureTotals(snapshot)`, the card's own figures. Not built: Capital column and Total, rounding caption, S2 sort, `Exposure · {label}` heading, badge, `—` row for an unread key (292-09, 292-10). Externally blocked, gate quoted above. See gap. |
| SC-2 | An OKX coin-margined position and a BTC-native key's rows carry USD values and their quantity unit; an inverse-swap fixture fails first on today's code (FX-04) | VERIFIED | Lineage: on base `9194cbb1` the P-3 fixture through the real normalizer measured `size_usd 0.002, size_base 200.0, no quantity_unit`; at HEAD it is `size_usd 200`, `size_base 0.002`, unit `BTC`. Re-run at HEAD after the 289 merge: `tests/test_okx_inverse_positions.py`, `test_allocator_positions_non_ccxt.py` and `test_price_rule.py`: `143 passed`. The merge's only hunk in `allocator_positions.py` is 289's MT5 `credit` diagnostic field in `raw_payload`; it does not touch the OKX branch or the FX-04 arms. |
| SC-3 | An MT5 account denominated in USDT or USDC appears in the holdings poll with its USD value (FX-05) | VERIFIED | `MT5_PAR_VALUED_CODES = frozenset({"USDT","USDC"})` still at `allocator_positions.py:166`, skip condition at `:1308` (`ccy != "USD" and ccy not in MT5_PAR_VALUED_CODES and not unit.native`), 1:1 branch at `:1516`; the exact-set pin and the EURR/DAI refusal arms are in the 143 passed above. Held PR (P-12). |
| SC-4 | A departed key's holdings count in neither current holdings nor exposure, the over-time charts apply the same rule, and a test with a revoked key's old rows fails first on today's code (EXPO-04) | VERIFIED, one interpretation flagged for the founder | Lineage: `supersedeHoldings` is the one helper (partition before `oneKeyPerAccountDay`), used by `queries.ts` and `portfolio-exposure.ts`; base-code RED measured (4 failed on base `portfolio-exposure.ts`, 18 failed on base `queries.ts`). Re-run at HEAD: `src/lib/holdings-supersession`, `src/lib/portfolio-exposure` and `allocations/lib`: 33 files, 782 tests passed. `queries.ts`, `portfolio-exposure.ts`, `holdings-supersession.ts` and `latest-holdings-per-key.ts` have **no diff** between the prior verified sha and HEAD. Flag unchanged: with the toggle at its default (on) a departed row is still listed with its chip; it is in no total. |
| SC-5 | PROOF-01 (V-2): every gate this phase's requirements rely on goes RED, restored with `cp` and `cmp`, GREEN, recorded verbatim in the SUMMARY | VERIFIED for the gates that exist; 292-09 and 292-10 add none yet | The prior gap (292-08's N8-A and N8-B `UNRUN`) is closed by the 292-08-SUMMARY addendum dated 2026-12-21, run on a loopback-only local-stack lane (`--assert-local-handoff` printed `handoff is loopback`; no PROD or shared-TEST access; stack torn down, `docker ps -q` 0). Baseline on the PR-C head: 6 reflow passed, 9 axe failed on two real violations (`empty-table-header` on the pre-existing Notes `<th aria-label>`; `heading-order` from the Exposure h3 directly under the page h1). Both were genuine defects found by the gate, fixed by `70c623d17` and `9b3fbefa4`, then `15 passed`. **N8-A as planned (`grid-cols-1` to `grid` on `ExposureSection`) did NOT bite** (15 passed), because `KeyExposureTable`'s own wrapper clamps with `grid-cols-1`; recorded as such, not buried. The biting replacement **N8-A-prime** (the table wrapper's `grid-cols-1` removed) went RED, `2 failed, 13 passed`, naming `V390 ... no horizontal overflow` with `offender=H3.font-metric.text-micro`, restored `CMP_OK`, GREEN `15 passed`. **N8-B** (Total row header text removed) went RED `9 failed`, every case `empty-table-header`, restored `CMP_OK_N8B`, GREEN `15 passed`. Verbatim neuter/RED/`CMP_OK`/GREEN records for the other plans are unchanged (292-01 N1-A to N, 14; 02 N2-A to F; 03 N3-A to D; 04 N4-A to H; 05 N5-A to K; 06 N6-A to G; 07 N7-A to F; 11; 12; WR-01). Caveat: I read these records, I did not re-run the e2e neuters, and CI `e2e-seeded` on #1562 (`5dc193b8a`) was still IN_PROGRESS when I read it, so the CI confirmation of the post-fix head is the orchestrator's to read. |

**Score:** 4/5 truths verified (SC-2, SC-3, SC-4, SC-5). SC-1 partial. `behavior_unverified: 0`.

SC-5 will need re-judging when 292-09 and 292-10 add gates (the Capital total pin, the rounding-caption rule, the S2 sort, the prohibitions flagged `verification: test` in 292-09's must_haves). Those two prohibitions are `status: resolved` in the plan but have no wired enforcement yet, since the plan has not run; they do not count against this verdict.

### Which success criteria depend on 292-09 and 292-10

- SC-1 depends on them for the Capital half. Nothing else does.
- The code still agrees with CONTEXT that the exposure columns do not wait: the Capital column is absent, not printed as `—` and not filled from holdings, which keeps the rule that no exposure figure feeds AUM. `book-figures.ts` was not touched.

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `src/lib/holdings-supersession.ts` | shared helper, partition before account-day | VERIFIED | unchanged since prior verification |
| `src/lib/queries.ts` (`derivePhase07Fields`) | fingerprint rows from every key, then live-only summary | VERIFIED | unchanged |
| `src/lib/portfolio-exposure.ts` | both series via the helper per day | VERIFIED | unchanged |
| `src/lib/latest-holdings-per-key.ts` | clean-empty-read signal | VERIFIED | unchanged |
| `.../lib/key-exposure.ts`, `KeyExposureTable.tsx`, `ExposureSection.tsx`, `lib/key-toggle.ts` | per-key rows, table, section, one predicate | VERIFIED | `ExposureSection` now `<h2>`, `KeyExposureTable` `<h3>`, no other change |
| `analytics-service/services/positions.py` | OKX inverse branch on `info.instType` and `market.inverse` | VERIFIED | unchanged |
| `analytics-service/services/allocator_positions.py` | USDT/USDC admission, OKX units | VERIFIED | one new hunk since prior: 289's MT5 `credit` raw_payload field, not this phase's |
| `analytics-service/services/job_worker.py` | OKX unknown-instrument refusal permanent | VERIFIED | `OKX_UNKNOWN_INSTRUMENT_REASON` and `OkxPositionReadRefused` imports still present; the +283 lines since prior are 289's terminal and mark-refusal work, outside the 292 arm |
| `HoldingsTable.tsx` Notes header | real visually-hidden text | VERIFIED | `70c623d17`, with a new arm that fails on the old empty `<th>` |
| Capital column and one-strategy heading | from 289's terminal | MISSING | 292-09, 292-10 |

### Key Link Verification

Unchanged from the prior verdict (all WIRED), except the Capital column, which stays NOT_WIRED (blocked). The `HoldingsTabPanel` to `keyExposureRows` / `ExposureSection` / `rowIsHiddenByToggle` links were re-exercised by the 73-file targeted run.

### Data-Flow Trace (Level 4)

Unchanged: `KeyExposureTable` rows from live `allocator_holdings` plus `emptyReadKeyIds`, Total from the card's own snapshot, Open Positions Quantity from `quantity_unit`, series from `allocator_holdings` pages. All FLOWING.

### Behavioral Spot-Checks and Test Runs (this verification, at `d81e6b874`)

| Behavior | Command | Result | Status |
|---|---|---|---|
| Targeted allocations tests | `npx vitest run "src/app/(dashboard)/allocations/HoldingsTabPanel" "src/app/(dashboard)/allocations/components/HoldingsTable" "src/app/(dashboard)/allocations/widgets" --testTimeout=90000` | `Test Files 73 passed (73)`, `Tests 787 passed (787)` | PASS |
| Supersession, series and key-exposure libs | `npx vitest run src/lib/holdings-supersession src/lib/portfolio-exposure "src/app/(dashboard)/allocations/lib" --testTimeout=90000` | `33 passed`, `782 tests passed` | PASS |
| Typecheck | `npx tsc --noEmit` | exit 0, no output | PASS |
| Python phase files post-merge | from `analytics-service/`: `.venv/bin/python -m pytest tests/test_okx_inverse_positions.py tests/test_allocator_positions_non_ccxt.py tests/test_price_rule.py -q -p no:cacheprovider` | `143 passed, 1 warning` | PASS |
| 289 gate | extracted 292-09 `<automated>` | `0/10`, `BLOCKED: 289-UI-READER-NOT-ON-MAIN` | BLOCKED, as designed |

Not re-run: the full `test_allocator_positions.py` and `test_job_worker.py` (412 passed at the prior sha; the job_worker file moved by 289 and 300 work), mypy strict, and the e2e cases. The orchestrator's CI covers them; I do not claim them.

### Probe Execution

Step 7c: SKIPPED. The phase declares no `probe-*.sh`.

### Requirements Coverage

| Requirement | Source plans | Status | Evidence |
|---|---|---|---|
| FX-04 | 292-01, 292-02 | SATISFIED | SC-2 |
| FX-05 | 292-03 | SATISFIED in code, held (P-12); latent on PROD (0 USDT or USDC MT5 accounts per CONTEXT) | SC-3 |
| EXPO-04 | 292-04, 06, 11 | SATISFIED | SC-4 |
| EXPO-01 | 292-05, 07, 08, 09, 10 | PARTIALLY SATISFIED | exposure columns, Total row, order, rename, reflow and axe verified; Capital column and one-strategy heading not built |

No orphaned requirement.

### PR split and the 155.2 / P-12 hold (recorded, not decided here)

| PR | Plans | State | Held? |
|---|---|---|---|
| PR-A #1557 | 292-01, 02, 12 | OPEN, 29 SUCCESS | NOT held; not this agent's |
| PR-B #1560 (`ship/292-pr-b`, `161c609fe`) | 292-03 (FX-05) | OPEN, 29 SUCCESS | HELD until 155.2. The accepted limit (a stablecoin depeg is invisible, T-292-09) must be named in the CHANGELOG at ship |
| PR-C #1562 (`ship/292-pr-c`, `5dc193b8a`, stacked on PR-A's code commits) | 292-04, 05, 06, 07, 08, 11 plus the two a11y fixes | OPEN, 24 SUCCESS, `e2e-seeded` in progress when read | HELD; coordinator rules wide versus narrow |
| Capital PR | 292-09, 292-10 | not built | HELD when built; never merges before 289's UI PR |

Known limits recorded by the plans, unchanged: the Scenario commit's persisted `size_at_decision_usd` still sums departed keys' rows (SQL contract, needs a migration); reader supersession when a departed key's reading is strictly newer than a live sibling is routed to Phase 295 (KEY-04); `cost_basis_usd` for an OKX inverse row stays `entry x |quantity|`; the `quantity_unit` column COMMENT still says MT5-only (needs a migration); a departed key's partial-read note leaves the page with its rows.

### Anti-Patterns Found

Debt-marker scan (`TBD`, `FIXME`, `XXX`) over the files changed since the prior verification (the 14 UI files of `9b3fbefa4`, `70c623d17`, and the tests): none introduced.

| File | Pattern | Severity | Impact |
|---|---|---|---|
| `KeyExposureTable.tsx` | per-key Cash `—` has no sr-only reason (COPY-Q1), unknown-key caption composed from two shipped strings (COPY-Q2) | Warning | Interim copy awaiting a founder answer; recorded, not invented |

### Doc gap (not a code gap)

The heading levels the code now ships disagree with the UI-SPEC text. Sections on the Holdings tab are `<h2>` and the exposure cards `<h3>`; the specs still say otherwise:

- `292-UI-SPEC.md:196` ("as an `<h3>` on Holdings ... `Exposure by key` is an `<h4>`"), `:300` ("keeps its shipped `<h3>` `Exposure`"), `:339` (eyebrow as `<h4>`), `:453` (section `<h3>`), and `:201` (the `Exposure · {key label}` heading "takes the same `<h4>` classes").
- `288-UI-SPEC.md:158` ("`<h2>` on Overview, `<h3>` on Holdings ... `<h4>`").

Impact for the unbuilt work: 292-10 will add the one-strategy heading `Exposure · {label}` in the place of the `ExposureByClass` label; it must take the card-level `<h3>` that `9b3fbefa4` gave `ExposureByClass`, not the `<h4>` the spec names, or `heading-order` axe cases fail again. Update the spec lines (or record a CONTEXT deviation) before 292-10 runs. This is a documentation fix; it does not change any status above.

### Code review

`292-REVIEW.md`: 1 MEDIUM (WR-01, OKX inverse FUTURES arm) fixed in `99df21e5a`, re-reviewed with 0 findings at MEDIUM or above. The two a11y fixes (`70c623d17`, `9b3fbefa4`) post-date that review. They are markup and heading-level changes with tests, and I read both diffs; they have not been through the review agents.

### Gaps Summary

One gap, unchanged in substance: **SC-1's Capital half** (with the one-strategy heading, the badge, the rounding caption and the S2 sort). Cause: Phase 289's TypeScript reader of the per-key terminal list is not on origin/main. Its backend landed (#1555) but is Python only. Plans 292-09 and 292-10 were revised to say so and 292-09's gate refuses to start, which is the intended behavior (confirmed by running it). Closing the gap needs, in order: a coordinator ruling (stack on 289's UI branch, or wait), 289's reader reachable on the gate ref, 292-09, the founder copy checkpoint, then 292-10.

SC-5 moved from awaiting-CI to verified on recorded evidence, and the record is honest that the planned N8-A did not bite and was replaced. The two a11y defects were real, found by the new gates, and are fixed and green locally.

The phase is not `passed` and should not be closed with `phase complete` until 292-09 and 292-10 run, or the founder rules that the Capital column leaves this phase. If so ruled, SC-1 is re-judged on the exposure half and the status becomes `human_needed` on the four items above.

---

_Verified: 2026-12-21 (re-verification)_
_Verifier: Claude (gsd-verifier)_
