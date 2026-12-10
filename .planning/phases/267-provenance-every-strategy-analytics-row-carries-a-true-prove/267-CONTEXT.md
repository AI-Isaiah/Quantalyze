# Phase 267: PROVENANCE — every strategy_analytics row carries a true provenance and completeness stamp - Context

**Gathered:** 2026-12-10
**Status:** Ready for planning

<domain>
## Phase Boundary

Four carried debts on the `strategy_analytics` provenance and completeness stamp, nothing else:

- DEBT-05 (`DEF-142.2-15` (a)): `compute_analytics_from_csv` in `analytics-service/services/analytics_runner.py` stamps `series_completeness = 'user_supplied'` when `strategies.api_key_id IS NULL`. `strategies_api_key_id_fkey` is `ON DELETE SET NULL`, so a deleted key makes a broker-derived strategy look like a keyless CSV upload. The stamp must rest on a structural check, not a null test.
- DEBT-07 (`DEF-142.2-15` (c)): the same stamp's composite exclusion is `_was_composite = bool(existing_flags.get("composite"))`, a marker this very upsert rebuilds. It must rest on structural identity.
- DEBT-06 (`DEF-142.2-15` (b)): `nav_gap_days` in `combine_sfox_balance_history` (`analytics-service/services/broker_dailies.py`) must count interior holes only. See "Measured at HEAD" below: the premise does not hold at HEAD.
- DEBT-02 (`DEF-142.2-09`): every `strategy_analytics` row whose `series_completeness` is NULL is re-produced by its own producer, or named with the reason its producer cannot run. Never a backfill `UPDATE`.

`DEF-142.2-15` (e) and (f) are out of scope (ROADMAP). DEBT-07 builds no composite feature.

TODOS entries this phase closes (per V-4): `DEF-142.2-15` items (a), (b) and (c), leaving (e) and (f) in place, in the ship PR; and `DEF-142.2-09` (entry 9), in a follow-up PR after the close-time PROD read confirms the outcome below (founder 2026-12-10: close DEBT-02 by naming the 18 rows and their reason, no PROD write).

</domain>

<decisions>
## Implementation Decisions

### Measured at HEAD (2026-12-10, before any decision)

- PROD, read-only, marker query first (it named PRODUCTION), through the Supabase MCP: `strategy_analytics` holds 42 rows (one `count(*)` query: total 42, NULL 18). **18** have `series_completeness IS NULL`, not the 19 of 45 read on 2026-11-14. All 18 belong to the same class: `strategies.source = 'csv'`, `api_key_id IS NULL`, `status = 'archived'`, no `strategy_keys` members, **zero `csv_daily_returns` rows**, `computation_status = 'failed'`, `computation_error = 'Insufficient CSV history. At least 2 data points required.'`, and exactly one compute job each: `kind = compute_analytics_from_csv`, `status = failed_final`, `attempts = 1`, `error_kind = permanent`, `last_error = '400: Insufficient CSV history'`, created 2026-10-20. So the producer was already re-run once for every one of them, after the 2026-11-14 entry's premise, and it refused. The strategies were created on 2026-05-07 (7 rows) and 2026-05-21 (11 rows).
- The 24 non-NULL rows: 9 `user_supplied` (all `source = 'csv'`, keyless, no members), 9 `ledger_complete` and 4 `fill_derived_unproven` (all `source = 'wizard'`, keyed), 2 `composite_stitched` (`source = 'wizard'`, keyless, 3 `strategy_keys` members each, `composite` flag true).
- No composite row is NULL. The ROADMAP's "whether a composite row is re-stitched is a founder ruling at plan time" has no row to apply to, so no ruling is needed. If the close-time read finds a NULL composite row, that ruling is asked then.
- DEBT-06 premise does not hold at HEAD. `span_idx` is `pd.date_range(nav.index.min(), nav.index.max())` over the observed sFOX balance-history days, and `_sfox_rows_to_usd_value_series` emits no NaN values (it raises on a non-finite value). Out-of-span flow days are unioned only into `chain_idx` and are removed by `nav.reindex(span_idx)`. The function takes no requested span. So a leading or trailing gap is never counted today. Measured with the shared venv: an account observed 2026-03-10..2026-03-20 with flows on 2026-03-01 and 2026-03-30 returns `ledger_complete` and no `nav_coverage_gap_days`, and the same account with 2026-03-15 removed returns `sampled_gapped` with 1. The code at `8b327594f` (the commit whose line 524 the finding cited) builds `span_idx = pd.date_range(nav.index.min(), nav.index.max(), freq="D")` at line 455, identical to HEAD. `combine_sfox_balance_history` is the only producer of `sampled_gapped`.

