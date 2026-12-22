---
phase: "294"
slug: "keyremoval-disconnecting-deleting-or-reconnecting-a-key-reco"
status: secured
threats_open: 0
asvs_level: 1
register_authored_at_plan_time: true
created: "2026-12-22"
---

# Phase 294 — Security

> Audit by gsd-security-auditor (ASVS L1, block on high), 2026-12-22, at `13e16c9a3`. It read the code and ran no test, gate or database query: a cited arm or test was confirmed to exist, not to pass. PROD ACL evidence is the committed dump taken after the PR-1 apply.

Short names: **M** = `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql`, **T** = `supabase/tests/test_key_lifecycle_tombstone.sql`, **R** = `supabase/tests/test_key_lifecycle_recompute.sql`, **B** = `supabase/schema/baseline.sql`.

## Threat Register

| ID | Sev | Disposition | Status | Evidence |
|---|---|---|---|---|
| T-294-01 | high | mitigate | CLOSED | M `_enqueue_lifecycle_recompute` REVOKE from PUBLIC, anon, authenticated, service_role, plus verify block. B holds no GRANT for it. R `ACL-HELPER-*` |
| T-294-02 | high | mitigate | CLOSED | M `disconnect_`, `delete_` and `reconnect_allocator_api_key` take the target from `auth.uid()` or from a key checked against it. R `KR-OWNER`, `KR-TENANT` |
| T-294-03 | high | mitigate | CLOSED | M disconnect: REVOKE from PUBLIC and anon, `SET search_path = public, pg_temp`. R `ACL-DISCONNECT-*`, `FN-PATH-DISCONNECT` |
| T-294-04 | high | mitigate | CLOSED | M `DROP FUNCTION` then `CREATE`; the verify block reads the catalogue only and requires exactly one overload. R `FN-ONE-DISCONNECT` |
| T-294-05 | high | mitigate | CLOSED | M `_tombstone_api_key` NULLs all five secret columns; CHECK `api_keys_tombstone_has_no_credentials`. T `KD-TOMBSTONE-SHAPE`, `KD-CHECK-NO-CRED` |
| T-294-06 | high | mitigate | CLOSED | M CHECKs `..._is_departed` and `..._has_no_credentials`. B grants anon and authenticated no INSERT, UPDATE or DELETE on `api_keys`. T `KD-CHECK-DEPARTED` |
| T-294-07 | high | mitigate | CLOSED | M `sanitize_user` deletes holdings, then keys; the auth.users cascade is unchanged. T `KD-ERASURE-SANITIZE`, `KD-ERASURE-AUTH` |
| T-294-08 | high | mitigate | CLOSED | M REVOKEs and verify block for tombstone and delete. T `ACL-TOMBSTONE-*`, `ACL-DELETE-*` |
| T-294-09 | high | mitigate | CLOSED | M `REVOKE DELETE ON public.api_keys FROM authenticated, anon`; B confirms. T `ACL-TABLE-DELETE-*` |
| T-294-10 | high | mitigate | CLOSED | M `KEY_LINKED_TO_STRATEGY` is a constant, no DETAIL or HINT. T `KD-LINKED-NO-NAME` |
| T-294-11 | med | mitigate | CLOSED | M FOR SHARE and `KEY_DELETED` in both link functions, FOR UPDATE before the predicate in delete. Both triggers present in B. Two-backend order is reasoned, not measured |
| T-294-12 | med | mitigate | CLOSED | M `_api_key_feeds_strategy` REVOKE and verify; no GRANT in B |
| T-294-13 | high | mitigate | CLOSED | M `get_allocator_recompute_state`: both arms filtered by `v_uid`, empty without it. It returns **five** columns (`updated_at` added), not the registered four; no error text or metadata. R `KR-STATUS-OWNER`, `FN-STATUS-SHAPE` |
| T-294-14 | med | mitigate | CLOSED | M REVOKE from PUBLIC and anon; B agrees. R `ACL-STATUS-*` |
| T-294-15 | high | mitigate | CLOSED | M reconnect raises `KEY_DELETED` before any write; CHECK stops the race. T `KD-RECONNECT-REFUSED` |
| T-294-16 | med | mitigate | CLOSED | M ownership check in reconnect precedes the enqueue |
| T-294-17 | high | mitigate | CLOSED | M `_api_key_has_history`, used by both sweeps, tombstones instead of deleting. T `KD-SWEEP-*-HISTORY`, `KD-HISTORY-NAV`, `KD-HISTORY-KEYINPUTS`. See U1 for a different gap in the same function |
| T-294-18 | med | mitigate | CLOSED | M sweeps call `_tombstone_api_key`, which wipes the credentials |
| T-294-19 | low | mitigate | CLOSED | M REVOKE; no GRANT in B. T `ACL-HAS-HISTORY-*` |
| T-294-20 | med | mitigate | CLOSED | `RED-UNDER` annotations in T and R and floors in `scripts/mutation-floors.mjs`. Before/after counts not re-run |
| T-294-21 | med | mitigate | CLOSED | I re-derived all 8 `prod-body-ack` hashes from the pre-PR-1 snapshots (`65c49ca2f^`) with `sql-body-normalize.mjs`; all match. Census pins not re-derived |
| T-294-22 | med | mitigate | CLOSED | `down/20261221120000-rollback.sql`: one transaction, `ROLLBACK_REFUSED_TOMBSTONES_EXIST`, REVOKE/GRANT restored, closing ACL verify. Lane proof not re-run |
| T-294-23 | med | mitigate | CLOSED | `FILES_FLOOR` 111, `ARMS_FLOOR` 1378, `WAIVED_CEILING` 0. Full mutation run not re-run |
| T-294-24 | med | mitigate | CLOSED | Stamp `20261221120000` is unique and sits above `20261220150000` |
| T-294-25 | high | mitigate | CLOSED | `git show 65c49ca2f` (PR-1): no app reader under `src/`, only tests |
| T-294-26 | high | mitigate | CLOSED | B holds `GRANT SELECT` on `deleted_at` and `reconnected_at` to authenticated; the column list change is only on this unmerged stack |
| T-294-27 | high | mitigate | CLOSED | `API_KEY_USER_COLUMNS_ARR` adds two timestamps only; `sec-005-api-keys-projection.test.ts` forbids the five secret columns |
| T-294-28 | med | mitigate | CLOSED | `job_worker.py` `_lifecycle_recheck` precedes all 8 `_persist_refusal` calls and the curve upsert; redo once, then transient. The residual window after the re-read is accepted (CONTEXT C1) |
| T-294-29 | low | mitigate | CLOSED | `_lifecycle_watermark` yields one timestamp |
| T-294-30 | med | mitigate | CLOSED | `_lifecycle_state` collapses `sync_status`; `test_lifecycle_sync_churn_between_working_states_does_not_recompose` |
| T-294-31 | high | mitigate | CLOSED | The only two callers of `readRecomputeState` (`profile/page.tsx`, `getMyAllocationDashboard`) pass the `createClient()` request client. The latter also asserts `authUser.id === userId` |
| T-294-32 | med | mitigate | CLOSED | `readRecomputeState` returns null on any failure; `buildRecomputeNotes` is skipped |
| T-294-33 | med | mitigate | CLOSED | rotate-secret 409 on `deleted_at` before limiter and seam; `persistRotatedMt5Secret` `.is("deleted_at", null)`; CHECK backstop |
| T-294-34 | med | mitigate | CLOSED | `key-feeds-sql-parity.test.ts` reads T's PARITY-TABLE |
| T-294-35 | low | mitigate | CLOSED | `API_KEYS_REDACTED_COLUMNS` still lists all five |
| T-294-36 | low | mitigate | CLOSED | `RecomputeNote` passes `{label}` segments to `DegradeLine`; rendered as React text |
| T-294-37 | med | mitigate | CLOSED | `RecomputeNote` computes no rule; `buildRecomputeNotes` uses the watermark |
| T-294-38 | med | mitigate | CLOSED | `strategyLinkedRefusal` reads `KeyFeed.name` only; `compositeFeedFromRow` nulls id, name and status on owner mismatch or dangling embed |
| T-294-39 | med | mitigate | CLOSED | Old copy is absent from the manager; negative assertions in its test |
| T-294-40 | low | mitigate | CLOSED | `handleDeleteKey` sends one RPC with `p_history_inclusion`; tests pin both values |
| T-294-41 | med | mitigate | CLOSED | `ProfilePage` calls `readRecomputeState(supabase)` with the request client |
| T-294-42 | low | mitigate | CLOSED | Disconnected row renders no buttons when `deleted`; `ApiKeyManager` filters tombstones out |
| T-294-43 | low | accept | CLOSED (holds) | `getAdmin()` and `getCleanupAdmin()` both sit behind `assertNotProductionSupabaseUrl` |
| T-294-SC | low | accept | CLOSED (holds) | No dependency file changes; PR-1 changed only the `package.json` version |

## Accepted Risks

| Threat | Rationale |
|---|---|
| T-294-43 | The e2e seeding clients sit behind `assertNotProductionSupabaseUrl`, which throws before any write. |
| T-294-SC | The phase installs and upgrades no package. |
| T-294-28, residual window | A removal that commits in the milliseconds between the worker's last re-read and its write is saved over once; the recompute that removal queued corrects it (CONTEXT [C1]). |

## Outside the register

- **U1, medium, owner-only: the single-key draft sweep did not look at holdings.** A key with holdings is kept when a draft on it is discarded: migration `20261222010000` (#1573) and a check in the draft route (#1569).
- **U2, the recompute after a draft sweep; U3, the returns-day read in the removal dialog:** no finding.
- **U4:** SUMMARYs 09 and 11 to 15 have no Threat Flags section. Read that as absent, not as none.

## Not verified

- Two-backend races, which the migration marks as reasoned.
- Not every Python `api_keys` update site was read one by one.

## Audit Trail

| Date | Threats | Closed | Open | Run by |
|---|---|---|---|---|
| 2026-12-22 | 44 | 44 | 0 | gsd-security-auditor |
