# Project Research Summary

**Project:** Quantalyze, milestone v1.25 PORTFOLIO
**Domain:** a multi-key allocator book (several exchange and MT5 keys in one portfolio). It covers AUM, the per-key breakdown, performance with flows, holdings and exposure per key and combined, risk on the combined book, mixed venues and units with daily FX, and key removal with history kept.
**Researched:** 2026-12-19
**Confidence:** MEDIUM overall. Integration points are HIGH, because they were read in code and on PROD. Venue field semantics and the FX source are MEDIUM to LOW, because they rest on venue docs and public probes that the repo's confidence seam rates LOW.

**Inputs:** `STACK.md`, `FEATURES.md`, `ARCHITECTURE.md`, `PITFALLS.md` and `v1.25-CODEBASE-RESEARCH.md`. The last file is authoritative on current state and on founder rulings 1-7, and those rulings are binding. Open founder rulings are listed at the end. The main session is collecting them now and will append them below.

## Executive Summary

The multi-key book already works on PROD. Three books hold 6-8 counted keys across Deribit, MT5 (USD and BTC), OKX and Bybit. Each book's composed curve ends within about $1 of the sum of its per-key USD anchors. What fails is what surrounds that curve.
- **The dollar figures disagree.** The UI's "Allocation equity" is a sum of holdings rows. It differs from the curve by up to about 66×, for three measured reasons: Deribit has no holdings path; revoked or disconnected keys' August rows are still summed; and NULL-identity keys on one account are counted twice.
- **The book has two performance engines.** The glance is a TypeScript blend weighted by current holdings, so it gives Deribit weight 0. The factsheet uses the Python book series.
- **Risk weights also come from holdings,** so Deribit gets weight 0 there too.
- **No key-lifecycle RPC asks for a recompose.**
- **A delete hard-cascades the key's whole history.**
- **There is no FX source at all.** EUR MT5 keys are omitted under a benign flag, and EURR is taken as $1.

The way experts build this, and the way the rulings require it, is one writer for a figure and its parts.
- **AUM** is the composed curve's last point, which is the sum of each key's venue account equity in USD (balance plus unrealised PnL, counted once, never notional).
- **The per-key breakdown** comes from the same compose loop (`key_terminals`), with the sum asserted before the row is written.
- **Holdings** become exposure only.
- **Performance, risk weights and the breakdown** all read the one `equity_curve` row.
- **FX** converts at derive time in Python, by generalising the existing BTC native-to-USD path from "BTC closes" to "a unit's stored daily closes". The rates live in `benchmark_prices` under `symbol='EUR'`. No new package is needed.
- **Delete becomes a tombstone.** The credentials are scrubbed, `deleted_at` is set and the row is kept, so no FK changes are needed. The lifecycle RPCs enqueue the recompose inside the same transaction.

The main risks are about whether the anchor really is account equity, venue by venue.
- **Binance** has never run on PROD. Its anchor today is spot wallet plus USD-M uPnL, which misses the futures collateral.
- **Bybit and Binance** can silently fall back to a wallet-only basis.
- **OKX inverse positions** store coin amounts in USD columns.
- **MT5 equity** may include broker credit.
- **The FX weekend rule** sets ruling 7 against the house "never forward-fill" rule.
- **EURR** has had no traded market since the StablR exploit of 2026-05-24.
- **Moving EURR out of `USD_FAMILY`** also moves Deribit strategy figures.
- **Two migrations** (the lifecycle RPCs, and possibly FX storage) auto-apply to PROD with no human gate.
- **The 155.2 LIVEPARITY freeze** binds any change that moves MT5 figures.

Mitigations:
- A per-venue equity table with a leveraged-perp oracle (notional far above equity, so AUM must equal equity) and a no-double-count oracle, each shown to go RED when neutered.
- A baseline phase that measures the founder's real keys before anything changes.
- EURR moved in its own plan, with Deribit oracles on both the strategy path and the book path.
- Each migration PR merged on its own, with clean reviews, before the app PR that relies on it.

## Key Findings

### Recommended Stack

