---
phase: "291"
slug: "fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with"
status: secured
threats_open: 0
asvs_level: 1
created: "2026-12-22"
---

# Phase 291 — Security

Plans 01 to 12 audited 2026-12-22 at 805af0193 by gsd-security-auditor. Verdict: **SECURED**, 44 of
44 threats closed. Plans 13 and 14 (PR-UI) are not built, so their threats are not yet applicable
and this file must be extended when they land. Evidence is from reading code; one cited test file
(the price-read census) was run. No migration, grant or package change in either PR.

Python source is in `analytics-service/services/`, Python tests in `analytics-service/tests/`, web
code in `src/`.

## Threat Register

| ID | Component | Severity | Disposition | Evidence (code; pinning test) | Status |
|---|---|---|---|---|---|
| T-291-01 | Registry routing: EUR priced at a BTC close | high | mitigate | `load_unit_prices` maps BTC and EUR each to its own reader and raises on any other code; `price_live_balance_stamped` refuses a series of another unit. `test_native_price_sources.py::test_eur_balance_is_priced_from_the_stored_fixing_end_to_end`; `test_native_price_census.py` incl. the floors/registry invariant | CLOSED |
| T-291-02 | Inverted rate | high | mitigate | `usd = amount * price`; Python returns use `(1+r)*(P_d/P_prev)-1`, TS `(1+r)*(1+b)-1`. Oracle case `eur_orientation_is_usd_per_eur`, read by `test_native_to_usd.py` and `native-to-usd.test.ts` | CLOSED |
| T-291-03 | Carried rate stamped with the valuation day | medium | mitigate | `load_unit_prices` stamps `fx.fixing_date`, returned as `rate_day`. `test_christmas_carry_is_three_days_and_priced` | CLOSED |
| T-291-04 | Failed read treated as "no fixings" | medium | mitigate | The loader does not catch `FxFixingsReadError`; `read_stored_eur_rows` never returns `{}` on failure. `test_a_failed_eur_read_raises_never_empty` | CLOSED |
| T-291-05 | Raw EUR return weighted beside USD | high | mitigate | `UsdSeriesConverter.convert` drops other units; `convertNativeReturnsToUsd` returns `[]` when the price unit differs. `test_converter_drops_a_non_btc_series_and_never_reads_btc_for_it`; TS "a EUR series given untagged (BTC) closes is not priced at all" | CLOSED |
| T-291-06 | Euro spot balance at $1 or a venue ticker | high | mitigate | `_fetch_spot_rows`: ECB rate, `EUR_PEGGED` excluded from tickers, no rate gives a `price_gap` row. `test_fx03_eur_valuation.py` (rate arm, never-one arm); `test_eur_pegged_is_exactly_the_three_euro_codes`; `test_price_rule_euro_pegged_assets_are_not_stable_value` | CLOSED |
| T-291-07 | Failed rate read stored as gap rows | medium | mitigate | `_fetch_spot_rows` raises the transient error; `fetch_allocator_holdings` re-raises it unchanged on both spot reads. `test_spot_eur_read_failure_retries_and_writes_nothing` | CLOSED |
| T-291-08 | Venue or database text in `sync_error` or logs | low | mitigate | Fixed 56-character note; log carries venue name and exception class. `test_eur_read_failure_reaches_the_handler_as_the_rates_note` | CLOSED |
| T-291-09 | Malformed stored basis printed as a rate | medium | mitigate | `readPriceBasis` returns null for any other shape; `valueBasis` requires mark equal to rate. `price-basis.test.ts`; `HoldingsTable.test.tsx` rate-differs arm | CLOSED |
| T-291-10 | Whole `raw_payload` reaching the client | low | mitigate | `getMyAllocationDashboard` selects only `raw_payload->price_basis`, through the user client. `queries.my-allocation.test.ts` "selects the one JSON path price_basis" | CLOSED |
| T-291-11 | Basis claiming a conversion that did not happen | medium | mitigate | Euro sentence only from the stored basis; BTC sentence only when `unit === "BTC"`. `HoldingsTable.test.tsx` symbol and MT5 EUR arms | CLOSED |
| T-291-12 | OKX USD equity converted twice | high | mitigate | The OKX arms of `fetch_account_equity_and_upnl_usd` and `_fetch_current_equity` return `totalEq` before any euro logic. `test_okx_total_eq_is_not_converted_twice` | CLOSED |
| T-291-13 | Euro flow at 1.0 or a venue close | high | mitigate | `_resolve_ccxt_flow_price_index` removes `EUR_PEGGED` before OHLCV and CoinGecko; a day with no rate is left out and the valuer raises. `test_eur_pegged_flow_is_valued_at_its_days_ecb_rate`, `..._with_no_rate_refuses_by_name` | CLOSED |
| T-291-14 | Failed rate read hidden as an empty index | medium | mitigate | No catch around `read_eur_rates` in the resolver; the composite's generic arm re-raises. `test_eur_pegged_flow_read_failure_propagates` | CLOSED |
| T-291-15 | UTA cross-check re-priced at the ECB rate | medium | mitigate | `_read_bybit_uta_mark` calls `_price_wallet_totals` with no `euro_rate` (venue tickers). `test_uta_cross_check_still_uses_venue_tickers` | CLOSED |
| T-291-16 | Unknown token read as a known input | medium | mitigate | `readPriceInput` closed set: absent reads BTC, anything else is null. `queries.test.ts` input arms | CLOSED |
| T-291-17 | Key id, label or day in the reader log | low | mitigate | `readUnpricedNativeAccounts` unknown-input message is a count only. `queries.test.ts` | CLOSED |
| T-291-18 | Euro key told no BTC close is stored | medium | mitigate | `UnpricedAccountNote` dated filter requires `input === "btc_close"`. `AllocationDashboardV2.unpriced-account.test.tsx`; `AllocationDashboardV2.eur-dated.test.tsx` | CLOSED |
| T-291-19 | Euro leg at $1, or garbled quantity read as a smaller anchor | high | mitigate | `fetch_bybit_anchor_with_btc` uses the ECB rate only; a garbled quantity returns `(None, True)`; a euro coin priced at 0 is refused. `test_bybit_eur_anchor.py` | CLOSED |
| T-291-20 | Nightly basis mismatch for a healthy euro key | medium | mitigate | One `_BybitEurRateSource` value goes to the anchor and the mark. `test_bybit_mark_restates_euro_at_the_anchor_rate` | CLOSED |
| T-291-21 | Failed rate read stored as a refusal | medium | mitigate | Derive returns transient on `unreadable` before the mark read; composite raises `FxFixingsReadError`. `test_bybit_eur_rate_unreadable_fails_transient_before_the_mark` | CLOSED |
| T-291-22 | Anchor without its euro leg judged as capital | high | mitigate | `_eur_rate_unpriced` sits beside `_btc_close_unpriced` at all three ladder sites. `test_bybit_eur_rate_missing_is_not_capital_with_no_stored_mark` / `_with_a_stored_mark`; `test_no_euro_source_leaves_every_shipped_derive_unchanged` | CLOSED |
| T-291-23 | EUR MT5 key priced at a BTC close | critical | mitigate | One `load_unit_prices` call per derive; nav mark, `_persist_account_unit`, `_convert_native_key_to_usd`, flow instants and anchor all use `_unit_prices`. `test_key_mode_eur_anchor_is_priced_at_the_ecb_fixing` (BTC reader not awaited); census | CLOSED |
| T-291-24 | Carried rate stored with the valuation day | medium | mitigate | `_persist_account_unit` stores `rate_day`. Same test (stored date 2026-12-18) | CLOSED |
| T-291-25 | Level booked across an uncarried gap | high | mitigate | `_convert_native_key_to_usd` prices exact days only; the loader drops days with no rate. `test_key_mode_eur_interior_gap_names_the_days` | CLOSED |
| T-291-26 | Failed read stored as `native_unpriced` | medium | mitigate | Key mode returns transient with `_EUR_RATES_UNREADABLE_MESSAGE`. `test_key_mode_eur_rate_read_failure_is_transient` | CLOSED |
| T-291-27 | EUR MT5 holding valued at a BTC close | critical | mitigate | `_fetch_mt5_account_rows` uses `load_unit_prices` and `price_live_balance_stamped`. `test_mt5_poll_values_a_eur_account_at_the_ecb_rate` | CLOSED |
| T-291-28 | EUR account told no BTC close is stored | medium | mitigate | `MT5_EUR_NATIVE_UNPRICED_NOTE` for EUR. `test_mt5_poll_eur_without_a_fixing_is_left_out_by_name` | CLOSED |
| T-291-29 | Broker text in `sync_error` | low | mitigate | Fixed copy with two formatted dates. `test_mt5_eur_unpriced_note_fits_sixty_characters` | CLOSED |
| T-291-30 | EUR key told it was converted at a BTC close | medium | mitigate | `balanceSegment` EUR arm. `AllocatorExchangeManager.native-balance.test.tsx` | CLOSED |
| T-291-31 | EUR key told a BTC close is missing | medium | mitigate | `unavailableSentence` EUR arm and the dated filter. `departed-history.test.ts`; `eur-dated.test.tsx`. Bybit residual: see F2 | CLOSED |
| T-291-32 | Seeded e2e key left behind | low | mitigate | `e2e/profile-eur-key-axe.spec.ts` `afterAll` cleanup; seeding uses `getCleanupAdmin`, which refuses PROD | CLOSED |
| T-291-33 | EUR mark priced at a BTC price | high | mitigate | `build_mark_read` checks `PRICED_NATIVE_UNITS` and the series unit must match. `test_a_eur_account_is_never_priced_with_btc_prices` | CLOSED |
| T-291-34 | Stored mark overwritten | high | mitigate | `write_nav_mark` upsert with `ignore_duplicates=True` on key and day. `test_write_nav_mark_returns_the_first_row_both_times` | CLOSED |
| T-291-35 | Carried rate hidden in a mark | medium | mitigate | `price_day = nav_priced.rate_day`. `test_mt5_eur_mark_is_priced_at_the_mark_days_rate_and_stores_its_fixing_day` | CLOSED |
| T-291-36 | Unknown token stored as a cause | medium | mitigate | `compose_allocator_equity` raises on a token outside `PRICE_INPUT_TOKENS`. `test_unknown_input_token_is_refused` | CLOSED |
| T-291-37 | One missing rate puts the book in rebuilding | high | mitigate | The input only adds a field to that key's entry. `test_eur_missing_latest_rate_changes_that_key_and_day_only` | CLOSED |
| T-291-38 | Native level times rate disagrees with USD | medium | mitigate | Native fields copied only when `math.isclose` holds. `test_native_terminal_that_disagrees_is_dropped` | CLOSED |
| T-291-39 | Malformed `native_terminal` crashes the compose | medium | mitigate | `read_native_terminal` returns None on any defect; the job logs a count. `test_a_malformed_stored_native_terminal_reads_as_absent` | CLOSED |
| T-291-40 | Mixed book mis-summed | high | mitigate | Hand-typed oracle `test_mixed_book_usd_btc_eur_sums_by_hand` (214,000) | CLOSED |
| T-291-41 | EUR strategy priced at BTC closes in blends | critical | mitigate | Strategy gate refuses before the nav mark, `api_keys` update and series (the one earlier write, the server-clock reading, carries no currency or figure); `build_switched_series` refuses a coin outside `PRICED_SWITCH_COINS`; converter guards. `test_mt5_eur_strategy_is_refused_before_any_write`; `test_a_eur_switch_coin_refuses_before_any_close_is_read` | CLOSED |
| T-291-42 | EUR admitted with a consumer still on BTC | critical | mitigate | Floors and registry name the same units (equality test); `PENDING_PR_B` is empty; no `_admit_eur` helper remains; the floors row was committed after plans 07 to 11. Census | CLOSED |
| T-291-43 | Refusal test loosened | medium | mitigate | Rewrites keep GBP or ETH refused; the 291-12 SUMMARY "Rewritten tests" table lists them | CLOSED |
| T-291-SC (plans 01-12) | Package installs | high | mitigate | `package.json` changes the version only; no lockfile or requirements change; new imports are stdlib, existing dependencies or repo modules | CLOSED |
| T-291-44, -46, SC (plan 13) | AUM row and e2e seed | medium, high, high | mitigate | Plan not built (waits for PR #1564) | not yet applicable |
| T-291-45 (plan 13) | Another owner's label in the AUM line | low | accept | Plan not built; needs an accepted-risks entry here when it lands | not yet applicable |
| T-291-47, -48, -49, SC (plan 14) | S2 native-part reader | medium, medium, low, high | mitigate | Plan not built | not yet applicable |

## Unregistered findings (no threat covers them; none blocks)

- **F1 (low):** `_BybitEurRateSource.get` in `job_worker.py` adds a warning with `api_key_id` (the internal UUID) when a fixing is missing. It is deliberate, pinned by `test_bybit_eur_missing_fixing_warns_once_by_day_and_key`, and matches the shipped missing-BTC-close warning. It does miss your "no key ids in new log lines" criterion. Some shipped key-mode lines that already log the id are now reached by EUR keys too.
- **F2 (low, already in IN-05 and `deferred-items.md`):** a departed Bybit key left out for a missing ECB fixing is still told that no BTC close is stored. `unavailableSentence` reads an absent unit as BTC.
- **F3 (merge condition, from the PR-B review):** PR-B must not merge before PR-UI. `allocation.aum.incomplete` is on neither main nor this branch (checked at 805af0193 and main da6192af7). Without it, a EUR account left out of the latest total is named by no sentence.
- **F4 (info, not measured):** the EUR derive's rate window starts at the oldest broker deal day, and `rate_for_day` re-sorts the fixings for every day in it. A bogus very old deal time from the broker would cost extra CPU on the worker.
- **F5 (info):** on Binance, a failed EUR rate read during the mark read ends in the shipped `balance_error` refusal, not a transient retry as on Bybit. No amount is mispriced.

## Accepted Risks Log

No accepted risks for plans 01 to 12. T-291-45 (plan 13) needs an entry here when it lands.

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-22 | 44 (plans 01-12) | 44 | 0 | gsd-security-auditor |
