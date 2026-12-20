# Pitfalls Research

**Domain:** a multi-venue allocator book (one portfolio across OKX, Binance, Bybit UTA, Deribit and MT5) with combined AUM, performance, holdings, exposure and risk. This file covers what goes wrong when those features are ADDED to the existing Quantalyze derive, compose and holdings stack.
**Researched:** 2026-12-19
**Confidence:** MEDIUM overall.
- Code facts are mine, read at the v1.25 worktree head `29f309601`. They are labelled **CODE**.
- PROD facts are taken from `v1.25-CODEBASE-RESEARCH.md` §1 and labelled **PROD (research file)**. I did not query PROD.
- Venue-doc facts were read through WebFetch and WebSearch. The repo's `classify-confidence` seam rates both providers **LOW**, even when cross-checked. They are labelled **DOC (LOW)** and are upgraded only where code or ccxt source corroborates them.
- WebFetch returns a small model's summary of the page, so the doc wording below is paraphrase, not verbatim quotation.

**Phase letters** refer to the proposal in `v1.25-CODEBASE-RESEARCH.md` §9:
- **A** BOOKBASELINE
- **B** BOOKAUM
- **C** MIXEDUNITS
- **D** BOOKPERF
- **E** HOLDINGSRISK
- **F** KEYREMOVAL
- **G** BOOKUAT
- **H** DOLLARREAD

⚠️ **Phase C has grown.** Founder ruling 7 (convert non-USD to USD with a daily FX rate) came after the phase split. C now has to build an FX source, add a new reference-data table and its migration, and amend the `USD_FAMILY` set. Consider splitting it into C1 (units and venue scope) and C2 (FX).

---

## Where the founder rulings collide with what the code does today

Read this first. The ruling is what the founder decided on 2026-12-19, and the existing behaviour is what the code does at HEAD. Each row is a planning decision, not a coding detail.

| # | Ruling | Existing behaviour it collides with | Consequence if unnoticed | Phase |
|---|---|---|---|---|
| R-1 | **7:** a missing FX rate marks the day incomplete. It never falls back to $1 and is never a silent drop. | The ECB publishes reference rates only on TARGET working days, around 16:00 CET, so there are no weekend or holiday fixings by design (DOC LOW, ECB site via search). Separately, the existing converter `native_to_usd.convert_native_returns_to_usd` **drops** a day that has no close (CODE, research file §4). | Either every weekend becomes "incomplete" for each EUR leg, or the reused converter silently drops days. Ruling 7 forbids both. | C |
| R-2 | **7:** EURR is never taken as $1. | `services/external_flows.py:42` gives `USD_FAMILY = {USD, USDC, USDT, EURR, DAI}`. One frozenset feeds `account_unit.classify_account_currency`, `deribit_ingest` (3 sites), `deribit_txn.deribit_equity_to_usd` (whose docstring says EURR passes "unchanged"), `sfox_read` and `allocated_capital` (CODE). Two other sets already disagree with it: `closed_sets.STABLECOINS` has no EURR, and `okx_archive_classify.ARCHIVE_USD_FAMILY` is just USDT, USDC and USD (CODE). | Taking EURR out of the set moves STRATEGY figures too, including Deribit strategy anchors and ledgers. Stored history does not move with them, so old and new days end up on different bases. | C |
| R-3 | **4:** a delete keeps the key's history and warns. | `csv_daily_returns.api_key_id` is `ON DELETE CASCADE`, and the table has `CHECK (num_nonnulls(strategy_id, api_key_id) = 1)` (migration `20260624120000`). `api_key_nav_marks.api_key_id` is also `ON DELETE CASCADE`, with marks write-once (migration `20261029120000`). CODE. | `ON DELETE SET NULL` violates the XOR CHECK, so a hard row delete cannot keep history. The workable shape is a tombstone: the `api_keys` row stays with its credentials wiped, so no FK changes. Account erasure does not depend on the key FK, because `csv_daily_returns.allocator_id` is itself `REFERENCES auth.users ON DELETE CASCADE` (same migration, L40). Keep a test proving that account deletion still erases. | F |
| R-4 | **5:** the options withhold applies per leg. | In three PROD books the Deribit leg is most of the book: about $636k of a $756k curve on [id-7] (PROD, research file). That this leg is an options cash-wallet book is INFERRED in the research file, so confirm it at plan time with `isOptionsCashWalletBook`. The book's return is weighted by prior-day levels. | If the dominant leg is withheld, a book return made of only the other legs describes a small part of the capital. If it is merely marked, the headline return still rests on cash-basis numbers. | D |
| R-5 | **1 and 6:** AUM equals the curve's last point, the sum of per-key anchors. | Anchors are read at different times at live prices. Same-account OKX logins differ by about 1% (PROD). An anchor can also be a frozen carry: Bybit [id-6] has sat at 2026-11-29 since then (`stale_mark_carry`). | The headline AUM can include a value weeks old, presented as today's. | B, D |
| R-6 | **6:** per key, AUM is the venue's account equity. | Each venue's equity field covers only one account scope. OKX `totalEq` is the trading account. The Bybit reader is UNIFIED only, and the Bybit doc says the Funding wallet is a different endpoint. Binance `fetch_balance()` is SPOT by default. Deribit `total_equity_usd` exists only for cross-collateral accounts. MT5 `ACCOUNT_EQUITY` may include broker credit (see P-4). | Capital the founder holds on the same account but in another wallet is missing from AUM, and nothing flags it. | C |

---

## Critical Pitfalls

### P-1: The Binance anchor is spot wallet plus futures uPnL, and the futures collateral is missing

**What goes wrong:**
A Binance key's book anchor can understate account equity badly, and nothing says so. PROD has no Binance key (research file §0.5), so this has never been exercised.
- The book anchor (`job_worker.py`, `_anchor_basis`, about L13171) is the day's stored NAV mark `nav_usd` when a mark exists for the label day. Otherwise it falls back to the derive's own `equity` read (CODE). For Binance the NAV mark is `equity_reconstruction.read_marked_equity_usd`, which calls `_fetch_current_equity` (CODE).
- That function prices `exchange.fetch_balance()['total']` and then adds `unrealizedPnl` from `fetch_positions()` (CODE).
- `create_exchange` sets no `defaultType`, and ccxt's Binance default is `'defaultType': 'spot'` (installed ccxt 4.5.64, `binance.py:1360`; the repo pins 4.5.88, so re-read it at plan time). The balance is therefore the SPOT wallet.
- `fetch_positions()` with no arguments reads the linear USD-M `positionRisk` book (docstring of `read_marked_equity_usd`, CODE).

