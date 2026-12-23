# Phase 306: JOBALERTS — Context

**Gathered:** 2026-12-23
**Status:** Ready for planning
**Mode:** Smart discuss, run by the phase agent. The rulings below came with the brief from the coordinating session. Everything under "Agent decisions" is the phase agent's own choice inside them.

<domain>
## Phase Boundary

Work that fails for good in production reaches the founder once through the Phase 304 alert channel, and log severity is real. Out of scope: storing fills nightly (Phase 308), MT5 lease, preflight and relogin code (Phase 307), the allocator compose (Phase 302), the prober token, undeliverable mail, any Sentry-side setting, and any migration. No migration is needed.
</domain>

<rulings>
## Rulings (from the brief)

- R-1: One Sentry event per final job failure, fingerprinted by job kind and error class so it groups, carrying no secrets or account data. A retry that later succeeds sends nothing. Reuse the Phase 304 founder-alert path where it fits; do not build a second one. An MT5 outage must not produce one alert per job on top of the outage alert that already exists.
- R-2: A non-clean reconciliation report raises one alert per strategy per episode, not one every night for the same state; and the compared window ends at the last fill sync, so stale fills are reported as stale rather than as thousands of missing fills.
- R-3: One-line JSON logs with `level` and `message` so Railway tags the severity correctly, for both main.py and main_worker.py, uvicorn lines included. httpx per-request INFO lines go down to WARNING. Keep the redaction filters working and prove it with a test.
- R-4: The "No process-key attempt for more than two windows" alert goes away. A failed process-key attempt alerts instead, unless it is the user's own bad input.
- R-5: Sentry cron monitors for the nightly sync and for `ops_staleness_check`, check-ins sent from code. The coordinating session creates or enables anything needed in Sentry.
- Keep the diff in `job_worker.py` and `main_worker.py` small. Phase 307 edits the MT5 lease, preflight and relogin code at the same time; keep out of those functions.
</rulings>

<measured>
## Measured on PROD, 2026-12-23 (read-only)

- 72 jobs `failed_final` in 30 days. Since 2026-12-09 all 23 are MT5 keys: 11 position-poll and 1 derive "Handler exceeded timeout", 4 "MT5 terminal unreachable", 5 "mt5 read transient error", 1 history not settled, 1 sign-in refused. All carry `api_key_id`.
- **No MT5 outage page was open on any of those nights.** The only `ops_alert_open` row in 16 days opened 2026-12-22 14:20Z. So a rule that drops every MT5 job failure would keep those nights silent. Suppression is right only while an outage page is open.
- No job is waiting with its attempts used up. Every final failure on record went through `mark_compute_job_failed`. (Corrected 2026-12-23 after review: the hourly orphan reaper also ends jobs as `failed_final`, after more than 4 hours of `running`. It has never fired since its record began on 2026-11-25. See D-08.)
- Fills were last synced on 2026-11-28 for three strategies; the fourth has no `sync_trades` job inside retention. `reconciliation_reports` was non-clean on 2026-12-22 for all four, 1,472 "missing" fills for one of them.
- `process_key.entry` rows: resync 69, csv 33, onboard 4 in total.
- Schedules: `cron-sync-trades` `10 0 * * *`, `ops_staleness_check` `40 * * * *`, both UTC. Sentry has 0 cron monitors.
- Sentry rules: 1369443 "Ops alert: outage (164.6.8)" filters `ops_alert_event`, frequency 60. 1645452 "Founder alert (304)" filters `founder_alert`, production, frequency 60.
- Railway docs: a structured line needs `message`; `level` is one of debug, info, warn, error; one line per entry.
</measured>

<decisions>
## Agent decisions

