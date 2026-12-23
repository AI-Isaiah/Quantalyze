---
phase: 306-jobalerts-work-that-fails-for-good-in-production-is-reported
verified: 2026-12-23T04:45:00Z
status: human_needed
score: 6/6 success criteria verified
verified_at_sha: 1fe4683348566dfd86331dd0fa09bc0537e7c9de
drift_subjects:
  - analytics-service/main.py
  - analytics-service/main_worker.py
  - analytics-service/routers/cron.py
  - analytics-service/services/cron_checkins.py
  - analytics-service/services/exchange.py
  - analytics-service/services/job_failure_alert.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/logging_config.py
  - analytics-service/services/ops_alert.py
  - analytics-service/services/ops_alert_open.py
  - analytics-service/services/reconciliation.py
  - analytics-service/services/trade_resume.py
  - src/app/api/cron/flag-monitor/route.ts
  - src/app/api/cron/reconcile-strategies/route.ts
  - src/lib/founder-alert.ts
  - src/lib/process-key-client.ts
  - docs/runbooks/sentry-triage.md
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: 5/6 by the verifier at aef98d867, then raised to 6/6 by the phase agent
  gaps_closed:
    - "SC-3: Python warnings are one JSON line at level warn"
    - "SC-6: three conditions of the joined reconciliation rules had no failing test at 9282ac852; each has one at this commit"
  gaps_remaining: []
  regressions: []
gaps: []
human_verification:
  - test: "Before the merge (check P-0)"
    expected: "no queued row of the removed alert kind; the deploy is before 2027-01-01; no idle Binance or OKX strategy that leaves its venue's reach before that date"
    why_human: "needs PROD reads"
  - test: "Railway severity after the deploy (check P-1)"
    expected: "routine lines are info, no httpx request line, no plain-text line"
    why_human: "only the deployed service shows how Railway tags the lines"
  - test: "Final job failures against ops alerts (check P-2)"
    expected: "one compute_job event per failed_final row, apart from the silent cases"
    why_human: "needs a real failure in production"
  - test: "First two reconciliation nights (check P-3)"
    expected: "new fills are stored, each new non-clean state sends one alert, a repeat sends none"
    why_human: "needs two production nights and the real PostgREST"
  - test: "Both Sentry cron monitors (check P-4)"
    expected: "both exist, receive ok check-ins and have an alert rule"
    why_human: "Sentry creates them on the first production check-in"
  - test: "Process-key alerts (check P-5)"
    expected: "no alert on a quiet window, no unreadable row"
    why_human: "needs production traffic"
---

# Phase 306: JOBALERTS Verification Report

**Phase goal:** a job, a nightly check or a schedule that fails for good in production reaches the founder once, and a real error in the service logs can be told from a routine line.
**Verified at:** `1fe4683348566dfd86331dd0fa09bc0537e7c9de`, stacked on #1605 (`ee9c85319`)
**Status:** human_needed. All six criteria hold in the code; the checks P-0 to P-5 are open.
**Re-verification:** yes. The first run was at `aef98d867` (5 of 6). It replaces that report.

This run began at `9282ac852` and moved to the commit above when an independent review fixed the reconcile job. The new commit touches only `job_worker.py`, `reconciliation.py`, two test files and the CHANGELOG. SC-2 and SC-6 were verified again on it. The other criteria were verified at `9282ac852`, and their files are unchanged since.

**One deadline:** the deploy must happen before 2027-01-01, or `_STORED_WHOLE_SINCE` must move to a day after it.

Nothing is deployed yet. What only production can show is under "Post-deploy checks" and is not counted as a gap.

## Success criteria

