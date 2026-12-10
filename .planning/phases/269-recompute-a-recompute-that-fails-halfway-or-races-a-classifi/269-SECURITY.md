---
phase: 269-recompute-a-recompute-that-fails-halfway-or-races-a-classifi
audited_at_sha: 5977e2ea8
asvs_level: 1
block_on: high
verdict: SECURED
threats_total: 42
threats_closed: 42
threats_open: 0
unregistered_flags: 0
---

# Phase 269 RECOMPUTE: Security Audit

**Verdict: SECURED.** ASVS level 1, block_on high. Every `mitigate` threat has its mitigation present in the code at HEAD `5977e2ea8`, and every `accept` threat has its reason recorded. No implementation file was edited by this audit.

Scope: the six plan threat_model registers (T-269-01 to T-269-36 plus six T-269-SC rows), `269-REVIEW.md` (round 3 clean; rls-policy-auditor and migration-reviewer clean), `269-CONTEXT.md`. Depth is ASVS L1 (the mitigation is present in the cited file). Citations are file:line at HEAD. `M` abbreviates `supabase/migrations/20261209150000_refresh_snapshot.sql`; `test` is `supabase/tests/test_refresh_snapshot_capture_restore.sql`.

## Per-threat table

### Plan 01 (migration)

| Threat | Category | Sev | Disp | Status | Evidence |
|---|---|---|---|---|---|
| T-269-01 | EoP | high | mitigate | CLOSED | M:360-368 REVOKE ALL FROM PUBLIC, anon, authenticated then GRANT EXECUTE TO service_role for both signatures, restated after the DDL; the verify block (M:~375-420) asserts service_role EXECUTE, anon and authenticated refused, PUBLIC (grantee 0) refused via aclexplode; gate arms ACL-CAPTURE (test:406, twin at :415) and ACL-RESTORE |
| T-269-02 | Tampering | high | mitigate | CLOSED | `SET search_path = public, pg_catalog` on capture (M:216) and restore (M:291); every table reference is public-qualified; the verify block raises when proconfig lacks it (M:398); ACL arms assert it (test:426) |
| T-269-03 | Info disclosure | medium | mitigate | CLOSED | M:185 ENABLE RLS (not FORCE, deliberate and checked at the catalogue), M:187 single FOR ALL USING (false) WITH CHECK (false) policy, M:199-200 REVOKE ALL from PUBLIC/anon/authenticated/service_role then GRANT SELECT to service_role only; the verify block checks exactly one policy, no anon/authenticated privileges, service_role lacks INSERT; arm TABLE |
| T-269-04 | Tampering | medium | mitigate | CLOSED | M:306-309 restore answers no_snapshot and writes nothing unless chain_job_id equals the caller id; arm NO-SNAPSHOT (test:344, twin removes the check) |
| T-269-05 | Tampering | medium | mitigate | CLOSED | M:262 ON CONFLICT DO UPDATE WHERE chain_job_id IS DISTINCT FROM EXCLUDED.chain_job_id, one statement, answers kept or captured (M:266-268); arms RETRY-KEEPS (test:319) and NEW-CHAIN (test:289) |
| T-269-06 | Tampering | medium | mitigate | CLOSED | the restore UPDATE names only data_quality_flags, metrics_json_by_basis, series_completeness, unit_segments (M:~325-330); arm RESTORE-SCOPE (test:274, twin adds computed_at = now()) |
| T-269-07 | DoS | low | mitigate | CLOSED | M:112 SET LOCAL lock_timeout = 3s; new objects only, no ALTER of an existing table (the one ALTER, M:185, is on the new table) |
| T-269-08 | DoS | low | accept | CLOSED (accepted) | reason recorded in the migration header and table comment: one row per strategy (PRIMARY KEY, M:120), ON DELETE CASCADE, about 20 KB per row |
| T-269-SC | Tampering | low | accept | CLOSED (accepted) | no dependency manifest changed in b1d96285a..HEAD (package*.json, requirements*, pyproject, Cargo: none touched) |

