---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
reviewed: 2026-12-09T19:23:34Z
depth: deep
files_reviewed: 22
files_reviewed_list:
  - analytics-service/routers/cron.py
  - analytics-service/scripts/derivegaps_probe.py
  - analytics-service/services/binance_income.py
  - analytics-service/services/exchange.py
  - analytics-service/services/funding_fetch.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/nav_twr.py
  - analytics-service/tests/_binance_income.py
  - analytics-service/tests/test_binance_income_walk.py
  - analytics-service/tests/test_ccxt_implicit_contract.py
  - analytics-service/tests/test_cron_router.py
  - analytics-service/tests/test_csv_analytics_runner.py
  - analytics-service/tests/test_daily_pnl_read_verdict.py
  - analytics-service/tests/test_derive_broker_dailies_dualmode.py
  - analytics-service/tests/test_derivegaps_probe.py
  - analytics-service/tests/test_exchange.py
  - analytics-service/tests/test_exchange_harness.py
  - analytics-service/tests/test_funding_fetch.py
  - analytics-service/tests/test_job_worker_sync_funding.py
  - analytics-service/tests/test_nav_twr.py
  - analytics-service/tests/test_okx_reach_guard.py
  - analytics-service/tests/test_stitch_composite_job.py
findings:
  critical: 1
  warning: 3
  info: 10
  total: 14
  necessity: 0
status: issues_found
---

# Phase 274: Code Review Report

**Reviewed:** 2026-12-09T19:23:34Z
**Depth:** deep (cross-file: the walk, both `fetch_daily_pnl` callers in the derive, the composite member, the cron tick, the persist reconcile)
**Files Reviewed:** 22 (scope `git diff 662deaf3e HEAD -- . ':!.planning'`)
**Status:** issues_found

## Summary

**Severity mapping.** This repo uses a five-level scale and the GSD frontmatter uses three tiers.
CRITICAL and HIGH count as `critical` (BLOCKER), MEDIUM as `warning`, and LOW and INFO as `info`.
Counts: **CRITICAL 0, HIGH 1, MEDIUM 3, LOW 4, INFO 6.**

What holds up, checked by reading the code and by running it:

- **The bisecting walk** (`services/binance_income.py`). Bounds are inclusive and adjacent windows
  are disjoint (`[s, s+7d-1]`). The last window ends at `now_ms`. Sub-windows are disjoint
  (`[lo, mid]`, `[mid+1, hi]`). A window counts as complete only when the RAW reply is short, and
  out-of-window rows are filtered only after that check. A full 1 ms window raises, and so does a
  spent per-(window, type) cap. Dedupe runs per window on (tranId, incomeType). The prefix is
  window-major: a window joins `joined` only after every income type of that window has returned.
- **The Binance branch of `fetch_daily_pnl`.** Income rows join `daily_pnl` only after
  `walk_binance_income` returns and the conversion accepts them. The ceiling and deadline handlers
  sit before the generic `except`, and neither reads spot trades. `RateLimitExceeded` and
  `DDoSProtection` are re-raised to the outer handler, and `DAILY_PNL_RATE_LIMIT_CLASSES` names
  both. A non-USD row returns `[]` from inside the `try`. No path mixes income rows with spot rows.
  Every short-read path stamps a flag.
- **The pinned ccxt (4.5.89, the worktree venv).** `fapiprivate_get_income` (cost 30) and
  `fapipublic_get_premiumindex` exist, and so does Bybit `public_get_v5_market_tickers`. The leaky
  bucket charges the entry cost. Measured with three `await binance().throttle(30)` calls and no
  network: **1.5 s between income requests**, so RESEARCH assumption A2 is confirmed.
- **The contract test** goes RED on a planted wrong name in all four node kinds, binds `fapi*` to
  Binance, pins the allowlist with `==`, and asserts the version pin. I ran it with 6 other phase
  test files: 5968 passed.

The defects sit at the edges, where the new 85-day reach meets code that was built around the OKX
reach (CR-01), and where the walk's request count meets the derive's deadline (WR-01) and its
error routing (WR-02). Each finding below says whether I proved it by running code or by reading it.

Necessity: I read `necessity-review.md`. No necessity finding qualifies. The guards I checked (the
malformed-reply raise, the non-list check, the ccxt rate-limit re-raise) each sit on a trust
boundary (venue data) or are load-bearing.

## Narrative Findings (AI reviewer)

## Critical Issues

### CR-01 (HIGH): a Binance key's stored first-mark row older than the 85-day reach is DELETED by the reconcile

