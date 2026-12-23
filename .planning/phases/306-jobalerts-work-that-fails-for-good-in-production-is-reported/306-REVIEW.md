---
phase: 306-jobalerts
reviewed: 2026-12-23T00:35:58Z
depth: deep
files_reviewed: 31
files_reviewed_list:
  - analytics-service/main.py
  - analytics-service/main_worker.py
  - analytics-service/routers/cron.py
  - analytics-service/services/cron_checkins.py
  - analytics-service/services/job_failure_alert.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/logging_config.py
  - analytics-service/services/ops_alert.py
  - analytics-service/services/reconciliation.py
  - analytics-service/tests/test_alert_path_handlers_log_at_error.py
  - analytics-service/tests/test_binancefills_e2e.py
  - analytics-service/tests/test_cron_checkins.py
  - analytics-service/tests/test_job_failure_alert.py
  - analytics-service/tests/test_job_worker.py
  - analytics-service/tests/test_job_worker_reconcile_audit.py
  - analytics-service/tests/test_json_log_lines.py
  - analytics-service/tests/test_logging_config.py
  - analytics-service/tests/test_main_worker.py
  - analytics-service/tests/test_ops_alert.py
  - analytics-service/tests/test_paginate_277_06.py
  - analytics-service/tests/test_readmit_ceiling_alert.py
  - analytics-service/tests/test_reconcile_episode_alert.py
  - analytics-service/tests/test_reconciliation.py
  - docs/runbooks/sentry-triage.md
  - src/app/api/cron/flag-monitor/route.test.ts
  - src/app/api/cron/flag-monitor/route.ts
  - src/lib/founder-alert.test.ts
  - src/lib/founder-alert.ts
  - src/lib/process-key-client.test.ts
  - src/lib/process-key-client.ts
  - tests/integration/cron-flag-monitor.test.ts
findings:
  critical: 0
  warning: 1
  info: 8
  total: 9
  necessity: 0
status: issues_found
---

# Phase 306: Code Review Report

**Reviewed:** 2026-12-23
**Depth:** deep
**Files Reviewed:** 31 (diff `46abbb6b2..HEAD`, planning files excluded)
**Status:** issues_found

## Summary

No CRITICAL, no HIGH, one MEDIUM (not user-facing, not data integrity), seven LOW, one INFO.
No path was found that carries venue text, credentials or account data into Sentry.

**How it was checked.** By reading the diff, its callers and the installed SDK, ccxt and
structlog sources, plus one run of `error_class` on constructed inputs. The test suites were
NOT run in this review: the shared heavy lock was queued. "Can fail" below is judged from the
test code, not from neutering it.

## Narrative Findings (AI reviewer)

## Warnings

### WR-01 (MEDIUM): a Binance network failure gets a new Sentry issue every time, so it never groups

**Classification:** WARNING
**File:** `analytics-service/services/job_failure_alert.py:69` (`error_class`), pattern at `:40`

**Issue:** Text that is not ours becomes `other_<hash>` after uuids and digits are removed. The
letters a to f of any other hex value stay in the hashed text. ccxt builds its timeout and
connection errors as `<venue> <METHOD> <full url>` (`async_support/base/exchange.py`, the four
`details = ' '.join([self.id, method, url])` lines). A signed Binance GET ends in a 64-character
hex HMAC that changes on every request. `classify_exception` returns `str(exc)[:500]` unscrubbed
for `ccxt.NetworkError`, so that value reaches the hash.

**Evidence:** run on this branch, three messages identical except for the timestamp and the
signature gave three classes: `other_df1e040e`, `other_d3a33bb3`, `other_17829786`.

**Failure scenario:** Binance is slow for one night. Every `sync_trades`, `sync_funding` or
`reconcile_strategy` job on a Binance key times out on its last attempt. Each failure has its own
`ops_alert_cause`, so its own fingerprint, its own issue and its own "first seen" mail. R-1 says
the event groups by kind and error class. The runbook's "The same hash is the same text, apart
from ids and numbers" is also untrue for these. The hash is one-way, so this is not a leak.

`test_the_hash_is_the_same_when_only_numbers_or_uuids_differ` cannot catch it: it varies digits
and uuids only.

**Fix:** also drop long hex runs before hashing, and add a row to that test with two signed URLs.

```python
#: An id or a request signature: a uuid, or 16 or more hex characters in a row.
_ID_RE = re.compile(
    r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{16,}", re.IGNORECASE
)
```

## Info

All of these are LOW or INFO. By the repo rule they are recorded here and not fixed.

### IN-01 (LOW): a fill sync still running at reconcile time reads as stale