### Plan 02 (src/app/api/strategies/csv-finalize/route.ts)

| Threat | Category | Sev | Disp | Status | Evidence |
|---|---|---|---|---|---|
| T-269-09 | Tampering | high | mitigate | CLOSED | the fill arm awaits enqueueCsvAnalytics after the awaited classification UPDATE and before the response (route.ts:2955-2978); the worker post-done class check is the second half (job_worker.py:4150, attached :4125-4128, run by main_worker.py:1430-1441) |
| T-269-10 | Repudiation | medium | mitigate | CLOSED | a failed fill enqueue answers 503 CSV_PERSIST_FAIL (route.ts:2961-2977); the failure is captured to Sentry inside enqueueCsvAnalytics (route.ts:2105-2108, throw arm :2121-2124) |
| T-269-11 | Tampering | medium | mitigate | CLOSED | the fill branch calls only enqueueCsvAnalytics, never writeFailedStrategyAnalyticsPlaceholder; the placeholder is reached only from enqueueCsvAnalyticsAfter (route.ts:2150). Intent documented at :2938-2943 |
| T-269-12 | EoP | high | mitigate | CLOSED | unchanged ownership guards on the fill UPDATE: .eq(id, strategyId).eq(user_id, userId).is(category_id, null) with .select(id) row-count observation (route.ts:2298-2302), plus the strategies_update RLS policy. Enqueue metadata hardcodes source csv-finalize (route.ts:2084), so no request value can supply the restore marker keys |
| T-269-13 | Info disclosure | low | mitigate | CLOSED | the new 503 human_message is a fixed string with no error text, table name or id; strategy_id only in debug_context (route.ts:2962-2975); NO_STORE_HEADERS set; no-email-in-copy and no-store-coverage tests exist in src/__tests__/ |
| T-269-14 | Tampering | medium | mitigate | CLOSED | computationStatusUnmeasured still routes to refuse(...) with truthful copy (route.ts ~1695-1706); the stored-KPI case also refuses |
| T-269-SC | Tampering | low | accept | CLOSED (accepted) | no dependency manifest changed |

### Plan 03 (hop-1 capture, analytics-service/services/job_worker.py)

| Threat | Category | Sev | Disp | Status | Evidence |
|---|---|---|---|---|---|
| T-269-15 | Tampering | medium | mitigate | CLOSED | capture is keyed by job id, identical on every attempt (job_worker.py:14283, :14298-14307); the SQL keeps the first snapshot for the chain (M:262, RETRY-KEEPS) |
| T-269-16 | Tampering | medium | mitigate | CLOSED | a raising capture, a non-captured/kept answer or a non-string job id raises RefreshSnapshotCaptureUnavailable (job_worker.py:14284, :14331, :14337), a HandlerIOUnavailable subclass classified TRANSIENT (defined :4809), before the first snapshotted write; the call runs through db_execute |
| T-269-17 | Tampering | medium | mitigate | CLOSED | REFRESH_SNAPSHOT_JOB_ID_KEY is set only inside the terminal-success publish_status block, which runs under a live single-key marker (job_worker.py:14744-14756); the chain id variable is non-None only after a confirmed capture (:14341) |
| T-269-18 | DoS | low | accept | CLOSED (accepted) | deploy-window reason recorded in the migration header DEPLOY ORDER paragraph (M:49-52) and the rollback; hop 1 fails TRANSIENT until the migration lands |
| T-269-SC | Tampering | low | accept | CLOSED (accepted) | no dependency manifest changed |

### Plan 04 (hop-2 restore, job_worker.py and main_worker.py)

