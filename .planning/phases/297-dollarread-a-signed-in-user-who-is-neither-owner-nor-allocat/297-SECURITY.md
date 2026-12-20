---
phase: "297"
slug: "dollarread-a-signed-in-user-who-is-neither-owner-nor-allocat"
status: secured
threats_open: 0
asvs_level: 1
register_authored_at_plan_time: true
created: "2026-12-20"
---

# Phase 297 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail. Audit by gsd-security-auditor (ASVS L1, block_on high; headline rows checked to L2 depth), 2026-12-20, against origin/main `b84700e5c` (all three PRs merged and applied). PROD and Sentry state comes from the readings recorded in 297-05, 297-12, 297-16 and 297-17, corroborated by the post-apply baseline re-dump.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Signed-in browser (cookie JWT) → PostgREST → `strategies` / `strategy_analytics` | RLS restricts rows, never columns; the column ACL is the only column control | `aum` and the three dollar-valued analytics blobs |
| Signed-in browser → `read_strategy_dollar_figures(uuid[])` | SECURITY DEFINER; its owner bypasses RLS, so its own predicate is the authorization | The four figures for admitted ids only |
| Server pages and routes → `readViewerAum` (`src/lib/dollar-figures.ts`) | The request's cookie client; never an admin client | Per-viewer AUM map, never cached |
| Service role → the four columns | BYPASSRLS, grants untouched; callers apply `canViewAum` themselves (factsheet builder, admin match queue, GDPR export) | AUM and blobs |
| Migration apply → shared TEST → PROD | Auto-applies after merge with no human stop | Grants on two core tables |

---

## Threat Register (summary of 68 unique ids)

| Threat IDs | Area | Disposition | Status | Key evidence |
|-----------|------|-------------|--------|--------------|
| T-297-01..05, 07..14 | The gated function: predicate, no-leak answer, search_path, ACL, catalogue-only verify, rollback, parity table | mitigate | closed | `20261220120000_read_strategy_dollar_figures.sql`; 25-arm gate `test_read_strategy_dollar_figures.sql`, every arm biting; 54-row PARITY table shared with `viewer-aum.parity.test.ts` |
| T-297-15..20 | PR-1 censuses, stamp, scope, PROD posture | mitigate | closed | Floors moved by measurement; `PROD-READING-PR1` (297-05) |
| T-297-21..39 | PR-2 readers: Discovery, edit, My Strategies, wizard draft, Compare, dead readers, the censuses | mitigate | closed | `readViewerAum` / `mergeListAum`, fail-loud edit and draft paths, standing signed-in census, anon census alias/cast/embed fix |
| T-297-40..45 | PR-2 under the simulated revoke, deploy order, post-deploy signals | mitigate | closed | 297-11 simulated revoke (36/36); READY on `0b67834a` before PR-3 opened (297-12); Sentry 0 |
| T-297-46..58 | The grant migration, its self-checks, the 19-arm gate, the rollback, the three rewritten 285.1 arms | mitigate | closed | `20261220150000_authenticated_dollar_columns_revoke.sql`; gate `test_authenticated_dollar_columns_revoke.sql`, 19/19 biting; `down/20261220150000-rollback.sql` proven |
| T-297-59..63 | PR-3 censuses, scope, pre-open ACL, e2e on the head, post-apply PROD shape | mitigate | closed | `PROD-READING-PR3: auth4=f,f,f,f auth_table=f,f auth_other=t,t auth_write=t svc4=t anon4=f,f,f,f anon_d02=t fn_auth=t fn_anon=f ledger=t` (297-17) |
| T-297-64 | The revoke breaking a signed-in page the lanes did not model | mitigate | closed | Rollback named and proven; Sentry since apply: none; signed-in PROD check after the apply (Discovery, My Strategies, edit page) recorded in 297-17 |
| T-297-65..67 | TODOS closure, public-repo text, live-DB corpus floor | mitigate | closed | Both 285.1 TODOS ids absent at the merge commits; readings recorded as booleans and counts; `CORPUS_FLOOR` 49 |
| T-297-06 | An approved allocator can read every published strategy's figures in one batch | accept | accepted | See Accepted Risks |
| T-297-SC | npm / pip / cargo installs | accept | accepted | See Accepted Risks |

---

## Accepted Risks

| Threat ID | Severity | Rationale |
|-----------|----------|-----------|
| T-297-06 | low | Phase 194 D-22 intends approved allocators to see AUM. The analog `get_published_trade_venues` also takes an unbounded array, each id is a primary-key probe, and request size is bounded by the gateway. (297-01-PLAN register) |
| T-297-SC | low | No package was installed or upgraded by any of the three PRs; `package.json` diffs are the version line only. |

---

## Audit Trail

| Run | Verdict | Notes |
|-----|---------|-------|
| 1 | OPEN_THREATS (1) | T-297-64 open: the signed-in check after the apply was not yet recorded. |
| 2 | SECURED (0) | The orchestrator took the signed-in check on PROD in the founder's signed-in admin browser (read-only, no credential entered) and recorded it in 297-17. The auditor also flagged that the first wording of that bullet stated two PROD AUM figures (T-297-66, low); they were removed before this records PR, so the recorded readings are booleans and counts only. |

The plain signed-in non-allocator persona was not exercised in a browser; its refusal rests on `PROD-READING-PR3`, the 19-arm gate and live probe arm (i).