### DEBT-06 (founder ruling 2026-12-10: "take your recommendation")
- Ruled: no production change; pinning test (late-start and early-end stay `ledger_complete`, an interior hole stays `sampled_gapped`); PROOF-01 RED on a neutered copy, byte-backup restore, GREEN; close `DEF-142.2-15` (b) as already satisfied with the evidence; a dated CORRECTED note on the ROADMAP SC-3 wording (added 2026-12-10). The recommendation as asked follows. — **Reversibility:** reversible — test-only change plus a TODOS deletion.
- SC-3 and DEBT-06 say a late-start test fails first, which cannot happen at HEAD. Closing a requirement with no code fix changes what the phase delivers, so the founder rules on it. Recommendation sent: no production change; a pinning test (late-start and early-end accounts with flows outside the observed span stay `ledger_complete` with no `nav_coverage_gap_days`, beside an interior-hole arm that stays `sampled_gapped`); PROOF-01 RED shown on a neutered copy (`span_idx` widened to the flow union, the shape the finding described), restored from a byte backup and GREEN; the finding closed as already satisfied, with the evidence above. Planning for DEBT-05/07 and DEBT-02 did not depend on the answer.

### DEBT-02 outcome
- No PROD write. The 18 NULL rows are named by the query that selects them, never by id (the repo is public and `.planning/` is tracked). The reason their producer cannot run: `compute_analytics_from_csv` has no input, because each strategy holds zero `csv_daily_returns` rows, and its own job (`compute_analytics_from_csv`, 2026-10-20) already ended `failed_final` / `permanent` with `400: Insufficient CSV history`. Re-running it would write another failed job and leave the row NULL. They have no key, so `derive_broker_dailies` does not apply. — **Reversibility:** one-way for the opposite choice. A backfill `UPDATE` would make a trust claim about inputs that do not exist, and the TODOS entry forbids it.
- The close-time read runs after the stamp fixes are deployed. Any NULL row it finds that has a runnable producer is re-produced through that producer. That is a PROD write through a product path, and it is reported.