| # | Criterion | Status |
|---|---|---|
| 1 | One grouped ops alert per final job failure | VERIFIED |
| 2 | One reconciliation alert per strategy and episode, stale instead of missing fills | VERIFIED on its intent; the ROADMAP wording no longer fits |
| 3 | One-line JSON logs, httpx INFO gone, redaction proven | VERIFIED; the earlier gap is closed |
| 4 | The silence alert is gone, a failed attempt alerts | VERIFIED |
| 5 | Two Sentry cron check-ins from code, settings listed | VERIFIED |
| 6 | PROOF-01 | VERIFIED, with records to add |

**Score:** 6/6

### SC-1: VERIFIED

`main_worker.py`, `ops_alert.py` and the rest of the path are byte-identical to `aef98d867`. Only `job_failure_alert.py` changed.

- The alert is sent only after the failed mark landed and only when the queue finalizes the job. An attempt that runs again sends nothing.
- The event is grouped by `<kind>:<class>`. It holds the error kind and the attempt count, never the error text.
- Changed since then: the example symbol of a Binance failure is dropped before hashing, and only the first 200 characters are hashed. So one fault no longer splits by symbol or by the length of a url. Both have a test.
- The two new failure texts of the nightly job get readable classes: `the_stored_fills_could_not_be_read` and `the_reconciliation_alert_was_not_delivered`. Both fit the 64 characters.
- During a reported MT5 outage a transient failure of an MT5 job sends nothing. If the outage or the venue cannot be read, the alert is sent.

Accepted limits, recorded in CONTEXT: a job ended by the orphan reaper is not alerted, an undelivered alert is not sent again, and in the catch-all case the existing ERROR line is a second Sentry event.

### SC-2: VERIFIED on its intent

**The rule now.** `_store_fills_since_last` answers how far tonight's own read stored the fills without a hole, or nothing. That answer alone decides:

| Tonight | Report |
|---|---|
| Stored up to within 24 hours | the 24 hours before the run, ending at that instant, are compared |
| Stored nothing, or only up to an older instant | one `stale_sync` entry, no comparison |
| Stored fills could not be read from our database | the job fails and the queue runs it again |

Checked in the code and by running the real job over the in-memory database:

- **A stored fill that is recent does not count.** Only tonight's read does, because an unread fill can lie before it.
- **A refused read stores nothing and is stale:** cut, partial, clamped or unknown contract size, and every Bybit refusal except its time budget.
- **A Binance read that stopped early** is compared up to where it got, on both sides.
- **An unread span recorded by an earlier sync** keeps the strategy stale until a sync reads it. A span of another key is ignored.
- **A never-stored strategy.** When the venue showed fills and none is stored, it stays stale through quiet nights; the report carries that fact in `unstored_fills`. When no fill was ever seen, it goes back to clean once nothing is unread.
- **A Binance position read that failed** fails the job, and the queue runs it again. A 429 is stamped on the key. An account without an open position is still a quiet night.
- **The 80-day exception.** A read clamped at the venue's reach is accepted when a clean report of the last 80 days exists, also with bad nights since. Binance is clamped at 85 days, OKX at three months less one day, so the read covers every day since that report. Reports from before 2027-01-01 do not count, because the old job stored nothing. The exception excuses the clamp only, never another lost span, and a stale report never vouches.
- **Own runs of the real job.** A pause growing from 80 to 100 days stayed clean, sent nothing, and the next fill was stored. Three clamped nights without a clean report stayed stale, stored nothing and sent one alert.
- **Episode.** The alert is confirmed before the report is stored and does not depend on a portfolio. Clean, bad, bad, clean, bad raises two alerts. A lost alert stores nothing and is sent again by the retry.

**The ROADMAP wording no longer fits.** "The compared window ends at the last fill sync" named the last `sync_trades` job. That job has not stored fills for weeks, so after #1605 the sentence would call every strategy stale for ever. The new rule keeps the intent: no fill is called missing when it was never read, and a strategy whose fills stop being stored is called stale. Suggested wording:

> The compared window ends where the night's own read stored fills without a hole, so a strategy whose fills were not stored tonight is reported as stale and not as missing fills.

Known limits, none a gap:

