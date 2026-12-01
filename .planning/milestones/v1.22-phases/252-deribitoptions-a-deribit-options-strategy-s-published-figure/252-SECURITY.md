---
phase: "252"
slug: deribitoptions-a-deribit-options-strategy-s-published-figure
status: secured
# threats_open = count of OPEN threats at or above workflow.security_block_on severity (the blocking gate)
threats_open: 0
asvs_level: 1
block_on: high
threats_total: 48
threats_closed: 48
created: "2026-12-01"
audited_at_sha: 53efb0fe0bb27d2a9b8a5d54059dd2669cf5e08e
audited_commits: [3081bdf8b, 18a664d1c, 5413ce580, 28ede757b, 6f746f2ee, 1d3843b87]
---

# Phase 252 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

Written retroactively by `/gsd-secure-phase 252` on 2026-12-01, after the phase closed (records PR #1448). State B: no SECURITY.md existed, and all 12 PLANs carry a `<threat_model>` block. The register is 48 unique rows: T-252-01 to T-252-47, plus T-252-SC, which repeats in every plan and is counted once. 44 are `mitigate` and 4 are `accept`. A gsd-security-auditor checked every row against the code at origin/main `53efb0fe0`, not against SUMMARY prose. It ran with ASVS 1 and `block_on: high`. Its verdict: SECURED, 0 open.

The phase's code shipped in six squash commits: `3081bdf8b` (plans 01-06), `18a664d1c` (07), `5413ce580` (08), `28ede757b` (09-10), `6f746f2ee` (11) and `1d3843b87` (12). The auditor found each pinning test by name at HEAD. The orchestrator then ran every test file the plans' `<automated>` commands name: vitest gave 55 files and 2077 passed, pytest gave 1575 passed, and both had 0 failed and 0 skipped (see `252-VALIDATION.md`).

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| stored `strategy_analytics.data_quality_flags` to every read path | An untrusted JSONB blob decides whether published figures render, which basis a surface opens on, and whether a row enters a peer set | flag strings (closed vocabulary) |
| factsheet payload to the public cache, the OG card CDN and the share-link recipient | A rendered artefact can outlive the deploy in a cache, and the payload is serialized to an unauthenticated token holder | published figures |
| allocator client to `GET /api/strategies/[id]/returns` | A new field crosses into an authenticated JSON body | closed literal or null |
| anonymous Discovery and authenticated Compare reads to the `strategy_analytics` projection | RLS is row-level, so the projection allowlist is the only column control | two `->>` scalars |
| worker process to decrypted Deribit credentials (probe) | Keys are decrypted only inside the Railway worker | credentials (secret) |
| probe stdout to a tracked file in a public repo | The operator pastes the JSON lines into the phase record | redacted closed words and counts |
| venue transaction log to option book and composite headline | Untrusted venue rows decide whether a position closes and which basis the stored headline is | instruments, sizes, amounts |
| worker memory | Retained raw rows live from the cash pass until each member's smoothed build | instruments, sizes, amounts |

---

## Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation (evidence at HEAD · pinning test) | Status |
|-----------|----------|-----------|----------|-------------|-----------------------------------------------|--------|
| T-252-01 | Tampering | `isOptionsCashWalletBook` | medium | mitigate | `src/lib/factsheet/headline-basis.ts` `isOptionsCashWalletReason` (strict `===`) behind the record-or-null guard in `isOptionsCashWalletBook` · `headline-basis.test.ts` "NOT_TRIGGERS: each reads exactly as the same flags with mtm_gated_reason removed" (case, padding, prefix, suffix, boolean, array, object, null, "" and number values, plus non-object blobs) | closed |
| T-252-02 | Information disclosure | factsheet payload cache | medium | mitigate | `src/app/factsheet/[id]/v2/page.tsx` dated bump "v27→v28 (Phase 252 DERIBITOPTIONS, 2026-11-25)". After later bumps the key is `factsheet-v2-payload-v33`. Every pin agrees: `page.public-cache-key.test.tsx`, `EXPECTED_KEY_PREFIX` in `factsheet-share/[token]/page.cache-isolation.test.tsx`, and the `fetch-and-build-payload.ts` docblock. No older key literal survives outside the bump comments | closed |
| T-252-03 | Information disclosure | OG card CDN cache | low | accept | See Accepted Risks Log. Extra control: `src/app/api/og/factsheet/[id]/route.tsx` reads only published rows and prints dashes for a triggered row | closed (accepted) |
| T-252-04 | Information disclosure | withheld copy | low | mitigate | `headline-basis.ts` `OPTIONS_CASH_WALLET_PHRASES` (`as const satisfies Record<OptionsCashWalletSlot,string>`) · `headline-basis.test.ts` "the public sentences" pins the four sentences verbatim against `FORBIDDEN = [mtm_gated_reason, unsmoothed, flag, chain, job]` | closed |
| T-252-05 | Information disclosure (fabricated figure) | leverage what-if | medium | mitigate | `src/app/factsheet/[id]/v2/basis-context.tsx` `leverageEligibleFor` conjunct `payload.dataQuality?.headlineWithheld !== true` · `basis-context.leverage.test.tsx` "252 leverageEligibleFor — a withheld headline is leverage-ineligible" | closed |
| T-252-06 | Information disclosure (artefact figure) | selected-range figures | medium | mitigate | `MetricsColumn.tsx` `isRangeWithheld`. The strip gate is `FactsheetView.tsx` `rangeWithheld`, the rail gate is `wholeRecordWithheld`, and the benchmark cells go through `headlineBenchSource` · `FactsheetView.window-kpis.test.tsx`, `MetricsColumn.withheld-panels.test.tsx` and `MetricsColumn.headline-bench.test.tsx`, each with a "252:" case | closed |
| T-252-07 | Information disclosure | returns route `figure_withheld_by` | low | mitigate | `src/app/api/strategies/[id]/returns/route.ts` `figure_withheld_by: "options_cash_wallet" \| null`. Its value is `record.withheldBy` from `figure-record-scalars.ts`, and the body is built after the `withPublishedOrOwner` probe · `route.test.ts` "252 figure_withheld_by", the exact body key-set case, and "never forwards the series, the flags blob or the metrics blob" | closed |
| T-252-08 | Tampering (stale truth) | recommendations reason read | low | mitigate | `src/app/(dashboard)/recommendations/page.tsx` reads `effectiveDataQualityFlags(r).flags?.mtm_gated_reason`, and the census row is in `src/__tests__/recompute-verdict-census.test.ts` · `recommendations/page.figure-gate.test.tsx` "a held re-run…" case | closed |
| T-252-09 | Information disclosure | `CATEGORY_RANKING_ANALYTICS_COLUMNS` | medium | mitigate | `src/lib/queries.ts` adds exactly two `->>` scalars (`mtm_gated_reason`, `last_success_mtm_gated_reason`). `shapeStoredAnalytics` deletes both, and the blank arm carries neither · `queries.test.ts` exact alias forms; `queries.options-withhold.test.ts` "…carries neither the marker nor either alias key" | closed |
| T-252-10 | Tampering (stale truth) | `shapeRowAnalytics` generation pick | medium | mitigate | `queries.ts` `shapeRowAnalytics` checks `isOptionsCashWalletReason(effectiveListFlag(a, "mtm_gated_reason"))` before the rankable and held arms · `queries.options-withhold.test.ts` held-row case | closed |
| T-252-11 | Information disclosure | percentile peer sets | low | mitigate | `getPercentiles` and `getOwnRowPercentiles` skip a flagged row before the push and filter it out of `ownSubjects` · `queries.options-withhold.test.ts` "252 getPercentiles…" and "252 getOwnRowPercentiles…". The SQL `get_verified_cohort_rank` is unchanged by CONTEXT decision (252-CONTEXT deferred) | closed |
| T-252-12 | Information disclosure | `compare/page.tsx` select | low | mitigate | Two `->>` aliases, both `delete`d before items are built · `compare/page.test.tsx` "the widened negative pin still rejects a bare blob (it can fail)" and "no item … carries an alias input" | closed |
| T-252-13 | Repudiation (silent surface drift) | every `strategy_analytics` reader | medium | mitigate | `src/__tests__/options-cash-wallet-withhold.census.test.ts`: arm 4 completeness walker, with self-tests, and arm 2 cross-language `MTM_REASON_OPTIONS` = `OPTIONS_CASH_WALLET_REASON`, parsed from `analytics-service/services/stitch_composite.py`, with an anti-vacuity case | closed |
| T-252-14 | Information disclosure | probe `emit_record` / stdout | high | mitigate | `analytics-service/scripts/deribit_options_smoothed_probe.py`: `emit_record` → `validate_record` (closed key set, `_refuse_floats`, `assert_sanitized`); `logging.disable(logging.CRITICAL)`; failures print `type(exc).__name__` only · `test_no_output_line_carries_an_amount_date_credential_or_id`, `test_a_refusal_names_the_path_and_never_the_value` | closed |
| T-252-15 | Tampering | PROD data and the composite job | high | mitigate | The probe source has no write verb, no `enqueue`, no `_allocator_key_preflight(` and no `run_stitch_composite_job`. `RecordingProxy` hands out only `_READ_PREFIXES` endpoints · `test_the_probe_cannot_write_enqueue_or_run_the_preflight`, `test_the_exchange_is_read_once_for_the_anchor_and_only_through_the_proxy` | closed |
| T-252-16 | Elevation of privilege (switch flip) | `SMOOTHED_MTM_ENABLED` | high | mitigate | The probe source names no `SMOOTHED_MTM_ENABLED`, `os.environ`, `putenv` or `getenv` · `test_the_probe_never_names_the_stitch_job_or_the_switch_or_the_environment`, `test_a_run_leaves_the_smoothed_switch_and_the_environment_unchanged` | closed |
| T-252-17 | Spoofing | member key rows | low | mitigate | Probe `refusal_reason` (not-deribit, inactive) and the missing arm run before `get_kek()` / `decrypt_credentials` · `test_an_unmeasurable_member_is_refused_before_any_decrypt`, `test_refusal_reason_only_admits_an_active_deribit_key` | closed |
| T-252-18 | Information disclosure | `refusal_shape` / exception attributes | high | mitigate | `services/deribit_txn.py` `OptionMarkHoleError`, `OptionExerciseRowError` and `OptionExpiryRowError` carry closed words and int counts. The probe's `_refusal_shape` / `_is_refusal_shape` sit under `_refuse_floats` and `assert_sanitized` · `test_the_hole_is_real_and_its_message_carries_the_text_the_probe_must_not_print`, `test_the_emitter_refuses_a_refusal_shape_outside_the_closed_set` | closed |
| T-252-19 | Tampering (silent behaviour change) | job worker degrade reasons and stored strings | high | mitigate | The three new classes subclass `LedgerValuationError`. Nothing subclasses `OptionRowFieldMissingError`, and the `MTM_REASON_OPTION_ROW_FIELD` arm and `_record_refusal` stores are unchanged · `test_smoothed_mtm_core.py` `test_the_new_refusals_are_ledger_valuation_errors_but_not_field_missing_errors`, `test_the_row_refusals_keep_their_exact_message_bytes`, `test_only_the_smoothed_basis_can_raise_the_new_refusals` | closed |
| T-252-20 | Denial of service (lost reading) | probe emitter | medium | mitigate | `_refusal_shape` returns `UNREADABLE` for an attribute outside its set and never raises · `test_an_off_set_attribute_degrades_to_unreadable_and_the_record_still_prints`, `test_an_off_set_row_attribute_degrades_to_unreadable_and_still_prints` | closed |
| T-252-21 | Tampering (scope) | D-07 / D-09 refusals | high | mitigate | `18a664d1c` adds lines only (86/0 to `test_deribit_assignment.py`, 303/0 to `test_smoothed_mtm_core.py`), so no existing D-07/D-09 test was edited, and the exact-message pins hold. Plan 08 later admitted ONE exercise shape under the founder decision of 2026-11-27 (252-CONTEXT); that is T-252-22's row, a recorded scope change and not a regression here | closed |
| T-252-22 | Tampering (invented close) | `replay_option_positions` exercise gate | high | mitigate | Admits an exercise row only when `_row_field_shape(row,"change")` and `_row_field_shape(row,"position")` are both `ROW_FIELD_ZERO`; every other shape raises `OptionExerciseRowError` · `test_d09_every_exercise_shape_but_the_measured_one_still_refuses_byte_identically`, `test_d09_measured_shape_exercise_closes_in_the_replay` | closed |
| T-252-23 | Tampering (silent cash drift) | both cash twins, `mark_to_market` arm | high | mitigate | The `5413ce580` diff touches only the exercise branch and comments; no type set changes, and no later commit touches `deribit_txn.py` · `test_d09_exercise_is_in_none_of_the_cash_event_informational_or_close_sets`, `test_d09_both_twins_ignore_a_measured_shape_exercise_and_refuse_one_with_cash` | closed |
| T-252-24 | Repudiation (stored string drift) | `OptionExerciseRowError` message bytes | medium | mitigate | The message is byte-identical in `5413ce580`, which removed no test lines · `test_the_row_refusals_keep_their_exact_message_bytes` (unedited) plus the matrix's exact-message asserts | closed |
| T-252-25 | Tampering (cash artefact published as the smoothed headline) | `run_stitch_composite_job` step 7 | high | mitigate | `services/stitch_composite.py` `smoothed_headline_promotion` (P2-P4, with P1 as the caller's `smoothed_ok` guard). `job_worker.py` writes the marker, the reason pop and the smoothed scalars in one `headline_payload` upsert · `test_g252_promotion_true_only_for_computed_unbucketed_unbroken`, `test_g252_withhold_reason_is_dropped_when_the_row_promotes`, `test_g252_stale_promoted_marker_heals_on_a_non_promoting_option_stitch`, `test_g252_promoted_and_cash_metrics_share_one_key_set` | closed |
| T-252-26 | Tampering (invented flat days) | smoothed `derive_basis_series` call | high | mitigate | `scalar_returns=gap_fill_daily_returns(stitched_smoothed)` with `densify_policy="zero_fill"`, so guard NaN days stay NaN; P4 is `headline_since is not None` · `test_g252_honest_smoothed_derive_reinstates_a_member_guard_break` | closed |
| T-252-27 | Denial of service | step 6b third crawl | medium | accept | See Accepted Risks Log | closed (accepted) |
| T-252-28 | Elevation of privilege (kill-switch bypass) | `is_smoothed_mtm_enabled` readers | high | mitigate | Measured at HEAD: 2 call sites, both in `run_derive_broker_dailies_job`, none in the composite. No Phase 252 commit touched `tests/test_mtm_single_key.py` · `test_smoothed_flag_off_composite_still_runs_smoothed_pass` | closed |
| T-252-29 | Tampering (an MT5 number moves, 155.2 freeze) | composite member routing | high | mitigate | `_COMPOSITE_DEGRADE_VENUES` / `CRYPTO_VENUES` (`closed_sets.py`, no MT5) and the `venue != "deribit"` unsupported-venue arm. Neither `28ede757b` nor `6f746f2ee` touches them · `test_g252_no_option_composite_is_byte_identical_with_the_flag_unset_and_set` | closed |
| T-252-30 | Information integrity | `applyHeadlineBasis` composite branch | high | mitigate | `src/lib/factsheet/composite-read-path.ts`: when `composite && isSmoothedHeadlineRow(dqf)`, every `BASIS_KPI_MAP` key is nulled and the `OPTIONS_CASH_WALLET_CAUSE` quality is added · `composite-read-path.headline-basis.test.ts` case (a) | closed |
| T-252-31 | Tampering (crafted or stale marker) | `isSmoothedHeadlineRow` | high | mitigate | Record guard, then the reason always wins (`isOptionsCashWalletBook` → false), then strict `===` · cases (b) and (d) in `composite-read-path.headline-basis.test.ts`; census arm 1b fail-safe and untrusted-marker cases | closed |
| T-252-32 | Spoofing (wrong basis label) | `BasisProvider` mount and segment condition | medium | mitigate | `FactsheetView.tsx` `initialBasis={payload.headlineBasis ?? "cash_settlement"}` and segment condition `gatePayload.headlineBasis === HEADLINE_BASIS_SMOOTHED` · `FactsheetBody.smoothed-killswitch.test.tsx` three-segment and two-segment cases | closed |
| T-252-33 | Tampering (marker drift Python ↔ TS) | census arm 2b | medium | mitigate | `parseProducerMarker` regex over `stitch_composite.py` (`HEADLINE_BASIS_FLAG`, `HEADLINE_BASIS_SMOOTHED`) · "reads exactly the two producer assignments…" plus its anti-vacuity case | closed |
| T-252-34 | Information integrity (stale cached payload) | public payload cache | medium | mitigate | `page.tsx` "Bumped v30→v31 (Phase 252 G252-MTM-PROMOTION, 2026-11-27)". The plan said v30, which Phase 256 had already taken. Same v33 pins as T-252-02 | closed |
| T-252-35 | Tampering (ledger from another member's crawl) | `member_cash_crawl` reuse | high | mitigate | Keyed by member seq and `.pop(member_seq, None)` once; a missing entry raises `ValueError` and never crawls again · `test_g252_crawl_once_each_member_is_rebuilt_from_its_own_crawl`, `test_g252_crawl_once_smoothed_ledger_comes_from_the_cash_crawl` | closed |
| T-252-36 | Information disclosure (retained amounts) | `CompletenessReport.raw_rows` | medium | mitigate | `services/deribit_ingest.py` `raw_rows = field(default=None, repr=False, compare=False)`. `_release_cash_crawl()` runs on the no-option, budget-refusal and `finally` paths, and the rows are nulled after each build. The INFO line carries seconds and the strategy id only · `test_g252_crawl_once_unused_retained_rows_are_released` | closed |
| T-252-37 | Tampering (extraction mode changes) | `build_deribit_options_basis_ledger` keyword | high | mitigate | `exclude_spot_extraction: bool = False` is threaded to `_assemble_deribit_native_ledger`, and the composite passes `exclude_spot` · `test_same_crawl_smoothed_ledger_equals_an_independent_build_in_allocated_mode`; `test_g252_crawl_once_each_member_is_rebuilt_from_its_own_crawl[configured]` | closed |
| T-252-38 | Tampering (P3 blind) | MED-01 bridge | high | mitigate | The reuse branch rebinds `completeness` to the returned options report, and the bridge reads `completeness.pre_mark_retention_option_days` · `test_g252_non_promoting_path_keeps_the_cash_headline_and_the_named_withhold[retention_bucketed]`, `test_composite_pre_mark_retention_stamps_complete_with_warnings` | closed |
| T-252-39 | Denial of service | step 6b bound and peak memory | medium | accept | See Accepted Risks Log | closed (accepted) |
| T-252-40 | Elevation of privilege (key-mode moves) | `run_derive_broker_dailies_job` | high | mitigate | Measured at HEAD: the keyword defaults to `False`, the key-mode call passes no keyword, no hunk in `28ede757b`/`6f746f2ee` falls in `run_derive_broker_dailies_job`, and no key-mode or single-key test file was touched | closed |
| T-252-41 | Tampering (an MT5 number moves) | composite member routing | high | mitigate | Same routing evidence as T-252-29; the plan 11 hunks are all inside the Deribit arm and step 6b of `run_stitch_composite_job` | closed |
| T-252-42 | Information integrity | `readCompositeFactsheet` smoothed gate | high | mitigate | `composite-read-path.ts`: `smoothedWithheld = smoothedObj != null && isOptionsCashWalletBook(dqf)`, `smoothedAvailable = smoothedStored && !smoothedWithheld`, reason `"smoothed_basis_withheld"` · `src/__tests__/smoothed-segment-withheld.test.tsx` S1 (share route) and F1 (owner lane) | closed |
| T-252-43 | Information disclosure (share-link payload) | effective by-basis map, smoothed series read | medium | mitigate | `effectiveMetricsByBasis` drops `smoothed_mtm` when withheld, and `readSmoothedSeries` runs only when available · S1 asserts there is no smoothed metric, series or serialized figure, and that `smoothed_mtm_daily_returns` is never read | closed |
| T-252-44 | Tampering (fail-safe inversion) | trigger conjunction | medium | mitigate | Strict trigger through `isOptionsCashWalletBook`, ANDed with a stored smoothed object · controls C1, C2, C3 and C5 and the case-variant `it.each` in `smoothed-segment-withheld.test.tsx` | closed |
| T-252-45 | Information integrity (stale cached payload) | public payload cache | medium | mitigate | `page.tsx` "Bumped v32→v33 (Phase 252 G252-SMOOTHED-SEGMENT, 2026-12-01)"; all pins v33 | closed |
| T-252-46 | Information disclosure (internal vocabulary) | `smoothedDisabledReasonCopy` | low | mitigate | `basis-context.tsx` `case "smoothed_basis_withheld"` hand-typed sentence · "the sentence's vocabulary names no flag, job, promotion or chain break" | closed |
| T-252-47 | Spoofing (Compare shows smoothed basis) | Compare projection | low | mitigate | No non-test file under `src/app/(dashboard)/compare/` names `metrics_json_by_basis` or `smoothed_mtm` · `compare/page.test.tsx` "G252-SMOOTHED-SEGMENT: … Compare never asks for the smoothed object" | closed |
| T-252-SC | Tampering | npm/pip/cargo installs | low | accept | See Accepted Risks Log | closed (accepted) |

*Status: open · closed · open — below high threshold (non-blocking)*
*Severity: critical > high > medium > low — only open threats at or above workflow.security_block_on count toward threats_open*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-252-01 | T-252-03 | The OG card CDN cache (one day, plus a week stale-while-revalidate) could serve a card made before the withhold. The card route reads published strategies only, and both PROD rows carrying the trigger are private, so no card for a triggered row exists in any CDN. Recorded in the 252-01 register and 252-01-SUMMARY. | plan 252-01 register | 2026-11-26 |
| AR-252-02 | T-252-27 | A third crawl inside the stitch budget for every option-active composite. GLB-3's bounded fan-out and degrade are unchanged, and a degrade keeps the withheld state. Changed twice since: by WR-01, where the last attempt degrades instead of failing (`test_g252_smoothed_transient_on_the_last_attempt_ships_the_cash_composite`, 252-REVIEW-FIX-GAP2), and by T-252-39, which replaces this cost for Deribit members. ccxt members keep their re-read. | plan 252-09 register, 252-CONTEXT | 2026-11-28 |
| AR-252-03 | T-252-39 | The smoothed pass may still overrun its bound, and peak memory now holds every Deribit member's rows. The bound, the floor (`_MTM_SECOND_PASS_MIN_SECONDS`) and every degrade arm are unchanged, and an overrun degrades to the withheld state. The remaining read time and the peak memory are UNMEASURED (252-VERIFICATION Known limits); the elapsed-seconds INFO line measures the read time. A post-deploy overrun goes to the founder as a budget question, never a silent raise. | plan 252-11 register | 2026-11-28 |
| AR-252-04 | T-252-SC | No package installed. Verified against the diff: in all six code commits and the records commits, the `package.json` change is the `"version"` line only, and no lockfile, requirements, pyproject, Pipfile or Cargo file changed. | every 252 plan register | 2026-12-01 |

*Accepted risks do not resurface in future audit runs.*

---

## Unregistered flags

None. Every SUMMARY `## Threat Flags` section says "None" beyond the register.

## Informational (non-blocking; none changes a verdict)

- **Wizard prints the raw reason.** `src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx` prints the raw `composite.mtmGatedReason` (`unsmoothed_options_book`) in its MTM caveat. T-252-04 covers only the phrase table, so this is outside it. The text dates from 2026-07-11, and the wizard is owner-only and unpublished. Already recorded in 252-VERIFICATION Known limits and 252-REVIEW-GAP4.md.
- **The returns route still sends raw `cagr`/`sharpe`** for a flagged strategy (wave-1 review IN-02). The consumer withholds them through `figure_withheld_by`. T-252-07 declared only the new field and the blob. Recorded in 252-VERIFICATION Known limits.
- **`get_verified_cohort_rank` is unchanged** by CONTEXT decision (T-252-11). It needs a migration if a flagged strategy is ever published (252-CONTEXT deferred).
- **Two plan-time gates have no standing test:** the 3→2 flag-reader count (T-252-28) and the `run_derive_broker_dailies_job` hash (T-252-40). Both properties were measured directly at HEAD for this audit.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-01 | 48 | 48 | 0 | `/gsd-secure-phase 252`, gsd-security-auditor at origin/main 53efb0fe0 (ASVS 1, block_on high) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: secured` set in frontmatter

**Approval:** verified 2026-12-01
