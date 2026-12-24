# Runbook — Sentry triage

tech-debt #17. How to investigate a Sentry alert/error for Quantalyze without
chasing ghosts. This procedure previously lived only in agent memory.

## Config you need to know

| Thing | Value |
|-------|-------|
| Org | `metaworld-fund-ltd` (env: `SENTRY_ORG_SLUG`) |
| Region | **EU** — `https://de.sentry.io` (NOT the global `https://sentry.io`) |
| API base | `SENTRY_API_BASE` must be `https://de.sentry.io/api/0/organizations` for the EU org |
| DSN | `SENTRY_DSN` — wired in `src/instrumentation.ts` |
| Browser DSN | `NEXT_PUBLIC_SENTRY_DSN`, inlined at `next build` by `next.config.ts` from `SENTRY_DSN` (an explicit `NEXT_PUBLIC_SENTRY_DSN` wins) and read by `src/instrumentation-client.ts`. A build that saw no DSN has no browser init and no CSP entry; after setting the variable, redeploy. |
| Browser environment | `NEXT_PUBLIC_SENTRY_ENVIRONMENT`, the build's `VERCEL_ENV`, else `development`, so preview browser events are not filed under `environment:production`. |
| Scrub | Both runtimes run `scrubSentryEvent` (`src/lib/sentry-scrub.ts`) as `beforeSend` and `beforeSendTransaction`. The browser init has no Replay, no tracing and no session envelopes, and drops every URL query. URL fragments are not scrubbed (accepted, PKCE-only app). |
| Auth token | `SENTRY_AUTH_TOKEN` (scope `event:read`) |

⭐ **2026-11-27 (Phase 221 SENTRYSCRUB2):** browser events exist from this phase on (before it the browser had no Sentry client). They are told apart in Sentry by the event's platform and SDK.

**EU-region trap:** the default global host returns HTTP 200 + `{"data": []}`
for an EU org — a silent empty result, not an error. Any script/query MUST point
at `de.sentry.io`. Verify response shape before trusting a query:
`bash scripts/probe-sentry-events-api.sh` (exits non-zero if the shape changed).

## Two gotchas that cause wrong conclusions

1. **Events LAG deploys.** A spike you see now may be from code that's already
   fixed on `main` but not yet deployed (or just deployed — events are still
   draining). **Always check "is this already fixed on main?" FIRST**
   (`git log --oneline`, search the error/symptom) before treating an event as a
   live regression. Cross-check the deployed commit: Railway `git_sha` via
   `/health` (see [railway-worker.md](./railway-worker.md)); for Vercel, the
   Current deployment's commit in the dashboard.
2. **The MCP Sentry integration is READ-ONLY.** You cannot resolve or mutate
   issues through it. Triage produces a **resolve-list** to hand to a human who
   clicks Resolve in the Sentry UI — do not claim issues were resolved.

## Triage steps

1. **Identify** the issue: org `metaworld-fund-ltd`, environment `production`.
   Note the error, the `path`/route tag, and the `correlation_id` tag
   (`instrumentation.ts` stamps `x-correlation-id` as a queryable Sentry tag;
   `path`/`method`/`digest` are in `extra`).
2. **Already fixed on main?** Search the codebase/history for the symptom. If yes
   → it's deploy lag; confirm the deployed commit predates the fix, and the rate
   will fall once the fix deploys. Stop here (no new work).
3. **Live regression?** Establish blast radius via the events API (scoped to
   `environment:production` — preview/CI events must never count):
   ```bash
   curl -s -H "Authorization: Bearer $SENTRY_AUTH_TOKEN" \
     "https://de.sentry.io/api/0/organizations/metaworld-fund-ltd/events/?..."
   # filter: level:error environment:production path:/api/<route>
   ```
4. **Decide:** code regression → fix forward (and if prod is actively broken,
   roll back first via [deploy-rollback.md](./deploy-rollback.md)); schema →
   [migration-failure.md](./migration-failure.md); config (e.g. a missing env
   key disabling a feature) → check the startup warn-loud log and `.env.example`.
5. **Resolve-list:** write up the issue IDs that are fixed/non-actionable and
   hand them to the human with Sentry write access to mark Resolved.

