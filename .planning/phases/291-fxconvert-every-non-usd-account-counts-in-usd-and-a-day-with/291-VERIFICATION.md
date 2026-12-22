---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
verified: 2026-12-22T14:57:57Z
status: gaps_found
score: 2/4 roadmap success criteria verified
verified_at_sha: 805af0193c3829dd055e2d01f1274a6c7d1e5b97
drift_subjects:
  - analytics-service/services/native_to_usd.py
  - analytics-service/services/native_price_sources.py
  - analytics-service/services/account_unit.py
  - analytics-service/services/fx_rates.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/allocator_equity_compose.py
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/equity_reconstruction.py
  - analytics-service/services/exchange.py
  - analytics-service/services/nav_marks.py
  - analytics-service/services/unit_switch_series.py
  - analytics-service/services/closed_sets.py
  - analytics-service/tests/fixtures/native_to_usd_oracle.json
  - analytics-service/tests/test_fx02_mixed_book_oracle.py
  - analytics-service/tests/test_fx03_eur_valuation.py
  - analytics-service/tests/test_bybit_eur_anchor.py
  - analytics-service/tests/test_allocator_equity_native_unpriced.py
  - analytics-service/tests/test_native_price_census.py
  - src/lib/degrade-warnings.ts
  - src/lib/queries.ts
  - src/lib/native-price-inputs.ts
  - src/lib/departed-history.ts
  - src/lib/price-basis.ts
  - src/lib/factsheet/native-to-usd.ts
  - src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
  - src/app/(dashboard)/allocations/AllocationDashboardV2.eur-dated.test.tsx
  - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
  - src/components/exchanges/AllocatorExchangeManager.tsx
  - e2e/profile-eur-key-axe.spec.ts
behavior_unverified: 1
overrides_applied: 0
gaps:
  - truth: "SC-3 (second sentence): when the latest day is affected, the AUM headline says so (P-9, FX-06)"
    status: failed
    reason: "Plans 291-13 and 291-14 (PR-UI) are not started because Phase 289's UI PR #1564 is still open. No `allocation.aum.incomplete` or `allocation.aum.incomplete-btc` entry exists anywhere in src. A BTC key's fact prints only in the dated unpriced-account note, not in an AUM headline. A EUR key's dated entry prints nothing at all on this branch: `UnpricedAccountNote` keeps only `input === \"btc_close\"` for the dated sentence and returns null when nothing else is listed."
    artifacts:
      - path: src/lib/degrade-warnings.ts
        issue: "neither S1 entry exists; `allocation.unpriced-dated` has not been replaced (G8)"
      - path: src/app/(dashboard)/allocations/AllocationDashboardV2.tsx
        issue: "dated EUR entries are filtered out and no other element states them"
      - path: src/app/(dashboard)/allocations/AllocationDashboardV2.eur-dated.test.tsx
        issue: "asserts only that the BTC sentence does not name the EUR key, so it passes while no sentence names it"
    missing:
      - "Merge Phase 289's UI (#1564)"
      - "Execute plan 291-13 (S1 line, G8)"
      - "Make the eur-dated test require that a sentence names the EUR account"
      - "Do not merge PR-B before that sentence is on main"
  - truth: "PR-UI (plan 291-14, FX-02 and FX-06): the per-key row states the native amount and rate (S2), and an incomplete key row reads `not priced for {day}`"
    status: failed
    reason: "Not started, same cause. `src/lib/aum-breakdown.ts` and `AumByStrategyTable.tsx` do not exist on this branch (Phase 289 UI). The backend writes the four native fields on key_terminals, but nothing reads them."
    artifacts:
      - path: src/lib/aum-breakdown.ts
        issue: "file does not exist"
      - path: src/app/(dashboard)/allocations/components/AumByStrategyTable.tsx
        issue: "file does not exist"
    missing:
      - "Merge #1564, then execute plan 291-14"
  - truth: "SC-3 (first sentence), exchange euro leg: a day with a missing EUR rate is marked incomplete for that key and that day only, naming the key"
    status: partial
    reason: "Holds for MT5 native keys (BTC, EUR). Does not hold for a Bybit key holding euros when no fixing is within the carry limit. (a) With a stored mark, the previous mark is carried as the anchor with no null reason, so nothing marks the day incomplete (asserted by `test_bybit_eur_rate_missing_is_not_capital_with_a_stored_mark`). (b) With no stored mark, the key has a null `native_unpriced` anchor and no native fields, so the compose removes it from every day of the book and lists it with `day: null, reason: day_unknown`; an in-memory compose probe confirmed that all five fixture days lost the key. (c) Such a key, once departed, is told that no BTC close is stored (deferred-items.md, review IN-05; read from code, not reproduced). Plan 291-06 chose (a) and (b) on purpose, mirroring Phase 301's Bybit BTC rule, so this may be accepted by override. PROD holds no euro balance."
    artifacts:
      - path: analytics-service/services/job_worker.py
        issue: "`_eur_rate_unpriced` uses the stale-mark carry or a null anchor without any unpriced day"
      - path: analytics-service/services/allocator_equity_compose.py
        issue: "a null-anchor native_unpriced key with no realized terminal is omitted from the whole curve"
      - path: src/lib/departed-history.ts
        issue: "an absent unit reads as BTC, including a Bybit key whose missing input is the EUR rate"
    missing:
      - "A founder decision: accept the Phase 301 behaviour for the euro leg (override), or mark only that day and record the missing input"
