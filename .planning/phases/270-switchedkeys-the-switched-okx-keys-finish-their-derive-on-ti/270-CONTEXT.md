# Phase 270: SWITCHEDKEYS - Context

**Gathered:** 2026-12-07
**Status:** Ready for planning
**Source:** ROADMAP `### Phase 270`, REQUIREMENTS DEBT-03 / VROB-06 / V-2 / V-3, `TODOS.md` `[261-SWITCH-ANCHOR-CLOSE-LATE]`, Phase 264 records (`milestones/v1.23-phases/264-*/264-CONTEXT.md`, `264-VERIFICATION.md`, `264-REVIEW.md`), PROD reads of 2026-12-07 through the Supabase MCP under the PRODUCTION marker (read only), and the analytics service's deploy logs for 2026-11-07..12-07 (read only). Public repo: 8-character id prefixes, percentages, dates and UTC times only; no amounts, quantities, project refs or service ids.

<domain>
## Phase Boundary

Two items, both on the switched OKX keys of Phases 256/261/264 (keys `5ece5214` "A", `dd0876fa` "B", `6258ec71`, `7df15171`; all four carry a USD segment then a BTC segment from 2026-11-21):

1. **DEBT-03.** A switched key's nightly derive must end `done` when the latest completed day's BTC close lands late. Today `build_switched_series` refuses `switch_anchor_unpriced` (transient) while that close is missing, and the queue's attempt budget (3 attempts, 30 s then 2 min backoff, `mark_compute_job_failed`) can run out before the close lands.
2. **VROB-06.** The -23.9% move on keys A and B over 2026-12-01..12-04 is measured and attributed day by day.

Out of scope: the archive `balChg` unit question (Phase 271); the benchmark refresh's own failure rate (booked, see Deferred); any change to `mark_compute_job_failed`'s backoff (shared by every job kind, would be a migration).
</domain>

<decisions>
## Implementation Decisions

