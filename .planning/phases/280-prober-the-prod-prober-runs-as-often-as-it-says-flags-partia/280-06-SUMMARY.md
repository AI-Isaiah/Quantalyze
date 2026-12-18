---
phase: 280-prober-the-prod-prober-runs-as-often-as-it-says-flags-partia
plan: 06
subsystem: infra
tags: [pg_cron, prod-prober, workflow_dispatch, vault, go-live, live-ops]

requires:
  - phase: 280-03
    provides: public.prod_prober_dispatch()
  - phase: 280-05
    provides: the `trigger` workflow input and docs/runbooks/prod-prober-dispatch-go-live.md
provides:
  - the live PROD cron job `prod_prober_dispatch` (jobid 46, `5 * * * *`, active)
  - scripts/prod-prober/cron-manifest.json carrying that row (PR #1532, v0.133.160.6)
affects: [280-07]

key-files:
  created: []
  modified:
    - scripts/prod-prober/cron-manifest.json (on PR #1532, not in this records PR)

key-decisions:
  - "The go-live ran in an earlier session, recorded in PR #1532; this SUMMARY re-measures it at 2026-12-18 23:xxZ and writes down where each reading comes from."
  - "The first tick's own net._http_response row is past pg_net's TTL. It is marked unrecoverable, and the 23:05 tick's GitHub run and PROD contact stand in as substitute evidence."
---

# 280-06 SUMMARY: go-live of the PROD pg_cron dispatch

**PROD's own clock has started `prod-prober.yml` every hour since 2026-12-14 23:05Z.** The go-live
itself ran in an earlier session, and PR #1532 (merged 2026-12-15 10:52:16Z, commit `19c47cd3`)
recorded it. This SUMMARY re-measures every reading the plan requires, through the Supabase MCP only,
with one query per call. Where a reading could not be recovered, it says so.

## Provenance

- **Scheduling session (from the PR #1532 body, not re-observed here):** F0 and pre-flight P0 to P5 ran.
  P4 ran as its equivalent: the PROD password was not in that session, so a `capture-manifest` capture
  was diffed against the committed file instead of `--preflight-repoint`. `prod_prober_dispatch` was
  scheduled on 2026-12-14 at 22:05:40Z. The manifest was re-captured in the same session (run
  `49404587269`). Its diff against the committed file was that one row plus `captured_at`. A capture
  just before the schedule (run `49404379089`) differed only in `captured_at`.
- **Founder (Task 2), from the PR #1532 body:** the token is stored, and it expires **2027-03-14**,
  booked as `PROBER-DISPATCH-TOKEN-EXPIRES-01` (rotate by 2027-02-14). The founder's go-ahead for the
  `cron.schedule` write was given to that session. This session holds no transcript of it, so the PR body
  is its only record.
- **F0 (`net` is not an exposed Data API schema):** a dashboard reading that the PR #1532 session reports
  as done. It cannot be re-read through SQL, and it was not re-read here.

## Task 1: the merge's apply, and the PROD catalogue

- Phase merge: PR #1489, commit `17ed3485` (2026-12-09 17:09:57Z).
- `supabase-migrate.yml` run `48358223850` for that SHA: `plan` success, `apply-test` success
  (17:11:05Z), `apply-test-verdict` success, `apply` success (17:11:35Z), `redump-dump` and
  `redump-push` success. `apply-test` finished before `apply`.
- Re-measured 2026-12-18 ~23:15Z. The marker query came first and returned
  `⛔ PRODUCTION — real customer data. No seeds, no fixtures, no DELETE without a scoped id.`
- Catalogue (one query): `prosecdef: true`, `proconfig: ["search_path=public, pg_catalog"]`,
  `non_owner_grants: 0`, ledger rows for version `20261207120000`: **1**.
- No command in this session was a `supabase db push` or any other CLI write. Every PROD statement was a
  read.

## Task 2: the Vault secret (count only)

- `SELECT count(*) FROM vault.secrets WHERE name = 'github_prober_dispatch_token'` read **1**. It ran in
  the same query as the catalogue reading, after the marker.
- No `vault.decrypted_secrets` query was run, and no token value appears anywhere in this session.

## Task 3: the job, the manifest and the first tick

- `cron.job`: `{"jobid":46,"jobname":"prod_prober_dispatch","schedule":"5 * * * *","active":true,"command":"SELECT public.prod_prober_dispatch();"}`.
  The watchdog `prod_prober_cadence_check` (jobid 41, `20 * * * *`, active) is unchanged.
- Manifest PR: **#1532**, merged by the coordinator. On `origin/main` the manifest carries the active
  `prod_prober_dispatch` row.
- **First tick, 2026-12-14 23:05Z:**
  - **`net._http_response` row: unrecoverable.** pg_net's TTL has removed it, and the oldest response row
    on PROD is 2026-12-18 18:00:00Z. No 2xx is inferred for that tick.
  - **Substitute evidence that the tick was delivered:**
    - GitHub run `49415579638`: `event=workflow_dispatch`, created 2026-12-14T23:05:01Z, conclusion
      `success`.
    - The first PROD `public.cron_runs` `prod_prober` contact with `metadata->>'trigger' = 'pg_cron'`,
      completed **2026-12-14 23:05:46.32109Z**. This is the first dispatched contact, and plan 07's
      window starts here.
- **Response rows still within TTL** (minute 5, 2026-12-18 18:05Z to 23:05Z): 6 rows. All 6 are `204`,
  with `timed_out` false and no `error_msg`.
- `cron.job_run_details` for `prod_prober_dispatch` from 2026-12-14 22:00Z to 2026-12-18 23:00Z:
  **96 succeeded, 0 other**.

## Deviations

- The go-live was executed outside this plan's own executor, and is reconstructed here from PR #1532 and
  from the readings above.
- The founder's go-ahead and expiry date are quoted from the PR #1532 body. This session did not receive
  them directly.
- The first tick's 2xx is not observable now. Substitute evidence is used and labelled as such.
