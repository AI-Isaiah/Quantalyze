---
phase: 270-switchedkeys-the-switched-okx-keys-finish-their-derive-on-ti
reviewed: 2026-12-09T00:00:00Z
depth: deep
diff: 7c6362819..15fec4b63 -- analytics-service
files_reviewed: 5
files_reviewed_list:
  - analytics-service/services/job_worker.py
  - analytics-service/tests/fixtures/okx_switched_late_close_harness.py
  - analytics-service/tests/test_okx_switched_late_close.py
  - analytics-service/tests/test_benchmark_since_census.py
  - analytics-service/tests/test_okx_unit_switch_derive.py
findings:
  critical: 0
  high: 0
  medium: 0
  low: 6
  info: 7
  total: 13
  necessity: 1
status: issues_found
---

# Phase 270: Code Review Report (DEBT-03, the switched-key late close)

**Reviewed:** 2026-12-09
**Depth:** deep (cross-file: `services/benchmark.py`, `main_worker.py`, `supabase/schema/baseline.sql`)
**Files reviewed:** 5
**Status:** issues_found. There are no MEDIUM or higher findings: 6 LOW and 7 INFO.

## Summary

The production change is small and correct as traced. In `_book_switched_series`, the predicate `latest_close_day not in closes_by_day` comes after the anchor and empty-store returns and before the held-transfer loop and the splitter. On a missing close the code calls the writer once (time-bounded, failures folded into "still missing"), re-reads, and rebinds both `closes` and `closes_by_day`. The private sentinel is checked at the only call site before the generic `isinstance(_booked, str)` branch. `_defer_switch_close` copies `_check_circuit_breaker`'s fenced defer exactly.

What I traced at the source, not taken from RESEARCH:

- **The defer RPC.** `defer_compute_job` (`baseline.sql`) moves only a `running` row whose token matches, and only that row. It sets `attempts = GREATEST(0, attempts - 1)`, `next_attempt_at = now() + 900 s` (under the 3600 s cap) and `claim_token = NULL`. A token mismatch raises 55006, and a row that is not running raises `no_data_found`. Both are matched by `_defer_lost_ownership` and yield DEFERRED.
- **The claim path.** `claim_compute_jobs_with_priority` sets `last_error = NULL` unconditionally on every claim. So `switch_close_pending` lives in `last_error` only while the row is pending.
- **main_worker.** It takes no mark action on DEFERRED (`main_worker.py`, the `DispatchOutcome.DEFERRED` arm). `dispatch` bridges only strategy-scoped DEFERRED outcomes, and key-mode derives carry no `strategy_id`.
- **The watchdog.** `WATCHDOG_PER_KIND_OVERRIDES["derive_broker_dailies"]` is 30 minutes, above the 15-minute handler plus the 60 s writer bound. A deferred row has `claimed_at = NULL`, so `reset_stalled_compute_jobs` cannot touch it.
- **`ops_staleness_check`.** `derive_broker_dailies` IS in `c_backfill_kinds`. The stall arm keys on `next_attempt_at <= now() - 30 min` and the newest claim, so a deferred row is never "eligible and waiting".
- **The clock.** `latest_close_day` comes from the raw `_now_utc`, and the cutoff is always 06:00Z of the derive's own UTC day. Every path ends by 06:00Z plus one defer interval, then refuses with today's budget, so nothing can loop or stall past about 06:15Z.
- **The writer.** `get_benchmark_returns(days=2, since=D-1)` turns a cache that lacks D-1 into a miss, fetches 3 days, and writes only absent dates with `ON CONFLICT DO NOTHING`, so concurrent keys are idempotent. On Python 3.12 `asyncio.wait_for` raises a builtin `TimeoutError`, which the `except Exception` arm catches. `CancelledError` is not swallowed by the writer's own broad excepts.

**Not opened, so not verified by this review.** These rest on RESEARCH:

- The body of `mark_compute_job_failed`'s fan-in cascade.
- The body of `enqueue_derive_broker_dailies_for_allocator_keys`. Only its COMMENT was read: dedup through `compute_jobs_one_inflight_per_kind_api_key`, plus a per-(key, UTC date) idempotency key.

Neither is changed by this phase, and a deferred row never reaches either.

