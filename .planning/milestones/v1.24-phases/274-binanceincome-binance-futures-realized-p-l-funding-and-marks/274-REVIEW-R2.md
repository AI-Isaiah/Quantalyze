---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
round: 2
reviewed: 2026-12-09T22:30:00Z
depth: deep
files_reviewed: 14
files_reviewed_list:
  - analytics-service/routers/exchange.py
  - analytics-service/routers/portfolio.py
  - analytics-service/services/binance_income.py
  - analytics-service/services/exchange.py
  - analytics-service/services/funding_fetch.py
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_binance_income_walk.py
  - analytics-service/tests/test_exchange_harness.py
  - analytics-service/tests/test_fetch_trades_read_refusal.py
  - analytics-service/tests/test_funding_fetch.py
  - analytics-service/tests/test_okx_reach_guard.py
  - analytics-service/tests/test_raw_5xx_census.py
  - analytics-service/tests/test_stitch_composite_job.py
  - analytics-service/tests/test_verify_strategy_read_refusal.py
findings:
  critical: 1
  warning: 2
  info: 7
  total: 10
  necessity: 0
status: issues_found
---

# Phase 274: Code Review Report, round 2 (re-review of the round 1 fixes)

**Reviewed:** 2026-12-09
**Depth:** deep. I re-ran the round 1 reproductions against HEAD `5803fc7be`, drove the real walk
with a window-honouring fake, and drove the real derive and the real composite through the
phase's own harnesses.
**Scope:** the fix diff `git diff 10d1de44f HEAD -- . ':!.planning'` (commits 3afcae348,
7c87c8183, eacde581e, bac3d5944, 74b9e356e, 2a304e164, a3e53c260, 5f6edffeb). I read the full phase
diff `662deaf3e..HEAD` for context.
**Status:** issues_found

## Summary

**Severity mapping (same as round 1).** CRITICAL and HIGH count as `critical`, MEDIUM as
`warning`, LOW and INFO as `info`.
Counts: **CRITICAL 0, HIGH 1, MEDIUM 2, LOW 1, INFO 6.**
- HIGH 1 is new, a phase-level miss from round 1.
- MEDIUM 2: one is new and the fixes introduced it. The other is what remains open of WR-01.

Gates run at HEAD:
- The 10 phase-relevant test files (`test_binance_income_walk`, `test_fetch_trades_read_refusal`,
  `test_verify_strategy_read_refusal`, `test_funding_fetch`, `test_okx_reach_guard`,
  `test_stitch_composite_job`, `test_exchange_harness`, `test_raw_5xx_census`,
  `test_daily_pnl_read_verdict`, `test_ccxt_implicit_contract`): **5786 passed**.
- CI's mypy invocation (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/
  routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): **Success: no
  issues found in 152 source files**.

Necessity: I read `necessity-review.md`. None of the fix-round code qualifies. The new guards sit
on venue-data trust boundaries (time and income parsing, the funding asset check) or are
load-bearing (the verdict drains).

## Per-finding verdicts