## Related automated paths

- `/api/cron/flag-monitor` polls Sentry every 15 min and raises a founder alert
  on a `/api/process-key` error rate above its thresholds. It never flips the
  `process_key_unified_backbone` kill-switch.
- A `environment:production` filter regression (e.g. CI/preview events leaking
  into the prod query) shows as a high error rate while the deployed `git_sha`
  matches main — suspect the environment filter / a preview deploy, not prod
  code.

## Founder alerts

An alert to the founder is one Sentry event with the tag `founder_alert`, sent
by `src/lib/founder-alert.ts`.

| `founder_alert` | What it asks for |
|---|---|
| `lead_request_call` | Contact the lead (`/admin/for-quants-leads`) |
| `lead_contact_form` | Answer the message (`/admin/for-quants-leads`) |
| `deletion_request` | Handle the account deletion (`/admin/deletion-requests`) |
| `strategy_submitted` | Review the strategy (`/admin`) |
| `intro_request` | Act on the introduction (`/admin/intros`) |
| `intro_accepted` | Connect the allocator and the manager, then press "Mark complete" (`/admin`, filter "Intro made") |
| `process_key_error_rate` | Investigate the `/api/process-key` errors |
| `process_key_error_rate_warn` | Watch the `/api/process-key` error rate |
| `process_key_failed` | Find out why the attempt failed: `flow_type`, `status` and `code` are in the event |
| `lp_report_failed` | Find the failed run by its `correlation_id` in the Vercel log |
| `factsheet_prices_stale` | Run `node scripts/refresh-factsheet-prices.mjs` and ship the changed files; sent once a month until then |

A stored row that cannot be read is sent as `founder_alert=unreadable`. A queued
row of a kind that has since been removed arrives that way too.

**`process_key_failed`** is raised by `src/lib/process-key-client.ts` when a
process-key attempt fails and the user did not cause it:

- the analytics service timed out, could not be reached or answered a 5xx, or
  the circuit breaker was open;
- our own configuration is wrong, or the service refused our service token (401,
  or 403 without a code);
- the exchange or terminal failed (424), or a 200 reply said the failure is
  temporary (for a CSV only `CSV_UPSTREAM_FAIL` counts).

It is not raised for the user's own input: a refused key, a bad file, a CSV rule
verdict, a strategy they do not own, a validation error, a rate limit (429) or a
duplicate. A quiet period raises nothing.

`code` is `UNREADABLE` when the reply carried no usable code. One alert covers
one flow, code and UTC hour, so later failures of the same kind in that hour are
not sent. Look for them in the Vercel and Railway logs.

**Who is notified.** The Sentry rule "Founder alert (304)" emails the issue
owners, or the active members when there are none. It takes first seen,
regression and every event, filtered to "tag `founder_alert` is set" in the
production environment, at frequency 60. Without the rule the event is stored in
Sentry and nobody is notified.

**Retry.** Each alert is stored in `notification_dispatches` with type
`founder_alert` before it is sent. It is marked `sent` only after Sentry answers
2xx, and is never sent again after that. A row still `queued` is re-sent by the
15-minute flag-monitor cron, oldest first. List the rows that are waiting
(read-only):

```sql
SELECT id, subject, created_at
  FROM public.notification_dispatches
 WHERE notification_type = 'founder_alert' AND status = 'queued'
 ORDER BY created_at;
```

The Python service's ops alerts are separate. They carry `ops_alert_event` and
have their own rule, "Ops alert: outage (164.6.8)".

## Probe alerts (Phase 310)

The nightly npm audit (`nightly.yml`) and the hourly production prober
(`prod-prober.yml`) raise one ops alert when they find something new, with source
`nightly_probe` or `prod_prober`. The event names the new findings, and its tag
`probe_run_url` links the run. A standing finding is not repeated. The open GitHub
issue lists everything that is still found.

