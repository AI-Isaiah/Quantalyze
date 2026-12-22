---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 11
subsystem: analytics-service MT5 key-mode derive and allocator compose
tags: [fx, eur, btc, mt5, allocator, key-terminals, nav-marks, python]
status: complete

requires:
  - plan: 291-07
    provides: the derive's one price read per unit and price_live_balance_stamped at the anchor
  - plan: 291-10
    provides: EUR nav marks with price_day as the fixing's own date
provides:
  - "key_inputs.native_terminal {unit, level_native, rate_usd, rate_day}, present-only, native MT5 keys"
  - "allocator_equity_compose: NativeTerminal, read_native_terminal, compose_allocator_equity(..., native_terminal_by_key=)"
  - "key_terminals[].native_unit / native_level / rate_usd / rate_day, behind level_usd == native_level x rate_usd"
  - "nav_marks.StoredMark.price_day"
affects: [291-12, 291-14]
requirements-completed: [FX-02]

actuals:
  tokens: 9075           # chars/4 over the realized diff (36300 chars)
  tasks: 2
  commits: 4             # MEASURED: git rev-list --count ${PLAN_HEAD_BEFORE}..HEAD, before this SUMMARY's own commit
plan_head_before: 9444b40eae9d0b0f55e07b306980d6f7bc70c01b
plan_head_after: 28020037fa79c2d823d6ce4e43a1fe79eff193b4
completed: 2026-12-22
duration: not timed

key-files:
  created:
    - analytics-service/tests/test_fx02_mixed_book_oracle.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/services/allocator_equity_compose.py
    - analytics-service/services/nav_marks.py
    - analytics-service/tests/test_allocator_equity_terminals.py
    - analytics-service/tests/test_derive_allocator_equity_job.py
    - analytics-service/tests/test_nav_marks_derive_apply.py
    - analytics-service/tests/test_nav_mark_before_refusal.py
    - analytics-service/tests/conftest.py

key-decisions:
  - "native_terminal is written only for a native MT5 key (_native_key_usd) with a priced anchor. A key that switched from USDT into a coin has a USD anchor and gets none."
  - "The arm is read off the final _anchor_mark: a stored mark states nav_native, nav_usd / nav_native and its price_day; otherwise the derive's own live price."
  - "The compose copies the four fields only when level times rate reproduces the dollar level; otherwise the terminal keeps its five fields and one counts-only warning."
---

# Phase 291 Plan 11: native terminal fields and the mixed-book oracle Summary

A EUR or BTC MT5 key's terminal now states its native level, the rate that priced it and that
rate's day. A USD + BTC + EUR book sums by hand to 214,000.

**This plan is PR-B and is HELD until 155.2 passes (P-12).** Nothing was pushed and no PR was
opened. It changes the stored bytes of a BTC key's `key_inputs` row and `key_terminals` entry
(one field added, four fields added), as R-2 intends.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 RED | 9ec2c3561 | test(291-11): add failing arms for a native key's terminal level and rate |
| 1 GREEN | 549e8b608 | feat(291-11): a native key's terminal states its level and the rate it was priced at |
| 2 | 547ff121d | test(291-11): a USD, BTC and EUR book sums by hand to 214,000 |
| follow-up | 28020037f | test(291-11): pin that a BTC derive's own stored mark states its close day |

## Results

All Python runs: the shared venv, from `analytics-service/`, `-p no:cacheprovider`, under the
shared heavy lock.

- `node scripts/verify-plan-anchors.mjs` on 291-11-PLAN.md: `claims: 11 checked`,
  `OK: 1 plan file(s), no stale claims.`
- Step 0 baseline, the plan's three files: `231 passed, 1 warning in 12.72s`
- Task 1 RED (terminals file and the two seed files): `23 failed, 97 passed`
- Task 1 verify (the plan's five files): first `2 failed, 468 passed` (the two BTC
  byte-identity pins, which the new field moves by design), then `470 passed, 4 warnings`
- 230 related files (every test file naming a changed module or a compose helper, plus those
  that glob `services/`), `-n 2`: first run `6 failed, 10427 passed, 60 skipped, 7 xfailed`
  (a real defect, deviation 2). After the fix, with the oracle:
  `10434 passed, 60 skipped, 7 xfailed, 852 warnings in 308.97s`
