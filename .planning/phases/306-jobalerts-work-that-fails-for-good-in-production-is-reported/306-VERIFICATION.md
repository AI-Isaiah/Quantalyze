---
phase: 306-jobalerts-work-that-fails-for-good-in-production-is-reported
verified: 2026-12-23T01:30:00Z
status: human_needed
score: 6/6 success criteria verified
verified_at_sha: 9d22b454f50184c366c9915d0b420f4bbf5aa06a
drift_subjects:
  - analytics-service/main.py
  - analytics-service/main_worker.py
  - analytics-service/routers/cron.py
  - analytics-service/routers/process_key.py
  - analytics-service/services/cron_checkins.py
  - analytics-service/services/csv_validator.py
  - analytics-service/services/job_failure_alert.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/logging_config.py
  - analytics-service/services/ops_alert.py
  - analytics-service/services/ops_alert_open.py
  - analytics-service/services/reconciliation.py
  - src/app/api/cron/flag-monitor/route.ts
  - src/app/api/cron/reconcile-strategies/route.ts
  - src/lib/founder-alert.ts
  - src/lib/process-key-client.ts
  - docs/runbooks/sentry-triage.md
behavior_unverified: 0
overrides_applied: 0
gaps: []
gaps_closed:
  - "SC-3: Python warnings are JSON lines at level warn (9d22b454f), closed by the phase agent after the verifier's run"
human_verification:
  - test: "Railway severity after the deploy (check P-1)"
    expected: "routine lines are info, no httpx request line, no plain-text line"
    why_human: "only the deployed service shows how Railway tags the lines"
  - test: "Final job failures against ops alerts (check P-2)"
    expected: "one compute_job event per failed_final row, apart from the silent cases"
    why_human: "needs a real failure in production"
  - test: "First two reconciliation nights (check P-3)"
    expected: "one alert per non-clean strategy on the first night, none on the second"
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
**Verified at:** `aef98d8676bcaeb26505bd55096a72915ca9089d`
**Status:** gaps_found (one small gap, in SC-3)
**Re-verification:** no, first verification

Nothing is deployed yet. What only production can show is listed under "Post-deploy checks" and is not counted as a gap.

## Success criteria

| # | Criterion | Status |
|---|---|---|
| 1 | One grouped ops alert per final job failure | VERIFIED |
| 2 | One reconciliation alert per strategy and episode, window ends at the last fill sync | VERIFIED |
| 3 | One-line JSON logs, httpx INFO gone, redaction proven | PARTIAL: Python warnings are still plain text |
| 4 | The silence alert is gone, a failed attempt alerts | VERIFIED |
| 5 | Two Sentry cron check-ins from code, settings listed | VERIFIED |
| 6 | PROOF-01 | VERIFIED, with one record to add |

**Score:** 5/6

### SC-1: VERIFIED

- `main_worker.dispatch_tick` calls `page_final_job_failure` in the FAILED branch only when `late_failed_mark` is false, and in the catch-all only after the fallback mark landed. The P0002 and 55P03 arms do not reach it.
- Finality is `_hop2_failure_is_final`, the queue's own rule (`permanent`, or `attempts >= max_attempts`). An attempt that runs again returns before anything is sent.
- The fingerprint is `ops_alert, compute_job, <kind>:<class>, outage`. The detail holds only the error kind and the attempt count. `error_class` returns a fixed name, our own leading words, or `other_<8 hex>`.
- Earlier log lines, which hold the raw error text, cannot ride along: `ops_alert.page` captures in its own isolation scope with the breadcrumbs cleared. The event's own ERROR log line goes to a logger Sentry ignores.
- MT5: silent only when the failure is transient, the job kind signs in to the terminal, the key is MT5 and the jobs-terminal page is open. Each unreadable answer sends the alert. Plan 01 names composites without their own key as an exception. It cannot occur for MT5: the add-key route refuses an MT5 key as a composite member.
- The end-to-end test runs the real `dispatch_tick` and the real SDK and finds exactly one event without the planted text.

Accepted limits, recorded in CONTEXT: a job ended by the orphan reaper is not alerted (runbook has the query), and an undelivered alert is logged and not sent again. In the catch-all case the existing ERROR line is a second Sentry event.

### SC-2: VERIFIED

