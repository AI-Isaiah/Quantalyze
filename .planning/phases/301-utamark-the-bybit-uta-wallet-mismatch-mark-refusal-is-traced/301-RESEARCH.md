# Phase 301: UTAMARK - Research (plan 01 only: the read-only venue probe)

**Researched:** 2026-12-20
**Domain:** a read-only, redacted Bybit v5 UNIFIED-wallet probe, run once on the Railway backfill worker, that decides why `totalWalletBalance` and our priced wallet disagree
**Confidence:** HIGH on the reusable code, the ccxt surface and the run procedure; MEDIUM on the Bybit valuation rule (the docs are in tension, which is exactly what the probe settles); LOW on two ops literals flagged `[ASSUMED]` below

**Scope of this research:** plan 01 only (the probe, its tests and its ship PR). The fix is planned after the probe output is back (CONTEXT "Plan order"). The last section, "Notes for the later fix plans", is a pointer list, not a design.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

Copied verbatim from `301-CONTEXT.md` `<decisions>`:

### Founder rulings, 2026-12-20 (AskUserQuestion, relayed by the coordinator; recorded verbatim)
- Q1, how SC-1 is measured on PROD: "Yes, probe first (Recommended)". Plan 01 is a read-only probe. It prints ratios and booleans only: `totalWalletBalance` vs our priced wallet (all coins, and collateral-enabled coins only), per-coin `usdValue`/`equity` vs ticker last, `collateralSwitch` and `marginCollateral` per coin, and Σ `usdValue` vs `totalEquity`. It ships as its own PR. The phase agent reports it green and the main session merges it. The main session then runs it once on the Railway worker, with the exact command the plan gives, and passes the output back. The fix is planned only after that. — **Reversibility:** costly — a probe run touches a production worker's start command and is a founder-approved step; a second run costs another approval.
- Q2, whether the key's BTC counts: "Yes, count BTC (Recommended)". Phase 301 is widened. BTC (non-stable collateral) on Bybit counts in the key's anchor at the stored daily BTC close, from the change day, with a P-7 / FX-07 dated basis-change marker and no rewrite of past marks. This revisits the Phase 231 scope note under P-3 and P-14. A real mismatch still refuses by name, with no widened tolerance. `wallet_basis_mismatch` stays for a basis that truly diverges. If the haircut hypothesis holds, the stored open profit is corrected too. — **Reversibility:** one-way — it moves the key's return-series basis from the change day, and stored write-once marks (P-7) cannot be taken back.

### Supersedes the Phase 231 scope note
- The Phase 231 BYBITREADS smart-discuss note `[Anchor] Q: "Non-stable collateral coins in the derive anchor?" → Selected: "Out of the anchor, as the requirement scopes it to stable coins; … revisitable by a later phase"` (`231-CONTEXT.md`) is SUPERSEDED for Bybit by the founder's Q2 ruling above, from the change day on. The pins that encode the old note (`test_non_stable_collateral_stays_out_of_the_bybit_anchor` in `tests/test_upnl_venues.py`, and the Bybit half of the mixed-basis case in `tests/test_nav_marks_l4_read.py`) change in the fix plan, not in plan 01. The ROADMAP records this through the phase's records PR.

### Why fixing uta_wallet_mismatch alone is not enough
- After `uta_wallet_mismatch`, `nav_marks.build_mark_read` judges D-04 `wallet_basis_mismatch`. That check compares the mark's all-asset wallet with the derive's own stable-coin wallet (about [withheld] against about [withheld] for this key), so it would refuse the same key. Criterion 2 therefore needs the Q2 anchor change as well as the cause fix.

