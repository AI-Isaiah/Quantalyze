# Phase 274: BINANCEINCOME — Binance futures realized P&L, funding and marks reach the derive through methods ccxt really has - Context

**Gathered:** 2026-12-07
**Status:** Ready for planning

<domain>
## Phase Boundary

Every implicit ccxt method the analytics service calls exists on the pinned ccxt (`requirements.txt`: `ccxt==4.5.89`), so Binance futures realized P&L (`fetch_daily_pnl`, Binance branch, `services/exchange.py`) and Binance funding (`fetch_funding_binance`, `services/funding_fetch.py`) reach the per-key derive, and `fetch_mark_prices`'s Binance branch reads real mark prices. A contract test checks every implicit call name in the service, and every mock name in the tests, against the real ccxt classes. The work follows the Phase 187 spec (`.planning/milestones/v1.20-ROADMAP.md`, `### Phase 187`): its six success criteria and its census of mixed-case implicit calls, re-measured on 4.5.89.

Out of scope (stays in REQUIREMENTS Future, LATENT-01): the Binance futures wallet-collateral read and the single spelling of the income-fallback flag shared by the cron and the fetcher.

</domain>

<decisions>
## Implementation Decisions

### Measured facts this context rests on (2026-12-07)
- PROD reading taken before any code change (marker query answered PRODUCTION; read through the Supabase MCP): `api_keys` holds 0 Binance keys (bybit 5, deribit 9, mt5 11, okx 5), so 0 Binance `key_inputs:<key>` rows in `allocator_equity_derived`, 0 Binance strategies and 0 Binance `strategy_keys`. The fix changes no published number today; it changes what the first Binance key will show. The post-deploy reading repeats the same query.
- On ccxt 4.5.85 (the local venv) `hasattr(ccxt.async_support.binance(), ...)` is False for `fapiPrivate_get_income` and `fapiPublic_get_premiumindex`, True for `fapiprivate_get_income`, `fapiPrivateGetIncome`, `fapipublic_get_premiumindex`, `fapiPublicGetPremiumIndex`. To re-measure on 4.5.89 (pinned) in the plan.
- ccxt's abstract `binance.py` (master) defines each endpoint under exactly two names, e.g. `fapipublic_get_premiumindex = fapiPublicGetPremiumIndex = Entry(...)` and `fapiprivate_get_income = fapiPrivateGetIncome = Entry('income', ['fapiPrivate'], 'GET', {'cost': 30})`. A mixed form is never generated.
- Binance `GET /fapi/v1/income` (developers.binance.com, Get Income History): `limit` default 100, max 1000; "If `startTime` and `endTime` are not sent, the recent 7-day data will be returned."; "Income history only contains data for the last three months."; no `page` parameter; result ordering not stated; IP weight 30.
- Binance `GET /fapi/v1/premiumIndex` (Mark Price): `symbol` optional; response is an object or an array (oneOf); fields `symbol` (e.g. `BTCUSDT`), `markPrice`, `indexPrice`, ...; weight 1 with symbol, 10 without.
- The derive calls `fetch_all_trades(ctx.exchange, since_ms=None)` (→ `fetch_daily_pnl`) and `fetch_funding_binance(ctx.exchange, strategy_id, None)` in `services/job_worker.py`. With `since_ms=None` the realized read sends no `startTime`, so even with the right method name it would get only the last 7 days, and it reads one page of at most 1000 rows with no pagination.
- `fetch_mark_prices` (`services/exchange.py`) has no production caller (only tests and a docstring in `services/equity_reconstruction.py`). The live Binance mark path is `read_marked_equity_usd` → `fetch_positions_risk` (unified ccxt method). So the TODOS sentence "Binance marks fall back to entry price" describes `fetch_mark_prices` only, not the derive's marks. The name is still fixed because the roadmap names it and the contract test must pass.
- `scripts/walletoffset_probe.py` already uses `fapiPrivateGetIncome`, and `tests/test_walletoffset_probe.py::test_every_venue_method_the_probe_names_exists_on_real_ccxt` already checks names against real classes (class attributes, no session). That is the pattern to generalize.

