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
- Measured on the pinned ccxt 4.5.89 (worktree venv from `requirements.txt` + `requirements-dev.txt`, mypy 2.4.0): `hasattr(ccxt.async_support.binance, name)` (class attribute) is False for `fapiPrivate_get_income` and `fapiPublic_get_premiumindex`, True for `fapiprivate_get_income` and `fapipublic_get_premiumindex`. The installed `ccxt/abstract/binance.py` reads verbatim: `fapipublic_get_premiumindex = fapiPublicGetPremiumIndex = Entry[_List]('premiumIndex', ['fapiPublic'], 'GET', {'cost': 1})` and `fapiprivate_get_income = fapiPrivateGetIncome = Entry[_List]('income', ['fapiPrivate'], 'GET', {'cost': 30})`. Each endpoint has exactly two names; a mixed form is never generated.
- Binance `GET /fapi/v1/income` (developers.binance.com, Get Income History): `limit` default 100, max 1000; "If `startTime` and `endTime` are not sent, the recent 7-day data will be returned."; "Income history only contains data for the last three months."; no `page` parameter; result ordering not stated; IP weight 30.
- Binance `GET /fapi/v1/premiumIndex` (Mark Price): `symbol` optional; response is an object or an array (oneOf); fields `symbol` (e.g. `BTCUSDT`), `markPrice`, `indexPrice`, ...; weight 1 with symbol, 10 without.
- The derive calls `fetch_all_trades(ctx.exchange, since_ms=None)` (→ `fetch_daily_pnl`) and `fetch_funding_binance(ctx.exchange, strategy_id, None)` in `services/job_worker.py`. With `since_ms=None` the realized read sends no `startTime`, so even with the right method name it would get only the last 7 days, and it reads one page of at most 1000 rows with no pagination.
- `fetch_mark_prices` (`services/exchange.py`) has no production caller (only tests and a docstring in `services/equity_reconstruction.py`). The live Binance mark path is `read_marked_equity_usd` → `fetch_positions_risk` (unified ccxt method). So the TODOS sentence "Binance marks fall back to entry price" describes `fetch_mark_prices` only, not the derive's marks. The name is still fixed because the roadmap names it and the contract test must pass.
- `scripts/walletoffset_probe.py` already uses `fapiPrivateGetIncome`, and `tests/test_walletoffset_probe.py::test_every_venue_method_the_probe_names_exists_on_real_ccxt` already checks names against real classes (class attributes, no session). That is the pattern to generalize.

