---
phase: 291-fxconvert
reviewed: 2026-12-22T15:00:00Z
depth: deep
files_reviewed: 33
files_reviewed_list:
  - .github/workflows/ci.yml
  - analytics-service/services/account_unit.py
  - analytics-service/services/allocator_equity_compose.py
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/nav_marks.py
  - analytics-service/services/unit_switch_series.py
  - analytics-service/tests/conftest.py
  - analytics-service/tests/test_account_unit.py
  - analytics-service/tests/test_allocator_equity_native_unpriced.py
  - analytics-service/tests/test_allocator_equity_terminals.py
  - analytics-service/tests/test_allocator_positions_non_ccxt.py
  - analytics-service/tests/test_derive_allocator_equity_job.py
  - analytics-service/tests/test_fx02_mixed_book_oracle.py
  - analytics-service/tests/test_mt5_read.py
  - analytics-service/tests/test_mt5_server_clock.py
  - analytics-service/tests/test_mt5_soak.py
  - analytics-service/tests/test_mt5_sync_path.py
  - analytics-service/tests/test_native_price_census.py
  - analytics-service/tests/test_nav_mark_before_refusal.py
  - analytics-service/tests/test_nav_marks_derive_apply.py
  - analytics-service/tests/test_nav_marks_reads.py
  - analytics-service/tests/test_nav_marks_writer.py
  - analytics-service/tests/test_unit_switch_series.py
  - e2e/profile-eur-key-axe.spec.ts
  - src/__tests__/e2e-seeded-hydration-guard.test.ts
  - src/app/(dashboard)/allocations/AllocationDashboardV2.eur-dated.test.tsx
  - src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx
  - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
  - src/components/exchanges/AllocatorExchangeManager.native-balance.test.tsx
  - src/components/exchanges/AllocatorExchangeManager.tsx
  - src/lib/departed-history.test.ts
  - src/lib/departed-history.ts
findings:
  critical: 0
  warning: 0
  info: 6
  total: 6
  necessity: 0
status: issues_found
---

# Phase 291 PR-B: Code Review Report

**Diff:** `git diff origin/main HEAD -- . ':!.planning'` at `3d2c3abdc` (plans 07 to 12)
**Depth:** deep
**Status:** issues_found (six LOW, no MEDIUM or above)

## Summary

No finding of MEDIUM or above. The PR stays HELD until Phase 155.2 passes (P-12), and must not merge
before PR-UI (R-8).

**What was run.** Two throwaway probe files kept outside the repository, 14 cases in total, driving
the real key-mode derive and the real compose job. Everything else below is by reading. Not run: the
shipped test files, mypy, vitest, tsc, lint and the e2e spec.

## Narrative Findings (AI reviewer)

### Candidate examined and rejected: the EUR dust floor against the book's USD floor

The EUR engine floor is 100 EUR, but the book judges dust at 100 USD. A EUR key between about
92.60 and 100 EUR (at 1.08) is therefore above the book's floor and below the engine's, so it gets an
anchor but no realized return rows. In the first probe (95 EUR beside a 100,000 USD key) the compose
answered `dropped_key` and marked the whole book untrustworthy, which would break P-9.

That probe used conftest's mark-writer double. With the real writer the same derive stores the day's
mark, the mark produces a return row, and the book is trustworthy (100,102.60) on the first night and
with earlier marks stored. So it is not a MEDIUM. What is left is IN-02.

## Info

LOW items are recorded here only. They are not fixed and not booked.

- **IN-01** `mt5_read._settle_deal_history`: a EUR strategy waits for its history before it is refused (question 4).
- **IN-02** `account_unit._NATIVE_FLOORS["EUR"]`: days with a level under 100 EUR (about 108 USD) have no realized return, although the book counts the key from 100 USD. A-1 is the founder's to confirm.
- **IN-03** `nav_marks.build_mark_read`: a EUR mark written on a weekday before that day's fixing is stored keeps the previous fixing (R-6). The FX move lands one day late. A deposit on that day leaves a small lasting error, measured at about 0.02% of return for a 1,000 EUR deposit on 50,000.
- **IN-04** `job_worker`: a EUR derive that reads prices before 00:00Z and prices its anchor after it gets a NULL `native_unpriced` anchor for that run (known limit of 291-07).
- **IN-05** Pre-existing: `AllocatorExchangeManager.balanceSegment` tells a GBP key that a BTC close is missing, and `departed-history.unavailableSentence` does the same for a Bybit key whose missing input is the EUR rate.
- **IN-06** `tests/test_mt5_read.py`: EUR moved out of the "skips the wait" cases, and no case pins that a funded EUR login does wait.