### SC-1 measurement (DEBT-03) — recorded, measured 2026-12-07
- **Writer named.** Every BTC close in `benchmark_prices` is written by `services.benchmark.get_benchmark_returns` (cache miss, fresh fetch Binance then CoinGecko, upsert). Two callers reach it: (a) `POST /api/benchmark-refresh`, triggered by Vercel cron `/api/cron/refresh-benchmark` at 00:05Z; (b) the cache-miss refetch inside any analytics compute (`compute_analytics_from_csv`), most of which are enqueued with `metadata.source = 'ledger-refresh'`, i.e. downstream of the derives themselves.
- **Arrival times, 30 nights 2026-11-08..12-07** (first `POST benchmark_prices` 201 in the service log): 15 nights at 00:05Z (refresh succeeded); 13 nights between 00:10Z and 00:28Z (refresh returned 500; a compute's cache miss wrote it); 2 nights at 01:49Z (2026-11-26 01:49:07, 2026-12-02 01:49:35). The refresh returned 500 on 15 of 30 nights.
- **2026-12-02 traced.** 00:05Z: Binance klines answered HTTP 418, CoinGecko answered 200 but without the 2026-12-01 point, so the refresh served stale and returned 500. 00:23Z: Binance 418 again, CoinGecko 429. 01:49:35Z: a `ledger-refresh` `compute_analytics_from_csv` job's cache miss fetched from Binance (200) and wrote the close. Key `dd0876fa`'s derive had ended `failed_final` at 01:48:51Z after 3 attempts; the other three switched keys finished on attempt 3 at 01:50-01:53Z. 2026-12-02 is the only night in 2026-11-28..12-07 where any OKX derive needed more than one attempt for this cause.
- **Consequence for the fix.** The close's arrival has no bound: it depends on the venue answering and on some job happening to miss the cache, and that job is itself downstream of the derives. A wider retry window sized to "01:49" would only move the cliff. The fix orders the derive after the close lands.

### SC-2 fix (DEBT-03)
- **Derive-ordered, worker side, no migration.** When a switched OKX derive's refusal is `switch_anchor_unpriced` BECAUSE the latest completed day has no stored close (not the anchor-equity cause, which stays as today):
  1. the derive calls the writer itself once (`get_benchmark_returns("BTC", ...)` with persistence required), then re-reads the stored closes and rebuilds; if the close is now stored, the derive proceeds and can end `done`;
  2. if the close is still missing and the clock is before the cutoff, the job is deferred with the existing `defer_compute_job` RPC (claim-token fenced, does not burn an attempt), and the next claim repeats step 1;
  3. at or after the cutoff, today's behaviour stands unchanged (the transient refusal, the attempt budget, `failed_final` with the same message), so a night when both sources are down still ends loud.
- **Constants (reversible, planner may tune with reason):** defer interval 15 minutes; cutoff 06:00Z on the UTC day after the latest completed day, which is more than 4 h past the latest measured arrival (01:49:35Z) and leaves the morning readers a settled figure. Both are named module constants with the measurement cited.
- **RED arm (SC-2):** driven through the real dispatch/retry path (`dispatch` of a `derive_broker_dailies` job with a switched OKX fixture, the queue's attempt accounting, a pinned clock), with a closes store that gains the latest close only after the moment the third attempt runs on today's code. Today's code: the job ends `failed_final` with `unit switch: switch_anchor_unpriced` (RED). After the fix: it ends `done` (GREEN). A second arm: the close never arrives before the cutoff, and the job ends exactly as today (loud), proving the window is bounded. A third: the writer call itself lands the close on the first attempt.
- **Writer failure inside the derive** is never fatal by itself: a raise from the fetch or the cache write is logged by class name and treated as "still missing" (defer or, past the cutoff, today's refusal). No venue text reaches the job message.
- mypy strict clean before any analytics push (memory rule).
- **After research (orchestrator, 2026-12-07, reversible code shape):**
  - Cause detection is the predicate `latest_close_day not in closes_by_day`, never the token. The check, the writer call and the re-read sit right after `closes_by_day` is built in `_book_switched_series`, before the held-transfer loop and `split_daily_pnl_at_switch`, so a freshly landed close reaches the split.
  - Latest-day transfer refusals: accepted. This also turns today's refusal for a transfer or S-day coin bill dated on the latest completed day (refused only because that day's close is missing) into defer-then-resolve. Those refusals were a symptom of the same missing close.
  - Empty closes store: accepted. The empty-store site (`stored_closes is None`) is unchanged.
  - The defer is a private sentinel returned upward, checked at the call site before `isinstance(_booked, str)`, and never in `_UNIT_SWITCH_DETAIL_TOKENS`; a deferred claim writes no `read_incomplete` marker and enqueues no compose.
  - Writer call: `get_benchmark_returns("BTC", days=2, since=<latest_close_day>, require_persist=True)` under a 60 s timeout; success is judged only by re-reading `read_btc_closes()`. One `EXPECTED_SINCE_SITES` row in `tests/test_benchmark_since_census.py`.
  - Re-crawl cost accepted: a deferred claim re-runs the derive up to the closes read (at most about 21 claims per key on a bad night; 2 of 30 nights). A pre-crawl check is not built.
  - The existing test `test_no_close_for_the_latest_completed_day_refuses_transient` is edited to pin the clock past the cutoff and stub the writer (a test, not the shared harness).

### SC-3 attribution (VROB-06) — measured 2026-12-07, verdict: market, no defect
- **The figure.** Compounding the headline `csv_daily_returns` key rows over 2026-12-01..12-04 gives -23.93% (key A) and -23.83% (key B). The ROADMAP's "in BTC units" wording is wrong: the BTC segment (`unit_segments`, unit BTC) over the same days compounds to -0.02% (12-03 -0.0001%, 12-04 -0.0224%). The -23.9% is the USD headline.
- **The account.** Keys A and B are two keys on one OKX account, which held about 99.7% of its value in spot BTC through the window (the rest a small USDT balance; a small ETH perpetual position appears on the 12-04 snapshot only), read from `allocator_holdings`.
- **Per day.** Each headline day equals that key's mark-to-mark NAV return exactly (`api_key_nav_marks`, unit USD, marks read at 00:10-00:25Z of the next day at OKX's live price). Against the stored BTC close ratio:

| Day | Key A | Key B | BTC close/close |
|---|---|---|---|
| 12-01 | +0.5643% | +0.5118% | +0.2428% |
| 12-02 | -1.1112% | -1.1991% | -1.2756% |
| 12-03 | -10.7712% | -10.4440% | -10.3193% |
| 12-04 | -14.2687% | -14.3539% | -14.1677% |

  Cause of each day: BTC's price move (market). The residual per day (up to about 0.45 pp) is the valuation instant: the mark is the account's live equity at its read time 10-25 minutes after 00:00Z, not the 00:00Z close, and A and B were read at different instants of the same account. Residuals of adjacent days offset (each mark ends one day and starts the next). The BTC-unit -0.02% on 12-04 is the USDT balance's fall with the ETH position (fees/loss), about the size measured.
- **Close source note (not a cause of the headline).** The stored closes of 11-30, 12-04 and 12-05 came from the CoinGecko fallback (written on nights the refresh failed); the others from Binance. The headline is set by the marks, so the source mix does not move these rows; it moves only the "BTC close/close" comparison column. Research pre-measurement (public candles, to be re-run and recorded by the executor): CoinGecko vs Binance on those days about -0.10%, -0.30%, -0.08%, which is 2x to 6x the 0.05% the code comment claims; OKX `1Dutc` and Binance agree within 0.02%; Binance compounds -23.67% and OKX -23.69% over 12-01..12-04. So part of the per-day residual against the stored close is the source mix; against Binance the residual stays within about 0.45 pp and is the valuation instant. The fallback gap is booked with the refresh finding (Deferred), not fixed here.
- **Wording correction.** The "in BTC units" wording in ROADMAP Phase 270 and REQUIREMENTS VROB-06 is corrected to "the USD headline" with a dated note, in the records PR.
- **No repair, no gate.** VROB-06 needs no PROD write and relies on no new gate; the verdict is recorded in the plan SUMMARY and the VERIFICATION.

### Shipping and records
- One code PR (analytics-service only, no migration). Nothing under `.planning` on the ship branch.
- The ship PR deletes `TODOS.md` `[261-SWITCH-ANCHOR-CLOSE-LATE]` and names it in the CHANGELOG (V-4 b).
- PROOF-01 (V-2): the SC-2 RED arm is neutered/pre-fix RED, restored from a byte backup (`cp`, `cmp`), GREEN, recorded verbatim in the SUMMARY.
- Post-ship: the first nightlies after deploy are read (marker first, MCP): every switched key `done`. On a night the close lands after 00:40Z, a deferral is visible only in the analytics service log (`deferred job ... (switch_close_pending)`) and in the job's `updated_at` against the 00:40Z enqueue. `attempts` cannot show it, because the defer decrements it (corrected 2026-12-09 after review SFH-M1).
- Known limit, accepted 2026-12-09 (review LOW-04): on a late-close night a strategy-mode switched derive keeps its strategy at `computing` (figures kept, shown as updating, out of percentile cohorts) for up to about 5 h 20 m. Today's refusal returned it to `complete` within minutes. The four affected keys are key mode.

### Decided autonomously
- [DEBT-03 fix] Q: "Wider retry window, or derive ordered after the close?" → Selected: "Derive-ordered: the derive calls the writer, then defers with defer_compute_job until a 06:00Z cutoff" — worker-only code, no migration or schema; reverting the change restores today's behaviour.
- [DEBT-03 fix] Q: "Change mark_compute_job_failed's backoff?" → Selected: "No" — not needed; it is shared by every job kind and would be a V-3 migration.
- [DEBT-03 fix] Q: "Defer interval and cutoff?" → Selected: "15 minutes; 06:00Z after the latest completed day" — two module constants.
- [DEBT-03 test] Q: "Where is the RED arm driven?" → Selected: "Through the real dispatch and attempt accounting with a pinned clock" — test-only.
- [VROB-06] Q: "Fix or record?" → Selected: "Record the market verdict; no repair" — no code or data changes.
- [Finding] Q: "Fix the refresh's 15-of-30 failure rate here?" → Selected: "No, book it" — outside SC-1..SC-4; the derive-side fix no longer depends on it.

### Claude's Discretion
- Plan split, wave order, test file layout (a new test file per criterion; a private copy of a shared harness is allowed, editing a shared harness is not).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `services/unit_switch_series.build_switched_series` returns `SWITCH_ANCHOR_UNPRICED` when `close_by_day[latest_close_day]` is missing (pure, no I/O).
- `services/job_worker.py`: `_UNIT_SWITCH_TRANSIENT_TOKENS` (about line 5365), the switched-derive refusal sites (about lines 11352-11408), `_check_circuit_breaker`'s `defer_compute_job` call and `_defer_lost_ownership` (about lines 1657-1797) as the defer precedent, `DispatchOutcome.DEFERRED`.
- `services/benchmark.py`: `get_benchmark_returns(symbol, days, since=, require_persist=)`, `read_btc_closes`, `BtcClosesReadError`, `_utc_today` (pinnable clock).
- `defer_compute_job` RPC: running row only, claim-token fenced, decrements attempts so the defer does not burn one, cap 3600 s.

### Established Patterns
- Closed-set refusal tokens on job messages; no venue text echoed (T-256-17).
- Queue backoff lives in SQL (`mark_compute_job_failed`: 30 s, 2 min, 10 min, 1 h, 6 h; `max_attempts` 3 for derives).

### Integration Points
- Tests: `tests/test_okx_unit_switch_derive.py`, `tests/test_unit_switch_series.py` (existing switched-derive harnesses to copy, not edit).
</code_context>

<specifics>
## Specific Ideas

- Nightly cron `derive-allocator-key-dailies` enqueues the OKX derives at 00:40Z; attempts on 2026-12-02 ended 01:48:51Z-01:52:55Z.
- The 2026-12-07 nightly: refresh wrote at 00:05:09Z; every OKX key `done` on attempt 1.
</specifics>

<deferred>
## Deferred Ideas

- The benchmark refresh fails on about half the nights (15 of 30, 2026-11-08..12-07): Binance answers HTTP 418 and the CoinGecko fallback either lacks the newest daily point shortly after 00:00Z or answers 429. The close then comes from a later compute's cache miss, and the stored closes mix two sources whose same-day gap reached about 0.30% (12-04), above the 0.05% the `services/benchmark.py` comment states. To be booked in `TODOS.md` (MEDIUM, not user-facing after this phase's fix) at ship.
</deferred>

---

*Phase: 270-switchedkeys*
*Context gathered: 2026-12-07*