**pytest was NOT run** (the caller asked for none; a full run was in progress in that worktree). Every test-validity verdict below is by reading and tracing. The PROOF-01 neuter table (N0 to N24) was not re-run.

## Medium and above

None.

## Low

### LOW-01: `test_writer_fails[times_out]` uses a wall-clock bound that can flake under coverage on a slow runner

**File:** `analytics-service/tests/test_okx_switched_late_close.py:test_writer_fails`
**Evidence:** `assert elapsed < 2.0`, where `elapsed` covers a whole claim through the real `dispatch`: preflight, the OKX crawl over `FakeOkx`, the resolver, the series and the csv write. The writer bound is patched to 0.05 s. The hang stub sleeps 5 s, so the bound only has to separate about 0.05 s plus one claim from 5 s plus one claim. RESEARCH puts one shared-harness derive at about 0.6 s locally. CI's `python` job runs with `--cov`, which typically slows tight Python loops 1.5 to 3 times. A red `main` holds the Railway deploy.
**Fix:** Keep the 5 s hang and assert on the margin rather than an absolute: `assert elapsed < 4.0`. Alternatively, assert `writer` was cancelled, by recording in `WriterStub.call` whether the `asyncio.sleep(5)` completed, and drop the timing.

### LOW-02: The two-run oracle is equal by construction; it cannot see the hours between the first write and the finishing claim

**File:** `analytics-service/tests/fixtures/okx_switched_late_close_harness.py:run_claim` and `analytics-service/tests/test_okx_switched_late_close.py:_on_time_rows`
**Evidence:**
- Every claim builds a fresh `FakeOkx` with the same `total_eq` and live price. `read_key_marks` is patched to `[]` and `read_stored_mark` to `None`, so the write-once NAV mark that `write_nav_mark` would store at the first claim is never read back.
- In production, the first claim at about 00:40Z writes the latest day's mark (write-once, `services/job_worker.py`, the `_already_stored` / `write_nav_mark` site). The finishing claim, up to about 5 h later, anchors on a NEW live equity and live coin price (`_anchor_usd`, `_anchor_price` in `_book_switched_series`).
- The headline days the marks cover are deferral-invariant: the marks apply runs after the series and the mark is write-once. The anchor-dependent parts are not. These are `_switched_key_usd`'s `key_inputs` (priced through, segment terminals) and the documented "today's realized P&L and funding stays inside the anchor for one night" limit. On a deferral night that limit grows from about 40 minutes of today to up to about 5 h 20 m.
- For a 99.7 %-BTC spot account the drift is tiny, because the coin anchor ≈ equity / price and that ratio barely moves. An actively trading account can move more.
- `late rows == on-time rows` therefore proves the rebound closes reach the split, which is valuable (N7 and N24). It does not prove that a late finish equals what an on-time finish would have written in production.

**Fix:** Tests only. Add one arm where the finishing claim's `FakeOkx` carries a different `total_eq` and live price than the first claim. Feed `read_key_marks` from the marks `write_nav_mark` stored at the first claim. Assert the latest marked day's row equals the first-claim mark's return, not the finishing anchor. Also state the widened "today inside the anchor" window in the plan SUMMARY as a known limit.

### LOW-03: Branches and boundaries the arms do not pin

**File:** `analytics-service/services/job_worker.py:_book_switched_series` (the Phase 270 block)
**Evidence:**
- (a) The re-read raising `BtcClosesReadError` (should return `closes_read_failed`, transient) is untested: `ClosesStore.series` is never set to an exception in the new file. So is the re-read answering `None` (keep the first read, then judge).
- (b) The cutoff comparison `_utc_now() < cutoff`: `test_never_arrives` claims at 05:55Z and 06:10Z, never at 06:00:00Z. A mutation to `<=` survives, and `test_sentinel_constants` pins `_switch_close_cutoff`'s value but not the operator.
- (c) No arm asserts the writer is NOT called when the latest close is present. `_on_time_rows` checks `queue.status == "done"` and one claim, but not `writer.calls == []`. A regression that calls the writer on every nightly derive (a network call per key per night) would pass every test.

