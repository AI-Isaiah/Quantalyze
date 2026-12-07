---
phase: 266
slug: keyaheadcap
status: secured
verdict: SECURED
asvs_level: 1
block_on: high
threats_total: 13
threats_closed: 13
threats_open: 0
threats_open_nonblocking: 0
audited_at_sha: HEAD of gsd/phase-266-keyaheadcap
audited_on: 2026-12-06
---

# Phase 266 KEYAHEADCAP - Security verification

Method: each declared mitigation was looked for in the implemented diff (`git diff d7302f814..HEAD -- . ':!.planning'`), not in the SUMMARY prose. ASVS level 1, so the check is "mitigation present in the cited file", plus a placement check where the plan states one. No lane, Docker, TEST or PROD access was used. Behavioural claims (twin arms, lane runs) rest on the SUMMARY logs plus re-runs that were possible on the host (the two Python test files, the data-dependence linter, `sql-body-normalize`).

## Threat verification

| Threat ID | Category | Severity | Disposition | Status | Evidence |
|-----------|----------|----------|-------------|--------|----------|
| T-266-01 | Elevation of privilege | high | mitigate | CLOSED | `supabase/migrations/20261206103400_ledger_fanout_key_ahead_releases_cap.sql`: `SECURITY DEFINER` :233, `SET search_path = public, pg_catalog` :234, `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role` :1041-1042 with no GRANT. New read is schema-qualified `public.csv_daily_returns` :644 and :939. STEP 2 checks carried: zero args :1221, definer :1229, pinned path :1235, owner BYPASSRLS/superuser :1256, owner-only grantees via aclexplode :1406. Rollback keeps the same hygiene (`down/20261206103400-rollback.sql` :50-51, :848). Python pins `test_declaration_pins_search_path` and `test_execute_is_revoked_from_the_browser_reachable_roles` (`analytics-service/tests/test_ledger_refresh_gates.py` :2051, :2073) follow the `_FANOUT_MIGRATION_NAME` pointer to the new file; `pytest tests/test_ledger_refresh_gates.py` re-run: 37 passed. |
| T-266-02 | Denial of service | medium | mitigate | CLOSED | Per-venue cap `c.venue_rank <= 2` and `LIMIT 4` unchanged (:716, :718); 20-hour/7-day `CASE` window, failed-attempt cooldown and `cj2` in-flight guard retained; the new conjunct (:644) is a `NOT EXISTS` inside the existing 7-day OR-group, so it only narrows that branch. KA2 (idle key keeps the cap) present in `supabase/tests/test_ledger_refresh_fanout.sql` :3313. |
| T-266-03 | Denial of service | high | mitigate | CLOSED | New STEP 2 check 13 (:1434) searches `pg_get_functiondef` text via `position()` only, no table read. `node scripts/lint-migration-data-dependence.mjs` re-run: `83 refusal(s), 83 allowlisted, 0 NEW`. |
| T-266-04 | Repudiation | medium | mitigate | CLOSED | Identical conjunct in the skip-count statement, migration :939. Arm SK5 with twin (nth 2 of 2) in the gate, :3343. |
| T-266-05 | Tampering | medium | mitigate | CLOSED | Needle concatenated: `'FROM public.' \|\| 'csv_daily_returns r'` (:1195). KA1/KA2/SK5 twins edit only `r.date > lrs.last_return_date` (the date comparison), never the table token (:3289, :3313, :3343). Floor moved 1167 to 1170 (`scripts/mutation-floors.mjs`), dated line present. Subset run 50/50/0 biting 50 and the two STEP 2 scratch-copy refusals are recorded in `266-01-SUMMARY.md` (:128-146); lane runs not re-executed here. |
| T-266-06 | Repudiation | medium | mitigate | CLOSED (residual owned by orchestrator) | `prod-body-ack: 89213e64...73ce` at migration :120. Independently re-measured: `sql-body-normalize.mjs --diff-bodies` on the pre-change snapshot (`git show d7302f814:supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql`) prints that exact hash (MATCH). The snapshot was regenerated in commit 94bf75bc6 after the ack was measured. Ship-time residual (VAC-04 on the PR must report the same PROD hash; if not, fold PROD's difference in, never edit the pragma) cannot be checked pre-PR and is the orchestrator's. |
| T-266-07 | Tampering | medium | mitigate | CLOSED (residual owned by orchestrator) | Stamp 20261206103400 is above origin/main's newest migration (20261202160000, after `git fetch`). No remote branch (597 refs) carries a file with this stamp. Backdating is refused by migration-policy at PR time. Ship-time re-check against main is the orchestrator's (the SUMMARY lists every file carrying the stamp for a mechanical rename). |
| T-266-08 | Information disclosure | low | accept | ACCEPTED | Read is a boolean `NOT EXISTS` (:644, :939); no RETURN value, RAISE text or log line carries row data (STEP 2 RAISEs name only the function and catalogue facts). Skip and failure rows carry strategy ids in metadata only (T-161.1-10), unchanged. See accepted-risks log. |
| T-266-09 | Denial of service | low | mitigate | CLOSED | `analytics-service/services/job_worker.py`: helper still gated on `last_end >= per_key_end: continue` (:5598), in-flight guard (`_LINKED_RECOMPUTE_INFLIGHT_STATUSES`, :5607), 20-hour cooldown and 7-day marks-paused window (:5636, constants :5484-5485), per-call `_LINKED_RECOMPUTE_TIMEOUT_S = 30.0` unchanged (:5501, used :12679, :13071). Helper test file re-run: 32 passed; N2 and N3 neuter results recorded in `266-02-SUMMARY.md` :91-92. |
| T-266-10 | Tampering | medium | mitigate | CLOSED | `git diff` of `job_worker.py` shows removal confined to the `series_behind`/`completed_kinds` no-advance arm, the `stale_reason` select/read, and comment text. Marks-paused `weekly = (...)` arm, `cutoff`/attempt-kind read, in-flight guard and all constants are intact (:5484-5501, :5632-5636). Tests renamed to `..._runs_ahead_is_not_held_by_a_completed_refresh_inside_the_week` and `..._still_held_by_the_20_hour_cooldown_and_by_paused_marks`, which pins marks-paused with the series-behind condition together. |
| T-266-11 | Repudiation | low | accept | ACCEPTED | Plan disposition: CONTEXT Deferred Ideas, no new log line; revisit only if a review rates it MEDIUM or higher. `266-REVIEW.md` records 0 MEDIUM+ (LOW 5, INFO 3). |
| T-266-SC (plan 01) | Tampering | low | accept | ACCEPTED | No dependency manifest in the diff (`package.json`, lockfiles, `requirements*` untouched; 15 files changed, none a manifest). |
| T-266-SC (plan 02) | Tampering | low | accept | ACCEPTED | Same diff; plan 02 touches only `job_worker.py` and one test file. |

## Accepted risks log

| ID | Risk | Rationale | Owner / review trigger |
|----|------|-----------|------------------------|
| T-266-08 | The SECURITY DEFINER fan-out reads `public.csv_daily_returns` across tenants. | Result is a boolean that only selects candidates; the owner is exempt from RLS on that table (enabled, not FORCE; rls-policy-auditor CLEAN); nothing returned or logged carries row data. | Revisit if the read is ever projected into a return value, RAISE text or metadata. |
| T-266-11 | A skip inside the weekly window leaves no log line. | Deferred by CONTEXT; no new instrument. | Raise only if a review finds it MEDIUM or higher. |
| T-266-SC | Supply chain. | No package installed or changed. | n/a |

## Unregistered flags

None. Both SUMMARY `## Threat Flags` sections state "None" or map to T-266-01/08/09/10. Diff review found no new endpoint, auth path, grant, RLS change or file access.

## Orchestrator-owned items at ship (not open threats)

1. T-266-06: confirm VAC-04 on the PR reports PROD hash `89213e64d9a7498e9c512407500072ba1105080231b66ce068540ea4ed3473ce`; otherwise fold PROD's difference in rather than editing the pragma.
2. T-266-07: re-check the stamp against origin/main and open PRs immediately before ship; rename mechanically if main moved past it.
3. Expected until the post-apply re-dump PR: `baseline-content-drift` DRIFT and VAC-08 absence for this function.

## Verdict

SECURED. 13/13 register rows resolved (9 mitigate CLOSED, 4 accept documented), 0 open.

**threats_open:** 0
