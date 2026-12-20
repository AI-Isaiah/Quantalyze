# Phase 297: DOLLARREAD — a signed-in user who is neither owner nor allocator cannot read a strategy's dollar figures - Context

**Gathered:** 2026-12-20
**Status:** Ready for planning

<domain>
## Phase Boundary

Close the `authenticated` half of 194 D-22 for `strategies.aum` and the three dollar-valued analytics blobs `strategy_analytics.trade_metrics`, `volume_metrics` and `exposure_metrics` (DOLLAR-01, `TODOS.md` `[285.1-AUTHENTICATED-DOLLAR-READ]`). Phase 285.1 ANONGRANTS closed the `anon` half only.

In scope:
1. Every signed-in (cookie-client, `authenticated` role) reader that names one of the four columns, reads them through a wildcard (`select("*")`, `*, strategy_analytics (*)`), returns them from a write (`.insert/.update/.upsert(...).select()`), or filters or orders on them, is found and changed FIRST, so the access change breaks no surface the owner or an allocator uses (ROADMAP SC-1).
2. The database refuses the four columns to a signed-in user who is neither the owner nor an approved allocator, while the owner and an approved allocator still read them, and a SQL gate proves both sides (ROADMAP SC-2).
3. `[285.1-CENSUS-ALIAS-BLOB]` is closed in the same phase, because the readers PR touches `src/lib/anon-strategies-projection.test.ts` (that entry's owner rule).

Out of scope: `strategies.max_capacity` and `strategies.avg_daily_turnover` (founder ruling 2026-12-14 in 285.1 CONTEXT, "Keep them public (Recommended)"), `metrics_json` keys, the writers, any Python change (the analytics service reads with the service role), the anon grants (unchanged; 285.1 owns them).

</domain>

<decisions>
## Implementation Decisions

### Who may read (from recorded founder rulings, quoted)
- 194 D-22 (founder, 2026-11-08): AUM shows "only to an allocator or the strategy's own manager ... Anyone else, including an anonymous visitor and a search engine, sees no AUM." 194 D-12 (founder): "Admin gets the rule, no AUM" — an admin who is neither an allocator nor the owner does not see AUM.
- "Allocator" is the approved marketplace persona, exactly the rule `canViewAum` in `src/lib/factsheet/viewer-aum.ts` holds: `profiles.role` in (`allocator`, `both`) AND approved per `isProfileApproved` (`src/lib/approval.ts`: `is_admin` counts as approved; `allocator` needs `allocator_status='verified'`; `both` needs both statuses verified). The file records this as founder rulings 2026-12-14. The SQL form of the same predicate already exists in `supabase/migrations/20261110150000_intro_path_authz_hardening.sql` STEP 1 (Phase 204); reuse that shape. It is NOT `user_app_roles`.
- ROADMAP SC-2 extends the same rule to the three blobs: the owner and an approved allocator still read them; nobody else signed in does.

### Mechanism
- Both halves of the TODOS fix direction, because a column grant cannot tell two `authenticated` users apart: (1) `authenticated` loses SELECT on the four columns, and (2) one owner/approved-allocator gated read path carries them for the users the rule admits. — **Reversibility:** one-way — it changes PROD grants on two core tables that every signed-in page reads, and undoing it is another migration through apply-on-merge.
- The grant change: PROD (measured 2026-12-20 through the MCP, marker first) shows `authenticated` holds TABLE-level SELECT on both `strategies` (32/32 columns) and `strategy_analytics` (37/37). A column REVOKE under a table-level grant does nothing, so the migration revokes table-level SELECT from `authenticated` and re-grants SELECT on the explicit column list minus the four. INSERT/UPDATE/DELETE grants and every RLS policy are untouched. — **Reversibility:** one-way — same reason.
- The read path: one `SECURITY DEFINER` function, `SET search_path = public, pg_temp`, `STABLE`, taking a BATCH of strategy ids (Discovery and My Strategies are lists; one call per row is not acceptable), returning per id the four figures only where the caller is the strategy's owner, or is an approved allocator AND the strategy is visible to them under the same visibility the `strategies` SELECT policies apply (published, or the org arm of `strategies_org_read`; the planner re-measures both policies). An id that is not visible and an id that is visible but not authorised return the same empty answer (no row, or nulls — the planner picks one and uses it for both), so the function leaks neither existence nor authorisation. EXECUTE to `authenticated` and `service_role` only, never `anon` or `PUBLIC` (it is not used in any `{public}` policy, so the SECDEF-helper anon-EXECUTE rule does not apply). Function name, signature and return shape are the planner's call. — **Reversibility:** costly — a published RPC contract the readers will call.
- Visibility arm, settled after research (2026-12-20): the function admits the OWNER for their own strategy in any status, and an APPROVED ALLOCATOR for a strategy with `status = 'published'` only. It has NO organization arm. Measured on PROD 2026-12-20 through the MCP (marker first): 0 `organizations`, 0 `organization_members`, 0 `strategies` with `organization_id` set; `analytics_read` has no org arm either; and the pg-lane has neither `is_org_member` nor `strategies.organization_id`. Dropping the arm only narrows (fails closed). If organisations ever ship, the arm is added then.
- One rule, two languages: the SQL predicate must answer exactly as `canViewAum` does for every role/status/is_admin combination, pinned by a parity test (truth table run through both). Whether `canViewAum` itself delegates to the new function is the planner's call; if it does not, the parity pin is mandatory.
- `fetch_strategy_lazy_metrics` needs NO change: 285.1 D-03 dropped its `'exposure'` arm for every caller, and its current body (`supabase/schema/functions/fetch_strategy_lazy_metrics.sql`, source `20261211120000_anon_dollar_columns_revoke.sql`) reads only `strategy_analytics_series` for the remaining arms. The TODOS wording "and EXECUTE on the function" describes the pre-285.1 state.

### Order (285.1 D-01 applied: readers first, each migration in its own PR)
- The migration apply and the Vercel deploy both start at merge with nothing ordering them, and a column revoke turns any signed-in select naming the column into 42501 on the WHOLE select. And the readers cannot call the read function before it exists on PROD. So three PRs, merged by the main session in this order:
  - **PR-1 (migration alone):** creates the gated read function, with its SQL gate (both sides) and rollback. Additive: changes no grant on the two tables, breaks no reader.
  - **PR-2 (no migration):** every signed-in reader stops naming the four columns on the tables and reads them through the function instead; the census tests (standing) and the `[285.1-CENSUS-ALIAS-BLOB]` fix. Opened for merge only after PR-1 is applied on PROD.
  - **PR-3 (migration alone):** the `authenticated` grant change, its SQL gate refusal arms, the rewrite of the 285.1 gate arm that asserts `authenticated` still reads all four (`supabase/tests/test_anon_dollar_columns_revoke.sql`, 285.1 D-08 (c)), the rollback, and every census and floor the new arms move. Opened for merge only after PR-2's Vercel production deployment is READY on the PR-2 merge SHA.
- `migration-reviewer` and `rls-policy-auditor` both clean before PR-1 and PR-3 are reported (ROADMAP SC-3). Each PR is rebased and its VERSION re-picked from origin/main at push time.

### What signed-in pages show
- 194 D-22 applied, no new product call: a surface shows AUM only to a viewer the rule admits. Discovery's AUM column, sort and filter (the existing `showAum` switch) appear only for an approved allocator; a manager who is not an allocator sees no AUM column, as `/browse` does since 285.1 D-05 (no column of dashes). The owner's own surfaces (My Strategies, the edit page, the draft route, the wizard) keep showing the owner's own figures, read through the function.
- If the census finds a surface where a signed-in user who is neither the owner nor an approved allocator is MEANT to see a dollar figure, stop and route it to the founder; do not decide it.

### Proof (ROADMAP SC-2, SC-4)
- SQL gate (`supabase/tests`), class-level only in tracked text: (a) as a signed-in non-owner, non-allocator: refused (42501) on each of the four columns, and the function answers empty for each; (b) as the owner: the function returns all four for their own strategy (draft and published); (c) as an approved allocator: the function returns all four for a published strategy; (d) negative personas: an unapproved allocator, a `both` account with one status unverified, an admin with role `manager` — all refused; (e) non-vacuity: the same non-allocator still reads a neighbour column on each table; (f) `service_role` still reads all four; (g) `anon` cannot EXECUTE the function. Every arm carries `RED-UNDER:` / `RED-UNDER-M:` twins and lists its migration in `RED-UNDER-SETUP`.
- PROOF-01 (V-2): every gate goes RED on pre-fix code or a neutered copy with its named arm first, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN, all recorded verbatim in the plan SUMMARY.
- Request shapes that would demonstrate the leak stay at class level in tracked text (ROADMAP SC-3).

### Decided autonomously
- [Order] Q: "Does PR-2 branch off PR-1?" → Selected: "Yes, stacked, so its local-stack lane replays the function migration; rebased onto main once PR-1 merges" — a branch base, changed with one rebase.
- [Guard] Q: "How is a later ADD COLUMN on either table kept readable for authenticated?" → Selected: "Extend the mechanism that keeps the anon column list honest today (the planner finds it) to authenticated, so a new column without an authenticated grant fails a test" — a test, changed locally.
- [Census] Q: "Close [285.1-CENSUS-ALIAS-BLOB] here?" → Selected: "Yes, in PR-2, with an aliased item, a cast item and an embedded blob each RED on the current census" — test-only change.

### Claude's Discretion
- Migration timestamps: after the newest on origin/main and on PROD (both `20261211120000` on 2026-12-20), re-checked right before each migration PR is pushed.
- The function's name, argument and return shape; how readers merge its answer into their rows; file layout of the gates.

</decisions>

<code_context>
## Existing Code Insights (measured 2026-12-20; PROD through the MCP, marker first; repo at origin/main `cb1825722`)

### Reusable Assets
- `canViewAum` / `withViewerAum` (`src/lib/factsheet/viewer-aum.ts`): the TS rule, with fail-closed handling and throttled Sentry capture.
- `isProfileApproved` (`src/lib/approval.ts`).
- The Phase 204 SQL approval predicate (`20261110150000_intro_path_authz_hardening.sql` STEP 1).
- 285.1's gate `supabase/tests/test_anon_dollar_columns_revoke.sql`, its rollback under `supabase/migrations/down/`, the census `src/lib/anon-strategies-projection.test.ts`, and the live probe `src/lib/anon-strategies-live-probe.test.ts`.

### Established Patterns
- The factsheet, tearsheet and share pages read their payload with the service role (`createAdminClient` in `src/lib/factsheet/fetch-and-build-payload.ts`, which names `aum` and `trade_metrics`) and apply `canViewAum` at render time. Service-role reads are not affected by an `authenticated` revoke.
- The landing "AUM tracked" aggregate is a service-role read (285.1 D-06).

### Integration Points (starting list; the census must be exhaustive)
- `src/lib/queries.ts` `getStrategiesByCategory` signed-in lane adds `aum` (`:773`); `:1326` selects `*, strategy_analytics (*)`.
- `src/app/(dashboard)/strategies/page.tsx` (`*, strategy_analytics (...)`), `src/app/(dashboard)/strategies/[id]/edit/page.tsx` (`select("*")`), `src/app/api/strategies/draft/[id]/route.ts:82` (names `aum`), `src/components/strategy/StrategyForm.tsx` (owner's AUM edit), the wizard steps.
- `StrategyTable.tsx` / `StrategyGrid.tsx` / `StrategyFilters.tsx` `showAum`.
- PROD census 2026-12-20: the only public function whose body names one of the four columns is `finalize_wizard_strategy` (SECDEF, authenticated EXECUTE, a writer). No view names them. RLS SELECT policies: `strategies_read`, `strategies_org_read` (both `{public}`), `analytics_read` (`{public}`). The planner re-runs the function sweep for row-shaped returns (`RETURNS strategies`, `s.*`, `to_jsonb(...)`) that `authenticated` can execute.

</code_context>

<specifics>
## Specific Ideas

The owner of a draft strategy must still see and edit its AUM in the wizard and the edit form after PR-3; that is the regression most likely to slip past a select-list census (wildcards and write-returning selects).

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.

## Founder rulings 2026-12-20 (relayed by the main session; quoted verbatim)

- **Admin match queue (founder override of 194 D-12, scope: the admin match queue only):** "Admins may see AUM". Scope question (AskUserQuestion, 2026-12-20): "Match queue only (Recommended)". So the admin match queue keeps showing a strategy's AUM to an admin through its service-role read, which this phase does not touch. 194 D-12 stands everywhere else: an admin who is neither an allocator nor the owner sees no AUM on the factsheet, tearsheet, JSON-LD or any signed-in surface, and `read_strategy_dollar_figures`, `canViewAum`, the NEG-ADMIN-MANAGER arm and the 54-row parity table stay as shipped. No code change and no fourth PR. Recorded in CONTEXT and in the ROADMAP note of this phase's records PR (deviation policy).

## Known limits (recorded, not decided here)

- **Admin match queue (RESOLVED 2026-12-20 by the founder ruling above; kept as lineage):** `src/lib/admin/match.ts` (~:177-180) and `CandidateDetail.tsx` (~:117) show a strategy's `aum` to an admin, read through the service role. 194 D-12 says an admin who is neither an allocator nor the owner sees no AUM. This phase changes the `authenticated` grant only, so a service-role read is untouched. Routed to the founder in the handback; not decided here.

</deferred>
