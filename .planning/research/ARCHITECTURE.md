# Architecture Research: v1.25 PORTFOLIO

**Domain:** multi-key allocator book (AUM, performance, holdings and exposure, risk, key lifecycle) on the existing derive, compose and read pipeline
**Researched:** 2026-12-19
**Confidence:** HIGH for integration points, since every one was read in code at the v1.25 start commit. MEDIUM for the FX source shape, which conflicts with STACK.md (§2.2, §12). LOW for the live EUR/USDT probe.
**Builds on:** `.planning/research/v1.25-CODEBASE-RESEARCH.md` (PROD readings and founder rulings 1-7). This file covers only what the new features need.

Citations are `file::symbol`, never line numbers. Confidence labels:
- **CODE**: read in code for this file.
- **CODE-R**: taken from the codebase research file.
- **INFERRED**: reasoned, not proven.
- **LOW**: tool-classified (`classify-confidence --provider webfetch` returned LOW).

---

## 0. The four answers

| Question | Answer | Why, in one line |
|---|---|---|
| Where does FX conversion belong? | **At derive, in Python only.** Extend the existing BTC-native key path (`job_worker.py::_convert_native_key_to_usd`, `native_to_usd.py`) from "BTC priced by BTC closes" to "a unit priced by that unit's stored daily closes". Store the rates in `benchmark_prices` under the unit's symbol and refresh them with the existing 00:05Z benchmark cron. The holdings poll converts from the same table. | Every layer after the derive (compose, `csv_daily_returns`, the TS glance, risk, holdings) already reads USD. BTC proved the pattern, so FX is one generalisation, not a new pipeline, and no TypeScript FX code is needed. |
| How are the single AUM figure and its per-key breakdown produced? | **The compose emits both in one payload.** AUM is the `equity_curve` payload's last `curve` point, as today. Add one additive field, per-key USD contributions on that last day, written from inside the loop in `allocator_equity_derive.py::allocator_equity_curve` that already sums them. The UI reads both from the one row. The holdings sum (`book-figures.ts::bookEquityUsd`) stops being an AUM figure. | The breakdown sums to the headline by construction: one writer, one loop, one instant. Re-summing `key_inputs` anchors or holdings rows in TS cannot match, because of rotation zeros, departed clips, stale carries, a different read instant and notional. |
| How is a recompute enqueued on key lifecycle events? | **Inside the lifecycle RPCs, in the same transaction, copying `set_departed_key_history_inclusion`.** Disconnect and delete enqueue the crawl-free `derive_allocator_equity`. Reconnect and add enqueue that key's `derive_broker_dailies`, whose epilogue already chains the compose. A compose already running when the event lands is caught by extending the compose's existing re-read-before-save hook (Phase 183 D-05, `_markers_rechecked`) to the lifecycle columns (§3.3). | PROD function bodies hold no enqueue today (CODE-R §7, MEASURED). The definer-rights RPC already owns the ownership check and can call the service-role-only `enqueue_compute_job`. |
| How does delete keep history given the cascade? | **Delete becomes a tombstone. The `api_keys` row is never hard-deleted on the user path.** Scrub the credentials, set `disconnected_at` and a new `deleted_at`, keep the row. History stays because nothing is deleted. Remove `delete_allocator_api_key`'s Step 4 last-key wipe. A true hard delete stays only on the account-sanitize path. | 12 FK constraints reference `api_keys(id)`, one of them the self-reference `account_shared_with_api_key_id`. `csv_daily_returns`, `api_key_nav_marks` and `api_key_flow_prices` CASCADE, and `allocator_holdings` RESTRICTs (CODE). Changing FKs to SET NULL breaks the `csv_daily_returns` strategy-XOR-key shape and leaves rows the compose cannot see. The compose loads its key list from `api_keys` with no status filter (`run_derive_allocator_equity_job::_load_keys`, CODE), so a key whose row is gone does not exist for it. A tombstone stays loaded and is classed as departed. |

---

## 1. System overview (new components marked `NEW`, changed ones `MOD`)

```
                      ┌──────────────────── Vercel cron 00:05Z ────────────────────┐
                      │ /api/cron/refresh-benchmark → POST /api/benchmark-refresh  │
                      │   BTC (today)  +  MOD: each priced unit (EUR first)        │
                      └──────────────────────────────┬─────────────────────────────┘
                                                     ▼
                                    benchmark_prices (date, symbol, close_price)
                                    symbol 'BTC' today; MOD: 'EUR' = USD per EUR
                                                     │ (stored closes only, D-17)
 pg_cron 00:40Z                                      │
 enqueue_derive_broker_dailies_for_allocator_keys    │
        │ one job per LIVE key                       ▼
        ▼                          ┌───────────────────────────────────────────────┐
 derive_broker_dailies (per key) ──┤ MOD: unit classifier + priced-unit gate       │
  venue read → native series       │  account_unit.py (EUR floors row)             │
  → USD series / flows / anchor    │  job_worker.py::_convert_native_key_to_usd    │
  (OKX totalEq, Bybit/Binance mark,│  native_to_usd.py (unit-agnostic closes)      │
   Deribit collapsed equity,       │  NEW: per-day "rate missing" naming → key_inputs│
   MT5 equity)                     └───────────────────────────────────────────────┘
        │ writes csv_daily_returns (USD) + allocator_equity_derived 'key_inputs:<key>'
        │ epilogue → _enqueue_allocator_compose
        ▼
 derive_allocator_equity (crawl-free) → compose_allocator_equity
        │  MOD: payload.key_terminals  (per-key USD on the last curve day; Σ = last curve point)
        │  NEW: payload.incomplete_days (day → keys left out for a missing rate)
        ▼
 allocator_equity_derived 'equity_curve'  ──────────────► TS read (queries.ts::getMyAllocationDashboard)
                                                           MOD: AUM = last curve point
                                                           NEW: per-key AUM breakdown from key_terminals
                                                           MOD: Risk weights from key_terminals
                                                           MOD: glance performance from payload.returns
 pg_cron 01:00Z poll_allocator_positions → allocator_holdings
        MOD: non-USD MT5 equity row and EUR/EURR spot priced from benchmark_prices
        (exposure only; never feeds AUM)

 Key lifecycle (UI → definer-rights RPC, same transaction):
   disconnect_allocator_api_key   MOD → enqueue derive_allocator_equity
   delete_allocator_api_key       MOD → tombstone (scrub creds, deleted_at, disconnected_at) + enqueue compose
   reconnect_allocator_api_key    MOD → refuse a tombstone; enqueue derive_broker_dailies(key)
   add (validate-and-encrypt → insert_api_key → holdings sync)  MOD → key derive after first poll
```