**Classification:** WARNING
**File:** `analytics-service/services/job_worker.py:19992-19994`
**Issue:** `sync_trades` writes its provisional re-read bound at its SEED before it reads. For an
account with no recent fills the seed is the last stored fill, which can be weeks old. While that
job runs, `min(claimed_at, unread_from)` is the old instant, although an earlier job finished
within 24 hours.
**Scenario:** the user presses Sync at 03:29 UTC and the 03:30 reconcile runs beside it. The
founder gets `stale_fills`, and the portfolio alert says fills "were last read on" the date of the
last fill, not of the last read. The next clean night ends it.
**Why LOW:** nothing enqueues `sync_trades` near 03:30 today. Phase 308 should re-check this when
it stores fills nightly.
**Fix:** treat the bound as standing only when no `sync_trades` job of the strategy is running.

### IN-02 (LOW): D-09 is wrong in fact for one path

**Classification:** WARNING
**File:** `analytics-service/services/job_worker.py:19982-19992`
**Issue:** D-09 says a failed or cut read leaves the bound row standing. When the provisional
bound write itself raises, `sync_trades` skips the fills read (`_fills_read_skipped`) and there may
be no row. The job can still end `done`; the span is then named only by the seed-hold mark in the
job's own metadata, which reconcile does not read.
**Scenario:** the bound RPC fails once and the epilogue write fails too. That night compares
against fills that were never read and raises `fill_mismatch` instead of `stale_fills`.
**Fix:** none needed now. If touched, read the seed-hold mark of the `done` job as a third time.

### IN-03 (LOW): an empty window with errors answers `errorRate: 0`

**Classification:** WARNING
**File:** `src/app/api/cron/flag-monitor/route.ts:568`
**Issue:** with `total === 0` and `errorCount > 0` the reply is `ok: true, errorRate: 0`. The audit
row is written best effort in Python, so if that write breaks, every window has total 0 and both
error-rate alerts are off with no signal. The removed streak alert was the only thing that would
have shown it.
**Why LOW:** each failed attempt now raises `process_key_failed` on its own, and D-23 chose this
reply.
**Fix:** answer `errorRate: null` in this branch when `errorCount > 0`.

### IN-04 (LOW): two user faults at onboarding page the founder

**Classification:** WARNING
**File:** `analytics-service/services/job_failure_alert.py:137-142`
**Issue:** D-07 keeps silent only for a `permanent` `validate failed:`. `MT5_SERVER_UNKNOWN` states
`permanent=False` (the user misspelled the server) and `MISSING_SCOPE` is left out of
`long_fetch`'s permanent set. Both end `transient`, so after the last attempt they are sent. Their
class is `other_<hash>`, because `validate failed: ` is not a known prefix, and the runbook then
says the text may come from outside.
**Why LOW:** the wizard checks the key before it enqueues, so these reach the worker rarely.
**Fix:** map `validate failed: <CODE>` to a class of its own; the code is our closed text.

### IN-05 (LOW): one analytics service can hide that the other stopped

**Classification:** WARNING
**File:** `analytics-service/services/cron_checkins.py:58-59`, `docs/runbooks/sentry-triage.md`
**Issue:** every process that runs `watchdog_loop` sends the staleness check-in. The comment on
`_RAW_TRADE_INGESTION_ENABLED` records that PROD runs two analytics services. D-27 and the runbook
say a stopped analytics service stops the check-ins; that is true only when both stop.
**Fix:** say "both analytics services" in the runbook. The pg_cron half is unaffected.

### IN-06 (LOW): a structlog call with a `None` event now raises into its caller

**Classification:** WARNING
**File:** `analytics-service/services/logging_config.py:321`
**Issue:** structlog leaves the `event` key out when the event is `None`, so
`event_dict["event"]` raises `KeyError`. The processor beside it is documented as never raising.
No call site passes `None` today.
**Fix:** `event_dict["message"] = event_dict.get("event", "")`.

### IN-07 (LOW): a lone surrogate in an error text loses the alert

**Classification:** WARNING
**File:** `analytics-service/services/job_failure_alert.py:70`
**Issue:** `stable.encode()` raises `UnicodeEncodeError` on an unpaired surrogate (observed in the
same run). The helper catches it and logs `not sent`, which does not carry the tag that mails.
JSON from a venue can decode to such a string, although the failed mark would usually refuse it
first.
**Fix:** `stable.encode("utf-8", "replace")`.

### IN-08 (INFO): the `recoverable === true` arm has no caller today

**Classification:** WARNING
**File:** `src/lib/process-key-client.ts` (`isAlertable`, last line)
**Issue:** a 200 reply with `ok: false` comes only from the validate-only path, and the one route
that uses it through this client is `csv-validate`. The other three routes get 403, 422 or 424.
The arm is what D-22 asks for and is harmless. If a non-CSV validate-only caller is added, note
that an adapter's own `VALIDATION_UNEXPECTED` (an unexpected exception, not the user) is answered
there as `recoverable: false` and would be silent.