- The alert is raised before the report is stored and before the portfolio lookup, so a strategy in no portfolio alerts too.
- Episode: `report_state` of tonight is compared with the newest stored report. Five nights clean, bad, bad, clean, bad raise two alerts, for both states.
- An unconfirmed alert raises, stores nothing, and the queue retries. A retry after a confirmed alert sends no second one.
- Window: both sides are bounded by the last fill sync, `[sync - 25 h, sync]`, on the database (`gte` and `lte`) and on the venue list (`fills_in_window`).
- Last fill sync: `claimed_at` of the newest `done` `sync_trades` job, lowered by a standing re-read bound of the same key. Checked in the schema dump: marking a job done does not clear `claimed_at`, and the bound table has the columns that are read.
- Older than 24 hours, or not known: one `stale_sync` entry, no venue call, the handle closed. A failed read raises, so it is never taken for "not known".
- A cut venue read raises and is retried; it never becomes a report.

Until Phase 308 stores fills nightly, the compare path will not run in production for strategies whose fills are older than a day. They report as stale.

### SC-3: PARTIAL

What holds, read in code and seen in a fresh interpreter:

- The production command is `uvicorn main:app`. uvicorn installs its handlers first, then imports the app, and `configure_stdlib_logging` empties them. I loaded the app through uvicorn's own `Config.load()`: "Started server process" came out once, as JSON, with level info.
- Levels are mapped to debug, info, warn and error. structlog lines carry `message`, `level` and `event`.
- `httpx` is set to WARNING.
- A credential in a message, an argument, an access path and a traceback is absent from both streams of the fresh interpreter. Skipping the redaction, or using the unscrubbed traceback, turns the test red (plan 03, neuters 1 and 3).

What does not hold: the `warnings` module writes to stderr itself, not through logging. In the same fresh interpreter:

| Source | Output on stderr |
|---|---|
| importing the app (`services/csv_validator.py` imports pandera) | 26 plain lines (7 of them empty), once per start |
| numpy, for a calculation on too few values | 2 plain lines per warning, once per place in the code and process |

Real job code triggers the numpy kind: three such warnings appear in the derive tests of `tests/test_job_worker.py`. Caveat: the shared local environment has pandera 0.33.1 and production pins 0.37.1, so the first row is not proven for production. The numpy row does not depend on that.

Effect: small. A handful of routine lines per start would still be tagged as errors, against more than 100,000 a week before. It is a gap because the criterion says every line, and a routine warning is exactly what must not look like an error.

Fix tried in a throwaway copy: `logging.captureWarnings(True)` after `basicConfig` in `configure_stdlib_logging`. Same probe: stderr empty, each warning one JSON line with level `warn`, and it then passes through the redaction as well.

If this is accepted instead of fixed, add to the frontmatter:

```yaml
overrides:
  - must_have: "every line main.py, main_worker.py and uvicorn write is one-line JSON with level and message"
    reason: "Python warnings stay plain text; a few lines per process start"
    accepted_by: "{name}"
    accepted_at: "{ISO timestamp}"
```

### SC-4: VERIFIED

- The kind `process_key_no_attempts`, its streak function and its runbook row are gone. The name survives in one test, which proves how a queued row of a removed kind is sent.
- An empty window answers `ok: true` and sends nothing. A failed read still ends with its own reason.
- All four live callers go through `postProcessKey`. The fifth `/process-key` call, in `validate-and-encrypt`, is in a function without callers.
- Alerts: 5xx and transport outcomes, 424, 401, 403 without a code, `CSV_UPSTREAM_FAIL` in a 200, and other 200 replies marked recoverable. Compared with the statuses in `process_key.py`: a venue fault answers 424 and a refused key or a bad file 403 or 422, so the split falls between our fault and the user's.
- An attempt that fails later, in the background, is a `process_key_long` job and covered by SC-1. Only a refused key at onboarding is silent there.

### SC-5: VERIFIED

- `cron-sync`: the real route is wrapped inside `_heartbeat_cron_sync`. In progress, then ok; error when the run is aborted or cancelled; the same exception leaves the wrapper.
- `ops-staleness-check`: `watchdog_loop`, which `main.py` starts in production, sends one ok per new row under one hour old. Old, missing and unreadable rows send nothing.
- Both schedules match the pg_cron schedules in the runbooks (`10 0 * * *`, `40 * * * *`, UTC).
- The settings are listed in `docs/runbooks/sentry-triage.md` and in the CONTEXT handover, with the alert rule that is needed.