### Decided autonomously
- [Method names] Q: "Which spelling replaces the mixed names?" → Selected: "The snake_case form the rest of the service uses (`fapiprivate_get_income`, `fapipublic_get_premiumindex`)" — a rename touching two call sites and their mocks, undone by a rename.
- [Contract test] Q: "How is 'every implicit ccxt call exists' checked?" → Selected: "An AST scan of `services/`, `routers/`, `scripts/` and the `main*.py` entry points for attribute names shaped like ccxt implicit methods (an API-root prefix followed by an HTTP verb, in snake or camel form), each checked with `hasattr` on the real `ccxt.async_support` class of the venue(s) the service supports (class attributes only, no instance, no network); a name that exists on none of them fails with the file, line and name. The same scan covers `tests/` so a mock carrying a name ccxt lacks fails too. A planted wrong name proves the scan can fail." — a test file, deleted or changed freely.
- [Contract test] Q: "How is a name bound to its venue?" → Selected: "`fapi`/`dapi`/`sapi`/`eapi`/`papi` prefixes (any case) must exist on the Binance class; other names must exist on at least one supported venue class. Read `tests/test_cron_router.py` (its list naming `fapiprivate_get_income`) and the read-only view in `tests/test_derivegaps_probe.py` before writing the scan, because both resolve methods by name" — a test file.
- [Contract test] Q: "Which ccxt version does the test check against?" → Selected: "Whatever is installed, which in CI is `requirements.txt`'s pin; the test asserts the installed version equals the pin so a stale local venv cannot pass it silently" — a test assertion.
- [Realized P&L window] Q: "What window does the Binance realized read cover when `since_ms` is None (the derive)?" → Selected: "Walk forward from the start of Binance's documented retention (three months) with `startTime`, paginating in 1000-row pages by advancing `startTime` past the last row, the same shape as `fetch_funding_binance`, with the same MAX_PAGES ceiling raising instead of truncating. A caller-supplied `since_ms` older than the retention start is clamped to it." — internal read logic, no schema or contract. The researcher confirms the clamp value against the docs and what Binance does with an older `startTime`.
- [Realized P&L window] Q: "What happens to days older than Binance's income retention?" → Selected: "Mirror the OKX precedent exactly: OKX's bills read has the same three-month reach (`OKX_BILLS_REACH_DAYS = 93` in `services/exchange.py`, the walk clamps an older `since_ms` to the reach), and Phase 262 OKXREACHGUARD's `_okx_bills_reach_day` in `services/job_worker.py` is how the derive keeps days before the reach from being rebuilt from funding alone. The researcher maps every place the derive uses the OKX reach and the plan gives Binance the same treatment. Days before the reach are never written as zero P&L." — follows an existing, shipped rule. If the researcher finds the OKX treatment cannot apply to Binance and a NEW user-facing rule is needed, the phase stops for the founder before any executor runs.
- [Pagination] Q: "How does the realized walk page without losing rows that share a millisecond?" → Selected: "Do not copy `startTime = last_seen_ts + 1`: one fill's REALIZED_PNL and COMMISSION rows, and funding across symbols, share a timestamp, so a page boundary inside one millisecond drops rows. Restart inclusively at the last timestamp and dedupe by (`tranId`, `incomeType`), with a test that splits a same-millisecond group across pages; the walk must not depend on result ordering, which Binance does not document. The same hole in `fetch_funding_binance` becomes reachable once its window widens, so it gets the same fix and test." — internal read logic.
- [Funding window] Q: "Does the funding read need the same window fix?" → Selected: "Yes when `since_ms` is None: same retention start, so the derive's funding is not only the last 7 days" — internal read logic.
- [Fallback] Q: "Keep the BTC/USDT spot fallback when the income read fails?" → Selected: "Unchanged in this phase. The method-name fix removes the AttributeError that made it fire every time; its existence and its DQ flag are LATENT-01's income-fallback half, which stays out of scope" — no change.
- [Marks] Q: "`fetch_mark_prices` has no production caller: fix or delete?" → Selected: "Rename only (it is called without `symbol`, so the list shape it already parses is the one returned). Deletion is a separate decision outside this phase. VERIFICATION and the hand-back say plainly that the marks half of criterion 2 is met on a function nothing in production calls" — a rename in one function.
- [PROD reading] Q: "How are SC-1/SC-5 of the 187 spec met with 0 Binance keys on PROD?" → Selected: "Record the before reading above and repeat it after deploy; both say 0 Binance keys, and the SUMMARY says plainly that no PROD number moved and why. The behaviour is proven by tests on fakes that carry the real ccxt names" — a recorded reading.
- [Proof] Q: "How is PROOF-01 met?" → Selected: "Each new gate (contract test, realized-read test, funding-read test, marks test, pagination/window tests) is run RED on the pre-fix code or a neutered copy, restored with `cp` from a byte backup and `cmp`, then GREEN, all four lines recorded verbatim in the plan SUMMARY" — test procedure.