advisory: []
behavior_unverified_items:
  - truth: "axe on /profile?tab=exchanges with a seeded EUR key reports zero violations (plan 291-09)"
    test: "Run `e2e/profile-eur-key-axe.spec.ts` in the seeded CI lane on the PR-B head SHA"
    expected: "The spec runs (not skipped) and passes with zero wcag2a, wcag2aa and best-practice violations"
    why_human: "The spec has never run, red or green. It needs the seeded CI lane, and PR-B is not open yet."
human_verification:
  - test: "Confirm or override assumption A-1"
    expected: "The EUR native floors are the USD row's numbers read as euros (dust 100, material 100, residual 1.00)"
    why_human: "Founder number; decides which small EUR accounts have realized returns (review IN-02)"
  - test: "Confirm or override assumption A-2"
    expected: "A EUR account in strategy mode stays refused by name"
    why_human: "Founder product choice"
  - test: "Confirm or override assumption A-4"
    expected: "The MT5 holdings poll values a EUR account at the ECB rate"
    why_human: "Founder product choice"
  - test: "Confirm or override assumption A-5"
    expected: "EUR, EURC and EURI join the Bybit derive anchor at the ECB rate; the UTA cross-check keeps venue tickers"
    why_human: "Founder product choice"
  - test: "Confirm or override assumption A-6"
    expected: "PR-UI opens held under P-12"
    why_human: "Founder ship rule"
  - test: "Confirm or override UI-SPEC OI-1"
    expected: "The S2 rate reads `1 EUR = 1.1000 USD, ECB fixing of {day}`"
    why_human: "Founder design choice"
  - test: "After PR-UI ships, read the AUM figure and the Not in AUM list with a BTC MT5 key"
    expected: "The BTC key is inside the AUM at the day's close and is not in Not in AUM"
    why_human: "SC-1's on-screen half is Phase 289's UI, which is not on this branch"
  - test: "UAT on a phone width: the EUR holdings poll note on the key card, and the departed EUR card sentence"
    expected: "The note fits the sync line; the card reads the ECB fixing sentence"
    why_human: "Visual; the plans mark both as backstop truths"
---

# Phase 291: FXCONVERT Verification Report

**Phase goal:** A non-USD account counts in the book in USD (EUR at the ECB fixing, BTC at the stored daily close, exchange euro balances never at $1). A day on which one key lacks a price or rate is marked incomplete for that key and day only, naming the key; the AUM headline says so when the latest day is affected; the book is never put into "rebuilding".

**Verified:** 2026-12-22 at `805af0193`
**Status:** gaps_found
**Re-verification:** No, initial verification