**Files:** `analytics-service/services/job_worker.py:13300-13321` (`_covered_from` added to `_span_named`; the guard that moves it is `if venue == "okx" and ...` at `:13304`, and `_okx_write_floor` at `:12369-12380` is OKX-only too). Root cause in this phase: `analytics-service/services/binance_income.py:69` (`BINANCE_INCOME_REACH_DAYS = 85`) with `services/nav_twr.py:137`.

**Issue:** Phase 262 (WR-01, R2-01) and Phase 263 (WR-01) found this hazard for OKX and fixed it
only there. Once a venue's realized and funding input starts after a key's first NAV mark day,
`apply_marks` names that day as `covered_from` but gives it no return row. The reconcile hull then
starts on that day, and `_calendar_days_absent_from` deletes the stored row. Before this phase, a
Binance derive never reached the persist (the income call raised `AttributeError`, which led to the
spot fallback and a refusal). Now it does, and its input starts at the 85-day reach. RESEARCH
section 4 ("Stored rows older than the reach", RESEARCH:288) and the architecture table
(RESEARCH:69, "reconcile bounded to the series span: older stored rows survive, nothing new")
mapped only the funding trim. They missed the marks carve-out. This breaks the CONTEXT settled rule
"stored older rows survive".

**Proof (run, not inferred).** I drove the real derive through the phase's own harness
(`tests/test_okx_reach_guard.py::_derive_with_real_combine`, real combiner, `stored_marks=True`),
for the same scenario as `TestNightlyFirstMarkRow`: a stored row on the first mark day, marks daily
to yesterday, and realized plus funding from today-85.

| venue | first mark | oldest realized | first-mark row | deleted days |
|---|---|---|---|---|
| binance | today-92 | today-85 | **gone** | `['2026-09-08']` |
| binance | today-86 | today-85 | **gone** | `['2026-09-14']` |
| binance | today-85 | today-85 | **gone** | `['2026-09-15']` |
| binance | today-60 | today-85 | present (rewritten in-series) | none |
| binance | today-92 | today-100 (control) | present | none |
| okx | today-100 | today-85 (control) | present, value kept | none |

**Failing scenario:** a Binance key is connected and gets daily marks from its first night (day M).
85 days later the reach passes M. That night's derive deletes the key's stored `csv_daily_returns`
row for M, and no later night can restore it, because the venue no longer serves day M's income.
This hits every Binance key that lives longer than 85 days with marks, and it is deterministic. It is
latent today only because PROD has 0 Binance keys. (The same code shape would hit Bybit once a first
mark is older than 365 days. That is not yet reachable.)

**Fix:** extend the guard rather than fork it. Generalise the OKX-only branch at `:13304` to "the
venue's realized-input reach day". OKX keeps `_okx_archive_floor_day`. Binance uses the UTC day of
`now - BINANCE_INCOME_REACH_DAYS`, which is the same day `binance_income_walk_start_ms(now, None)`
starts on. Add the Binance case to `TestMarkedDeriveKeepsTheFirstMarkRow` and
`TestNightlyFirstMarkRow`, parametrised on venue, so that removing the Binance arm goes RED.

## Warnings

### WR-01 (MEDIUM): the derive's 397 s deadline refuses any Binance account with about 600 fills a day, permanently from the second attempt

**Files:** `analytics-service/services/binance_income.py:169-207` (the bisection throws away every full reply), `analytics-service/services/exchange.py:318` (`DAILY_PNL_READ_DEADLINE_S = 397.0`), `analytics-service/services/job_worker.py` (`_deadline_is_a_repeat`, repeated `read_deadline` becomes permanent).

**Issue:** ccxt charges each `/fapi/v1/income` call 30 tokens at a 50 ms refill. I measured
**1.5 s per request**. The bisection discards each 1000-row full reply and re-requests both halves,
so the request count roughly doubles every time a window's row count crosses another power of two
over 1000. I ran the real `walk_binance_income` against `tests/_binance_income.py` (85 days, every
fill gives one COMMISSION row and every second fill a REALIZED_PNL row):

| fills/day | requests | walk time at 1.5 s |
|---|---|---|
| 100 | 26 | 39 s |
| 300 | 122 | 183 s |
| 600 | 266 | **399 s** |
| 1000 | 268 | **402 s** |

The 274-01 SUMMARY sized the request cap so that it would NOT refuse "an account with about 600
fills a day (... about 312 [requests])", then said the deadline "still bounds the whole walk". It
never multiplied 312 by the per-request cost: 468 s, more than the 397 s deadline. RESEARCH:251
costed only the minimum walk (28 + 14 requests, about 63 s).