### SC-6: VERIFIED, with one record to add

The five summaries record 23 neuters with RED, GREEN and a byte-clean restore. The three gates added by the review fixes (`5731a2d4f`) are in no summary. I neutered them in a throwaway copy, restored from byte backups:

| Gate | Neuter | RED | GREEN |
|---|---|---|---|
| signed urls and long hex ids give one class | removal of both from the text dropped | 2 failed | 2 passed |
| a refused resync is sent | the `onboard` condition dropped | 2 failed, 4 passed | 6 passed |
| a cut venue read is retried | the raise became `pass` | 6 failed, 1 passed | 7 passed |

WARNING (records only): copy this table into the summaries of plans 01 and 04. `306-REVIEW.md` holds only the code reviewer's findings, while CONTEXT cites round-1 findings (H-2, M-1) that are written down nowhere.

## Test runs at this commit

- Python, the 14 touched files: 526 passed, 1 skipped. The skip is one assertion about the shipped default of `WORKER_FENCE_V2`; it is not about this phase.
- TypeScript, the 4 touched files: 226 passed.
- Plan artifacts 9 of 9 and key links 8 of 8 by `gsd-tools`.
- No TBD, FIXME or XXX in the added lines. No dependency file changed. No requirement ids belong to this phase.

## Security

**Verdict: no open threat in code.** One transferred item (T-306-43) stays open until the Sentry rule exists.

| Threat | Verdict | Evidence |
|---|---|---|
| T-306-01 foreign text in the job alert | mitigated | fixed name, own words or 8 hex; breadcrumbs cleared; planted-text tests |
| T-306-02 suppression hides a real failure | mitigated | four conditions, and every failed read sends the alert |
| T-306-03 alert work blocks the worker loop | mitigated | delivery not awaited, both reads bounded at 5 s, never raises |
| T-306-04 alert for a job that runs again | mitigated | finality rule plus the landed mark |
| T-306-05 many events from a mass failure | accepted | one issue per kind and class |
| T-306-10 free text in `process_key_failed` | mitigated | closed flow, integer status, code by pattern or `UNREADABLE` |
| T-306-11 an anonymous caller floods alerts | mitigated | one per flow, code and hour; user faults are silent |
| T-306-12 the alert delays or breaks the reply | mitigated | `after()`, everything caught, the result returned untouched |
| T-306-13 a refused service token read as a user fault | mitigated | every 401, and a 403 without a code |
| T-306-20 credentials in tracebacks | mitigated | scrubbed `exc_text`, and the fallback is scrubbed too |
| T-306-21 credentials in access paths | mitigated | same record factory; fresh-interpreter test |
| T-306-22 forged lines through newlines | mitigated | JSON escaping, one record is one line |
| T-306-23 lines lost when handlers are emptied | mitigated | each asserted exactly once |
| T-306-30 content of the reconciliation event | mitigated | state, count, date, sync time and strategy id only |
| T-306-31 the only alert of an episode is lost | mitigated | confirmed before the store |
| T-306-32 a real mismatch hidden as stale | mitigated | stale only when old, unknown or cut; a failed read raises; stale alerts too |
| T-306-33 reading a huge report | mitigated | one JSON path, one row |
| T-306-34 a leaked exchange handle | mitigated | closed on the stale path and on a failed read |
| T-306-40 an ok for a check that did not run | mitigated | only a new row under one hour old |
| T-306-41 monitoring breaks the sync or the watchdog | mitigated | same reply and errors with and without a client; guarded call |
| T-306-42 content of check-ins | mitigated | fixed slugs and settings, no exception text |
| T-306-43 a monitor issue that notifies nobody | transferred, open | needs the alert rule in check P-4 |
| T-306-SC installs | accepted | nothing installed |

Unchanged from before this phase: structlog redacts by field name, so a credential written inside the `event` text itself is not removed, and `message` copies that text. Python warnings bypass the redaction until the SC-3 gap is closed.

## Post-deploy checks (coordinating session)