No new library. The milestone adds one public data source, one same-source fallback, one daily refresh and one stated price rule. The existing stack (Next.js 16, Supabase, the FastAPI analytics service on Railway, ccxt, pandas, httpx, `benchmark_prices`, and the BTC converter twins) is validated and unchanged.

**Core technologies:**
- **FX source: OPEN, needs a founder ruling.**
  - STACK.md recommends the ECB reference rate `EXR.D.USD.EUR.SP00.A`. It is official, free and needs no key. MEASURED: 0 missed working days since 2002, and at most 4 consecutive days without a fixing. It covers about 30 currencies.
  - ARCHITECTURE.md recommends Binance `EURUSDT` daily klines. It trades 24/7, so the converter keeps its strict never-forward-fill rule unchanged.
  - Both files agree on everything else: storage, conversion at derive, and that a founder ruling is needed.
  - See the conflicts section below.
- **Frankfurter v2 with `providers=ecb`:** the fallback only, if ECB is chosen. MEASURED: it returns the ECB values to the last digit. Never call it without `providers=ecb`, because its default response is a blend of 133 providers.
- **`benchmark_prices` with `symbol='EUR'`:** `close_price` holds USD per 1 EUR, the same orientation as BTC. Every reader filters by symbol, so the new rows are invisible to them. No migration is needed. TS `BenchmarkSymbol` must widen to admit `"EUR"`.
  - ⚠️ PITFALLS P-18 argues for a separate FX table with its own freshness alert instead. See the conflicts section.
- **`httpx` 0.28.1, stdlib `csv`, `pandas` 3.0.3** (all already pinned). The ECB CSV has 62 rows with an empty `OBS_VALUE`. Treat those as no observation, never as 0.
- **`python-dateutil`:** promote it to a direct pin only if the TARGET-calendar carry variant is chosen (it is needed for the Easter dates).
- **FX refresh:** a separate route and cron, kept out of the BTC refresh's 80 s deadline and its "BTC stale" 500.
  - ⚠️ ARCHITECTURE.md proposes extending the existing 00:05Z BTC refresh to every priced unit instead.
  - Recommendation: keep them separate, so that an FX failure pages as FX.
- **Railway egress to `data-api.ecb.europa.eu` is UNMEASURED.** Measure it in the first FX plan.

### Expected Features

**Must have (table stakes, all P1):**
- **Per-venue anchor verified to be account equity.** Each venue gets an equity field and a scope row, plus the leveraged-perp oracle and the no-double-count oracle.
- **One AUM figure equal to the curve's last point,** stamped with `allocator_equity_derived.computed_at` and each key's `priced_through`. Never `last_sync_at`, and never the `?? now()` fallback.
- **A per-key AUM breakdown that sums exactly to AUM.** It needs a Deribit row taken from the key's anchor, and a separate "Not in AUM" list giving each reason (`dust`, `nonpositive`, refusal, `native_unit`, disconnected).
- **Departed keys' holdings kept out of current totals and exposure.** They stay behind the existing "Show revoked-key holdings" toggle. This reopens WINDOWS #66.
- **Each account counted once across logins,** including NULL-identity keys.
- **Daily FX conversion** for non-USD MT5 accounts and non-USD exchange cash (EUR, euro stablecoins). A missing rate is a named, non-benign incomplete day.
- **One book performance series (TWR) on the glance and the factsheet,** with annualisation derived from the legs (365 if any leg is crypto, 252 only for an all-MT5 book).
- **Options cash-wallet legs withheld or marked per leg,** under the Phase 252 rule (ruling 5).
- **Combined exposure against AUM, plus a per-key exposure breakdown** (ruling 3). Capital and exposure are kept in separate columns.
- **Risk decomposition and correlation weighted by book levels,** never by holdings.
- **Disconnect, delete and reconnect recompose the book,** or state the delay.
- **Delete keeps history,** and its dialog copy says so (ruling 4).
- **A job-level composition test on real venue shapes:** OKX (BTC unit) + Binance + MT5 (USD, BTC, EUR) + Deribit options + Bybit. None exists today.

