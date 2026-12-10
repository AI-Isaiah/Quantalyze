---
phase: 267
slug: provenance-every-strategy-analytics-row-carries-a-true-prove
status: secured-with-pending
asvs_level: 1
block_on: high
threats_total: 14
threats_closed: 8
threats_accepted: 2
threats_pending: 4
threats_open: 0
audited_at_head: 0cd253ae1
---

# Phase 267 Security Audit

Scope: threat registers of plans 267-01 to 267-04, checked against the phase diff
(base `5c42ff0d3` to HEAD `0cd253ae1`, paths `analytics-service/` and `TODOS.md`).
`config.json` carries no `block_on` or `asvs_level`, so the defaults apply (`block_on: high`, ASVS L1).
Evidence is code and test presence, re-run once: 13 selected arms of `tests/test_analytics_runner.py`
and `tests/test_broker_dailies.py` pass at HEAD.

## Threat verification

| Threat | Category | Sev | Disposition | Status | Evidence |
|--------|----------|-----|-------------|--------|----------|
| T-267-01 | Spoofing (data origin) | high | mitigate | CLOSED | `analytics_runner.py:1650-1654` (`_is_csv_upload` = `source == "csv"` and keyless), consumed at `:2584`; the source column is added to the strategies select at `:1625`. Tests: `test_csv_deleted_key_broker_row_omits_series_completeness` (`test_analytics_runner.py:3439`), `test_csv_composite_cascade_marker_cleared_omits_series_completeness` (`:3508`), select pinned by `_assert_identity_queries` (`:3065`). N1 and N3 RED recorded in 267-01-SUMMARY. |
| T-267-02 | Tampering (fail-open verdict) | high | mitigate | CLOSED (design amended) | The plan said "log ERROR, stamp nothing". The shipped code is stronger and still fail-closed: a read error (`analytics_runner.py:1675-1682`) or non-list payload (`:1685-1691`) raises transient `CsvMembershipReadUnavailable` (`job_failure.py:94-105`) before `_mark_computing`, so nothing is written or stamped. The stamp is `_is_csv_upload and _csv_upload_has_no_members` (`:2584`), which defaults `False` (`:1662`). Tests: `test_csv_members_read_fails_raises_transient_before_any_write` (`:3576`, asserts `sb.upserts == []` and the transient class), `test_csv_members_read_non_list_payload_raises_transient_before_any_write` (`:3616`), `test_csv_no_members_read_outside_the_csv_identity` (`:3650`). The amendment supersedes the plan's N5/N6 neuters; WR-01 is resolved in REVIEW round 2. |
| T-267-03 | Information disclosure (log lines) | low | mitigate | CLOSED, residual noted | The two ERROR lines (`analytics_runner.py:1677-1681`, `:1686-1690`) take the strategy id and `type(...).__name__` only, with no `exc_info`. Test `:3576` asserts the sentinel text absent from the log message. Residual (REVIEW IN-06, LOW): the assertion was narrowed from `caplog.text` to the message, so a future `exc_info=True` would not be caught by that arm. The code is clean today. |
| T-267-04 | DoS (genuine upload refused on a missed read) | medium | mitigate | CLOSED | `db_read_with_retry` wraps the read (`analytics_runner.py:1675`); a failure raises a transient job failure that the queue retries, and the ERROR line names the strategy. Residual per CONTEXT and REVIEW IN-08: after three exhausted attempts the row ends `failed` (loud, visible to the user), never a silent NULL `complete`. |
| T-267-05 | Tampering (owner edits own `source` / `api_key_id`) | low | accept | ACCEPTED | Disposition is in the plan register and RESEARCH Q1a/Q1b; no code change expected. Not a product path; the reachable members path is covered by the membership leg. |
| T-267-06 | Repudiation (a pin that cannot fail) | medium | mitigate | CLOSED | Three pins exist: `test_broker_dailies.py:1185`, `:1206`, `:1227`. 267-02-SUMMARY (PROOF-01 section) records RED under the full-span gap-count neuter and GREEN after a byte restore. |
| T-267-07 | Tampering (production file left neutered) | medium | mitigate | CLOSED | `broker_dailies.py` is absent from the phase diff stat (no change at HEAD). 267-02-SUMMARY records the `cmp` restore and the diff exit-code check returning 0. |
| T-267-08 | Repudiation (closed work shown open or open work deleted) | medium | mitigate | CLOSED | The `TODOS.md` diff is 12 deletions and 0 additions, removing exactly DEF-142.2-15 sub-bullets (a), (b), (c). Sub-bullets (e), (f) and the DEF-142.2-09 entry remain (267-03-SUMMARY self-check). The closing code and pins are on the branch (T-267-01, T-267-02, T-267-06 evidence). |
| T-267-09 | Information disclosure (tracked text) | low | mitigate | CLOSED | `TODOS.md` edit is deletions only. A grep of the phase directory finds no UUID and no home path. |
| T-267-10 | Tampering (wrong database) | high | mitigate | PENDING | Plan 267-04 is unexecuted (no `267-04-SUMMARY.md`; it needs the merge and a live `/health` sha). The control is specified (marker query first, own call, stop on NULL or non-PRODUCTION: 267-04-PLAN.md lines 72 and 88), but there is no run to verify. No PROD statement exists in the diff. |
| T-267-11 | Information disclosure (PROD ids in tracked text) | high | mitigate | PENDING | Plan 04's SUMMARY and CHANGELOG entry do not exist yet. Today's tracked text is clean (no UUID or home path in the phase directory). Re-check after plan 04 writes them. |
| T-267-12 | Tampering (fabricated trust claim via backfill UPDATE) | high | mitigate | PENDING | The plan forbids any `UPDATE strategy_analytics` and routes writes through `enqueue_compute_job` after a blocking checkpoint (267-04-PLAN.md line 147). No such write is in the diff. Verify the transcript at plan 04 execution. |
| T-267-13 | Repudiation (reading taken before the fix is live) | medium | mitigate | PENDING | Task 1 precondition requires the merge and a `/health` sha that contains it (267-04-PLAN.md line 79). Not yet exercised. |
| T-267-SC | Tampering (supply chain) | high | accept | ACCEPTED | The diff stat shows no `requirements*`, `package*` or lockfile change; only four Python/TODOS files plus planning docs changed. Applies to all four plans (same ID in each register). |

