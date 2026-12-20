---
phase: 297-dollarread
plan: 05
subsystem: database
tags: [prod-reading, close-out, supabase-migrate, bookkeeping]
requires:
  - phase: 297-04
    provides: "PR-1 #1544 opened and reviewed (migration-reviewer and rls-policy-auditor clean)"
provides:
  - "the PROD-READING-PR1 line plan 11's pre-open task greps"
  - "merge SHA, supabase-migrate conclusion and main's CI reading for PR-1"
affects: [297-11]
tech-stack:
  added: []
  patterns: ["PROD posture read back through the MCP after apply, booleans only"]
key-files:
  created: []
  modified: []
key-decisions:
  - "PR number parsed as 1544; the plan's tr -dc '0-9' extraction yields 11544 (see Deviations)"
requirements-completed: []
status: complete
completed: 2026-12-20
commits: 1
plan_head_before: 65dfcfd4ef3cae2da45b56f04eb10d75b360303c
plan_head_after: the commit that carries this file
actuals:
  tokens: 6000
  tasks: 2
  commits: 1
---

# Phase 297 Plan 05: PR-1 close-out Summary

PR-1 (#1544) is merged and applied to TEST then PROD, and the PROD catalogue reading matches the locked contract in every value. No repo source file changed; this plan is bookkeeping only.

## Task 1: tracer, PR-1 reached PROD and the posture is the locked contract

- Reviewer verdicts recorded in `297-04-SUMMARY.md` before the merge (SC-3): `REVIEW: migration-reviewer clean`, `REVIEW: rls-policy-auditor clean`.
- PR-1: #1544, state MERGED, merge SHA `2b326b45dd35a96b52db54982827934f015819fa` (v0.133.161.6).
- `Supabase Migrate` (`supabase-migrate.yml`) on that SHA: **success** (apply-test then the PROD apply).
- PROD reading, taken by the orchestrator through the Supabase MCP on 2026-12-20 (this executor had no MCP and made no PROD or TEST connection). Marker query, run first and alone:
  `⛔ PRODUCTION — real customer data. No seeds, no fixtures, no DELETE without a scoped id.`
- Posture query, one row: ledger tip 20261220120000 with one ledger row; exactly one overload `read_strategy_dollar_figures(uuid[])`; SECURITY DEFINER; STABLE; `search_path=public, pg_temp`; result `TABLE(strategy_id uuid, aum numeric, trade_metrics jsonb, volume_metrics jsonb, exposure_metrics jsonb)`; EXECUTE true for authenticated and service_role, false for anon and PUBLIC; authenticated table-level SELECT held on both `strategies` and `strategy_analytics` (PR-1 changed no grant).

Recorded line, verbatim as written to `PROD_READING_FILE` (`/tmp/claude-501/s/552213121432/scratchpad/prod-reading-pr1.txt`):

PROD-READING-PR1: overloads=1 secdef=t stable=t path=t shape=t anon=f auth=t svc=t ledger=t auth_table_select=t,t

The plan's second verify (`grep -axF` of that exact line in `$PROD_READING_FILE`) exits 0.

## Task 2: main's CI after the merge, and the re-dump note

Workflow runs bound to head SHA `2b326b45dd35a96b52db54982827934f015819fa`: **6 runs, none failed, cancelled or timed out.**

| Run | Conclusion | Note |
|---|---|---|
| CI | success | attempt 2: `frontend-live-db-lane` failed once on a runner docker-port infrastructure error and was rerun (known-flake rule: one failed-job rerun) |
| Supabase Migrate | success | apply-test and PROD apply |
| SQL Function Snapshot - Drift Gate | success | |
| Contracts | success | |
| Workflow size | success | |
| SQL mutation nightly (full corpus) | success | schedule event, also bound to this SHA |

Re-dump: the automated baseline re-dump landed as `6b01b90c9` (v0.133.161.7) and carries the migration. Its `NAME_SET_RATCHET` row was not deleted by the bot, so the orchestrator opened PR #1545 (v0.133.161.8) to delete it. **That row's deletion is owned by #1545, not by this plan.** Until the re-dump landed, `baseline-content-drift` listed the function as `awaiting-redump`; a re-dump regenerates `supabase/schema/baseline-carried-migrations.txt` in the same commit.

For the handback: PR-2 may now be opened for merge once plan 11 is complete (plan 11's pre-open task greps the `PROD-READING-PR1:` line above).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] PR-number extraction in the plan's verify commands**
- **Found during:** Task 1 verify
- **Issue:** `grep -aoE 'PR-1: #[0-9]+' ... | tr -dc '0-9'` keeps the "1" of "PR-1", giving 11544, so `gh pr view` could not resolve the PR.
- **Fix:** used 1544 (the number after `#`) for the same `gh` checks. No repo file changed; plan 11, if it reuses that extraction, should strip to the digits after `#`.
- **Commit:** none (verify-command only)

**Other:** the PROD reading was supplied by the orchestrator (the executor has no Supabase MCP), as the dispatch prompt directed. Not a plan deviation in substance, recorded for traceability.

## Known Stubs

None.

## Threat Flags

None. T-297-18 mitigated by the exact-form PROD reading; T-297-19 cleared by this plan's line existing; T-297-20 respected (booleans, counts and the ledger version only, no ids or values).

## Self-Check: PASSED

- `297-04-SUMMARY.md` carries both REVIEW lines and `PR-1: #1544`; PR #1544 is MERGED.
- Supabase Migrate on the merge SHA: success; 6 runs bound to the SHA, 0 bad.
- `PROD-READING-PR1` line matches the locked form (grep -axF exit 0).
- STATE.md and ROADMAP.md untouched; nothing pushed.