| id | verdict | evidence |
|---|---|---|
| CR-01 | **RESOLVED** | Rerun table and neuter check below. |
| WR-01 | **PARTIAL** | The cited 600 and 1000 fills/day class is fixed: 266/268 requests become 157 (about 236 s). Order independence, completeness and the whole-window prefix all hold, measured below. The root cause, power-of-two request cliffs, remains. Steady load still crosses the 397 s budget at about **1150 fills/day**. Open as WR-01-R below (MEDIUM). |
| WR-02 | **RESOLVED** | `except ccxt.NetworkError: raise` (`services/exchange.py`, Binance branch) sits after the two stop handlers and before the generic fallback. In ccxt 4.5.89, `RequestTimeout`, `ExchangeNotAvailable`, `OnMaintenance`, `DDoSProtection`, `RateLimitExceeded` and `InvalidNonce` (recvWindow drift, which matters on a walk of up to 400 s) all subclass `NetworkError`. I checked this in the venv. `BadResponse`/`NullResponse` do not, and they correctly keep the fallback. The new test drives `RequestTimeout` and `ExchangeNotAvailable` at call 5: `daily_pnl_fetch_error` plus the class, no fallback flag, no spot read. CONTEXT records the widening. |
| WR-03 | **RESOLVED as specified**, with a new issue | Permanent tokens degrade the member, and a rate limit is re-raised to the stitch's 429 arm. Measured for binance, okx and bybit, it comes back `FAILED`/`transient`. But round 1's own fix text ("turn any reason into a degrade") routes the TRANSIENT `daily_pnl_fetch_error` to a degrade too. See R2-M1. |
| SF-M1 | **RESOLVED** | All three callers now drain on the statement after the call: `/fetch-trades`, `verify_strategy` and `_reconstruct_ccxt_member`. They refuse or degrade on any `daily_pnl_read_verdict` reason. A grep of `src/` finds no TypeScript caller of either route. `/fetch-trades` is named only in `debug-key-flow` (a different Python route), and STATUS_CONTRACT and the route's own comment both call `/api/verify-strategy` dead. So the 424 shape has no TS consumer to break. The census pin moved 29 → 31 with a reason. The `fetch_daily_pnl` entry seam resets the buffer (`_LAST_DQ_FLAGS.set({})`), so no earlier call's flag can leak in. The other callers already drained: the cron, the queued sync at `job_worker.py:2432`, the derive and `okx_archive_job`. Note: this change applies to every venue, not just Binance. An OKX non-USD or OKX/Bybit truncated read now answers 424 on both dead routes. That matches the cron's "a degraded window is not stored" rule. |
| SF-M2 | **RESOLVED** | Same fix as WR-02. |
| SF-M3 | **RESOLVED** | `_dedupe_key` is now the sorted repr of every (key, value) pair. Chunks inside a window are contiguous and disjoint (`cursor = chunk_end + 1`), and every kept timed row passes `lo <= t <= hi`, so a timed row can be kept at most once. I confirmed it with exact tranId-set equality on every walk below. The new test proves two rows sharing a tranId with different payloads both survive. Stale prose remains (IN-R2-01). |
| SF-M4 | **RESOLVED** | A nonzero `FUNDING_FEE` in a blank or non-stable asset is dropped and counted, and `_raise_if_malformed` refuses it in the derive's `on_malformed="raise"` mode. A zero amount passes. `is_stable_value` is case-insensitive. One new edge case is IN-R2-04. |
| SF-M5 | **RESOLVED** | A missing `income` becomes `_finite_float(None)`, which is None, so the row is malformed and flagged. `time` goes through `_parse_time_ms`, then `fromtimestamp` guarded by `(ValueError, OverflowError, OSError)`. An unparseable time is dropped and stamps `daily_pnl_malformed_binance`. The old post-loop digit conversion is gone. The test covers missing, float, ISO, text and an out-of-range 20-digit string. The check order is finite income, then non-USD census, then time, so a non-USD row with a bad time still refuses the read. That is correct: the refusal is the stronger verdict. |

### CR-01: rerun of the round 1 reproduction (real derive, real combiner, `stored_marks=True`)

The scenario matches round 1. A stored row sits on the first mark day, marks run daily to
yesterday, and realized plus funding start at the oldest-input day shown.

