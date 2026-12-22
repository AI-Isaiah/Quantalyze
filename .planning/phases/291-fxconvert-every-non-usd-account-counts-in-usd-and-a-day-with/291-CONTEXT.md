# Phase 291: FXCONVERT — every non-USD account counts in USD, and a day without a price or rate is named incomplete - Context

**Gathered:** 2026-12-21
**Status:** Ready for planning
**Mode:** smart discuss run by the phase agent with no founder channel. Every question that would have gone to the founder took the recommended default, is recorded below as an ASSUMPTION, and is listed in the phase agent's report for the founder to confirm or override before the held PR merges.

<domain>
## Phase Boundary

Requirements FX-02, FX-03 and FX-06 only (ROADMAP Phase 291, four success criteria).

- **FX-02.** A non-USD MT5 or exchange account (EUR or BTC denominated) is converted to USD under P-14 and counts in AUM, performance and risk. EUR converts at the ECB fixing stored by Phase 290 (P-4), BTC at the stored daily BTC close. Conversion happens at derive time, in the existing native-to-USD path generalised from BTC to any priced unit. The carry lives only in the rate read (`services/fx_rates.py::read_eur_rates` / `rate_for_day`), never in the converter.
- **FX-03.** EUR fiat, EURC and EURI balances on exchanges are valued at the day's EUR rate, never $1, in the book and in holdings.
- **FX-06.** A day on which one key lacks a price or a rate is incomplete for that key and that day only, naming the key and the missing input. The AUM headline says so when the latest day is affected. The book never enters "rebuilding" (P-9).

Binding text (quoted, not paraphrased):
- P-3: "Per key, AUM = balance + unrealised PnL in USD, counted ONCE. Where a venue's equity field already includes unrealised PnL (MT5 equity, OKX `totalEq`, Bybit `totalEquity`), that field is used as it is."
- P-4: "EUR converts at the ECB reference fixing (`EXR.D.USD.EUR.SP00.A`), carried over weekends and TARGET holidays and stamped with its own fixing date. A day is incomplete only when no fixing is younger than about 4 days, or the fetch failed. Never a $1 fallback, never a silent drop."
- P-7: "Stored write-once NAV marks are not rewritten. The book names the date from which each new rule applies."
- P-9: "A missing price or FX rate for one key marks that day incomplete, naming the key. The AUM headline says so when the latest day is affected. It never puts the whole book into 'rebuilding'."
- P-12 (widened 2026-12-20, founder, "All MT5-moving changes wait"): "no change that moves any MT5 figure (AUM, holdings, performance, BTC or EUR conversion, annualisation) merges until 155.2 passes."
- P-13: EURR and the other Deribit- and Binance-specific holdings are out of v1.25.
- P-14: "every non-USD unit converts to USD (BTC at the stored daily BTC close, EUR under P-4)."
- 290 read rule (290-CONTEXT): the rate for day D is the newest stored fixing `f <= D` with `D - f <= 4` (`FX_MAX_CARRY_DAYS`), returned with `f`; otherwise the named `FX_RATE_MISSING`. Orientation: `close_price` 1.08 means EUR 1 = USD 1.08.
- 288 UI-SPEC (approved by the founder 2026-12-20): S1 `allocation.aum.incomplete` and `allocation.aum.incomplete-btc` (§Copywriting rows "Error state (incomplete latest day, …)"), S2 `not priced for {day}`, the extended `allocation.unpriced-history` line, and G8 (the S1 line replaces `allocation.unpriced-dated`).

Out of this phase: the USD/EUR toggle and the EUR-valued series (296, FX-08), the dated basis-change markers (296, FX-07), the holdings poll for USDT/USDC MT5 accounts and OKX inverse rows (292, FX-04/FX-05), EURR and any Deribit- or Binance-specific holding (P-13), the TypeScript twin of the EUR reader (296).

