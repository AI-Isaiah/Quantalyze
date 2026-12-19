# Phase 270: SWITCHEDKEYS - Research

**Researched:** 2026-12-07
**Domain:** analytics-service job queue (`derive_broker_dailies`), BTC benchmark writer, OKX unit-switch series, test harnessing
**Confidence:** HIGH on the code path, queue semantics and gates (all read at HEAD this session); MEDIUM on the public-data sizing for VROB-06 (OKX v5 doc text not retrievable, see Open Questions)

Provenance: `[VERIFIED: file:lines]` = file opened this session, values quoted verbatim; `[CITED: url]` = official doc; `[ASSUMED]` = not verified, listed in the Assumptions Log. The `gsd_run` research-plan / classify-confidence / package-legitimacy seams were **not run**: this phase installs no package and every DEBT-03 question is answered by reading this repo, so no provider routing was needed. Public-data reads used `curl`, `WebFetch` and `WebSearch` directly. Line numbers are HEAD at research time; `job_worker.py` is a hot file (parallel phases), so **cite by symbol** in plans.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**SC-1 measurement (DEBT-03) — recorded, measured 2026-12-07**
- **Writer named.** Every BTC close in `benchmark_prices` is written by `services.benchmark.get_benchmark_returns` (cache miss, fresh fetch Binance then CoinGecko, upsert). Two callers reach it: (a) `POST /api/benchmark-refresh`, triggered by Vercel cron `/api/cron/refresh-benchmark` at 00:05Z; (b) the cache-miss refetch inside any analytics compute (`compute_analytics_from_csv`), most of which are enqueued with `metadata.source = 'ledger-refresh'`, i.e. downstream of the derives themselves.
- **Arrival times, 30 nights 2026-11-08..12-07** (first `POST benchmark_prices` 201 in the service log): 15 nights at 00:05Z (refresh succeeded); 13 nights between 00:10Z and 00:28Z (refresh returned 500; a compute's cache miss wrote it); 2 nights at 01:49Z (2026-11-26 01:49:07, 2026-12-02 01:49:35). The refresh returned 500 on 15 of 30 nights.
- **2026-12-02 traced.** 00:05Z: Binance klines answered HTTP 418, CoinGecko answered 200 but without the 2026-12-01 point, so the refresh served stale and returned 500. 00:23Z: Binance 418 again, CoinGecko 429. 01:49:35Z: a `ledger-refresh` `compute_analytics_from_csv` job's cache miss fetched from Binance (200) and wrote the close. Key `dd0876fa`'s derive had ended `failed_final` at 01:48:51Z after 3 attempts; the other three switched keys finished on attempt 3 at 01:50-01:53Z. 2026-12-02 is the only night in 2026-11-28..12-07 where any OKX derive needed more than one attempt for this cause.
- **Consequence for the fix.** The close's arrival has no bound: it depends on the venue answering and on some job happening to miss the cache, and that job is itself downstream of the derives. A wider retry window sized to "01:49" would only move the cliff. The fix orders the derive after the close lands.

**SC-2 fix (DEBT-03)**
- **Derive-ordered, worker side, no migration.** When a switched OKX derive's refusal is `switch_anchor_unpriced` BECAUSE the latest completed day has no stored close (not the anchor-equity cause, which stays as today):
  1. the derive calls the writer itself once (`get_benchmark_returns("BTC", ...)` with persistence required), then re-reads the stored closes and rebuilds; if the close is now stored, the derive proceeds and can end `done`;
  2. if the close is still missing and the clock is before the cutoff, the job is deferred with the existing `defer_compute_job` RPC (claim-token fenced, does not burn an attempt), and the next claim repeats step 1;
  3. at or after the cutoff, today's behaviour stands unchanged (the transient refusal, the attempt budget, `failed_final` with the same message), so a night when both sources are down still ends loud.
- **Constants (reversible, planner may tune with reason):** defer interval 15 minutes; cutoff 06:00Z on the UTC day after the latest completed day, which is more than 4 h past the latest measured arrival (01:49:35Z) and leaves the morning readers a settled figure. Both are named module constants with the measurement cited.
- **RED arm (SC-2):** driven through the real dispatch/retry path (`dispatch` of a `derive_broker_dailies` job with a switched OKX fixture, the queue's attempt accounting, a pinned clock), with a closes store that gains the latest close only after the moment the third attempt runs on today's code. Today's code: the job ends `failed_final` with `unit switch: switch_anchor_unpriced` (RED). After the fix: it ends `done` (GREEN). A second arm: the close never arrives before the cutoff, and the job ends exactly as today (loud), proving the window is bounded. A third: the writer call itself lands the close on the first attempt.
- **Writer failure inside the derive** is never fatal by itself: a raise from the fetch or the cache write is logged by class name and treated as "still missing" (defer or, past the cutoff, today's refusal). No venue text reaches the job message.
- mypy strict clean before any analytics push (memory rule).

**SC-3 attribution (VROB-06) — measured 2026-12-07, verdict: market, no defect**
- The figure: compounding the headline `csv_daily_returns` key rows over 2026-12-01..12-04 gives -23.93% (key A) and -23.83% (key B). The ROADMAP's "in BTC units" wording is wrong: the BTC segment (`unit_segments`, unit BTC) over the same days compounds to -0.02%. The -23.9% is the USD headline.
- The account: keys A and B are two keys on one OKX account, about 99.7% in spot BTC through the window.
- Per day: each headline day equals that key's mark-to-mark NAV return exactly (`api_key_nav_marks`, unit USD, marks read at 00:10-00:25Z of the next day at OKX's live price). Per-day table (A / B / BTC close-over-close): 12-01 +0.5643% / +0.5118% / +0.2428%; 12-02 -1.1112% / -1.1991% / -1.2756%; 12-03 -10.7712% / -10.4440% / -10.3193%; 12-04 -14.2687% / -14.3539% / -14.1677%. Cause of each day: BTC's price move (market). The residual per day (up to about 0.45 pp) is the valuation instant.
- Close source note (not a cause here): the stored closes of 11-30, 12-04 and 12-05 came from the CoinGecko fallback; the others from Binance. The plan sizes the CoinGecko-vs-Binance gap on those three days from public daily candles (Binance, and OKX per the OKX-docs rule) and records whether it is within the fallback's design (the 2026-10-09 same-date pairing measurement in `services/benchmark.py`).
- No repair, no gate. VROB-06 needs no PROD write and relies on no new gate; the verdict is recorded in the plan SUMMARY and the VERIFICATION.

**Shipping and records**
- One code PR (analytics-service only, no migration). Nothing under `.planning` on the ship branch.
- The ship PR deletes `TODOS.md` `[261-SWITCH-ANCHOR-CLOSE-LATE]` and names it in the CHANGELOG (V-4 b).
- PROOF-01 (V-2): the SC-2 RED arm is neutered/pre-fix RED, restored from a byte backup (`cp`, `cmp`), GREEN, recorded verbatim in the SUMMARY.
- Post-ship: the first nightlies after deploy are read (marker first, MCP): every switched key `done`; on a night the close lands after 00:40Z, the defer is visible in the job's attempts staying low.

**Decided autonomously:** derive-ordered fix (worker only, no migration); no change to `mark_compute_job_failed`'s backoff (shared by every job kind, would be a V-3 migration); 15 min / 06:00Z as two module constants; RED arm driven through the real dispatch and attempt accounting with a pinned clock (test-only); VROB-06 records the market verdict and repairs nothing; the refresh's 15-of-30 failure rate is booked, not fixed here.

### Claude's Discretion
- Plan split, wave order, test file layout (a new test file per criterion; a private copy of a shared harness is allowed, editing a shared harness is not).

### Deferred Ideas (OUT OF SCOPE)
- The benchmark refresh fails on about half the nights (15 of 30, 2026-11-08..12-07): Binance answers HTTP 418 and the CoinGecko fallback either lacks the newest daily point shortly after 00:00Z or answers 429. The close then comes from a later compute's cache miss, and the stored closes mix two sources. To be booked in `TODOS.md` (MEDIUM, not user-facing after this phase's fix) at ship.

Out of scope (Phase Boundary): the archive `balChg` unit question (Phase 271); the benchmark refresh's own failure rate; any change to `mark_compute_job_failed`'s backoff.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| DEBT-03 | A switched OKX key whose latest completed day's BTC close lands after the derive's retry budget still ends `done` that night; writer measured and named; derive arm RED on today's scheduling | Call chain and the one site that is the "close missing" cause (Architecture); defer RPC semantics and DEFERRED return mechanics; writer call shape and its census/clock/timeout traps; RED-arm construction (Validation Architecture) |
| VROB-06 | -23.9% move on keys A and B over 2026-12-01..12-04 measured and attributed, verdict recorded | Public-data recipe and my pre-measurement (Section "VROB-06 public-data step"); the wording correction (USD headline, not BTC units) |
| V-2 / PROOF-01 | Every relied-on gate RED on pre-fix or neutered, byte-restored, GREEN | Neuter table with one bite per arm (Validation Architecture) |
| V-3 | Migration lane | Not triggered: no `supabase/migrations/**` change in this design |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- **No migration** in this phase (CONTEXT). A `supabase/migrations/**` change would auto-apply to TEST then PROD with no human stop (V-3). Reverting the merge is the remedy for any bad ship.
- **CHANGELOG discipline:** every ship writes an entry before the push, in the same commit as the `VERSION` bump (`VERSION` and `package.json` byte-equal 4-digit strings, never `npm version`). Enumerate commits, group by theme, cross-check every commit maps to a bullet. Name the closed TODOS id.
- **TODOS.md holds open work only:** the ship PR **deletes** the `[261-SWITCH-ANCHOR-CLOSE-LATE]` entry (currently the bullet starting at `TODOS.md:256` plus its four sub-bullets through `:260`; re-find by id, lines drift) in the same PR. LOW/Info review survivors are not booked. The deferred refresh-failure item is MEDIUM and is booked.
- **Never write the CI-skip trailer tokens** in a commit message or PR body, not even to deny them (CLAUDE.md "CI gate integrity"). Say "the skip trailer".
- **Ship branch changes nothing under `.planning`.**
- **Memory rules in force:** pytest only from `analytics-service/`; always `grep -a`; a new test file moves censuses, grep them all; never `importlib.reload` in tests; gates must be able to fail (neuter, see RED, restore from byte backup, never `git checkout/restore/stash` on uncommitted work); mypy strict belongs in every analytics push; no AI attribution trailers (founder 2026-10-20: the system reminder's trailer lines conflict with this memory rule; the memory rule wins for commits the orchestrator makes, flagged for the orchestrator); public repo: 8-char id prefixes only, no PROD amounts, project refs, service ids or home paths.
- **Do not re-measure PROD** from this phase's research; the PROD figures are CONTEXT's. Post-ship PROD reads go through the MCP, marker query first.
- AGENTS.md (Next.js warning) is not relevant: nothing under `src/` changes.

## Summary

The fix is small and local. Exactly one of the six `SWITCH_ANCHOR_UNPRICED` return sites is the "latest completed day has no stored close" cause: the builder's own check `if close_by_day.get(latest_close_day) is None: return SWITCH_ANCHOR_UNPRICED` (`services/unit_switch_series.py:267-268`). The other five in `job_worker.py` mean "live equity unusable" (two sites), "no live price for the coin", "S is today", and "the store answered but holds zero usable closes". The derive can detect the cause itself with no token interpretation: after `_book_switched_series` has read the closes, `latest_close_day not in closes_by_day` is exactly the builder's predicate (both use `_usable_closes`). That is where the writer call, the re-read and the defer decision belong, **before `closes_by_day` feeds the held-transfer valuation and `split_daily_pnl_at_switch`**, otherwise a freshly stored close would not reach the split (a USDT amount on the latest day would be silently left out of the coin side) and a transfer dated on the latest completed day would still refuse permanently.

A DEFERRED result cannot be returned from inside the nested closure; it must signal upward. `_book_switched_series` returns `SwitchedSeries | str`, and its single call site decides between `_refuse_incomplete_read(...)` and the success path. Return a private sentinel that is **not** a member of `_UNIT_SWITCH_DETAIL_TOKENS`, and have the call site turn it into a `DispatchResult(outcome=DispatchOutcome.DEFERRED)` after calling `defer_compute_job` through `ctx.supabase` and `db_execute`, exactly like `_check_circuit_breaker` and `okx_archive_job._defer_job`. The defer bypasses `_refuse_incomplete_read`, so a deferred night writes no `read_incomplete` marker and enqueues no allocator compose; at the cutoff today's refusal (with those side effects) resumes unchanged. The queue arithmetic is favourable: `claim` does `attempts + 1`, `defer_compute_job` does `GREATEST(0, attempts - 1)`, so a deferred cycle is attempt-neutral, and past the cutoff the job still has all three attempts (30 s then 2 min backoff) with the writer called on each, so a close landing right after the cutoff is still caught.

Three repo traps decide the plan shape: (1) `tests/test_benchmark_since_census.py` fails on any new `get_benchmark_returns` call whose enclosing function is not in its two hand-typed rosters, and states that only the cron may omit `since=`; (2) two existing tests in the shared switched-derive suite (`test_no_close_for_the_latest_completed_day_refuses_transient`, `:677-679` and possibly the empty-store test at `:692`) will reach the new path with an unpinned wall clock and the real writer (live network from a unit test, and a verdict that flips with the UTC hour), so they must be edited (they are tests, not the harness) to pin the clock after the cutoff and stub the writer; (3) the existing harness cannot drive the RED arm (static closes, no claim token, no queue), so the arm needs a private copy of its patch list and a small fake queue that restates the SQL RPC semantics beside quoted `baseline.sql` lines.

**Primary recommendation:** in `_book_switched_series`, right after `closes_by_day` is built, add an `if latest_close_day not in closes_by_day:` branch that (a) calls `get_benchmark_returns("BTC", days=2, since=<latest_close_day as date>, require_persist=True)` under `asyncio.wait_for`, treating any failure as "still missing", (b) re-reads `read_btc_closes()` and rebinds `closes`/`closes_by_day`, (c) if still missing and `_utc_now()` is before the cutoff, returns a private sentinel that the call site converts into `defer_compute_job(..., 900 s, reason="switch_close_pending", claim_token)` + `DispatchResult(DEFERRED)`; otherwise falls through unchanged.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Order the derive after the close lands (call writer, re-read, defer) | Worker / API backend (`analytics-service/services/job_worker.py`) | — | Worker-only decision (CONTEXT); the queue RPC already exists |
| Attempt accounting and defer semantics | Database (`compute_jobs`, `defer_compute_job`, `mark_compute_job_failed`) | Worker (`main_worker.dispatch_tick`) | Queue state lives in SQL; unchanged, no migration |
| Persisting a BTC close | Database (`benchmark_prices`) via `services.benchmark.get_benchmark_returns` | Worker (new caller) | One writer function; insert-only `ON CONFLICT DO NOTHING` makes concurrent callers safe |
| Public source reads for VROB-06 sizing | External public APIs (Binance, OKX, CoinGecko) read by an executor script | — | Read-only, no PROD access needed |
| Verdict record (VROB-06) | Planning records (SUMMARY, VERIFICATION) | — | No code or data change |

## Standard Stack

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| Python 3.14 (local) / pytest with `asyncio_mode = auto` | local `python3 --version` = 3.14.3 | Test runner | `pytest.ini` read: `asyncio_mode = auto`, `testpaths = tests` `[VERIFIED: analytics-service/pytest.ini]` |
| mypy `--strict` | project-pinned | Type gate | CI command read below |
| existing `services.benchmark`, `services.job_worker`, `services.db.db_execute` | in-repo | Writer, derive, thread-pool bridge for sync supabase calls | No new dependency |

### Supporting / Alternatives
None. No new package. `Package Legitimacy Audit`: not applicable, this phase installs no external package (nothing to run `package-legitimacy check` on).

**Installation:** none.

**CI type gate (verbatim):** `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` `[VERIFIED: .github/workflows/ci.yml:4745]`, run from `analytics-service/`. Baseline measured this session: the same flags on `services/job_worker.py` alone report `Success: no issues found in 1 source file` in about 49 s. CI test command: `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` `[VERIFIED: ci.yml:4881]`. No ruff step or config appeared in the CI workflow or `analytics-service` files read (an absence of observation, not a proof): treat ruff as not a gate, and let the executor confirm against `ci.yml` before relying on that.

## Architecture Patterns

### System Architecture Diagram

```
00:40Z cron enqueue_derive_broker_dailies_for_allocator_keys  (idempotency key per (key, UTC date); unique index per (api_key_id, kind))
        |
        v   claim_compute_jobs_with_priority  (status running, attempts + 1, fresh claim_token)
  main_worker.dispatch_tick --> job_worker.dispatch(job) --wait_for(15 min)--> run_derive_broker_dailies_job
        |
        |  preflight, OKX bills/funding/flows crawl, exchange closed, NAV mark (write-once), unit-switch resolver
        v
  _book_switched_series(read, switch)
        |-- no usable equity / no live price / S == today / anchor <= 0 ---------> SWITCH_ANCHOR_UNPRICED (anchor causes: UNCHANGED, transient)
        |-- read_btc_closes()  --BtcClosesReadError--> closes_read_failed (transient, unchanged)
        |-- store empty (None) ---------------------> SWITCH_ANCHOR_UNPRICED (unchanged, see D-B)
        |-- closes_by_day built
        |      NEW: latest_close_day missing?
        |         yes -> writer (days=2, since, require_persist, wait_for) -> re-read -> rebind closes/closes_by_day
        |                 still missing and _utc_now() < cutoff -> return SENTINEL
        |                 still missing and at/after cutoff    -> fall through (builder returns SWITCH_ANCHOR_UNPRICED as today)
        |-- held transfers valued, split_daily_pnl_at_switch (uses the FRESH closes_by_day)
        '-- build_switched_series
        v
  call site (~_booked == ...):
     SENTINEL      -> defer_compute_job(ctx.supabase, 900 s, "switch_close_pending", job.claim_token) -> DispatchResult(DEFERRED)   [no _refuse_incomplete_read]
     str (other)   -> _refuse_incomplete_read("daily_pnl_non_usd_okx", permanent = token not in _UNIT_SWITCH_TRANSIENT_TOKENS, detail=token)  [as today]
     SwitchedSeries-> continue: marks, csv write, DONE
        |
        v
  main_worker: DONE -> mark_compute_job_done | FAILED -> mark_compute_job_failed(kind) | DEFERRED -> no mark (the RPC already moved the row to pending, next_attempt_at = now + 900 s, attempts - 1)
```

### Call chain and the six sites `[VERIFIED: analytics-service/services/job_worker.py, HEAD]`

| Site (symbol, HEAD line) | Returns | Meaning | Disposition |
|---|---|---|---|
| `_book_switched_series`, `balance_error or equity is None or not finite or <= 0.0` (`:11352`) | `SWITCH_ANCHOR_UNPRICED` | live equity unusable | anchor cause, unchanged |
| `_anchor_price is None or not finite or <= 0.0` (`:11366`) | `SWITCH_ANCHOR_UNPRICED` | balance response has no readable live price | anchor cause, unchanged |
| `switch.last_usd_day > latest_close_day` (`:11369`) | `SWITCH_ANCHOR_UNPRICED` | the account switched today; S has no completed close yet | neither; time-based, unchanged |
| `not math.isfinite(_anchor_usd) or _anchor_usd <= 0.0` (`:11400`) | `SWITCH_ANCHOR_UNPRICED` | anchor after taking flows out is non-positive | anchor cause, unchanged |
| `if stored_closes is None:` (`:11405-11408`) | `SWITCH_ANCHOR_UNPRICED` | store answered, zero usable closes ("a failed ingestion, not a missing day", per its own comment) | **planner call D-B**; recommend unchanged |
| `build_switched_series`, `if close_by_day.get(latest_close_day) is None:` (`services/unit_switch_series.py:267-268`) | `SWITCH_ANCHOR_UNPRICED` | **latest completed day has no stored close: THE cause** | handled by the new branch before the builder |

Quoted values: `SWITCH_ANCHOR_UNPRICED: Final[str] = "switch_anchor_unpriced"` `[VERIFIED: unit_switch_series.py:64]`; `latest_close_day = (_now_utc.date() - timedelta(days=1)).isoformat()` `[VERIFIED: job_worker.py:11361]`; `_now_utc = datetime.now(timezone.utc)` `[VERIFIED: job_worker.py:11065]`.

How the refusal travels today: the call site does `if isinstance(_booked, str): return await _refuse_incomplete_read("daily_pnl_non_usd_okx", None, permanent=_booked not in _UNIT_SWITCH_TRANSIENT_TOKENS, detail=_booked)` `[VERIFIED: job_worker.py:11575-11581]`. `_UNIT_SWITCH_TRANSIENT_TOKENS` contains `SWITCH_ANCHOR_UNPRICED` `[VERIFIED: :5365-5372]`, so `permanent=False`. `_refuse_incomplete_read` builds `_token_text = token if detail is None else f"{token}; unit switch: {detail}"` and returns `DispatchResult(outcome=DispatchOutcome.FAILED, error_message=f"derive_broker_dailies: {read} read incomplete ({_token_text})", error_kind="permanent" if permanent and marked else "transient")` `[VERIFIED: :6985-7050 region]`. In key mode it first calls `_name_refused_key` (marks `read_incomplete:<api_key_id>` and enqueues the allocator compose). `dispatch` then returns that result and `main_worker` calls `mark_compute_job_failed(id, error, error_kind, claim_token)`.

**Hazard to pin by test:** a sentinel that is not in `_UNIT_SWITCH_TRANSIENT_TOKENS` would classify as **permanent** if it ever reached the generic `isinstance(_booked, str)` branch. The sentinel check must come first; one arm must assert a deferred night produces no `failed_final` and no `read_incomplete` write.

### Queue semantics `[VERIFIED: supabase/schema/baseline.sql]`

- `defer_compute_job(p_job_id uuid, p_defer_seconds integer, p_reason text DEFAULT NULL, p_claim_token uuid DEFAULT NULL) RETURNS timestamp with time zone` (`:4288`). Raises `p_defer_seconds % exceeds cap of 3600 (1 hour)` above 3600 (`:4313`). Reads the running row `FOR UPDATE` where `status = 'running' AND (p_claim_token IS NULL OR claim_token = p_claim_token)`; a token mismatch on a running row raises SQLSTATE `55006` ("preempted by watchdog reclaim"), a not-running row raises `no_data_found` ("not found or not running"). It then `SET status = 'pending', attempts = GREATEST(0, v_current_attempts - 1), next_attempt_at = v_next_attempt, claimed_at = NULL, claimed_by = NULL, claim_token = NULL, last_error = p_reason` (`:4354-4362`).
- `claim_compute_jobs_with_priority` sets `attempts = attempts + 1` and `claim_token = gen_random_uuid()` (`:2600-2601`), clears `last_error`/`error_kind` on re-claim. Deferred rows are `pending`, claimable once `next_attempt_at <= now()`.
- `mark_compute_job_failed`: `ELSIF v_attempts >= v_max_attempts THEN v_new_status := 'failed_final'`; otherwise `failed_retry` with `WHEN v_attempts <= 1 THEN ... interval '30 seconds'`, `WHEN v_attempts = 2 THEN ... interval '2 minutes'` (`:8584-8597`); `p_error_kind = 'permanent'` is `failed_final` at once (`:8579-8582`). `max_attempts integer DEFAULT 3` (`:1964`). So today's whole budget is about 2.5 min plus run times (three crawls), which is the cliff CONTEXT measured.
- **Fan-in:** a waiting child (`derive_allocator_equity` etc., status `done_pending_children`) is released only when every parent is `done`; a parent ending `failed_final` cascades its descendants to `failed_final` (`:8612-8700` region). A deferred parent is `pending`, so children simply keep waiting (the desired order), and the cascade that fires today on `failed_final` no longer fires on a late-close night. `[VERIFIED: baseline.sql mark_compute_job_failed body]`
- **One-in-flight and the cron dedup:** `compute_jobs_one_inflight_per_kind_api_key` is a partial unique index over `(api_key_id, kind)` for status `pending`/`running`/`done_pending_children` (`:17187`). A deferred job holds the slot, which is correct. The cron fan-out wraps `enqueue_compute_job` in `EXCEPTION WHEN unique_violation THEN NULL` (`:5039-5080`), so a still-pending deferred job simply makes the next fan-out a benign no-op. With a 06:00Z cutoff the job is terminal long before the next 00:40Z enqueue, so nothing duplicates or blocks the next night. (Hourly strategy-mode fan-outs behave the same way per `(strategy_id, kind)`.)
- **Watchdog / reapers do not touch a deferred row:** `reset_stalled_compute_jobs` resets `running` rows by `claimed_at`; the orphaned-running terminalizer (arm A, 4 h on `claimed_at`, `20260817120000`) targets `running`; deferred rows have `claimed_at = NULL`. The strategy_analytics stuck-`computing` reaper (16 h on `computing_started_at`, `20260802120000`) matters only for strategy-mode jobs: a defer adds at most about 6 h (cutoff 06:00Z minus enqueue time) to a chain whose realistic length is minutes, so headroom to 16 h stays real. But `TestReaperThresholdInvariant.test_threshold_exceeds_chain_inclusive_ceiling` computes a pessimistic ceiling from `JOB_CHAIN_FOLLOW_ON` and `TIMEOUT_PER_KIND` and **does not model a defer**; the pessimistic 4-hop ceiling (12.2 h per its own docstring: 43,920 s) plus a 6 h defer would exceed 16 h on paper. Record the arithmetic in the plan (real chain is not the pessimistic one); do not edit that shared test. `[VERIFIED: tests/test_main_worker.py:1438-1500, :1599-1660]`
- **Ops staleness alert:** `ops_staleness_check` flags `backfill_queue_stalled` only when a `pending`/`failed_retry` derive has `next_attempt_at <= now() - 30 minutes` AND no backfill claim in the last 30 minutes (`c_backfill_ceiling CONSTANT INTERVAL := '30 minutes'`, `20261020120000_ops_staleness_check.sql`). A 15-minute defer interval keeps a live worker claiming well inside that; **keep the interval below 30 min**. If the worker is down while rows sit deferred the alert fires, which is the intended behaviour.
- **Each deferred claim re-runs the whole derive up to the closes read** (preflight, OKX bills, funding, flows, resolver), because the check lives at the refusal site by locked decision. The NAV mark is write-once (`ON CONFLICT DO NOTHING`, "the first writer of (api_key_id, mark_day) wins (D-06)", `services/nav_marks.py:446-450`) and `mark_day_for` labels a late retry with the same day, so repeats do not move a mark. Cost: up to about 21 re-crawls per key in the 00:40Z..06:00Z window on a bad night, 2 of 30 nights measured. Per-attempt wall time was not measured here (see Open Question 2); a pre-crawl check for keys with a stored switch is the cheaper alternative if the measurement shows a crawl is expensive. Not taken by default because CONTEXT locks the refusal-site placement and one place is easier to reason about.
- The anchor stays price-invariant on a late finish: equity and the live price come from the same balance response (`_okx_ccy_price`, WR-01 comments at `:11361-11368`), so a derive completing at 02:00Z instead of 00:40Z does not rescale history.

### Precedent for returning DEFERRED `[VERIFIED]`
- `_check_circuit_breaker(supabase, job, key_row)` (`job_worker.py:1687`): `supabase.rpc("defer_compute_job", {"p_job_id": job["id"], "p_defer_seconds": defer_seconds, "p_reason": f"exchange_cooldown:...", "p_claim_token": job.get("claim_token")}).execute()` through `db_execute`; on `_defer_lost_ownership(exc)` (`:1657`: `getattr(exc, "code", None) == "55006"` or message contains `"preempted by watchdog reclaim"` / `"not found or not running"`) it returns `DispatchResult(outcome=DispatchOutcome.DEFERRED)`; any other exception is re-raised so `dispatch` classifies it transient. `asyncio.CancelledError` is re-raised first.
- `okx_archive_job._defer_job(supabase, job, seconds, reason)` (`services/okx_archive_job.py:1094-1132`): the same pattern from deep inside a handler (clamps the wait to the 3600 s cap, `reason` "must hold a short class and counts only"), returned up as `return await _defer_job(...)`.
- `DispatchOutcome.DEFERRED = "deferred"` `[VERIFIED: job_worker.py:1091]`; `main_worker.dispatch_tick` takes no mark action on it (`main_worker.py:1485-1486`: "handler already called defer_compute_job"). `dispatch` calls `sync_strategy_analytics_status(strategy_id, trigger_job_id=...)` for a strategy-scoped DEFERRED (`job_worker.py:21630`); key-mode derives have no `strategy_id`, so no bridge call. In strategy mode a pending deferred job makes the SQL bridge's in-flight branch read the strategy as `computing` (per the code comment at the derive entry: branch (a) "rewrites the row to 'computing' whenever ANY job for it is non-terminal" and does not preserve plain `complete`); for hours instead of minutes on a late-close night. The four affected keys are key-mode; the linked-strategy derive runs after the key derive is `done`, i.e. after the close exists. Accepted, record it.

### The writer `[VERIFIED: analytics-service/services/benchmark.py]`
- Signature: `async def get_benchmark_returns(symbol: str = "BTC", days: int = 1000, *, since: date | None = None, require_persist: bool = False) -> tuple[pd.Series | None, bool]` (`:300-306`).
- Cache hit writes nothing: it reads `benchmark_prices` newest-first in keyset pages of 1000 and returns when the newest cached completed day is yesterday or later and the contiguous run reaches `window_start` (`_cache_miss_reason`). It always reads one page (about 1000 rows) even on a hit.
- A miss fetches `fetch_days = (today - window_start).days + 1` days: `_fetch_from_binance` (httpx 30 s timeout per request, up to 20 pages of 1000 candles) then `_fetch_from_coingecko` (30 s, `days` clamped to 365, `interval=daily`, whole-UTC-day points only, D 00:00Z stored under D-1). **With the default `days=1000` a miss asks Binance for 1001 days (two pages)**; a gap older than the window would force a miss on every call. Use a minimal window: `days=2` with `since=<latest_close_day>` gives `window_start = yesterday - 1` and a 3-day fetch (one Binance request; CoinGecko `days=3` returns three whole-day points plus an intraday point that the parser drops: verified by `curl` this session).
- Writes only dates absent from the cache: `upsert(..., on_conflict="symbol,date", ignore_duplicates=True)` (`ON CONFLICT DO NOTHING`), so concurrent callers (four keys at once, plus the 00:05Z refresh) are idempotent.
- **What it raises:** `BenchmarkCacheWriteError` only when `require_persist=True` and the upsert fails (message is the exception type only); `ValueError` for a non-BTC symbol. **Source failures do not raise**: a failed fetch falls to the stale-cache fallback or `return None, True`; an all-sources-down call returns normally. So the derive must judge success by **re-reading the store**, never by the return value or by the absence of an exception.
- `read_btc_closes()` reads the table directly with no cache (`:537-`), paged by keyset, so it sees the committed upsert. It raises `BtcClosesReadError` on a failed read and returns `None` when no usable close exists.
- **No total time bound** in the writer (the refresh endpoint adds one: `_BENCHMARK_REFRESH_DEADLINE_S = 80.0` `[VERIFIED: routers/cron.py:3216]`). The derive handler's own timeout is `"derive_broker_dailies": 15 * 60` (`TIMEOUT_PER_KIND`), and on overrun `dispatch` calls `_name_key_whose_derive_overran`. Wrap the writer in `asyncio.wait_for` (suggest 60 s, a named constant) and treat `TimeoutError` as "still missing". Note the cancelled coroutine cannot recall a db call already handed to `db_execute`'s thread (documented at `routers/cron.py`'s refresh), so a write may land after the timeout; the next claim's re-read sees it.
- Clock seam: `services.benchmark._utc_now()` / `_utc_today()` (`:162-170`, "the one wall-clock read in this module, so tests can pin it"), but `_fetch_from_binance` reads `datetime.now` directly. The derive tests stub the writer, so this only matters for any real-writer arm.

### Recommended structure
```
analytics-service/
├── services/job_worker.py                      # edit: constants, helper, branch in _book_switched_series, sentinel handling at the call site
├── tests/test_okx_switched_late_close.py       # NEW: RED/GREEN arms through job_worker.dispatch + fake queue
├── tests/fixtures/okx_switched_late_close_harness.py   # NEW: private copy of the harness patch list + fake queue
├── tests/test_benchmark_since_census.py        # EDIT: one row in EXPECTED_SINCE_SITES
└── tests/test_okx_unit_switch_derive.py        # EDIT: the latest-close-missing test(s): pin clock after cutoff + stub writer
TODOS.md  CHANGELOG.md  VERSION  package.json   # ship PR only
```

### Pattern 1: the new branch (skeleton; names are recommendations)
```python
# module level, beside _UNIT_SWITCH_TRANSIENT_TOKENS
#: Phase 270 DEBT-03. Measured 2026-12-07 over 30 nights: the latest completed day's BTC close landed
#: between 00:05Z and 01:49:35Z (15 refresh nights at 00:05Z, 13 at 00:10-00:28Z, 2 at 01:49Z).
_SWITCH_CLOSE_DEFER_SECONDS: Final[int] = 15 * 60          # must stay < 3600 (SQL cap) and < the 30 min backfill-stall ceiling
_SWITCH_CLOSE_CUTOFF_AFTER_MIDNIGHT: Final[timedelta] = timedelta(hours=6)   # 06:00Z on the UTC day after latest_close_day
_SWITCH_CLOSE_WRITER_TIMEOUT_S: Final[float] = 60.0
_SWITCH_CLOSE_PENDING: Final[str] = "switch_close_pending"  # NOT in _UNIT_SWITCH_DETAIL_TOKENS: an internal signal, never a job message

# inside _book_switched_series, right after closes_by_day is built (before the held-transfer loop and the split)
if latest_close_day not in closes_by_day:
    await _land_latest_switch_close(latest_close_day, job_id=job.get("id"))
    try:
        refreshed = await read_btc_closes()
    except BtcClosesReadError:
        return _UNIT_SWITCH_CLOSES_READ_FAILED          # same token as the first read
    if refreshed is not None:
        closes = refreshed
        closes_by_day = {ts.date().isoformat(): v for ts, v in _usable_closes(closes).items()}
    if latest_close_day not in closes_by_day:
        cutoff = datetime.combine(date.fromisoformat(latest_close_day) + timedelta(days=1),
                                  datetime.min.time(), tzinfo=timezone.utc) + _SWITCH_CLOSE_CUTOFF_AFTER_MIDNIGHT
        if _utc_now() < cutoff:
            return _SWITCH_CLOSE_PENDING
        # at/after the cutoff: fall through; the builder returns SWITCH_ANCHOR_UNPRICED exactly as today

# call site, BEFORE `if isinstance(_booked, str):`
if _booked == _SWITCH_CLOSE_PENDING:
    return await _defer_switch_close(ctx.supabase, job)
```
```python
async def _land_latest_switch_close(latest_close_day: str, *, job_id: Any) -> None:
    from services.benchmark import get_benchmark_returns      # lazy import: patchable as services.benchmark.get_benchmark_returns
    try:
        await asyncio.wait_for(
            get_benchmark_returns("BTC", days=2, since=date.fromisoformat(latest_close_day), require_persist=True),
            timeout=_SWITCH_CLOSE_WRITER_TIMEOUT_S,
        )
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # noqa: BLE001 - any failure is "still missing"; class name only, never venue text
        if isinstance(exc, _READ_PROGRAMMING_ERRORS):
            logger.error("derive_broker_dailies: switched-close writer raised a programming error (%s)", type(exc).__name__)
            _capture_read_failure(exc, job_id=job_id)
        else:
            logger.warning("derive_broker_dailies: switched-close writer failed (error=%s)", type(exc).__name__)
```
`_defer_switch_close` mirrors `_check_circuit_breaker`'s `_defer` closure (`ctx.supabase.rpc("defer_compute_job", {...}).execute()` via `db_execute`, `_defer_lost_ownership` -> `DispatchResult(DEFERRED)`, anything else re-raised) and logs one INFO line that names `switch_close_pending` (the post-ship evidence, see Validation). It must not call `_refuse_incomplete_read`.

### Anti-Patterns to Avoid
- **Interpreting the `switch_anchor_unpriced` token to find the cause.** Five other sites return it. Use the predicate `latest_close_day not in closes_by_day`.
- **Placing the check after the split or the builder.** The split would have used stale closes (see Pitfall 2).
- **Moving `_now_utc` (`:11065`) to `_utc_now()`.** About 30 test files patch `services.job_worker._utc_now` to fixed dates and some drive ccxt derives; that would shift flow bounds and `latest_close_day` under them. Read `_utc_now()` only inside the new decision (cutoff is derived from `latest_close_day`, not from the clock, so no skew).
- **Returning the sentinel as a normal detail token.** It would become `permanent=True`.
- **Judging the writer by its return value.** It returns normally with no new row when every source is down.
- **Editing `tests/fixtures/okx_unit_switch_derive_harness.py`** (shared by 9+ test files).
- **An in-process sleep/retry loop.** It would hold a claim for hours against a 15 min handler timeout and the watchdog.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Waiting without burning an attempt | A new retry counter or table | `defer_compute_job` via the `_check_circuit_breaker` pattern | Claim-token fenced, decrements attempts, 3600 s cap, no migration |
| Persisting a BTC close | A direct `benchmark_prices` insert | `get_benchmark_returns(..., require_persist=True)` | One writer; insert-only, completed-days-only, source merge; census-tracked |
| Reading closes after the write | A cache | `read_btc_closes()` | Direct DB read, distinguishes outage (`BtcClosesReadError`) from empty (`None`) |
| Queue simulation in tests | Mocking `mark_*` calls | A small fake that restates claim/fail/defer next to quoted SQL, plus a `baseline.sql` source pin | No Python queue simulator exists in the repo |
| Public price reads | A new fetcher | The three public endpoints with the documented bar/boundary below | VROB-06 is a one-off measurement |

**Key insight:** the pure builder already encodes the right refusal; the missing piece is only *when* the derive runs relative to the close. Do not change the builder, the token sets, or the SQL.

## Common Pitfalls

### Pitfall 1: existing tests flip with the UTC hour and hit the network
**What goes wrong:** `test_no_close_for_the_latest_completed_day_refuses_transient` (`tests/test_okx_unit_switch_derive.py:677-679`) runs `run_switched_derive(cal=cal, closes=founder_closes(cal).iloc[:-1])` and asserts FAILED/transient. After the fix it reaches the writer (unpatched: a live Binance/CoinGecko call; the `tests/conftest.py` autouse fixtures I read are not a network guard; the executor should confirm no network block applies before relying on the writer being unreachable) and, depending on whether the real clock is before 06:00Z, returns DEFERRED instead.
**How to avoid:** edit that test (a test file, not the harness): `patch("services.benchmark.get_benchmark_returns", new=AsyncMock(return_value=(None, True)))` and `patch("services.job_worker._utc_now", new=MagicMock(return_value=<06:30Z on cal.today>))`, keeping its assertion as the "at or after the cutoff, unchanged" arm. The empty-store test at `:692-693` (`closes=None`) is unaffected **if D-B is kept** (store empty stays today's refusal, no writer call). The executor must run every harness-using file before and after (`test_okx_unit_switch_derive.py`, `_key_mode`, `_edges`, `_readers`, `test_okx_transfer_flows_switched.py`, `test_okx_transfer_flows_derive.py`, `test_derive_broker_dailies_dualmode.py`, `test_okx_sparse_first_mark.py`, `test_unit_switch_founder_pin.py`, `test_okx_reach_guard.py`, `test_unit_switch_series.py`); baseline on this checkout: `test_okx_unit_switch_derive.py` 45 passed in about 30 s. `closes=` customisations I found elsewhere drop interior days, not the latest, so they should not reach the branch.

### Pitfall 2: the re-read must reach the split, not just the builder
**What goes wrong:** `split_daily_pnl_at_switch` values a stable (USDT) amount on a day after S at that day's close and, when the close is absent, "left out of the coin and the day is named" (`services/unit_switch.py:416-424`); a coin amount on or before S with no close returns `switch_day_unpriced` (permanent, `:411-413`). The held-transfer loop returns `coin_segment_unpriced` (after S) or `switch_day_unpriced` (on/before S) when a transfer dated on the latest completed day has no close (`job_worker.py:11418-11428`), both permanent. If the writer lands the close **after** these ran on stale `closes_by_day`, the builder would then succeed on a split missing the latest day's USDT amount: silently wrong series.
**How to avoid:** the new branch sits immediately after `closes_by_day` is built and rebinds `closes` and `closes_by_day` before anything consumes them (`_switched_key_usd(... closes=closes)` also reads the rebound `closes`). Consequence to record as decision **D-A**: a transfer or an S-day coin bill dated on the latest completed day, with a late close, becomes defer-then-resolve instead of today's immediate permanent refusal. Same root cause, strictly better; flagged because it moves a permanent-refusal edge.

### Pitfall 3: the census gate
**What goes wrong:** `tests/test_benchmark_since_census.py` keys sites on `(module basename, nearest enclosing def)` and asserts `without_since == EXPECTED_NO_SINCE_SITES` ("Exactly the cron refresh") and `with_since == EXPECTED_SINCE_SITES`. A new call inside `_book_switched_series` (or a helper) is a new key.
**How to avoid:** pass `since=` (non-`None`) and add `("job_worker.py", "<nearest enclosing def>"): 1` to `EXPECTED_SINCE_SITES` in the same commit, as the file's own docstring instructs ("The set of callers that pass `since` may only GROW"). Do not touch the existing `("job_worker.py", "run_derive_broker_dailies_job"): 2` row (a test asserts `== 2`). If the call is in a nested closure its key is that closure's name, not the outer function's. `since=date.fromisoformat(latest_close_day)` is honest: the return dated `since` needs the close of `since - 1`, and the window floor is `min(yesterday - (days - 1), since - 1 day)`.

### Pitfall 4: attempt accounting after the cutoff
**What goes wrong:** assuming deferrals leave attempts at 0. Each defer does `attempts - 1` after the claim's `+1`, so a deferred job re-claims at attempts = 1 every time. At the cutoff the job fails attempt 1 (30 s), attempt 2 (2 min), attempt 3 `failed_final`: today's exact budget, writer called on each, so a close landing between the cutoff and attempt 3 still ends `done`.
**Warning signs:** a final row with `attempts` above 1 on a `done` job means a failure, not just defers. Post-ship, `attempts = 1` plus a completion time after about 00:45Z is the defer signature; the INFO log line is the proof (the row's `last_error` is cleared on re-claim and `compute_job_attempt_failures` records failures only).

### Pitfall 5: rate-limit amplification on the sources that are already 418/429
Four keys call the writer concurrently and again every 15 minutes while the close is missing: at most about 4 Binance requests and 4 CoinGecko requests per 15 minutes with `days=2`, versus the nightly refresh. Acceptable, but it is why the window must be small (`days=2`) and why the writer is time-bounded. `[ASSUMED]` that the four derives are claimed within one tick (A1); the idempotent upsert makes the concurrent case harmless either way.

### Pitfall 6: the sentinel and `_UNIT_SWITCH_DETAIL_TOKENS`
`_refuse_incomplete_read` drops a detail not in `_UNIT_SWITCH_DETAIL_TOKENS` (`detail = None`). The new token must **not** be added to that set or to the transient set, so it can never reach a log line or job message through the refusal path (T-256-17).

## Code Examples

### Defer call (precedent, verbatim parameters) `[VERIFIED: job_worker.py:1757-1765]`
```python
supabase.rpc("defer_compute_job", {
    "p_job_id": job["id"],
    "p_defer_seconds": defer_seconds,
    "p_reason": f"exchange_cooldown:{exchange_name}:{remaining}s_remaining",
    "p_claim_token": job.get("claim_token"),
}).execute()
```
Use `p_reason` = a closed literal (`"switch_close_pending"`); `p_defer_seconds` = `_SWITCH_CLOSE_DEFER_SECONDS` (900, below the 3600 cap).

### Fake queue (test) mirroring the SQL, to be restated beside quoted baseline lines
```python
# claim:   status in (pending, failed_retry) and next_attempt_at <= now -> running, attempts += 1, claim_token = uuid4()    [baseline.sql:2600-2601]
# fail:    kind == "permanent" or attempts >= max_attempts -> failed_final; else failed_retry, next = now + (30 s if attempts <= 1 else 120 s if attempts == 2)   [:8579-8597]
# defer:   running and token matches -> pending, attempts = max(0, attempts - 1), next = now + seconds, claim_token = None, last_error = reason; > 3600 raises   [:4313, :4354-4362]
```
Drive: loop { advance virtual clock to the job's `next_attempt_at`; claim; `result = await job_worker.dispatch(job)`; apply DONE/FAILED/DEFERRED } with a **hard iteration cap** (about 40) so a neutered cutoff goes RED by assertion instead of hanging.

## VROB-06 public-data step

**Boundaries and endpoints**
- Binance spot `GET https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&startTime=<ms>&endTime=<ms>&limit=<n>`: "`startTime` and `endTime` are always interpreted in UTC, regardless of `timeZone`"; `timeZone` default `0` (UTC); `limit` default 500, max 1000; each kline is a 12-element array, index 0 open time, index 4 close, index 6 close time. A `1d` candle opens at 00:00:00Z of D and its close is the price at the end of D. `[CITED: developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints]`; the repo's own parser uses `candle[0]` and `candle[4]` (`services/benchmark.py`, `_fetch_from_binance`).
- OKX `GET https://www.okx.com/api/v5/market/history-candles?instId=BTC-USDT&bar=1Dutc&after=<ts ms>&limit=<n>`: `after` returns candles older than `ts` (verified by call: `after=<2026-12-07 00:00Z ms>` returned 2026-12-06 and earlier), array `[ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]`, `ts` is the open time in ms and `confirm` `1` = completed. `ts % 86400000 == 0` for every returned candle `[VERIFIED: live call this session]`. **The OKX v5 CEX docs page could not be retrieved**: the fetched page text truncates before the Market Data section (four chunks read). The `1Dutc` semantics are cited from OKX's onchain-OS docs, which use the same bar convention: "Hong Kong time opening price k-line: [6H/12H/1D/1W/1M/3M]" and "UTC time opening price k-line: [/6Hutc/12Hutc/1Dutc/1Wutc/1Mutc/3Mutc]", and "`0` represents that it is uncompleted, `1` represents that it is completed" `[CITED: web3.okx.com/onchainos/dev-docs/market/market-candlesticks]`. **Use `1Dutc`, never `1D`** (the latter opens at 00:00 UTC+8). The v5 anchor for the executor is `#order-book-trading-market-data-get-candlesticks-history` on `okx.com/docs-v5/en/`.
- CoinGecko (what the fallback uses) `GET https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=<n>&interval=daily`: whole-UTC-day points; the repo books the point at day D 00:00Z as the close of D-1 (`services/benchmark.py`: "A `D 00:00 UTC` stamp is the price at the START of day D, which is Binance's close of day D-1 (measured 2026-10-09: same-date pairing off by up to 2.6 percent, shifted pairing by about 0.05 percent)"). Verified by `curl` this session: `days=12` returned whole-day stamps for D-11..D plus one intraday point.

**My pre-measurement (public data, today; the executor re-runs and records its own reading in the SUMMARY, this is the cross-check):**
- Binance close-over-close per day: 12-01 +0.1402%, 12-02 -1.2756%, 12-03 -10.3193%, 12-04 -13.9124%. CONTEXT's stored-close ratios match Binance exactly on 12-02 and 12-03 (both closes Binance) and differ on 12-01 (+0.2428% stored) and 12-04 (-14.1677% stored): exactly the two ratios that straddle a CoinGecko-fallback close.
- Binance-vs-CoinGecko (booked-as-close) gap on the three fallback days: **11-30 about -0.10%, 12-04 about -0.30%, 12-05 about -0.08%** (CoinGecko lower). OKX `1Dutc` vs Binance on the same days is within 0.02% (11-30 +0.005%, 12-04 -0.017%, 12-05 +0.0004%), so the two venues agree and the gap is CoinGecko's. The closes implied by CONTEXT's stored ratios reproduce CoinGecko's current points for 11-30 and 12-04 to better than 0.001%, which is consistent with those two stored closes being CoinGecko's `[ASSUMED]`-grade inference (A4: arithmetic on CONTEXT's ratios, not a read of the stored rows).
- **Against the 0.05% in the code comment the three gaps are 2x to 6x larger** (the comment's figure is a measured pairing on one date). The honest recording: the fallback's gap on a crash week is above that figure; it does not move the headline rows (they equal the NAV marks, CONTEXT).
- **Part of CONTEXT's per-day "residual" is this source mix, not only the valuation instant.** Residual of key A against the stored ratio vs against Binance: 12-01 +0.32 pp vs +0.42 pp; 12-02 +0.16 pp vs +0.16 pp; 12-03 -0.45 pp vs -0.45 pp; 12-04 -0.10 pp vs -0.36 pp (OKX `1Dutc` gives +0.44 / +0.16 / -0.44 / -0.35). The "up to about 0.45 pp" bound holds under both references. Compounded over 12-01..12-04: key A -23.93%, key B -23.83%, stored closes -23.82%, Binance -23.67%, OKX -23.69%. So the headline sits about 0.25 pp (A) and 0.16 pp (B) below the market's compounded move. The SUMMARY should state residuals against the exchange closes (the market), and name the fallback gap as a component of the earlier figure.
- Wording correction to record in **both** ROADMAP and REQUIREMENTS (CLAUDE.md deviation policy: never just one): the -23.9% is the USD headline; the BTC-unit segment compounds to -0.02%. REQUIREMENTS VROB-06's "(verify at plan time ...)" mark is resolved by this.

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Derive refuses transient and burns the 3-attempt budget (about 2.5 min) | Derive writes the close itself, defers (attempt-neutral) until 06:00Z, then today's behaviour | this phase | A late close no longer ends the night `failed_final` |
| `get_benchmark_returns` default `days=1000` for every caller | derive calls it with `days=2` | this phase | one-request window, no dependence on older gaps |

**Deprecated/outdated:** none relevant.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The four switched-key derives are claimed within one `dispatch_tick`, so writer calls are concurrent | Pitfall 5 | Low: the upsert is idempotent; only the request count differs |
| A2 | `sync_strategy_analytics_status` branch (a) leaves a published strategy at `computing` while a deferred strategy-mode derive is pending (taken from code comments, SQL body not re-read) | Queue semantics | Medium for strategy mode only: user-visible spinner for hours on a late-close night; the four affected keys are key-mode |
| A3 | Per-attempt wall time of a switched OKX derive is small enough that up to about 21 re-runs per night per key are acceptable | Queue semantics | Medium: OKX rate limits / `_stamp_429` breaker; measure from service logs before committing to the refusal-site placement (Open Question 2) |
| A4 | The stored 11-30 / 12-04 / 12-05 closes equal CoinGecko's booked points (inferred from CONTEXT's ratios plus today's CoinGecko data; the stored rows were not read) | VROB-06 | Low: the executor reads the stored rows and the public closes and records the real gap |
| A5 | CoinGecko's `days=3` daily response will include the D 00:00Z point for the latest completed day shortly after 00:10Z (observed only for `days=3` and `days=12` today) | Writer | Low: if absent the re-read stays missing and the job defers, which is the designed outcome |
| A6 | A 60 s writer bound is enough for one Binance request plus the upsert | Writer | Low: a timeout is "still missing", next claim retries |

## Open Questions (RESOLVED)

1. **D-A: placement after `closes_by_day`, pre-empting the permanent refusals for a transfer or S-day coin bill dated on the latest completed day.**
   - **RESOLVED (CONTEXT "After research", D-A accepted):** the branch sits right after `closes_by_day` is built. The latest-day transfer and S-day coin-bill refusals become defer-then-resolve, pinned by plan 01's `test_transfer` and plan 02's N8.
   - Known: today those refuse permanent while the latest close is missing, though the close would resolve them.
   - Unclear: whether the founder wants that edge changed here (same root cause) or kept as a separate item.
   - Recommendation: place the branch right after `closes_by_day` (correct re-read semantics) and record the edge change in the plan.
2. **Cost of re-running the whole derive per defer** (measure, do not guess).
   - **RESOLVED (CONTEXT "After research"):** the re-crawl cost is accepted (at most about 21 claims per key on a bad night, 2 of 30 nights), and a pre-crawl check is not built. The first post-ship nightlies measure the real cost (CONTEXT "Shipping and records", post-ship read).
   - Known: each deferred claim redoes preflight and the OKX crawl up to the closes read; the mark is write-once.
   - Unclear: wall time per attempt. CONTEXT notes attempts on 2026-12-02 ended 01:48:51Z-01:52:55Z for a 00:40Z cron, so derives queued behind each other.
   - Recommendation: one read-only look at the deploy logs for per-attempt duration in the plan; if long, consider a pre-crawl check for keys with a stored switch (cheap closes + writer + defer before the crawl) as a follow-up, not in this phase.
3. **D-B: the empty-store site (`stored_closes is None`).** Recommend unchanged (a wholly empty `benchmark_prices` is an ingestion failure, not a late close; PROD holds years of closes), which also leaves test `:692` untouched.
   - **RESOLVED (CONTEXT "After research", D-B accepted):** the empty-store site is unchanged, pinned by plan 02's `test_empty_store` and N12.
4. **OKX v5 doc text** for `history-candles` / `1Dutc` was not retrievable by the doc fetcher; the executor should quote it from a browser read if the SUMMARY needs the v5 wording, and otherwise cite the live-call evidence plus the onchain-docs bar convention.
   - **RESOLVED (plan 03 Task 1 step 1):** the executor reads the OKX v5 candles page before the OKX call. If the page cannot be retrieved, it records the failure verbatim and relies on the live response shape plus the onchain-docs bar convention, never paraphrasing unread doc text.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| python3 + pytest | analytics tests | yes | 3.14.3; 45 tests of the derive suite pass in about 30 s | none needed |
| mypy | strict gate | yes | `services/job_worker.py` clean in about 49 s | none needed |
| ruff | none (no repo gate) | no | — | not required |
| Binance / OKX / CoinGecko public REST | VROB-06 sizing | yes (all answered from this machine today) | — | any one source alone gives a Binance-vs-CoinGecko gap |
| PROD DB | post-ship reads | not used here | — | MCP, marker query first |

**Missing dependencies with no fallback:** none.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest, `asyncio_mode = auto` `[VERIFIED: analytics-service/pytest.ini]` |
| Config file | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` (mypy) |
| Quick run command | `cd analytics-service && python3 -m pytest tests/test_okx_switched_late_close.py -q` |
| Full suite command | `cd analytics-service && pytest -n auto --dist loadgroup` (CI adds coverage, `--cov-fail-under=80`); plus the mypy command above |

### Phase Requirements -> Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| DEBT-03 SC-1 | Writer named and arrival measured | recorded (CONTEXT) | n/a: manual-only, evidence is the 2026-12-07 log reads; the plan SUMMARY cites CONTEXT | n/a |
| DEBT-03 SC-2 arm A | Close arrives after the old 3-attempt budget (e.g. at the measured 01:49:35Z), source down until then: job ends `done`; on pre-fix code `failed_final` with `derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: switch_anchor_unpriced)` | integration (real `dispatch` + fake queue + pinned clock) | `pytest "tests/test_okx_switched_late_close.py::test_late_close" -q` (node id: a bare `-k late_close` matches the module file name and selects every test; plan check 2026-12-07) | no, Wave 0 |
| DEBT-03 SC-2 arm B | Close never arrives: no deferral at/after the cutoff; job ends `failed_final` with the same message after exactly the three-attempt budget; bounded (iteration cap) | integration | `::test_never_arrives` | no, Wave 0 |
| DEBT-03 SC-2 arm C | Writer call lands the close on the first attempt: `done`, no defer RPC | integration | `::test_writer_lands` | no, Wave 0 |
| DEBT-03 boundaries | anchor cause (`total_eq="0"`) stays transient FAILED and never defers; writer raising `BenchmarkCacheWriteError` or timing out is treated as missing (defer), class name only in logs; defer RPC `55006` returns DEFERRED without raising; deferred night writes no `read_incomplete` and enqueues no compose; sentinel never leaves as a job message; a transfer on the latest day with a late close resolves (D-A) | integration/unit | `-k "test_anchor or test_writer_fails or test_lost_ownership or test_no_marker or test_transfer"` (`test_`-prefixed terms only; plan 02 names the full set) | no, Wave 0 |
| DEBT-03 queue model | Fake queue constants equal `baseline.sql` (cap 3600, `GREATEST(0, ... - 1)`, 30 s / 2 min, `>= v_max_attempts`) | source pin | `::test_queue_model_pins_baseline` | no, Wave 0 |
| DEBT-03 census | New caller in the since roster | static census | `pytest tests/test_benchmark_since_census.py -q` | exists, edit |
| VROB-06 | Verdict recorded with per-day attribution and public-data sizing | recorded | n/a: manual-only (public reads + arithmetic), no gate relied on | n/a |
| V-2 | Each arm bites under its neuter | PROOF-01 | table below | n/a |

Test construction notes: the job dict needs `id`, `kind="derive_broker_dailies"`, `api_key_id`, `attempts`, `max_attempts=3`, `claim_token`; use `key_mode=True` (the four keys are key-mode, so `dispatch` makes no bridge call; a strategy-mode arm must also patch `sync_strategy_analytics_status`). Reuse the shared harness's `Calendar`, `FakeOkx`, `founder_*` builders and its `_build_ctx` by import (reading is allowed), then in the private copy of the patch list make the closes patch a callable over a mutable store and replace `ctx.supabase.rpc.side_effect` with a wrapper that sends `defer_compute_job` to the fake queue and everything else to the original recorder. Build a fresh `FakeOkx` and capture per claim. Pin `services.job_worker._utc_now` to an instant on **real** UTC today (the harness's dates are wall-clock relative, and `latest_close_day` comes from the raw `datetime.now` at `:11065`, so the pin's date must equal the real date): build `Calendar` once from `datetime.now(timezone.utc).date()` and derive every virtual instant from it. Pin the writer with `patch("services.benchmark.get_benchmark_returns", ...)` (the closure imports it lazily at call time, like `read_btc_closes`); the stub lands the close in the mutable store when the virtual source is "up".

### PROOF-01 mechanics (V-2): one neuter per arm, byte backup outside the repo
```
cp analytics-service/services/job_worker.py <scratch>/job_worker.fixed.bak
# apply ONE neuter (below), run, record the command + the first RED line verbatim
python3 -m pytest tests/test_okx_switched_late_close.py -q -x -p no:cacheprovider
cp <scratch>/job_worker.fixed.bak analytics-service/services/job_worker.py
cmp <scratch>/job_worker.fixed.bak analytics-service/services/job_worker.py     # silent
python3 -m pytest tests/test_okx_switched_late_close.py -q                         # GREEN line recorded
```
| Neuter | Expected first RED | Bites |
|---|---|---|
| Disable the branch (`if False and latest_close_day not in closes_by_day:`) | arm A: job ends `failed_final`, message above | the deferral |
| Make the cutoff effectively infinite (`timedelta(days=30)`) | arm B: iteration cap exceeded instead of `failed_final` | the bound |
| Delete the writer call | arm C: first dispatch is DEFERRED, not DONE | the writer step |
| Check the sentinel after the `isinstance(_booked, str)` branch | the boundary arm: `permanent`/`failed_final` instead of DEFERRED | call-site ordering |
Pre-fix RED also works without any neuter because the clock and writer seams exist on pre-fix code (`_utc_now`, `services.benchmark.get_benchmark_returns`): run the new file against the backed-up pre-fix `job_worker.py`; arms A and C go RED by assertion, B passes (it asserts today's behaviour). Record both reds. Do not use `git checkout`, `restore` or `stash`.

⛔ **Superseded at planning (plan check, 2026-12-07):** the authoritative neuter list is plan 02 Task 2 (N0b, N1 to N24). Each neuter runs by its arm's NODE ID, not the whole file with `-x`, so the RED line belongs to the named arm by construction rather than by file order.

### Sampling Rate
- **Per task commit:** the new test file plus `tests/test_benchmark_since_census.py` (about a minute)
- **Per wave merge:** every harness-using file listed in Pitfall 1, plus `tests/test_main_worker.py`, `tests/test_job_worker.py`
- **Phase gate:** full pytest green, mypy strict command green, before `/gsd-verify-work` and before any analytics push

### Wave 0 Gaps
- [ ] `analytics-service/tests/test_okx_switched_late_close.py` — arms A/B/C and boundaries
- [ ] `analytics-service/tests/fixtures/okx_switched_late_close_harness.py` — private patch list + fake queue + `baseline.sql` pins
- [ ] edit `tests/test_okx_unit_switch_derive.py` latest-close test (clock + writer pin)
- [ ] edit `tests/test_benchmark_since_census.py` (one `EXPECTED_SINCE_SITES` row)
- [ ] baseline run of all harness-using files BEFORE touching `job_worker.py`, to know what was green

## Security Domain

`security_enforcement` is absent in `.planning/config.json`, so it is treated as enabled.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | no new surface |
| V3 Session Management | no | — |
| V4 Access Control | yes (queue fence) | `p_claim_token` on `defer_compute_job`; `_defer_lost_ownership` yields rather than acting on a stale token |
| V5 Input Validation | yes | external price bodies are untrusted: the existing parsers keep only whole-UTC-day points with finite positive prices; the derive consumes no response text |
| V6 Cryptography | no | — |
| V7 Error handling / logging | yes | log exception class names only, closed tokens, no venue text (T-256-17) |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Venue/source text leaking into job messages or logs | Information disclosure | class name only; the sentinel is not in `_UNIT_SWITCH_DETAIL_TOKENS`; `p_reason` is a closed literal |
| Preempted worker deferring a job another worker owns | Tampering | claim-token fence, SQLSTATE 55006 classified by `_defer_lost_ownership` |
| Unbounded wait (job parked forever) | Denial of service | 06:00Z cutoff, 3600 s SQL cap, 15 min interval; arm B pins the bound |
| Amplified calls to rate-limited public sources | Denial of service | `days=2`, `wait_for` bound, idempotent insert-only write |
| Public repo leakage | Information disclosure | 8-char key prefixes, percentages only, no amounts or ids in tracked text |

## Sources

### Primary (HIGH confidence, read this session)
- `analytics-service/services/job_worker.py` (derive call chain, `_book_switched_series`, `_refuse_incomplete_read`, `_check_circuit_breaker`, `_defer_lost_ownership`, `DispatchOutcome`, `dispatch`, `_utc_now`, `_UNIT_SWITCH_*` sets, `TIMEOUT_PER_KIND`)
- `analytics-service/services/unit_switch_series.py`, `services/unit_switch.py` (`split_daily_pnl_at_switch`), `services/benchmark.py`, `services/nav_marks.py`, `services/okx_archive_job.py`, `services/analytics_status.py`, `routers/cron.py` (`benchmark_refresh`)
- `supabase/schema/baseline.sql` (`defer_compute_job`, `claim_compute_jobs_with_priority`, `mark_compute_job_failed`, in-flight indexes, `enqueue_derive_broker_dailies_for_allocator_keys`); `supabase/migrations/20261020120000_ops_staleness_check.sql`
- `analytics-service/main_worker.py` (`dispatch_tick` DEFERRED handling), `tests/` (`test_okx_unit_switch_derive.py`, `tests/fixtures/okx_unit_switch_derive_harness.py`, `test_benchmark_since_census.py`, `test_main_worker.py` invariants), `.github/workflows/ci.yml:4745,4881`, `TODOS.md`, `CHANGELOG.md`
- Binance spot REST docs (klines): https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints
- Live public calls to Binance, OKX and CoinGecko, 2026-12-07

### Secondary (MEDIUM confidence)
- OKX onchain-OS candlesticks doc (same bar convention): https://web3.okx.com/onchainos/dev-docs/market/market-candlesticks

### Tertiary (LOW confidence)
- OKX v5 CEX `history-candles` page: not retrievable (truncated in the fetcher), so no v5 text is quoted.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (no new dependency; commands read from CI)
- Architecture: HIGH (every site and RPC body read at HEAD); MEDIUM on strategy-mode `computing` display (A2) and per-attempt cost (A3)
- Pitfalls: HIGH (census, harness, clock and queue facts read or run this session)

**Research date:** 2026-12-07
**Valid until:** about 7 days: `job_worker.py` is edited by parallel phases (cite by symbol), and the public-data figures are today's readings.