## The seven questions

**1. Can a EUR figure be priced with a BTC close, or an unpriced or inverted rate?** No path found.
The derive makes one `load_unit_prices` read for the admitted unit. `price_live_balance_stamped`
refuses a series of another unit, which covers `_persist_account_unit`, the epilogue anchor, the
marks and the poll. `_convert_native_key_to_usd` and the flow instants take the same series. The unit
switch refuses a coin outside `PRICED_SWITCH_COINS`. The scripts only read floors. Every strategy
reader of `native_unit` still assumes BTC, and the strategy gate keeps EUR from being stored there.

**2. Does BTC or USD behaviour change otherwise?** No. The BTC series is the same closes with unusable
rows dropped earlier, and those were ignored before. BTC keeps its messages, its row shape and no
`input` field. A BTC row and terminal gain only the intended native fields. A USD key reads no prices.

**3. The strategy gate.** It sits right after classification, before the nav mark, the `api_keys`
update and the series. The only earlier write is the server-clock reading, which was already written
before the old refusal. A re-run repeats the same refusal. A stored earlier row gets the same failed
stamp as before this PR. A strategy whose account became EUR is refused by name before the
currency-changed check, also as before. In key mode a changed currency is still refused as transient.

**4. The history wait for a EUR strategy: LOW.** Normally it costs two 2-second intervals and the named
refusal follows. A history that needs more than 30 s ends that attempt as transient with no stamp, and
the next attempt reads again. Only if all attempts (3 by default) end unsettled does the user see "Your
broker had not finished sending this MT5 account's history", with advice to retry. A retry after the
download finishes shows the EUR refusal. The reason stays hidden only for a funded account whose
ledger never returns a stable non-zero count, and a deposit is itself a deal.

**5. The stored-mark anchor.** Correct. `nav_usd` was written as `nav_native x rate`, so the quotient is
the rate to float precision, and the compose drops the fields if the product does not reproduce the
level. `price_day` is in the migration that created the table, so no mark predates the column. It is
NULL only for USD-unit and Deribit marks, which take no native terminal.

**6. Failure of the ECB read.** Every failed read raises `FxFixingsReadError`. The key-mode derive ends
transient before any price-dependent write, and the poll raises its own retry note. Neither records
"no rate". A refresh that has stored nothing for more than 4 days does read as "no fixing", which is
P-4's rule.

**7. The tests.** Expected values are typed by hand (54,000; 433,680; 214,000; 500 / 213,500), the carry
rule under them is the real one, and the BTC reader is asserted not awaited. They can fail. Two limits:
IN-06, and the mark-writer double, which makes a derive test without the real writer differ from
production (see the rejected candidate).

---

_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure review (second reviewer) and its disposition

One HIGH, dependent on merge order; nothing else at MEDIUM or above.

**SFH-01 (HIGH, user-facing).** The compose writes `input: "eur_rate"` on a EUR key's dated entry
(`compose_allocator_equity`), and `UnpricedAccountNote` in `AllocationDashboardV2.tsx` prints a
dated sentence only for `btc_close`. The sentence that names a missing EUR rate,
`allocation.aum.incomplete`, belongs to PR-UI (plan 291-13) and exists on neither this branch nor
main. If PR-B merged first, a EUR account left out of the latest day's total would be named by no
sentence.

**Disposition: no code change here; merge condition.** R-8 already orders PR-A, then PR-UI, then
PR-B. Building the sentence in PR-B would duplicate plan 291-13. PR-B must not merge until
`allocation.aum.incomplete` is on main; the PR title and body say so. SC-3's headline half stays
open until PR-UI ships. When PR-UI lands, `AllocationDashboardV2.eur-dated.test.tsx` must assert
that a sentence names the EUR account; today it only asserts that the BTC sentence does not.
