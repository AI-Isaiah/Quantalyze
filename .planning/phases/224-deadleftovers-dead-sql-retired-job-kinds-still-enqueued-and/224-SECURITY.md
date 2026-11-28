---
phase: 224
slug: deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
status: secured
verdict: SECURED
asvs_level: 1
block_on: high
threats_total: 34
threats_closed: 34
threats_open: 0
audited_head: 5e8b5941c
audited_on: 2026-11-28
---

# Phase 224 DEADLEFTOVERS: Security Verification

Verdict: **SECURED**. `threats_open: 0`. ASVS L1 (mitigation present in the cited file), block on high. No database access: every catalogue claim was checked against the migration text, the gate files and the tracked baseline, never against a live database.

PR-1 is merged on main as `9012cfb2` and is an ancestor of the audited HEAD. PR-2 is the migration `20261128210000_deadleftovers_drop.sql`, its rollback and its gates, on this branch.

## Conditions the orchestrator still owns (not code, not counted as open)

Four threats have a mitigation that is a procedure in plan 10 Task 3, a blocking checkpoint that has not run yet (the SUMMARY lists every reading as "pending"). Their code-side half is verified below. These are merge-time obligations, and they stay obligations after this verdict:

1. T-224-25 and T-224-27: re-take census Q5, Q6 and Q8 on PROD (marker query first) immediately before merge.
2. T-224-33 and T-224-32: VAC-04 on the PR head must print PROD's hash for `first_hop_enqueue_sweep/0` equal to `5cc6183b...ebf905`. A different hash means HALT, never a re-ack. After apply, read the TEST and PROD sweep body, ACL and 0 rows equal to the old sentence.
3. T-224-26: the merge is the only push. `supabase db push`, `db reset --linked`, `--project-ref` and `--db-url` stay forbidden from this PROD-linked checkout.
4. Both reviewers (migration-reviewer, rls-policy-auditor) must be clean before merge (T-224-18).

## Threat Verification