- **An old mismatch stays silent.** A strategy that was mismatched before the deploy and still is after it sends no alert, because its older reports count as the same episode. Check P-3 reads the reports by hand once.
- **A Bybit catch-up that runs out of time** fails the job after storing what it completed. It writes no report, so it follows SC-1, one grouped event per failed job, and not the episode rule.
- **Idle strategies around the new year.** Until 2027-01-01 nothing excuses a clamp. A strategy without new fills that leaves its venue's reach before that date turns stale, sends one alert and stays stale: my run with a last fill 79 days old at a deploy on 2026-12-24 ended so, and its next fill was not stored. With 75 days it stayed clean. The direction is safe, and a sync that finds a fill ends it. P-0 lists such strategies.
- **A never-stored strategy after one refused day** reads clean on the next quiet night, when the refusal returned no fill to look at (a Bybit page cap, for example). The lost day of a strategy that never stored a fill is then named only by the first night's alert.
- **Scope of the nightly job.** It runs only for active Binance, OKX and Bybit keys that synced within 24 hours, as before this phase. A key that stops syncing has its own alerts.
- **Missing fills are now rare by design.** The job stores before it compares, so a `missing_in_db` entry after the deploy means the store itself failed to keep a fill.
- **Runbook detail.** It says two causes need a sync. A read clamped at the venue's reach needs one too.

### SC-3: VERIFIED, the earlier gap is closed

- `configure_stdlib_logging` now calls `logging.captureWarnings(True)`. I removed it in a throwaway copy: 1 failed, 6 passed. Restored: 7 passed.
- Two fresh interpreters, one through `main.py` with uvicorn's own handlers installed first, one through `main_worker.main()`: 15 and 4 lines on stdout, all JSON with `level` and `message`, nothing on stderr, and no planted token in either stream.
- `httpx` writes from WARNING up. `main.py`, `main_worker.py` and `routers/cron.py` are unchanged since `aef98d867`, and #1605 adds no `print` and no handler.

Known remainder: `main_worker.py` sets logging up inside `main()`, so a warning raised while its modules load would still be plain text. Production starts `uvicorn main:app`, so this path is not used there. In my probe nothing was written there.

### SC-4: VERIFIED, unchanged

All TypeScript files of this phase are byte-identical to `aef98d867`.

- The kind `process_key_no_attempts` is gone. Its name survives in one test, about a queued row of a removed kind.
- An empty window answers `ok: true` with `total: 0` and sends nothing. A failed read still ends with its own reason.
- Alerts: 5xx and transport outcomes, 424, 401, 403 without a code, `CSV_UPSTREAM_FAIL` in a 200, and other 200 replies marked recoverable. A refused key, a bad file and every other user fault send nothing.
- The alert goes out after the reply, and nothing that fails in it changes the reply.

### SC-5: VERIFIED, unchanged

- `cron-sync`: in progress, then ok, or error when the run is aborted. The same exception leaves the wrapper.
- `ops-staleness-check`: the watchdog loop sends one ok per new row under one hour old. Old, missing and unreadable rows send nothing.
- Schedules, margins and thresholds in the code match the runbook table and the CONTEXT handover.

### SC-6: VERIFIED, with records to add

I neutered 20 gates in a throwaway copy of this commit, one at a time, each restored from a byte backup and compared clean. The run is `test_reconcile_episode_alert.py` and `test_nightly_fills.py`. GREEN is 62 passed, before the first and after the last neuter.

