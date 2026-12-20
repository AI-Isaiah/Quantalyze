# Stack Research

**Domain:** v1.25 PORTFOLIO: a multi-key allocator book whose AUM, performance, holdings and risk are correct in USD across OKX, Binance, Bybit, Deribit and MT5, with non-USD units converted by a daily FX rate (founder ruling 7)
**Researched:** 2026-12-19
**Confidence:** MEDIUM overall, which is the highest tier the `classify-confidence` seam returns for the providers used. The FX source and its calendar were measured directly against the official ECB API. For EURR the facts are measured, but the pricing rule needs a founder ruling. Railway egress to the ECB host is UNMEASURED.

**Scope.** This file covers only the stack this milestone adds. The existing stack is validated and is not re-researched here: Next.js 16, Supabase, the FastAPI analytics service on Railway, ccxt, pandas, httpx, the `benchmark_prices` BTC closes, and the BTC-native-to-USD converter twins. The headline is that **no new package is needed.** The milestone adds one public data source (ECB), one fallback mirror of it (Frankfurter, pinned to ECB), one daily refresh, and one stated price rule. It does not add a library.

**Labels.**
- **MEASURED**: I probed the live public API or read the code at the v1.25 worktree HEAD on 2026-12-19. All probes used public, unauthenticated endpoints and sent no project data.
- **WEB**: a web search or fetch. The confidence tier comes from the `classify-confidence` seam: websearch is LOW unverified and MEDIUM when cross-checked.
- **INFERRED**: not proven.

---

## Recommended Stack

### Core Technologies (new to this milestone)

| Technology | Version | Purpose | Why Recommended |
|------------|---------|---------|-----------------|
| **ECB euro foreign exchange reference rates**, via the ECB Data Portal SDMX REST API: `https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?startPeriod=YYYY-MM-DD&format=csvdata&detail=dataonly` | Series `EXR.D.USD.EUR.SP00.A` (daily, spot, average). No API version to pin. | The ONE daily FX source for EUR→USD: MT5 EUR accounts, EUR fiat balances on exchanges, and euro stablecoins that are priced at par. | **Official, free, needs no key, and deterministic.** MEASURED: 7,161 observations from 1999-01-04 to 2026-12-18. Since 2002, **0** TARGET working days have had no fixing, **0** fixings fall on a weekend or TARGET holiday, and the longest run of days without a fixing is **4 days**. For example, a Thursday fixing covers Fri, Sat, Sun and Mon over Easter, so consecutive fixings are at most **5 calendar days apart**. My script matched the publication days exactly against six TARGET closing days, plus weekends: 1 Jan, Good Friday, Easter Monday, 1 May, 25 Dec and 26 Dec. The ESCB reuse policy allows free reuse if the source is credited and the figures are not altered (WEB, MEDIUM). It covers about 30 currencies, so a later GBP or CHF MT5 account is one more series key, not a new source. |
| **Frankfurter**, `https://api.frankfurter.dev/v2/rates?base=EUR&quotes=USD&from=…&to=…&providers=ecb` | API v2. The software is MIT-licensed. We call it as a service and do not self-host it. | **Fallback only**, when the ECB host fails. It serves the same ECB fixings. | MEASURED: with `providers=ecb`, its values equal the ECB's to the last digit for 2026-12-10..18. A fallback that returns identical numbers mixes no sources, which is the same reasoning `benchmark.py` uses for its two Binance hosts. ⛔ Its default response is a **blend of 133 providers** that "can shift slightly" (WEB, MEDIUM). Never call it without `providers=ecb`. |
| **`benchmark_prices`** (existing table: `date`, `symbol`, `close_price`, PK `(date, symbol)`) | Existing. **No migration.** | Stores the EUR fixings as `symbol='EUR'`, with `close_price` = **USD per 1 EUR**, beside the existing `symbol='BTC'` (USD per 1 BTC). | Same meaning as the BTC row: the USD price of one unit of the symbol. Every reader filters by symbol (MEASURED): `read_btc_closes`, `get_benchmark_returns`, `routers/cron.py::_stored_through`, `scripts/backfill_btc_benchmark.py`, TS `benchmark-source.ts::readBenchmarkPrices` (`.eq("symbol", symbol)`), the `benchmark-read.ts` first-date probe, and `/api/benchmark/btc/prices` (`readBenchmarkPrices(…, "BTC")`). A new symbol is therefore invisible to them. ⚠️ TS `BenchmarkSymbol = "BTC"` (`benchmark-source.ts`) must widen to admit `"EUR"`. Skipping a migration avoids the TEST-first auto-apply chain and the data-dependence and role-switch lints. Store **only real fixings**. Carry across non-publication days at READ time (see the price rule below), never as stored rows. |