So the anchor is the spot wallet plus USD-M open profit. Several balances never appear:
- the USD-M futures **wallet** balance, which is the collateral behind those positions;
- COIN-M (`dapi`);
- Funding, Margin and Earn balances.

**When no mark exists for the day** (the mark is refused, for example `positions_unreadable` or `wallet_unpriced`), the anchor falls back to `equity`. In the ccxt derive branch that comes from `fetch_account_equity_and_upnl_usd`, whose docstring says Binance's figure is "the USDT coin alone" (CODE). That binding was read in the same derive function and not traced line by line, so confirm it at plan time; treat it as INFERRED-strong. The 13k figure in the oracle below is this fallback case.

**Why it happens:**
Binance splits one account into separately addressed wallets. A unified-margin venue such as OKX hides that split, and the existing code was written and tested against OKX, Bybit UTA and Deribit, never against a funded Binance futures account.

**How to avoid:**
1. In phase C, read the Binance docs for each wallet before writing code:
   - USD-M `GET /fapi/v3/account`: `totalMarginBalance` and `totalWalletBalance`;
   - COIN-M `GET /dapi/v1/account`;
   - spot `GET /api/v3/account`;
   - Funding `POST /sapi/v1/asset/get-funding-asset`;
   - Portfolio Margin `papi`, if the founder's account uses it.
2. Ruling 6 already counts USD-M margin balance plus spot. Collect a ruling on COIN-M, Funding, Earn and Portfolio Margin, and record the result in CONTEXT as a per-venue "equity scope" row.
3. Use the venue's own total where one exists. The Binance V3 doc defines `totalMarginBalance` only as "Total margin balance", USDT in single-asset mode and USD in multi-assets mode (DOC LOW). It does **not** state `marginBalance = walletBalance + unrealizedProfit`, so measure that on the founder's key in phase A before relying on it.
4. Add the oracle test from ruling 6, using the Binance wallet split: spot 10k USDT, futures wallet 50k USDT, one 500k-notional perp at +3k uPnL. AUM must be 63k: not 13k, not 563k, and not 66k.

**Warning signs:**
- After the founder adds a Binance key in phase A, its `key_inputs.anchor_usd` is far below the equity in the Binance app.
- `anchor_usd` is close to the spot USDT balance.
- A futures-only account anchors at about its uPnL, or at `nonpositive`.

**Phase to address:** C (fix), with the measurement in A and the oracle pinned in B.

---

### P-2: Unrealised PnL counted twice, or not at all

**What goes wrong:**
Ruling 6 says balance plus uPnL, counted once. Each venue's equity field already contains different pieces, so "add uPnL" is right for some fields and a double count for others. The same trap sits in the holdings breakdown, which must sum to AUM.

| Venue | Field that is already "equity" | What it contains | Where double counting happens |
|---|---|---|---|
| OKX | `totalEq` (USD), per-currency `eq` / `eqUsd` | `totalEq` is "Total account assets denominated in USD". The account-level `upl` is a separate field. Whether option value is inside `totalEq` is undocumented: the code refuses OKX option holders by name (D-19, CODE). DOC LOW plus CODE. | Holdings read `cashBal` (excludes uPnL) and then add derivative uPnL (MARKSOURCE D-01, CODE). A future change to `eq` or `eqUsd` that keeps the uPnL add double counts. |
| Bybit UTA | `totalEquity` (USD) | Per-coin `equity` = wallet + perp UPL + futures UPL + option value (DOC LOW). The code's NAV is `totalEquity`, and its open profit is `totalEquity - totalWalletBalance` (CODE, D-17/D-18). | Per-coin `equity` or `usdValue` already includes perp UPL. A holdings row that sums per-coin equity and then adds the position uPnL double counts it. PROD Bybit [id-6] shows holdings equity about 149k, anchor 168k and key-list balance 28k: three readings of one account. |
| Deribit | `equity` per currency | Equity = balance + futures session PnL + options mark value. `balance` excludes open futures PnL and options value. `margin_balance` (standard margin) = equity − options value (DOC LOW, Deribit API reference). The code uses `equity` (`deribit_ingest`, CODE). | `balance + total_pl` is wrong, because `balance` already absorbs settled futures PnL at daily settlement. `equity + options_value` double counts option value. Short options make `options_value` negative, which a reader might "clamp". |
| Binance | Not doc-confirmed (P-1) | `totalMarginBalance` is the natural candidate. | Adding `totalUnrealizedProfit` on top of `totalMarginBalance` double counts if the venue's total already includes it. Measure first. |
| MT5 | `ACCOUNT_EQUITY` ("in the deposit currency", DOC LOW) | Floating profit is reported separately as `ACCOUNT_PROFIT`. | `balance + profit` and `equity` should agree, except for credit (P-4). Never compute `equity + profit`. |

**Why it happens:**
"Equity", "balance", "wallet", "margin balance" and "cash" mean different things on each venue. The code already has two deliberately different bases for Bybit and Binance: the derive anchor is realized-basis with a 0.0 wedge, and the reconstruct anchor and NAV mark are mark-to-market (`exchange.py` and `_fetch_current_equity` docstrings: "do not unify them", CODE). A new AUM path will be tempted to reach for whichever is handy.

**How to avoid:**
- Write one per-venue constant table: `equity_field`, `includes_upnl` (bool), `includes_option_value` (bool / unknown), `account_scope`.
- Make AUM and the AUM breakdown read only through that table.
- Pin an oracle per venue: a leveraged position with notional ≫ equity, plus a nonzero uPnL. AUM must equal the venue's equity field exactly, and the breakdown rows must sum to it.
- Put the test where it can fail. Neuter the `includes_upnl` branch and check it goes RED (repo testing rule).

**Warning signs:**
- The per-key breakdown sums to more than the curve's last point by about the open uPnL.
- AUM jumps on days with large open-position moves, with no matching flow.

**Phase to address:** B (definition and oracle), C (per-venue reads), E (the holdings breakdown must use the same table).

---

### P-3: Coin amounts stored in USD columns (coin-margined derivatives)