| Gate removed or changed | RED |
|---|---|
| the 80-day limit | 1 failed (the case of 81 days) |
| the limit is 81 days | 1 failed (81) |
| the limit is 79 days | 1 failed (80) |
| only a clean report vouches (any status does) | 2 failed |
| reports from before 2027-01-01 do not vouch | 1 failed |
| a clean report vouches for a clamped read | 4 failed |
| a clean report excuses only the clamp | 1 failed |
| a failed position read fails the job | 2 failed |
| its 429 is stamped | 1 failed |
| seen and unstored fills are remembered on a quiet night | 1 failed |
| only those keep a never-stored strategy stale | 1 failed |
| a recorded unread span keeps a never-stored strategy stale | 1 failed |
| a refused read stores nothing | 23 failed |
| a partial read ends the window | 2 failed |
| one alert per episode | 12 failed |
| the alert is confirmed before the store | 1 failed |
| a failed read of the stored state fails the job | 2 failed |
| only tonight's read counts | 1 failed |
| the stored side ends with the window | 2 failed |
| a Bybit refusal is stale | 1 failed |

At `9282ac852` three of these turned no test red: any status vouches, the value of the limit, and the unread span of a never-stored strategy. This commit has a failing test for each. The gate of SC-3 was neutered at `9282ac852`, on a file that has not changed.

**The 120-day case alone no longer guards the limit.** With the limit removed only the 81-day case fails, because 120 days before the test's night lies before 2027-01-01. That is enough.

**Not covered, not a gap:** the filter on `strategy_id` in the exemption's query. The tests hold one strategy, so dropping the filter turns nothing red. The filter is there. One extra clean row of another strategy in the 81-day case would pin it.

**Records to add before the phase closes:**

- `306-04-SUMMARY.md`: the PROOF-01 rows of this commit. The planning branch still ends with the table of `9282ac852`. Its frontmatter also says "25 hours that end at the last fill sync".
- `306-CONTEXT.md`: the last bullets of the amendment describe the older rules, namely "unless its newest report is stale" and "when the newest report is clean and at most 80 days old".
- `306-REVIEW.md`: the findings of the independent review that led to this commit.
- `ROADMAP.md`: the wording of criterion 2, see SC-2.

## Test runs

At `1fe468334`:

- Python, the 8 test files around the reconcile job and the alert path: 171 passed.
- `test_job_worker.py`, the reconcile and dispatch tests: 26 passed, 117 deselected.
- My own 6 scenarios on the real job, in the throwaway copy: 6 passed.
- mypy strict on `job_worker.py` and `reconciliation.py`: no issues.

At `9282ac852`, for the files that have not changed since:

- Python, all 14 touched test files: 403 passed.
- TypeScript, the 4 touched files: 226 passed.
- mypy strict on the 9 Python source files of the phase: no issues.
- No TBD, FIXME, XXX, TODO or HACK in the added lines. No dependency file changed. No requirement ids belong to this phase.

Neither checkout was changed.

## Security

**Verdict: no open threat in code.** One transferred item (T-306-43) stays open until the Sentry rule exists. The rows for the reconciliation were checked again against the joined code.

| Threat | Verdict | Evidence |
|---|---|---|
| T-306-01 foreign text in the job alert | mitigated | fixed name, own words or 8 hex; breadcrumbs cleared; planted-text tests |
| T-306-02 suppression hides a real failure | mitigated | four conditions, and every failed read sends the alert |
| T-306-03 alert work blocks the worker loop | mitigated | delivery not awaited, both reads bounded, never raises |
| T-306-04 alert for a job that runs again | mitigated | finality rule plus the landed mark |
| T-306-05 many events from a mass failure | accepted | one issue per kind and class |
| T-306-10 free text in `process_key_failed` | mitigated | closed flow, integer status, code by pattern or `UNREADABLE` |
| T-306-11 an anonymous caller floods alerts | mitigated | one per flow, code and hour; user faults are silent |
| T-306-12 the alert delays or breaks the reply | mitigated | `after()`, everything caught, the result returned untouched |
| T-306-13 a refused service token read as a user fault | mitigated | every 401, and a 403 without a code |
| T-306-20 credentials in tracebacks | mitigated | scrubbed traceback; no planted token in either stream |
| T-306-21 credentials in access paths | mitigated | same record factory; fresh interpreter |
| T-306-22 forged lines through newlines | mitigated | JSON escaping, one record is one line |
| T-306-23 lines lost when handlers are emptied | mitigated | each asserted exactly once |
| T-306-30 content of the reconciliation event | mitigated | state, count, dates and strategy id only; planted symbol, name and price absent; `unstored_fills` stays in the database |
| T-306-31 the only alert of an episode is lost | mitigated | confirmed before the store; neutered here |
| T-306-32 a real mismatch hidden as stale, or a hole hidden as clean | mitigated | rules under SC-2, each neutered under SC-6 |
| T-306-33 reading a huge report | mitigated | one JSON path, one row |
| T-306-34 a leaked exchange handle | mitigated | closed in `finally` around the read, also for a refusal, a failed position read and an unreadable stored state |
| T-306-40 an ok for a check that did not run | mitigated | only a new row under one hour old |
| T-306-41 monitoring breaks the sync or the watchdog | mitigated | same reply and errors with and without a client; guarded call |
| T-306-42 content of check-ins | mitigated | fixed slugs and settings, no exception text |
| T-306-43 a monitor issue that notifies nobody | transferred, open | needs the alert rule in check P-4 |
| T-306-SC installs | accepted | nothing installed |