**Failing scenario:** a Binance futures bot doing about 25 fills an hour. On the first attempt the
derive stamps `daily_pnl_deadline_binance` and refuses as transient (`read_deadline`). On attempt
2+ the refusal is permanent. The key is marked `read_incomplete:` in the book every night and never
publishes. The funding read and the throttle that other derive calls share make it worse. The
refusal is named, never silent, but it is user-facing and certain for that account class.

**Fix (founder or planner choice, every option is reversible):** (a) when a 7-day window is full,
split it straight into its 7 UTC days, not a binary tree, so one heavy week costs about 8 requests,
not 15 to 31. Order independence is kept, because each day is still re-read whole. (b) Size a
Binance-specific deadline from the measured 1.5 s per request. (c) Accept the refusal for heavy
accounts and record it as a known limit. Whichever you choose, add a test that pins the request
count for a 600-fills-a-day fixture against `DAILY_PNL_READ_DEADLINE_S / 1.5`.

### WR-02 (MEDIUM): a transient network error at any of the walk's 26 to 266 requests becomes a PERMANENT refusal plus a spot read

**File:** `analytics-service/services/exchange.py:2563-2609` (only `RateLimitExceeded`/`DDoSProtection` are re-raised; `RequestTimeout`, `NetworkError`, `ExchangeNotAvailable`, `OnMaintenance` all reach the generic `except Exception`).

**Issue:** the generic handler stamps `daily_pnl_binance_income_fallback`. That token is not in
`_TRANSIENT_REFUSAL_TOKENS` (`job_worker.py:5336`, which holds only `daily_pnl_fetch_error` and
`read_deadline`), so the derive refuses permanently. On a permanent refusal,
`_refuse_incomplete_read` marks the key `read_incomplete:` and enqueues the compose "so the book
names it at once". RESEARCH:298 gave the reason to re-raise a 429: "with a 40-request walk instead
of one call, a rate limit mid-walk becomes a permanent refusal". That argument applies word for word
to a timeout. The walk also multiplies the exposure 26 to 266 times compared with the old single
call. The same `RequestTimeout` on OKX or Bybit reaches the outer handler as `daily_pnl_fetch_error`,
which is transient and retried. The handler also spends one more signed request on the BTC/USDT spot
fallback, which the derive then throws away.

**Failing scenario:** one `ccxt.RequestTimeout` at request 17 of a 26-request walk. The fallback
fires, the job fails permanently, and the key shows as refused until the next nightly run, while an
OKX key hit by the same blip retries within the run.

**Fix:** widen the re-raise arm to the ccxt network family the other venues treat as transient,
`except (ccxt.NetworkError,): raise`. `DDoSProtection`, `RateLimitExceeded`, `RequestTimeout` and
`ExchangeNotAvailable` all subclass `NetworkError` in ccxt 4.5.89. The outer handler then stamps
`daily_pnl_fetch_error` plus the class. Keep the spot fallback for endpoint and permission failures
(`ExchangeError`, `BinanceIncomeReplyMalformed`). Add a test beside
`test_a_mid_walk_rate_limit_is_not_swallowed_into_the_spot_fallback` that uses `RequestTimeout`.
This narrows a CONTEXT decision ([Rate limits] named only 429 and DDoS), so record it as a
reversible deviation.

### WR-03 (MEDIUM, existing consumer fed by new paths): the stitched-composite member reads Binance `fetch_daily_pnl` without draining its flags

**File:** `analytics-service/services/job_worker.py:15705` (`realized = await fetch_all_trades(ctx.exchange, since_ms=None)` in `_reconstruct_ccxt_member`; no `get_and_clear_last_dq_flags()` or `daily_pnl_read_verdict` anywhere in the function, checked from `:15650` to `:15860`).

**Issue:** the phase's contract is that a ceiling returns the contiguous OLDEST prefix and "the
derive refuses through the flag" (CONTEXT settled [Rate limits], exchange.py docstring). Only the
single-key derive (`:10868-10950`) reads the flag. The composite member uses the result as complete
in three cases:
- **Ceiling.** The newest windows are missing. Funding is read in full, so on those days funding
  is combined with zero realized P&L: invented days.
- **Generic failure.** BTC/USDT spot fills (`order_type` `market`/`limit`) are combined as the
  member's realized stream. That is the exact substitution `routers/cron.py`'s
  `_FETCH_INCOME_FALLBACK_FLAG` comment forbids.
- **Non-USD.** `[]` returns, and that degrades visibly only if funding is non-empty
  (`realized_stream_unavailable`).

The OKX prefix has the same gap today, so this is not new code. But the Binance prefix, refusal
and spot shapes reach this caller for the first time, and the method-name fix makes the spot
fallback a live path, no longer a constant one.