| Threat ID | Category | Severity | Disposition | Status | Evidence |
|-----------|----------|----------|-------------|--------|----------|
| T-224-01 | DoS | high | mitigate | CLOSED | No production Python or TS names a dropped object: `git grep` of the six names plus `trade_read_store`, `report_orphaned_capped` over `analytics-service`, `src`, `scripts`, `.github` hits only removal pins and lineage comments (`route.ts:88` is a comment). `analytics-service/tests/test_legacy_table_not_named.py:39-50` carries the `DROPPED_OBJECTS` pin (six Phase 224 names), with liveness asserts (`:104-110`). `services/trade_read_store.py` is gone (`test_legacy_allocator_jobs_retired.py:214-220` pins it). PR-1 SHA `9012cfb2` has Vercel and Railway (`quantalyze-analytics`) statuses `success` on the GitHub status API. |
| T-224-02 | DoS | medium | mitigate | CLOSED | `services/job_worker.py:20863-20866`: both retired kinds still route to `run_retired_allocator_equity_job`; `:20829` reads `TIMEOUT_PER_KIND.get(kind, 5 * 60)`. |
| T-224-03 | Repudiation | low | mitigate | CLOSED | The pin is a live scan (`test_legacy_table_not_named.py:104-110`). RED readings recorded in the 224-01 SUMMARY. |
| T-224-04 | DoS | medium | mitigate | CLOSED | Static check at HEAD: every `from services.X import name` and every `module.attr` in `walletoffset_probe.py`, `derivegaps_probe.py` and `okx_chain_record.py` resolves to a definition in the current `services/` source (0 missing). `okx_bills_chain.py` and `okx_opening_balance.py` still exist. |
| T-224-05 | Tampering | low | mitigate | CLOSED | `analytics-service/tests/fixtures/holding_price_gap_cases.json` exists; the TS parity test reads it (`src/lib/holding-price-gap.parity.test.ts:41`). |
| T-224-06 | DoS | high | mitigate | CLOSED | `API_KEY_USER_COLUMNS` no longer names either column: `src/lib/sec-005-api-keys-projection.test.ts:163-178` asserts it and passed at HEAD (vitest, 4 files, 44 passed). PR-1 is live per the deploy statuses above. |
| T-224-07 | Info disclosure | low | accept | CLOSED | Accepted risk, logged below. The change only removes two columns from a projection already gated by column grants. |
| T-224-08 | Tampering | low | mitigate | CLOSED | `src/lib/types.ts:1441` keeps `.strict()` on `ApiKeyRowSchema`; neither field remains in the schema. |
| T-224-09 | Tampering | medium | mitigate | CLOSED | The conservation suite stays: `live-holdings-summary.test.ts:986` ("conservation over generated books"), `:1135` row conservation. Neuter, restore and RED/GREEN recorded in the 224-04 SUMMARY. |
| T-224-10 | Tampering | low | mitigate | CLOSED | `src/__tests__/database-types-functions-have-schema-files.test.ts` asserts every declared function has a schema file. It passed at HEAD, and `create_allocator_connected_strategy`, `get_admin_compute_jobs` and the backfill are no longer declared (0 hits in `database.types.ts`). |
| T-224-11 | Repudiation | low | mitigate | CLOSED | Same file: marker-found assert (`:52-54`) and `MIN_DECLARED = 80` (`:27`, `:58`). |
| T-224-12 | Repudiation | medium | mitigate | CLOSED | Per-arm RED/GREEN lines recorded in the 224-06 SUMMARY (four files, every arm "RED (identity ok)"). At HEAD `node scripts/mutation-runner/run.mjs --parse-only` reads `arms 0/1128/0`, 102 annotated files, and the 3 floor/parser vitest files pass (262 tests). |
| T-224-13 | DoS | medium | mitigate | CLOSED | No `supabase/tests` file or pg-lane fixture still inserts the retired kind. The only remaining `'compute_analytics'` hits are the `test_enqueue_internal_destrict.sql:499` guard regex and a RED twin in `test_okx_archive_rebuild.sql:157`. No test references the dropped columns, tables or function except as lineage comments or the new D-arms. |
| T-224-14 | DoS | low | mitigate | CLOSED | `widget-data.ts:125` is `z.literal("derived").optional()`. `EquityChart.tsx:2631-2635` wraps the widget with `onInvalid: "empty"`, so an invalid payload renders the empty state. |
| T-224-15 | Repudiation | medium | mitigate | CLOSED | `EquityChart.tsx:2243` renders the line only when `equityCurveSource === "derived"`. `equity-curve.equitydailypoints.test.tsx:227-242` asserts `equity-provenance` is absent for no source and for an absent field. |
| T-224-16 | DoS | high | mitigate | CLOSED | Migration: `SET LOCAL lock_timeout = '3s'`; no `CASCADE` in any non-comment line (grep: 0); `ADD CONSTRAINT` is validating, so it refuses on any retired-kind row; the apply ends in a catalogue-only `$verify$` block that raises on any surviving object. Rollback file `supabase/migrations/down/20261128210000-rollback.sql` restores every dropped object and both CHECKs (lane-tested per the 224-08 SUMMARY). Two-PR order evidenced by the PR-1 deploy statuses; the census (`224-PR2-CENSUS.md`) shows no live reference on TEST or PROD. |
| T-224-17 | Info disclosure | medium | mitigate | CLOSED | `DROP FUNCTION public.get_admin_compute_jobs(integer, integer, text, text, text)`; the census Q1 shows exactly that signature on both databases and no other overload. `$verify$` counts overloads by name (raises if nonzero); gate arm D1 bites under a twin. The admin route reads `compute_jobs_admin` behind `isAdminUser` (`route.ts:23`, `:101`). |
| T-224-18 | EoP | low | mitigate | CLOSED | `ALTER TABLE api_keys DROP COLUMN` takes the column grants with it. `$verify$` raises if `information_schema.column_privileges` still lists either name. Gate arm D5 pins it (twin present). The rls-policy-auditor run is a pre-merge condition (see above). |
| T-224-19 | Tampering | high | mitigate | CLOSED | Both CHECKs diffed against `20261026120000_okx_archive_rebuild.sql`. The kind list differs only by the removal of `'compute_analytics'`. The coherence CHECK differs only by the same token, and every other arm is identical (`derive_broker_dailies` api_key, `derive_allocator_equity`, `okx_archive_rebuild`, both Phase 176 kinds, `process_key_long`). No later migration touches either constraint (newest is `20261026120000`). `$verify$` asserts each surviving kind and arm, and the M3 fix made the `derive_broker_dailies` arm check exact (`position(... IN v_coherence)`). Gate arms K1 to K3 carry twins. |
| T-224-20 | Repudiation | medium | mitigate | CLOSED | 0 `DELETE FROM compute_job_kinds` in the migration. Gate arm K4 (`test_deadleftovers_drop.sql`) pins the kept row, with a twin that deletes it. `node scripts/extract-reference-inserts.mjs --audit` at HEAD: `audit OK` and `audit C5 OK ... 0 unaccounted`. |
| T-224-21 | Info disclosure | medium | mitigate | CLOSED | `224-PR2-CENSUS.md` holds only marker words, counts, function names and signatures; no host, ref, key or command text. |
| T-224-29 | Repudiation | medium | mitigate | CLOSED | The sweep body's `c_named_state_copy` literal reads "...or use the contact form if this persists." `$verify$` raises on `ILIKE '%contact support%'` (comment-stripped body) and on a missing exact sentence. Gate arms C1 and C2 carry twins. `TODOS.md` has no `contact support` hit. |
| T-224-30 | Tampering | medium | mitigate | CLOSED | The UPDATE (inside `DO $int01$`) sets a literal and filters `WHERE computation_error = <full old sentence>`; no data read in the verify block (`lint-migration-data-dependence`: `83 refusal(s), 83 allowlisted, 0 NEW` at HEAD). Arm C3 seeds a matched row and a near-miss and has a twin. Trigger effects are stated in the migration header. Known limit (from the fix report): C3 runs a byte copy of the statement, so a typo only in the migration's copy is caught by the `INT-01: % row(s)` NOTICE, not by the gate. Not a threat-mitigation gap. |
| T-224-31 | EoP | high | mitigate | CLOSED | Body diffed against `20261124120400_first_hop_enqueue_sweep.sql`: the only differences are `CREATE` vs `CREATE OR REPLACE` and the one sentence. SECURITY DEFINER and `SET search_path = public, pg_catalog` are in the definition; `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role` is re-issued after it. `$verify$` asserts exactly one overload, SECURITY DEFINER, `search_path=public,pg_catalog` by value, owner exempt from row security, EXECUTE held by the owner alone (`aclexplode`), and the Phase 227 COMMENT survives. Existing arm H14 (`test_first_hop_enqueue_sweep.sql:845-880`) asserts owner-only EXECUTE and SECURITY DEFINER with the pinned path, with a twin. |
| T-224-32 | Tampering | medium | mitigate | CLOSED (merge-time VAC-04 pending) | The `prod-body-ack: 5cc6183b61dc6dea57aae1cf10d6694e74f5c257c23e8c2438b35a2951ebf905` pragma is present at the top of the migration. Re-run at HEAD: `node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/first_hop_enqueue_sweep.sql supabase/schema/baseline.sql` prints `DRIFT first_hop_enqueue_sweep 0 43a75596...d5c 5cc6183b...ebf905 2`: the baseline hash equals the pragma and exactly 2 normalized lines differ. The binding check, VAC-04 on the PR, has not been read yet (see conditions). |
| T-224-22 | Repudiation | medium | mitigate | CLOSED | `scripts/mutation-floors.mjs`: `FILES_FLOOR = 102`, `ARMS_FLOOR = 1128`, `WAIVED_CEILING = 0`. `--parse-only` at HEAD prints `coverage: files 102/129`, `arms: 0/1128/0`, so the floors equal the annotated counts. The fixer's final full run printed `arms: 1128/1128/0`, `biting: 1128`, `lane-invocations: 1128`. The LOWERED comments name each move, and the review round 2 verified the nine lifted arms (WR-01). `mutation-runner-floors`, `mutation-annotation-parser` and `gate-family-meta` pass at HEAD. |
| T-224-23 | Tampering | medium | mitigate | CLOSED | `test_compute_analytics_kind_retired.sql:20` matches the quoted literal, and `:94-109` asserts `'compute_analytics_from_csv'` is still named in each CHECK clause. `$verify$` uses the same quoted-literal check. |
| T-224-24 | DoS | low | mitigate | CLOSED | `node scripts/check-workflow-size.mjs` at HEAD: `OK ... largest ci.yml at 406544 bytes` (ceiling 460800). |
| T-224-25 | DoS | high | mitigate | CLOSED | PR-1 merge SHA `9012cfb2` has Vercel `success` and Railway `quantalyze-analytics` and `quantalyze-analytics-backfill` `success` on the GitHub commit status API at audit time. Plan 10 Task 3 makes this pre-merge step (1) and blocks the merge on it. |
| T-224-26 | Tampering | high | mitigate | CLOSED (procedural) | Plan 10 Task 3 (line 143) forbids `supabase db push`, `db reset --linked`, `--project-ref` and `--db-url`; the SUMMARY records that no executor touched PROD or TEST, and the migration is applied only by `supabase-migrate.yml` on merge. No code can prove an absence of a human CLI push, so this holds as long as the checkpoint is followed. |
| T-224-27 | DoS | medium | mitigate | CLOSED | Code half: the validating `ADD CONSTRAINT` refuses on any retired-kind row, and a failed TEST apply blocks the PROD apply. The immediate pre-merge re-take of Q5 is a merge-time condition (above). Census at 2026-11-28: Q5 = 0 total, 0 non-terminal, 0 days in 90, on both. |
| T-224-28 | Repudiation | low | mitigate | CLOSED | `git grep -nE '169-DEAD-ADMIN-JOBS-RPC\|176-INERT-LEFTOVERS\|176-RECONSTRUCT-CAP-MARKER-INERT\|164\.5-STALE-GENERATED-TYPES\|222-FIRST-HOP-SWEEP-CONTACT-SUPPORT' -- . ':!.planning' ':!CHANGELOG.md'` at HEAD: no output, exit 1. |
| T-224-33 | Tampering | medium | mitigate | CLOSED (post-merge reads pending) | Pre-merge half verified under T-224-32. The migration's own `$verify$` runs the same body, ACL and sentence checks on the unattended TEST and PROD apply, and aborts on a violation. The independent post-merge catalogue reads stay a condition. |
| T-224-SC (plans 01-10) | Tampering | high | accept | CLOSED | Accepted, logged below. `git diff` of `package.json` against the PR-1 base shows only the version line moved by merges of main; no lockfile or requirements file changed on the branch. |