Python warnings now pass through the redaction too. Unchanged from before this phase: structlog redacts by field name, so a credential written inside the `event` text itself is not removed, and `message` copies that text.

## Post-deploy checks (coordinating session)

#1605 merges first, #1601 right after it, and both are live before the first check. All SQL is read-only. Run the marker query first.

**P-0. Before the merge.**

```sql
SELECT count(*)
  FROM public.notification_dispatches
 WHERE notification_type = 'founder_alert' AND status = 'queued'
   AND metadata->>'kind' = 'process_key_no_attempts';
```

Expected: 0, as on 2026-12-23.

```sql
SELECT r.strategy_id, r.report_date, r.status, f.exchange, f.newest_fill
  FROM (SELECT DISTINCT ON (strategy_id) strategy_id, report_date, status
          FROM public.reconciliation_reports
         WHERE report_date >= current_date - 30
         ORDER BY strategy_id, report_date DESC) r
  LEFT JOIN LATERAL (
       SELECT t.exchange, t."timestamp" AS newest_fill
         FROM public.trades t
        WHERE t.strategy_id = r.strategy_id AND t.is_fill
        ORDER BY t."timestamp" DESC LIMIT 1) f ON true
 LIMIT 50;
```

Keep the answer: P-3 compares with it. A Binance or OKX strategy with a newest stored fill older than about 75 days, and no newer one at its venue, turns stale before 2027-01-01 and needs a sync.

**The date.** Both PRs are live before 2027-01-01. If not, move `_STORED_WHOLE_SINCE` in `services/job_worker.py` to a day after the deploy first. Otherwise a clean report of the old job could excuse days that nobody stored. Nothing enforces this.

**P-1. Log severity, right after the deploy.** In the Railway log, filter `@level:error` for the first hour. Expected: only real errors. "Started server process" and access lines are info. There is no `HTTP Request:` line of httpx and no plain `FutureWarning` or `RuntimeWarning` line.

**P-2. Final failures, after a few days.**

```sql
SELECT id, kind, error_kind, attempts, updated_at
  FROM public.compute_jobs
 WHERE status = 'failed_final' AND updated_at > '<deploy time>'
 ORDER BY updated_at
 LIMIT 100;
```

Each row has one Sentry event with `ops_alert_source:compute_job` and its `compute_job_id`. Exceptions: `error_kind = 'orphaned'`, a key refused at onboarding, and MT5 jobs logged as `not sent, the MT5 outage page is open`.

**P-3. Reconciliation, after 04:00 UTC on the first two nights** (the job starts at 03:30).

