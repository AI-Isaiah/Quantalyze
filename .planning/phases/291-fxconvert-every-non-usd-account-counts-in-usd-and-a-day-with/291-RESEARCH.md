# Phase 291: FXCONVERT - Research

**Researched:** 2026-12-21
**Domain:** Python analytics worker (native-unit to USD conversion, price registry, allocator holdings poll, allocator-book compose) plus the TypeScript twin and reader
**Confidence:** HIGH on the code census and mechanics (every site read this session); MEDIUM on venue behaviour (doc silence is not evidence)

Worktree: `/Users/<user>/claude-projects/quantalyze-291`, branch `phase-291-fxconvert`, one commit behind `origin/main` (see Correction C-1). Every path below is under it unless it says 289 or 292.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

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

### Decided autonomously
- [Conversion] Q: "Where does the per-unit price registry live?" → Selected: "a pure leaf next to `native_to_usd.py` (unit code → async loader), injected the way `UsdSeriesConverter` takes `load_closes`" — internal module, no stored shape.
- [Conversion] Q: "EUR price series shape for the converter" → Selected: "a pandas Series of USD per EUR keyed by calendar day, built from `read_eur_rates`, with FX_RATE_MISSING days absent" — internal data shape, rebuilt each request.
- [Conversion] Q: "Read window for EUR rates in a derive" → Selected: "the key's first return day through the latest completed UTC day; `read_eur_rates` already reads 4 days earlier for the carry" — query window only.
- [Tests] Q: "Test approach" → Selected: "extend `tests/fixtures/native_to_usd_oracle.json` with EUR cases read by both runtimes (weekend carry, Good Friday–Easter Monday carry, 5-day gap absent, orientation 1.08); pytest from `analytics-service/`; a mixed book USD + BTC + EUR oracle summing by hand; the OKX totalEq no-double-conversion oracle; PROOF-01 neuters recorded verbatim" — tests only.
- [Incomplete] Q: "Token for the missing input" → Selected: "a closed set in the compose module, read by the TypeScript reader by name" — additive payload field, a pre-291 payload reads as BTC.
- [Shipping] Q: "Annualisation of a EUR MT5 key" → Selected: "unchanged: MT5 is traditional (252) under the house rule; a currency is not an asset class" — no code path changes.

### Claude's Discretion
- Module, function and token names; how the BTC census is pinned; plan count and wave order within the split above.

### Deferred Ideas (OUT OF SCOPE)

