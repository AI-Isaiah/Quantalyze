---
phase: 286-writers-the-analytics-service-writes-trade-metrics-and-exposure
audited: 2026-12-15
asvs_level: 2
block_on: high
verdict: SECURED
threats_total: 22
threats_closed: 22
threats_open: 0
warnings: 1
---

# Phase 286 WRITERS: security audit

Method: each threat in the four `<threat_model>` blocks (286-01 to 286-04 PLAN.md) was verified against the
code on `feat/286-writers` and against the test that pins it, not against the SUMMARYs. ASVS level 2
(mitigation present AND at the right boundary). `block_on` was not supplied; `high` (the default) is assumed.
Implementation files were read only. Gates re-run by the auditor on the branch head: `pytest
tests/test_trade_panels_writer.py` (68 passed) and vitest over the six factsheet files the phase touches
(270 passed). The RED-first neuter records quoted below are the phase agent's own (286-0x-SUMMARY.md); the
auditor did not re-neuter.

## Boundary facts the register depends on

- Anon column revoke is in place on this branch's base: `supabase/migrations/20261211120000_anon_dollar_columns_revoke.sql`
  revokes anon SELECT on `strategies.aum` and `strategy_analytics.trade_metrics|volume_metrics|exposure_metrics`
  (lines 183-184), with a catalogue self-check that raises if anon can still read any of them (lines 189-199), and
  it asserts the re-created `fetch_strategy_lazy_metrics` no longer mentions `exposure_series` or `turnover_series`
  (line 322). The migration is listed in `supabase/schema/baseline-carried-migrations.txt`, and main carries the
  baseline re-dump commit that follows its PROD apply. The ship gate in 286-CONTEXT is therefore met.
- `strategy_analytics_series` is deny-all RLS (`20260428120919_strategy_analytics_series.sql:99-109`); with the lazy
  RPC arms dropped, both panel kinds are reachable only by the service-role factsheet read.
- Still anon-readable: `data_quality_flags`, `metrics_json`. These are the columns the register protects.

## Threat register