**Before the merge.** Read the count of queued `process_key_no_attempts` rows once more (0 on 2026-12-23).

**P-1. Log severity, right after the deploy.** In the Railway log of the analytics service, filter `@level:error` for the first hour. Expected: only real errors. Then look at the startup lines: "Started server process" and an access line are info, no `HTTP Request:` line of httpx appears, and no plain line such as `FutureWarning` or `RuntimeWarning` does.

**P-2. Final failures, after a few days.** Run on PROD, read-only, after the marker query:

```sql
SELECT id, kind, error_kind, updated_at
  FROM public.compute_jobs
 WHERE status = 'failed_final' AND updated_at > '<deploy time>'
 ORDER BY updated_at;
```

Each row has one Sentry event with `ops_alert_source:compute_job` and its `compute_job_id`. Exceptions: `error_kind = 'orphaned'`, a key refused at onboarding, and MT5 jobs logged as `not sent, the MT5 outage page is open`.

**P-3. Reconciliation, after 03:30 UTC on the first two nights.**

```sql
SELECT strategy_id, report_date, status, discrepancies->0->>'kind' AS first_kind
  FROM public.reconciliation_reports
 WHERE report_date >= '<deploy date>'
 ORDER BY strategy_id, report_date;

SELECT status, last_error, updated_at
  FROM public.compute_jobs
 WHERE kind = 'reconcile_strategy' AND updated_at > '<deploy time>'
 ORDER BY updated_at;
```

- First night: the strategies whose fills are old read `stale_sync`, and each that alerts does so once (`ops_alert_source:reconciliation`, up to four). Each is a new state, because the reports before were mismatches.
- Second night: the same state and no new event.
- The jobs are `done`. This is also the only proof that PostgREST accepts the new select string `status, first_kind:discrepancies->0->>kind`. If it did not, every non-clean job would fail, and SC-1 would report it.

**P-4. Cron monitors.** In Sentry, under Crons, production: `ops-staleness-check` exists after the first `:40` UTC, and `cron-sync` after the first 00:10 UTC with in progress and then ok. Compare the settings with the runbook table. Check that the plan allows two monitors. Create the alert rule: tag `monitor.slug` is set, environment production, same action as rule 1645452. Without it a missed run notifies nobody.

**P-5. Process key.** In the Vercel log a quiet `flag-monitor` run answers `ok:true` with `total:0`. In Sentry there is no new "No process-key attempt" event and no `founder_alert=unreadable`. The first `process_key_failed` event has a flow, a status and a code, and nothing else about the attempt.

## Gap summary

One gap: Python warnings still reach Railway as plain error lines. It takes one line of code and one test case, or an accepted override. Everything else the phase promised is in the code, wired and covered by tests that fail without it.

---

_Verifier: Claude (gsd-verifier)_

## Gap closure (phase agent, 2026-12-23)

The verdict above is the verifier's, at `aef98d867`: 5/6, with SC-3 partial. The gap was closed in `9d22b454f` with the verifier's own fix, `logging.captureWarnings(True)` in `configure_stdlib_logging`.

- Before the fix `test_a_python_warning_is_one_json_line_and_not_plain_text_on_stderr` failed. With it the six affected files pass (173 tests), and mypy strict is clean on the changed modules.
- The same commit carries the two MEDIUMs of review round 2, each with a test that failed first.
- Known remainder: `main_worker.py` configures logging inside `main()`, so a warning raised while its modules are imported is still plain text. `main.py` configures before it imports the service modules.

The status is `human_needed` because the post-deploy checks P-1 to P-5 are open.

## After the verification: the join with #1605 (2026-12-23)

SC-2 above was verified on the `sync_trades` signal, which no longer exists. Its replacement is described in the CONTEXT amendment and tested in `test_reconcile_episode_alert.py`. The verifier did not run again on it.

**P-3 changes.** After #1605 and #1601 are both live:

- `reconcile_strategy` jobs end `done`. The Bybit strategy has about 83 days to catch up, so its job can end `failed_final` with one alert on the first night or two.
- OKX strategies read clean, or mismatch. `stale_sync` means tonight's read was refused.
- Read `reconciliation_reports` once by hand after the first night: a strategy that is still mismatched sends no alert, because its older reports count as the same episode.