### Component responsibilities

| Component | Owns | Status for v1.25 |
|---|---|---|
| `services/account_unit.py::classify_account_currency`, `_NATIVE_FLOORS` | Maps an account currency to a unit and its floors | **MOD**: add an `EUR` floors row. Today EUR raises `AccountCurrencyUnsupported` and key mode skips it as `native_unit` (CODE). |
| `services/native_to_usd.py` (`convert_native_returns_to_usd`, `convert_native_levels_to_usd`, `price_live_balance`, `UsdSeriesConverter`) | Native-to-USD arithmetic at stored daily closes; a missing close leaves the day absent, never forward-filled | **MOD**, docstrings and parameter names only: the arithmetic is unit-agnostic and only the comment "BTC is the only native unit" and the `btc_closes` names are BTC-specific (CODE). |
| `services/benchmark.py::read_btc_closes` / `get_btc_closes` / `fetch_btc_daily_prices` | The one stored-closes reader and the one fetcher | **MOD**: add `read_unit_closes(symbol)` and a per-unit fetch. Leave `get_benchmark_returns`'s `symbol != "BTC"` guard alone; FX is not a benchmark. |
| `routers/cron.py::benchmark_refresh` + Vercel `/api/cron/refresh-benchmark` (00:05Z) | Daily refresh before the 00:40Z derive, failing on a non-2xx | **MOD**: refresh each priced unit, with the same read-back-proves-yesterday rule per symbol. |
| `services/job_worker.py::run_derive_broker_dailies_job` (MT5 arm) | Unit gate (`_BTC_PRICED_UNIT`), the `_native_key_usd` / `_native_unit_key_skip` branch, the anchor ladder | **MOD**: the gate becomes "the unit has a stored-close source", not `== 'BTC'`. |
| `services/job_worker.py::_convert_native_key_to_usd` | USD returns, flows, terminal and hole segments from the native series | Reused unchanged once it takes any unit's closes (CODE). |
| `services/allocator_equity_compose.py::compose_allocator_equity` | Payload contract `{curve, returns, flags, degrade_reasons, is_trustworthy, scalars, inputs, …}` | **MOD**, additive: `key_terminals` and `incomplete_days`. |
| `services/allocator_equity_derive.py::allocator_equity_curve` / `AllocatorEquity` | The per-day `total.add(contrib)` loop over anchored keys (CODE) | **MOD**, additive: also return the last-day `contrib` per key. No math change. |
| `services/external_flows.py::USD_FAMILY` | The "taken 1:1 as USD" set (`USD, USDC, USDT, EURR, DAI`) | **MOD, wide**: EURR leaves the set (ruling 7). See §2.5 for the ripple. |
| `services/allocator_positions.py` (MT5 arm, `MT5_NON_USD_NOTE`, spot pricing) | Holdings and exposure rows | **MOD**: a non-USD MT5 equity row priced from the stored closes. EUR and EURR spot priced the same way, not by venue ticker (§2.6). |
| `delete_allocator_api_key`, `disconnect_allocator_api_key`, `reconnect_allocator_api_key` (SQL) | Key lifecycle | **MOD** (migration): enqueue, tombstone, refuse a tombstone on reconnect. |
| `api_keys` table | Key row | **MOD** (migration): `deleted_at timestamptz`, `api_key_encrypted` made nullable under a CHECK. |
| `src/lib/queries.ts::getMyAllocationDashboard` | Reads the `equity_curve` row and the `key_inputs:` rows | **MOD**: expose `keyTerminals` and `incompleteDays`. |
| `src/app/(dashboard)/allocations/lib/book-figures.ts::bookEquityUsd` | Today's "Allocation equity" (sum of holdings contributions, departed rows included) | **MOD**: no longer an AUM. Keep it only as a labelled holdings subtotal, or delete it (§2.3). |
| `src/app/(dashboard)/allocations/widgets/lib/book-risk-input.ts::perKeyStrategies` | Risk weights from the holdings equity contribution (Deribit gets weight 0) | **MOD**: weights from `keyTerminals`. |
| Holdings tab (`HoldingsTabPanel`, `ExposureByClass`) | Combined exposure | **MOD/NEW**: a per-key exposure breakdown under the combined view (ruling 3), and a per-key header row carrying that key's AUM share. |
| Key manager (`AllocatorExchangeManager`), plus the 21 `src` files that read `from("api_keys")` | Key list, delete dialog | **MOD**: hide or label tombstones; the dialog says history is kept (ruling 4). |

---

## 2. FX conversion and the AUM figure

### 2.1 Why derive, not ingest or read

- **Not at ingest.** The native series is the source of truth (164.6.6.2.1 D-03, `_convert_native_key_to_usd` docstring, CODE).
  - Converting before storage would lose the native series.
  - It would also mean a later rate correction could not be re-applied.
  - The derive re-runs every night over the full native history anyway (the MT5 combine re-reads the deal ledger), so converting there re-prices history for free.
- **Not at read.** The book is summed in Python (compose), and the TS glance and risk read per-key `csv_daily_returns`.
  - Converting at read would need FX in both runtimes and in every reader.
  - It would also break "Σ per key = curve", because the compose must sum USD.
  - The strategy factsheet's TS converter (`src/lib/factsheet/native-to-usd.ts`) is a strategy-path twin and is out of scope (§2.7).
- **At derive.** This is where the BTC key already converts. It writes USD returns, USD flows, a USD realized terminal and a USD anchor into `csv_daily_returns` and `key_inputs:<key>`. Everything after that is USD-only and unchanged (CODE).

### 2.2 Storage and refresh: reuse `benchmark_prices`, one symbol per unit

**Recommendation: no new table.** `benchmark_prices` is already `(date, symbol, close_price)`, has PK `(date, symbol)`, allows public read and service-role write (CODE, baseline).
- Store the rate as `symbol = 'EUR'`, `close_price` = USD per EUR. That is the same orientation as `'BTC'` (USD per BTC).
- Add `read_unit_closes(symbol)` beside `read_btc_closes` and keep its fail-loud contract. A failed read raises, and key mode then retries TRANSIENT. "Nothing stored" is None, and the key is then named unpriced.
- Refresh in the existing 00:05Z cron, before the 00:40Z derive. Apply `benchmark_refresh`'s rule per symbol: answer 200 only when the table holds yesterday's row.
- Add a backfill script modelled on `scripts/backfill_btc_benchmark.py`. Its start is the earliest native day of any non-USD key, because the converter re-prices the full history.