### Supporting Libraries (all already pinned; read from `analytics-service/requirements.in` / `requirements.txt`, not "latest")

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `httpx` | 0.28.1 (direct, `requirements.in`) | Fetch from the ECB and Frankfurter. | The same client and the same 30 s per-request timeout pattern as `benchmark.py::_fetch_from_binance`. |
| Python stdlib `csv` | 3.12 | Parse the ECB `csvdata` response. | ⚠️ MEASURED: 62 rows have an **empty `OBS_VALUE`**. They are old holidays written as blank rows. Treat an empty value as **no observation**, never as 0 and never as a parse error that drops the batch. |
| `pandas` | 3.0.3 | The rate series handed to the converters. | Reuse the shape `read_btc_closes` returns (a `pd.Series` indexed by date), so the converter takes one series per unit. |
| `@supabase/supabase-js` (TS twin) | ^2.118.0 (`package.json`) | The TS read of `benchmark_prices` where `symbol='EUR'`. | Needed only if the glance or the factsheet USD view converts a native EUR per-key series client-side, as it does for BTC today. Plan it as the twin of `readBtcCloses`. |

**One promoted pin.** `python-dateutil` 2.9.0.post0 is in the lock today only as a transitive dependency of pandas and matplotlib.
- The Python twin of the calendar would use `dateutil.easter.easter()` for the two moving TARGET closing days.
- Promote it to a direct pin in `requirements.in` once a module imports it. The repo's lock rule is that direct imports are declared.
- The TS twin hand-codes the Gregorian Easter computation in about 10 lines.
- Both are pinned by the shared oracle fixture, which lists the Good Friday and Easter Monday dates.
- This is needed only for the recommended calendar variant of the price rule below.

### Development Tools

| Tool | Purpose | Notes |
|------|---------|-------|
| Shared oracle fixture `tests/fixtures/native_to_usd_oracle.json` | Keeps the Python and TS converters equal (D-23: one function per runtime, one shared oracle). | Add EUR cases with hand-computed `expected` literals: a weekend carry; the Easter span (Thursday fixing read Fri..Mon, 4 days); 25..27 Dec 2026 read from the 24 Dec fixing; a trailing Tuesday after a Monday fixing (absent, named); a span over 4 days (refused); an empty `OBS_VALUE` row; and the Easter dates themselves. |
| One-time backfill script, modelled on `analytics-service/scripts/backfill_btc_benchmark.py` | Loads EUR fixings back to the earliest per-key date that needs them. | MEASURED: the full history (`detail=dataonly`) is 410 KB and took **16.8 s** from a laptop. The full-detail request timed out at 30 s. Run the backfill as a script, never inside the nightly refresh's deadline. |

## Installation

```bash
# Nothing to install. No new PyPI or npm package.
# Python: httpx 0.28.1, pandas 3.0.3 and stdlib csv are already in the lock.
# TS: the existing Supabase client reads benchmark_prices.
```

---

## The FX price rule (planning must state this once and use it everywhere)

**Quote.** `benchmark_prices(symbol='EUR').close_price` = USD per 1 EUR, taken from the ECB `OBS_VALUE` of `EXR.D.USD.EUR.SP00.A`, which is already quoted as "US dollar/Euro" (MEASURED: `TITLE` column). A EUR amount × rate = USD. Do not invert it.