**What goes wrong:**
OKX inverse contracts (BTC-USD-SWAP and other coin-margined futures) put BTC amounts into `value_usd` and `unrealized_pnl_usd`.
- **DOC (LOW), OKX v5 Get positions:** `upl` is "denominated in the instrument's settlement currency (see `ccy`)", the coin for inverse contracts. `notionalUsd` is USD.
- **CODE (ccxt 4.5.64 `okx.parse_position`):** ccxt starts from `notionalUsd`, but for `market['inverse']` it **overwrites** `notional` with `contracts × contractSize / markPrice`, a coin amount. `unrealizedPnl` is the raw `upl`, also coin.
- **CODE (research file §4):** `positions.py::_normalize_ccxt_position` stores ccxt `notional` / `unrealizedPnl` unconverted for OKX. Only Bybit inverse and Deribit are converted.

The earlier "INFERRED" label in the research file is therefore upgraded to doc plus ccxt-source agreement. A 1 BTC short shows as "$1" of notional, and its uPnL as a fraction of a dollar.

**Binance COIN-M** is not read at all, because `fetch_positions()` defaults to linear. Its positions and their uPnL are absent, which is an omission rather than a mis-scale.

**Why it happens:**
ccxt's unified field names carry no unit. `notional` is USD for linear contracts and coin for inverse ones.

**How to avoid:**
- Branch on `market['inverse']` / `settle` per row, and convert with the same price rule the anchor uses.
- Store `quantity_unit` on every holdings row. PROD OKX rows have it NULL (research file §0.4).
- Refuse a row whose settlement currency is not USD-family and has no price, the same way `deribit_equity_to_usd` refuses.
- Add a fixture with an inverse BTC swap at markPx 100k, 2 contracts, ctVal 100 USD. Notional must be $200, not 0.002.

**Warning signs:**
- Derivative rows whose `value_usd` is under 1 while `size` is large.
- Gross exposure that barely moves when a coin-margined position is opened.

**Phase to address:** C.

---

### P-4: MT5 equity includes broker credit, which is not capital

**What goes wrong:**
On MT5, Equity = Balance + Credit + Floating profit. This is standard MT5 platform behaviour; the MQL5 constants page lists `ACCOUNT_CREDIT` ("Account credit in the deposit currency") next to `ACCOUNT_EQUITY` without giving the formula (DOC LOW). A broker deposit bonus therefore inflates AUM, and its removal at withdrawal looks like a loss.

**Why it happens:**
Ruling 6 names "MT5 AccountInfo equity" as the field. On a credit-free account that is correct.

**How to avoid:**
- In phase A, read `credit` from `account_info()` on every founder MT5 key.
- If any key is nonzero, collect a founder ruling (equity − credit) before phase B fixes the definition.
- If all are zero, pin a test that refuses (or flags) a nonzero credit rather than counting it.

**Warning signs:**
- `balance + profit ≠ equity` on an MT5 key.
- An MT5 "withdrawal" day showing a return.

**Phase to address:** A (measure), B (rule).

---

### P-5: FX date alignment, weekends and the missing-versus-carried distinction

**What goes wrong:** Several separate mistakes all produce plausible but wrong USD figures.
1. **Weekends and TARGET holidays treated as "missing".** This makes every weekend incomplete (R-1).
2. **Silent carry with no limit.** A broken FX feed carries Friday's rate for a month, and ruling 7 is defeated quietly.
3. **Day-boundary mismatch.** Each source closes its day at a different time:
   - crypto legs and BTC closes at 00:00 UTC (Binance `BTCUSDT` daily klines, research file §4);
   - Deribit daily settlement at 08:00 UTC;
   - MT5 at the broker server's midnight, a per-server rule of eu, us or utc (Phase 217);
   - the ECB fixing at about 16:00 CET, which is 15:00 UTC in winter and 14:00 UTC in summer.
   Pairing an MT5 server day with the "same date" fixing is defensible. Pairing a UTC day with the NEXT day's fixing is look-ahead.
4. **Converting historical levels at today's rate.** The anchor is converted at today's FX, then the replay rolls back in EUR returns, so every past level is effectively valued at today's rate. The USD return must include the FX move: `usd_r = (1+r_eur)·FX_t/FX_{t−1} − 1`. This is the same identity `convert_native_returns_to_usd` already applies to BTC.
5. **Flows valued at the wrong date's rate.** A EUR deposit valued at today's rate shows up as a phantom return on the flow day.
6. **EUR/USD direction.** ECB publishes USD per EUR (EUR base). One inversion makes a €100k account read as $92k instead of $108k.

**Why it happens:**
The existing price pipeline is daily BTC closes keyed by UTC date. Treating FX as "just another close" without weekend semantics or a source time causes items 1–3.

**How to avoid:**
- Get a founder ruling at phase C plan time on the carry rule. Recommended: a weekend or TARGET holiday carries the latest earlier fixing, a defined state named `fx_carried`; a fixing older than N business days (proposed 3) is the non-benign `fx_missing` gap that marks the day incomplete.
- Record the source's publication time beside every stored rate.
- Reuse the existing native-to-USD return identity rather than building a second converter (Rule 7: one convention). Amend its "drop the day" branch so it marks the day incomplete, per ruling 7.
- Pin an independent oracle with three cases: a Friday→Monday weekend, a TARGET holiday, and a 2-week feed outage.
- Pin an orientation test: EUR/USD 1.08 means €1 = $1.08.

**Warning signs:**
- A EUR-account return series in USD that equals the EUR series exactly (FX ignored).
- A step on every Monday.
- An `fx_missing` count that grows by exactly 2 every week.

**Phase to address:** C (C2 if split).

---

### P-6: Stablecoins taken at par, and the EURR asymmetry

**What goes wrong:**
- `STABLECOINS = {USDT, USDC, DAI, BUSD, TUSD, FDUSD, USD}` is marked at exactly $1.00 (`closed_sets.py:291`, CODE).
- BTC is priced from Binance `BTCUSDT`, which is BTC/USDT treated as BTC/USD (research file §4).
- A USDT or USDC depeg moves real USD equity, and neither the AUM nor the BTC conversion sees it. USDC traded around $0.87–0.88 in March 2023.
- Today `USD_FAMILY` takes EURR as $1, about 8% off (R-2). Deribit spot lists EURR, so a Deribit EURR balance flows into `deribit_equity_to_usd` at par (CODE). This is latent: PROD has 0 EUR/EURR holdings rows (research file).
- Once EURR leaves `USD_FAMILY`, the natural replacement, EURR valued at the EUR/USD fixing, is itself a peg assumption.

**Why it happens:**
A fixed $1 is convenient and usually within 0.1%. Copying it to euro stablecoins as "1 EUR" repeats the same assumption in a new currency.