- The same set again at 547ff121d (the final source tree):
  `10434 passed, 60 skipped, 7 xfailed, 852 warnings in 302.55s`
- 28020037f adds one test arm and no source change; the terminals file and the oracle after it:
  `68 passed, 1 warning in 12.72s`
- mypy strict, the plan's command (cache outside the tree): one error in `read_native_terminal`
  on the first run, fixed; then `Success: no issues found in 155 source files`
- After that type fix and a one-line move, seven files (the plan's five, the price-read census,
  the parity purity test): `487 passed, 4 warnings in 17.58s`
- Vitest, the 20 files that read the changed Python sources: `Test Files 20 passed (20)`,
  `Tests 1056 passed (1056)`, run again on the final source tree with the same result
- Oracle alone: `1 passed`
- Full pytest suite: not run locally; left to CI on the PR.
- No lint step: CI runs no Python linter.

Acceptance counts: `native_terminal_by_key` in non-comment lines of the compose 3;
`native_terminal` in non-comment lines of `job_worker.py` 15; `214000` in the oracle 3.

## BTC and USD bytes

- The shipped BTC `key_inputs` pins (`test_key_mode_btc_payload_is_byte_identical`) still
  compare every other field exactly against the literals recorded at 291-07's base; the new
  `native_terminal` is popped and compared against its own hand literals
  (1.1 x 66000 = 72600, 1.08 x 64000 = 69120).
- A USD key writes no `native_terminal` and its terminal keeps 289's five fields, for a USD
  MT5 derive and for 289's OKX arm.

## PROOF-01 records

Each record: a byte copy outside the repo, one edit, a check that the edit applied, the run,
restore with `shutil.copyfile`, `filecmp.cmp(shallow=False)` (all twelve: byte-identical), the
run again. `git status --short` was empty after the first eleven. Command:
`lockf -k /tmp/quantalyze-heavy.lock <venv python> -m pytest <file> [-k <test>] -q -p no:cacheprovider --tb=short`.
`T` = `tests/test_allocator_equity_terminals.py`, `O` = `tests/test_fx02_mixed_book_oracle.py`.

**N11-A** (the identity check bypassed: `if True or math.isclose(`), `T`
`test_native_terminal_that_disagrees_is_dropped`

```
RED   E   AssertionError: assert {'api_key_id'...through', ...} == {'api_key_id'...'reading_day'}
      E     Extra items in the left set:  'rate_usd'
      1 failed, 65 deselected, 1 warning in 11.64s
GREEN 1 passed, 65 deselected, 1 warning in 10.69s
```

**N11-B** (`native_terminal` also written for every priced USD anchor), `T`
`test_a_usd_key_writes_no_native_terminal` and 289's
`test_okx_key_terminal_is_the_curve_last_point_and_the_stored_mark`

```
RED   E   At index 0 diff: {... 'basis': 'account_equity', 'native_unit': 'USD', 'native_level': 1194.42, 'rate_usd': 1.0, 'rate_day': '2026-12-20'} != {... 'basis': 'account_equity'}
      2 failed, 64 deselected, 1 warning in 10.98s
GREEN 2 passed, 64 deselected, 1 warning in 10.34s
```

**N11-C** (the rate inverted in `price_live_balance_stamped`, every unit), `O`

```
RED   E   assert 146296.2962962963 == 214000.0 ± 1.0e-06
      1 failed, 1 warning in 10.35s
GREEN 1 passed, 1 warning in 10.05s
```

**N11-C2** (the rate inverted for EUR only), `O`

```
RED   E   assert 206296.2962962963 == 214000.0 ± 1.0e-06
      1 failed, 1 warning in 10.11s
GREEN 1 passed, 1 warning in 10.06s
```

**N11-D** (the derive prices the EUR anchor with the BTC series), `O`

```
RED   E   assert 3000160000.0 == 214000.0 ± 1.0e-06
      1 failed, 1 warning in 11.48s
GREEN 1 passed, 1 warning in 10.84s
```