**The source must have a close on every calendar day. This is the hard constraint, not a preference.**
- `convert_native_returns_to_usd` prices day k only when every calendar day in `[d_{k-1}, d_k]` has a usable close (CODE).
- `price_live_balance` prices the live anchor only at the latest completed UTC day's close (D-17, CODE).
- A weekday-only fixing (ECB, Fed H.10) would leave every Saturday, Sunday and holiday unpriced. Monday would then lose its return, and the weekend anchor would be NULL `native_unpriced`.
- **A 24/7 pair keeps the converter strict and unchanged.** The repo already treats Binance `BTCUSDT` daily klines as BTC/USD.
  - A public-endpoint probe on 2026-12-19 returned `EURUSDT` daily klines for 12-17, 12-18 and 12-19 (LOW). 12-19 is a Saturday, so the probe is direct evidence of a weekend candle; it was still in progress.
  - Weekend coverage, depth, and USDT-as-USD for a fiat rate are for STACK.md and a founder confirmation.
- **If a weekday-only official fixing is chosen anyway,** carrying the last fixing becomes a stored, explicit fact.
  - Write a row for every calendar day and record that it was carried.
  - That needs a `source` or `carried_from` column, which `benchmark_prices` lacks. It would justify a new table, and the "weekend carry is not a missing rate" rule would need a founder ruling.
  - Do not add a forward-fill inside the converter. Its docstring forbids that, and both runtimes share the oracle fixture `tests/fixtures/native_to_usd_oracle.json`.

⚠️ **Conflict with STACK.md, surfaced and not averaged (Rule 7).**
- STACK.md recommends the ECB official fixing (`EXR.D.USD.EUR.SP00.A`), with Frankfurter pinned to ECB as the fallback. It stores only real fixings and carries across non-publication days at read time, with a span limit.
- This file recommends a 24/7 pair, which keeps the converter's no-forward-fill rule unchanged.
- Both agree on everything else: storage in `benchmark_prices` with `symbol='EUR'`, no migration, conversion at derive, and a founder ruling on the carry.
- **The tie-breaker is the founder's ruling on whether FX may be carried.** If ECB is chosen, the carry must live in ONE place, the closes loader (`read_unit_closes`). That loader returns a dense daily series and marks each carried day, so `convert_native_*` stays strict and the Python and TS twins read the same dense series.
- Never carry in two places, and never carry inside the converter.

### 2.3 AUM: one figure, one breakdown, one writer

**Headline AUM** = `allocator_equity_derived(kind='equity_curve').payload.curve[-1].equity_usd`.
- This is ruling 1. PROD shows it already equals Σ of the per-key anchors to about $1 (CODE-R §1.1).
- Freshness comes from that row's `computed_at`, never `last_sync_at`.

**Per-key breakdown.** Add `key_terminals: [{api_key_id, usd, day, basis}]` to the payload (additive; an old reader ignores it).
- Produce it from the `contrib` series inside `allocator_equity_curve`'s summing loop, evaluated on `union_days[-1]` (CODE: `total = total.add(contrib, fill_value=0.0)`).
- Return it on `AllocatorEquity` as a new field, so `compose` copies it without re-deriving anything. That keeps the compose module's "never re-derives" rule.
- Assert `abs(Σ key_terminals.usd − curve[-1].equity_usd) ≤ 1e-6 · |curve[-1]|` before writing. A mismatch is a `NavReconstructionError`, never a published row.
- ⚠️ The compose module's docstring calls `allocator_equity_derive` the FROZEN P115 core.
  - Adding an output field changes no arithmetic, but it should still go through as a reviewed act. The e2 parity and oracle suites (`test_e2_equity_curve_layer.py`, `test_e2_parity_oracle.py`, `test_e2_seam_ledger.py`, `test_e2_segment_blend_wiring.py`) must stay byte-identical on `equity`.
  - No test pins `AllocatorEquity`'s field set (grep, CODE).
- **The additive field is safe for the current reader (CODE).** `queries.ts::derivedPayloadRejection` and `extractTrustworthyDerivedSeries` check only `version`, `is_trustworthy` and the shapes of `curve` and `returns`, so an unknown key does not reject the row. The Python change can therefore ship before the TS reader.
  - The one key-set pin found is on a `key_inputs` row (`test_allocator_equity_dropped_day_pnl.py`, `assert set(payload) == {…}`).
  - Adding an always-present `basis` field to `key_inputs` moves that pin. Write it only when it is not the default, or update the pin in the same plan.

How each special key appears, by construction rather than by a TS rule:

| Key state on the last day | `contrib` | Shown as |
|---|---|---|
| Live, anchored | its USD level | its row |
| Live, stale mark carried (`stale_mark_carry`, e.g. a Bybit UTA refusal) | the carried level (`ffill` past `key_last`) | its row, with `basis: "carried"` and the carry's day. **Must be visibly marked**: this is the untrustworthy case on PROD. |
| Rotated out / departed and clipped | 0 | not in the list (or a 0 row, "left on <day>") |
| Shared account, one exchange account under several logins (`account_groups`, `stitch_shared_account`) | counted once, under the holder that owns the day | one row for the account. The other logins are named "same account as …", never a second amount. |
| Native key, no close for the last day (`native_unpriced`) | absent | a named "rate missing" row with no amount, and the AUM headline says it is incomplete (§2.4) |
| Dust / nonpositive / no-capital exited | absent (dropped before the loop) | not listed, or listed with 0 and its reason |

**What happens to "Allocation equity" (`bookEquityUsd`).**
- It sums holdings rows taken at the 01:00Z poll, includes departed keys' stale rows (WINDOWS #66), and has no Deribit rows. On PROD it disagrees with the curve by up to about 66× (CODE-R §1.2).
- Under ruling 6, holdings may show notional but never feed AUM.
- So it must stop being presented as the book's size. The glance, the Holdings header and `AllocationsTabs` read the headline AUM and `key_terminals` instead.
- The Holdings tab gets a per-key header row ("<key>: $X of AUM") from `key_terminals`, with that key's positions (exposure) under it.
  - This satisfies ruling 1's "Deribit gets a collateral/anchor row" without building a Deribit spot holdings path: the Deribit key's header carries its equity from the compose.
  - The founder should confirm that a header row is the "collateral row" meant.