### Final job failures
- **D-01:** The channel is `services/ops_alert.page` with a new source `compute_job` in `OPS_ALERT_SOURCES`, cause `<job kind>:<error class>`, event `outage`. The existing Sentry rule already mails it. The job id goes in `extra_tags` as `compute_job_id`, the tag name the worker already uses. The detail says the error kind and the attempt count, never the error text.
- **D-02:** `page` gains one keyword, `every_event: bool = False`. When True the call skips the hourly window, so each final failure is its own event on the grouped issue, and a capture inside the rule's action interval counts as reported (the issue has just been mailed) instead of logging the "not delivered" ERROR line. The default path is unchanged. (Amended 2026-12-23: such a page's own ERROR log line goes through a child logger Sentry ignores, because the logging integration would otherwise store a second, untagged event per failure.)
- **D-03:** Error class. New module `services/job_failure_alert.py` with a pure `error_class(kind, message)`. (a) A short table of fixed prefixes maps to fixed names: handler timeout, MT5 terminal unreachable, MT5 sign-in refused, credentials not decryptable, venue geo-block. (b) A message that starts with `<kind>: ` or `run_<kind>_job: ` is text our own code wrote: the class is its leading whole words (letters, underscore, and the literal `mt5`), cut at the first dash, bracket, colon, digit or quote. (c) Anything else can be raw venue text, so only `other_<8 hex of md5>` of the text with uuids, url queries, long hex ids and digits removed leaves the process (queries and hex added after review round 1: a signed url changes on every request). (Amended 2026-12-23: uuids too, or one fault on two strategies would open two issues.) The cause must match `OPS_ALERT_CAUSE_RE` for every real job kind.
- **D-04:** Final means the queue's own rule, already written in `job_worker._hop2_failure_is_final(job, result)`. The page is sent in `main_worker.dispatch_tick`'s FAILED branch only after the failed mark landed (`late_failed_mark` False, no exception). A re-queued attempt, a preempted worker, a P0002 refusal and a 55P03 rollback send nothing.
- **D-05:** (Amended 2026-12-23, plan check W-2.) The catch-all branch handles a dispatch crash and, more often, a failed mark call. When its fallback mark lands, the helper is called with a FAILED result of kind `unknown`; its own finality rule keeps a job that will run again silent. The existing ERROR line with the traceback stays. Accepted limit: when the first mark committed, its reply was lost and the fallback is refused with P0002, only the two ERROR lines report it. Children failed by the fan-in cascade never ran; their parent's page covers them.
- **D-06:** (Amended 2026-12-23, plan check W-1.) MT5. No page is sent, and one WARNING line says so, only when all four hold: the error kind is `transient`; the job kind logs in to the terminal (`poll_positions`, `poll_allocator_positions`, `derive_broker_dailies`, `sync_trades`, `stitch_composite`, `process_key_long`); the job's key is an MT5 key; an MT5 jobs-terminal outage page is open (`ops_alert_open.read_open_page("mt5_jobs_terminal")`). The venue is read from `api_keys.exchange` by the job's `api_key_id`, or through the strategy's key for a strategy job. If the open page or the venue cannot be read, the failure is paged: silence is never the fallback. With no outage page open, the failures group into one issue per kind and class.
- **D-07:** `process_key_long` with a permanent `validate failed: <code>` of flow `onboard` is the user's own key being refused: not paged (R-4's exclusion). A resync uses a stored key that worked before, so its refusal is paged (review round 1). Every other final `process_key_long` failure pages.
- **D-08:** The helper never raises and must not delay the loop: `page` returns at once and its outcome is not awaited. A page Sentry did not take is logged at ERROR by `ops_alert`; the failed row stays in `compute_jobs`. Accepted limit: it is not re-sent. Second accepted limit (review round 1, M-1): a job ended by the orphan reaper is not paged. That needs the worker down for more than 4 hours, which both cron monitors report, and the runbook says how to list those jobs afterwards.

