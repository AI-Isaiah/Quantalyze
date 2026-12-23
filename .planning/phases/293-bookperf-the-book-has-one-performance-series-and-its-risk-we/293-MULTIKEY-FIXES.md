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

## Open at the next refresh

- Move the year name of the Overview tile ("Last year (2026)") from the D2 branch into #1609.
- #1609 and #1604 replace the U29 words with the real year-to-date figure; #1604 keeps its side for the scenario strip.
