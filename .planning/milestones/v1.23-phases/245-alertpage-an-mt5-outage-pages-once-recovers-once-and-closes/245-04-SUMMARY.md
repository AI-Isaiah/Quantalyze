---
phase: 245-alertpage-an-mt5-outage-pages-once-recovers-once-and-closes
plan: 04
subsystem: analytics-service paging path (PROD drill)
tags: [drill, prod, sentry, ops-alert]
requirements: [ALRT-02]
completed: 2026-11-28
---

# Phase 245 Plan 04: the dated PROD drill reading

**One `drill` / `arrival_test` outage page sent through the real PROD path after the Phase 245 deploy. It was credited to Sentry, and the founder confirmed it arrived.**

## Task 1: the shipped code is what PROD runs (read-only)

- Marker query (Supabase MCP, read-only): the database comment names PRODUCTION. Read 2026-11-28 about 18:40Z, and again at 19:56:20Z just before the send.
- Phase 245 merged as v0.133.122.0 (PR #1427). Both analytics services deployed that merge with Railway status SUCCESS. At the send, the API service ran v0.133.125.0, which contains it.
- Boot logs of both services carry no `SENTRY_DSN` or `sentry_init` line. PROD runs with a DSN, and the startup ERROR for an unset DSN did not fire.
- Time window: outside 04:00 to 05:45 UTC.

## Task 2: founder decision

The founder approved the send in chat on 2026-11-28 (relayed by the coordinator: "send").

## Task 3: the send and the read-back

- One `net.http_post` at 2026-11-28 19:56:39Z to `/api/prober-cadence-alert`, with body `cron_name=drill`, `cause=arrival_test`. The Vault key and the allow-listed URL were read inside the single statement. The statement was guarded on the marker naming PRODUCTION and on exactly one Vault key.
- `net._http_response` for that request: status 200, not timed out, content `{"acknowledged":true}`.
- Analytics API log at 19:56:39.919Z: `ops_alert: source=drill event=outage cause=arrival_test since=unknown`. There is no `no event id` line and no `inside the Sentry rule's action interval` line, so the capture was credited.
- The founder email POST answered 502 at 19:56:41Z. That is expected under D-15, where Sentry is the only live paging channel.
- Arrival: **arrived at 19:56Z** (20:56 on the founder's phone), the same minute as the send. The founder confirmed it with a screenshot, relayed by the coordinator.
- Sentry delivered it as a **regression of an existing issue** ("has regressed"), not as a new issue. The email's title and detail are that issue's first event's text, from the 2026-10-14 drill: "detected 2026-10-14T19:50:49..." and "last contact never min ago (ceiling drill...)". The text is not this drill's. 
- At the founder's request the coordinator resolved the drill's Sentry issues through the MCP, so the next real outage counts as a regression. These were the paged rule issue and four side issues: three for the expected email 502 (D-15) and one for Resend not being configured, also expected. Each carries a comment naming the drill. Sentry's issue title now shows the 2026-11-28 event. The email had shown the 2026-10-14 first-event text.

## Grouping into an old issue: does it matter for real outages?

It is by design. `ops_alert.page` fingerprints every capture as `["ops_alert", source, cause, event]`, so each (source, cause, event) has exactly one Sentry issue, and a recurrence must be seen as the same issue for a frequency rule to work.

- **A regression still pages.** The rule fires on `regression_event`, which is why this drill reached the founder.
- **A resolved issue that keeps regressing cannot hide a different cause.** The cause is part of the fingerprint, so a new cause opens a new issue.
- **What it can mislead:** the issue title shows the first event's `since` and `detail`, not the current ones. Reading a regression email, the founder sees a stale start time in the title. The current event's own data is in the event itself.

Rated LOW (copy and display), recorded in 245-REVIEW.md, and not booked.

## What the drill cannot prove

- A relapse inside the rule interval and its non-credit.
- The held-wait duplicate guard.
- The level-triggered debt settle.
- The probe tick bound.

Those are proven only by plans 01 to 03's fake-clock tests and their PROOF-01 neuter and restore records.

## Deviations

None. No tracked file changed. The drill SQL was run through the MCP, and no key, URL value or request id is in tracked text beyond this reading.
