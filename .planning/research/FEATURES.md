# Feature Research

**Domain:** a multi-account allocator book (several exchange and MT5 keys in one portfolio). It covers AUM, per-account breakdown, combined and per-account exposure, performance with flows, risk on the combined book, and account removal with history.
**Milestone:** v1.25 PORTFOLIO (subsequent milestone, so only the NEW features are covered here)
**Researched:** 2026-12-19
**Confidence:** MEDIUM overall.
- Domain conventions (GIPS, exposure definitions, TWR/MWR, Euler risk contribution, ECB FX publication) are MEDIUM: each rests on two or more agreeing sources, or on the official ECB page.
- Product-pattern claims (Talos, Tamarac, Orion, consumer trackers) are LOW: vendor pages and help articles, one source each.
- Venue field definitions are MEDIUM for Deribit and Bybit (official docs) and LOW for Binance (the doc does not state the formula).
- Statements about current code come from `v1.25-CODEBASE-RESEARCH.md` and are cited by section (§n). That file is authoritative on current state and on founder rulings 1–7.

**Settled by the founder, not open here** (rulings in the codebase research, "Founder rulings collected 2026-12-19"):
- AUM is the sum of each key's account equity in USD (balance plus unrealised PnL, counted once), never derivative notional. It equals the book curve's last point, and a per-key breakdown adds up to it.
- Non-USD MT5 accounts and non-USD exchange balances (EUR, EURR) are converted to USD with a daily FX rate. A missing rate is a named incomplete day.
- Per-key exposure is built, as a breakdown under the combined exposure.
- A delete keeps the key's history and warns.
- Deribit options cash-wallet legs are withheld or marked per leg, using the Phase 252 rule.

Anything those rulings exclude is listed under Anti-Features, not as an option.

---

## How these features work elsewhere (expected behaviour)

1. **The AUM / NAV headline is net equity, struck at one valuation time.**
   - Fund administrators compute NAV as assets minus liabilities at a fixed valuation time. Crypto funds commonly use 16:00 UTC or a London 15:00–16:00 window.
   - Derivatives enter NAV at their mark-to-market (unrealised PnL), never at notional. Long options enter at their mark value.
   - Exchange balances are the balance-sheet item, and they are reconciled against trading PnL.
   - Per venue, the "capital" field is the venue's own equity field, and it already includes uPnL and option value:
     - **Deribit** (official): `equity = balance + futures session PnL + options_value` under standard margin. `margin_balance` excludes options value. The figure is in the coin of the currency sub-account, so it needs USD pricing.
     - **Bybit v5** (official): `totalMarginBalance = totalWalletBalance + totalPerpUPL`. `totalEquity` adds option value. All are in USD.
     - **OKX v5**: `totalEq` is "total account assets denominated in USD" (§4).
     - **MT5**: `ACCOUNT_EQUITY` is in the deposit currency (§4).
     - **Binance USDⓈ-M** (LOW, verify at plan time): `totalMarginBalance`, `totalWalletBalance` and `totalUnrealizedProfit` are USDT-only in single-asset mode and USD in multi-assets mode. The doc does not state margin = wallet + uPnL. It covers futures only, so spot (and COIN-M, if used) must be added separately.
   - Including option mark value is consistent with ruling 5. AUM and the curve include the Deribit leg; only the return and risk figures resting on its cash-basis returns are withheld or marked.
2. **The per-account breakdown reconciles to the total, and anything outside the total is shown apart.**
   - Talos (LOW) organises sub-account rollups per fund or strategy. Each sub-account is the book of record and is reconciled against exchange balances.
   - Consumer trackers (CoinTracking, Kryptos, Kubera; LOW) break down by exchange, account and asset in one reporting currency.
   - The Tamarac finding matters here (LOW, one vendor). Its closed accounts stay in performance totals, "which results in columns appearing not to sum". The lesson for us is to separate two things:
     - the **live AUM breakdown**, which must sum to AUM;
     - the **history contribution**, which includes departed keys and is labelled as such.