### Decided autonomously
- [Provenance identity] Q: 'What structural check replaces the api_key_id null test for user_supplied?' → Selected (direction, research must verify before the plan locks it): 'A positive identity for a human-uploaded keyless series: the strategy row says it is a CSV upload (strategies.source = csv, set by the wizard CSV branch and csv-validate), carries no api_key_id, and has no strategy_keys members. Anything else stamps nothing, so the prior derive-stamped verdict survives by omission, and a keyless row outside the identity stays NULL and fail-closed' — a code-only change at one site; undoing it is a revert, and the next recompute re-stamps.
- [Provenance identity] Q: 'What must research confirm about strategies.source before the plan locks the identity?' → Selected: 'Three things. Writers: every place that sets source, and whether anything ever updates it. False positive: whether a source csv row can ever gain a key or strategy_keys members (it would then be stamped user_supplied after a deletion). False negative: whether a keyless human upload can carry another source (a wizard draft made before the CSV branch, admin_import, legacy) and reach compute_analytics_from_csv; if so it would stay NULL and be refused by the fail-closed gate, a user-facing regression, and the identity must include it. strategy_keys_api_key_id_fkey is ON DELETE CASCADE, so membership vanishes in exactly the deleted-key case and cannot be the identity on its own' — research only; changes nothing yet.
- [Provenance identity] Q: 'Does the identity agree with Phase 142.2 decision 15 (the fills-gapped perp stays refused)?' → Selected: 'Yes, and the plan must keep it so: a keyed fills-gapped perp whose key is deleted keeps its fill_derived_unproven verdict by omission and stays refused. A test arm pins it' — test-only constraint.
- [Provenance identity] Q: 'What structural identity replaces the composite marker in the exclusion?' → Selected: 'strategy_keys membership read at run time, plus the positive identity above, which already excludes every composite (composites are source wizard). The composite flag stops being the deciding input for the user_supplied stamp. The other readers of _was_composite (the mtm reason carry and the by-basis clear) stay as they are. The DEBT-07 test carries an arm with the marker cleared AND zero members (the cascade case), so it cannot pass on the membership check alone' — the change is confined to the stamp decision; surgical scope per the ROADMAP.
- [Provenance identity] Q: 'How is the strategy_keys read failure handled?' → Selected: 'It fails loud and stamps nothing, never a guess. Amended after research 2026-12-10: fail loud means an ERROR log naming the strategy_id and the exception class (no row values, no PostgREST message text), the verdict omitted, and the run completing. It does not raise: raising would turn a good computation into failed and heal-delete the cash series (RESEARCH A1). Amended after review round 1, 2026-12-10 (WR-01, SFH MEDIUM-1): the 'does not raise' reason holds only while the read sits after the computation. The read moves to the top of the run, next to the strategies existence probe and before _mark_computing, where nothing has been written or computed yet; a failed or non-list read there raises a named error that the job queue retries (corrected in review round 2: no traceback reaches a log; the cause survives as at most 180 characters of its repr in the operator-only compute_jobs.last_error, and the final attempt leaves the row failed with curated copy), instead of completing the run with a NULL stamp no one re-runs. The rationale of the original decision (never fail a good computation, never heal-delete) is kept, because no computation exists yet at that point' — matches the repo's fail-closed stamp rule; local.
- [Tests] Q: 'Where do the tests go?' → Selected: 'Next to the existing tests of each function under analytics-service/tests, following their fixtures. Each DEBT-05 and DEBT-07 test fails first on today's code' — reversible test layout.

### Claude's Discretion
- Plan split, file names, and whether the strategy_keys read joins the existing `strategies` select or is a second query.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `compute_analytics_from_csv` already selects `id, user_id, api_key_id, returns_denominator_config, asset_class` from `strategies` (around `analytics_runner.py:1620`). Adding `source` is one column.
- `account_identity.py` and `job_worker.py` already read `strategy_keys` by `strategy_id` (stitch fan-out).
- `combine_sfox_balance_history` is a pure function: easy to test with synthetic series.

### Established Patterns
- The verdict is a sibling key on the upsert payload and is written only when `_stamp_user_supplied` is true. Omission preserves the prior verdict (PostgREST upserts project only the payload keys; executed against TEST in plan 142.2-04).
- The gate (`strategyGate.ts`, wizard `SyncPreviewStep`, admin approve) is fail-closed on NULL and on unknown verdicts.
- `strategies_api_key_id_fkey` is `ON DELETE SET NULL`. `strategy_keys_api_key_id_fkey` and `csv_daily_returns_api_key_id_fkey` are `ON DELETE CASCADE`. Strategy-scoped `csv_daily_returns` rows survive a key deletion, so a recompute after a key deletion has a series to compute from.

### Integration Points
- Who enqueues `compute_analytics_from_csv` for a strategy whose key was deleted: the research step names every enqueuer (derive follow-on, CSV asset-class fill, admin recompute, others) so the test drives a reachable path.

</code_context>

<specifics>
## Specific Ideas

- PROOF-01 (V-2): each gate goes RED on pre-fix code or a neutered copy with its named arm, is restored from a byte backup (`cp` back, `cmp`) and goes GREEN. The SUMMARY records the neuter edit, the command, the RED line and the GREEN line verbatim.
- Strict mypy at CI's pinned version and invocation before every push.

</specifics>

<deferred>
## Deferred Ideas

- Observation, not in scope: 8 of the 18 NULL rows carry a `returns_series` and 10 `strategy_analytics_series` rows computed on 2026-05-27 while `computation_status = 'failed'` and the strategy has no CSV input. Where that series came from is unmeasured. Whether any reader shows it is unmeasured too; research checks the reader side because it bears on "the row says truthfully".
- `DEF-142.2-15` (e) and (f): out of scope by the ROADMAP.

</deferred>