**Levels and returns.** Use the same arithmetic as the BTC converter (`native_to_usd.py`):
- `usd_level_D = eur_level_D × X(D)`
- `usd_k = (1 + r_k) · X(d_k) / X(d_{k−1}) − 1`

**Which rate a calendar day reads.** The ECB publishes only on TARGET working days. Crypto books have a value every calendar day, and MT5 equity is also read on weekends. The BTC house rule ("every calendar day needs its own close, never forward-filled") would mark every EUR book incomplete on about 110 days a year if applied to ECB fixings as they stand.

Recommended rule: **one calendar rule, used by the converter, the live pricing and the refresh alarm alike.**

1. **A day with a stored fixing** reads that fixing.
2. **A day without one** reads the newest stored fixing `f < d` ONLY IF every day in `(f, d]` is a non-publication day: a Saturday, a Sunday, or one of the six TARGET closing days (1 Jan, Good Friday, Easter Monday, 1 May, 25 Dec, 26 Dec).
   - By measurement that span is never more than **4 days**.
   - A span over 4 days is a calendar bug and is refused.
3. **Every other day has no rate.** It is a **named, non-benign `fx_rate_missing` day**: the key is out of the book for that day and the book is marked incomplete (founder ruling 7). It is never $1, never a silent drop, and never the nearest fixing.
   - Example: a fetch that failed on a Tuesday leaves Tuesday named as missing the next morning. The carry cannot hide it, because Tuesday is a publication day.
4. **The refresh alarm uses the same calendar.**
   - The refresh runs at 00:20Z on day T.
   - It expects the newest stored fixing to be the latest TARGET working day on or before T−1.
   - It goes red only when that fixing is absent.
   - So a Monday refresh expects Friday, and a refresh on 28 Dec 2026 expects 24 Dec, so no false red follows a weekend or holiday.

**Simpler fallback, if the founder prefers no calendar code.** Carry across interior gaps only, meaning between two stored fixings at most 5 calendar days apart, plus the Saturday and Sunday after a Friday fixing. Every other trailing day is `fx_rate_missing` until the next fixing lands.
- Cost: named, temporary incomplete days around each holiday. Measured on the coming calendar:
  - **25–27 Dec 2026** stays incomplete until the Tuesday 29 Dec derive.
  - **1–3 Jan 2027** stays incomplete until the Tuesday 5 Jan derive.
  - Good Friday through Easter Monday stays incomplete until the Wednesday derive.
- The alarm must then tolerate those same days.

⛔ **Either variant relaxes the house "never forward-fill" rule for FX, so it needs a founder ruling.** Book it in the phase CONTEXT as a decision and put the dates above in the question. The only rule-preserving option is to mark every weekend incomplete, which makes every EUR book permanently "incomplete".