### Plan order
- Plan 01: the probe, tests and its ship PR. No fix code lands in plan 01.
- The fix plans (the cause fix, the BTC-in-anchor change with its basis-change marker, the open-profit correction if the haircut holds, and SC-3's re-read) are planned only after the probe output is back, by re-running plan-phase for 301.
- Plans run one after another, because disk is tight.

### Decided autonomously
- [Probe] Q: "Which file and pattern does the probe follow?" → Selected: "A new `analytics-service/scripts/utamark_probe.py`, modelled on `scripts/bybitreads_probe.py` and `scripts/bybit_upnl_probe.py`: `emit_record` over a closed key set and vocabulary, `assert_sanitized`, a read-only recording exchange view with a call ceiling, logging off for the run, failures by exception class only, and a one-line `deploy_fingerprint()`" — a new script file that no runtime path imports, deleted or rewritten at no cost.
- [Probe] Q: "How are the comparisons printed?" → Selected: "As signed relative differences and ratios rounded to 3 significant figures, e.g. (totalWalletBalance - ours) / ours, per-coin usdValue / (equity × ticker last), the implied BTC valuation ratio (Bybit's USD for the coin ÷ our USD for it), plus booleans and closed-vocabulary tokens; never an amount, id, symbol other than a closed coin class, or a timestamp finer than the run date" — output format of a one-shot script, no stored contract.
- [Probe] Q: "Which venue reads does it make?" → Selected: "Per active Bybit key: one `fetch_balance()` (UNIFIED), one `privateGetV5AccountInfo`, one `/v5/account/collateral-info`, the public `/v5/spot-margin-trade/collateral` tier list, and one `fetch_ticker` per held non-stable coin; GET only, each at most once" — read set of a script, changeable in review.
- [Probe] Q: "How does it run?" → Selected: "Once on the Railway backfill worker through a temporary start-command wrapper with the fingerprint check and an immediate restore, as Phase 231 plan 02 did (never `railway ssh`); the plan gives the main session the exact steps" — the established procedure, reversible by restoring the recorded start command.
- [Probe] Q: "Which gates need PROOF-01?" → Selected: "The redaction gate (a planted amount must be refused), the read-only gate (a write method must be unreachable) and the verdict logic (a haircut-shaped response, a collateral-off response, an index-shaped response and a matching response each give their own token)" — test design inside one PR.

### Claude's Discretion
- The probe's verdict vocabulary names, the exact record keys and the test layout.

### Deferred Ideas (OUT OF SCOPE)
- The fix plans, until the probe output is back (see Plan order).
</user_constraints>

<phase_requirements>
## Phase Requirements

No requirement ids are booked yet (ROADMAP Phase 301: "Requirements: none yet; booked from 287 FINDINGS (founder ruling 2026-12-20), and PROOF-01 applies"). `[VERIFIED: .planning/ROADMAP.md:577]`

| ID | Description | Research Support |
|----|-------------|------------------|
| PROOF-01 | Every gate a phase relies on is proven able to fail: RED on pre-fix code or a neutered copy with the named arm first, restored from a byte backup (`cp` back, `cmp`), GREEN, recorded verbatim in the plan SUMMARY (`REQUIREMENTS.md` PROOF-01; Phase 301 SC-4) | "Validation Architecture" lists the six gates this probe relies on and one neuter per gate |
| SC-1 (ROADMAP) | The two readings `uta_wallet_mismatch` compares are named by field with the doc quote, and the disagreement is measured on PROD for the live key | "Bybit documentation, quoted" and "Probe design" |
</phase_requirements>

## Summary

Plan 01 is one new script, `analytics-service/scripts/utamark_probe.py`, and one new test file, `analytics-service/tests/test_utamark_probe.py`. It copies the Phase 231 / 186 / 272 pattern that has run three times on PROD without incident: a closed record vocabulary behind one emitter, a GET-only counted exchange view, logging off, failures by exception class only, a deploy fingerprint, a temporary start-command wrapper on the backfill worker, an immediate restore. Nothing is installed (ccxt 4.5.89 is already pinned). No runtime module imports the script.

Three findings change the plan from "copy 231":

1. **The stock view cannot price a coin.** `ReadOnlyRecordingExchange` does not resolve `fetch_ticker`, and `_price_wallet_totals` swallows the resulting `AttributeError` in its broad `except` and marks the coin unpriced. Measured here: `_price_wallet_totals(view, {'USDT':100.0,'BTC':2.0})` returned `(100.0, _AnchorPartialSet({'BTC'}))`. So a probe that reused the stock view would silently compare Bybit's total with a stable-only wallet and "confirm" any hypothesis. The probe needs its own view subclass with a counted, memoised `fetch_ticker`, an explicit `our_wallet_unpriced` reading, and a PROOF-01 gate for it.
2. **Haircut and index basis are not exclusive.** Bybit's own help centre (page last updated 2026-03-30) defines the account wallet as `Sum(Asset x USD Index Price x Collateral Value Ratio)`, with a tiered ratio per quantity band, while the API doc (retrieved today) says `totalWalletBalance` is "∑Asset Wallet Balance By USD value of each asset". Both a haircut and a USD-index-vs-ticker basis difference can be present at once. The probe therefore prints every component (basis, haircut, tier, exclusion, equity gap) and derives the verdict token from them, with explicit mixed, unpriced, tier-unread and no-non-stable tokens.
3. **The existing redaction validators do not bound magnitude.** `_is_sig3_float(98800.0)` and `_is_count(98765)` are both `True` in `bybitreads_probe`. An amount that happens to be 3-significant-figure shaped passes. The new probe must bound ratios (`|x| <= 10`) and counts (`<= 99`), and its planted-amount test must plant a rounded amount and an integer amount, not only `98765.4321`.

**Primary recommendation:** build `utamark_probe.py` on the `bybitreads_probe.py` skeleton (ReadOnlySupabase + `eligible_key_predicate`, flat records, `ReadOnlyRecordingExchange` subclass with a memoising `fetch_ticker`), replay the gate's own function `_read_bybit_uta_mark` once on that memoised snapshot so the probe measures what the gate compares, print only deviations, bounded ratios, booleans, counts and closed tokens, and hand the main session the copyable run procedure in "Run procedure" below.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Decrypting the Bybit key and signing GETs | Railway backfill worker (API/Backend) | — | Keys decrypt only inside the worker (Phase 186 D-01); the key is bound to the worker's static egress IP (231 PROBE-RESULT `vread05-founder`) |
| Reading wallet, account info, collateral, tiers, tickers | Railway backfill worker | Bybit public endpoints (tiers, tickers) | Same process and egress as the nightly mark |
| Reproducing the gate | Worker process, calling `_read_bybit_uta_mark` | — | The probe must measure what the gate compares, so it calls the gate's own function and pricing rule |
| Redaction | The probe's emitter (one stdout path) | The main session's paste check | The output is pasted into a tracked file in a public repo |
| Running the probe | Main session (orchestrator) | Founder approval | The founder ruled the main session runs it once (Q1); the phase agent never runs it |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| ccxt | 4.5.89 | Bybit client; `fetch_balance`, `fetch_ticker`, implicit GET methods | Already pinned: `requirements.txt:33` reads `ccxt==4.5.89` `[VERIFIED: analytics-service/requirements.txt:33]` |
| pytest + pytest-asyncio | repo pins | tests (`asyncio_mode = auto`) | `analytics-service/pytest.ini` `[VERIFIED: pytest.ini]` |
| mypy | 2.4.0 locally in the main venv | strict typing of the new script | Local reading `mypy 2.4.0` `[VERIFIED: run]`; CI gate does not cover `scripts/` (see Validation) |

### Supporting (in-repo symbols to import, never copy)
| Symbol | Where | Use |
|--------|-------|-----|
| `ReadOnlyRecordingExchange` | `scripts/derivegaps_probe.py:204-250` | GET-only counted view; subclass it |
| `failure_token` | `scripts/derivegaps_probe.py:1406-1415` | exception to `(unmeasurable_reason, failure_class)`, never reads the message |
| `UNMEASURABLE_REASONS` | `scripts/derivegaps_probe.py:147-153` | closed reason vocabulary |
| `FIELD_ABSENT`, `sig3`, `FAILURE_CLASSES`, `classify_failure` | `scripts/bybit_upnl_probe.py:90`, `:166-170`, `:100-111`, `:487-510` | "not measured" word, 3-sf rounding, failure classes |
| `assert_sanitized` | `scripts/deribit_ground_truth.py:390-411` | last-line check: deny-keys, emails, 40+ char tokens (it does NOT look at numbers) |
| `ReadOnlySupabase`, `ratio_or_absent` | `scripts/walletoffset_probe.py:148-163`, `:169-179` | select-only database handle; quotient to 3 sf or `field-absent`, never `-0.0` |
| `eligible_key_predicate` | `services/allocator_equity_derive.py:404-420` | the backfill's own key filter (revoked keys keep `is_active = true`) |
| `_read_bybit_uta_mark`, `_price_wallet_totals`, `_BYBIT_UPNL_TOLERANCE_USD/_REL` | `services/equity_reconstruction.py:831-961`, `:441-518`, `:437-438` | the gate, our wallet rule, the gate tolerance |
| `is_stable_value`, `usable_price` | `services/price_rule.py:76-78`, `:62-73` | stable-coin rule (no coin list in the probe) |
| `MARK_REFUSAL_TOKENS` | `services/nav_marks.py:102-` | the closed vocabulary of the gate outcome |
| `decrypt_credentials`, `get_kek`, `_make_exchange_client`, `aclose_exchange` | imported lazily as in `bybitreads_probe._read_one_key` (`:1077-1091`) | worker-side key path |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Subclass the view in the new probe | Add `fetch_ticker` to `derivegaps_probe._READ_METHODS` | One-word edit, but it changes the shared view that three other probes rely on; rejected (advisor, and Rule 3 surgical changes) |
| `bybit_upnl_probe.run()` key path (`select("*").eq("exchange","bybit").eq("is_active",True)`, refuses on any inactive row) | `bybitreads_probe.run()` path (`ReadOnlySupabase`, `eligible_key_predicate`, labels over every Bybit row) | Use the second: revoked keys keep `is_active = true`, and k-labels then match the Phase 231 record (k6 was the measured key) |

**Installation:** none. No package is added.

**Version verification:**
```bash
grep -n "^ccxt==" analytics-service/requirements.txt          # ccxt==4.5.89 (line 33)
python -m pip download ccxt==4.5.89 --no-deps -d <scratch>    # used here to diff the source; scratch deleted afterwards
```

## Package Legitimacy Audit

No external package is installed by this phase. ccxt 4.5.89 is already in `requirements.txt` and in the deployed image. Packages removed (SLOP): none. Packages flagged (SUS): none. The `package-legitimacy` seam was not run because nothing is installed. A throwaway `pip download ccxt==4.5.89 --no-deps` into a scratch directory was used only to diff source against the local venv; it was deleted afterwards and nothing was installed into the shared venv.

## ccxt 4.5.89 reach map (item 3)

Source read: the installed 4.5.85 venv, and the 4.5.89 wheel unpacked in a scratch directory (deleted afterwards).

| Bybit v5 GET | ccxt name (snake / camel) | Called how | Evidence |
|---|---|---|---|
| `/v5/account/wallet-balance` | `private_get_v5_account_wallet_balance` / `privateGetV5AccountWalletBalance` | `fetch_balance()` (UNIFIED when `is_unified_enabled`), raw reply at `balance["info"]` | 4.5.89 abstract line 149: `private_get_v5_account_wallet_balance = privateGetV5AccountWalletBalance = Entry[_Dict]('v5/account/wallet-balance', ['private'], 'GET', {'cost': 1})` `[VERIFIED: ccxt 4.5.89 wheel, ccxt/abstract/bybit.py:149]` |
| `/v5/account/info` | `private_get_v5_account_info` / `privateGetV5AccountInfo` | direct, no arguments (as `_read_bybit_uta_mark` does) | `...Entry[_Dict]('v5/account/info', ['private'], 'GET', {'cost': 5})` `[VERIFIED: 4.5.89 abstract:156]` |
| `/v5/account/collateral-info` | `private_get_v5_account_collateral_info` / `privateGetV5AccountCollateralInfo` | direct | `...Entry[_Dict]('v5/account/collateral-info', ['private'], 'GET', {'cost': 1})` `[VERIFIED: 4.5.89 abstract:152]` |
| `/v5/spot-margin-trade/collateral` (tiered ratio, no auth) | `public_get_v5_spot_margin_trade_collateral` / `publicGetV5SpotMarginTradeCollateral` | direct | `...Entry[_Dict]('v5/spot-margin-trade/collateral', ['public'], 'GET', {'cost': 5})` `[VERIFIED: 4.5.89 abstract:60]` |
| ticker (our price) | unified `fetch_ticker("<COIN>/USDT")` -> `/v5/market/tickers` | what `_price_wallet_totals` calls | `public_get_v5_market_tickers ... ('v5/market/tickers', ['public'], 'GET', {'cost': 5})` `[VERIFIED: 4.5.89 abstract:43]` |

**Does 4.5.85 differ from 4.5.89 for `bybit.parse_balance`?** No. Exact-text comparison of the function bodies (sync `ccxt/bybit.py` and `ccxt/async_support/bybit.py`) for `parse_balance`, `fetch_balance`, `fetch_ticker` and `is_unified_enabled` printed `True` for all four in both files `[VERIFIED: run, 4.5.85 venv vs 4.5.89 wheel]`. The only 4.5.85 to 4.5.89 differences found in `bybit.py` are in network-code maps, `withdraw`, and position-margin parsing; the abstract file differs only in the endpoint-entry shape (`'public'` became `['public']`), with the same method names. `parse_balance` sets a coin's `total` from `walletBalance`: `account['total'] = self.safe_string(coinEntry, 'walletBalance')` `[VERIFIED: venv ccxt/bybit.py, parse_balance, UNIFIED branch]`, and returns `'info': response` so `balance["info"]` is the raw reply `[VERIFIED: same function]`.

**Things that matter for the probe**
- `fetch_balance` itself issues `privateGetV5UserQueryApi` and `privateGetV5AccountInfo` the first time (`is_unified_enabled`), plus `load_markets` pages. These are GETs made inside the client, not through the view, so the view's ceiling counts only the outer calls. Same as Phase 231.
- `create_exchange` sets `exchange.has["fetchCurrencies"] = False` for Bybit, because `/v5/asset/coin/query-info` needs a transfer scope and "a pure read-only key gets 403, which ccxt re-raises as `RateLimitExceeded`" `[VERIFIED: analytics-service/services/exchange.py:1403-1412]`. `_make_exchange_client("bybit", ...)` returns `create_exchange(exchange_name, api_key, api_secret, passphrase)` `[VERIFIED: services/job_worker.py:1992]`. The probe uses the same constructor, so it reads with the same client the gate uses.
- A read-only key may be refused on `/v5/account/collateral-info`. Treat that read as optional (`ok`/`refused`/`failed`), and a `PermissionDenied` is a finding, not a probe failure `[ASSUMED: permission needs of collateral-info are not documented in the page text read]`.

## Bybit documentation, quoted (item 4)

Retrieved 2026-12-20 with `curl` from Bybit's official docs repository (`raw.githubusercontent.com/bybit-exchange/docs`, the source of https://bybit-exchange.github.io/docs/v5/) and from the bybit.com help centre. Note on tooling: the GSD `classify-confidence` seam rates the `webfetch` provider LOW; these are the vendor's own pages, so claims are tagged `[CITED]`, and the probe, not the docs, is what settles the question.

**Wallet balance** `[CITED: https://bybit-exchange.github.io/docs/v5/account/wallet-balance]`:
- `|> totalEquity |string |Account total equity (USD): ∑Asset Equity By USD value of each asset|`
- `|> totalWalletBalance |string |Account wallet balance (USD): ∑Asset Wallet Balance By USD value of each asset|`
- `|> totalMarginBalance |string |Account margin balance (USD): totalWalletBalance + totalPerpUPL|`
- `|> totalAvailableBalance |string |Account available balance (USD), <ul><li>Cross Margin: totalMarginBalance - Haircut - totalInitialMargin.</li><li> Porfolio Margin: total Equity - Haircut - totalInitialMargin. </li></ul>|`
- `|> totalPerpUPL |string |Account Perps and Futures unrealised p&l (USD): ∑Each Perp and USDC Futures upl by base coin|`
- `|>> equity |string |Equity of coin.  Asset Equity = Asset Wallet Balance + Asset Perp UPL + Asset Future UPL + Asset Option Value = `walletBalance` - `spotBorrow` + `unrealisedPnl` + Asset Option Value|`
- `|>> usdValue |string |USD value of coin|`
- `|>> walletBalance |string |Wallet balance of coin |`
- `|>> spotHedgingQty |string |The spot asset qty that is used to hedge in the portfolio margin, truncate to 8 decimals and "0" by default|`
- `|>> borrowAmount |string |Borrow amount of current coin = spot liabilities + derivatives liabilities |`
- `|>> marginCollateral |boolean |Whether it can be used as a margin collateral currency (platform), `true`: YES, `false`: NO <ul><li>When marginCollateral=false, then collateralSwitch is meaningless</li></ul> |`
- `|>> collateralSwitch |boolean |Whether the collateral is turned on by user (user), `true`: ON, `false`: OFF <ul><li>When marginCollateral=true, then collateralSwitch is meaningful</li></ul>|`
- Info box: "Old `walletBalance` = New `walletBalance` - `spotBorrow`". (So with a manual borrow `walletBalance` is gross of the borrow; the gate already refuses any non-zero `borrowAmount`: `borrow_present`.)
- The page's example response lists `totalEquity` `3.31216591` against `totalWalletBalance` `3.00326056` with `totalPerpUPL` `0` and one BTC row carrying `usdValue` `0`, `collateralSwitch` `true`, `marginCollateral` `true`. The example is not internally reconcilable from the coin row shown, so it settles nothing.

**Account info** `[CITED: https://bybit-exchange.github.io/docs/v5/account/account-info]`: `|[unifiedMarginStatus](../enum#unifiedmarginstatus) |integer |Account status |`, `|marginMode |string |`ISOLATED_MARGIN`, `REGULAR_MARGIN`, `PORTFOLIO_MARGIN`|`. The enum `[CITED: .../v5/enum, unifiedMarginStatus]`: "`5` Unified trading account 2.0", "`6` Unified trading account 2.0 (pro version)".

**Collateral info** `[CITED: https://bybit-exchange.github.io/docs/v5/account/collateral-info]`: `|> collateralRatio |string |**Deprecated** field. Due to the new Tiered Collateral value logic, this field will no longer be accurate starting on February 19, 2025. Please refer to [Get Tiered Collateral Ratio](../spot-margin-uta/tier-collateral-ratio)|`; it also carries `marginCollateral` and `collateralSwitch` with the same wording as above. The v5 changelog (2025-02-13) says "the transition from a single conversion rate to a tiered collateral value ratio starting from 19 Feb, 2025" `[CITED: https://bybit-exchange.github.io/docs/changelog/v5]`.

**Tiered collateral ratio** `[CITED: https://bybit-exchange.github.io/docs/v5/spot-margin-uta/tier-collateral-ratio]`: "Does not need authentication." `GET /v5/spot-margin-trade/collateral`, optional `currency`; response rows `currency` and `collateralRatioList` of `minQty`, `maxQty` ("Upper limit(in coin) of the tiered range, `""` means positive infinity"), `collateralRatio`. The page's example (BTC, `minQty` 0, `maxQty` 1000000, `collateralRatio` 0.85) is documentation data, not today's ratio.

**Help centre, answered on the first try (item 4's timeout question):** both pages returned HTTP 200 today.
- Glossary, "Last updated on 2026-08-25 17:22:16" `[CITED: https://www.bybit.com/en/help-center/article/Glossary-Unified-Trading-Account]`: "Total Equity: Total equity of all assets under the account without considering the collateral value ratio (calculated in USD) ... Wallet Balance + Perp & Expiry Unrealized P&L + Option Value - Spot Borrow". "Margin Balance: The total amount that can be used as margin under the account after considering the collateral value ratio (calculated in USD)". Per asset: "Wallet Balance: The amount of assets you physically hold in your UTA wallet, calculated in USD." and "Equity: The equity of the asset without considering the collateral value ratio".
- Collateral Value Ratios page, "Last updated on 2026-03-30 03:21:39" `[CITED: https://www.bybit.com/en/help-center/article/Assets-Collateral-Value-Ratio-List-UTA]`: "If there are no positions or orders in your account, the margin balance is calculated as: Total Wallet Balance (in USD) = Sum (Asset 1 × USD Index Price × Collateral Value Ratio + Asset 2 × USD Index Price × Collateral Value Ratio + … + Asset N × USD Index Price × Collateral Value Ratio)". "USD Index Price = USDT Perpetual Index Price x USDT Conversion Rate", "USDT Conversion Rate = BTCUSD Index Price / BTCUSDT Index Price". "Traders can customize which assets to be served as collateral." The page's worked example tiers BTC by quantity (0-10 at 0.98, >10-20 at 0.95, ... >50 at 0) and applies each band's ratio to the quantity in that band.

**Reading (a hypothesis, not a finding).** The API page defines `totalWalletBalance` without a ratio. The help-centre page defines the account "Total Wallet Balance" with the tiered ratio and a USD index price, while the Glossary calls the per-asset "Wallet Balance" the physical holding without the ratio. The two sources point both ways. Only a measured response can say whether `totalWalletBalance` is (a) haircut, (b) switch-excluded, (c) index-priced, or a mix. That is the probe's one job.

## Architecture Patterns

### System Architecture Diagram

```
 main session ──(approval, PR merged, deployed commit proven)──► Railway: temporary start command on the backfill worker
                                                                      │  prints "IMPORT301 <fingerprint>"
                                                                      ▼
   worker process: python -m scripts.utamark_probe   (logging off, no arguments)
      │
      ├─ ReadOnlySupabase.select(api_keys) ──► every Bybit row, created_at order, labels k1..kN
      │        eligible_key_predicate? ── no ──► record{measured:false, key_not_eligible}
      │                                  yes
      │        decrypt_credentials ► _make_exchange_client("bybit") ► UtaReadView(client, ceiling)
      │
      │   ONE memoised snapshot per key (each venue GET served once; a failure replays):
      │     fetch_balance ─► raw info + parsed total      privateGetV5AccountInfo
      │     privateGetV5AccountCollateralInfo (optional)  publicGetV5SpotMarginTradeCollateral (tiers, optional)
      │     fetch_ticker("<COIN>/USDT") per held non-stable coin (inside _price_wallet_totals)
      │
      ├─ gate replay:  _read_bybit_uta_mark(view)  ──► gate_outcome (closed token)
      ├─ our wallet:   _price_wallet_totals(view, totals) ──► ours_all ; same rule on enabled coins ──► ours_collateral
      ├─ models:       flat, excl, tier_all, excl_tier  (all in Bybit's own usdValue prices)
      ├─ components:   basis deviations, implied vs tier haircut, equity gap
      └─ uta_verdict(...) ─► validate_record ─► assert_sanitized ─► ONE JSON line on stdout
                                   (refuses unknown keys, out-of-range numbers, un-rounded floats)
      summary line, then "probe-exit: <code>" printed by the wrapper
                                      │
 main session ◄── Railway log (records rebuilt from attributes) ── pastes 301-PROBE-RESULT.md, restores the worker
```

### Recommended Project Structure
```
analytics-service/
├── scripts/utamark_probe.py        # new: vocabulary, emitter, view, pure verdict layer, run layer, fingerprint, main
└── tests/test_utamark_probe.py     # new: fakes + the gates below
```
No other file changes in plan 01. (Planning artifacts and the ship PR rules are in "Run procedure".)

### Pattern 1: records are flat, vocabulary closed, one emitter
**What:** `KEY_RECORD_KEYS`, `SUMMARY_RECORD_KEYS`, one validator per key, an import-time assertion that validators and keys agree, `validate_record` whose messages name the PATH and never the value, and `emit_record` as the only path to stdout. Copy the shape of `bybitreads_probe.py:218-398`; do not copy the numeric validators (see Pitfall 1).
**When to use:** always; the output is pasted into a tracked file in a public repo.

### Pattern 2: one memoised snapshot, then replay the gate on it
**What:** `UtaReadView(ReadOnlyRecordingExchange)` resolves every read through a memo keyed by `(method, canonical args)`, caching the reply or the exception, and defines its own counted `fetch_ticker`. After the probe's own reads, call `_read_bybit_uta_mark(view)` once: it asks for `fetch_balance()`, `privateGetV5AccountInfo()` and (only if it gets that far) tickers, and all are served from the memo. The probe then computes everything else from the memoised replies, so the gate token and the printed ratios describe the same instant, each venue GET goes out once, and a non-priced coin is visible instead of silent.
**Early-refusal path:** `_read_bybit_uta_mark` returns before pricing when the account is not UTA 2.0, is isolated margin, or carries a borrow (`borrow_present`, `account_mode_unsupported`, ...). The probe must still price our wallet itself (it calls `_price_wallet_totals` directly), otherwise the ratios would depend on the gate's early exit.
**Example (shape only, not a final implementation):**
```python
# Source: derived from scripts/derivegaps_probe.py:204-250 (the parent) and
# services/equity_reconstruction.py:441-518 (what calls fetch_ticker)
class UtaReadView(ReadOnlyRecordingExchange):
    """Parent resolves GET names and fetch_balance only. This adds a counted fetch_ticker and a memo."""
    def __init__(self, inner: Any, ceiling: int) -> None:
        super().__init__(inner, ceiling)
        self._memo: dict[tuple[str, str], tuple[bool, Any]] = {}

    async def _once(self, name: str, args: tuple[Any, ...], call: Callable[[], Awaitable[Any]]) -> Any:
        key = (name, json.dumps(args, sort_keys=True, default=str))
        if key not in self._memo:
            try:
                self._memo[key] = (True, await call())      # counted by the parent's wrapper or here
            except Exception as exc:                         # a failure replays: no retry
                self._memo[key] = (False, exc)
        ok, value = self._memo[key]
        if ok:
            return value
        raise value

    async def fetch_ticker(self, symbol: str, params: Mapping[str, Any] | None = None) -> Any:
        async def _call() -> Any:
            if self.calls >= self.ceiling:
                self.ceiling_reached = True
                raise CallCeilingReached(self.ceiling)
            self.calls += 1
            return await self._inner.fetch_ticker(symbol)
        return await self._once("fetch_ticker", (symbol,), _call)
    # __getattr__: for every other resolved read, wrap super().__getattr__(name) in _once.
```

### Pattern 3: the verdict is a pure function over printed components
`uta_verdict(...)` takes only numbers already in memory and returns one closed token. Every input that decides it is also printed (rounded), so a human can overrule the token and a re-run is not needed (a re-run costs another founder approval).

### Anti-Patterns to Avoid
- **Reusing the stock view for `_price_wallet_totals`:** silently prices every non-stable coin as unpriced (measured above).
- **A hand-typed coin list:** `tests/test_bybitreads_probe.py::test_the_probe_carries_no_coin_list_of_its_own` pins `"STABLECOINS" not in _PROBE_SRC` and `"is_stable_value(" in _PROBE_SRC`; use `is_stable_value`. Only "BTC" is named, as the one class the Q2 fix prices.
- **Printing ratios near 1:** `sig3(1.0004)` is `1.0` `[VERIFIED: run]`. Print deviations (`ratio - 1`), whose 3 significant figures keep resolution.
- **A second identical read:** a retry hides a flaky or rate-limited answer behind a second answer (`bybit_upnl_probe.ReadOnlyBybitProxy` docstring). The memo replays the first outcome.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| GET-only, counted venue view | a new proxy | subclass `ReadOnlyRecordingExchange` | Resolves GET prefixes (`private_get_`, `public_get_`, `privateGet`, `publicGet`, ...) and refuses everything else; three probes depend on it |
| Failure classes | message parsing | `failure_token` / `classify_failure` | A ccxt message can carry a signed URL, an amount or an id |
| Key filter | a new SQL filter | `eligible_key_predicate` over `ReadOnlySupabase` | One definition of "the backfill derives this key" |
| Our wallet | a new pricing rule | `_price_wallet_totals` | The probe must measure what the gate compares |
| Gate outcome | a re-implementation of the ladder | `_read_bybit_uta_mark` | Same ladder, same tokens |
| Coin class | a coin list | `is_stable_value` | One rule for stable coins |
| ccxt parse | parsing wallet JSON by hand for `total` | ccxt's real `parse_balance` in tests (`ccxt_async.bybit({})`) | Pins the `total = walletBalance` reading on the installed parser |

**Key insight:** the value of this probe is that it measures the same thing the gate measures. Every re-implementation is a chance to measure something else.

## Probe design (items 1, 5, 6, 7)

### Reads, per eligible key, GET only, each at most once
1. `fetch_balance()` (UNIFIED): parsed `total` plus the raw reply at `["info"]`. No separate raw wallet-balance call is needed.
2. `privateGetV5AccountInfo()`.
3. `privateGetV5AccountCollateralInfo({})`: optional, cross-checks the per-coin flags.
4. `publicGetV5SpotMarginTradeCollateral({})`: the whole tier list in one call (no `currency` filter, so the number of held coins does not matter) `[ASSUMED: the unfiltered reply is small enough; if the call is refused or oversized the record says tier_read failed]`.
5. `fetch_ticker("<COIN>/USDT")` per held non-stable coin, made by `_price_wallet_totals` through the view.
View ceiling: 30 calls per key (a handful are expected; 231 used 40 for its exposure section). Per-key timeout: 120 s through `asyncio.wait_for`.

### Our two wallets (same rule as the gate)
- `ours_all = _price_wallet_totals(view, balance["total"])[0]` (all coins; the gate's number).
- `ours_collateral` = the same function on the subset of coins whose row has `marginCollateral` true AND `collateralSwitch` true (tickers come from the memo).
- `unpriced = _price_wallet_totals(...)[1]` non-empty means our wallet is a known undercount: `our_wallet_unpriced` true and the verdict is `our_wallet_unpriced`, never a comparison. (`_drop_bybit_dust_unpriced` is the gate's own dust rule; the probe does not apply it, the gate replay does.)

### Models, all in Bybit's own `usdValue` prices (so basis is separated from haircut)
Let, per held coin `c`: `w` = `walletBalance`, `e` = `equity`, `u` = `usdValue`, `on` = `marginCollateral` is true and `collateralSwitch` is true, `f_c(q)` = tier-weighted quantity (sum over tier bands of the quantity inside the band times that band's `collateralRatio`; `maxQty` `""` is infinity; the help-centre example applies bands marginally).
- `flat = Σ u` (no ratio, everything counts)
- `excl = Σ_{on} u`
- `tier_all = Σ f_c(w)·u/w`
- `excl_tier = Σ_{on} f_c(w)·u/w`
`near(a, b) = |a - b| <= max(1, 0.002·|b|)`, computed on unrounded values `[ASSUMED: 0.2 % component tolerance; the models are built from one response so they should match to a few basis points. It is a constant the reviewer may move; the printed components keep the information either way]`. The gate's own test is `|TWB - ours_all| > max(_BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL x |ours_all|)` with `1.0` and `0.005` `[VERIFIED: services/equity_reconstruction.py:437-438 and :957-959]`; import those constants.

### Record keys (flat, 3 sig. figs, `field-absent` for anything not measured, never 0)
Key record, in this order (about 40 keys; `K` = deviation, bounded `|x| <= 10`):

| Group | Key | Type | Meaning |
|---|---|---|---|
| id | `record`, `key`, `run_date` | token, `k1..k999`, `YYYY-MM-DD` | as 231 |
| state | `measured`, `unmeasurable_reason`, `failure_class` | bool, `UNMEASURABLE_REASONS`, `FAILURE_CLASSES` | key not eligible / ceiling / timeout / failure |
| reads | `tier_read`, `collateral_info_read` | `ok`/`refused`/`failed`/`field-absent` | optional reads |
| gate | `gate_outcome` | `sorted(MARK_REFUSAL_TOKENS) + marked + field-absent` | what the gate returns on this snapshot |
| gate | `gate_mismatch` | bool | the probe's own `|TWB - ours_all| > tol` |
| gate | `gate_replay_consistent` | bool | `gate_outcome == "uta_wallet_mismatch"` equals `gate_mismatch` whenever the gate reached the comparison; a tripwire against measuring something else |
| shape | `uta2`, `margin_mode`, `borrow_present` | bool, closed token, bool | account mode |
| shape | `coins_stable`, `coins_btc`, `coins_other_non_stable` | counts 0..99 | closed classes |
| shape | `our_wallet_unpriced` | bool | a ticker read failed or answered without a usable `last` |
| flags | `btc_collateral_switch`, `btc_margin_collateral` | bool/absent | per class `btc` |
| flags | `other_non_stable_all_collateral_on`, `stable_all_collateral_on` | bool/absent | per other class |
| flags | `non_stable_collateral_off` | count | held non-stable coins that are not `on` |
| flags | `collateral_flags_match_info` | bool/absent | wallet-balance flags equal collateral-info flags per coin |
| Q1 | `twb_vs_ours_all` | K | `(TWB - ours_all) / ours_all` |
| Q1 | `twb_vs_ours_collateral` | K | `(TWB - ours_collateral) / ours_collateral` |
| Q1 | `twb_vs_usd_sum` | K | `(TWB - Σu) / Σu` |
| Q1 | `usd_sum_vs_total_equity` | K | `(Σu - TE) / TE` |
| Q1 | `usd_sum_plus_perp_upl_vs_total_equity` | K | `(Σu + TPU - TE) / TE` |
| basis | `basis_dev_stable`, `basis_dev_btc`, `basis_dev_other_non_stable` | K | `Σu / Σ(e × ticker last) - 1` per class (stable ticker is 1.0) |
| haircut | `implied_haircut_non_stable` | K | `1 - (TWB - Σ_stable u) / Σ_non-stable u` |
| haircut | `tier_haircut_non_stable` | K | `1 - Σ f_c(w)·u/w / Σ u` over non-stable coins |
| haircut | `implied_minus_tier_haircut` | K | difference of the two |
| haircut | `usd_value_tracks_tier` | bool | the per-coin `usdValue` itself already carries the tier ratio (basis deviation matches the tier haircut) |
| gap | `tmb_minus_twb_equals_perp_upl` | bool | `totalMarginBalance - totalWalletBalance` equals `totalPerpUPL` |
| gap | `equity_gap_not_perp_upl` | K | `(TE - TWB - TPU) / TE`; sizes the open-profit correction |
| gap | `equity_gap_over_equity` | K | `(TE - TWB) / TE` |
| match | `agrees_ours_all`, `agrees_usd_sum`, `agrees_excluding_off`, `agrees_tiered_all`, `agrees_tiered_excluding_off` | bool | `near(TWB, model)` for the five models |
| verdict | `verdict` | token | see table |

Summary record: `record`, `run_date`, `keys`, `keys_measured`, `keys_unmeasurable`, `gate_refused_by_mismatch` (count), `gate_replay_inconsistent` (count), one `verdict_<token>` count per token, `ccxt_version` (regex `^4\.[0-9]+\.[0-9]+$`, so the run records the worker's real ccxt, not the local 4.5.85).

### Verdict table (one run tells the four causes apart)

Closed tokens: `agreement`, `collateral_ratio_haircut`, `collateral_switch_exclusion`, `index_basis`, `haircut_and_index_basis`, `exclusion_and_haircut`, `unexplained`, `our_wallet_unpriced`, `no_non_stable_coin`, `tier_unread`, `unmeasured`.

Evaluated in this order, first match wins (`off` = a held non-stable coin with a known boolean flag that is false; a coin whose flag is absent is `field-absent`, never False, and cannot produce an exclusion token):

1. `unmeasured`: no `totalWalletBalance`, no coin rows, or the snapshot read failed.
2. `no_non_stable_coin`: no held non-stable coin (the BTC hypothesis cannot apply; `gate_outcome` and `twb_vs_ours_all` still print).
3. `our_wallet_unpriced`: our wallet has an unpriced coin.
4. `agreement`: `|TWB - ours_all| <= max(1, 0.005 x ours_all)`.
5. `collateral_switch_exclusion`: `off` and `near(TWB, excl)` and (tiers unread or `near(excl, excl_tier)`).
6. `exclusion_and_haircut`: `off` and tiers read and `near(TWB, excl_tier)` and not `near(excl, excl_tier)`.
7. `haircut_and_index_basis`: no `off`, tiers read, `near(TWB, tier_all)`, not `near(tier_all, flat)`, and `|flat - ours_all| > max(1, 0.002 x ours_all)`.
8. `collateral_ratio_haircut`: no `off`, tiers read, `near(TWB, tier_all)`, not `near(tier_all, flat)`.
9. `index_basis`: `near(TWB, flat)` and not `near(flat, ours_all)`.
10. `tier_unread`: tiers unread and `TWB` is below `flat` by more than the gate tolerance and no other row matched (haircut-shaped but the tier list cannot confirm it).
11. `unexplained`.

### Worked synthetic examples (every figure is invented; arithmetic by script)
Base: USDT `w` 25,000 (`u` 24,990); BTC `w` 2.5, ticker 50,000. `ours_all` = 150,000; gate tolerance = max(1, 750) = 750.

| # | Scenario | TWB | BTC `u` | tier | Key printed values | Gate | Token |
|---|---|---|---|---|---|---|---|
| 1 | matches | 150,040 | 125,050 | 0.98 (not applied) | `twb_vs_ours_all` 0.000267, `implied_haircut_non_stable` 0.0, `tier_haircut_non_stable` 0.02 | passes (diff 40) | `agreement` |
| 2 | haircut | 147,539 (= 24,990 + 0.98 × 125,050) | 125,050 | 0.98 | `twb_vs_ours_all` -0.0164, `twb_vs_usd_sum` -0.0167, `basis_dev_btc` 0.0004, `implied_haircut_non_stable` 0.02, `implied_minus_tier_haircut` 0.0 | refuses (diff -2,461) | `collateral_ratio_haircut` |
| 3 | switch off | 24,990 | 125,050 | 0.98 | `twb_vs_ours_all` -0.833, `btc_collateral_switch` false, `agrees_excluding_off` true | refuses | `collateral_switch_exclusion` |
| 4 | index basis | 152,240 | 127,250 (index 50,900) | 1.0 | `twb_vs_ours_all` 0.0149, `twb_vs_usd_sum` 0.0, `basis_dev_btc` 0.0180 | refuses (diff 2,240) | `index_basis` |
| 5 | both | 145,285 (= 24,990 + 0.98 × 122,750) | 122,750 (index 49,100) | 0.98 | `twb_vs_ours_all` -0.0314, `twb_vs_usd_sum` -0.0166, `basis_dev_btc` -0.0180, `implied_haircut_non_stable` 0.02 | refuses (diff -4,715) | `haircut_and_index_basis` |
| 6 | BTC ticker failed | any | — | — | `our_wallet_unpriced` true | n/a | `our_wallet_unpriced` |

(Rows 1-5 values recomputed with a script today; rows 2 and 5 hold only if the response is as stated. Example 3 needs `collateralSwitch` false on the BTC row.)

### Redaction (item 6)
- Printed: the label `k<n>`, the run date, counts, booleans, closed tokens, bounded 3-significant-figure deviations, the `ccxt_version`. Never an amount, a key or account id, a symbol other than the closed classes, a timestamp finer than the run date, or the venue's message.
- **Coin naming (argued).** Three closed classes: `stable`, `btc`, `other_non_stable`. The verdict does not need the symbol. The fix plan does: Q2 prices only BTC at the stored close, so it must know whether any other non-stable coin exists (`coins_other_non_stable`). Naming `btc` discloses that the key holds BTC, which `301-CONTEXT.md` already states for id-17-BYBIT-1. If the founder objects, fold `btc` into `other_non_stable`; nothing else changes. Map held coins by the raw row `coin` upper-cased, which is how `_drop_bybit_dust_unpriced` already joins (`services/equity_reconstruction.py:534-536`); record `coin_codes_join` only if a ccxt code differs from the raw row code (not expected for BTC and USDT).
- **Magnitude bounds.** Deviations `|x| <= 10`; counts `<= 99`. Reason: `bybitreads_probe._is_sig3_float(98800.0)` and `_is_count(98765)` are both `True` `[VERIFIED: run]`, and `assert_sanitized` never looks at numbers (`scripts/deribit_ground_truth.py:390-411`: deny-keys, emails, 40+ character tokens only).
- Non-finite results are `field-absent` (`ratio_or_absent`), never `non-finite`, and never `-0.0`.
- Logging is disabled (`logging.disable(logging.CRITICAL)` in `main`), a run-level failure prints `failed: <ExceptionType>` on stderr only, and a per-key failure prints `<label> failed: <ExceptionType>` and records a closed class.

### Exit codes and ceilings
`EXIT_OK = 0`, `EXIT_FAILED = 1`. Exit 0 only when at least one eligible key was measured, every eligible key was measured, and no key's reads failed or hit the ceiling (a key the backfill does not derive is not counted). Exit 1 otherwise. No exit 2 (no refusal-before-decrypt arm; the eligibility filter handles it).

### Fingerprint
`deploy_fingerprint()` returns one line: `utamark <EXIT_OK> <EXIT_FAILED> <len(KEY_RECORD_KEYS)> <len(SUMMARY_RECORD_KEYS)> <len(VERDICTS)>`, with a test that pins the literal and one that proves it moves when a record key is added (the `bybitreads` pattern, `tests/test_bybitreads_probe.py::test_deploy_fingerprint_is_one_line_and_moves_with_the_vocabulary`). Known limit, accepted in Phase 231 (round-2 `R2-SF-1`): the line does not identify the commit; the merge-commit and deployed-commit binding in the run procedure covers it. The summary's `ccxt_version` covers the other thing the fingerprint cannot.

## Run procedure (item 2) - an exact list for the MAIN SESSION

Freshest precedent: Phase 272 plan 06, run 2026-12-10 `[CITED: .planning/milestones/v1.24-phases/272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account/272-PROBE-RESULT.md]`; earlier: 231 plan 02 Task 3, 186 plan 04 Task 1, 184 plan 04 Task 1. The phase agent never runs this.

**Facts to re-measure before acting (they are `[CITED]` from 272, not verified today because the Railway MCP failed to load its tools in this session):**
- The backfill service is named `quantalyze-analytics-backfill` `[CITED: 272-PROBE-RESULT.md "Procedure" step 1]`. The Dockerfile header says one service runs the default `uvicorn` CMD and the worker was merged into the API process `[VERIFIED: analytics-service/Dockerfile header and CMD line]`; the 184-272 runs show a separate backfill service whose start command was `python -m main_worker` `[CITED: 184-04-SUMMARY, 272-PROBE-RESULT]`. These conflict on their face. Resolve by reading the service listing and the live start command (read-only) first, and use whatever is live.
- The saved start command was `python -m main_worker` `[CITED: 272-PROBE-RESULT.md step 3]`. Read it back from Railway; do not trust this line.

**Constraints:** approval from the founder for this run (each probe run needs an explicit approval: 184-04 "needs the founder's explicit approval EACH time"); act only between 00:30 and 21:30 UTC and outside the 00:00-01:45 daily chain window (272-06 step 5), so in practice 01:45-21:30 UTC; never `railway ssh`; never read, list or print Railway variables; the probe is short (a handful of calls per eligible key), so use a 15-minute deadline after the wrapper deployment reaches SUCCESS, not 40.

**Steps**
1. Ship plan 01 as one tooling PR (`/gsd-ship` then `/land-and-deploy`; the ship branch changes nothing under `.planning`). Record `phase-merge-commit: <40-hex>` and `main-ci: <n> runs, all success` bound to that sha; confirm the backfill service's latest deployment is that sha or a later main head containing it (read-only deployment list).
2. Ask the founder (AskUserQuestion, recommendation first): "Run the utamark probe once on the backfill worker now (Recommended)" / "Not now". Record the answer verbatim as `probe-approval:`. "Not now" is a stop.
3. Expected fingerprint, in a throwaway detached worktree of the deployed commit (outside the repo), from its `analytics-service/`: `python -c 'import scripts.utamark_probe as p; print(p.deploy_fingerprint())'`. Record `fingerprint-expected:`. Remove the worktree.
4. Save the service's current start command to a scratch file outside the repo.
5. Set this temporary start command (Railway MCP `update-service`, or the dashboard). The string below was syntax-checked locally with harmless stand-ins; it is `[ASSUMED]` for the exact quoting Railway stores:
   ```
   sh -c 'echo "IMPORT301 $(python -c "import scripts.utamark_probe as p; print(p.deploy_fingerprint())")"; (python -m scripts.utamark_probe; echo "probe-exit: $?") & exec python -m main_worker'
   ```
   (The image's `WORKDIR` is `/app`, where `scripts/` sits `[VERIFIED: analytics-service/Dockerfile WORKDIR and COPY . .]`. If the live start command is not `python -m main_worker`, replace the last `exec` with the saved command.)
6. Redeploy FROM SOURCE pinned to the merge commit: `railway redeploy --service quantalyze-analytics-backfill --commit <40-hex> --yes` `[VERIFIED: railway 5.71.0 help: "--commit <SHA> Deploy a specific commit from the connected repository once, without pinning it"]`. A plain redeploy reuses the old snapshot's start command and the wrapper never runs (231 deviation; 272 pitfall P11): if the log has no `IMPORT301` line, redeploy from source pinned to the commit again.
7. Read the service log (`railway logs --service quantalyze-analytics-backfill --deployment --lines 300 --json`, or the MCP log reader) `[VERIFIED: railway logs --help: --service, --deployment, --lines, --json, --filter]`. Check that the `IMPORT301` line's fingerprint equals `fingerprint-expected:`. If not: restore at once (step 9), then stop.
8. Wait for `probe-exit: <code>`. If it has not appeared 15 minutes after the wrapper deployment reached SUCCESS, record `probe-exit: none (restored at deadline)`, restore, and stop for a re-run decision.
9. Restore: set the saved start command back, `railway redeploy --service quantalyze-analytics-backfill --commit <40-hex> --yes`, wait for SUCCESS, confirm the log shows the normal startup and no `IMPORT301` or `probe-exit:` line. Record `worker-restored: yes`. A worker that does not come back outranks everything (roll back from the dashboard).
10. Rebuild each record from the log attributes (Railway renders JSON stdout lines as attributes, adds a `level` attribute, and drops a trailing `.0`): sorted keys, compact separators, without `level`. Keep only the lines that start `{"` and the `probe-exit:` line.
11. Write `301-PROBE-RESULT.md` with the lines above, the records, `probe-exit:`, and one derived line per key: `verdict: <token>`. Paste check: no uuid, no run of ten or more digits outside the two commit lines, no home path, no key id (the key is `id-17-BYBIT-1`, never its uuid). Do not repeat the run (the Q1 ruling covers one run); a re-run needs a new approval.
12. Hand the printed record back to the coordinator; re-run plan-phase for 301 to plan the fix from it.

## Common Pitfalls

### Pitfall 1: the redaction gate cannot fail
**What goes wrong:** a planted amount passes the emitter because it is 3-significant-figure shaped or a small integer.
**Why:** `_is_sig3_float`, `_is_ratio` and `_is_count` in the two reference probes have no range; `assert_sanitized` ignores numbers.
**How to avoid:** bound deviations to `|x| <= 10` and counts to `<= 99`; the planted-amount test plants `98800.0` into a deviation key, `98765` into a count key, and a hostile message into a raised `ccxt` error, and asserts none reaches stdout or stderr.
**Warning signs:** a validator whose docstring says "rounded to 3 s.f." and no bound.

### Pitfall 2: our wallet silently excludes the coin under test
**What goes wrong:** `fetch_ticker` is not resolvable through the stock view; `_price_wallet_totals` logs and returns the coin as unpriced; the comparison becomes "TWB vs stable-only".
**How to avoid:** `UtaReadView.fetch_ticker`; `our_wallet_unpriced` reading; a test that fails if the view loses `fetch_ticker`.

### Pitfall 3: ratios near 1 lose their signal
`sig3(1.0004)` is `1.0`. Print deviations from 1.

### Pitfall 4: `test_ccxt_implicit_contract.py` scans `scripts/` and `tests/`
It walks the whole service tree for strings shaped like ccxt implicit names and fails on any that no ccxt class carries, unless the name is on a count-pinned `ALLOWLIST` that "may only shrink" (`tests/test_ccxt_implicit_contract.py` docstring and `ALLOWLIST` at `:236`; all reasons start `2026-12-07`) `[VERIFIED: tests/test_ccxt_implicit_contract.py]`. So the new files must (a) use only real names (`privateGetV5AccountInfo`, `privateGetV5AccountCollateralInfo`, `publicGetV5SpotMarginTradeCollateral`; a negative fixture such as `private_post_v5_order_create` is a real name and is fine), and (b) contain no prefix-filter string like `"private_get_"` (the view in `derivegaps_probe.py` is the only exempt holder). A typo here fails a test unrelated to the probe.

### Pitfall 5: a plain redeploy does not apply the wrapper
231 and 272 both hit it. Use `--commit <sha>` (step 6).

### Pitfall 6: the local venv is not the worker's ccxt
The main checkout's venv has ccxt 4.5.85; the worker has 4.5.89. The functions the probe depends on are byte-identical (above), but the probe records `ccxt_version` so the run shows which one ran. `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin` is RED locally for exactly this reason (see Validation).

### Pitfall 7: read-only key and the optional reads
`collateral-info` may be refused to a read-only key; ccxt re-raises a 403 as `RateLimitExceeded` on a related endpoint (`services/exchange.py:1404-1411`). Record the closed class and carry on; do not let an optional read fail the key.

### Pitfall 8: probing at 00:16Z
The nightly chain runs about 00:00-01:45 UTC; do not run in that window (272-06 step 5).

## Code Examples

### The gate replay and our wallet on one snapshot (shape)
```python
# Source: services/equity_reconstruction.py:831-961 (_read_bybit_uta_mark), :441-518 (_price_wallet_totals)
from services.equity_reconstruction import (
    _BYBIT_UPNL_TOLERANCE_REL, _BYBIT_UPNL_TOLERANCE_USD,
    _price_wallet_totals, _read_bybit_uta_mark,
)

async def _measure(view: UtaReadView) -> dict[str, Any]:
    balance = await view.fetch_balance()                 # one read: parsed total + raw info
    entry = balance["info"]["result"]["list"][0]
    ours_all, unpriced = await _price_wallet_totals(view, balance["total"])
    gate = await _read_bybit_uta_mark(view)              # served from the memo: same snapshot
    gate_outcome = gate if isinstance(gate, str) else "marked"
    ...
```

### Planted-amount test (shape; must fail on the neutered copy)
```python
# Source pattern: tests/test_bybitreads_probe.py::test_a_planted_amount_never_reaches_stdout
async def test_a_planted_amount_never_reaches_stdout(...):
    # (1) venue answers carry 98765.4321 everywhere an amount lives, the tier read raises a hostile message
    # (2) a reading that carries 98800.0 into a deviation key, and 98765 into a count key, is refused by path
    with pytest.raises(ValueError) as caught:
        bp.emit_record({**good_record, "twb_vs_ours_all": 98800.0})
    assert "twb_vs_ours_all" in str(caught.value) and "98800" not in str(caught.value)
```

## State of the Art

| Old approach | Current approach | When changed | Impact |
|---|---|---|---|
| Single collateral conversion rate (`collateralRatio` on collateral-info) | Tiered collateral value ratio per quantity band | 2025-02-19 `[CITED: v5 changelog 2025-02-13]` | A BTC balance can be haircut by band, and `collateralRatio` is deprecated; read `/v5/spot-margin-trade/collateral` |
| `walletBalance` net of spot borrow | `walletBalance` gross; `spotBorrow` separate | per the wallet-balance info box `[CITED]` | the gate refuses any non-zero borrow, so unaffected |
| Platform collateral restriction absent | `colRes` field | 2026-05-28 `[CITED: changelog]` | not needed here |

## Runtime State Inventory

Not a rename or migration phase. Omitted. (Plan 01 changes no stored data; the only production change is the temporary start command, restored in the same run.)

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The exact `sh -c` string stores and quotes the same way in Railway's start-command field as it did for 184/186/231/272 (their records describe the wrapper but do not quote the literal) | Run procedure step 5 | Wrapper does not run; the `IMPORT301` check catches it and the restore is immediate |
| A2 | The backfill service is still `quantalyze-analytics-backfill` with start command `python -m main_worker` (cited from 2026-12-10; the Railway MCP could not be listed today; Dockerfile header says one service) | Run procedure | Wrong service named; step 1 of the procedure re-measures read-only |
| A3 | `/v5/account/collateral-info` is allowed to the live read-only key | ccxt reach map | Read recorded `refused`; verdict unaffected (only `collateral_flags_match_info` goes `field-absent`) |
| A4 | The unfiltered `/v5/spot-margin-trade/collateral` reply is small enough to read once | Probe design | `tier_read` is `failed`; verdict `tier_unread` or a non-haircut token |
| A5 | 0.2 % is a sound component tolerance for `near()` | Probe design | A true haircut of under 0.2 % reads as no haircut; the printed components still show it |
| A6 | `usdValue` is Bybit's un-haircut USD value of the coin (the doc says only "USD value of coin") | Models | If it already carries the ratio, `usd_value_tracks_tier` is true and the token may read `index_basis`; the flag exists so the reviewer can tell |
| A7 | The probe's 120 s per-key timeout and 30-call ceiling are enough for one `fetch_balance` with `load_markets` | Probe design | A key reads `timeout` or `call_ceiling`; costs a re-run approval |
| A8 | Holdings code `BTC` equals the raw row `coin` `BTC` and ccxt's unified code | Redaction | Coin class mis-assigned; `coin_codes_join` guards it |

## Open Questions (RESOLVED)

1. **Should the probe also print an upper-bound magnitude check on `ours_all` vs wallet size?** (e.g. a boolean `wallet_scale_plausible`) - not needed; the gate numbers are the comparison. Skipped. **RESOLVED:** not printed; `301-01-PLAN.md` adds no such key.
2. **Is naming `btc` acceptable under the public-repo rule?**
   - What we know: `301-CONTEXT.md` already says id-17-BYBIT-1 holds BTC.
   - What's unclear: the founder's appetite for the class name.
   - Recommendation: keep `btc`; fallback is a one-line fold into `other_non_stable`.
   - **RESOLVED (planner, 2026-12-20):** `301-01-PLAN.md` keeps the closed class `btc` (record keys `coins_btc`, `btc_collateral_switch`, `btc_margin_collateral`, `basis_dev_btc`), because CONTEXT already states the key holds BTC and the Q2 fix prices BTC alone. Folding it into `other_non_stable` stays a one-line change in review.
3. **Which Railway service runs the nightly mark read?** The mark is derived by `derive_allocator_equity`, claimed by the dedicated backfill worker (`BACKFILL_KINDS = (derive_broker_dailies, derive_allocator_equity)`) `[CITED: docs/runbooks/flipretry-derived-equity-go-live.md:18]`, which is why the probe runs on that worker (same egress IP, same process shape). Re-measure with the service listing before the run. **RESOLVED:** `301-01-PLAN.md` Task 3 step 1 re-measures the service name and its start command read-only before anything else, and defines the branch where the service has no explicit start command.
4. **Is the Get All Coins Balance doc (named in the ROADMAP goal) a probe read?** **RESOLVED (planner, 2026-12-20):** no. `GET /v5/asset/transfer/query-account-coins-balance` returns "all coin balance of all account types" (`walletBalance`: "Wallet balance"; page read 2026-12-20). Both readings `uta_wallet_mismatch` compares come from the one UNIFIED `/v5/account/wallet-balance` reply, so a coin outside the UNIFIED account is in neither and cannot cause the mismatch. `301-01-PLAN.md` Task 3 step 4 re-reads and quotes the page and records `fund-wallet-scope: out of the UNIFIED comparison`.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python (main checkout venv) | tests, mypy | yes | 3.12.13 | none; the worktree has no venv |
| mypy | optional local strict check | yes | 2.4.0 | none |
| pytest | tests | yes | repo pin (165 probe tests passed in 23 s here) | none |
| railway CLI | run procedure (main session) | yes | 5.71.0 | Railway dashboard |
| Railway MCP | run procedure | no (tools failed to load in this session) | — | CLI / dashboard |
| gsd-tools | seams | yes | — | — |
| Docker | none | not used | — | — |

**Interpreter and cwd (the worktree has no venv):** run pytest with the main checkout's interpreter (`<main-checkout>/analytics-service/.venv/bin/python`) and cwd set to the phase worktree's `analytics-service/`; measured: `python -m pytest tests/test_bybit_upnl_probe.py tests/test_bybitreads_probe.py -q -p no:cacheprovider` printed `165 passed in 23.35s`. Do not `pip install` into the shared venv.

**Missing with no fallback:** none for plan 01. Disk: about 12 GiB free; this research used a few MB of scratch and deleted it.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest (`asyncio_mode = auto`, `pythonpath = .`, `testpaths = tests`) `[VERIFIED: analytics-service/pytest.ini]` |
| Config file | `analytics-service/pytest.ini` |
| Quick run command | `cd analytics-service && <main-venv-python> -m pytest tests/test_utamark_probe.py -q -p no:cacheprovider` |
| Full probe run | `... -m pytest tests/test_utamark_probe.py tests/test_bybit_upnl_probe.py tests/test_bybitreads_probe.py tests/test_derivegaps_probe.py tests/test_ccxt_implicit_contract.py -q -p no:cacheprovider` |
| CI pytest | `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` `[VERIFIED: .github/workflows/ci.yml:4981]` (coverage targets `services`, `routers`, `main_worker`; `scripts/` is not measured) |
| CI mypy | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` `[VERIFIED: .github/workflows/ci.yml:4845]`, run from `analytics-service/` |

**Two facts the plan must not get wrong**
- CI's mypy surface does NOT include `scripts/` or `tests/`, so the gate does not type the new probe. A local strict check is still cheap and parity-with-precedent: `mypy --strict --follow-imports=silent --config-file=pyproject.toml scripts/utamark_probe.py` (the two reference probes pass it: "Success: no issues found in 2 source files"). Plan 01 touches no `services/` file, so the CI gate cannot regress; run it once anyway.
- `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin` is RED locally (venv is ccxt 4.5.85, the pin is 4.5.89) and passes in CI. Measured: `1 failed, 126 passed` over `tests/test_ccxt_implicit_contract.py tests/test_derivegaps_probe.py`. Do not put that test in a `verify` command that must be green locally; run the file with `--deselect tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin`.

### Phase Requirements -> Test Map (PROOF-01 gates plan 01 relies on)

| Gate | Behaviour | Test (name to create) | Neuter for the RED run (restore from a byte backup, `cp` back, `cmp`) | Named arm that must fail first |
|------|-----------|-----------------------|-----------------------------------------------------------------------|--------------------------------|
| G1 redaction | a planted amount (float, rounded float, int, hostile message) never reaches stdout/stderr | `test_a_planted_amount_never_reaches_stdout` | remove the `abs(x) <= RATIO_MAX` bound (or the `validate_record` call in `emit_record`) | the rounded-float arm (`98800.0` in a deviation key) |
| G2 read-only | no write name resolves; the source names no write method | `test_the_view_refuses_write_methods` (parametrized), `test_the_probe_source_names_no_write_method`, `test_the_write_name_pin_can_fail` | add a method named `create_order` to `UtaReadView`; and separately add the text `.insert(` to the script | `test_the_view_refuses_write_methods[create_order]`; the source pin |
| G3 verdict | one synthetic response per token | `test_the_verdict_table` (parametrized over rows 1-6 above, plus `no_non_stable_coin`, `tier_unread`, `exclusion_and_haircut`, `unmeasured`) | swap the order of the `off` and `tier_all` branches, or widen `near` to 5 % | the `[haircut]` and `[exclusion]` rows |
| G4 pricing | our wallet counts the non-stable coin; an unpriced coin never produces a comparison | `test_our_wallet_prices_the_non_stable_coin`, `test_a_failed_ticker_reads_our_wallet_unpriced` | delete `UtaReadView.fetch_ticker` | `test_our_wallet_prices_the_non_stable_coin` (the BTC row reads unpriced) |
| G5 snapshot | each venue read goes out once; a failure replays; the gate replay is served from the memo | `test_each_venue_read_goes_out_once_and_a_failure_replays`, `test_the_gate_replay_agrees_with_the_probe_mismatch` | remove the memo lookup | the "venue saw one fetch_balance" assertion |
| G6 fingerprint | one line that moves with the vocabulary | `test_deploy_fingerprint_is_one_line_and_moves_with_the_vocabulary` | add a key to `KEY_RECORD_KEYS` without moving the pinned literal | the literal pin |

Also write (not PROOF-01 gates but cheap): real ccxt `parse_balance` on a recorded-shape response with `usdValue`, `collateralSwitch`, `marginCollateral` (as `tests/test_upnl_venues.py::real_bybit_parse_balance`, `:151`, does) so `total = walletBalance` is pinned on the installed parser; `test_run_end_to_end_...` through a `_Harness` like `tests/test_bybitreads_probe.py:1182-1210` (fake `ReadOnlySupabase` query, patched decrypt, `_make_exchange_client`, `aclose_exchange`); an ineligible-key row prints `key_not_eligible` and is never decrypted; a per-key failure prints a class only and the run exits 1; `main` prints the exception type only.

**Test fakes that already exist and can be mirrored (not imported, to avoid autouse fixtures):** `_FakeQuery`/`_FakeSupabase`/`_Harness`/`_key_row` (`tests/test_bybitreads_probe.py:1136-1210`), `bybit_coin`/`bybit_wallet_balance`/`real_bybit_parse_balance` (`tests/test_upnl_venues.py:110-155`; extend the coin row with `usdValue`, `collateralSwitch`, `marginCollateral`), `UtaVenue`/`_item` (`tests/test_nav_marks_bybit_uta.py`) for the gate's own fake. Fake class methods must carry real ccxt names (Pitfall 4).

### Sampling Rate
- **Per task commit:** the quick command above.
- **Per wave merge:** the full probe run (excluding the one locally red pin) plus the local strict mypy line.
- **Phase gate:** the same set green, the G1-G6 PROOF-01 blocks recorded verbatim in the plan SUMMARY, then the ship PR's CI (all checks bound to the head sha).

### Wave 0 Gaps
- [ ] `analytics-service/scripts/utamark_probe.py`
- [ ] `analytics-service/tests/test_utamark_probe.py`
No framework install; no shared fixture changes.

## Security Domain

`security_enforcement` is absent in `.planning/config.json` (treated as enabled).

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | yes (a decrypted production key) | decrypt only inside the worker (`decrypt_credentials` + `get_kek`), key never printed or logged |
| V3 Session Management | no | — |
| V4 Access Control | yes | `ReadOnlySupabase` (select only), `ReadOnlyRecordingExchange` subclass (GET only) |
| V5 Input Validation | yes | closed record vocabulary and bounded numeric validators in `validate_record` |
| V6 Cryptography | no new use | existing `decrypt_credentials` |
| V7 Error Handling / Logging | yes | `logging.disable`, exception class only, no venue message |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Amounts, ids or timestamps pasted into a public repo | Information disclosure | emitter whitelist with bounded numerics, planted-amount test (G1), pasted-record checks in step 11 |
| A write or transfer reachable from a production key | Tampering | GET-only view, G2 source pin and refusal tests |
| Venue error text carries a signed URL or amount | Information disclosure | `failure_token`; the message is never read |
| Temporary start command leaves the worker broken | Denial of service | background probe plus `exec` of the normal start, restore verified (`worker-restored: yes`), 15-minute deadline |
| Railway variables exposed while editing the service | Information disclosure | never read, list or print variables |
| Wrong code on the worker | Tampering | merge-commit binding, fingerprint equality, `ccxt_version` |

## Notes for the later fix plans (pointers only, not a design)

- **Where the two refusals live.** `uta_wallet_mismatch` is raised at `services/equity_reconstruction.py:957-960` inside `_read_bybit_uta_mark` (`:831-961`). `wallet_basis_mismatch` is judged afterwards in `nav_marks.build_mark_read` against the derive's stable-coin wallet `[VERIFIED: services/nav_marks.py:102-119 for the tokens; the comparison arm is at about :366-385]`. Both tokens are in `MARK_REFUSAL_TOKENS`: `"wallet_basis_mismatch"`, `"uta_wallet_mismatch"`.
- **The derive's anchor.** `services/exchange.py:4296` `fetch_bybit_stable_wallet_with_status`: "A non-stable coin (BTC, ETH, ...) is never parsed and never added: pricing it needs a ticker, and its absence from the anchor is the decided, reported scope of VREAD-01." This is the function the Q2 change reaches.
- **The pins the Q2 ruling supersedes** (change in the fix plan, not plan 01): `tests/test_upnl_venues.py::test_non_stable_collateral_stays_out_of_the_bybit_anchor` (`:502-522`: asserts `(anchor, err, wedge) == (1000.0, False, 0.0)` and `fake.fetch_ticker.assert_not_awaited()`), and the Bybit half of `tests/test_nav_marks_l4_read.py` `test_the_dry_run_sequence_reaches_the_verdict_the_derive_stores` (`:894-926`; the `mixed-basis` row `({"USDT": 1000.0, "BTC": 0.1}, {"BTC": 60000.0}, "wallet_basis_mismatch")` runs for both `bybit` and `binance`; only the Bybit half changes, Binance keeps it) and the docstring of `test_a_stable_mixed_bybit_account_is_markable_while_binance_keeps_the_usdt_basis` (`:930-935`: "A BTC wallet ... stays refused on both: non-stable collateral is outside the anchor by decision.").
- **Open-profit correction.** `_read_bybit_uta_mark` returns `(totalEquity, totalEquity - totalWalletBalance, totalWalletBalance)` (D-18). If `totalWalletBalance` is haircut and `totalEquity` is not (the glossary says Total Equity is "without considering the collateral value ratio"), the stored open profit carries the haircut; the probe's `equity_gap_not_perp_upl` sizes it.
- **P-7 / FX-07 basis-change marker: who owns it.** FX-07 is booked to Phase 296 BOOKVIEW (`REQUIREMENTS.md:91`, traceability `FX-07 | Phase 296`; ROADMAP Phase 296 SC-2: "The book shows a dated basis-change marker for the AUM basis and for the EUR and BTC conversion rules, each naming the date its rule applies from") `[VERIFIED: .planning/REQUIREMENTS.md:19,91,232; .planning/ROADMAP.md:500]`. A search of the repo for basis-change code found no mechanism: the only source hit is an unrelated comment in `src/app/factsheet/[id]/v2/TimeSeriesChart.tsx`; the other hits are planning documents (`research/v1.25-CODEBASE-RESEARCH.md:545`, `research/PITFALLS.md:510,582`). So there is no marker store to write to yet, 296 is the display owner, and 289 BOOKAUM (AUM basis) and 291 FXCONVERT (conversion) are the other rule changes it lists; Phase 301's BTC-in-anchor change is a third rule change that 296's list does not name. The fix plan has to decide where the change day is recorded and tell 296, or this phase's records PR must add it to 296's scope. Phase 301 depends only on 287, so it can merge before 296 exists.
- **Overlaps to keep in view, not edited:** 289 BOOKAUM (BAUM-02, per-key AUM), 300 OUTOFWINDOW (the 2026-12-01 USDT-to-BTC conversion may read as `out_of_window_flow`; an inference, not measured), 298 BOOKUAT.

## Project Constraints (from CLAUDE.md)

- The key is `id-17-BYBIT-1` in every tracked text; never its uuid, PROD ids, home paths or account numbers (public repo, `.planning/` tracked).
- No CI-skip tokens in any commit or PR text, even to deny them; no AI-attribution trailers in commits (memory rule `no-ai-authorship-attribution`; the session's attribution reminder is overridden by the user's rule); explicit `git add <path>`; never `git checkout`, `restore` or `stash` uncommitted work.
- Ship branch changes nothing under `.planning` (memory `ship-planning-guard`); a CHANGELOG entry and a `VERSION`/`package.json` bump in the same release commit, byte-equal 4-digit strings; never `npm version`.
- PROD: marker query first on any database touch; PROD reads via the Supabase MCP, one query per call; no PROD writes. This research needed none.
- Never `railway ssh`; never read Railway variables; never `supabase db push` / `db reset --linked` from this checkout.
- mypy strict over the service surface in CI; pytest only from `analytics-service/`.
- PROOF-01: every gate goes RED on a neutered copy with the named arm first, restored from a byte backup, GREEN; recorded verbatim in the SUMMARY.
- Read DESIGN.md only for UI work: plan 01 has none.
- TODOS.md: LOW/Info review survivors are not booked there; a ship deletes the entries it closes (none expected for plan 01).

## Sources

### Primary (HIGH confidence)
- In-repo, opened with Read this session: `analytics-service/scripts/bybit_upnl_probe.py`, `scripts/bybitreads_probe.py` (header, `:259-300`, `:360-420`, `:755-1181`), `scripts/derivegaps_probe.py` (`:105-255`, `:1400-1420`), `scripts/deribit_ground_truth.py` (`:340-435`), `services/equity_reconstruction.py` (`:425-560`, `:825-975`), `services/nav_marks.py` (`:84-124`), `services/exchange.py` (`:1403-1414`, `:4296-4320`), `services/job_worker.py` (`:1988-1992`), `services/allocator_equity_derive.py` (`:404-420`), `tests/test_upnl_venues.py` (`:502-524`), `tests/test_nav_marks_l4_read.py` (`:880-954`), `requirements.txt:33`, `ci.yml:4844-4845,4981`, `301-CONTEXT.md`, `STATE.md` (head), `REQUIREMENTS.md` (head, grep for FX-07/PROOF-01), `ROADMAP.md` Phase 301 / 296.
- ccxt 4.5.85 installed source and the 4.5.89 wheel source (exact-text comparison of function bodies; abstract endpoint lines `:43,60,149,152,156`).
- Precedent run records: `231-02-PLAN.md` Task 3, `231-PROBE-RESULT.md`, `186-04-PLAN.md` Task 1, `184-04-SUMMARY.md`, `272-06-PLAN.md` Task 1, `272-PROBE-RESULT.md`.
- `railway redeploy --help` and `railway logs --help` (CLI 5.71.0).

### Secondary (MEDIUM confidence)
- Bybit official docs repository, retrieved 2026-12-20: wallet-balance, account-info, collateral-info, tier-collateral-ratio, enum, changelog (`raw.githubusercontent.com/bybit-exchange/docs`).
- Bybit help centre pages (Glossary "Last updated on 2026-08-25"; Collateral Value Ratios "Last updated on 2026-03-30"), retrieved 2026-12-20. Vendor pages; the valuation rule inside them is not what the API docs say, hence the probe.

### Tertiary (LOW confidence)
- The exact Railway start-command quoting (A1) and the live service name (A2).

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, nothing new; every symbol was opened.
- Architecture: HIGH for the view, memo and gate replay (the stock-view failure was reproduced); MEDIUM for the verdict table's tolerances (A5, A6).
- Pitfalls: HIGH; the redaction and implicit-name pitfalls were reproduced or read in source.
- Bybit valuation rule: MEDIUM-LOW by design; sources conflict and the probe decides.

**Seam notes (said plainly):** `init.phase-op` ran and returned this phase directory. The `research-plan` seam was not driven: sources were fetched directly with `curl` from the vendor's docs and help centre, and `classify-confidence --provider webfetch` returned LOW for that provider, so vendor claims carry `[CITED]` and the plan must not treat them as settled. The Context7 server needed authentication and the Railway MCP failed to list tools; neither was needed.

**Cleanup:** the scratch wheel, unpacked source and fetched docs were deleted after use. No package was installed; no Docker was started; no PROD read or write was made; no tracked file other than this one was written.

**Research date:** 2026-12-20
**Valid until:** 2026-12-27 (Bybit's collateral rules and the deployed commit move; re-read the docs on the day of the run)

---

## Fix research (after the probe, 2026-12-20)

**Researched:** 2026-12-20, at worktree head `8f887d220` (which contains Phase 300's merge `da6c589d0`). Line numbers below are at that head and drift whenever another phase merges; a plan cites a symbol and re-resolves any `file:line` anchor at planning time (`plan-anchor-verify` fails on a miss).
**Scope:** the FIX plans of Phase 301 (plan 01, the probe, is complete). Everything above this heading is the plan 01 research and is unchanged.
**Confidence:** HIGH on the code map, the tuple consumers and the test pins (all opened with `Read` or `grep` this session); MEDIUM on the Bybit valuation rule (the doc is silent, the probe measured it on ONE key with two coins); MEDIUM-LOW on the D-04 price-drift estimate and the close-arrival timing (estimates, flagged `[ASSUMED]` in the Assumptions Log). **No PROD read was made in this session** (the Supabase MCP tools were not available to this agent); every PROD query below is written and UNRUN.

### Probe outcome (quoted verbatim from `301-CONTEXT.md`, section "Probe outcome (2026-12-20, `301-PROBE-RESULT.md`, RUN_OK)")

> The probe (PR #1552) ran once on the Railway backfill worker. For id-17-BYBIT-1 (label k5) it printed `verdict=collateral_ratio_haircut`, `gate_outcome=uta_wallet_mismatch` and `twb_vs_ours_all=-0.0168`, and the gate replay reproduced the production refusal on the same snapshot.
> - **The cause, measured.** Bybit's account-level `totalWalletBalance` is a collateral-weighted figure: the non-stable coin (BTC) enters it at its collateral value ratio. The implied haircut is 0.02, the tier table's is 0.02, and they differ by about 1e-13. Both tiered comparisons agree, and every untiered one disagrees.
> - **Ruled out.** A collateral-switch exclusion is ruled out: both coins have margin collateral on and the user switch on. The USD-index basis is ruled out too: each coin is within 0.07% of our ticker pricing.
> - **Bybit's coin-level figures are unweighted.** The coin-level `usdValue` sum matches `totalEquity` (`usd_sum_vs_total_equity` about 0).
> - **The stored open profit is wrong too.** It is `totalEquity - totalWalletBalance`, so it carries the haircut: `equity_gap_not_perp_upl` is 0.0152 of equity. This is the founder's Q2 condition "If the haircut hypothesis holds, correct the stored open profit too".
> - **Scope.** The four other Bybit keys are not eligible (revoked or disconnected) and were not read.

Raw record, `[VERIFIED: 301-PROBE-RESULT.md:45]`, verbatim fragments: `"basis_dev_btc":-0.000682`, `"basis_dev_stable":-0.000707`, `"coins_btc":1`, `"coins_other_non_stable":0`, `"coins_stable":1`, `"equity_gap_not_perp_upl":0.0152`, `"equity_gap_over_equity":0.0715`, `"implied_haircut_non_stable":0.02`, `"implied_minus_tier_haircut":-7.7e-14`, `"tmb_minus_twb_equals_perp_upl":true`, `"twb_vs_ours_all":-0.0168`, `"usd_sum_plus_perp_upl_vs_total_equity":0.0562`, `"usd_sum_vs_total_equity":-6.59e-14`, `"verdict":"collateral_ratio_haircut"`.

### Summary

Three defects share one root: the code treats Bybit's account-level `totalWalletBalance` as "the sum of the coins' wallet balances in USD", and it is not (it is collateral-weighted). (a) `_read_bybit_uta_mark` compares it with our unweighted ticker-priced wallet and refuses every night once BTC is held. (b) The stored open profit `totalEquity - totalWalletBalance` carries the 2% BTC haircut (1.52% of equity on the measured day, against a true open profit of about 5.6% of equity, `totalPerpUPL`). (c) After (a) is fixed, `nav_marks.build_mark_read` D-04 compares the mark's all-asset wallet with the derive's stable-coin-only anchor and refuses the same key as `wallet_basis_mismatch`; the founder's Q2 ruling puts BTC into that anchor.

Four findings that the plan 01 research did not have, and that change the fix design:

1. **Bybit's coin rows already carry what the fix needs.** The unweighted USD wallet is `Σ walletBalance_c × usdValue_c / equity_c` over the coin rows of the SAME wallet-balance response the gate already reads: zero new venue calls. The probe measured `usdValue` as an equity-based figure (its sum equals `totalEquity`), so the price is `usdValue / equity`, not `usdValue / walletBalance`.
2. **D-04 would turn into a BTC price-drift gate** if the anchor prices BTC at the stored close and the mark wallet prices it at the read instant. BTC is about 81% of this key's wallet (CONTEXT: about [withheld] wallet, about [withheld] stable), the D-04 tolerance is 0.5% of the wallet, so a BTC move of about 0.6% between 00:00Z and the read refuses the day. Fix without widening any tolerance: BOTH sides of D-04 use the one stored close (below).
3. **The stored close is not there when the derive runs on about half the nights.** Phase 270 measured the BTC close's arrival: 00:05Z on 15 of 30 nights, 00:10Z to 00:28Z on 13, 01:49Z on 2 `[CITED: analytics-service/services/job_worker.py comment above _SWITCH_CLOSE_DEFER_SECONDS]`, while the Bybit mark was last read at 00:16Z `[CITED: 287-BASELINE.md, "anchor is an older stored mark read 2026-11-30T00:16:29Z"]`. A Bybit key holding BTC therefore needs the same land-then-defer step the switched OKX derive already has, or the fix refuses a third of the nights by a new cause.
4. **After Phase 300, the live anchor no longer rolls a marked key's history.** For a Bybit key with a stored mark, the pre-mark era is rolled from the FIRST mark's own wallet, not from `equity`. For id-17-BYBIT-1 the only live consumer of the stable-only anchor is D-04. So Q2's anchor change is the D-04 reference, and for a never-marked Bybit key it also stops the negative-level roll-back that Phase 300 worked around.

**Primary recommendation:** (1) replace the gate's comparator with our wallet vs Bybit's coin-level unweighted wallet (candidate A), keep tolerances and tokens, return `(totalEquity, totalEquity - W_u, W_cmp)` where `W_u` is Bybit's unweighted wallet and `W_cmp` is the same wallet with its BTC leg restated at the stored close; (2) add a BTC leg at the stored close to the Bybit derive anchor only (new optional reader on `fetch_account_equity_and_upnl_usd`, passed by the derive alone), with land-then-defer for a missing close; (3) record the rule's start as an `allocator_equity_derived` row (no migration) and add the rule to Phase 296's list in the records PR; (4) delete the probe and its test in the plan that changes the gate; (5) four plans, one ship PR, no migration.

### Architectural Responsibility Map (fix)

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Gate comparator, open profit, comparator wallet | Analytics service (`services/equity_reconstruction.py`) | — | Pure function of one wallet-balance response plus our tickers; no new venue call |
| Anchor BTC leg at the stored close | Analytics service (`services/exchange.py` reader, `services/job_worker.py` wiring) | Database (`benchmark_prices` read through `read_btc_closes`) | The anchor is a derive-time live read; the close is a stored daily fact |
| Missing-close wait | Worker (`job_worker._land_latest_switch_close`, `_defer_switch_close`) | Vercel cron `refresh-benchmark` (00:05Z) | Same ordering dependency Phase 270 already solved for OKX |
| Basis-change marker | Database row (`allocator_equity_derived`, new `kind`) written by the worker | Phase 296 display (TypeScript) | Date is data, display is 296's |
| PROD re-measurement | Main session / verifier through the Supabase MCP (read-only) | — | The venue totals are never stored; only marks, refusals, key inputs and holdings are |

### Bybit v5 doc, re-fetched 2026-12-20 (published page, `curl` of the rendered HTML, table cells extracted verbatim)

`[CITED: https://bybit-exchange.github.io/docs/v5/account/wallet-balance]`. (The raw-GitHub copy read earlier in this session is an OLDER text with different wording and must not be quoted; the published page is the authority and matches the plan 01 quotes.)

- `> totalEquity | string | Account total equity (USD): ∑Asset Equity By USD value of each asset`
- `> totalWalletBalance | string | Account wallet balance (USD): ∑Asset Wallet Balance By USD value of each asset`
- `> totalMarginBalance | string | Account margin balance (USD): totalWalletBalance + totalPerpUPL`
- `> totalPerpUPL | string | Account Perps and Futures unrealised p&l (USD): ∑Each Perp and USDC Futures upl by base coin`
- `>> equity | string | Equity of coin.  Asset Equity = Asset Wallet Balance + Asset Perp UPL + Asset Future UPL + Asset Option Value = walletBalance - spotBorrow + unrealisedPnl + Asset Option Value`
- `>> usdValue | string | USD value of coin`
- `>> walletBalance | string | Wallet balance of coin`
- `>> borrowAmount | string | Borrow amount of current coin = spot liabilities + derivatives liabilities`
- `>> unrealisedPnl | string | Unrealised P&L`
- No coin-level field is a price (index or mark): the page has none.

**What the doc does NOT say, and the probe measured instead.** The doc defines both account totals with "By USD value of each asset" and never mentions the collateral value ratio, and `usdValue` is only "USD value of coin". The measured facts (one key, two coins, one run) are: `totalWalletBalance` is collateral-weighted (implied haircut 0.02 = the tier table's), and the coin rows' `usdValue` sums to `totalEquity` (`-6.59e-14` relative), so `usdValue` is the coin's EQUITY valued in USD, unweighted. Both are `[VERIFIED: 301-PROBE-RESULT.md:45]` for that key and that day, and `[ASSUMED]` for any other key, coin or day (Assumptions A-F1).

### 1. The cause fix: which comparison replaces `totalWalletBalance` vs our wallet

**Recommendation: candidate A, the coin-level unweighted wallet.** `W_u = Σ_c walletBalance_c × usdValue_c / equity_c`, read from `balance["info"]["result"]["list"][0]["coin"]` (the raw rows, as `_drop_bybit_dust_unpriced` already does for `usdValue`), compared with our wallet `_price_wallet_totals(exchange, balance["total"])` using the SAME tolerance and the SAME token.

| | A: coin-level unweighted wallet (recommended) | B: rebuild the weighting from the tier table | C: `totalEquity - totalPerpUPL` |
|---|---|---|---|
| New venue calls | none (same response) | +1 public GET per key per night (`/v5/spot-margin-trade/collateral`, ccxt `publicGetV5SpotMarginTradeCollateral`) | none |
| What is compared | our ticker pricing against Bybit's own coin pricing (`usdValue/equity`, the index price Bybit used for `totalEquity`) | our weighted wallet against Bybit's weighted total | our wallet against an account aggregate |
| Independence | our `fetch_ticker` price and ccxt's parsed `total` against Bybit's price and Bybit's raw `walletBalance`; a wrong ticker, a wrong market, a unit slip or a ccxt parse slip all show up | fully independent of coin rows, but depends on a tier-band semantic the probe validated only inside one band (`[ASSUMED]` beyond it) and on a table Bybit can change between reads | independent aggregate, but `totalEquity - totalPerpUPL` also contains option value and dated-futures profit, so an account holding options would newly refuse (today it does not: D-18 books option value in the open profit) |
| Verdict | **use** | reject: extra call, extra fragility | reject as the comparator; keep as the cross-check below |

**Two guards, both independent invariants and no new tolerance** (reuse `_BYBIT_UPNL_TOLERANCE_USD` and `_BYBIT_UPNL_TOLERANCE_REL`, `[VERIFIED: analytics-service/services/equity_reconstruction.py:437-438]`: `_BYBIT_UPNL_TOLERANCE_USD: Final[float] = 1.0` and `_BYBIT_UPNL_TOLERANCE_REL: Final[float] = 0.005`):
- **Completeness:** `|Σ_c usdValue_c − totalEquity| ≤ max(1.0, 0.005 × |totalEquity|)`, else `uta_totals_unreadable`. It proves `usdValue` is the equity-based figure this derivation needs (if Bybit changed it to a wallet-based figure the sum would stop matching on any day with open profit) and that no coin row is missing. Probe reading on the day: `-6.59e-14`.
- **Pole:** a coin with `walletBalance != 0` and `equity == 0` has no defined price. Refuse as `uta_totals_unreadable` (an existing token, "a field missing or not finite" in D-17's wording); never guess a price and never fall back to the ticker for that coin, which would make the comparison compare our price with itself. A coin whose `walletBalance`, `equity` or `usdValue` is missing or not finite is the same token. Both are rare by construction: any non-zero borrow is refused earlier as `borrow_present`, so `equity = 0` with `walletBalance != 0` needs an exact offset between wallet and open profit.

**Order inside the ladder (matters for existing tests).** Derive `W_u` AFTER the existing `wallet_unpriced` judgement and BEFORE the comparison: `tests/test_price_rule.py::` (the case that asserts `_read_bybit_uta_mark(_Uta()) == "wallet_unpriced"`, `[VERIFIED: grep tests/test_price_rule.py:352,374]`) builds coin rows without `usdValue`/`equity` and must keep reaching `wallet_unpriced` first.

**Tokens and the real-mismatch property.** No token is added: `uta_wallet_mismatch` stays the name for "our priced wallet and Bybit's unweighted coin-level wallet disagree beyond the unchanged tolerance"; `uta_totals_unreadable` covers the two guards. `[VERIFIED: analytics-service/services/nav_marks.py:102-119]` the set holds `"wallet_unpriced",` (line 112), `"wallet_basis_mismatch",` (113), `"uta_totals_unreadable",` (118) and `"uta_wallet_mismatch",` (119). Nothing outside Python reads these tokens: a `grep -rl` for each of `uta_wallet_mismatch`, `wallet_basis_mismatch`, `uta_totals_unreadable` and `wallet_unpriced` over `src/` (`*.ts`, `*.tsx`, `*.js`, `*.mjs`), `scripts/`, `docs/` and `supabase/` printed no file, so no TypeScript copy changes `[VERIFIED: grep this session, one run per token, no `head`]`.

`totalWalletBalance` is no longer COMPARED by the gate, but it stays a required, finite field (the existing `uta_totals_unreadable` check is kept, see 3.7). D-17's docstring ("when Bybit's ``totalWalletBalance`` disagrees with our own independently priced wallet") must be amended in the same plan (docstring only; D-17 is a Phase 167 decision whose intent, "refuses when the venue's figures disagree with our pricing", the new comparison keeps). Keep `totalMarginBalance - totalWalletBalance = totalPerpUPL` out of the gate: both sides of that identity are Bybit's own figures (D-17 retired the same kind of self-comparison).

### 2. The open-profit correction

NAV stays `totalEquity` (P-3: "Bybit `totalEquity` is used as it is"). Open profit becomes `totalEquity − W_u`, where `W_u` is BYBIT's coin-level unweighted wallet (not ours), for two reasons:
1. **Same price basis as `totalEquity`.** `totalEquity = Σ equity_c × price_c` (Bybit's index prices), `W_u = Σ walletBalance_c × price_c` with the same `price_c = usdValue_c / equity_c`. So `totalEquity − W_u = Σ (unrealisedPnl_c + option value_c) × price_c`: the open profit, with nothing from a pricing-basis difference. Using OUR wallet would inject our ticker-vs-index difference (the probe measured 0.07% per coin, `basis_dev_btc -0.000682`) into a figure that is meant to be open profit.
2. **`nav − open_pnl` is read as the wallet downstream.** `nav_marks_apply` rule 3 takes the first mark's wallet as `nav − open_pnl`, and Phase 300's `_realized_era_frozen_at_first_mark` computes `wallet = float(first_mark.nav) - float(first_mark.open_pnl)` `[VERIFIED: analytics-service/services/job_worker.py:6867]`. With `open_pnl = totalEquity − W_u` that wallet is exactly `W_u`, on `totalEquity`'s own price basis. With the old definition it would be the haircut wallet and the first marked day's base would be understated by the haircut.

**Independent oracle (not built from the code under test):** with no options and no dated futures, the corrected open profit must equal the venue's own `totalPerpUPL` within tolerance (probe day: `totalPerpUPL / totalEquity = 0.0562`, record key `usd_sum_plus_perp_upl_vs_total_equity`), while the OLD open profit equals `totalPerpUPL + haircut` (`equity_gap_over_equity 0.0715 = 0.0562 + 0.0152`, within rounding). A test asserting `open_pnl ≈ totalPerpUPL` fails on pre-fix code by exactly the haircut.

**The tuple `(nav, open_pnl, wallet)` and who reads each element** (`[VERIFIED]` by `grep` over `services/ routers/ models/ main.py main_worker.py scripts/` this session):
| Consumer | Reads | Effect of the fix |
|---|---|---|
| `equity_reconstruction.read_marked_equity_usd` (Bybit arm returns `_read_bybit_uta_mark(exchange)` unchanged) | the tuple | gains an optional `btc_close` keyword for Bybit only (section 3) |
| `job_worker._read_marked_equity_once_per_day` (line 6921) | passes it through | gains the same keyword |
| `nav_marks.build_mark_read(marked_equity=...)` | `nav` and `open_pnl` become the stored `MarkRead.nav_usd` / `open_pnl_usd`; `wallet` is used ONLY for the finiteness check and the D-04 comparison | element 3 becomes `W_cmp` (comparator wallet, below); stored figures unchanged in meaning except `open_pnl` |
| `api_key_nav_marks` columns `nav_usd`, `open_pnl_usd` (write-once) | stored | rows from the change day carry the corrected open profit; earlier rows are never rewritten |
| `nav_marks_apply.AppliedMark(...)` (built at `job_worker.py:721`, `:16168`, `:16201`, `:16311`, `:16349`) | `nav − open_pnl` of the FIRST mark only (rule 3) | first mark of a future key is on `W_u`; id-17's first mark predates BTC |
| `job_worker.py:12222` `m.nav_usd - m.open_pnl_usd` | OKX unit-switch only | none |
| `key_inputs:<id>` payload `nav_mark.open_pnl_usd` (`job_worker.py:13641`) | echo | additive field, value corrected |
| `services/mt5_parity_capture.py:611` | MT5 marks | none (MT5 untouched, P-12) |
| `src/lib/database.types.ts` | types only | none |

`W_cmp` (third element) is "the wallet on the anchor's price basis": `W_u` with the BTC leg `q_btc × usdValue/equity` replaced by `q_btc × btc_close`, only when the account holds BTC and a `btc_close` is passed; else `W_u`. It is not stored.
### 3. Q2, BTC in the anchor

**3.1 The real call graph of "the Bybit anchor"** (three different things carry the word; only the first is Q2's target). `[VERIFIED]` by `Read` of each symbol this session.

| Symbol (file) | What it is for Bybit today | Q2 change |
|---|---|---|
| `fetch_bybit_stable_wallet_with_status` (`services/exchange.py:4296`) | the DERIVE anchor: Σ walletBalance of every stable coin; its docstring says a non-stable coin "is never parsed and never added" | keep byte-compatible; factor its stable loop so a sibling can reuse it |
| `fetch_account_equity_and_upnl_usd` (`services/exchange.py:4563`), Bybit arm `equity, balance_error = await fetch_bybit_stable_wallet_with_status(exchange)` (`:4605`) | the 4-tuple `(equity, balance_error, 0.0, False)` every derive reads | gains a keyword-only optional BTC close reader; default `None` = exactly today |
| `job_worker.py:11519` `fetch_account_equity_and_upnl_usd(ctx.exchange, venue),` | the key-mode AND strategy-mode derive's `equity`, inside `asyncio.wait_for(..., _BROKER_CRAWL_TIMEOUT_S)` | the ONE call site that passes the reader, only for Bybit |
| `job_worker.py:16678` `await fetch_account_equity_and_upnl_usd(ctx.exchange, venue)` (stitch composite ccxt member) | a composite member's anchor | **unchanged** (see Open Questions 6) |
| `job_worker.py:8799` `usdt_wallet_usd=equity if _marked else None` into `build_mark_read` | D-04's reference | now an all-asset wallet |
| `combine_realized_and_funding(..., account_balance=_combine_balance, ...)` (`job_worker.py:12453` `_combine_balance = _freeze_era.account_balance` for a key with a stored mark) | rolls the pre-mark history back from the anchor | for a MARKED Bybit key the live anchor is NOT used (Phase 300); for a never-marked key it is, and the BTC leg stops the negative-level roll-back |
| key_inputs epilogue (`job_worker.py` around `_anchor_basis`) | the stored mark's NAV when one is stored for the label day (or the last one, `stale_mark_carry`), else the live `equity` | none for marked keys |
| `equity_reconstruction._fetch_current_equity` | the RECONSTRUCT/forced-rebuild anchor: all-asset ticker wallet plus positions' uPnL, already counts BTC | none |
| `fetch_usdt_balance_with_status` | USDT-only; writes `api_keys.account_balance_usdt` and strategy capital | untouched (Phase 231 OQ1 Option A) |
| `fetch_account_equity_usd` (2-tuple) | no production caller; `scripts/bybit_reconcile.py:651` and tests only | untouched; the manual script mirrors the derive and will differ for a BTC-holding key (record in the plan SUMMARY, LOW) |

**3.2 The anchor.** New sibling reader in `services/exchange.py` (one `fetch_balance`, no ticker, no second venue call): `anchor = S + q_btc × close`, where `S` is the existing signed stable sum and `q_btc` the quantity of the coin whose code is exactly `BTC`. The unreadable rules are the stable rules' own: a `BTC` quantity that is `None` or not a finite number makes the read unreadable `(None, True)`, never a smaller anchor (this inverts the second half of today's pin, which asserts a garbled BTC cannot fail the anchor). Another non-stable coin (ETH, ...) stays out of the anchor, as Q2's "BTC" says; it makes D-04 refuse by name if material, which is the "basis that truly diverges" case. `None` only when the total is not positive (an account holding BTC and no stable coin gets a BTC-only anchor, not `None`). The close is requested only when `q_btc != 0`, so a USDT-only Bybit key makes no database read.

**3.3 Pricing BTC "at the stored daily BTC close" (P-14): the existing reader.** `services.benchmark.read_btc_closes()` (benchmark_prices, `symbol = 'BTC'`, every usable close, paged by a date keyset) then `services.native_to_usd.price_live_balance(amount, "BTC", closes, now)`, which prices ONLY at `latest_completed_close_day(now)` ("the day before the UTC date of `now`") and returns `None` for any other situation, never an older close `[VERIFIED: analytics-service/services/native_to_usd.py:198-246]`. MT5 BTC accounts use the same pair. The closest precedent for "one unit's close" is `allocator_positions.py` (`one_unit = price_live_balance(1.0, unit.code, closes, now)`, followed by the `BtcClosesReadError` rule). Copy its two states, do not merge them:
- `BtcClosesReadError` (the store could not be READ) is not "no close": key-mode MT5 returns `DispatchResult(outcome=DispatchOutcome.FAILED, error_message=_MT5_BTC_CLOSES_UNREADABLE_MESSAGE, error_kind="transient")` (`job_worker.py` MT5 branch around `:11163-11183`). Use the same for Bybit. Neither state may surface as `balance_error`: that flag also feeds the combine and the key_inputs anchor ladder.
- `None` for the day (the close is not stored yet) is NOT a permanent absence: see 3.5.

**3.4 The change day, and "no rewrite of past marks" (P-7).**
- **The change day** is the `mark_day` of the first stored mark written by the fixed worker for the key, that is `(UTC date of the first nightly derive after the deploy) − 1`. A code constant cannot know it (the deploy day is a fact of the merge, not of the commit), so record it as data (section 4) and read it with `SELECT min(mark_day) FROM api_key_nav_marks WHERE api_key_id = <live key> AND mark_day > DATE '2026-11-29'` (no mark exists after that day while the refusal runs: CONTEXT, "a mark every day through mark day 2026-11-29, and none after").
- **No past mark is rewritten.** `write_nav_mark` inserts `ON CONFLICT DO NOTHING` and `service_role` holds no UPDATE or DELETE on the table `[CITED: supabase/migrations/20261029120000_api_key_nav_marks.sql header, D-06 "Write-once"]`; the derive only ever marks the day that just closed (`mark_day_for`) and backfills nothing (D-09). The refused days 2026-11-30 .. (change day − 1) get NO mark; the first new mark's single return spans the whole gap (`nav_marks_apply` rule 5, "One return, stamped on d, covers the whole gap"), and the gap days are named by `mark_gap_days`. That return is economically right because both ends are `totalEquity`, the USDT-to-BTC conversion on 2026-12-01 is internal (not an external flow), and the BTC price move since then is real open profit.
- **No stored mark can carry more than a bounded haircut, by the old gate itself.** Every stored mark passed the old gate, so its `totalWalletBalance` lay within `max($1, 0.5% of our wallet)` of our unweighted wallet. A stored open profit `totalEquity − totalWalletBalance` therefore carries at most that much of a haircut (about 0.5% of the wallet plus the 0.07% pricing basis). A 2% BTC haircut exceeds 0.5% of the wallet once BTC is more than a quarter of it, so no mark with material BTC can have passed. CONTEXT adds that the holdings were USDT only through asof 2026-11-30 and the refusal began on the first read with BTC held. This bound is the gate's code (`[VERIFIED: equity_reconstruction.py:957-961]`) and CONTEXT's dates; the PROD read P1 in section 5 is confirmation only (A-F5).
- **Residual rewrite surface:** a Bybit key with NO stored mark is re-rolled from the live anchor on every derive, so its derived return history moves once at the deploy (the anchor now counts BTC). That is derived data, not a mark; no such key is derivable on PROD today (the four other Bybit keys are revoked or disconnected, `301-PROBE-RESULT.md` "Reading"). Name it in the CHANGELOG entry.

**3.5 The close is not stored yet on about half the nights.** The benchmark refresh runs at 00:05Z (`vercel.json`: `{ "path": "/api/cron/refresh-benchmark", "schedule": "5 0 * * *" }`, `[VERIFIED: vercel.json]`), and the measured arrival of the latest completed day's close over 30 nights was 00:05Z (15), 00:10Z to 00:28Z (13) and 01:49Z (2) `[CITED: job_worker.py comment above _SWITCH_CLOSE_DEFER_SECONDS]`. The nightly chain runs about 00:00Z to 01:45Z (`docs/runbooks/navmtm-chain-move-go-live.md`: `cron-sync-trades` `10 0 * * *`, `derive-allocator-key-dailies` `40 0 * * *`; the last refusal-era mark was read at 00:16Z, so re-measure the live schedule with `cron.job` before relying on either). The runbook line "the benchmark refresh has no ordering dependency on the chain" stops being true for a Bybit key holding BTC. Reuse Phase 270's mechanism instead of inventing one (ask the writer once, judge only by a re-read, then defer):

**The contract (this is what plan 03 and plan 04 build to).**
- **The reader object.** The derive builds one memoised `BtcCloseSource` (a job_worker-local class; name is the planner's) before the anchor read. `await source.get()` returns the close for `latest_completed_close_day(now)` or `None`, and sets `source.state` to one of `"unused"` (never called: no BTC held), `"ok"`, `"missing"`, `"unreadable"`. Inside `get()`: `read_btc_closes()` then `price_live_balance(1.0, "BTC", closes, now)`; a `BtcClosesReadError` sets `"unreadable"` and returns `None` (it does not propagate out of the anchor's `asyncio.wait_for`); a `None` close calls `_land_latest_switch_close(day, job_id=job.get("id"))` ONCE, re-reads the closes once, and sets `"ok"` if the re-read finds the close, else `"missing"`. Because landing happens inside the first call, a close the writer lands within its 60-second bound is used in the SAME run: no defer, no second `fetch_balance`.
- **What the anchor returns when it has BTC and no close** (`q_btc != 0` and `get()` is `None`): the stable-only sum, exactly today's value, with `balance_error = False`. It never returns `balance_error` (that flag feeds the combine and the key_inputs ladder), never a partial BTC leg, and never `None` for an account that holds stable coin. So `equity` in that case is the pre-fix anchor, and the mark path below refuses by name instead of marking on it.
- **How the derive learns it:** it reads `source.state` right after the anchor call, BEFORE `_write_nav_mark_for_this_derive`: `"unreadable"` returns `DispatchResult(outcome=DispatchOutcome.FAILED, error_message=<static text>, error_kind="transient")` (the key-mode MT5 precedent for an unreadable store: an outage is not an absence, SFH-01); `"missing"` and `_utc_now() < _switch_close_cutoff(day)` (00:00Z of the next day plus 6 h) and no mark stored for the closed day (`read_stored_mark`, W3) returns `await _defer_switch_close(ctx.supabase, job)` (15 minutes, fenced, burns no attempt, nothing written yet); `"missing"` at or after the cutoff, or with a mark already stored, CONTINUES; `"ok"` or `"unused"` continues.
- **How the same close reaches the mark read:** `_read_marked_equity_once_per_day(ctx, venue, btc_close=source.value)` forwards it to `read_marked_equity_usd(..., btc_close=...)` (Bybit only). With `"missing"` continuing past the cutoff the value is `None`, `_read_bybit_uta_mark` sees BTC held and returns `wallet_unpriced`, and the derive stores NO mark and records the refusal row with that token (`_record_nav_mark_refusal` keeps `first_seen_day` and moves the token and `last_seen_day`). That is NAVMTM L3 ("a refused mark never fails the derive") and P-9 ("A missing price or FX rate for one key marks that day incomplete, naming the key. ... It never puts the whole book into 'rebuilding'"): the day is incomplete for this key, named by token, and the rest of the derive and the book are unaffected. It is also what the MT5 BTC-key path does for a missing close (`native_unpriced`, derive completes). The display of the incomplete day is FX-06 (291's), not this phase's.
- **Why FAILED is kept only for the unreadable store:** a FAILED derive writes no refusal row, leaves the old row's `last_seen_day` stale and takes the key's other derive products down with it; that is justified for "the store could not be read" (retry heals it) and not for "the close is genuinely absent past 06:00Z" (a retry the same night would not change it).
- **Residual, recorded:** past the cutoff a NEVER-marked Bybit key holding BTC derives its history that night from the stable-only anchor (today's basis) and flips back to the BTC-inclusive basis the next night. No such key exists on PROD (A-F8); name it in the SUMMARY.
- Place all of it right after the anchor read and BEFORE `_write_nav_mark_for_this_derive`, so Phase 262's rule (the day's mark is stored before any later read can raise) stays true.

**3.6 How D-04 reads once the anchor includes BTC, and how to keep it from becoming a drift gate.** D-04 (`build_mark_read`, `return "wallet_basis_mismatch"` at `nav_marks.py:386`) compares `marked_wallet` with `usdt_wallet_usd` and refuses beyond `max(1.0, 0.005 × |usdt_wallet_usd|)`. If the anchor's BTC is `q × close` and the mark wallet's BTC is `q × Bybit's price at the read`, the difference is `q × (read price − close)`. At BTC share about 0.81 of the wallet, a 0.6% move since 00:00Z uses the whole 0.5% allowance (A-F3 gives the estimate: a few percent of nights at a 00:16Z read, about half the nights for a read after a three-hour deferral). **Prescription (no tolerance changes):** pass the SAME `btc_close` into the mark read; `_read_bybit_uta_mark(exchange, *, btc_close=None)` returns as its third element `W_cmp = W_u − btc_leg + q_btc × btc_close`. D-04 then compares `[stable legs + BTC legs, BTC at one price]` on both sides: a pure composition check. It still refuses by name when the composition truly differs: another non-stable coin of material size (anchor excludes it), a BTC quantity that changed between the anchor read and the mark read, a stable amount that differs. A key that holds BTC but gets `btc_close=None` returns `wallet_unpriced` (an existing token: a held asset that cannot be priced). `build_mark_read` itself is NOT edited, so Binance (which shares it) cannot change.

**3.7 The tests that pin the old scope note, and what they become** (`[VERIFIED]` by `Read`):
- `tests/test_upnl_venues.py::test_non_stable_collateral_stays_out_of_the_bybit_anchor` (`:502`; asserts `(anchor, err, wedge) == (1000.0, False, 0.0), "BTC 0.1 must add nothing to the anchor"` at `:516`, `fake.fetch_ticker.assert_not_awaited()`, and that a garbled BTC `"garbled"` still returns `(1000.0, False, 0.0, False)`). Replace by: with a reader returning a close C, USDT 1000 + BTC 0.1 gives `1000.0 + 0.1 × C` (hand-typed literal), no ticker call, no `fetch_positions`; a garbled BTC quantity gives `(None, True, 0.0, False)`; with NO reader the old `(1000.0, False, 0.0)` result still holds (this pins the stitch composite and every other caller).
- `tests/test_nav_marks_l4_read.py::test_the_dry_run_sequence_reaches_the_verdict_the_derive_stores` (`:904`), parameter ids `["markable", "mixed-basis"]` (`:902`) over `("bybit", "binance")`. The `mixed-basis` row `({"USDT": 1000.0, "BTC": 0.1}, {"BTC": 60000.0}, "wallet_basis_mismatch")` is for BOTH venues today. Split it: Binance keeps it unchanged (P-13); Bybit's BTC row becomes markable at the injected close, and Bybit gets a new `mixed-basis` row with a non-BTC non-stable coin (for example `{"USDT": 1000.0, "ETH": 0.5}` priced by ticker) that must still read `wallet_basis_mismatch`. `_dry_run_one_key` (`:870`) must pass the same reader/close the derive passes, or the dry run and the derive can disagree (its docstring says they must not).
- `test_a_stable_mixed_bybit_account_is_markable_while_binance_keeps_the_usdt_basis` (`:930`): its docstring sentence "A BTC wallet (the ``mixed-basis`` case above) stays refused on both: non-stable collateral is outside the anchor by decision." becomes false for Bybit and must be rewritten with the test.
- **Existing gate arms in `tests/test_nav_marks_bybit_uta.py` that drive the OLD comparator through `totalWalletBalance`** (read this session, `grep` of the file; each must change in plan 02, or it goes red or turns vacuous):
  - `test_uta_total_is_the_bybit_mark` (`:157`: "wallet 1600.4 = totalWalletBalance, open 100.0") becomes: wallet and open profit from the coin rows (`open = totalEquity − W_u`).
  - `test_the_derive_stores_the_uta_total_and_makes_no_positions_call` (`:219`, `totalWalletBalance="1606.2"` inside tolerance) and the stable-only `test_a_stablecoin_only_account_needs_no_ticker` (`:258`, `totalWalletBalance="1200.0"`): only need coherent coin rows; the figures they assert move with the open-profit definition.
  - The mismatch drills `wallet-mismatch`, `wallet-mismatch-low`, `wallet-mismatch-edge` (`:339-341`) and `test_wallet_cross_check_tolerance_edges` (`:404-414`, `_item(totalWalletBalance=venue_wallet)`, asserts `out[2] == float(venue_wallet)`): varying `totalWalletBalance` no longer moves the gate, so they would go RED on the `uta_wallet_mismatch` expectation (a vacuous-pass risk if rewritten carelessly). Re-drive them by a coin row's `usdValue` (its price) so that `W_u` is 8.0 away from our 1600.0 inside, and 8.1 away outside, the unchanged tolerance; the third tuple element is now the comparator wallet.
  - `wallet-total-absent` and `wallet-total-inf` (`:336-337`, expect `uta_totals_unreadable`): **decision: keep requiring `totalWalletBalance` present and finite** (the ladder up to the existing `uta_totals_unreadable` check is not edited; D-17's "a field missing or not finite" fail-closed stays, and a response that has dropped the account totals is not one this reader has been shown to describe). The field is read for that check only, never compared. These two arms therefore stay green unchanged.
  - `test_non_usdt_collateral_beyond_tolerance_stays_refused_by_name` (`:246`): D-04's "BTC adds 600 to a 1000 anchor" case. With the anchor now carrying BTC it becomes the ETH-style case (a non-BTC non-stable coin) or an anchor-without-reader case.
  - The dust-coin arms (`:514`, `:537`, `:602`, `totalWalletBalance="1600.9"` plus a per-coin `usdValue`) need coherent `walletBalance`/`equity`/`usdValue` rows for every coin including the dust one.
  - `test_unpriced_is_judged_before_the_wallet_comparison` (`:419`) and `tests/test_price_rule.py::test_price_rule_bybit_uta_mark_refuses_an_unpriced_coin` (`:352-374`, read this session: coin rows carry only `coin`, `walletBalance`, `borrowAmount`, the ticker answers `{"last": None}`, expects `wallet_unpriced`) stay green only because the new derivation sits after the `wallet_unpriced` judgement.
- Fixtures: `tests/test_nav_marks_l4_read.py::_bybit` builds coin rows as `{"coin": a, "borrowAmount": "0"}` (`:179`) and `tests/test_nav_marks_bybit_uta.py::_item` (`:74`) has no `walletBalance`, `equity` or `usdValue` on its coin rows; both must carry coherent `walletBalance`, `equity = walletBalance + unrealisedPnl` and `usdValue = equity × price`, or every Bybit gate test returns `uta_totals_unreadable`.

**3.8 Binance must stay untouched (P-13) and is, by construction:** the change is (i) a new optional keyword on `fetch_account_equity_and_upnl_usd` that only the Bybit arm reads, (ii) a new optional keyword on `read_marked_equity_usd` that only the Bybit arm reads, (iii) `_read_bybit_uta_mark`, and (iv) the derive passing the reader only when `venue == "bybit"`. `build_mark_read`, the Binance arm of both functions, `_fetch_current_equity` and `fetch_usdt_balance_with_status` are not edited. Add one test that a Binance wallet `{"USDT": 1000.0, "BTC": 0.1}` still anchors at `1000.0` and still reads `wallet_basis_mismatch`.

**3.9 Interaction with Phase 300 OUTOFWINDOW (#1550, `da6c589d0`)** `[VERIFIED: job_worker.py:12421-12480 and :6819-6911]`:
- Once a Bybit key has a stored mark, `_realized_era_frozen_at_first_mark` rolls the realized era through the first mark day `S` from the first mark's wallet `float(first_mark.nav) - float(first_mark.open_pnl)`, and the combine receives `_combine_balance = _freeze_era.account_balance`, `_combine_balance_error = False`, `_combine_upnl = 0.0` (fresh locals; the live `equity`, `balance_error`, `open_unrealized_usd` stay the live values for every later reader). So for id-17-BYBIT-1 the live stable-only `equity` does not shape the history: its remaining consumers are D-04 and the key_inputs fallback, which is why the BTC-aware anchor must reach D-04 and nothing else needs to move.
- The frozen wallet comes from the FIRST mark. Fix (b) changes the open profit only for marks written after the deploy, so id-17's frozen base is unchanged and no past derived row moves because of the fix. A FUTURE Bybit key whose first mark holds BTC would, without fix (b), freeze its base at the haircut wallet (understated by the haircut); with fix (b) it freezes at `W_u`.
- Phase 300's founder ruling: "the corrected derived history is named in the CHANGELOG entry, no dated marker." That ruling covers Phase 300's own history correction. It does not cover this phase's rule change, which Q2 explicitly makes a dated P-7 / FX-07 marker.
- New log lines must not use the key name `token=` (Phase 300's full suite found "token= is redacted by the scrubber" `[CITED: da6c589d0 commit message]`); use `reason=` or `outcome=`.
- D-04's own rationale (the first marked day's return "would contain holdings the series never held") applies only at a key's FIRST mark once Phase 300 fixes the base from that mark's wallet. Dropping D-04 for keys that already have a mark would also unblock id-17 without touching the anchor, but the founder ruled the opposite ("`wallet_basis_mismatch` stays for a basis that truly diverges"). Recorded here for 289 BOOKAUM, not proposed.

### 4. The P-7 / FX-07 basis-change marker

**Confirmed absent in code:** a repo grep (`basis_change|basis-change|basisChange|BASIS_CHANGE`, `.py .ts .tsx .sql`, excluding `node_modules` and `.planning`) finds one unrelated comment in `src/app/factsheet/[id]/v2/TimeSeriesChart.tsx:292`. The 288 UI-SPEC section S5 (`288-UI-SPEC.md`, "S5 — Basis-change markers (FX-07, P-7)") lists three rules and says "dates **added by Phase 296 (FX-07)**; each date is the first day the new rule applies"; none is a Bybit rule.

**Recommendation (no migration): one `allocator_equity_derived` row, `kind = 'basis_change:bybit_btc_in_anchor'`, payload `{"rule": "bybit_btc_in_anchor", "from_mark_day": "<ISO day>"}`, written once, first date kept.**
- Why this carrier: `allocator_equity_derived.kind` has no CHECK ("Add a new family = INSERT a new row; no ALTER TABLE", `20260717233529_allocator_equity_derived_surface.sql` column comment; `_record_nav_mark_refusal`'s docstring says the same: "The `kind` column has no CHECK, so this family needs no migration"). It is owner-SELECT, service-role write, exported whole by the GDPR manifest (`allocator_equity_derived: "kind"` order key), and a recorded dated seam in this very table has precedent: `snapshot_rebuild_boundary` "Records the seam as one allocator_equity_derived row ... payload {boundary_date: YYYY-MM-DD}" (`20261028120000_replace_allocator_equity_snapshots_window.sql`, "an earlier recorded seam is kept"). A constant cannot carry the date (it is the first real night), and a TypeScript constant would be hand-copied.
- Writer: `_record_basis_change_once(supabase, allocator_id, rule, day)` modelled on `_record_nav_mark_refusal` (`job_worker.py:5505`): `upsert(..., on_conflict="allocator_id,kind", ignore_duplicates=True)` so the first writer's date stays; never raises; counts and tokens only in logs. Call it from `_write_nav_mark_for_this_derive` right after `write_nav_mark` succeeds for `venue == "bybit"`, with `_stored.mark_day`. The W3 path (a mark already stored) does not call it.
- Readers: nothing enumerates `kind` values on the TypeScript side (the `src/` grep for `allocator_equity_derived` shows kind-specific reads, the GDPR table-level export and the key-delete tests, none a closed list), so a new family is inert until Phase 296 reads it. The row is not tied to a key id, so it survives a key delete (P-10 keeps the history).
- Zero-code fallback (if the founder prefers no row): the records PR writes the date into Phase 296's list from the section-5 read. It works only while someone transcribes the date; it is weaker than the row for exactly the reason FX-07 exists. Not recommended.

**Exact ROADMAP text to add to Phase 296** (hygiene rules 6d and 6e: no heading inside the phase section, no unchecked bullet that names another phase as `Phase N`; these are edits of existing prose and one field line, not bullets). Goal sentence, replace `(the AUM basis in 289, the EUR and BTC conversion in 291)` with `(the AUM basis in 289, the EUR and BTC conversion in 291, and the Bybit rule from 301 that counts a held BTC balance in the key's wallet at the stored daily BTC close and states its open profit without Bybit's collateral haircut)`. Success criterion 2, replace with (one line):

```text
2. The book shows a dated basis-change marker for the AUM basis, for the EUR and BTC conversion rules, and for the Bybit BTC-in-anchor rule, each naming the date its rule applies from, while past days keep their stored values. The Bybit date is read from the allocator's allocator_equity_derived row of kind basis_change:bybit_btc_in_anchor (from_mark_day, written by 301); the rule applies only to an allocation that holds a Bybit key. (FX-07)
```

Depends-on line: append `, Phase 301` (the date arrives from 301's records). The approved 288 UI-SPEC S5 table needs a fourth rule row, "Bybit BTC in the key's wallet at the stored daily BTC close, open profit without the collateral haircut | 301 | it holds a Bybit key"; that amendment belongs to 296's plan, not to 301's records PR. The 301 ROADMAP section itself gets its own plan rows and Progress line from the records PR (`Plans: 0/1` becomes `0/5`, plan 01 ticked, plans 02 to 05 listed as bullets that do not name another phase).

### 5. SC-3, and what to read on PROD (read-only; all queries UNRUN in this session)

**Rules for every read** (CLAUDE.md "Which database am I on?", memory "PROD reads via MCP only"): Supabase MCP, ONE query per call, never chained; the marker query first, and continue only if it names PRODUCTION; no write; the key is selected in SQL by predicate and its id is never selected, printed or written into a file. The 287 key label `id-17-BYBIT-1` is a research alias (book ordinal from a sealed `labels.json` + venue + order by `created_at`), not a database column, so the queries select "the live Bybit key" with the same predicate as the runbook's mark-refusal readout and a count guard (`live_bybit_keys` must be 1, otherwise stop).

```sql
-- Q0 marker (first, every time)
SELECT shobj_description(oid, 'pg_database') AS which_database
  FROM pg_database WHERE datname = current_database();
```

Shared prefix of Q1 to Q5 (written once; each query repeats it): 
`WITH live AS (SELECT ak.id, ak.user_id FROM public.api_keys ak WHERE ak.exchange = 'bybit' AND ak.is_active AND ak.disconnected_at IS NULL AND ak.sync_status IS DISTINCT FROM 'revoked')`

```sql
-- Q1 the marks: the new mark exists, its open profit is no longer haircut-sized
<live prefix>
SELECT (SELECT count(*) FROM live) AS live_bybit_keys,
       m.mark_day::text AS mark_day,
       to_char(m.marked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS marked_at,
       m.nav_usd, m.open_pnl_usd,
       round(m.open_pnl_usd / NULLIF(m.nav_usd, 0), 4) AS open_share,
       m.nav_usd - m.open_pnl_usd AS wallet_usd
  FROM live l JOIN public.api_key_nav_marks m ON m.api_key_id = l.id
 WHERE m.mark_day >= DATE '2026-11-25' ORDER BY m.mark_day;
```
Expect: rows through 2026-11-29, then ONE new row whose `mark_day` is the change day (no rows between). `open_share` near the venue's `totalPerpUPL / totalEquity` (0.0562 on 2026-12-20; the pre-fix formula would read about 0.0715 on a day with the same book). `wallet_usd` is the unweighted wallet.

```sql
-- Q2 the refusal row is gone (deleted on a stored mark, not left stale)
<live prefix>
SELECT aed.payload ->> 'token' AS token, aed.payload ->> 'first_seen_day' AS first_seen_day,
       aed.payload ->> 'last_seen_day' AS last_seen_day
  FROM live l JOIN public.allocator_equity_derived aed
    ON aed.allocator_id = l.user_id AND aed.kind = 'nav_mark_refusal:' || l.id::text;
```
Expect zero rows. `_clear_nav_mark_refusal` deletes the row when a derive stores or finds the day's mark (`job_worker.py:5571`). A row present with `last_seen_day` equal to the deploy night's label names the surviving cause by token: `wallet_basis_mismatch` (composition or drift), `wallet_unpriced` (BTC close missing past the cutoff), `uta_wallet_mismatch` (a real price disagreement), `uta_totals_unreadable` (a coin row failed the guards).

```sql
-- Q3 per-key proof of "no carry": key_inputs, plus the marker row
<live prefix>
SELECT e.payload -> 'nav_mark' ->> 'mark_day' AS nav_mark_mark_day,
       e.payload ->> 'anchor_usd' AS anchor_usd, e.payload ->> 'anchor_asof' AS anchor_asof,
       e.payload ->> 'anchor_null_reason' AS anchor_null_reason,
       e.payload ->> 'nav_mark_refusal' AS nav_mark_refusal,
       e.payload ->> 'marks_trailing_since' AS marks_trailing_since,
       e.payload -> 'mark_gap_days' AS mark_gap_days,
       (SELECT b.payload ->> 'from_mark_day' FROM public.allocator_equity_derived b
         WHERE b.allocator_id = l.user_id AND b.kind = 'basis_change:bybit_btc_in_anchor') AS rule_from_mark_day
  FROM live l JOIN public.allocator_equity_derived e
    ON e.allocator_id = l.user_id AND e.kind = 'key_inputs:' || l.id::text;
```
Expect `nav_mark_mark_day` = the latest closed day, `marks_trailing_since` NULL, `nav_mark_refusal` NULL, `anchor_usd` = that mark's `nav_usd`, `mark_gap_days` listing 2026-11-30 .. (change day − 1), `rule_from_mark_day` = the change day. (The book-level `stale_mark_carry` is a compose result for ANY key whose series ends before the union's last day; it is not per key. The per-key proof is this row; the book-level reading is Q4.)

```sql
-- Q4 book level: the curve no longer carries stale_mark_carry from this key
<live prefix>
SELECT d.payload -> 'degrade_reasons' AS degrade_reasons,
       d.payload #>> '{curve,-1,date}' AS last_curve_date,
       to_char(d.computed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS computed_at
  FROM live l JOIN public.allocator_equity_derived d
    ON d.allocator_id = l.user_id AND d.kind = 'equity_curve';
```
(`#>> '{curve,-1,date}'` is the last array element; if the payload shape differs, `jsonb_array_length(payload -> 'curve')` and the 287 `q:` blocks for `equity_curve` are the reference.) Expect `degrade_reasons` without `stale_mark_carry`, or, if it is still present, that another key is the carrier: compare the key's last stored day in `key_inputs` (Q3) with `last_curve_date`.

```sql
-- Q5 SC-3: the anchor's holdings counterpart at the latest asof (the 287 holdings definition)
<live prefix>
, latest AS (SELECT h.api_key_id, max(h.asof) AS asof FROM public.allocator_holdings h JOIN live l ON l.id = h.api_key_id GROUP BY 1)
SELECT l2.asof::text AS asof,
       sum(h.value_usd) FILTER (WHERE h.holding_type = 'spot') AS spot_value_usd,
       sum(h.unrealized_pnl_usd) FILTER (WHERE h.holding_type = 'derivative') AS derivative_pnl_usd,
       COALESCE(sum(h.value_usd) FILTER (WHERE h.holding_type = 'spot'), 0)
         + COALESCE(sum(h.unrealized_pnl_usd) FILTER (WHERE h.holding_type = 'derivative'), 0) AS holdings_contribution_usd,
       to_char(max(h.updated_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS newest_updated_at
  FROM latest l2 JOIN public.allocator_holdings h ON h.api_key_id = l2.api_key_id AND h.asof = l2.asof
 GROUP BY l2.asof;
```
`holdings_contribution_usd` is the 287 definition (`287-CAPTURE-PROTOCOL.md` block `q:holdings`: spot `value_usd` plus derivative `unrealized_pnl_usd`). **How to record the difference with its cause:** the anchor is the new mark's `nav_usd` (Q1) and the contribution is Q5; the 287 gap ([withheld]) was an anchor that was a mark 20 days old against a fresh holdings read, so the expected cause after the fix is only (i) the read-time offset between the mark (about 00:16Z, or later after a deferral) and the holdings poll (about 01:09Z on 2026-12-20, `287-BASELINE.md`), and (ii) the ticker-versus-index pricing basis (0.07% per coin, probe). A residual larger than about 0.5% of the anchor is not explained by those two and is a finding to route, not to accept.

**When to read.** After the deploy, the next nightly mark and its compose, and after the deferral cutoff: the fix must be deployed before 00:00Z of day D+1 for the mark of mark day D; the nightly writes it from about 00:16Z to 00:45Z, or after a 15-minute deferral loop at the latest by 06:00Z; the holdings poll follows. Read Q1 to Q5 from 07:00Z on D+1. Do not merge anything between 00:00Z and 01:45Z (the runbook's "Merge and deploy hold").

**Pre-ship reads (close the two open assumptions before plan 02 executes; also UNRUN):**
```sql
-- P1 no stored mark can carry a haircut: the key held stable coins only through 2026-11-30 (A-F5)
<live prefix>
SELECT h.symbol, min(h.asof)::text AS first_asof, max(h.asof)::text AS last_asof, count(*) AS rows_n
  FROM live l JOIN public.allocator_holdings h ON h.api_key_id = l.id
 WHERE h.holding_type = 'spot' AND h.asof <= DATE '2026-11-30' GROUP BY h.symbol ORDER BY h.symbol;
-- P2 how far the stored close sits from the price the holdings poll used (D-04 drift, A-F3), per day since BTC entered
<live prefix>
SELECT h.asof::text AS asof, round((h.raw_payload ->> 'mark_price')::numeric / b.close_price - 1, 4) AS poll_price_vs_close
  FROM live l JOIN public.allocator_holdings h ON h.api_key_id = l.id AND h.symbol = 'BTC' AND h.holding_type = 'spot'
  JOIN public.benchmark_prices b ON b.symbol = 'BTC' AND b.date = h.asof - 1
 WHERE h.asof >= DATE '2026-12-01' ORDER BY h.asof;
-- P3 when the marks were read (the live schedule), last 30 days
<live prefix>
SELECT m.mark_day::text, to_char(m.marked_at AT TIME ZONE 'UTC', 'HH24:MI') AS read_hhmm
  FROM live l JOIN public.api_key_nav_marks m ON m.api_key_id = l.id ORDER BY m.mark_day DESC LIMIT 30;
```
(Column facts used: `benchmark_prices(date, symbol, close_price)` `[VERIFIED: 20260405093623_indexes_and_benchmark.sql]`; `allocator_holdings` columns and the raw payload keys `asset`, `total`, `mark_price` `[CITED: 287-RESEARCH.md data model]`; `api_keys.exchange/is_active/disconnected_at/sync_status` as in the runbook readout.)

### 6. Can ONE run re-measure the result?

**Yes: the next nightly mark is the measurement, and a refused night is a second measurement at no cost** (unlike the probe, no founder approval and no start-command change are involved). Pass condition for SC-2: Q1 shows a row at the change day, Q2 returns no row, Q3 shows `marks_trailing_since` NULL and `rule_from_mark_day` set, Q4 shows no `stale_mark_carry` attributable to this key. What can still make the first night fail, by token (a token refusal is named, stores no mark and is retried the next night): `wallet_unpriced` (the BTC close still missing at 06:00Z; the refusal row is recorded and the derive completes, P-9), `wallet_basis_mismatch` (a material non-BTC non-stable coin, or the BTC quantity moved between the anchor read and the mark read), `uta_totals_unreadable` (a coin row failed a guard), `uta_wallet_mismatch` (a real price disagreement). A deferred night shows no mark until the loop ends; do not read before 07:00Z. Two outcomes record NO refusal row: a deferral, and a transient FAILED for an unreadable store (the BTC store could not be read). If the old `uta_wallet_mismatch` row is still there with a `last_seen_day` OLDER than the deploy night, no refusal was recorded that night; read the job state (`compute_jobs`, kind `derive_broker_dailies`, the key's row) instead of the row. SC-3 additionally needs Q5 once the holdings poll of the same day has run.

### 7. Plan shape (plans run one after another, disk is tight; NO migration in any plan)

| Plan | Wave | Autonomous | Content | `files_modified` |
|---|---|---|---|---|
| 301-02 | 1 | yes | cause fix and open profit: `_bybit_coin_level_wallet` helper, comparator swap, `(TE, TE − W_u, W_cmp)`, `btc_close` keyword on `_read_bybit_uta_mark` and `read_marked_equity_usd`, docstring amendments; fixtures made coherent; delete `scripts/utamark_probe.py` and `tests/test_utamark_probe.py` (their gate-replay arms assert the pre-fix refusal and go RED) | `services/equity_reconstruction.py`, `tests/test_nav_marks_bybit_uta.py`, `tests/test_nav_marks_l4_read.py` (fixture helper `_bybit` only), `tests/test_price_rule.py`, `tests/test_bybit_first_mark_freeze.py` (if its fakes need the coin fields), `scripts/utamark_probe.py` (delete), `tests/test_utamark_probe.py` (delete) |
| 301-03 | 2 | yes | Q2 anchor reader: sibling reader and the factored stable loop in `exchange.py`; optional reader keyword on `fetch_account_equity_and_upnl_usd`; the pin changes of 3.7 | `services/exchange.py`, `tests/test_upnl_venues.py`, `tests/test_nav_marks_l4_read.py` (the dry-run rows and docstring), `tests/test_exchange.py` only if a Bybit arm assertion moves |
| 301-04 | 3 | yes | derive wiring: BTC close reader, land-then-defer, transient FAILED states, pass `btc_close` to the mark read, `_record_basis_change_once`; one new test file for the derive paths | `services/job_worker.py`, `tests/test_bybit_btc_anchor_derive.py` (new), `tests/test_nav_marks_l4_read.py` (`_derive` harness patches, if needed) |
| 301-05 | 4 | no (post-deploy, read-only PROD) | SC-2 and SC-3 evidence: Q1 to Q5 results, the change day, the difference with its cause, the ROADMAP 296 text, STATE; the records PR (no code, never in the ship PR) | `.planning/phases/301-*/301-VERIFICATION.md`, `.planning/ROADMAP.md`, `.planning/STATE.md` |

`tests/test_nav_marks_l4_read.py` appears in 02, 03 and 04, so they cannot run in parallel (they are sequential anyway). Plans 02 to 04 ship as ONE PR (Q2 is one-way for this key and plan 02 alone changes nothing a night can observe: the gate would pass and D-04 would refuse the same night as `wallet_basis_mismatch`); CHANGELOG entry per the repo's discipline (enumerate commits, unified entry, `### Fixed`, `### Changed`, `### Removed` for the probe, `### Tests`, `### Root cause`; name that a never-marked Bybit key's derived history re-rolls once); the ship branch changes nothing under `.planning`. Plan 05 is the records PR after the first good night. Keep each code plan to 2 or 3 tasks: the largest risk is plan 04 (the derive is a 22 000-line module; edit it by symbol, with the tests' real-wallet-read patch `_REAL_WALLET_READ` in view).

### Standard Stack (fix plans)

Nothing is installed. `ccxt==4.5.89` stays `[VERIFIED: analytics-service/requirements.txt:33, per plan 01 research]`; the installed 4.5.85 `parse_balance` is byte-identical (plan 01 research). Reuse, never copy: `_finite_float`, `_price_wallet_totals`, `_drop_bybit_dust_unpriced`, `read_btc_closes`, `price_live_balance`, `latest_completed_close_day`, `_land_latest_switch_close`, `_defer_switch_close`, `_switch_close_cutoff`, `_record_nav_mark_refusal`'s shape, `is_stable_value`.

### Don't Hand-Roll

| Problem | Don't build | Use instead |
|---|---|---|
| Rebuilding Bybit's collateral weighting | a tier-band engine | the coin rows' own `usdValue / equity` (candidate A) |
| A BTC price source for the anchor | a ticker or a new close reader | `read_btc_closes()` + `price_live_balance(..., "BTC", ...)` |
| Waiting for the close | a sleep loop or a retry counter | `_land_latest_switch_close` + `_defer_switch_close` + `_switch_close_cutoff` |
| The dated marker | a constant, a new table, a migration | an `allocator_equity_derived` row (first date kept) |
| A wider tolerance for D-04 | a new constant | one BTC price on both sides |

### Common Pitfalls (fix)

1. **Fixtures without `equity`/`usdValue`/`walletBalance`.** `_bybit` (`test_nav_marks_l4_read.py:179`) and `_item` (`test_nav_marks_bybit_uta.py:74`) lack them; every Bybit gate test becomes `uta_totals_unreadable` until fixed. Build the coin rows from one helper so `equity = walletBalance + unrealisedPnl`, `usdValue = equity × price`, `Σ usdValue = totalEquity`.
2. **Ladder order.** `wallet_unpriced` must still precede the new comparison (`tests/test_price_rule.py:352-374`).
3. **D-04 as a drift gate** (3.6) and **the close not stored yet** (3.5): both are new ways to refuse a night by a cause nobody measured. Plan 04's tests must drive the five outcomes of G7: close present; close missing then landed in the same run; missing before the cutoff (deferred, nothing written); missing at or after the cutoff (derive completes, `wallet_unpriced` refusal row, no `balance_error`); store unreadable (the only transient FAILED).
4. **`balance_error` is not a neutral state** (it feeds `combine_realized_and_funding` and the key_inputs ladder). Never use it for a missing close.
5. **The probe's tests pin the old gate.** `tests/test_utamark_probe.py` expects `("collateral_ratio_haircut", "uta_wallet_mismatch")` from the real gate replay (`:474`, `:501`..) and `scripts/utamark_probe.py` `gate_replay_consistent` re-derives the old formula (`:833-841`). Delete both in plan 02 (nothing imports them; the result file stays as the record).
6. **`token=` in a log key** is redacted by the scrubber (Phase 300). Use `reason=`.
7. **`test_ccxt_implicit_contract.py` scans `scripts/` and `tests/`** for ccxt implicit names: new fakes must use real names (`privateGetV5AccountInfo`, ...) and no prefix-filter strings (plan 01 research, Pitfall 4).
8. **Never write a mark backwards, and never use `ON CONFLICT DO UPDATE` on `api_key_nav_marks`** (the grant is INSERT-only by design).
9. **`plan-anchor-verify`** re-resolves every `file:line` a pending PLAN.md asserts; the line numbers in this section are at `8f887d220`.
10. **Records PR vs ship PR.** The ship branch must not touch `.planning` (memory "ship-planning-guard"; #1020 reverted #1019); the ROADMAP and STATE edits go in the records PR after the first good night. ROADMAP edits must pass hygiene rules 6d and 6e (see section 4) and STATE rule 7 (one line per field).
11. **No CI-skip token in any commit or PR text** (CLAUDE.md "CI gate integrity"), and no credential-shaped fixture literal in CHANGELOG prose (gitleaks scans the squash commit).
12. **If a migration ever appears** (none is planned): `scripts/lint-migration-data-dependence.mjs` refuses a new data-reading `DO`-block guard with no opt-out; `scripts/lint-migration-role-switch.mjs` refuses a role switch followed by anything but GRANT/REVOKE and refuses `GRANT <role> TO CURRENT_USER`; `scripts/check-baseline-currency.mjs` needs the dump and `supabase/schema/baseline-carried-migrations.txt` regenerated in the same commit (an un-carried migration reads as a green `awaiting-redump` row, Phase 279); `sql-gate-lint`, `sql-mutation` (floors in `scripts/mutation-floors.mjs`, read by symbol) and the PROD auto-apply after `apply-test` mean migration-reviewer and rls-policy-auditor must be clean BEFORE merge, and it ships as its own PR first. Not needed here: the marker row uses an existing table and an unconstrained `kind`.

### Code Examples (shape only; every identifier is new unless it appears above)

```python
# services/equity_reconstruction.py — candidate A. Source of the fields: the published wallet-balance
# page (quoted above); the equity-based meaning of usdValue is the probe's measurement (A-F1).
class _CoinWallet(NamedTuple):
    wallet_usd: float      # Σ walletBalance × usdValue / equity, Bybit's own coin prices
    btc_leg_usd: float     # the BTC part of wallet_usd
    btc_qty: float
    usd_sum: float         # Σ usdValue, must equal totalEquity

def _bybit_coin_level_wallet(coins: list[Any]) -> _CoinWallet | None:
    wallet = btc_leg = btc_qty = usd_sum = 0.0
    for c in coins:
        if not isinstance(c, dict):
            return None
        q, e, u = (_finite_float(c.get(k)) for k in ("walletBalance", "equity", "usdValue"))
        if q is None or e is None or u is None:
            return None
        usd_sum += u
        if q == 0.0:
            continue
        if e == 0.0:            # price u/e undefined: refuse by name, never guess
            return None
        leg = q * (u / e)
        wallet += leg
        if str(c.get("coin")).upper() == "BTC":
            btc_leg += leg
            btc_qty += q
    return _CoinWallet(wallet, btc_leg, btc_qty, usd_sum)

# in _read_bybit_uta_mark, after the wallet_unpriced judgement and replacing the TWB comparison:
cw = _bybit_coin_level_wallet(coins)
tol = lambda x: max(_BYBIT_UPNL_TOLERANCE_USD, _BYBIT_UPNL_TOLERANCE_REL * abs(x))
if cw is None or abs(cw.usd_sum - total_equity) > tol(total_equity):
    return "uta_totals_unreadable"
if abs(cw.wallet_usd - our_wallet) > tol(our_wallet):
    return "uta_wallet_mismatch"                       # unchanged tolerance, unchanged token
if cw.btc_qty != 0.0:
    if btc_close is None:
        return "wallet_unpriced"
    comparator = cw.wallet_usd - cw.btc_leg_usd + cw.btc_qty * btc_close
else:
    comparator = cw.wallet_usd
return total_equity, total_equity - cw.wallet_usd, comparator
```

```python
# services/exchange.py — the anchor's sibling reader (shape): one fetch_balance, no ticker.
async def fetch_bybit_anchor_with_btc(exchange, close_reader) -> tuple[float | None, bool]:
    # stable sum and q_btc from the SAME balance["total"]; a BTC qty that is None or not finite
    # is (None, True), exactly like a stable one; close_reader() is awaited ONLY if q_btc != 0.
    ...
    return (stable_sum + q_btc * close if stable_sum + q_btc * close > 0 else None), False
```

```python
# services/job_worker.py — shape of the sentence the derive needs (names are the planner's).
# `source` is built before the anchor read and handed to it as the optional close reader.
equity, balance_error, open_unrealized_usd, upnl_unreadable = await asyncio.wait_for(
    fetch_account_equity_and_upnl_usd(ctx.exchange, venue, btc_close_reader=source.get if venue == "bybit" else None),
    timeout=_BROKER_CRAWL_TIMEOUT_S,
)
if venue == "bybit" and source.state == "unreadable":      # an outage is not an absence
    return DispatchResult(outcome=DispatchOutcome.FAILED, error_message=_BYBIT_BTC_CLOSES_UNREADABLE_MESSAGE, error_kind="transient")
if venue == "bybit" and source.state == "missing" and _utc_now() < _switch_close_cutoff(day) \
        and not <a mark is already stored for the closed day>:
    return await _defer_switch_close(ctx.supabase, job)    # nothing written yet
# "missing" past the cutoff, "ok" and "unused" continue: the mark read gets btc_close=source.value
```

### Assumptions Log (fix research)

| # | Claim | Section | Risk if wrong |
|---|-------|---------|---------------|
| A-F1 | `usdValue` is the coin's EQUITY valued at Bybit's USD index (unweighted) for every coin, key and day; measured for two coins on one key on one day (`usd_sum_vs_total_equity -6.59e-14`, `basis_dev_btc -0.000682`) | 1, 2 | `W_u` and the open profit are wrong; the completeness guard turns most such days into `uta_totals_unreadable`, a named refusal, never a silent wrong mark |
| A-F2 | A coin with `walletBalance != 0` and `equity == 0` does not occur in practice (borrow is refused earlier) | 1 | The key refuses as `uta_totals_unreadable` that night |
| A-F3 | D-04 drift estimate: BTC share about 0.81 `[CITED: CONTEXT [withheld] / [withheld]]`, 0.5% tolerance, BTC one-day volatility about 2.4% (45% annualised) gives `σ(16 min) ≈ 0.25%`, `σ(3 h) ≈ 0.9%`; so without the one-price comparator roughly 1 to 3% of nights at a 00:16Z read and about half the nights after a three-hour deferral would refuse. These are my arithmetic on an assumed volatility, not measurements | 3.6 | If the true spread is smaller the comparator is still harmless; if larger it was necessary. P2 measures it |
| A-F4 | The close-arrival distribution of Phase 270 (30 nights ending 2026-12-07) still holds, and the derive reads at about 00:16Z to 00:45Z | 3.5 | The wait loop is rarely or always taken; behaviour is the same, only the frequency differs. P3 re-measures the read time |
| A-F5 | No stored mark's open profit carries a material haircut. Bounded by the old gate (`|TWB − ours| ≤ max($1, 0.5%)` on every stored mark, so a 2% haircut needs BTC above a quarter of the wallet) and by CONTEXT's USDT-only holdings through asof 2026-11-30; the collateral ratio of the stable coin held is not read from Bybit | 3.4 | A past mark's open profit would be off by up to 0.5% of its wallet and cannot be rewritten (P-7); it would be named in the marker text. P1 is confirmation only |
| A-F6 | Bybit's tier bands apply marginally across bands (only candidate B depends on it; the probe validated one band) | 1 | None for the recommended design |
| A-F7 | Phase 296 will read the marker row (nothing reads it today) | 4 | The row is inert; the date is still in the records |
| A-F8 | Only the key-mode and strategy-mode derive at `job_worker.py:11519` needs the BTC leg; the stitch composite member (`:16678`) can keep the stable-only anchor | 3.1 | A Bybit composite member holding BTC keeps today's anchor basis (no marks there); route if one exists |

### Open Questions (RESOLVED)

1. **Which comparison replaces `totalWalletBalance` vs our wallet?** **RESOLVED:** candidate A (our wallet vs Bybit's coin-level `Σ walletBalance × usdValue/equity`), tolerance and token unchanged, plus the `Σ usdValue ≈ totalEquity` completeness guard. Zero new venue calls; B costs one public call per key per night and an unverified band rule; C breaks accounts holding options.
2. **Open profit against which wallet?** **RESOLVED:** Bybit's coin-level `W_u` (same price basis as `totalEquity`, and it is what `nav − open_pnl` is read as downstream).
3. **How does D-04 stay a composition check once BTC is priced at the stored close?** **RESOLVED:** the mark read receives the same `btc_close` and returns the comparator wallet with its BTC leg restated at it; `build_mark_read` is not edited; no tolerance changes.
4. **What if the stored close is not there?** **RESOLVED (contract in 3.5):** the reader asks the benchmark writer once and re-reads inside the first call; still missing before 06:00Z defers 15 minutes (nothing written; skipped when the day is already marked); still missing at or after 06:00Z the derive COMPLETES, the mark read returns `wallet_unpriced`, no mark is stored and the refusal row names it (NAVMTM L3, P-9, the MT5 `native_unpriced` precedent); an unreadable store (not an absence) is the only transient FAILED; never `balance_error`; the anchor returns today's stable-only value with `balance_error = False` when it holds BTC and has no close.
5. **Where is the change day recorded?** **RESOLVED:** an `allocator_equity_derived` row, `kind = 'basis_change:bybit_btc_in_anchor'`, `{rule, from_mark_day}`, first date kept, no migration; the records PR adds the rule to Phase 296's goal, SC-2 and Depends-on (text in section 4).
6. **Do the stitch composite member and `scripts/bybit_reconcile.py` change?** **RESOLVED:** no (surgical: the composite has no marks and no D-04; the script is a manual mirror). Both keep today's stable-only anchor through the unchanged default; record the divergence in the plan SUMMARY.
7. **What happens to the probe?** **RESOLVED:** delete `scripts/utamark_probe.py` and `tests/test_utamark_probe.py` in plan 02; `301-PROBE-RESULT.md` remains the record.
8. **Other non-stable coins (ETH, ...)?** **RESOLVED:** out of the anchor (Q2 says BTC); a material one makes D-04 refuse by name, which is "a basis that truly diverges".
9. **Does any plan need a migration?** **RESOLVED:** none.
10. **Is the founder's Q2 still the right call given Phase 300?** **RESOLVED:** it binds (CONTEXT Q2, one-way). Finding for 289: after Phase 300 the live anchor only gates D-04 for a marked key, so the anchor change is cheap for id-17 and valuable for a never-marked key.
11. **Residual unknowns that execution closes, not research:** A-F3 (P2), A-F4 (P3), A-F5 (P1). Each has a named read above (section 5). **Owner: the main session, through the Supabase MCP, BEFORE plan 02 executes** (not plan 05, which runs after the deploy): P2 and P3 size the close wait and the comparator and cost nothing to run early. If P2 shows a spread far above the one-price comparator's need, nothing changes; if P1 shows a non-stable coin before 2026-11-30, the marker text must say that earlier marks carry a haircut. All three are UNRUN as of this research.

### Validation Architecture (fix plans)

| Property | Value |
|----------|-------|
| Framework | pytest, `asyncio_mode = auto`, `pythonpath = .` (`analytics-service/pytest.ini`), run ONLY from `analytics-service/` |
| Interpreter | the main checkout's venv (`<main-checkout>/analytics-service/.venv/bin/python`) with the cwd at the worktree's `analytics-service/`; never `pip install` into it |
| Baseline measured this session | `tests/test_nav_marks_bybit_uta.py tests/test_nav_marks_l4_read.py tests/test_upnl_venues.py tests/test_bybit_first_mark_freeze.py tests/test_utamark_probe.py`: **273 passed in 32.7 s** |
| Quick run | `cd analytics-service && <venv-python> -m pytest tests/test_nav_marks_bybit_uta.py tests/test_nav_marks_l4_read.py tests/test_upnl_venues.py tests/test_bybit_first_mark_freeze.py tests/test_price_rule.py -q -p no:cacheprovider` |
| Wider run (per wave) | add `tests/test_exchange.py tests/test_nav_marks_writer.py tests/test_nav_marks_derive_apply.py tests/test_derive_broker_dailies_dualmode.py tests/test_job_worker.py tests/test_job_worker_flipretry.py tests/test_stitch_composite_job.py tests/test_nav_marks_composite.py tests/test_nav_marks_option_value.py tests/test_ccxt_implicit_contract.py --deselect tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin` |
| Static (CI gate, run before every push) | `cd analytics-service && <venv-python> -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (baseline this session: `Success: no issues found in 153 source files`, about 9 s) |
| CI pytest | `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` (plan 01 research; coverage excludes `scripts/`) |

**Money-math oracles must be independent invariants** (memory rule): every expected number is a hand-typed literal with its arithmetic beside it, or a venue-reported aggregate the code under test does not compute: `open_pnl ≈ totalPerpUPL` (no options), `Σ usdValue ≈ totalEquity`, `nav − open_pnl = Σ walletBalance × price` typed out, `anchor = S + q × close` typed out. Never `assert f(x) == f(x)`.

**PROOF-01 gates (neuter, named first-RED arm, restore from a byte backup with `cp` back and `cmp`, then GREEN; record neuter edit, command, RED line, GREEN line verbatim in the plan SUMMARY):**

| # | Gate | Test arm (name to create) | Neuter | Must go RED first |
|---|------|---------------------------|--------|-------------------|
| G1 | the cause fix: a haircut-shaped real response marks | `test_a_haircut_totalwalletbalance_no_longer_refuses` (fixture built like the id-17 reading: `totalWalletBalance` weighted, coin rows unweighted) | revert the comparator to `abs(total_wallet - our_wallet)` | this arm (it returns `uta_wallet_mismatch` on pre-fix code) |
| G2 | a REAL mismatch still refuses by name | `test_a_real_price_disagreement_still_refuses_by_name` (a coin whose `usdValue/equity` is 5% from our ticker; the unweighted wallet disagrees beyond 0.5%) | replace the comparison by `False`, and separately widen the tolerance to 10% | this arm, before G1 (the property "no tolerance widened" is exactly this arm failing under the widened constant) |
| G3 | open profit | `test_open_profit_equals_total_perp_upl_not_the_haircut_gap` (independent oracle) | revert to `total_equity - total_wallet` | this arm |
| G4 | guards | `test_a_coin_row_that_does_not_sum_to_total_equity_is_unreadable`, `test_a_coin_with_wallet_and_zero_equity_is_unreadable` | drop each guard | the matching arm |
| G5 | the anchor counts BTC at the stored close and only BTC | `test_btc_counts_in_the_bybit_anchor_at_the_stored_close`, `test_eth_stays_out_of_the_anchor`, `test_a_garbled_btc_quantity_is_unreadable`, `test_without_a_reader_the_anchor_is_unchanged` | make the reader price at the ticker; drop the BTC term; make the garbled arm skip | `test_btc_counts_...` |
| G6 | D-04 composition check | `test_btc_priced_at_one_price_on_both_sides_marks_through_a_move` (BTC 0.8% off the close, must mark), `test_a_material_eth_balance_still_refuses_wallet_basis_mismatch`, `test_binance_with_btc_still_refuses_wallet_basis_mismatch` | return `W_u` unrestated as the third element | the first arm (the move refuses) |
| G7 | the close wait and its three outcomes | `test_a_close_the_writer_lands_marks_in_the_same_run`, `test_a_missing_close_before_the_cutoff_defers_and_writes_nothing`, `test_a_missing_close_at_the_cutoff_completes_and_refuses_wallet_unpriced_with_the_row` (derive DONE, no mark, refusal row token `wallet_unpriced`, `equity` equal to the stable-only sum, `balance_error` False), `test_an_already_marked_day_never_defers`, `test_an_unreadable_close_store_is_transient_failed_and_not_balance_error` | make the at-cutoff arm return `balance_error`, and separately make the missing arm FAIL the derive | the at-cutoff arm (a FAILED derive records no row), then the unreadable arm |
| G8 | write-once and no backfill | the existing `FakeDb` arms in `tests/test_nav_marks_writer.py` plus `test_the_first_mark_after_the_fix_leaves_the_stored_marks_untouched` | make the writer upsert with update | the new arm |
| G9 | marker | `test_the_basis_change_row_is_written_once_and_keeps_its_first_day`, `test_a_refused_mark_writes_no_marker` | use `ignore_duplicates=False` | the first arm |
| G10 | Phase 300 invariance | the existing `tests/test_bybit_first_mark_freeze.py` arms plus one with a first mark holding BTC: base = `nav − open_pnl` = `W_u` | revert the open profit | the new arm |

**Wave 0 gaps:** `tests/test_bybit_btc_anchor_derive.py` (new, plan 04); the shared coin-row helper (plan 02, used by plans 03 and 04); no framework install.

### Security Domain (fix)

`security_enforcement` is absent in `.planning/config.json` (treated as enabled). Applicable ASVS: V5 input validation (every venue field through `_finite_float`, a division only after a zero check, a guard before any price is derived); V7 logging (counts, closed tokens and ISO days only; no amount, coin symbol, key id or venue message in a log line, T-13; no `token=` key); V4/V8 data (a new `allocator_equity_derived` row is owner-SELECT, service-role write, no key id inside, no amount inside); V2 (the key stays decrypted only in the worker; no new credential path). Threats: a hostile or garbled wallet response (NaN, strings, a missing row) must end in a named refusal, never an exception that fails the derive (existing arms catch and tokenise); a wrong stored close would misprice the anchor and is bounded by D-04's composition check and by the exact-day lookup (`price_live_balance` never uses another day).

### Sources (fix research)

**Primary (opened with `Read` this session):** `301-CONTEXT.md`, `301-PROBE-RESULT.md`, plan 01 `301-RESEARCH.md`, `.planning/REQUIREMENTS.md` (P-3, P-7, P-9, P-12, P-13, P-14, FX-07, PROOF-01 lines), `.planning/ROADMAP.md` (Phase 296, Phase 301), `288-UI-SPEC.md` S5, `287-CAPTURE-PROTOCOL.md` (`q:holdings`, `q:anchors`, label rule), `analytics-service/services/equity_reconstruction.py` (`:425-560`, `:560-975`, `:1138-1245`), `services/nav_marks.py` (`:1-520`), `services/exchange.py` (`:4230-4420`, `:4520-4620`), `services/job_worker.py` (`:5505-5590`, `:5700-5830`, `:6819-7080`, `:8660-8900`, `:11150-11200`, `:11440-11700`, `:12030-12100`, `:12150-12560`, `:13235-13420`, `:13625-13660`, `:16640-16700`), `services/native_to_usd.py`, `services/benchmark.py` (`:520-640`), `services/nav_marks_apply.py` (`:1-200`), `services/allocator_positions.py` (`:1360-1440`), `tests/test_upnl_venues.py`, `tests/test_nav_marks_l4_read.py`, `tests/test_nav_marks_bybit_uta.py`, `supabase/migrations/20261029120000_api_key_nav_marks.sql`, `vercel.json`, `docs/runbooks/navmtm-chain-move-go-live.md`, `scripts/check-planning-hygiene.ts` (rules 6d, 6e, 7 messages).
**Secondary:** the published Bybit wallet-balance page (`curl` today); `da6c589d0`'s commit message for Phase 300's design and its log-key lesson.
**Not available this session:** the Supabase MCP (no PROD read was possible), Context7 (needs authentication), Railway MCP.

**Valid until:** 2026-12-27 (the deployed commit, the benchmark schedule and Phase 296's plan move; re-resolve every line anchor at planning time).


### Pre-ship reads P1-P3, run 2026-12-20 by the phase agent (Supabase MCP, marker query first: PRODUCTION; the key's id typed in-session only)

- **P1 (A-F5): confirmed.** id-17-BYBIT-1's spot holdings up to asof 2026-11-30 are one symbol only, `USDT` (first asof 2026-09-25, last 2026-11-30, 67 rows). No stored mark was taken with a non-stable coin held, so no stored open profit carries a collateral haircut, and the marker text needs no caveat about earlier marks.
- **P2 (A-F3): measured.** On each day since BTC entered (asof 2026-12-01 to 2026-12-20, 20 days), the BTC price the holdings poll used was compared with the stored BTC close of the day before: -0.0026, 0.0006, 0.0062, 0.0033, -0.0240, 0.0024, -0.0085, -0.0124, 0.0022, -0.0143, 0.0093, 0.0093, 0.0026, -0.0013, -0.0027, 0.0021, 0.0132, 0.0093, 0.0157, -0.0014. |x| >= 0.005 on 11 of 20 days, and the range is -2.4% to +1.6%. The holdings poll runs about an hour after the close, and the mark reads about 10-16 minutes after it (P3), so the mark-time drift is smaller. At about 81% BTC share and a 0.5% tolerance, though, a BTC leg priced at the close in the anchor and at the ticker in the mark wallet would still refuse D-04 on a material share of nights. **The one-price comparator of section 3.6 (the mark's BTC leg restated at the same stored close for the D-04 comparison) is therefore required, not optional.**
- **P3 (A-F4): measured.** The last 30 stored marks (mark days 2026-10-31 to 2026-11-29) were read between 00:10Z and 00:16Z, except one at 00:40Z (mark day 2026-11-25). Phase 270's close-arrival distribution (00:05Z on 15 of 30 nights, 00:10-00:28Z on 13, 01:49Z on 2) therefore means the close is often NOT yet stored at the read. The section 3.5 wait/defer contract is needed.