**Failing scenario:** a composite with one Binance member whose 1 ms window is full (or whose
income read times out). The composite publishes a series whose Binance leg is short or made of spot
fills, and nothing names it. It is latent: 0 Binance strategies on PROD.

**Fix:** drain the flags on the statement after the call, the same way as `:10889`, and turn any
`daily_pnl_read_verdict(...).reasons` into `_CcxtMemberDegrade("realized_stream_unavailable")`.
Re-raise `ccxt.RateLimitExceeded` on `.rate_limited`, which the composite arm already treats as
transient. One test per venue-independent reason.

## Info

### IN-01 (LOW): "realized and funding start on the same UTC day by construction" holds only for one clock

**Files:** `analytics-service/services/binance_income.py:5-6` (module docstring), `services/exchange.py:2512`, `services/funding_fetch.py:407` (each read calls `_now_ms()` itself).

**Issue:** the derive runs the realized walk (at least 39 s at 1.5 s per request, up to the deadline)
and then the funding walk. If the two straddle 00:00 UTC, funding starts one day later than realized.
Day D then has realized P&L without its funding, a one-day funding delta with no flag.
`test_shared_start_realized_and_funding_send_the_same_first_start_time` pins the single-clock case
only. The cron runs at 05:30 UTC, so this is rare, but retries can land anywhere. The OKX helper's
docstring states and accepts the equivalent one-day delta. This one claims it cannot happen.

**Fix:** either pass one `now_ms` (or start) from the derive to both reads, or correct the
docstring to the OKX wording.

### IN-02 (LOW): a row whose `time` does not parse is kept by the walk, then silently dropped or crashes downstream

**Files:** `analytics-service/services/binance_income.py:196-200` (kept, outside any window check), `services/exchange.py:2147-2163` (`"timestamp": item.get("time", "")`, no malformed flag).

**Issue:** pandas 2 with `format="ISO8601"` turns a blank or missing `time` into `NaT`, and
`groupby("date")` drops it, so the P&L vanishes with no `daily_pnl_malformed_binance` flag. I ran
this. A non-ISO string such as `"n/a"` raises `ValueError` in `transforms`, which crashes the derive.
D-12 says a malformed row is dropped and flagged. Here it is neither. Binance sends `time` as an int,
so this is reachable only through schema drift.

**Fix:** in `_binance_income_to_daily_pnl`, treat a non-int-parsable `time` like a non-finite
income: drop it and stamp `daily_pnl_malformed_binance`.

### IN-03 (LOW): the clamp skips days the venue still serves and does not say so

**Files:** `analytics-service/services/binance_income.py:121-131`, `services/funding_fetch.py:405-408` (no log at all), `services/exchange.py:2514-2519` (INFO only).

**Issue:** the reach is 85 days, and the venue documents about three months (89 to 92 days). A sync
or cron checkpoint between those two ages is clamped forward. The returned payload starts later
than asked, and the caller advances its cursor. The days in between are never read, and no flag
names them. The OKX precedent clamps the same way, but its 93-day reach is not shorter than its
venue's window. TODOS already books the OKX analogue ("add a WARNING log at the clamp and carry or
clear the flag").

**Fix:** log at WARNING in both reads, and stamp a DQ flag the cron can read the way it reads the
OKX clamp report.

### IN-04 (LOW): FUNDING_FEE rows get no non-USD check, and a blank asset becomes `"USDT"`

**File:** `analytics-service/services/funding_fetch.py` (`currency=item.get("asset", "USDT") or "USDT"`), consumed by `services/broker_dailies.py:184-215`, which ignores currency.