**How to avoid:**
- Keep USD stablecoins at par as a **documented, accepted shortcut**, with the limit named in CONTEXT. This repo already does that for BTC/USDT.
- Do not add a depeg feed this milestone unless the founder asks.
- Value EURR (and any EUR stablecoin) through the EUR/USD fixing, and name the peg assumption.
- **Change EURR in ONE place with ONE census.** Grep every `USD_FAMILY` reader, decide strategy-side versus book-side, and say in CHANGELOG which stored history keeps its old basis.
- Reconcile `STABLECOINS`, `USD_FAMILY` and `ARCHIVE_USD_FAMILY`, or document why they differ (Rule 7: surface the conflict).

**Warning signs:**
- A Deribit EURR balance appearing in AUM at its face amount in "USD".
- Strategy factsheets for a Deribit EURR holder moving in the same PR as a book-only change.

**Phase to address:** C.

---

### P-7: One account counted twice (several logins, unknown identity, a departed key, a re-added key)

**What goes wrong:** Four routes lead to the same account being summed twice.
1. **NULL identity.**
   - `venue_account_id` is NULL on 4 of 5 Bybit keys and 1 of 9 Deribit keys (PROD).
   - The per-tenant unique index applies only when `venue_account_id IS NOT NULL` (research file §2).
   - `keyAccountOf` treats each NULL-identity key as its own account.
   - PROD [id-22] most likely counts one Bybit account twice in holdings (603k against a curve of 91k).
2. **Departed keys escape the guard.** `ACCOUNT_IDENTITY_PENDING` fires only for two or more WORKING keys with unknown identity (research file §2). Departed NULL-identity keys pass it.
3. **Delete, then re-add (a HYPOTHESIS, not observed).** With ruling 4, a deleted key stays as a history-keeping tombstone. If the founder then adds a NEW key on the same account, the new key's derive reconstructs the account's full history from the venue (OKX archive walk, Deribit ledger). The book then holds the departed key's history plus the new key's overlapping history for the same account and the same days. The same applies to `swap_account_slot` and to any disconnect followed by an add. The guard to check is the derive's `account_identity_collision`: does it see a departed or tombstoned key with the same `venue_account_id`, or only working keys?
4. **Same account, different book.** This is intended (founder memory rule), and must not be "fixed" into a cross-user dedupe.

**Why it happens:**
Identity is stamped by the holdings poll after the add, and some venues never return one. The departed-history rules were designed for one key per account.

**How to avoid:**
- Phase F: prove one account counts once per DAY in the curve, across live, departed and re-added keys. Use an oracle test with a tombstone and a new key on the same `venue_account_id` and overlapping coverage.
- Phase B: make the AUM breakdown use the same account-of rule as the curve, and stop treating NULL identity as unique when balances match. At minimum, flag it by name (`identity_unknown_duplicate_suspected`).
- Phase A: for each founder key, record whether its identity is stamped before the founder adds a second key on that venue.

**Warning signs:**
- Breakdown rows with identical balances under one owner.
- A curve that roughly doubles on the day a reconnected key's history lands.

**Phase to address:** F (curve), B (breakdown), A (census).

---

### P-8: A departed key's stale holdings in AUM while its history is out of the curve

**What goes wrong:**
- `bookEquityUsd` sums every row from `fetchLatestHoldingsPerKey`, which has no key-status filter (research file §1.2 cause 2).
- Revoked and disconnected Bybit keys still contribute rows from August.
- For NULL-identity departed keys, history is left OUT of the curve by default.
- So the same key is in AUM and not in performance, an opposite-direction disagreement.
- WINDOWS #66 closed this as "disclosed, not changed". Rulings 1 and 6 reopen it, because AUM is now the curve's last point.

**Why it happens:**
Holdings and the curve were built by different phases with different "current" rules.

**How to avoid:**
- Once AUM = the curve's last point, derive the AUM figure from the composed book only.
- Holdings become a breakdown that must reconcile to it: the per-key rows are taken from the same counted key set, with anchors as the per-key totals.
- Departed keys appear only under "Show revoked-key holdings", never in the total.

**Warning signs:**
- The glance "Allocation equity" differs from the curve's last point by more than the stated tolerance.
- A disconnected key's August `asof` date on a current breakdown row.

**Phase to address:** B; F re-verifies after a disconnect.

---

### P-9: A disconnect, delete or reconnect does not recompose the book

**What goes wrong:**
- The disconnect, delete, reconnect and `insert_api_key` RPCs never enqueue `derive_allocator_equity`, and no `api_keys` trigger does either (PROD function bodies, research file §7).
- A single-key book, or a book whose other keys are all departed, can keep its stale curve indefinitely.

**Why it happens:**
Composition was assumed to ride the nightly derive of a live key.

**How to avoid:**
- Add the enqueue inside the RPCs, or in an `AFTER UPDATE` trigger on `disconnected_at`.
- This is a **migration on SECURITY DEFINER RPCs**: re-base each `CREATE OR REPLACE` on the latest definition across ALL migrations (memory rule), and keep the existing caller-owned checks.
- Use the idempotent `enqueue_compute_job` path so a double click does not queue two composes. The PI-07 UNIQUE INDEX fences duplicates; verify that it covers this kind.
- Add an e2e test of add, then disconnect, then reconnect. None exists (research file §2 and §7).

**Warning signs:**
- `allocator_equity_derived.computed_at` older than the latest `disconnected_at` for that owner.

**Phase to address:** F.

---

### P-10: Mixing cash-basis options returns with MTM levels, and the per-leg withhold on a dominant leg

**What goes wrong:**
- AUM and the curve include Deribit `equity`, which carries options mark value. The book's return series may still rest on cash-wallet-basis Deribit returns (Phase 252 withholds those for STRATEGIES only).
- The curve's levels come from rolling back from an MTM anchor with cash-basis returns, so they drift away from the true MTM path by the options wedge.
- The stored `dietz = −5.22` / `mwr = +1.67`, on a book that grew from 179k to 756k (PROD, research file §3), points to a wrong denominator. That the options cash-wallet basis causes it is INFERRED in the research file and not proven.
- Withholding per leg (ruling 5) when that leg is 84% of the book leaves a book "return" that describes 16% of the capital (R-4).

**Why it happens:**
Options premium arrives as cash on the day it is received while the liability is marked, so cash-basis daily returns overstate return on the day of sale and understate it at expiry.