| Threat | Category | Sev | Disp | Status | Evidence |
|---|---|---|---|---|---|
| T-269-19 | Tampering | high | mitigate | CLOSED | hook attached only when kind is compute_analytics_from_csv, outcome FAILED, _hop2_failure_is_final (the queue rule: permanent kind or attempts >= max_attempts, fail-safe false on a bad count) and a protected chain id exists (job_worker.py:22192-22216, :22450-22459); run only in the branch where the failed mark landed (main_worker.py:1558-1568). The SQL adds a compare-and-set on computed_at that answers superseded and writes nothing when a success landed after capture (M:315-322, arm SUPERSEDED; review CR-01 closed) |
| T-269-20 | Tampering | medium | mitigate | CLOSED (see observation 1) | teardown never reaches the hook (except Exception only, main_worker.py:939, :1443). The late-55006 branch (:1551), the 55P03 branch (:1503-1538) and the P0002 branch of the first mark (:1485-1511) run no hook |
| T-269-21 | Tampering | medium | mitigate | CLOSED | _protected_refresh_chain_id requires source equal to the single-key marker, a terminal-success publish_status and a UUID chain id (job_worker.py:22157-22189); _restore_hop1_writes re-reads the live marker and restores only on MarkerLiveState.PRESENT (:22262-22290); the SQL refuses a non-owning chain (M:306-309) |
| T-269-22 | Input validation | low | mitigate | CLOSED | uuid.UUID(chain_id) validation (job_worker.py:22183-22187); passed only as a bound RPC parameter (:22295-22300); strategy_id comes from the claimed job row, not request data |
| T-269-23 | Repudiation | medium | mitigate | CLOSED | the hook runs after the failed mark landed; _run_after_final_failure catches Exception, logs ERROR with the traceback, captures to Sentry, and never alters the FAILED result (main_worker.py:930-950) |
| T-269-24 | DoS | medium | mitigate | CLOSED | except Exception around the hook, bounded by asyncio.wait_for with _POST_DISPATCH_HOOK_TIMEOUT_S (main_worker.py:474, :938); the RPC runs through db_execute (job_worker.py:22302) and the marker re-read through the module executor idiom |
| T-269-25 | Repudiation | low | accept | CLOSED (accepted) | reason recorded in the _restore_hop1_writes docstring (THE WINDOW THIS PLACEMENT LEAVES, job_worker.py:22218 onward), the 269-06 SUMMARY residual list and the runbook note |
| T-269-SC | Tampering | low | accept | CLOSED (accepted) | no dependency manifest changed |

### Plan 05 (DEBT-12 post-done check)

| Threat | Category | Sev | Disp | Status | Evidence |
|---|---|---|---|---|---|
| T-269-26 | Tampering | high | mitigate | CLOSED | _post_done_asset_class_check compares the strategy current asset_class (through periods_per_year_for_asset_class) with the persisted cash_settlement conventions value and enqueues a follow-on on mismatch (job_worker.py:4150-4263); wired via after_done (:4125-4128) |
| T-269-27 | DoS | medium | mitigate | CLOSED | the runner persists the probed periods_per_year in the cash series conventions (analytics_runner.py:2245, :2277; basis_series.py:338), so a follow-on fires only on a later fill; the queue dedupe joins an in-flight job; the follow-on source is deliberately not a refresh marker (job_worker.py:4132-4135); termination rows in test_asset_class_fill_interleaving.py |
| T-269-28 | Tampering | medium | mitigate | CLOSED | the hook runs only if not done_mark_preempted and result.after_done is not None (main_worker.py:1430) |
| T-269-29 | DoS | medium | mitigate | CLOSED | except Exception with ERROR log and Sentry capture under asyncio.wait_for and the 600 s bound (main_worker.py:1440-1458); reads and the enqueue go through db_read_with_retry (job_worker.py:4218-4258) |
| T-269-30 | Tampering | low | mitigate | CLOSED | a missing row, non-string asset_class, missing series row or bool/non-int stored value logs ERROR, captures to Sentry and returns with no enqueue (job_worker.py:4217-4252) |
| T-269-31 | Repudiation | medium | accept | CLOSED (accepted) | founder ruling 2026-12-09 recorded by name in the function docstring (NAMED RESIDUAL), characterised by test_residual_worker_death_between_done_mark_and_check (test_asset_class_fill_interleaving.py:590) and named in the 269-05 and 269-06 SUMMARY |
| T-269-SC | Tampering | low | accept | CLOSED (accepted) | no dependency manifest changed |

