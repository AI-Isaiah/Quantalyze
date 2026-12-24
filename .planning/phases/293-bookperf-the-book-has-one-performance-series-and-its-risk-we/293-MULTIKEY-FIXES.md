# Phase 293: fixes from the multi-key check of 2026-12-23

Not a plan summary. It records three defects found after the plans were built, where each fix is, and how its tests were shown to fail.

| Defect | Branch | Head | Merge condition |
|---|---|---|---|
| D1 first half (an empty account hides the allocation), D3 (a silent key leaves unnamed) | `ship/293-keybook` | `7a2445b1` | not before 2026-12-24 02:25Z |
| D2 (a scenario of the allocation weighs keys by holdings rows) | `ship/293-scenario-capital` | `a721bb35` | after 155.2 plan 14, #1564 and #1609 |
| D1 second half (a new funded account hides the allocation) | `ship/293-newkey` | `90c6bb24` | founder's yes, then after D2 |
| U29 (interim words for the whole-record return) | `ship/293-twr-label` | `cdcc4ebf` | approved 2026-12-23 |

## Proofs

Each rule was taken out, its test failed, the file was restored from a byte copy and the test passed again.

- **D1/D3, N49 to N57, N64, N65:** the proof that an account is empty per venue (Binance, OKX, Bybit, Deribit, MT5), never funded, no return day, only departed keys replaced. 1,787 Python tests, mypy clean.
- **D2, N44 to N48, N58 to N63, N69 to N79:** weights in the tab, the comparison and the live strip; the size; the start day; unknown capital; the hold on a saved scenario while capital is unknown; the recorded base; the year names. 578 tests in the last run.
- **D1b, N66 to N68, N80 to N83:** the reason, the writer's mark, a replaced key, refused days, unreadable rows, a mark older than two days. 1,133 Python tests, mypy clean.
- **U29, N84 to N86:** the first day of a key that counts, the scenario's own record, no days without a common period. 2,123 tests.

## Known limits

- An empty account whose earlier key was replaced: the curve can miss that account's past. The AUM is right, because the account holds nothing.
- OKX money held only in the Funding wallet reads as empty. sFOX cannot prove that an account is empty.
- A new funded MT5 or sFOX account still hides the allocation: `[293-NEW-MT5-ACCOUNT-HIDES-BOOK]`.
- An allocation without holdings rows cannot start a scenario from itself: `[293-SCENARIO-NO-ROWS-BOOK]`.

## State on 2026-12-24

- **D1 first half, D3 and U29 are live** (U29 in v0.133.162.108, D1 and D3 in v0.133.162.119).
- The year name of the Overview tile and of the table moved from D2 into #1618 and is live (v0.133.162.150). The U29 words in the glance are gone; #1604 replaces them in the scenario strip.
- **D2** is refreshed onto v0.133.162.150 and goes after #1604. Two guard tests failed on it in the first wide run, so the capital reader moved out of the AUM file and one key shape was classified.
- **Found while measuring D2:** on main, the Scenario tab compares the scenario's short period with the allocation's whole record. Capital weights make that gap very large for an allocation that began with small accounts. #1604's reviewed head (`b94852852`) already fixes it for the strip, its Sharpe and the footer, which read the current allocation over the scenario's own period.
- **One place is left for D2:** the "Live allocation" column of the saved-scenario comparison still covers the whole record. Decided 2026-12-24 (coordinator): it takes the period all its accounts share, the rule a saved scenario without its own period follows. Built in D2, with a test, after #1604 is on main.
- **D1b** waits for the founder's answer.