**Delivery state:** PR-A (plans 01 to 06) is merged (#1571). PR-B (plans 07 to 12) is on this branch, not opened, held until Phase 155.2 passes, and must merge after PR-UI. PR-UI (plans 13 and 14) is not started.

**Fixture-only warning:** PROD holds no EUR account and no euro balance (CONTEXT reading of 2026-12-21, not re-measured). The whole EUR half is verified on fixtures only. The BTC half is live on two MT5 keys, and this verification read no PROD data.

## Goal Achievement

### Observable truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | A EUR or BTC account counts in USD in AUM, performance and risk and leaves "Not in AUM"; an oracle pins it; OKX totalEq is not converted twice | UNCERTAIN (warning) | Stored book payload verified: the mixed oracle composes USD 100,000 + BTC 60,000 + EUR 54,000 = 214,000, the return series carries the EUR move, and `key_omissions` names only the GBP control. OKX no-double-conversion arm passes. Not observable on screen: the "one AUM figure" and the Not in AUM list are Phase 289's unmerged UI. The only `aum` this branch passes on the Overview is `analytics.total_aum` (factsheet payload meta), not the book curve. |
| SC-2 | EUR, EURC and EURI on exchanges are valued at the day's EUR rate in the book and in holdings, never $1, with a test that failed first | VERIFIED (fixtures) | Spot poll, reconstruct anchor, flow index, Bybit anchor and composite member read `read_eur_rates`; `test_fx03_eur_valuation.py` and `test_bybit_eur_anchor.py` pass; plan 02 records the RED on pre-fix code. |
| SC-3 | A missing price or rate marks that key and day only, naming the key; the headline says so on the latest day; never "rebuilding"; tests cover a missing EUR rate and BTC close | FAILED | Data layer works for MT5 native keys and both missing-input tests pass. The headline sentence does not exist. The Bybit euro leg departs from "that day only" (gap 3). |
| SC-4 | PROOF-01: every gate goes RED, is restored from a byte backup, goes GREEN, recorded verbatim in the SUMMARY | VERIFIED for plans 01 to 12, with limits | See "PROOF-01 records". One e2e gate has never run; PR-UI gates do not exist yet. |

**Score:** 2/4 success criteria verified (1 uncertain, 1 failed; 1 plan truth present but behaviour-unverified).

### Plan-level truths (01 to 12)

The plan `must_haves` for 01 to 12 were checked by artifact and key-link verifiers (all pass), by reading the central code paths, and by the test files below. No plan-level truth was found false beyond the items listed here. Not every individual clause was re-proved.

- Price registry: one `load_unit_prices` per derive; EUR carry only inside `read_eur_rates`; a failed read raises.
- MT5 key-mode derive, holdings poll, nav marks and compose take their price from the registry; `PENDING_PR_B` is empty.
- Strategy-mode gate: a EUR strategy is refused before the currency compare and every write.
- `price_live_balance_stamped` refuses a series of another unit; `UsdSeriesConverter` and its TS twin drop a foreign unit; `build_switched_series` refuses a non-BTC coin.

### Required artifacts and key links

| Plans | Artifacts | Key links | Status |
|---|---|---|---|
| 01 to 12 | 36/36 | 23/23 | VERIFIED |
| 13 | 0/3 (patterns missing) | 1/2 | MISSING (not started) |
| 14 | 0/2 (files do not exist) | 0/2 | MISSING (not started) |

The native terminal fields (`native_unit`, `native_level`, `rate_usd`, `rate_day`) are written by the compose and have no reader yet (ORPHANED until plan 14).

### Data flow

| Output | Source | Status |
|---|---|---|
| Book curve, key terminals | per-key derive priced from `benchmark_prices` BTC closes or EUR fixings | FLOWING (fixtures) |
| Holdings euro rows and `price_basis` | `read_eur_rates` to `raw_payload.price_basis` to queries to `HoldingsTable` | FLOWING (fixtures) |
| `unpriced_native_keys[].input` | compose to `readPriceInput` to history line | FLOWING for history; dated EUR entry has no sentence |

### Behavioral spot-checks

| Command | Result |
|---|---|
| pytest: `test_fx02_mixed_book_oracle`, `test_native_price_census`, `test_fx03_eur_valuation`, `test_native_price_sources`, `test_native_to_usd` | 120 passed |
| pytest: `test_derive_allocator_equity_job`, `test_allocator_equity_native_unpriced`, `test_allocator_positions_non_ccxt`, `test_bybit_eur_anchor`, `test_mt5_derive_branch` | 469 passed |
| vitest: eur-dated, native-to-usd, literal pin, departed-history, native-balance, HoldingsTable, unpriced-account, display-sign (8 files) | 223 passed |
| In-memory compose with a null-anchor key and no realized terminal | key absent from all 5 days, entry `day_unknown`, book still trustworthy |

Probe scripts: none declared for this phase.

## PROOF-01 records

All twelve delivered SUMMARYs carry neuter records with the edit, the run, a RED line, a byte restore with a compare, and a GREEN result. Some (plans 01 and 06) are condensed and state one GREEN line for a group of neuters.

Re-performed by reading, not by editing source:

- N11-C, N11-C2 and N11-D: the RED figures (146,296.30, 206,296.30, 3,000,160,000) equal the hand arithmetic for an inverted rate and for EUR priced at a BTC close. The oracle asserts 214,000, so it bites.
- N6-A: a euro rate of 1.0 gives 8,000 against the asserted 8,084.2.
- N12-A: without the strategy gate an admitted EUR unit proceeds, so the refusal assertion must fail.
- N9-D: removing the `btc_close` filter puts the EUR label into the BTC sentence, which the test asserts against.

Limits:

- `e2e/profile-eur-key-axe.spec.ts` has no RED and no GREEN record.
- Plan 01 says two census arms had no separate RED; plan 07 later records one of them (`test_census_no_listed_site_vanished`). None was found for `test_census_pending_pr_b_only_shrinks`.
- N9-D's gate is one-sided (see gap 1).

## Requirements coverage

| Requirement | Plans | Status | Evidence |
|---|---|---|---|
| FX-02 | 01, 07, 08, 10, 11, 12, 14 | NEEDS HUMAN | Conversion verified in the data layer; on-screen AUM and S2 depend on 289 UI and plan 14 |
| FX-03 | 01 to 06, 09 | SATISFIED (fixtures only) | SC-2 |
| FX-06 | 05, 10, 13, 14 | BLOCKED | Headline sentence missing; Bybit euro-leg corner |

No orphaned requirement.

## Warnings (not counted as gaps)

- A native key with an interior price hole and a timed flow day has its segment terminals withheld, and the compose raises the blocking `key_inputs_mismatch` (tested in `test_allocator_equity_native_unpriced.py`). This is shipped BTC behaviour that EUR keys now inherit, and it cuts against SC-3's "never rebuilding" in that corner. For EUR it needs a hole longer than the carry limit in the stored fixings.
- On screen, a dated BTC key is named today only by the dated note (gap 1).
- `analytics-service/tests/conftest.py` changed both on this branch and on `origin/main` since the merge base. Rebase and re-run before opening PR-B.

## Anti-patterns

No added line in PR-A or PR-B carries TBD, FIXME, XXX, TODO or HACK. The review's six LOW items stay in `291-REVIEW-PRB.md`. The pre-existing Binance anchor defect is booked in TODOS as `[291-BINANCE-ANCHOR-USDT-ONLY]`.

## Human verification required

⭐ 2026-12-23: the founder confirmed A-1, A-2, A-4, A-5, A-6 and OI-1 as recommended ("291 yes", recorded in `291-CONTEXT.md`), so those six items in the frontmatter are answered. The gap about a Bybit key with a missing euro fixing was not put to him and stays open, so the status does not change. The sentence below is lineage.

See the frontmatter. Awaiting founder confirmation: **A-1, A-2, A-4, A-5, A-6 and UI-SPEC OI-1**. Also open: RESEARCH A2 (neither OKX nor Bybit reports a EUR account unit, so no exchange EUR account path was built) and RESEARCH A1 (whether those venues list EURC and EURI in balance totals is unmeasured).

## Not checked

- Full pytest and vitest suites, mypy, tsc, lint (left to CI).
- The e2e specs and any rendered UI.
- PROD or TEST data; venue API docs.
- Merge of this branch with the current `origin/main`.
- OKX derive handling of P&L booked in euros (outside the balance wording of SC-2).

## Gaps summary

The backend conversion is in place and its oracle holds. The phase goal is not met because nothing puts a missing-price day into the AUM headline, and a EUR key's missing latest-day rate is currently said nowhere on the page. Both close with Phase 289's UI merge followed by plans 13 and 14. One smaller question is separate from the UI: whether the Bybit euro leg may keep Phase 301's carry-or-drop behaviour instead of "that day only".

## Records update 2026-12-22 (after this report; status unchanged)

- PR-B is open as #1576 (head `1c432370f`) with 30 of 30 checks green. It is HELD: it merges only after 155.2 passes and after PR-UI is on `main`.
- The `e2e-seeded` job that lists `e2e/profile-eur-key-axe.spec.ts` is green on that head (324 passed, 9 skipped). Whether this spec was among the passed or the skipped was not read, so the item stays unverified.
- PR-UI (plans 13 and 14) is still not started; it waits for #1564. All three gaps stay open.

---

_Verifier: Claude (gsd-verifier)_
