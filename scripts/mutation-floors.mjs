/**
 * The mutation runner's coverage ratchets: FILES_FLOOR, ARMS_FLOOR and
 * WAIVED_CEILING, with the full dated record of every measurement that moved
 * them. Moved here VERBATIM from scripts/mutation-runner/run.mjs on 2026-10-03
 * (Phase 164.9.6, D-10); everything below this header is that section,
 * byte-for-byte.
 *
 * WHY THIS FILE IS OUTSIDE scripts/mutation-runner/: a push to main runs only
 * the SQL gate files its push touched, unless the push changes the mutation
 * machinery. Raising a floor is a ratchet beside a new gate, not a change to
 * the machinery, so on a push to main this file does NOT count as machinery.
 * On a pull request it STILL does, so a PR that raises a floor runs the FULL
 * corpus before it merges.
 *
 * READERS, each by symbol: scripts/mutation-runner/run.mjs (its default
 * parameters), the sql-mutation job's assert step in .github/workflows/ci.yml,
 * src/__tests__/mutation-runner-floors.test.ts (the stale-low ratchet) and
 * src/__tests__/gate-family-meta.test.ts (the threshold registry).
 *
 * Cite these constants by SYMBOL, never by line number and never by a value
 * restated in prose.
 */

// ===========================================================================
// COVERAGE RATCHET (D-01, D-09)
// ===========================================================================
//
// ⚠️ THESE ARE RATCHETS PINNED AT A MEASURED VALUE, NOT ASPIRATIONS. They fail
// on REGRESSION only — never "until 71/71". A runner reporting PASS while
// covering 1.4% of the corpus is the same shape as the SKIP-that-reads-as-PASS
// on this phase's defect list, so coverage is PRINTED on every run and a drop
// below the floor is exit 1.
//
// FILES_FLOOR was MEASURED before this file existed (2026-08-29, via a
// line-start-anchored node:fs scan of supabase/tests/): 1 annotated file of 71,
// carrying 30 prose markers. A floor picked by reading the finished artifact
// always passes and would prove nothing.
//
// RE-CONFIRMED 2026-09-01 (plan 164.3.1-09, SC-6/SC-9): the same run that
// re-derived ARMS_FLOOR below printed `coverage: files 1/71` — still 1 annotated
// file of 71, still supabase/tests/test_strategy_shares_rls.sql, whose blob is
// byte-identical at the phase base and at HEAD (5ae6855f). Command, sample size
// and record are stated once in the ARMS_FLOOR block below. No value change.
//
// Phase 164.4 RAISED FILES_FLOOR as it backfilled the remaining idiom files;
// it finished on 2026-09-04 at 39 of 71 (plan 164.4-11 — see the CURRENCY
// paragraph beside the VALUE at the bottom of this chain). The blocks below are
// that backfill's dated record, in order, and are lineage.
// ⚠️ CURRENCY 2026-09-03 (plan 164.4-02): still 1. That plan raised ARMS_FLOOR
// 30 -> 45 by closing the reference file's 15 un-twinned SECTIONS, and annotated
// no NEW file, so the FILE count did not move. A batch that annotates a new file
// moves this constant; a batch that deepens an existing one does not.
// ⚠️ CURRENCY 2026-09-03 (plan 164.4-03): still 1, and the DENOMINATOR this
// phase can reach on today's lane is **40 idiom files, not 44** — SCOPE
// AMENDMENT #2, founder 2026-09-03. Four idiom files probe `pg_extension` for
// pg_cron, which the pg-lane does not host and deliberately will not; they are
// derived, printed as `lane-blocked:` and owed to TODOS [REDUNDER-PGCRON], so
// the phase's end state is `coverage: files 40/71`. This plan edited no floor.
// ⚠️ CORRECTION 2026-09-04 (plan 164.4-11, measured): that `40/71` was the best
// figure available on 2026-09-03 and it is now FALSE. The reachable end state
// is `coverage: files 39/71`. A FIFTH file, test_compute_jobs_error_kind_copy_
// parity.sql, is equally un-baselineable without pg_cron — its blocker is a
// migration in its APPLY LIST rather than its own text, so `gateNeedsPgCron`
// cannot see it and it is printed under `pending:` instead of `lane-blocked:`
// (TODOS [REDUNDER-LANEBLOCKED-BLIND]). Founder decision, plan 09: it is owed to
// Phase 164.4.1 PGCRON-LANE rather than worked around. The paragraph above stays
// as the dated record of the amendment; this line is its correction.
// ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-02, measured): 164.4's `39/71` end state
// stands as its own dated record and is now HISTORY. Phase 164.4.1 put pg_cron
// on the lane, so the SCOPE AMENDMENT #2 denominator no longer binds anything:
// the deferred fifth file is annotated, `pending:` is EMPTY and the measured
// reading is `coverage: files 41/71` with 3 lane-blocked files left for plans
// 03-05. The end state of THIS phase is not restated here — read the run.
// ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-06): the `41/71` above is plan 02's dated
// reading and stays as lineage; plans 03-05 then took the last three files. The
// phase's END STATE, measured by plan 05 and re-measured by this plan, is
// 44 annotated / 0 pending / 27 unreachable / 0 inert / 0 lane-blocked = 71 —
// `FILES_FLOOR` 44, `ARMS_FLOOR` 363, `WAIVED_CEILING` still 0, and
// [REDUNDER-PGCRON] RETIRED rather than deferred again. Still read the run.
// ⚠️ SUPERSEDED 2026-09-05 (phase review, after plan 06): `ARMS_FLOOR` is **361**, not
// 363. CR-01/CR-02 found three arms of test_reconcile_dropped_enqueue_sweep.sql either
// unfalsifiable or mutating the gate's own text; two were reclassified as named INVARIANTs.
// `FILES_FLOOR` stays 44 and `WAIVED_CEILING` stays 0 — the floor moved DOWN because two arms
// were never proven against a production regression. See the ARMS_FLOOR block below.
//
// ⭐ RE-DERIVED 2026-09-03 (plan 164.4-04) — THE PHASE'S FIRST *FILE* MOVE. The
// blocks above STAY as lineage: 1 was the whole annotated corpus while it was
// written. Three NEW gate files — the ledger_refresh family — were annotated to
// completion, so for the first time the FILE count moves rather than the section
// depth within one file.
//
//   VALUE        4 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-03, at HEAD fd600efb.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 4/71
//                  arms: 86/86/0   (executed/annotated/waived)
//                  biting: 86
//                  lane-invocations: 86
//                  per-arm lane time: mean 1.0s over 86 arm run(s)
//                  pending: 36 idiom file(s) without RED-UNDER
//                96 s wall clock on the authoring box.
//   COVERAGE     4 annotated gate files of 71 in supabase/tests/, namely
//                supabase/tests/test_ledger_refresh_composite_arm.sql,
//                supabase/tests/test_ledger_refresh_fanout.sql,
//                supabase/tests/test_ledger_refresh_staleness.sql and
//                supabase/tests/test_strategy_shares_rls.sql.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor})`), 2026-09-03:
//                  filesFloor=4  filesAnnotated=4  floor-defects=0  SILENT
//                  filesFloor=5  filesAnnotated=4  floor-defects=1  FIRES ->
//                    `FILES_FLOOR regression: 4 annotated file(s) < floor 5`
//                So 4 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-04-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-03 (plan 164.4-05) — THE SECOND FILE MOVE, and the
// largest so far. The blocks above STAY as lineage. Five NEW gate files — the
// tenant-isolation and credential-scoping batch — were annotated to completion.
//
//   VALUE        9 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-03, at HEAD 61d80472.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 9/71
//                  arms: 134/134/0   (executed/annotated/waived)
//                  biting: 134
//                  lane-invocations: 134
//                  per-arm lane time: mean 1.0s over 134 arm run(s)
//                  pending: 31 idiom file(s) without RED-UNDER
//                151 s wall clock on the authoring box (134 arm lanes plus 9
//                baseline and 9 restore legs).
//   COVERAGE     9 annotated gate files of 71 in supabase/tests/, namely
//                supabase/tests/test_capital_ownership_allocation_guard.sql,
//                supabase/tests/test_create_wizard_strategy_for_key.sql,
//                supabase/tests/test_ledger_refresh_composite_arm.sql,
//                supabase/tests/test_ledger_refresh_fanout.sql,
//                supabase/tests/test_ledger_refresh_staleness.sql,
//                supabase/tests/test_scenario_shares_rls.sql,
//                supabase/tests/test_strategy_keys_rls.sql,
//                supabase/tests/test_strategy_shares_rls.sql and
//                supabase/tests/test_wizard_composite_members.sql.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor})`), 2026-09-03:
//                  filesFloor=9   filesAnnotated=9  floor-defects=0  SILENT
//                  filesFloor=10  filesAnnotated=9  floor-defects=1  FIRES ->
//                    `FILES_FLOOR regression: 9 annotated file(s) < floor 10`
//                So 9 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-05-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-03 (plan 164.4-06) — THE THIRD FILE MOVE. The blocks
// above STAY as lineage. Four NEW gate files — the private-by-default /
// venue-identity / capital-ownership-column / per-key-dailies batch — were
// annotated to completion.
//
//   VALUE        13 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-03, at HEAD 65c4a13b.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 13/71
//                  arms: 163/163/0   (executed/annotated/waived)
//                  biting: 163
//                  lane-invocations: 163
//                  per-arm lane time: mean 1.0s over 163 arm run(s)
//                  pending: 27 idiom file(s) without RED-UNDER
//                197 s wall clock on the authoring box (163 arm lanes plus 13
//                baseline and 13 restore legs).
//   COVERAGE     13 annotated gate files of 71 in supabase/tests/, namely
//                supabase/tests/test_api_keys_venue_identity_uniq.sql,
//                supabase/tests/test_capital_ownership_allocation_guard.sql,
//                supabase/tests/test_capital_ownership_column.sql,
//                supabase/tests/test_create_wizard_strategy_for_key.sql,
//                supabase/tests/test_csv_daily_returns_perkey_rls.sql,
//                supabase/tests/test_ledger_refresh_composite_arm.sql,
//                supabase/tests/test_ledger_refresh_fanout.sql,
//                supabase/tests/test_ledger_refresh_staleness.sql,
//                supabase/tests/test_scenario_shares_rls.sql,
//                supabase/tests/test_strategies_private_owner_isolation.sql,
//                supabase/tests/test_strategy_keys_rls.sql,
//                supabase/tests/test_strategy_shares_rls.sql and
//                supabase/tests/test_wizard_composite_members.sql.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor})`), 2026-09-03:
//                  filesFloor=13  filesAnnotated=13  floor-defects=0  SILENT
//                  filesFloor=14  filesAnnotated=13  floor-defects=1  FIRES ->
//                    `FILES_FLOOR regression: 13 annotated file(s) < floor 14`
//                So 13 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-06-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-03 (plan 164.4-07) — THE FOURTH FILE MOVE. The blocks
// above STAY as lineage. Four NEW gate files — the csv-finalize atomic fold, the
// funding_fees RLS stack, the allocator derived-equity surface and the
// user_notes dashboard scope — were annotated to completion.
//
//   VALUE        17 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-03, at HEAD 93b37a80.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 17/71
//                  arms: 189/189/0   (executed/annotated/waived)
//                  biting: 189
//                  lane-invocations: 189
//                  per-arm lane time: mean 1.0s over 189 arm run(s)
//                  pending: 23 idiom file(s) without RED-UNDER
//                224 s wall clock on the authoring box (189 arm lanes plus 17
//                baseline and 17 restore legs).
//   COVERAGE     17 annotated gate files of 71 in supabase/tests/, namely
//                supabase/tests/test_allocator_equity_derived_rls.sql,
//                supabase/tests/test_api_keys_venue_identity_uniq.sql,
//                supabase/tests/test_capital_ownership_allocation_guard.sql,
//                supabase/tests/test_capital_ownership_column.sql,
//                supabase/tests/test_create_wizard_strategy_for_key.sql,
//                supabase/tests/test_csv_daily_returns_perkey_rls.sql,
//                supabase/tests/test_csv_finalize_atomic_fold.sql,
//                supabase/tests/test_funding_fees_rls.sql,
//                supabase/tests/test_ledger_refresh_composite_arm.sql,
//                supabase/tests/test_ledger_refresh_fanout.sql,
//                supabase/tests/test_ledger_refresh_staleness.sql,
//                supabase/tests/test_scenario_shares_rls.sql,
//                supabase/tests/test_strategies_private_owner_isolation.sql,
//                supabase/tests/test_strategy_keys_rls.sql,
//                supabase/tests/test_strategy_shares_rls.sql,
//                supabase/tests/test_user_notes_dashboard_scope.sql and
//                supabase/tests/test_wizard_composite_members.sql.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor})`), 2026-09-03:
//                  filesFloor=17  filesAnnotated=17  floor-defects=0  SILENT
//                  filesFloor=18  filesAnnotated=17  floor-defects=1  FIRES ->
//                    `FILES_FLOOR regression: 17 annotated file(s) < floor 18`
//                So 17 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-07-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-04 (plan 164.4-08) — THE FIFTH FILE MOVE, and the
// largest of the phase. The blocks above STAY as lineage. Six NEW gate files —
// the csv double-submit fold, the published trust-signal SECDEF, the
// verified-cohort rank gate, the F-4 memberKeyIds downgrade sweep, the
// scenarios owner-RLS stack and the strategy_analytics series-completeness
// carrier — were annotated to completion, 5 sections each, 30 in total.
//
//   VALUE        23 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-04, at HEAD 029ba435.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 23/71
//                  arms: 219/219/0   (executed/annotated/waived)
//                  biting: 219
//                  lane-invocations: 219
//                  per-arm lane time: mean 1.0s over 219 arm run(s)
//                  pending: 17 idiom file(s) without RED-UNDER
//                266 s wall clock on the authoring box (219 arm lanes plus 23
//                baseline and 23 restore legs).
//   COVERAGE     23 annotated gate files of 71 in supabase/tests/, namely
//                supabase/tests/test_allocator_equity_derived_rls.sql,
//                supabase/tests/test_api_keys_venue_identity_uniq.sql,
//                supabase/tests/test_capital_ownership_allocation_guard.sql,
//                supabase/tests/test_capital_ownership_column.sql,
//                supabase/tests/test_create_wizard_strategy_for_key.sql,
//                supabase/tests/test_csv_daily_returns_perkey_rls.sql,
//                supabase/tests/test_csv_finalize_atomic_fold.sql,
//                supabase/tests/test_csv_finalize_double_submit.sql,
//                supabase/tests/test_funding_fees_rls.sql,
//                supabase/tests/test_get_published_trust_signals.sql,
//                supabase/tests/test_get_verified_cohort_rank_gate.sql,
//                supabase/tests/test_ledger_refresh_composite_arm.sql,
//                supabase/tests/test_ledger_refresh_fanout.sql,
//                supabase/tests/test_ledger_refresh_staleness.sql,
//                supabase/tests/test_scenario_downgrade_sweep.sql,
//                supabase/tests/test_scenario_shares_rls.sql,
//                supabase/tests/test_scenarios_rls.sql,
//                supabase/tests/test_strategies_private_owner_isolation.sql,
//                supabase/tests/test_strategy_analytics_series_completeness.sql,
//                supabase/tests/test_strategy_keys_rls.sql,
//                supabase/tests/test_strategy_shares_rls.sql,
//                supabase/tests/test_user_notes_dashboard_scope.sql and
//                supabase/tests/test_wizard_composite_members.sql.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor})`), 2026-09-04:
//                  filesFloor=23  filesAnnotated=23  floor-defects=0  SILENT
//                                                                    (267.4 s)
//                  filesFloor=24  filesAnnotated=23  floor-defects=1  FIRES ->
//                    `FILES_FLOOR regression: 23 annotated file(s) < floor 24`
//                                                                    (268.7 s)
//                So 23 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-08-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-04 (plan 164.4-09) — THE SIXTH FILE MOVE, and a REDUCED
// batch. The blocks above STAY as lineage. Five NEW gate files — the
// wizard-session tenant-scope index, the wizard composite fence, the
// weight-snapshot seed SECDEF trigger, the csv-finalize auth guard and the
// resync-retry single-job substrate — were annotated to completion,
// 5 + 5 + 4 + 3 + 3 = 20 sections.
//
// ⚠️ The plan projected SIX files / 23 sections. The sixth,
// test_compute_jobs_error_kind_copy_parity.sql, is UN-BASELINEABLE on today's
// lane: the only migration that widens compute_jobs_error_kind_check to admit
// 'orphaned' hard-RAISEs when pg_cron is absent. It stays in `pending:` and is
// deferred to the plan that hosts pg_cron on the lane ([REDUNDER-PGCRON]).
// The floors below are therefore ratcheted to what the run PRINTED, not to the
// plan's arithmetic.
//
//   VALUE        28 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-04, at HEAD ff2a3f4a.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 28/71
//                  arms: 239/239/0   (executed/annotated/waived)
//                  biting: 239
//                  lane-invocations: 239
//                  per-arm lane time: mean 1.0s over 239 arm run(s)
//                  pending: 12 idiom file(s) without RED-UNDER
//                297 s wall clock on the authoring box (239 arm lanes plus 28
//                baseline and 28 restore legs).
//   COVERAGE     28 annotated gate files of 71 in supabase/tests/, namely
//                supabase/tests/test_allocator_equity_derived_rls.sql,
//                supabase/tests/test_api_keys_venue_identity_uniq.sql,
//                supabase/tests/test_capital_ownership_allocation_guard.sql,
//                supabase/tests/test_capital_ownership_column.sql,
//                supabase/tests/test_create_wizard_strategy_for_key.sql,
//                supabase/tests/test_csv_daily_returns_perkey_rls.sql,
//                supabase/tests/test_csv_finalize_atomic_fold.sql,
//                supabase/tests/test_csv_finalize_auth_guard.sql,
//                supabase/tests/test_csv_finalize_double_submit.sql,
//                supabase/tests/test_funding_fees_rls.sql,
//                supabase/tests/test_get_published_trust_signals.sql,
//                supabase/tests/test_get_verified_cohort_rank_gate.sql,
//                supabase/tests/test_ledger_refresh_composite_arm.sql,
//                supabase/tests/test_ledger_refresh_fanout.sql,
//                supabase/tests/test_ledger_refresh_staleness.sql,
//                supabase/tests/test_resync_retry_single_job.sql,
//                supabase/tests/test_scenario_downgrade_sweep.sql,
//                supabase/tests/test_scenario_shares_rls.sql,
//                supabase/tests/test_scenarios_rls.sql,
//                supabase/tests/test_strategies_private_owner_isolation.sql,
//                supabase/tests/test_strategy_analytics_series_completeness.sql,
//                supabase/tests/test_strategy_keys_rls.sql,
//                supabase/tests/test_strategy_shares_rls.sql,
//                supabase/tests/test_strategy_verifications_wizard_session_tenant_scope.sql,
//                supabase/tests/test_user_notes_dashboard_scope.sql,
//                supabase/tests/test_weight_snapshot_seed_secdef.sql,
//                supabase/tests/test_wizard_composite_fence.sql and
//                supabase/tests/test_wizard_composite_members.sql.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor, armsFloor})`), 2026-09-04:
//                  filesFloor=28 armsFloor=239  defects=0  SILENT   (298.7 s)
//                  filesFloor=29 armsFloor=240  defects=2  FIRES ->
//                    `FILES_FLOOR regression: 28 annotated file(s) < floor 29`
//                    `ARMS_FLOOR regression: 239 biting arm(s) < floor 240`
//                                                                   (295.8 s)
//                So 28/239 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-09-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-04 (plan 164.4-10) — batch 7, the LAST non-mixed files.
// The blocks above STAY as lineage. Four NEW gate files, 2 sections each.
//
//   VALUE        32 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-04, at HEAD 3a81a284. (Measured at ccc4f51e; the only
//                commit between them, 3a81a284, touches TODOS.md alone —
//                nothing the runner reads, verified with `git diff --name-only
//                ccc4f51e..HEAD -- scripts/ supabase/ src/ .github/ CLAUDE.md`
//                returning empty.)
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 32/71
//                  arms: 247/247/0   (executed/annotated/waived)
//                  biting: 247
//                  lane-invocations: 247
//                  per-arm lane time: mean 1.0s over 247 arm run(s)
//   SAMPLE SIZE  247 arms executed, all 247 `RED (identity ok)`, 0 defects.
//                316 s wall clock, 32 baseline and 32 restore legs.
//   COVERAGE     32 annotated gate files of 71. The four added this batch are
//                supabase/tests/test_allocator_equity_pre_terminus_flag.sql,
//                supabase/tests/test_enqueue_compute_job_dedupe_non_terminal
//                  .sql,
//                supabase/tests/test_metrics_by_basis_write.sql and
//                supabase/tests/test_set_compute_job_progress.sql.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor, armsFloor})`), 2026-09-04:
//                  filesFloor=32 armsFloor=247  defects=0  SILENT   (320.7 s)
//                  filesFloor=33 armsFloor=248  defects=2  FIRES ->
//                    `FILES_FLOOR regression: 32 annotated file(s) < floor 33`
//                    `ARMS_FLOOR regression: 247 biting arm(s) < floor 248`
//                                                                   (324.0 s)
//                So 32/247 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-10-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-04 (plan 164.4-11) — batch 8, the SEVEN ⚠️ mixed files
// and the LAST file move of Phase 164.4. The blocks above STAY as lineage.
//
//   VALUE        39 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-04, at HEAD 1aaba266.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 39/71
//                  arms: 262/262/0   (executed/annotated/waived)
//                  biting: 262
//                  lane-invocations: 262
//                  per-arm lane time: mean 1.0s over 262 arm run(s)
//   SAMPLE SIZE  262 arms executed, all 262 `RED (identity ok)`, 0 defects.
//                358 s wall clock, 39 baseline and 39 restore legs.
//   COVERAGE     39 annotated gate files of 71. The seven added this batch are
//                supabase/tests/test_api_keys_exchange_not_user_writable.sql,
//                supabase/tests/test_api_keys_insert_not_client_writable.sql,
//                supabase/tests/test_guard_wizard_draft_updates_auth_uid.sql,
//                supabase/tests/test_profiles_privileged_columns_locked.sql,
//                supabase/tests/test_strategy_keys_publish_integrity.sql,
//                supabase/tests/test_sync_status_marked_refresh_protected.sql
//                  and
//                supabase/tests/test_wizard_session_idempotency.sql.
//                The EXACT 39-name list is pinned in
//                src/__tests__/mutation-annotation-parser.test.ts's scanCorpus
//                assertion, which is where to read it rather than here.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor, armsFloor})`), 2026-09-04:
//                  filesFloor=39 armsFloor=262  defects=0  SILENT   (352.8 s)
//                  filesFloor=40 armsFloor=263  defects=2  FIRES ->
//                    `FILES_FLOOR regression: 39 annotated file(s) < floor 40`
//                    `ARMS_FLOOR regression: 262 biting arm(s) < floor 263`
//                                                                   (349.3 s)
//                So 39/262 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-11-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-05 (plan 164.4.1-02) — the FIRST file move of Phase
// 164.4.1 PGCRON-LANE, on a pg-lane that now PRELOADS pg_cron (plan 01). The
// blocks above STAY as lineage.
//
//   VALUE        41 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-05, at HEAD f1311fbf.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 1
//                  coverage: files 41/71
//                  arms: 272/272/0   (executed/annotated/waived)
//                  biting: 272
//                  lane-invocations: 272
//                  per-arm lane time: mean 1.0s over 272 arm run(s)
//                ⚠️ exit 1, and that is EXPECTED in this interval, not a
//                regression: the run carries EXACTLY ONE defect,
//                `lane-blocked-stale`, because plan 01 made pg_cron available
//                while three files are still classified `lane-blocked`. That is
//                the tripwire of success criterion 3 doing its job; it clears at
//                plan 05. Every arm still scored `RED (identity ok)`.
//   SAMPLE SIZE  272 arms executed, all 272 `RED (identity ok)`, no defect of
//                any OTHER kind. The two independent tallies AGREE: `arms:`
//                executed 272 and `lane-invocations:` 272. 371 s wall clock, 41
//                baseline and 41 restore legs beside the 272 arm lanes. The 41
//                per-file `biting` counts SUM to 272.
//   COVERAGE     41 annotated gate files of 71. The two added this batch are
//                supabase/tests/test_compute_jobs_error_kind_copy_parity.sql
//                  (3 sections — the corpus's LAST `pending:` file, blocked
//                   only through its APPLY LIST) and
//                supabase/tests/test_derive_allocator_keys_fanout.sql
//                  (7 sections — blocked through its OWN TEXT, a
//                   pg_cron-conditional RAISE NOTICE at :169).
//                Proving BOTH shapes was the point of taking these two first:
//                they are the cheapest possible check that plan 01's substrate
//                is complete in both directions. The EXACT 41-name list is
//                pinned in src/__tests__/mutation-annotation-parser.test.ts.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor, armsFloor})`), 2026-09-05:
//                  filesFloor=41 armsFloor=272  defects=1  kinds=
//                    ["lane-blocked-stale"]                       (367.9 s)
//                  filesFloor=42 armsFloor=273  defects=3  kinds=
//                    ["lane-blocked-stale","floor","floor"] ->
//                    `FILES_FLOOR regression: 41 annotated file(s) < floor 42`
//                    `ARMS_FLOOR regression: 272 biting arm(s) < floor 273`
//                                                                 (368.7 s)
//                So 41/272 is exactly the separation point, not a value below
//                it — the tripwire row is present in BOTH directions and is
//                therefore not what makes the second run fire.
//   RECORD       .planning/phases/164.4.1-pgcron-lane-put-pg-cron-on-the-
//                throwaway-pg-lane-and-retire/164.4.1-02-SUMMARY.md
//
// CURRENCY, stated where the VALUE is: RE-DERIVED 2026-09-05 by measurement
// (plan 164.4.1-02). Measured coverage 41 of 71 — value RAISED from 39. The
// remaining 30 of the 71 are NOT silently dropped: the runner prints all of
// them by name on every run — 27 `unreachable:` (they raise outside the
// identity idiom; out of scope by founder decision, TODOS [REDUNDER-NONIDIOM])
// and 3 `lane-blocked:`, which plans 03-05 of this phase take. `pending:` is
// now EMPTY, measured: the one name it carried
// (test_compute_jobs_error_kind_copy_parity.sql) is annotated, which is the
// retirement of [REDUNDER-PGCRON] the founder chose over widening it. The
// 2026-09-04 block above stays as the dated record of the 39-file corpus.
//
// ⭐ RE-DERIVED 2026-09-05 (plan 164.4.1-03) — the SECOND file move of Phase
// 164.4.1 PGCRON-LANE. The blocks above STAY as lineage.
//
//   VALUE        42 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-05, at HEAD 65c506cd.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 1
//                  coverage: files 42/71
//                  arms: 296/297/1   (executed/annotated/waived)
//                  biting: 296
//                  lane-invocations: 296
//                  per-arm lane time: mean 1.0s over 296 arm run(s)
//                ⚠️ exit 1 on TWO defects in this interval, and both are
//                deliberate rather than a regression. The first is plan 01's
//                tripwire, `lane-blocked-stale` — pg_cron is AVAILABLE while
//                two files are still classified `lane-blocked` — and it clears
//                at plan 05. The second is a `floor` defect reading
//                `WAIVED_CEILING exceeded: 1 waived arm(s) > ceiling 0`: this
//                batch met an arm with NO first-failure mutation and left it
//                loud instead of raising the ceiling, which is a founder call.
//                See the WAIVED_CEILING block below and the RED-UNDER prose at
//                `3/JOB-05` in the gate. Every arm that EXECUTED scored
//                `RED (identity ok)`.
//   SAMPLE SIZE  296 arms executed, all 296 `RED (identity ok)`, no defect of
//                any OTHER kind. The two independent tallies AGREE: `arms:`
//                executed 296 and `lane-invocations:` 296. 42 baseline and 42
//                restore legs beside the 296 arm lanes. The 42 per-file
//                `biting` counts SUM to 296.
//   COVERAGE     42 annotated gate files of 71. The one added this batch is
//                supabase/tests/test_retention_orphaned_running.sql
//                  (25 sections — the RAISE-on-absent-pg_cron spelling
//                   PATTERNS C1 calls "the one to follow", and the first file
//                   in the corpus whose Parts 2 and 3 read the DEPLOYED
//                   cron.job.command as their ORACLE and EXECUTE it).
//                The EXACT 42-name list is pinned in
//                src/__tests__/mutation-annotation-parser.test.ts.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({scopeDir:"supabase/tests", filesFloor,
//                armsFloor, log:()=>{}})`), 2026-09-05:
//                  filesFloor=42 armsFloor=296  defects=2  kinds=
//                    ["lane-blocked-stale","floor"]               (396.2 s)
//                  filesFloor=43 armsFloor=297  defects=4  kinds=
//                    ["lane-blocked-stale","floor","floor","floor"] ->
//                    `FILES_FLOOR regression: 42 annotated file(s) < floor 43`
//                    `ARMS_FLOOR regression: 296 biting arm(s) < floor 297`
//                                                                 (396.5 s)
//                So 42/296 is exactly the separation point, not a value below
//                it. ⭐ BOTH pre-existing rows — the tripwire AND the
//                waiver-ceiling breach — are present in BOTH directions, which
//                is what proves neither of them is what makes the second run
//                fire.
//   RECORD       .planning/phases/164.4.1-pgcron-lane-put-pg-cron-on-the-
//                throwaway-pg-lane-and-retire/164.4.1-03-SUMMARY.md
//
// CURRENCY, stated where the VALUE is: RE-DERIVED 2026-09-05 by measurement
// (plan 164.4.1-03). Measured coverage 42 of 71 — value RAISED from 41. The
// remaining 29 of the 71 are still printed by name on every run: 27
// `unreachable:` (out of scope by founder decision, TODOS [REDUNDER-NONIDIOM])
// and 2 `lane-blocked:`, which plans 04 and 05 of this phase take. `pending:`
// stays EMPTY, measured. The 2026-09-05 plan-02 block above stays as the dated
// record of the 41-file corpus.
//
// ⭐ RE-DERIVED 2026-09-05 (plan 164.4.1-04) — the THIRD file move of Phase
// 164.4.1 PGCRON-LANE. The blocks above STAY as lineage.
//
//   VALUE        43 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-05, at HEAD fcbc0159 plus this plan's working tree.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 1
//                  coverage: files 43/71
//                  arms: 324/324/0   (executed/annotated/waived)
//                  biting: 324
//                  lane-invocations: 324
//                  per-arm lane time: mean 1.1s over 324 arm run(s)
//                ⚠️ exit 1 on exactly ONE defect, and it is plan 01's tripwire:
//                `lane-blocked-stale` — pg_cron is AVAILABLE while ONE file
//                (test_reconcile_dropped_enqueue_sweep.sql) is still classified
//                `lane-blocked`. It clears at plan 05. Any OTHER defect kind in
//                this interval is a regression. ⭐ The `floor` defect plan 03's
//                block above records is GONE: `arms:` and `biting:` are the
//                same number again and W is back to 0, because commit fcbc0159
//                RECLASSIFIED the retention gate's unfalsifiable `3/JOB-05`
//                instead of waiving it.
//   SAMPLE SIZE  324 arms executed, all 324 `RED (identity ok)`, no defect of
//                any OTHER kind. The two independent tallies AGREE: `arms:`
//                executed 324 and `lane-invocations:` 324. 43 baseline and 43
//                restore legs beside the 324 arm lanes. The 43 per-file
//                `biting` counts SUM to 324.
//   COVERAGE     43 annotated gate files of 71. The one added this batch is
//                supabase/tests/test_strategy_analytics_stuck_computing_reaper.sql
//                  (28 sections — the RAISE NOTICE 'SKIP' spelling PATTERNS C1
//                   calls the older of the two, and the largest file in the
//                   corpus whose withheld Parts would have baselined GREEN
//                   either way. Its apply list is SIZED so the baseline prints
//                   ZERO gate-owned skip lines, which is the measurement that
//                   makes its twins falsifiable at all.)
//                The EXACT 43-name list is pinned in
//                src/__tests__/mutation-annotation-parser.test.ts.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({scopeDir:"supabase/tests", filesFloor,
//                armsFloor, log:()=>{}})`), 2026-09-05:
//                  filesFloor=43 armsFloor=324  defects=1  kinds=
//                    ["lane-blocked-stale"]                       (442.3 s)
//                  filesFloor=44 armsFloor=325  defects=3  kinds=
//                    ["lane-blocked-stale","floor","floor"] ->
//                    `FILES_FLOOR regression: 43 annotated file(s) < floor 44`
//                    `ARMS_FLOOR regression: 324 biting arm(s) < floor 325`
//                                                                 (441.3 s)
//                So 43/324 is exactly the separation point, not a value below
//                it. ⭐ The tripwire row is present in BOTH directions, which is
//                what proves it is not what makes the second run fire.
//   RECORD       .planning/phases/164.4.1-pgcron-lane-put-pg-cron-on-the-
//                throwaway-pg-lane-and-retire/164.4.1-04-SUMMARY.md
//
// CURRENCY, stated where the VALUE is: RE-DERIVED 2026-09-05 by measurement
// (plan 164.4.1-04). Measured coverage 43 of 71 — value RAISED from 42. The
// remaining 28 of the 71 are still printed by name on every run: 27
// `unreachable:` (out of scope by founder decision, TODOS [REDUNDER-NONIDIOM])
// and 1 `lane-blocked:`, which plan 05 of this phase takes. `pending:` stays
// EMPTY, measured. The 2026-09-05 plan-03 block above stays as the dated record
// of the 42-file corpus.
//
// ⭐ RE-DERIVED 2026-09-05 (plan 164.4.1-05) — the FOURTH and LAST file move of
// Phase 164.4.1 PGCRON-LANE, and the run that CLEARS the tripwire. The blocks
// above STAY as lineage.
//
//   VALUE        44 — read off the run's own `coverage:` line, not counted here.
//   DATE         2026-09-05, at HEAD b3e13011.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 44/71
//                  lane-blocked: 0 file(s) …
//                  lane-probe: pg_cron AVAILABLE — lane-blocked class is STALE
//                    pending: 0 idiom file(s) without RED-UNDER —
//                  arms: 363/363/0   (executed/annotated/waived)
//                  biting: 363
//                  lane-invocations: 363
//                  per-arm lane time: mean 1.1s over 363 arm run(s)
//                  ✅ No defects. Every annotated arm bit its own arm first.
//                ⭐ EXIT 0. This is the first run since plan 01 that does NOT
//                carry `lane-blocked-stale`: the class is EMPTY because the
//                fourth and last file left it BY ANNOTATION. Nothing in the
//                classifier (`parse.mjs gateNeedsPgCron`), in the probe fixture
//                or in the probe/defect code here was touched — the defect at
//                the probe leg is gated on `laneBlockedFiles.length > 0` and
//                simply does not fire. The tripwire stays live for any FUTURE
//                unannotated pg_cron gate, and SELF-TEST 17/17 still proves it
//                on the synthetic corpus.
//                ⚠️ The `lane-probe:` sentence still reads "lane-blocked class
//                is STALE" while the class is empty. That wording is now
//                false-reading and plan 06 corrects it AT THE SOURCE; it is
//                deliberately NOT touched here, because changing what the
//                tripwire says in the same commit that clears it is exactly the
//                move this phase exists to refuse.
//   SAMPLE SIZE  363 arms executed, all 363 `RED (identity ok)`, no defect of
//                any kind. The two independent tallies AGREE: `arms:` executed
//                363 and `lane-invocations:` 363. 44 baseline and 44 restore
//                legs beside the 363 arm lanes. The 44 per-file `biting` counts
//                SUM to 363.
//   COVERAGE     44 annotated gate files of 71. The one added this batch is
//                supabase/tests/test_reconcile_dropped_enqueue_sweep.sql
//                  (39 sections — the largest file in the phase. Its Parts 2-4
//                   read the DEPLOYED cron.job.command and EXECUTE it, so the
//                   arms are behavioural rather than textual; every body twin
//                   targets 20260819150000, the LAST writer, because
//                   cron.schedule upserts by NAME and an edit to either earlier
//                   scheduling migration is overwritten. MEASURED by ablation.)
//                The EXACT 44-name list is pinned in
//                src/__tests__/mutation-annotation-parser.test.ts.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({scopeDir:"supabase/tests", filesFloor,
//                armsFloor, log:()=>{}})`), 2026-09-05:
//                  filesFloor=44 armsFloor=363  defects=0  SILENT  (486.4 s)
//                  filesFloor=45 armsFloor=364  defects=2  kinds=
//                    ["floor","floor"] ->
//                    `FILES_FLOOR regression: 44 annotated file(s) < floor 45`
//                    `ARMS_FLOOR regression: 363 biting arm(s) < floor 364`
//                                                                 (490.4 s)
//                So 44/363 is exactly the separation point, not a value below
//                it. ⭐ Unlike every block since plan 01, the FIRST direction is
//                now defect-FREE: there is no tripwire row left to subtract.
//   RECORD       .planning/phases/164.4.1-pgcron-lane-put-pg-cron-on-the-
//                throwaway-pg-lane-and-retire/164.4.1-05-SUMMARY.md
//
// CURRENCY, stated where the VALUE is: RE-DERIVED 2026-09-05 by measurement
// (plan 164.4.1-05). Measured coverage 44 of 71 — value RAISED from 43. This is
// PHASE 164.4.1's END STATE for the annotated corpus: `lane-blocked:` is 0 and
// `pending:` is 0, both measured, so the remaining 27 of the 71 are ALL
// `unreachable:` (out of scope by founder decision, TODOS [REDUNDER-NONIDIOM])
// and every one of them is printed by name on every run. 44 + 0 + 27 + 0 + 0 =
// 71. The 2026-09-05 plan-04 block above stays as the dated record of the
// 43-file corpus.
//
// ⭐ RE-MEASURED 2026-09-05 (review fix, findings CR-01/CR-02 of
// 164.4.1-REVIEW.md). Value UNCHANGED at 44 — the reclassification of
// `3/JOB-04` and `4/JOB-04` removed two SECTIONS from
// test_reconcile_dropped_enqueue_sweep.sql (39 -> 37) but no FILE left the
// annotated set, so `coverage:` is still 44/71. Read off the run's own line:
//   `node scripts/mutation-runner/run.mjs`
//     coverage: files 44/71
//     lane-blocked: 0 file(s) …
//     lane-probe: pg_cron AVAILABLE — lane-blocked class is empty, as a hosting lane requires
//       pending: 0 idiom file(s) without RED-UNDER —
//     arms: 361/361/0   (executed/annotated/waived)
//     biting: 361
//     lane-invocations: 361
//     per-arm lane time: mean 1.1s over 361 arm run(s)
// The paired ARMS_FLOOR move (363 -> 361) and its own separation measurement
// are in the block below.
//
// ⭐ RE-DERIVED 2026-09-06 BY MEASUREMENT (phase 164.2, plan 07). Value RAISED
// from 44 to 45 — ONE new annotated file,
// supabase/tests/test_sync_status_curated_sentence_survives.sql, the gate that
// PERFORMS a compute_jobs transition and reads the curated computation_error
// sentence back (criterion 1). The corpus also grew by one file (71 -> 72),
// which is that same file, so the OUT-of-scope classes did not move:
// 45 + 0 lane-blocked + 27 unreachable + 0 pending = 72. Every block above
// stays as dated lineage. Read off the run's own line, never typed from a
// plan's prose:
//   `node scripts/mutation-runner/run.mjs`
//     coverage: files 45/72
//     lane-blocked: 0 file(s) …
//     lane-probe: pg_cron AVAILABLE — lane-blocked class is empty, as a hosting lane requires
//       pending: 0 idiom file(s) without RED-UNDER —
//     arms: 369/369/0   (executed/annotated/waived)
//     biting: 369
//     lane-invocations: 369
//     per-arm lane time: mean 1.1s over 369 arm run(s)
//     ✅ No defects. Every annotated arm bit its own arm first.
//   SEPARATION   Measured on a real full-corpus lane run, same tree:
//                  FILES_FLOOR=46 (one higher) -> defect ->
//                    `FILES_FLOOR regression: 45 annotated file(s) < floor 46`
//                  FILES_FLOOR=45 (this value) -> 0 defects, EXIT 0
//                So 45 is the separation point, not a value below it.
// The paired ARMS_FLOOR move (361 -> 369) is in the block below.
//
// ⭐ RE-DERIVED 2026-09-07 BY MEASUREMENT (phase 164.7, plan 05). Value RAISED
// from 45 to 46 — ONE new annotated file,
// supabase/tests/test_analytics_service_settings_and_vault_tick.sql (phase
// 164.7 plan 02), the gate over public.match_engine_cron_tick() and
// public.system_settings. Its seven machine identities are 0, V1, U1, C1, R1,
// R2 and R3. The corpus also grew by exactly that one file (72 -> 73), so the
// OUT-of-scope classes did not move:
// 46 + 0 lane-blocked + 27 unreachable + 0 pending = 73. Every block above
// stays as dated lineage.
//   DATE         2026-09-07, on the phase-164.7-appsettings branch at d193e4cd
//                plus this plan's working tree (the five lineage headers of
//                Task 2 are comment-only additions to migrations and were
//                present for the two separation runs; run 1 below measured the
//                SAME 380 arms without them, which is the evidence that a
//                masthead comment moved no arm).
//   COMMAND      `node scripts/mutation-runner/run.mjs` (full corpus, macOS,
//                PGBIN=/opt/homebrew/opt/postgresql@16/bin), read off the run's
//                own lines and never typed from a plan's prose:
//                  coverage: files 46/73
//                  lane-blocked: 0 file(s) …
//                  lane-probe: pg_cron AVAILABLE — lane-blocked class is empty, as a hosting lane requires
//                    pending: 0 idiom file(s) without RED-UNDER —
//                  arms: 380/380/0   (executed/annotated/waived)
//                  biting: 380
//                  lane-invocations: 380
//                  per-arm lane time: mean 1.1s over 380 arm run(s)
//                  ✅ No defects. Every annotated arm bit its own arm first.
//   ⚠️ TWO twins in the new file are NOT the ones its plan specified, and the
//                difference was MEASURED rather than argued
//                (164.7-02-NEUTER.log): C1's planned vault-key rename made arm
//                U1 the first failure (`WRONG-ARM(U1)`), and R3's planned
//                `DROP POLICY system_settings_service_all` reported `no-red`
//                because `service_role` is BYPASSRLS — a property of every
//                `*_service_all` policy in this repository, not of that table.
//                Both were replaced with twins that bite, so all seven count.
//   SEPARATION   Measured on real full-corpus lane runs, same tree:
//                  FILES_FLOOR=47 (one higher) -> defect ->
//                    `FILES_FLOOR regression: 46 annotated file(s) < floor 47`
//                    (beside the paired ARMS_FLOOR regression)   exit 1, 528 s
//                  FILES_FLOOR=46 (this value) -> 0 defects, EXIT 0      614 s
//                So 46 is the separation point, not a value below it.
//   ⛔ THE STALE DIRECTION IS NOT THIS RUNNER'S, AND THIS PLAN MEASURED IT
//                RATHER THAN INHERITING THE EARLIER BLOCKS' WORDING. A full
//                corpus run with the floors left stale-low at 45/369 on this
//                46-file tree EXITS 0 with `✅ No defects` (531 s): the gate
//                path is `if (annotatedFiles < filesFloor)`, so a floor BELOW
//                the corpus is invisible here BY CONSTRUCTION. The lower
//                direction is caught one layer up, by
//                src/__tests__/mutation-runner-floors.test.ts, which failed on
//                that same tree with
//                  `RATCHET STALE: 46 of 73 gate files are now annotated but
//                   FILES_FLOOR is still 45. Raise FILES_FLOOR in
//                   scripts/mutation-runner/run.mjs to 46.`
//                beside the paired ARMS_FLOOR message. All three runs and both
//                vitest readings are in 164.7-05-FLOORS.log with their exit
//                codes. ⚠️ A future plan must not read "separated in both
//                directions" as "the runner reports both" — it does not, and
//                expecting it to would let a stale ratchet read as a green gate.
// The paired ARMS_FLOOR move (369 -> 380) is in the block below.
//   RECORD       .planning/phases/164.7-appsettings-every-app-guc-reader-moves-
//                to-a-mechanism-this-p/164.7-05-SUMMARY.md
// ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 01): 46 -> 47. ONE
//                new annotated gate, supabase/tests/test_prod_prober_cadence.sql
//                (two arms, G and S — see that file's own header). MEASURED on
//                a clean-tree full-corpus lane run, READ OFF THE RUNNER'S OWN
//                OUTPUT: `coverage: files 47/74`, `arms: 397/397/0`,
//                `biting: 397`, `lane-invocations: 397` (the two independent
//                tallies AGREE), `lane-blocked: 0 file(s)`, `lane-probe:
//                pg_cron AVAILABLE`, `pending: 0`, `✅ No defects`, exit 0,
//                mean 2.0s/arm over 397 arm run(s).
//                SEPARATED in both directions on `src/__tests__/mutation-runner-floors.test.ts`'s
//                fast re-derivation (no lane needed — that test statically
//                re-scans the corpus): FILES_FLOOR=48 gives `REGRESSION: 47 of
//                74 gate files are annotated, below the pinned floor of 48` and
//                FAILS; FILES_FLOOR=46 (the stale-low direction) gives
//                `RATCHET STALE: 47 of 74 gate files are now annotated but
//                FILES_FLOOR is still 46` and FAILS; FILES_FLOOR=47 PASSES.
// ⚠️ CURRENCY 2026-09-19 (Phase 164.5.1.4 SYNCCURSOR, review WR-05): 47 -> 48.
//                ONE new annotated gate,
//                supabase/tests/test_strategy_sync_cursors_rls.sql — the
//                behavioural RLS gate over public.strategy_sync_cursors (nine
//                arms: SEED 1, GRANT 1, RLS 1-2, POLICY 1-4, RESTORE 1; see that
//                file's own header). The paired ARMS_FLOOR move (402 -> 411) is
//                in the block below.
//                ⛔ THIS ENTRY IS SEPARATED ON THE FAST VITEST RE-DERIVATION
//                ONLY, not on a full-corpus lane run — the gate's own
//                calibration (`9/9 RED (identity ok)`, `biting: 9`,
//                `lane-invocations: 9`, restore leg exit 0, `No defects`) was
//                measured by the plan that ADDED the file, and this edit only
//                absorbs it into the ratchet. Said plainly rather than implied,
//                because every entry above this one cites a lane run and a
//                reader would otherwise assume one here too.
//                MEASURED over `scanCorpus` at this commit: `filesTotal 75`,
//                `annotated 48`, `totalAnchored 411`, `waivers 0`; and
//                `--parse-only` exits 0 with `✅ No static defects`.
//                SEPARATED in both directions on
//                `src/__tests__/mutation-runner-floors.test.ts`'s fast
//                re-derivation (no lane needed — that test statically re-scans
//                the corpus): FILES_FLOOR=49 gives `REGRESSION: 48 of 75 gate
//                files are annotated, below the pinned floor of 49. Annotations
//                were removed.` and FAILS; FILES_FLOOR=47 (the stale-low
//                direction, i.e. this constant's PRE-EDIT value) gives `RATCHET
//                STALE: 48 of 75 gate files are now annotated but FILES_FLOOR is
//                still 47. Raise FILES_FLOOR in scripts/mutation-runner/run.mjs
//                to 48.` and FAILS; FILES_FLOOR=48 PASSES. WAIVED_CEILING stays
//                0 (0 waivers, corpus-wide).
//
// ⭐ RE-DERIVED 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2) — the arrival
//                of supabase/tests/test_api_keys_sync_status_sign_in_failed.sql
//                (the D-11 arm B CHECK-widening gate, two arms), moving
//                FILES_FLOOR 48 -> 49. The paired ARMS_FLOOR move (423 -> 425)
//                is in the block below.
//                MEASURED via a full lane run,
//                `node scripts/mutation-runner/run.mjs`: `coverage: files
//                49/76`, `arms: 425/425/0`, `biting: 425`,
//                `lane-invocations: 425` (the two independent tallies AGREE),
//                `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`,
//                `✅ No defects. Every annotated arm bit its own arm first.`,
//                exit 0. Per-file line: `test_api_keys_sync_status_sign_in_
//                failed.sql: sections 2 / judged 2 / annotated 2 / waived 0 /
//                biting 2`. WAIVED_CEILING stays 0 — no waiver was added.
//                SEPARATED on `src/__tests__/mutation-runner-floors.test.ts`'s
//                fast re-derivation, run BEFORE this edit (the pre-edit value
//                48 is the stale-low direction): `RATCHET STALE: 49 of 76 gate
//                files are now annotated but FILES_FLOOR is still 48. Raise
//                FILES_FLOOR in scripts/mutation-runner/run.mjs to 49.` FAILS
//                at the old value; FILES_FLOOR=49 PASSES.
//
// ⭐ RE-DERIVED 2026-09-24 (Phase 164.6 GATE-HYGIENE, review fix round 1) — the
//                arrival of supabase/tests/test_cron_runs_rls.sql (the
//                rls-policy-auditor's note (a): anon and a non-admin
//                authenticated user read ZERO cron_runs rows, beside an admin
//                anti-vacuity control; three arms), moving FILES_FLOOR 49 -> 50
//                and the denominator 76 -> 77. The paired ARMS_FLOOR move
//                (428 -> 445) is in the block below.
//                MEASURED via ONE full lane run with no file edited during it,
//                `node scripts/mutation-runner/run.mjs`: `scope: FULL 50/50
//                annotated files`, `coverage: files 50/77`, `arms:
//                445/445/0`, `biting: 445`, `lane-invocations: 445 … plus 50
//                baseline / 50 restore leg(s)` (the two independent tallies
//                AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`,
//                `unreachable: 27`, `✅ No defects. Every annotated arm bit its
//                own arm first.`, exit 0. Per-file line:
//                `test_cron_runs_rls.sql: sections 3 / judged 3 / annotated 3 /
//                waived 0 / biting 3`. WAIVED_CEILING stays 0.
//
// ⭐ RE-DERIVED 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03) — the arrival
//                of supabase/tests/test_mark_rpc_bridge_advisory_lock.sql (the
//                LANE-ONLY two-backend dblink gate over the per-strategy
//                bridge lock in both terminal mark RPCs, arms L1-L4), moving
//                FILES_FLOOR 50 -> 51 and the denominator 77 -> 78. The paired
//                ARMS_FLOOR move (449 -> 453) is in the block below.
//                MEASURED via full lane runs, `node scripts/mutation-runner/
//                run.mjs`: `scope: FULL 51/51 annotated files`, `coverage:
//                files 51/78`, `arms: 453/453/0`, `biting: 453`,
//                `lane-invocations: 453 … plus 51 baseline / 51 restore
//                leg(s)` (the two independent tallies AGREE), `lane-blocked:
//                0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`,
//                `pending: 0`. Per-file line: `test_mark_rpc_bridge_advisory_
//                lock.sql: sections 4 / judged 4 / annotated 4 / waived 0 /
//                biting 4`. The final run, at this constant, printed `✅ No
//                defects. Every annotated arm bit its own arm first.`, exit 0.
//                SEPARATED on `src/__tests__/mutation-runner-floors.test.ts`,
//                run with the pre-edit value 50 (the stale-low direction):
//                `RATCHET STALE: 51 of 78 gate files are now annotated but
//                FILES_FLOOR is still 50. Raise FILES_FLOOR in
//                scripts/mutation-runner/run.mjs to 51.` FAILS; 51 PASSES.
//                WAIVED_CEILING stays 0.
//
// ⭐ RE-DERIVED 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03, PR B) — the
//                arrival of supabase/tests/test_api_keys_account_identity.sql,
//                the gate for migration 20260925120000 (the duplicate marker,
//                the departed-history flag and its owner RPC, the reconnect
//                named refusal; 24 arms), moving FILES_FLOOR 50 -> 51 and the
//                denominator 77 -> 78. The paired ARMS_FLOOR move (449 -> 474)
//                is in the block below.
//                MEASURED via ONE full lane run with no file edited during it,
//                constants still at 50 / 449 (the stale-low direction the
//                runner cannot see), `node scripts/mutation-runner/run.mjs`:
//                `scope: FULL 51/51 annotated files`, `coverage: files 51/78`,
//                `arms: 474/474/0`, `biting: 474`, `lane-invocations: 474 …
//                plus 51 baseline / 51 restore leg(s)` (the two independent
//                tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron
//                AVAILABLE`, `unreachable: 27`, `✅ No defects. Every annotated
//                arm bit its own arm first.`, exit 0. Per-file line:
//                `test_api_keys_account_identity.sql: sections 24 / judged 24 /
//                annotated 24 / waived 0 / biting 24`. The stale-low direction
//                was observed in src/__tests__/mutation-runner-floors.test.ts
//                before this edit: `RATCHET STALE: 51 of 78 gate files are now
//                annotated but FILES_FLOOR is still 50.` WAIVED_CEILING stays 0.
//
// ⭐ RE-DERIVED 2026-09-26 (merge of origin/main into Phase 164.5.2
//                BRIDGELOCK) — the UNION of the two blocks above. Each side
//                added ONE new gate file over the common base (50 annotated /
//                77 total): test_mark_rpc_bridge_advisory_lock.sql (this
//                branch) and test_api_keys_account_identity.sql (origin/main).
//                Both are in the corpus, so FILES_FLOOR moves 51 -> 52 and the
//                denominator 78 -> 79. MEASURED via ONE full lane run on the
//                merged tree, `node scripts/mutation-runner/run.mjs`:
//                `scope: FULL 52/52 annotated files`, `coverage: files 52/79`,
//                with the ARMS_FLOOR union recorded in the block below.
//                WAIVED_CEILING stays 0.
//
// ⭐ RE-DERIVED 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05) — the arrival
//                of supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql
//                (the gate for migration 20260927120000: a due failed_retry
//                job beside a pending twin of the same (kind, partition)
//                never makes a claim entry point raise 23505; 15 arms over
//                the four partitions of claim_compute_jobs and both
//                claim_compute_jobs_with_priority overloads), moving
//                FILES_FLOOR 52 -> 53 and the denominator 79 -> 80. The paired
//                ARMS_FLOOR move (491 -> 506) is in the block below.
//                MEASURED via ONE full lane run with no file edited during it,
//                constants still at 52 / 491 (the stale-low direction the
//                runner cannot see), `node scripts/mutation-runner/run.mjs`:
//                `scope: FULL 53/53 annotated files`, `coverage: files 53/80`,
//                `arms: 506/506/0`, `biting: 506`, `lane-invocations: 506 …
//                plus 53 baseline / 53 restore leg(s)` (the two independent
//                tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron
//                AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 1.2s
//                over 506 arm run(s)`, `✅ No defects. Every annotated arm bit
//                its own arm first.`, exit 0, wall clock 710 s (under the
//                20-minute `sql-mutation` ceiling). Per-file line:
//                `test_claim_compute_jobs_failed_retry_pending_pair.sql:
//                sections 9 / judged 15 / annotated 15 / waived 0 / biting 15`.
//                SEPARATED in BOTH directions: at 54 (with ARMS_FLOOR 507) a
//                full lane run exits 1 naming `FILES_FLOOR regression: 53
//                annotated file(s) < floor 54`; at 52 the runner cannot see
//                it and src/__tests__/mutation-runner-floors.test.ts FAILS
//                with `RATCHET STALE: 53 of 80 gate files are now annotated
//                but FILES_FLOOR is still 52. Raise FILES_FLOOR in
//                scripts/mutation-runner/run.mjs to 53.`; 53 PASSES. Each
//                separation edit was restored from a byte backup and proved
//                with cmp. WAIVED_CEILING stays 0.
//
// ⭐ MOVED 2026-09-29 (Phase 167.1.2 ACCOUNTTRUTH PR C2, review fix B, WR-04),
//                53 -> 54: plan 12's NEW gate file supabase/tests/test_refresh_
//                fanout_zero_snapshot_bootstrap.sql (the zero-snapshot bootstrap
//                of migration 20260928140000, 32 arms after its review rounds)
//                reached this branch without its census commits. The
//                denominator moves with it, 80 -> 81. MEASURED via ONE full lane
//                run at a6fc18e45, no file edited during it, constants still at
//                53 / 513 (the stale-low direction the runner cannot see), `node
//                scripts/mutation-runner/run.mjs`: `scope: FULL 54/54 annotated
//                files`, `coverage: files 54/81`, `arms: 545/545/0`, `biting:
//                545`, `lane-invocations: 545 … plus 54 baseline / 54 restore
//                leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`,
//                `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm
//                lane time: mean 1.3s over 545 arm run(s)`, `✅ No defects. Every
//                annotated arm bit its own arm first.`, exit 0. Per-file line:
//                `test_refresh_fanout_zero_snapshot_bootstrap.sql: sections 27 /
//                judged 32 / annotated 32 / waived 0 / biting 32`. The stale-low
//                direction was observed first in src/__tests__/mutation-runner-
//                floors.test.ts: `RATCHET STALE: 54 of 81 gate files are now
//                annotated but FILES_FLOOR is still 53.` WAIVED_CEILING stays 0.
//
// ⭐ RE-DERIVED 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06), 54 -> 55: the
//                NEW gate supabase/tests/test_compute_job_fence_errcode.sql
//                (the gate for migration 20261001120000: the four claim-token
//                fence raises of defer_compute_job, mark_compute_job_done and
//                mark_compute_job_failed answer SQLSTATE 55006, never 40001,
//                which PostgREST would retry; 8 arms). The denominator moves
//                81 -> 82. MEASURED on the tree MERGED with origin/main
//                (c110555e2, which adds no gate file) via ONE full lane run with
//                no file edited during it, constants still at 54 / 545 (the
//                stale-low direction the runner cannot see), `node
//                scripts/mutation-runner/run.mjs`: `scope: FULL 55/55 annotated
//                files`, `coverage: files 55/82`, `arms: 553/553/0`, `biting:
//                553`, `lane-invocations: 553 … plus 55 baseline / 55 restore
//                leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`,
//                `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm
//                lane time: mean 1.2s over 553 arm run(s)`, `✅ No defects. Every
//                annotated arm bit its own arm first.`, exit 0, wall clock 784 s.
//                Per-file line: `test_compute_job_fence_errcode.sql: sections 8
//                / judged 8 / annotated 8 / waived 0 / biting 8`; every other
//                per-file row is unchanged. Stale-low direction OBSERVED at 54:
//                src/__tests__/mutation-runner-floors.test.ts FAILS with
//                `RATCHET STALE: 55 of 82 gate files are now annotated but
//                FILES_FLOOR is still 54. Raise FILES_FLOOR in
//                scripts/mutation-runner/run.mjs to 55.` Too-high direction
//                OBSERVED at 56 (with ARMS_FLOOR 554): a full lane run exits 1
//                naming `FILES_FLOOR regression: 55 annotated file(s) < floor
//                56`. Each separation edit was restored from a byte backup and
//                proved with cmp. WAIVED_CEILING stays 0.
//
// ⭐ RE-DERIVED 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03), 55 -> 56: the
//                NEW gate supabase/tests/test_enqueue_race_loss_40001.sql (the
//                enqueue race-loss raise of _enqueue_compute_job_internal, latest
//                definition migration 20260924230827: R1 the induced race raises
//                SQLSTATE 40001 with the race-lost message, R2 the re-run
//                enqueues a fresh pending job once the winner is done; 2 arms).
//                The denominator moves 82 -> 83. MEASURED on the tree MERGED
//                with origin/main (f18b49f8a, already the branch's merge base, so
//                the merge was a no-op) via ONE full lane run with no file edited
//                during it, constants still at 55 / 553 (the stale-low direction
//                the runner cannot see), `node scripts/mutation-runner/run.mjs`:
//                `scope: FULL 56/56 annotated files`, `coverage: files 56/83`,
//                `arms: 555/555/0`, `biting: 555`, `lane-invocations: 555 … plus
//                56 baseline / 56 restore leg(s)` (the two independent tallies
//                AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`,
//                `unreachable: 27`, `per-arm lane time: mean 1.1s over 555 arm
//                run(s)`, `✅ No defects. Every annotated arm bit its own arm
//                first.`, exit 0, wall clock 761 s. Per-file line:
//                `test_enqueue_race_loss_40001.sql: sections 2 / judged 2 /
//                annotated 2 / waived 0 / biting 2`; every other per-file row is
//                unchanged. Stale-low direction OBSERVED at 55:
//                src/__tests__/mutation-runner-floors.test.ts FAILS with
//                `RATCHET STALE: 56 of 83 gate files are now annotated but
//                FILES_FLOOR is still 55. Raise FILES_FLOOR in
//                scripts/mutation-runner/run.mjs to 56.` Too-high direction
//                OBSERVED at 57 (with ARMS_FLOOR 556): a full lane run exits 1
//                with exactly two defects, one naming `FILES_FLOOR regression: 56
//                annotated file(s) < floor 57`. Each separation edit was restored
//                from a byte backup and proved with cmp. WAIVED_CEILING stays 0.
//
// ⭐ RE-DERIVED 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05), 56 -> 58:
//                TWO NEW gates, both against the bridge
//                sync_strategy_analytics_status as migration 20261003120000
//                defines it: supabase/tests/test_sync_status_bridge_residues.sql
//                (the COMPOSITE-REREAD and RETRY-PLAIN-COMPLETE residues and the
//                hold-the-date keep, 16 arms) and the LANE-ONLY two-backend
//                supabase/tests/test_sync_status_bridge_lock.sql (the in-bridge
//                per-strategy advisory lock, 2 arms). The denominator moves
//                83 -> 85. MEASURED on the tree MERGED with origin/main (merge
//                commit d0e1398a1 over origin/main 32771e783) via ONE full lane
//                run with no file edited during it, constants still at 56 / 556
//                (the stale-low direction the runner cannot see),
//                `node scripts/mutation-floors.mjs`: `scope: FULL 58/58
//                annotated files`, `coverage: files 58/85`, `arms: 574/574/0`,
//                `biting: 574`, `lane-invocations: 574 … plus 58 baseline / 58
//                restore leg(s)` (the two independent tallies AGREE),
//                `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`,
//                `unreachable: 27`, `per-arm lane time: mean 1.1s over 574 arm
//                run(s)`, `✅ No defects. Every annotated arm bit its own arm
//                first.`, exit 0, wall clock 790 s. Per-file lines:
//                `test_sync_status_bridge_lock.sql: sections 2 / judged 2 /
//                annotated 2 / waived 0 / biting 2` and
//                `test_sync_status_bridge_residues.sql: sections 16 / judged 16 /
//                annotated 16 / waived 0 / biting 16`; every other per-file row is
//                unchanged. Stale-low direction OBSERVED at 56 on the merged tree:
//                src/__tests__/mutation-runner-floors.test.ts FAILS with
//                `RATCHET STALE: 58 of 85 gate files are now annotated but
//                FILES_FLOOR is still 56. Raise FILES_FLOOR in
//                scripts/mutation-floors.mjs to 58.` Too-high direction
//                OBSERVED at 59 (with ARMS_FLOOR 575): a full lane run exits 1
//                with exactly two defects, one naming `FILES_FLOOR regression: 58
//                annotated file(s) < floor 59`. The separation edit was restored
//                from a byte backup and proved with cmp (exit 0).
//                WAIVED_CEILING stays 0.
//
// RAISED 58 -> 59 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): the new gate
// supabase/tests/test_for_quants_leads_contact_dedupe.sql (four annotated arms,
// all on `sql` steps) took the corpus from 58 to 59 annotated files. MEASURED by
// ONE full lane run of `node scripts/mutation-runner/run.mjs`, no file edited
// during it, constants at 59 / 578 (the floors equal the measurement): `scope: FULL 59/59 annotated files`,
// `coverage: files 59/86`, `arms: 578/578/0`, `biting: 578`, `lane-invocations:
// 578 ... plus 59 baseline / 59 restore leg(s)` (the two independent tallies
// AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`,
// `per-arm lane time: mean 2.6s over 578 arm run(s)`, `No defects. Every annotated
// arm bit its own arm first.`, exit 0. Per-file line:
// `test_for_quants_leads_contact_dedupe.sql: sections 4 / judged 4 / annotated 4 /
// waived 0 / biting 4`. WAIVED_CEILING stays 0.
//
// RAISED 59 -> 60 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): the new gate
// supabase/tests/test_sync_status_analytics_scope.sql (thirteen annotated arms: S1..S6,
// C1..C4, G1..G3) took the corpus from 59 to 60 annotated files. MEASURED by ONE
// full lane run of `node scripts/mutation-runner/run.mjs` on the tree merged with
// origin/main (239106dc5), no file edited during it, constants still at 59 / 578
// (the floors read the measurement, never the other way round): `scope: FULL 60/60
// annotated files`, `lane-concurrency: 4`, `coverage: files 60/87`, `arms:
// 591/591/0`, `biting: 591`, `lane-invocations: 591 ... plus 60 baseline / 60
// restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`,
// `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean
// 3.1s over 591 arm run(s)`, `No defects. Every annotated arm bit its own arm
// first.`, exit 0. Per-file line: `test_sync_status_analytics_scope.sql: sections
// 13 / judged 13 / annotated 13 / waived 0 / biting 13`. Both directions are
// recorded under ARMS_FLOOR below. WAIVED_CEILING stays 0.
// RAISED 60 -> 61 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): the
// new gate supabase/tests/test_truncate_revoke_anon_authenticated.sql (six annotated
// arms, TRUNC 1 to TRUNC 6, all on `sql` steps; migration 20261009130000) took the
// corpus from 60 to 61 annotated files on top of Phase 164.6.6.3.4's 60. The branch had
// measured 59 -> 60 / 578 -> 584 alone; once main's STATUSBRIDGE gate arrived the two
// counts COMBINED and were re-measured, never added by hand. MEASURED by ONE full lane
// run of `node scripts/mutation-runner/run.mjs` on the merged tree, no file edited
// during it: `scope: FULL 61/61 annotated files`, `lane-concurrency: 4`, `coverage:
// files 61/88`, `arms: 605/605/0`, `biting: 605`, `lane-invocations: 605 ... plus 61
// baseline / 61 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`,
// `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 1.4s over
// 605 arm run(s)`, `No defects. Every annotated arm bit its own arm first.`, exit 0.
// Per-file lines: `test_truncate_revoke_anon_authenticated.sql: sections 6 / judged 6 /
// annotated 6 / waived 0 / biting 6` and `test_sync_status_analytics_scope.sql: sections
// 21 / judged 21 / annotated 21 / waived 0 / biting 21`. An EARLIER full run on the same
// frozen tree read `biting: 604` with `wrong-first-failure N1 1a` on
// test_strategy_shares_rls.sql ("the lane emitted no TEST FAILED at all") and exited 1;
// `--file supabase/tests/test_strategy_shares_rls.sql` over that gate then read 45/45/0
// biting, and the next full run read 605. That is a lane flake, not a census value, and
// it is recorded here rather than discarded. WAIVED_CEILING stays 0.
// RAISED 61 -> 62 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): the new gate
// supabase/tests/test_btcusdview_native_balance.sql (five annotated arms, BTCUSD-grant,
// BTCUSD-noanon, BTCUSD-nowrite, BTCUSD-closedate-type and BTCUSD-unit-check, all on `sql`
// steps; migration 20261010120000) took the corpus from 61 to 62 annotated files and
// from 88 to 89 files. MEASURED by ONE full lane run of `node scripts/mutation-runner/run.mjs`
// on this branch alone (origin/main merged, the TRADESYNC branch's gate files NOT counted),
// no file edited during it: `scope: FULL 62/62 annotated files`, `lane-concurrency: 4`,
// `coverage: files 62/89`, `arms: 615/615/0`, `biting: 615`, `lane-invocations: 615 ... plus
// 62 baseline / 62 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`,
// `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 4.3s over 615
// arm run(s)`, `No defects. Every annotated arm bit its own arm first.`, exit 0. Per-file
// line: `test_btcusdview_native_balance.sql: sections 5 / judged 5 / annotated 5 / waived 0 /
// biting 5`. Both directions are recorded under ARMS_FLOOR below. WAIVED_CEILING stays 0.
// A branch that merges another gate-adding branch (TRADESYNC) re-measures both constants on
// the merged tree; they are never added by hand.
// Phase 167.1.2.2.2 TRADESYNC, 2026-10-09: 62 -> 64 (+2 annotated gate files:
// test_cron_sync_tick.sql and test_strategy_analytics_trade_fetch_provenance.sql), RE-MEASURED
// on the tree merged with origin/main (the BTCUSDVIEW gate above already counted, per its
// own note). MEASURED by ONE full run of `node scripts/mutation-runner/run.mjs`:
// `scope: FULL 64/64 annotated files`, `coverage: files 64/91`, `arms: 630/630/0`,
// `biting: 630`, `lane-invocations: 630 ... plus 64 baseline / 64 restore leg(s)` (the two
// tallies AGREE), `lane-blocked: 0`, `unreachable: 27`, `per-arm lane time: mean 2.4s over
// 630 arm run(s)`. (The pre-merge reading of this branch alone was files 63/90, arms 625;
// main alone read 62/89 and 615; 63 + 1 = 64 and 625 + 5 = 630 agree with the merged run.)
// WAIVED_CEILING stays 0.
// Phase 170.4 ALLOCHOLDINGS plan 09, 2026-10-11: 64 -> 66 (+2 annotated gate files:
// test_allocator_holdings_per_key_unique.sql and
// test_commit_scenario_batch_fingerprint_unpriced.sql). MEASURED by ONE full run of
// `node scripts/mutation-runner/run.mjs` on the tree merged with origin/main (e6313c4ab):
// `scope: FULL 66/66 annotated files`, `coverage: files 66/93`, `arms: 638/638/0`,
// `biting: 638`, `lane-invocations: 638 ... plus 66 baseline / 66 restore leg(s)` (the two
// tallies AGREE), `lane-blocked: 0`, `unreachable: 27`, `per-arm lane time: mean 1.4s over
// 638 arm run(s)`. WAIVED_CEILING stays 0.
// Phase 166.3.1 NAVBREACH, branch-local measurement taken BEFORE merging origin/main
// (lineage only: these counts are for the branch tree as it stood, not for the merged tree):
// RAISED 59 -> 60 2026-10-07 (Phase 166.3.1 NAVBREACH, plan 02): the new gate
// supabase/tests/test_strategy_analytics_computed_at_success_only.sql (five annotated
// arms: 0 on a `sql` step, C1/F1/A1/A2 on migration edits) took the corpus from 59 to 60
// annotated files. MEASURED by ONE full lane run of `node scripts/mutation-runner/run.mjs`,
// no file edited during it, constants at 59 / 578 (the floors were still the old values
// and the run raised no ratchet defect because 60 and 583 are above them): `scope: FULL
// 60/60 annotated files`, `coverage: files 60/87`, `arms: 583/583/0`, `biting: 583`,
// `lane-invocations: 583 ... plus 60 baseline / 60 restore leg(s)` (the two independent
// tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`,
// `per-arm lane time: mean 2.8s over 583 arm run(s)`, `No defects. Every annotated arm bit
// its own arm first.`, exit 0. Per-file line: `test_strategy_analytics_computed_at_success_only.sql:
// sections 5 / judged 5 / annotated 5 / waived 0 / biting 5`. WAIVED_CEILING stays 0.
// Two other branches add gates in the same phase; whichever merges later re-measures.
// RAISED 66 -> 67 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): the NAVBREACH
// gate supabase/tests/test_strategy_analytics_computed_at_success_only.sql (five annotated
// arms; the migration it guards moved to 20261013120000, past PROD's tip) joins main's 66 annotated files. The branch
// had measured 59 -> 60 / 578 -> 583 alone; once main's gates arrived the counts COMBINED and
// were re-measured, never added by hand. MEASURED by ONE full lane run of
// `node scripts/mutation-runner/run.mjs` on the merged tree, no file edited during it, constants
// at 0 / 0 (the placeholders of the unresolved merge): `scope: FULL 67/67 annotated files`,
// `lane-concurrency: 4`, `coverage: files 67/94`, `arms: 643/643/0`, `biting: 643`,
// `lane-invocations: 643 ... plus 67 baseline / 67 restore leg(s)` (the two independent
// tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`,
// `per-arm lane time: mean 1.4s over 643 arm run(s)`, `No defects. Every annotated arm bit its
// own arm first.`, exit 0. Per-file line: `test_strategy_analytics_computed_at_success_only.sql:
// sections 5 / judged 5 / annotated 5 / waived 0 / biting 5`. WAIVED_CEILING stays 0.
// Phase 167.1.2.1 RECONMARKER plan 01, 2026-10-13: 66 -> 67, the NEW annotated gate file
// supabase/tests/test_api_keys_history_reconstruct_marker.sql (18 arms: C1, B1-B8, A1-A3, K1, F1,
// R1-R4); denominator 93 -> 94. MEASURED by ONE full run of `node scripts/mutation-runner/run.mjs` with the tree frozen (Phase 167.1.2.1 RECONMARKER plan 01, 2026-10-13): `scope: FULL 67/67 annotated files`, `coverage: files 67/94`, `arms: 656/656/0`, `biting: 656`, `lane-invocations: 656 ... plus 67 baseline / 67 restore leg(s)` (the two tallies AGREE), `unreachable: 27`, `lane-blocked: 0`, `per-arm lane time: mean 1.5s over 656 arm run(s)`, `No defects`. WAIVED_CEILING stays 0.
// Phase 167.1.2.1 RECONMARKER, 2026-10-14 (merge of origin/main, CR-01 / O-3): 67 -> 68. Both
// branches had counted ONE new annotated gate file against main's 66 (RECONMARKER's
// test_api_keys_history_reconstruct_marker.sql, NAVBREACH's
// test_strategy_analytics_computed_at_success_only.sql), so each said 67 and the union is 68, not
// 67. MEASURED by ONE full run of `node scripts/mutation-runner/run.mjs` on the merged tree with
// the tree frozen (exit 0, constants then at the unresolved-merge placeholders 67 / 668):
// `scope: FULL 68/68 annotated files`, `lane-concurrency: 4`, `coverage: files 68/95`,
// `arms: 673/673/0`, `biting: 673`, `lane-invocations: 673 ... plus 68 baseline / 68 restore
// leg(s)` (the two tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`,
// `unreachable: 27`, `per-arm lane time: mean 3.2s over 673 arm run(s)`, `No defects. Every
// annotated arm bit its own arm first.`. WAIVED_CEILING stays 0.
// Phase 167.1.2.1 RECONMARKER plan 07, 2026-10-14: 68 -> 69, the NEW annotated gate file
// supabase/tests/test_refresh_fanout_owed_key_reconstruct.sql (plan 04, 12 arms). MEASURED by ONE
// full run of `node scripts/mutation-runner/run.mjs` with the tree frozen (committed, clean, exit
// 0): `scope: FULL 69/69 annotated files`, `coverage: files 69/96`, `arms: 684/684/0`,
// `biting: 684`, `lane-invocations: 684 ... plus 69 baseline / 69 restore leg(s)` (the two tallies
// AGREE), `lane-blocked: 0`, `unreachable: 27`, `per-arm lane time: mean 2.8s over 684 arm run(s)`,
// `No defects. Every annotated arm bit its own arm first.`. WAIVED_CEILING stays 0.
// Phase 170.6.1 DISCOVERYPHONE plan 01 (released by plan 03), 2026-10-14: 68 -> 69, the NEW
// annotated gate file supabase/tests/test_get_published_trade_venues.sql (ten arms: TV-secdef,
// TV-searchpath, TV-shape, TV-anon-exec, TV-auth-exec, TV-1, TV-unpublished,
// TV-unpublished-composite, TV-strategy-keys, TV-distinct-lower; its migration is
// 20261019120000_get_published_trade_venues.sql); denominator 95 -> 96. MEASURED by ONE full run
// of `node scripts/mutation-runner/run.mjs` on the tree merged with origin/main (v0.131.4.1),
// nothing edited during it (exit 0, constants then at 68 / 673, below the new corpus so the run
// raised no ratchet defect): `scope: FULL 69/69 annotated files`, `lane-concurrency: 4`,
// `coverage: files 69/96`, `arms: 683/683/0`, `biting: 683`, `lane-invocations: 683 ... plus 69
// baseline / 69 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`,
// `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 2.2s over 683 arm
// run(s)`, `No defects. Every annotated arm bit its own arm first.`. Per-file line:
// `test_get_published_trade_venues.sql: sections 10 / judged 10 / annotated 10 / waived 0 /
// biting 10`. The delta is exactly +1 file and +10 arms; nothing else moved. WAIVED_CEILING stays 0.
// Phase 164.6.8 OUTAGEALERT plan 05, 2026-10-13: 66 -> 67 (+1 annotated gate file,
// test_ops_staleness_check.sql, 14 arms: S1-S13 and G1, LANE-ONLY on the pg-net stand-in).
// MEASURED by ONE full run of `node scripts/mutation-runner/run.mjs` on the phase branch with
// plans 01-03 merged: `scope: FULL 67/67 annotated files`, `coverage: files 67/94`,
// `arms: 652/652/0`, `biting: 652`, `lane-invocations: 652 ... plus 67 baseline / 67 restore
// leg(s)` (the two tallies AGREE), `lane-blocked: 0`, `unreachable: 27`, `per-arm lane time:
// mean 2.0s over 652 arm run(s)`. The stale-low direction was observed first: the ratchet
// vitest file read `RATCHET STALE: 67 of 94 gate files are now annotated but FILES_FLOOR is
// still 66.` WAIVED_CEILING stays 0. A branch that merges another gate-adding branch
// re-measures both constants on the merged tree; they are never added by hand.
// RAISED 69 -> 70 2026-10-14 (Phase 164.6.8 OUTAGEALERT plan 08, release merge with origin/main
// v0.131.5.1): the phase branch's plan 05 count of 66 -> 67 for test_ops_staleness_check.sql is
// restated against main's 69 (DISCOVERYPHONE's test_get_published_trade_venues.sql arrived on main
// in between), so the merged corpus holds both and the floor is 70, not 67 and not 69. MEASURED by
// ONE full run of `node scripts/mutation-runner/run.mjs` on the COMMITTED merged tree, no file
// edited during it, with main's constants (69 / 683) in place: `scope: FULL 70/70 annotated
// files`, `lane-concurrency: 4`, `coverage: files 70/97`, `arms: 697/697/0`, `biting: 697`,
// `lane-invocations: 697 ... plus 70 baseline / 70 restore leg(s)` (the two independent tallies
// AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane
// time: mean 4.9s over 697 arm run(s)`, `No defects. Every annotated arm bit its own arm first.`,
// exit 0. Per-file lines: `test_ops_staleness_check.sql: sections 14 / judged 14 / annotated 14 /
// waived 0 / biting 14` and `test_get_published_trade_venues.sql: sections 10 / judged 10 /
// annotated 10 / waived 0 / biting 10`. The stale-low direction was observed first: `RATCHET
// STALE: 70 of 97 gate files are now annotated but FILES_FLOOR is still 69.` WAIVED_CEILING stays 0.
// RAISED 70 -> 71 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): main's 70 already holds
// DISCOVERYPHONE's and OUTAGEALERT's gate files; this branch adds the owed-key fan-out gate
// (test_refresh_fanout_owed_key_reconstruct.sql), so 71 of 98 files. MEASURED by one full `node scripts/mutation-runner/run.mjs` on the COMMITTED merge of origin/main v0.131.7.0 into the RECONMARKER PR 2 branch, no file edited during it, exit 0: `scope: FULL 71/71 annotated files`, `lane-concurrency: 4`, `coverage: files 71/98`, `arms: 716/716/0`, `biting: 716`, `lane-invocations: 716 ... plus 71 baseline / 71 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `per-arm lane time: mean 1.4s over 716 arm run(s)`, `No defects.`
// The stale-low direction was observed first: `RATCHET STALE: 71 of 98 gate files are now annotated but FILES_FLOOR is still 70.`
// WAIVED_CEILING stays 0.
// RAISED 71 -> 72 2026-10-15 (Phase 170.6.1.1 ANONKEYID plan 07, PR-B part 3, merge of origin/main 1cde77edf): this branch adds one
// annotated gate file, test_strategies_anon_grants.sql (migration 20261022120000), so 72 of 99 files. MEASURED by ONE full
// `node scripts/mutation-runner/run.mjs` on the COMMITTED merge, no file edited during it, exit 0: `scope: FULL 72/72 annotated files`,
// `lane-concurrency: 4`, `coverage: files 72/99`, `arms: 723/723/0`, `biting: 723`, `lane-invocations: 723 ... plus 72 baseline / 72 restore
// leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time:
// mean 2.4s over 723 arm run(s)`, `No defects. Every annotated arm bit its own arm first.` Per-file line: `test_strategies_anon_grants.sql:
// sections 7 / judged 7 / annotated 7 / waived 0 / biting 7`. The stale-low direction was observed first: `RATCHET STALE: 72 of 99 gate
// files are now annotated but FILES_FLOOR is still 71.` WAIVED_CEILING stays 0.
// RAISED 72 -> 73 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP plan 07, merged tree at origin/main dff342b27): this branch adds one annotated
// gate file, test_sync_status_computed_at_runner_only.sql (migration 20261023120000, under which the status bridge writes no computed_at
// and the analytics runner is its only writer), so 73 of 100 files. MEASURED by ONE full `node scripts/mutation-runner/run.mjs` on the
// COMMITTED tree, no file edited during it, exit 0: `scope: FULL 73/73 annotated files`, `lane-concurrency: 4`, `coverage: files 73/100`,
// `arms: 732/732/0`, `biting: 732`, `lane-invocations: 732 ... plus 73 baseline / 73 restore leg(s)` (the two independent tallies AGREE),
// `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `pending: 0`, `per-arm lane time: mean 2.3s over 732 arm run(s)`, `No defects. Every
// annotated arm bit its own arm first.` Per-file lines: `test_sync_status_computed_at_runner_only.sql: sections 10 / judged 10 /
// annotated 10 / waived 0 / biting 10` and `test_sync_status_analytics_scope.sql: sections 20 / judged 20 / annotated 20 / waived 0 /
// biting 20` (arm D15 retired with the release clause it pinned; its scenario is arm N6 of the new gate). The stale-low direction was
// observed first: `RATCHET STALE: 73 of 100 gate files are now annotated but FILES_FLOOR is still 72.` WAIVED_CEILING stays 0.
// RAISED 72 -> 75 2026-10-15 (Phase 164.9.3.1 FANINGRAPH plan 10): this phase adds THREE annotated gate files,
// test_fan_in_failure_cascade.sql (gate A), test_fan_in_lock_order_race.sql (gate B, LANE-ONLY: dblink) and
// test_bridge_outcomes_decision_delete_cascade.sql (gate C), so 75 of 102 files. MEASURED by ONE full
// `node scripts/mutation-runner/run.mjs` on the COMMITTED, clean phase tree, no file edited during it, exit 0: `scope: FULL 75/75
// annotated files`, `lane-concurrency: 4`, `coverage: files 75/102`, `pending: 0`, `arms: 740/740/0`, `biting: 740`,
// `lane-invocations: 740 ... plus 75 baseline / 75 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`,
// `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 2.8s over 740 arm run(s)`, `No defects. Every annotated
// arm bit its own arm first.` Per-file lines: `test_fan_in_failure_cascade.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8`,
// `test_fan_in_lock_order_race.sql: sections 3 / judged 3 / annotated 3 / waived 0 / biting 3`,
// `test_bridge_outcomes_decision_delete_cascade.sql: sections 6 / judged 6 / annotated 6 / waived 0 / biting 6`. An EARLIER full run on the
// same tree read the same coverage and arms but one defect, `wrong-first-failure` on test_wizard_composite_fence.sql Part 3a-2b (a file
// this phase never touched), measured at load average ~25 on a 10-core host; three narrowed runs of that file afterwards were clean and the
// second full run was clean: a load transient, recorded rather than hidden. The stale-low direction was observed first: `RATCHET STALE: 75
// of 102 gate files are now annotated but FILES_FLOOR is still 72.` WAIVED_CEILING stays 0.
// MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases raised FILES_FLOOR from the same base, 72 -> 73
// (166.5) and 72 -> 75 (FANINGRAPH). MEASURED by ONE full `node scripts/mutation-runner/run.mjs` on the merged tree, exit 0:
// `scope: FULL 76/76 annotated files`, `lane-concurrency: 4`, `coverage: files 76/103`, `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752 ... plus 76 baseline / 76 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 3.0s over 752 arm run(s)`, `No defects. Every annotated arm bit its own arm first.` So 76 of 103 files: the three FANINGRAPH gates and 166.5's runner-only gate together. The stale-low direction was observed first: `RATCHET STALE: 76 of 103 gate files are now annotated but FILES_FLOOR is still 75.` WAIVED_CEILING stays 0.
// RAISED 72 -> 73 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY plan 09): +1 file, test_okx_archive_rebuild.sql (migration
// 20261026120000), so 73 of 100 files. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`, no file edited during it, exit 0:
// `lane-concurrency: 4`, `coverage: files 73/100`, `arms: 738/738/0`, `biting: 738`, `lane-invocations: 738 ... plus 73 baseline / 73
// restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane
// time: mean 2.5s over 738 arm run(s)`, `No defects. Every annotated arm bit its own arm first.` Per-file line: `test_okx_archive_rebuild.sql:
// sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`. WAIVED_CEILING stays 0.
// MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): OKXHISTORY raised FILES_FLOOR 72 -> 73
// and main 72 -> 76 from the same base; the floor is 77 by measurement, not by adding the two moves. MEASURED by ONE full `node scripts/mutation-runner/run.mjs` on the merged
// tree: `scope: FULL 77/77 annotated files`, `lane-concurrency: 4`, `coverage: files 77/104`, `arms: 771/771/0`, `biting: 771`,
// `lane-invocations: 771 ... plus 77 baseline / 77 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe:
// pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 1.9s over 771 arm run(s)`; per-file `test_okx_archive_rebuild.sql:
// sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`. The stale-low direction was observed first (`RATCHET STALE: 77 of 104
// gate files are now annotated but FILES_FLOOR is still 76`; `The corpus declares 771 twin(s) ... ARMS_FLOOR is 756`). A confirming
// clean run of the committed merge is recorded in the merge commit. WAIVED_CEILING stays 0.
// RAISED 77 -> 78 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): +1 file, test_commit_scenario_batch_fingerprint_sameday_empty.sql
// (migration 20261027120000, five arms), so 78 of 105 files. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`, no file edited during
// it, exit 0: `scope: FULL 78/78 annotated files`, `lane-concurrency: 4`, `coverage: files 78/105`, `arms: 776/776/0`, `biting: 776`,
// `lane-invocations: 776 ... plus 78 baseline / 78 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron
// AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 3.6s over 776 arm run(s)`, `No defects. Every annotated arm bit its own arm first.`
// Per-file lines: `test_commit_scenario_batch_fingerprint_sameday_empty.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5`,
// `test_commit_scenario_batch_fingerprint_unpriced.sql: sections 2 / judged 2 / annotated 2 / waived 0 / biting 2` (unchanged count, retargeted
// to the new migration). The stale-low direction was observed first: `RATCHET STALE: 78 of 105 gate files are now annotated but FILES_FLOOR is
// still 77.` WAIVED_CEILING stays 0.
// RAISED 78 -> 79 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD plan 05): +1 file, test_replace_allocator_equity_snapshots_window.sql
// (migration 20261028120000, eleven arms), so 79 of 106 files. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`, no file edited during
// it, exit 0: `scope: FULL 79/79 annotated files`, `lane-concurrency: 4`, `coverage: files 79/106`, `arms: 788/788/0`, `biting: 788`,
// `lane-invocations: 788 ... plus 79 baseline / 79 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron
// AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 1.5s over 788 arm run(s)`, `No defects. Every annotated arm bit its own arm first.`
// Per-file line: `test_replace_allocator_equity_snapshots_window.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11`. The
// stale-low direction was observed first: `RATCHET STALE: 79 of 106 gate files are now annotated but FILES_FLOOR is still 78.` WAIVED_CEILING stays 0.
// RAISED 79 -> 80 2026-10-26 (Phase 167.2.1.1.1 NAVMTM plan 02): +1 file, test_api_key_nav_marks.sql (migration 20261029120000, eleven arms),
// so 80 of 107 files. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`, no file edited during it, exit 0: `scope: FULL 80/80
// annotated files`, `lane-concurrency: 4`, `coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803 ... plus 80 baseline /
// 80 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane
// time: mean 1.7s over 803 arm run(s)`, `No defects. Every annotated arm bit its own arm first.` Per-file lines: `test_api_key_nav_marks.sql:
// sections 11 / judged 11 / annotated 11 / waived 0 / biting 11`, and `test_derive_allocator_keys_fanout.sql: sections 7 / judged 7 / annotated
// 7 / waived 0 / biting 7` (plan 05 replaced the body of its ASSERTION 6; the arm count did not move). The stale-low direction was observed
// first: `RATCHET STALE: 80 of 107 gate files are now annotated but FILES_FLOOR is still 79.` WAIVED_CEILING stays 0.
// RAISED 80 -> 81 2026-10-27 (Phase 171 READCEILING plan 06): +1 file, test_allocator_trade_reads.sql (migration 20261031120000, eight arms),
// so 81 of 108 files. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`, no file edited during it, exit 0: `scope: FULL 81/81
// annotated files`, `lane-concurrency: 4`, `coverage: files 81/108`, `arms: 811/811/0`, `biting: 811`, `lane-invocations: 811 ... plus 81 baseline /
// 81 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane
// time: mean 5.0s over 811 arm run(s)`, `No defects. Every annotated arm bit its own arm first.` Per-file line: `test_allocator_trade_reads.sql:
// sections 8 / judged 8 / annotated 8 / waived 0 / biting 8`. The stale-low direction was observed first: `RATCHET STALE: 81 of 108 gate files
// are now annotated but FILES_FLOOR is still 80.` WAIVED_CEILING stays 0.
// RAISED 81 -> 82 2026-10-28 (Phase 177 DERIBITFLOWS plan 07): +1 file, test_api_key_flow_prices.sql (migration 20261101120000, eight sections,
// thirteen annotated arms: arms 5 and 7 carry sub-identities 5a/5b and 7a-7e), so 82 of 109 files. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`,
// no file edited during it, exit 0: `scope: FULL 82/82 annotated files`, `lane-concurrency: 4`, `coverage: files 82/109`, `arms: 829/829/0`, `biting: 829`,
// `lane-invocations: 829 ... plus 82 baseline / 82 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`,
// `per-arm lane time: mean 1.7s over 829 arm run(s)`, `No defects. Every annotated arm bit its own arm first.` Per-file line: `test_api_key_flow_prices.sql:
// sections 8 / judged 13 / annotated 13 / waived 0 / biting 13`. The stale-low direction was observed first: `RATCHET STALE: 82 of 109 gate files
// are now annotated but FILES_FLOOR is still 81. Raise FILES_FLOOR in scripts/mutation-floors.mjs to 82.` WAIVED_CEILING stays 0.
// RAISED 82 -> 83 2026-10-31 (Phase 176 LEGACYRETIRE plan 02): +1 file, test_bridge_outcome_deltas_derived.sql (migration 20261102120000, eleven sections,
// nineteen annotated arms: arms B4, B5, B6 and C1 carry sub-identities 4a/4b, 5a-5d, 6a/6b and C1/C1b-C1d), so 83 of 110 files. MEASURED by ONE full
// `node scripts/mutation-runner/run.mjs`, no file edited during it, exit 0: `scope: FULL 83/83 annotated files`, `lane-concurrency: 4`, `coverage: files 83/110`,
// `arms: 848/848/0`, `biting: 848`, `lane-invocations: 848 ... plus 83 baseline / 83 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`,
// `lane-probe: pg_cron AVAILABLE`, `per-arm lane time: mean 2.6s over 848 arm run(s)`, `No defects. Every annotated arm bit its own arm first.` Per-file line:
// `test_bridge_outcome_deltas_derived.sql: sections 11 / judged 19 / annotated 19 / waived 0 / biting 19`. WAIVED_CEILING stays 0.
// LOWERED 83 -> 79 2026-11-02 (Phase 176 LEGACYRETIRE plan 13, D-02): the gate files whose subject the drop migration removes
// were retired (test_replace_allocator_equity_snapshots_window.sql 15 arms, test_allocator_equity_pre_terminus_flag.sql 2,
// test_refresh_fanout_zero_snapshot_bootstrap.sql 31, test_refresh_fanout_owed_key_reconstruct.sql 20); MEASURED by ONE full
// `node scripts/mutation-runner/run.mjs`, no file edited during it: `scope: FULL 79/79 annotated files`, `lane-concurrency: 4`,
// `coverage: files 79/106` (110 gate files before, 106 now), `arms: 791/791/0`, `biting: 791`, `lane-invocations: 791 ... plus 79 baseline / 79 restore leg(s)`
// (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 1.6s over 791 arm run(s)`.
// The stale-high direction was observed first: with the floor still at 83 the same run exited 1 with `FILES_FLOOR regression: 79 annotated file(s) < floor 83`. A second full run after the floors moved exited 0: `No defects. Every annotated arm bit its own arm first.` WAIVED_CEILING stays 0.
// RAISED 79 -> 80 2026-11-04 (Phase 191 REFUSALRACE plan 04): +1 file, test_compute_job_metadata_merge.sql (migration 20261106120000, the metadata-merge gate for the
// refusal-marker and ledger-refresh-retraction merge RPCs (sequential key preservation in arms 9 and 10, not a concurrency proof; the live probe is plan 191-09): eleven arms, ten of them twinned and one untwinned control that raises with the `ARM 11 FAILED` spelling the runner
// deliberately does not attribute, so the runner judges ten sections), so 80 of 107 files. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`, no file edited during it,
// exit 0: `scope: FULL 80/80 annotated files`, `lane-concurrency: 4`, `coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`, `lane-invocations: 801 ... plus 80 baseline / 80 restore leg(s)`
// (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`, `per-arm lane time: mean 1.8s over 801 arm run(s)`,
// `No defects. Every annotated arm bit its own arm first.` Per-file line: `test_compute_job_metadata_merge.sql: sections 10 / judged 10 / annotated 10 / waived 0 / biting 10`. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 80 -> 81 2026-11-10 (Phase 204 INTROAUTH plan 02, D-07): +1 file, test_contact_requests_insert_intro_authz.sql (migration 20261110150000, fifteen arms, each
// with a mutation twin: the intro path's database-side authorization matches /api/intro), so 81 of 108 files. MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`,
// exit 0: `coverage: files 81/108`, `arms: 0/830/0`, `No static defects`, and by the exit-0 SUBSET run `--subset-from` the one gate path: `scope: SUBSET 1/81 annotated files`,
// `arms: 15/15/0`, `biting: 15`, `lane-invocations: 15 ... plus 1 baseline / 1 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`,
// `No defects in the SUBSET`, `exit=0`. Per-file line: `test_contact_requests_insert_intro_authz.sql: sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`. The FULL local run was
// NOT run on this host (see the ARMS_FLOOR block below for the reason); CI `sql-mutation` FULL on the PR is the authoritative full run. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 81 -> 82 2026-11-14 (Phase 211 SYNCJOBS plan 06, D11 gate test_enqueue_dedup_record_retract.sql, migration 20261114130000): +1 file, the fifteen-arm gate for the
// enqueue dedup record-and-retract path (SITE-A, SITE-B, NO-MERGE, KIND-COMPOSITE, KIND-CSV, MARKED-CALLER, NO-CORRELATION, NON-MARKER-KIND, PARENTED, EMPTY-META, OVERSIZE,
// FRESH-INSERT, ACL-HELPER, TABLE, BODY-PIN), each twinned, so 82 of 109 files. MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0:
// `coverage: files 82/109`, `arms: 0/845/0   (executed/annotated/waived)`, `pending: 0`, `No static defects`, and by the exit-0 SUBSET run `--subset-from` the one gate path:
// `scope: SUBSET 1/82 annotated files: test_enqueue_dedup_record_retract.sql`, `arms: 15/15/0`, `biting: 15`, `lane-invocations: 15 ... plus 1 baseline / 1 restore leg(s)`
// (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `No defects in the SUBSET`, `exit=0`. Per-file line:
// `test_enqueue_dedup_record_retract.sql: sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`. The FULL local run was NOT run on this host (see the ARMS_FLOOR block below
// for the reason); CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the authoritative full run. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 82 -> 83 2026-11-17 (Phase 155.1 SERVERCLOCK plan 05): +1 file, test_mt5_server_clock_readings.sql (migration 20261117120000, the write-once and value-rule gate for
// public.mt5_server_clock_readings and its trigger function enforce_mt5_server_clock_readings_write_once: twenty-four identities, each carrying a prose RED-UNDER and a machine
// RED-UNDER-M twin), so 83 of 110 files. MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 83/110`, `arms: 0/891/0   (executed/annotated/waived)`,
// `pending: 0`, `No static defects`, and by the exit-0-by-design DIAGNOSTIC run `--file supabase/tests/test_mt5_server_clock_readings.sql` recorded by plan 04: `arms: 24/24/0`, `biting: 24`,
// `lane-invocations: 24` (the two independent tallies AGREE), every arm `RED (identity ok)`. Per-file line: `test_mt5_server_clock_readings.sql: sections 9 / judged 0 / annotated 24 / waived 0 /
// biting 0` in the parse-only table (that mode executes nothing). The FULL local run was NOT run on this host; CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the authoritative
// full run. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 83 -> 84 2026-11-19 (Phase 219 ACCOUNTEMAIL plan 03): +1 file, test_profiles_email_sync.sql (migration 20261119120000, the profiles.email sync gate: ten identities, each carrying a
// prose RED-UNDER and a machine RED-UNDER-M twin), so 84 of 111 files. MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 84/111`,
// `arms: 0/901/0   (executed/annotated/waived)`, `No static defects`, and by plan 01's exit-0-by-design DIAGNOSTIC run `--file supabase/tests/test_profiles_email_sync.sql`: `arms: 10/10/0`,
// `biting: 10`, `lane-invocations: 10` (the two independent tallies AGREE), every arm `RED (identity ok)`. Per-file line in the parse-only table: `test_profiles_email_sync.sql: sections 8 /
// judged 0 / annotated 10 / waived 0 / biting 0` (that mode executes nothing). The FULL local run was NOT run on this host (the data volume is nearly full); CI `sql-mutation` FULL on the PR
// (a floors edit forces FULL) is the authoritative full run. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 84 -> 85 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): +1 file, test_auth_user_has_password.sql (migration 20261120120000, the public.auth_user_has_password(uuid) gate: nine
// arms, each carrying a prose RED-UNDER and a machine RED-UNDER-M twin), so 85 of 112 files. MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 85/112`,
// `arms: 0/910/0   (executed/annotated/waived)`, `No static defects`, and by plan 04's exit-0-by-design DIAGNOSTIC run `--file supabase/tests/test_auth_user_has_password.sql`: `arms: 9/9/0`,
// `biting: 9`, `lane-invocations: 9` (the two independent tallies AGREE), every arm `RED (identity ok)`. Per-file line in the parse-only table: `test_auth_user_has_password.sql: sections 7 /
// judged 0 / annotated 9 / waived 0 / biting 0` (that mode executes nothing). The FULL local run was NOT run on this host; CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the
// authoritative full run. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 85 -> 86 2026-11-23 (Phase 225 ONEACCOUNTONCE plan 04, MT5D-08): +1 file, test_swap_account_slot.sql (migration 20261123180100, the public.swap_account_slot(uuid, uuid, text, text) gate:
// thirteen arms, each carrying a prose RED-UNDER and a machine RED-UNDER-M twin), so 86 of 113 files. MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0:
// `coverage: files 86/113`, `arms: 0/927/0   (executed/annotated/waived)`, `No static defects`, per-file line `test_swap_account_slot.sql: 13 prose / 13 twin(s) / 0 waiver(s)`, and by the
// exit-2-by-design DIAGNOSTIC run `--file supabase/tests/test_swap_account_slot.sql`: `arms: 13/13/0`, `biting: 13`, `lane-invocations: 13` (the two independent tallies AGREE), every arm
// `RED (identity ok)`. Per-file line in the parse-only table: `test_swap_account_slot.sql: sections 13 / judged 0 / annotated 13 / waived 0 / biting 0` (that mode executes nothing). The FULL local
// run was NOT run on this host; CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the authoritative full run. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 85 -> 92 2026-11-24 (Phase 227 JOBLEDGER, plan 10): +7 files, the phase's seven gates (migrations 20261124120000 to 20261124120600): test_compute_job_attempt_failures.sql (14 arms),
// test_reset_stalled_bridge_provenance.sql (6), test_compute_job_claim_renewal.sql (5), test_reconcile_readmit_exhaustions.sql (8), test_first_hop_enqueue_sweep.sql (21),
// test_enqueue_poll_positions_cohort.sql (11) and test_orphan_reaped_attempt_record.sql (4), each arm carrying a prose RED-UNDER and a machine RED-UNDER-M twin, so 92 of 119 files.
// MEASURED on this host by ONE full `node scripts/mutation-runner/run.mjs` run (no --file), exit 0: `scope: FULL 92/92 annotated files`, `coverage: files 92/119`, `arms: 979/979/0   (executed/annotated/waived)`,
// `biting: 979`, `lane-invocations: 979 ... plus 92 baseline / 92 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27`,
// `per-arm lane time: mean 3.8s over 979 arm run(s)`, `No defects. Every annotated arm bit its own arm first.` Per-file lines, each biting equal to annotated:
// `test_compute_job_attempt_failures.sql: sections 13 / judged 14 / annotated 14 / waived 0 / biting 14`, `test_compute_job_claim_renewal.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5`,
// `test_enqueue_poll_positions_cohort.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11`, `test_first_hop_enqueue_sweep.sql: sections 14 / judged 21 / annotated 21 / waived 0 / biting 21`,
// `test_orphan_reaped_attempt_record.sql: sections 4 / judged 4 / annotated 4 / waived 0 / biting 4`, `test_reconcile_readmit_exhaustions.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8` and
// `test_reset_stalled_bridge_provenance.sql: sections 5 / judged 6 / annotated 6 / waived 0 / biting 6`. The FIRST full run of this plan went RED on one baseline (test_compute_job_claim_renewal.sql, pristine exit 3 at R1,
// SQLSTATE 42P01): its RED-UNDER-SETUP applied the reset_stalled_compute_jobs.sql snapshot that plan 02's migration had moved; the setup now applies plan 02's chain and the rerun above is green. WAIVED_CEILING stays 0 - no waiver was added.
// MERGED 2026-11-24: Phase 227 JOBLEDGER (85 -> 92 on its branch, +7 files) onto origin/main at 86 (Phase 225, +1 file): 86 + 7 = 93.
// The CI `sql-mutation` FULL run on the PR head is the measurement of the merged corpus.
// RAISED 93 -> 94 2026-11-25 (Phase 225 plan 16, ONEACCOUNTONCE PR-2b-2): +1 NEW annotated gate file, test_commit_scenario_batch_venue_server_identity.sql (commit_scenario_batch groups an owner's keys by the canonical (exchange, login, server) identity, migration 20261125151936). MEASURED: `--parse-only` printed `coverage: files 94/121` and `No static defects`; the exit-2-by-design DIAGNOSTIC run of that file printed `arms: 12/12/0   (executed/annotated/waived)`, `biting: 12`, `lane-invocations: 12` with every arm `RED (identity ok)` and `No defects in the narrowed scope`. CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the run that compares it again. WAIVED_CEILING stays 0.
// RAISED 94 -> 95 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): +1 NEW annotated gate file, test_mt5_terminal_lease.sql (the MT5 terminal lease table and its acquire, renew and release RPCs, migration 20261126140000). MEASURED: `--parse-only` printed `coverage: files 95/122` and `No static defects`; the FULL run on this tree printed `coverage: files 95/122`, `arms: 1041/1041/0   (executed/annotated/waived)`, `biting: 1041`, `lane-invocations: 1041` (the two independent arm tallies agree), `lane-blocked: 0 file(s)`, `pending: 0` and `file test_mt5_terminal_lease.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8`. WAIVED_CEILING stays 0 - no waiver was added.
// MERGED 2026-11-26: Phase 253 BINANCECURSOR (+1 file, test_strategy_fills_reread_bound.sql, 94 -> 95 on its branch) onto origin/main at 95 (Phase 230, +1 file): 95 + 1 = 96. MEASURED on the merged tree: `--parse-only` printed `coverage: files 96/123` and `No static defects`. The CI `sql-mutation` FULL run on the PR head (a floors edit forces FULL) is the measurement of the merged corpus. WAIVED_CEILING stays 0.
// RAISED 96 -> 97 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): +1 NEW annotated gate file, test_client_role_timeouts.sql (the client roles anon and authenticated carry a role-level statement_timeout at or below the pinned ceiling, no exposed client-executable function overrides it and no per-database row shadows it, migration 20261127120000), six twinned arms, each a `sql` step on the live lane.
// MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 97/124` and `No static defects`; the exit-2-by-design DIAGNOSTIC run of that file printed `arms: 6/6/0   (executed/annotated/waived)`, `biting: 6`, `lane-invocations: 6` with every arm `RED (identity ok)` and `No defects in the narrowed scope`.
// CI `sql-mutation` FULL on the PR is the run that compares this floor against a real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 97 -> 99 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): +2 NEW annotated gate files, test_insert_api_key_rpc.sql (the audited api_keys writer insert_api_key, 8 twinned arms) and test_api_keys_user_id_immutable.sql (api_keys.user_id immutable for every role, 6 twinned arms), migration 20261127120100.
// MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 99/126` and `No static defects`; the exit-2-by-design DIAGNOSTIC runs of the two files printed `arms: 8/8/0` and `arms: 6/6/0`, `biting: 8` and `biting: 6`, every arm `RED (identity ok)`. CI `sql-mutation` FULL on the PR is the run that compares this floor against a real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 99 -> 100 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): +1 NEW annotated gate file, test_strategy_analytics_unit_segments.sql (the nullable jsonb strategy_analytics.unit_segments column and its object CHECK, migration 20261127200000), nine twinned arms, each a `sql` or `edit` step on the live lane.
// MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 100/127` and `No static defects`; the exit-2-by-design DIAGNOSTIC run of that file printed `arms: 9/9/0   (executed/annotated/waived)`, `biting: 9`, `lane-invocations: 9` with every arm `RED (identity ok)` and `No defects in the narrowed scope`. CI `sql-mutation` FULL on the PR is the run that compares this floor against a real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RE-BASED onto Phase 256 OKXUNITSWITCH (origin/main) 2026-11-27, combined counts are the code values beside this line: RAISED 99 -> 100 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): +1 NEW annotated gate file, test_strategy_analytics_anon_grants.sql (anon cannot read strategy_analytics.metrics_json_by_basis and holds no write privilege on strategy_analytics, migration 20261127220000), seven twinned arms, each a `sql` step on the live lane.
// RE-BASED onto Phase 256 OKXUNITSWITCH (origin/main) 2026-11-27, combined counts are the code values beside this line: MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 100/127` and `No static defects`; the exit-2-by-design DIAGNOSTIC run of that file printed `arms: 7/7/0   (executed/annotated/waived)`, `biting: 7`, `lane-invocations: 7` with every arm `RED (identity ok)` and `No defects in the narrowed scope`. CI `sql-mutation` FULL on the PR is the run that compares this floor against a real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// MERGE 2026-11-27 (Phase 243 DBBACKSTOP plan 09 re-based onto Phase 256 OKXUNITSWITCH on origin/main da98acd3; both added one annotated gate file from FILES_FLOOR 99): 101. MEASURED on the merged tree: `--parse-only` printed `coverage: files 101/128`, `arms: 0/1126/0`, `No static defects`; ARMS_FLOOR 1126 = 1110 + 9 (unit_segments) + 7 (anon_grants), read off that same line, not summed. Plan 09 migration re-timed 20261127150000 -> 20261127220000 to sort after the PROD ledger tip 20261127200000.
// RAISED 101 -> 102 2026-11-28 (Phase 257 SEEDHOLD, plan 02): +1 NEW annotated gate file, test_compute_job_seed_hold.sql (the fenced seed-hold merge RPC set_compute_job_seed_hold, migration 20261128120000), nine twinned arms. MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 102/129` and `No static defects`; the DIAGNOSTIC run of that file printed `arms: 9/9/0   (executed/annotated/waived)`, `biting: 9`, `lane-invocations: 9` with every arm `RED (identity ok)` and `No defects in the narrowed scope`. CI `sql-mutation` FULL on the PR is the run that compares this floor against a real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// UNCHANGED at 102 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09 and review fix WR-01): net 0 annotated gate files. One NEW file, test_deadleftovers_drop.sql (+1, 11 twinned arms: D1-D5, K1-K4 and INT-01's C1 and C2); two files DELETED, test_allocator_trade_reads.sql (-1) and test_api_keys_history_reconstruct_marker.sql (-1); and the WR-01 review fix adds back ONE file, test_log_audit_event_worker_only_deny.sql (+1, 9 twinned arms D1-D4, D6, D7, D5, R3, R4), because 9 of the deleted marker gate's 27 arms pinned public.log_audit_event and public.request_allocator_holdings_sync, which PR-2 KEEPS. Plan 09 had lowered this floor to 101 on the premise that both deleted files pinned only dropped objects; that premise was wrong for the marker file.
// MEASURED on ONE full run on the tree with those moves: `scope: FULL 102/102 annotated files`, `coverage: files 102/129`, `arms: 1127/1127/0`, `biting: 1127`, `lane-invocations: 1127` (the two tallies agree), `lane-blocked: 0`, `unreachable: 27` (unchanged), per-file `test_log_audit_event_worker_only_deny.sql: sections 9 / judged 9 / annotated 9 / waived 0 / biting 9` and `test_deadleftovers_drop.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11`. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 102 -> 103 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): +1 NEW annotated gate file, test_apply_test_ledger_class.sql (the `Push migrations to TEST` ledger-class CASE executed over fixture rows), five twinned arms. MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 103/130` and `No static defects`; the exit-2-by-design DIAGNOSTIC run of the file printed `arms: 5/5/0   (executed/annotated/waived)`, `biting: 5`, `lane-invocations: 5` with every arm `RED (identity ok)` and the row `sections 3 / judged 5 / annotated 5 / waived 0 / biting 5`.
// RAISED 103 -> 104 2026-12-07 (Phase 280 PROBER, plan 04): +1 NEW annotated gate file, test_prod_prober_dispatch.sql (the owner-only SECURITY DEFINER callable public.prod_prober_dispatch that posts the Vault token to the one GitHub workflow_dispatch url, migration 20261207120000), eight twinned arms D1 to D8, each asserting against the pg_net stand-in recorder of scripts/pg-lane/fixtures/34-fixture-pg-net-stand-in.sql.
// MEASURED by ONE full `node scripts/mutation-runner/run.mjs` run on the tree with that file (exit 0): `scope: FULL 104/104 annotated files`, `coverage: files 104/131`, `arms: 1180/1180/0   (executed/annotated/waived)`, `biting: 1180`, `lane-invocations: 1180`, and the row `file test_prod_prober_dispatch.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8`. WAIVED_CEILING stays 0 - no waiver was added. CI `sql-mutation` FULL on the PR head SHA compares it again.
// RAISED 104 -> 105 2026-12-10 (Phase 269 RECOMPUTE, plan 06): +1 NEW annotated gate file, test_refresh_snapshot_capture_restore.sql (the DEBT-10 refresh snapshot: public.capture_refresh_snapshot and public.restore_refresh_snapshot, migration 20261209150000), eleven twinned arms RESTORE-ABSENT, RESTORE-PRESENT, RESTORE-COLUMNS, RESTORE-COMPUTED-AT, RESTORE-SCOPE, NEW-CHAIN, RETRY-KEEPS, NO-SNAPSHOT, ACL-CAPTURE, ACL-RESTORE and TABLE.
// MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` on the tree with every plan of the phase landed printed `coverage: files 105/132`, `arms: 0/1191/0` and the row `supabase/tests/test_refresh_snapshot_capture_restore.sql: 11 prose / 11 twin(s) / 0 waiver(s)`; the DIAGNOSTIC `--file` run of that file (plan 01) printed `arms: 11/11/0   (executed/annotated/waived)`, `biting: 11`, `lane-invocations: 11` with every arm `RED (identity ok)`. WAIVED_CEILING stays 0 - no waiver was added. CI `sql-mutation` FULL on the PR head SHA compares it against a real biting count.
// RAISED 105 -> 106 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE's 105): +1 NEW annotated gate file, test_clear_compute_job_seed_hold.sql (the fenced seed-hold clear RPC public.clear_compute_job_seed_hold, migration 20261210120000), fourteen twinned arms 1 to 14, each an `edit` twin on the migration except arm 1, a post-apply `sql` GRANT.
// MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `coverage: files 106/133` and `No static defects`; the exit-2-by-design DIAGNOSTIC run of that file printed `arms: 14/14/0   (executed/annotated/waived)`, `biting: 14`, `lane-invocations: 14` with every arm `RED (identity ok)`, the row `sections 14 / judged 14 / annotated 14 / waived 0 / biting 14`, and `No defects in the narrowed scope`. CI `sql-mutation` FULL on the PR head SHA compares it against a real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 106 -> 107 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09, merged tree at origin/main 4ca9b6d56): +1 NEW annotated gate file, test_anon_dollar_columns_revoke.sql (anon cannot read the four dollar-valued columns strategies.aum and strategy_analytics.trade_metrics, volume_metrics, exposure_metrics, and the lazy-metrics function's exposure panel is empty for every caller, migration 20261211120000), ten twinned arms.
// MEASURED by ONE full `node scripts/mutation-runner/run.mjs` run on the merged tree: `scope: FULL 107/107 annotated files`, `coverage: files 107/134`, `arms: 1225/1225/0   (executed/annotated/waived)`, `biting: 1225`, `lane-invocations: 1225`, `lane-blocked: 0 file(s)`. The figure is the line's own, not the old floor plus one. WAIVED_CEILING stays 0.
// RAISED 107 -> 108 2026-12-20 (Phase 297 DOLLARREAD, plan 04, merged tree at origin/main cb1825722): +1 NEW annotated gate file, test_read_strategy_dollar_figures.sql (the owner / approved-allocator gated batch read public.read_strategy_dollar_figures(uuid[]) of strategies.aum and strategy_analytics.trade_metrics, volume_metrics, exposure_metrics, migration 20261220120000), 24 twinned arms (23 behaviour and posture arms of plan 02 plus the PARITY arm of plan 03).
// MEASURED by ONE full `node scripts/mutation-runner/run.mjs` run on the merged tree: `scope: FULL 108/108 annotated files`, `coverage: files 108/135`, `arms: 1249/1249/0   (executed/annotated/waived)`, `biting: 1249`, `lane-invocations: 1249`, `lane-blocked: 0 file(s)`, and the row `file test_read_strategy_dollar_figures.sql: sections 24 / judged 24 / annotated 24 / waived 0 / biting 24`. The figure is the line's own, not the old floor plus one. WAIVED_CEILING stays 0.
// RAISED 108 -> 109 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16, merged tree at origin/main 78b99a19d): +1 NEW annotated gate file, test_authenticated_dollar_columns_revoke.sql (a signed-in user cannot read aum, trade_metrics, volume_metrics or exposure_metrics, the column sweep fails on any column nobody granted to authenticated, migration 20261220150000), 19 twinned arms. The three 285.1 gates rewritten in the same PR (test_anon_dollar_columns_revoke.sql, test_strategies_anon_grants.sql, test_strategy_analytics_anon_grants.sql) kept their arm counts (10, 9, 7).
// MEASURED by ONE full `node scripts/mutation-runner/run.mjs` run on the merged tree, exit 0: `scope: FULL 109/109 annotated files`, `coverage: files 109/136`, `arms: 1269/1269/0   (executed/annotated/waived)`, `biting: 1269`, `lane-invocations: 1269`, `lane-blocked: 0 file(s)`, and the row `file test_authenticated_dollar_columns_revoke.sql: sections 19 / judged 19 / annotated 19 / waived 0 / biting 19`. The failing assertion before the move read `RATCHET STALE: 109 of 136 gate files are now annotated but FILES_FLOOR is still 108`. The figure is the line's own, not the old floor plus one. WAIVED_CEILING stays 0.
// RAISED 109 -> 111 2026-12-21 (Phase 294 KEYREMOVAL, plan 08, merged tree at origin/main c4b74f1c8): +2 NEW annotated gate files, test_key_lifecycle_recompute.sql (the lifecycle recompute enqueue: disconnect, delete, reconnect and the private helper, migration 20261221120000_key_lifecycle_tombstone.sql) and test_key_lifecycle_tombstone.sql (the tombstone delete, its credential wipe, the refusals and the ACLs).
// MEASURED by ONE full `node scripts/mutation-runner/run.mjs` run on the merged tree, exit 0: `scope: FULL 111/111 annotated files`, `coverage: files 111/138`, `arms: 1364/1364/0   (executed/annotated/waived)`, `biting: 1364`, `lane-invocations: 1364`, `lane-blocked: 0 file(s)`, and the rows `file test_key_lifecycle_recompute.sql: sections 38 / judged 38 / annotated 38 / waived 0 / biting 38` and `file test_key_lifecycle_tombstone.sql: sections 56 / judged 56 / annotated 56 / waived 0 / biting 56`. The failing assertion before the move read `RATCHET STALE: 111 of 138 gate files are now annotated but FILES_FLOOR is still 109`. The figure is the line's own, not the old floor plus two. WAIVED_CEILING stays 0.
// RAISED 111 -> 112 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql): +1 NEW annotated gate file, test_direct_database_access.sql (the client roles reach only the rows and functions they need; 14 twinned arms).
// MEASURED: `--parse-only` printed `coverage: files 112/139`, `arms: 0/1413/0`; the `--file` run of the gate printed `arms: 14/14/0`, `biting: 14`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally.
// RAISED 112 -> 113 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): +1 NEW annotated gate file, test_profiles_and_strategy_references.sql (14 twinned arms).
// MEASURED: `--parse-only` printed `coverage: files 113/140`, `arms: 0/1432/0`; the `--file` runs printed `arms: 14/14/0` for the new gate and `arms: 82/82/0` for test_key_lifecycle_tombstone.sql. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally.
// RAISED 113 -> 114 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): test_key_link_race.sql joins, the LANE-ONLY two-backend gate over a key removal racing a strategy link. MEASURED: `--parse-only` printed `coverage: files 114/141`, `arms: 0/1441/0`; the `--file` runs printed `biting: 8` (test_key_link_race.sql) and `biting: 83` (test_key_lifecycle_tombstone.sql).
// RAISED 114 -> 115 2026-12-23 (Phase 305 ACCESSLOCK, migrations 20261224056010 to 20261224056030): test_strategy_owner_limits.sql joins. MEASURED: `--parse-only` printed `coverage: files 115/142`, `arms: 0/1474/0`.
// RAISED 115 -> 116 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql): test_internal_columns_and_unused_rules.sql joins. MEASURED: `--parse-only` printed `coverage: files 116/143`, `arms: 0/1500/0`; the `--file` run of the gate printed `biting: 5`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally.
// RAISED 116 -> 117 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): test_sanitize_user_personal_text.sql joins. MEASURED: `--parse-only` printed `coverage: files 117/144`, `arms: 0/1535/0`.
// RAISED 117 -> 118 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): test_trades_erased_owner.sql joins. MEASURED: `--parse-only` printed `coverage: files 118/145`, `arms: 0/1550/0`.
// RAISED 118 -> 119 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql): test_deletion_request_insert.sql joins. MEASURED: `--parse-only` printed `coverage: files 119/146`, `arms: 0/1564/0`.
export const FILES_FLOOR = 119;

// ARMS_FLOOR — PINNED 2026-08-29 BY MEASUREMENT (plan 164.3-08), not chosen.
//
// It shipped at 0 in plan 05, which is a control that cannot fire, recorded as
// such (WINDOWS.md entry 27) because no honest full-corpus measurement existed:
// the real gate had zero RED-UNDER-M twins. That measurement now exists.
//
// MEASURED on the first green full-corpus run, 2026-08-29:
//   `node scripts/mutation-runner/run.mjs` -> exit 0
//   coverage: files 1/71
//   arms: 30/30/0  (executed/annotated/waived)
//   30 of 30 arms RED with first-failure identity ok; 0 waivers; 64s wall clock
//
// "Biting" is executed arms MINUS `no-red` and `wrong-first-failure` defects,
// which on that run was 30 - 0 = 30. The number was read off the RUN, never off
// this file — a floor picked by reading the finished artifact always passes.
//
// ⭐ RE-DERIVED 2026-09-01 UNDER THE SOUND PRIMITIVES (plan 164.3.1-09, SC-6).
// The 2026-08-29 pin above STAYS as lineage: it is not superseded, it is
// re-earned. Plans 164.3.1-01 and -05 replaced BOTH mechanisms that produce this
// number — line-based classification became statement tokenization, and the
// in-query identity nonce became source-location attribution — so 30 was correct
// by SCOPE but not yet by MECHANISM until measured again from scratch.
//
//   VALUE        30 — UNCHANGED. biting = 30 executed − 0 (no-red +
//                wrong-first-failure + synthesised-identity) = 30 − 0 = 30.
//   DATE         2026-09-01, at HEAD a305a71a.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 1/71
//                  arms: 30/30/0   (executed/annotated/waived)
//                  biting: 30
//                  per-arm lane time: mean 1.7s over 30 arm run(s)
//   SAMPLE SIZE  30 arms executed, all 30 `RED (identity ok)`, 0 moved from the
//                pre-phase per-arm baseline. Plus 104 identities / 103 backward
//                scans re-measured over the same file (99 accepted, 4 refused —
//                SERVICE-ROLE 2a-2d at :2249/:2254/:2268/:2273 — 0 refusals
//                added by the new primitives).
//   COVERAGE     1 annotated gate file of 71 in supabase/tests/, namely
//                supabase/tests/test_strategy_shares_rls.sql. Its blob is
//                BYTE-IDENTICAL at the phase base c2251b6d and at HEAD
//                (5ae6855f), so the INPUT was fixed and only the MECHANISM
//                moved — which is what makes "unchanged" a measurement here
//                rather than a coincidence of two different corpora.
//   RECORD       .planning/phases/164.3.1-sound-primitives-the-neuter-scan-and-
//                the-mutation-identity-c/164.3.1-09-REDERIVATION.md
//
// ⭐ Same integer, STRICTLY SMALLER admissible set. `identity ok` used to mean
// "the failure text carried this run's nonce" — a secret the gate's own SQL
// could read back through current_query(). It now means the raise's psql prefix
// names this lane's gate file at the failing statement's last line, AND the
// CONTEXT chain is exactly one `inline_code_block line N at RAISE` frame, AND N
// resolves through the tokenizer's spans to the arm's recorded raise line. A
// floor of 30 is therefore harder to satisfy than it was — the safe direction
// for a ratchet, and the fact plan 164.3.1-10 must carry with the integer.
//
// ⚠️ RATCHET, NOT A TARGET. It fails on REGRESSION only: an annotation that
// stops biting, or one deleted outright, drops the biting count below the floor
// and exits 1. It never demands more than the corpus declares. Phase 164.4
// raises it as it backfills the remaining idiom files.
// ⛔ Converting an arm to a `waiver` LOWERS the biting count and therefore trips
// this floor. That is deliberate: waiver creep is how a non-biting arm hides
// (T-164.3-21), so widening a waiver has to be an explicit, reviewed edit here.
//
// ⭐ RE-DERIVED 2026-09-03 (plan 164.4-02) — MEASURED on the full-corpus run at
// HEAD c850a790. The two pins above STAY as lineage: 30 was the whole corpus
// when it was written. This move is a COVERAGE move, not a mechanism move —
// the reference file's 15 un-twinned SECTIONS were closed, so the same file
// now declares 45 arms where it declared 30.
//
//   VALUE        45 — biting = 45 executed − 0 (no-red + wrong-first-failure +
//                synthesised-identity) = 45 − 0 = 45.
//   DATE         2026-09-03, at HEAD c850a790.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 1/71
//                  arms: 45/45/0   (executed/annotated/waived)
//                  biting: 45
//                  lane-invocations: 45
//                  file test_strategy_shares_rls.sql: sections 35 / judged 45 /
//                    annotated 45 / waived 0 / biting 45
//                  per-arm lane time: mean 0.9s over 45 arm run(s)
//   SAMPLE SIZE  45 arms executed, all 45 `RED (identity ok)`, 0 defects of any
//                kind. The two independent tallies AGREE: `arms:` executed 45
//                and `lane-invocations:` 45.
//   COVERAGE     STILL 1 annotated gate file of 71 in supabase/tests/, namely
//                supabase/tests/test_strategy_shares_rls.sql — no new FILE was
//                annotated, which is why FILES_FLOOR does not move. What moved
//                is SECTION coverage WITHIN that file: 20 of its 35 sections
//                carried a twin before, 35 of 35 do now.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({armsFloor})`), 2026-09-03:
//                  armsFloor=45  biting=45  floor-defects=0  SILENT
//                  armsFloor=46  biting=45  floor-defects=1  FIRES ->
//                    `ARMS_FLOOR regression: 45 biting arm(s) < floor 46`
//                So 45 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-02-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-03 (plan 164.4-04) — MEASURED on the full-corpus run at
// HEAD fd600efb. The three pins above STAY as lineage. This move is a COVERAGE
// move like 164.4-02's, but across FILES rather than within one: the
// ledger_refresh family (15 + 15 + 11 = 41 sections) was annotated to
// completion, so 45 + 41 = 86.
//
//   VALUE        86 — biting = 86 executed − 0 (no-red + wrong-first-failure +
//                synthesised-identity) = 86 − 0 = 86.
//   DATE         2026-09-03, at HEAD fd600efb.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 4/71
//                  arms: 86/86/0   (executed/annotated/waived)
//                  biting: 86
//                  lane-invocations: 86
//                  file test_ledger_refresh_composite_arm.sql: sections 15 /
//                    judged 15 / annotated 15 / waived 0 / biting 15
//                  file test_ledger_refresh_fanout.sql: sections 15 /
//                    judged 15 / annotated 15 / waived 0 / biting 15
//                  file test_ledger_refresh_staleness.sql: sections 11 /
//                    judged 11 / annotated 11 / waived 0 / biting 11
//                  file test_strategy_shares_rls.sql: sections 35 / judged 45 /
//                    annotated 45 / waived 0 / biting 45
//                  per-arm lane time: mean 1.0s over 86 arm run(s)
//   SAMPLE SIZE  86 arms executed, all 86 `RED (identity ok)`, 0 defects of any
//                kind. The two independent tallies AGREE: `arms:` executed 86
//                and `lane-invocations:` 86. 96 s wall clock, 4 baseline and 4
//                restore legs beside the 86 arm lanes.
//   COVERAGE     4 annotated gate files of 71 (see the FILES_FLOOR block). 41
//                of the 86 arms are new this batch and every one of them is a
//                SECTION that had no twin before; 0 waivers were added, so
//                WAIVED_CEILING is untouched at 0.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({armsFloor})`), 2026-09-03:
//                  armsFloor=86  biting=86  floor-defects=0  SILENT
//                  armsFloor=87  biting=86  floor-defects=1  FIRES ->
//                    `ARMS_FLOOR regression: 86 biting arm(s) < floor 87`
//                So 86 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-04-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-03 (plan 164.4-05) — MEASURED on the full-corpus run at
// HEAD 61d80472. The four pins above STAY as lineage. Another COVERAGE move
// across FILES: five NEW gate files (11 + 10 + 9 + 9 + 9 = 48 sections) were
// annotated to completion, so 86 + 48 = 134.
//
//   VALUE        134 — biting = 134 executed − 0 (no-red + wrong-first-failure +
//                synthesised-identity) = 134 − 0 = 134.
//   DATE         2026-09-03, at HEAD 61d80472.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 9/71
//                  arms: 134/134/0   (executed/annotated/waived)
//                  biting: 134
//                  lane-invocations: 134
//                  file test_capital_ownership_allocation_guard.sql: sections 10
//                    / judged 10 / annotated 10 / waived 0 / biting 10
//                  file test_create_wizard_strategy_for_key.sql: sections 9 /
//                    judged 9 / annotated 9 / waived 0 / biting 9
//                  file test_scenario_shares_rls.sql: sections 9 / judged 9 /
//                    annotated 9 / waived 0 / biting 9
//                  file test_strategy_keys_rls.sql: sections 9 / judged 9 /
//                    annotated 9 / waived 0 / biting 9
//                  file test_wizard_composite_members.sql: sections 11 /
//                    judged 11 / annotated 11 / waived 0 / biting 11
//                  per-arm lane time: mean 1.0s over 134 arm run(s)
//   SAMPLE SIZE  134 arms executed, all 134 `RED (identity ok)`, 0 defects of
//                any kind. The two independent tallies AGREE: `arms:` executed
//                134 and `lane-invocations:` 134. 151 s wall clock, 9 baseline
//                and 9 restore legs beside the 134 arm lanes.
//   COVERAGE     9 annotated gate files of 71 (see the FILES_FLOOR block). 48
//                of the 134 arms are new this batch and every one of them is a
//                SECTION that had no twin before; 0 waivers were added, so
//                WAIVED_CEILING is untouched at 0.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({armsFloor})`), 2026-09-03:
//                  armsFloor=134  biting=134  floor-defects=0  SILENT
//                  armsFloor=135  biting=134  floor-defects=1  FIRES ->
//                    `ARMS_FLOOR regression: 134 biting arm(s) < floor 135`
//                So 134 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-05-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-03 (plan 164.4-06) — MEASURED on the full-corpus run at
// HEAD 65c4a13b. The five pins above STAY as lineage. Another COVERAGE move
// across FILES: four NEW gate files (8 + 7 + 7 + 7 = 29 sections) were
// annotated to completion, so 134 + 29 = 163.
//
//   VALUE        163 — biting = 163 executed − 0 (no-red + wrong-first-failure +
//                synthesised-identity) = 163 − 0 = 163.
//   DATE         2026-09-03, at HEAD 65c4a13b.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 13/71
//                  arms: 163/163/0   (executed/annotated/waived)
//                  biting: 163
//                  lane-invocations: 163
//                  file test_api_keys_venue_identity_uniq.sql: sections 7 /
//                    judged 7 / annotated 7 / waived 0 / biting 7
//                  file test_capital_ownership_column.sql: sections 7 /
//                    judged 7 / annotated 7 / waived 0 / biting 7
//                  file test_csv_daily_returns_perkey_rls.sql: sections 7 /
//                    judged 7 / annotated 7 / waived 0 / biting 7
//                  file test_strategies_private_owner_isolation.sql: sections 8
//                    / judged 8 / annotated 8 / waived 0 / biting 8
//                  per-arm lane time: mean 1.0s over 163 arm run(s)
//   SAMPLE SIZE  163 arms executed, all 163 `RED (identity ok)`, 0 defects of
//                any kind. The two independent tallies AGREE: `arms:` executed
//                163 and `lane-invocations:` 163. 197 s wall clock, 13 baseline
//                and 13 restore legs beside the 163 arm lanes.
//   COVERAGE     13 annotated gate files of 71 (see the FILES_FLOOR block). 29
//                of the 163 arms are new this batch and every one of them is a
//                SECTION that had no twin before; 0 waivers were added, so
//                WAIVED_CEILING is untouched at 0.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({armsFloor})`), 2026-09-03:
//                  armsFloor=163  biting=163  floor-defects=0  SILENT
//                  armsFloor=164  biting=163  floor-defects=1  FIRES ->
//                    `ARMS_FLOOR regression: 163 biting arm(s) < floor 164`
//                So 163 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-06-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-03 (plan 164.4-07) — MEASURED on the full-corpus run at
// HEAD 93b37a80. The six pins above STAY as lineage. Another COVERAGE move across
// FILES: four NEW gate files (7 + 7 + 6 + 6 = 26 sections) were annotated to
// completion, so 163 + 26 = 189.
//
//   VALUE        189 — biting = 189 executed − 0 (no-red + wrong-first-failure +
//                synthesised-identity) = 189 − 0 = 189.
//   DATE         2026-09-03, at HEAD 93b37a80.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 17/71
//                  arms: 189/189/0   (executed/annotated/waived)
//                  biting: 189
//                  lane-invocations: 189
//                  file test_allocator_equity_derived_rls.sql: sections 6 /
//                    judged 6 / annotated 6 / waived 0 / biting 6
//                  file test_csv_finalize_atomic_fold.sql: sections 7 /
//                    judged 7 / annotated 7 / waived 0 / biting 7
//                  file test_funding_fees_rls.sql: sections 7 /
//                    judged 7 / annotated 7 / waived 0 / biting 7
//                  file test_user_notes_dashboard_scope.sql: sections 6 /
//                    judged 6 / annotated 6 / waived 0 / biting 6
//                  per-arm lane time: mean 1.0s over 189 arm run(s)
//   SAMPLE SIZE  189 arms executed, all 189 `RED (identity ok)`, 0 defects of
//                any kind. The two independent tallies AGREE: `arms:` executed
//                189 and `lane-invocations:` 189. 224 s wall clock, 17 baseline
//                and 17 restore legs beside the 189 arm lanes.
//   COVERAGE     17 annotated gate files of 71 (see the FILES_FLOOR block). 26
//                of the 189 arms are new this batch and every one of them is a
//                SECTION that had no twin before; 0 waivers were added, so
//                WAIVED_CEILING is untouched at 0.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({armsFloor})`), 2026-09-03:
//                  armsFloor=189  biting=189  floor-defects=0  SILENT (225.4 s)
//                  armsFloor=190  biting=189  floor-defects=1  FIRES ->
//                    `ARMS_FLOOR regression: 189 biting arm(s) < floor 190`
//                So 189 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-07-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-04 (plan 164.4-08) — MEASURED on the full-corpus run at
// HEAD 029ba435. The seven pins above STAY as lineage. Another COVERAGE move
// across FILES: six NEW gate files (5 sections each) were annotated to
// completion, so 189 + 30 = 219.
//
//   VALUE        219 — biting = 219 executed − 0 (no-red + wrong-first-failure +
//                synthesised-identity) = 219 − 0 = 219.
//   DATE         2026-09-04, at HEAD 029ba435.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 23/71
//                  arms: 219/219/0   (executed/annotated/waived)
//                  biting: 219
//                  lane-invocations: 219
//                  file test_csv_finalize_double_submit.sql: sections 5 /
//                    judged 5 / annotated 5 / waived 0 / biting 5
//                  file test_get_published_trust_signals.sql: sections 5 /
//                    judged 5 / annotated 5 / waived 0 / biting 5
//                  file test_get_verified_cohort_rank_gate.sql: sections 5 /
//                    judged 5 / annotated 5 / waived 0 / biting 5
//                  file test_scenario_downgrade_sweep.sql: sections 5 /
//                    judged 5 / annotated 5 / waived 0 / biting 5
//                  file test_scenarios_rls.sql: sections 5 /
//                    judged 5 / annotated 5 / waived 0 / biting 5
//                  file test_strategy_analytics_series_completeness.sql:
//                    sections 5 / judged 5 / annotated 5 / waived 0 / biting 5
//                  per-arm lane time: mean 1.0s over 219 arm run(s)
//   SAMPLE SIZE  219 arms executed, all 219 `RED (identity ok)`, 0 defects of
//                any kind. The two independent tallies AGREE: `arms:` executed
//                219 and `lane-invocations:` 219. 266 s wall clock, 23 baseline
//                and 23 restore legs beside the 219 arm lanes.
//   COVERAGE     23 annotated gate files of 71 (see the FILES_FLOOR block). 30
//                of the 219 arms are new this batch and every one of them is a
//                SECTION that had no twin before; 0 waivers were added, so
//                WAIVED_CEILING is untouched at 0.
//   ⭐ ONE OF THE 30 WAS UNLOCKED BY A REORDER, NOT BY A WAIVER.
//                `test_get_published_trust_signals.sql` assertion 5 proves the
//                anon EXECUTE grant that assertions 1-3 need to call the
//                function at all. Behind them it was unmutatable — the revoke
//                killed assertion 1 with a raw 42501 naming no arm — and it was
//                escalated as a waiver candidate ([REDUNDER-WAIVER-01]). The
//                founder chose the root-cause fix: the precondition now runs
//                FIRST, its six executable lines relocated byte-identically
//                with the `(5)` identity unchanged, and the same revoke now
//                reports `TEST FAILED (5)` as the first failure. So this arm is
//                counted in `biting`, and WAIVED_CEILING stayed 0 rather than
//                rising to 1.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({armsFloor})`), 2026-09-04:
//                  armsFloor=219  biting=219  floor-defects=0  SILENT (268.1 s)
//                  armsFloor=220  biting=219  floor-defects=1  FIRES ->
//                    `ARMS_FLOOR regression: 219 biting arm(s) < floor 220`
//                                                                    (269.2 s)
//                So 219 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-08-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-04 (plan 164.4-09) — THE SIXTH ARMS MOVE. The blocks
// above STAY as lineage. Twenty NEW arms across five NEW gate files, each one a
// SECTION that had no twin before.
//
//   VALUE        239 — read off the run's own `biting:` line, not counted here.
//   DATE         2026-09-04, at HEAD ff2a3f4a.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 28/71
//                  arms: 239/239/0   (executed/annotated/waived)
//                  biting: 239
//                  lane-invocations: 239
//                  file test_strategy_verifications_wizard_session_tenant_scope
//                    .sql: sections 5 / judged 5 / annotated 5 / waived 0 /
//                    biting 5
//                  file test_wizard_composite_fence.sql: sections 5 /
//                    judged 5 / annotated 5 / waived 0 / biting 5
//                  file test_weight_snapshot_seed_secdef.sql: sections 4 /
//                    judged 4 / annotated 4 / waived 0 / biting 4
//                  file test_csv_finalize_auth_guard.sql: sections 3 /
//                    judged 3 / annotated 3 / waived 0 / biting 3
//                  file test_resync_retry_single_job.sql: sections 3 /
//                    judged 3 / annotated 3 / waived 0 / biting 3
//                  per-arm lane time: mean 1.0s over 239 arm run(s)
//   SAMPLE SIZE  239 arms executed, all 239 `RED (identity ok)`, 0 defects of
//                any kind. The two independent tallies AGREE: `arms:` executed
//                239 and `lane-invocations:` 239. 297 s wall clock, 28 baseline
//                and 28 restore legs beside the 239 arm lanes. The 28 per-file
//                `biting` counts SUM to 239, the aggregate.
//   COVERAGE     28 annotated gate files of 71 (see the FILES_FLOOR block). 20
//                of the 239 arms are new this batch; 0 waivers were added, so
//                WAIVED_CEILING is untouched at 0.
//   ⭐ ONE OF THE 20 WAS UNLOCKED BY A GATE-STRUCTURE FIX, NOT BY A WAIVER —
//                the same precedent as [REDUNDER-WAIVER-01] above.
//                `test_resync_retry_single_job.sql` assertion (b) issued its
//                two-row INSERT with no exception handler, so its only
//                falsifying mutation — narrowing the SV unique index to
//                (strategy_id) — aborted psql with a raw 23505 and MEASURED
//                `occurrences of "TEST FAILED (" in the lane output: 0`. It was
//                escalated as a waiver candidate. The founder chose the
//                root-cause fix: the INSERT is now wrapped in the
//                `BEGIN … EXCEPTION WHEN unique_violation` idiom THAT SAME FILE
//                already uses at assertion (c), with no assertion, message or
//                identity changed. The same narrowing now reports
//                `TEST FAILED (b)` as the first failure, single-frame CONTEXT,
//                LOCATION last. So this arm is counted in `biting`, and
//                WAIVED_CEILING stayed 0 rather than rising to 1.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor, armsFloor})`), 2026-09-04:
//                  armsFloor=239  biting=239  defects=0  SILENT      (298.7 s)
//                  armsFloor=240  biting=239  defects=2  FIRES ->
//                    `ARMS_FLOOR regression: 239 biting arm(s) < floor 240`
//                    (beside the paired FILES_FLOOR regression)      (295.8 s)
//                So 239 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-09-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-04 (plan 164.4-10) — THE SEVENTH ARMS MOVE. The blocks
// above STAY as lineage. Eight NEW arms across four NEW gate files, each one a
// SECTION that had no twin before.
//
//   VALUE        247 — read off the run's own `biting:` line, not counted here.
//   DATE         2026-09-04, at HEAD 3a81a284 (see the FILES_FLOOR block's DATE
//                note on the intervening TODOS.md-only commit).
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 32/71
//                  arms: 247/247/0   (executed/annotated/waived)
//                  biting: 247
//                  lane-invocations: 247
//                  file test_allocator_equity_pre_terminus_flag.sql: sections 2
//                    / judged 2 / annotated 2 / waived 0 / biting 2
//                  file test_enqueue_compute_job_dedupe_non_terminal.sql:
//                    sections 2 / judged 2 / annotated 2 / waived 0 / biting 2
//                  file test_metrics_by_basis_write.sql: sections 2 /
//                    judged 2 / annotated 2 / waived 0 / biting 2
//                  file test_set_compute_job_progress.sql: sections 2 /
//                    judged 2 / annotated 2 / waived 0 / biting 2
//                  per-arm lane time: mean 1.0s over 247 arm run(s)
//   SAMPLE SIZE  247 arms executed, all 247 `RED (identity ok)`, 0 defects of
//                any kind. The two independent tallies AGREE: `arms:` executed
//                247 and `lane-invocations:` 247. 316 s wall clock, 32 baseline
//                and 32 restore legs beside the 247 arm lanes. The 32 per-file
//                `biting` counts SUM to 247, the aggregate.
//   COVERAGE     32 annotated gate files of 71 (see the FILES_FLOOR block). 8
//                of the 247 arms are new this batch; 0 waivers were added, so
//                WAIVED_CEILING is untouched at 0. Cumulative waivers across
//                all seven arms moves: 0.
//   ⭐ ONE OF THE 8 IS LAYERED BECAUSE THE DEDUPE IT TESTS IS LAYERED, and that
//                was MEASURED, not assumed. `test_enqueue_compute_job_dedupe_
//                non_terminal.sql` arm B1 is fenced by TWO independent
//                arbiters: the RPC's optimistic look-up in 20260826150000 AND
//                the partial unique index compute_jobs_one_inflight_per_kind_
//                strategy in 20260416125430. Mutating the look-up ALONE was run
//                on the lane and measured NON-BITING — the index rejects the
//                second INSERT, `ON CONFLICT DO NOTHING` swallows it, the
//                lost-race re-read returns the SAME id, and the gate prints
//                `B1 OK: 2 calls -> 1 row` and exits 0. A single-step twin would
//                have shipped looking correct and proving nothing. B1's twin
//                therefore carries both steps. Same class as the wave-10
//                finding; second independent instance.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor, armsFloor})`), 2026-09-04:
//                  armsFloor=247  biting=247  defects=0  SILENT      (320.7 s)
//                  armsFloor=248  biting=247  defects=2  FIRES ->
//                    `ARMS_FLOOR regression: 247 biting arm(s) < floor 248`
//                    (beside the paired FILES_FLOOR regression)      (324.0 s)
//                So 247 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-10-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-04 (plan 164.4-11) — batch 8, the SEVEN ⚠️ mixed files
// and the LAST arms move of Phase 164.4. The blocks above STAY as lineage.
//
//   VALUE        262 — read off the run's own `biting:` line, not counted here.
//   DATE         2026-09-04, at HEAD 1aaba266.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 39/71
//                  arms: 262/262/0   (executed/annotated/waived)
//                  biting: 262
//                  lane-invocations: 262
//                  per-arm lane time: mean 1.0s over 262 arm run(s)
//   SAMPLE SIZE  262 arms executed, all 262 `RED (identity ok)`, 0 defects of
//                any kind. The two independent tallies AGREE: `arms:` executed
//                262 and `lane-invocations:` 262. 358 s wall clock, 39 baseline
//                and 39 restore legs beside the 262 arm lanes. The 39 per-file
//                `biting` counts SUM to 262, the aggregate.
//   COVERAGE     39 annotated gate files of 71 (see the FILES_FLOOR block). 15
//                of the 262 arms are new this batch; 0 waivers were added, so
//                WAIVED_CEILING is untouched at 0. Cumulative waivers across
//                all EIGHT arms moves: 0.
//   ⭐ THE MIXED FILES' SHADOW IS PRIVILEGE-SHAPED, and that decided every
//                twin here. These seven gates make PRIVILEGE claims, and a
//                withdrawn privilege aborts psql with `permission denied for
//                table …` — text carrying no `TEST FAILED (…)` at all, which
//                the runner scores NO-IDENTITY rather than RED. MEASURED per
//                arm on the lane. The falsifier that works is the ROW filter
//                (`api_keys_owner`, `profiles_self_update`): RLS returns zero
//                rows instead of raising, so the same broken user-visible
//                behaviour reaches the arm as a value mismatch it can name.
//   ⭐ TWO OF THE 15 ARE LAYERED, each proven layered rather than assumed.
//                `test_sync_status_marked_refresh_protected.sql` arm 0a: the
//                applied-ness id it greps appears TWICE inside the ONE function
//                COMMENT, so step 1 alone was run on the lane and measured
//                GREEN (exit 0, `ALL 16 ARMS EXECUTED`). It also targets
//                20260826120000, not the 20260825150000 its own message names —
//                six migrations stamp that comment and 20260826120000 is the
//                LAST, the re-base hazard this phase has now met five times.
//                `test_wizard_session_idempotency.sql` arm 3f: step 1 alone was
//                measured to ABORT the apply at that migration's own
//                post-verify (e2), which greps the comment-stripped body for
//                `v_auth_uid` exactly as the gate does; step 2 stands down (e2)
//                and only (e2).
//   ⭐ ONE ARM CAME BACK NO-RED AND THE APPLY LIST WAS THE DEFECT.
//                `test_profiles_privileged_columns_locked.sql` arm 1 was first
//                built without 20260405061912, which is the ONLY statement that
//                ENABLEs RLS on profiles. `profiles_self_update` was therefore
//                inert on the lane and narrowing it changed nothing. The fix
//                was the real migration, not a different mutation: a lane where
//                the object under test cannot bite is the stand-in defect this
//                phase exists to refuse.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor, armsFloor})`), 2026-09-04:
//                  armsFloor=262  biting=262  defects=0  SILENT      (352.8 s)
//                  armsFloor=263  biting=262  defects=2  FIRES ->
//                    `ARMS_FLOOR regression: 262 biting arm(s) < floor 263`
//                    (beside the paired FILES_FLOOR regression)      (349.3 s)
//                So 262 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4-redunder-backfill-every-sql-gate-arm-
//                gets-a-red-under-annota/164.4-11-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-05 (plan 164.4.1-02) — the FIRST arms move of Phase
// 164.4.1 PGCRON-LANE. The blocks above STAY as lineage.
//
//   VALUE        272 — read off the run's own `biting:` line, not counted here.
//   DATE         2026-09-05, at HEAD f1311fbf.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 1
//                  coverage: files 41/71
//                  arms: 272/272/0   (executed/annotated/waived)
//                  biting: 272
//                  lane-invocations: 272
//                  per-arm lane time: mean 1.0s over 272 arm run(s)
//                ⚠️ exit 1 is the EXPECTED interval state, not a regression —
//                one `lane-blocked-stale` row, the plan-01 tripwire, which
//                clears at plan 05. See the FILES_FLOOR block above.
//   SAMPLE SIZE  272 arms executed, all 272 `RED (identity ok)`, no defect of
//                any other kind. Both tallies AGREE (executed 272,
//                lane-invocations 272). 371 s wall clock, 41 baseline and 41
//                restore legs. The 41 per-file `biting` counts SUM to 272.
//   COVERAGE     41 annotated gate files of 71 (see the FILES_FLOOR block). 10
//                of the 272 arms are new this batch — 3 + 7; 0 waivers were
//                added, so WAIVED_CEILING is untouched at 0. Cumulative waivers
//                across all NINE arms moves of this phase family: 0.
//   ⭐ TWO OF THE 10 ARE LAYERED, each proven layered rather than assumed.
//                `test_derive_allocator_keys_fanout.sql` arm 2: in-flight dedup
//                for api_key jobs is defence in depth — the optimistic look-up
//                in `_enqueue_compute_job_internal` (20260420073003:392-398)
//                AND the partial unique index (:288-291). MEASURED: removing
//                EITHER alone leaves the assertion GREEN, so a single-step
//                mutation there is a `no-red`, not a falsifier. The index step
//                is scoped `kind <> 'derive_broker_dailies'` because that
//                migration's own Category-D probe (:1050-1057) still needs a
//                raw duplicate poll_allocator_positions INSERT to trip it.
//                `test_compute_jobs_error_kind_copy_parity.sql` arm 3/F-3: step
//                1 alone was RUN on the lane and measured to ABORT the apply at
//                20260826120000:1391 (`HONEST-01/F-3 verification failed: …
//                does not carry the affirmative instruction to retry`); step 2
//                re-points that one guard's needle and nothing else.
//   ⭐ ONE ARM NEEDED THE GATE'S OWN EXCEPTION IDIOM, not a waiver.
//                `test_derive_allocator_keys_fanout.sql` assertion 3 asserts a
//                coherence arm ADMITS a shape; the falsifier makes the INSERT
//                raise, and an unhandled 23514 aborts psql with a raw driver
//                error naming no arm. It was wrapped in the nested
//                `BEGIN … EXCEPTION WHEN check_violation` idiom assertion 4
//                already used — the mirror-image reason, and the same
//                root-cause-over-exception move plan 164.4-09 made.
//   ⭐ ONE ARM IS A `sql` STEP AND THAT IS FORCED, NOT PREFERRED.
//                Assertion 6 reads cron.job; 20260717233529's own STEP 6 arm
//                (g) pins `schedule = '30 5 * * *'` EXACTLY, so editing STEP 5
//                aborts the apply. The lane's --post-apply hook is where drift
//                that happens AFTER a migration self-verifies belongs — which
//                is also how a cron schedule drifts in production.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({filesFloor, armsFloor})`), 2026-09-05:
//                  armsFloor=272  biting=272  defects=1  kinds=
//                    ["lane-blocked-stale"]                       (367.9 s)
//                  armsFloor=273  biting=272  defects=3  kinds=
//                    ["lane-blocked-stale","floor","floor"] ->
//                    `ARMS_FLOOR regression: 272 biting arm(s) < floor 273`
//                    (beside the paired FILES_FLOOR regression)   (368.7 s)
//                So 272 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4.1-pgcron-lane-put-pg-cron-on-the-
//                throwaway-pg-lane-and-retire/164.4.1-02-SUMMARY.md
//
// CURRENCY, stated where the VALUE is — derivation, sample size, coverage and
// separation in the block immediately above; record in 164.4.1-02-SUMMARY.md:
// RE-DERIVED 2026-09-05 by measurement (plan 164.4.1-02).
// Measured biting 272 — value RAISED from 262. The 2026-09-04 block above stays
// as the dated record of Phase 164.4's 262-arm end state; the next arms move is
// plan 03 of this phase.
//
// ⭐ RE-DERIVED 2026-09-05 (plan 164.4.1-03, the SECOND file move of Phase
// 164.4.1 PGCRON-LANE). The blocks above STAY as lineage.
//
//   VALUE        296 — read off the run's own `biting:` line, not counted here.
//                ⚠️ It is NOT the twin count. The corpus declares 297 twins and
//                ONE of them is a waiver, so a run bites 296. Those two numbers
//                diverged for the first time in this phase family here, and the
//                divergence is the point: see WAIVED_CEILING below.
//   DATE         2026-09-05, at HEAD 65c506cd.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 1
//                  arms: 296/297/1   (executed/annotated/waived)
//                  biting: 296
//                  lane-invocations: 296
//   SAMPLE SIZE  296 arm lanes, all 296 `RED (identity ok)`; 42 baseline and 42
//                restore legs; the 42 per-file `biting` counts SUM to 296; the
//                two independent tallies (`arms:` executed and
//                `lane-invocations:`) AGREE.
//   COVERAGE     +25 sections over plan 02, all from
//                supabase/tests/test_retention_orphaned_running.sql — 8 in
//                Part 1's structural body scan, 14 in Part 2's directional
//                arms and 3 in Part 3's executed bound. 24 bite; the 25th,
//                `3/JOB-05`, is the waiver.
//                ⚠️ SHAPES MET HERE, recorded because they constrain the next
//                file: three twins are LAYERED because migration
//                20260826140000 self-verifies the body it deploys (its STEP 5
//                (d) counts 'orphaned' and ORPHANED_RUNNING_REAPED), one is
//                layered because the status scope is enforced TWICE and a
//                single-step mutation was MEASURED to be a `no-red`, and two
//                use `neuter` because the arm is dominated by this file's own
//                design (Part 1 is deliberately the free-standing RED).
//                ⛔ EVERY body twin targets 20260826140000, the LAST migration
//                to call cron.schedule for this jobname. cron.schedule upserts
//                by name, so an edit to 20260817120000's cron body is
//                OVERWRITTEN by the later call and comes back `no-red` — a
//                wrong target, never a reason for a waiver.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes, 2026-09-05:
//                  armsFloor=296  biting=296  defects=2  kinds=
//                    ["lane-blocked-stale","floor"]               (396.2 s)
//                  armsFloor=297  biting=296  defects=4  kinds=
//                    ["lane-blocked-stale","floor","floor","floor"] ->
//                    `ARMS_FLOOR regression: 296 biting arm(s) < floor 297`
//                    (beside the paired FILES_FLOOR regression, and beside the
//                     two rows present in BOTH directions)        (396.5 s)
//                So 296 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4.1-pgcron-lane-put-pg-cron-on-the-
//                throwaway-pg-lane-and-retire/164.4.1-03-SUMMARY.md
//
// CURRENCY, stated where the VALUE is — derivation, sample size, coverage and
// separation in the block immediately above; record in 164.4.1-03-SUMMARY.md:
// RE-DERIVED 2026-09-05 by measurement (plan 164.4.1-03). Measured biting 296 —
// value RAISED from 272. ⚠️ Read the run's own `biting:` line, not this
// constant and not the `arms:` annotated field: they are no longer the same
// number. The next arms move is plan 04 of this phase.
//
// ⭐ RE-DERIVED 2026-09-05 (plan 164.4.1-04) — the THIRD file move of Phase
// 164.4.1 PGCRON-LANE. The blocks above STAY as lineage.
//
//   VALUE        324 — read off the run's own `biting:` line. ⭐ `arms:`
//                annotated, `biting:` and `lane-invocations:` are all 324
//                again: the divergence plan 03's block records was closed by
//                commit fcbc0159, which RECLASSIFIED the unfalsifiable
//                `3/JOB-05` rather than waiving it, and this batch adds no
//                waiver of its own.
//   DATE         2026-09-05, at HEAD fcbc0159 plus this plan's working tree.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 1
//                  arms: 324/324/0   (executed/annotated/waived)
//                  biting: 324
//                  lane-invocations: 324
//   SAMPLE SIZE  324 arm lanes, all 324 `RED (identity ok)`; 43 baseline and 43
//                restore legs; the 43 per-file `biting` counts SUM to 324; the
//                two independent tallies (`arms:` executed and
//                `lane-invocations:`) AGREE.
//   COVERAGE     +28 sections over plan 03, all from
//                supabase/tests/test_strategy_analytics_stuck_computing_reaper.sql
//                — 5 in Part 1's structural body scan, 8 in Part 2's four
//                directional reap arms, 1 in Part 3's executed LIMIT bound, 4
//                across Part 4's stamp-transition chain, 2 in Part 5's failed
//                exit and 8 in Part 6's stamp-trigger sentinel.
//                ⚠️ SHAPES MET HERE, recorded because they constrain plan 05:
//                (a) FOUR twins are LAYERED because 20260803130000 self-verifies
//                the very body it deploys, and one more is layered because the
//                gate's own Part 1 anchor duplicates the migration's STEP 7;
//                (b) SIX twins mutate TWO migrations at once — the deployed cron
//                body or the bridge AND the stamp trigger — because those are
//                two INDEPENDENT defences of one invariant and a single-step
//                mutation is silently repaired by the other (MEASURED, and it is
//                the executable form of what the Part 4 header calls
//                defence-in-depth); (c) FIVE twins edit the GATE's own seeds and
//                drivers, which is grammar-legal and is the only honest falsifier
//                for an S-2 seed-integrity control — such an arm makes no claim
//                about production, so a production mutation cannot falsify it.
//                ⛔ EVERY Parts 2/3 body twin targets 20260803130000, the LAST
//                migration to call cron.schedule for this jobname; an edit to
//                20260802120000's or 20260803120000's cron body is OVERWRITTEN
//                and comes back `no-red`.
//                ⛔ AND ONE MEASURED BLIND SPOT, worth more than the count: a
//                `v_fn ~*` anchor reads pg_get_functiondef, which returns the
//                function's SOURCE INCLUDING COMMENTS. `1/re-base` came back
//                `no-red` on its first drive because 20260802120000:353 carries
//                the conjunct's name in a comment INSIDE the body. The twin now
//                rewrites that comment too; the residual weakness is booked in
//                the phase's deferred-items.md.
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes, 2026-09-05:
//                  armsFloor=324  biting=324  defects=1  kinds=
//                    ["lane-blocked-stale"]                       (442.3 s)
//                  armsFloor=325  biting=324  defects=3  kinds=
//                    ["lane-blocked-stale","floor","floor"] ->
//                    `ARMS_FLOOR regression: 324 biting arm(s) < floor 325`
//                    (beside the paired FILES_FLOOR regression, and beside the
//                     tripwire row present in BOTH directions)    (441.3 s)
//                So 324 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4.1-pgcron-lane-put-pg-cron-on-the-
//                throwaway-pg-lane-and-retire/164.4.1-04-SUMMARY.md
//
// CURRENCY, stated where the VALUE is — derivation, sample size, coverage and
// separation in the block immediately above; record in 164.4.1-04-SUMMARY.md:
// RE-DERIVED 2026-09-05 by measurement (plan 164.4.1-04). Measured biting 324 —
// value RAISED from 296. ⚠️ Read the run's own `biting:` line, not this
// constant. At THIS commit `arms:` annotated and `biting:` agree again, but that
// is a measurement of today's corpus and not an invariant. The next arms move is
// plan 05 of this phase, which takes the last `lane-blocked:` file.
//
// ⭐ RE-DERIVED 2026-09-05 (plan 164.4.1-05) — the FOURTH and LAST arms move of
// Phase 164.4.1 PGCRON-LANE, and the run that CLEARS the tripwire. The blocks
// above STAY as lineage.
//
//   VALUE        363 — read off the run's own `biting:` line, not counted here.
//                ⚠️ The plan PROJECTED 365. The measured number is 363, because
//                a projection is arithmetic over a reading of the file and the
//                floor is what the run printed. 324 + 39 = 363.
//   DATE         2026-09-05, at HEAD b3e13011.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 44/71
//                  lane-blocked: 0 file(s) …
//                  lane-probe: pg_cron AVAILABLE — lane-blocked class is STALE
//                    pending: 0 idiom file(s) without RED-UNDER —
//                  arms: 363/363/0   (executed/annotated/waived)
//                  biting: 363
//                  lane-invocations: 363
//                  per-arm lane time: mean 1.1s over 363 arm run(s)
//                  ✅ No defects. Every annotated arm bit its own arm first.
//   SAMPLE SIZE  363 arms executed, all 363 `RED (identity ok)`. The two
//                independent tallies AGREE. The 44 per-file `biting` counts SUM
//                to 363. NO defect of any kind — the `lane-blocked-stale` row
//                that every run since plan 01 carried is GONE, cleared by
//                annotating the last file rather than by touching the
//                classifier, the probe fixture or the defect's own gate.
//   COVERAGE     The 39 new arms are the whole of
//                supabase/tests/test_reconcile_dropped_enqueue_sweep.sql.
//                THIRTEEN of them are LAYERED: 20260819150000's own STEP 2
//                self-verify re-checks nearly every text anchor Part 1 makes,
//                so a single-step body mutation ABORTS THE APPLY instead of
//                reddening the arm — measured, per twin, at its site. FIVE are
//                falsified by GATE-FILE edits, each with the domination
//                measurement recorded beside it (three `IS NULL` oracle
//                preconditions Part 1 dominates, one seed-integrity control Part
//                2 dominates, and the whole-block invariant, whose value is the
//                sum of sixteen already-pinned per-arm counts).
//   SEPARATION   Both directions driven through the real verdict loop on real
//                lanes (`runCorpus({scopeDir:"supabase/tests", filesFloor,
//                armsFloor, log:()=>{}})`), 2026-09-05:
//                  armsFloor=363  biting=363  defects=0  SILENT   (486.4 s)
//                  armsFloor=364  biting=363  defects=2  kinds=
//                    ["floor","floor"] ->
//                    `ARMS_FLOOR regression: 363 biting arm(s) < floor 364`
//                    (beside the paired FILES_FLOOR regression) (490.4 s)
//                So 363 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.4.1-pgcron-lane-put-pg-cron-on-the-
//                throwaway-pg-lane-and-retire/164.4.1-05-SUMMARY.md
//
// CURRENCY, stated where the VALUE is — derivation, sample size, coverage and
// separation in the block immediately above; record in 164.4.1-05-SUMMARY.md:
// RE-DERIVED 2026-09-05 by measurement (plan 164.4.1-05). Measured biting 363 —
// value RAISED from 324. ⚠️ Read the run's own `biting:` line, not this
// constant. This is PHASE 164.4.1's END STATE: `lane-blocked:` and `pending:`
// are both measured 0, so there is no known idiom gate file left for the lane to
// reach. `WAIVED_CEILING` has not moved through any of the four arms moves of
// this phase, nor through the eleven of 164.4 — see its own block below.
//
// ⛔ RE-DERIVED 2026-09-05 — a LOWERING, and the first one this constant has
// ever taken. The block above STAYS as the dated record of the 363-arm corpus.
//
//   VALUE        361 — read off the run's own `biting:` line, not counted here.
//                ⚠️ It went DOWN by 2, and that is the POINT rather than a
//                regression to be worked around: review findings CR-01 and
//                CR-02 of 164.4.1-REVIEW.md established that three of the 363
//                arms in test_reconcile_dropped_enqueue_sweep.sql were being
//                falsified by mutations of THE GATE FILE'S OWN oracle lookup —
//                a mutation with no production preimage — rather than by
//                anything a migration could do.
//                  * `2/JOB-04` KEPT its identity and got a REAL production
//                    mutation instead (`DELETE FROM cron.job WHERE jobname =
//                    'reconcile_dropped_enqueue_sweep'` as a live-DB `sql`
//                    step, with 5 measured `1/JOB-04` neuters). Net 0.
//                  * `3/JOB-04` and `4/JOB-04` were RECLASSIFIED as named
//                    INVARIANTs — the same treatment `3/JOB-05`
//                    (test_retention_orphaned_running.sql, commit fcbc0159) and
//                    the reaper's Part 3 (commit 95197d28) already carry — after
//                    the domination was re-measured on a real lane by the fixer:
//                    with the Part 1 and Part 2 raises neutered and the job row
//                    deleted, the lane dies inside PART 2 on `22004: query
//                    string argument of EXECUTE is null`, naming no arm, so
//                    neither guard is reachable by any production mutation.
//                    Net -2. `WAIVED_CEILING` stays 0 — this is not a waiver.
//                A floor is a count of arms PROVEN to react to a production
//                regression. Holding it at 363 would have required keeping two
//                arms that provably do not, which is the ratchet buying a number
//                with evidence it does not have.
//   DATE         2026-09-05, on the 164.4.1 review-fix branch.
//   COMMAND      `node scripts/mutation-runner/run.mjs` -> exit 0
//                  coverage: files 44/71
//                  lane-blocked: 0 file(s) …
//                  lane-probe: pg_cron AVAILABLE — lane-blocked class is empty, as a hosting lane requires
//                    pending: 0 idiom file(s) without RED-UNDER —
//                  arms: 361/361/0   (executed/annotated/waived)
//                  biting: 361
//                  lane-invocations: 361
//                  per-arm lane time: mean 1.1s over 361 arm run(s)
//                  ✅ No defects. Every annotated arm bit its own arm first.
//   SAMPLE SIZE  361 arms executed, all 361 `RED (identity ok)`. The two
//                independent tallies AGREE: `arms:` executed 361 and
//                `lane-invocations:` 361, beside 44 baseline and 44 restore
//                legs. The 44 per-file `biting` counts SUM to 361; the only row
//                that moved is test_reconcile_dropped_enqueue_sweep.sql,
//                39 -> 37.
//   SEPARATION   Measured in BOTH directions on real lanes, same tree:
//                  ARMS_FLOOR=363 (a stale value)  -> 1 defect ->
//                    `ARMS_FLOOR regression: 361 biting arm(s) < floor 363`
//                  ARMS_FLOOR=362 (one higher)      -> 1 defect ->
//                    `ARMS_FLOOR regression: 361 biting arm(s) < floor 362`
//                  ARMS_FLOOR=361                   -> 0 defects, EXIT 0
//                ⚠️ DATED: the three lines above are the 2026-09-05 separation
//                probe at 361 arms, kept as the record that the floor was proven
//                to bite in both directions. They are NOT the live value. Phase
//                164.2 raised the corpus to 369 (one new gate file, eight twins)
//                and re-separated it on real lanes: 46/370 -> two regressions,
//                exit 1; 45/369 -> exit 0. ⛔ Read FILES_FLOOR and ARMS_FLOOR off
//                the constants themselves, never off this comment.
//                So 361 WAS exactly the separation point on 2026-09-05 — past
//                tense deliberately: the ⚠️ DATED note above supersedes it, and
//                the live value is the `export const ARMS_FLOOR` below.
//   RECORD       164.4.1-REVIEW.md findings CR-01 and CR-02, and the measured
//                refutation recorded at each arm's own site in
//                supabase/tests/test_reconcile_dropped_enqueue_sweep.sql.
//
// ⭐ RE-DERIVED 2026-09-06 BY MEASUREMENT (phase 164.2, plan 07). Value RAISED
// from 361 to 369 — EIGHT new arms, all in the one new gate file
// supabase/tests/test_sync_status_curated_sentence_survives.sql. Their MACHINE
// identities — the strings a reader greps for as `"arm":"…"` — are 0, S1, C1,
// O1, D1, P1, PC1 and R1; every one but `0` carries a trailing DIGIT on purpose
// (see that file's ⭐ WHY EVERY IDENTITY CARRIES A DIGIT block), so grepping
// `"arm":"S"` finds nothing. No existing arm moved: the three gates coupled to
// 20260906120000 in this plan gained a migration in their RED-UNDER-SETUP apply
// lists and nothing else, and their twins (0a; 1/A-3, 2/A-3, 3/F-3; the 24 of
// test_retention_orphaned_running.sql) were re-observed biting AFTER the
// coupling. The blocks above stay as dated lineage.
//   SAMPLE SIZE  369 arms executed, all 369 `RED (identity ok)`. The two
//                independent tallies AGREE: `arms:` executed 369 and
//                `lane-invocations:` 369, beside 45 baseline and 45 restore
//                legs. The 45 per-file `biting` counts SUM to 369.
//   SEPARATION   Measured on a real full-corpus lane run, same tree, in the
//                same probe that separated FILES_FLOOR above:
//                  ARMS_FLOOR=370 (one higher) -> defect ->
//                    `ARMS_FLOOR regression: 369 biting arm(s) < floor 370`
//                  ARMS_FLOOR=369 (this value) -> 0 defects, EXIT 0
//                So 369 is exactly the separation point, not a value below it.
//   RECORD       .planning/phases/164.2-curated-copy-the-curated-computation-
//                error-sentence-must-act/164.2-07-SUMMARY.md
//
// ⭐ RE-DERIVED 2026-09-07 BY MEASUREMENT (phase 164.7, plan 05). Value RAISED
// from 369 to 380 — ELEVEN new arms, from TWO sources rather than one, which is
// why this move is not a single-file backfill like the last three:
//   * SEVEN in the one new annotated file,
//     supabase/tests/test_analytics_service_settings_and_vault_tick.sql
//     (plan 02). Machine identities: 0, V1, U1, C1, R1, R2, R3 — V1 and U1 ask
//     the callable for each of its two RAISEs BY NAME, C1 is the discriminator
//     that refuses a function whose whole body is one unconditional RAISE
//     (which would pass V1 and U1 and post nothing forever — the CRON-DRIFT-01
//     outage with the sign reversed), and R1/R2/R3 are the anon read, the
//     non-admin write and the anon grant-layer hardening.
//   * FOUR in the two EXISTING ledger gate files (plan 04): arms K and L in
//     each of test_ledger_refresh_fanout.sql and
//     test_ledger_refresh_composite_arm.sql. With the existing arm A they pin
//     the whole fail-closed truth table of the switch 20260907130000 deploys:
//     row MISSING, row FALSE, read RAISES — each returns 0, each under a twin
//     that reddens it and only it.
// ⚠️ WHAT DID NOT MOVE, AND WHY IT COULD HAVE. Plan 04 RE-POINTED all 27
// pre-existing edit-kind twins in those two gates at the superseding migration
// 20260907130000_ledger_refresh_switch_to_system_flags.sql, leaving the 2
// staleness-view steps byte-identical; ten needed `nth` because that migration
// CREATE OR REPLACEs BOTH bodies. Had the re-point not happened in the SAME
// commit as the apply-list extension, those twins would have gone on mutating a
// body the new migration overwrites — `no-red` on up to 27 arms, absorbable by
// nothing, because WAIVED_CEILING is 0. Every one was re-observed biting AFTER
// the re-point, which is why this floor moves by exactly +11 and not by less.
//   DATE         2026-09-07, same tree and same probe as the FILES_FLOOR block.
//   SAMPLE SIZE  380 arms executed, all 380 `RED (identity ok)`. The two
//                independent tallies AGREE: `arms:` executed 380 and
//                `lane-invocations:` 380, beside 46 baseline and 46 restore
//                legs — 472 legs, 614 s wall clock on the authoring macOS box.
//                The 46 per-file `biting` counts SUM to 380. WAIVED_CEILING is
//                untouched at 0: eleven arms added, twenty-seven re-pointed,
//                zero waivers.
//   ⚠️ WALL CLOCK  531 s / 528 s / 614 s / 514 s across FOUR runs, and the third
//                is the outlier for a known reason: a busy-wait loop the
//                executor used to block on it burned a core beside it, which
//                that run itself reports as `per-arm lane time: mean 1.3s`
//                against 1.1s in the other three. Read the three 1.1s runs as
//                this corpus's figure. The FOURTH is the one that matters for
//                the claim "the full corpus exits 0 at this plan's final
//                commit": it is SHA-BOUND to df45db38 on a CLEAN tree, exit 0,
//                514 s. NONE of these is an ubuntu number — see the
//                timeout-minutes derivation in ci.yml, which is unchanged at 20
//                (its one permitted raise was taken on 2026-09-05 and 20 is a
//                declared CEILING).
//   SEPARATION   Measured on real full-corpus lane runs, same tree, in the same
//                probe that separated FILES_FLOOR above:
//                  ARMS_FLOOR=381 (one higher) -> defect ->
//                    `ARMS_FLOOR regression: 380 biting arm(s) < floor 381`
//                  ARMS_FLOOR=380 (that value)  -> 0 defects, EXIT 0
//                ⚠️ CURRENCY 2026-09-07 (SQL-fixer pass): 380 -> 384. The fixer
//                grew test_analytics_service_settings_and_vault_tick.sql from 7
//                arms to 11 (C3, R3, T1 and the U2 constraint arm), so the
//                corpus bites 384. RE-SEPARATED on real full-corpus lane runs:
//                  ARMS_FLOOR=385 (one higher) -> defect ->
//                    `ARMS_FLOOR regression: 384 biting arm(s) < floor 385`
//                  ARMS_FLOOR=384 (this value) -> 0 defects, EXIT 0
//                So 384 is exactly the separation point, not a value below it.
//                The STALE direction is NOT this runner's to report — see the
//                ⛔ block above FILES_FLOOR. At 369 on this tree the run exits
//                0, and it is src/__tests__/mutation-runner-floors.test.ts that
//                fails, with `The corpus declares 380 twin(s) of which 0 are
//                waivers, so a green run bites 380. ARMS_FLOOR is 369.`
//   RECORD       .planning/phases/164.7-appsettings-every-app-guc-reader-moves-
//                to-a-mechanism-this-p/164.7-05-SUMMARY.md, beside
//                164.7-05-FLOORS.log, which carries all three runs with their
//                exit codes, wall clocks and printed lines.
// ⭐ RE-DERIVED 2026-09-11 BY MEASUREMENT (phase 164.8.6 VAULTTICKFIX, plan 05).
// Value RAISED from 384 to 392 — EIGHT new arms, from THREE gate files rather
// than one, every one a RED-UNDER-M twin of one of the phase's two NEW FORWARD
// migrations (neither phase edits an applied migration; see each file's ⛔ IT IS
// A FORWARD MIGRATION header):
//   * TWO in supabase/tests/test_analytics_service_settings_and_vault_tick.sql
//     against 20260911120000_vault_tick_hardening.sql (plan 01). Machine
//     identities V2 and G1. V2 is the WHITESPACE key: it plants a single-space
//     secret and asks the callable to still RAISE `analytics_service_key missing
//     from vault` — the hole VAULTTICK-EMPTYKEY-01 names, which a `v_key IS
//     NULL` guard alone sails straight past into net.http_post. G1 hands
//     service_role EXECUTE back to the tick callable and asks the whole-grantee
//     -set assertion to refuse it (164.7-WR02-SERVICE-ROLE-EXECUTE).
//   * THREE in EACH of supabase/tests/test_ledger_refresh_fanout.sql and
//     supabase/tests/test_ledger_refresh_composite_arm.sql against
//     20260911130000_ledger_fanout_grantees_and_dormancy.sql (plan 03).
//     Identities S1, M1, M2 in both files. S1 is the `sql`-step GRANT twin that
//     proves a whole-grantee-set check bites on a lane where the migration's own
//     REVOKE is a no-op. M1/M2 are the dormancy instrument pair: with the flag
//     row ABSENT (M1) or INVISIBLE (M2) the fan-out must post ONE counted
//     cron_runs row naming the cause, which is what turns the silent dormancy of
//     164.7-DORMANCY-UNINSTRUMENTED into something a query can see.
// ⚠️ WHAT DID NOT MOVE, AND WHY IT COULD HAVE. Plan 03 RE-POINTED all 30
// pre-existing edit-kind twins in the two ledger gates at the superseding
// migration 20260911130000 IN THE SAME COMMIT as the apply-list extension (13 ->
// 15 entries in the fan-out gate, 12 -> 14 in the composite gate), and every one
// was re-observed biting AFTER the re-point — both gates 20/20/0. Split across
// two commits, up to 30 arms would have gone `no-red` against a body the new
// migration overwrites, and WAIVED_CEILING = 0 can absorb exactly none of them.
// That is why this floor moves by exactly +8 and not by less.
// ⚠️ FILES_FLOOR DOES NOT MOVE. All eight new arms land in gate files that were
// already annotated, so the corpus stays 46/73 — see the run's own
// `coverage: files 46/73`. FILES_FLOOR stays 46 and WAIVED_CEILING stays 0:
// eight arms added, thirty re-pointed, ZERO waivers.
//   DATE         2026-09-11, on a CLEAN tree at the phase's final SQL bytes.
//   SAMPLE SIZE  392 arms executed, all 392 `RED (identity ok)`. The two
//                independent tallies AGREE: `arms: 392/392/0` and
//                `lane-invocations: 392`, beside 46 baseline / 46 restore legs.
//                `lane-blocked: 0 file(s)` with `lane-probe: pg_cron AVAILABLE`
//                — the pairing the lane-blocked-stale tripwire requires.
//   SEPARATION   Measured in BOTH directions on REAL full-corpus lane runs:
//                  ARMS_FLOOR=393 (one higher) -> exit 1, EXACTLY one defect ->
//                    `ARMS_FLOOR regression: 392 biting arm(s) < floor 393`
//                  ARMS_FLOOR=392 (this value) -> 0 defects, EXIT 0
//                So 392 is exactly the separation point, not a value below it.
//                The STALE direction is NOT this runner's to report — see the
//                ⛔ block above FILES_FLOOR. At 384 on this tree the run exits
//                0, and it is src/__tests__/mutation-runner-floors.test.ts that
//                fails, with `The corpus declares 392 twin(s) of which 0 are
//                waivers, so a green run bites 392. ARMS_FLOOR is 384.`
//                ⚠️ That same stale-384 run surfaced a THIRD pin no plan named:
//                mutation-runner-floors.test.ts's `totalAnchored` prose-anchor
//                count, also 384, invisible to BOTH layers (the runner gates
//                biting arms; the ratchet pins twins - waivers). It is re-pinned
//                to 392 in the same commit, with its own dated block.
//   ⚠️ WALL CLOCK  546.3 / 547.4 / 537.8 / 542.6 / 539.2 s across the FIVE runs
//                of record on the authoring macOS box — mean per-arm lane time
//                1.1 s in every one, unchanged from 164.7's corpus, which is
//                what says the spread is noise and not a corpus that got
//                slower. FIVE and not three because TWO runs were re-taken:
//                RUN 2 tripped the runner's own clean-tree assertion when this
//                executor wrote a CURRENCY block mid-run, and RUN 3 tripped it
//                when a CONCURRENT SESSION committed two .planning/ docs
//                commits onto this branch mid-run (48b91f34 -> a0867c41). Both
//                are kept in the log rather than deleted, and both are re-taken
//                clean as RUN 2b and RUN 3b. ⛔ A mutation run asserts the
//                working tree is unchanged across its own execution, so ANY
//                concurrent writer — even one that never touches a line of SQL
//                — costs a full nine minutes of lane time. Hold the tree still.
//                ⛔ NONE of these is an ubuntu number.
//                CEILING CHECK: 392 arms x 1.1 s = 431 s of lane time, and the
//                slowest full run of record is 546 s = 9.1 min against the
//                DECLARED CEILING of `timeout-minutes: 20` on the `sql-mutation`
//                job (.github/workflows/ci.yml — cite BY SYMBOL: the
//                `sql-mutation:` job key and its own `timeout-minutes:` entry,
//                measured 2026-09-11 at :1196 and :1386 respectively; CLAUDE.md
//                and 164.8.6-RESEARCH.md §Q6 both still say :1259 / :1069, stale
//                by measurement — the [164.7-CITATION-DRIFT-01] class). Roughly
//                2.2x headroom remains. ⛔ The ceiling is NEVER raised: its one
//                permitted raise was taken on 2026-09-05. A future crossing is
//                answered by [REDUNDER-SUBSET-SPLIT].
//   RECORD       .planning/phases/164.8.6-vaulttickfix-the-forward-migration-
//                phase-164-7-earned/164.8.6-05-SUMMARY.md, beside
//                164.8.6-05-FLOORS.log, which carries all FIVE runs with their
//                exit codes, wall clocks and printed lines: RUN 1 the
//                measurement at the stale floor 384 (exit 0); RUN 2 the upper
//                separation, contaminated-and-kept (exit 1, two defects); RUN 2b
//                the clean upper separation (exit 1, EXACTLY one defect, the
//                regression line above); RUN 3 the pin, contaminated by a
//                concurrent session and kept (exit 1, zero arm defects); RUN 3b
//                the pin, clean (exit 0, `✅ No defects`).
//                ⚠️ SHA NOTE: runs 1, 2 and 2b were measured at 48b91f34 and
//                runs 3 / 3b at a0867c41. The two intervening commits touch
//                .planning/ROADMAP.md, one .gitkeep and TODOS.md and NOTHING
//                else — `git diff --stat 48b91f34..a0867c41 -- supabase/
//                scripts/ src/` is EMPTY — so the corpus and this runner are
//                byte-identical across the move and the 392 is one measurement,
//                not two that happen to agree.
//   ⚠️ CURRENCY 2026-09-17 (phase 164.5.1.1 FANOUTCOHORT, plan 01): 392 -> 393.
//                ONE new arm — arm P in test_ledger_refresh_fanout.sql, which
//                proves that a stale, otherwise-eligible strategy carrying the
//                owner-only terminal lifecycle status IS enqueued by the
//                single-key ledger fan-out. It lands in a file this corpus
//                already annotates, so FILES_FLOOR does NOT move and
//                `coverage: files 46/73` is unchanged.
//                MEASURED on a clean-tree full-corpus lane run at this plan's
//                final SQL bytes, and READ OFF THE RUNNER'S OWN OUTPUT rather
//                than derived: `arms: 393/393/0`, `biting: 393`,
//                `lane-invocations: 393` (the two independent tallies AGREE),
//                `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`,
//                `pending: 0`, `✅ No defects`, exit 0.
//                ⛔ NOT DERIVED BY GREP, and the difference is not academic: a
//                naive `grep -c "RED-UNDER-M:" supabase/tests/*.sql` sums to
//                404 at these bytes while the runner's biting count is 393.
//                They are different questions — the grep counts annotation
//                LINES anywhere in the corpus, including the unreachable class
//                and this file's own prose; `biting` counts arms that EXECUTED
//                and reddened THEMSELVES first. Read the runner.
//   ⚠️ CURRENCY 2026-09-17 (phase 164.5.1.1 FANOUTCOHORT, plan 02): 393 -> 394.
//                ONE new arm — arm Q in test_ledger_refresh_fanout.sql, the
//                COHORT-AGREEMENT arm: it derives the lifecycle DOMAIN from
//                `pg_get_constraintdef('strategies_status_check')` and the
//                ADMITTED set from a comment-stripped `pg_get_functiondef` of
//                the deployed fan-out, and refuses any status the catalogue
//                admits that the fan-out does not name and that is not one of
//                the two deliberate exclusions. It lands in the same
//                already-annotated file as arm P, so FILES_FLOOR does NOT move
//                and `coverage: files 46/73` is unchanged.
//                MEASURED on a full-corpus lane run at this plan's final SQL
//                bytes, and READ OFF THE RUNNER'S OWN OUTPUT rather than
//                derived: `arms: 394/394/0`, `biting: 394`,
//                `lane-invocations: 394` (the two independent tallies AGREE),
//                `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`,
//                `pending: 0`, `✅ No defects`, exit 0, and the per-file row
//                `test_ledger_refresh_fanout.sql: sections 22 / judged 22 /
//                annotated 22 / waived 0 / biting 22`.
//                ⛔ THE GREP GAP WIDENED AGAIN, which is the point of saying so
//                every time: the naive `grep -c "RED-UNDER-M:"` sum is 405 at
//                these bytes against a biting count of 394. It has never once
//                equalled the biting count and must never be used to derive
//                this constant.
//   ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 01): 395 -> 397.
//                TWO new arms in a NEW file, supabase/tests/test_prod_prober_cadence.sql —
//                arm G (invert the staleness comparison so a fresh contact
//                reads as stale) and arm S (widen the ceiling so a stale
//                contact reads as fresh), each a single `edit` step against
//                20260918120000_prod_prober_cadence.sql. FILES_FLOOR moves
//                too (46 -> 47, see that constant's own CURRENCY note), unlike
//                most prior moves on this list which only added arms to an
//                already-annotated file.
//                MEASURED on a clean-tree full-corpus lane run, READ OFF THE
//                RUNNER'S OWN OUTPUT: `coverage: files 47/74`,
//                `arms: 397/397/0`, `biting: 397`, `lane-invocations: 397`
//                (the two independent tallies AGREE), `lane-blocked: 0
//                file(s)`, `lane-probe: pg_cron AVAILABLE`, `pending: 0`,
//                `✅ No defects`, exit 0, mean 2.0s/arm, and the per-file row
//                `test_prod_prober_cadence.sql: sections 3 / judged 2 /
//                annotated 2 / waived 0 / biting 2` (section 3 is the SETUP
//                block, correctly unjudged — SETUP guards are deliberately
//                not separately twinned, per this file's own header).
//                SEPARATED in both directions on
//                `src/__tests__/mutation-runner-floors.test.ts`'s fast
//                re-derivation (no lane needed): ARMS_FLOOR=398 gives `The
//                corpus declares 397 twin(s) of which 0 are waivers … ARMS_FLOOR
//                is 398` and FAILS; ARMS_FLOOR=395 (the stale-low direction,
//                i.e. this constant's PRE-EDIT value) gives the same message
//                naming 395 and FAILS; ARMS_FLOOR=397 PASSES. WAIVED_CEILING
//                stays 0 (0 waivers, corpus-wide).
// ⚠️ CURRENCY 2026-09-18 (Phase 164.1.1 PROBERCADENCE, plan 02): 397 -> 402.
//                FIVE new arms in the SAME file plan 01 added,
//                supabase/tests/test_prod_prober_cadence.sql — O1 (the
//                observer's own self-observability row, both branches), A1 (an
//                ABSENT prod_prober contact read as stale, never healthy), N1
//                (the contact read narrowed to ONE producer, never a second
//                real one), U1 (the destination's second layer, the CHECK
//                constraint dropped inside the arm's own transaction) and V1
//                (a missing Vault key producing a refusal, never a
//                null-valued header). FILES_FLOOR does NOT move — no new file,
//                `coverage: files 47/74` unchanged from plan 01.
//                MEASURED on a clean-tree full-corpus lane run, READ OFF THE
//                RUNNER'S OWN OUTPUT: `coverage: files 47/74`,
//                `arms: 402/402/0`, `biting: 402`, `lane-invocations: 402`
//                (the two independent tallies AGREE), `lane-blocked: 0
//                file(s)`, `lane-probe: pg_cron AVAILABLE`, `pending: 0`,
//                `✅ No defects`, exit 0, mean 2.0s/arm, and the per-file row
//                `test_prod_prober_cadence.sql: sections 7 / judged 7 /
//                annotated 7 / waived 0 / biting 7`.
//                SEPARATED in both directions on TWO REAL full-corpus lane
//                runs (not the fast vitest re-derivation this time — the plan
//                asked for the runner's own message by name): ARMS_FLOOR=403
//                gives `ARMS_FLOOR regression: 402 biting arm(s) < floor 403`
//                and exit 1 with EXACTLY that one defect; ARMS_FLOOR=402 (this
//                value) gives `✅ No defects` and exit 0, with
//                arms/biting/lane-invocations all reading 402. WAIVED_CEILING
//                stays 0 (0 waivers, corpus-wide).
// ⚠️ CURRENCY 2026-09-19 (Phase 164.5.1.4 SYNCCURSOR, review WR-05 +
//                round 2): 402 -> 412. TEN new arms, all in ONE NEW annotated
//                gate, supabase/tests/test_strategy_sync_cursors_rls.sql --
//                SEED 1 (the cursor row the other arms observe), GRANT 1 (the
//                migration's REVOKE deleted), RLS 1 and RLS 2 (the only two
//                `sql`-step arms: `DISABLE ROW LEVEL SECURITY` on the lane, and
//                the deny-all policy re-created `FOR SELECT` instead of
//                `FOR ALL`), POLICY 1-4 (the SAME deny-all qualifier opened from
//                four different observation points -- `USING (false)` ->
//                `USING (true)` for 1-3 and `WITH CHECK (false)` ->
//                `WITH CHECK (true)` for 4), POLICY 4 PRECONDITION (the positive
//                control proving POLICY 4 observes the POLICY and not a missing
//                GRANT) and RESTORE 1 (the gate's own trailing REVOKE deleted).
//                FILES_FLOOR DOES move with it, 47 -> 48, and the denominator
//                74 -> 75 -- see the block above. That is the difference from the
//                2026-09-18 plan-02 entry directly above, which added arms to a
//                file already in the set.
//                ⛔ THIS ENTRY SHIPPED INVERTED AND THE CORRECTION IS THE POINT.
//                It was written at 9 arms / 411 by `41e45047`, and `4919f892`
//                then added the POLICY 4 precondition arm and bumped 411 -> 412
//                WITHOUT touching this comment. The result asserted that
//                ARMS_FLOOR=412 FAILS and 411 PASSES -- the exact inverse of the
//                shipped constant -- so a reader trusting it would have LOWERED
//                the floor to 411. Lowering a floor is the one move this repo's
//                C6 rule forbids outright, and the prose beside the constant was
//                pointing at it. `[164.7-CITATION-DRIFT-01]`, recurring inside
//                the ratchet file itself.
//                ⛔ SO: NO CENSUS IS RESTATED HERE ANY MORE. A twin count, an
//                apply-step count and a needle count are RUN OUTPUTS that move
//                whenever any gate changes, and a number written beside the
//                constant it describes has now drifted from it twice. Re-derive
//                instead -- `src/__tests__/mutation-runner-floors.test.ts` prints
//                the corpus census on every run, and its failure text names the
//                value to raise the floor TO. The constant below is the only
//                authority in this file.
//                ⚠️ SEPARATION was taken on that fast vitest re-derivation,
//                NOT on a full-corpus lane run, which is a weaker reading than
//                the entry above it. The arms were calibrated ON A LANE by the
//                plan that added the file (restore leg exit 0); this edit
//                absorbs that measurement into the ratchet rather than re-taking
//                it. WAIVED_CEILING stays 0.
// ⚠️ CURRENCY 2026-09-20 (same phase, round 3): 412 -> 413. ONE further arm in
//                the same gate file: arm "0", the applied-ness gate. The gate
//                briefly shipped a `RAISE NOTICE 'SKIP:'; RETURN;` there, CI's
//                anti-skip arm refused it, and the revert to the house form
//                (RAISE EXCEPTION on the absent object) created a new SECTION
//                that mutation-annotation-parser.test.ts correctly flagged as
//                carrying no twin — an assertion never proven able to fail.
//                The twin is a `sql` DROP step, not a migration edit, because
//                the migration's own self-verify would abort on a renamed
//                CREATE and the gate would never run. Re-derived over the
//                corpus: 413 twins across 48 annotated files of 75, 0 waivers.
// ⭐ CURRENCY 2026-09-21 (Phase 164.9 plan 04, FANOUT-GLOBAL-01 closure): 413
//                -> 416. THREE new arms, each a foreign-row calibration in a
//                gate that already annotates -- FILES_FLOOR does not move.
//                `7/FANOUT-GLOBAL-01` in
//                supabase/tests/test_strategy_analytics_stuck_computing_reaper.sql
//                (narrows the reap arm's LIMIT-25 budget to 2, neutering Part
//                3's `3/arm E/JOB-02` four times); `4/FANOUT-GLOBAL-01` in
//                supabase/tests/test_retention_orphaned_running.sql (narrows
//                arm A's LIMIT-100 budget to 2, neutering Part 1's
//                `1/JOB-05/D-19` three times and Part 3's `3/JOB-05/D-19`
//                four times); `5/FANOUT-GLOBAL-01` in
//                supabase/tests/test_reconcile_dropped_enqueue_sweep.sql
//                (narrows the sweep's LIMIT-25 budget to 4 -- not 2, because
//                this file's own Part 2 seeds four simultaneously
//                heal-eligible tied candidates that a budget below 4 would
//                crowd nondeterministically -- neutering Part 1's
//                `1/JOB-04/D-08` once and Part 4's `4/JOB-04/D-08` four
//                times, plus re-basing the migration's own STEP 2 self-verify
//                so the apply itself does not abort first).
//                `supabase/tests/test_prod_prober_cadence.sql` is
//                DELIBERATELY untouched: it asserts about the cron schedule
//                itself, a global singleton, never multi-tenant data, so
//                per-run isolation is a category error there.
//                MEASURED on real pg-lane runs, each arm in isolation
//                (`--file <gate> --arm <arm>`): all three score
//                `RED (identity ok)`, exit 2, `No defects in the narrowed
//                scope.` Full-file re-runs (no `--arm` filter) on all three
//                gates: `arms: 29/29/0` (reaper, was 28/28/0),
//                `arms: 25/25/0` (retention, was 24/24/0),
//                `arms: 38/38/0` (reconcile, was 37/37/0) -- 0 defects each.
//                WAIVED_CEILING stays 0 (0 waivers, this move).
// ⭐ CURRENCY 2026-09-21 (Phase 164.9 plan 04, fix round -- section-coverage
//                gate found six sections with no twin): 416 -> 422. SIX new
//                arms, one per uncovered `TEST FAILED (...)` identity, all in
//                already-annotated files -- FILES_FLOOR does not move.
//                `7/FANOUT-GLOBAL-01/own-1` (reaper) and
//                `4/FANOUT-GLOBAL-01/own-1` (retention): reverse the deployed
//                sweep's ORDER BY from ASC to DESC at the same narrowed
//                budget, which excludes the most-dominant own row instead of
//                the least-dominant one. `7/FANOUT-GLOBAL-01/foreign`
//                (reaper) and `4/FANOUT-GLOBAL-01/foreign` (retention):
//                narrow the budget to 1 (ASC unchanged), excluding the
//                foreign row alongside the least-dominant own row, neutering
//                the less-dominant-own identity that would otherwise fire
//                first. `5/FANOUT-GLOBAL-01/own` and
//                `5/FANOUT-GLOBAL-01/foreign` (reconcile): the foreign row
//                there is sandwiched between two own ranks at EVERY LIMIT/
//                direction pair a budget >= 4 allows (budget < 4 is unsafe --
//                Part 2's own four simultaneously-tied candidates need it,
//                MEASURED: a first attempt at LIMIT 3 produced
//                WRONG-ARM(2/arm C5b/...), an unrelated Part-2 tie loser). A
//                sixth own row (a pure rank-shifter, no assertion of its own)
//                was added so the SAME LIMIT-4 mutation the base arm already
//                uses excludes the foreign row too, differentiated from the
//                base arm only by which identity is neutered.
//                MEASURED on real pg-lane runs, each arm in isolation
//                (`--file <gate> --arm <arm>`): all six score
//                `RED (identity ok)`, exit 2, `No defects in the narrowed
//                scope.` (the reconcile pair re-run twice each to confirm no
//                flakiness against Part 2's own nondeterminism). Full-file
//                re-runs (no `--arm` filter): `arms: 31/31/0` (reaper, was
//                29/29/0), `arms: 27/27/0` (retention, was 25/25/0),
//                `arms: 40/40/0` (reconcile, was 38/38/0, re-run twice) -- 0
//                defects each. WAIVED_CEILING stays 0 (0 waivers, this move).
// ⚠️ CURRENCY 2026-09-21 (phase 164.9 TESTISOLATION, plan 10): 422 -> 423. ONE
//    new arm, D1, in the EXISTING annotated file
//    supabase/tests/test_analytics_service_settings_and_vault_tick.sql — a
//    second transaction that reads the LIVE analytics destination row where the
//    database-identity marker names TEST, and measures the allow-list constraint
//    where no marker exists. So ARMS moves and FILES does not: FILES_FLOOR stays
//    48 (the file was already annotated) and WAIVED_CEILING stays 0.
//    ⚠️ Its twin is deliberately a NARROWING of the allow-list and NOT a
//    `DROP CONSTRAINT`: the drop is arm U2's twin, U2 runs FIRST in the same
//    file, and two arms cannot share one mutation because only one of them can
//    be the FIRST failure.
//
// ⭐ RE-DERIVED 2026-09-22 (Phase 167 CREDTRUST, plan 03 Task 2): 423 -> 425.
//    TWO new arms in the NEW file
//    supabase/tests/test_api_keys_sync_status_sign_in_failed.sql: arm 1
//    (revert the widened api_keys_sync_status_check to the pre-migration
//    8-value list) and arm 2 (re-type the CHECK from a stale list that lost
//    the prior value 'revoked' while still admitting 'sign_in_failed' — the
//    exact DROP+ADD-re-types-a-stale-list hazard the migration itself is
//    written to guard against). Both files AND arms move together here — the
//    file is new, not an addition to an existing one. See the FILES_FLOOR
//    block above for the full run's headline numbers (`coverage: files
//    49/76`, `arms: 425/425/0`, `biting: 425`, `lane-invocations: 425`,
//    exit 0); this entry adds only the per-file `sections 2 / judged 2 /
//    annotated 2 / waived 0 / biting 2` line and the arm-level attribution.
//
// ⭐ RE-DERIVED 2026-09-22 (Phase 167 CREDTRUST, plan 03 review fix): 425 ->
//    426. ONE new arm, 3, in the now-EXISTING annotated file
//    supabase/tests/test_api_keys_sync_status_sign_in_failed.sql. It carries
//    the mutation that the file's pre-fix SUBSTRING probe passed clean: re-type
//    the CHECK dropping 'complete' while KEEPING 'complete_with_warnings', so
//    the shorter value is lost and a bare `position('complete' …)` still finds
//    it inside the longer one. The gate's "no prior value was lost" claim was
//    blind to exactly that, and this arm is what keeps the repaired idiom
//    honest.
//    ⚠️ Arm 3 gets its OWN check (c) and its OWN `TEST FAILED (3)` identity
//    rather than riding on (2): the runner scores an arm by the FIRST
//    `TEST FAILED (…)` in the lane output, so an arm whose mutation reddened
//    (2) could never be told apart from arm 2 itself.
//    So ARMS moves and FILES does not: FILES_FLOOR stays 49 (the file was
//    already annotated by the time this arm landed) and WAIVED_CEILING stays 0.
//    MEASURED via a full lane run, `node scripts/mutation-runner/run.mjs`:
//    `coverage: files 49/76`, `arms: 426/426/0`, `biting: 426`,
//    `lane-invocations: 426` (the two independent tallies AGREE),
//    `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`,
//    `unreachable: 27 file(s)`, `pending: 0`,
//    `✅ No defects. Every annotated arm bit its own arm first.`, exit 0.
//    Per-file line: `test_api_keys_sync_status_sign_in_failed.sql: sections 3 /
//    judged 3 / annotated 3 / waived 0 / biting 3`. Arm 3 itself scored
//    `RED (identity ok)` — not NO-IDENTITY, so its `TEST FAILED (3)` marker is
//    the shape the runner reads.
//
// ⭐ RE-DERIVED 2026-09-24 (Phase 164.6 GATE-HYGIENE, plans 03/04, OPS-08-F2):
//    426 -> 428. TWO new arms, both named N, one in each of the
//    already-annotated supabase/tests/test_ledger_refresh_fanout.sql and
//    supabase/tests/test_ledger_refresh_composite_arm.sql: one poisoned
//    candidate beside a healthy one, proving each fan-out counts and names a
//    failed enqueue in one cron_runs row. Each twin neuters the failure count
//    (`v_failed := v_failed + 1;` -> `+ 0;`) in migration 20260924120000.
//    So ARMS moves and FILES does not: FILES_FLOOR stays 49 (both files were
//    already annotated) and WAIVED_CEILING stays 0.
//    MEASURED via a full lane run, `node scripts/mutation-runner/run.mjs`:
//    `scope: FULL 49/49 annotated files`, `coverage: files 49/76`,
//    `arms: 428/428/0`, `biting: 428`, `lane-invocations: 428` (the two
//    independent tallies AGREE), `lane-blocked: 0 file(s)`,
//    `lane-probe: pg_cron AVAILABLE`, `unreachable: 27 file(s)`, `pending: 0`.
//    Per-file lines: `test_ledger_refresh_composite_arm.sql: sections 21 /
//    judged 21 / annotated 21 / waived 0 / biting 21` and
//    `test_ledger_refresh_fanout.sql: sections 24 / judged 24 / annotated 24 /
//    waived 0 / biting 24`. Both arms N scored `RED (identity ok)`.
//    That run was taken with this constant ALREADY at 428, so it also shows the
//    floor holding at the measured value: `✅ No defects. Every annotated arm
//    bit its own arm first.`, exit 0.
//
// ⭐ RE-DERIVED 2026-09-24 (Phase 164.6 GATE-HYGIENE, review fix round 1):
//    428 -> 445, SEVENTEEN new arms. Seven in EACH ledger gate against the
//    in-place-edited migration 20260924120000 — N2 (precision), T (the
//    failed-attempt cooldown), N3 (boundary), U (the all-candidates-failed
//    raise), V1 and V2 (a failure row whose own write fails) and W (a lost
//    enqueue race is not a failure): test_ledger_refresh_fanout.sql 24 -> 31
//    and test_ledger_refresh_composite_arm.sql 21 -> 28. Plus the three arms of
//    the NEW file supabase/tests/test_cron_runs_rls.sql (ADMIN 1, ANON 1,
//    USER 1), which also moves FILES_FLOOR above.
//    MEASURED via ONE full lane run with no file edited during it,
//    `node scripts/mutation-runner/run.mjs`: `scope: FULL 50/50 annotated
//    files`, `coverage: files 50/77`, `arms: 445/445/0`, `biting: 445`,
//    `lane-invocations: 445` (the two independent tallies AGREE, plus 50
//    baseline / 50 restore legs), `lane-blocked: 0 file(s)`, `lane-probe:
//    pg_cron AVAILABLE`, `unreachable: 27 file(s)`, `per-arm lane time: mean
//    1.1s over 445 arm run(s)`, `✅ No defects. Every annotated arm bit its own
//    arm first.`, exit 0. Per-file lines: `test_ledger_refresh_composite_arm.sql:
//    sections 28 / judged 28 / annotated 28 / waived 0 / biting 28`,
//    `test_ledger_refresh_fanout.sql: sections 31 / judged 31 / annotated 31 /
//    waived 0 / biting 31`, `test_cron_runs_rls.sql: sections 3 / judged 3 /
//    annotated 3 / waived 0 / biting 3`. That run was taken with this constant
//    at 428, BELOW the corpus, which the runner cannot see by construction; the
//    stale-low direction is src/__tests__/mutation-runner-floors.test.ts's.
//
// ⭐ RE-DERIVED 2026-09-24 (Phase 164.6 GATE-HYGIENE, review fix round 2):
//    445 -> 449, FOUR new arms, and no file joined the annotated set, so
//    FILES_FLOOR does not move. One W/deadlock sub-arm in EACH ledger gate (a
//    deadlock, 40P01, is now a FAILURE and must be named; its twin puts
//    deadlock_detected back in the lost-race branch):
//    test_ledger_refresh_fanout.sql 31 -> 32 and
//    test_ledger_refresh_composite_arm.sql 28 -> 29. Plus the two WRITE arms
//    of supabase/tests/test_cron_runs_rls.sql (ANON 2, USER 2: a failure-row
//    INSERT is refused by row security), 3 -> 5. Arm U in both ledger gates
//    was INVERTED in place (the all-candidates-failed raise is gone), which
//    moves no count. MEASURED per file first, each a narrowed `--file` run
//    with every arm `RED (identity ok)`: `biting: 32`, `biting: 29`,
//    `biting: 5`. The full-run reading follows.
//    MEASURED via ONE full lane run with no file edited during it and this
//    constant ALREADY at 449, `node scripts/mutation-runner/run.mjs`: `scope:
//    FULL 50/50 annotated files`, `coverage: files 50/77`, `arms: 449/449/0`,
//    `biting: 449`, `lane-invocations: 449` (the two independent tallies
//    AGREE, plus 50 baseline / 50 restore legs), `lane-blocked: 0 file(s)`,
//    `lane-probe: pg_cron AVAILABLE`, `unreachable: 27 file(s)`, `per-arm lane
//    time: mean 1.1s over 449 arm run(s)`, `✅ No defects. Every annotated arm
//    bit its own arm first.`, exit 0. Per-file lines:
//    `test_ledger_refresh_composite_arm.sql: sections 29 / judged 29 /
//    annotated 29 / waived 0 / biting 29`, `test_ledger_refresh_fanout.sql:
//    sections 32 / judged 32 / annotated 32 / waived 0 / biting 32`,
//    `test_cron_runs_rls.sql: sections 5 / judged 5 / annotated 5 / waived 0 /
//    biting 5`.
//
// ⭐ RE-DERIVED 2026-09-26 (Phase 164.5.2 BRIDGELOCK, plan 03): 449 -> 453,
//    FOUR new arms, L1-L4, all in the NEW file
//    supabase/tests/test_mark_rpc_bridge_advisory_lock.sql (which also moves
//    FILES_FLOOR above). Each arm has one layered RED-UNDER-M twin against
//    migration 20260926120000; D-16 measured that no existing twin targets the
//    two re-based migrations (20260603120000, 20260529180000), so none is
//    shadowed.
//    SEPARATED in BOTH directions on full lane runs, each with no file edited
//    during it:
//    - stale-low, the constant at 449: the runner's own verdict names no floor
//      (it cannot see a floor below the corpus, by construction), and
//      src/__tests__/mutation-runner-floors.test.ts FAILS with `The corpus
//      declares 453 twin(s) of which 0 are waivers, so a green run bites 453.
//      ARMS_FLOOR is 449.`;
//    - too high, the constant at 454: exit 1 with exactly one defect,
//      `ARMS_FLOOR regression: 453 biting arm(s) < floor 454`;
//    - measured, the constant at 453: `scope: FULL 51/51 annotated files`,
//      `coverage: files 51/78`, `arms: 453/453/0`, `biting: 453`,
//      `lane-invocations: 453` (the two independent tallies AGREE, plus 51
//      baseline / 51 restore legs), `lane-blocked: 0 file(s)`, `lane-probe:
//      pg_cron AVAILABLE`, `unreachable: 27 file(s)`, `✅ No defects. Every
//      annotated arm bit its own arm first.`, exit 0. Per-file line:
//      `test_mark_rpc_bridge_advisory_lock.sql: sections 4 / judged 4 /
//      annotated 4 / waived 0 / biting 4`.
//    WAIVED_CEILING stays 0 — no waiver was added.
//
// ⭐ RE-DERIVED 2026-09-25 (Phase 167.1.2 ACCOUNTTRUTH, plan 03, PR B): 449 ->
//    474. TWENTY-FIVE new arms: all 24 of the NEW
//    supabase/tests/test_api_keys_account_identity.sql (ACCT-a..j, ACCT-s,
//    ACCT-f/f2/g, HIST-* and RECON-*, against migration 20260925120000), plus
//    arm 6f CCXT in the already-annotated
//    supabase/tests/test_api_keys_venue_identity_uniq.sql (7 -> 8: a second
//    live okx row on one account id is refused, and admitted once the first is
//    disconnected). FILES_FLOOR moves 50 -> 51 in the block above.
//    MEASURED per file first, each a narrowed `--file` run with every arm
//    `RED (identity ok)`: `arms: 24/24/0` and `arms: 8/8/0`, both `No defects
//    in the narrowed scope.` Then ONE full lane run with no file edited during
//    it and this constant still at 449, `node scripts/mutation-runner/run.mjs`:
//    `scope: FULL 51/51 annotated files`, `coverage: files 51/78`, `arms:
//    474/474/0`, `biting: 474`, `lane-invocations: 474` (the two independent
//    tallies AGREE, plus 51 baseline / 51 restore legs), `lane-blocked: 0
//    file(s)`, `lane-probe: pg_cron AVAILABLE`, `unreachable: 27 file(s)`,
//    `per-arm lane time: mean 1.7s over 474 arm run(s)`, `✅ No defects. Every
//    annotated arm bit its own arm first.`, exit 0. WAIVED_CEILING stays 0.
//    RE-MEASURED 2026-09-26 after merging origin/main (Phase 164.9.1, PR #860,
//    which moved no arm): one full lane run, tree frozen, constants at 51 /
//    474: `scope: FULL 51/51`, `coverage: files 51/78`, `arms: 474/474/0`,
//    `biting: 474`, `lane-invocations: 474 … plus 51 baseline / 51 restore
//    leg(s)`, `✅ No defects.`, exit 0.
//
// ⭐ RE-DERIVED 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, plan 03, PR B pre-merge
//    review fixes): 474 -> 483. NINE new arms, all in the ALREADY-ANNOTATED
//    supabase/tests/test_api_keys_account_identity.sql (24 -> 33): ACCT-l
//    (missing holder 23503), ACCT-m (marked holder, chain and 2-cycle), ACCT-n
//    (a key that already holds another), ACCT-o (departed holder), ACCT-p
//    (contradictory holder clear), HIST-running (a toggle while the recompose
//    runs is refused), RECON-hist (reconnect resets history_inclusion),
//    RECON-tenant and RECON-other-exchange (the refusal's user and exchange
//    conjuncts), against migration 20260925120000 edited in place. No file
//    joined the annotated set, so FILES_FLOOR stays 51; WAIVED_CEILING stays 0.
//    MEASURED first on a narrowed `--file` run: `arms: 33/33/0`, `biting: 33`,
//    every arm `RED (identity ok)`, `No defects in the narrowed scope.` Then ONE
//    full lane run with no file edited during it and this constant still at
//    474, `node scripts/mutation-runner/run.mjs`: `scope: FULL 51/51 annotated
//    files`, `coverage: files 51/78`, `arms: 483/483/0`, `biting: 483`,
//    `lane-invocations: 483` (the two independent tallies AGREE, plus 51
//    baseline / 51 restore legs), `lane-blocked: 0 file(s)`, `lane-probe:
//    pg_cron AVAILABLE`, `unreachable: 27 file(s)`, `per-arm lane time: mean
//    1.1s over 483 arm run(s)`, `✅ No defects. Every annotated arm bit its own
//    arm first.`, exit 0. Per-file line: `test_api_keys_account_identity.sql:
//    sections 33 / judged 33 / annotated 33 / waived 0 / biting 33`.
//
// ⭐ RE-DERIVED 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, PR B review round 2):
//    483 -> 484. ONE new arm, HIST-lock, in the ALREADY-ANNOTATED
//    supabase/tests/test_api_keys_account_identity.sql (33 -> 34): the recompose
//    job set_departed_key_history_inclusion hands back is locked by it (xmax of
//    the row it inserted is non-zero; its twin drops FOR UPDATE from the RPC's
//    step 3 SELECT). HIST-running's twin also gained a second edit step (the RPC
//    now tests for a running job twice), which moves steps, not arms. No file
//    joined the annotated set, so FILES_FLOOR stays 51; WAIVED_CEILING stays 0.
//    MEASURED first on a narrowed `--file` run: `arms: 34/34/0`, `biting: 34`,
//    `No defects in the narrowed scope.` Then ONE full lane run with no file
//    edited during it and this constant still at 483: `scope: FULL 51/51
//    annotated files`, `coverage: files 51/78`, `arms: 484/484/0`, `biting:
//    484`, `lane-invocations: 484` (plus 51 baseline / 51 restore legs),
//    `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, `per-arm lane
//    time: mean 1.2s over 484 arm run(s)`, `✅ No defects. Every annotated arm
//    bit its own arm first.`, exit 0. Per-file line:
//    `test_api_keys_account_identity.sql: sections 34 / judged 34 / annotated
//    34 / waived 0 / biting 34`.
//
// ⭐ RE-DERIVED 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, PR B review round 3):
//    484 -> 485. ONE new arm, HIST-retry, in the ALREADY-ANNOTATED
//    supabase/tests/test_api_keys_account_identity.sql (34 -> 35): a toggle
//    beside the caller's failed_retry recompose REUSES that row (moved to
//    now()) and never queues a pending twin of it; its twin makes the RPC's
//    failed_retry lookup find nothing (AND FALSE). HIST-enqueues' twin find
//    string moved with the enqueue call's new indentation, which moves no arm
//    or step. No file joined the annotated set, so FILES_FLOOR stays 51;
//    WAIVED_CEILING stays 0. MEASURED first on a narrowed `--file` run:
//    `arms: 35/35/0`, `biting: 35`, `No defects in the narrowed scope.` Then
//    ONE full lane run with no file edited during it and this constant still
//    at 484: `scope: FULL 51/51 annotated files`, `coverage: files 51/78`,
//    `arms: 485/485/0`, `biting: 485`, `lane-invocations: 485` (plus 51
//    baseline / 51 restore legs), `lane-blocked: 0 file(s)`, `lane-probe:
//    pg_cron AVAILABLE`, `per-arm lane time: mean 1.1s over 485 arm run(s)`,
//    `✅ No defects. Every annotated arm bit its own arm first.`, exit 0.
//    Per-file line: `test_api_keys_account_identity.sql: sections 35 / judged
//    35 / annotated 35 / waived 0 / biting 35`.
//
// ⭐ RE-DERIVED 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, PR B review round 4):
//    485 -> 486. ONE new arm, HIST-tenant, in the ALREADY-ANNOTATED
//    supabase/tests/test_api_keys_account_identity.sql (35 -> 36): user A's
//    toggle leaves user B's failed_retry derive_allocator_equity row exactly as
//    it was; its twin drops the allocator filter from the RPC's failed_retry
//    lookup (WHERE TRUE), so A's toggle would reuse B's row. HIST-lock's and
//    HIST-enqueues' find strings moved with step 3's new loop indentation,
//    which moves no arm or step. No file joined the annotated set, so
//    FILES_FLOOR stays 51; WAIVED_CEILING stays 0. MEASURED first on a
//    narrowed `--file` run: `arms: 36/36/0`, `biting: 36`, `No defects in the
//    narrowed scope.` Then ONE full lane run with no file edited and no git
//    command run during it, and this constant still at 485: `scope: FULL
//    51/51 annotated files`, `coverage: files 51/78`, `arms: 486/486/0`,
//    `biting: 486`, `lane-invocations: 486` (plus 51 baseline / 51 restore
//    legs), `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`,
//    `per-arm lane time: mean 1.5s over 486 arm run(s)`, `✅ No defects. Every
//    annotated arm bit its own arm first.`, exit 0. Per-file line:
//    `test_api_keys_account_identity.sql: sections 36 / judged 36 / annotated
//    36 / waived 0 / biting 36`.
//
// ⭐ RE-DERIVED 2026-09-26 (Phase 167.1.2 ACCOUNTTRUTH, PR B review round 4
//    fixes): 486 -> 487. ONE new arm, HIST-requeued, in the ALREADY-ANNOTATED
//    supabase/tests/test_api_keys_account_identity.sql (36 -> 37): a
//    test-local BEFORE UPDATE trigger inserts a pending twin under the RPC's
//    failed_retry reuse, so the flip collides on
//    compute_jobs_one_inflight_per_kind_allocator; the RPC must answer 55006
//    HISTORY_RECOMPOSE_REQUEUED with nothing written. Its twin makes the
//    flip's handler catch division_by_zero instead of unique_violation, so the
//    raw 23505 reaches the caller. HIST-enqueues' find string moved with the
//    enqueue's new serialization_failure wrapper, which moves no arm or step.
//    No file joined the annotated set, so FILES_FLOOR stays 51;
//    WAIVED_CEILING stays 0. MEASURED first on a narrowed `--file` run:
//    `arms: 37/37/0`, `biting: 37`, `No defects in the narrowed scope.` Then
//    ONE full lane run with no file edited during it, and this constant still
//    at 486: `scope: FULL 51/51 annotated files`, `coverage: files 51/78`,
//    `arms: 487/487/0`, `biting: 487`, `lane-invocations: 487` (plus 51
//    baseline / 51 restore legs), `lane-blocked: 0 file(s)`, `lane-probe:
//    pg_cron AVAILABLE`, `per-arm lane time: mean 1.7s over 487 arm run(s)`,
//    `✅ No defects. Every annotated arm bit its own arm first.`, exit 0.
//    Per-file line: `test_api_keys_account_identity.sql: sections 37 / judged
//    37 / annotated 37 / waived 0 / biting 37`.
//
// ⭐ RE-DERIVED 2026-09-26 (merge of origin/main into Phase 164.5.2
//    BRIDGELOCK): 491, the UNION of the two lineages above. Over the common
//    base of 449, this branch added FOUR arms (L1-L4, the NEW
//    test_mark_rpc_bridge_advisory_lock.sql) and origin/main added THIRTY-EIGHT
//    (all 37 of the NEW test_api_keys_account_identity.sql plus arm 6f CCXT in
//    test_api_keys_venue_identity_uniq.sql), so 449 + 4 + 38 = 491. The two
//    sides touch disjoint gate files, so no arm is counted twice. MEASURED via
//    ONE full lane run on the merged tree, `node scripts/mutation-runner/
//    run.mjs`: `scope: FULL 52/52 annotated files`, `coverage: files 52/79`,
//    `arms: 491/491/0`, `biting: 491`, `lane-invocations: 491` (the two
//    independent tallies AGREE, plus 52 baseline / 52 restore legs),
//    `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, `unreachable:
//    27 file(s)`, `pending: 0`, `per-arm lane time: mean 1.1s over 491 arm
//    run(s)`, `✅ No defects. Every annotated arm bit its own arm first.`,
//    exit 0. Per-file lines: `test_mark_rpc_bridge_advisory_lock.sql: sections
//    4 / … / biting 4`, `test_api_keys_account_identity.sql: sections 37 / … /
//    biting 37`, `test_api_keys_venue_identity_uniq.sql: sections 8 / … /
//    biting 8`.
//    WAIVED_CEILING stays 0 — no waiver was added.
//
// ⭐ RE-DERIVED 2026-09-27 (Phase 164.9.3 CLAIMPAIR, plan 05): 491 -> 506,
//    FIFTEEN new arms (C-KEY, C-PF, C-ST, C-AL, P5-KEY, P5-PF, P5-ST, P5-AL,
//    W-LOST, W-INTRO, P2-KEY, P2-PF, P2-ST, P2-AL, P2-C39), all in the NEW file
//    supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql
//    (which also moves FILES_FLOOR above). Each arm has one layered
//    RED-UNDER-M twin against migration 20260927120000: step 1 neuters one
//    body's clause, step 2 stands down that body's own self-verify anchor.
//    MEASURED via ONE full lane run with no file edited during it, the
//    constant still at 491: `scope: FULL 53/53 annotated files`, `coverage:
//    files 53/80`, `arms: 506/506/0`, `biting: 506`, `lane-invocations: 506`
//    (the two independent tallies AGREE, plus 53 baseline / 53 restore legs),
//    `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, `unreachable:
//    27 file(s)`, `per-arm lane time: mean 1.2s over 506 arm run(s)`, `✅ No
//    defects. Every annotated arm bit its own arm first.`, exit 0, wall clock
//    710 s. Per-file line: `test_claim_compute_jobs_failed_retry_pending_pair.sql:
//    sections 9 / judged 15 / annotated 15 / waived 0 / biting 15`.
//    SEPARATED in BOTH directions, each edit restored from a byte backup and
//    proved with cmp:
//    - too high, the constant at 507 (FILES_FLOOR at 54): a full lane run
//      exits 1 with exactly two defects, `FILES_FLOOR regression: 53
//      annotated file(s) < floor 54` and `ARMS_FLOOR regression: 506 biting
//      arm(s) < floor 507`;
//    - stale-low, the constant at 505: the runner's verdict names no floor
//      (it cannot see a floor below the corpus, by construction), and
//      src/__tests__/mutation-runner-floors.test.ts FAILS with `The corpus
//      declares 506 twin(s) of which 0 are waivers, so a green run bites 506.
//      ARMS_FLOOR is 505.`;
//    - measured, the constant at 506: exit 0, `✅ No defects`.
//    WAIVED_CEILING stays 0 — no waiver was added.
//
// ⭐ RE-DERIVED 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 1, WR-01):
//    506 -> 507, ONE new arm, W-LOWTWIN, in the ALREADY-ANNOTATED
//    supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql
//    (15 -> 16), so FILES_FLOOR stays 53. Its layered twin makes the 5-arg
//    CLAIMPAIR PROBE EXCLUSION block of migration 20260927120000 always false
//    and stands down v_p5_probe_anchored. MEASURED via ONE full lane run with
//    no file edited during it, the constant still at 506: `scope: FULL 53/53
//    annotated files`, `coverage: files 53/80`, `arms: 507/507/0`, `biting:
//    507`, `lane-invocations: 507` (the two independent tallies AGREE, plus 53
//    baseline / 53 restore legs), `lane-blocked: 0 file(s)`, `lane-probe:
//    pg_cron AVAILABLE`, `unreachable: 27 file(s)`, `per-arm lane time: mean
//    1.2s over 507 arm run(s)`, `✅ No defects. Every annotated arm bit its own
//    arm first.`, exit 0. Per-file line:
//    `test_claim_compute_jobs_failed_retry_pending_pair.sql: sections 10 /
//    judged 16 / annotated 16 / waived 0 / biting 16`.
//    Stale-low direction OBSERVED at 506: src/__tests__/mutation-runner-floors.test.ts
//    FAILS with `The corpus declares 507 twin(s) of which 0 are waivers, so a
//    green run bites 507. ARMS_FLOOR is 506.` The too-high direction was NOT
//    re-run at 508: the runner's own `bitingArms < armsFloor` comparison is
//    unchanged and was separated at 507 against 506 in plan 05.
//    WAIVED_CEILING stays 0 — no waiver was added.
//
// ⭐ RE-DERIVED 2026-09-27 (Phase 164.9.3 CLAIMPAIR, review round 3, WR-01,
//    founder decision D-11): 507 -> 509, TWO new arms, W-C39SIB and
//    W-C39INTRO, in the ALREADY-ANNOTATED
//    supabase/tests/test_claim_compute_jobs_failed_retry_pending_pair.sql
//    (16 -> 18), so FILES_FLOOR stays 53. Their layered twins revert the
//    5-arg throttle probe's allocator widening and re-add the intro carve-out
//    in front of its strategy EXISTS (the literal-widening form), each with
//    v_p5_probe_anchored stood down. MEASURED via ONE full lane run with no
//    file edited during it, the constant still at 507: `scope: FULL 53/53
//    annotated files`, `coverage: files 53/80`, `arms: 509/509/0`, `biting:
//    509`, `lane-invocations: 509` (the two independent tallies AGREE, plus 53
//    baseline / 53 restore legs), `lane-blocked: 0 file(s)`, `lane-probe:
//    pg_cron AVAILABLE`, `unreachable: 27 file(s)`, `per-arm lane time: mean
//    1.2s over 509 arm run(s)`, `✅ No defects. Every annotated arm bit its own
//    arm first.`, exit 0. Per-file line:
//    `test_claim_compute_jobs_failed_retry_pending_pair.sql: sections 12 /
//    judged 18 / annotated 18 / waived 0 / biting 18`.
//    Stale-low direction OBSERVED at 507: src/__tests__/mutation-runner-floors.test.ts
//    FAILS with `The corpus declares 509 twin(s) of which 0 are waivers, so a
//    green run bites 509. ARMS_FLOOR is 507.` The too-high direction was NOT
//    re-run at 510: the runner's own `bitingArms < armsFloor` comparison is
//    unchanged and was separated at 507 against 506 in plan 05.
//    WAIVED_CEILING stays 0 — no waiver was added.
// ⭐ RE-DERIVED 2026-09-27 (Phase 167.1.2 ACCOUNTTRUTH, PR C1, merge of origin/main
//    after 164.9.3 CLAIMPAIR): 509 -> 513, the UNION of two branches' arms. C1
//    added FOUR arms to supabase/tests/test_api_keys_account_identity.sql (37 ->
//    41: HIST-signin, HIST-error, HIST-inactive, HIST-nullstatus, plan 16, D-18);
//    CLAIMPAIR's 509 already counts its eighteen. FILES_FLOOR stays 53 (C1 added no
//    gate file). MEASURED via ONE full lane run on the merged tree, no file edited
//    during it: `scope: FULL 53/53 annotated files`, `coverage: files 53/80`,
//    `arms: 513/513/0`, `biting: 513`, `lane-invocations: 513` (plus 53 baseline /
//    53 restore legs), `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`,
//    `unreachable: 27 file(s)`, `per-arm lane time: mean 1.2s over 513 arm run(s)`,
//    `✅ No defects. Every annotated arm bit its own arm first.`, exit 0. Per-file
//    lines: `test_api_keys_account_identity.sql: ... biting 41` and
//    `test_claim_compute_jobs_failed_retry_pending_pair.sql: ... biting 18`.
//    WAIVED_CEILING stays 0.
// ⭐ MOVED 2026-09-29 (Phase 167.1.2 ACCOUNTTRUTH PR C2, review fix B, WR-04):
//    513 -> 545. THIRTY-TWO arms, all in plan 12's NEW supabase/tests/
//    test_refresh_fanout_zero_snapshot_bootstrap.sql (which also moves
//    FILES_FLOOR 53 -> 54), against migration 20260928140000. The file reached
//    this branch without its census commits, so the pins are re-measured here
//    rather than carried: the reference branch's numbers were taken against an
//    older main. MEASURED via ONE full lane run at a6fc18e45, no file edited
//    during it: `scope: FULL 54/54 annotated files`, `coverage: files 54/81`,
//    `arms: 545/545/0`, `biting: 545`, `lane-invocations: 545` (plus 54
//    baseline / 54 restore legs), `lane-blocked: 0 file(s)`, `lane-probe:
//    pg_cron AVAILABLE`, `unreachable: 27 file(s)`, `per-arm lane time: mean
//    1.3s over 545 arm run(s)`, `✅ No defects. Every annotated arm bit its own
//    arm first.`, exit 0. Per-file line: `test_refresh_fanout_zero_snapshot_
//    bootstrap.sql: sections 27 / judged 32 / annotated 32 / waived 0 / biting
//    32`. Stale-low direction OBSERVED at 513: src/__tests__/mutation-runner-
//    floors.test.ts FAILS with `The corpus declares 545 twin(s) of which 0 are
//    waivers, so a green run bites 545. ARMS_FLOOR is 513.` WAIVED_CEILING
//    stays 0 — no waiver was added.
// ⭐ RE-DERIVED 2026-10-01 (Phase 164.9.3.2 DEFER40001, plan 06): 545 -> 553.
//    EIGHT arms (D1, D1L, M1, M1L, M2, M2L, F1, F1L), all in the NEW gate
//    supabase/tests/test_compute_job_fence_errcode.sql (which also moves
//    FILES_FLOOR 54 -> 55), against migration 20261001120000. MEASURED on the
//    tree MERGED with origin/main (c110555e2) via ONE full lane run, no file
//    edited during it, constants still at 54 / 545: `scope: FULL 55/55
//    annotated files`, `coverage: files 55/82`, `arms: 553/553/0`, `biting:
//    553`, `lane-invocations: 553` (plus 55 baseline / 55 restore legs),
//    `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, `unreachable:
//    27 file(s)`, `per-arm lane time: mean 1.2s over 553 arm run(s)`, `✅ No
//    defects. Every annotated arm bit its own arm first.`, exit 0. Per-file
//    line: `test_compute_job_fence_errcode.sql: sections 8 / judged 8 /
//    annotated 8 / waived 0 / biting 8`. Stale-low direction OBSERVED at 545:
//    src/__tests__/mutation-runner-floors.test.ts FAILS with `The corpus
//    declares 553 twin(s) of which 0 are waivers, so a green run bites 553.
//    ARMS_FLOOR is 545.` Too-high direction OBSERVED at 554 (with
//    FILES_FLOOR 56): a full lane run exits 1 naming `ARMS_FLOOR regression:
//    553 biting arm(s) < floor 554`; restored from a byte backup and proved
//    with cmp. WAIVED_CEILING stays 0 — no waiver was added.
// ⭐ RE-DERIVED 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, plan 03): 553 -> 555.
//    TWO arms (R1, R2), both in the NEW gate
//    supabase/tests/test_enqueue_race_loss_40001.sql (which also moves
//    FILES_FLOOR 55 -> 56), against _enqueue_compute_job_internal as migration
//    20260924230827 defines it (no migration in this phase). MEASURED on the
//    tree MERGED with origin/main (f18b49f8a) via ONE full lane run, no file
//    edited during it, constants still at 55 / 553: `scope: FULL 56/56
//    annotated files`, `coverage: files 56/83`, `arms: 555/555/0`, `biting:
//    555`, `lane-invocations: 555` (plus 56 baseline / 56 restore legs),
//    `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, `unreachable:
//    27 file(s)`, `per-arm lane time: mean 1.1s over 555 arm run(s)`, `✅ No
//    defects. Every annotated arm bit its own arm first.`, exit 0. Per-file
//    line: `test_enqueue_race_loss_40001.sql: sections 2 / judged 2 /
//    annotated 2 / waived 0 / biting 2`. Stale-low direction OBSERVED at 553:
//    src/__tests__/mutation-runner-floors.test.ts FAILS with `The corpus
//    declares 555 twin(s) of which 0 are waivers, so a green run bites 555.
//    ARMS_FLOOR is 553.` Too-high direction OBSERVED at 556 (with
//    FILES_FLOOR 57): a full lane run exits 1 naming `ARMS_FLOOR regression:
//    555 biting arm(s) < floor 556`; restored from a byte backup and proved
//    with cmp. WAIVED_CEILING stays 0 — no waiver was added.
// ⭐ RE-DERIVED 2026-10-02 (Phase 164.9.3.2.1 ENQ40001, review fix WR-01):
//    555 -> 556. ONE arm, R3, in the ALREADY-ANNOTATED gate
//    supabase/tests/test_enqueue_race_loss_40001.sql (2 -> 3): the race-loss
//    raise and its convergence on the api_key-target branch, its twin widening
//    the api_key look-up of migration 20260924230827 to `done`. No file joined
//    the annotated set, so FILES_FLOOR stays 56. MEASURED on ONE full lane run
//    with the constant still at 555: `scope: FULL 56/56 annotated files`,
//    `coverage: files 56/83`, `arms: 556/556/0`, `biting: 556`,
//    `lane-invocations: 556` (plus 56 baseline / 56 restore legs),
//    `per-arm lane time: mean 1.2s over 556 arm run(s)`. Per-file line:
//    `test_enqueue_race_loss_40001.sql: sections 3 / judged 3 / annotated 3 /
//    waived 0 / biting 3`. That run's only defect was `dirty-checkout`, caused by
//    comment and census edits made in the checkout while it ran. Confirmation
//    run at 556, at 7cbf8f389, no file edited during it: `arms: 556/556/0`,
//    `biting: 556`, `lane-invocations: 556`, `✅ No defects`, exit 0, 823 s.
//    Stale-low direction OBSERVED at 555:
//    src/__tests__/mutation-runner-floors.test.ts FAILS with `The corpus
//    declares 556 twin(s) of which 0 are waivers, so a green run bites 556.
//    ARMS_FLOOR is 555.` Too-high direction NOT re-run for this +1.
//    WAIVED_CEILING stays 0 — no waiver was added.
// ⭐ RE-DERIVED 2026-10-03 (Phase 164.5.2.1 BRIDGERESIDUE, plan 05): 556 -> 574.
//    EIGHTEEN arms in TWO NEW gates (which also move FILES_FLOOR 56 -> 58),
//    against sync_strategy_analytics_status as migration 20261003120000
//    defines it: 16 in supabase/tests/test_sync_status_bridge_residues.sql
//    (W1..W7 and R1..R6 for the two 164.6.7 residues, K1..K3 for the founder's
//    hold-the-date keep) and 2 in the LANE-ONLY
//    supabase/tests/test_sync_status_bridge_lock.sql (B1, B2). MEASURED on the
//    tree MERGED with origin/main (d0e1398a1) via ONE full lane run, no file
//    edited during it, constants still at 56 / 556: `scope: FULL 58/58
//    annotated files`, `coverage: files 58/85`, `arms: 574/574/0`, `biting:
//    574`, `lane-invocations: 574` (plus 58 baseline / 58 restore legs),
//    `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, `unreachable:
//    27 file(s)`, `per-arm lane time: mean 1.1s over 574 arm run(s)`, `✅ No
//    defects. Every annotated arm bit its own arm first.`, exit 0. Per-file
//    lines: `test_sync_status_bridge_lock.sql: sections 2 / judged 2 /
//    annotated 2 / waived 0 / biting 2` and
//    `test_sync_status_bridge_residues.sql: sections 16 / judged 16 /
//    annotated 16 / waived 0 / biting 16`. Stale-low direction OBSERVED at 556:
//    src/__tests__/mutation-runner-floors.test.ts FAILS with `The corpus
//    declares 574 twin(s) of which 0 are waivers, so a green run bites 574.
//    ARMS_FLOOR is 556.` Too-high direction OBSERVED at 575 (with
//    FILES_FLOOR 59): a full lane run exits 1 with exactly two defects, one
//    naming `ARMS_FLOOR regression: 574 biting arm(s) < floor 575`; restored
//    from a byte backup and proved with cmp (exit 0).
//    WAIVED_CEILING stays 0 — no waiver was added.
//
// RAISED 574 -> 578 2026-10-07 (Phase 164.6.6.3.5 DOMAINONE, plan 03): FOUR arms
// from test_for_quants_leads_contact_dedupe.sql (index dropped, index re-made
// TOTAL, source CHECK dropped, and a competing total unique index that only the
// behavioural section 4 catches), measured by the same single full run recorded
// under FILES_FLOOR above: `arms: 578/578/0`, `biting: 578`. The fourth arm is
// not a flourish: mutation-annotation-parser.test.ts requires every SECTION a
// file raises for to carry a twin, and section 4 (behavioural) raises. Each arm
// was also driven by hand on the lane and read RED on its own identity first.
// WAIVED_CEILING stays 0 - no waiver was added.
//
// RAISED 578 -> 591 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, plan 03): THIRTEEN arms
// from test_sync_status_analytics_scope.sql, the gate over the status bridge's
// side-kind exclusion (S1..S6), its process_key_long supersession (C1..C4) and
// the unchanged per-kind rule (G1..G3), measured by the same single full run
// recorded under FILES_FLOOR above: `arms: 591/591/0`, `biting: 591`. The census
// pins moved in the same commit: src/__tests__/mutation-runner-floors.test.ts
// (the stale-low ratchet, `totalAnchored`, the synthetic run logs),
// mutation-annotation-parser.test.ts (`armsSeen` 591, `stepsSeen` 700, needles
// 700, `filesTotal` 87, `filesAnnotated` 60), lint-sql-gates.test.ts (`scanned
// 87 file`) and gate-family-meta.test.ts (the two threshold-site strings).
// Stale-low direction OBSERVED at 59 / 578: mutation-runner-floors.test.ts FAILS
// with `RATCHET STALE: 60 of 87 gate files are now annotated but FILES_FLOOR is
// still 59` and `The corpus declares 591 twin(s) of which 0 are waivers, so a
// green run bites 591. ARMS_FLOOR is 578`. Too-high direction OBSERVED at
// ARMS_FLOOR 592 (the observation is recorded in the plan 03 SUMMARY): a full
// lane run exits 1 naming `ARMS_FLOOR regression: 591 biting arm(s) < floor
// 592`. The separation edit was restored from a byte backup and proved with cmp
// (exit 0). WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 591 -> 593 2026-10-07 (Phase 164.6.6.3.4 STATUSBRIDGE, founder D-09): TWO arms,
// D9 and D10, added to the ALREADY-ANNOTATED test_sync_status_analytics_scope.sql (so
// FILES_FLOOR stays 60 and the denominator stays 87). D9: a failed side-kind job never
// stamps computed_at or blanks the sentence of a real earlier failure. D10 (guard): a
// genuine compute created after a lingering failed side job still does. MEASURED by ONE
// full lane run of `node scripts/mutation-runner/run.mjs`, no file edited during it,
// constants still at 60 / 591 (the floors read the measurement, never the other way
// round): `scope: FULL 60/60 annotated files`, `coverage: files 60/87`, `arms:
// 593/593/0`, `biting: 593`, `lane-invocations: 593 ... plus 60 baseline / 60 restore
// leg(s)` (the two tallies AGREE), `unreachable: 27`, `lane-blocked: 0`, `per-arm lane
// time: mean 1.9s over 593 arm run(s)`, `No defects.`, exit 0. Per-file line:
// `test_sync_status_analytics_scope.sql: sections 15 / judged 15 / annotated 15 /
// waived 0 / biting 15`. The census pins moved in the same commit:
// mutation-runner-floors.test.ts (`totalAnchored` and the synthetic run logs),
// mutation-annotation-parser.test.ts (`armsSeen`, `stepsSeen`, needles),
// drift-check-scripts.test.ts and ci.yml (ARMS_FLOOR=271 over the sentinel sum) and
// gate-family-meta.test.ts (the threshold-site string). WAIVED_CEILING stays 0.
// RAISED 593 -> 597 2026-10-08 (Phase 164.6.6.3.4 STATUSBRIDGE, round 3 of the founder D-09
// rework): FOUR arms, D11 to D14, added to the ALREADY-ANNOTATED
// test_sync_status_analytics_scope.sql (so FILES_FLOOR stays 60 and the denominator stays
// 87). D11: a TRANSIENT side failure (a sync_funding timeout) holds computed_at, the
// sentence, the markers and the status through every failed_retry hop. D12 (guard): a
// counting success after a side job created later failed fast still advances computed_at
// (the hold is keyed on the trigger, not on recency). D13: a failed row that carries a
// sentence stays failed. D14: no strategy_analytics row is manufactured for a side-only
// failure. MEASURED by ONE full lane run of `node scripts/mutation-runner/run.mjs`, no
// file edited during it, constants still at 60 / 593 (the floors read the measurement,
// never the other way round): `scope: FULL 60/60 annotated files`, `coverage: files
// 60/87`, `arms: 597/597/0`, `biting: 597`, `lane-invocations: 597 ... plus 60 baseline /
// 60 restore leg(s)` (the two tallies AGREE), `unreachable: 27`, `lane-blocked: 0`,
// `per-arm lane time: mean 1.6s over 597 arm run(s)`, `No defects.` Per-file line:
// `test_sync_status_analytics_scope.sql: sections 19 / judged 19 / annotated 19 / waived 0
// / biting 19`. The census pins moved in the same commit: mutation-runner-floors.test.ts,
// mutation-annotation-parser.test.ts, drift-check-scripts.test.ts, ci.yml (ARMS_FLOOR=275
// over the sentinel sum) and gate-family-meta.test.ts. WAIVED_CEILING stays 0.
// RAISED 597 -> 599 2026-10-08 (Phase 164.6.6.3.4 STATUSBRIDGE, review fix round 4,
// founder D-10): TWO arms, D15 and D16, added to the ALREADY-ANNOTATED
// test_sync_status_analytics_scope.sql (so FILES_FLOOR stays 60 and the denominator
// stays 87). D15 (CR-R3-01): a genuine recompute on a warned row that finished done while
// a side job was queued is stamped when that side job then fails. D16 (WR-R3-01): a side
// job DEFERRED back to pending, named as the trigger by the Python DEFERRED path, leaves
// the row alone, and so does its later failure. MEASURED by ONE full lane run of
// `node scripts/mutation-runner/run.mjs`, no file edited during it (a first run, during
// which ci.yml was edited, reported a dirty-checkout defect and was discarded), constants
// still at 60 / 597: `scope: FULL 60/60 annotated files`, `coverage: files 60/87`,
// `arms: 599/599/0`, `biting: 599`, `lane-invocations: 599 ... plus 60 baseline / 60
// restore leg(s)` (the two tallies AGREE), `unreachable: 27`, `lane-blocked: 0`,
// `per-arm lane time: mean 1.7s over 599 arm run(s)`, `No defects.` Per-file line:
// `test_sync_status_analytics_scope.sql: sections 21 / judged 21 / annotated 21 / waived 0
// / biting 21`. The census pins moved in the same commit. WAIVED_CEILING stays 0.
// RAISED 599 -> 605 2026-10-08 (Phase 164.9.7 TRUNCATEREVOKE, merge with origin/main): SIX
// arms from test_truncate_revoke_anon_authenticated.sql (TRUNC 1 the catalogue sweep over
// every public relation, TRUNC 2 to 4 a table postgres creates after the migration, TRUNC 5
// service_role still holding TRUNCATE on cron_runs, TRUNC 6 the SQLSTATE refusal of a
// TRUNCATE issued as authenticated), on top of main's 599 (STATUSBRIDGE, 21 arms in
// test_sync_status_analytics_scope.sql). Measured by the same single full run recorded
// under FILES_FLOOR above: `arms: 605/605/0`, `biting: 605`. Each arm was also driven on
// the pg-lane in plan 01 and read RED on its own identity first. The too-high direction
// was observed on the merged tree by accident: the full run above that bit 604 exited 1
// naming `ARMS_FLOOR regression: 604 biting arm(s) < floor 605` (the lane flake recorded
// under FILES_FLOOR). The stale-low direction was measured on the branch alone at 59 /
// 578 (`RATCHET STALE: 60 of 87 gate files are now annotated but FILES_FLOOR is still 59`). WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 605 -> 610 2026-10-09 (Phase 164.9.7.1 TRIGGERREVOKE, merge with origin/main, which
// was 0 commits ahead): FIVE arms, VERB 1 to VERB 5, added to the ALREADY-ANNOTATED
// test_truncate_revoke_anon_authenticated.sql (so FILES_FLOOR stays 61, the denominator stays
// 88 and WAIVED_CEILING stays 0). VERB 1 is the catalogue sweep over every public relation
// for TRIGGER and MAINTAIN, VERB 2 a table postgres creates after the migration, VERB 3
// service_role still holding each verb on that table, VERB 4 authenticated keeping
// INSERT/UPDATE/DELETE on cron_runs, VERB 5 the SQLSTATE refusal of a CREATE TRIGGER issued as
// authenticated on profiles. Every twin is a `sql` step on TRIGGER, so stepsSeen did not move.
// MAINTAIN is NOT machine-twinned: the sql-mutation pg-lane is PostgreSQL 16, where the verb
// does not exist (founder decision D-07); its half of the gate runs on the PG17 local-stack
// lane and is held by the migration's own self-check, a manual PG17 RED and a vitest pin.
// MEASURED by ONE full lane run of `node scripts/mutation-runner/run.mjs`, no file edited
// during it, constants still at 61 / 605: `scope: FULL 61/61 annotated files`, `coverage:
// files 61/88`, `arms: 610/610/0`, `biting: 610`, `lane-invocations: 610 ... plus 61 baseline
// / 61 restore leg(s)` (the two tallies AGREE), `unreachable: 27`, `lane-blocked: 0`,
// `per-arm lane time: mean 2.0s over 610 arm run(s)`, `No defects.`, exit 0, 395 s wall clock.
// Per-file line: `test_truncate_revoke_anon_authenticated.sql: sections 11 / judged 11 /
// annotated 11 / waived 0 / biting 11`. The stale-low direction was observed first: the
// census vitest files failed with `The corpus declares 610 twin(s) of which 0 are waivers, so
// a green run bites 610. ARMS_FLOOR is 605.`
// RAISED 610 -> 615 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): FIVE arms, all in the
// NEW gate supabase/tests/test_btcusdview_native_balance.sql (so FILES_FLOOR moves 61 -> 62, the
// denominator 88 -> 89 and WAIVED_CEILING stays 0). Each is a `sql` step on the live lane
// database: a column REVOKE (BTCUSD-grant), a GRANT to anon (BTCUSD-noanon), a GRANT UPDATE to
// authenticated (BTCUSD-nowrite), ALTER COLUMN TYPE text (BTCUSD-closedate-type) and DROP
// CONSTRAINT allocator_holdings_quantity_unit_code (BTCUSD-unit-check), so stepsSeen did not
// move for file edits. MEASURED by the same ONE full lane run recorded under FILES_FLOOR above,
// constants still at 61 / 610: `arms: 615/615/0`, `biting: 615`, `lane-invocations: 615 ... plus
// 62 baseline / 62 restore leg(s)` (the two tallies AGREE), `unreachable: 27`, `lane-blocked: 0`,
// `No defects.`, exit 0. The narrowed run over the new file alone printed `arms: 5/5/0` and
// `biting: 5` first. The census vitest files read the corpus, so the stale-low direction is
// observed by `The corpus declares 615 twin(s) of which 0 are waivers, so a green run bites 615.
// ARMS_FLOOR is 610.` until this constant moves.
// Phase 167.1.2.2.2 TRADESYNC, 2026-10-09: 615 -> 630 (+15 biting arms), RE-MEASURED on the tree
// merged with origin/main. Per-file lines of the same full run that set FILES_FLOOR:
// `test_cron_sync_tick.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8` and
// `test_strategy_analytics_trade_fetch_provenance.sql: sections 7 / judged 7 / annotated 7 /
// waived 0 / biting 7`, beside `test_btcusdview_native_balance.sql: sections 5 / judged 5 /
// annotated 5 / waived 0 / biting 5`; `arms: 630/630/0`, `biting: 630`.
// Phase 170.4 ALLOCHOLDINGS plan 09, 2026-10-11: 630 -> 638 (+8 biting arms), from the same
// full run that set FILES_FLOOR: `test_allocator_holdings_per_key_unique.sql: sections 6 /
// judged 6 / annotated 6 / waived 0 / biting 6` and
// `test_commit_scenario_batch_fingerprint_unpriced.sql: sections 2 / judged 2 / annotated 2 /
// waived 0 / biting 2`; `arms: 638/638/0`, `biting: 638`.
// Phase 166.3.1 NAVBREACH, branch-local measurement taken BEFORE merging origin/main
// (lineage only: these counts are for the branch tree as it stood, not for the merged tree):
// RAISED 578 -> 583 2026-10-07 (Phase 166.3.1 NAVBREACH, plan 02): FIVE arms from
// test_strategy_analytics_computed_at_success_only.sql (0 the trigger dropped; C1 the
// predicate made unconditional; F1 narrowed to `computing` only; A1 and A2 each exempting
// one origin status from the hold on entry into `computing`), measured by the same single
// full run recorded under FILES_FLOOR above: `arms: 583/583/0`, `biting: 583`. Each arm
// was also driven by hand on the lane and read RED on its own identity first, and F1, A1
// and A2 were seen failing on the pre-migration tree (W4). WAIVED_CEILING stays 0 - no
// waiver was added.
// RAISED 638 -> 643 2026-10-13 (Phase 166.3.1 NAVBREACH, merge with origin/main): FIVE arms
// (0, C1, F1, A1, A2) from test_strategy_analytics_computed_at_success_only.sql, measured by
// the same single full run recorded under FILES_FLOOR above: `arms: 643/643/0`, `biting: 643`,
// `lane-invocations: 643`. The gate's RED-UNDER-SETUP was re-based on the merge to also apply
// 20261009120000_sync_status_analytics_scope.sql and fixture 37, so it drives the latest bridge.
// WAIVED_CEILING stays 0 - no waiver was added.
// Phase 167.1.2.1 RECONMARKER plan 01, 2026-10-13: 638 -> 656 (+18 biting arms), from the same
// full run that set FILES_FLOOR: `test_api_keys_history_reconstruct_marker.sql: sections 18 / judged
// 18 / annotated 18 / waived 0 / biting 18`; `arms: 656/656/0`, `biting: 656`.
// Phase 167.1.2.1 RECONMARKER plan 01 (D-18), 2026-10-13: 656 -> 661 (+5 biting arms), from ONE full
// run of `node scripts/mutation-runner/run.mjs` with the tree frozen: `scope: FULL 67/67 annotated
// files`, `coverage: files 67/94`, `arms: 661/661/0`, `biting: 661`, `lane-invocations: 661 ... plus
// 67 baseline / 67 restore leg(s)`, `No defects`; `test_api_keys_history_reconstruct_marker.sql:
// sections 23 / judged 23 / annotated 23 / waived 0 / biting 23` (D1-D5, the log_audit_event
// worker-only-action refusal of migration 20261014120100). FILES_FLOOR stays 67.
// Phase 167.1.2.1 RECONMARKER PR 1 review round, 2026-10-13: 661 -> 668 (+7 biting arms), from ONE
// full run of `node scripts/mutation-runner/run.mjs` with the tree frozen (exit 0): `scope: FULL
// 67/67 annotated files`, `coverage: files 67/94`, `arms: 668/668/0`, `biting: 668`,
// `lane-invocations: 668 ... plus 67 baseline / 67 restore leg(s)`, `No defects`;
// `test_api_keys_history_reconstruct_marker.sql: sections 30 / judged 30 / annotated 30 / waived 0
// / biting 30` (B9-B12 the backfill evidence filters SFH-2, WR-01 and WR-02, D6-D7 the O-1
// entity-type refusal, R5 the O-2 marker-authoritative gate). FILES_FLOOR stays 67.
// Phase 167.1.2.1 RECONMARKER, 2026-10-14 (merge of origin/main, CR-01 / O-3): 668 -> 673 (+5),
// the union of the two branches' gates: RECONMARKER's 668 already counted its 30 arms over main's
// 638, NAVBREACH adds its FIVE (0, C1, F1, A1, A2), and 668 + 5 = 673 agrees with the merged run
// rather than being added by hand: `arms: 673/673/0`, `biting: 673`, `lane-invocations: 673`, from
// the same single full run recorded under FILES_FLOOR above; per-file lines
// `test_api_keys_history_reconstruct_marker.sql: sections 30 / judged 30 / annotated 30 / waived 0 /
// biting 30` and `test_strategy_analytics_computed_at_success_only.sql: sections 5 / judged 5 /
// annotated 5 / waived 0 / biting 5`. WAIVED_CEILING stays 0 - no waiver was added.
// Phase 167.1.2.1 RECONMARKER plan 07, 2026-10-14: 673 -> 684 (+11 net) from the same single full
// run recorded under FILES_FLOOR above: +12 biting arms of the NEW owed-key fan-out gate
// (`test_refresh_fanout_owed_key_reconstruct.sql: sections 11 / judged 12 / annotated 12 / waived 0
// / biting 12`) and -1 for arm N5 of the repointed 167.1.2 gate, which asserted the inverse of
// SC-2 and moved to O1 (`test_refresh_fanout_zero_snapshot_bootstrap.sql: sections 26 / judged 31 /
// annotated 31 / waived 0 / biting 31`, was 27 / 32 / 32 / 0 / 32). `arms: 684/684/0`,
// `biting: 684`, `lane-invocations: 684`. WAIVED_CEILING stays 0 - no waiver was added.
// Phase 167.1.2.1 RECONMARKER PR 2 fix round (SFH F2 + F3), 2026-10-14: 684 -> 689 (+5 biting arms)
// from ONE full run of `node scripts/mutation-runner/run.mjs` on the committed tree (exit 0): `scope:
// FULL 69/69 annotated files`, `coverage: files 69/96`, `arms: 689/689/0`, `biting: 689`,
// `lane-invocations: 689 ... plus 69 baseline / 69 restore leg(s)`, `lane-blocked: 0`,
// `per-arm lane time: mean 2.1s over 689 arm run(s)`, `No defects`; the owed-key gate row moved to
// `test_refresh_fanout_owed_key_reconstruct.sql: sections 13 / judged 17 / annotated 17 / waived 0 /
// biting 17` (O11, O11i, O11g, O12, O12g); the 167.1.2 gate row is unchanged (26 / 31). FILES_FLOOR
// stays 69. WAIVED_CEILING stays 0 - no waiver was added.
// Phase 167.1.2.1 RECONMARKER PR 2 fix round 2 (SFH R2-1), 2026-10-14: 689 -> 692 (+3 biting arms) from
// ONE full run of `node scripts/mutation-runner/run.mjs` on the committed tree (exit 0): `scope: FULL
// 69/69 annotated files`, `coverage: files 69/96`, `arms: 692/692/0`, `biting: 692`,
// `lane-invocations: 692 ... plus 69 baseline / 69 restore leg(s)`, `lane-blocked: 0`,
// `per-arm lane time: mean 2.3s over 692 arm run(s)`, `No defects`; the owed-key gate row moved to
// `test_refresh_fanout_owed_key_reconstruct.sql: sections 14 / judged 20 / annotated 20 / waived 0 /
// biting 20` (O13, O13l, O13r); the 167.1.2 gate row is unchanged (26 / 31). FILES_FLOOR stays 69.
// WAIVED_CEILING stays 0 - no waiver was added.
// Phase 170.6.1 DISCOVERYPHONE plan 01 (released by plan 03), 2026-10-14: 673 -> 683 (+10 biting
// arms), all from `test_get_published_trade_venues.sql: sections 10 / judged 10 / annotated 10 /
// waived 0 / biting 10`, measured by the same single full run recorded under FILES_FLOOR above:
// `arms: 683/683/0`, `biting: 683`, `lane-invocations: 683`. WAIVED_CEILING stays 0 - no waiver
// was added.
// Phase 164.6.8 OUTAGEALERT plan 05, 2026-10-13: 638 -> 652 (+14 biting arms), from the same
// full run that set FILES_FLOOR: `test_ops_staleness_check.sql: sections 14 / judged 14 /
// annotated 14 / waived 0 / biting 14`; `arms: 652/652/0`, `biting: 652`. The stale-low
// direction was observed first: `The corpus declares 652 twin(s) of which 0 are waivers, so a
// green run bites 652. ARMS_FLOOR is 638.`
// RAISED 683 -> 697 2026-10-14 (Phase 164.6.8 OUTAGEALERT plan 08, release merge with origin/main
// v0.131.5.1): main's 683 plus the ops_staleness_check gate's FOURTEEN arms (S1-S13 and G1), MEASURED
// by the same single full run recorded under FILES_FLOOR above, not by this addition: `arms:
// 697/697/0`, `biting: 697`, `lane-invocations: 697`. The stale-low direction was observed first:
// `The corpus declares 697 twin(s) of which 0 are waivers, so a green run bites 697. ARMS_FLOOR is
// 683.` WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 697 -> 716 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0): +19 net = the owed-key gate's
// 20 arms (`test_refresh_fanout_owed_key_reconstruct.sql: sections 14 / judged 20 / annotated 20 / waived 0 / biting 20`) less N5, moved out of
// test_refresh_fanout_zero_snapshot_bootstrap.sql (now `sections 26 / judged 31 / annotated 31 / biting 31`). MEASURED by the same single run
// recorded under FILES_FLOOR. The stale-low direction was observed first: `The corpus declares 716 twin(s) of which 0 are waivers, so a green run
// bites 716. ARMS_FLOOR is 697.` WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 716 -> 723 2026-10-15 (Phase 170.6.1.1 ANONKEYID plan 07, PR-B part 3, merge of origin/main 1cde77edf): +7 biting arms, the
// anon grants gate's GRANT 1-4, WRITE 1-2 and KEEP 1 (`test_strategies_anon_grants.sql: sections 7 / judged 7 / annotated 7 / waived 0 /
// biting 7`). MEASURED by the same single run recorded under FILES_FLOOR: `arms: 723/723/0`, `biting: 723`, `lane-invocations: 723`. The
// stale-low direction was observed first: `The corpus declares 723 twin(s) of which 0 are waivers, so a green run bites 723. ARMS_FLOOR is
// 716.` WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 723 -> 732 2026-10-15 (Phase 166.5 COMPUTEDATSTAMP plan 07, merged tree at origin/main dff342b27): the NEW gate
// test_sync_status_computed_at_runner_only.sql adds 10 biting arms (`sections 10 / judged 10 / annotated 10 / waived 0 / biting 10`), and
// test_sync_status_analytics_scope.sql loses 1 (arm D15 retired, 21 -> 20: `sections 20 / judged 20 / annotated 20 / waived 0 / biting 20`).
// MEASURED by the same single run recorded under FILES_FLOOR, not by this addition:
// `arms: 732/732/0`, `biting: 732`, `lane-invocations: 732`. The stale-low direction was observed first: `The corpus declares 732
// twin(s) of which 0 are waivers, so a green run bites 732. ARMS_FLOOR is 723.` WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 723 -> 740 2026-10-15 (Phase 164.9.3.1 FANINGRAPH plan 10): +17 biting arms, gate A's 8 (`test_fan_in_failure_cascade.sql`),
// gate B's 3 (`test_fan_in_lock_order_race.sql`) and gate C's 6 (`test_bridge_outcomes_decision_delete_cascade.sql`). MEASURED by the same
// single run recorded under FILES_FLOOR: `arms: 740/740/0`, `biting: 740`, `lane-invocations: 740`. The stale-low direction was observed
// first: `The corpus declares 740 twin(s) of which 0 are waivers, so a green run bites 740. ARMS_FLOOR is 723.` WAIVED_CEILING stays 0 -
// no waiver was added.
// RAISED 740 -> 743 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-1 fixes CR-01 and WR-01): +3 biting arms, FL4 and FL5 in
// `test_fan_in_lock_order_race.sql` (3 -> 5 arms) and OD7 in `test_bridge_outcomes_decision_delete_cascade.sql` (6 -> 7). The stale-low
// direction was observed first: `The corpus declares 743 twin(s) of which 0 are waivers, so a green run bites 743. ARMS_FLOOR is 740.`
// FILES_FLOOR stays 75 (no file joined). WAIVED_CEILING stays 0 - no waiver was added. The full-run reading is recorded in
// `docs/sql-gate-lineage.md` (entry of the same date).
// MERGE 2026-10-15 (Phase 164.9.3.1 FANINGRAPH merged with origin/main 4ca0931b1, Phase 166.5 COMPUTEDATSTAMP): both phases raised ARMS_FLOOR from the same base, 723 -> 732
// (166.5) and 723 -> 743 (FANINGRAPH). MEASURED by the same single run recorded under FILES_FLOOR, not by adding the two moves:
// `arms: 752/752/0`, `biting: 752`, `lane-invocations: 752`. Per-file: `test_fan_in_failure_cascade.sql ... biting 8`, `test_fan_in_lock_order_race.sql ... biting 5`, `test_bridge_outcomes_decision_delete_cascade.sql ... biting 7`, `test_sync_status_computed_at_runner_only.sql ... biting 10`, `test_sync_status_analytics_scope.sql ... biting 20`. The stale-low direction was observed first: `The corpus declares 752 twin(s) of which 0 are waivers, so a green run bites 752. ARMS_FLOOR is 743.` WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 752 -> 755 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-2 fixes WR-01/WR-02 and the RLS audit): +3 biting arms, FL6 and FL7 in
// `test_fan_in_lock_order_race.sql` (5 -> 7 arms) and OD8 in `test_bridge_outcomes_decision_delete_cascade.sql` (7 -> 8). MEASURED by ONE full
// run of the committed tree: `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 755/755/0`, `biting: 755`,
// `lane-invocations: 755 ... plus 76 baseline / 76 restore leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0; per-file
// `test_fan_in_lock_order_race.sql ... biting 7`, `test_bridge_outcomes_decision_delete_cascade.sql ... biting 8`,
// `test_fan_in_failure_cascade.sql ... biting 8` (unchanged count; FC5 lost its masking second edit). The stale-low direction was observed first:
// `The corpus declares 755 twin(s) of which 0 are waivers, so a green run bites 755. ARMS_FLOOR is 752.` FILES_FLOOR stays 76 (no file joined).
// WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 755 -> 756 2026-10-15 (Phase 164.9.3.1 FANINGRAPH round-3 fix SFH M2): +1 biting arm, FL8 in `test_fan_in_lock_order_race.sql`
// (7 -> 8 arms; it drives the cascade's retry bound to its 55P03 refusal). MEASURED by ONE full run of the committed tree:
// `scope: FULL 76/76 annotated files`, `coverage: files 76/103`, `arms: 756/756/0`, `biting: 756`, `lane-invocations: 756 ... plus 76 baseline / 76 restore
// leg(s)`, `lane-blocked: 0`, `unreachable: 27`, `per-arm lane time: mean 2.1s over 756 arm run(s)`, `No defects`, exit 0; per-file
// `test_fan_in_lock_order_race.sql ... biting 8`. The stale-low direction was observed first: `The corpus declares 756 twin(s) of which 0 are waivers, so a
// green run bites 756. ARMS_FLOOR is 755.` FILES_FLOOR stays 76 (no file joined). WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 723 -> 738 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY plan 09): +15 biting arms, the okx_archive_rebuild gate's arms 0-14
// (`test_okx_archive_rebuild.sql: sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`). MEASURED by the same single run recorded
// under FILES_FLOOR: `arms: 738/738/0`, `biting: 738`, `lane-invocations: 738`. WAIVED_CEILING stays 0 - no waiver was added.
// MERGE 2026-10-15 (Phase 167.1.2.2.2.1 OKXHISTORY merged with origin/main 8dca598c5): OKXHISTORY raised ARMS_FLOOR 723 -> 738
// and main 723 -> 756 from the same base; 771 is read off the same single run recorded under FILES_FLOOR (`arms: 771/771/0`,
// `biting: 771`, `lane-invocations: 771`), not by adding the moves. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 771 -> 776 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER plan 07): +5 biting arms, the five arms of the NEW gate
// test_commit_scenario_batch_fingerprint_sameday_empty.sql (migration 20261027120000: sameday-empty-dropped, sameday-nonempty-kept,
// later-warnings-poll-kept, warnings-empty-kept, older-empty-day-kept). MEASURED by the same single run recorded under FILES_FLOOR:
// `arms: 776/776/0`, `biting: 776`, `lane-invocations: 776`; per-file `test_commit_scenario_batch_fingerprint_sameday_empty.sql: sections 5 /
// judged 5 / annotated 5 / waived 0 / biting 5`, `test_commit_scenario_batch_fingerprint_unpriced.sql: sections 2 / judged 2 / annotated 2 /
// waived 0 / biting 2`. The stale-low direction was observed first: `The corpus declares 776 twin(s) of which 0 are waivers, so a green run
// bites 776. ARMS_FLOOR is 771.` WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 776 -> 777 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER review fix WR-01): +1 biting arm, `sameday-empty-sibling-older` in
// test_commit_scenario_batch_fingerprint_sameday_empty.sql (5 -> 6 arms; the emptied key's same-account sibling a day older). MEASURED by ONE full
// run of the committed tree: `scope: FULL 78/78 annotated files`, `coverage: files 78/105`, `arms: 777/777/0`, `biting: 777`, `lane-invocations: 777`,
// `unreachable: 27`, `lane-blocked: 0`, `No defects`, exit 0; per-file `test_commit_scenario_batch_fingerprint_sameday_empty.sql: sections 6 / judged 6 /
// annotated 6 / waived 0 / biting 6`. The stale-low direction was observed first: `The corpus declares 777 twin(s) of which 0 are waivers, so a green run
// bites 777. ARMS_FLOOR is 776.` FILES_FLOOR stays 78 (no file joined). WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 777 -> 788 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD plan 05): +11 biting arms, the eleven arms of the NEW gate
// test_replace_allocator_equity_snapshots_window.sql (migration 20261028120000). MEASURED by the same single run recorded under FILES_FLOOR:
// `arms: 788/788/0`, `biting: 788`, `lane-invocations: 788`; per-file `test_replace_allocator_equity_snapshots_window.sql: sections 11 / judged 11 /
// annotated 11 / waived 0 / biting 11`. The stale-low direction was observed first: `The corpus declares 788 twin(s) of which 0 are waivers, so a
// green run bites 788. ARMS_FLOOR is 777.` WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 788 -> 792 2026-10-22 (Phase 167.2.1.1.2 ACCTREBUILD, review round 1 WR-01): +4 biting arms, arms 12-15 of
// test_replace_allocator_equity_snapshots_window.sql (migration 20261028120000: the boundary row cleared by the whole-history replace and by the
// last-key cascade, the seam named at the first rebuilt day, the earliest seam kept). MEASURED by ONE full `node scripts/mutation-runner/run.mjs`:
// `scope: FULL 79/79 annotated files`, `coverage: files 79/106`, `arms: 792/792/0`, `biting: 792`, `lane-invocations: 792 ... plus 79 baseline / 79
// restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `unreachable: 27`, `per-arm lane time: mean 1.6s over 792 arm run(s)`;
// per-file `test_replace_allocator_equity_snapshots_window.sql: sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`. The stale-low direction
// was observed first: `The corpus declares 792 twin(s) of which 0 are waivers, so a green run bites 792. ARMS_FLOOR is 788.` FILES_FLOOR stays 79 (no
// file joined). WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 792 -> 803 2026-10-26 (Phase 167.2.1.1.1 NAVMTM plan 02): +11 biting arms, the eleven arms of the NEW gate test_api_key_nav_marks.sql
// (migration 20261029120000). MEASURED by the same single run recorded under FILES_FLOOR: `arms: 803/803/0`, `biting: 803`, `lane-invocations: 803`;
// per-file `test_api_key_nav_marks.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11`. The stale-low direction was observed first:
// `The corpus declares 803 twin(s) of which 0 are waivers, so a green run bites 803. ARMS_FLOOR is 792.` WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 803 -> 806 2026-10-27 (Phase 174 MARKPAUSE plan 01): +3 biting arms, P1, P2 and P3 of test_ledger_refresh_fanout.sql (26 -> 29 arms, 32 ->
// 35 twin sections; migration 20261030120000 re-creates the single-key fan-out body alone, so all 29 pre-existing edit-kind twins were re-pointed to it
// and recounted). MEASURED per file first by a narrowed `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ledger_refresh_fanout.sql`:
// `arms: 35/35/0`, `biting: 35`, `lane-invocations: 35`, `test_ledger_refresh_fanout.sql: sections 35 / judged 35 / annotated 35 / waived 0 / biting 35`;
// then ONE full `node scripts/mutation-runner/run.mjs` with this constant already at 806: `scope: FULL 80/80 annotated files`, `coverage: files 80/107`,
// `arms: 806/806/0`, `biting: 806`, `lane-invocations: 806 ... plus 80 baseline / 80 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`,
// `unreachable: 27`, per-file `test_ledger_refresh_fanout.sql: sections 35 / judged 35 / annotated 35 / waived 0 / biting 35`. The stale-low direction was
// observed first: `The corpus declares 806 twin(s) of which 0 are waivers, so a green run bites 806. ARMS_FLOOR is 803.` FILES_FLOOR stays 80 (no file joined).
// WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 806 -> 807 2026-10-27 (Phase 174 MARKPAUSE fix round 1, MR-01 / SFH F1, founder decision D-04): +1 biting arm, P4 of test_ledger_refresh_fanout.sql
// (29 -> 30 arms, 35 -> 36 twin sections; a pause under 3 days old keeps the 20-hour cooldown). MEASURED per file first by a narrowed
// `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ledger_refresh_fanout.sql`: `arms: 36/36/0`, `biting: 36`, `lane-invocations: 36`,
// `test_ledger_refresh_fanout.sql: sections 36 / judged 36 / annotated 36 / waived 0 / biting 36`. FILES_FLOOR stays 80 (no file joined). WAIVED_CEILING stays 0.
// RAISED 807 -> 808 2026-10-27 (Phase 174 MARKPAUSE fix round 2, SFH-2 N1, founder decision D-04): +1 biting arm, P5 of test_ledger_refresh_fanout.sql
// (30 -> 31 arms, 36 -> 37 twin sections; a malformed marks_trailing_since value keeps the 20-hour cooldown). FILES_FLOOR stays 80 (no file joined). WAIVED_CEILING stays 0.
// RAISED 803 -> 811 2026-10-27 (Phase 171 READCEILING plan 06): +8 biting arms, the eight arms of the NEW gate test_allocator_trade_reads.sql
// (migration 20261031120000). MEASURED by the same single run recorded under FILES_FLOOR: `arms: 811/811/0`, `biting: 811`, `lane-invocations: 811`;
// per-file `test_allocator_trade_reads.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8`. The stale-low direction was observed first:
// `The corpus declares 811 twin(s) of which 0 are waivers, so a green run bites 811. ARMS_FLOOR is 803.` WAIVED_CEILING stays 0 - no waiver was added.
// MERGE 2026-10-27 (Phase 171 READCEILING merged with origin/main 04f5568a9, Phases 174 MARKPAUSE and 175 MT5OFFSET): both blocks above moved
// ARMS_FLOOR from the same base (803). The merged corpus carries both, so ARMS_FLOOR is 816, MEASURED by ONE full
// `node scripts/mutation-runner/run.mjs` on the merged tree: `scope: FULL 81/81 annotated files`, `coverage: files 81/108`, `arms: 816/816/0`, `biting: 816`,
// `lane-invocations: 816 ... plus 81 baseline / 81 restore leg(s)` (the two tallies AGREE), `lane-blocked: 0`, `unreachable: 27`, `No defects`, exit 0; per-file
// `test_allocator_trade_reads.sql: ... biting 8` and `test_ledger_refresh_fanout.sql: ... biting 37`. FILES_FLOOR stays 81. WAIVED_CEILING stays 0.
// RAISED 816 -> 829 2026-10-28 (Phase 177 DERIBITFLOWS plan 07): +13 biting arms, the thirteen annotated arms of the NEW gate test_api_key_flow_prices.sql
// (migration 20261101120000; its sentinel counts eight sections, the runner counts thirteen twins). MEASURED by the same single run recorded under
// FILES_FLOOR: `arms: 829/829/0`, `biting: 829`, `lane-invocations: 829`; per-file `test_api_key_flow_prices.sql: sections 8 / judged 13 / annotated 13 / waived 0 /
// biting 13`. The stale-low direction was observed first: `The corpus declares 829 twin(s) of which 0 are waivers, so a green run bites 829. ARMS_FLOOR is 816.`
// WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 829 -> 848 2026-10-31 (Phase 176 LEGACYRETIRE plan 02): +19 biting arms, the nineteen annotated arms of the NEW gate test_bridge_outcome_deltas_derived.sql
// (migration 20261102120000; its sentinel counts eleven sections, the runner counts nineteen twins). MEASURED by the same single run recorded under FILES_FLOOR:
// `arms: 848/848/0`, `biting: 848`, `lane-invocations: 848`; per-file `test_bridge_outcome_deltas_derived.sql: sections 11 / judged 19 / annotated 19 / waived 0 /
// biting 19`. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 848 -> 857 2026-10-31 (Phase 176 LEGACYRETIRE, fix round 1): +9 biting arms in the existing gate test_bridge_outcome_deltas_derived.sql (no file joined, so
// FILES_FLOOR stays 83): B3 is rewritten (an absent day is no change) and gains B3b, B3c and B3d; the new arms G2/G2b (strategy and voluntary_add take the allocated_at window),
// H1/H1b (a holding row that measured nothing is not stamped and is counted failed) and W1/W1b (a later run fills a matured +90d / +180d). The file goes from 19 to 28
// twins (fourteen sentinel sections). MEASURED by ONE full `node scripts/mutation-runner/run.mjs`: `arms: 857/857/0`, `biting: 857`, `lane-invocations: 857 ... plus 83
// baseline / 83 restore leg(s)` (the two independent tallies AGREE), `per-arm lane time: mean 2.6s over 857 arm run(s)`; per-file `test_bridge_outcome_deltas_derived.sql:
// sections 14 / judged 28 / annotated 28 / waived 0 / biting 28`. The stale-low direction was observed first: `The corpus declares 857 twin(s) of which 0 are waivers, so a
// green run bites 857. ARMS_FLOOR is 848.` WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 857 -> 862 2026-10-31 (Phase 176 LEGACYRETIRE, fix round 2): +5 biting arms in the existing gate test_bridge_outcome_deltas_derived.sql (no file joined, so
// FILES_FLOOR stays 83): B5e/B5f/B5g (only well-formed YYYY-MM-DD dates count toward the helper's coverage; a window with no return inside it is NULL) and W1c/W1d (a stored
// delta is kept; a row picked again with nothing new to fill is not written or counted). The file goes from 28 to 33 twins (the sentinel still counts fourteen sections).
// MEASURED by ONE full `node scripts/mutation-runner/run.mjs`: `arms: 862/862/0`, `biting: 862`, `lane-invocations: 862 ... plus 83 baseline / 83 restore leg(s)` (the two independent tallies AGREE), `per-arm lane time: mean 2.6s over 862 arm run(s)`; per-file `test_bridge_outcome_deltas_derived.sql: sections 14 / judged 33 / annotated 33 / waived 0 / biting 33`. WAIVED_CEILING stays 0 - no waiver was added.
// LOWERED 862 -> 859 2026-10-31 (Phase 176 LEGACYRETIRE plan 09): -3 arms, R1, R2 and R5 of test_api_keys_history_reconstruct_marker.sql retired because D-04 removed the
// per-key reconstruct gate they tested (founder 2026-10-31): request_allocator_holdings_sync no longer enqueues a reconstruct, so a failed_retry job, a set marker and a
// retained done job no longer decide anything. R3 was rewritten to prove no reconstruct job and one poll job, and R4 re-pointed at the new migration; both still bite. The
// file goes from 30 to 27 twins. FILES_FLOOR stays 83 and WAIVED_CEILING stays 0 - no waiver was added. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`, no file
// edited during it: `scope: FULL 83/83 annotated files`, `coverage: files 83/110`, `arms: 859/859/0`, `biting: 859`, `lane-invocations: 859 ... plus 83 baseline / 83 restore
// leg(s)` (the two independent tallies AGREE); per-file `test_api_keys_history_reconstruct_marker.sql: sections 27 / judged 27 / annotated 27 / waived 0 / biting 27`. The
// stale-high direction was observed first: with the floor still at 862 the same run exited 1 with `ARMS_FLOOR regression: 859 biting arm(s) < floor 862`.
// LOWERED 859 -> 791 2026-11-02 (Phase 176 LEGACYRETIRE plan 13, D-02): -68 arms, the annotated arms of the four retired gate files:
// test_replace_allocator_equity_snapshots_window.sql 15, test_allocator_equity_pre_terminus_flag.sql 2, test_refresh_fanout_zero_snapshot_bootstrap.sql 31 and
// test_refresh_fanout_owed_key_reconstruct.sql 20 (859 - 68 = 791). Their subjects, the legacy equity table and the four functions that wrote or read it, are dropped
// by migration 20261104120000. test_api_key_delete_atomicity.sql is unannotated and was rewritten, not retired. FILES_FLOOR moves 83 -> 79 and WAIVED_CEILING stays 0 -
// no waiver was added. MEASURED by the same single run recorded under FILES_FLOOR: `scope: FULL 79/79 annotated files`, `coverage: files 79/106`, `arms: 791/791/0`,
// `biting: 791`, `lane-invocations: 791 ... plus 79 baseline / 79 restore leg(s)` (the two independent tallies AGREE). The stale-high direction was observed first: with
// the floor still at 859 the same run exited 1 with `ARMS_FLOOR regression: 791 biting arm(s) < floor 859`. A second full run after the floors moved exited 0 with the same tallies and `No defects.`
// RAISED 791 -> 801 2026-11-04 (Phase 191 REFUSALRACE plan 04): +10 arms, the ten twinned arms of test_compute_job_metadata_merge.sql (arm 11 is the untwinned control and is not an annotated arm).
// MEASURED by the same single run recorded under FILES_FLOOR: `scope: FULL 80/80 annotated files`, `coverage: files 80/107`, `arms: 801/801/0`, `biting: 801`,
// `lane-invocations: 801 ... plus 80 baseline / 80 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `unreachable: 27`. FILES_FLOOR moves 79 -> 80 and WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 801 -> 803 2026-11-05 (Phase 191 REFUSALRACE fix round 1): +2 arms, arms 12 and 13 of test_compute_job_metadata_merge.sql (the marker mentions compute_jobs only in its single UPDATE,
// and the retraction reaches compute_jobs first in its UPDATE; one twin each, so the file now has twelve annotated arms and the untwinned arm 11 is an illustration of the assertion style only).
// MEASURED by ONE full `node scripts/mutation-runner/run.mjs` on a clean tree, exit 0: `scope: FULL 80/80 annotated files`, `coverage: files 80/107`, `arms: 803/803/0`, `biting: 803`,
// `lane-invocations: 803 ... plus 80 baseline / 80 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `unreachable: 27`, `per-arm lane time: mean 2.1s over 803 arm run(s)`,
// `No defects. Every annotated arm bit its own arm first.` Per-file line: `test_compute_job_metadata_merge.sql: sections 12 / judged 12 / annotated 12 / waived 0 / biting 12`.
// FILES_FLOOR stays 80 and WAIVED_CEILING stays 0 - no waiver was added. Arms 9 and 10 prove sequential key preservation, not concurrency; the live two-connection probe (plan 191-09) is that proof.
// RAISED 803 -> 809 2026-11-07 (Phase 194 FIGURETRUTH plan 20): +6 arms, arms 7 to 12 of test_get_verified_cohort_rank_gate.sql (the D-15 cohort record gate: the count query, the crypto
// 90/89-day boundary, the rank query's decile, the non-crypto 60/59-observation boundary, the A-194-D15-02 span fallback, and an impossible calendar date in any of the three record dates).
// The file's five earlier arms (0, 1, 2a, 3, 4a) were retargeted at 20261107140000, the definition the gate now reads, and still bite, so the file goes 5 -> 11 biting.
// MEASURED by ONE full `node scripts/mutation-runner/run.mjs` on a clean tree, exit 0: `scope: FULL 80/80 annotated files`, `coverage: files 80/107`, `arms: 809/809/0`, `biting: 809`,
// `lane-invocations: 809 ... plus 80 baseline / 80 restore leg(s)` (the two independent tallies AGREE), `lane-blocked: 0`, `unreachable: 27`, `per-arm lane time: mean 1.6s over 809 arm run(s)`,
// `No defects. Every annotated arm bit its own arm first.` Per-file line: `test_get_verified_cohort_rank_gate.sql: sections 11 / judged 11 / annotated 11 / waived 0 / biting 11`.
// FILES_FLOOR stays 80 (no file joined) and WAIVED_CEILING stays 0 - no waiver was added. Two earlier full runs the same day each failed on a file that is not this plan's
// (a restore leg of test_for_quants_leads_contact_dedupe.sql, then arm 7 of test_capital_ownership_column.sql); each of those files is green alone, so they read as lane flakiness, and the third full run is the one recorded here.
// RAISED 809 -> 811 2026-11-07 (Phase 194 FIGURETRUTH, review round 1 fix, D-18, WR-02): +2 arms, arms 13 and 14 of test_get_verified_cohort_rank_gate.sql (the min-N floor applies per rank, and
// the Max DD decile counts the short-record rows: a record under the D-15 minimum leaves the Sharpe and Sortino peer sets only). Arm 9 was narrowed to Sharpe and Sortino, and arms 1, 7 and 9
// were re-pointed at the rec_ok flag the cohort queries now carry, and still bite. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`: `scope: FULL 80/80 annotated files`,
// `arms: 811/811/0`, `biting: 811`, `lane-invocations: 811` (the two independent tallies AGREE). Per-file line: `test_get_verified_cohort_rank_gate.sql: sections 13 / judged 13 / annotated 13 / waived 0 / biting 13`.
// FILES_FLOOR stays 80 (no file joined) and WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 811 -> 815 2026-11-10 (Phase 194.2 FIGURERESIDUALS plan 03, D-01): +4 arms, arms 15 to 18 of test_get_verified_cohort_rank_gate.sql (a malformed first date, last date or
// headline_since leaves the annualised cohort of get_verified_cohort_rank, and the unreadable arm precedes the observation arm so a non-crypto row whose stored count clears is still out).
// Arm 12 was REWRITTEN in place (an impossible calendar date now leaves the cohort and still cannot raise), not added. Every RED-UNDER-M edit was retargeted at the new definition,
// 20261110120000, and arm 0 renames the parameter in all three files. MEASURED by ONE full `node scripts/mutation-runner/run.mjs`: `scope: FULL 80/80 annotated files`,
// `arms: 815/815/0`, `biting: 815`, `lane-invocations: 815` (the two independent tallies AGREE). Per-file line: `test_get_verified_cohort_rank_gate.sql: sections 17 / judged 17 / annotated 17 / waived 0 / biting 17`.
// FILES_FLOOR stays 80 (no file joined) and WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 815 -> 830 2026-11-10 (Phase 204 INTROAUTH plan 02, D-07): +15 arms, ACL-PUBLIC, ACL-ANON, ACL-AUTH, ACL-SVC, ACL-CALL, POL-ADMIT, POL-BOTH, POL-ADMIN, POL-UNAPPROVED,
// POL-BOTH-HALF, POL-MANAGER, POL-ADMIN-MANAGER, POL-UNATTESTED, POL-OWNER and POL-ANON of the new gate test_contact_requests_insert_intro_authz.sql (migration 20261110150000), each
// twinned, so FILES_FLOOR moves 80 -> 81 in the same commit. MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 81/108`,
// `arms: 0/830/0   (executed/annotated/waived)`, `No static defects`, and by the exit-0 SUBSET run of the one gate file: `arms: 15/15/0`, `biting: 15`, `lane-invocations: 15` (the two
// independent tallies AGREE), `ARMS_FLOOR (static upper bound): 830 annotated-unwaived >= floor 815` (the floor before this raise). Per-file line: `test_contact_requests_insert_intro_authz.sql:
// sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`. NOT MEASURED by a FULL local run: the host had 7.9 GB free on the data volume against the roughly 15 GB a full run needs,
// so the FULL run is recorded as not-run and 830 is the static annotated-unwaived count that the parse reading prints, an upper bound on biting; CI `sql-mutation` FULL on the PR
// head SHA (a floors edit forces FULL) is the run that compares it with a real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 830 -> 845 2026-11-14 (Phase 211 SYNCJOBS plan 06, D11 gate test_enqueue_dedup_record_retract.sql, migration 20261114130000): +15 arms, SITE-A, SITE-B, NO-MERGE, KIND-COMPOSITE,
// KIND-CSV, MARKED-CALLER, NO-CORRELATION, NON-MARKER-KIND, PARENTED, EMPTY-META, OVERSIZE, FRESH-INSERT, ACL-HELPER, TABLE and BODY-PIN of the new gate
// test_enqueue_dedup_record_retract.sql, each twinned, so FILES_FLOOR moves 81 -> 82 in the same commit. MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`,
// exit 0: `coverage: files 82/109`, `arms: 0/845/0   (executed/annotated/waived)`, `No static defects`, and by the exit-0 SUBSET run of the one gate file: `arms: 15/15/0`, `biting: 15`,
// `lane-invocations: 15` (the two independent tallies AGREE), `ARMS_FLOOR (static upper bound): 845 annotated-unwaived >= floor 830` (the floor before this raise). Per-file line:
// `test_enqueue_dedup_record_retract.sql: sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`. NOT MEASURED by a FULL local run: the host had 6.9 GB free on the data volume
// against the roughly 15 GB a full run needs, so the FULL run is recorded as not-run and 845 is the static annotated-unwaived count that the parse reading prints, an upper bound on biting;
// CI `sql-mutation` FULL on the PR head SHA (a floors edit forces FULL) is the run that compares it with a real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 845 -> 846 2026-11-14 (Phase 211 SYNCJOBS review fix WR-01): +1 arm, DPC-SKIP, in test_enqueue_dedup_record_retract.sql, twinned (an unparented dedup onto a
// done_pending_children row records and retracts nothing). FILES_FLOOR is unchanged (82). MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`: `coverage: files 82/109`,
// `arms: 0/846/0`; and by the DIAGNOSTIC run `--file supabase/tests/test_enqueue_dedup_record_retract.sql` (exit 2 by design): `arms: 16/16/0`, `biting: 16`, `lane-invocations: 16` (the two
// tallies AGREE), `test_enqueue_dedup_record_retract.sql: sections 16 / judged 16 / annotated 16 / waived 0 / biting 16`, every arm `RED (identity ok)`, DPC-SKIP included. NOT MEASURED by a
// FULL local run: the data volume had about 1 GB free against the roughly 15 GB a full run needs, so the FULL run is recorded as not-run and 846 is the static annotated-unwaived count the
// parse reading prints, an upper bound on biting; CI `sql-mutation` FULL on the PR head SHA (a floors edit forces FULL) is the run that compares it with a real biting count.
// WAIVED_CEILING stays 0 - no waiver was added.
// ⭐ CURRENCY 2026-11-14 (Phase 211 SYNCJOBS ship, rebased on Phase 210 PUBLICTRUTH): combined with Phase 210's +2 arms (830 -> 832) and +8 file steps on origin/main, so arm counts read Phase 211's value +2 and step counts +8.
// RAISED 848 -> 864 2026-11-14 (Phase 214 FRESHTRUTH plan 07: staleness I-N, composite CL, fan-out NA1-NA4 and SK1-SK3, dedup FINALIZE-WIZARD-SHAPE and CSV-FINALIZE-SHAPE; migrations
// 20261114151700 and 20261114152300): +16 arms, each twinned, in four EXISTING gate files (no file joined, so FILES_FLOOR stays 82): test_ledger_refresh_staleness.sql +6 (11 -> 17 twin
// sections), test_ledger_refresh_composite_arm.sql +1 (29 -> 30), test_ledger_refresh_fanout.sql +7 (37 -> 44) and test_enqueue_dedup_record_retract.sql +2 (16 -> 18). MEASURED on this
// host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 82/109`, `arms: 0/864/0   (executed/annotated/waived)`, `No static defects`, and by the exit-0
// SUBSET run over the four touched gate files (`--subset-from`): `arms: 109/109/0`, `biting: 109`, `lane-invocations: 109` (the two independent tallies AGREE), `No defects in the SUBSET`,
// per-file lines `test_enqueue_dedup_record_retract.sql: sections 18 / judged 18 / annotated 18 / waived 0 / biting 18`, `test_ledger_refresh_composite_arm.sql: sections 30 / judged 30 /
// annotated 30 / waived 0 / biting 30`, `test_ledger_refresh_fanout.sql: sections 44 / judged 44 / annotated 44 / waived 0 / biting 44` and `test_ledger_refresh_staleness.sql: sections 17 /
// judged 17 / annotated 17 / waived 0 / biting 17`. The stale-low direction was observed first: `The corpus declares 864 twin(s) of which 0 are waivers, so a green run bites 864.
// ARMS_FLOOR is 848.` NOT MEASURED by a FULL local run: the data volume had about 8.7 GB free against the roughly 15 GB a full run needs, so the FULL run is recorded as not-run and 864
// is the static annotated-unwaived count that the parse reading prints, an upper bound on biting. The 16 added arms ARE measured biting (the subset run above); the other 78 annotated
// files are unchanged by this phase. CI `sql-mutation` FULL on the PR head SHA (a floors edit forces FULL) is the run that compares it with a real biting count. WAIVED_CEILING stays 0 -
// no waiver was added.
// RAISED 864 -> 867 2026-11-14 (Phase 214 FRESHTRUTH review round 1 fix): +3 arms, each twinned, in the EXISTING gate test_ledger_refresh_fanout.sql (no file joined, so FILES_FLOOR stays 82):
// NA5 (the no-advance signal's series_behind conjunct, WR-01), NA6 (its done-derive conjunct, SFH-F1) and SK4 (the skip block's own exception handler, SFH-F3), 44 -> 47 twin sections.
// MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 82/109`, `arms: 0/867/0   (executed/annotated/waived)`, `No static defects`, and by the
// exit-0 SUBSET run over that one gate (`--subset-from`): `arms: 47/47/0`, `biting: 47`, `lane-invocations: 47` (the two independent tallies AGREE), `No defects in the SUBSET`, per-file line
// `test_ledger_refresh_fanout.sql: sections 47 / judged 47 / annotated 47 / waived 0 / biting 47`, each of NA5, NA6 and SK4 `RED (identity ok)`. NOT MEASURED by a FULL local run (about 9 GB free
// against the roughly 15 GB it needs), so 867 is the static annotated-unwaived count, an upper bound on biting; CI `sql-mutation` FULL on the PR head SHA is the run that compares it with a real
// biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 867 -> 891 2026-11-17 (Phase 155.1 SERVERCLOCK plan 05): +24 arms, each twinned, in the one NEW gate test_mt5_server_clock_readings.sql (FILES_FLOOR 82 -> 83, see its block above).
// MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 83/110`, `arms: 0/891/0   (executed/annotated/waived)`, `pending: 0`, `No static defects`
// (867 at HEAD plus the 24 the new gate declares), and by plan 04's DIAGNOSTIC run over that one gate: `arms: 24/24/0`, `biting: 24`, `lane-invocations: 24`, every arm `RED (identity ok)`.
// NOT MEASURED by a FULL local run, so 891 is the static annotated-unwaived count, an upper bound on biting; CI `sql-mutation` FULL on the PR head SHA is the run that compares it with a real
// biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 891 -> 901 2026-11-19 (Phase 219 ACCOUNTEMAIL plan 03): +10 arms, each twinned, in the one NEW gate test_profiles_email_sync.sql (FILES_FLOOR 83 -> 84, see its block above).
// MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 84/111`, `arms: 0/901/0   (executed/annotated/waived)`, `No static defects`
// (891 at HEAD plus the 10 the new gate declares), and by plan 01's DIAGNOSTIC run over that one gate: `arms: 10/10/0`, `biting: 10`, `lane-invocations: 10`, every arm `RED (identity ok)`.
// NOT MEASURED by a FULL local run, so 901 is the static annotated-unwaived count, an upper bound on biting; CI `sql-mutation` FULL on the PR head SHA is the run that compares it with a real
// biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 901 -> 910 2026-11-20 (Phase 219 ACCOUNTEMAIL gap closure, plan 08): +9 arms, each twinned, in the one NEW gate test_auth_user_has_password.sql (FILES_FLOOR 84 -> 85, see its block above).
// MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 85/112`, `arms: 0/910/0   (executed/annotated/waived)`, `No static defects`
// (901 at HEAD plus the 9 the new gate declares), and by plan 04's DIAGNOSTIC run over that one gate: `arms: 9/9/0`, `biting: 9`, `lane-invocations: 9`, every arm `RED (identity ok)`.
// NOT MEASURED by a FULL local run, so 910 is the static annotated-unwaived count, an upper bound on biting; CI `sql-mutation` FULL on the PR head SHA is the run that compares it with a real
// biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 910 -> 914 2026-11-23 (Phase 225 ONEACCOUNTONCE plan 01, CONN-03; migration 20261123180000): +4 arms, each twinned, in the EXISTING gate test_api_keys_venue_identity_uniq.sql
// (no file joined, so FILES_FLOOR stays 85): 6v-writes, 6v-check-blank, 6v-omitted and 6v-no-grant, 8 -> 12 twin sections. MEASURED on this host by
// `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 85/112`, `arms: 0/914/0   (executed/annotated/waived)`, `No static defects`
// (910 at HEAD plus the 4), per-file line `test_api_keys_venue_identity_uniq.sql: 12 prose / 12 twin(s) / 0 waiver(s)`, and by the DIAGNOSTIC run
// `node scripts/mutation-runner/run.mjs --file supabase/tests/test_api_keys_venue_identity_uniq.sql` (exit 2 by design): `arms: 12/12/0`, `biting: 12`, `lane-invocations: 12`
// (the two independent tallies AGREE), `No defects in the narrowed scope`, and each of 6v-writes, 6v-check-blank, 6v-omitted and 6v-no-grant `RED (identity ok)`.
// NOT MEASURED by a FULL local run, so 914 is the static annotated-unwaived count, an upper bound on biting; CI `sql-mutation` FULL on the PR head SHA is the run that compares it with a
// real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 914 -> 927 2026-11-23 (Phase 225 ONEACCOUNTONCE plan 04, MT5D-08): +13 arms, each twinned, in the one NEW gate test_swap_account_slot.sql (FILES_FLOOR 85 -> 86, see its block above).
// MEASURED on this host by `node scripts/mutation-runner/run.mjs --parse-only`, exit 0: `coverage: files 86/113`, `arms: 0/927/0   (executed/annotated/waived)`, `No static defects`
// (914 at HEAD plus the 13 the new gate declares), and by the DIAGNOSTIC run over that one gate: `arms: 13/13/0`, `biting: 13`, `lane-invocations: 13`, every arm `RED (identity ok)`.
// NOT MEASURED by a FULL local run, so 927 is the static annotated-unwaived count, an upper bound on biting; CI `sql-mutation` FULL on the PR head SHA is the run that compares it with a
// real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 927 -> 940 2026-11-23 (Phase 225 ONEACCOUNTONCE, review round 1 SQL fixes): +13 arms, each twinned: +11 in test_swap_account_slot.sql (13 -> 24 twin sections) and +2 in
// test_api_keys_venue_identity_uniq.sql (12 -> 14: 6v-writes-ws, 6v-check-ws). No file joined, so FILES_FLOOR stays 86. MEASURED on this host by
// `node scripts/mutation-runner/run.mjs --parse-only`, exit 0, and by the DIAGNOSTIC runs over those two gates (exit 2 by design): `arms: 24/24/0`, `biting: 24`, `lane-invocations: 24` for the
// swap gate and `arms: 14/14/0`, `biting: 14`, `lane-invocations: 14` for the identity gate, every arm `RED (identity ok)`, `No defects in the narrowed scope`.
// NOT MEASURED by a FULL local run, so 940 is the static annotated-unwaived count, an upper bound on biting; CI `sql-mutation` FULL on the PR head SHA is the run that compares it with a
// real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 910 -> 979 2026-11-24 (Phase 227 JOBLEDGER, plan 10): +69 arms, each twinned, across the phase's seven NEW gates (FILES_FLOOR 85 -> 92, see its block above): 14 + 6 + 5 + 8 + 21 + 11 + 4 = 69.
// MEASURED on this host by ONE full `node scripts/mutation-runner/run.mjs` run, exit 0: `coverage: files 92/119`, `arms: 979/979/0   (executed/annotated/waived)`, `biting: 979`, `lane-invocations: 979`
// (the two independent tallies AGREE), `No defects. Every annotated arm bit its own arm first.` This is a measured biting count, not the static annotated count; CI `sql-mutation` FULL on the PR head SHA is the
// run that compares it again. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 979 -> 989 2026-11-24 (Phase 227 JOBLEDGER, review round 1 fixes): +10 twinned arms in files that already
// counted toward FILES_FLOOR: test_compute_job_attempt_failures.sql 14 -> 22 (E9, E9b, E9c, E10, E11 to E11d),
// test_first_hop_enqueue_sweep.sql 21 -> 22 (H10c) and test_reconcile_readmit_exhaustions.sql 8 -> 9 (X8). MEASURED:
// `--parse-only` printed `arms: 0/989/0` and `No static defects`, and the exit-0-by-design DIAGNOSTIC runs of those three
// files each printed biting equal to annotated (22/22, 22/22, 9/9) with every arm `RED (identity ok)`. A full run was not
// repeated on this host; CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the authoritative one.
// WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 989 -> 990 2026-11-24 (Phase 227 JOBLEDGER, review round 2 fixes): +1 twinned arm in a file that already
// counted toward FILES_FLOOR: test_first_hop_enqueue_sweep.sql 22 -> 23 (H10d, a finished key-scoped derive on the
// candidate's key must not hide the strategy). MEASURED: `--parse-only` printed `arms: 0/990/0` and `No static defects`,
// and the exit-0-by-design DIAGNOSTIC run of that file printed `arms: 23/23/0`, `biting: 23`, `lane-invocations: 23`
// with every arm `RED (identity ok)`. The arm was also neutered by hand on the lane (RED, named H10d) and restored from a
// byte backup (GREEN). The full-corpus run is recorded in the review-fix report, not restated here.
// WAIVED_CEILING stays 0 - no waiver was added.
// MERGED 2026-11-24: Phase 227 JOBLEDGER (910 -> 990 on its branch, +80 twinned arms) onto origin/main at 940 (Phase 225, +30): 940 + 80 = 1020.
// The CI `sql-mutation` FULL run on the PR head is the measurement of the merged corpus. WAIVED_CEILING stays 0.
// RAISED 1020 -> 1021 2026-11-25 (Phase 225 plan 13, ONEACCOUNTONCE PR-2b-1): +1 twinned arm, 6v-owner-read, in test_api_keys_venue_identity_uniq.sql, a file that already counted toward FILES_FLOOR (the owner may read api_keys.venue_server through the column grant of migration 20261125132334). Arm 6v-no-grant keeps its id and its count; only its assertion and its twin changed (authenticated SELECT dropped from the false list, twin now GRANT UPDATE).
// MEASURED: `--parse-only` printed `arms: 0/1021/0` and `coverage: files 93/120`; the exit-2-by-design DIAGNOSTIC run of that file printed `arms: 15/15/0   (executed/annotated/waived)`, `biting: 15`, `lane-invocations: 15` with every arm `RED (identity ok)` and `No defects in the narrowed scope`. CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the run that compares it again.
// WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1021 -> 1033 2026-11-25 (Phase 225 plan 16, ONEACCOUNTONCE PR-2b-2): +12 twinned arms, one per clause of the shared server-aware identity rule, in the NEW file test_commit_scenario_batch_venue_server_identity.sql (FILES_FLOOR 93 -> 94, see its block above): two-servers-two-accounts, same-server-pair-one-account, null-joins-single-server, null-ambiguous-own-account, all-null-one-account, two-nulls-ambiguous, three-servers-plus-null, other-exchange-same-login, exchange-partitions-server-count, exchange-case, marker-links-ambiguous-key, marker-links-keyless-key.
// MEASURED: `--parse-only` printed `arms: 0/1033/0` and `coverage: files 94/121`; the exit-2-by-design DIAGNOSTIC run of that file printed `arms: 12/12/0   (executed/annotated/waived)`, `biting: 12`, `lane-invocations: 12` with every arm `RED (identity ok)` and `No defects in the narrowed scope`. NOT MEASURED by a FULL local run, so 1033 is the static annotated-unwaived count, an upper bound on biting; CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the run that compares it with a real biting count.
// WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1033 -> 1041 2026-11-25 (Phase 230 MT5NIGHTLY, plan 06): +8 twinned arms, L1 to L8, in the NEW file test_mt5_terminal_lease.sql (FILES_FLOOR 94 -> 95, see its block above): one owner token per terminal digest with idempotent same-token acquire (L1), expired-lease takeover and fenced renew and release (L2, L3, L4), bad-input refusals (L5), grants and RLS (L6), distinct terminals independent (L7), table CHECKs (L8).
// MEASURED: `--parse-only` printed `arms: 0/1041/0` and `coverage: files 95/122`; the FULL run printed `arms: 1041/1041/0   (executed/annotated/waived)`, `biting: 1041` and `lane-invocations: 1041` with every arm `RED (identity ok)`.
// WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1041 -> 1050 2026-11-26 (Phase 225 plan 19, ONEACCOUNTONCE PR-3 re-base, round 2): re-bases plan 10's raise (1020 -> 1029, migration B) on top of main's Phase 225 plans 13 and 16 and Phase 230 plan 06 (1041 on main). +9 twinned arms in two files that already counted toward FILES_FLOOR (it stays 95): +5 in test_api_keys_venue_identity_uniq.sql (15 -> 20: 6s-null-null, 6s-two-servers, 6s-same-server, 6s-null-vs-set, 6s-two-owners) and +4 in test_api_keys_account_identity.sql (41 -> 45: RECON-server-other, RECON-server-null, RECON-server-keynull, RECON-server-same).
// MEASURED on the merged tree: `node scripts/mutation-runner/run.mjs --parse-only` printed `arms: 0/1050/0   (executed/annotated/waived)`, `coverage: files 95/122` and `No static defects`; the exit-2-by-design DIAGNOSTIC runs of the two files printed `arms: 20/20/0`, `biting: 20`, `lane-invocations: 20` and `arms: 45/45/0`, `biting: 45`, `lane-invocations: 45`, every arm `RED (identity ok)`, `No defects in the narrowed scope`. 1050 is the static annotated-unwaived count, an upper bound on biting; CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the run that compares it with a real biting count.
// WAIVED_CEILING stays 0 - no waiver was added.
// MERGED 2026-11-26: Phase 253 BINANCECURSOR (+24 arms in its new file test_strategy_fills_reread_bound.sql) onto origin/main at 1050 (Phase 225 PR-3 above): 1050 + 24 = 1074. On the earlier merge onto 1041, CI `sql-mutation` FULL measured `arms: 1065/1065/0`, `biting: 1065`, `lane-invocations: 1065` (run 45817258211). 1074 is the merged tree's `--parse-only` static count; CI `sql-mutation` FULL on the PR head measures biting. WAIVED_CEILING stays 0.
// RAISED 1074 -> 1079 2026-11-26 (poll_positions venue gate, migration 20261126180000): +5 twinned arms, P8, P8/sfox, P8/deribit, P9/binance and P9/bybit, in test_enqueue_poll_positions_cohort.sql, a file that already counted toward FILES_FLOOR (11 -> 16; the eleven older twins were repointed at the new migration, the newest definition, and P7 now edits both migrations' REVOKE).
// MEASURED: the exit-2-by-design DIAGNOSTIC run of that file printed `arms: 16/16/0   (executed/annotated/waived)`, `biting: 16`, `lane-invocations: 16` with every arm `RED (identity ok)` and `No defects in the narrowed scope`. CI `sql-mutation` FULL on the PR (a floors edit forces FULL) is the run that compares it again.
// WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1079 -> 1085 2026-11-27 (Phase 243 DBBACKSTOP, plan 02): +6 twinned arms, 1a, 1b, 2a, 2b, 3 and 4, in the NEW test_client_role_timeouts.sql (FILES_FLOOR 96 -> 97, see its block above).
// MEASURED: `--parse-only` printed `arms: 0/1085/0` and `coverage: files 97/124`; the exit-2-by-design DIAGNOSTIC run of that file printed `arms: 6/6/0   (executed/annotated/waived)`, `biting: 6`, `lane-invocations: 6` with every arm `RED (identity ok)`. CI `sql-mutation` FULL on the PR is the run that compares against a real biting count.
// WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1085 -> 1099 2026-11-27 (Phase 243 DBBACKSTOP, plan 05): +14 twinned arms, R1 to R8 in the NEW test_insert_api_key_rpc.sql and 1a, 1b, 2a, 2b, 3 and 4 in the NEW test_api_keys_user_id_immutable.sql (FILES_FLOOR 97 -> 99, see its block above).
// MEASURED: `--parse-only` printed `arms: 0/1099/0` and `coverage: files 99/126`; the DIAGNOSTIC runs of the two files printed `arms: 8/8/0   (executed/annotated/waived)`, `biting: 8` and `arms: 6/6/0`, `biting: 6`, `lane-invocations` equal to the arm count, every arm `RED (identity ok)`. CI `sql-mutation` FULL on the PR is the run that compares against a real biting count. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1099 -> 1100 2026-11-27 (Phase 243 DBBACKSTOP, review fix WR-02): +1 twinned arm, R9 in the existing test_insert_api_key_rpc.sql (every parameter lands in its own column; the twin swaps p_api_secret_encrypted and p_passphrase_encrypted in the INSERT's VALUES list). FILES_FLOOR stays 99, no file joined.
// MEASURED: `--parse-only` printed `arms: 0/1100/0` and `coverage: files 99/126`; the DIAGNOSTIC run of the file printed `arms: 9/9/0   (executed/annotated/waived)`, `biting: 9`, `lane-invocations: 9`, every arm `RED (identity ok)`. WAIVED_CEILING stays 0. CI `sql-mutation` FULL on the PR is the run that compares against a real biting count.
// RAISED 1100 -> 1110 2026-11-27 (Phase 242 SECRETSHYGIENE, plan 05; migration 20261127130000_cron_destinations_exact.sql): +10 twinned arms in four files that already counted toward FILES_FLOOR:
// test_cron_sync_tick.sql 8 -> 11 (W1, P2, K1), test_prod_prober_cadence.sql 7 -> 9 (W1, K1), test_ops_staleness_check.sql 14 -> 16 (W1, K1) and test_analytics_service_settings_and_vault_tick.sql 14 -> 17 (U3, W1, K1).
// FILES_FLOOR stays 99 (no new gate file). Static annotated-unwaived count (1100 at origin/main plus the 10), an upper bound on biting; CI `sql-mutation` FULL on the PR head SHA compares it with a real biting count. WAIVED_CEILING stays 0.
// RE-BASED 1110 -> 1119 2026-11-27 (Phase 256 OKXUNITSWITCH onto Phase 242 SECRETSHYGIENE on origin/main): the +9 arms of the Phase 256 block above added to 1110; MEASURED below.
// RAISED 1126 -> 1132 2026-11-27 (Phase 243 DBBACKSTOP, plan 10): +6 twinned arms in two files that already counted toward FILES_FLOOR: test_api_keys_insert_not_client_writable.sql 3 -> 8 (2s, 2a, 2b, 2c, 2w: the insert fence's structure, refusal, writer positive, deny-by-default and pinned writer set; the old direct service_role arm 2 was replaced and carried no twin) and test_api_keys_exchange_not_user_writable.sql 4 -> 5 ('5c fence restored').
// MEASURED: `--parse-only` printed `arms: 0/1132/0` and `coverage: files 101/128` with `No static defects`; the exit-2-by-design DIAGNOSTIC runs printed `arms: 8/8/0   (executed/annotated/waived)`, `biting: 8`, `lane-invocations: 8` for the first file and `arms: 5/5/0`, `biting: 5` for the second, every arm `RED (identity ok)`. FILES_FLOOR stays 101 (no new gate file). WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1132 -> 1134 2026-11-28 (Phase 243 DBBACKSTOP, plan 10 fix round 1, WR-02 + RLS-M1): +2 twinned arms in test_api_keys_insert_not_client_writable.sql 8 -> 10 (2w-m: the writers are SECURITY DEFINER and postgres-owned, twin ALTERs create_wizard_strategy to SECURITY INVOKER; 2w-q: no quoted, ONLY or MERGE INTO spelling hides a fourth writer, twin creates a function inserting into "public"."api_keys").
// MEASURED: `--parse-only` printed `arms: 0/1134/0` and `coverage: files 101/128` with `No static defects`; the exit-2-by-design DIAGNOSTIC run of the file printed `arms: 10/10/0   (executed/annotated/waived)`, `biting: 10`, `lane-invocations: 10`, every arm `RED (identity ok)`. FILES_FLOOR stays 101. WAIVED_CEILING stays 0.
// RAISED 1134 -> 1143 2026-11-28 (Phase 257 SEEDHOLD, plan 02, re-based on Phase 243 plan 10): +9 twinned arms in the NEW test_compute_job_seed_hold.sql on top of Phase 243 plan 10's 1134 (the plan-02 measurement was 1126 -> 1135 before the re-base).
// LOWERED 1143 -> 1127 2026-11-28 (Phase 224 DEADLEFTOVERS, plan 09 and review fix WR-01): net biting arms read off ONE full run, never summed: `arms: 1127/1127/0`, `biting: 1127`, `lane-invocations: 1127`, `coverage: files 102/129`. The moves it names: the NEW test_deadleftovers_drop.sql (+11, two of them INT-01's C1 and C2; per-file `sections 11 / judged 11 / annotated 11 / waived 0 / biting 11`); the NEW test_log_audit_event_worker_only_deny.sql (+9, per-file `sections 9 / judged 9 / annotated 9 / waived 0 / biting 9`); test_allocator_trade_reads.sql deleted (-8, it pinned the dropped trade-read tables); test_api_keys_history_reconstruct_marker.sql deleted (-27); ARM G1 of test_sync_status_analytics_scope.sql retired (-1, per-file `sections 19 / judged 19 / annotated 19 / waived 0 / biting 19`); test_first_hop_enqueue_sweep.sql unchanged at `sections 14 / judged 23 / annotated 23 / waived 0 / biting 23`.
// WHAT THE LOSS IS, AND IS NOT (WR-01). Of the 27 arms the deleted marker gate carried, 18 pinned objects PR-2 drops (C1, B1-B12, A1-A3, K1, F1: the two api_keys marker columns, their grants, their CHECK, the backfill and its grant) and left with them. The other 9 (D1-D4, D6, D7, D5, R3, R4) pinned objects PR-2 KEEPS, public.log_audit_event's worker-only deny list and ACL and public.request_allocator_holdings_sync's no-reconstruct and failed_retry properties, and MOVED to test_log_audit_event_worker_only_deny.sql byte for byte, so they are not lost. An earlier version of this comment said the deletions alone explained the drop to 1118; that was wrong by exactly those 9 arms.
// FILES_FLOOR stays 102 in the same change. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1127 -> 1128 2026-11-28 (Phase 224 DEADLEFTOVERS, review fix SFH M1): +1 twinned arm, C3, in test_deadleftovers_drop.sql (11 -> 12 arms): the INT-01 exact-match UPDATE seeds a matched row and a near-miss and asserts both. MEASURED: `--parse-only` printed `arms: 0/1128/0`; the `--file` diagnostic run printed `arms: 12/12/0`, `biting: 12`, `lane-invocations: 12`, every arm `RED (identity ok)`. FILES_FLOOR stays 102. WAIVED_CEILING stays 0.
// RAISED 1128 -> 1140 2026-12-01 (Phase 248 SQLGATES2, plan 02): +12 twinned arms in two files that already counted toward FILES_FLOOR: test_strategies_anon_grants.sql 7 -> 9 (GRANT 5a, GRANT 5b: the hidden-column exemption names a real column, and anon cannot read it) and test_strategy_analytics_trade_fetch_provenance.sql 7 -> 17 (1b, 2b, 3b: the series_provenance halves of the type, nullability and default arms; 4b: the CHECK definition; 7, 7b: a non-owner and anon read nothing of an unpublished row; 8, 8b: an authenticated owner cannot write either column; 9, 9b: the real stamp trigger's states). Six of the twelve twins are `edit` twins (GRANT 5a, GRANT 5b, 1b with 3 steps, 2b with 2, 3b with 2, 4b: 10 `edit` steps), the other six are `sql` twins.
// MEASURED: `--parse-only` printed `arms: 0/1140/0` and `coverage: files 102/129` with `No static defects`; the exit-2-by-design DIAGNOSTIC runs printed `arms: 9/9/0   (executed/annotated/waived)`, `biting: 9` for the first file (row `sections 8 / judged 9 / annotated 9 / waived 0 / biting 9`) and `arms: 17/17/0`, `biting: 17`, `lane-invocations: 17` for the second (row `sections 10 / judged 17 / annotated 17 / waived 0 / biting 17`), every arm `RED (identity ok)`. CI `sql-mutation` FULL on the PR is the run that compares against a real biting count.
// FILES_FLOOR stays 102 (no new gate file). WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1140 -> 1145 2026-12-01 (Phase 248 SQLGATES2, fix round 1, SFH-2): +5 twinned arms (LEDGER-CLASS 1a, 1b, 2a, 2b, 3) in the NEW test_apply_test_ledger_class.sql (FILES_FLOOR 102 -> 103, see its block above). MEASURED: `--parse-only` printed `arms: 0/1145/0` and `coverage: files 103/130`; the DIAGNOSTIC run of the file printed `arms: 5/5/0`, `biting: 5`. WAIVED_CEILING stays 0. CI `sql-mutation` FULL on the PR is the run that compares against a real biting count.
// RAISED 1145 -> 1167 2026-12-02 (Phase 246 ALERTREADERS, plan 10 and review fixes, 20261202160000_ops_staleness_delivery_and_episodes.sql): +22 twinned arms in test_ops_staleness_check.sql, a file that already counted toward FILES_FLOOR (16 -> 38 per-file arms): D1 to D9 (the delivery read), E1 to E11 (the episodes) and the arms the review rounds added. S4 and S5 were rewritten in place and added no arm.
// MEASURED by ONE full `node scripts/mutation-runner/run.mjs` run on the rebased, clean tree (exit 0): `coverage: files 103/130`, `arms: 1167/1167/0   (executed/annotated/waived)`, `biting: 1167`, `lane-invocations: 1167` (the two independent tallies AGREE), `file test_ops_staleness_check.sql: sections 38 / judged 38 / annotated 38 / waived 0 / biting 38`, `No defects`. FILES_FLOOR stays 103 (no new gate file). WAIVED_CEILING stays 0 - no waiver was added. CI `sql-mutation` FULL on the PR head SHA compares it again.
// RAISED 1167 -> 1170 2026-12-06 (Phase 266 KEYAHEADCAP, plan 01, 20261206103400_ledger_fanout_key_ahead_releases_cap.sql): +3 twinned arms, KA1, KA2 and SK5, in test_ledger_refresh_fanout.sql, a file that already counted toward FILES_FLOOR (41 -> 44 per-file arms; 47 -> 50 twin sections).
// MEASURED: `--parse-only` printed `arms: 0/1170/0` and `coverage: files 103/130`; the subset mutation run of that file printed `arms: 50/50/0   (executed/annotated/waived)` with every arm `RED (identity ok)` and no WRONG-ARM, no-red or occurrence-mismatch line (no full-corpus run, disk is tight). FILES_FLOOR stays 103 (no new gate file). WAIVED_CEILING stays 0 - no waiver was added. CI `sql-mutation` FULL on the PR head SHA compares it against a real biting count.
// RAISED 1170 -> 1172 2026-12-06 (Phase 265 CARRIEDMEDIUMS, plans 01 and 02, re-based onto Phase 266 KEYAHEADCAP): +2 twinned arms in two files that already counted toward FILES_FLOOR: `6v-check-normal-form` in test_api_keys_venue_identity_uniq.sql (a `sql` twin that drops the live CHECK api_keys_venue_server_normal_form, migration 20261206120000; 20 -> 21 per-file arms) and `SWAP-lockset` in test_swap_account_slot.sql (an `edit` twin that replaces the lock query's dependent clause with `OR false`; 24 -> 25 per-file arms).
// MEASURED: `--parse-only` on the merged tree printed `coverage: files 103/130` and `arms: 0/1172/0`; the DIAGNOSTIC `--file` runs printed `arms: 21/21/0`, `biting: 21` and `arms: 25/25/0`, `biting: 25`, every arm `RED (identity ok)`. FILES_FLOOR stays 103. WAIVED_CEILING stays 0. CI `sql-mutation` FULL on the PR head compares it with a real biting count.
// RAISED 1172 -> 1180 2026-12-07 (Phase 280 PROBER, plan 04): +8 twinned arms, D1 to D8, all in the NEW test_prod_prober_dispatch.sql (FILES_FLOOR 103 -> 104, see its block above).
// MEASURED by the same ONE full `node scripts/mutation-runner/run.mjs` run (exit 0): `arms: 1180/1180/0   (executed/annotated/waived)`, `biting: 1180`, `lane-invocations: 1180` (the two independent tallies AGREE), `coverage: files 104/131`, `per-arm lane time: mean 5.2s over 1180 arm run(s)`, `No defects`; the figure is the line's own, not a sum of the old floor and the new file. FILES_FLOOR is 104. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1180 -> 1191 2026-12-10 (Phase 269 RECOMPUTE, plan 06): +11 twinned arms, all in the NEW test_refresh_snapshot_capture_restore.sql (FILES_FLOOR 104 -> 105, see its block above).
// MEASURED: `--parse-only` printed `arms: 0/1191/0` and `coverage: files 105/132`; the figure is the line's own, not a sum of the old floor and the new file. The DIAGNOSTIC run of the new file printed `arms: 11/11/0`, `biting: 11`, `lane-invocations: 11` (the two independent tallies AGREE). FILES_FLOOR is 105. WAIVED_CEILING stays 0 - no waiver was added.
// RAISED 1191 -> 1192 2026-12-10 (Phase 269 RECOMPUTE, review CR-01 fix): +1 twinned arm, SUPERSEDED, in test_refresh_snapshot_capture_restore.sql, a file that already counts toward FILES_FLOOR (105, unchanged). MEASURED: `--parse-only` printed `arms: 0/1192/0`; the DIAGNOSTIC run of the file printed `arms: 12/12/0`, `biting: 12`. WAIVED_CEILING stays 0.
// RAISED 1192 -> 1194 2026-12-10 (Phase 269 RECOMPUTE, round-2 review fix): +2 twinned arms, SUPERSEDED-NEW-ROW and LOCK-BEFORE-WRITE, in test_refresh_snapshot_capture_restore.sql, a file that already counts toward FILES_FLOOR (105, unchanged). MEASURED: `--parse-only` printed `arms: 0/1194/0`; the DIAGNOSTIC run of the file printed `arms: 14/14/0`, `biting: 14`, `lane-invocations: 14`, every arm `RED (identity ok)`. WAIVED_CEILING stays 0.
// RAISED 1194 -> 1199 2026-12-10 (Phase 269 RECOMPUTE, migration-review fix): +5 twinned arms, SUPERSEDED-INFLIGHT-WRITER, INFLIGHT-OTHER-STRATEGY, INFLIGHT-STATUS, INFLIGHT-KIND and INFLIGHT-CHAIN-EXCLUDED, in test_refresh_snapshot_capture_restore.sql, a file that already counts toward FILES_FLOOR (105, unchanged). MEASURED: the DIAGNOSTIC run of the file printed `arms: 19/19/0`, `biting: 19`, `lane-invocations: 19`, every arm `RED (identity ok)`; `--parse-only` printed `arms: 0/1199/0`. WAIVED_CEILING stays 0.
// RAISED 1199 -> 1200 2026-12-10 (Phase 269 RECOMPUTE, migration-review round G): +1 twinned arm, SUPERSEDED-QUEUED-WRITER, in test_refresh_snapshot_capture_restore.sql, a file that already counts toward FILES_FLOOR (105, unchanged). MEASURED: the DIAGNOSTIC run of the file printed `arms: 20/20/0`, `biting: 20`, `lane-invocations: 20`, every arm `RED (identity ok)`; `--parse-only` printed `arms: 0/1200/0`. WAIVED_CEILING stays 0.
// RAISED 1200 -> 1214 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, re-based onto Phase 269 RECOMPUTE's 1200): +14 twinned arms, 1 to 14, all in the NEW test_clear_compute_job_seed_hold.sql (FILES_FLOOR 105 -> 106, see its block above).
// MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `arms: 0/1214/0   (executed/annotated/waived)` and `coverage: files 106/133` with `No static defects`; the figure is the line's own, not a sum of the old floor and the new file. The DIAGNOSTIC run of the file printed `arms: 14/14/0`, `biting: 14`, `lane-invocations: 14`. WAIVED_CEILING stays 0 - no waiver was added. CI `sql-mutation` FULL on the PR head SHA compares it against a real biting count.
// RAISED 1214 -> 1215 2026-12-10 (Phase 273 SYNCFAULTS, plan 01, migration-reviewer fix): +1 twinned arm, 15, in the same test_clear_compute_job_seed_hold.sql (14 -> 15 arms; the function now pins lock_timeout=3s as a function attribute, arm 15 reads it, twin is a post-apply `sql` RESET). FILES_FLOOR stays 106.
// MEASURED: `node scripts/mutation-runner/run.mjs --parse-only` printed `arms: 0/1215/0` and `coverage: files 106/133`; the DIAGNOSTIC run of the file printed `arms: 15/15/0`, `biting: 15`, `lane-invocations: 15`, row `sections 15 / judged 15 / annotated 15 / waived 0 / biting 15`. WAIVED_CEILING stays 0.
// RAISED 1215 -> 1225 2026-12-14 (Phase 285.1 ANONGRANTS, plan 09, merged tree at origin/main 4ca9b6d56): +10 twinned arms, C1, C2, C3, C4, B1, B2, K1, F3, F1 and F2, all in the NEW test_anon_dollar_columns_revoke.sql (FILES_FLOOR 106 -> 107, see its block above).
// MEASURED: the same ONE full run (`arms: 1225/1225/0`, `biting: 1225`, `lane-invocations: 1225`, the two independent tallies AGREE, `coverage: files 107/134`, `per-arm lane time: mean 4.3s over 1225 arm run(s)`); the plan 07 DIAGNOSTIC run of the file printed `arms: 10/10/0`, `biting: 10`, every arm `RED (identity ok)`. WAIVED_CEILING stays 0.
// RAISED 1225 -> 1249 2026-12-20 (Phase 297 DOLLARREAD, plan 04, merged tree at origin/main cb1825722): +24 twinned arms, all in the NEW test_read_strategy_dollar_figures.sql (FILES_FLOOR 107 -> 108, see its block above).
// MEASURED: the same ONE full run (`arms: 1249/1249/0`, `biting: 1249`, `lane-invocations: 1249`, the two independent tallies AGREE, `coverage: files 108/135`, `per-arm lane time: mean 1.6s over 1249 arm run(s)`); the plan 02 and 03 DIAGNOSTIC runs of the file printed `arms: 24/24/0`, `biting: 24`, every arm `RED (identity ok)`. WAIVED_CEILING stays 0.
// RAISED 1249 -> 1250 2026-12-20 (Phase 297 DOLLARREAD, PR-1 review fix SFH-M2, tree at origin/main cb1825722 plus PR-1): +1 twinned arm, NO-ANALYTICS, in test_read_strategy_dollar_figures.sql (24 -> 25 arms; an owner strategy with no strategy_analytics row still answers its aum, twin LEFT JOIN -> JOIN). FILES_FLOOR stays 108 (no file joined).
// MEASURED: ONE full `node scripts/mutation-runner/run.mjs` run (`arms: 1250/1250/0`, `biting: 1250`, `lane-invocations: 1250`, the two independent tallies AGREE, `coverage: files 108/135`, `per-arm lane time: mean 1.8s over 1250 arm run(s)`); the file's row read `sections 25 / judged 25 / annotated 25 / waived 0 / biting 25`; the failing assertion before the move read `The corpus declares 1250 twin(s) of which 0 are waivers, so a green run bites 1250. ARMS_FLOOR is 1249`. WAIVED_CEILING stays 0.
// RAISED 1250 -> 1269 2026-12-20 (Phase 297 DOLLARREAD, PR-3, plan 16, merged tree at origin/main 78b99a19d): +19 twinned arms, all in the NEW test_authenticated_dollar_columns_revoke.sql (FILES_FLOOR 108 -> 109, see its block above). The three rewritten 285.1 gates kept their arm counts (their twins changed in place), so they add nothing.
// MEASURED: the same ONE full run (`arms: 1269/1269/0`, `biting: 1269`, `lane-invocations: 1269`, the two independent tallies AGREE, `coverage: files 109/136`, `per-arm lane time: mean 1.9s over 1269 arm run(s)`); the plan 14 DIAGNOSTIC run of the file printed `arms: 19/19/0`, `biting: 19`. The failing assertion before the move read `The corpus declares 1269 twin(s) of which 0 are waivers, so a green run bites 1269. ARMS_FLOOR is 1250`. WAIVED_CEILING stays 0.
// RAISED 1269 -> 1364 2026-12-21 (Phase 294 KEYREMOVAL, plan 08, merged tree at origin/main c4b74f1c8): +95 twinned arms: +38 in the NEW test_key_lifecycle_recompute.sql and +56 in the NEW test_key_lifecycle_tombstone.sql (FILES_FLOOR 109 -> 111, see its block above), and +1 in test_api_keys_account_identity.sql, a file that already counted toward FILES_FLOOR (45 -> 46 per-file twins; `--parse-only` row diff against origin/main). The other re-based gates (test_cleanup_orphaned_api_keys_sweep.sql, test_api_key_delete_atomicity.sql, test_api_keys_exchange_not_user_writable.sql and the rest) kept their annotated counts or carry none.
// MEASURED: the same ONE full run (`arms: 1364/1364/0`, `biting: 1364`, `lane-invocations: 1364`, the two independent tallies AGREE, `coverage: files 111/138`, `per-arm lane time: mean 10.7s over 1364 arm run(s)`, measured under a loaded shared machine). The failing assertion before the move read `The corpus declares 1364 twin(s) of which 0 are waivers, so a green run bites 1364. ARMS_FLOOR is 1269`. WAIVED_CEILING stays 0.
// RAISED 1364 -> 1373 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes WR-02, WR-03, SFH-01): +9 twinned arms: +3 in test_key_lifecycle_tombstone.sql (56 -> 59: KD-SWEEP-CRON-SPARE-STRATEGIES, -SK and -HOLDINGS, each with a layered twin) and +6 in test_key_lifecycle_recompute.sql (38 -> 44: KR-STATUS-INFLIGHT, KR-STATUS-UPDATED, FN-LOCK-HELPER, KR-RACE-INFLIGHT-ALLOC, KR-RACE-INFLIGHT-KEY, KR-RACE-OTHER-UNIQUE). No gate file joined, so FILES_FLOOR stays 111.
// MEASURED: ONE full `node scripts/mutation-runner/run.mjs` run on the final bytes, exit 0 (`arms: 1373/1373/0`, `biting: 1373`, `lane-invocations: 1373`, the two independent tallies AGREE, `coverage: files 111/138`, `per-arm lane time: mean 7.6s over 1373 arm run(s)`, measured under a loaded shared machine). The failing assertion before the move read `The corpus declares 1373 twin(s) of which 0 are waivers, so a green run bites 1373. ARMS_FLOOR is 1364`. WAIVED_CEILING stays 0.
// RAISED 1373 -> 1378 2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes round 2: R2-01, R2-02, R2-03): +5 twinned arms: +4 in test_key_lifecycle_tombstone.sql (59 -> 63: KD-SWEEP-CRON-NOHIST-STRATEGIES, -SK and -HOLDINGS, the history-free twins that hold step 3 of the draft cron, and KD-SWEEP-CRON-RECHECK-LINK, which holds the in-loop strategy-link re-check) and +1 in test_key_lifecycle_recompute.sql (44 -> 45: KR-STATUS-FINISHED). No gate file joined, so FILES_FLOOR stays 111.
// MEASURED: ONE full `node scripts/mutation-runner/run.mjs` run on the final bytes (HEAD a2a8b6ad3's tree), exit 0 (`scope: FULL 111/111 annotated files`, `arms: 1378/1378/0`, `biting: 1378`, `lane-invocations: 1378`, the two independent tallies AGREE, `coverage: files 111/138`, `per-arm lane time: mean 2.9s over 1378 arm run(s)`, measured on a lightly loaded machine, load average about 6; an earlier attempt at a load average near 90 ran at about 50 s per arm and was stopped). The rows read `file test_key_lifecycle_recompute.sql: sections 45 / judged 45 / annotated 45 / waived 0 / biting 45` and `file test_key_lifecycle_tombstone.sql: sections 63 / judged 63 / annotated 63 / waived 0 / biting 63`. The failing assertion before the move read `The corpus declares 1378 twin(s) of which 0 are waivers, so a green run bites 1378. ARMS_FLOOR is 1373`. WAIVED_CEILING stays 0.
// RAISED 1378 -> 1379 2026-12-22 (Phase 294 KEYREMOVAL, migration 20261222010000_draft_sweep_keeps_key_with_holdings.sql): +1 twinned arm, KD-SWEEP-IFUNREF-HOLDINGS in test_key_lifecycle_tombstone.sql (63 -> 64). No gate file joined, so FILES_FLOOR stays 111.
// MEASURED: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1379/0`; the `--file` run of the gate printed `arms: 64/64/0`, `biting: 64`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1379 -> 1386 2026-12-22 (Phase 304 SENTRYALERTS, migration 20261222180000_ops_staleness_recovery_repost.sql): +7 twinned arms, R1 to R7 in test_ops_staleness_check.sql (38 -> 45). No gate file joined, so FILES_FLOOR stays 111.
// MEASURED: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1386/0`; the `--file` run of the gate printed `arms: 45/45/0`, `biting: 45`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1386 -> 1399 2026-12-22 (Phase 303 ERASEBOOK, migration 20261222230000_sanitize_user_erases_derived_book.sql): +13 twinned arms, KD-LIFECYCLE-KEEPS-DERIVED, KD-SANITIZE-DERIVED, -FAMILIES, -CONTROL, KD-ERASED-WRITE-DROPPED, -LIVE-NAME, -RENAMED, -LOCK, KD-SANITIZE-REPEAT, KD-SANITIZE-SCENARIOS, -CONTROL, KD-ERASED-SCENARIO-DROPPED, KD-SANITIZE-REPEAT-SCENARIOS in test_key_lifecycle_tombstone.sql (64 -> 77). No gate file joined, so FILES_FLOOR stays 111.
// MEASURED: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1399/0`; the `--file` run of the gate printed `arms: 77/77/0`, `biting: 77`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1399 -> 1413 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql): +14 twinned arms, all in the NEW test_direct_database_access.sql (FILES_FLOOR 111 -> 112, see its block above).
// MEASURED: `--parse-only` printed `coverage: files 112/139`, `arms: 0/1413/0`; the `--file` run of the gate printed `arms: 14/14/0`, `biting: 14`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1413 -> 1432 2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000): +14 twinned arms in the NEW test_profiles_and_strategy_references.sql and +5 (KD-CREDS-*) in test_key_lifecycle_tombstone.sql (77 -> 82).
// MEASURED: `--parse-only` printed `coverage: files 113/140`, `arms: 0/1432/0`; the `--file` runs printed `arms: 14/14/0` for the new gate and `arms: 82/82/0` for test_key_lifecycle_tombstone.sql. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1432 -> 1435 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223050000_founder_intro_names_its_kind.sql): +3 twinned arms, INTRO-REPLACES, INTRO-ADDS and INTRO-CANDIDATE, in test_contact_requests_insert_intro_authz.sql (no new file). The FULL corpus run is CI's `sql-mutation` on the PR.
// RAISED 1432 -> 1441 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql): +9 twinned arms, KR1 to KR8 in the new test_key_link_race.sql and KD-SWEEP-CRON-SHARE-BATCH in test_key_lifecycle_tombstone.sql (82 -> 83). The ten cron-sweep twins of test_key_lifecycle_tombstone.sql now edit this migration, which holds the newest body.
// MEASURED: `--parse-only` printed `coverage: files 114/141`, `arms: 0/1441/0`; the `--file` runs printed `biting: 8` (test_key_link_race.sql) and `biting: 83` (test_key_lifecycle_tombstone.sql). The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1441 -> 1452 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224055000_draft_sweep_spares_submitted_and_older_key.sql): +11 twinned arms, KD-SWEEP-CRON-OLDER-KEY, -OLDER-MEMBER, -SAME-TIME-KEY, -SAME-TIME-MEMBER, -SUBMITTED, -EDITED, -WINDOW, -EDITED-WINDOWS, -WORKER-WRITE and -NEW-KEY in test_key_lifecycle_tombstone.sql (83 -> 93), KR9 in test_key_link_race.sql (8 -> 9). The cron-sweep twins and KR6 to KR8 now edit this migration, the newest body.
// MEASURED: `--parse-only` printed `coverage: files 114/141`, `arms: 0/1452/0`; the `--file` runs printed `biting: 9` and `biting: 93`. The FULL corpus run is CI's `sql-mutation` on the PR. WAIVED_CEILING stays 0.
// Merged on top of 20261223050000 (+3 INTRO arms): 1452 -> 1455.
// RAISED 1455 -> 1459 2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056000_bridge_outcomes_stay_valid_and_owned.sql): +4 twinned arms (OD9 to OD12) in test_bridge_outcomes_decision_delete_cascade.sql (8 -> 12); FILES_FLOOR stays 114.
// MEASURED: the `--file` run of the gate printed `arms: 12/12/0`, `biting: 12`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1459 -> 1478 2026-12-23 (Phase 305 ACCESSLOCK, migrations 20261224056010 to 20261224056030): +18 twinned arms in the new test_strategy_owner_limits.sql and STORAGE-WRITE in test_direct_database_access.sql. MEASURED: `--parse-only` printed `coverage: files 115/142`, `arms: 0/1478/0`. The FULL corpus run is CI's `sql-mutation` on the PR. WAIVED_CEILING stays 0.
// RAISED 1478 -> 1484 2026-12-23 (Phase 305 ACCESSLOCK, migration 20261224056040_approval_names_the_review_it_saw.sql): six twinned arms (VERSION-*, KEEP-VERSION, INPUTS-CHANGED, KEEP-INPUTS) join test_strategy_owner_limits.sql, 18 -> 24. MEASURED: `--parse-only` printed `arms: 0/1484/0`.
// RAISED 1478 -> 1481 2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224056200_blocked_draft_does_not_stop_the_sweep.sql): +3 twinned arms, KD-SWEEP-CRON-BLOCKED, -BLOCKED-REPORT and -OWNER-CAP in test_key_lifecycle_tombstone.sql (93 -> 96). The cron-sweep twins and KR6 to KR9 now edit this migration, which holds the newest body.
// MEASURED: `--parse-only` printed `coverage: files 115/142`, `arms: 0/1481/0`. The FULL corpus run is CI's `sql-mutation` on the PR. WAIVED_CEILING stays 0.
// RAISED 1481 -> 1488 2026-12-23 (same migration): +7 twinned arms, KR10 to KR13 in test_key_link_race.sql (9 -> 13), the sweep under a statement timeout, and KD-SWEEP-CRON-CAP-TURN, -KEY-INDEX and -NO-FULL-READ in test_key_lifecycle_tombstone.sql (96 -> 99).
// RE-BASED onto Phase 305 step 3 (main) 2026-12-24: 1484 + 10 = 1494. The two RAISED lines above were written on 1478.
// RAISED 1494 -> 1505 2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056500_outcome_batch_rescores_and_fills_windows.sql): +11 twinned arms (W2, W2b to W2g, Q1, Q1b to Q1d) in test_bridge_outcome_deltas_derived.sql (twins 33 -> 44); FILES_FLOOR stays 115.
// MEASURED: the `--file` run of the gate printed `arms: 44/44/0`, `biting: 44`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// LOWERED 1505 -> 1495 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056600_intro_requests_written_by_the_server.sql): ten arms of the INSERT policy of contact_requests are retired, because the policy they tested is gone (test_contact_requests_insert_intro_authz.sql 18 -> 9: -10 POL-*, +1 POL-GONE; test_profiles_and_strategy_references.sql 14 -> 13: PR-INTRO-INSERT). POL-GONE and CR-INSERT hold the stricter rule that replaces them; FILES_FLOOR stays 115.
// MEASURED: `--parse-only` printed `coverage: files 115/142`, `arms: 0/1495/0`; the `--file` runs printed `biting: 9`, `biting: 15` and `biting: 13`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1495 -> 1500 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql): +5 twinned arms (COLS-STRATEGY, COLS-ANALYTICS, COLS-SERVER, INVITE-UPDATE, LEGACY-REQUESTS) in the new test_internal_columns_and_unused_rules.sql.
// MEASURED: `--parse-only` printed `coverage: files 116/143`, `arms: 0/1500/0`; the `--file` run of the gate printed `biting: 5`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1500 -> 1502 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056800_upload_keeps_its_label.sql): +2 twinned arms, 6 and 7, in test_get_published_trust_signals.sql (5 -> 7); FILES_FLOOR stays 116.
// MEASURED: `--parse-only` printed `coverage: files 116/143`, `arms: 0/1502/0`; the `--file` run of the gate printed `biting: 7`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1502 -> 1503 2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056900_intro_request_reads.sql): +1 twinned arm, CR-NOTE, in test_direct_database_access.sql (15 -> 16); FILES_FLOOR stays 116.
// MEASURED: `--parse-only` printed `arms: 0/1503/0`; the `--file` run of the gate printed `biting: 16`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// MERGE 2026-12-31: the two notes below count from the same base; the numbers here hold both.
// RAISED 1503 -> 1506 2026-12-31 (migration 20261224057500_old_composite_failure_superseded.sql): +3 twinned arms, Q1 to Q3, in test_sync_status_marked_refresh_protected.sql (1 -> 4); FILES_FLOOR stays 116.
// MEASURED: `--parse-only` printed `arms: 0/1506/0`; the `--file` run of the gate printed `biting: 4`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1503 -> 1535 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql): +32 twinned arms in the NEW test_sanitize_user_personal_text.sql.
// MEASURED: `--parse-only` printed `coverage: files 117/144`, `arms: 0/1535/0`; the `--file` run of the new gate printed `biting: 32`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1535 -> 1543 2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058800_clear_erased_log_details.sql): +8 twinned arms (the L arms) in test_sanitize_user_personal_text.sql.
// MEASURED: `--parse-only` printed `coverage: files 117/144`, `arms: 0/1543/0`; the `--file` run of that gate printed `biting: 40`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1546 -> 1550 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql): +4 twinned arms (TE-INSERT, TE-UPSERT, TE-LOCK, TE-ACL) in the NEW test_trades_erased_owner.sql.
// MEASURED: `--parse-only` printed `arms: 0/1550/0`; the `--file` run of the gate printed `biting: 4`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1550 -> 1564 2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql): +14 twinned arms, all `sql` twins, in the NEW test_deletion_request_insert.sql.
// MEASURED: `--parse-only` printed `arms: 0/1564/0`; the `--file` run of the gate printed `biting: 14`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
// RAISED 1564 -> 1572 2026-12-31 (Phase 302 NOCAPDAY plan 04, migration 20261224060000_ledger_staleness_covers_stated_days.sql): +8 twinned arms: O to U in test_ledger_refresh_staleness.sql (24 sections) and TB1 in test_ledger_refresh_fanout.sql (51 sections). No gate file joined.
// MEASURED: `--parse-only` printed `arms: 0/1572/0`. The FULL corpus run is CI's `sql-mutation` on the PR; it was not run locally. WAIVED_CEILING stays 0.
export const ARMS_FLOOR = 1572;
// RAISED 1100 -> 1109 2026-11-27 (Phase 256 OKXUNITSWITCH, plan 02): +9 twinned arms (1a, 1b, 1c, 2, 3, 4, 5a, 5b, 6) in the NEW test_strategy_analytics_unit_segments.sql (FILES_FLOOR 99 -> 100, see its block above).
// MEASURED: `--parse-only` printed `arms: 0/1109/0` and `coverage: files 100/127`; the DIAGNOSTIC run of the file printed `arms: 9/9/0   (executed/annotated/waived)`, `biting: 9`, `lane-invocations: 9`, every arm `RED (identity ok)`. WAIVED_CEILING stays 0. CI `sql-mutation` FULL on the PR is the run that compares against a real biting count.
// RE-BASED onto Phase 256 OKXUNITSWITCH (origin/main) 2026-11-27, combined counts are the code values beside this line: RAISED 1110 -> 1117 2026-11-27 (Phase 243 DBBACKSTOP, plan 09): +7 twinned arms, GRANT 1, GRANT 2, GRANT 3, GRANT 4, WRITE 1, WRITE 2 and KEEP 1 in the NEW test_strategy_analytics_anon_grants.sql (FILES_FLOOR 99 -> 100, see its block above).
// RE-BASED onto Phase 256 OKXUNITSWITCH (origin/main) 2026-11-27, combined counts are the code values beside this line: MEASURED: `--parse-only` printed `arms: 0/1117/0` and `coverage: files 100/127`; the DIAGNOSTIC run of the file printed `arms: 7/7/0   (executed/annotated/waived)`, `biting: 7`, `lane-invocations: 7`, every arm `RED (identity ok)`. WAIVED_CEILING stays 0. CI `sql-mutation` FULL on the PR is the run that compares against a real biting count.

// WAIVED_CEILING — PINNED 2026-09-02 BY MEASUREMENT (164.3.1 red team), not
// chosen. A CEILING, not a floor: it fails when the corpus carries MORE waivers
// than were measured.
//
// ⛔ THE HOLE IT CLOSES. A waiver is a counted twin, so a prose marker paired
// with `{"arm":…,"waiver":…}` satisfies parity, raises `filesAnnotated` and
// `armsAnnotated`, never spawns a lane, never lowers `biting`, and exits 0.
// ARMS_FLOOR cannot see it: converting an EXISTING arm to a waiver lowers
// biting and trips the floor, but ADDING a new prose marker with a waiver twin
// adds nothing to biting and lowers nothing. Annotated-file coverage could be
// inflated across all 70 unannotated files with zero new arms and every floor
// green. So the waiver count is bounded from above, here and in ci.yml's
// count-recheck step (which parses the W field of `arms: E/A/W` against this
// constant, read from this file the way it reads ARMS_FLOOR).
//
// MEASURED 2026-09-02 at HEAD 8969513e:
//   `node scripts/mutation-runner/run.mjs --parse-only` -> exit 0
//     coverage: files 1/71
//     arms: 0/30/0   (executed/annotated/waived)   ← 0 waivers
//   independently: a node:fs scan of supabase/tests/*.sql for line-start
//   `RED-UNDER-M:` lines carrying `"waiver":` -> 0 (the pin in
//   src/__tests__/mutation-runner-floors.test.ts re-derives this on every run,
//   in lockstep with FILES_FLOOR / ARMS_FLOOR: drift in EITHER direction fails).
//
// ⚠️ Raising it is a deliberate, reviewed edit: each new waiver is an arm the
// runner will never prove can fail (T-164.3-21), and the reason string on the
// twin is the only evidence that it cannot be mutated into failing.
//
// ⚠️ CURRENCY 2026-09-04 (plan 164.4-11, the LAST batch of Phase 164.4): still
// 0, and the value is UNEDITED. The 2026-09-02 measurement above stays as the
// dated record of a 30-arm corpus; the corpus is now 262 arms across 39 files
// and the run's own `arms: 262/262/0` still reports W = 0. Cumulative waivers
// across all EIGHT arms moves of this phase: 0. Two arms came close and BOTH
// were resolved by a root-cause fix instead of an exception — plan 08's
// trust-signal anon-EXECUTE assertion by REORDERING the precondition ahead of
// its dependants (TODOS [REDUNDER-WAIVER-01]), and plan 09's resync-retry
// assertion (b) by wrapping its INSERT in the exception idiom the same file
// already used. Read the run's own `arms:` W field, never this constant, for
// what the corpus actually carries.
//
// ⚠️ CURRENCY 2026-09-05 (plan 164.4.1-02, the first file move of Phase
// 164.4.1): still 0, and the value is UNEDITED. The corpus is now 272 arms
// across 41 files and the run's own `arms: 272/272/0` still reports W = 0.
// Cumulative waivers across all NINE arms moves: 0. This batch came close once
// and it was closed by a root-cause fix rather than an exception — the derive
// gate's assertion 3 was wrapped in the exception idiom assertion 4 in the SAME
// FILE already used, so an unhandled 23514 that named no arm became a
// `TEST FAILED (3)` that does. The measurement lines above stay as lineage.
//
// ⛔ CURRENCY 2026-09-05 (plan 164.4.1-03, the second file move of Phase
// 164.4.1): STILL 0, and the value is UNEDITED — but for the first time in this
// phase family the corpus BREACHES it, on purpose and loudly. The run reports
// `arms: 296/297/1` and a `floor` defect reading `WAIVED_CEILING exceeded: 1
// waived arm(s) > ceiling 0`.
// The waived arm is `3/JOB-05` in
// supabase/tests/test_retention_orphaned_running.sql, and the refusal is
// MEASURED rather than argued. That file carries THREE copies of one
// registration guard — Part 1's, then `2/JOB-05`, then this one — each
// dominated by the one before it. For the third to be the FIRST failure, Part 2
// must PASS (so cron.job.command was non-NULL when it read) while Part 3 reads
// NULL, which needs cron.job to change between two reads separated only by a
// transaction Part 2 rolls back. Two routes were driven on real lanes and both
// failed in ways worth recording: suppressing `2/JOB-05` with `neuter` does not
// work because it is Part 2's PRECONDITION rather than a duplicate raise (the
// lane then exits 3 on `22004: query string argument of EXECUTE is null`, which
// names no arm), and a cron body that unschedules ITSELF does not work because
// the unschedule is transactional (Part 3 reads the row back and dies on
// `XX000: could not find valid entry for job`). Adding a `RETURN` after Part 2's
// RAISE to fix the control flow is refused by this runner itself, deliberately
// (`neuterArm` will not neuter a branch carrying a statement after its RAISE).
// ⛔ SO THE CEILING WAS LEFT AT 0. Raising it to 1 and restructuring the gate's
// three-deep guard are both founder calls (164.4.1-CONTEXT decision 3: "a plan
// that needs a waiver is a plan that needs a checkpoint"), and neither is this
// plan's to make. Cumulative waivers across the phase family's TEN arms moves:
// 1, all of it here. The measurement lines above stay as lineage.
//
// ⛔ CURRENCY 2026-09-05 (plan 164.4.1-04, the third file move): STILL 0, the
// value is STILL UNEDITED, and the breach the block above records is GONE. The
// run reports `arms: 324/324/0` and NO `floor` defect. The founder call the
// plan-03 block escalated was answered by commit fcbc0159 with a THIRD option
// neither side of the question offered: `3/JOB-05` was RECLASSIFIED — its
// `TEST FAILED (` identity was removed, so an unfalsifiable raise stops
// claiming to be a falsifiable assertion and is not a section at all — rather
// than waived or deleted. Nothing was loosened.
// ⭐ THIS PLAN MET THE SAME SHAPE AGAIN and took the same route, which is what
// makes it a precedent rather than a one-off. Section `3` of
// supabase/tests/test_strategy_analytics_stuck_computing_reaper.sql is the
// third copy of that file's registration guard, dominated by Part 1b's
// `1/JOB-02` and then by Part 2's `2`. Both escape routes were driven on real
// lanes on 2026-09-05 and both failed, in the SAME two ways the retention gate
// did: unschedule post-apply with the dominators neutered leaves Part 2 dying
// at its EXECUTE on `22004: query string argument of EXECUTE is null`
// (CONTEXT: inline_code_block line 103 at EXECUTE), and a self-unscheduling
// cron body leaves Parts 1a/1b/2 all printing OK while Part 3's SECOND tick
// dies on `XX000: could not find valid entry for job
// 'reap_strategy_analytics_stuck_computing'`. Neither error carries a
// `TEST FAILED (…)`. The guard was reclassified in place, with the measurement
// written beside it. Cumulative waivers across the phase family's ELEVEN arms
// moves: ZERO, through THREE root-cause fixes (a REORDER, an exception-idiom
// wrap, and now twice a reclassification) and no exception. The measurement
// lines above stay as lineage.
// ⭐ CURRENCY 2026-09-05 (plan 164.4.1-05, the LAST arms move of this phase).
// Still 0, and this time WITHOUT a reclassification: all THIRTY-NINE sections of
// supabase/tests/test_reconcile_dropped_enqueue_sweep.sql bit their own arm
// first on the FIRST proof run (`arms: 39/39/0`, `biting: 39`). Five of them
// needed a GATE-FILE falsifier rather than a production one — the three `IS
// NULL` oracle preconditions, the Part 3 seed-integrity control and the
// whole-block invariant — and each carries the measurement showing WHY no
// production mutation can reach it ahead of its dominator. ⛔ A gate-file
// falsifier is not a waiver and must not be read as one: the arm still RAISES,
// still names itself FIRST, and is still counted in `biting`. Cumulative waivers
// across the phase family's FIFTEEN arms moves: ZERO.
export const WAIVED_CEILING = 0;