**Fix:**
- (a) Add a one-claim arm whose store raises on the second read. Assert FAILED transient `closes_read_failed` and no defer.
- (b) Add a one-claim arm at exactly `at(cal, 6)`. Assert FAILED transient (refusal) and no defer.
- (c) Add `assert writer.calls == []` in `_on_time_rows`.

### LOW-04: Strategy mode reads `computing` (unranked, "updating") for up to about 5 h 20 m; accepted in PLAN and RESEARCH, not in CONTEXT, on an unverified premise

**File:** `analytics-service/services/job_worker.py:dispatch` (the DEFERRED bridge) with the new defer. Pinned by `tests/test_okx_switched_late_close.py:test_late_close_strategy`.
**Evidence:**
- A deferred strategy-mode claim calls `sync_strategy_analytics_status(strategy_id, trigger_job_id=...)`. Per its COMMENT, branch (a) moves a plain `complete` row to `computing`, keeping `computing_started_at` from the first transition. The 16 h reaper keeps headroom.
- The readers in `src/lib/queries.ts` keep the stored figures with `analytics_updating: true`, but `isRankableAnalyticsRow` drops the row from every percentile cohort (RANK-01). On a late-close night a switched strategy loses its rank, and other strategies' percentiles shift, until the close lands or until about 06:15Z.
- Before the fix the same night ended `failed_final`, and with the kept-figures marker b-prime returned the row to `complete`, so it stayed rankable.
- D-15 protection is NOT newly lost. Retries already re-read a `computing` row after the `failed_retry` bridge, per the comment at the entry publish-state read.
- RESEARCH A2 grades this "Medium for strategy mode only" and accepts it because "the linked-strategy derive runs after the key derive is done". The hourly `ledger_refresh_fanout` enqueues strategy-mode derives on its own cooldown, not after the key derive, so that premise is not shown.
- `test_late_close_strategy`'s job has no `metadata`, so the marked ledger-refresh path is not exercised.

**Fix:** No code change is required if the acceptance stands. Record it as a decision in `270-CONTEXT.md` (CONTEXT is what agent briefs quote), and either verify the premise against the fan-out's schedule or drop it from the rationale. If it should not stand, the minimal change is to skip the defer in strategy mode (`is_key_mode` only), keeping today's refusal there.

### LOW-05: The writer is now hit up to about 22 times per key per bad night against sources already answering 418/429, and the writer itself logs venue text

**File:** `analytics-service/services/job_worker.py:_land_latest_switch_close`. Writer: `analytics-service/services/benchmark.py:fetch_btc_daily_prices`, `get_benchmark_returns`.
**Evidence:**
- Binance's 418 is its IP auto-ban, which it documents as scaling with repeat offences. Calls every 15 minutes from every switched key while that ban holds may lengthen it. That would make the 00:05Z refresh fail on the following nights too, a feedback loop that pushes more closes onto the CoinGecko fallback, whose same-day gap reached about 0.30 % (CONTEXT, Deferred).
- `_land_latest_switch_close` logs the class name only, but the writer it calls logs `str(e)` at WARNING ("Binance fetch failed ... %s", "All benchmark sources failed: %s"), with URLs and response fragments, on every deferred claim.
- The tests stub the writer, so `test_writer_fails`' venue-text check cannot see the writer's own lines.
- Logs are not job messages (T-256-17 holds), and RESEARCH Pitfall 5 judged the request volume acceptable.

**Fix:** Optional. Gate the derive's writer call so one key per tick does it, or skip the call when the previous claim's call failed less than about 30 minutes ago. The simplest form calls the writer only on every second deferred claim (`job["attempts"]` is not usable since defers decrement it; a module-level last-attempt timestamp is enough). Record the writer's own `str(e)` logging as a known exception to the class-name rule.

### LOW-06: The new harness widens the inherited UTC-midnight race

**File:** `analytics-service/tests/fixtures/okx_switched_late_close_harness.py` (module docstring), `test_never_arrives`
**Evidence:**
- `latest_close_day` comes from the derive's raw `datetime.now(timezone.utc)`, while `Calendar.now()` and every pinned instant are fixed at test start.
- `test_never_arrives` runs 25 real claims, and `test_late_close` runs 7 including the oracle; the plan-01 SUMMARY records 40 to 72 s for one run.
- A run that crosses 00:00Z moves `latest_close_day` mid-test, and the store's "latest" no longer matches. The docstring states this; the exposure is larger than the shared harness's single claim.