**How to avoid:**
- In phase D, define the book-level consequence of a withheld leg before coding. A book KPI that rests on a withheld leg above a stated share (for example 20% of prior-day level) is itself withheld or marked with the strategy note. The share threshold is a founder ruling.
- Never publish `dietz` or `mwr` until an independent oracle reproduces them.
- Pin a fixture: a Deribit options-seller leg with a premium day and an expiry day, next to a USD leg.

**Warning signs:**
- The book's best and worst days fall on Deribit option expiry Fridays at 08:00 UTC settlement.
- CAGR or TWR that disagrees in sign with the curve's growth net of flows.

**Phase to address:** D.

---

### P-11: Annualisation of mixed crypto and MT5 books

**What goes wrong:**
- The factsheet and Alpha hard-code `ALLOCATOR_PORTFOLIO_ASSET_CLASS = "crypto"` (365).
- The glance uses `blendPeriodsPerYear`, which gives 252 only when every key is MT5 (research file §3).
- So a pure-MT5 book's factsheet annualises risk at √365 while its glance uses √252. Two figures for one book.

**The subtler trap.** `portfolio_returns` carries a key with no row on a day inside its coverage at r = 0 (CODE, `allocator_equity_compose.py` docstring). In a mixed book the MT5 legs therefore have weekend rows at r = 0. That is right under the 365 rule, because the book series is calendar daily.
- A pure-MT5 book's union day set has only trading days, so 252 is right for it.
- If a later change makes the book series calendar-dense for every book (for example FX-carried weekend rows for a EUR MT5 leg), a pure-MT5 book at 252 with about 365 rows a year misstates vol.
- The periods-per-year must match the series' observation frequency. The attested-venue rule decides the label, and the frequency check proves it.

**How to avoid:**
- Derive the book's asset class from its counted legs with the repo rule: any crypto or unknown leg means 365. Use the server-attested venue, never client input.
- Assert that observations per year match the chosen basis within a tolerance.
- Open question: the `portfolio_returns` docstring says a carried gap key-day is counted so the caller can report it. I did not read what the caller does with that count. Check at plan time whether MT5 weekends in a mixed book raise a flag, and so mark a healthy book degraded.
- **Check the 155.2 LIVEPARITY freeze first.** Any change that moves MT5 figures for the frozen accounts between plan 12's recapture and plan 14 breaks that phase's evidence. That includes FX conversion of a EUR MT5 account and this annualisation fix.

**Warning signs:**
- A pure-MT5 book whose factsheet Sharpe differs from the glance Sharpe by about √(365/252) ≈ 1.20.

**Phase to address:** D (C for the FX-carried rows).

---

### P-12: Two performance engines and holdings-based weights (Deribit weighted 0)

**What goes wrong:**
- The glance blend (`liveBaselineMetricsFromPerKeyDailies`, TypeScript, static current-holdings weights) and RiskDecomposition (holdings equity contribution, clamped at 0) both give the Deribit keys weight 0, because Deribit has no holdings path (research file §3 and §6).
- The Python book series uses prior-day USD levels. The two engines therefore disagree on the same page.
- Fixing the holdings path to add a Deribit collateral row (ruling 1) changes the TS weights and nothing else: the static-weight and dynamic-weight bases still differ.

**How to avoid:**
- Take book performance from the Python series (`payload.returns`) everywhere.
- Take decomposition and correlation weights from book levels (`key_inputs` anchors, or the composed per-key levels), never from holdings.
- Keep one caption only if a difference remains by design.

**Warning signs:**
- Glance YTD TWR ≠ factsheet YTD TWR.
- Decomposition shows 0% for a key that has a non-zero anchor.

**Phase to address:** D (series), E (weights).

---

### P-13: Exposure leaking into AUM, and gross exposure that mixes bases

**What goes wrong:**
- Gross adds spot market value to derivative notional, and `getAllocationSeries` venue weights mix value, notional and cash (research file §5).
- When per-key exposure is built (ruling 3), the easy path reuses `value_usd` (notional for derivatives) as the per-key "size", and the per-key "share of book" column then sums to more than 100% of AUM.

**How to avoid:**
- Keep two named columns, **capital** (anchor) and **exposure** (notional, long/short).
- A per-key row's capital column sums to AUM. Its exposure column never feeds a percentage of AUM unless it is labelled leverage.
- Pin the ruling 6 oracle in E as well.

**Warning signs:**
- Per-key weights that sum to more than 100%.
- "Leverage" below 1 on a perp-only account.

**Phase to address:** E.

---

### P-14: Migrations auto-apply to PROD on merge

**What goes wrong:** Several milestone phases need DDL or RPC changes:
- the FX reference table (C);
- the enqueue in the RPCs and the history-keeping delete (F);
- possibly `quantity_unit` and per-key exposure reads (C, E).

On merge, TEST applies first and then PROD applies with **no human gate** (CLAUDE.md, 2026-09-23). The specific traps:
- **Data-reading guards** (`DO` blocks that `RAISE` on a count) pass on PROD and refuse on TEST's empty catalogue, which blocks the PROD deploy. `lint-migration-data-dependence.mjs` refuses new ones at author time.
- **Seeding the FX history in a migration** both trips that lint and needs the REFDATA allowlist for future TEST restores. Backfill from the worker instead, and seed only the table.
- **`CREATE OR REPLACE` on `delete_allocator_api_key` / `disconnect_*`** written from a stale copy silently reverts a later fix. Re-base on the newest definition.
- **Role switching inside a migration** is refused by `lint-migration-role-switch.mjs`. In a session (SQL editor, MCP) it crashes PROD's `.104` image (interim rule).
- **Write-once `api_key_nav_marks`.** service_role has SELECT and INSERT only. A corrected Binance or EURR rule cannot rewrite stored marks, and old days keep the wrong basis. Decide explicitly: either live with the old marks (named in CHANGELOG) or ship a deliberate, reviewed one-time correction migration.
- **Deploy order.** Vercel is not ordered against the migration apply (Phase 191). Ship the migration PR first, then the code that calls the new RPC or reads the new column.
- **Baseline re-dump** after the PROD apply (pre-authorized), or `baseline-content-drift` reports `awaiting-redump`.

**How to avoid:**
- Migration-reviewer and rls-policy-auditor must be clean BEFORE merge.
- `sql-mutation` `RED-UNDER` annotations go on any new SQL gate.
- The FX table: RLS enabled and forced; SELECT for authenticated (reference data); writes by service_role only; no anon grant unless a public page needs it.

**Phase to address:** C, F (and E if any DDL).