**Ruling 6 needs the anchor basis verified per venue, and one silent fallback exists (CODE).**
- In key mode, `equity` for Bybit and Binance comes from `exchange.py::fetch_account_equity_and_upnl_usd`:
  - Bybit: the stable-coin wallet sum.
  - Binance: the USDT wallet alone.
  - Both are realized basis, with no uPnL.
- The mark-to-market figure ("wallet + position open profit", Bybit `totalEquity`) comes from `equity_reconstruction.py::read_marked_equity_usd` through `_read_marked_equity_once_per_day`, as a stored NAV mark.
- The anchor ladder in `run_derive_broker_dailies_job` takes today's stored mark (`_anchor_mark.nav_usd`), else a stale stored mark, else `equity`.
- **Consequence:** a Binance or Bybit key whose mark is refused and that has no stored mark gets an AUM leg on the wallet-only basis, and nothing says so.
- The AUM phase must either refuse that fallback by name (a null anchor with a new reason) or stamp the basis into `key_inputs` and `key_terminals.basis`.
- OKX (`totalEq`) and MT5 (`account_info().equity`) include uPnL in the field itself.
- Deribit's `account_state.collapsed_equity_usd` has a separate `collapsed_upnl_usd`. Whether the equity already includes it is unverified, so check it at plan time (INFERRED).
- The ruling-6 oracle test belongs at this seam (the leveraged-perp case, where notional is far above equity, and no double count).

**Risk weights and the glance performance read the same row.**
- `book-risk-input.ts::perKeyStrategies` weights from holdings, which gives Deribit 0 (CODE). Change it to `key_terminals` (or prior-day levels, if per-day weights are wanted later).
- The glance's TWR, Sharpe and Max DD (`queries.ts::liveBaselineMetricsFromPerKeyDailies`, a TS blend weighted by holdings) should read `payload.returns` (the Python book series) so the book has one performance series.
- The asset class for annualisation comes from the legs: 252 only when every counted leg is MT5, otherwise 365. Today the factsheet hard-codes `"crypto"` (CODE-R §3).

### 2.4 "A missing rate marks the day incomplete": a new, day-level component

Today trust is whole-curve. `is_trustworthy` is false only on a blocking `DegradeReason`, and a missing BTC close is benign (`_NATIVE_UNPRICED_KEY_OMITTED`): the key leaves that day by name through the T1/I2 hole machinery (CODE). Ruling 7 says a missing rate is a named, non-benign gap and the book is incomplete for that day. That is new.
- **Keep the existing mechanics.** `unpriced_days`, `segment_terminals` and `hole_segment_ends` already keep a missing-close day from becoming a fake return; the key exits and rejoins at its own levels. Generalised to any unit, they apply to EUR unchanged.
- **Add `payload.incomplete_days: [{day, api_key_ids, reason: "rate_missing"}]`** and a flag token outside the benign set, so a reader cannot treat it as nothing.
- **The UI marks those days** on the curve and in the KPI caption.
- **When the last curve day is incomplete, the AUM headline carries "incomplete: <key> has no <unit> rate for <day>"** instead of a bare dollar figure without that key.
- **Do not add it as a blocking `DegradeReason`.** That would put the whole book in the "rebuilding" state for one missing day, which is wider than the ruling's "for that day". Confirm this reading with the founder.
- The BTC path should get the same marker, or the two units would disagree on what a missing close means. That moves current BTC-key behaviour, so check the 155.2 freeze (MT5-BTC keys).

### 2.5 EURR leaves `USD_FAMILY`: the ripple (CODE, grep at the v1.25 start)

`USD_FAMILY` (`external_flows.py`) is read by:
- `account_unit.py`: the MT5 unit.
- `deribit_txn.py`: `_LINEAR_CURRENCIES = USD_FAMILY`, the `_EURR` linear-margin marker, and the cash and coin split.
- `deribit_ingest.py`: the cash wedge, the native floors and the per-currency valuation.
- `native_nav.py`: the `MarkBranch.USD_FAMILY` 1.0 mark, with a disjointness check against the indexable currencies.
- `allocated_capital.py`: P&L valuation.
- `sfox_read.py`.

Consequences:
- Moving EURR out makes it an indexed currency on the Deribit path. It then needs a daily mark from the same `benchmark_prices` `'EUR'` series. The assumption that EURR is priced at EUR/USD needs a founder confirmation; a depeg would not be seen.
- `native_nav`'s disjointness assert will fail loud if EURR is put in both sets. That is the intended guard.
- **This is not book-only.** Deribit **strategies** read the same sets, so their figures move too.
- The holdings-side `closed_sets.py::STABLECOINS` does not contain EURR or EUR (CODE). The two sets already disagree, and this ruling aligns them.
- PROD has 0 EUR or EURR holdings rows (CODE-R §4), so the effect today is latent. It still deserves its own plan, with Deribit oracle tests.

### 2.6 Holdings and exposure in other currencies

- **MT5 non-USD account.**
  - `allocator_positions.py` returns `MT5_NON_USD_NOTE` for EUR and skips it (CODE).
  - Price the equity row from the same stored close as the derive, using the latest completed day as `price_live_balance` does. That way a key's holdings row and its anchor share a price day.
  - With no close, write the existing `native_unpriced:<key>` marker (`NATIVE_UNPRICED_KIND_PREFIX`).
  - Also value USDT, USDC and DAI MT5 accounts, which the poll skips today while the derive counts them (CODE-R §4).
- **Exchange EUR / EURR spot.**
  - Today these go through the `{asset}/USDT` venue ticker (CODE: `allocator_positions.py`), not a daily rate.
  - Ruling 7 says "daily FX rate". Using the stored `'EUR'` close for fiat and euro-stablecoin balances keeps one fiat price source across MT5, Deribit and spot.
  - Coins keep venue tickers.
  - **Exchange anchors read the venue's own USD field** (OKX `totalEq`, Bybit `totalEquity` via the mark). The venue has already converted EUR there, so no FX is applied to those anchors. FX applies only where our code sums per currency: MT5, Deribit per-currency equity, Bybit's stable-wallet fallback, Binance's wallet total, and holdings.

### 2.7 Explicitly out of the FX change

- The strategy (non-key) MT5 path keeps refusing EUR with `"Returns in EUR are not supported yet"` (`run_derive_broker_dailies_job`, `is_key_mode` false). The milestone is the book.
- The TS `native-to-usd.ts` / `readBtcCloses` stays BTC-only.
- If the founder wants EUR strategies too, that is a separate phase. It needs the TS twin and the shared oracle fixture extended.