## Accepted risks log

- T-267-05: owner self-edit of own `strategies.source` or `api_key_id` (self-inflicted, not a product path).
- T-267-SC: no dependency added, upgraded or installed.
- `compute_jobs.last_error` carries `repr(cause)[:180]` for the membership-read failure (round-2 silent-failure-hunter MEDIUM, accepted; measured in REVIEW IN-07). Real PostgREST and httpx causes echo no key, URL, header or row value beyond the `strategy_id` already on that row. The column is operator-only (`get_user_compute_jobs` returns NULL for it; `compute_jobs` is RLS deny-all for `authenticated`; `compute_job_attempt_failures` is `service_role` only). The same suffix already exists for the other chained `WorkerJobFailure` classes (`job_worker.py:1516-1521`). Not a registered threat; recorded so the disposition is traceable.
- Plan 01's own known limit: `db_read_with_retry` may log a WARNING carrying exception text on a transient 504 or ReadTimeout before retrying (pre-existing, out of scope).

## Unregistered flags

None. The `## Threat Flags` sections of 267-02 and 267-03 say "None"; 267-01's SUMMARY carries no such section but states no surface beyond T-267-01 to T-267-04. The one new surface, the `last_error` cause text, is covered by the accepted-risks entry above.

## Pending items (not counted in `threats_open`)

T-267-10 to T-267-13 belong to plan 267-04, a post-merge PROD read that cannot run before the phase PR lands. They are procedural controls with nothing to grep, and no exposure exists until the plan runs. They are excluded from `threats_open` on that basis, which is a judgement call. Re-run this audit after 267-04 executes and check: marker answer recorded first, SUMMARY and CHANGELOG hold counts and class labels only, no `UPDATE strategy_analytics` in the transcript, `/health` sha contains the merge. If the gate must treat unexercised high-severity controls as open, `threats_open` becomes 3 (T-267-10, T-267-11, T-267-12).

## Non-blocking observations

- REVIEW IN-06: restore `assert "row-echo-sentinel" not in caplog.text` in `test_csv_members_read_fails_raises_transient_before_any_write` so the arm pins against a future `exc_info`. LOW, recorded here and not booked in `TODOS.md` per repo rule.