**Fix:** At the top of each multi-claim arm, skip when within about 3 minutes of 00:00Z: `pytest.skip` with the reason printed, so it shows as a skip and never as a pass.

## Info

### INFO-01: The `_SWITCH_CLOSE_DEFER_SECONDS` rationale cites a constraint that does not exist

**File:** `analytics-service/services/job_worker.py:_SWITCH_CLOSE_DEFER_SECONDS`; `tests/test_okx_switched_late_close.py:test_sentinel_constants` (`< 1800`)
The comment says the value is below the 30-minute `backfill_queue_stalled` ceiling "so a live worker keeps claiming well inside the alert window". The stall arm (`ops_staleness_check`) needs a job whose `next_attempt_at` is 30 minutes past and no backfill claim for 30 minutes. A deferred row is not eligible before its `next_attempt_at`, so any defer interval up to the SQL cap is equally safe, and the `< 1800` assertion pins nothing real. Correct the comment or drop the assertion.

### INFO-02: The sentinel does land in `compute_jobs.last_error`, by design

**File:** `analytics-service/services/job_worker.py:_defer_switch_close` (`p_reason`)
`defer_compute_job` writes `last_error = p_reason`, so a pending row reads `switch_close_pending`. The admin compute-jobs page shows it. `get_user_compute_jobs` and the factsheet readers null `last_error`, and the status bridge never reads it. The claim clears it. "Never a job message" holds for terminal messages and user surfaces; the wording in the `_SWITCH_CLOSE_PENDING` comment could say so.

### INFO-03: Cargo-culted pattern: an explicit `except asyncio.CancelledError: raise` ahead of `except Exception`

**File:** `analytics-service/services/job_worker.py:_land_latest_switch_close`, `_defer_switch_close`
**Category:** necessity
On Python 3.12 (`pyproject.toml` `python_version = "3.12"`, `Dockerfile` `python:3.12-slim`), `CancelledError` is a `BaseException`, so `except Exception` never catches it. The arm runs and defends against nothing. It is the repo-wide convention (`_check_circuit_breaker`), so this is Info only; keeping it for uniformity is reasonable.

### INFO-04: Doc-comment and naming nits

**File:** `analytics-service/services/job_worker.py`
- The `#:` block before `_SWITCH_CLOSE_DEFER_SECONDS` runs the measurement paragraph straight into the constant's own doc, so tooling attaches both to that one constant.
- `_land_latest_switch_close` reuses `_READ_PROGRAMMING_ERRORS` and `_capture_read_failure`, which are named for reads, on a write call. Its programming-error arm is reachable only for call-level errors such as signature drift, because `get_benchmark_returns` folds parse errors into its own broad excepts.

### INFO-05: After the cutoff the refusal is "the same message", not "the same path"

**File:** `analytics-service/services/job_worker.py:_book_switched_series`
At or after 06:00Z a missing latest close still triggers one writer call (up to 60 s) and a second full `read_btc_closes()` before the refusal. Daytime derives on a day with no close now also call the writer; that is beneficial. The message, kind and budget are identical, and the edited `test_no_close_for_the_latest_completed_day_refuses_transient` pins them. Docstrings saying "exactly as before" could say "same refusal".

### INFO-06: The writer-failure log line has no job or key context

**File:** `analytics-service/services/job_worker.py:_land_latest_switch_close`
Only the defer INFO line carries the job id. The post-ship read ("the defer is visible in the job's attempts staying low") can still correlate through `compute_jobs`, but a writer-failure WARNING cannot be tied to a key without the id. Pass `job_id` into the two log calls.

### INFO-07: An 8-character key prefix in a tracked test docstring

**File:** `analytics-service/tests/test_okx_switched_late_close.py` (module docstring)
CONTEXT explicitly allows 8-character id prefixes in this public repo, so this is not a violation. It is noted only because the standing memory rule says "no PROD ids in tracked text"; reconcile the two rules if they are meant to agree.

## What was checked and found sound