**Should have (differentiators, add only if cheap):**
- Per-key contribution to return (`w_{k,t-1}·r_k`). It sums to the book TWR, and its weights already exist in `portfolio_returns`.
- AUM concentration by venue. It falls out of the breakdown.
- A reconciliation residual per key (holdings vs anchor). It would have caught the Bybit three-way split.
- A book membership timeline.

**Defer (v2+):**
- Net exposure per underlying across venues. It needs inverse conversion, options delta and a symbol map.
- Book money-weighted return (MWR) or Modified Dietz. The stored `dietz = −5.22` is implausible, so neither may be published until an independent oracle reproduces them.
- Naming cash in transit between keys.
- A reporting currency other than USD.
- Mandate-limit enforcement (`deriveMandateGates` has no production caller). It is out of scope.

**Anti-features, excluded by ruling:**
- AUM from notional, or from the holdings sum.
- EURR at $1.
- A silent FX fallback.
- A delete that erases history.
- Combined-only exposure.
- Restating past figures when a key leaves.
- Book risk as the sum of per-key risk.
- Live intraday AUM.

### Architecture Approach

Convert at derive, compose once, and read one row.

**Nightly flow:**
1. A price refresh writes the BTC and EUR closes.
2. At 00:40Z one `derive_broker_dailies` job runs per live key. It classifies the unit, converts to USD and writes `csv_daily_returns` and `key_inputs:<key>`. The anchor basis is stamped there.
3. `compose_allocator_equity` writes `equity_curve` with two additive fields:
   - `key_terminals`, the per-key USD on the last curve day, with the sum asserted equal to the curve's last point;
   - `incomplete_days`, a day-level marker that does not make the whole book untrustworthy.
4. At 01:00Z the holdings poll writes exposure, pricing fiat from the same closes.
5. The TS read takes AUM, the breakdown, `returns` and the risk weights from the one row, and exposure from holdings with departed keys filtered out.

The payload fields are additive. `derivedPayloadRejection` checks only `version`, `is_trustworthy`, `curve` and `returns`, so the Python change can ship before the TS reader.

**Major components:**
1. **Unit and price layer.** `account_unit.py` gains an EUR floors row. `native_to_usd.py` becomes unit-agnostic (renames only; the arithmetic is unchanged). `benchmark.py::read_unit_closes` is the only place a carry may live, if a carry is ruled in. `PRICED_UNIT_SYMBOL` replaces the `== 'BTC'` gate.
2. **Compose.** `allocator_equity_curve` returns its last-day `contrib` per key. This touches the frozen P115 core without changing its arithmetic, so it goes through review, and the e2 parity suites must stay byte-identical.
3. **TS read side.**
   - `getMyAllocationDashboard` exposes `keyTerminals` and `incompleteDays`.
   - `bookEquityUsd` stops being an AUM.
   - `book-risk-input.ts` takes its weights from `keyTerminals`.
   - The glance reads `payload.returns`.
   - A new book-side options verdict, the twin of `isOptionsCashWalletBook`, reads per-key `optionsCashBasisKeyIds` from `readMarksStart`.
4. **Lifecycle RPCs (migration).**
   - Disconnect and delete enqueue `derive_allocator_equity`.
   - Reconnect enqueues that key's `derive_broker_dailies` and refuses a tombstone with `KEY_DELETED`.
   - Each copies `set_departed_key_history_inclusion`'s in-flight handling.
   - Delete becomes a tombstone: `deleted_at`, scrubbed credential columns, `api_key_encrypted` made nullable under a CHECK, and the Step 4 last-key wipe removed.
5. **Compose re-read hook.** The Phase 183 D-05 `_markers_rechecked` tuple gains the lifecycle columns, so a compose already running reflects a disconnect. Including `sync_status` may cause extra recomposes, so measure that.

### Critical Pitfalls