### Reconciliation
- **D-09:** (Amended 2026-12-23, plan check B-1 and W-4.) The last fill sync is the `claimed_at` of the strategy's newest `done` `sync_trades` job, or the strategy's `strategy_fills_reread_bounds.unread_from` when such a row exists and is earlier. The sync writes that row before it reads, a failed or cut read leaves it standing and a clean read removes it. The `phase2_fill_ingestion_failed` flag is not used: the sync's own follow-on jobs erase it before the nightly run. When raw fill storage is switched off (`_RAW_TRADE_INGESTION_ENABLED` False) there is no fill sync. `trades_fetched_at` and `last_sync_at` move without fills, and the newest fill's own date cannot tell an idle account from a stopped sync.
- **D-10:** Synced within the last 24 h: compare the 25 h that END at that sync, on both sides. The extra hour covers a sync that starts later than the night before (amended 2026-12-23, plan check W-3); a mismatch seen twice is the same episode. Not synced, or not known: no venue fetch; the report is one `stale_sync` discrepancy (the kind `services/reconciliation.py` reserved for this) carrying the last sync time or null, status `discrepancies`, count 1. The exchange handle is closed on this path too. A venue read that reports itself cut (`sync_truncated_*`, or a Binance partial, page-cap, untimed-page or deadline flag) raises and is retried; it never becomes a report (review round 1, H-2).
- **D-11:** `report_date` stays the date of the run.
- **D-12:** Episode. The state of a report is clean, stale (its first discrepancy is `stale_sync`) or mismatch (every other non-clean status). An alert is raised when tonight is non-clean and the newest stored report of the strategy (today's included) has a different state, or none exists. The previous state is read with the first discrepancy's kind only, never the whole list (one row held 9,002 entries). The same state on later nights raises nothing. No recovered notice: not asked.
- **D-13:** The alert is `ops_alert.page` with a new source `reconciliation`, cause `stale_fills:<strategy uuid>` or `fill_mismatch:<strategy uuid>`, awaited through `await_delivery` BEFORE the report is stored. If Sentry did not take it, the job raises and the queue retries. The stored report is what ends the alerting, so storing it first would lose the alert for the whole episode.
- **D-14:** The portfolio `sync_failure` fan-out stays. Its sentence for a stale report says when fills were last read instead of counting unreconciled fills.

### Logs
- **D-15:** `services/logging_config.py` gets a JSON line formatter and `configure_stdlib_logging(level)`, called by main.py and by `main_worker.main()` in place of their two `basicConfig` calls. Output goes to stdout. Fields: `level` (debug, info, warn, error; CRITICAL is error), `message` (with the scrubbed traceback inside it), `logger`, `time`. It goes through `logging.basicConfig(handlers=[...])`, so under pytest, where the root has handlers, nothing is replaced.
- **D-16:** uvicorn installs its own handlers before it imports the app. The same function empties the handlers of `uvicorn` and `uvicorn.access` and lets them propagate.
- **D-17:** The `httpx` logger is set to WARNING.
- **D-18:** structlog lines are JSON already but have `event` and `level: "warning"`. A last processor before the renderer adds `message` (a copy of `event`) and maps `level` to Railway's names. `event` stays for existing searches.
- **D-19:** Redaction is done when a record is created (`setLogRecordFactory`) and is unchanged. The test runs a fresh interpreter through the real entry function and proves that a credential in a message, in an argument and in a traceback is absent from the JSON line, for a service logger and for `uvicorn.access`.

### Process key
- **D-20:** The alert is raised at the TypeScript chokepoint `postProcessKey`, not in the Python route: only the caller sees a timeout, an unreachable service or an open breaker. The exported function wraps the current body, and sends in `after()` so the user waits for nothing.
- **D-21:** New founder alert kind `process_key_failed` with fields `flow_type` (closed enum), `status` (integer) and `code` (`^[A-Z0-9_]{1,64}$`, else `UNREADABLE`). Key: flow, code and UTC hour, stored and de-duplicated like the other process_key kinds.
- **D-22:** What alerts: every 5xx and transport outcome; 424 (the exchange or terminal failed, not the user); every 401, and a 403 without a machine code (our own service credentials refused; amended 2026-12-23, the gate's 401 carries `detail.code` UNAUTHENTICATED); and a 200 reply with `ok: false` that is not the user's: `CSV_UPSTREAM_FAIL` for the csv flow, and any reply with `recoverable: true` for the others. What does not: every other 4xx (refused key, bad file, not owned, validation), 429, duplicates, and csv rule verdicts.
- **D-23:** `process_key_no_attempts` is deleted from the kinds, the flag-monitor route, tests and the runbook. A window with no attempts answers `ok: true`. A row of the old kind still queued must not become `unreadable`: check PROD for queued rows before shipping and report the count.
- **D-24:** The two error-rate alerts stay as they are: not in the brief.

### Schedules
- **D-25:** New module `services/cron_checkins.py` holds both monitor configurations, so Sentry creates the monitors on the first check-in: `cron-sync` (`10 0 * * *`, margin 30 min, max runtime 60 min, issue after 1 failure) and `ops-staleness-check` (`40 * * * *`, margin 30 min, issue after 2 misses). Both UTC.
- **D-26:** `cron-sync` uses the SDK's `sentry_sdk.crons.monitor` context manager inside the existing `_heartbeat_cron_sync` wrapper. An aborted run checks in as an error. A run that finished with failing keys checks in as ok: the monitor answers "did the schedule run", and key failures already have their own alert.
- **D-27:** `ops_staleness_check` runs inside Postgres. The worker's watchdog loop reads the newest `cron_runs` row of that name and sends one `ok` check-in per new row that is under one hour old. If pg_cron stops, or every analytics process that runs the watchdog loop stops, check-ins stop and Sentry reports it. No migration and no Sentry address in the database.

### Ship
- **D-28:** One PR. No figure changes, no MT5 figure moves, so nothing is held under P-12.

### The agent's discretion
Names inside new modules, test layout.
</decisions>

<handover>
## For the coordinating session (Sentry)

- The two monitors create themselves on the first check-in. The plan must allow 2 cron monitors (some Sentry plans include one).
- One alert rule is needed for them: tag `monitor.slug` is set, environment production, action the same as rule 1645452.
- Nothing is needed for final job failures and reconciliation: rule 1369443 filters `ops_alert_event`, which they carry. Nothing is needed for `process_key_failed`: rule 1645452 filters `founder_alert`.
</handover>

<constraints>
## Constraints

- Worktree only. `node_modules` is a symlink; the Python environment is the main checkout's `analytics-service/.venv`, run from this worktree's `analytics-service/`. Install nothing.
- Every test, typecheck and lint runs as `lockf -k /tmp/quantalyze-heavy.lock <cmd> </dev/null`; vitest `--maxWorkers=2`; touched files only.
- PROOF-01: neuter from a byte backup in the session scratch folder, never `git checkout`, `restore` or `stash`.
- `main_worker.py` and `job_worker.py`: smallest possible diff.
- mypy strict for Python. No AI-attribution lines. Never write a CI skip token.
</constraints>

<canonical_refs>
## Canonical references

- `analytics-service/services/ops_alert.py`, `ops_alert_open.py`, `readmit_ceiling_alert.py` (the cause-with-uuid precedent), `logging_config.py`, `reconciliation.py`, `sentry_ack.py`
- `analytics-service/main_worker.py` `dispatch_tick`, `watchdog_loop`, `main`; `analytics-service/services/job_worker.py` `run_reconcile_strategy_job`, `_hop2_failure_is_final`, `classify_exception`
- `analytics-service/routers/cron.py` `_heartbeat_cron_sync`
- `src/lib/process-key-client.ts`, `src/lib/founder-alert.ts`, `src/lib/seam-discriminator.ts`, `src/app/api/cron/flag-monitor/route.ts`
- `docs/runbooks/sentry-triage.md`, `docs/runbooks/compute-queue.md`
</canonical_refs>

## Amendment 2026-12-23: one signal for "stale" (joins #1605, Phase 308)

This replaces the "last fill sync" signal of D-09 and the 25 h window of D-10. The rest of D-09 to D-14 stands.

- Phase 308 stores new fills inside the nightly `reconcile_strategy` job, not through a `sync_trades` job. Read from `sync_trades`, every strategy would be stale for ever. The coordinating session asked for one source of truth.
- **Signal:** `_store_fills_since_last` answers the instant through which fills are now stored without a hole, or nothing when it stored none. A whole read answers the job's start time, a Binance read that stopped early answers where it got.
- **Window:** the 24 h before the run, ending at that instant. An instant older than 24 h, or none, is one `stale_sync` report.
- **Refused reads are stale, not retried:** truncated, partial, clamped, unknown contract size, a recorded unread span, venue fills with none ever stored, and a Bybit refusal other than the time budget. A failed read of our own stored state fails the job.
- A strategy with no stored fill is clean when its venue never showed one. When the venue showed fills and none is stored, it stays stale through quiet nights: the report carries that as `unstored_fills`, and only a stored fill ends the episode.
- A clamped read is accepted when any clean report of the last 80 days exists, also with bad nights since: that night was whole, and tonight's read covers every day after it. Clean reports from before `_STORED_WHOLE_SINCE` (2027-01-01) do not count, because the old job stored nothing. **The deploy must come before that date, or the date must move.**
- A failed Binance position read fails the job. It was taken for an account without open positions.
- #1601 merges after #1605.

## Amendment 2026-12-23 (evening): three PRs instead of one

The coordinating session asked that this phase can go live without #1605, whose migration removes rows and waits for the founder.

- **#1645** (shipped inside batch PR #1647): a failed process-key attempt alerts, the alert on silence is gone.
- **#1601**: job-failure alerts, JSON logs, cron check-ins and the audit-row event. Based on `main`, no migration, no stored data. It needs nothing from #1605.
- **Reconciliation alert** (local branch `phase-306-reconcile`): its own PR after #1605, because it reads what #1605's nightly job stored. It needs that code, not that migration. `_STORED_WHOLE_SINCE` must lie after the real deploy, so a later merge sets a later date.

**New decision: a process-key attempt whose audit row could not be written raises one Sentry event**, at most one an hour per process, with the error class only. It is sent in an empty context, because the request's Sentry scope would add the body and headers. An attempt without a user sends nothing: `log_audit_event_service` refuses a NULL user, so every landing-page check fails that write by design.

A scheduled browser run through the wizard is booked as `[306-WIZARD-BROWSER-CHECK]` in `TODOS.md`, trigger: the first customer.