---

## Moderate Pitfalls

### P-15: A frozen or intraday anchor presented as today's AUM
**What goes wrong:**
- `stale_mark_carry` keeps Bybit [id-6]'s 2026-11-29 anchor in [id-17]'s curve (PROD).
- OKX anchors use the live coin price at read time, while MT5-BTC uses the last stored close (research file §4).
- A headline "AUM" made of mixed timestamps reads as one number.

**Prevention:**
- Show AUM with its `as of` date and the derive's `computed_at` (not `last_sync_at`, and not the `computedAt ?? now()` fallback in `allocator-portfolio-payload.ts:119`).
- Name every carried key in the breakdown with its carry date.
- Price every anchor at one rule (the completed-day close) or document the difference.

**Phase:** B, D.

### P-16: Venue account scope (wallets the key cannot see)
**What goes wrong:**
- OKX `totalEq` covers the trading account, not the Funding account.
- Bybit UNIFIED excludes the Funding wallet (DOC LOW).
- Binance spot excludes the futures wallets (P-1).
- Deribit summaries are per currency, and a subaccount needs its own key or `subaccount_id`.
- Capital parked in an unread wallet is invisible. Summing a master's subaccounts and also adding the subaccount's own key double counts.

**Prevention:**
- Phase A records, per founder key, which wallets hold funds, from the venue app.
- Phase C either reads them or names the scope in the breakdown ("trading account only").

### P-17: A fresh Binance key's first night
**What goes wrong:**
- `[274-EMPTY-COMBINE-MARKS-CRASH]`: a ccxt key with marks but no fills crashes with `AttributeError`, which is likely for a new, quiet key.
- `ACCOUNT_IDENTITY_PENDING` makes the book untrustworthy until the poll stamps the id.
- The options no-access code `-2015` is unmeasured (I2 note in `read_marked_equity_usd`).

**Prevention:**
- Fix `[274-EMPTY-COMBINE-MARKS-CRASH]` before the founder adds the key, or expect A's first reading to be a crash.
- In A's checklist, record the parsed options error code the founder's key actually receives.

**Phase:** A, C.

### P-18: The BTC close feed fails about half the nights
**What goes wrong:**
- `[270-BENCHMARK-REFRESH-HALF-FAILS]` mixes two sources up to about 0.30% apart.
- With FX added, there are two price feeds whose failures each mark a day incomplete.

**Prevention:**
- Re-measure after `fc5c93337` (deployed).
- Store FX in its own table with its own freshness alert. Do not overload `benchmark_prices` semantics.

**Phase:** C.

### P-19: A hard delete erases history today, and the dialog copy promises otherwise
**What goes wrong:**
- Until F ships the tombstone design (R-3), "Delete" cascades `csv_daily_returns` for every date (research file §7).
- A UI copy change shipped before the schema change would tell the founder history is kept while it is erased.

**Prevention:**
- Ship the copy and the behaviour in the same PR, after the migration PR.
- Pin a test where delete followed by compose keeps the departed key's days.

**Phase:** F.

### P-20: The key-list "Balance" contradicts AUM
**What goes wrong:**
`account_balance_usdt` is a best-effort MT5 `equity` read with no timestamp. PROD shows 141,101 against an anchor of 4,817, and 250,000 on a key that exited (research file §1.2 cause 3).

**Prevention:**
Show the key's anchor and its date, or stamp `account_balance_usdt` with a read time and hide it when it is stale.

**Phase:** B.

---

## Minor Pitfalls

### P-21: The `sole_key` flag on multi-key books
**What goes wrong:** The flag is a union over segments, so it appears on 7-key books (research file §3).
**Prevention:** Rename it or scope it before any reader shows it.
**Phase:** D.

### P-22: `HOLDINGS_ROW_CAP = 1000` per key-day fails the whole page
**What goes wrong:** One dusty spot account can blank the Holdings tab for the entire book.
**Prevention:** Refuse that key by name and keep the others (the "fail alone" rule).
**Phase:** E.

### P-23: Over-time exposure charts skip the card's supersession rules
**What goes wrong:** The over-time charts disagree with the current card (research file §5).
**Prevention:** Share one supersession helper between the card and the charts.
**Phase:** E.

---

## Technical Debt Patterns

| Shortcut | Immediate Benefit | Long-term Cost | When Acceptable |
|---|---|---|---|
| USD stablecoins at exactly $1 | No price feed for cash | A depeg moves real equity unseen | Acceptable, if named in CONTEXT and CHANGELOG as a known limit |
| EURR (or EUR) treated as USD | No FX source | About 8% misstatement on every euro balance | **Never.** Ruling 7. |
| Carrying Friday's FX over the weekend | No false "incomplete" weekends | Hides a broken feed if unbounded | Only with a business-day age limit and a named `fx_carried` state |
| A per-key "size" taken from holdings `value_usd` | Reuses existing rows | Notional leaks into capital shares (P-13) | Never for capital or weights; acceptable for an exposure column |
| A second FX or native converter beside `convert_native_returns_to_usd` | Faster than amending the existing one | Two conventions drift (Rule 7) | Never |
| Leaving NAV marks written under the old Binance or EURR rule | No data migration | Old days on a different basis | Acceptable only if named per key and date range in CHANGELOG, and the book shows a basis change |
| Departed-key holdings in the total, "disclosed" | No code change | AUM ≠ curve (P-8) | No longer acceptable under rulings 1 and 6 |

## Integration Gotchas