### Settled after research (2026-12-07, orchestrator; supersedes the matching bullets above where they differ)
- [Pagination] The walk is the research's bisecting 7-day window walk (RESEARCH section 3, Pattern 1): both `startTime` and `endTime` on every request, a window is complete only with fewer than 1000 raw rows, a full window is split, a full one-millisecond window or an exhausted request cap raises, dedupe of byte-identical rows only (round 1 widened the key to the whole payload, REVIEW SF-M3), output sorted by time. This replaces "restart inclusively at the last timestamp", which depends on result ordering and so contradicts the order-independence goal. The same-millisecond test stays: a same-ms group larger than `limit` must raise the named ceiling error, never return a short read. — reversible: internal read logic.
- [Reach] `BINANCE_INCOME_REACH_DAYS = 85`, day-aligned start, one shared start helper for realized and funding (RESEARCH section 3). OKX's 93 is not reused. — reversible.
- [Days before the reach] The OKX code path itself is not reused (it is OKX-gated and only trims funding older than realized; Binance's two streams share one endpoint and one start, so `realized_reach_start` stays None). The founder's rule it carries (days before the reach are never written as zero; stored older rows survive) is met for Binance by bounding Binance flows: `BINANCE_DEPOSIT_TERMINUS_DAYS` takes the same value as the reach, through the existing single-source `flow_retention_floor` (RESEARCH section 4). No new user-facing rule; no founder question. — reversible: one constant.
- [Rate limits] The Binance inner handler re-raises `ccxt.RateLimitExceeded` and `ccxt.DDoSProtection` so a 429 mid-walk is a transient rate-limit verdict, not a permanent income-fallback refusal; the spot fallback itself is unchanged. Income rows are never mixed with spot trades: on a generic error no income row is kept and the spot fallback runs as today. A ceiling or deadline is handled before the generic `except`, stamps its flag, never falls to spot trades, and (OKX parity, `fetch_daily_pnl` docstring VREAD-07) returns the contiguous oldest prefix of whole completed windows, so a caller re-reading from the newest returned day completes the range; the derive refuses through the flag. — reversible.
- [Truncation token] New `daily_pnl_truncated_binance` (permanent, parity with OKX and Bybit), added to `READ_INCOMPLETE_TOKENS` and `_DAILY_PNL_REFUSAL_ORDER` with its pins; the deadline reuses `daily_pnl_deadline_binance` → existing `read_deadline` token. — reversible.
- [Bybit tickers] The fourth wrong name, Bybit `private_get_v5_market_tickers` in `fetch_mark_prices`, becomes `public_get_v5_market_tickers` (same function, same no-production-caller caveat). — reversible.
- [Derivegaps probe] `scripts/derivegaps_probe.py` `_GET_PREFIXES` replaces the mixed `fapiPrivate_get_`/`fapiPublic_get_` with `fapiprivate_get_`/`fapipublic_get_`. — reversible.
- [Composite floor] `_okx_floor` (composite persist) is not extended to Binance members in this phase: 0 Binance strategies exist, so no row moves. Recorded in the SUMMARY and booked in `TODOS.md` as a data-integrity follow-up (a composite with a Binance member may get a wholesale reconcile of rows older than the Binance reach). — reversible.
- [Test fake] One shared window-honouring fake `tests/_binance_income.py` (ascending, descending, shuffled order; honours `incomeType`, `startTime`, `endTime`, `limit`; fixtures relative to the patched clock), used by every rewritten Binance income test. — reversible.
- [Contract test] As RESEARCH section 8: roots from `describe()["api"]`, scan of attributes, `def` names, keywords and whole-name strings over production and tests, `fapi|dapi|sapi|eapi|papi` bound to Binance, count-pinned allowlist for prefix filters and deliberate negatives, version pin, planted-name self-tests, guard-the-guard minimum. `test_walletoffset_probe`'s check stays. — reversible.
- [Non-USD income] A counted Binance REALIZED_PNL or COMMISSION row with a nonzero income in an `asset` that is not a stable USD coin (blank counts as not stable; BNB commission is the common case) refuses the realized read by name with `daily_pnl_non_usd_binance`, mirroring OKX VREAD-06 (`daily_pnl_non_usd_okx`), census logged by count. It is never valued 1:1 as USDT. Found by the plan check: the conversion was unreachable while the method name was wrong. — reversible.
- [Rate limits, widened after review round 1] The re-raise covers all of `ccxt.NetworkError` (RequestTimeout, ExchangeNotAvailable, RateLimitExceeded, DDoSProtection in 4.5.89), not only the 429 pair: one network blip in a 26-to-266-request walk must be the transient `daily_pnl_fetch_error`, never the permanent income-fallback refusal (REVIEW WR-02 / SF-M2). — reversible.
- [Funding non-USD, after review round 1] A nonzero FUNDING_FEE row in a blank or non-stable asset is a malformed funding row (dropped and counted, or refused in the derive's raise mode), never booked as USD (REVIEW SF-M4). — reversible.
- [Stored rows before the reach, after review round 1] The derive's write floor protects a Binance key's stored rows older than the income reach, as OKX's does for its bills reach (REVIEW CR-01). — reversible.
- [Write floor, after review round 2] The derive never rewrites or names a Binance marks-owned day older than the Binance floor day (the 85-day income reach, equal to the Binance flow floor), through the same write-floor plumbing OKX uses, so a deposit older than the flow floor is never re-booked as P&L on a stored row (REVIEW-R2 R2-H1, option b, Binance only). The same hazard on OKX (90-day flow floor, pre-existing) is booked in TODOS, out of scope. — reversible.
- [Composite member, after review round 2] A transient-only realized verdict fails the stitch job as transient (as the single-key derive does) instead of degrading the member; the composite reads Binance funding in raise mode and degrades the member on malformed funding (REVIEW-R2 R2-M1, N2). — reversible.
- [Walk sizing, after review round 2] The next chunk is sized from the last completed chunk's observed density instead of doubling/halving, and a window-clipped chunk does not reset it (REVIEW-R2 WR-01-R). — reversible.
- [Gap closure, 2026-12-10, coordinator decision; REVERSES the plan-05 flow bound] VERIFICATION gaps R3-H1 and R3-H2 (a pre-floor deposit booked as P&L on marks-owned days) come from the 85-day Binance flow bound. Binance deposits and withdrawals are again fetched from the beginning of history (`BINANCE_DEPOSIT_TERMINUS_DAYS` back to None, the pre-phase behaviour), and flows dated before the earliest of the first realized day and the first mark day are dropped before the combine, so a pre-history deposit still cannot open the series with invented flat days. The protection on a Binance key's stored rows older than the 85-day income reach (`_binance_write_floor_day`, REVIEW-R2 R2-H1) stays. — reversible.
- [Gap closure, F1, founder standing rule "a dead key affects only itself"] A composite member whose realized read fails with a non-network class (AuthenticationError, PermissionDenied, ExchangeError, any `daily_pnl_fetch_error` whose `error_class` is not a ccxt NetworkError subclass) degrades only that member; only network classes fail the composite as transient. — reversible.
- [Gap closure, R3-M1] Not fixed: booked as a named limit. Accounts whose fills cluster into a few hours of the day reach the derive's 397 s read deadline at about 950 fills a day and are refused by name (`read_deadline`), never short-read. — recorded.
- [Out of scope, recorded] Binance equity anchor is the spot `fetch_balance()` (LATENT-01), so no end-to-end Binance number is claimed; per-day aggregation of Binance income rows is unchanged.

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

- The phase brief requires reading the Binance and ccxt API docs; the quotes above came from developers.binance.com (Get Income History, Mark Price) and ccxt's `python/ccxt/abstract/binance.py`. The researcher re-reads them for the open points (result ordering of `/fapi/v1/income`, behaviour of a `startTime` older than three months). Neither can be probed live (0 Binance keys, no credentials may be entered), so the SUMMARY records both as unverified against the live venue and the code must not depend on them.
- Strict mypy 2.4.0 with CI's invocation before every push.

</specifics>

<deferred>
## Deferred Ideas

- Deleting `fetch_mark_prices` (no production caller).
- LATENT-01's other halves: Binance futures wallet collateral, and one spelling of the income-fallback flag.

</deferred>