### 2.8 Options cash-wallet legs (ruling 5: same rule as Phase 252, per leg)

- **The strategy trigger cannot be reused as it stands.**
  - `headline-basis.ts::isOptionsCashWalletBook` reads `data_quality_flags.mtm_gated_reason === "unsmoothed_options_book"` on a strategy row. That value is stamped by `stitch_composite.py`'s composite job.
  - The book has no such row and no stamp (CODE).
- **The book's integration point already exists, per key.**
  - The Deribit key-mode derive writes the present-only booleans `options_cash_basis` and `options_activity` into `key_inputs:<key>` (`run_derive_broker_dailies_job`, `_options_cash_basis_caveat`, CODE).
  - `queries.ts::readMarksStart` already reads them for the drawn keys, failing OPEN on a read error.
  - It hands `optionsCashBasis` to `allocator-portfolio-payload.ts` and `AllocationDashboardV2`, where today it raises only a caveat (CODE).
- **NEW: one book-side verdict function in TS,** the twin of `isOptionsCashWalletBook`. It takes the per-key list rather than a strategy blob and returns the legs whose cash-basis returns the book draws.
  - Every surface asks it, the way `isOptionsCashWalletBook` is the one owner on the strategy side: the glance, the factsheet payload, the Risk widgets and the per-key risk rows.
  - Expose `readMarksStart`'s per-key booleans as a list (`optionsCashBasisKeyIds`). Today they are folded into one boolean.
- **What it withholds.**
  - AUM, the curve and `key_terminals` are untouched, because they include the Deribit leg (ruling 5).
  - Return and risk figures computed on the book series (TWR, CAGR, Sharpe, drawdown, VaR, tail, regime, alpha) are withheld by name, or marked with the Phase 252 strategy note, while a drawn leg is cash-basis.
  - Per-key risk rows (RiskDecomposition, Correlation) are withheld for that leg only.
  - "Withheld" versus "marked" should mirror 252's choice, a named withhold.
  - ⚠️ **Consequence to show the founder:** three PROD books have a Deribit options account as their largest leg (CODE-R §1, §3), so their headline return and risk figures would be withheld.
- **No Python change is needed for the verdict.** Python should not drop the leg from `returns`: that would publish a return series for a book that does not exist, an invented figure.

---

## 3. Recompute on key lifecycle

### 3.1 What each event needs

| Event | What changed | Job to enqueue | Why that job |
|---|---|---|---|
| Disconnect | key becomes departed; `departed_history_inclusion` clips it at the `disconnected_at` day | `derive_allocator_equity` (allocator-scoped) | crawl-free; reads `key_inputs` and `csv_daily_returns` already stored. A departed key is never crawled again (`enqueue_derive_broker_dailies_for_allocator_keys` filters `disconnected_at IS NULL`, CODE). |
| Delete (tombstone) | same as disconnect, plus credentials gone | `derive_allocator_equity` | same |
| Reconnect | key live again; its stored inputs are stale since departure | `derive_broker_dailies` (`p_api_key_id`) | refreshes the series and anchor; its epilogue calls `_enqueue_allocator_compose`, so the compose follows |
| Add | new key, no inputs yet | `derive_broker_dailies` after the first holdings poll | `ACCOUNT_IDENTITY_PENDING` blocks the book while two keys on one venue have no stamped identity; the poll stamps it (CODE-R §2). Enqueue the derive on the poll's first success for a key with no `key_inputs` row, or with `p_run_at` after it, and verify which stamps identity first at plan time. |
| History switch | already enqueues (`set_departed_key_history_inclusion`) | unchanged | precedent |

### 3.2 Mechanism

- **Enqueue inside the RPC, same transaction, after the state change.**
  - `enqueue_compute_job` is granted to `service_role` only (CODE, baseline).
  - The lifecycle RPCs are `SECURITY DEFINER` and already verify `auth.uid()` ownership, so they can call it as definer, the way `set_departed_key_history_inclusion` does.
  - A trigger on `api_keys` is the wrong place. Eight user triggers exist (CODE-R §7), the worker writes to `api_keys` too, and a trigger would fire on worker writes.
- **Copy `set_departed_key_history_inclusion`'s in-flight handling, not a bare `PERFORM enqueue_compute_job(...)`.** It locks the allocator's in-flight compose rows, promotes a `failed_retry` row to `pending`, and raises named 55006 errors on the races (CODE).
- **Schema-qualify every reference.** Re-base each `CREATE OR REPLACE` on the latest body: `supabase/schema/functions/*.sql` holds the generated canonical bodies.
- **Pin the grants after every DROP + CREATE** (CLAUDE.md, `insert_api_key` comment).

### 3.3 The race to design for: a compose already running

- `_enqueue_compute_job_internal` returns the existing job id while one is `pending`, `running` or `done_pending_children` (CODE).
- So a disconnect that lands while a compose runs is folded into that compose, which may have read the key set before the change. The change then waits for the next night.
- `set_departed_key_history_inclusion` answers this by refusing with 55006. Refusing a disconnect or a delete is worse UX, and open TODO `[164.9.3.2.1-OQ1-DEPARTED-KEY-55006-DEFEATS-RETRY]` already shows the 55006 path hurting retries.
- **Recommendation: extend the hook that already solves this for share markers, and add no new column.**
  - `run_derive_allocator_equity_job` step 5a (Phase 183 D-05) re-reads `api_keys` just before saving and compares a marker set taken at load, `(id, account_shared_with_api_key_id, account_share_kind)`.
  - On a change it recomposes ONCE inside the same job (`_markers_rechecked=True`). On a second change it ends TRANSIENT, so the queue's retry re-reads (CODE).
  - Add the lifecycle columns to that tuple: `disconnected_at`, `deleted_at`, `is_active`, `sync_status`, `history_inclusion`.
  - A disconnect or delete that lands while a compose runs is then always reflected in the curve that job saves, or in its retry.
  - ⚠️ `sync_status` is written by the worker's own poll and derive jobs too. Including it may cause extra recomposes when a sibling key's poll flips it mid-compose. Measure that, or include only the departed-relevant transitions (`revoked`, `sign_in_failed`, `error`).
- The one gap left is a compose that FINISHED between the RPC's dedup check and its commit. The RPC's enqueue then creates a fresh pending job, which is correct.
- The dashboard can show "updating" while an allocator-scoped `derive_allocator_equity` job is in flight for the user (read `compute_jobs` under owner RLS, or expose it on the payload).