3. **Performance is time-weighted for the book. Money-weighted is a second, investor-experience lens.**
   - TWR neutralises flows and is the GIPS composite and manager-comparison basis.
   - MWR/IRR reflects the timing of the allocator's own flows. It equals TWR when there are no flows.
   - Allocators commonly see both, but TWR is the headline (MEDIUM).
   - Contribution to return per account is `w_{k,t-1} × r_{k,t}`, which equals that account's P&L over the book's beginning NAV. The contributions sum to the book return (MEDIUM; IBKR's attribution paper, CIPM material).
4. **A terminated account's history stays; it leaves going forward.**
   - GIPS composites keep a terminated portfolio's past performance and drop it from future periods, under a removal policy documented in advance. The stated purpose is to prevent survivorship bias (MEDIUM).
   - Wealth platforms split on this (LOW):
     - Orion: "inactive" keeps feeding reporting; "cancel" removes it from performance.
     - Tamarac: reopening an account resets its performance inception date.
     - Empower: a closed account's dates read 0 and are not back-filled.
   - Our ruling (keep history, warn) is the GIPS behaviour.
5. **Exposure is stated against NAV.**
   - Gross = (|long| + |short|) / NAV. Net = (long − short) / NAV.
   - Leverage is often gross assets over net assets (Form PF / OFR).
   - A market-neutral book can be 200% gross with 0 net, and some investors do not call that leverage (MEDIUM; AIMA, OFR, Columbia).
   - Options exposure is conventionally delta-adjusted notional. Raw notional overstates it.
6. **Book risk comes from the combined series, and per-account risk contribution comes from Euler decomposition.**
   - Contribution_i = w_i × ∂σ/∂w_i. The contributions sum to 100% of book risk. Equal weights do not mean equal risk (MEDIUM; MathWorks, risk-budgeting texts).
   - Weights are the accounts' capital (equity) shares, never holdings market value.
7. **FX for valuation is a daily fixing published on business days only.**
   - The ECB euro reference rates publish around 16:00 CET on working days, with none on weekends or TARGET closing days. They are "for information purposes only" (MEDIUM, official page).
   - ECB-based APIs roll a non-publication day back to the prior business day and report the date used (LOW; sources conflict on the time-series endpoint).
   - A 365-day crypto book therefore meets about 110 non-publication days a year.

---

## Feature Landscape

### Table Stakes (Users Expect These)

Missing any of these makes a multi-key book read as wrong, not merely incomplete. "State" is measured against the codebase research.

| Feature | Why Expected | Complexity | Notes (state today → dependency on existing) |
|---|---|---|---|
| **One AUM figure = sum of per-key account equity in USD** | The first number an allocator reads. Every fund admin and PMS shows net equity, not exposure. | MEDIUM | **Partial.** The curve's last point already equals the sum of per-key `anchor_usd` (§1.1), but the UI headline is "Allocation equity" (`book-figures.ts::bookEquityUsd` over holdings), which disagrees with it by large factors (§1.2). Re-point the headline to the composed book; holdings stay the breakdown (ruling 1). Depends on `compose_allocator_equity` and the `key_inputs` anchors. |
| **Per-venue anchor verified to BE account equity** | "Capital, not exposure" (ruling 6). The wrong field silently double counts uPnL or drops option value. | MEDIUM | **Partial.** OKX `totalEq` and MT5 equity are confirmed in code (§4). Deribit `equity` (includes `options_value`), Bybit `totalEquity` (UTA; includes options) and Binance (futures margin plus spot) must each be confirmed at plan time. Binance has never run on PROD (§0.5). Oracle test: a leveraged perp with notional far above equity leaves AUM = equity, and uPnL is never added twice. |
| **Per-key AUM breakdown that sums exactly to AUM** | Reconciliation is the trust test. A breakdown that does not sum reads as a bug (Tamarac lesson). | MEDIUM | **Missing as a surface.** Each row needs: key label, venue, native unit and native equity, FX/price used with its date, USD equity, % of AUM, as-of, status. A Deribit row comes from its anchor, because Deribit has no holdings path (§1.2 cause 1, ruling 1). Depends on the AUM re-point above. |
| **Excluded and departed keys shown apart from the AUM sum, each with a named reason** | An allocator must see why a key is not counted: `dust`, `nonpositive`, refusal, `native_unit`, disconnected. | LOW | **Partial.** Payload reasons exist (§1.1). The UI sums departed keys' stale holdings into the headline (§1.2 cause 2, WINDOWS #66, reopened by ruling). Render an "Not in AUM" list under the breakdown. |
| **Account counted once across logins** | The same exchange account under several logins is intended (§1.1). Counting it twice inflates AUM. | LOW | **Exists** for keys with known identity (Phase 225/235). **Gap:** NULL-identity keys are each treated as their own account (`keyAccountOf`), so a book can double count one account (§1.1). Depends on the identity stamp from the holdings poll. |
| **As-of date and freshness on every book figure** | Mixed venues read at different times. Without an as-of the figure cannot be checked. | LOW | **Partial.** The factsheet stamp falls back to "now" (`allocator-portfolio-payload.ts`, §3). `StalenessBanner` reads `last_sync_at`. Only `EquityChart` reads `computed_at`. One source: `allocator_equity_derived.computed_at`, plus each key's `priced_through`. |
| **Non-USD balances converted to USD at a daily FX rate, with the rate and its date shown** | EUR MT5 accounts and EUR or EURR exchange cash are real capital (ruling 7). | HIGH | **Missing.** There is no FX source anywhere. `classify_account_currency` refuses EUR; EURR sits in `USD_FAMILY` at 1:1 (§4). Needs a daily FX store beside `benchmark_prices`, conversion in the derive and in the holdings poll, and a named non-benign incomplete-day reason. `native_unit_key_omitted` is benign today (§4). See the open questions for weekends and for EURR. |
| **A day with a missing price or rate marked incomplete, never filled** | No invented data. A silent $1 or a silent drop moves AUM and returns. | MEDIUM | **Partial.** BTC: a missing close already drops the day (§4). FX: missing. The book must show which days are incomplete and why. The figure gate already withholds on a short record (`figure-gate.ts`). Depends on the FX feature. |
| **One book performance series (TWR) on every surface** | The glance and the factsheet disagreeing on the same book reads as a defect. | MEDIUM | **Partial.** The glance uses a TS blend with current-holdings weights, which gives Deribit weight 0. The factsheet uses the Python series with prior-day level weights (§3). Converge the glance on the book series. Depends on `portfolio_returns` and `liveBaselineMetricsFromPerKeyDailies`. |
| **Flows never read as returns: deposits, withdrawals, a key joining, a key leaving** | The core property of TWR. A new key must not show as a +X% day. | LOW | **Exists** in the derive: first day is a join, exit is an outflow, Deribit flows at flow time (§3, §7, Phase 185). Keep it pinned in the new compositions (mixed venues, FX keys). |
| **Annualisation from the book's legs** | 365 if any leg is crypto, 252 only for an all-MT5 book (project convention). | LOW | **Partial.** The factsheet hard-codes `"crypto"` (§3); the glance is right (`blendPeriodsPerYear`). Note the 155.2 freeze before moving MT5 figures. |
| **Options cash-wallet legs withheld or marked per leg** | An options leg's cash-basis returns are an artefact (Phase 252). | MEDIUM | **Missing for the book.** `isOptionsCashWalletBook` applies to strategies only (§3). The stored `dietz`/`mwr` look implausible and are probably this artefact. AUM and the curve keep the leg (ruling 5); returns and risk resting on it are withheld or carry the strategy note. |
| **Combined exposure: gross, net, long, short, cash, against AUM** | The standard hedge-fund exposure card. | MEDIUM | **Exists** as `ExposureByClass`. **Gaps:** the denominator must be the book AUM, never gross market value. Deribit is absent (§5). Gross mixes spot value and derivative notional (acceptable if labelled). The over-time charts skip the card's supersession rules (§5). |
| **Per-key exposure under the combined view** | Ruling 3. The allocator needs to see which key carries the leverage. | MEDIUM | **Missing** (the drilldown was removed in Phase 198, §5). Per key: gross, net, long, short, cash, and leverage = gross / key equity. The key rows should reconcile to the combined card, apart from netting (see Dependency Notes). |
| **Departed keys' holdings never in current exposure** | A key disconnected in August is not today's exposure. | LOW | **Gap.** `fetchLatestHoldingsPerKey` has no key-status filter (§1.2 cause 2). The "Show revoked-key holdings" toggle exists; the default must exclude them from totals. |
| **Risk on the combined book series** (VaR/ES, tail, regime, alpha/beta) | Book risk is not the sum or average of per-key risk. | LOW | **Exists** (`RISK_WIDGETS` over the book series, §6). Keep it. Withhold options-leg-dependent figures per ruling 5. |
| **Risk contribution and correlation weighted by book levels** | A decomposition weighted from holdings gives the largest key 0% (§6). | MEDIUM | **Wrong today.** `bookRiskInput` uses holdings weights. Switch to prior-day per-key USD levels (the `replay_key_equity` levels or `key_inputs` anchors). Euler contributions sum to 100%; show N overlapping days for each correlation. |
| **Disconnect, delete and reconnect recompose the book, or state the delay** | After a removal the allocator expects AUM to change. A curve that never moves reads as broken. | MEDIUM | **Missing.** No remove/reconnect RPC enqueues `derive_allocator_equity` (§7, measured on PROD). A single-key or all-departed book never recomposes. Needs a migration (TEST first, reviewed before merge). |
| **Delete keeps history and says so** | Ruling 4. GIPS behaviour: no survivorship bias. | MEDIUM | **Wrong today.** `delete_allocator_api_key` hard-deletes and cascades `csv_daily_returns` (§7). Needs credentials removed with the figures kept: a soft-delete state, or a detached history. The dialog copy says what a delete removes and keeps. |
| **Departed key's history through its end day, exit as an outflow** | The book's past must not change because a key left today. | LOW | **Exists** (`departed_history_inclusion`, shared fixture, §7). **Gap:** NULL-identity departed keys are left out of history by default while their stale holdings count in the headline (§7). Make curve and AUM agree. |

### Differentiators (Competitive Advantage)

These tie to the Core Value (an allocator sees whether the book is working). None of them is required for the milestone to be true.

| Feature | Value Proposition | Complexity | Notes |
|---|---|---|---|
| **Per-key contribution to book return** (`w_{k,t-1}·r_k`, summed over the window) | Answers "which account made or lost the money" exactly, and it sums to the book TWR. This is the per-key companion to the AUM breakdown. | MEDIUM | The weights already exist inside `portfolio_returns` (§3). Expose per-key contribution in the Python payload. Departed keys appear in the history contribution, labelled, which is the Tamarac lesson applied correctly. |
| **Venue (counterparty) concentration: AUM share by exchange** | Crypto allocators carry exchange default risk; balances on an impaired venue become credit exposures (Elliptic, LOW). | LOW | Falls out of the per-key breakdown grouped by venue. Shared-account grouping must hold. |
| **Net exposure per underlying across keys** (BTC spot on one venue plus a BTC perp on another, netted) | Institutional PMS views (Talos, LOW) show net delta by coin across venues. A hedged book should read as hedged. | HIGH | Needs a symbol-to-underlying map across venues, coin-margined conversion (OKX inverse is unconverted today, §4) and options delta. Defer unless the founder asks. |
| **Diversification benefit** (sum of standalone key vol − book vol) | Shows the value of holding several keys together. | LOW | Uses data the Risk section already has once the weights are book levels. |
| **Book membership timeline** (which keys were in the book on which dates, with join and leave markers) | Explains every step in the curve: a join, a leave, an excluded day. | MEDIUM | A coverage gantt already exists in the composer (v1.5). Reuse it on the book with `departed_history_inclusion` dates. |
| **Reconciliation residual per key** (holdings sum vs key equity) | Catches unpriced assets, borrowed margin and stale reads before they reach AUM. | MEDIUM | Spot MV plus uPnL should approximate equity; the residual is shown per key with a tolerance. It cross-checks the venue anchor and would have caught the Bybit holdings/anchor/balance three-way split (§1.2). |
| **Book-level money-weighted return** (allocator's own flow timing) | A second lens for the allocator's own experience. | MEDIUM | Defer: see Anti-Features. Only after the ledger's denominator is proven (§3). |

### Anti-Features (Commonly Requested, Often Problematic)

| Feature | Why Requested | Why Problematic | Alternative |
|---|---|---|---|
| **AUM from derivative notional or gross market value** | It is the large number holdings already carry (`value_usd = size_usd`). | Excluded by ruling 6. Notional is exposure, not capital; a 10× perp would read as 10× AUM. | Venue equity field per key. Notional appears only on the exposure card. |
| **AUM as the holdings sum** (today's "Allocation equity") | It is what the UI shows now. | Excluded by ruling 1. It misses Deribit entirely and counts departed keys' stale rows (§1.2). | AUM = the curve's last point; holdings are the breakdown. |
| **EURR, or any non-USD stablecoin, at $1** | It is the current `USD_FAMILY` behaviour, and it is simple. | Excluded by ruling 7. EURR tracks EUR, so treating it as $1 is off by the EUR/USD spread. | Convert at a daily rate (see the EURR open question). |
| **A $1 or last-known FX fallback with no marker** | It keeps the curve continuous. | Excluded by ruling 7 (a missing rate is a named gap). It invents data. | A named, non-benign incomplete day. |
| **Delete that erases the key's history** | "Delete means delete." | Excluded by ruling 4. Dropping a losing key would improve the book's past returns: survivorship bias, the thing GIPS removal policies exist to prevent. | Delete removes credentials; the figures stay; the dialog says so. |
| **Combined-only exposure** | Fewer components. | Excluded by ruling 3. | Per-key breakdown under the combined card. |
| **Restating past AUM or returns when a key leaves** | "The book without key X." | Rewrites history the allocator already saw. That is a what-if, and the composer already does what-ifs. | History stays. "Without X" lives in the Scenario tab. |
| **Book risk as the sum or average of per-key risk metrics** | Easy to compute from per-key factsheets. | Ignores correlation, so it overstates risk and hides diversification. | Risk from the combined series; per-key share by Euler contribution. |
| **Equal-weight or current-holdings-weight blending of key returns** | It is the current glance behaviour, and it is simple. | Wrong whenever keys differ in size or change size. It gives the largest leg 0 today (§3). | Prior-day USD level weights (`portfolio_returns`). |
| **Showing MWR or Modified Dietz now** | Allocators like an IRR. | The stored scalars are implausible: negative hundreds of percent on a book that grew (§3). They are probably the options cash-wallet artefact. Showing them would publish a wrong number. | Keep TWR as the headline. Revisit MWR after the options-leg withhold and a ledger check. |
| **Live, intraday-ticking AUM** | It feels modern. | It mixes valuation times across venues: one account read through two logins already differs by about 1% intraday (§1.1). There is no single strike time. | One daily valuation, with an as-of. The live poll stays a holdings refresh, not a new AUM. |
| **Heuristic netting of transfers between two keys of the book** | A withdrawal from one venue and a deposit to another look like an AUM dip in transit. | Amount and time matching across venues is guesswork, and a wrong match turns a real flow into a return. TWR already neutralises both legs. | Keep both legs as flows. If a dip in transit matters, name it ("cash in transit") in a later milestone. |
| **Mandate-limit enforcement on the book** | `deriveMandateGates` exists. | Outside the founder's scope, and it has no production caller (§6). | Leave it. Book it separately if the founder asks. |

---

## Feature Dependencies

```
Venue equity field verified per venue (OKX, Binance, Bybit, Deribit, MT5)
    └──required by──> Per-key USD equity (anchor)
                          ├──requires──> Daily FX store (EUR, EURR, other non-USD)
                          │                  └──requires──> Named incomplete-day reason (non-benign)
                          ├──requires──> BTC closes (exists; [270-BENCHMARK-REFRESH-HALF-FAILS] open)
                          └──required by──> AUM = curve last point (re-point the headline)
                                               ├──required by──> Per-key AUM breakdown that sums to AUM
                                               │                    ├──requires──> Deribit anchor row (no holdings path)
                                               │                    └──requires──> "Not in AUM" list (excluded and departed)
                                               ├──required by──> Exposure denominators (combined: AUM; per key: key equity)
                                               │                    └──required by──> Per-key exposure breakdown
                                               └──required by──> Risk weights from book levels
                                                                    └──required by──> Risk contribution, correlation, diversification

Departed-key holdings excluded from current totals ──required by──> Per-key breakdown, combined exposure
Remove/reconnect RPCs enqueue a recompose ──required by──> AUM and performance follow a removal
Delete keeps history (soft-delete or detached history) ──conflicts──> today's cascade delete of csv_daily_returns
Glance on the book series ──requires──> Options cash-wallet withhold per leg (else the glance inherits the artefact)
Per-key contribution to return ──enhances──> Per-key AUM breakdown (same weights, one table)
Net exposure per underlying ──requires──> coin-margined conversion + options delta (defer)
```

### Dependency Notes

- **The venue equity check comes before everything that shows a dollar.** Ruling 6 makes the anchor the AUM, so a wrong field (Bybit `totalWalletBalance` without uPnL, or Deribit `margin_balance` without option value) is wrong on every surface downstream.
- **FX is on the AUM critical path only for books holding non-USD capital.** It can run in parallel with the AUM re-point if the re-point treats a native non-USD key as a named incomplete key until FX lands. It must not treat it as a benign omission.
- **Exposure denominators depend on the AUM re-point.** Per ruling 6 the combined card's denominator is book AUM, and per-key % uses that key's equity.
- **Netting between keys.** Combined net exposure nets offsetting positions on two keys; combined gross does not (|long| + |short| over all positions). So the per-key gross values sum to the combined gross, and the per-key nets sum to the combined net. That holds only if every position is valued in USD on the same rule. Say this on the card.
- **Risk weights depend on the same per-key levels as AUM.** Holdings weights are wrong for any key with no holdings path (Deribit) and for departed keys.
- **The removal recompose is independent of the AUM work, and it is a migration.** It can run in parallel, but its review (migration-reviewer, rls-policy-auditor) must finish before the merge, because PROD auto-applies after TEST.
- **Delete-keeps-history conflicts with the current FK cascade.** The design must keep `csv_daily_returns` and the `key_inputs` history while dropping the credentials. Read the delete RPC and every FK on `api_keys` before planning (Rule 8).
- **The options withhold must precede the glance convergence.** Otherwise moving the glance onto the book series publishes the cash-wallet artefact on the most-read surface.

---

## MVP Definition

### Launch With (this milestone)

- [ ] Venue equity field verified per venue, with a leveraged-perp oracle test per venue. Every AUM number rests on it.
- [ ] AUM headline = the composed book's last point, with as-of from `computed_at`. This is ruling 1, and it removes the large disagreement measured in §1.2.
- [ ] Per-key AUM breakdown that sums to AUM: a Deribit row from its anchor, and a separate "Not in AUM" list with reasons. This is the reconciliation the founder will check by hand.
- [ ] Departed keys' holdings out of current totals and exposure. It is the main cause of an inflated headline today.
- [ ] Daily FX conversion for non-USD MT5 and non-USD exchange cash, EURR included, with a named incomplete day (ruling 7).
- [ ] One performance series on the glance and the factsheet, with the options leg withheld per leg and annualisation from the legs.
- [ ] Per-key exposure under the combined card, both on AUM and key-equity denominators (ruling 3).
- [ ] Risk contribution and correlation weighted by book levels.
- [ ] Remove and reconnect recompose the book (or state the delay), and delete keeps history with honest dialog copy (ruling 4).
- [ ] A job-level composition test on real venue shapes: OKX (BTC unit) + Binance (USDT) + MT5 (USD, BTC, EUR) + Deribit options + Bybit. None exists (§3, §5).

### Add After Validation

- [ ] Per-key contribution to return. Add it when the founder asks "which key did it", or at once if it is cheap in the payload.
- [ ] Venue concentration. It is cheap once the breakdown exists; add it in the same phase if there is time.
- [ ] Reconciliation residual per key. Add it if the BOOKBASELINE table shows holdings-vs-anchor gaps that the founder wants watched.
- [ ] Book membership timeline. Add it if the curve's steps confuse the founder in UAT.

### Future Consideration

- [ ] Net exposure per underlying across venues. HIGH cost (coin-margined conversion, options delta, symbol map).
- [ ] Money-weighted return for the book, after the ledger is proven.
- [ ] Cash-in-transit naming for transfers between keys.
- [ ] Reporting in a base currency other than USD.

---

## Feature Prioritization Matrix

| Feature | User Value | Implementation Cost | Priority |
|---|---|---|---|
| Venue equity field verified + oracle test | HIGH | MEDIUM | P1 |
| AUM = curve last point, with as-of | HIGH | MEDIUM | P1 |
| Per-key AUM breakdown summing to AUM + "Not in AUM" list | HIGH | MEDIUM | P1 |
| Departed holdings out of current totals | HIGH | LOW | P1 |
| Daily FX conversion + named incomplete day | HIGH | HIGH | P1 |
| One performance series + options withhold + leg annualisation | HIGH | MEDIUM | P1 |
| Per-key exposure | HIGH | MEDIUM | P1 |
| Risk weights from book levels | MEDIUM | MEDIUM | P1 |
| Removal recompose + delete keeps history | HIGH | MEDIUM | P1 |
| Mixed-venue composition test | HIGH | MEDIUM | P1 |
| NULL-identity account double count | MEDIUM | MEDIUM | P1 (data integrity) |
| Per-key contribution to return | MEDIUM | MEDIUM | P2 |
| Venue concentration | MEDIUM | LOW | P2 |
| Reconciliation residual per key | MEDIUM | MEDIUM | P2 |
| Book membership timeline | LOW | MEDIUM | P3 |
| Net exposure per underlying | MEDIUM | HIGH | P3 |
| Book MWR | LOW | MEDIUM | P3 |

---

## Competitor Feature Analysis

| Feature | Fund administrators / GIPS | Institutional crypto PMS (Talos, LOW) | Wealth platforms (Tamarac, Orion, Empower, LOW) | Our approach |
|---|---|---|---|---|
| AUM / NAV | Assets − liabilities at one valuation time; derivatives at MTM | Real-time P&L and balances per sub-account | Market value per account | Sum of per-key venue equity in USD; one daily strike; as-of shown |
| Per-account breakdown | Per-fund or sleeve NAV | Sub-account rollups per fund or strategy, reconciled to venue balances | Per account; closed accounts still in totals, so columns do not sum | Live breakdown sums to AUM; departed and excluded listed apart |
| Performance | TWR for composites; MWR or IRR for investor experience | Real-time P&L | TWR and MWR both offered | Book TWR (prior-day level weights); MWR deferred |
| Exposure | Gross and net over NAV | Exposures across spot, perps, futures, options | Asset-class allocation | Combined plus per key, over AUM and key equity |
| Risk | Book-level VaR and stress | Stress tests from the same records | Limited | Book-series risk; Euler contribution per key by level weights |
| Account removal | Terminated history kept, removed forward (GIPS) | n/a | Orion "cancel" removes from performance; Tamarac reopen resets inception | History kept through the end day, exit as a flow; delete keeps history; reconnect is a new join |
| Currency | Base-currency NAV at a daily fixing | Multi-asset in USD | Reporting currency | USD at a daily FX rate; missing rate is a named incomplete day |

---

## Open Questions (blocking for requirements, not for this file)

1. **Weekend and holiday FX (needs a founder ruling).** The ECB publishes no rate on weekends or TARGET closing days, but the book runs 365 days. Read literally, ruling 7 makes every weekend an incomplete day for any EUR key: about 110 days a year.
   - **Recommendation:** for a non-publication day, use the latest published fixing at or before that day, stamped with its own date.
   - Reserve "missing" for a failed fetch, or a fixing older than a bounded window (for example 4 calendar days, which covers a long weekend plus a TARGET holiday).
   - This matches how ECB-based APIs behave and how fiat valuations work. It is a deviation from the literal ruling, so the founder decides.
2. **EURR's rate (needs a founder ruling).** EURR trades 24/7 against USDT, so there are two candidate rates:
   - its own market price (it captures a depeg, and there is a price every day);
   - the EUR/USD fiat fixing (the peg value, weekday-only).
   - Ruling 7 says "daily FX rate", which reads as the fixing, but the choice changes weekend behaviour and depeg exposure. Raise it; do not pick.
3. **Binance equity composition (verify at plan time, LOW).** The doc does not confirm `totalMarginBalance = totalWalletBalance + totalUnrealizedProfit`. The fields are USDT-only in single-asset mode and cover USDⓈ-M futures only. Spot balances, COIN-M, Simple Earn and funding-wallet balances need their own read, priced in USD. CCXT warns that margin, staking and open-order balances are reported differently per venue.
4. **Bybit field choice.** Use `totalEquity` (includes options, consistent with ruling 5) rather than `totalMarginBalance`, and confirm it for the UTA mode the founder's key runs in. `totalWalletBalance` is empty for non-unified accounts. The `uta_wallet_mismatch` refusal already seen (§1.1) sits on this seam.
5. **Options exposure basis.** Raw notional or delta-adjusted for the Deribit leg on the per-key and combined exposure cards. Delta-adjusted is the convention; raw notional overstates. Decide at plan time for the holdings and risk phase.
6. **Reconnect after a gap.** The equity at reconnect differs from the equity at disconnect. Treat the reconnect as a new join, with the gap out of the book and no return across it. Confirm this matches `reconnect_allocator_api_key` plus `departed_history_inclusion` today (§7).

---

## Sources

- GIPS composite inclusion and removal; survivorship: [analystprep — Composites: inclusion and exclusion](https://analystprep.com/study-notes/cfa-level-iii/composites-inclusion-and-exclusion-of-portfolios/), [GIPS Q&A](https://www.gipsstandards.org/?p=4968), [GIPS Q&A on terminated composites](https://www.gipsstandards.org/?p=4880), [ACA — record portability](https://acaglobal.com/insights/gips-standards-performance-record-portability). MEDIUM.
- TWR vs MWR: [CFI](https://corporatefinanceinstitute.com/resources/data-science/money-vs-time-weighted-return/), [Universal Asset Owners](https://www.universalassetowners.com/time-weighted-vs-money-weighted-return/), [Asset Vantage](https://www.assetvantage.com/irr-vs-twr-investment-performance/). MEDIUM.
- Contribution to return: [IBKR performance attribution white paper](https://dr.interactivebrokers.com/images/common/Statements/performance_attribution_white_paper.pdf), [Wikipedia — Performance attribution](https://en.wikipedia.org/wiki/Performance_attribution). MEDIUM.
- Exposure and leverage: [AIMA](https://www.aima.org/asset/7DA0AC0B-5666-42AD-8B56B45D4F3E3BCD), [OFR Hedge Fund Monitor](https://www.financialresearch.gov/hedge-fund-monitor/categories/leverage/chart-28/), [Columbia — Hedge Fund Leverage](https://business.columbia.edu/sites/default/files-efs/pubfiles/4820/Hedge%20Fund%20Leverage.pdf), [CFI — net exposure](https://corporatefinanceinstitute.com/resources/wealth-management/net-exposure). MEDIUM.
- Risk contribution: [MathWorks portfolioRiskContribution](https://www.mathworks.com/help/finance/portfolioriskcontribution.html), [Risk budgeting (bookdown)](https://bookdown.org/compfinezbook/introFinRbook/Risk-Budgeting.html), [Introduction to Risk Parity and Budgeting](https://arxiv.org/pdf/1403.1889). MEDIUM.
- FX publication: [ECB euro reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) (fetched; MEDIUM), [Frankfurter docs](https://www.frankfurter.dev/docs/) and third-party write-ups (LOW, conflicting on the time-series endpoint).
- Crypto NAV practice: [TokenInsight — accounting and reconciliation for crypto funds](https://tokeninsight.com/en/research/miscellaneous/crypto-funds-101-accounting-and-reconciliation-for-crypto-funds), [Elliptic — NAV valuation](https://www.elliptic.co/corpus/gen-2704/alternative-investment/crypto-fund-nav-valuation-and-fair-value-pricing-with-on-chain-intelligence.html), [CF Benchmarks — London close](https://www.cfbenchmarks.com/blog/why-london-market-close-is-the-best-time-to-strike-nav-for-new-aussie-etfs). LOW.
- Venue fields: [Deribit get_account_summary](https://docs.deribit.com/api-reference/account-management/private-get_account_summary) (MEDIUM), [Bybit v5 wallet balance](https://bybit-exchange.github.io/docs/v5/account/wallet-balance) (MEDIUM), [Binance USDⓈ-M Account Information V3](https://developers.binance.com/docs/derivatives/usds-margined-futures/account/rest-api/Account-Information-V3) (LOW on the formula). OKX and MT5 per the codebase research §4.
- Product patterns: [Talos Portfolio & Risk Management](https://www.talos.com/our-solutions/portfolio-and-risk-management), [Talos Treasury & Settlement](https://www.talos.com/our-solutions/treasury-and-settlement), [Tamarac — show returns for closed accounts](https://help.tamaracinc.com/help/content/tamarac_reporting/data_setup___calculations/calculations/show_returns_for_closed_accounts.htm), [Tamarac — re-open a closed account](https://support.tamaracinc.com/help/content/advisor_view/accounts-groups-households/accounts/re-open_a_closed_account.htm), [Orion — canceling accounts](https://tour.orion.com/answers/best-practices-for-canceling-accounts-in-orion-connect-orion), [Empower](https://support-personalwealth.empower.com/hc/en-us/articles/360050987994), [CCXT — multi-exchange tracker](https://docs.ccxt.com/blog/multi-exchange-portfolio-tracker), [CoinTracking](https://cointracking.info/portfolio/), [Kryptos](https://kryptos.io/portfolio-tracker). LOW.
- Current state and founder rulings: `.planning/research/v1.25-CODEBASE-RESEARCH.md` (§0–§9 and the rulings sections). Authoritative.

---
*Feature research for: multi-account allocator book (v1.25 PORTFOLIO)*
*Researched: 2026-12-19*
