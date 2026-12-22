---
phase: 304-sentryalerts-every-founder-alert-reaches-the-founder-through
plan: 07
subsystem: alerting
tags: [sentry, founder-alerts, email, docs]
requires:
  - "304-01 to 304-06"
provides:
  - "no code path that emails the founder an alert"
  - "docs/runbooks/sentry-triage.md, section Founder alerts"
  - "the hand-over list for the Sentry rule and the delivery test"
affects: []
key-files:
  created: []
  modified:
    - src/lib/email.ts
    - src/lib/email.test.ts
    - src/lib/wizardErrors.ts
    - docs/architecture/adr-0008-cron-architecture.md
    - docs/runbooks/sentry-triage.md
    - docs/runbooks/seam-breaker.md
    - docs/runbooks/ops-staleness-go-live.md
    - docs/runbooks/security-contact.md
    - .env.example
    - TODOS.md
  deleted:
    - src/app/api/cron/ops-alert/route.ts
    - src/app/api/cron/ops-alert/route.test.ts
    - src/lib/ops-alert-contract.ts
    - src/__tests__/ops-alert-contract-parity.test.ts
    - src/lib/email-skip.ts
    - supabase/functions/notify-admin/index.ts
requirements-completed: []
completed: 2026-12-22
status: complete
commits: 4
---

# Phase 304 Plan 07: removals, documents and ledger Summary

The founder-alert email path is gone from the tree, and the documents describe Sentry as the channel.

**Who did what.** The executor committed the three tasks and stopped at a usage limit before it wrote this file. The phase agent checked its commits against the plan, ran every gate below and wrote the summary.

## Commits

- `6a71f4016` the ops-alert route, its contract and parity test, and the uncalled `notify-admin` source
- `85b5d9d07`, `59ccaf665` `email.ts` keeps only mail to other people; the delayed-notice wording
- `6afba03f1` env names, runbooks, comments, and the two 164.6.8 entries in `TODOS.md`

## Gates, run by the phase agent after the last commit

- The plan's 19 test files: `Test Files  19 passed (19)`, `Tests  644 passed (644)`
- `tsc --noEmit`: exit 0. `eslint` on every changed TypeScript file of the branch: exit 0
- Both searches of Task 3 print nothing (exit 1); the six deleted files are not tracked

## PROOF-01: the ADR gate

Edit: `docs/architecture/adr-0008-cron-architecture.md` replaced by its version from before this plan, with the `FALSE_STATEMENTS` entry kept. Command: `npx vitest run --maxWorkers=2 src/__tests__/adr-0008.test.ts`.

RED: `AssertionError: no single dated note beside "supabase/functions/notify-admin/index.ts" mentions /removed|deleted/ and /Phase 304/ (the file was deleted in Phase 304; founder alerts go through Sentry): expected false to be true`, `Tests  1 failed | 15 passed (16)`

Restored from the byte backup, `cmp` identical. GREEN: `Tests  16 passed (16)`

## Deviations

- Also corrected, because this phase made them false: `docs/runbooks/security-contact.md`, `docs/demos/allocator-script.md`, a comment in `SubmitStep.tsx`, two strings in `test_raw_5xx_census.py`, and one comment and one failure message in `supabase/tests/test_for_quants_leads_contact_dedupe.sql`. The SQL edit puts that gate file in this PR's mutation scope.

## Hand-over for the main session

### 1. The Sentry rule, to be created before the merge

An alert Sentry accepts is marked `sent` and is never sent again. One that arrives while no rule exists notifies nobody and is not repeated.

- Name: `Founder alert (304)`
- Triggers, any of: first seen, regression, every event
- Filter, all of: tag `founder_alert` is set
- Environment: production
- Frequency: 60 minutes
- Action: email to issue owners, fallthrough to active members
- Source: the same project issue stream as rule 1636713

No existing rule changes.

### 2. The delivery test, after the deploy

1. Re-send the ops drill (`source=drill`). The existing rule 1369443 sends its mail, and the analytics log has no line saying the page was not delivered.
2. Submit one marked test lead through `/for-quants`. The mail arrives, its title reads "New request-a-call lead", and the lead's row has `notify_succeeded_at` set and `notify_error` empty.
3. Open the event. It shows no request, no user and no breadcrumbs.

### 3. Questions for the founder

- Q1: the monthly LP report can only be delivered by Resend and fails every month, next on 1 January 09:15Z. Recommendation: retire the cron.
- Q2: mail to managers, allocators and approved users is not delivered while Resend is unset. Recommendation: decide separately whether it moves in-app or is removed.
- Q3: `process_key_no_attempts` fires once after every burst of use, because silence is normal without clients. Recommendation: remove it until there is traffic.

## Not proven

No real Sentry event was sent. Full suites, coverage and the SQL gates run in CI.