## Checked and found correct

- **`error_class`:** every routed kind with every fixed name fits the 64 characters. Our own
  prefixed texts are cut before any appended venue text (a dash, bracket, digit or quote ends the
  words). The config-error and MT5 clock texts that follow a prefix directly are closed text.
- **`page(every_event=True)`:** reads and writes neither the window nor the holder map. Its credit
  stamp is read only by a non-`every_event` page of the same key, and `compute_job` has none.
  A normal page of another source is unaffected.
- **Placement in `dispatch_tick`:** sent only after a landed mark. 55006, P0002 and 55P03 send
  nothing. The MT5 checks are bounded, and an unreadable answer sends the page.
- **Reconcile split:** the handle is closed once on each path, including a failed sync read. Both
  sides use the same inclusive ends and UTC. A retry after a delivered alert sends no second one,
  because the ops-alert window returns the settled outcome. The `TYPE_CHECKING` import is safe
  under `from __future__ import annotations`.
- **Logging:** a record is one line for tracebacks, newlines and unicode. Odd levels map by range.
  uvicorn imports the app after installing its handlers, and a reload or worker child does the
  same, so lines are not doubled. An invalid `LOG_LEVEL` fails at boot exactly as before. No
  structlog call passes a `message=` field that the new processor would overwrite.
- **Cron check-ins:** a cancelled or raising run checks in as an error and the same exception
  leaves the wrapper. Overlapping runs keep their own ids.
- **`isAlertable`:** matches the reply shapes of `process_key.py` and the gate in `main.py`: flat
  envelopes, nested `detail`, string `detail`, and bodyless 500. Every failure response has a JSON
  body, so the clone parses. `after()` is called inside a route handler in all four callers, and a
  throw from it leaves the result unchanged.
- **Tests:** each new test has an assertion that would go red without its behaviour. The silent
  rows are paired with alerting rows. The one gap is the hash test named in WR-01.

---

_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Silent-failure review, round 1

- **H-1** (same as WR-01): the class hash split one signed-url timeout into many issues. Fixed in `5731a2d4f`.
- **H-2**: a cut venue fill read became a reconciliation state. Fixed in `5731a2d4f`: it raises and is retried.
- **M-1**: a job ended by the orphan reaper is not alerted. Accepted limit, runbook query.
- **M-2**: a refused resync was silent. Fixed in `5731a2d4f`.

## Silent-failure re-review, round 2 (at `aef98d867`)

No CRITICAL or HIGH, two MEDIUMs, both fixed in `9d22b454f`:

- the example symbol of a Binance fills failure split one fault per strategy;
- the 500-character cut split one venue error page by the length of the url query.

LOW/INFO, not fixed: a failed `fetch_positions` on a cold-start Binance account reads as "no fills" (older than this phase); two OKX codes with an empty message share one class; a stale report for never-read fills names the re-read bound's date.

## Round 3: the join with #1605 (at `af6f6c780`, re-checked at `c429f5edc`)

- **F1 HIGH:** a quiet day ended the stale episode of a never-stored strategy. Fixed in `c429f5edc`.
- **F2 MEDIUM:** a strategy idle for about 85 days turned stale for good. Fixed in `c429f5edc`. The re-check, the 308 agent and the coordinator's review each found that the fix trusted a clean report of any age. Fixed in `9282ac852` with an 80-day limit; read by the independent reviewer of round 4.
- **F3 MEDIUM, F4 MEDIUM:** a Binance symbol with more than about 6,700 fills a day, and an OKX contract delisted before the read, block the nightly store. Both are in #1605's reader, neither occurs on PROD today, both show as stale. Recorded by Phase 308.
- **F5 MEDIUM, one-time:** a strategy mismatched before the deploy and still mismatched after it sends no alert. Release note: read the reports after the first night.

## Round 4: independent review (at `9282ac852`, re-checked at `1fe468334`)

Two HIGH and three MEDIUM, the first four reproduced by the reviewer. All fixed in `1fe468334`; the re-check found nothing new.

- **HIGH:** one bad night made a strategy that had paused past its venue's reach stale for good.
- **HIGH:** a clean report of the old job, which stored nothing, vouched for days nobody had read.
- **MEDIUM:** a strategy without any fill could stay stale for ever after a failed first sync.
- **MEDIUM:** a failed Binance position read was reported as clean.
- **MEDIUM:** no test held the 80-day limit; any limit from 1 to 119 days passed.

## Round 5: the new cut of #1601 (at `11779c04f`)

An independent reviewer read the audit-row event and the split: nothing at MEDIUM or above, and nothing needs code or a migration from #1605. 14 of the 17 analytics files are byte-identical to the code reviewed in rounds 1 to 4.