| Integration | Common Mistake | Correct Approach |
|---|---|---|
| OKX v5 balance | Adding `upl` to `totalEq` | `totalEq` is the equity. Read `upl` only for the realized-basis wedge (DOC LOW plus CODE). |
| OKX v5 positions | Trusting ccxt `notional` / `unrealizedPnl` as USD | Inverse contracts: notional and `upl` are coin (DOC LOW plus ccxt source). Convert per row, or read `notionalUsd`. |
| Binance | `fetch_balance()` with no type taken as the account | It is SPOT. USD-M, COIN-M, Funding and PM wallets are separate. Measure `totalMarginBalance` against the wallet plus uPnL before using it. |
| Binance options | Treating an `AuthenticationError` as "no options" | Read the numeric code; `-2015` is unmeasured (CODE I2). |
| Bybit UTA | Summing per-coin `equity` and then adding perp uPnL | Per-coin `equity` already includes perp, futures UPL and option value. Use `totalEquity` (DOC LOW plus CODE D-17). |
| Bybit | Assuming the UTA is the whole account | The Funding wallet is a different endpoint. Non-UTA and isolated-margin accounts are refused by name (CODE). |
| Deribit | `balance + total_pl` or `equity + options_value` | `equity` already includes futures session PnL and the options mark. Under standard margin, `margin_balance` excludes options value (DOC LOW). |
| Deribit | Expecting `total_equity_usd` | It is present only for cross-collateral accounts. Otherwise sum per-currency `equity` × the index, and refuse when an index is missing (CODE `deribit_equity_to_usd`). |
| Deribit | A UTC-midnight day boundary | Settlement is at 08:00 UTC, and session PnL resets then. |
| MT5 | `equity` as capital without checking `credit` | Measure `credit`; equity is in the deposit currency (DOC LOW) and needs FX for EUR. |
| MT5 | Comparing an MT5 day with a UTC day | Use the server day rule (Phase 217), and pair the FX fixing with a stated rule. |
| ECB / FX source | Expecting a weekend rate | No weekend or TARGET-holiday fixing. Store the publication time; ECB says the rates are for information only (DOC LOW). |

## Performance Traps

| Trap | Symptoms | Prevention | When It Breaks |
|---|---|---|---|
| One derive job per key on the sequential worker, plus a compose per key completion | The nightly window stretches; compose runs N times | Compose once after the owner's last key derive (verify `_enqueue_allocator_compose` dedupes) | About 10 or more keys per book, or several books |
| An FX fetch per key per day | Rate limits on the FX source; inconsistent rates across keys | One reference table, filled once a day by one job, read by every key | 2 or more EUR keys |
| `HOLDINGS_ROW_CAP` per key-day | The whole Holdings page fails | Refuse per key (P-22) | Any key with more than 1000 rows |
| A recompose enqueued on every UI toggle | Duplicate compose jobs | Use the idempotent enqueue and the unique-index fence | Repeated clicks |
| 730-day exposure series recomputed client-side for every key | A slow Holdings tab once per-key exposure exists | Precompute per key, or limit the per-key view to the current snapshot | 5 or more keys × 730 days |

## Security Mistakes

| Mistake | Risk | Prevention |
|---|---|---|
| A per-key breakdown readable by another tenant | Shows another tenant's account size. This matters more because one account can sit under several logins. | Owner-scoped RLS reads; test with a second user who shares the same venue account |
| A shared scenario link carrying the per-key AUM breakdown | Leaks the owner's book (PROJECT privacy constraint) | Book-only shares refuse at mint (v1.5); never add breakdown fields to share payloads |
| An FX table writable by authenticated users | Poisoned rates across every book | service_role writes only; RLS forced |
| Venue error text or amounts in logs on the new reads | Credential signatures and balances in logs | Follow the existing pattern: exception class plus the scrubbed message, counts and tokens, never amounts |
| Delete "keeps history" while keeping the credentials | Secrets survive a user's delete | A tombstone keeps returns and wipes the encrypted secret columns, and the test asserts the secret is gone |
| `[285.1-AUTHENTICATED-DOLLAR-READ]` regressions | Strategy dollar columns readable by any signed-in user | Phase H; keep the anon revoke census green |

## UX Pitfalls

| Pitfall | User Impact | Better Approach |
|---|---|---|
| Three dollar figures for one book (glance, Holdings header, key list) | The founder cannot tell what the book is worth | One AUM, `as of` dated, and a breakdown that sums to it |
| "Incomplete" every weekend for a EUR leg | Alarm fatigue; the real FX outage goes unnoticed | Weekend carry as a quiet state; incomplete only past the age limit |
| A withheld options leg hiding most of the book's return with no explanation | The book looks flat or implausible | A book-level note naming the withheld leg's share of capital |
| A delete dialog that does not say what stays | The founder expects the history erased, or kept | Copy states that credentials are removed and past figures are kept, matching the code |
| A new key shows nothing until the next 00:40Z derive | Looks broken right after the add | State "included from the next nightly update (after 00:40 UTC)" |
| Per-key exposure weights over 100% | Reads as an error | Separate capital-share and exposure columns (P-13) |

## "Looks Done But Isn't" Checklist

- [ ] **AUM:** equals the curve's last point. Verify that the breakdown sums to it within the stated tolerance on a book with a leveraged perp, and that the oracle goes RED when the uPnL branch is neutered.
- [ ] **Binance:** a futures-funded account's anchor equals the equity the Binance app shows. Verify on the founder's key, not a mock.
- [ ] **OKX inverse:** a coin-margined position's `value_usd` is in dollars. Verify against `notionalUsd`.
- [ ] **FX:** a EUR MT5 leg's USD return moves with EUR/USD on a day when the EUR P&L is 0. Weekend rows are `fx_carried`, not incomplete.
- [ ] **EURR:** no reader of `USD_FAMILY` still takes it as $1. Verify by grep census, and check strategy figures in the diff.
- [ ] **Departed keys:** a disconnected key's rows leave the total and stay under "Show revoked-key holdings".
- [ ] **Disconnect:** `computed_at` advances within the same session (or the delay is stated) on a single-key book.
- [ ] **Delete:** after a delete, the key's `csv_daily_returns` rows still exist and the secret columns are empty. Deleting the user account still erases them (through `allocator_id → auth.users`).
- [ ] **Re-add:** a new key on a deleted key's account does not double the overlapping history.
- [ ] **Annualisation:** a pure-MT5 book is on 252 on the glance AND the factsheet; a mixed book is on 365 on both.
- [ ] **Risk:** decomposition gives the Deribit key a non-zero weight that equals its share of book levels.
- [ ] **Freshness:** the factsheet stamp equals `allocator_equity_derived.computed_at`, not the page load time.
- [ ] **155.2 freeze:** no MT5 figure for the frozen accounts moved before plan 14. Verify by diffing a capture.

## Recovery Strategies

| Pitfall | Recovery Cost | Recovery Steps |
|---|---|---|
| Wrong-basis NAV marks already written (write-once) | HIGH | A reviewed one-time correction migration (TEST first), or keep the marks and add a basis-change marker per key and date. Name the choice in CHANGELOG. |
| EURR or FX change moved strategy history | MEDIUM | A recompute through the existing recompute path; announce which factsheets moved; never hand-edit stored series |
| Hard delete erased history before F ships | HIGH | Re-add the key; the derive reconstructs from the venue only as far as the venue's history reaches (the OKX archive floor, the MT5 terminal history) |
| An account double counted after a re-add | MEDIUM | Disconnect one key; recompose; then fix the account-once rule |
| A migration refused on TEST and blocked PROD | LOW | Revert the merge (CLAUDE.md interim remedy); never edit `supabase-migrate.yml` |
| A wrong FX orientation shipped | MEDIUM | The table stores the raw source rate, and the inversion lives in one function, so fix the function and recompute |