### Decided autonomously
- [Method names] Q: "Which spelling replaces the mixed names?" → Selected: "The snake_case form the rest of the service uses (`fapiprivate_get_income`, `fapipublic_get_premiumindex`)" — a rename touching two call sites and their mocks, undone by a rename.
- [Contract test] Q: "How is 'every implicit ccxt call exists' checked?" → Selected: "An AST scan of `services/`, `routers/`, `scripts/` and the `main*.py` entry points for attribute names shaped like ccxt implicit methods (an API-root prefix followed by an HTTP verb, in snake or camel form), each checked with `hasattr` on the real `ccxt.async_support` class of the venue(s) the service supports (class attributes only, no instance, no network); a name that exists on none of them fails with the file, line and name. The same scan covers `tests/` so a mock carrying a name ccxt lacks fails too. A planted wrong name proves the scan can fail." — a test file, deleted or changed freely.
- [Contract test] Q: "Which ccxt version does the test check against?" → Selected: "Whatever is installed, which in CI is `requirements.txt`'s pin; the test asserts the installed version equals the pin so a stale local venv cannot pass it silently" — a test assertion.
- [Realized P&L window] Q: "What window does the Binance realized read cover when `since_ms` is None (the derive)?" → Selected: "Walk forward from the start of Binance's documented retention (three months) with `startTime`, paginating in 1000-row pages by advancing `startTime` past the last row, the same shape as `fetch_funding_binance`, with the same MAX_PAGES ceiling raising instead of truncating. A caller-supplied `since_ms` older than the retention start is clamped to it." — internal read logic, no schema or contract. The researcher confirms the clamp value against the docs and what Binance does with an older `startTime`.
- [Realized P&L window] Q: "What happens to days older than Binance's income retention?" → Selected: "They are not readable, so they are never written as zero P&L: they follow the derive's existing coverage/terminus handling for a venue whose history is shorter than the account (the flow-retention floor / `realized_terminal_day` machinery), and if no existing mechanism covers realized P&L, the researcher names the gap and the plan treats those days as uncomputable (null), per the standing rule 'never invent data'." — follows an existing rule; if a NEW user-facing treatment is needed, that becomes a founder question and the phase stops.
- [Funding window] Q: "Does the funding read need the same window fix?" → Selected: "Yes when `since_ms` is None: same retention start, so the derive's funding is not only the last 7 days" — internal read logic.
- [Fallback] Q: "Keep the BTC/USDT spot fallback when the income read fails?" → Selected: "Unchanged in this phase. The method-name fix removes the AttributeError that made it fire every time; its existence and its DQ flag are LATENT-01's income-fallback half, which stays out of scope" — no change.
- [Marks] Q: "`fetch_mark_prices` has no production caller: fix or delete?" → Selected: "Fix the name and parse both the list and the single-object response shapes; deletion is a separate decision outside this phase" — a rename in one function.
- [PROD reading] Q: "How are SC-1/SC-5 of the 187 spec met with 0 Binance keys on PROD?" → Selected: "Record the before reading above and repeat it after deploy; both say 0 Binance keys, and the SUMMARY says plainly that no PROD number moved and why. The behaviour is proven by tests on fakes that carry the real ccxt names" — a recorded reading.
- [Proof] Q: "How is PROOF-01 met?" → Selected: "Each new gate (contract test, realized-read test, funding-read test, marks test, pagination/window tests) is run RED on the pre-fix code or a neutered copy, restored with `cp` from a byte backup and `cmp`, then GREEN, all four lines recorded verbatim in the plan SUMMARY" — test procedure.

### Claude's Discretion
- Plan split (one plan or several), test file names, and helper names.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `fetch_funding_binance` (`services/funding_fetch.py`): forward pagination by `startTime = last_seen_ts + 1`, `BINANCE_PAGE_SIZE = 1000`, `MAX_PAGES = 200`, `FundingFetchCeilingExceeded` on a full final page.
- `tests/test_walletoffset_probe.py::test_every_venue_method_the_probe_names_exists_on_real_ccxt`: class-attribute `hasattr` check against `ccxt.async_support`.
- `_record_dq_flag`, `scrub_freeform_string`, `_finite_float` in `services/exchange.py`.

### Established Patterns
- Implicit ccxt calls in the service are snake_case (`private_get_v5_position_list`, `sapi_get_account_apirestrictions`, ...), two Bybit/OKX calls in `services/equity_reconstruction.py` are camelCase and real.
- Signed-request errors are scrubbed before logging (HMAC in the URL).

### Integration Points
- `services/exchange.py`: `fetch_daily_pnl` Binance branch (`exchange.fapiPrivate_get_income`), `fetch_mark_prices` Binance branch (`exchange.fapiPublic_get_premiumindex`).
- `services/funding_fetch.py`: `fetch_funding_binance`.
- `services/job_worker.py`: derive calls with `since_ms=None`; sync-funding calls with a `since_ms`. Phases 268 and 270 also edit this file: rebase before every push.
- Mocks with the wrong names: `tests/test_exchange_harness.py`, `tests/test_exchange.py`, `tests/test_funding_fetch.py`, `tests/test_job_worker_sync_funding.py`, `tests/test_derivegaps_probe.py`; prose in `routers/cron.py`, `tests/test_cron_router.py`, `services/funding_fetch.py` docstrings.

</code_context>

<specifics>
## Specific Ideas

- The phase brief requires reading the Binance and ccxt API docs; the quotes above came from developers.binance.com (Get Income History, Mark Price) and ccxt's `python/ccxt/abstract/binance.py`. The researcher re-reads them for the open points (result ordering of `/fapi/v1/income`, behaviour of a `startTime` older than three months).
- Strict mypy 2.4.0 with CI's invocation before every push.

</specifics>

<deferred>
## Deferred Ideas

- Deleting `fetch_mark_prices` (no production caller).
- LATENT-01's other halves: Binance futures wallet collateral, and one spelling of the income-fallback flag.

</deferred>
