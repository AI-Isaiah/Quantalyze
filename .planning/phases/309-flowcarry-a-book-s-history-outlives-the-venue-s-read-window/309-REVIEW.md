---
phase: 309-flowcarry
status: clean
---

# Phase 309 review record (MEDIUM and above)

## PR A, round 1 (gsd-code-reviewer and silent-failure-hunter, diff 46abbb6b2..29e528130)

Both found the same two, independently. No flow was found lost or counted twice.

| id | severity | finding | disposition |
|---|---|---|---|
| A-01 | MEDIUM, data integrity | The exit for fewer than two returns ignored the write floor: it deleted the first mark's row and rewrote a day below the floor | fixed (D-09) |
| A-02 | MEDIUM, data integrity | With a quiet stretch before the first mark, its row was deleted while still inside the window, once the older days aged out | fixed (D-09) |
| A-03 | recorded limit understated | A deposit made while marks were refused for longer than the window came back as that day's return | fixed (D-10), not only reworded |

## PR A, rounds 2 and 3

| id | severity | finding | disposition |
|---|---|---|---|
| A-04 | MEDIUM | `_marks_own_from` treated a first row ON the floor day as inside the window | fixed: `<=` |
| A-05 | MEDIUM, data integrity | A flow kept out of the book before the first return was lost from that return's base | fixed: stored in `held_out_flows` (D-10) |
| A-06 | MEDIUM, data integrity | A deposit after a key's only mark could become a return | fixed with A-05 |

Round 3 (code review of ec6161532): clean.

## PR B, rounds 1 to 3

| id | severity | finding | disposition |
|---|---|---|---|
| B-01 | HIGH, both reviewers | A `-2015` on the futures read passed for "no futures wallet", so a banned key stored its spot wallet as the whole account | fixed: any failed read raises (D-11) |
| B-02 | MEDIUM | A Binance derive combined without its BTC when the close was missing, in key mode | fixed (D-12) |
| B-03 | MEDIUM | The key card's balance still read the spot wallet alone | fixed |
| B-04 | MEDIUM | The composite floor kept the rows of a removed member | fixed for days outside the remaining members' windows; the rest booked (D-13) |
| B-05 | MEDIUM | The stop of B-02 named nobody, so a new key held the whole book on "rebuilding" | fixed: `btc_close_missing`, `eur_rate_missing` |
| B-06 | MEDIUM | A composite's Bybit or Binance member leaves BTC out of its anchor | booked, `309-COMPOSITE-ANCHOR-WITHOUT-BTC` |
| B-07 | MEDIUM | A negative balance is dropped from holdings and marks | booked, `309-NEGATIVE-BALANCE-DROPPED` |
| B-08 | MEDIUM | A key that can never read futures connects, then fails under a retry promise | booked, `309-BINANCE-OTHER-WALLETS-UNREAD` |

| B-09 | MEDIUM, data integrity | An account stored as empty that holds money again left the book with no name when its derive failed or waited | fixed after four more rounds: named `empty_unconfirmed` |

Round 3 (code review of be2149c59): clean. It noted one gap older than the phase: a euro deposit whose own day has no ECB fixing yet stops the derive in key mode without naming the key, on every venue (Phase 291). Not changed here.

## PR D (migration-reviewer and rls-policy-auditor)

| id | severity | finding | disposition |
|---|---|---|---|
| D-01 | MEDIUM | Deltas measured for one strategy stayed on a row its owner pointed at another | fixed: `bridge_outcomes_set_updated_at` clears them, arm OD12 |
| D-02 | MEDIUM, older than the phase | The nightly batch measures any strategy a client names, an unpublished one included | Phase 305's reference trigger refuses the naming; a strategy unpublished after the fact is passed to Phase 305 |
| D-03 | MEDIUM, process | Merged before Phase 305, this migration makes 305's files backdated | merge after 305 |

Both reviewers are clean on 4d0d63011. PROD held no `bridge_outcomes` row at that review and one at the merge.

## Outcome batch, #1659

Four reviews (migration, access rules, silent failures, code): nothing open at MEDIUM or above.

## Verification (gsd-verifier, 2026-12-23): gaps_found, 4 of 7

| criterion | gap | disposition |
|---|---|---|
| 5 | a Binance key inside a composite leaves its BTC out of its anchor | booked as `309-COMPOSITE-ANCHOR-WITHOUT-BTC`; the founder accepts it or routes it |
| 6 | the outcome route still counts the 365 days from today | PR D's wording corrected, booked as `309-OUTCOME-EDIT-DATE-LIMIT`; the founder accepts it or routes it |
| 7 | no GREEN line in the plan 02 summary | closed |

The phase stays open until the founder rules on the first two (still open on 2026-12-24).