**Intraday timing (state it, don't fix it).** The ECB fixing is a 14:15 CET concertation (MEASURED: `TITLE_COMPL` "2.15 pm (C.E.T.)"), not a UTC-midnight close like the BTC row. A EUR leg's day-D USD value therefore uses a mid-afternoon rate. Typical EUR/USD intraday movement is a few tenths of a percent (INFERRED). That is acceptable for an AUM figure if the rule is named, but it is not a perfect match for the 00:40Z anchor read.

**Live values (holdings poll, today's anchor).** Price with the rate of the latest COMPLETED day under the rule above. This mirrors `price_live_balance` (D-17) for BTC, so a live EUR balance and the curve's last point use the same rate.

**Refresh.** Add a separate daily refresh, for example a Vercel cron at `20 0 * * *` calling a new service route that writes `symbol='EUR'` rows from `startPeriod = newest stored fixing date − 7 days`:
- The fixing for day D is published around 15:00Z on D, so it is in place before the 00:40Z derive.
- Keep it **out of the BTC refresh** (Vercel `/api/cron/refresh-benchmark`, which calls service route `POST /api/benchmark-refresh`). That handler has an 80 s deadline (`_BENCHMARK_REFRESH_DEADLINE_S`, MEASURED) sized for three BTC upstream calls, and its 500 means "BTC stale". A FX failure must page as FX.
- It needs its own `SEAM_BUDGETS` row in `src/lib/resilient-fetch.ts`.
- Answer 200 only when the table holds the expected newest fixing (rule 4 above), read back from the table. This is the same read-back rule as the BTC refresh (CR-01).
- ⚠️ **UNMEASURED:** whether Railway's egress reaches `data-api.ecb.europa.eu`. I probed from a laptop only. The ECB Data Portal help page returned HTTP 503 once during this research. Measure the egress in the first plan, and keep the Frankfurter fallback.

---

## Euro stablecoins (EURR, EURC, EURI): ⛔ founder ruling needed for EURR

**What I measured on 2026-12-19:**

| Coin | Liquid market found | Evidence |
|---|---|---|
| **EURR** (StablR) | **None** | Not listed on OKX, Binance or Bybit (spot instrument lists). Deribit lists EURR as a **currency**, so a Deribit account can hold it, but it has **0 EURR instruments**, active or expired. All three Kraken EURR pairs **last traded on 2026-05-24**, when EURR/USD closed at 0.7008 in a 2,305-trade crash candle, and have shown **zero volume** on every day since. CoinGecko shows about **$0.075** on about $20/day volume. |
| **EURC** (Circle) | Yes, near par | Deribit `EURC_USDC` spot exists. The `eurc_usd` delivery prices for 2026-12-15..18 are 1.0733 / 1.0739 / 1.0678 / 1.0719, against ECB fixings of 1.0733 / 1.0704 / 1.0711 / 1.0704. |
| **EURI** | Yes, near par | Binance `EURIUSDT` daily candles trade at about 1.067–1.074, beside `EURUSDT`. |

**Why EURR collapsed (WEB, MEDIUM, several outlets agree).** On 2026-05-23/24 an attacker took StablR's mint multisig and minted 4.5 M unbacked EURR (8.35 M USDR). StablR then **suspended mint and redemption** and said circulating supply is **not fully backed 1:1**. I found nothing on the coin's recovery.

⛔ **Deribit's `eurr_usd` index reads 1.0675, which is EUR par.** MEASURED via `public/get_index_price`. That is the opposite of every traded market for the coin, and `get_delivery_prices` refuses that index name, so it has no history. Its methodology page returned 403. **Never use it as EURR's price.**

**Recommendation: a dated rule.**
- **Through 2026-05-23, EURR = EUR par × the ECB rate.**
  - MEASURED: Kraken EURR/EUR closed at 0.9985 / 0.9997 / 0.9997 on 2026-05-21..23, at par before the exploit.
  - A blanket "never par" would unprice pre-depeg history the moment EURR leaves `USD_FAMILY`, including strategy-side Deribit ledgers that settle in `_EURR`.
- **From 2026-05-24, EURR is a named, non-benign UNPRICED holding.**
  - Use the same shape as `native_unpriced:<key>` for BTC: the key is out of the book on that day, and the copy names EURR and the reason (issuer redemption suspended, no traded market).
  - It is never $1 (ruling 7), never EUR par, never the Deribit `eurr_usd` index and never the last Kraken candle. **A zero-trade candle is never a price.**
- ⛔ **This amends binding ruling 7,** which assumes EURR converts to USD at a daily FX rate. The founder must rule. Options for AskUserQuestion:
  - **(a) Dated: par × ECB through 2026-05-23, unpriced and named from 2026-05-24 (Recommended).**
  - **(b) Par × ECB on every day, with a "depegged, issuer redemption suspended" flag from 2026-05-24.** This overstates AUM by roughly the whole EURR balance if the coin is not redeemable.
  - **(c) An aggregator price (CoinGecko) from 2026-05-24.** It has about $20/day volume and a free API limited to 365 days, so it is noise rather than a mark.
- **EURC and EURI are priced at EUR par × the ECB rate,** through an explicit allowlist of euro stablecoins. The measured markets support par. Planning may add a depeg check later. Do not build one now.
- **Background.** PROD has 0 EUR or EURR holdings rows, but Deribit has **no holdings path at all** (codebase research §1.2), so that zero proves nothing about the Deribit accounts. Measure whether any founder Deribit account carries an EURR or EURC summary before ruling. The plan can do this read-only through `get_account_summaries`.

---

## Integration points (where the rule lands; planning should grep each, not trust this list as complete)

| Seam | File (read by symbol) | Change needed |
|---|---|---|
| USD-family set | `services/external_flows.py::USD_FAMILY` = `{USD, USDC, USDT, EURR, DAI}` | **Remove EURR.** It is imported by `account_unit`, `allocated_capital`, `sfox_read`, `deribit_ingest` and `deribit_txn`, so the change is **not book-only**. It touches the strategy-side Deribit ledger too. |
| Deribit linear and ledger | `services/deribit_txn.py`: `_LINEAR_MARGIN_MARKERS` (includes `_EURR`), `_LINEAR_CURRENCIES` (an alias of `USD_FAMILY`), the cash/coin split | A `_EURR`-settled `change` passes through "as USD" today. Once EURR leaves `USD_FAMILY`, route it through the dated EURR rule explicitly. It must not fall into the coin path, which would read the par `eurr_usd` index. |
| Deribit anchor and wedge | `services/deribit_ingest.py`: `native_floor[ccy] = 1.0` for `USD_FAMILY`, plus `index_usd_snapshot.get(ccy)` for every other currency | Same trap: a non-family EURR reads the `eurr_usd` par index. EURC is already off the family list and would read `eurc_usd`, a live, near-par index. Check that EURC's index is acceptable, or route it through the ECB rule for one rule everywhere (recommended). |
| MT5 unit classifier | `services/account_unit.py::classify_account_currency` and `_NATIVE_FLOORS` (BTC row only) | Add an FX-priced unit (EUR) with its own floors row. The USD row's 100 / 100 / 1.00 work as EUR amounts, but it is a recorded decision, not a default. Today EUR raises `AccountCurrencyUnsupported`, which is omitted under the **benign** `native_unit_key_omitted`. That must become priced, or named and non-benign. |
| Converters | `services/native_to_usd.py` and `src/lib/factsheet/native-to-usd.ts` / `usd-view.ts` | Generalise "BTC closes" to "the unit's USD price series". Apply the FX day rule above for EUR only. BTC keeps its never-forward-fill rule unchanged, and the BTC oracle cases stay byte-identical. |
| Holdings poll | `services/allocator_positions.py`: `MT5_NON_USD_NOTE` skip; spot valued as `qty × {asset}/USDT last` | MT5 EUR accounts are valued at the rate, not skipped. EUR fiat and euro stablecoins go through the **ECB rule, not the venue ticker** (Binance `EURUSDT`, Bybit `USDTEUR`). That way one balance values the same on every venue, and the breakdown sums to AUM. |
| Venue fields already in USD | OKX `totalEq` / `eqUsd`; Bybit `totalEquity` | **Do not convert again.** OKX already folds an EUR balance into `totalEq` in USD. Only per-currency fields (`cashBal`, `eq`) in EUR need the rate. Pin a no-double-conversion oracle beside ruling 6's no-double-counting oracle. |
| Cash set twin | `services/closed_sets.py::STABLECOINS` and `src/lib/closed-sets.ts::CASH_SYMBOLS` (pinned member for member) | Neither contains a euro stablecoin today (MEASURED). Keep it that way: those sets mean "mark at $1". Euro stablecoins need their own allowlist. |

---

## Alternatives Considered

| Recommended | Alternative | When to Use Alternative |
|-------------|-------------|-------------------------|
| ECB reference rate, with the bounded data-only carry | **Binance `EURUSDT` daily 00:00Z close** (MEASURED: candles from 2020-01-03, 7 days a week, the same klines code as BTC) | Only if the founder rejects any weekend carry. It needs no carry and aligns with the BTC UTC close. Against it: it is EUR vs **USDT**, not USD; it has EUR only (no GBP or CHF for future MT5 accounts); history starts in 2020; and it sits on the same Binance host family whose 418 ban fails the BTC refresh about half the nights (`[270-BENCHMARK-REFRESH-HALF-FAILS]`), with no same-source fallback. |
| ECB direct (`data-api.ecb.europa.eu`) | ECB `eurofxref` static files (`eurofxref-hist.zip` / `eurofxref-hist-90d.xml`) | As a second fallback if both the Data Portal and Frankfurter are down. Same numbers, coarser fetch (whole-history zip or 90-day XML). |
| Frankfurter as a fallback, `providers=ecb` | Frankfurter as primary | Never as primary. It is a third-party mirror. A weekend request silently returns Friday's rate (MEASURED: a request for 2026-12-13 answered `"date":"2026-12-11"`), so the caller must always compare the returned `date`, and its default output is a blend. |
| Read-time TARGET-calendar carry over real fixings | Write dense calendar rows, with a `fixing_date` column, into a new `fx_rates` table | If an auditor later needs the carried row stored. It costs a migration (TEST-first, auto PROD apply, lints) for no correctness gain now. |
| EURR dated (par × ECB through 2026-05-23, then unpriced and named) | EUR par on every day, with a depeg flag | Only by explicit founder ruling, knowing it can overstate AUM by the full EURR balance from 2026-05-24. |

## What NOT to Use

| Avoid | Why | Use Instead |
|-------|-----|-------------|
| **exchangerate.host** | It now needs an access key (MEASURED: error 101 `missing_access_key`). The milestone allows no paid keys. | ECB |
| **open.er-api.com / exchangerate-api free tier** | Daily "latest" only, history not free, and terms require attribution to a commercial provider. It is not an official fixing. | ECB |
| **Frankfurter's default blended rates** (no `providers=` filter) | Its own docs say the blend "may shift as new data comes in", so a stored day would not be reproducible. | `providers=ecb` |
| **Deribit `eurr_usd` index** as an EURR price | It reads EUR par for a coin with no traded market at par and no Deribit instruments. It has no history endpoint and its methodology is unpublished to us. | The dated EURR rule |
| **Kraken / CoinGecko last price for EURR** | Kraken has had zero trades since 2026-05-24. CoinGecko is about $20/day volume. A zero-trade candle is not a price. | EURR unpriced and named from 2026-05-24 |
| **Per-venue fiat tickers** (`EURUSDT`, `USDTEUR`, `USDT-EUR`) for valuing EUR balances | Each venue gives a different rate at a different time, so one balance values differently per venue and the per-key breakdown stops summing to AUM. | One ECB rule for every venue |
| **A new PyPI FX library** (forex-python, currencyconverter, py-moneyed …) | Each wraps one of the same public sources, adds supply-chain surface to the money path, and hides the weekend rule we must own. The repo pins every money-path dependency exactly for this reason (`requirements.in` header). | `httpx` + `csv` against the ECB |
| **Self-hosting Frankfurter** (Docker `lineofflight/frankfurter`, Ruby) | It is one more Railway service to run and monitor, for a once-a-day fetch of about 1 KB. | Direct ECB, with public Frankfurter as the fallback |
| **Putting the FX fetch inside the BTC refresh** (`/api/cron/refresh-benchmark` → `POST /api/benchmark-refresh`) | Its 80 s deadline and its "BTC stale" 500 would merge two failure meanings into one alarm. | A separate FX refresh route and cron |

## Stack Patterns by Variant

**If the founder accepts the bounded weekend carry (recommended):**
- ECB primary, Frankfurter `providers=ecb` fallback, `benchmark_prices(symbol='EUR')`, and the TARGET-calendar carry applied at read time in both runtimes and pinned by the shared oracle.
- The reason is the measured fact: 0 missed working days in 24 years, and at most 4 consecutive days without a fixing.

**If the founder rules that every day needs its own observed rate:**
- Binance `EURUSDT` 00:00Z closes through the existing klines fetcher, stored as `symbol='EUR'`, with the BTC never-forward-fill rule unchanged.
- Accept USDT as the basis, EUR-only coverage, history from 2020-01-03, and the open 418-ban exposure, and fix `[270-BENCHMARK-REFRESH-HALF-FAILS]` first.

**If a non-EUR, non-BTC MT5 account appears later (GBP, CHF, JPY):**
- Use the same ECB series family `EXR.D.{CCY}.EUR.SP00.A` and store USD per unit as the cross `USD/EUR ÷ CCY/EUR` from the same day's fixings.
- No new source is needed. Do not build this until such an account exists.

## Version Compatibility

| Package A | Compatible With | Notes |
|-----------|-----------------|-------|
| `httpx==0.28.1` | Python 3.12 (Railway image `python:3.12-slim`) | Already used by `benchmark.py`; no change. |
| `pandas==3.0.3` | `numpy==2.5.4` | The rate series uses the same dtype and index shape as the BTC closes series. |
| ECB `csvdata` | SDMX 2.1 REST | With `detail=dataonly` the columns are `KEY, FREQ, CURRENCY, CURRENCY_DENOM, EXR_TYPE, EXR_SUFFIX, TIME_PERIOD, OBS_VALUE` (MEASURED). Parse by header name, never by position. |
| Frankfurter v2 | v1 still served ("deprecated … remains available indefinitely", WEB) | Use v2 with `providers=ecb`. Both answer non-publication days with the previous fixing and that fixing's date. |

## Sources

- ECB Data Portal API, `EXR/D.USD.EUR.SP00.A`, probed 2026-12-19: series bounds, empty-value rows, quote title, fetch time. MEASURED.
- ECB euro reference rates page (https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html): publication time, TARGET days, "information purposes only". WEB, MEDIUM.
- ESCB statistics reuse policy (https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html): free reuse with credit. WEB, MEDIUM.
- Frankfurter docs (https://frankfurter.dev/docs/) and repo (https://github.com/lineofflight/frankfurter, MIT): blending, `providers=ecb`, no quotas. WEB, MEDIUM. Weekend answer and ECB equality MEASURED.
- exchangerate.host: key requirement MEASURED (error 101).
- Binance `data-api.binance.vision` klines for `EURUSDT` and `EURIUSDT`, with `EURRUSDT` invalid; OKX `public/instruments` SPOT (no EURR); Bybit `v5/market/instruments-info` spot (no EURR): MEASURED.
- Kraken `public/OHLC` and `public/Trades` for EURRUSD, EURREUR and EURRUSDT (last trade 2026-05-24); CoinGecko `coins/stablr-euro/market_chart`: MEASURED.
- Deribit `public/get_currencies`, `get_instruments` (EURR 0 instruments, EURC_USDC), `get_index_price` (`eurr_usd` 1.0675), `get_delivery_prices` (`eurc_usd` history; `eurr_usd` invalid): MEASURED.
- StablR exploit coverage: The Block (https://www.theblock.co/news/regulation/2026-05-24-stablrs-eurr-and-usdr-depeg-after-attacker-mints-13-5-million-in-unbacked-tokens-through-multisig-exploit-402429), KuCoin flash (https://www.kucoin.com/news/flash/stablr-halts-usdr-and-eurr-operations-after-hacking-incident), Cointelegraph (https://cointelegraph.com/news/euro-and-usd-stablecoins-depeg-amid-ongoing-28m-stablr-exploit). WEB, MEDIUM (several outlets agree; figures differ).
- Codebase at the v1.25 worktree: `analytics-service/requirements.in`, `services/benchmark.py`, `services/account_unit.py`, `services/external_flows.py`, `services/native_to_usd.py`, `services/deribit_ingest.py`, `services/deribit_txn.py`, `services/closed_sets.py`, `services/allocator_positions.py`, `routers/cron.py`, `src/lib/factsheet/benchmark-read.ts`, `src/lib/closed-sets.ts`, `vercel.json`. MEASURED.

---
*Stack research for: v1.25 PORTFOLIO (multi-key allocator book, mixed venues and units, daily FX)*
*Researched: 2026-12-19*