**N11-E** (`rate_day` from the mark's `mark_day`), `T`
`test_a_eur_keys_stored_mark_anchor_states_the_marks_own_rate_day`

```
RED   E   AssertionError: assert {'unit': 'EUR... '2026-12-20'} == {'unit': 'EUR... '2026-12-18'}
      1 failed, 65 deselected, 1 warning in 11.52s
GREEN 1 passed, 65 deselected, 1 warning in 10.47s
```

**N11-F** (the departed-key read site removed), `T`
`test_a_departed_keys_terminal_carries_its_native_fields`

```
RED   E   KeyError: 'rate_usd'
      1 failed, 65 deselected, 1 warning in 10.33s
GREEN 1 passed, 65 deselected, 1 warning in 10.86s
```

**N11-G** (a malformed row not counted), `T`
`test_the_compose_job_counts_a_malformed_native_terminal`

```
RED   E   AssertionError: assert [] == ['derive_allo...ative fields']
      1 failed, 65 deselected, 1 warning in 13.52s
GREEN 1 passed, 65 deselected, 1 warning in 11.84s
```

**N11-H** (the reader's finite-and-positive check removed), `T` `test_a_malformed_stored_native_terminal_reads_as_absent`

```
RED   E   AssertionError: assert NativeTerminal(unit='EUR', level_native=nan, rate_usd=1.08, rate_day='2026-12-18') is None
      3 failed, 12 passed, 51 deselected, 1 warning in 11.41s
GREEN 15 passed, 51 deselected, 1 warning in 10.50s
```

**N11-I** (the `_native_key_usd` gate removed), `tests/test_unit_switch_founder_pin.py`
`test_founder_shape_key_derive_is_unchanged`

```
RED   E   KeyError: 'native_unit'
      1 failed, 2 deselected, 1 warning in 11.54s
GREEN 1 passed, 2 deselected, 1 warning in 11.94s
```

**N11-J** (`price_day` not parsed off the stored row), `T` the stored-mark arm

```
RED   E   AssertionError: assert None == {'unit': 'EUR', 'level_native': 50400.0, 'rate_usd': 1.08 ± 1.0e-12, 'rate_day': '2026-12-18'}
      1 failed, 65 deselected, 1 warning in 11.03s
GREEN 1 passed, 65 deselected, 1 warning in 12.01s
```

**N11-K** (`price_day` not parsed, against the unseeded BTC derive), `T`
`test_a_btc_derive_that_stores_the_days_mark_anchors_on_it_with_its_close_day`

```
RED   E   AssertionError: assert None == {'unit': 'BTC', 'level_native': 1.2, 'rate_usd': 61950.0 ± 1.0e-09, 'rate_day': '2026-12-20'}
      1 failed, 66 deselected, 1 warning in 11.80s
GREEN 1 passed, 66 deselected, 1 warning in 11.29s
```

## Skipped and expected-failure tests (JUnit report of the run at 547ff121d)

None was added or changed by this plan. 60 skips:

- `test_compute_jobs_fencing`, `test Supabase project not configured (local dev)` (25):
  `test_claim_stamps_claim_token`, `test_claim_one_decoy_foreign_row_live`,
  `test_mark_compute_job_failed_writes_error_kind`, `test_reclaim_invalidates_claim_token`,
  `test_defer_compute_job_token_fence`, `test_defer_compute_job_null_token_backcompat`,
  `test_mark_done_without_token_raises_strict`,
  `test_concurrent_claim_disjoint_under_skip_locked`,
  `test_mark_done_unexpected_status_raises` (`failed_retry`, `failed_final`,
  `done_pending_children`), `test_mark_done_idempotent_on_already_done`,
  `test_mark_failed_on_done_raises`, `test_reclaim_per_kind_override_invalidates_claim_token`,
  `test_claim_includes_failed_retry_when_backoff_elapsed`,
  `test_failed_retry_with_future_next_attempt_at_not_claimed`,
  `test_throttle_probe_counts_failed_retry_normal_priority`,
  `test_claim_dedupes_two_failed_retry_sharing_allocator`,
  `test_claim_tie_breaks_on_id_when_next_attempt_at_ties`,
  `test_intro_snapshot_carve_out_allows_co_claim_for_same_strategy`,
  `test_non_intro_snapshot_kind_still_dedupes_on_strategy_id`,
  `test_low_priority_claimed_when_high_normal_backlog_empty`,
  `test_low_priority_throttled_when_normal_backlog_present`,
  `test_advance_sync_cursor_fence_owned_orphan_backcompat`,
  `test_advance_sync_cursor_monotonic_guard_no_regress`
- `test_compute_jobs_fencing`, booked `P1 TODO` flaky `httpx.ReadTimeout` (3):
  `test_late_mark_done_with_stale_token_raises_serialization_failure`,
  `test_late_mark_failed_with_stale_token_raises_serialization_failure`,
  `test_late_mark_done_after_w2_completed_raises_serialization_failure`
- `test_sync_trades_enqueue_failure_bridge_live`, `local-stack lane not configured` (10):
  `test_nothing_published_ends_failed_with_the_retries_exhausted_sentence`,
  `test_published_complete_with_warnings_keeps_status_and_warned_flag`,
  `test_published_complete_stays_complete`,
  `test_computing_with_figures_keeps_them_and_resolves_to_complete`,
  `test_nothing_published_on_a_first_attempt_retries_and_reads_computing`,
  `test_a_failed_row_with_old_figures_is_not_published_and_ends_failed`,
  `test_a_row_published_between_the_read_and_the_write_is_not_overwritten`,
  `test_reread_failure_after_a_zero_row_write_keeps_the_published_row`,
  `test_a_clean_sync_removes_a_stored_refusal_key_and_keeps_the_rest`,
  `test_a_refused_first_sync_creates_a_row_carrying_only_the_refusal_key`
- `test_compute_job_metadata_merge_live`, `LANE_DB_URL unset` (3):
  `test_marker_holds_the_lock_and_the_blocked_retraction_keeps_the_marker`,
  `test_retraction_holds_the_lock_and_the_blocked_marker_keeps_the_retraction`,
  `test_control_read_then_replace_loses_the_marker`
- `test_compute_job_metadata_merge_live`, `local-stack lane not configured` (2):
  `test_postgrest_answers_the_shapes_the_callers_rely_on`,
  `test_the_seed_hold_reader_and_clear_answer_on_postgrest`
- `test_flow_price_store_live`, `local-stack lane not configured` (3):
  `test_flow_price_store_live_list_upsert_keeps_the_first_price`,
  `test_flow_price_store_live_in_read_returns_the_chunk`,
  `test_flow_price_store_live_service_role_cannot_update`
- `test_nav_marks_writer_live`, `local-stack lane not configured` (2):
  `test_write_nav_mark_inserts_then_keeps_the_first_row`,
  `test_service_role_cannot_update_a_stored_mark`
- `test_persist_csv_daily_returns_live`, `LANE_DB_URL` or the lane's Supabase values unset (6):
  `test_anon_denied_select_on_csv_daily_returns`, `test_single_row_csv_terminal_state`,
  `test_all_zero_returns_nan_safe`, `test_nan_inf_returns_clean_failure`,
  `test_the_benchmark_leg_is_stubbed_so_no_non_lane_client_is_built`, `test_no_redundant_index`
- `test_refresh_snapshot_restore_live`, `LANE_DB_URL unset` (2):
  `test_a_final_hop2_failure_restores_hop1_writes_on_real_sql`,
  `test_a_retracted_marker_leaves_the_overwritten_state_in_place`
- `test_sync_trades_preserves_fills`, `LANE_DB_URL unset` (2):
  `test_phase1_sync_trades_preserves_raw_fills`,
  `test_phase1_sync_trades_replaces_prior_summaries`
- `test_job_worker`, `LANE_DB_URL unset` (1): `test_anon_role_denied_select_is_fill_rows`
- `test_mt5_validate`, empty parameter set (1):
  `test_each_measured_login_rejection_classifies_as_recorded[NOTSET]`

7 expected failures, all `test_seedhold_bound`
`test_a_run_that_loses_all_three_writes_leaves_no_record`, the booked residual
`[273-SEEDHOLD-TRIPLE-FAULT]`: `binance-set`, `okx-set`, `okx-first`, `bybit-set`,
`bybit-first`, `deribit-set`, `deribit-first`.

## Deviations from Plan

**1. [Rule 3 - Blocking] `StoredMark` carried no `price_day`.** The plan's stored-mark arm needs
it. `nav_marks.py`: `price_day` added to the select list, to `StoredMark` (defaulted, last) and
to the parse. No migration: the column exists since 20261029120000. Two seeded-mark fixtures
gained the column (the fake table returns exactly the selected columns), and conftest's writer
double now passes it. Commit 549e8b608 (the two seed fixtures: 9ec2c3561).

**2. [Rule 1 - Bug] My first gate raised on a switched OKX key.** Those keys fill the same
`_native_usd_inputs` with no `native_unit`, so 6 shipped tests failed with `KeyError`. Fixed by
gating on `_native_key_usd` before the commit. N11-I pins it.

**3. Arms and neuters beyond the plan's list:** the live-anchor arm uses equity 50500 over a
balance of 50000 and a last deal day whose rate (1.07) is not the latest one (1.08), so the
realized terminal and the live anchor differ; plus stored-mark (seeded EUR and unseeded BTC), USD-key,
departed-key, malformed-reader and malformed-count arms, and neuters N11-E to N11-K.

## Plan claims that did not hold

- "stored-mark anchor: ... `rate_day: price_day`": the stored mark as read had no `price_day`
  (deviation 1). `files_modified` also omits `nav_marks.py`, `conftest.py` and three test files.
- "used at the three read sites": two are used. A stitch source's key never holds a terminal of
  its own, so a read there would fill an entry nothing looks up.
- N11-C: "the EUR terminal reads 46296.29..., the sum 206296.29..." holds only when EUR alone is
  inverted (N11-C2). Inverting the function as written also inverts BTC, whose key then falls
  under the dust floor, and the sum reads 146296.30 (N11-C).

## TDD Gate Compliance

Task 1: `test` then `feat`. `gsd-tools check tdd-red-evidence` on a pytest JUnit report returned
`RED_EVIDENCE_OK` / `target_test_failed` for `test_a_eur_keys_live_anchor_reaches_its_terminal`
(it failed on `native_terminal` being None; the derive itself succeeded). The tracer's verify
was re-run after the implementation and passed before Task 2. Task 2 is a `test` commit only and
was green on arrival, as the plan says; N11-C, N11-C2 and N11-D are its RED.

## For 291-12

- `_admit_eur` callers added here, which must go with it: `tests/test_allocator_equity_terminals.py`
  (one import, two calls; the BTC arms need none) and `tests/test_fx02_mixed_book_oracle.py` (one import, one call).
  Still calling it from before: `test_derive_allocator_equity_job.py`, `test_nav_marks_reads.py`;
  `test_allocator_positions_non_ccxt.py` has its own helper.
- Both new users also import `_EUR_FIXINGS`, `_EUR_NOW` or `_eur_fixings_reader` from
  `test_derive_allocator_equity_job`; those stay.

## For 291-14

A stored-mark anchor's `rate_usd` is `nav_usd / nav_native`, so it can differ from the stored
fixing in the last float digit. `rate_day` is the price's own day, which for EUR can be days
before the valuation day.

## Known limits

- By reading the code, no test: when a book's curve ends on the day an unpriced native key was
  last priced (for example a single-key book), that key holds a terminal with no native fields,
  because its derive wrote no anchor. It prints in 289's form.
- The stale-mark carry reaches the same stored-mark branch; no arm drives it on its own.
- The oracle's three derives run with conftest's mark-writer double and read no stored mark
  back, so both native legs take the live-anchor arm there. The stored-mark arm is pinned apart,
  by the seeded EUR arm and the unseeded BTC arm.
- No PROD reading was taken. PROD holds no EUR account, and the two BTC keys' real terminals
  have not been observed with these fields.

## Known Stubs

None.

## Self-Check: PASSED

The new oracle file, the changed modules and this summary exist; commits 9ec2c3561, 549e8b608,
547ff121d and 28020037f are ancestors of HEAD.
