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
- After `uta_wallet_mismatch`, `nav_marks.build_mark_read` judges D-04 `wallet_basis_mismatch`. That check compares the mark's all-asset wallet with the derive's own stable-coin wallet (about $144k against about $27.6k for this key), so it would refuse the same key. Criterion 2 therefore needs the Q2 anchor change as well as the cause fix.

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
