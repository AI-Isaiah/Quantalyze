# Phase 310: CISTABLE — Context

**Gathered:** 2026-12-23
**Status:** Ready for planning
**Mode:** Smart discuss, run by the phase agent. The coordinating session's brief left the open choices to the agent. No founder ruling is quoted here because none was given for this phase.

<domain>
## Phase Boundary

A red check points at a defect in the change, and a defect a scheduled probe finds reaches the founder once, when it is new.

Out of scope: the Vite and es-toolkit bumps (Phase 305 PR-3), any GitHub, Railway or Sentry secret or rule, and the refused `RAILWAY_API_TOKEN` (a founder action). Not weakened: coverage thresholds, mutation floors and timeout, drift gates, shared-TEST mutex rules, the `frontend` aggregator's needs list.
</domain>

<measured>
## Re-measured at 46abbb6b2, 2026-12-23

- **Lighthouse.** In four main runs `/` AND `/browse` answer after 7.05 to 7.40 s in every sample, passing or failing; `/security` and `/for-quants` answer in 8 to 23 ms. Speed Index is about 10.5 s (score 0.06 to 0.08) on both slow routes. `NEXT_PUBLIC_SUPABASE_URL` is INLINED at build by `frontend-build`, so changing the job's runtime env cannot redirect the reads.
- **Nightly audit.** Two advisories fail the gate now, not one: Vite (GHSA-p4f5-76q4-ffq7, critical) and es-toolkit (GHSA-mc5p-3gj7-h877, high). Reported to the coordinating session for Phase 305 PR-3.
- **Prober.** 407 comments on #1100; the defect set changed 11 times in 62 days, 6 of them an addition. So alerting on change is rare by nature.
- **Channel.** GitHub holds no Sentry DSN, but it holds `ANALYTICS_SERVICE_KEY`, and `services/ops_alert.page` in the analytics service sends one Sentry event, waits for Sentry's 2xx and says whether it was delivered. The live rule "Ops alert: outage (164.6.8)" emails on `ops_alert_event=outage` with no environment filter (read 2026-12-23).
- **e2e split.** Over 55 green first-attempt runs, halving the seeded Playwright step would move the median full run from 16.1 to 15.7 min (mean 16.2 to 15.4). `sql-mutation` (33 runs) and `test-db-drift` (15) end right behind it.
- **Lane ports.** The lane binds 54420 to 54424, 54429 and 54327 (`[analytics]`), all inside Linux's outgoing range 32768 to 60999. The holder was never logged, so the mechanism is still a suspicion.
- **Local `uses:`.** `critical-regressions.test.ts` requires every `uses:` to be a 40-character SHA, so a composite action in the repo is refused.
- **Landing page.** `Home` awaits `getSocialProofStats` before returning any JSX. postgrest-js retries a failed GET or HEAD after 1, 2 and 4 s. Real: a visitor waits about 7 s for the whole page when Supabase does not answer.
</measured>

<decisions>
## Agent decisions

- **D-01: The Lighthouse stub is a Node preload** (`NODE_OPTIONS=--require`) that answers `fetch` calls to the placeholder host, because the URL is inlined. A path it does not know answers 501 and is logged, and the job fails when an unknown path was read or when no read reached the stub.
- **D-02: The floor is re-derived** from at least four CI runs of this branch and never below 0.82. Only runs since #1568 count: it moved `@lhci/cli` from 0.15.1 to 0.18.0, and every route scored higher from the next run on. The floor must fail a page that waits 7 s for its reads, which scores 0.91.
- **D-03: The probes alert through the analytics service.** A new route `POST /api/probe-alert` behind the service key calls `ops_alert.page`. No new secret. A 503 or any failure means "not delivered".
- **D-04: Alert state lives in the issue body** as one hidden marker: the set last seen, the findings the founder was alerted to, and what an undelivered alert still owes. One alert per change names every new finding. A finding is recorded as alerted only after a 200. A finding that clears and returns is new again. (Extended after review round 1: an owed alert is sent also when its finding has cleared, a separate issue is open while alerts are owed, and a finding this run could not look at is held, by the narrow rule of round 2.)
- **D-05: A standing set of findings adds no comment.** The issue gets a comment when the set changes. Selection stays kind-independent (`[164.8.3-01]`).
- **D-06: The nightly audit reads the lockfile only** (`--package-lock-only`), so no third-party install script runs in the job that holds the service key.
- **D-07: `run.sh up` reserves the ports it reads from `supabase/config.toml`** on a GitHub runner, and prints who holds them when the start fails. A socket opened before the reservation can still hold one; the printed holder will show it.
- **D-08: One script installs the pinned binaries** (`scripts/ci-pinned-bin.sh`): version, URL and sha256 in one place, the archive cached by `actions/cache` and verified on every use. It serves the five `ci.yml` lane jobs and `secret-scan`. The deploy workflows keep `supabase/setup-cli`; a test holds the versions equal.
- **D-09: The secret scan keeps its range:** a PR's own first-parent non-merge commits, a push's commits, and the full history on a dispatch. The range comes from git instead of the GitHub API. A scan that covered fewer commits than git lists is red.
- **D-10: The CSV loop test waits on an event** that only the running loop can set.
- **D-11: `e2e-seeded` is not split.** The measured gain is 0.4 min on the median for one more runner and about 3.5 min of repeated setup per run.
- **D-12: The landing page streams its three figures** in `Suspense` with the page's existing dash as fallback. Separate PR, because it is the only user-visible part.
- **D-13: The live-DB lane prints its gateway and PostgREST errors when it fails**, which is what `[CI-LIVE-DB-LANE-GATEWAY-502]` asked for on a second occurrence.
</decisions>

<canonical_refs>
- `/CLAUDE.md`, sections "SQL gate integrity jobs" and "CI gate integrity"
- `docs/runbooks/sentry-triage.md`, section "Founder alerts"
- `DESIGN.md` (PR-2)
</canonical_refs>

<deferred>
- `/browse` also waits on its read when Supabase does not answer. Its content is that read, so there is nothing to show earlier.
- `sql-mutation-nightly`, `cassette-refresh` and `secret-scan-full-history` still comment on every failing run.
</deferred>
