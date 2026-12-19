---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
plan: 07
subsystem: infra
tags: [pg_cron, prod-prober, cadence, measurement, sc-1]

requires:
  - phase: 280-06
    provides: the first dispatched contact, 2026-12-14 23:05:46Z
provides:
  - the SC-1 measurement and its verdict
affects: [280-VERIFICATION]

key-files:
  created: []
  modified: []

key-decisions:
  - "Verdict FAIL. The bar and the window were fixed before reading and are applied unchanged. Coverage passes at 98.9 %. The maximum gap is 2 h 00 m 06.7 s, which is 6.7 s over the 2 h bar."
  - "The one gap comes from Supabase scheduled maintenance (2026-12-15 14:05Z tick). The dispatch was delivered, and the prober could not reach PROD to write its contact. The founder rules on the next step."
---

# 280-07 SUMMARY: SC-1 delivered-cadence measurement

## Verdict: **FAIL**, by 6.7 seconds on the gap bar

Coverage is 98.9 % against a 90 % bar, so it **passes**. The maximum gap is **2 h 00 m 06.7 s**
against a bar of at most 2 h, so it **fails**. The bar comes from the CONTEXT acceptance ("Resolved
after research", 2026-12-07), and neither the bar nor the window was moved after the readings.
Every window this plan allows contains the failing gap: the start is pinned at or after the first
contact, and the window runs for at least 48 h. So no choice of window end changes the verdict.

## The window, written before any PROD reading

This was written to the session scratch file at 2026-12-18 23:12Z, before any `public.cron_runs` query:

```
start = the first trigger=pg_cron prod_prober contact (completed_at of the earliest such row)
end   = 2026-12-18T23:00:00Z (last closed clock hour before the measurement)
hourly ticks counted = clock hours [2026-12-14T23:00Z, 2026-12-18T23:00Z) = 96
acceptance (CONTEXT, unchanged): >= 90% of those clock hours carry >=1 trigger=pg_cron prod_prober
contact AND no gap > 2 h (edges included)
```

**Disclosure:** the GitHub run list (`gh run list --workflow prod-prober.yml --created >=2026-12-14T21:00Z`)
was fetched a few seconds before this window was written. That list held one failed dispatch run
(`49558399316`, 2026-12-15 14:05Z), and I looked at its cause before reading PROD. The window was still
set to the widest one possible: from the first contact to the last closed hour.

**Plan versus runbook.** Plan 07 starts the window at the first contact (23:05:46Z). The runbook's
"Watching it" section asks for window instants on whole hours. Both readings are below, and both give
the same verdict.

## PROD reading (decides). Supabase MCP, marker first

The marker query returned
`⛔ PRODUCTION — real customer data. No seeds, no fixtures, no DELETE without a scoped id.`

**A. The runbook's measurement SQL, verbatim,** with whole-hour instants: s = `2026-12-15 00:00:00+00`
(the first whole hour after the first contact) and e = `2026-12-18 23:00:00+00`:

```
{"window_len":"3 days 23:00:00","contacts":94,"clock_hours":95,"hours_with_contact":94,
 "coverage_pct":"98.9","median_gap":"01:00:01.01864","max_gap":"02:00:06.719221"}
```

**B. Plan 07's window,** from the first pg_cron contact to `2026-12-18 23:00:00+00`, with sentinel edges:

```
{"window_start":"2026-12-14 23:05:46.32109+00","window_end":"2026-12-18 23:00:00+00",
 "all_contacts":108,"by_trigger":{"pg_cron":95,"schedule":13},"pg_cron_contacts":95,
 "pg_cron_hours":95,"any_trigger_hours":95,"hourly_ticks":96,
 "median_gap_h":1.00026791986111,"max_gap_h":"2.0018664502777778","gaps_over_2h":1,
 "hours_without_pg_cron_contact":["2026-12-15T14:00:00+00:00"]}
```

Coverage is 95 of 96 hours, 98.96 %. There is one gap over 2 h.

**Wording check.** Plan 07 counts "a `prod_prober` contact" of any trigger. VERIFICATION and the runbook
count only `trigger=pg_cron` contacts. The two give the same figures here: 95 hours either way, and the 13
`schedule` fallback contacts fill no extra hour.

**The gap above 2 h:**

| from (last contact before) | to (first contact after) | length | hour with no contact |
|---|---|---|---|
| 2026-12-15 13:05:35.759839Z (pg_cron) | 2026-12-15 15:05:42.47906Z (pg_cron) | 2 h 00 m 06.7 s | 14:00Z |

**What happened in that gap:**

- `cron.job_run_details`: the `prod_prober_dispatch` tick at 2026-12-15 14:05:00.33Z `succeeded`
  ("1 row"). The ticks at 13:05, 15:05 and 16:05 also succeeded.
- `net._http_response` for that tick is past TTL (the oldest row is 2026-12-18 18:00Z), so its status code
  cannot be read now. No status code is inferred.
- GitHub run `49558399316`: `workflow_dispatch`, created 2026-12-15T14:05:01Z. GitHub therefore accepted
  the dispatch. The run concluded `failure` at its step "Link Supabase and export the masked pooler DSN
  (D-19)". The Supabase CLI returned
  `Unexpected error retrieving remote project status: {"error":"Service temporarily unavailable for scheduled maintenance","estimated_completion":"Tue, 15 Dec 2026 15:00:00 GMT"}`.
  The probe never ran, so it wrote no contact row.
- **Classification:** the dispatch path (pg_cron, then pg_net, then GitHub) delivered. The gap comes from
  the prober run's own dependency on the Supabase Management API, which was down for Supabase's
  scheduled maintenance. It is not a missing tick and not a non-2xx dispatch.

**Other readings in the window:**

- `cron.job_run_details` for `prod_prober_dispatch`: 96 ticks from 2026-12-14 22:00Z to 2026-12-18 23:00Z,
  all `succeeded`.
- `public.cron_runs` for `prod_prober_cadence_check`: 96 rows, all `status=ok`, with no `error` set. The
  watchdog reported no stale contact, which is consistent with a 2 h gap sitting far below its
  10 h 25 m ceiling.
- Every `prod_prober` contact in the window has `status=error`: 95 pg_cron and 13 schedule. The prober
  writes `error` when the run found defects (`contactInsertSql(hadDefects ? "error" : "ok", …)` in
  `run.mjs`). The latest run reports `❌ 1 defect(s)`, which is the standing incident #1100 ("1 defect(s)
  since 2026-10-21"). That is the prober's verdict on PROD, not a fault in its cadence. No contact is
  filtered by status in either measurement.

## GitHub reading (corroborates, does not decide)

`gh run list --workflow prod-prober.yml --limit 200 --created '>=2026-12-14T21:00:00Z'` was filtered to
each window. The two capture-manifest runs from 22:04Z and 22:05Z on 2026-12-14 and the 2026-12-18 23:05Z
run fall outside both windows.

| window | workflow_dispatch success | workflow_dispatch failure | schedule success | clock hours with a dispatch run | max gap between runs (any event) |
|---|---|---|---|---|---|
| 2026-12-14T23:05:01Z to 12-18T23:00Z | 95 | 1 | 13 | 96 / 96 | 1.000 h |
| 2026-12-15T00:00Z to 12-18T23:00Z | 94 | 1 | 13 | 95 / 95 | 1.000 h |

By the plan's `fails_when` on this list, GitHub delivery **passes**: 100 % of hours, and no gap between
runs above 2 h. The two readings disagree because GitHub counts the run at 14:05Z, which failed, and PROD
has no contact for it. The runbook makes the PROD reading the one that decides.

## Comparison

| | declared | pre-fix baseline (2026-11-07..12-07, CONTEXT) | measured (PROD contacts, runbook window) |
|---|---|---|---|
| cadence | hourly (`cron: "0 * * * *"`) | 12.9 % delivery | 98.9 % of clock hours |
| median gap | 1 h | 7.40 h | 1 h 00 m 01 s |
| max gap | 1 h | 26.15 h | 2 h 00 m 06.7 s |
| gaps over 10 h 25 m | 0 | 10 | 0 |

## What the founder rules on

Plan 07 hands the next step to the founder. No agent re-declares the cadence or moves the bar. These are
the options:

1. **Accept** the one 6.7 s overage as a provider maintenance window, recorded as a named exception, and
   close SC-1.
2. **Re-measure** over a later closed window of at least 48 h, set before reading, without moving the bar.
3. **Book a phase** for the prober run's dependence on the Management API. The "Link Supabase" step fails
   the whole run during Supabase maintenance, so no contact is written even though the dispatch arrived.