1. **The Binance anchor misses the futures collateral (P-1).**
   - Cause: ccxt `defaultType` is spot, so the anchor is the spot wallet plus USD-M uPnL. The fallback is the USDT wallet alone.
   - Avoid: read each wallet's docs; measure `totalMarginBalance` on the founder's key in the baseline phase; pin the three-wallet oracle (spot 10k, futures wallet 50k, a 500k-notional perp at +3k gives AUM 63k: not 13k, 563k or 66k).
   - Fix `[274-EMPTY-COMBINE-MARKS-CRASH]` before the founder adds the key.
2. **uPnL counted twice or not at all (P-2), and the silent wallet-only fallback (ARCH §2.3).**
   - Avoid: one per-venue constant table (`equity_field`, `includes_upnl`, `includes_option_value`, `account_scope`) that both AUM and the breakdown read.
   - Either refuse the Bybit/Binance wallet-only fallback by name, or stamp `basis` into `key_inputs` and `key_terminals`.
   - Verify whether Deribit `collapsed_equity_usd` already includes `collapsed_upnl_usd`.
3. **Coin amounts in USD columns (P-3).** ccxt overwrites an OKX inverse `notional` with a coin amount, and `upl` is in the coin. The code now has doc and ccxt-source agreement on this.
   - Avoid: branch on `market['inverse']`, store `quantity_unit` on every row, and add a fixture for an inverse swap.
4. **FX semantics (P-5, R-1).** Each of these yields plausible but wrong USD figures: weekends marked as missing; an unbounded carry; day-boundary look-ahead; history converted at today's rate; flows at the wrong date; or an inverted quote.
   - Avoid: reuse the native-to-USD return identity, keep any carry in one place only, add an orientation test, and add weekend, holiday and outage oracles.
5. **A departed key, NULL identity or re-add counted twice or in the wrong place (P-7, P-8, P-9).**
   - Avoid: AUM comes from the compose only; filter departed keys out of current holdings; flag a suspected NULL-identity duplicate by name; and add a tombstone-plus-re-add oracle that checks `account_identity_collision` sees departed keys.
   - Never dedupe across users: the same account in different users' books is intended.
6. **Migration hazards (P-14).** PROD auto-applies on merge with no human gate.
   - Re-base every `CREATE OR REPLACE` on the newest definition.
   - No data-reading `DO` guards and no role switch.
   - Do not seed FX history in a migration; backfill from a script.
   - Re-dump the baseline after the PROD apply.
   - `api_key_nav_marks` is write-once, so a basis correction needs a ruling.
7. **A dominant options leg (P-10, R-4).** In three PROD books, withholding the Deribit leg per leg leaves a book return that describes about 16% of the capital.
   - Define a book-level withhold threshold. That needs a founder ruling, and the founder must be shown that these books lose their headline return and risk figures.

## Conflicts between the research files (surfaced, not averaged)

