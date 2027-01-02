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

## Follow-up PR #1578: PROOF-01 record (added 2026-12-23)

The follow-up for `304-SFH-01` had no plan and no SUMMARY, so its gates are recorded here.

### SQL arms R1 to R7

Command, one lane per arm: `bash scripts/pg-lane/run.sh --workdir <tmp> --apply <the gate's RED-UNDER-SETUP list, with the edited copy in place of the migration> --gate supabase/tests/test_ops_staleness_check.sql`. `RED-UNDER-M` is the edit, copied from the gate. It is applied to a scratch copy and never to the tree, so there is nothing to restore. Every RED run exits 3.

GREEN on the unedited bytes, exit 0: `NOTICE:  00000: ALL 45 ARMS EXECUTED` (the line goes on to list the arms).

**R1**
```
RED-UNDER-M: {"arm":"R1","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_cohort_recovering := (v_p_cohort OR v_owed_cohort) AND","replace":"v_cohort_recovering := v_p_cohort AND","occurrences":1}]}
ERROR:  P0001: TEST FAILED (R1): after a 503 on the recovered notice the second tick made 0 post(s), returned 0 and sent NULL, expected that notice again: one post, cause recovered_from_run_failed, event recovered, gap_minutes 2880.
```

**R2**
```
RED-UNDER-M: {"arm":"R2","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"v_owed := v_owed || v_prev_failed;","replace":"v_owed := v_owed || v_prev_posts;","occurrences":1}]}
ERROR:  P0001: TEST FAILED (R2): after a 200 on the recovered notice the next tick made 1 post(s), returned 1 and wrote status ok and {"owed": [], "posts": [{"id": 24, "kind": "cohort_recovered", "opened_at": "2026-11-30T09:00:00Z"}], "episode": {"keys": [], "cohort": false, "keys_opened_at": null, "cohort_opened_at": null}, "backfill_cause": null, "delivery_cause": null, "cron_sync_cause": null, "delivery_failed": 0, "delivery_checked": 1, "delivery_unknown": 0, "backfill_gap_minutes": null, "cron_sync_gap_minutes": 5}, expected ZERO, 0, ok and an empty owed: a recovery the founder has is not sent twice.
```

**R3**
```
RED-UNDER-M: {"arm":"R3","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"'subjects', to_jsonb(v_cleared)));","replace":"'subjects', NULL));","occurrences":1}]}
ERROR:  P0001: TEST FAILED (R3): after a 503 on the key recovery the second tick made 0 post(s), returned 0 and sent NULL, expected that notice again: one post, cause recovered_from_key_sync_failed, gap_minutes 2880, subjects exactly [a1b2c3d4].
```

**R4**
```
RED-UNDER-M: {"arm":"R4","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"'owed', CASE WHEN v_owed_cohort OR cardinality(v_owed_keys) > 0","replace":"'owed', CASE WHEN FALSE","occurrences":1}]}
ERROR:  P0001: TEST FAILED (R4): once the heartbeat was fresh again the tick made 0 post(s), returned 0 and sent NULL, expected the refused recovery: one post, cause recovered_from_run_failed, subjects [a1b2c3d4].
```

**R5**
```
RED-UNDER-M: {"arm":"R5","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"(v_p_cohort OR v_owed_cohort) AND NOT v_c_open AND v_hb_new_ok;","replace":"((v_p_cohort AND v_hb_new_ok) OR v_owed_cohort) AND NOT v_c_open;","occurrences":1}]}
ERROR:  P0001: TEST FAILED (R5): one failed heartbeat after a refused recovery made 1 post(s), returned 1, sent {"cause": "recovered_from_run_failed", "event": "recovered", "ceiling": "2 days", "cron_name": "cron_sync", "detected_at": "2026-12-23T00:53:04.599518+02:00", "gap_minutes": 32513} and wrote {"owed": [], "posts": [{"id": 28, "kind": "cohort_recovered", "opened_at": "2026-11-30T09:00:00Z"}], "episode": {"keys": [], "cohort": false, "keys_opened_at": null, "cohort_opened_at": null}, "backfill_cause": null, "delivery_cause": "non_2xx", "cron_sync_cause": null, "delivery_failed": 1, "delivery_checked": 1, "delivery_unknown": 0, "backfill_gap_minutes": null, "cron_sync_gap_minutes": 5}, expected ZERO posts and the recovery still owed.
```