| venue | first mark | oldest realized | first-mark row after the derive | deleted days |
|---|---|---|---|---|
| binance | today-92 | today-85 | **kept (0.0123)** | none |
| binance | today-86 | today-85 | **kept (0.0123)** | none |
| binance | today-85 | today-85 | **kept (0.0123)** | none |
| binance | today-84 | today-85 | rewritten in-series | none |
| binance | today-60 | today-85 | rewritten in-series | none |
| okx | today-100 | today-85 | kept (control) | none |
| bybit | today-92 | today-85 | gone (unchanged, not reachable: Bybit's input reaches 365 days, round 1 noted this) | `['2026-09-08']` |

**Neuter check.** I patched `services.job_worker._realized_reach_floor_day` to the old OKX-only
rule and ran the new `TestBinanceNightlyFirstMarkRow` for 92, 86 and 85. All three go RED (an
`AssertionError` was raised in each). So the test can fail, and the Binance arm is what keeps it
green.

On the clock: `_binance_income_reach_day(_utc_now())` is read after the walk's own `_now_ms()`. A
UTC midnight between the two can only move the floor one day later. That shifts a first mark that
already has a base, and that mark's row is written in-series, so the direction is safe.

⚠️ The fix comment at `job_worker.py` (span block) says *"a Binance read never produces a day
before its walk start, so no other row older than it is written or named by the span"*. That is
false for marks-owned days. See R2-H1.

## Critical Issues

### R2-H1 (HIGH, new; phase-level, missed in round 1): a Binance marks-owned day older than the 85-day flow floor is REWRITTEN with its deposit counted as P&L

**Files:**
- `analytics-service/services/nav_twr.py:137`: `BINANCE_DEPOSIT_TERMINUS_DAYS = BINANCE_INCOME_REACH_DAYS`. This phase changed it from `None`. The pre-phase comment read "Binance has no known deposit-history cap → None → never segments".
- `analytics-service/services/job_worker.py`, span and write block: `_okx_write_floor` is None for Binance, and the marks own every day from `covered_from`.
- The DQ-02 coverage guard (`flow_coverage_terminus_day` / `flow_coverage_gap_evidence`, `job_worker.py:11768`) is not involved. It keys on the first RETURN day versus the floor (`pd.Timestamp(first_return_day) >= terminus` gives None), not on marks-owned days, and with no flow fetched it finds no evidence.

**Issue:** the marks own every day from the first mark day. Their return for day D is the NAV
change net of D's external flows, and those flows come from a fetch bounded at `now - 85 days`.
Once a flow day passes 85 days, the flow is no longer fetched. The marks then read the NAV jump as
P&L, and the derive upserts that value over the row an earlier night stored correctly.

**Proof (run).** The real derive used `_derive_with_real_combine(..., stored_marks=True,
transfers=<fake honouring since>, real_flow_rows=True)`. Marks run daily from today-92, NAV rises
10/day, and a 5000 USDT deposit lands on day D and in the NAV. The stored row on D is 0.0123.

| case | flow floor | flow fetch `since` | row on D after the derive |
|---|---|---|---|
| binance, D = today-70 (inside the floor) | 85 d | reach | 9.98e-05 (correct) |
| binance, D = today-88 | **disabled (`None`, pre-phase)** | 0 | **9.997e-05 (correct)** |
| binance, D = today-88 | **85 d (HEAD)** | reach | **0.0501, the deposit booked as +5.0%** |
| okx, D = today-96, first mark today-100 | 90 d (pre-existing) | floor | 0.0501 |

The discriminating pair is rows 2 and 3: same deposit day, same marks, only the floor changes.
The outcome is `DONE` in every case. Nothing is flagged.

**Failing scenario:** a Binance key gets nightly marks, and its owner deposits 5000 on day D. Every
night for 85 days the stored row for D is correct. On the night D passes the 85-day flow floor, the
derive overwrites D with a +5% return (a withdrawal gives a loss), and every later night keeps it
that way. This is deterministic for every Binance key with marks and any deposit or withdrawal. It
is latent only because PROD has 0 Binance keys. It breaks the CONTEXT settled rule "stored older
rows survive". The flow bound was added under [Days before the reach] to stop a 200-day-old deposit
from opening the series. It also strips flows from days the marks still own.

**OKX (pre-existing, not this phase's diff, routing needed):** the same harness shows the same
overwrite on OKX, whose flow floor is 90 days, for a marks-owned day older than it. This becomes
live on PROD as soon as an OKX key's marks run older than 90 days. I did not measure how old the
oldest PROD mark is.

**Fix (the planner's choice):**
- (a) Binance: the venue serves deposit history beyond 85 days. Fetch flows from the first mark day
  (or `since=0`, as before the phase), and clip flows older than the series' first return day before
  the combine, so a pre-reach deposit still cannot open the series. That keeps the purpose of the
  bound without stripping flows from marks-owned days.
- (b) For any venue with a real flow cap (OKX's 90 days): never rewrite or name a marks-owned day
  older than `flow_retention_floor(venue, now)`. That means a write and span floor of
  `max(<realized floor>, <flow floor>)` for those days, the way `_okx_write_floor` bounds the bills
  side.

Pin it with the table above as a test. The neuter is the floor set back to 85 with (a) removed, and
it must go RED on row 3. Also correct the CR-01 fix comment.

## Warnings

### R2-M1 (MEDIUM, new; introduced by the WR-03 fix): a TRANSIENT realized-read failure permanently degrades a composite member instead of retrying the job

**File:** `analytics-service/services/job_worker.py`, `_reconstruct_ccxt_member`, the new block
after `fetch_all_trades`:
```python
if _realized_verdict.reasons:
    _refusal_tokens = [_realized_refusal_token(r) for r in _realized_verdict.reasons]
    raise _CcxtMemberDegrade(next((t for t in _DAILY_PNL_REFUSAL_ORDER if t in _refusal_tokens), ...))
```

**Issue:** `daily_pnl_fetch_error` is in `_TRANSIENT_REFUSAL_TOKENS`, and the single-key derive
retries it. Since WR-02 it is also what every mid-walk ccxt `NetworkError` becomes. The member
block treats it like a permanent refusal. Only `.rate_limited` is re-raised. Everything else
becomes a `_CcxtMemberDegrade`, which the stitch records in `degraded_members`. The composite then
completes WITHOUT that leg.

The same `RequestTimeout` raised one call later, from `fetch_funding_*`, escapes to the generic arm
and is classified transient (`job_worker.py:1591`, `ccxt.NetworkError → transient`), so the job
retries. One error class, two outcomes, depending on which read it hit.

**Proof (run).** I used the test module's own `_ccxt_fetch_patches(realized_dq_flags=...)` with a
Deribit member plus one ccxt member:

| member venue | flags stamped by the realized read | outcome |
|---|---|---|
| binance / okx / bybit | `daily_pnl_fetch_error`, class `RequestTimeout` | **`DONE`**, `degraded_members = [{seq: 2, venue, reason: 'daily_pnl_fetch_error'}]` |
| binance / okx / bybit | `daily_pnl_fetch_error`, class `RateLimitExceeded` | `FAILED`, `transient` (correct) |

**Failing scenario:** one Binance read timeout, one OKX 502, or one `InvalidNonce` at request 17
of the walk. The composite publishes as complete with that member's leg removed. Its numbers change
until the next composite build, though a retry minutes later would have read the member in full. It
is user-facing, because the published composite changes. The new test covers only the three
permanent Binance flags, so nothing pins this.

**Fix:** before the degrade, treat a verdict whose tokens are all transient as transient. For
example:
```python
if set(_refusal_tokens) <= _TRANSIENT_REFUSAL_TOKENS:
    raise ccxt.NetworkError("stitch_composite: realized read failed transiently")
```
This reaches the generic arm, which is transient by the classifier. `read_deadline` cannot occur
here because no deadline is passed. Add the `RequestTimeout` row above as a test, parametrised on
venue.

### WR-01-R (MEDIUM, the open part of WR-01): the walk still hits a power-of-two cliff and refuses accounts above about 1150 fills/day that a page-efficient walk would fit

**File:** `analytics-service/services/binance_income.py::_read_window_type`. Carried spans are
dyadic fractions of the window. A span doubles only after a reply under half a page, and halves on
a full one, so leaves hold between about a quarter and a whole page.

**Measured.** I used the real `walk_binance_income` over a bisect-backed fake that honours
`incomeType`, `startTime`, `endTime` and `limit`. Each fill is one COMMISSION row, every second fill
one REALIZED_PNL row, over 85 days. At 1.5 s per request the budget is 397 / 1.5, about 264
requests. The page-count floor is ⌈rows/999⌉ per type.

| fills/day (random times) | requests | est. s | page-count floor |
|---|---|---|---|
| 600 | 174 | 261 | 78 |
| 1000 | 157 | 236 | 129 |
| 1100 | 208 | 312 | 143 |
| **1150** | **317** | **476 (over)** | 149 |
| 1400 / 1700 / 2000 | 316 | 474 (over) | 180 / 219 / 258 |

So accounts from about 1150 to about 2000 fills/day (48 to 83 fills an hour) are refused, first as
transient and then permanently from attempt 2. Yet a walk that fills its pages fits under the
budget up to about 2000/day. A second cost, smaller: on the last chunk of a window the span becomes
the clamped tail, so after a burst the ramp-up restarts in every window. With one 20k-fill day and
2 fills/day otherwise, the walk sends 214 requests. A variant that ignores the clamp sends 165.

**What did hold (the round 2 brief's checks):**
- With ascending, descending and shuffled venue order, the walk sends the **identical request
  sequence** and returns the exact row set, measured on a bursty 186-request fixture.
- A deadline that fires after k = 1, 5, 17, 40, 80, 120 or 150 requests returns exactly the rows of
  the whole windows before the stopped one, every time.
- The per-(window, type) cap of 200 is not threatened by a ramp from a tiny carried span (about 30
  doublings at most).

**Also:** the new pin is `assert len(venue.calls) <= 160`, a literal. It is not tied to
`DAILY_PNL_READ_DEADLINE_S / 1.5` as round 1 asked, so a deadline change would not move it. And no
CONTEXT bullet records the limit that remains. CONTEXT has "after review round 1" bullets for
WR-02, SF-M4 and CR-01, none for WR-01.

**Fix (choose one):**
- (a) Estimate the next span from the observed density, for example
  `span = clamp(span * 0.8 * limit / max(len(reply), 1), 1, window_span)`. Do not use pure
  doubling, and do not let a window-end clamp overwrite the carried span. Rows stay
  order-independent, because a full reply still bisects.
- (b) Record the limit of about 1150 fills/day as an accepted, reversible limit in CONTEXT and the
  SUMMARY (option (c) of round 1).

Either way, express the pin as `requests * 1.5 < DAILY_PNL_READ_DEADLINE_S` over the fixture.

## Info

### IN-R2-01 (LOW): the dedupe is still described as (tranId, incomeType) in two places
`services/funding_fetch.py` (the `fetch_funding_binance` docstring, "deduplicates by (`tranId`,
`incomeType`)") and the CONTEXT settled [Pagination] bullet. SF-M3 changed the key to the whole
payload. A reader trusting either will misjudge what merges.

### IN-R2-02 (INFO): the 424 `code` is the alphabetically first reason
`routers/exchange.py` and `routers/portfolio.py` pass `code=_read_verdict.reasons[0]` (the verdict
sorts reasons). The worker names reasons through `_DAILY_PNL_REFUSAL_ORDER`. With
`fetch_error + truncated_okx`, the code says `daily_pnl_fetch_error` while `recoverable` is
`False`. There is no consumer today.

### IN-R2-03 (INFO): STATUS_CONTRACT §7 still lists the old `fetch_trades` / `verify_strategy` arms
`analytics-service/docs/STATUS_CONTRACT.md:594-600` enumerates `fetch_trades`' statuses without the
new 424, and names `verify_strategy` only by its 400 arms. The census test was updated. The
document was not.

### IN-R2-04 (INFO): a signalling-NaN funding amount now raises outside the walk's `try`
`services/funding_fetch.py`: the new `row["amount"] != 0` compares a `Decimal`. `Decimal('sNaN')`
parses in `_normalize_funding_row`, and `Decimal('sNaN') != 0` raises `InvalidOperation` (checked).
This is venue schema drift only. Before the fix, the row passed through.

### IN-R2-05 (INFO): the Binance first-mark class has no stale-gap-row arm
`tests/test_okx_reach_guard.py::TestBinanceNightlyFirstMarkRow` pins only survival. OKX's class
also pins `test_a_stale_gap_row_after_an_old_first_mark_is_deleted` (R2-02). Without it, a Binance
shift that is too wide (one that skips the gap days the next mark owns) stays green.

### IN-R2-06 (INFO): `services/exchange.py` imports the private `_parse_time_ms` from `services.binance_income`
That makes it a cross-module contract under a private name. Rename it, or re-export it.

### IN-R2-07 (INFO): the composite drain discards the member's `daily_pnl_malformed_*` flags
`_reconstruct_ccxt_member` drains the buffer for the verdict only. The single-key derive persists
the malformed flag (D-12). Here it is dropped. Before the fix it was dropped too (a later crawl
reset it), so nothing regressed, but the drain is now the place to union it into `member_meta`.

---

_Reviewed: 2026-12-09_
_Reviewer: Claude (gsd-code-reviewer), round 2_
_Depth: deep_

## Silent-failure hunter, round 2 (MEDIUM and above)

- SF-M1, SF-M2, SF-M3, SF-M5: RESOLVED. SF-M4: PARTIAL (derive raise mode fixed; drop mode elsewhere).
- N1 (MEDIUM) = R2-M1: a transient realized-read failure (`daily_pnl_fetch_error` from RequestTimeout / ExchangeNotAvailable / OnMaintenance / InvalidNonce) degrades a composite member and the job ends DONE, while the single-key derive retries the same token. The `rate_limited` re-raise and the fetch-error case have no test.
- N2 (MEDIUM): the composite member (`_reconstruct_ccxt_member`) calls `fetch_funding_binance` in the default `on_malformed="drop"` mode, so a nonzero BNB or blank-asset funding fee is silently left out of a published composite return (only a log WARNING). Fix: raise mode in the composite, mapped to `_CcxtMemberDegrade("funding_rows_malformed")`. (`run_sync_funding_job` also uses drop mode; no published number reads `funding_fees`, so it is LOW there.)