⭐ **Founder ruling, 2026-12-23: "291 yes"** (relayed by the main session). It accepts, as recommended, **A-1, A-2, A-4, A-5, A-6 and UI-SPEC OI-1**. What was put to him in plain words: euro accounts are converted at the ECB rate and appear in Holdings; the same small-balance limits apply, read as euros; a single strategy on a euro account still is not converted. A-6 was not among those plain words; as recommended it means PR-UI stays held under P-12 (R-5 below), so nothing is released by this ruling. ⛔ **Still open, not put to him:** what a Bybit key's day shows when a euro or BTC price is missing (`291-VERIFICATION.md` gaps). The other UI-SPEC items marked "founder to confirm" (OI-4, OI-6, OI-8 and OI-10 among them) also stay unconfirmed defaults.

PROD state at gather time (Supabase MCP, marker query first, read-only, 2026-12-21): `api_keys` holds MT5 keys with `account_currency` USD (8), BTC (2) and NULL (1), and OKX (5), Bybit (5), Deribit (9) with NULL. **No EUR-denominated key exists.** `allocator_holdings` holds **no** EUR, EURC, EURI, EURR or EURT row. `benchmark_prices` holds EUR fixings 1999-01-04..2026-12-18 (7161 rows, 290's backfill) and BTC 2023-04-25..2026-12-20. So FX-02's EUR half and FX-03 are fixture-verified only; no PROD figure can demonstrate them. The BTC half is live on two MT5 keys.

</domain>

<decisions>
## Implementation Decisions

### Conversion architecture (FX-02)
- One converter, generalised from BTC to a per-unit price series: the native-to-USD functions (`convert_native_returns_to_usd`, `convert_native_levels_to_usd`, `price_live_balance`, `UsdSeriesConverter`, and their TypeScript twin `src/lib/factsheet/native-to-usd.ts`) take the unit's own daily USD price series instead of an implicit BTC close series. The converter's honesty rules are unchanged: a day without a usable price is absent, never filled. — **Reversibility:** costly — the strategy-side blends, the MT5 poll and the allocator derive all call these, and the shared oracle `tests/fixtures/native_to_usd_oracle.json` binds Python and TypeScript to one contract. Rationale: ROADMAP goal ("the existing native-to-USD path generalised from BTC to any priced unit") and Rule 7 (one convention, no second converter).
- The EUR price series fed to the converter is built from 290's dense reader (`read_eur_rates`): a calendar day with an `FxRate` gets that rate, a day mapped to `FX_RATE_MISSING` gets no entry. So the 4-day carry lives in the reader and the converter's "every calendar day in [prev, cur] needs a price" rule stays as it is. BTC keeps `read_btc_closes`. — **Reversibility:** costly — same contract as above; it is the line between 290 and 291.
- A per-unit price-source registry (unit code → loader) replaces every place that assumes "native unit == BTC". A unit with no registered source is refused by name exactly as today (`AccountCurrencyUnsupported` → `native_unit` omission), so a GBP or CHF account keeps today's named skip. The planner MUST census every BTC-hardcoded branch first (the advisor's point: a EUR row in `_NATIVE_FLOORS` alone would price EUR at the BTC close); the census is a plan-01 deliverable with a test that fails if any native-unit consumer still reads BTC closes for a non-BTC unit.
- EUR joins `account_unit._NATIVE_FLOORS` as a native unit. **ASSUMPTION A-1 (founder default taken):** the EUR row uses the USD row's numbers read as euros (`dust_nav=100.0`, `material_equity=100.0`, `residual_abs_tol=1.00` EUR). The BTC row's numbers were founder numbers (D-24); none exists for EUR. EUR and USD are within about 10% of each other, so the same number keeps the same meaning. — **Reversibility:** reversible in code, but it decides which small EUR accounts are dust, so it is the founder's to confirm.
- A live EUR balance (the MT5 anchor and the holdings row) is priced like a live BTC balance (D-17): at the rate the read rule gives the latest COMPLETED UTC day, stored with that rate's own fixing date. No live intraday FX quote is introduced. — **Reversibility:** costly — `api_keys.account_balance_usdt_close_date` and the holdings rows store the pricing day; changing the rule later changes stored stamps.
- OKX `totalEq`, Bybit `totalEquity` and every other venue field that is already USD are never converted (P-3). An oracle test pins that an OKX account holding EUR fiat or EURC has the same anchor and NAV before and after this phase (SC-1's "not converted twice").
- **Census (2026-12-21, read-only, every file:line in the phase agent's notes; the planner re-runs it).** Every native-unit helper takes a `unit` and ignores it, pricing with BTC closes: Python `native_to_usd.py` (all four functions, `UsdSeriesConverter`), `allocator_positions._fetch_mt5_account_rows` (`if unit.native:` → `read_btc_closes` → `price_live_balance`, no BTC-code check: the most direct mis-pricing), `job_worker` (`_BTC_PRICED_UNIT` gates, `_persist_account_unit`, the key-mode classify arm, the anchor), `nav_marks.PRICED_NATIVE_UNIT`, `unit_switch.PRICED_SWITCH_COINS`; TypeScript `native-to-usd.ts` (BTC seven-day calendar), `queries.ts::getMyAllocationDashboard` (the book glance converts native keys with BTC closes), and BTC-worded copy in `degrade-warnings.ts` (`A-WAIT-CLOSE`, `allocation.unpriced-dated`, `allocation.unpriced-history`), `departed-history.ts`, `AllocatorExchangeManager.tsx`, `HoldingsTable.tsx` ("stored daily {unit} close" is wrong for EUR). The three gates that keep EUR away from BTC pricing today are the explicit `== "BTC"` checks, the `AccountCurrencyUnsupported` refusal and the MT5 poll skip; adding the floors row removes the second and third, so every key-mode consumer must take its price from the registry in the same change. Tests that pin today's EUR refusal (e.g. `test_account_unit.py::test_well_formed_unknown_code_is_unsupported_with_its_code`, `test_derive_allocator_equity_job.py::test_key_mode_a_non_btc_native_code_is_never_priced_with_btc_closes`, `test_allocator_positions_non_ccxt.py::test_mt5_non_usd_currency_skips_honestly`, `test_nav_marks_reads.py` refusals) are rewritten to EUR-converts and keep a non-priced code (e.g. GBP) refused.
- **No migration is expected.** `api_keys.account_currency`, `allocator_holdings.quantity_unit` and `api_key_nav_marks.native_unit` are shape CHECKs (`^[A-Z]{2,10}$`), not allow-lists; `strategy_analytics.data_quality_flags.native_unit` has no CHECK (the `native_to_usd.py` comment claiming one is stale). If one turns out to be needed, V-3 applies.
- **Exchange accounts "denominated in EUR or BTC".** The OKX unit-switch key mode (BTC unit) is already converted (`unit_switch_series`); it moves onto the generalised converter with byte-identical output. Whether OKX or Bybit can report an account in EUR at all is checked against the OKX v5 and Bybit v5 docs at research time (standing founder rule: MT5/OKX work reads the venue API docs). If neither venue has a EUR account unit, the phase says so and builds no exchange-EUR account path; FX-03 still covers EUR balances held inside a USD-valued exchange account.

### Strategy side
- **ASSUMPTION A-2 (founder default taken; revised after the 2026-12-21 census):** a EUR account in STRATEGY mode stays refused by name exactly as today (`job_worker` strategy-mode `AccountCurrencyUnsupported` arm: "Returns in {code} are not supported yet"), even after EUR gains a `_NATIVE_FLOORS` row. The census found that admitting EUR in strategy mode would reach every blend (`strategy_matching`, `routers/portfolio.py` analytics/optimizer/bridge/verify, `routers/simulator.py`, `routers/match.py`) and every TypeScript USD view (`fetch-and-build-payload.ts::buildUsdView`, `queries.ts::getOwnCapitalStrategies`, `api/strategies/[id]/returns`, `scenario-share`), all of which read BTC closes for any native unit. FX-02 is about the BOOK (AUM, the book's performance and risk), so 291 converts KEY-mode (allocator book) accounts and keeps the strategy refusal, guarded by a test that a EUR strategy never reaches a blend. The generalised converter still serves every caller, and BTC strategies are unchanged. A EUR strategy (factsheet, blends) is booked as follow-up work, not built here. — **Reversibility:** costly — opening strategy mode later is additive; opening it now without converting every blend would weight a raw EUR return beside USD (the D-18 defect).

### Incomplete days (FX-06)
- The book's handling of a key-day without a price or rate is the shipped BTC mechanism, generalised by input: after its last priced day the key exits by name (T1, the departed-key exit); an interior hole splits the key into segments (I2); nothing priced at all is a NULL anchor `native_unpriced`. A carried level is never booked and the book stays trustworthy (never "rebuilding"). — **Reversibility:** costly — the compose payload contract (`unpriced_native_keys`) is read by the dashboard; Phase 164.6.6.2.1 measured T1 and I2 (M3 = STALE-CARRY) for BTC and the same arithmetic holds for any unit.
- The payload names the missing INPUT per key and day: each `unpriced_native_keys` entry gains an `input` field, `"eur_rate"` or `"btc_close"` (or the unit code; planner's choice of token, closed set), additive so a payload written before 291 still reads as BTC. — **Reversibility:** costly — a stored payload field that the TypeScript reader and the 289 UI read.
- The AUM headline line renders only when the curve's LAST day is incomplete for at least one key, with `allocation.aum.incomplete` (EUR rate) and `allocation.aum.incomplete-btc` (BTC close), EUR first when both, naming each key (288 UI-SPEC S1, G8). `{N}` in the EUR sentence is `FX_MAX_CARRY_DAYS` read by symbol, never retyped. An interior incomplete day is named by the extended `allocation.unpriced-history` line. A key incomplete on the latest day stays in S2 with Capital `—` and amber `not priced for {day}`; it is never in "Not in AUM".
- **Gated on 289's UI.** `AumRow`, `AumByStrategyTable`, `NotInAumList` and the 289 degrade-registry entries exist only on the unpushed `phase-289-bookaum` branch. The 291 UI plan builds on them after 289's UI PR merges to main; it never duplicates them. The backend payload and its TypeScript reader are built against main and do not wait. If 289's UI has not merged when the UI plan's wave comes, that plan stops and the phase reports it (expected verification `gaps_found` on SC-3's headline half, the way 292 recorded its 289 gate).

### FX-03 — euro balances on exchanges
- EUR (fiat), EURC and EURI on an exchange are valued at the EUR rate (1 EURC = 1 EURI = 1 EUR), at the day the price rule names: a live read at the latest completed UTC day's rate under the read rule, a history day at that day's rate. Never $1, never the venue's `{asset}/USDT` ticker. A day with no rate is a named price gap (the shipped `price_gap` row), never $0. — **Reversibility:** costly — stored holdings rows carry the mark; a different source later means rows priced two ways.
- Today's behaviour (census 2026-12-21): no exchange path values EUR, EURC or EURI at $1. The spot poll asks for the venue's `{asset}/USDT` ticker (a market price, or a named gap with no `last`); `equity_reconstruction._price_wallet_totals` does the same (an unpriced asset undercounts the anchor); `equity_reconstruction.attach_funding` skips an EUR funding row (no EUR in `_USD_QUOTE_CURRENCIES`); `ccxt_flows` prices a EUR flow from OHLCV `{ccy}/USDT`, then the token cache, then CoinGecko (no `eur`/`eurc` id override), or fails loud; sFOX skips it as unpriced; `allocated_capital` needs a dense mark or raises. Only EURR is $1 (`USD_FAMILY`), and EURR is out (P-13). So the RED test for SC-2 pins "valued at the EUR rate", which today's ticker/gap/skip paths fail; the wording "never as $1" is satisfied today and stays satisfied. Measured per path again at plan time before the RED test is chosen (spot poll `_fetch_spot_rows`, `ccxt_flows`, `equity_reconstruction`, `allocated_capital`, `external_flows`). The test that "fails first on today's code" pins the path that is actually wrong today, by name.
- EURR stays where it is (`USD_FAMILY`, $1): P-13 moves EURR to a later milestone and P-5 binds nothing in v1.25; 292 keeps EURR on the MT5 `MT5_NON_USD_NOTE` skip for the same reason. Not made worse, not fixed here.
- The book side of FX-03: where the book reads a venue's USD equity (OKX `totalEq`, Bybit `totalEquity`) the venue already valued the euro balance and P-3 keeps that field as it is. Where the book values per-currency balances itself (equity reconstruction, flows), a euro balance or flow is valued at the EUR rate.

### Shipping and the 155.2 freeze (P-12)
- **ASSUMPTION A-3 (founder default taken): two backend PRs plus a UI PR, split by whether they move an MT5 figure.**
  - PR-A (not held): the converter generalisation with BTC byte-identical (proved by the shared oracle and the existing BTC tests unchanged), the per-unit price registry, the EUR price source, FX-03 on exchanges, the `input` field in the payload, and the TypeScript reader. It moves no displayed MT5 figure: no EUR MT5 account exists on PROD and the BTC output is byte-identical.
  - PR-B (HELD until 155.2 passes): EUR admitted as an MT5 account unit (the `_NATIVE_FLOORS` row, the MT5 poll and derive paths, the anchor) and any change to the BTC MT5 key's incomplete-day behaviour. Opened with CI green bound to its head SHA, the hold stated in its body.
  - PR-UI (after 289's UI merges): the S1/S2 lines. Held too if it ships with PR-B's EUR MT5 copy reachable; otherwise not held.
  - If research shows PR-A cannot be BTC byte-identical, everything moves into the held PR and the report says why.
- 292 KEYHOLDINGS edits the same MT5 poll skip condition, the spot-row dict and the `price_rule` docstring. Whichever of 291 PR-B and 292 merges second rebases; `MT5_PAR_VALUED_CODES` stays exactly as 292 defines it.
- **ASSUMPTION A-4:** the MT5 holdings poll values a EUR account at the EUR rate (one row, `quantity_unit = 'EUR'`), replacing the "USD conversion isn't supported yet" skip for EUR only; otherwise the dashboard would keep a skip note that is no longer true. It is in PR-B (held).

### Past days (P-7)
- No stored NAV mark is rewritten: native marks stay in their native unit and conversion happens at derive time on every compose, as it does for BTC. Dating the rule change on the book (`counted in USD from {date}`, S5 markers) is 296's FX-07; 291 adds no stored rule-change date. — **Reversibility:** costly — P-7 is a founder ruling.


### Post-research rulings (phase agent, 2026-12-21; each is a founder question in the report)
- **R-1 S1 grouping.** The compose writes each entry's own day (the key's `unpriced_close_day`), which can differ from the As-of day and between keys (RESEARCH OI-7 answer). The S1 line groups entries by (input, day), EUR first, one sentence per group. Supersedes UI-SPEC OI-7's "pin day == curve[last].date".
- **R-2 Native terminal fields** (level, unit, USD-per-unit rate, rate date on each 289 terminal) ship in PR-B for BTC and EUR alike, so the two PROD BTC keys' stored payload bytes do not change in the not-held PR-A.
- **R-3 The `input` field** is written present-only for a non-BTC entry; an entry without it reads as BTC (BTC payloads stay byte-identical).
- **R-4 Bybit derive anchor (FX-03 "in the book").** **ASSUMPTION A-5:** EUR, EURC and EURI join the Bybit derive anchor at the ECB rate (today they are left out, which undercounts the book); the Bybit UTA mark cross-check (`_read_bybit_uta_mark`) keeps venue tickers, because it compares against Bybit's own `usdValue` within 0.5% and an ECB price could re-trigger `uta_wallet_mismatch`. PROD holds no euro balance, so no current figure moves.
- **R-5 G8 and P-12.** ⛔ **CORRECTED 2026-12-21 (phase agent, advisor review; the first wording is kept below as lineage).** PR-UI opens **HELD** under P-12. The ROADMAP's Phase 291 "155.2 freeze" line says "FX-02 (named by P-12) and the BTC incomplete-day marker move MT5 figures", and G8 changes what prints for the two PROD BTC MT5 keys on an incomplete day; a wrong "held" costs a wait, a wrong "not held" merges on green. Lifting the hold for PR-UI is a founder question (**ASSUMPTION A-6 inverted: held by default**). Lineage, superseded: "Moving the BTC incomplete sentence from the dated note into the headline changes where a sentence prints, not any MT5 number, so PR-UI is NOT held under P-12 on that account."
- **Decision-coverage gate (plan-phase 13a), recorded override.** `check.decision-coverage-plan` answered `could-not-parse`: this CONTEXT is in the smart-discuss form, whose decisions carry no `D-NN` ids by design, and the parser was triggered by prose citations of older ids (D-17, D-18, D-24). The plan checker verified A-1..A-6 and R-1..R-8 are represented in the plans. Treated as not applicable, not as a pass.
- **R-6 Carried rates in write-once marks (RESEARCH A5).** P-4 rules the carry; a mark priced at a carried fixing stores that fixing's own date (`price_day` / `account_balance_usdt_close_date`), so the carry is visible. No same-business-day requirement is added.
- **R-7 Dust for a native key** is judged in USD after pricing (`_anchor_basis`), so 289's `$100` line is right for a EUR key; UI-SPEC OI-8 is superseded.
- **R-8 Merge order:** PR-A, then PR-UI (after 289's UI merges), then PR-B (held). PR-B pins that a EUR key never shows the "no BTC close" sentence.
- A-2 is kept by an explicit strategy-mode gate in PR-B (the `AccountCurrencyUnsupported` arm alone stops refusing once EUR has floors), plus a guard in `unit_switch_series`; `tests/test_mt5_derive_branch.py`'s EUR refusal test stays green unchanged.

### Decided autonomously
- [Conversion] Q: "Where does the per-unit price registry live?" → Selected: "a pure leaf next to `native_to_usd.py` (unit code → async loader), injected the way `UsdSeriesConverter` takes `load_closes`" — internal module, no stored shape.
- [Conversion] Q: "EUR price series shape for the converter" → Selected: "a pandas Series of USD per EUR keyed by calendar day, built from `read_eur_rates`, with FX_RATE_MISSING days absent" — internal data shape, rebuilt each request.
- [Conversion] Q: "Read window for EUR rates in a derive" → Selected: "the key's first return day through the latest completed UTC day; `read_eur_rates` already reads 4 days earlier for the carry" — query window only.
- [Tests] Q: "Test approach" → Selected: "extend `tests/fixtures/native_to_usd_oracle.json` with EUR cases read by both runtimes (weekend carry, Good Friday–Easter Monday carry, 5-day gap absent, orientation 1.08); pytest from `analytics-service/`; a mixed book USD + BTC + EUR oracle summing by hand; the OKX totalEq no-double-conversion oracle; PROOF-01 neuters recorded verbatim" — tests only.
- [Incomplete] Q: "Token for the missing input" → Selected: "a closed set in the compose module, read by the TypeScript reader by name" — additive payload field, a pre-291 payload reads as BTC.
- [Shipping] Q: "Annualisation of a EUR MT5 key" → Selected: "unchanged: MT5 is traditional (252) under the house rule; a currency is not an asset class" — no code path changes.

### Claude's Discretion
- Module, function and token names; how the BTC census is pinned; plan count and wave order within the split above.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `analytics-service/services/native_to_usd.py`: the BTC converter (returns, levels, live balance, `UsdSeriesConverter`), pure, with the shared oracle.
- `analytics-service/services/fx_rates.py`: `read_eur_rates(first_day, last_day)` (dense, carry inside), `rate_for_day`, `FX_RATE_MISSING`, `FX_MAX_CARRY_DAYS`, `FxFixingsReadError` (a failed read raises; never an empty "no fixings").
- `analytics-service/services/account_unit.py`: `classify_account_currency`, `_NATIVE_FLOORS` (BTC only), `AccountCurrencyUnsupported`.
- `analytics-service/services/allocator_equity_compose.py`: `NativeKeyInputs`, the T1 / I2 / NULL-anchor `native_unpriced` mechanisms, `payload["unpriced_native_keys"]`, 289's `key_terminals`, `key_omissions`, `KEY_OMISSION_REASONS`, `aum_basis`.
- `analytics-service/services/allocator_positions.py`: `_fetch_spot_rows` (ticker `{asset}/USDT`, `price_gap` rows), `_fetch_mt5_account_rows` (BTC native valuation at the stored close, `MT5_NON_USD_NOTE` skip), `persist_native_unpriced_marker`.
- `analytics-service/services/price_rule.py`: the one price rule (stable value 1.0, named gaps).
- `src/lib/factsheet/native-to-usd.ts`, `src/lib/factsheet/returns-unit.ts`: the TypeScript twin and the unit regex.

### Established Patterns
- A day that cannot be priced is absent, never filled; a carry lives only in the rate reader.
- An omission is named in the payload (benign flag plus a list without amounts), never silent and never a degrade reason that flips the book to untrustworthy.
- Python and TypeScript share one oracle JSON (D-23).
- CI mypy strict on analytics-service; pytest only from `analytics-service/`; PROOF-01 neuter, RED, byte-backup restore, GREEN, recorded verbatim.

### Integration Points
- The allocator derive in `services/job_worker.py` (key_inputs writer, anchors, `price_live_balance` call, `account_balance_usdt_close_date`).
- The strategy-side blends that hold a `UsdSeriesConverter` (portfolio analytics, optimizer, bridge, simulator, match).
- The dashboard reader of `unpriced_native_keys` (`unpricedNativeAccounts`) and the degrade registry `src/lib/degrade-warnings.ts`; after 289's UI merges, `AumRow` and `AumByStrategyTable`.
- DB CHECKs on `data_quality_flags.native_unit` and `allocator_holdings.quantity_unit`: a shape check needs no migration, an allow-list needs one (V-3: migration-reviewer and rls-policy-auditor clean before merge, timestamp after PROD's latest).

</code_context>

<specifics>
## Specific Ideas

- Orientation pin carried from 290: EUR 100,000 at 1.08 is USD 108,000; one inversion gives 92,593.
- A EUR MT5 leg's USD return moves with EUR/USD on a day its EUR P&L is 0 (PITFALLS checklist).
- The coming holidays measured in STACK.md: 25–27 Dec 2026 carries the 24 Dec fixing (3 days, within the limit); Good Friday–Easter Monday carries Thursday's (4 days). A 5-day gap is incomplete.
- UI-SPEC mockup: `Mar 15, 2027 is incomplete: the AUM leaves out MT5 — EUR account for that day, because no ECB fixing from that day or the 4 days before it is stored. It is priced once an ECB fixing for that day is stored.`

</specifics>

<deferred>
## Deferred Ideas

- EURR at the EUR rate with a depeg warning (P-5): a later milestone (P-13).
- The EUR display toggle, the EUR-valued series and the TypeScript EUR reader: Phase 296.
- Dated basis-change markers for the new conversion rule: Phase 296 (FX-07).
- Other ECB currencies (GBP, CHF MT5 accounts): one more series key and price-registry entry when a founder account needs one.

</deferred>
