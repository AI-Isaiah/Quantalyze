---
phase: 246-alertreaders-every-alert-reader-sees-every-row-reports-its-o
plan: 11
subsystem: post-merge reading (supabase-migrate applies, PROD read-back, re-dump MATCH, first prober run)
tags: [schema-push, prod-read, redump, prober, alrt-05, alrt-07]
status: complete

requires:
  - phase: 246
    provides: PR #1460 (plans 01 to 10, folded into one PR) merged as d96d15669
provides:
  - "both applies confirmed for the merge SHA, PROD body read back and matched, first post-apply observer row carries every new key, first post-apply prober run read"
affects: []

actuals:
  tasks: 3
  commits: 0
---

# 246-11 SUMMARY: post-merge reading

All statements were READS. PROD was read through the Supabase MCP, and the marker query ran first in each session. Nothing was written to TEST or PROD.

## Task 1: merge

- The two-PR plan was folded into one PR, #1460 (v0.133.137.0). The binding tests read the migration from both sides, and a recovered post needs an episode that only a post-apply tick can open. The CHANGELOG records why. So there is no separate PR-1 deploy-first step.
- PR head `5f49a06f0`. CI on that head was 31 pass, 2 fail. `sql-gate-lint` failed on exactly one finding, the expected pre-re-dump `baseline-content-drift` row DRIFT `ops_staleness_check` (snapshot `5f9da146…` against chain `16da2e82…`). `frontend` failed only on `sql-gate-lint=failure`.
- Before the merge, migration-reviewer reported the backdated stamp. It was fixed by renumbering to `20261202160000`; no other MEDIUM+ finding was raised. rls-policy-auditor was clean.
- The TEST privilege on `net._http_response` was read in plan 09.
- Merged with `--match-head-commit` as `d96d15669`.
- Accepted gap: the merge did not wait for two closed cron_sync heartbeats carrying `run_failed`. Without them the cohort and key legs open nothing yet, which is a safe default: no episode means no page. The legs go live after two daily heartbeats under the new code.

## Task 2: applies and PROD read

- `supabase-migrate.yml` run `47567289664`: plan success, apply-test **success**, apply-test-verdict success, prod-credential-divergence-verdict success, apply **success** (completed 20:46:42Z), redump-dump success, redump-push success.
- PROD marker answer: names PRODUCTION.
- Live `public.ops_staleness_check()`: `has_delivery` true, `has_episodes` true, `pg_net.ttl` = `6 hours`.
- Body comparison: `node scripts/sql-body-normalize.mjs --diff-bodies` of origin/main's snapshot `supabase/schema/functions/ops_staleness_check.sql` against the re-dumped `supabase/schema/baseline.sql` (which is a dump of PROD after the apply):
  `MATCH  ops_staleness_check  0  16da2e824a686d6136fa325c40d6c60ecbceff838157d03a49b3e4680213927c  16da2e824a686d6136fa325c40d6c60ecbceff838157d03a49b3e4680213927c  0`
- First observer row after the apply (tick 21:40:00Z): status `ok`. Keys: `backfill_cause, backfill_gap_minutes, cron_sync_cause, cron_sync_gap_minutes, delivery_cause, delivery_checked, delivery_failed, delivery_unknown, episode, posts`. `delivery_cause` null, `delivery_checked` 0, `delivery_failed` 0, `delivery_unknown` 0, `posts` length 0, `episode` an object. Every contract (c) key is present.
- cron_sync heartbeats in the last 3 days: 3 in total, 0 with `run_failed`, 0 with `non_ok_key_tags`. The newest is 00:10Z on 2026-12-05, before the deploy. Railway analytics `/health` reports `git_sha` `d8ade055`, so the next daily heartbeat is the first one under the new writer.

## Task 3: re-dump and first prober run

- The re-dump was pushed straight to main by `redump-push` as `d8ade055e` (v0.133.137.1). No manual re-dump PR was needed. The MATCH row above was read on that re-dumped baseline.
- Main CI on `d96d15669` was red on three jobs:
  - `sql-gate-lint`: the same expected pre-re-dump drift, cleared by `d8ade055e`.
  - `frontend`: red only because `sql-gate-lint` failed.
  - `python`: one timing flake in `test_mt5_xlease.py` (wr01 fence timing), in code this phase does not touch. It went green on a rerun of the job.
  No CI ran on `d8ade055e`, because a bot push does not trigger workflows.
- First `prod-prober.yml` run after the apply: `47572347017` (21:38Z), conclusion success (it exits 0 by posture), self-test 131/131.
  - `cron-obs: ops_staleness_check: 3 observer row(s) in the last 3h, 0 failed delivery row(s) and 0 unreadable-check row(s) in the last 11h`. No `cron-ops-staleness-*` or `cron-body-*` defect.
  - `freshness: strategies scope=13 judged=13 fresh=10 stale=3 suppressed_by_key=0 no_strategy_series=0 no_key_series=0`.
  - **Finding.** The new strategy-mode check fired on its first live run with 3 `freshness-stale` defects. Each one is a private MT5 strategy whose newest strategy-mode day is 2026-11-25 while its key's newest key-mode day is 2026-12-04, a gap of 9 days against a bound of 2. A PROD read confirmed the dates. These are real stale series that no check watched before, which is the failure `[233-STRATEGY-FRESHNESS-UNWATCHED]` describes. Fixing them is outside this phase, so the finding was reported to the orchestrator for routing.
  - A fourth defect, `mt5-ssh-transport` (the prober's Railway token was refused), is unrelated to this phase.

## Limits: what this reading cannot prove

- A pg_net 401 on PROD is proven only by gate arm D1 on the lane model of `net._http_response`.
- The episode transitions (cohort, key, recovered, re-post on failed delivery) are proven by arms E1 to E12. A live episode needs two closed heartbeats carrying the new fields.
- Carried limits from plans 04 and 07:
  - A post older than the TTL counts as `unknown`, never as failed.
  - A sustained outage re-pages about every second hourly tick (3720 s horizon).