(T-224-SC is declared in all ten plans with the same text and is counted once: 33 numbered threats plus T-224-SC, 34 ids. All 34 resolve; 33 are mitigate or accept with evidence, T-224-07 and T-224-SC are accepted.)

## Accepted Risks Log

| Threat ID | Risk | Rationale | Owner |
|-----------|------|-----------|-------|
| T-224-07 | The owner projection changes shape. | It only removes two columns from a projection already gated by column grants; no new data is exposed. | founder |
| T-224-SC | npm and pip supply chain. | No package is installed, upgraded or removed in any plan; dependencies are linked from the main checkout. Verified: no dependency file changed on the branch beyond the version line. | founder |

## Unregistered Flags

None. Every plan SUMMARY's `## Threat Flags` reads "None" or maps to a registered id (T-224-01, 02, 14, 15).

## Non-blocking observations

- 224-REVIEW-PR2 round 2: no MEDIUM or higher; 14 LOW/INFO recorded in the review only, per repo rule.
- The fix report's limit on arm C3 (copy-of-statement) is real but is covered by the migration's own NOTICE and the verify block; recorded, not a threat.
- `supabase/schema/baseline.sql` still carries the dropped objects until the bot re-dump after the PROD apply; `baseline-content-drift-check.mjs` reports the one expected `first_hop_enqueue_sweep/0` finding until then.

**threats_open:** 0