### 3.4 Order of shipping

The migration PR (RPC bodies and columns) merges first, applies to TEST and then auto-applies to PROD with no human stop (CLAUDE.md, 2026-09-23). The app PR that relies on it comes after.
- Every review the migration needs (migration-reviewer, rls-policy-auditor, the `lint-migration-*` linters) happens before the merge.
- No data-reading `DO`-block guard is allowed (`scripts/lint-migration-data-dependence.mjs`).
- No role switch is allowed (`scripts/lint-migration-role-switch.mjs`).

---

## 4. Delete keeps history: the tombstone

### 4.1 Today (CODE)

`delete_allocator_api_key(p_api_key_id, p_cascade_holdings)` works in this order:
1. It deletes holdings, if asked.
2. It runs `DELETE FROM api_keys`.
3. When no key is left, it deletes `equity_curve` and the key's `key_inputs` (Step 4).

Without `p_cascade_holdings` the delete fails on `allocator_holdings_api_key_id_fkey ON DELETE RESTRICT`.

FKs on `api_keys(id)`:

| ON DELETE | Tables |
|---|---|
| CASCADE | `csv_daily_returns`, `api_key_nav_marks`, `api_key_flow_prices`, `compute_jobs`, `compute_job_attempt_failures`, `key_permission_audit`, `mt5_server_clock_readings`, `strategy_fills_reread_bounds`, `strategy_keys` |
| SET NULL | `strategies.api_key_id`, `api_keys.account_shared_with_api_key_id` |

So a delete erases the key's whole series and marks, and the compose forgets the key. `run_derive_allocator_equity_job::_load_keys` selects every `api_keys` row of the user, with no status filter, and feeds them to `departed_history_inclusion` (CODE). A tombstone (`is_active=false`, `disconnected_at` set) is therefore still loaded and classed as departed, not eligible, which is the behaviour ruling 4 needs.

### 4.2 Target

`delete_allocator_api_key` becomes:
1. Lock, as today (`pg_advisory_xact_lock(hashtext('alloc:'||uid))`), and check ownership, as today.
2. `UPDATE api_keys SET deleted_at = now(), disconnected_at = COALESCE(disconnected_at, now()), api_key_encrypted = NULL, api_secret_encrypted = NULL, passphrase_encrypted = NULL, dek_encrypted = NULL, nonce = NULL, is_active = false, sync_status = <keep or 'idle'>`.
3. Leave holdings rows in place (they are history; §4.3 on reading them).
4. Enqueue the compose (§3).
5. Delete nothing. Step 4's last-key wipe is removed: it contradicts ruling 4.

Schema changes:
- `deleted_at timestamptz NULL`. No other column: the race is handled by the existing re-read hook (§3.3).
- `api_key_encrypted` drops `NOT NULL` and gains `CHECK (api_key_encrypted IS NOT NULL OR deleted_at IS NOT NULL)`.
- `p_cascade_holdings` stays in the signature, so PostgREST resolves the same overload, but no longer hard-deletes.
- Re-issue the grants on any DROP.

### 4.3 Consequences to plan

- **Reconnect must refuse a tombstone.** `reconnect_allocator_api_key` only clears `disconnected_at` (CODE). Add `IF deleted_at IS NOT NULL THEN RAISE 'KEY_DELETED'`. To re-add the account, the user adds a new key.
  - The unique index `api_keys_user_exchange_venue_account_uniq` applies while `disconnected_at IS NULL` (CODE-R §2), and the tombstone sets it, so the slot is free.
  - The new key's history then joins the old one through the existing known-account bound in `departed_history_inclusion` (a live key bounds the departed key to the day before its first returns day).
- **Conflict to surface: unknown-identity keys are excluded from history by default (founder-confirmed 2026-09-25, `departed_history_inclusion`).**
  - Ruling 4 (2026-12-19) says a delete keeps the key's past figures.
  - Most PROD Bybit keys have NULL `venue_account_id` (CODE-R §1.1), so "kept" rows would still not count.
  - The default is a double-count guard. Two NULL-identity Bybit keys on one account are counted twice in holdings on one PROD book.
  - Recommendation:
    - Ruling 4 governs the mechanism: nothing is erased.
    - The inclusion default stays.
    - The delete dialog warns, names it, and offers the existing include switch.
  - This needs the founder's explicit confirmation. The rulings do not settle it; that is Rule 7, surfaced rather than averaged.
- **Holdings rows of a tombstoned or departed key must not count as current.**
  - Neither as AUM (already solved: AUM comes from the compose, §2.3) nor as current exposure.
  - `latest-holdings-per-key.ts::fetchLatestHoldingsPerKey` reads all of the owner's keys with no status filter (CODE-R §1.2).
  - Filter departed and tombstoned keys out of the current view, behind the existing "Show revoked-key holdings" toggle.
- **Strategy links.**
  - A strategy-linked key can also be in the book (memory: shared keys).
  - A tombstone keeps the `strategy_keys` row (no cascade fires), so the strategy refresh would try to use a key with no credentials.
  - Decide at plan time: either refuse the delete while the key feeds a strategy (`runDeleteChecks` already counts feeds) or unlink in the same transaction.
- **Readers of `api_keys` must treat a tombstone as departed.**
  - 21 non-test `src` files read `from("api_keys")` (CODE), plus Python readers.
  - Readers that filter `disconnected_at IS NULL` already exclude it (`eligible_key_predicate`, the nightly fan-out).
  - The key list should show it once as "deleted, history kept", or hide it behind the departed-history note.
  - A decrypt of a tombstone fails loud by construction, with no credentials to read.
- **Account sanitize / GDPR stays a true delete.**
  - The `auth.users` cascade and the `quantalyze.sanitize_in_progress='on'` exemption (memory) are unchanged.
  - `gdpr-export-manifest.ts` should list `deleted_at`.

---

## 5. Data flow after v1.25

### Nightly

1. **00:05Z** benchmark refresh writes `BTC` and `EUR` closes for yesterday. It fails red on a missing day.
2. **00:40Z** fan-out runs one `derive_broker_dailies` per live key. Each one:
   - classifies the unit;
   - reads the closes for that unit (TRANSIENT retry on a failed read);
   - writes USD `csv_daily_returns` and `key_inputs:<key>`, with `anchor_usd`, `unpriced_days`, `segment_terminals`, the anchor `basis` and the missing-rate days;
   - in its epilogue, enqueues the compose.