**R6**
```
RED-UNDER-M: {"arm":"R6","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"WHERE NOT (t = ANY (v_hb_new_tags))","replace":"WHERE NOT (t = ANY (v_hb_new_tags)) OR t = ANY (v_owed_keys)","occurrences":1}]}
ERROR:  P0001: TEST FAILED (R6): a key failing twice again after its refused recovery made 2 post(s), returned 2, sent {"cause": "key_sync_failed", "event": "outage", "ceiling": "2 days", "subjects": ["a1b2c3d4"], "cron_name": "cron_sync", "detected_at": "2026-12-23T00:53:06.040509+02:00", "gap_minutes": 5} and wrote {"owed": [], "posts": [{"id": 29, "kind": "key_recovered", "subjects": ["a1b2c3d4"], "opened_at": "2026-11-30T09:00:00Z"}, {"id": 30, "kind": "key_outage", "subjects": ["a1b2c3d4"]}], "episode": {"keys": [], "cohort": false, "keys_opened_at": null, "cohort_opened_at": null}, "backfill_cause": null, "delivery_cause": "non_2xx", "cron_sync_cause": null, "delivery_failed": 1, "delivery_checked": 1, "delivery_unknown": 0, "backfill_gap_minutes": null, "cron_sync_gap_minutes": 5}, expected exactly one key_sync_failed outage for [a1b2c3d4].
```

**R7**
```
RED-UNDER-M: {"arm":"R7","apply":[{"kind":"edit","file":"supabase/migrations/20261222180000_ops_staleness_recovery_repost.sql","find":"LIMIT 20)\n                        ELSE ARRAY[]::TEXT[] END;\n      v_owed_keys","replace":")\n                        ELSE ARRAY[]::TEXT[] END;\n      v_owed_keys","occurrences":1}]}
ERROR:  P0001: TEST FAILED (R7): the first tick made 1 post(s), returned 1 and sent {"cause": "recovered_from_key_sync_failed", "event": "recovered", "ceiling": "2 days", "subjects": ["00000001", "00000002", "00000003", "00000004", "00000005", "00000006", "00000007", "00000008", "00000009", "0000000a", "0000000b", "0000000c", "0000000d", "0000000e", "0000000f", "00000010", "00000011", "00000012", "00000013", "00000014", "00000015", "00000016", "00000017", "00000018", "00000019"], "cron_name": "cron_sync", "detected_at": "2026-12-23T00:53:07.528363+02:00", "gap_minutes": 32513}, expected one key recovery naming exactly the 20 tags 1 to 20.
```

### Python gates

Run by the verifier on 2026-12-22 from `analytics-service/`; the lines are copied from its report.

| Gate | Neuter edit | Command | RED |
|---|---|---|---|
| second recovery | `(now - at) < _RECOVERY_REPEAT_WINDOW_S` to `(now - at) < OPS_ALERT_WINDOW_S` | `pytest tests/test_ops_alert.py -k second_recovery` | `E       assert True is False`, `1 failed, 48 deselected` |
| cadence route, recovered case | `_settle` calls `_release_window` only when `key[2] != "recovered"` | `pytest tests/test_prober_cadence_alert.py -k answers_503_when_the_page_is_not_confirmed` | `E       AssertionError: assert 503 == 200`, `1 failed, 1 passed, 24 deselected` |

GREEN after `cp` back from the byte backup, `cmp` identical, both files with `-k 'second_recovery or answers_503_when_the_page_is_not_confirmed'`: `3 passed, 72 deselected`.