| # | Topic | Position 1 | Position 2 | Tie-breaker |
|---|---|---|---|---|
| X-1 | FX source | STACK: ECB fixing. Stores only real fixings and carries over non-publication days at read time, with a TARGET-calendar limit (a span over 4 days is refused). Frankfurter `providers=ecb` as fallback. A simpler variant carries only between fixings, which leaves holiday days temporarily incomplete. | ARCH: Binance `EURUSDT` 24/7 klines. The converter stays strict. Against it: EUR vs USDT rather than USD, history only from 2020, EUR only, and the same Binance host family as `[270-BENCHMARK-REFRESH-HALF-FAILS]`. | **Founder ruling.** If ECB is chosen, the carry lives only in `read_unit_closes` and never in the converter. |
| X-2 | FX storage | STACK and ARCH: `benchmark_prices`, `symbol='EUR'`, no migration. | PITFALLS P-18 and P-14: a separate FX table with its own freshness alert, RLS forced and service_role writes. | Recommend `benchmark_prices` (no migration on the money path), with an FX-specific freshness alarm on the separate refresh route. ARCH notes that a stored carry with provenance would justify a new table. |
| X-3 | Refresh cron | STACK: a separate route and cron (for example 00:20Z). | ARCH: extend the 00:05Z BTC refresh to every unit. | Recommend a separate route, so failure meanings stay apart (STACK's argument). |
| X-4 | Recompose trigger | ARCH: inside the definer RPCs only, never a trigger, because the worker also writes `api_keys`. | PITFALLS P-9 allows either the RPC or an `AFTER UPDATE` trigger. | Use the RPC (ARCH's argument holds). |
| X-5 | Carry age limit | STACK: calendar-exact, at most 4 days, so a missed working day is always named. | PITFALLS: carry up to N business days (3 proposed). FEATURES: carry up to about 4 calendar days. | STACK's rule is stricter and is measured. It is part of ruling F-1. |

## Implications for Roadmap

Six v1.24 phases carry over unchanged: 155.2, 157, 228, 271, 276 and 286. Book the new phases through `/gsd-phase`. The proposal below refines the split in §9 of the codebase research: phase C is split into C1 and C2, as PITFALLS recommends, and F ships as two PRs.

### Phase A: BOOKBASELINE (records only, holds the founder waits)
**Rationale:** every fix is judged against the founder's real numbers. Binance has never run on PROD, so the first reading of a Binance key must happen here, not inside a fix phase.
**Delivers:**
- A dated reconciliation table per book: glance Allocation equity, Holdings header, exposure, curve last point, factsheet TWR/CAGR/Sharpe, VaR and the key-list Balance. Each figure is bound to its column and `computed_at`.
- The founder's keys, added through the UI in the signed-in admin browser by the agent (never typing credentials): a Binance key, and optionally a second OKX key on a different account. A 409 on a same-owner duplicate is a pass, not a defect.
- A per-key census: identity stamped or not, the wallets that hold funds, MT5 `credit`, Binance `totalMarginBalance` against wallet plus uPnL, and any EURR or EURC held on Deribit (read through `get_account_summaries`).
**Avoids:** P-1, P-4, P-7, P-16 and P-17 (measurement half).
**Note:** `[274-EMPTY-COMBINE-MARKS-CRASH]` should be fixed before the Binance add, or the first reading will be a crash. Either pull that fix forward as a small plan, or record the crash as the expected reading.

### Phase B: BOOKAUM (one honest dollar figure plus its breakdown)
**Rationale:** AUM, the breakdown, the risk weights and the glance all depend on `key_terminals`. That change is additive Python with no migration, so it unblocks the most work for the least risk.
**Delivers:**
- The compose emits `key_terminals`, with the sum asserted.
- The per-venue equity constant table, with the leveraged-perp oracle and the no-double-count oracle.
- The Bybit/Binance wallet-only fallback either refused by name or basis-stamped.
- The AUM headline taken from the curve, with an as-of.
- A per-key breakdown, including the Deribit anchor row, and the "Not in AUM" list.
- `bookEquityUsd` demoted.
- Departed keys filtered out of current holdings.
- A NULL-identity duplicate flag.
- The key-list Balance replaced by the anchor and its date.
**Addresses:** the first five table-stakes rows.
**Avoids:** P-2, P-8, P-15 and P-20.
**Depends on:** A. Python ships before TS. Check the 155.2 freeze for the MT5 display.

### Phase C1: VENUESCOPE (venue reads that make the anchor equal account equity)
**Rationale:** per-venue correctness is separate from FX, and Binance cannot be trusted until it is fixed.
**Delivers:**
- The Binance equity scope (USD-M margin balance plus spot, and COIN-M, Funding and Earn per ruling F-3).
- OKX inverse conversion and `quantity_unit`.
- USDT, USDC and DAI MT5 accounts valued in the poll.
- `[274-EMPTY-COMBINE-MARKS-CRASH]` closed.
- A job-level mixed-venue composition test.
- `[270-BENCHMARK-REFRESH-HALF-FAILS]` re-measured after `fc5c93337`, and fixed.
**Avoids:** P-1, P-3, P-16, P-17 and P-18.

### Phase C2: FXCONVERT (daily FX for non-USD capital, ruling 7)
**Rationale:** it is the longest chain and it touches MT5 under the 155.2 freeze, so it starts early, in parallel with B.
**Delivers:**
- Plan 1: the source (per ruling F-1), the Railway egress measured, `read_unit_closes`, the refresh route and its alarm, and the backfill script.
- Plan 2: the EUR floors row and `PRICED_UNIT_SYMBOL`; MT5 EUR key-mode conversion; `incomplete_days` with a non-benign flag; poll pricing for MT5 non-USD accounts and for fiat and euro-stablecoin spot, through the one rate and not a venue ticker.
- Plan 3 (its own plan): EURR out of `USD_FAMILY`, with a census of every reader (`account_unit`, `deribit_txn`, `deribit_ingest`, `native_nav`, `allocated_capital`, `sfox_read`), Deribit oracles on both the strategy and book paths, and a CHANGELOG note on which history keeps its old basis.
- Shared oracle cases: weekend, holiday, outage, orientation, and no double conversion of OKX `totalEq`.
**Avoids:** P-5 and P-6.
**Depends on:** ruling F-1 and ruling F-2. Plan 3 moves strategy figures.

### Phase D: BOOKPERF (one performance series)
**Rationale:** the glance must not adopt the book series before the options withhold exists, or the cash-wallet artefact lands on the most-read surface.
**Delivers:**
- The book-side options verdict, with per-key `optionsCashBasisKeyIds` and the book-level threshold (ruling F-5).
- The glance moved onto `payload.returns`.
- The asset class derived from the legs, with an observations-per-year check.
- The factsheet freshness stamp taken from `computed_at`.
- The `sole_key` token rescoped.
- A path out of the Bybit `uta_wallet_mismatch` stale carry.
- `dietz` and `mwr` kept unpublished.
**Avoids:** P-10, P-11, P-12 and P-21.
**Depends on:** B. Check the 155.2 freeze before the annualisation fix.

### Phase E: HOLDINGSRISK (per-key exposure and risk on the whole book)
**Delivers:**
- The per-key exposure breakdown under the combined card, with separate capital and exposure columns.
- Risk decomposition and correlation weighted by `key_terminals`, with N overlapping days shown.
- One supersession helper shared by the card and the over-time charts.
- `HOLDINGS_ROW_CAP` refusing one key, not the whole page.
- The options exposure basis decided (raw or delta-adjusted).
**Avoids:** P-12, P-13, P-22 and P-23.
**Depends on:** B (the departed filter and `key_terminals`).

### Phase F: KEYREMOVAL (two PRs, migration first)
**Delivers:**
- **PR 1, the migration:** `deleted_at` and its CHECK; enqueues inside the disconnect, delete and reconnect RPCs; `KEY_DELETED`; Step 4 removed; grants re-pinned. Migration-reviewer and rls-policy-auditor must be clean before the merge.
- **PR 2, after the PROD apply:**
  - the lifecycle columns added to the compose's re-read tuple;
  - the delete dialog copy, shipped in the same PR as the behaviour;
  - the tombstone shown in the key list and handled by `api_keys` readers;
  - the add→derive ordering after the identity stamp;
  - the tombstone-plus-re-add oracle;
  - e2e tests for add, disconnect, delete and reconnect;
  - `[164.9.3.2.1-OQ1-DEPARTED-KEY-55006-DEFEATS-RETRY]`;
  - `gdpr-export-manifest`;
  - the WINDOWS #65 label;
  - a test proving that account deletion still erases the data.
**Avoids:** P-7, P-9, P-14 and P-19.
**Depends on:** rulings F-6 and F-8. It can run in parallel with B through E.

### Phase G: BOOKUAT (founder wait only)
The founder repeats A's table on the deployed build (Vercel and Railway), disconnects one key and reconnects it. Depends on B through F shipped and deployed.

### Phase H: DOLLARREAD (carried, independent)
`[285.1-AUTHENTICATED-DOLLAR-READ]`, plus `[285.1-CENSUS-ALIAS-BLOB]`. It can run in parallel with everything.

### Phase Ordering Rationale
- A first, because it holds the founder waits. Its PROD-read half can start today.
- B and C2 plan 1 in parallel. `key_terminals` and the FX foundation are independent and both additive.
- C1 and F PR 1 also in parallel. F's migration must merge on its own.
- D and E after B. D's options verdict must come before its glance change.
- C2 plan 3 (EURR) isolated, because it is the only change that moves strategy figures.
- Everything that moves MT5 numbers checks `155.2-CONTEXT.md` first: the EUR conversion, the USD-family poll, annualisation and the BTC `incomplete_days` marker.

### Research Flags

Phases likely to need `/gsd-plan-phase --research-phase`:
- **C1:** the Binance COIN-M, Spot, Funding and Portfolio Margin docs were not read. Reading the OKX positions doc stopped at about character 200k, so the rest of it was not read. ccxt is pinned at 4.5.88 but was read at 4.5.64. Re-read the venue API docs (a standing founder rule for OKX and MT5).
- **C2:** Railway egress to the ECB host, the depth of the EURUSDT history, and the `USD_FAMILY` ripple through the Deribit strategy ledger.
- **D:** what `portfolio_returns`' caller does with carried gap days; how the options withhold threshold interacts with the prior-day-level weights.
- **F:** every FK and reader of `api_keys` (21 `src` files plus Python), and whether `account_identity_collision` sees departed keys.

Phases with standard patterns (research can be skipped):
- **B:** the additive payload pattern, with a precedent in the compose.
- **E:** UI over existing data once `key_terminals` exists.
- **G:** a founder session.
- **H:** already scoped in TODOS.

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | MEDIUM | The ECB calendar and its Frankfurter equality were measured against live APIs. Railway egress is unmeasured. The source itself is unruled (X-1). |
| Features | MEDIUM | Domain conventions (GIPS, TWR, Euler, exposure) rest on several agreeing sources. Product patterns are LOW, one vendor each. The rulings settle most of the scope. |
| Architecture | HIGH | Every integration point was read in code at the v1.25 start, and the FK and RPC-body facts were measured on PROD. The FX shape is MEDIUM (X-1). |
| Pitfalls | MEDIUM | Code facts are HIGH. Venue semantics are DOC (LOW) unless corroborated by ccxt source or code. Several items are from memory and still need verifying: the Deribit 08:00 UTC settlement, the Binance endpoint paths, and the MT5 credit formula. |

**Overall confidence:** MEDIUM. The plumbing is well understood. The venue definitions of equity are the weak link, so phase A has to measure them on real keys.

### Gaps to Address
- The Binance equity composition has never run on PROD. Measure it in A, using the docs (LOW).
- Whether Deribit `collapsed_equity_usd` includes `collapsed_upnl_usd` is unverified. Check it before writing the ruling-6 oracle.
- MT5 `credit` is unmeasured on the founder's keys.
- That the Deribit leg is an options cash-wallet book is INFERRED. Confirm it at plan time.
- The cause of `dietz = −5.22` is INFERRED to be the options basis and is not proven.
- Which departed key `departed_history_included` refers to on two books is unresolved.
- Whether the add flow itself triggers a derive is unconfirmed. Expect up to one night before a new key reaches the book.
- The holdings figures in §1.2 skip the app's supersession rules. Confirm them in the browser during A.
- Whether a per-key header row in Holdings satisfies ruling 1's "Deribit collateral row" needs the founder's confirmation.

## Open founder rulings (blocking for requirements; the main session will append the answers)

| # | Question | Options and research recommendation | Phase |
|---|---|---|---|
| F-1 | **FX source and weekend/holiday rule** | (a) ECB fixing with a TARGET-calendar carry at read time, at most 4 days, so a missed working day is always named. Recommended by STACK. (b) ECB with carry only between fixings, which leaves holiday days temporarily incomplete. (c) Binance `EURUSDT` 24/7 closes, which keeps no-forward-fill; recommended by ARCH. Options (a) and (b) relax the house never-forward-fill rule for FX. | C2 |
| F-2 | **EURR pricing after the 2026-05-24 StablR exploit** | (a) A dated rule: EUR par × the rate through 2026-05-23, then a named unpriced holding from 2026-05-24 (recommended by STACK). This amends ruling 7. (b) Par every day with a depeg flag, which can overstate AUM by the whole EURR balance. (c) A CoinGecko price (about $20/day volume, so noise). Never use the Deribit `eurr_usd` index (it reads EUR par) or the last Kraken candle. EURC and EURI at par × the rate, through an allowlist. | C2 |
| F-3 | **Binance wallets counted as capital** | Ruling 6 covers USD-M margin balance plus spot. Rule on COIN-M, Funding, Earn and Portfolio Margin: read each one and count it, or label the scope ("trading account only"). | C1 |
| F-4 | **Write-once NAV marks written under an old basis** (Binance, EURR) | Either a reviewed one-time correction migration, or keep the marks and show a basis change per key and date range (named in CHANGELOG). | C1, C2 |
| F-5 | **Options withhold on the three PROD books whose largest leg is Deribit options** | Define the book-level threshold (for example, a withheld leg above 20% of prior-day level withholds or marks the book KPI). The founder should see that these books lose their headline return and risk figures. | D |
| F-6 | **Unknown-identity default after a delete** | Keep the 2026-09-25 default that excludes NULL-identity departed keys from history (a guard against double counting), with the dialog warning and offering the include switch (recommended), or include them by default. Ruling 4 alone does not settle this. | F |
| F-7 | **Incomplete-day scope** | A day-level `incomplete_days` marker with a non-benign flag, where the headline says "incomplete" on the affected day (recommended), or the whole book marked untrustworthy ("rebuilding"). Also: should missing BTC closes get the same marker? That moves MT5-BTC behaviour (155.2 freeze). | C2 |
| F-8 | **Deleting a strategy-linked key** | Refuse the delete while the key feeds a strategy (`runDeleteChecks` already counts feeds), or unlink it in the same transaction. | F |
| F-9 (conditional) | MT5 broker credit | Only if A measures a nonzero `credit`: count equity minus credit? | A, B |
| F-10 (plan time) | Options exposure basis | Raw notional or delta-adjusted for the Deribit leg on the exposure cards. Delta-adjusted is the convention. | E |

## Sources

### Primary (HIGH confidence)
- `v1.25-CODEBASE-RESEARCH.md`: PROD read-only measurements of 2026-12-19 (marker first, one query per call) and founder rulings 1-7.
- Code at the v1.25 worktree head:
  - `allocator_equity_compose.py` / `allocator_equity_derive.py`, `job_worker.py`, `native_to_usd.py`, `account_unit.py`, `external_flows.py`, `deribit_ingest.py` / `deribit_txn.py`, `allocator_positions.py`, `equity_reconstruction.py`, `exchange.py`, `closed_sets.py`, `benchmark.py`, `routers/cron.py`;
  - `queries.ts`, `book-figures.ts`, `book-risk-input.ts`, `headline-basis.ts`;
  - the lifecycle RPC bodies, the FKs on `api_keys`, and the migrations `20260624120000` and `20261029120000`.
- ECB Data Portal API probes (series bounds, empty rows, quote orientation, fetch time), and Frankfurter equality with ECB (MEASURED).

### Secondary (MEDIUM confidence)
- ECB reference-rate and reuse-policy pages.
- GIPS composite removal; TWR vs MWR; contribution to return; exposure and leverage definitions (AIMA, OFR); Euler risk contribution.
- Coverage of the StablR exploit (several outlets agree).
- The Deribit and Bybit v5 account docs.
- ccxt 4.5.64 source (`binance` `defaultType`, `okx.parse_position`).

### Tertiary (LOW confidence)
- The Binance USD-M Account Information V3 doc (formula not stated); the OKX v5 positions doc (paraphrase).
- The MQL5 account properties page (no formula).
- The Binance `EURUSDT` weekend probe.
- Vendor product patterns: Talos, Tamarac, Orion, Empower, CoinTracking, Kryptos.
- Items from memory that need verifying: Deribit's 08:00 UTC settlement, the Binance endpoint paths, the MT5 credit formula, and the size of the USDC 2023 depeg.

---
*Research completed: 2026-12-19*
*Ready for roadmap: yes, once rulings F-1 to F-8 are appended*