3. The compose writes `equity_curve` with `curve`, `returns`, `key_terminals` and `incomplete_days`. It asserts Σ `key_terminals` = the last curve point.
4. **01:00Z** the poll writes `allocator_holdings` (exposure), priced from the same closes for fiat.
5. The TS read takes AUM, the breakdown, performance (`returns`) and the risk weights from one `equity_curve` row, and exposure from holdings, with departed keys filtered.

### Lifecycle

```
UI delete → delete_allocator_api_key (tombstone + stamp + enqueue compose)
          → worker compose (reads stamp; re-enqueues once if newer)
          → equity_curve row (key clipped at its end day; history kept)
          → dashboard "updating" until computed_at ≥ newest stamp
```

---

## 6. Patterns to follow

**One writer for a figure and its parts.** A breakdown is produced in the same loop as its total and asserted equal before the write.
```python
# allocator_equity_derive.py::allocator_equity_curve (additive)
last_day = union_days[-1]
terminals[k] = float(contrib.loc[last_day])          # inside the existing per-key loop
...
if abs(sum(terminals.values()) - float(total.iloc[-1])) > 1e-6 * abs(float(total.iloc[-1])):
    raise NavReconstructionError("key terminals do not sum to the curve's last point")
```

**A priced unit is data, not a branch.**
```python
# job_worker.py, replacing `_mt5_unit.code == _BTC_PRICED_UNIT`
PRICED_UNIT_SYMBOL: Final[Mapping[str, str]] = {"BTC": "BTC", "EUR": "EUR"}
_native_key_usd = is_key_mode and _mt5_unit.native and _mt5_unit.code in PRICED_UNIT_SYMBOL
closes = await read_unit_closes(PRICED_UNIT_SYMBOL[_mt5_unit.code])   # raises on a failed read
```

**Lifecycle enqueue inside the definer RPC,** with `set_departed_key_history_inclusion`'s lock and `failed_retry` promotion, never a trigger.

**Additive payload fields.** `key_terminals` and `incomplete_days` are present only when computed, and the TS reader tolerates their absence. The new reader can then deploy before the first nightly compose that writes them, and a pre-v1.25 row never breaks the page.

## 7. Anti-patterns

| Anti-pattern | Why wrong | Instead |
|---|---|---|
| Sum `key_inputs.anchor_usd` in TS for the breakdown | Rotated, departed, clipped and carried keys differ from the curve's last-day contribution, and shared accounts would count twice | `key_terminals` from the compose |
| Keep `bookEquityUsd` as the AUM | Different instant, notional mixed in, departed rows included, Deribit missing | Headline from the curve, holdings as exposure |
| Forward-fill a missing FX rate in the converter | Breaks the strict-close rule both runtimes share, and invents a price | A 24/7 source, or stored explicit carry rows with provenance |
| Convert at read in TS | Two runtimes, and the compose would sum mixed units | Convert at derive |
| Change FKs to `SET NULL` to keep history | `csv_daily_returns` strategy-XOR-key shape breaks; the compose cannot see an orphan key | Tombstone |
| Enqueue from an `api_keys` trigger | Fires on worker writes; eight triggers already exist | Inside the user RPCs |
| Flip `is_trustworthy` for one missing rate | Puts the whole history in the "rebuilding" state | Day-level `incomplete_days` plus a non-benign flag |
| Remove EURR from `USD_FAMILY` inside a "book" plan without strategy tests | Deribit strategy figures move silently | Its own plan, with Deribit oracles on both paths |

## 8. Integration points

### External

| Service | Pattern | Notes |
|---|---|---|
| FX source (STACK.md decides) | Daily fetch into `benchmark_prices`, behind the existing 00:05Z cron | Must cover every calendar day (§2.2). The `EURUSDT` 24/7 probe is LOW confidence; confirm the history depth for the backfill. |
| MT5 `account_info().currency` / `equity` | Already read per derive | "in the deposit currency" (MQL5 docs, CODE-R §4) |
| Bybit / Binance mark reads | `equity_reconstruction.py::read_marked_equity_usd` | Basis fallback hazard (§2.3) |
| OKX `totalEq` | USD per the OKX v5 docs | No FX |

### Internal boundaries

| Boundary | Communication | Notes |
|---|---|---|
| Derive → compose | `key_inputs:<key>` JSONB rows plus `csv_daily_returns` | Add the missing-rate days and the anchor `basis`; keep each field additive (no payload version on this row, CODE) |
| Compose → TS | `equity_curve` JSONB, version 2 | Additive `key_terminals`, `incomplete_days`; the TS row validator must accept the new fields without rejecting the row |
| UI → lifecycle RPCs | PostgREST RPC | One overload each; named-notation callers |
| Lifecycle RPC → worker | `compute_jobs` via `enqueue_compute_job` | In-flight dedup; the follow-up stamp (§3.3) |
| Python USD sets ↔ TS | `USD_FAMILY` / `STABLECOINS` / `price_rule._STABLE_VALUE` | EURR alignment (§2.5) |

---

## 9. New vs modified

**NEW**
- `benchmark.py::read_unit_closes` and a per-unit fetch.
- An FX backfill script.
- An `EUR` row in `_NATIVE_FLOORS`.
- `PRICED_UNIT_SYMBOL`.
- Payload fields `key_terminals` and `incomplete_days`, and an `AllocatorEquity` terminal field.
- `api_keys.deleted_at`.
- A `KEY_DELETED` refusal.
- The book-side options verdict function (§2.8) and `optionsCashBasisKeyIds`.
- A per-key exposure breakdown UI.
- A per-key AUM header row.
- Oracle tests:
  - leveraged perp, where AUM equals equity;
  - no double counting of uPnL;
  - EUR MT5 at a known rate;
  - a missing rate day;
  - Σ terminals = the curve's last point;
  - OKX(BTC) + Binance + MT5(EUR) + Deribit in one book.
- E2E tests for add, disconnect, delete and reconnect.

**MODIFIED**
- `benchmark_refresh` (multi-symbol).
- `run_derive_broker_dailies_job`: the MT5 unit gate and the anchor basis stamp, plus the Binance/Bybit fallback rule.
- `native_to_usd.py`: names and docs.
- `allocator_equity_curve` and `compose_allocator_equity`: additive.
- `USD_FAMILY` and its consumers (§2.5).
- `allocator_positions.py`: MT5 non-USD and USD-family rows, fiat spot.
- `delete_` / `disconnect_` / `reconnect_allocator_api_key`.
- `run_derive_allocator_equity_job` step 5a: the re-read marker tuple gains the lifecycle columns (§3.3).
- `api_keys` constraints.
- `queries.ts::getMyAllocationDashboard`: new fields; glance performance from `returns`; asset class from legs.
- `book-figures.ts`.
- `book-risk-input.ts::perKeyStrategies`.
- `latest-holdings-per-key.ts`: departed filter for the current view.
- Holdings, Exposure and glance components.
- `AllocatorExchangeManager`: delete copy, tombstone display.
- `gdpr-export-manifest.ts`.