## Pitfall-to-Phase Mapping

| Pitfall | Prevention Phase | Verification |
|---|---|---|
| P-1 Binance anchor scope | A (measure), C (fix), B (oracle) | The founder's Binance anchor equals the venue app's equity; the three-wallet oracle |
| P-2 uPnL double count | B, C, E | Per-venue oracle with notional ≫ equity; neuter goes RED |
| P-3 Coin in USD columns | C | Inverse-swap fixture; `quantity_unit` non-NULL |
| P-4 MT5 credit | A, B | `credit` recorded per key; a nonzero value is refused or subtracted |
| P-5 FX alignment | C (C2) | Weekend, holiday and outage oracle; orientation test |
| P-6 Stablecoins, EURR | C | `USD_FAMILY` census; Deribit EURR fixture |
| P-7 Account counted twice | A, B, F | Tombstone plus re-add oracle; NULL-identity duplicate flag |
| P-8 Stale departed holdings | B, F | Total equals the curve's last point after a disconnect |
| P-9 Recompose gap | F | e2e add, disconnect, reconnect; `computed_at` advances |
| P-10 Options cash-basis | D | Premium and expiry fixture; book-level withhold threshold ruled |
| P-11 Annualisation | D (and C) | A pure-MT5 book is 252 on both surfaces; 155.2 freeze diff |
| P-12 Two engines, holdings weights | D, E | Glance TWR equals factsheet TWR; Deribit weight > 0 |
| P-13 Exposure in AUM | E | Capital shares sum to 100% |
| P-14 Migration hazards | C, F | Reviewer and auditor clean before merge; migration PR first; re-dump |
| P-15 Frozen or intraday anchor | B, D | `as of` shown; carried keys named |
| P-16 Account scope | A, C | Wallet census per key; scope label |
| P-17 Fresh Binance key | A, C | `[274-EMPTY-COMBINE-MARKS-CRASH]` closed before the add |
| P-18 BTC/FX feed failures | C | Separate FX freshness alert; re-measured BTC refresh |
| P-19 Delete copy vs behaviour | F | One PR for copy and behaviour, after the migration |
| P-20 Stale key-list Balance | B | Anchor and date shown in the key list |
| P-21–23 | D, E | Unit tests |
| Founder verification | G | The repeated A table matches; survives a disconnect |
| Dollar-read scope | H | Anon and authenticated census green |

**Founder rulings this research says are still needed** (collect at plan time):
1. **C:** the FX carry rule and its age limit (R-1, P-5).
2. **C:** EURR valued at the EUR fixing (peg assumed), or at a market EURR price.
3. **C:** whether Binance COIN-M, Funding, Earn and Portfolio Margin balances count as capital (P-1, P-16). Ruling 6 already covers USD-M margin balance plus spot.
4. **A/B:** MT5 credit (only if measured nonzero, P-4).
5. **D:** the book-level withhold threshold when an options leg dominates (R-4, P-10).
6. **C/F:** whether to correct write-once NAV marks written under the old rule, or keep them and add a basis-change marker.

## Sources

**Venue docs** (WebFetch/WebSearch, so the seam rates them LOW; wording paraphrased by the fetch model):
- OKX v5 Get balance and Get positions: https://www.okx.com/docs-v5/en/#trading-account-rest-api-get-balance and https://www.okx.com/docs-v5/en/#trading-account-rest-api-get-positions. Read up to about character 200,000 of the single-page doc; the remainder was not read. Corroborated for inverse units by the ccxt 4.5.64 `okx.parse_position` source.
- Binance USD-M Futures Account Information V3: https://developers.binance.com/docs/derivatives/usds-margined-futures/account/rest-api/Account-Information-V3. Binance COIN-M, Spot, Funding and Portfolio Margin docs were NOT read.
- Bybit v5 Get Wallet Balance: https://bybit-exchange.github.io/docs/v5/account/wallet-balance. Corroborated by the code's D-17/D-18 docstrings.
- Deribit `private/get_account_summary`: https://docs.deribit.com/api-reference/account-management/private-get_account_summary.md
- MQL5 Account Properties: https://www.mql5.com/en/docs/constants/environment_state/accountinformation. It does not state the equity formula; the credit claim (P-4) is platform knowledge and needs measuring.
- ECB euro foreign exchange reference rates: https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html. Seen as a search snippet only.
- **From memory, not read this session (verify before relying on them):**
  - Deribit's 08:00 UTC daily settlement time;
  - the Binance endpoint paths named in P-1 (`/fapi/v3/account`, `/dapi/v1/account`, `/api/v3/account`, `/sapi/v1/asset/get-funding-asset`, `papi`);
  - the USDC March 2023 depeg figure (about $0.87–0.88);
  - the MT5 Equity = Balance + Credit + Floating formula (P-4);
  - ECB rates quoted as USD per EUR.

**Code** (read at worktree head `29f309601`):
- `analytics-service/services/equity_reconstruction.py`: `_fetch_current_equity`, `read_marked_equity_usd`, `read_okx_option_exposure`.
- `services/exchange.py`: `create_exchange`, `fetch_account_equity_and_upnl_usd`.
- `services/job_worker.py`: the anchor basis and the `key_inputs` payload.
- `services/allocator_equity_compose.py::portfolio_returns`.
- `services/deribit_ingest.py` and `services/deribit_txn.py::deribit_equity_to_usd`.
- `services/external_flows.py:42`, `services/closed_sets.py:291`, `services/okx_archive_classify.py:70`.
- Migrations `20260624120000_csv_daily_returns_per_key_axis.sql` and `20261029120000_api_key_nav_marks.sql`.
- Installed ccxt 4.5.64: `binance.py` (`defaultType`) and `okx.py` (`parse_position`). The repo pins 4.5.88.

**Project records:**
- `.planning/research/v1.25-CODEBASE-RESEARCH.md` (PROD readings and founder rulings 1–7).
- `.planning/PROJECT.md`.
- Repo `CLAUDE.md` (the migration auto-apply, lint and interim role rules).

---
*Pitfalls research for: the v1.25 PORTFOLIO multi-venue allocator book*
*Researched: 2026-12-19*
