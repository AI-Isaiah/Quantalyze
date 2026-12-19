# Phase 274: BINANCEINCOME - Research

**Researched:** 2026-12-07
**Domain:** ccxt implicit-method names, Binance USD-M `/fapi/v1/income` and `/fapi/v1/premiumIndex` reads, the per-key broker derive (analytics-service)
**Confidence:** HIGH on the name census, call sites and the derive hazard (read at HEAD and probed this session); MEDIUM on Binance venue behaviour (docs read, no live key, nothing probeable)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
(Copied from `274-CONTEXT.md` `## Implementation Decisions`; the "Decided autonomously" block is the decided set. Section 4 of this file marks where research REFINES a mechanism without changing its goal.)

- [Method names] "The snake_case form the rest of the service uses (`fapiprivate_get_income`, `fapipublic_get_premiumindex`)" - a rename touching two call sites and their mocks.
- [Contract test] An AST scan of `services/`, `routers/`, `scripts/` and the `main*.py` entry points for attribute names shaped like ccxt implicit methods (an API-root prefix followed by an HTTP verb, in snake or camel form), each checked with `hasattr` on the real `ccxt.async_support` class of the venue(s) the service supports (class attributes only, no instance, no network); a name that exists on none of them fails with the file, line and name. The same scan covers `tests/` so a mock carrying a name ccxt lacks fails too. A planted wrong name proves the scan can fail.
- [Contract test] `fapi`/`dapi`/`sapi`/`eapi`/`papi` prefixes (any case) must exist on the Binance class; other names must exist on at least one supported venue class. Read `tests/test_cron_router.py` (its list naming `fapiprivate_get_income`) and the read-only view in `tests/test_derivegaps_probe.py` before writing the scan, because both resolve methods by name.
- [Contract test] The test checks against whatever ccxt is installed, and asserts the installed version equals the `requirements.txt` pin.
- [Realized P&L window] When `since_ms` is None (the derive): walk forward from the start of Binance's documented retention (three months) with `startTime`, paginating in 1000-row pages, with the same MAX_PAGES ceiling raising instead of truncating. A caller-supplied `since_ms` older than the retention start is clamped to it. The researcher confirms the clamp value.
- [Realized P&L window] Days older than Binance's income retention: "Mirror the OKX precedent exactly" (`OKX_BILLS_REACH_DAYS`, `_okx_bills_reach_day`). The plan gives Binance the same treatment. Days before the reach are never written as zero P&L. If the OKX treatment cannot apply to Binance and a NEW user-facing rule is needed, the phase stops for the founder before any executor runs.
- [Pagination] Do not copy `startTime = last_seen_ts + 1`. Same-millisecond rows must not be lost across a page boundary; dedupe by (`tranId`, `incomeType`); a test splits a same-millisecond group across pages; the walk must not depend on result ordering (Binance does not document it). The same hole in `fetch_funding_binance` gets the same fix and test.
- [Funding window] The funding read gets the same retention start when `since_ms` is None.
- [Fallback] The BTC/USDT spot fallback when the income read fails stays unchanged (LATENT-01's income-fallback half is out of scope).
- [Marks] `fetch_mark_prices`: rename only. Deletion is a separate decision. VERIFICATION and the hand-back say plainly that the marks half of criterion 2 is met on a function nothing in production calls.
- [PROD reading] Record the before reading (0 Binance keys) and repeat it after deploy; the SUMMARY says plainly that no PROD number moved and why.
- [Proof] PROOF-01: each new gate is run RED on pre-fix code or a neutered copy, restored with `cp` from a byte backup and `cmp`, then GREEN, all four lines recorded verbatim in the plan SUMMARY.

### Claude's Discretion
Plan split (one plan or several), test file names, and helper names.

### Deferred Ideas (OUT OF SCOPE)
- Deleting `fetch_mark_prices` (no production caller).
- LATENT-01's other halves: Binance futures wallet collateral, and one spelling of the income-fallback flag.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| VDATA-01 | Binance futures realized P&L and funding reach the derive, Binance marks read real mark prices, every implicit ccxt call uses a method the pinned ccxt has, mocks carry real names, a contract test fails on a missing method, the six Phase 187 criteria and census are met | Sections 1 (census: 4 production wrong names, not 3), 3 (walk), 4 (derive hazard: flows), 5 (`fetch_daily_pnl` traps), 7 (fakes), 8 (contract test), Validation Architecture |
</phase_requirements>

## Summary

The phase is bigger than "rename two methods". Re-measured on the installed ccxt 4.5.89 [VERIFIED: `.venv/lib/python3.12/site-packages/ccxt/__init__.py` reports 4.5.89; `requirements.txt:33` reads `ccxt==4.5.89`], there are **four** production names ccxt lacks, not three: `fapiPrivate_get_income` (`services/exchange.py:2414`, `services/funding_fetch.py:404`), `fapiPublic_get_premiumindex` (`services/exchange.py:4522`) and **Bybit `private_get_v5_market_tickers` (`services/exchange.py:4552`)**, whose real name is `public_get_v5_market_tickers`. The Phase 187 spec said "every other implicit call is pure snake case ... exists"; that was wrong for this one. A contract test that scans `services/` fails on it, so it must be fixed in this phase.

The crux, the OKX reach precedent, **cannot be applied to Binance as it is written**, but **no new user-facing rule is needed**. The OKX machinery is `venue == "okx"`-gated in six places, and its core device (`realized_reach_start`, which drops funding older than the realized walk) solves a problem Binance does not have (both Binance streams come from the same endpoint with the same retention). Binance has a different, worse version of the same hazard that the OKX machinery does not touch: the derive fetches Binance deposit/withdrawal flows with `since=0` (full history) because `BINANCE_DEPOSIT_TERMINUS_DAYS is None`. Once income is readable, any flow older than the 3-month income reach opens the series at that old flow day and `gap_fill_daily_returns` invents a stretch of flat 0.0 days. I reproduced it against the real `combine_realized_and_funding` (section 4: 120 invented zero-return days from one 200-day-old deposit). That is exactly the founder's rule "days before the reach are never written as zero P&L"; the fix is mechanics (bound the flow fetch by the same reach), not a new rule.

The pagination decision in CONTEXT names a mechanism ("restart inclusively at the last timestamp") that is **not order-independent**: if Binance returns newest-first, restarting at the max timestamp silently skips the middle of the window and ends on a short page. The goal CONTEXT states (walk must not depend on ordering) is only met by **time-window bisection**: a window is complete if and only if its response is shorter than `limit`; a full response splits the window in two. Dedupe by (`tranId`, `incomeType`) stays as a second line.

**Primary recommendation:** one new stdlib-only module `services/binance_income.py` holding the reach constant, the day-aligned clamp helper and a bisecting window walker; both `fetch_daily_pnl` (Binance branch) and `fetch_funding_binance` call it; set `BINANCE_DEPOSIT_TERMINUS_DAYS` to the same reach so flows are bounded by it; rename the four production names; add a repo-wide AST contract test; replace the params-ignoring `AsyncMock` income fakes with one window-honouring fake.

## FOUNDER QUESTION

None required. Stated plainly, as the CONTEXT instruction asked:

- The OKX treatment cannot apply to Binance **as-is** (venue-gated, funding-only, 93-day constant for a different endpoint).
- The **rule** it implements (a day before the venue reach is neither rebuilt from partial data nor written as zero; stored rows older than the reach survive) applies to Binance unchanged. What needs doing is different mechanics for a different failure path (flows), documented in section 4.
- The user-visible consequence is the same as OKX and was already accepted by deciding "mirror OKX": a Binance account older than about three months shows a history that begins at the reach and lengthens nightly. 0 Binance keys exist on PROD, so nothing visible moves today.

Two items the planner must carry as decisions inside discretion, not founder questions: the reach value (85 vs 93, section 3) and whether to extend `_okx_floor` to Binance members of composites (Open Questions).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Binance income / premiumIndex HTTP reads | Analytics service (Python worker) | - | ccxt calls only run in `analytics-service`; the Next.js app never calls Binance |
| Reach clamp + windowed walk | Analytics service, new `services/binance_income.py` | `services/exchange.py`, `services/funding_fetch.py` call it | One source so realized and funding start on the same UTC day |
| Flow bound by the reach | Analytics service `services/nav_twr.py` constant + `services/job_worker.py` | - | `flow_retention_floor` is the single source for flow fetch lower bound and the DQ-02 terminus |
| Stored rows older than reach survive | Database (`csv_daily_returns` reconcile bounded to the series span) | derive | Existing behaviour; nothing new |
| Contract test | pytest (analytics-service/tests) | - | Static AST + `hasattr` on class attributes, no network |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| ccxt (`ccxt.async_support`) | 4.5.89 [VERIFIED: `requirements.txt:33`] | Implicit endpoint methods | Already the repo's venue client; no new dependency |
| pytest + pytest-asyncio + pytest-xdist | as installed | Tests | CI runs `pytest -n auto --dist loadgroup` [VERIFIED: `.github/workflows/ci.yml:4881`] |
| mypy 2.4.0 strict | per brief | Type gate | `Success: no issues found in 151 source files` at HEAD, 12.7 s [VERIFIED: ran it this session] |

No new packages. Package Legitimacy Audit: not applicable (nothing installed); `none` removed, `none` flagged.

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| New bisecting walker | `services/exchange_pagination.walk_paginated` | Its loop advances by cursor or ends on a short page; it has no time-advance or bisection, so it cannot give order independence [VERIFIED: read `services/exchange_pagination.py:197-246`]. Do not use it for income. |
| ccxt unified `fetch_funding_history` | direct implicit call | ccxt sends only `startTime`/`endTime`/`limit` once and then sorts client side (`parse_incomes` -> `sort_by(result, 'timestamp')`, `ccxt/base/exchange.py:7375-7391`); it does not paginate, so it would not remove the walk. It also needs `load_markets` and returns a unified shape without `tranId` at top level. Keep the implicit call (the CONTEXT decision). |

## Architecture Patterns

### System Architecture Diagram

```
derive (run_derive_broker_dailies_job, venue == "binance")
  |
  |-- fetch_all_trades(since_ms=None, read_deadline_s=397) --> fetch_daily_pnl --> Binance branch
  |        |  walk_start = binance_income_walk_start_ms(read_now, since_ms)   [clamp to reach, UTC-day aligned]
  |        |  for each 7-day window x incomeType in (REALIZED_PNL, COMMISSION):
  |        |        GET fapiprivate_get_income {incomeType,startTime,endTime,limit=1000}
  |        |        len(raw) < 1000 ?  window done
  |        |        len(raw) >= 1000 ? bisect [s,mid],[mid+1,e]; s==e full -> ceiling raise
  |        |  dedupe (tranId,incomeType); atomic: rows join result only when the window tree completes
  |        '--> daily_pnl rows (one per income row) + DQ flags (truncated/deadline/malformed)
  |
  |-- _realized_dq_flags -> daily_pnl_read_verdict -> refuse by name | continue
  |
  |-- fetch_funding_binance(strategy_label, None, on_malformed="raise")
  |        same walker, incomeType FUNDING_FEE, SAME walk start helper, ceiling -> FundingFetchCeilingExceeded
  |
  |-- flows: fetch_ccxt_transfers(deposits/withdrawals, since = flow_retention_floor("binance"), now)
  |        NEW: floor = midnight(now) - BINANCE reach days  (was: None -> since=0 -> full history)
  |
  '-- combine_realized_and_funding(realized, funding, flows, realized_reach_start=None)
           -> csv_daily_returns reconcile (bounded to the series' own span: older stored rows survive)
```

### Recommended Project Structure
```
analytics-service/
|-- services/binance_income.py      # NEW: reach/window/limit constants, walk-start helper, bisecting walker
|-- services/exchange.py            # Binance branch of fetch_daily_pnl, fetch_mark_prices (3 renames)
|-- services/funding_fetch.py       # fetch_funding_binance uses the walker
|-- services/nav_twr.py             # BINANCE_DEPOSIT_TERMINUS_DAYS = the reach
|-- tests/_binance_income.py        # NEW: window-honouring income fake (style of tests/_okx_bills.py)
|-- tests/test_ccxt_implicit_contract.py   # NEW: repo-wide AST contract test
`-- tests/test_binance_income_walk.py      # NEW: walker + realized + funding + derive-flow gates
```

### Pattern 1: Bisecting window walk (order independent)
**What:** a window `[s, e]` (both ends inclusive, per the docs) is complete if the response has fewer than `limit` raw rows. A full response is split at the midpoint and each half is read; a one-millisecond window that is still full raises the ceiling error. A request counter above the cap raises too.
**When to use:** every Binance income read (realized types and FUNDING_FEE).
**Why not "restart at the last timestamp":** it needs to know which end of the window a truncated response dropped. Binance does not say. With newest-first ordering, restart-at-max re-requests the newest slice, gets a short page, and reports the window complete with its middle missing, silently. Bisection never asks.
```python
# Sketch only (planner/executor writes the real one). Source of the semantics: Binance docs, startTime/endTime are inclusive.
async def _read_window(call, income_type, s, e, limit, budget):
    budget.spend()                                   # raises Binance...CeilingExceeded past the cap, checks the deadline first
    raw = await call({"incomeType": income_type, "startTime": s, "endTime": e, "limit": limit})
    if len(raw) < limit:
        return [r for r in raw if s <= _ms(r["time"]) <= e]   # an out-of-window row is dropped: the neighbouring window serves it
    if s == e:
        raise BinanceIncomeCeilingExceeded(...)      # cannot split one millisecond further
    mid = (s + e) // 2
    return await _read_window(call, income_type, s, mid, limit, budget) + \
           await _read_window(call, income_type, mid + 1, e, limit, budget)
```
Count `len(raw)` before any Python filtering. Dedupe the merged list by (`tranId`, `incomeType`); a row with no `tranId` keys on (`incomeType`, `symbol`, `time`, `income`, `asset`, `tradeId`) and is never dropped.

### Anti-Patterns to Avoid
- **`startTime = max_ts + 1` or `= max_ts`:** order dependent (above); the `+1` form also drops same-ms rows.
- **Appending to `daily_pnl` inside the walk:** see section 5 trap 2.
- **Sending an unclamped `startTime`:** older than the retention is unobserved behaviour (section 3).
- **Patching `exchange.id ==` literals into `fetch_daily_pnl` beyond the existing three:** `src/lib/freshness.trade-fetch-venues.test.ts` pins the set of `exchange.id == "..."` literals in that function's body.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| "is this a real ccxt method" | a hand list of names | `hasattr(ccxt.async_support.<venue>, name)` against the installed class; roots from `cls().describe()["api"]` keys | The list rots; ccxt generates both snake and camel for every endpoint |
| flow lower bound and terminus | a Binance-only constant in `job_worker.py` | `nav_twr.flow_retention_floor` via `FLOW_TERMINUS_DAYS_BY_VENUE` | The code states it is the single source (`nav_twr.py:1280-1292`) so the fetch bound and DQ-02 terminus cannot drift; `_reconstruct_ccxt_member` and the derive both read it |
| per-window dedupe | row hashing of everything | (`tranId`, `incomeType`) | Binance: "trandId is unique in the same incomeType for a user" [CITED: developers.binance.com Get Income History] |
| refusal vocabulary | a new refusal mechanism | the closed token sets in `job_worker.py:5295-5333` | A token outside `READ_INCOMPLETE_TOKENS` is never written |

**Key insight:** the failure modes here are all silent (a wrong name falls to a flagged spot fallback, a full page that is not paged reads as complete, a deep flow opens flat days). Every fix must make the failure loud or impossible, and every gate must be shown able to go RED.

## 1. The census, re-measured on 4.5.89

Method: AST scan of `services/`, `routers/`, `scripts/`, `models/`, `tests/`, `main*.py`, `sentry_init.py`; node kinds `Attribute`, `def`/`async def` names, keyword arguments and whole-name string constants (so `getattr(exchange, "...")` and `_okx_method = "private_get_account_bills"` tuples are caught). Shape: a root taken from the top-level keys of `describe()["api"]` of binance/okx/bybit/deribit (lower-cased) plus `public`/`private`, then an optional `_`, then `get|post|put|delete|patch`, then `_` or a capital or digit. Existence: `hasattr` on the class, no instance. The script is `scratchpad/census2.py` (697 matches, 53 exist on no venue). [VERIFIED: ran against the worktree]

Venue-class letters: B binance, O okx, Y bybit, D deribit.

### Production (non-test) code

| Name | File:line | Venue class | Exists on 4.5.89 |
|------|-----------|-------------|------------------|
| `fapiPrivate_get_income` | `services/exchange.py:2414`; `services/funding_fetch.py:404` | binance | **NO** (real: `fapiprivate_get_income`, `fapiPrivateGetIncome`) |
| `fapiPublic_get_premiumindex` | `services/exchange.py:4522` | binance | **NO** (real: `fapipublic_get_premiumindex`, `fapiPublicGetPremiumIndex`) |
| `private_get_v5_market_tickers` | `services/exchange.py:4552` | bybit | **NO** (real: `public_get_v5_market_tickers`, `publicGetV5MarketTickers`) |
| `eapiPrivateGetMarginAccount`, `eapiPrivateGetPosition` | `services/equity_reconstruction.py:1053,1056` (strings) | binance | yes |
| `fapiPrivateGetIncome` | `scripts/walletoffset_probe.py:961` | binance | yes |
| `sapi_get_account_apirestrictions` | `services/key_permissions.py:155` | binance | yes |
| `private_get_account_balance` | `services/exchange.py:4327`; `services/okx_opening_balance.py:178` | okx | yes |
| `private_get_account_bills` | `services/exchange.py:2178,2202`; `services/funding_fetch.py:622`; `services/okx_bills_chain.py:489`; `scripts/derivegaps_probe.py:605` | okx | yes |
| `private_get_account_bills_archive` | `services/exchange.py:2181,2207`; `services/funding_fetch.py:624`; `services/okx_opening_balance.py:120`; `scripts/derivegaps_probe.py:606` | okx | yes |
| `private_get_account_bills_history_archive`, `private_post_account_bills_history_archive` | `services/okx_archive_job.py:291`, `:290` | okx | yes |
| `private_get_account_config` | `services/account_identity.py:300`; `services/key_permissions.py:187`; `services/okx_archive_job.py:734` | okx | yes |
| `private_get_account_subtypes` | `services/okx_archive_job.py:816`; `services/okx_bills_chain.py:490` | okx | yes |
| `private_get_trade_fills_history` | `services/exchange.py:3535` | okx | yes |
| `public_get_public_mark_price` | `services/exchange.py:4499` | okx | yes |
| `privateGetAccountPositions` | `services/equity_reconstruction.py:1105` | okx | yes |
| `private_get_v5_account_transaction_log` | `services/funding_fetch.py:713`; `services/bybit_unified_flows.py:164`; `scripts/bybit_funding_record.py:411`; `scripts/bybitreads_probe.py:887`; `scripts/derivegaps_probe.py:1218`; `scripts/walletoffset_probe.py:834` | bybit | yes |
| `private_get_v5_position_closed_pnl` | `services/exchange.py:2599`; `scripts/derivegaps_probe.py:607,918,1010`; `scripts/bybitreads_probe.py:861`; `scripts/walletoffset_probe.py:763` | bybit | yes |
| `private_get_v5_execution_list`, `private_get_v5_position_list`, `private_get_v5_user_query_api`, `private_get_v5_account_wallet_balance`, `private_get_v5_asset_*` (5 names), `privateGetV5AccountInfo`, `privateGetV5AssetDepositQueryRecord`, `privateGetV5AssetWithdrawQueryRecord` | `services/exchange.py:3723`; `services/positions.py:560`; `services/account_identity.py:302`; `services/key_permissions.py:236`; `scripts/bybit_upnl_probe.py`; `scripts/bybit_funding_record.py`; `services/ccxt_flow_fetch.py:96,98`; `services/equity_reconstruction.py:894` | bybit | yes |
| `private_get_get_account_summaries/_summary`, `_get_subaccounts`, `_get_transaction_log`, `_get_user_trades_by_currency(_and_time)`, `public_get_auth`, `public_get_exchange_token`, `public_get_get_currencies`, `_get_delivery_prices`, `_get_index_price`, `_get_tradingview_chart_data` | `services/deribit_ingest.py`, `services/key_permissions.py:360`, `scripts/deribit_ground_truth.py`, `scripts/navbreach_anchor_probe.py` | deribit | yes |
| prefix fragments `private_get_`, `public_get_`, `fapiPrivate_get_`, `fapiPublic_get_`, `private_get_get_` | `scripts/derivegaps_probe.py:177,178,181,182`; `services/okx_bills_chain.py:43`; `scripts/navbreach_anchor_probe.py:137` | n/a (filters, not calls) | n/a: end in `_`, must be exempt from the scan |

`routers/` and `main*.py` and `models/` contain no implicit names [VERIFIED: scan output]. The Bybit `private_get_v5_market_tickers` call site is inside `fetch_mark_prices`'s Bybit branch, wrapped in `except Exception` that only logs a warning, so the wrong name has been silent since Phase 19.

### Tests: every name ccxt lacks (each is a mock, fake or fixture to touch)

| File | Lines | What |
|------|-------|------|
| `tests/test_exchange_harness.py` | 118, 347, 370, 386, 404, 415, 433, 450, 954, 1121, 1134 | `fapiPrivate_get_income` set on `MagicMock(spec=ccxt.binance)` (`_make_binance_exchange`, line 116); 404 reads `.call_args` |
| `tests/test_exchange.py` | 3894 (`fapiPublic_get_premiumindex`), 3935 (`private_get_v5_market_tickers`, Bybit), 3987, 4076, 4134 (`fapiPrivate_get_income`); prose 3986 | marks and income |
| `tests/test_funding_fetch.py` | 76, 111, 121, 164, 171, 544, 573, 612, 1014, 1232, 1270, 1436, 1801, 1838, 2203; prose 4 | 15 sites, all `AsyncMock` on an unspecced `AsyncMock()` exchange |
| `tests/test_job_worker_sync_funding.py` | 619 | `ex.fapiPrivate_get_income = AsyncMock(...)` |
| `tests/test_derivegaps_probe.py` | 163 (`def` in `_FakeBinance`), 436 (`def` in `_Inner`), 466 (call through the read-only view) | defs, not attributes: a scan that only reads `ast.Attribute` misses 163 and 436 |
| Deliberate negative fixtures (keep, allowlist) | `tests/test_derivegaps_probe.py:420,447` (`private_post_account_bills`); `tests/test_navbreach_anchor_probe.py:522,563` (`private_post_buy`), `:565` (`private_get_get_no_such_endpoint`); `tests/test_okx_bills_chain.py:211` (`private_get_`); `tests/test_walletoffset_probe.py:1674` (`private_get_v5`, a `startswith` filter) | names the wrappers must REFUSE |

Totals from the scan: 33 `fapiPrivate_get_income` + 1 `fapiPublic_get_premiumindex` + 1 `private_get_v5_market_tickers` in tests; 4 deliberate negatives and 2 prefix filters.

### Prose mentions (no code effect, still carry the wrong name)
`routers/cron.py:488`; `tests/test_cron_router.py:7535`; `tests/test_walletoffset_probe.py:1662`; `services/funding_fetch.py:4,162,377`; `services/exchange.py:4468`. Do NOT edit `supabase/migrations/20260416081039_funding_fees.sql:7,38` (an applied migration; editing breaks ledger/hash gates) or `CHANGELOG.md` history. `TODOS.md:1060-1064` holds the open entry `[187-BINANCEINCOME-NEXT-MILESTONE]`: per the repo rule (CLAUDE.md "TODOS.md holds open work only", rule b) the ship deletes it in the same PR and names it in the CHANGELOG entry.

`tests/test_cron_router.py:4561` is only a docstring: its `_ExplodingExchange.__getattr__` returns a raising coroutine for ANY name, so it already carries the right name in prose and needs no code change. Its Binance arm still ends `daily_pnl_fetch_error=True` after the change because the spot fallback `fetch_my_trades` also raises, via the same `__getattr__`. [VERIFIED: read `tests/test_cron_router.py:4540-4600`]

## 2. `fetch_mark_prices`: no production caller

`grep -rn fetch_mark_prices` over `*.py *.ts *.tsx *.mjs *.md`, excluding node_modules, `.venv`, `.git`, `.planning`: hits are the definition (`services/exchange.py:4454`), its own log strings, a docstring in `services/equity_reconstruction.py:1271`, the tests (`tests/test_exchange.py:3873-3960`, `tests/test_fetch_mark_prices.py`), a comment in `src/lib/freshness.trade-fetch-venues.test.ts:48`, and CHANGELOG history. **No production caller.** [VERIFIED: grep this session]

The live Binance mark path is `read_marked_equity_usd` (`services/equity_reconstruction.py:1134`) -> `_fetch_current_equity` -> `exchange.fetch_positions()` (`:714`), which in ccxt 4.5.89 dispatches to `fetch_positions_risk` (`ccxt/async_support/binance.py:11442-11474`, `fetch_positions_risk` at `:11598`, which sends `fapiPrivateV3GetPositionRisk`/`V2` at `:11641-11643`). So "Binance marks fall back to entry price" describes only the dead function. [VERIFIED: read both files]

Renames in `fetch_mark_prices`: Binance `fapiPublic_get_premiumindex()` -> `fapipublic_get_premiumindex()`; Bybit `private_get_v5_market_tickers({"category": "linear"})` -> `public_get_v5_market_tickers({"category": "linear"})` (Bybit tickers are a public endpoint: `ccxt/abstract/bybit.py:43` reads `public_get_v5_market_tickers = publicGetV5MarketTickers = Entry[_Dict]('v5/market/tickers', ['public'], 'GET', {'cost': 5})`). The Binance entry reads `fapipublic_get_premiumindex = fapiPublicGetPremiumIndex = Entry[_List]('premiumIndex', ['fapiPublic'], 'GET', {'cost': 1})` (`ccxt/abstract/binance.py:531`). Called with no args the endpoint returns the list the code already parses [CITED: CONTEXT, Binance Mark Price docs]. Binance `symbol` is `BTCUSDT` form; unchanged. Update the two `fetch_mark_prices` mocks (`tests/test_exchange.py:3894,3935`) and the docstring at `:4468,:4470`.

Say in VERIFICATION and the hand-back: the marks half of success criterion 2 is met on a function nothing calls.

## 3. `/fapi/v1/income`: what the docs say, and the walk

Re-read this session [CITED: https://developers.binance.com/docs/derivatives/usds-margined-futures/account/rest-api/Get-Income-History]:
- `startTime` "Timestamp in milliseconds (inclusive start)"; `endTime` "(inclusive end)".
- `limit` default 100, max 1000. No `page` parameter. IP weight 30.
- "If `startTime` and `endTime` are not sent, the recent 7-day data will be returned."
- "Income history only contains data for the last three months."
- "`trandId` [sic] is unique in the same `incomeType` for a user."
- `incomeType` is an optional filter; the enum shown includes `REALIZED_PNL`, `FUNDING_FEE`, `COMMISSION`, `TRANSFER`, `COMMISSION_REBATE`, `REFERRAL_KICKBACK` (the page truncates the rest).
- **Result ordering: the page says nothing.** The response example shows one row.
- The Binance change log says the `page` parameter is no longer supported; use `startTime`/`endTime` [CITED: search result, developers.binance.com change log].

Community evidence that a loose `startTime` misbehaves [CITED: dev.binance.vision]: for `/fapi/v1/income` a reporter got only recent records with `startTime=2019-07-01` and everything with `startTime=2019-08-01`, attributing it to the 7-day default; for COIN-M `/dapi/v1/income` Binance staff replied "The max time range is 200 days, we'll update the API Doc", so an undocumented per-request span limit exists on a sibling endpoint. Neither was probed against a live key (none exists; no credentials may be entered), so **the code must not depend on either**, and the SUMMARY records both as unverified against the venue (CONTEXT, Specifics).

ccxt 4.5.89 itself sends one request with `startTime`, `endTime` (as `until`), `limit` and sorts client side afterwards (`fetch_funding_history`, `binance.py:11770-11822`; `parse_incomes`, `base/exchange.py:7375-7391`), i.e. ccxt does not assume an order either. [VERIFIED: read]

### Recommended walk
- **Window:** 7 UTC-day-aligned windows, `[s, min(s + 7d - 1 ms, now)]`, adjacent windows disjoint. Always send both `startTime` and `endTime`, so the 7-day default never applies and no request spans more than 7 days (far inside any unknown span limit; the same size the repo already uses for Binance fills, `BINANCE_FILLS_WINDOW_DAYS = 7`, `services/exchange.py:804`).
- **Reach / clamp:** `BINANCE_INCOME_REACH_DAYS = 85`, its own constant (the repo precedent for a separate endpoint is `OKX_FILLS_REACH_DAYS` and `BINANCE_FILLS_REACH_DAYS`). Rationale, verbatim from the code: 85 is "4 days under the shortest three calendar months (89 days: February, March and April of a common year, 28 + 31 + 30)" and "The venue's exact reach rule is UNMEASURED" (`services/exchange.py:806-810`). The walk start is `UTC-midnight(read_now) - 85d` (day-aligned so the first day is whole, as the OKX walk and `routers/cron.py::_floor_to_utc_day_ms` require), so the oldest instant sent is at most 86 days back, inside the shortest quarter. **Do not use OKX's 93:** it can exceed the shortest documented three months by 4 days, and the venue's behaviour for an older `startTime` is unobserved (the community reports above). The cost is at most 8 fewer days than 93, on a read that cannot see them anyway. State this under "reach value" in the plan; CONTEXT asked the researcher to confirm the clamp.
- **Clamp rule:** `start = max(since_ms or reach, reach)`, then align down to the UTC day, then `min(start, now)`. Applies to BOTH reads and to a caller-supplied `since_ms` (sync-funding passes a checkpoint that can be older than three months). One helper, imported by `services/funding_fetch.py` (which already imports from `services.exchange`), so realized and funding start on the same day by construction.
- **Per-type reads:** realized P&L today sends no `incomeType` and filters `REALIZED_PNL`/`COMMISSION` in Python. With a windowed 1000-row walk, funding rows (3 per symbol per day) would crowd pages. Walk `REALIZED_PNL` and `COMMISSION` as two filtered walks and keep the Python `incomeType` filter as defence in depth. Funding keeps `FUNDING_FEE`.
- **Completeness rule:** a window is complete iff its response has fewer than 1000 raw rows; otherwise bisect (Pattern 1). A request budget (`BINANCE_INCOME_REQUEST_CAP`, e.g. 200, the number `MAX_PAGES` already has) raises on exhaustion; a full one-millisecond window raises. Neither truncates.
- **Dedupe:** (`tranId`, `incomeType`), required for funding because `fetch_funding_binance`'s rows are consumed in memory by the derive (`job_worker.py:15705`, `:10977`): a duplicate would double count funding. The DB upsert is `ON CONFLICT (match_key) DO NOTHING` and would hide a duplicate only on the sync path (`funding_fetch.py:966-1000`).
- **Order the output** by timestamp so tests are deterministic.
- **Deadline:** the realized walk gets `read_deadline_s` (the derive passes `DAILY_PNL_READ_DEADLINE_S = 397.0`, `services/exchange.py:311`). Check before every request; on a hit stamp `daily_pnl_deadline_binance` (the verdict reads any `daily_pnl_deadline_*` and `_realized_refusal_token` maps it to the existing `read_deadline` token, `job_worker.py:5336-5340`) and return only whole completed windows, oldest first, like OKX.
- **Cost:** about 14 windows x 2 types = 28 requests realized plus 14 funding. Binance weight is 30 per income call; ccxt's `rateLimit` for binance is 50 ms [VERIFIED: `ccxt.binance().rateLimit == 50`, leaky bucket]. If ccxt charges the entry cost against the bucket (assumed, A2), that is about 1.5 s a call, about 63 s in all, inside the 397 s deadline.

### Deviation from the CONTEXT mechanism
CONTEXT: "Restart inclusively at the last timestamp and dedupe ...; the walk must not depend on result ordering". The two clauses conflict (restart-at-last-timestamp depends on ascending order). The planner should follow the stated goal (order independence) with bisection, and keep the CONTEXT test: "a test that splits a same-millisecond group across pages". With bisection, a same-ms group larger than the limit is the exact case that reaches the one-millisecond floor and must raise, and a group that fits is never split; the test fake must therefore cover three orders (ascending, descending, shuffled) and a same-ms group larger than `limit` (expects the named ceiling error, never a short read).

## 4. The OKX reach precedent, mapped end to end

### Where the treatment lives
| Piece | Location | Gated on OKX? |
|-------|----------|---------------|
| Constant `OKX_BILLS_REACH_DAYS = 93` | `services/exchange.py:266` | OKX endpoint |
| Walk clamp: `_okx_reach_ms = now - 93d`; `if since_ms >= reach: start = since_ms` else start at reach | `services/exchange.py:2152-2162`; start day-aligned `:2163` | inside `if exchange.id == "okx"` |
| Helper `_okx_bills_reach_day(now_utc)` = `(date - OKX_BILLS_REACH_DAYS).isoformat()` | `services/job_worker.py:6139-6150` | named OKX; reads the constant at call time |
| Callers | `job_worker.py:11536` (switched builder `bills_from_day`); `:11631` (non-switched derive `realized_reach_start=... if venue == "okx" else None`); `:11721` (`_okx_flow_reach`, flow-coverage terminus, `if venue == "okx"`); `:12116` (`okx_zero_lead`, `if venue == "okx"`); `:15784` (stitch member, `... if venue == "okx" else None`); `:17082` (`_okx_floor` composite persist, `if "okx" in venues`) | **all six gated on OKX** |
| What the guard does | `combine_realized_and_funding(realized_reach_start=...)` drops FUNDING dated before the reach (`broker_dailies.py:333-341`) so the series opens at the first in-reach day instead of the oldest funding day; the reconcile only owns `[first_day, last_day]`, so stored rows older than the reach survive (`tests/test_okx_reach_guard.py::test_a_stored_row_older_than_the_bills_reach_survives_an_okx_derive`) | n/a |
| Docstring for Binance | `broker_dailies.py:291-296`: "`None` ... is the right value whenever both streams were fetched over one window (Bybit, Binance)" | explicit |
| Pin that Binance passes none | `tests/test_okx_reach_guard.py` `TestOtherVenuesPassNoReach` (parametrized `bybit`, `binance`, asserts the first upserted day is the 113-day-old funding day) | tests the premise "realized reads reach 365 days or inception" |

### Can it apply to Binance as-is? No, and why that is fine
1. **It is venue-gated and funding-only.** Reusing it would mean adding `"binance"` to six conditions and a second helper for a different constant. `realized_reach_start` fixes "funding reaches further back than realized". For Binance both streams are `/fapi/v1/income` with the same retention, so if the two walks share one start (section 3) there is no such day. Keep `realized_reach_start=None` for Binance, and pin the shared start with a test.
2. **The Binance hazard is the flows, not the funding.** The derive's flow bound is `flow_retention_floor(venue, now)`; for Binance `FLOW_TERMINUS_DAYS_BY_VENUE["binance"] = BINANCE_DEPOSIT_TERMINUS_DAYS = None` (`services/nav_twr.py:134-139`), so `_flow_since_ms = 0` (`job_worker.py:11074-11078`, the same expression at `:15734`) and `fetch_ccxt_transfers` walks 90-day windows from the epoch (`ccxt_flow_fetch.py:198-212`). Flows are unioned into the P&L index (`nav_twr._union_flow_days`, `:432-457`) and `gap_fill_daily_returns` fills between. OKX avoided this by sourcing its flows from the transfer bills of the same walk and by `_okx_flow_reach`; Bybit's flow floor (365 d) equals its P&L reach.
3. **Reproduced against the real combiner** (`scratchpad/flowprobe.py`, 80 days of Binance-shaped income rows, `full_history` from the real `_ccxt_full_history_verdict("binance", ...)`):
```
deposit on first income day | full_history= True | first day: 2026-09-18 | n days: 80  | days before first income day: 0   | of which return==0.0: 0
deposit 200d ago (flow fetch since=0) | full_history= True | first day: 2026-05-21 | n days: 200 | days before first income day: 120 | of which return==0.0: 120
```
A Binance account older than the reach with any deposit before it writes 120 invented flat days (and the reconcile writes them to `csv_daily_returns`). That is the "zero P&L before the reach" the founder forbade, arriving through flows. [VERIFIED: ran this session]

### Recommended mechanism (no new rule)
Set `BINANCE_DEPOSIT_TERMINUS_DAYS` to the same number as `BINANCE_INCOME_REACH_DAYS` (define the constant once in `services/binance_income.py`, stdlib-only, and import it in `nav_twr.py`, or pin the equality with a test). Effects, all via the existing single-source helper:
- the derive's flow fetch and `_reconstruct_ccxt_member`'s start at `midnight(now) - 85d` = the walk start (equal unless a UTC midnight falls between the walk and the derive's later `_now_utc`, in which case the floor is one day later: the safe direction, one flow day dropped at the edge);
- `flow_coverage_terminus_day` becomes live for Binance; it returns a terminus only when the first return day is older than the floor, which cannot happen when the walk starts on or after it, so no segmentation occurs;
- `ccxt_history_reaches_inception` stays True for a first day on the floor (the core predicate `chain_linked_twr` still needs a positive day-0 flow on a near-zero base, so a long-lived account is not treated as inception).

The alternative (a local `_binance_flow_floor` in `job_worker.py` at the two sites) has a smaller blast radius but breaks the "one source" rule `nav_twr.py:1283-1288` states; choose the constant. Tests that pin the old value and must move: `tests/test_nav_twr.py:1109-1114` (`BINANCE_DEPOSIT_TERMINUS_DAYS is None`, dict `"binance": None`), the parametrized `test_ccxt_history_reaches_inception_follows_the_retention_floor` (`:2894`), `test_flow_coverage_terminus_day_per_venue` (`:1119`), and the docstring-level "no-cap venue (Binance)" tests at `:1216`, `:1267` (those pass `retention_floor=None` explicitly and need no change). Update `tests/test_okx_reach_guard.py::TestOtherVenuesPassNoReach` so its `binance` arm no longer states "realized reaches 365 days or inception".

### Stored rows older than the reach
Unchanged OKX behaviour applies: the derive's reconcile is bounded to the series' own span, so a Binance key's rows older than the reach written by earlier nights survive. The first night for an old account simply starts at the reach. Composites: `_okx_floor` (`job_worker.py:17082`) keeps stored rows older than the reach only when an OKX member exists; a Binance member gets the wholesale reconcile. With 0 Binance strategies on PROD this changes no number; see Open Questions.

### Binance-gated branches that never ran and now will
The derive reads the equity anchor, the marked-equity read and the NAV mark BEFORE `fetch_all_trades` (`job_worker.py:10794-10836`), so those already ran for Binance. What ran never: the realized walk's success path; `fetch_funding_binance` inside the derive (the old order refused at `daily_pnl_binance_income_fallback` first, which `daily_pnl_read_verdict` treats as a refusal reason, `exchange.py:370-371`); `fetch_ccxt_transfers` for Binance with `since=0` (up to about 230 ninety-day windows from the epoch, each with a rate-limit sleep, inside the 810 s class bound `_BROKER_CRAWL_TIMEOUT_S`); `ccxt_rows_to_dated_flows(venue="binance")`; `_resolve_ccxt_flow_price_index`; `combine_realized_and_funding`; the flow-coverage terminus; the key_inputs payload and the `csv_daily_returns` write. The flow-bound change in this section also removes the epoch crawl.

## 5. Where realized P&L and funding go after the read, and the `fetch_daily_pnl` traps

Path: `fetch_daily_pnl` returns one dict per income row (`order_type="daily_pnl"`, `price=abs(income)`, `side` by sign, ISO `timestamp`) -> `realized` -> `combine_realized_and_funding(realized, funding, ..., external_flows=..., realized_reach_start=None)` -> `trades_to_daily_returns_with_status` -> `gap_fill_daily_returns` -> the key_inputs payload and `csv_daily_returns`. Funding rows (`FundingFeeRow`) enter the same call and are summed by day. Once the method exists the rows reach this output with no further code change, provided the traps below are handled. Note the Binance branch emits one record per income row (OKX and Bybit aggregate per day); do not change that here, but expect thousands of rows for a busy account.

**Traps in the Binance branch of `fetch_daily_pnl` (`services/exchange.py:2408-2488`):**
1. **The inner `except Exception` swallows everything**, including a typed ceiling, a deadline, `ccxt.RateLimitExceeded` and `DDoSProtection`, and falls through to BTC/USDT spot trades plus `daily_pnl_binance_income_fallback`. With a 40-request walk instead of one call, a rate limit mid-walk becomes a permanent refusal (that token is not in `_TRANSIENT_REFUSAL_TOKENS`, `job_worker.py:5331`) and the derive's 429 arm never sees it. Bybit's branch re-raises `RateLimitExceeded` for this reason (`exchange.py:2772-2777`). Recommend: re-raise `ccxt.RateLimitExceeded` and `ccxt.DDoSProtection` from the Binance inner handler so the outer handler stamps `daily_pnl_fetch_error` with the class and `daily_pnl_read_verdict` reports `rate_limited`. This is a small change CONTEXT did not name (CONTEXT keeps the fallback itself unchanged); mark it a planner decision (Open Question 3).
2. **Rows must join `daily_pnl` atomically.** Today the loop appends as it parses; a failure after some windows would leave partial income rows PLUS spot trades in one list. Accumulate in a local list, `extend` only when the whole walk succeeded (Bybit's `converted_rows` pattern, `exchange.py:2750-2771`).
3. **A truncated or deadline-hit walk is not "income unavailable".** Handle the typed ceiling and the deadline BEFORE the generic `except`, stamp a flag, return the completed-window prefix and do NOT fetch spot trades. The derive refuses via the flag. Choice for the ceiling flag: new `daily_pnl_truncated_binance` (parity with okx and bybit; the verdict, `routers/cron.py::_fetch_degradation` and the derivegaps probe already match the `daily_pnl_truncated_` prefix), which requires adding the token to `READ_INCOMPLETE_TOKENS` and `_DAILY_PNL_REFUSAL_ORDER` (`job_worker.py:5295-5326`; permanent, so not in the transient set) and updating `tests/test_derive_broker_dailies_dualmode.py:2792` (set equality), `tests/test_daily_pnl_read_verdict.py` (flag enumeration, the count comment at `:167`) and `tests/test_exchange_harness.py` (which names `daily_pnl_truncated_bybit`). The deadline flag needs no new token.
4. **Funding side:** `FundingFetchCeilingExceeded` (a `PaginationCeilingExceeded`) already maps to `funding_truncated` in the derive (`job_worker.py:11000`-ish, the `except PaginationCeilingExceeded` arm). Reuse it; no new token.
5. **Clock seams:** use `_now_ms` and `_monotonic` from `services/exchange.py` (tests patch those module attributes) and pass the read's `now` into the walker; do not call `time` inside the new module.
6. **`src/lib/freshness.trade-fetch-venues.test.ts`** slices `fetch_daily_pnl`'s body to the next top-level `def` and pins the `exchange.id == "..."` literals found; put the walker in the new module (or a top-level helper), not as new venue branches.

## 6. The derivegaps probe's read-only view will refuse the real name

`scripts/derivegaps_probe.py:172-183` defines `_GET_PREFIXES`, a case-sensitive `startswith` allow-list: `private_get_`, `public_get_`, `privateGet`, `publicGet`, **`fapiPrivate_get_`, `fapiPublic_get_`**, `fapiPrivateGet`, `fapiPublicGet`. `ReadOnlyRecordingExchange.__getattr__` raises `AttributeError` for any name not in `_READ_METHODS` and not starting with one of them (`:221-233`). The real names `fapiprivate_get_income` and `fapipublic_get_premiumindex` start with none of these, so after the rename the probe's Binance income read through the view would be refused. Replace the two mixed prefixes with `fapiprivate_get_` and `fapipublic_get_` (keep the camel `fapiPrivateGet`). Update `tests/test_derivegaps_probe.py` (`def` at 163 and 436, call at 466; `test_the_view_forwards_plain_attributes_and_counts_each_get_call` reads `view.fapiPrivate_get_income`), and add a test that the view resolves both real names and still refuses `private_post_account_bills`. The probe's default `ceiling=3000` calls is above the new walk's cost.

The contract scan must treat these prefix strings (ending `_`) as filters, not calls (section 8).

## 7. The test fake must honour the window

Every existing Binance income fake ignores its params. `tests/test_funding_fetch.py` uses `mock_exchange = AsyncMock()` with a fixed `return_value`, `test_exchange_harness.py::_make_binance_exchange` is `MagicMock(spec=ccxt.binance)` with `AsyncMock(return_value=income_data)`. `MagicMock(spec=...)` lets a test SET an attribute that is not on the spec (reading is what the spec restricts), which is exactly why a wrong name passed every test; `spec_set` would catch a wrong set but an AST scan covers every fake style, including `def` and keywords. Under a windowed walk a params-ignoring fake returns the same fixed rows for every window, and fixtures dated 2023-2024 fall outside the now-relative walk, so the tests as written cannot be left in place and merely renamed. Examples that will not survive a plain rename: `test_since_ms_passed_as_starttime` (`test_exchange_harness.py:~395-406`, asserts `startTime == since_ms` for 2024-01-01), `test_pagination_advances_startTime` (`test_funding_fetch.py:~145-171`, a page of 1000 identical rows with one `tranId`, which dedupe collapses to one row), and every test that feeds 2024 rows and calls `fetch_daily_pnl(exchange)`.

Build one shared fake, `tests/_binance_income.py` (style precedent: `tests/_okx_bills.py`, `tests/_binance_fills.py`):
- holds a list of income rows with distinct `tranId`;
- honours `incomeType`, inclusive `startTime`/`endTime`, `limit` (truncating a larger result), and ignores nothing it was sent;
- an `order` switch: ascending, descending, shuffled (seeded), because Binance does not document it;
- records every request's params; optional raise-on-nth-call; `time` rows as int or str (the docs example is an int, ccxt's own comment shows a string);
- the same fake serves `fetch_daily_pnl`, `fetch_funding_binance`, the sync-funding tests and the derivegaps `_FakeBinance`.
Rewrite the wrongly named sites onto it (section 1 table). Fixture dates must be relative to the patched clock, inside the 85-day reach.

## 8. The contract test, and how it coexists

Design (new file `tests/test_ccxt_implicit_contract.py`):
1. **Scan:** `ast.walk` over the production and test trees; collect `Attribute.attr`, `def`/`async def` names, `keyword.arg`, and string constants that `fullmatch [A-Za-z0-9_]+`. Shape = root (from `cls().describe()["api"]` top-level keys across the four `EXCHANGE_CLASSES`, lower-cased, plus `public`/`private`) + optional `_` + verb + (`_` or capital or digit), case-insensitive on root and verb. Deriving the roots from ccxt means a new root is picked up without editing the test.
2. **Binding:** names whose lower-cased form starts with `fapi|dapi|sapi|eapi|papi` must exist on `ccxt.async_support.binance`; any other name must exist on at least one class in `services.exchange.EXCHANGE_CLASSES` (binance, okx, bybit, deribit). `hasattr(cls, name)` on the class, no instance, no network. Failure message: `file:line name (kind)`.
3. **Exemptions, in the repo's count-pinned allowlist style (a dated reason, a pinned count, and a negative arm that an unlisted occurrence fails):** (a) a string that ends in `_` or is a proper prefix of an existing name is a filter, not a call (`derivegaps_probe.py:177-182`, `okx_bills_chain.py:43`, `navbreach_anchor_probe.py:137`, `test_walletoffset_probe.py:1674`, `test_okx_bills_chain.py:211`); (b) the deliberate negatives: `private_post_account_bills` (`test_derivegaps_probe.py:420,447`), `private_post_buy` and `private_get_get_no_such_endpoint` (`test_navbreach_anchor_probe.py:522,563,565`), listed by (file, name) with counts.
4. **Version pin:** read `^ccxt==([0-9.]+)$` from `requirements.txt` and assert `ccxt.__version__` equals it, so a stale local venv cannot pass silently.
5. **Self-tests (the scan can fail):** run the scanner on in-memory source strings: a planted `exchange.fapiPrivate_get_income(...)`, a planted `def fapiPublic_get_premiumindex`, and a planted `private_get_v5_market_tickers` string each produce a finding naming file, line and name; the real names produce none; a planted file under a fake `tests/` path is scanned.
6. **Guard-the-guard:** the scan must find at least the known real names (e.g. `fapiprivate_get_income` after the rename, `private_get_v5_position_closed_pnl`) and a non-trivial total, so a broken regex cannot pass vacuously; also assert the Bybit-tickers name resolves via `public_get_v5_market_tickers`.

Coexistence:
- `tests/test_walletoffset_probe.py::test_every_venue_method_the_probe_names_exists_on_real_ccxt` (`:1660-1676`) scans one script's source with a regex and checks hard-coded `(venue, name)` pairs. Leave it; the new test is a strict superset and the old one still gives a per-probe, venue-specific check.
- `tests/test_cron_router.py::_ExplodingExchange` answers every name through `__getattr__`; the scan sees no implicit name in code there (only a docstring), so nothing to exempt.
- `tests/test_derivegaps_probe.py` read-only view: the view resolves by prefix (section 6); the contract scan checks the NAMES the tests use. Both need the lower-case fapi names, the scan to find them, the view's prefix list to allow them.
- The contract test is a plain pytest module; it runs in the existing `pytest -n auto --dist loadgroup` step with no new CI wiring.

## 9. Out of scope, but the planner must not be surprised by it

- **Equity anchor (LATENT-01 first half).** `fetch_account_equity_and_upnl_usd` for Binance falls to `fetch_usdt_balance_with_status` -> `exchange.fetch_balance()` (`services/exchange.py:4423-4426`), which per its own docstring is the spot wallet (`binance.parse_balance_custom`, spot). After this phase a Binance key's derive gets past the realized read and meets that anchor. Its outcome is the wallet-collateral half and stays out; the plan's tests must stub the anchor, and the SUMMARY must not claim an end-to-end Binance number.
- **The income-fallback flag and spot fallback** (unchanged; only the rate-limit re-raise above is proposed).
- **Deleting `fetch_mark_prices`.**
- **Composite `_okx_floor` for Binance members** (Open Question 2).
- **Per-day aggregation of Binance income rows** (OKX and Bybit aggregate; Binance does not).

## Common Pitfalls

### Pitfall 1: a full page read as "complete"
**What goes wrong:** the first 1000 rows of an unordered response look like the whole window. **Why:** Binance documents no order. **Avoid:** bisection; count raw rows before filtering. **Detect:** the descending/shuffled fake gate goes RED on a restart-at-max walk.

### Pitfall 2: duplicate funding in memory
**What goes wrong:** overlap or a re-read doubles funding in the derive; the DB `DO NOTHING` upsert hides it only on the sync path. **Avoid:** dedupe by (`tranId`, `incomeType`) inside the fetcher.

### Pitfall 3: flows older than the reach
**What goes wrong:** section 4 (120 invented flat days). **Avoid:** bound flows by the same reach; gate with the real combiner, not a mock of it (the OKX guard tests do this: `_derive_with_real_combine`).

### Pitfall 4: tests stay green on the wrong name
**What goes wrong:** `MagicMock(spec=...)` accepts a set of any name; `AsyncMock()` accepts anything. **Avoid:** the AST contract test plus a window-honouring fake that is only reachable through the real name.

### Pitfall 5: the probe view refuses the real name
Section 6.

### Pitfall 6: a skip trailer in a commit message
CLAUDE.md "CI gate integrity": never write the CI-suppress tokens, even to deny them. Say "the skip trailer".

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Binance income `page` parameter | `startTime`/`endTime` windows only | Binance change log (undated in the search result) | No page cursor; windows are the only handle |
| Mixed-case implicit names | ccxt generates exactly snake and camel per endpoint (`fapiprivate_get_income = fapiPrivateGetIncome`) | 4.5.x abstract class | A mixed form is never generated |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | When more rows exist than `limit`, Binance returns from `startTime` ascending (the ordering is undocumented) | 3 | None: the design does not rely on it; it only makes the usual case cheaper |
| A2 | ccxt charges the Entry `cost` (30) against the leaky bucket, so about 1.5 s per income call | 3 | Walk takes longer or shorter than the 63 s estimate; the 397 s deadline still bounds it |
| A3 | A `startTime` of at most 86 days back is inside Binance's "last three months" on every date; behaviour for an older one is unobserved | 3 | If the venue's reach is shorter than 85 days the first window errors loudly (the walk then raises, the derive refuses by name); confirm in the first live reading |
| A4 | `/fapi/v1/income` has no per-request span limit shorter than 7 days (a sibling endpoint's is 200 days per Binance staff) | 3 | A 7-day window could be refused; the error surfaces loudly |
| A5 | A Binance row never lacks `tranId` in practice; the fallback key covers it if it does | 3 | A missing id could let a true duplicate through only for that row |
| A6 | An `incomeType` filter of `REALIZED_PNL` or `COMMISSION` is accepted (both appear in the doc's enum; listed values only partially visible) | 3 | The walk errors loudly on the first call; fall back to the unfiltered read plus the Python filter |
| A7 | The first-day-on-floor equality holds except across a UTC midnight, where the floor is one day later | 4 | One edge flow day dropped, the safe direction |

Both A3 and A4 mean the SUMMARY records the live behaviour as unverified, as CONTEXT already requires.

## Open Questions

1. **Reach value 85 vs 93.** Recommendation 85 (section 3). Planner records it in the plan; no founder input (it is internal read logic and the safer side of an unmeasured venue rule).
2. **Composite `_okx_floor` for Binance members** (`job_worker.py:17082`). A composite with a Binance member whose history is shorter than the other members' gets the wholesale reconcile and may delete older stored composite rows. 0 Binance strategies exist on PROD (CONTEXT). Recommend: leave it, record it in the SUMMARY as a known edge; revisit when the first Binance key joins a composite. If the planner prefers to extend the floor, `_binance_*` needs its own helper and a pin.
3. **Re-raise `RateLimitExceeded`/`DDoSProtection` from the Binance inner handler** (section 5 trap 1). Recommended: yes, one clause, because the walk multiplies the request count. It slightly widens CONTEXT's "fallback unchanged"; the fallback itself is untouched.
4. **New token `daily_pnl_truncated_binance`** versus reusing `daily_pnl_fetch_error` (transient). Recommended: the new token (a deterministic ceiling is permanent, as OKX and Bybit are), at the cost of the pin updates listed in section 5.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python venv with the pinned deps | all tests | yes | ccxt 4.5.89 | none needed |
| mypy | type gate | yes | clean at HEAD, 151 files | none needed |
| Binance credentials / live venue | probing ordering, older `startTime` | no (0 Binance keys; credentials may not be entered) | - | design is order-independent and clamped; SUMMARY records both as unverified |
| Docker / local Supabase | not needed for the python unit gates in this phase | not probed | - | the phase's gates are pure unit tests with fakes |

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest (+ pytest-asyncio, xdist), mypy strict |
| Config file | `analytics-service/pyproject.toml`, `analytics-service/tests/conftest.py` |
| Quick run command | `cd analytics-service && .venv/bin/python -m pytest tests/test_ccxt_implicit_contract.py tests/test_binance_income_walk.py -q --no-cov -p no:cacheprovider` |
| Full suite command | `cd analytics-service && pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` (CI, `ci.yml:4881`; never change this string, it is pinned byte-identical) |
| Type gate | `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (`ci.yml:4745`) |
| Existing files this phase must keep green | `tests/test_exchange_harness.py tests/test_exchange.py tests/test_funding_fetch.py tests/test_fetch_mark_prices.py tests/test_walletoffset_probe.py tests/test_derivegaps_probe.py tests/test_okx_reach_guard.py tests/test_job_worker_sync_funding.py tests/test_daily_pnl_read_verdict.py tests/test_derive_broker_dailies_dualmode.py tests/test_nav_twr.py tests/test_cron_router.py` |

Baseline at HEAD: mypy clean; the baseline pytest run over eight of those files (harness, funding_fetch, fetch_mark_prices, walletoffset_probe, derivegaps_probe, okx_reach_guard, sync_funding, daily_pnl_read_verdict) completed with the runner reporting exit code 0 and no failure lines seen. Also run `npx vitest run src/lib/freshness.trade-fetch-venues.test.ts` from the repo root after touching `fetch_daily_pnl`.

### Phase Requirements -> Test Map
| Req / criterion | Behavior | Test type | Automated command | File exists? |
|-----------------|----------|-----------|-------------------|--------------|
| VDATA-01 / SC-1 | every implicit name in services/routers/scripts/tests exists on 4.5.89; ccxt version equals the pin; planted wrong names are caught | unit (AST) | `pytest tests/test_ccxt_implicit_contract.py -q --no-cov` | Wave 0 |
| VDATA-01 / SC-2 | Binance realized: windows carry `startTime`+`endTime`, start clamped to the reach and day-aligned, a caller `since_ms` older than the reach is clamped, a newer one is kept | unit | `pytest tests/test_binance_income_walk.py -k realized -q --no-cov` | Wave 0 |
| VDATA-01 / SC-2 | order independence: ascending, descending and shuffled fakes yield the same rows; a same-ms group larger than `limit` raises the named ceiling error; dedupe by (`tranId`,`incomeType`); atomic rows on mid-walk failure (no partial income plus spot) | unit | `pytest tests/test_binance_income_walk.py -k "order or dedupe or ceiling or atomic" -q --no-cov` | Wave 0 |
| VDATA-01 / SC-2 | funding: same walker, same start as realized (pinned equal at one patched clock), rows deduped, ceiling raises `FundingFetchCeilingExceeded` | unit | `pytest tests/test_funding_fetch.py tests/test_binance_income_walk.py -k funding -q --no-cov` | partly exists |
| VDATA-01 / SC-2 | deadline and truncation flags reach `daily_pnl_read_verdict` and the refusal tokens | unit | `pytest tests/test_daily_pnl_read_verdict.py tests/test_derive_broker_dailies_dualmode.py -q --no-cov` | exists, edit |
| VDATA-01 / SC-2 | derive with the REAL combiner: a Binance deposit older than the reach writes no row before the reach; stored older rows survive | integration (derive) | `pytest tests/test_okx_reach_guard.py -k "binance or Binance" -q --no-cov` (new Binance class beside the OKX one, reuse `_derive_with_real_combine`, `_BoundsDb`) | Wave 0 (class) |
| VDATA-01 / SC-2 | marks: `fapipublic_get_premiumindex` and Bybit `public_get_v5_market_tickers` are called, names exist | unit | `pytest tests/test_exchange.py tests/test_fetch_mark_prices.py -k "mark" -q --no-cov` | exists, edit |
| VDATA-01 / SC-4 | derivegaps read-only view resolves the real fapi names and refuses writes | unit | `pytest tests/test_derivegaps_probe.py -q --no-cov` | exists, edit |
| VDATA-01 / SC-3 | the six 187 criteria and census recorded | doc | VERIFICATION + SUMMARY | n/a |

### Sampling Rate
- **Per task commit:** the quick command plus the touched file's test module.
- **Per wave merge:** the "existing files" list above, `-n 4`, plus mypy.
- **Phase gate:** the full CI pytest string and mypy green, vitest freshness pin green, before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `tests/_binance_income.py`: window-honouring fake (section 7)
- [ ] `tests/test_ccxt_implicit_contract.py`: scan, binding, allowlist, pin, self-tests
- [ ] `tests/test_binance_income_walk.py`: walker, realized, funding, ceiling, atomic, shared-start pin
- [ ] a Binance class in `tests/test_okx_reach_guard.py` (or a sibling file) for the flows-bound derive gate
- [ ] Framework install: none, the venv has it

### PROOF-01 neuter recipes (each: backup, neuter, RED with the named arm, `cp` restore, `cmp`, GREEN; record all four lines verbatim)
Template (macOS `sed -i ''`); `SCR` is a scratch directory outside the repo:
```
cp analytics-service/services/<file>.py $SCR/<file>.py.bak      # byte backup
<neuter edit>                                                   # exact edit goes in the SUMMARY
pytest <command> -q --no-cov                                    # expect RED, named arm first
cp $SCR/<file>.py.bak analytics-service/services/<file>.py && cmp $SCR/<file>.py.bak analytics-service/services/<file>.py
pytest <command> -q --no-cov                                    # expect GREEN
```
Never `git checkout`, `git restore` or `git stash` on uncommitted work.

| ID | Gate | Neuter | Expected RED arm |
|----|------|--------|------------------|
| N0 | contract test on PRE-FIX code | run the new test before any rename (HEAD already fails: 4 production names, 34+ test names) | the named file:line:name list |
| N1 | contract test, production name | re-introduce `fapiPrivate_get_income` at the exchange.py call site | finding naming `services/exchange.py:<line> fapiPrivate_get_income` |
| N2 | contract test, tests scan | rename one mock back to the mixed name | finding in the test file |
| N3 | contract test can fail | delete the shape root list or the verb group in the scan | the planted-name self-test |
| N4 | order independence | replace the bisection with "restart at max timestamp" | descending and shuffled-order arms |
| N5 | ceiling | delete the one-millisecond raise (return the short result) | the same-ms-larger-than-limit arm |
| N6 | dedupe | delete the (`tranId`,`incomeType`) filter | duplicate-row arm (realized and funding) |
| N7 | clamp | drop the `max(..., reach)` | clamp arm (start older than the reach) |
| N8 | shared start | give funding its own start (no helper) | the realized-equals-funding start pin |
| N9 | atomic rows | append inside the loop again | mid-walk-failure arm (no partial plus spot) |
| N10 | flow bound | set `BINANCE_DEPOSIT_TERMINUS_DAYS = None` | the derive deposit-before-reach arm (120 invented days in the probe shape) |
| N11 | marks | revert to `fapiPublic_get_premiumindex` | the marks name arm (and the contract test) |
| N12 | probe view | restore the mixed prefixes | the view-resolves-real-names arm |
| N13 | version pin | change the asserted version to a wrong string in a copy | the pin arm |

## CI censuses and pins a new test or a changed constant moves

- No repo test inventories or counts analytics test files (grep of `src/__tests__`, `scripts`, `.github` for per-file inventories found none); `pytest -n auto --dist loadgroup` discovers the new files. The coverage floor `--cov-fail-under=80` is aggregate; the new module is covered by its own tests.
- `src/lib/freshness.trade-fetch-venues.test.ts` (vitest): the `exchange.id ==` literals inside `fetch_daily_pnl`.
- `tests/test_derive_broker_dailies_dualmode.py:2792` (`READ_INCOMPLETE_TOKENS` equality) and `tests/test_daily_pnl_read_verdict.py` (flag enumeration): move only if the new `daily_pnl_truncated_binance` token is added.
- `tests/test_nav_twr.py:1109-1114`, `:1119`, `:2894`: move with `BINANCE_DEPOSIT_TERMINUS_DAYS`.
- `tests/test_okx_reach_guard.py::TestOtherVenuesPassNoReach` binance arm: premise changes.
- Ship hygiene (CLAUDE.md): delete `TODOS.md` entry `[187-BINANCEINCOME-NEXT-MILESTONE]` (lines 1060-1064) in the same PR and name it in the CHANGELOG entry; a CHANGELOG entry for every ship, `VERSION` and `package.json` byte-equal; no `.planning` changes on the ship branch; no AI authorship trailers in commits per the user's memory (the harness attribution reminder is overridden by that rule); never write the skip-CI tokens.
- Phases 268 and 270 also edit `services/job_worker.py`: rebase before every push (CONTEXT).

## Security Domain

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no auth surface changes) | n/a |
| V4 Access Control | no | n/a |
| V5 Input Validation | yes | `_finite_float` on `income`; funding `Decimal(str())` in `_normalize_funding_row`; drop and flag malformed rows (existing) |
| V6 Cryptography | no | none hand-rolled |
| V7 Error handling and logging | yes | signed Binance request URLs carry `&signature=<HMAC>`: log only `scrub_freeform_string(str(exc))` plus the class name, never the raw exception (existing pattern at `exchange.py:2467-2472` and in the funding fetcher); the new walker must follow it |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| HMAC signature leaking into logs on a network error | Information disclosure | scrub before logging (above); a test that a raised error's logged text carries no `signature=` |
| Venue-controlled strings reaching a persisted refusal row | Tampering | refusal tokens come from the closed `READ_INCOMPLETE_TOKENS` set only |
| Unbounded walk (resource exhaustion) | Denial of service | request cap, one-ms floor, read deadline |