**UNCHANGED, by design**
- The return and blend math (`portfolio_returns`, `replay_key_equity`, `segment_coverage`).
- `convert_native_returns_to_usd`'s arithmetic.
- The strategy MT5 EUR refusal.
- The TS `native-to-usd.ts`.
- The departed-history rules: the unknown-identity default pends a founder confirmation (§4.3).

## 10. Suggested build order

| # | Work | Depends on | Notes |
|---|---|---|---|
| 0 | BOOKBASELINE records (CODE-R §9 A) | — | Runs alongside everything; holds the founder's waits |
| 1 | **Compose emits `key_terminals`** (Python, additive, no migration) + the sum assertion | — | Unblocks AUM, breakdown and risk weights. Needs a Railway deploy and one nightly compose before the field exists on PROD |
| 2 | **FX data foundation**: `read_unit_closes`, multi-symbol refresh, backfill, `EUR` floors | STACK.md source decision | No consumer change yet; runs in parallel with 1 |
| 3 | **AUM read side** (TS): headline from the curve, breakdown and Holdings header rows, Risk weights, glance from `returns`, asset class from legs; `bookEquityUsd` demoted; departed filter on current holdings | 1 (tolerates absence) | Ruling-6 per-venue basis work lands here or in 4: the Binance/Bybit fallback, the Deribit uPnL check, oracle tests |
| 4 | **FX consumers**: MT5 EUR key-mode conversion, `incomplete_days` marker, poll pricing for MT5 non-USD and USD-family rows and fiat spot | 2, 1 | Check the 155.2 freeze before moving any MT5 figure; `[274-EMPTY-COMBINE-MARKS-CRASH]` is on the Binance add path |
| 4b | **EURR out of `USD_FAMILY`**, its own plan | 2 | Deribit strategies move too; Deribit oracles on both paths |
| 5a | **Lifecycle migration PR**: `deleted_at` and its constraint, RPC enqueues, `KEY_DELETED`, Step 4 removed | — | Merges alone, TEST then PROD automatically; migration and RLS reviewers clean before the merge |
| 5b | **Lifecycle app PR**: lifecycle columns in the compose's step-5a re-read (Python), delete dialog copy, tombstone display, key-list and reader filters, add→derive chain, e2e tests | 5a applied on PROD | Ship after 5a's PROD apply |
| 6 | Per-key exposure breakdown UI (ruling 3) | 3 (supersession and departed filter shared) | Independent of FX |
| 6b | Options cash-wallet withhold per leg (ruling 5, §2.8): TS verdict plus per-key list from `readMarksStart` | 3 (the surfaces it gates) | TS only; show the founder that three PROD books lose their headline return and risk figures |
| 7 | BOOKUAT with the founder | 3, 4, 5b, 6 deployed (Vercel and Railway) | Founder wait only |

**Ordering rationale.**
- 1 comes first because AUM, breakdown and risk all read its field, and it is additive Python with no migration.
- FX (2→4) is the longest chain and touches MT5 under the 155.2 freeze, so it starts early, in parallel.
- Lifecycle needs a migration, which must merge alone and before its app PR.
- 4b is split out because it is the one change that moves strategy figures.

## 11. Scaling

Six PROD books with up to 9 keys each. The compose is crawl-free and per allocator, so scale is not a v1.25 concern. A lifecycle enqueue adds at most one compose per event (dedup, plus at most one follow-up). The FX refresh adds one fetch per unit per day.

## 12. Open questions for plan time

1. **FX source: the open conflict with STACK.md (§2.2).** This file says a 24/7 pair (`EURUSDT`), which keeps the converter strict. STACK.md says the ECB fixing with a read-time carry. Either way the founder must rule on whether FX may be carried. If it may, the carry lives only in `read_unit_closes`.
2. **EURR priced at EUR/USD:** is that an acceptable peg assumption?
3. **"Non-benign" scope:** a day-level marker (recommended) or the whole book untrustworthy?
4. **Unknown-identity departed keys after a delete:** keep the 2026-09-25 exclusion default (recommended), or include them by default?
5. **The Deribit "collateral row":** does the per-key header in Holdings satisfy ruling 1?
6. **A tombstoned key still linked to a strategy:** refuse the delete or unlink?
7. **Deribit `collapsed_equity_usd`:** does it already include `collapsed_upnl_usd`? Verify in `deribit_ingest.py` before writing the ruling-6 oracle.
8. **Add-key ordering:** does the first derive need the poll's identity stamp first? Verify in `account_identity.py` and the derive's identity read.

## Sources

- Code at the v1.25 start commit (CODE):
  - `analytics-service/services/{account_unit,native_to_usd,benchmark,allocator_equity_compose,allocator_equity_derive,job_worker,exchange,equity_reconstruction,allocator_positions,closed_sets,external_flows,deribit_ingest,allocated_capital}.py`
  - `analytics-service/routers/cron.py::benchmark_refresh`
  - `vercel.json` crons
  - `supabase/schema/baseline.sql`: the `api_keys` DDL, the FKs, the `benchmark_prices` RLS, the `enqueue_compute_job` grants
  - `supabase/schema/functions/{delete,disconnect,reconnect}_allocator_api_key.sql`, `set_departed_key_history_inclusion.sql`, `enqueue_compute_job.sql`, `_enqueue_compute_job_internal.sql`, `enqueue_derive_broker_dailies_for_allocator_keys.sql`, `request_allocator_holdings_sync.sql`
  - `src/app/(dashboard)/allocations/lib/book-figures.ts`, `widgets/lib/book-risk-input.ts`, `src/lib/queries.ts`, `src/lib/factsheet/headline-basis.ts`
- `.planning/research/v1.25-CODEBASE-RESEARCH.md`: PROD readings and the founder rulings (CODE-R; MEASURED there).
- Binance public market-data endpoint, `EURUSDT` 1d klines, probed 2026-12-19 (LOW, via `classify-confidence --provider webfetch`).

---
*Architecture research for: v1.25 PORTFOLIO, a multi-key allocator book*
*Researched: 2026-12-19*