- **Ordering.** The sentinel is compared first at the single call site. `SwitchedSeries == str` is False. The sentinel is outside `_UNIT_SWITCH_TRANSIENT_TOKENS`, `_UNIT_SWITCH_DETAIL_TOKENS` and `UNIT_SWITCH_REFUSALS`. Anchor causes and the empty store return before the closes read or the predicate (`test_anchor`, `test_empty_store`).
- **Attempts.** claim +1, defer −1, so a whole bad night costs no attempt. An earlier transient failure in the night is kept and shortens the post-cutoff budget, the same as today. Attempts can never exceed `max_attempts` through the defer.
- **Fence.** A lost ownership yields DEFERRED with the row untouched. Any other defer error is re-raised for `dispatch` to classify transient, the same as the breaker.
- **Cutoff arithmetic.** `_switch_close_cutoff` is pure and timezone-aware. No path crosses UTC midnight while deferred, because the cutoff is always 06:00Z of the derive's day.
- **Census.** The `EXPECTED_SINCE_SITES` row for `_land_latest_switch_close` matches the one new `since=` call.
- **Test validity by trace.** `test_late_close` and `test_writer_lands[at_first_claim]` go RED on pre-fix code. N4 (sentinel reaching the generic branch) would fail `test_no_marker` through `_name_refused_key`'s marker and enqueue. `times_out` and `programming_error` bite as described. `test_queue_model_pins_baseline` parses its constants out of `baseline.sql`.

---

_Reviewed: 2026-12-09_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure hunt (pr-review-toolkit silent-failure-hunter, 2026-12-09, same diff)

No CRITICAL or HIGH findings. The sentinel cannot escape as a job message or be classified permanent. The defer is bounded: a night where the close never lands ends `failed_final` by about 06:12:30Z, and a strategy shows `computing` for at most about 6.2 h, under the 16 h reaper.

- **SFH-M1 [MEDIUM, not user-facing]** — `_defer_switch_close`. A deferred night that ends `done` leaves no database trace. The next claim nulls `last_error`, and the defer decrements `attempts`, so the finished row reads `attempts=1`, the same as an on-time night. The INFO log line is the only evidence, so CONTEXT's post-ship check ("attempts staying low") cannot tell a deferred night from an on-time one.
  - Fix direction: put the derive day and the minutes past 00:00Z in the log line, raised to WARNING past the measured worst case.
  - CONTEXT's post-ship check is corrected to read the service log line and `updated_at` against the 00:40Z enqueue.
- **SFH-M2 [MEDIUM, not user-facing]** — `_land_latest_switch_close`. A `BenchmarkCacheWriteError` (the fetch succeeded, the persist failed) is logged by class name only. Its `__cause__` is dropped and nothing goes to Sentry, and the job then waits until 06:12Z and fails as `switch_anchor_unpriced`, which misnames a write fault as a missing close.
  - Fix direction: log `type(exc.__cause__).__name__` as well, or log this class at ERROR.
- SFH-L1 [LOW] A programming error inside the writer is caught (Sentry-captured) and the job defers. The marks read in the same function re-raises the same tuple instead. This is deliberate and covered by `test_writer_fails[programming_error]`.
- SFH-L2 [LOW] A `None` re-read is silent and untested. It cannot produce a wrong figure.
- SFH-L3 [LOW] Three untested edges: a stored latest-day close that is unusable (cache hit, nothing written, a silent wait); the 60 s writer bound inside the 90 s post-crawl reserve; the extra source load while Binance answers 418.
- SFH-L4 [LOW] Test gaps: the exact-06:00:00Z boundary; a re-read that raises `BtcClosesReadError`; the midnight-straddle flake.

## Disposition (orchestrator, 2026-12-09)

- The code reviewer found 0 MEDIUM+. The silent-failure hunter found 2 MEDIUM, both operator-visibility and neither user-facing nor data-integrity. By the repo review rule (MEDIUM+ only, and a fixer round only for HIGH/CRITICAL or a user-facing or data-integrity MEDIUM), **no fixer round runs**.
- SFH-M1 and SFH-M2 are booked in `TODOS.md` at ship, as `[270-DEFER-TRACE]`.
- LOW and INFO findings are recorded here only (V-4 a).
- Reviewer LOW-04 (strategy mode reads `computing` for up to about 5 h 20 m on a late-close night) is recorded as an accepted known limit in CONTEXT.