The alert goes through the analytics service (`POST /api/probe-alert`). When that
service or Sentry does not take it, a GitHub issue "A founder alert could not be
delivered through Sentry" opens, and every run sends the alert again until it is
delivered, also when the finding has cleared by then. A lasting one usually means the
service refuses the `ANALYTICS_SERVICE_KEY` secret. The state is the hidden
`probe-state` line in the probe's issue. Deleting that line makes the next run alert on
everything it finds.

## Ops alerts and cron monitors

The tags `ops_alert_source` and `ops_alert_cause` say what an ops alert is about.

**`compute_job`: a background job failed for good.** The cause is
`<job kind>:<error class>`, and Sentry groups by it. An attempt that will run
again sends nothing.

- Find the job in `compute_jobs` by the tag `compute_job_id`. The error text is
  in its `last_error`, never in the event.
- An `other_<hash>` class means the text may have come from outside. The same
  hash is the same text, apart from ids, url queries and numbers.
- While an MT5 outage alert is open, temporary failures of jobs that sign in to
  the terminal send no event of their own. They are in the Railway log as
  `not sent, the MT5 outage page is open`.
- A key the user entered and the venue refused at onboarding sends nothing.
- After the worker was down for more than 4 hours, the hourly cleanup may have
  ended jobs without an alert. List them (read-only):

```sql
SELECT id, kind, updated_at
  FROM public.compute_jobs
 WHERE status = 'failed_final' AND error_kind = 'orphaned'
 ORDER BY updated_at DESC
 LIMIT 50;
```

**`process_key_audit`: the audit row of a process-key attempt could not be
written.** At most one an hour. The attempt itself went on. Until it is fixed the
error-rate alerts have no attempts to count. The database's error text is in the
Railway log, on the `process_key.audit_write_failed` line. An attempt without a user
(the landing-page check) never has an audit row and sends nothing.

**Cron monitors.** Two Sentry monitors notice when a schedule stops. Both use
UTC. `analytics-service/services/cron_checkins.py` holds their settings, and the
first check-in of each creates it.

| Slug | Schedule | Margin | Max runtime | Issue after | Resolved after |
|---|---|---|---|---|---|
| `cron-sync` | `10 0 * * *` | 30 min | 60 min | 1 failure | 1 ok |
| `ops-staleness-check` | `40 * * * *` | 30 min | not set | 2 misses | 1 ok |

- `cron-sync` missed: the schedule in pg_cron or the analytics service is down.
  An error means the run was aborted. Failing keys still count as ok, because
  they have their own alert.
- `ops-staleness-check` missed: pg_cron is down, or every analytics service that
  runs the worker loops is. The worker sends the check-in when it sees a new `cron_runs` row of
  `ops_staleness_check`. What that check found does not matter here.

**A monitor issue notifies nobody without its own alert rule**: tag
`monitor.slug` is set, production environment, same action as "Founder alert
(304)". The Sentry plan must allow two cron monitors.

## Daily price alerts (source `daily_prices`)

Every night, after the BTC refresh, `services/daily_prices.py` compares the closes of
several outside sources. The alert's cause is `<symbol>.<kind>`:

| kind | meaning | what to do |
|---|---|---|
| `disagree` | the named sources differ from the others by more than the limit (0.5% crypto, 0.1% listed). If a majority agreed, its price was used | nothing, unless the same source is named every night |
| `unconfirmed` | the newest close two sources confirm is too old | nothing on the first night: the next run fills the missing days. After three nights, look at the sources that end early or gave no answer |
| `few_sources` | fewer than three crypto venues answered; the price was still confirmed | if it lasts a week, replace the named venues in `SERIES` |
| `gap` | an older day has no confirmed close and is missing from the table | the job retries it for 30 days; after that it stays missing |
| `stored_off` | a stored close differs from what the sources say now | founder decision: stored closes are never rewritten by the job |
| `failed`, `deadline` | the check itself broke or ran out of time | read the captured error |

BTC is compared but not written by this check (it moves MT5 figures: Phase 155.2).

## Unverified — confirm in the Sentry UI

- The exact **project name** inside the `metaworld-fund-ltd` org is not recorded
  in the repo; get it from the Sentry UI / DSN.
- `SENTRY_API_BASE` in Vercel prod should be the EU base — confirm via
  `vercel env` if a query unexpectedly returns empty.