**Issue:** this is the opposite of the realized rule the phase added ("a blank asset counts as not
stable"). Funding in a non-stable asset is summed 1:1 as USD. It is existing behaviour shared with
OKX and Bybit. It is reachable for Binance now that the read works.

**Fix:** apply `is_stable_value` to funding rows in the derive and refuse by name, or book it with an
owner.

### IN-05 (INFO): the contract scanner does not see dotted patch strings

**File:** `analytics-service/tests/test_ccxt_implicit_contract.py:169-174`

**Issue:** `MagicMock(**{"fapiPrivate_get_income.return_value": ...})` and
`patch("pkg.mod.exchange.fapiPrivate_get_income")` are not whole-identifier strings, so the scan
misses them. Nothing in the tree uses that form today (grep found none). The module's "cannot see"
list does not name it. The "any venue" binding for names without a `fapi`-style prefix also accepts
a Bybit name in an OKX branch, which the docstring admits.

**Fix:** split a string constant on `.` and consider each segment, or add the form to the
documented blind spots.

### IN-06 (INFO): `nav_twr` copies the reach at import

**File:** `analytics-service/services/nav_twr.py:55,137`

**Issue:** `binance_income.py:61-62` keeps its constants non-`Final` so that a test can monkeypatch
them at call time. `BINANCE_DEPOSIT_TERMINUS_DAYS` binds the value at import, so a test that lowers
the reach moves the walk but not the flow floor. Production is unaffected.

### IN-07 (INFO): the walk reads only REALIZED_PNL and COMMISSION

**File:** `analytics-service/services/exchange.py:2521`

**Issue:** `INSURANCE_CLEAR` (liquidation clearance), `DELIVERED_SETTELMENT`, `COMMISSION_REBATE` and
`API_REBATE` reach neither the daily P&L nor the flows. This is existing behaviour, already stated by
`scripts/walletoffset_probe.py:53` ("every other income type is counted and summed nowhere"), and
CONTEXT puts aggregation out of scope. Now that the read works, it matters for any liquidated or
quarterly-delivery account.

### IN-08 (INFO): BNB-fee accounts are refused every night by design

**File:** `analytics-service/services/exchange.py:2129-2137`

**Issue:** "Pay fees with BNB" is a common Binance setting. Every such key gets
`daily_pnl_non_usd_binance` (permanent) every night. This follows CONTEXT settled [Non-USD income]
and is not a defect. It is noted so that the first Binance key's refusal does not read as a bug.

### IN-09 (INFO): TODOS entries this phase closes are still present

**File:** `TODOS.md:1060-1064` (`[187-BINANCEINCOME-NEXT-MILESTONE]`), `TODOS.md:2255` (`[167.1.2.2.2-BINANCE-INCOME-PAGINATION]`: "Done when it paginates or stamps `daily_pnl_truncated_binance`", now true).

**Issue:** CLAUDE.md rule (b) says the ship deletes closed entries in the same PR and names them in
the CHANGELOG. This is a reminder for `/gsd-ship`, not a code defect.

### IN-10 (INFO): duplicate decorator

**File:** `analytics-service/tests/test_funding_fetch.py:180-182` (`@pytest.mark.asyncio` twice around `parametrize`). Harmless.

---

_Reviewed: 2026-12-09T19:23:34Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure hunter findings (round 1, MEDIUM and above)

Overlaps: SF-M1 extends WR-03; SF-M2 equals WR-02; SF-M4 equals IN-04 raised to MEDIUM; SF-M5 extends IN-02.

### SF-M1 (MEDIUM): three callers of `fetch_all_trades` never drain the DQ flags
`services/job_worker.py::_reconstruct_ccxt_member`, `routers/exchange.py` `/fetch-trades`, `routers/portfolio.py::verify_strategy` call `fetch_all_trades` and never read `get_and_clear_last_dq_flags` / `daily_pnl_read_verdict`. A Binance non-USD refusal (`[]`), a ceiling/deadline prefix or the spot fallback reads as a complete read: `/fetch-trades` advances `last_sync_at` and returns 200 with 0 trades; `verify_strategy` answers "Insufficient trade history" (false) or computes metrics from spot fills; the composite member gap-fills after a prefix.

### SF-M2 (MEDIUM): a transient failure mid-walk becomes a permanent refusal plus spot fallback
Same as WR-02. Re-raise `ccxt.NetworkError` (covers RequestTimeout, ExchangeNotAvailable, RateLimitExceeded, DDoSProtection in 4.5.89).

### SF-M3 (MEDIUM): the dedupe key can silently drop real rows
`services/binance_income.py::_dedupe_key` keys on (tranId, incomeType); two real rows sharing a tranId with different payloads collapse to one with no count or log. Disjoint windows and the `lo <= t <= hi` filter mean only unparseable-time rows can repeat, so the key is broader than needed.

### SF-M4 (MEDIUM): the funding side never checks `asset`; a blank asset is assumed USDT
`services/funding_fetch.py::fetch_funding_binance` / `_normalize_funding_row` (`currency or "USDT"`), summed as USD by `broker_dailies.funding_rows_to_daily_pnl_records`. Opposite of the realized rule.

### SF-M5 (MEDIUM): rows with a missing/odd `time` or `income` are not handled like other malformed rows
Missing `income` becomes `price: 0.0` (invented zero); float/ISO/missing `time` survive raw and crash or drop downstream; a huge digit `time` makes `datetime.fromtimestamp` raise `OSError` inside the branch's `try`, which falls to the permanent spot fallback.
