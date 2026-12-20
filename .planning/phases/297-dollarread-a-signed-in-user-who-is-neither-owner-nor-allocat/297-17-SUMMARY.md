---
phase: 297-dollarread
plan: 17
subsystem: release
tags: [pr-3, prod-apply, acl, sentry, redump]
requires: ["297-16"]
provides: ["PR-3 applied to TEST then PROD; authenticated refused the four dollar-valued columns on PROD"]
affects: []
key-files:
  created: []
  modified: []
key-decisions:
  - "Taken by the orchestrator inline: the readings need the Supabase MCP and the Sentry tools, which executors do not have."
  - "The picked stamp is 20261220150000 (297-13), not the provisional 20261222120000 the plan text names."
requirements-completed: ["DOLLAR-01"]
duration: 30min
completed: 2026-12-20
---

# Phase 297 Plan 17: PR-3 post-apply Summary

**PR-3 (#1551) applied to shared TEST and then PROD. On PROD, `authenticated` holds no table-level SELECT on either table and is refused the four dollar-valued columns, while every other column, its writes, service_role, anon's 285.1 shape and the gated read are as designed. No 42501 has reached Sentry since the apply.**

## Task 1: the apply and the PROD reading

- PR-3 merge SHA: 6623ed96eb1c1c7c4224d323799e1a288b0d45d5 (merged 2026-12-20T15:58:55Z).
- Supabase Migrate run `50647184332`: `success`. Jobs: plan success, apply-test success (15:59:46Z), apply-test-verdict success, prod-credential-divergence-verdict success, apply success (16:01:13Z), redump-dump success, redump-push success. apply-test passing also settles the one pre-merge gap: shared TEST's grant shape let the migration's self-checks pass.
- TODOS rule (b) on the merge commit: `TODOS.md` at `6623ed96` does not name `[285.1-AUTHENTICATED-DOLLAR-READ]`; the CHANGELOG lines the merge adds name it (2). PASS.
- Marker query (MCP) answered PRODUCTION.
- PROD-READING-PR3: auth4=f,f,f,f auth_table=f,f auth_other=t,t auth_write=t svc4=t anon4=f,f,f,f anon_d02=t fn_auth=t fn_anon=f ledger=t

## Task 2: post-apply signals

- Sentry since apply: none
- Searched the errors dataset over the hour after the 16:01Z apply for `42501`, `"permission denied for"` and `op:readViewerAum`: 0 events each, and 0 error events of any kind in that window (the same tool returned unrelated events over 24 h earlier the same day, so the search works).
- main's runs on the merge SHA: 5, all `success`: Supabase Migrate `50647184332`, CI `50647184315`, SQL Function Snapshot Drift Gate `50647184324`, Contracts `50647184358`, Workflow size `50647184280`.
- Re-dump: the pre-authorized baseline re-dump was composed and pushed straight to main by Supabase Migrate's `redump-push` job as `b84700e5c` (v0.133.162.4). It regenerated `baseline.sql`, `BASELINE.md` and `baseline-carried-migrations.txt` in the same commit; the marker now carries `20261220150000`. A bot push triggers no CI of its own, so the gates were run by hand on origin/main at `b84700e5c`: `SQL function snapshot is current (153 functions)`, `baseline-currency: ... defects=0`, `baseline-content-drift: functions compared 155 — MATCH 152, DRIFT 3, SNAPSHOT_MISSING 0` and `findings 0` (the 3 DRIFT rows predate this phase). PR-3 added no function, so no `NAME_SET_RATCHET` follow-up is needed (unlike PR-1's #1545).
- Signed-in check on PROD after the apply, taken by the orchestrator in the founder's signed-in admin browser (read-only; no credential entered; 2026-12-20, after 16:01Z):
  - `/discovery/crypto-sma` shows the "AUM, stated by manager" column with both published strategies' figures ($10K and $200K), so an admitted viewer still gets AUM through the gated read after the revoke.
  - `/strategies` shows the AUM column (it renders only when the gated read answered every row); its rows read "—", and PROD confirms none of those rows has a stored AUM, so "—" is the stored value, not a failure.
  - An owned strategy's edit page loads with its AUM field (the page throws if the gated read fails or answers no row).
  - The plain signed-in non-allocator persona cannot be exercised from this browser; its refusal rests on `PROD-READING-PR3` (auth4=f,f,f,f), the 19-arm gate and live probe arm (i).

## Handback items

1. The admin match queue keeps reading AUM through the service role, by founder ruling 2026-12-20 ("Admins may see AUM", scoped to the match queue only; 194 D-12 stands elsewhere). This phase did not change it.
2. A column added to `strategies` or `strategy_analytics` from now on must be granted to `authenticated` in the migration that adds it, or every signed-in read naming it fails with 42501. The gate's sweep arms fail a PR that forgets.
3. Phase 299 CSVBOOK, and any later reader of AUM or the three blobs, reads them through `read_strategy_dollar_figures` or a service-role path, never a signed-in select.

## Deviations

- Orchestrator-inline, as above. No repo file changed.

## Self-Check: PASSED