```sql
SELECT strategy_id, report_date, status, discrepancy_count,
       discrepancies->0->>'kind' AS first_kind,
       discrepancies->0->'details'->>'stored_through' AS stored_through,
       discrepancies->0->'details'->>'unstored_fills' AS unstored_fills
  FROM public.reconciliation_reports
 WHERE report_date >= '<day before the deploy>'
 ORDER BY strategy_id, report_date
 LIMIT 50;

SELECT strategy_id, status, attempts, left(last_error, 200) AS last_error, updated_at
  FROM public.compute_jobs
 WHERE kind = 'reconcile_strategy' AND updated_at > '<deploy time>'
 ORDER BY updated_at
 LIMIT 50;

SELECT strategy_id, unread_from, updated_at
  FROM public.strategy_fills_reread_bounds
 LIMIT 50;
```

Run the second query of P-0 again as well.

- **Fills are stored.** The newest fill of a strategy that traded has moved past the date read in P-0.
- **OKX strategies** read clean or mismatch, not stale.
- **The Bybit strategy** has about 83 days to catch up. Its job can end `failed_final` on the first night or two, with no report and one event per failed job, cause `reconcile_strategy:other_0af64b68`. Its newest fill must still move forward each time.
- **`stale_sync`** means tonight's read was refused, an earlier sync left days unread (third query), or the strategy never stored a fill. The WARNING line of the job names the reason. The strategy needs a sync if it does not clear by itself.
- **`missing_in_db`** should not appear: the job stores before it compares. If it does, the store lost a fill.
- **Alerts.** One event with `ops_alert_source:reconciliation` for each strategy whose state changed to stale or mismatch. None on the second night for the same state.
- **Read the reports once by hand after the first night.** A strategy that was mismatched before the deploy and still is sends no alert.
- The jobs are `done`. This is also the only proof that PostgREST accepts the select string `status, first_kind:discrepancies->0->>kind, unstored_fills:discrepancies->0->details->unstored_fills`. If it did not, every reconcile job would fail, clean ones included, and SC-1 would report it.

**P-4. Cron monitors.** In Sentry, under Crons, production: `ops-staleness-check` exists after the first `:40` UTC, and `cron-sync` after the first 00:10 UTC, with in progress and then ok. Compare the settings with the runbook table. Check that the plan allows two monitors. Create the alert rule: tag `monitor.slug` is set, environment production, same action as rule 1645452. Without it a missed run notifies nobody.

**P-5. Process key.** In the Vercel log a quiet `flag-monitor` run answers `ok: true` with `total: 0`. In Sentry there is no new "No process-key attempt" event and no `founder_alert=unreadable`. The first `process_key_failed` event has a flow, a status and a code, and nothing else about the attempt.

## Gap summary

No gap in the code or the tests. Open are the production checks P-0 to P-5, the records named under SC-6, and the deploy before 2027-01-01.

---

_Re-verified: 2026-12-23. Verifier: Claude (gsd-verifier)_

## Records (phase agent, 2026-12-23)

The records this report asks for are written: the PROOF-01 rows in `306-04-SUMMARY.md`, the CONTEXT amendment, the review findings and the ROADMAP wording of criterion 2. P-0 was read in part on 2026-12-23: the three OKX strategies' newest fills were 33 days old and the Bybit one's 82, against a reach of about 88 days and two years, so none leaves its reach before 2027-01-01.

## Moved to a new base (phase agent, 2026-12-23)

The verified change was put on #1605's new head and on `main` at 0.133.162.54. Two files needed a hand merge: `src/lib/founder-alert.ts` keeps the once-per-key rule for the process-key kinds and for `factsheet_prices_stale` (#1584), and `docs/runbooks/sentry-triage.md` keeps the "Probe alerts" section of #1589 beside this phase's. No Python file of this phase changed by hand.

Run again there: 422 TypeScript tests in 5 files, 422 Python tests in the touched files, tsc and mypy strict clean. With the `factsheet_prices_stale` condition removed its once-a-month test fails. The full CI has not run on this base yet.