| Threat ID | Category | Severity | Disposition | Status | Evidence |
|-----------|----------|----------|-------------|--------|----------|
| T-286-01 | Info disclosure, `trade_metrics` blob | high | mitigate | CLOSED | `TRADE_METRICS_ALLOWLIST` (31 keys) and `_project_trade_metrics` at `analytics-service/services/analytics_runner.py` (Phase 286 block); `realized_pnl_per_trade` popped before projection (`merged.pop("realized_pnl_per_trade", None)`); nested `data_quality_flags` popped out of the blob. Pins: `test_allowlist_python_set_equals_the_frozen_typescript_list` parses `FROZEN_TRADE_METRICS_KEYS` from `src/lib/metrics-parity-helper.ts` and asserts equality (31 keys); `test_allowlist_the_stored_blob_holds_only_allowlisted_keys` asserts `capital_weighted_roi`, `data_quality_flags`, `turnover_timestamp_coverage`, `realized_pnl_per_trade` are absent. Anon revoke: see Boundary facts. |
| T-286-02 | Info disclosure, `turnover_series` values | high | mitigate | CLOSED | Denominator is `max_gross_exposure` (`_load_position_time_series`, `nav_proxy`, the C-0221 / H-0636 proxy; no `account_balance_usdt` read anywhere in the writer). `_usd_grid_to_quantity_grid` divides each USD size by its own mark so the helper's numerator is `abs(delta qty) x mark` and the stored value is a fraction. The one `nav_proxy = 1.0` fallback fires only when `max_gross_exposure == 0`, i.e. no position exists to leak (confirmed: every delta is then 0). Pins: tracer asserts `0.6` and `0.0` (computed from the seeded numbers), `test_turnover_units_a_constant_holding_whose_mark_doubles_has_zero_turnover` (price-squared defect), hedge-mode and exit arms. The series itself is service-role only after 285.1 PR-B. |
| T-286-03 | Info disclosure, `metrics_json` | high | mitigate | CLOSED | The writer returns only the three columns, two series and flags; the `_mark_complete` payload adds `trade_metrics`, `volume_metrics`, `exposure_metrics` and never touches `metrics_json` (`payload.update(_chart_metrics_json)` is pre-existing). Tracer asserts `payload["metrics_json"] == {"stub_marker": 7}` (the derive's value, unchanged). |
| T-286-04 | Repudiation, panel series integrity | medium | mitigate | CLOSED | `_write_panel_series`: kinds with points upserted, kinds without deleted (authoritative both ways, so a legacy `{date, turnover}` row is removed); it runs before `_mark_complete` (`_panels = await db_execute(... _write_panel_series ...)` precedes `await db_execute(_mark_complete)`). Pins: `test_order_the_panel_series_land_after_the_cash_series_and_before_the_flip`, `test_no_snapshots_stores_null_exposure_and_deletes_a_legacy_turnover_row`, `_assert_both_panel_kinds_authoritative`. |
| T-286-05 | DoS, unpaged reads | medium | mitigate | CLOSED | Fills, positions and snapshots are read through `paginated_select` with total orders (`("timestamp","id")`, `("opened_at","id")`, `("snapshot_date","symbol","side")`). The key probe is the one bounded non-paged read (`.limit(2)`). Pin: `test_scale_7000_fills_and_3000_snapshots_are_read_in_full_through_1000_row_pages`. |
| T-286-06 | Repudiation, mislabelled turnover | medium | mitigate | CLOSED | `ExposureAndGreeksPanel.tsx`: subtitle "Daily turnover as a percent of peak gross exposure.", caption "... of peak gross exposure.", `TURNOVER_DENOMINATOR_NOTE` shown whenever the chart is drawn; `turnoverApproximation` removed end to end (`panel-series.ts`, `types.ts`, `fetch-and-build-payload.ts`); legacy-rows sentence names peak gross exposure. Covered by `ExposureAndGreeksPanel.test.tsx` and `panel-series.test.ts` (green). |
| T-286-07 | Info disclosure, turnover copy | low | accept | CLOSED (accepted) | Copy names the denominator's kind only; no figure is printed by it. The exposure chart (USD) stays behind `withViewerAum` (`src/lib/factsheet/viewer-aum.ts`: `panelSeries.exposure` becomes `{state:"gated"}`, `tradeStats.dollars` becomes `"gated"`, on the native payload and `usdView.payload`, never mutating the cached object; `viewer-aum.test.ts` and `page.aum-gate.test.tsx` green). Acceptance recorded in 286-02-PLAN.md. |
| T-286-08 | Info disclosure / tampering, shared key | high | mitigate | CLOSED | First stage of `_compute_trade_panels` is the probe (`strategies` by `api_key_id`, `.limit(2)`); more than one holder returns `_shared_key_panels_result()` (all three columns NULL, both kinds deleted, two skip flags) before any read of `trades` or `position_snapshots` and before `reconstruct_positions` (the only write, which rewrites `positions`). A second holder appearing between probe and read is caught by `compute_exposure_metrics`'s own `exposure_metrics_skipped_shared_api_key`, checked before the write. Pins: `test_shared_key_writes_nothing_deletes_both_kinds_and_rewrites_no_positions` (asserts no `trades` / `position_snapshots` read, no `reconstruct_positions_atomic` RPC, seeded ETH leg from the other strategy never published, existing `positions` row untouched) and `test_exposure_reported_shared_key_takes_the_shared_arm`. No cross-tenant data can reach any column. |
| T-286-09 | Info disclosure, flags / `metrics_json` / turnover | high | mitigate | CLOSED | Flags lifted into `data_quality_flags` are producer counts, booleans, dates, fractions and fixed codes (checked `position_reconstruction.py` producers: `breakeven_positions`, `*_dropped`, `turnover_*_dates`, truncation counters; writer adds `trade_mix_approximation`, `fills_missing_is_maker_pct`, `turnover_timestamp_coverage`, `turnover_days_dropped_no_mark`, `trade_pnl_unit_unverified`, `panel_inverse_leg_unsupported`). The exposure output's nested flags are lifted only for the three truncation keys. `test_no_dollar_figure_reaches_an_anon_readable_column` seeds distinct dollar figures (123457.89, 98765.43, 314159.27), proves they DO reach the private columns, then asserts none (nor any sum, mean or difference) appears among the numeric leaves of `data_quality_flags`, `metrics_json` or the turnover values, and that every flag key is declared in `DataQualityFlags`. |
| T-286-10 | Repudiation, wrong unit | medium | mitigate | CLOSED | `_UNIT_UNVERIFIED_DOLLAR_KEYS` and `_UNIT_UNVERIFIED_PNL_RATIO_KEYS` are nulled in `trade_metrics`, the dollar keys in `volume_metrics`, and every `trade_mix` bucket's `total_notional`, with `trade_pnl_unit_unverified` stamped, when `_native_unit` or `_unit_switch` is set. Pins: native-unit, unit-switched, malformed-unit-switch and ratio arms (lines 925-1000 of the test file). WR-02 (review round 1): a leg that is not provably a linear USD stablecoin (`_is_linear_usd_symbol`) refuses the exposure column, exposure series and turnover series with `panel_inverse_leg_unsupported`; arms at lines 503-600. |
| T-286-11 | Elevation of privilege, scope creep to keyless rows | low | mitigate | CLOSED | `_is_broker_sourced` gates `_compute_trade_panels`; a CSV upload or a former composite gets `_TRADE_PANELS_NOT_RUN` (no call at all), a deleted-key broker strategy gets `_TRADE_PANELS_KEYLESS` (NULL columns plus both deletes, no read). Pins: `test_keyless_csv_upload_never_enters_the_writer`, `test_a_broker_strategy_whose_key_was_deleted_never_enters_the_writer`, `test_a_former_composite_rederived_here_never_enters_the_writer` (spy asserts the writer is never awaited and `trades` / `position_snapshots` are never read). |
| T-286-12 | Info disclosure, failure flags | high | mitigate | CLOSED | `_panels_stage_failed` / `_trade_panels_failed` store a fixed `_PanelStage.code` only; the exception goes to the operator log with `exc_info`. Stage arms raise `RuntimeError("boom 987654.32")` and `_assert_stored_nothing` asserts neither `987654.32` nor `boom` appears in the flags. |
| T-286-13 | Repudiation, stale figure beside fresh scalars | high | mitigate | CLOSED | On any writer failure: three columns NULL, no upsert, both kinds deleted, compute still `complete`. A failed delete is not wrapped in `_write_panel_series`, so it reaches the runner catch-all and the job retries. Pins: `test_a_failed_writer_stage_stores_nothing_names_its_stage_and_still_completes` (9 stages), `test_a_failed_panel_series_upsert_stores_nothing_and_stamps_the_sibling_pair`, `test_a_failed_delete_of_a_panel_series_fails_the_run_so_the_job_retries[exposure_series|turnover_series]`; neuter R-A and R-C RED records in 286-04-SUMMARY. SFH-M1 revision (CSV upload or composite makes no delete call) is pinned by `test_a_transient_panel_delete_failure_cannot_fail_a_csv_upload_or_a_composite` and `test_a_deleted_key_broker_strategy_still_retries_on_a_failed_panel_delete`. |
| T-286-14 | Info disclosure / tampering, probe failure | high | mitigate | CLOSED | The probe raises on a non-list payload and any read error lands in the single handler as `KEY_SHARING_PROBE_FAILED` (stores nothing); it never defaults to "unshared". Pins: stage params `probe-raises` and `probe-non-list`; neuter R-E RED record in 286-04-SUMMARY. |
| T-286-15 | DoS, writer reads at PROD scale | medium | mitigate | CLOSED | Same evidence as T-286-05; the scale arm asserts 7000 fills and 3000 snapshots are fully read through 1000-row pages within the ceiling. |
| T-286-16 | Tampering, truncated reads | medium | mitigate | CLOSED | `except PaginatedSelectTruncated: raise` precedes `except Exception` in `_compute_trade_panels`, and the same re-raise is in `_write_panel_series`. Pin: `test_a_pagination_truncation_in_any_writer_read_stays_fail_loud` over probe, fills, snapshot-loader, exposure, reconstruct, positions-read and panel-upsert; neuter R-D RED record in 286-04-SUMMARY. |
| T-286-17 | Repudiation, refresh-snapshot restore does not cover panel kinds | low | accept | CLOSED (accepted) | Named residual recorded as Known limit 2 in `286-04-SUMMARY.md` (extending the restore needs a migration, out of scope). |
| T-286-SC (286-01) | Tampering, supply chain | high | accept | CLOSED (accepted) | `git diff main..HEAD` touches no `package.json`, `package-lock.json` or `analytics-service/requirements*.txt`. |
| T-286-SC (286-02) | Tampering, supply chain | high | accept | CLOSED (accepted) | Same diff: no dependency file changed. |
| T-286-SC (286-03) | Tampering, supply chain | high | accept | CLOSED (accepted) | Same diff: no dependency file changed. |
| T-286-SC (286-04) | Tampering, supply chain | high | accept | CLOSED (accepted) | Same diff: no dependency file changed. |
| (focus) `withViewerAum` per viewer | Info disclosure | high | verification focus | CLOSED | The TS reader (`src/lib/factsheet/trade-stats.ts`) parses only counts, ratios, `win_rate`, `trade_mix` counts and the five `DOLLAR_KEYS` into `tradeStats.dollars`; `avg_winning_trade`, `avg_losing_trade`, `total_volume_usd` and every `total_notional` are never read into the payload. All three renderers apply it (`factsheet/[id]/v2/page.tsx`, `factsheet/[id]/tearsheet/page.tsx`, `factsheet-share/[token]/page.tsx` with `false`). |

Counting note: 17 distinct threat IDs (T-286-01 to T-286-17), four per-plan `T-286-SC` rows and one
verification-focus row (`withViewerAum`, from the request): 22 line items, all CLOSED.

## Unregistered flags and warnings

Executor "Threat Flags" sections in the four SUMMARYs all read "None" and each maps to a register ID; the new
`position_metrics_error` codes `KEY_SHARING_PROBE_FAILED` and `TRADE_PANELS_COMPUTE_FAILED` are fixed strings
(T-286-12). The TS side reads only the booleans `position_metrics_failed` and `panel_inverse_leg_unsupported`
(`composite-read-path.ts`, strict `=== true`); `position_metrics_error` never travels.

| ID | Severity | Status | Finding |
|----|----------|--------|---------|
| UF-1 | low | OPEN, non-blocking (below the `block_on` threshold) | Tracked text carries an absolute home path: `.planning/phases/286-writers-the-analytics-service-writes-trade-metrics-and-exposure/286-PATTERNS.md:349` ("All paths under" followed by an absolute path rooted in a developer home directory). The repo rule is no home paths in tracked text, and `.planning/` is tracked in a public repo (older phases redact it to `/Users/<user>/`; main carries no such occurrence). Remedy: replace that one prefix with `<repo>/` before the records PR. Not a source file and not a ship-branch change, since a ship branch changes nothing under `.planning`. |

Checked and clean in the tracked diff (`git diff main..HEAD`): no PROD project ref (the 20-character ref
appears only in four pre-existing files outside the diff), no UUIDs, no hosted URLs, no keys or bearer strings, no
exploit request shapes (the only PostgREST mentions are test-harness and error-class prose; the anon-read class is
named in prose with no query shape), and the fixture dollar figures in the test file are synthetic.

## Verdict

**SECURED.** 22 of 22 line items closed, `threats_open: 0`. One non-blocking low-severity warning (UF-1), to be
fixed by editing one line in `286-PATTERNS.md` before the planning records are merged.