## Sources

### Primary (HIGH confidence)
- Installed ccxt 4.5.89: `ccxt/abstract/binance.py:531,564`, `ccxt/abstract/bybit.py:43`, `ccxt/abstract/okx.py:48`, `ccxt/async_support/binance.py:11442-11474,11598,11641,11770-11822,12260-12330`, `ccxt/base/exchange.py:7375-7391,7766`; `hasattr` probes run this session
- Repo files read this session: `services/exchange.py`, `services/funding_fetch.py`, `services/job_worker.py`, `services/broker_dailies.py`, `services/nav_twr.py`, `services/ccxt_flow_fetch.py`, `services/exchange_pagination.py`, `scripts/derivegaps_probe.py`, the tests named above, `.github/workflows/ci.yml`
- Probes run this session: `scratchpad/census2.py` (name census), `scratchpad/flowprobe.py` (flow hazard)
- https://developers.binance.com/docs/derivatives/usds-margined-futures/account/rest-api/Get-Income-History (read this session)

### Secondary (MEDIUM confidence)
- https://dev.binance.vision/t/bug-in-the-get-income-history-endpoint/2356 and https://dev.binance.vision/t/dapi-v1-income-endpoint-pagination-issue/7398 (community reports; the 200-day statement is by Binance staff on the COIN-M sibling endpoint)
- Search result for the Binance USD-M change log (`page` parameter no longer supported)

### Tertiary (LOW confidence)
- none beyond the Assumptions Log

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, no new dependency; versions read from the pin
- Architecture: HIGH for the hazard and the call-site map (probed); MEDIUM for venue behaviour (unprobeable)
- Pitfalls: HIGH, each traced to a line or a probe

**Research date:** 2026-12-07
**Valid until:** 2026-12-21 (the ccxt pin and the Binance docs are the moving parts; line numbers drift with Phases 268 and 270 editing `job_worker.py`, so re-resolve by symbol)

## RESEARCH COMPLETE