- EURR at the EUR rate with a depeg warning (P-5): a later milestone (P-13).
- The EUR display toggle, the EUR-valued series and the TypeScript EUR reader: Phase 296.
- Dated basis-change markers for the new conversion rule: Phase 296 (FX-07).
- Other ECB currencies (GBP, CHF MT5 accounts): one more series key and price-registry entry when a founder account needs one.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FX-02 | A non-USD MT5 or exchange account (EUR or BTC denominated) is converted to USD under P-14 and counts in AUM, performance and risk | The converter already takes a price series and ignores the unit (§ Q1); the work is the registry, the routing of 14 key-mode sites, the strategy-mode refusal that disappears with the floors row, the fixing-date channel, and the venue-doc finding that no exchange EUR account unit is read (§ Q3) |
| FX-03 | EUR fiat, EURC and EURI on exchanges are valued at the EUR rate, never $1 | Measured per path with a pasted probe (§ Q3): the spot poll values EURC at the venue ticker and EUR/EURI as named gaps; `_price_wallet_totals` and the flow price index likewise; RED test chosen |
| FX-06 | A day with a missing price or rate is incomplete for that key and that day only, naming the key and the input | T1/I2/NULL-anchor are unit-agnostic already; only the `input` token, the unit thread (`NativeKeyInputs` drops it) and the TS reader are new (§ Q4); OI-7 answered from compose (§ Q4) |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- **PROOF-01 / V-2:** every gate a requirement relies on is neutered, seen RED with its named arm, restored from a byte backup (`cp` back, `cmp`), seen GREEN; the neuter edit, command, RED line and GREEN line are recorded verbatim in the plan SUMMARY. Never `git checkout`/`restore`/`stash` on uncommitted work.
- **mypy strict is a CI gate on the worker:** `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, run with cwd `analytics-service` (`.github/workflows/ci.yml:4855`). `pytest` only from `analytics-service/`; never `importlib.reload` in tests. Always `grep -a`.
- **Migration lane V-3:** none expected (§ Q7). If one appears: its own PR, `migration-reviewer` and `rls-policy-auditor` clean before merge, PROD auto-applies on merge. The CLI in this checkout is linked to PROD: never `supabase db push` or `db reset --linked`.
- **CHANGELOG discipline:** every ship writes an entry before the push, in the `chore(release): vX.Y.Z.B` commit with `VERSION` and `package.json` byte-equal; never `npm version`; never write the CI-skip tokens in a commit or PR text; the ship branch changes nothing under `.planning`.
- **`TODOS.md` holds open work only;** a ship deletes the entries it closes and names them in the CHANGELOG.
- **DESIGN.md governs UI:** the rate reads `1 EUR = 1.1000 USD` beside its fixing date (UI-SPEC C9/OI-1).
- **Banned packages:** none touched; no package is added.
- **GSD:** never hand-dispatch `gsd-*` agents; run `/gsd-execute-phase 291`; hand-edit ROADMAP/STATE or `git diff` after every handler.
- **MT5 freeze (P-12 widened 2026-12-20):** no change that moves an MT5 figure merges until 155.2 passes.
- **Standing founder rules that bind this research:** OKX/MT5 work reads the venue API docs (done, § Q3); no AI attribution trailers; PROD reads via MCP only; no secrets, PROD ids or home paths in tracked text (this file names none).

## Summary

The converter does not need new arithmetic. `convert_native_returns_to_usd`, `convert_native_levels_to_usd` and `price_live_balance` already take a price `pd.Series` and ignore `unit` (`analytics-service/services/native_to_usd.py:107-151`, `154-195`, `213-245`). Pointed at a dense EUR series they price EUR with the same rule (every calendar day in `[prev, cur]` needs a price, a gap day is absent). So BTC output is byte-identical by construction, provided the BTC call sites keep reading `read_btc_closes()` and the converter bodies are not edited. The real 291 work is routing and refusal: (1) a registry that hands each unit its own series, (2) 14 key-mode sites in `job_worker.py`, `allocator_positions.py`, `nav_marks.py` that gate on `== "BTC"` or on `unit.native` and read BTC closes, (3) the refusal that disappears the moment EUR joins `_NATIVE_FLOORS`, (4) a channel for the fixing's own date, which a float series drops, and (5) the FX-03 valuation of EUR/EURC/EURI where the book prices per-currency balances itself.

Three findings change the plan. **First, the strategy-mode refusal is not a separate arm: it is the `except AccountCurrencyUnsupported` branch** (`job_worker.py:11203-11240`), and it stops firing the moment EUR gets a floors row. Without a new explicit gate, a EUR strategy derive proceeds, stamps `native_unit: "EUR"` (`job_worker.py:14844-14845`) and every BTC-priced blend and TS view prices it at BTC closes. The existing test `tests/test_mt5_derive_branch.py::test_unsupported_currency_fails_permanent_naming_the_code[EUR]` is the A-2 pin and must stay green unchanged. **Second, the worktree is one commit behind `origin/main`:** 292 PR-A merged (OKX spot rows now carry `quantity_unit`, `nativeValueBasis` is gated on venue `mt5` and `mark !== 1`), so UI-SPEC C8 and "spot rows gain no `quantity_unit`" are stale; rebase is step 0. **Third, "byte-identical" must be defined narrowly:** adding `input` to every BTC entry or native fields to every BTC terminal changes the stored bytes of the two PROD BTC MT5 keys' payloads and breaks equality tests. Write `input` present-only for non-BTC and put the BTC terminal native fields in PR-B.

FX-03 was measured with a pasted probe (§ Q3). Today no path values EUR-family balances at $1. The spot poll prices EURC at the venue ticker `last` and EUR/EURI as named `price_gap` rows (mark 0.0). `_price_wallet_totals` prices the same way, and a flow in EURC with no injected price refuses by name. The RED test is therefore "EURC held with a venue ticker of 1.05 and an ECB rate of 1.0842 must read 1.0842", which fails on today's code, plus "no rate means a named gap, never 1.0".

**Primary recommendation:** ship PR-A as leaf work only (registry module, converter docstrings and the stamped live-pricing twin, BTC-only guards in `UsdSeriesConverter`/`unit_switch_series`, FX-03 on the spot poll, reconstruct anchor and flow index, present-only `input` reader on the TS side, oracle EUR cases), leaving every BTC key-mode call site physically untouched; put the floors row, the strategy-mode gate, all job_worker/poll/nav_marks routing, the native terminal fields and the `input` writer in held PR-B; PR-UI after 289's UI merges.

## Corrections to CONTEXT and UI-SPEC (measured this session)

| # | Premise | Measured | Consequence |
|---|---------|----------|-------------|
| C-1 | Worktree equals main | `git log HEAD..origin/main` lists `c5be5b98e v0.133.162.13 — Phase 292 KEYHOLDINGS PR-A: OKX inverse positions valued in USD, quantity in its coin (#1557)` [VERIFIED: git log, this session]. It edits `allocator_positions.py` (`_fetch_spot_rows` spot-row dict now builds `spot_row` and sets `quantity_unit` for OKX via `unit_code_or_none(asset)`), `price_rule.py` docstring, and `HoldingsTable.tsx::nativeValueBasis` (`if (h.venue.trim().toLowerCase() !== "mt5") return null;` and `mark === 1` returns null) | Rebase onto `origin/main` is wave 0. UI-SPEC C8 ("A spot row carries no `quantity_unit`") and S6 ("Spot rows gain no `quantity_unit`") are stale for OKX. The EUR holdings basis for exchange rows cannot ride the shipped `nativeValueBasis` (venue-gated to MT5); it keys on a stored fixing-day marker, as UI-SPEC OI-5 already says, and the venue gate must admit euro rows |
| C-2 | Census: `test_nav_marks_reads.py` refusals | The EUR refusals are `tests/test_nav_marks_reads.py:168-172` (`native_unit="EUR"` with BTC closes returns `"native_unit"`) and `:364` (`currency: "EUR"` key-mode refuses `native_unit`); `tests/test_nav_marks_writer.py:401` pins `nm.PRICED_NATIVE_UNIT == jw._BTC_PRICED_UNIT` [VERIFIED: sed reads] | Both files are in the rewrite census (§ Q7) |
| C-3 | The strategy refusal is a distinct code arm | It is the same `except AccountCurrencyUnsupported` that key mode also uses (`job_worker.py:11203-11240`, `if is_key_mode: ... else: ... "Returns in {_unsupported.code} are not supported yet, so no metric is computed."`). Adding EUR to `_NATIVE_FLOORS` makes `classify_account_currency("EUR")` return a native unit (`account_unit.py:115-117`) and the arm never runs | PR-B needs an explicit strategy-mode gate (§ Q1, hazard H-1) |
| C-4 | UI-SPEC OI-8: a EUR key's `.dust` line should print `€100` | For a native key the anchor is priced to USD first and judged against `DUST_NAV_FLOOR` in dollars: `_anchor_basis = _live_priced[0]` then `abs(_anchor_basis) <= DUST_NAV_FLOOR` → `dust` (`job_worker.py:13582-13620`; comment at `13557-13560`: "dust, non-positive and non-finite are judged in DOLLARS") | The omission reason `dust` is a USD rule for BTC and EUR keys alike; 289's `$100` line is correct. OI-8's default (`€100`) would print a wrong threshold. The EUR floors row (A-1) governs only the native NAV/TWR engine (denominators, settle wait), not this verdict |
| C-5 | CONTEXT: 301 booked / unpushed | `fetch_bybit_anchor_with_btc` and `_BybitBtcCloseSource` are on this branch (`git log` shows `67a89f9d1 v0.133.162.11 — Phase 301 UTAMARK ... its BTC counts in the anchor at the stored daily close (#1558)`) | The Bybit derive anchor is "stable sum plus BTC at the stored close" (`exchange.py:4399-4464`): a euro coin is outside it today (§ Q3) |
| C-6 | UI-SPEC: four native fields "BTC arm in PR-A" | Writing them changes the stored `key_terminals` of the two PROD BTC keys and breaks equality tests | Recommend PR-B for both arms (§ Q8, Open Question 2) |

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| EUR/BTC price series per unit, carry | API / Backend (analytics worker: `fx_rates.read_eur_rates`, `benchmark.read_btc_closes`, new registry) | Database / Storage (`benchmark_prices`) | The carry lives only in the reader (P-4); converters stay pure |
| Native to USD conversion, live-balance pricing, anchor, flows | API / Backend (`native_to_usd.py`, `job_worker` key-mode derive) | — | Derive time, never display time (P-7) |
| Incomplete-day naming (T1/I2/NULL anchor, `input` token) | API / Backend (`allocator_equity_compose.py`, derive epilogue) | Database (`allocator_equity_derived` payload jsonb) | Writer names the missing input; reader never infers it |
| EUR-family valuation on exchanges (holdings, wallet, flows) | API / Backend (`allocator_positions`, `equity_reconstruction`, `job_worker` flow index) | Database (`allocator_holdings.raw_payload`) | Worker prices at poll/derive time and stamps the fixing day |
| Payload reader, copy registry, S1/S2/S6/S9 text | Frontend Server (SSR: `queries.ts`, `degrade-warnings.ts`, components) | Browser (render only) | Stored fields only; a client clock is never read |
| TS twin of the converter | Frontend Server (`src/lib/factsheet/native-to-usd.ts`) | — | Strategy surfaces stay BTC (A-2); the twin shares the oracle |

## Standard Stack

No package is added. [VERIFIED: UI-SPEC "No package is added"; this research proposes none.]

### Core (existing, reused)
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| pandas | 3.0.1 [VERIFIED: `python3 -c "import pandas"` this session] | Price and return series | The converter's existing type; pandas 3 index resolution means every key is normalised with `Timestamp.normalize()` as `_usable_closes` already does (`native_to_usd.py:93-104`) |
| pytest | 9.0.2 [VERIFIED: same probe] | Worker tests; `97 passed` on `tests/test_native_to_usd.py tests/test_account_unit.py` this session | House runner |
| mypy | 2.0.0 [VERIFIED: `mypy --version`] | CI strict gate | `pyproject.toml` `[tool.mypy] strict = true` |
| vitest | repo version | TS tests | `npm ci` required: `node_modules` is absent in this worktree [VERIFIED: `ls`] |

### Supporting (existing modules, reused as-is)
`services/fx_rates.py` (`read_eur_rates`, `FxRate`, `FX_RATE_MISSING`, `FX_MAX_CARRY_DAYS`, `FxFixingsReadError`), `services/price_rule.py` (`usable_price`, `is_stable_value`), `tests/fx_fakes.py::FakeFxStore` (seeds `benchmark_prices` EUR rows for reader tests).

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| New `UnitPrices` carrier plus registry module | A bare `pd.Series` per unit and a side dict for fixing days | A bare series cannot carry the fixing date; the carrier keeps `price_live_balance`'s old signature as a thin wrapper, which is what keeps BTC byte-identical |
| Writing `input` on every entry | Present-only for non-BTC | Present-only keeps every BTC payload byte-identical and matches the house "ADDITIVE and present-only" voice (`job_worker.py:13777-13795`); explicit-on-all is the founder's call under OI-9 |

**Installation:** none. **Version verification:** not applicable (no new package).

## Package Legitimacy Audit

No external package is installed or recommended by this phase. Packages removed due to `[SLOP]`: none. Packages flagged `[SUS]`: none. The `gsd-tools query package-legitimacy check` gate was not run because there is nothing to check.

## Architecture Patterns

### System Architecture Diagram

```
 benchmark_prices (symbol BTC, symbol EUR)
        |                                  |
 read_btc_closes()                 read_eur_rates(first, last)
 (Series, all stored)              (dense dict day -> FxRate|None, carry <= FX_MAX_CARRY_DAYS inside)
        |                                  |
        +---------> price registry <-------+      unit code -> PriceSource{input token, async load}
                          |                        no entry => AccountCurrencyUnsupported-style refusal by name
                          v
                  UnitPrices{unit, series[day]->USD per unit, stamp_day[day]->fixing/close date}
                          |
   +----------------------+-------------------------------+----------------------------+
   v                      v                               v                            v
 MT5 key-mode derive   MT5 holdings poll           nav_marks.build_mark_read     exchange EUR-family (FX-03)
 job_worker            _fetch_mt5_account_rows     (write-once mark, price_day)  _fetch_spot_rows, wallet, flow index
 convert_native_*      price_live_balance_stamped                                     |
   |  levels, returns, flows, anchor                                                  v
   v                                                                    allocator_holdings.raw_payload{fixing_day}
 key_inputs row: unpriced_days, segment_terminals, unpriced_close_day, native_unit, [PR-B: native_terminal]
   |
   v
 compose_allocator_equity  --T1 / I2 / NULL anchor--> payload.unpriced_native_keys[{api_key_id, day, [hole_days], [input]}]
   |                                                  payload.key_terminals[...][PR-B: native fields]
   v
 readUnpricedNativeAccounts (TS)  -> UnpricedNativeAccount{kind, day, input}  -> [PR-UI] S1 line, S2 row, history line
```

### Recommended Project Structure
```
analytics-service/services/
  native_to_usd.py          # converters unchanged in math; param rename btc_closes->prices; new price_live_balance_stamped
  native_price_sources.py   # NEW leaf-adjacent: UnitPrices, PriceSource registry, PRICE_READ_ERRORS, eur loader
  account_unit.py           # PR-B: EUR row; stays a leaf
  closed_sets.py            # EUR_PEGGED = frozenset({"EUR","EURC","EURI"}); is_stable_value untouched
analytics-service/tests/
  test_native_price_sources.py, test_fx03_eur_valuation.py, test_native_price_census.py (new)
  fixtures/native_to_usd_oracle.json   # + EUR cases read by both runtimes
src/lib/queries.ts          # UnpricedNativeAccount gains input; readUnpricedNativeAccounts reads it
src/lib/fx-carry.ts (name free)  # TS constant pinned to FX_MAX_CARRY_DAYS by a raw-read test
```

### Q1. The generalisation, call site by call site

**The converter math needs no change.** The four functions take a price `pd.Series` named `btc_closes` and never look at `unit` except `unit is None`. [VERIFIED: `native_to_usd.py:118-121`, `173-176`, `233-234`.] Verbatim, the honesty rule the EUR series rides on: `# Every calendar day in [prev, cur] must hold a usable close: both` / `# endpoints are closes and no day between them is missing.` (`native_to_usd.py:137-138`). The dense EUR series gives every weekend day a carried rate, so the rule holds unchanged.

**Design (names are the planner's):**

```python
# services/native_price_sources.py
@dataclass(frozen=True)
class UnitPrices:
    unit: str                              # "BTC" | "EUR"
    series: pd.Series                      # USD per 1 unit, UTC-midnight index, usable days only
    stamp_day: Mapping[pd.Timestamp, date] # the day each price is stamped with: a BTC close = the day itself; EUR = FxRate.fixing_date

PRICE_INPUT_BY_UNIT: Final = {"BTC": "btc_close", "EUR": "eur_rate"}   # the closed set; token also read by TS

async def load_unit_prices(unit: str, first_day: date, last_day: date) -> UnitPrices | None: ...
# BTC: read_btc_closes(), window ignored, None when nothing usable (raises BtcClosesReadError on a failed read)
# EUR: read_eur_rates(first_day, last_day), keep days whose value is an FxRate; raises FxFixingsReadError on a failed read
PRICE_READ_ERRORS: Final = (BtcClosesReadError, FxFixingsReadError)
```

`native_to_usd.price_live_balance` keeps its signature and returns `(usd, day)` exactly as today (`native_to_usd.py:213-245`); add `price_live_balance_stamped(amount, unit, prices: UnitPrices, now) -> PricedBalance(usd, day, rate, rate_day) | None` beside it. Reason: `latest_completed_close_day` is yesterday (`native_to_usd.py:198-210`), but for EUR on a Sunday or Monday the rate is Friday's, and DESIGN.md says a rate is always shown with its own fixing date. A float series drops `FxRate.fixing_date` (`fx_rates.py:100-106`), so without `stamp_day` the key card would print "at the ECB fixing of Sunday". `api_keys.account_balance_usdt_close_date` takes `rate_day` for EUR, `day` for BTC (identical value for BTC, so BTC stays byte-identical). `api_key_nav_marks.price_day` has no CHECK tying it to `mark_day` (`baseline.sql:14634`, `14643`: `"api_key_nav_marks_price_day_chk" CHECK ((("price_day" IS NULL) OR ("native_unit" IS NOT NULL)))`), so for EUR it stores the fixing day; `nav_marks.py:30-32` documents "that day as `price_day`" as the mark day for BTC, which is also the close day, so the docstring needs one added clause for EUR.

**Every site, and PR placement** (all `[VERIFIED: file:line]` read this session; symbol names are the stable handle):

| # | Site | Today | Change | PR |
|---|------|-------|--------|----|
| 1 | `account_unit.py:50-61` `_NATIVE_FLOORS` | `"BTC": UnitFloors(dust_nav=1e-7, material_equity=0.0001, residual_abs_tol=1e-6)` only | add `"EUR": UnitFloors(dust_nav=100.0, material_equity=100.0, residual_abs_tol=1.00)` (A-1). Update the "Exactly one so far" comment and `tests/test_account_unit.py:89` | B |
| 2 | `job_worker.py:544` `_BTC_PRICED_UNIT` and gates at `10563`, `11317`, `11352`, `8918-8947`, `13582-13590` | `unit.code == _BTC_PRICED_UNIT` | replace each by a registry lookup `price_source_for(code)`; rename `_btc_closes` to `_unit_prices`. Strategy mode keeps BTC-only (see next row) | B |
| 3 | strategy-mode gate | `except AccountCurrencyUnsupported` at `job_worker.py:11203-11240` refuses non-key-mode EUR; stops firing with site 1 | add after classification: `if not is_key_mode and _mt5_unit.native and _mt5_unit.code != _BTC_PRICED_UNIT:` same `_stamp_strategy_analytics_failed("Returns in {code} are not supported yet, so no metric is computed.")` and the same `DispatchResult(... error_kind="permanent")`. **RED test is the existing `tests/test_mt5_derive_branch.py:2475-2490` `[EUR]` param, unchanged** | B |
| 4 | `job_worker.py:11317-11348` closes read | `read_btc_closes()` once, `BtcClosesReadError` → transient FAILED in key mode | `await load_unit_prices(code, first_deal_day - 1, latest_completed_day)`; `except PRICE_READ_ERRORS` → same transient FAILED; add an EUR twin of `_MT5_BTC_CLOSES_UNREADABLE_MESSAGE` (`job_worker.py:518`), also listed in `test_mt5_derive_branch.py:2640-2660` classifier census | B |
| 5 | `_persist_account_unit` `job_worker.py:10549-10580` | `price_live_balance(...) if unit.code == _BTC_PRICED_UNIT else None` | `price_live_balance_stamped`; write `rate_day` into `account_balance_usdt_close_date` | B |
| 6 | `_convert_native_key_to_usd` `job_worker.py:6369` | takes `closes` series, generic | pass `UnitPrices.series`; no change to the body. Docstring says "close"; leave | B |
| 7 | flow instants `job_worker.py:11598-11617` | `_close_by_day = _usable_closes(_btc_closes)`; `_own_close` (flow day) and `_prior_close` (day-1) | read the same two lookups from `_unit_prices.series`. EUR equivalent: both are the carried rate of that calendar day, so a Saturday flow and its prior-day amount take Friday's rate | B |
| 8 | anchor `job_worker.py:13582-13590` | `price_live_balance(float(equity), _mt5_unit.code ..., _btc_closes, _utc_now())`; `_unpriced_close_day = latest_completed_close_day(...)` when `None` | stamped variant; the same `native_unpriced` null-anchor ladder at `13591-13620` | B |
| 9 | marks `job_worker.py:8917-8947`, `nav_marks.py:80`, `306`, `334`, `344` | `PRICED_NATIVE_UNIT = "BTC"`; `native_unit != PRICED_NATIVE_UNIT` → `"native_unit"` | `PRICED_NATIVE_UNITS` from the registry; `build_mark_read(..., unit_prices=)`; `price_day` = `rate_day`. Rewrite `tests/test_nav_marks_reads.py:168-172`, `:364` and `tests/test_nav_marks_writer.py:401` | B |
| 10 | `allocator_positions.py:1286` skip and `:1404-1440` | `if ccy != "USD" and not unit.native:` skip; `if unit.native: ... read_btc_closes()` with **no BTC-code check** | EUR passes the skip as `unit.native`, so 291 does **not** edit line 1286 (292 PR-B edits it for USDT/USDC); route the `:1404` block through the registry; EUR twin of `MT5_NATIVE_UNPRICED_NOTE` (`:165`, 60-char pin) and `MT5_BTC_CLOSES_UNREADABLE_NOTE` (`:195`) | B |
| 11 | `unit_switch.py:79` `PRICED_SWITCH_COINS = frozenset({"BTC"})` and `unit_switch_series.py:260` | `classify_account_currency(switch.coin)` then `unit.native` → prices with `closes` | `PRICED_SWITCH_COINS` gates first (`unit_switch.py:322`), but after site 1 `classify("EUR")` returns native; add `if unit.code not in PRICED_SWITCH_COINS: return "coin_without_price_source"` in `unit_switch_series.py` as defence in depth. OKX unit-switch stays BTC, output byte-identical | A |
| 12 | `UsdSeriesConverter` `native_to_usd.py:270-331`, constructed at `routers/portfolio.py:858, 1922, 2223, 2765`, `routers/simulator.py:350`, `services/strategy_matching.py:138` | `convert` prices any unit in `units_by_id` with the one loader | give it `unit="BTC"` (default) and drop-and-name any series whose unit differs, logged like the existing "no priced interval" drop. Callers pass nothing new | A |
| 13 | TS twin `src/lib/factsheet/native-to-usd.ts:47-58` | signature `(series, unit, btc: Pick<BtcCloses,"prices"|"dropped"> | null)` | rename the third parameter's type to `UnitPrices` (same shape); strategy callers (`queries.ts:2506`, `6443`, `6558`, `fetch-and-build-payload.ts`, `usd-view.ts`, `resolve-series.ts`, `scenario-share`, `api/strategies/[id]/returns`) keep passing BTC and add `unit === "BTC"` routing: any other unit returns `[]` (never priced at BTC). All of these read `strategy_analytics.data_quality_flags.native_unit`, which A-2 keeps BTC-only [VERIFIED: `queries.ts:6425-6445`, `6495-6512`] | A |
| 14 | the other `classify_account_currency` callers | `mt5_read.py:216` (floors for the history wait: EUR correctly gets its floors), `allocator_positions.py` poll, `job_worker.py:1029` and the derive, `scripts/mt5offset_dry_run.py:159` | list them in the census test as gates, not three | A (test) |

**Which stay BTC-only (A-2):** `UsdSeriesConverter` consumers (blends), `unit_switch`/`unit_switch_series`, the TS strategy views, `_BybitBtcCloseSource` and `fetch_bybit_anchor_with_btc` (301). They are guarded, not generalised.

**How BTC output stays byte-identical (the PR-A "not held" condition):** PR-A edits no converter body and no BTC key-mode call site. The BTC proof is (a) `tests/test_native_to_usd.py` and the 14 existing oracle cases unchanged, (b) the existing key-mode BTC derive tests (`tests/test_derive_allocator_equity_job.py`, `tests/test_mt5_derive_branch.py`, `tests/test_nav_marks_*`) green with zero edits, (c) a new test that renames nothing observable: `price_live_balance` and `price_live_balance_stamped` agree on `(usd, day)` for BTC across a table of days. Anything in PR-A that rewrites a job_worker BTC branch breaks the claim, so those edits are PR-B (the registry routing is only meaningful once EUR is admitted anyway).

**Census deliverable (plan 01), a test that can fail:** `tests/test_native_price_census.py` scans `services/` and `routers/` source for `read_btc_closes(`, `UsdSeriesConverter(`, `price_live_balance(` and `_usable_closes(` call sites and compares them with a checked-in allow-list by symbol (each allowed site named with why it is BTC-only or registry-routed). A new, unlisted site fails. A second behavioural test feeds each consumer a EUR unit with BTC closes available and asserts BTC closes are never read (the `reader.assert_not_awaited()` idiom already used at `tests/test_derive_allocator_equity_job.py:3585-3600`).

### Q2. EUR rates into the converter; live-balance day; flows

- **Series build.** `read_eur_rates(first_day, last_day)` returns one key per calendar day, `None` where no fixing is within 4 days, and reads `FX_MAX_CARRY_DAYS` earlier so a range that starts on a weekend still carries (`fx_rates.py:472-491`; `FX_MAX_CARRY_DAYS: Final = 4` at `fx_rates.py:50`). Build `UnitPrices` with `{Timestamp(d): r.rate for d, r in dense.items() if r is not None}` and `stamp_day = {Timestamp(d): r.fixing_date ...}`. `read_eur_rates` raises `ValueError` if `last_day < first_day`; a key whose first deal day is after the latest completed day needs a guard.
- **Window.** `first_day` = the earliest deal's UTC day minus one (the deals are already read before the unit is classified, `job_worker.py:11160` region, so the earliest day is known), `last_day` = `latest_completed_close_day(now)`. One read per derive, as BTC has.
- **Weekend / Monday live-balance day (D-17).** `price_live_balance` prices at `latest_completed_close_day(now)` = the previous UTC day (`native_to_usd.py:198-210`). On a Monday that is Sunday; the dense series gives Sunday Friday's rate (2 days old), `rate_day` = Friday. For Christmas 2026: the Thursday 24 Dec fixing carries to Sunday 27 Dec (3 days) and Monday 28 Dec has its own fixing [VERIFIED: weekday arithmetic this session]; the Good Friday to Easter Monday gap of 2027 (Thursday 25 Mar to Monday 29 Mar) is exactly 4 days, within the limit; a 5-day gap is `None`.
- **Interior hole and tail.** `_convert_native_key_to_usd` treats a day after `last_close_day` as the live tail (priced through the anchor), not an unpriced hole (`job_worker.py:6425-6437`). With a dense EUR series `last_close_day` is the last day with a rate, so a stale ECB tail behaves exactly as a stale BTC tail: T1 if the live rate is missing, I2 if a >4-day gap is interior.
- **Flows.** Native key flows are `amount x close(flow UTC day)` with the day's own close, and the instant that falls inside the previous day's mark takes `close(day - 1)` (`job_worker.py:11598-11617`, quoted symbols `_own_close`, `_prior_close`). For EUR both lookups read the dense series, so a Saturday flow is priced at Friday's fixing and its prior-day twin at Friday's too. A flow on a day with no rate is not persisted and its day is named in `unpriced_days` (`job_worker.py:6445-6455`).
- **Late-fixing hazard (write-once marks).** The refresh job runs at 00:20Z (`vercel.json`: `{ "path": "/api/cron/refresh-fx", "schedule": "20 0 * * *" }`) before the 00:40Z derive [CITED: 290-CONTEXT]. Its 2xx test is only "newest stored fixing is at most 4 days older than yesterday" [CITED: 290-CONTEXT:35], so one missed business-day fixing is silently carried and no alarm fires. `api_key_nav_marks` is write-once (`baseline.sql:14653`), so a mark priced on a carried Friday rate for a Monday whose fixing lands later keeps the stale rate while a later derive re-prices the series at Monday's fixing. Store `price_day = rate_day` so the mark is auditable, and log it as Assumption A5; the founder rule P-4 accepts carry stamped with its own date.

### Q3. FX-03 and the venue docs

**Measured with a probe** (`python3` with mock exchanges, `PYTHONPATH=.`, run from `analytics-service/`, this session, output pasted verbatim):

```
SPOT EURC mark 1.05 value 1050.0 gap None
SPOT EUR mark 0.0 value 0.0 gap True
SPOT EURI mark 0.0 value 0.0 gap True
SPOT USDT mark 1.0 value 10.0 gap None
WALLET total 1060.0 partial ['EUR']
FLOW okx REFUSES: ccxt okx flow row id='1': no same-UTC-day (2026-01-01) price for non-stable 'EURC' in the injected price index
FLOW with index okx [ExternalFlow(utc_day_iso='2026-01-01', usd_signed=1050.0, currency='USD', quantity=None)]
```

(Inputs: EURC 1000 with a venue ticker `last` of 1.05, EUR 500 and EURI 200 with no ticker, USDT 10; wallet EURC 1000, EUR 500, USDT 10; one EURC deposit of 1000 with an empty price index, then with an index of 1.05.) So today: the spot poll prices EURC at the venue ticker, and EUR/EURI as named `price_gap` rows (mark 0.0, never $1); `_price_wallet_totals` prices EURC at the ticker and puts EUR in the partial (unpriced) set; a EURC flow refuses by name unless the injected index holds a price. **Nothing values EUR-family at $1; nothing values it at the ECB rate.**

| Path | File / symbol | Today | FX-03 action | PR |
|------|---------------|-------|--------------|----|
| Spot holdings poll | `allocator_positions.py::_fetch_spot_rows` (`need_tickers` at `:750`, branch `:797`) | `{asset}/USDT` ticker, or named gap | EUR_PEGGED assets (`EUR`, `EURC`, `EURI`) skip the ticker; mark = `read_eur_rates(day, day)` rate for `latest_completed_close_day(now)`; rate `None` keeps the named gap (`price_gap`, mark 0.0); `FxFixingsReadError` raises `AllocatorHoldingsSyncTransientError` with a ≤60-char copy ("Couldn't read EUR rates — sync will retry automatically." is 56 characters); stamp `raw_payload["price_basis"] = {unit, rate, fixing_day}` | A |
| Reconstruct anchor wallet | `equity_reconstruction.py::_price_wallet_totals` called at `:692` (`_fetch_current_equity`) | ticker | optional `eur_rate` argument, value at the rate; an unpriced EUR asset stays in the partial set | A |
| **Bybit UTA mark cross-check** | same function called at `:1076` (`_read_bybit_uta_mark`) | compares our wallet with Bybit's per-coin `usdValue` sum inside `max(1.0, 0.005 x wallet)` (`:437-438`) → `uta_wallet_mismatch` | **leave on the venue ticker.** It is a venue-vs-venue consistency check, not a valuation; the valued figure is `totalEquity` (P-3). Pricing EURC at the ECB rate there can trip the 0.5% band when the market price differs from the fixing | — |
| Bybit derive anchor | `exchange.py::fetch_bybit_anchor_with_btc` (`:4399-4464`): stable sum plus BTC at the stored close; other coins "stay out" | euro coins are outside the anchor | optional: a second reader (`eur_rate_reader`) adds EUR-pegged quantity x rate, like `btc_close_reader`. Founder-visible scope question (Open Question 3); not required by SC-2's holdings half | A (optional) |
| Flow price index | `job_worker.py::_resolve_ccxt_flow_price_index` (`:4629-4730`): OHLCV `{ccy}/USDT`, then cached prices, then CoinGecko with id `ccy.lower()` | venue ticker history | for EUR_PEGGED currencies fill `price_index[(day, ccy)]` from `read_eur_rates`, skipping OHLCV and CoinGecko; a day with no rate is left out so `ccxt_rows_to_dated_flows` refuses by name (never 1.0, `ccxt_flows.py:276-292`) | A |
| OKX transfer rows | `okx_transfer_flows.py` | a non-USD transfer refuses `okx_transfer_non_usd` (named) | leave the named refusal; not $1 | — |
| `attach_funding` | `equity_reconstruction.py:1561-1580` | skips a non-USD-quote funding row with a warning | leave; no venue pays funding in EUR | — |
| sFOX | `allocator_positions.py::_fetch_sfox_balance_rows` | non-`STABLECOINS` asset skipped and named | leave (dark venue, zero stored keys); named skip is not $1 | — |
| `allocated_capital.py:400-470` | Deribit native ledger | needs a dense mark or raises | Deribit-specific, out (P-13) | — |

**The RED test (fails first on today's code), by name:** `tests/test_fx03_eur_valuation.py::test_spot_eur_pegged_balance_is_valued_at_the_ecb_rate`. Setup: a mock `bybit` exchange holding EURC 1000, EUR 500, EURI 200, USDT 10; `fetch_tickers` returns `{"EURC/USDT": {"last": 1.05}}`; `read_eur_rates` patched to `FxRate(1.0842, date(2026, 12, 18))` for the latest completed day. Assert: EURC, EUR and EURI rows have `mark_price == 1.0842`, `value_usd == qty x 1.0842`, `raw_payload["price_basis"]["fixing_day"] == "2026-12-18"`; the USDT row is untouched at 1.0; and `fetch_tickers` was never asked for a EUR-family symbol. On today's code EURC reads 1.05 and EUR/EURI read 0.0 (the probe above). Companion arms: **no rate** gives `price_gap` True, mark 0.0, never 1.0 (this is the "never as $1" gate and it must be able to fail: the neuter replaces the gap with 1.0); **read failure** raises the transient error, never an empty "no fixings".

**Venue docs (standing founder rule), what the docs say and what they do not:**
- OKX Get balance: `totalEq` "Total account assets denominated in `USD`"; `details.eqUsd` "Equity in `USD` of currency"; `details.cashBal` "Cash balance" [CITED: okx.com/docs-v5/en/#trading-account-rest-api-get-balance, fetched this session]. The page names EUR only inside the Get instruments example (`BTC-EUR`), not in Get balance.
- Bybit Wallet Balance: `totalEquity` "Account total equity (USD): ∑Asset Equity By USD value of each asset"; `coin[].usdValue` "USD value of coin"; `totalWalletBalance` "Account wallet balance (USD)..." [CITED: bybit-exchange.github.io/docs/v5/account/wallet-balance, fetched this session].
- **Conclusion, resting on the positive fact:** the equity fields this system reads (`totalEq`, `totalEquity`, and MT5's `account_info().equity`) are stated in USD (OKX, Bybit) or in the deposit currency (MT5), so no exchange EUR account unit is read, and no exchange-EUR account path is built. That neither doc describes an account-currency setting is silence, not proof that none exists: `[ASSUMED]` (A2). FX-03 covers EUR-family balances held inside a USD-valued account.
- **No-double-conversion oracle (SC-1):** `fetch_account_equity_and_upnl_usd(exchange, "okx")` returns `(totalEq, ...)` straight from `row.get("totalEq")` (`exchange.py:4554-4620`; the docstring says `totalEq` "is OKX's own marked-to-USD account equity"). Test: a raw OKX balance with `details` containing a EUR and a EURC entry (each with `eqUsd`) and `totalEq` set; assert the anchor equals `totalEq` exactly, `read_eur_rates` is never awaited (spy), and `build_mark_read` for the OKX mark returns the same NAV as before. Neuter: add an EUR-pegged conversion inside `fetch_okx_total_equity_and_upl_usd`.

### Q4. FX-06: `input`, T1, I2, the reader, OI-7

- **The mechanism is already unit-agnostic.** `compose_allocator_equity` has no BTC literal in executable code (`BTC` appears only in comments, `allocator_equity_compose.py:70-92`, `564-606`). T1 = `unpriced_close_day_by_key` plus `departed_end_by_key`; I2 = `unpriced_days_by_key` plus `segment_terminals_by_key` (`:823-880`); NULL anchor = reason `native_unpriced` in `KEY_OMISSION_REASONS` (`:96`, `_NATIVE_UNPRICED_REASON = "native_unpriced"` at `:86`). `read_native_key_inputs` validates `native_unit` as a non-empty string only (`:162-205`).
- **What is new.** (1) `NativeKeyInputs` (`:129-143`) drops the unit: it holds `priced_through`, `unpriced_close_day`, `unpriced_days`, `segment_terminals`. Add `native_unit: str | None = None` last (additive; positional constructions still work). (2) The job collects `unpriced_input_by_key` at the two read sites (`job_worker.py:21853` counted keys, `:21744` departed keys; source keys at `:21783` too) and passes it to `compose_allocator_equity` (call at `:22749`). (3) The compose adds `"input"` to each entry it builds at `:1206-1230`, from `PRICE_INPUT_BY_UNIT[unit]`, **present-only when the input is not `btc_close`**. Phase 256 OKX unit-switch keys carry `unpriced_days` with no `native_unit` (`:162-176` comment) and Bybit 301 `native_unpriced` keys carry no native fields (`job_worker.py:13599-13606`); both default to `btc_close` and write nothing, which is correct (a BTC close is what is missing). (4) A malformed native field leaves the key `whole` (`day_unknown`), whose sentence `allocation.unpriced-whole` is input-neutral (UI-SPEC C1), so no input is needed there.
- **TS reader.** `readUnpricedNativeAccounts` (`queries.ts:4370-4425`) classifies each entry into `dated | whole | history` via `classifyUnpricedEntry` and keeps one fact per key, `dated` beating `whole` beating `history` (`strongerUnpricedFact`). `UnpricedNativeAccount` (`:4310-4314`) gains `input: "eur_rate" | "btc_close"` on `dated` and `history`. A closed-set reader: absent reads `btc_close`; a token outside the set keeps the S2 row but yields no per-input sentence and logs by name (UI-SPEC OI-6). A key has exactly one native unit, so one input per key; no cross-input collision inside a key.
- **OI-7 answered from the compose code (`allocator_equity_compose.py:1201-1232`).** An entry's `day` is `unpriced_close_day.get(k)`, i.e. the key's own missing live-balance day recorded at its last derive, **not** `curve[last].date`. The entry exists only when the key is `native_unpriced` whole, or `k in departed_present` **and** the key's last equity day precedes `last_curve_day` (`max(str(d) for d in held.equity.index) < last_curve_day`). So: (a) the entry day **can** differ from the As-of day (a key whose row was derived the day before another key's), (b) two keys of the same input **can** carry different days in one payload, (c) a book whose only key is incomplete gets no entry because there is no curve day to leave it out of. UI-SPEC's "pin `day == curve[last].date`" would fail on (a). Recommended default (a planner call that returns to the founder as Open Question 1): the TS builder groups dated entries by `(input, day)` and renders one `allocation.aum.incomplete*` sentence per group, EUR groups first, ascending day; in the normal case that is one sentence per input, as 288 shows. The shipped `allocation.unpriced-dated` already groups by day (`degrade-warnings.ts:530-545`, `a.groups.forEach`), so the precedent exists.
- **Tests for SC-3.** Missing EUR rate: a key-mode EUR derive with a >4-day interior fixing gap yields `unpriced_days` and a `segment_terminals` entry, and the compose yields `hole_days`, `is_trustworthy` True, no `DROPPED_KEY`, never a "rebuilding"-class degrade reason. Missing BTC close: the existing cases (`tests/test_allocator_equity_native_unpriced.py`) stay. "That key and that day only": the other keys' per-day levels are byte-equal with and without the hole.

### Q5. 289's branch: what PR-UI builds on

Read at `phase-289-bookaum` (worktree `/Users/<user>/claude-projects/quantalyze-289`, `19c546cd0 docs(289): UI PR review clean after the round 4 fix`; UI-SPEC read `41a2a2413`). 289's backend merged (#1555, `ship/289-bookaum-backend`); its UI is **not** on `origin/main` and no PR is open [VERIFIED: `git ls-tree origin/main` finds none of `AumByStrategyTable`, `aum-breakdown`, `NotInAumList`; `gh pr list --state open` shows none for 289].

- **`AumRow`** (private, `GlancePanel.tsx` branch lines 130-205): a `div` grid `grid-cols-1 gap-y-1 ... @lg:grid-cols-[1fr_auto]`, the AUM `<p data-testid="glance-aum" aria-describedby={stamp !== "" ? stampId : undefined}>`, a stamp `<p id={stampId}>`, then one `line` `<p>` chosen by precedence refused caption, partial line, `ONE_STRATEGY_LINE`, `STRATEGY_COUNT_LINE`. PR-UI adds the amber incomplete `<p>` after it and extends `aria-describedby` to the stamp id and the incomplete line's id. `GlancePanelProps` gains the unpriced list (today it receives `aum`, `derivedCurveComputedAt`, `strategyRows`).
- **`AumByStrategyTable`**: `keyLine2(key: KeyLineSource, feeds)` builds `[venueLabel(key.exchange), unit, "feeds ..."]` joined by ` · `, where `KeyLineSource = { id; exchange; account_currency? }`. PR-UI extends it with the native segment `{€amount} at 1 EUR = {rate} USD, ECB fixing of {day}` / `{amount} BTC at {$price}, daily BTC close of {day}`. The `not priced` row is already built (`r.incompleteDay`, `DegradeLine id="allocation.aum-by-strategy.not-priced"`, Capital sr-only text) from `buildStrategyRows` over every `kind === "dated"` unpriced entry whatever its input (`aum-breakdown.ts`), so a EUR dated entry reaches it with no code change.
- **`KeyTerminal`** (`src/lib/aum-breakdown.ts`): `{ apiKeyId; levelUsd; pricedThrough; readingDay; basis }`, read by `readKeyTerminals`, which makes the whole list `null` if any entry is unreadable. The four native fields (native level on the last day, unit, rate USD per unit, the rate's own date) must be added as **optional** fields parsed leniently: an absent or partly-present set reads as the 289 form and must not make the list `null`.
- **Degrade registry** entries 289 added: `allocation.aum-by-strategy.not-priced`, `allocation.aum-by-strategy.wallet-only`, `allocation.not-in-aum.*`; shipped and untouched: `A-WAIT-CLOSE`, `allocation.unpriced-dated` (`degrade-warnings.ts:538`), `allocation.unpriced-whole` (`:561`), `allocation.unpriced-history` (`:575`). 291 adds `A-WAIT-FIXING`, `allocation.aum.incomplete`, `allocation.aum.incomplete-btc`, `allocation.unpriced-history-eur` and deletes `allocation.unpriced-dated` (G8); `src/__tests__/degrade-warning-scan.test.ts` moves its per-file id census with them.
- **Where the four native fields come from** (the compose never sees a rate): the key-mode derive writes an additive, present-only `native_terminal` object on the `key_inputs` row beside the anchor (`{unit, level_native, rate_usd, rate_day}`): live anchor means native `equity` x the stamped rate; a stored-mark anchor means `nav_native` and `nav_usd / nav_native` with `price_day`. The compose copies it onto the key's terminal **only if** `abs(level_usd - level_native x rate_usd) <= tolerance` (else it prints the 289 form), so the caption can never disagree with the Capital column (UI-SPEC requires the identity). This is PR-B.
- **Gate:** if 289's UI has not merged when the PR-UI wave comes, plan 10 stops and the verification is `gaps_found` on SC-3's headline half (CONTEXT, same as 292).

### Q6. 292's branch: overlap and rebase

- **Merged (292 PR-A, v0.133.162.13, on `origin/main`):** the spot-row dict now builds `spot_row` and for OKX sets `quantity_unit` via `unit_code_or_none(asset)` ([VERIFIED: `git diff HEAD...origin/main`]); the `price_rule` docstring OKX-inverse sentence; `HoldingsTable.nativeValueBasis` gated on venue `mt5` and `mark !== 1`. 291 rebases onto it in wave 0; the FX-03 spot-row edit sits in the same loop (`raw_payload` plus mark), disjoint lines.
- **Open and held (292 PR-B #1560, PR-C #1562):** `git diff origin/main phase-292-keyholdings -- allocator_positions.py` shows (1) `MT5_PAR_VALUED_CODES: Final[frozenset[str]] = frozenset({"USDT", "USDC"})` after `MT5_NON_USD_NOTE`, (2) the skip condition becomes `if ccy != "USD" and ccy not in MT5_PAR_VALUED_CODES and not unit.native:`, (3) a trailing `elif ccy in MT5_PAR_VALUED_CODES: row["quantity_unit"] = unit.code`, (4) comment text. **Semantic overlap with 291:** EUR is native, so it already passes the skip without 291 editing the line; 291 PR-B edits only the `if unit.native:` valuation block (`:1404`) and adds the EUR twin note beside `MT5_NATIVE_UNPRICED_NOTE` (`:165`); `MT5_PAR_VALUED_CODES` must stay exactly {USDT, USDC}.
- **Rebase plan:** whichever of 291 PR-B and 292 PR-B merges second rebases (both held on 155.2). Do not stack them. After the rebase, re-run `test_par_valued_codes_are_exactly_the_requirement` and the 291 EUR poll tests together. 291 PR-A does not touch the MT5 poll at all.

### Q7. Test census, oracle, mypy, migration

**Tests that pin today's EUR refusal and must be rewritten** (each keeps a non-priced code, GBP/ETH/XAU, refused):

| File:lines | Test | Rewrite |
|------------|------|---------|
| `tests/test_account_unit.py:89` | `@pytest.mark.parametrize("raw", ["EUR", "ETH", "gbp", "XAU"])` | drop `"EUR"`; add `test_eur_is_a_native_unit_with_the_usd_row_numbers_read_as_euros` |
| `tests/test_allocator_positions_non_ccxt.py:1091-1108` | `test_mt5_non_usd_currency_skips_honestly` (EUR, expects `MT5_NON_USD_NOTE`) | currency `"GBP"` (PR-B); new EUR-converts test |
| same file `:1352-1366` | "EUR and ETH are not native units this phase admits" | `("GBP", "ETH")` |
| same file `:2129-2149`, `:350-360` | `_mt5_class_probe` and `CLASS_PROBES` use EUR | GBP |
| `tests/test_derive_allocator_equity_job.py:3580-3640` | `test_key_mode_a_non_btc_native_code_is_never_priced_with_btc_closes`, `test_key_mode_unsupported_currency_is_skipped_like_a_native_one` (both `_btc_account("EUR")`) | first becomes "EUR is priced with EUR rates and the BTC reader is never awaited"; second uses GBP |
| `tests/test_derive_allocator_equity_job.py:3695-3730` | docstring "EUR (no price source)" | GBP |
| `tests/test_allocator_equity_native_unpriced.py:195-210` | `test_an_unsupported_unit_key_keeps_the_native_unit_path_unchanged` ("EUR") | wording only: the compose tests tokens, not units |
| `tests/test_nav_marks_reads.py:168-172`, `:364` | EUR refused `native_unit` | EUR priced; GBP refused |
| `tests/test_nav_marks_writer.py:401` | `PRICED_NATIVE_UNIT == _BTC_PRICED_UNIT` | pin the registry's key set |
| `tests/test_mt5_derive_branch.py:2475-2490`, `:2654` | strategy `[EUR]` refusal | **unchanged and must stay green: it is the A-2 pin** |

`tests/test_mt5_soak.py`, `test_nav_twr.py`, `test_mt5_deal_reconstruction.py` use `classify_account_currency("BTC")` only and are unaffected.

**Shared oracle** `analytics-service/tests/fixtures/native_to_usd_oracle.json` (keys `_comment`, `closes_source`, `tolerance` 1e-12, `cases`; each case `name, unit, closes, dropped, series, expected, arithmetic`; read by `tests/test_native_to_usd.py:42` and `src/lib/factsheet/native-to-usd.test.ts:42`). Add EUR cases with `"unit": "EUR"` and `closes` holding the dense, already-carried rates, hand-computed `expected`: (1) weekend carry: Fri 1.10 carried Sat/Sun, Mon 1.12, native return 0.01: `(1+0.01) x (1.12/1.10) - 1 = 0.02836363636363659` [VERIFIED: computed this session]; (2) Good Friday to Easter Monday: Thursday's rate repeated through Monday, priced; (3) five-day gap: no `closes` entries for the five days, adjacent returns absent; (4) orientation: EUR 100,000 at 1.08 is 108,000, the inverse would be 92,592.59 [VERIFIED: computed]. The carry logic itself is tested in Python only, from `FakeFxStore` seeded fixings through `read_eur_rates` into the series builder (the TS EUR reader is 296). The unit-without-closes case keeps its BTC wording. Update the stale comment `native_to_usd.py:76-77` ("the same rule as the database CHECK on `data_quality_flags.native_unit`"): no such CHECK exists (`grep` of `supabase/migrations` and `baseline.sql` finds none).

**Mixed-book oracle by hand:** USD key 100,000; BTC key 1.0 BTC at 60,000 = 60,000; EUR key 50,000 at 1.08 = 54,000; the compose's last-day sum is `100000 + 60000 + 54000 = 214000` [VERIFIED: computed], asserted against `key_terminals` and the curve.

**mypy strict:** new modules are typed; `pd.Series` is `Any` at the boundary (`ignore_missing_imports` for `pandas.*`, `pyproject.toml`); frozen dataclass plus `Final` constants; `Mapping[pd.Timestamp, date]` needs no ignore. Run the CI command exactly (cwd `analytics-service`).

**Migration: none needed, confirmed.** [VERIFIED: `baseline.sql:14726-14730` `"api_keys_account_currency_code" CHECK ((("account_currency" IS NULL) OR ("account_currency" ~ '^[A-Z]{2,10}$'::"text")))`; `:14503` `"allocator_holdings_quantity_unit_code" CHECK ((("quantity_unit" IS NULL) OR ("quantity_unit" ~ '^[A-Z]{2,10}$'::"text")))`; `:14642` `"api_key_nav_marks_native_unit_chk" ... '^[A-Z]{2,10}$'`; `key_inputs` and the compose payload are jsonb with no CHECK (`baseline.sql:14479`).] The OI-5 fixing-day field rides `allocator_holdings.raw_payload` (jsonb exists, `:14498`); the TS holdings select at `queries.ts:5477` does not list `raw_payload`, so add one PostgREST JSON-path alias (the strategy_analytics select at `queries.ts:698` already uses the `a:b->>c` form); `allocator_holdings` has table-level grants only (`baseline.sql:20956`), so confirm no column revoke at plan time. The stale `COMMENT ON COLUMN api_keys.account_balance_usdt_close_date` ("the stored daily BTC close", `baseline.sql:14814`) is documentation only; do not open the migration lane for it.

### Q8. Recommended plan and PR split (CONTEXT A-3), with waves

**Wave 0 (setup, no code merge):** rebase `phase-291-fxconvert` onto `origin/main` (C-1); `npm ci`; confirm `python3 -m pytest tests/test_native_to_usd.py tests/test_account_unit.py -q` is green (97 passed this session); record the baseline `scripts` outputs.

**PR-A (not held; MT5-byte-identical):**
- **Plan 01 (wave 1) census + leaf generalisation.** `native_price_sources.py` registry, `UnitPrices`, `price_live_balance_stamped`, parameter rename in `native_to_usd.py` (no body change), BTC-only guard in `UsdSeriesConverter` and `unit_switch_series`, census tests, oracle EUR cases (Python and TS), TS twin type rename plus `unit !== "BTC"` routing at the strategy call sites, stale comment fix.
- **Plan 02 (wave 1) FX-03 holdings.** RED test first; `EUR_PEGGED` in `closed_sets.py`; spot poll valuation, `price_basis` stamp, transient copy; price_rule docstring and census (`tests/test_price_rule.py`); TS holdings select alias; `HoldingsTable` basis for euro rows keyed on the stored fixing day (admit venues beyond `mt5` for that one string; C-1).
- **Plan 03 (wave 2) FX-03 book side.** `_price_wallet_totals` valuation caller only, flow price index for EUR_PEGGED, optional Bybit anchor reader (Open Question 3), OKX `totalEq` no-double-conversion oracle.
- **Plan 04 (wave 1) FX-06 reader.** TS `input` on `UnpricedNativeAccount`, closed-set reader (absent is BTC, unknown logs), `A-WAIT-FIXING` and `allocation.unpriced-history-eur` registry entries, TS carry constant pinned to `FX_MAX_CARRY_DAYS` by a raw-read test (the `DUST_NAV_FLOOR_USD` precedent in 289), compose tests for the present-only `input` token via a direct `compose_allocator_equity` call (no EUR key exists yet).
- Plans 01, 02, 04 touch disjoint files and run in parallel (one executor and one worktree per plan, per the standing rule); 03 waits for 01 and 02.

**PR-B (HELD until 155.2 passes; CI green bound to the head SHA, hold stated in the body):**
- **Plan 05 (wave 3) EUR in the key-mode derive.** Floors row, strategy-mode gate (existing `[EUR]` test), registry routing at sites 2 to 9 above, `input` writer, `NativeKeyInputs.native_unit` thread, key-mode EUR derive tests (rates, weekend/Monday live day, hole I2, NULL anchor), SC-1 mixed-book oracle, nav marks.
- **Plan 06 (wave 3 parallel) EUR in the MT5 holdings poll** (A-4): registry route at `:1404`, EUR notes, tests rewritten per § Q7.
- **Plan 07 (wave 4) payload native fields** (`native_terminal` on key_inputs, copied onto `key_terminals`, identity test) and PR-B TS copy (departed-history EUR sentence, S9 balance title, MT5 poll note twin).
- **Merge order:** PR-A, then PR-UI, then PR-B (UI-SPEC OI-10: PR-B before PR-UI would show "no BTC close is stored" for a EUR key).

**PR-UI (after 289's UI merges to main; plan 08, wave 5):** S1 incomplete line, G8 (delete `allocation.unpriced-dated` and the dated arm of `UnpricedAccountNote`, RED on the old sentence first), S2 line 2 native segment, `degrade-warning-scan.test.ts` census, reflow e2e fixture, axe. Not held if it renders no MT5 figure; whether moving the BTC incomplete sentence from the note to the headline counts under P-12 is Open Question 4.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| The EUR carry rule | a second carry in the converter or the series builder | `read_eur_rates` / `rate_for_day` | P-4: the carry lives only in the reader; a second implementation forks the 4-day limit |
| Pricing a unit | a new converter for EUR | the existing four functions with a different series | Rule 7; the oracle binds both runtimes |
| The fixing-day stamp | dividing two stored figures in the UI | `UnitPrices.stamp_day` written by the worker | UI-SPEC: the UI never derives a rate |
| Closed token sets | string literals in two places | `PRICE_INPUT_BY_UNIT` read by the compose and named by the TS reader | one source, a pin test |
| `{N}` carry days in copy | typed digits | a TS constant pinned to `FX_MAX_CARRY_DAYS` | UI-SPEC C6 |
| Flow valuation for EUR flows | a new valuer | `ccxt_rows_to_dated_flows` with an index filled from `read_eur_rates` | its refuse-by-name contract already exists |

## Common Pitfalls

### Pitfall 1: EUR priced at BTC closes
**What goes wrong:** the floors row makes EUR `native`; `_fetch_mt5_account_rows` (`allocator_positions.py:1404`) has no BTC-code check and `job_worker` paths price any native unit with `_btc_closes`. **How to avoid:** registry routing in the same PR as the floors row; the census test; the behavioural "BTC reader never awaited for EUR" test. **Warning sign:** a EUR key's `account_balance_usdt` equals native x ~$60-100k.

### Pitfall 2: Strategy-mode EUR stops being refused
**What goes wrong:** see C-3. **How to avoid:** the explicit gate plus the unchanged `[EUR]` test. **Warning sign:** `strategy_analytics.data_quality_flags.native_unit == "EUR"` on any row.

### Pitfall 3: The fixing date is lost
**What goes wrong:** the key card prints "at the ECB fixing of {Sunday}"; a mark states a rate dated by its mark day. **How to avoid:** `UnitPrices.stamp_day`, `price_live_balance_stamped`, `price_day = rate_day`. **Warning sign:** `account_balance_usdt_close_date` always equals yesterday.

### Pitfall 4: Bybit cross-check tolerance
**What goes wrong:** pricing EURC at the ECB rate inside `_read_bybit_uta_mark` can exceed `max(1.0, 0.005 x wallet)` against Bybit's `usdValue` and refuse `uta_wallet_mismatch` nightly. **How to avoid:** leave that caller on tickers (§ Q3). **Warning sign:** a Bybit key's mark refusal flips after the phase with a EURC holding.

### Pitfall 5: Write-once mark on a carried rate
See § Q2 late-fixing hazard and A5.

### Pitfall 6: "Byte-identical" over-claimed
**What goes wrong:** adding `input` to BTC entries or native fields to BTC terminals changes stored payload bytes and breaks `payload["unpriced_native_keys"] == [{"api_key_id": "B", "day": "2026-06-09"}]` (`tests/test_allocator_equity_native_unpriced.py`) style assertions. **How to avoid:** present-only `input`; native terminal fields in PR-B.

### Pitfall 7: `FX_RATE_MISSING` read as "no rate" when the read failed
`FxFixingsReadError` must raise to a transient (poll copy, derive FAILED transient), never produce an empty series that the derive turns into a stored `native_unpriced` row (SFH-01 for BTC, `job_worker.py:11322-11348`).

## Code Examples

### The EUR series with its stamp (sketch)
```python
# Source: this research; builds on analytics-service/services/fx_rates.py:472-491
dense = await read_eur_rates(first_day, last_day)            # {date: FxRate | None}
series = pd.Series({pd.Timestamp(d): r.rate for d, r in dense.items() if r is not None})
stamp = {pd.Timestamp(d): r.fixing_date for d, r in dense.items() if r is not None}
prices = UnitPrices(unit="EUR", series=series, stamp_day=stamp)
```

### Compose entry (present-only input)
```python
# analytics-service/services/allocator_equity_compose.py, entry build near :1206
entry = {"api_key_id": k, "day": unpriced_close_day.get(k)}
token = PRICE_INPUT_BY_UNIT.get(unit_by_key.get(k, ""), "btc_close")
if token != "btc_close":
    entry["input"] = token        # BTC entries stay byte-identical
```

### Oracle case shape (EUR weekend carry)
```json
{"name": "eur_weekend_carry_priced", "unit": "EUR",
 "closes": {"2026-12-18": 1.10, "2026-12-19": 1.10, "2026-12-20": 1.10, "2026-12-21": 1.12},
 "series": [["2026-12-18", 0.0], ["2026-12-21", 0.01]],
 "expected": [["2026-12-21", 0.02836363636363659]],
 "arithmetic": "(1 + 0.01) x (1.12 / 1.10) - 1"}
```
(Match the existing case JSON shape exactly when authoring; the field layout above is illustrative.)

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| BTC is the only native unit | registry of priced units (BTC, EUR) | this phase | every native-unit consumer routes by unit |
| EUR refused by name | EUR converted at the ECB fixing (key mode only) | this phase, PR-B | strategy mode keeps the refusal (A-2) |
| EUR-family priced by venue ticker or named gap | priced at the ECB rate with a stamped fixing day | this phase, PR-A | holdings rows carry the day |

**Deprecated:** `allocation.unpriced-dated` (G8, replaced by the S1 lines). Not deprecated here: `A-WAIT-CLOSE` (still ends BTC sentences), `MT5_NON_USD_NOTE` (still true for GBP).

## Runtime State Inventory

Not a rename or migration phase; omitted by the template rule. State touched, for completeness: stored `key_inputs` rows gain additive fields on the next derive; stored marks are never rewritten (P-7); `allocator_holdings` rows written before 291 keep ticker prices and no fixing-day stamp (the UI prints no basis for them, UI-SPEC OI-5).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | EURC and EURI are listed as spot assets on OKX and Bybit and appear in `fetch_balance` totals | § Q3 | FX-03 holdings path is then dead code on those venues; the RED test (mock exchange) still holds |
| A2 | Neither OKX nor Bybit has an account-currency setting that reports balances in EUR. The Bybit page says nothing either way; the OKX Get balance section says nothing | § Q3 | An exchange-EUR account path would be needed (not built); founder confirmation |
| A3 | The 00:20Z FX refresh stores the previous business day's fixing before the 00:40Z derive on normal nights (290-CONTEXT schedule) | § Q2 | More marks priced on a carried rate |
| A4 | A EURC market price can differ from the ECB rate by more than 0.5% on some days | Pitfall 4 | The Bybit cross-check decision changes |
| A5 | P-4 accepts a write-once mark priced on a carried rate that a later derive replaces | § Q2 | A founder ruling to defer EUR marks to same-day fixings |
| A6 | `allocator_holdings.raw_payload` is selectable by the owner through PostgREST (table-level grants only seen at `baseline.sql:20956`) | § Q7 | One migration (V-3) for a column or a read RPC |
| A7 | The two PROD BTC MT5 keys' stored payload bytes must not change in PR-A (an interpretation of P-12 "BTC conversion") | Pitfall 6 | If the founder allows additive BTC fields, plan 07 moves into PR-A |
| A8 | `price_day` for a EUR mark may hold the fixing day (no CHECK ties it to `mark_day`) | § Q1 | Readers that assume `price_day == mark_day` (none found in `nav_marks.py`) |

## Open Questions

1. **OI-7 grouping.** Recommended: group dated entries by `(input, day)`; UI-SPEC's "pin `day == curve[last].date`" is false in general. Founder to confirm one sentence per `(input, day)` group.
2. **Native terminal fields in PR-A or PR-B?** UI-SPEC says the BTC arm is PR-A; this research recommends PR-B for both (byte-identity). If PR-A, PR-A is no longer byte-identical for the two PROD BTC keys.
3. **Bybit anchor and EUR-pegged coins.** Add an `eur_rate_reader` to `fetch_bybit_anchor_with_btc`, or leave euro coins outside the anchor (today)? SC-2 holdings half does not need it.
4. **P-12 and PR-UI.** Moving the BTC incomplete sentence from `UnpricedAccountNote` to the headline (G8) is a display change on a BTC MT5 key; A-3 line "any change to the BTC MT5 key's incomplete-day behaviour" is PR-B. Orchestrator ruling needed.
5. **UI-SPEC OI-8** is moot (C-4): resolve to "keep the `$100` line".
6. **Stale-carry marks (A5).** Accept (P-4) or require a same-day fixing on business days?

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| python3 plus pytest, pandas | worker tests | yes | pytest 9.0.2, pandas 3.0.1 | none |
| mypy | CI strict gate | yes | 2.0.0 | none |
| node | vitest, tsc, eslint | yes | v24.24.0 | none |
| `node_modules` | vitest | **no** | worktree lacks it | `npm ci` in wave 0 |
| Live OKX / Bybit / MT5 | none (all tests use fakes) | not needed | — | — |
| PROD Supabase reads | none required by this phase's tests | not needed | — | MCP only, if ever |

Missing, blocking: none. Missing with fallback: `node_modules`.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest 9.0.2 (`asyncio_mode = auto`, `pythonpath = .`, `analytics-service/pytest.ini`); vitest for TS |
| Config file | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml`, `vitest.config.ts` |
| Quick run command | `cd analytics-service && python3 -m pytest tests/test_native_to_usd.py tests/test_account_unit.py tests/test_price_rule.py tests/test_fx_rates.py -q -p no:cacheprovider` |
| Full suite command | `cd analytics-service && python3 -m pytest -q -p no:cacheprovider` then `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`; TS: `npx vitest run` and `npm run typecheck && npm run lint` |

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| FX-02 | EUR series priced by the converter, orientation 1.08, weekend/holiday carry, 5-day gap absent | unit + oracle | `python3 -m pytest tests/test_native_to_usd.py -q` ; `npx vitest run src/lib/factsheet/native-to-usd.test.ts` | extend (EUR cases) |
| FX-02 | EUR key-mode derive prices flows, anchor, marks with EUR rates; BTC reader never awaited | integration (fakes) | `python3 -m pytest tests/test_derive_allocator_equity_job.py -q -k "eur or native"` | rewrite + new (PR-B) |
| FX-02 | EUR strategy still refused | unit | `python3 -m pytest tests/test_mt5_derive_branch.py -q -k unsupported_currency` | exists, unchanged |
| FX-02 | OKX `totalEq` not converted twice | unit | `python3 -m pytest tests/test_fx03_eur_valuation.py -q -k totaleq` | Wave 0 (new) |
| FX-02 | mixed book USD + BTC + EUR sums by hand to 214000 | compose | `python3 -m pytest tests/test_allocator_equity_native_unpriced.py -q -k mixed` | new |
| FX-02 | no native consumer reads BTC closes for a non-BTC unit | census | `python3 -m pytest tests/test_native_price_census.py -q` | Wave 0 (new) |
| FX-03 | EURC/EUR/EURI valued at the ECB rate, named gap with no rate, transient on a read failure | unit | `python3 -m pytest tests/test_fx03_eur_valuation.py -q` | Wave 0 (new, RED first) |
| FX-03 | flows in EUR-pegged currencies priced from rates | unit | `python3 -m pytest tests/test_fx03_eur_valuation.py -q -k flow` | new |
| FX-06 | EUR hole gives `hole_days`, book trustworthy, other keys/days unchanged | compose | `python3 -m pytest tests/test_allocator_equity_native_unpriced.py -q` | new cases |
| FX-06 | `input` present-only for EUR; TS reader absent=BTC, unknown logged | unit | `npx vitest run src/lib/queries.my-allocation.test.ts` | extend |
| FX-06 | S1 line, S2 row, G8 | component + e2e | `npx vitest run "src/app/(dashboard)/allocations"` ; reflow e2e | PR-UI, new |

### Sampling Rate
- **Per task commit:** the quick command plus `mypy` on the touched module.
- **Per wave merge:** the full pytest suite, mypy, `npx vitest run`, `npm run typecheck`.
- **Phase gate:** all green bound to the head SHA with the expected check count before `/gsd-verify-work`.

### PROOF-01 neuter targets, per success criterion
| SC | Gate | Neuter (edit, restore from `cp` backup, `cmp`) | Named arm that must go RED first |
|----|------|------------------------------------------------|----------------------------------|
| 1 | converter prices EUR | in a copy, make `convert_native_returns_to_usd` forward-fill a missing price, then separately invert the rate | oracle `five_day_gap_*` and `orientation_*` cases (both runtimes) |
| 1 | registry routes by unit | map `"EUR"` to the BTC loader | `test_native_price_sources` EUR-never-reads-BTC |
| 1 | derive prices EUR | revert one `_btc_closes` site (anchor, flows, `_persist_account_unit`) to BTC | key-mode EUR derive tests, per site |
| 1 | strategy EUR stays refused | delete the new strategy-mode gate | `test_unsupported_currency_fails_permanent_naming_the_code[EUR]` |
| 1 | `totalEq` not converted twice | apply the ECB rate inside `fetch_okx_total_equity_and_upl_usd` | the OKX no-double-conversion test |
| 2 | EUR-family valued at the rate | restore the ticker path for EURC | `test_spot_eur_pegged_balance_is_valued_at_the_ecb_rate` |
| 2 | never $1, never $0 | on no rate, return 1.0 instead of the gap | the no-rate arm |
| 2 | flow index | drop the EUR_PEGGED branch | the flow test |
| 3 | day named, key only | make a missing rate carry the previous level, or set a blocking degrade reason | EUR hole compose test; `is_trustworthy` and `DROPPED_KEY` assertions |
| 3 | input token | drop the `input` write; make the TS reader default unknown to `eur_rate` | writer test; reader closed-set test |
| 3 | S1/G8 (PR-UI) | keep `allocation.unpriced-dated` rendering | the G8 test, RED on the old sentence |

Record each neuter edit, the command, the RED line and the GREEN line verbatim in the plan SUMMARY (V-2).

### Wave 0 Gaps
- [ ] `analytics-service/tests/test_native_price_sources.py`, `test_native_price_census.py`, `test_fx03_eur_valuation.py`
- [ ] EUR cases in `native_to_usd_oracle.json` and in both oracle readers
- [ ] `npm ci` (no `node_modules`)
- [ ] rebase onto `origin/main` (C-1)

## Security Domain

`security_enforcement` is not set false in the repo config path read; treated as enabled.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | no auth surface changes |
| V3 Session Management | no | — |
| V4 Access Control | yes (light) | no new table or column; `raw_payload` read is under the owner RLS on `allocator_holdings`; confirm no new grant (A6) |
| V5 Input Validation | yes | the `input` token is a closed set read by name; a unit code passes `^[A-Z]{2,10}$` and `parse_native_unit`; a rate must pass `usable_price`; `FxFixingsReadError` on a non-finite stored row |
| V6 Cryptography | no | — |
| V7 Error handling and logging | yes | no amount, key id, label or home path in logs; poll copy is a fixed sentence (`api_keys.sync_error` renders verbatim); venue error text never leaves the poll |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| A hostile or garbled broker currency string reaching a log or `sync_error` | Information disclosure | `classify_account_currency` fixed messages; echo only a code that passed the shape check |
| A stored payload field read as a price | Tampering | worker-written but untrusted jsonb: strict readers raise and leave the key out by name (`read_native_key_inputs`) |
| A non-finite or inverted rate | Tampering | `usable_price`, `FX_EURUSD_MIN/MAX` plausibility at write (`fx_rates.py:63-64`), orientation oracle |
| CI-skip tokens in commit text | — | never written (CLAUDE.md) |

## Sources

### Primary (HIGH confidence)
- Repo files read this session (paths and symbols cited inline): `analytics-service/services/{native_to_usd,fx_rates,account_unit,allocator_positions,allocator_equity_compose,nav_marks,unit_switch,unit_switch_series,price_rule,closed_sets,equity_reconstruction,ccxt_flows,exchange,aum_basis,job_worker}.py`, `tests/*` named in § Q7, `src/lib/queries.ts`, `src/lib/factsheet/native-to-usd.ts`, `src/lib/degrade-warnings.ts`, `supabase/schema/baseline.sql`.
- `git diff HEAD...origin/main` and `git diff origin/main phase-292-keyholdings`; `git show phase-289-bookaum:` for `aum-breakdown.ts`, `GlancePanel.tsx`, `AumByStrategyTable.tsx`, `degrade-warnings.ts`.
- The FX-03 probe and the converter arithmetic, run this session.

### Secondary (MEDIUM confidence)
- OKX v5 Get balance doc and Bybit v5 Wallet Balance doc, fetched this session through a summarising fetcher (quotes above are the fetcher's extraction of the live pages): `https://www.okx.com/docs-v5/en/#trading-account-rest-api-get-balance`, `https://bybit-exchange.github.io/docs/v5/account/wallet-balance`.
- 290-CONTEXT (cron schedule and the 2xx rule), 288/291 UI-SPEC.

### Tertiary (LOW confidence)
- None beyond the Assumptions Log.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, nothing added.
- Architecture and census: HIGH, every site read; the byte-identity argument rests on PR-A editing no BTC call site.
- FX-03 per-path state: HIGH for the three probed paths; sFOX, OKX transfers and `attach_funding` read from source only.
- Venue docs: MEDIUM; the no-EUR-account-unit conclusion rests on the positive USD statement plus doc silence (A2).
- Pitfalls: MEDIUM-HIGH.

**Research date:** 2026-12-21
**Valid until:** 2026-12-28 (292 PR-B/PR-C and 289's UI are moving; re-run `git diff origin/main` before planning)