### Plan 06 (live test, contract pin, census, ledger)

| Threat | Category | Sev | Disp | Status | Evidence |
|---|---|---|---|---|---|
| T-269-32 | Tampering | high | mitigate | CLOSED | test_refresh_snapshot_restore_live.py connects only via connect_live_db (:61, :83) and resolve_lane_postgrest (:96); tests/live_db_dsn.py:101-112 checks the server address is loopback or lane-private plus the stock database comment before any write, :136-155 refuses a non-loopback PostgREST host, :165-176 closes the connection on a failed guard. The module reads no environment variable; rows are uuid-suffixed and cleanup deletes only own rows by id (:232-240) |
| T-269-33 | Tampering | medium | mitigate | CLOSED | tests/test_refresh_snapshot_contract.py imports _KIND_BY_BASIS (:37), strips SQL comments (:66, self-tested at :184), asserts parameter names p_strategy_id uuid, p_chain_job_id uuid (:210-215) and kind coverage (:269-273); a missing migration fails, never skips (:103) |
| T-269-34 | Repudiation | medium | mitigate | CLOSED | scripts/mutation-floors.mjs FILES_FLOOR 105 and ARMS_FLOOR 1192 with measured-value notes, WAIVED_CEILING unchanged; the ratchet test fails on a stale floor (src/__tests__/mutation-runner-floors.test.ts:805) |
| T-269-35 | Repudiation | medium | mitigate | CLOSED | residuals stated by name in 269-06-SUMMARY.md (Residuals, named, lines 184-192), the runbook note (docs/runbooks/ledger-refresh-go-live.md, diff adds the three DEBT-10 windows), the migration header (M:42-48) and the code comments. The CHANGELOG entry is written at ship time per repo rule and is not in the audited diff |
| T-269-36 | Tampering | low | mitigate | CLOSED | git diff b1d96285a..HEAD -- TODOS.md removes only the 146.2 follow-up candidate (closed by DEBT-12) and DEC-2 (closed by DEBT-10); DEC-1 is intact at TODOS.md:3027 |
| T-269-SC | Tampering | low | accept | CLOSED (accepted) | no dependency manifest changed |

## Counts

- Threat rows verified: 42 (36 numbered plus 6 T-269-SC).
- mitigate: 32, all CLOSED. accept: 10 (T-269-08, T-269-18, T-269-25, T-269-31 and six T-269-SC), all CLOSED with the reason recorded. transfer: 0.
- Open and blocking (severity high or above): 0. Open and non-blocking: 0.
- High-severity threats (T-269-01, 02, 09, 12, 19, 26, 32): all CLOSED.

## Unregistered flags

None. Every plan SUMMARY Threat Flags section reads None and names its surface as already in the register (bound-parameter service-role RPCs, the worker own reads, the fixed 503 copy). The audit found no attack surface beyond the registers.

## Observations (informational, none block)

1. T-269-20 wording drift: review WR-02 deliberately added one restore on the catch-all fallback when that fallback mark is refused with P0002 (main_worker.py:1695-1696). The plan text says P0002 never runs the hook; the P0002 branch of the first mark still does not. The fallback restore is bounded by the live marker re-read, chain-id ownership and the computed_at compare-and-set, so the worst outcome is a no-op. The register wording could be updated; no mitigation is missing.
2. The migration auto-applies to PROD on merge with no human gate (V-3). Its verify block is catalogue-only and data-independent, so it cannot refuse on TEST for lack of data. Both reviewer agents ran clean before merge.
3. The three BEFORE UPDATE triggers on strategy_analytics stay inert on restore because the UPDATE names no trigger-keyed column (M:~325-330, arm RESTORE-SCOPE).

threats_open: 0
