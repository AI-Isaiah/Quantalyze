---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
fixed_at: 2026-12-06T13:20:00Z
review_path: .planning/phases/265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed/265-REVIEW.md
iteration: 1
findings_in_scope: 2
fixed: 2
skipped: 0
status: all_fixed
---

# Phase 265: Code Review Fix Report (round 1)

**Fixed at:** 2026-12-06
**Source review:** 265-REVIEW.md
**Iteration:** 1
**Verification ran in:** the phase worktree `quantalyze-265` (branch `gsd/phase-265-carriedmediums`), the real checkout the caller named. No extra fixer worktree was created and nothing touched the main checkout. No database, no Docker.

**Summary:**
- Findings in scope: 2 (WR-01, SFH-01). WR-02 was resolved by measurement in the orchestrator disposition (PROD: 0 rows) and no code was changed for it. IN-* and L-* are recorded in REVIEW.md only.
- Fixed: 2
- Skipped: 0

## Fixed Issues

### WR-01: `phase2_error` stored raw exception text on the anon-readable flags

**Status:** fixed: requires human verification (the stored value is now the class name; the semantic choice, an admin card reading a class name instead of free text, is the founder's call. The review's own fix section proposed exactly this.)
**Files modified:** `analytics-service/services/job_worker.py`, `analytics-service/tests/test_sync_trades_store_truth.py`, `analytics-service/tests/test_job_worker.py`, `analytics-service/tests/test_nullanchor_bound.py`
**Applied fix:** both Phase-2 arms in `run_sync_trades_job` (the fills-read `except Exception as e` and the persist-failure `except Exception as exc`) now set `phase2_error_message = type(e).__name__`. Both already log the full text in the operator-log line directly above, so the detail is kept there and nothing new is logged. The third assignment (`re-read bound write failed (<class>)`) was already class-only and is untouched.

Tests: `TestPhase2ErrorCarriesNoVenueText` in `test_sync_trades_store_truth.py`.
- `test_a_failed_fills_read_stores_no_symbol_or_venue_text`: the real handler, the fills read raises `BinancePerSymbolFetchError(["ZQXM265USDT"], RuntimeError("binance GET /fapi?symbol=ZQXN265USDT 418"))`; asserts `phase2_error == "BinancePerSymbolFetchError"`, no planted string anywhere in the upserted flags, and the symbol still present in the operator log.
- `test_a_failed_fills_persist_stores_no_row_text`: the trades upsert raises with a symbol in the text; asserts `phase2_error == "RuntimeError"` and no planted string.
- Test helpers gained `raw_exc` (`_run_job`) and `trades_upsert_error` (`_make_supabase`), both default off.

Two existing assertions pinned the old raw text and were updated to the class name: `test_job_worker.py` (`"502" in phase2_error` -> `== "RuntimeError"`) and `test_nullanchor_bound.py` (`"read budget passed" in phase2_error` -> `== "BybitTradeWindowIncomplete"`). Note for the founder: the Bybit read-budget message was static and symbol-free, so its text could have stayed, but the finding's fix is the class name at both arms and a per-exception allow-list would be a new abstraction. The operator log still carries the static text.

**RED on the current code (before the fix), verbatim:**
```
FAILED tests/test_sync_trades_store_truth.py::TestPhase2ErrorCarriesNoVenueText::test_a_failed_fills_read_stores_no_symbol_or_venue_text
FAILED tests/test_sync_trades_store_truth.py::TestPhase2ErrorCarriesNoVenueText::test_a_failed_fills_persist_stores_no_row_text
2 failed, 41 deselected
E  assert "Binance per-...265USDT 418')" == 'BinancePerSymbolFetchError'
E    + Binance per-symbol fetch failed for ALL 1 symbols (e.g. ZQXM265USDT); first error: RuntimeError('binance GET /fapi?symbol=ZQXN265USDT 418')
E  assert 'duplicate ke...(ZQXO265USDT)' == 'RuntimeError'
E    + duplicate key ... (symbol)=(ZQXO265USDT)
```
**GREEN after the fix:** `pytest tests/test_sync_trades_store_truth.py tests/test_job_worker.py tests/test_nullanchor_bound.py tests/test_binancefills_cursor.py tests/test_binancefills_e2e.py` -> `359 passed, 1 skipped`.

### SFH-01: the single-key options stamp erased the MTM degrade cause

**Status:** fixed: requires human verification (UI copy and tone choice; the withhold is unchanged and pinned)
**Files modified:** `analytics-service/services/job_worker.py`, `analytics-service/services/analytics_runner.py`, `src/lib/factsheet/types.ts`, `src/lib/factsheet/composite-read-path.ts`, `src/lib/factsheet/fetch-and-build-payload.ts`, `src/app/factsheet/[id]/v2/basis-context.tsx`, `src/app/factsheet/[id]/v2/FactsheetView.tsx`, and the tests `analytics-service/tests/test_mtm_single_key.py`, `analytics-service/tests/test_csv_analytics_runner.py`, `analytics-service/tests/test_stitch_composite_job.py`, `src/lib/factsheet/composite-read-path.test.ts`, `src/lib/factsheet/headline-basis.test.ts`, `src/app/factsheet/[id]/v2/basis-context.test.tsx`
**Applied fix:**
- `run_derive_broker_dailies_job`: inside `if mtm_attempted:`, when `mtm_gated_reason is not None`, the prestamp also carries `mtm_degrade_reason = <that closed-vocabulary constant>`. `mtm_gated_reason` stays `unsmoothed_options_book` on every attempted pass, so Phase 252's strict-equality withhold is untouched. The WARNING stays.
- `run_csv_strategy_analytics`: carries `mtm_degrade_reason` present-only and non-promoting beside `mtm_gated_reason`, under the same `not _was_composite` exclusion. `DataQualityFlags` TypedDict gained the key.
- `run_stitch_composite_job`: pops `mtm_degrade_reason` from the merged flags unconditionally. The stitch merges the stored flags, so without this a stale single-key cause would sit beside a composite's own `mtm_gated_reason` and the factsheet would prefer it. This one line is beyond the finding's literal text; it is the composite counterpart of the `_was_composite` exclusion and has its own test.
- TypeScript: `mtmGate` gained present-only `degradeReason` (built by `singleKeyBasisOpts` from `mtm_degrade_reason`, strict string coercion). `mtmDisabledReasonCopy(reason, degradeReason?)` and `mtmReasonTone(reason, degradeReason?)` switch on `degradeReason ?? reason`. `FactsheetView` passes `mtmGate.degradeReason`. The `unsmoothed_options_book` gate reason, and the `FactsheetView` check on it that decides whether the smoothed line shows, are unchanged. The "CORRECTED 2026-12-06" note in `basis-context.tsx` was reworded to say the cause is kept in `mtm_degrade_reason` and preferred by the copy and tone.

Tests (all new or extended; neutered or run on the old code first):
- `test_mtm_single_key.py`: `_assert_options_reason_overrides` (used by every degrade arm: coverage, anchor race, option row field, timeout, compute ValueError, smoothed arms) now also asserts `data_quality_flags["mtm_degrade_reason"] == <degrade constant>`; the success arm asserts the key is absent; the SC-4 degraded parity test pops it. The withhold assert (`mtm_gated_reason == MTM_REASON_OPTIONS`) is in the same helper, so each arm pins both.
- `test_csv_analytics_runner.py`: `test_mtm_degrade_reason_survives_finalizer_single_key`, `test_mtm_degrade_reason_dropped_on_composite_to_single`.
- `test_stitch_composite_job.py`: `test_a_stitch_drops_a_stale_single_key_mtm_degrade_reason`.
- `composite-read-path.test.ts`: the gate carries `degradeReason`, is byte-identical without one, ignores a non-string.
- `basis-context.test.tsx` Test 6c: copy and tone prefer the degrade cause (timeout and anchor race read transient again; coverage and row-field stay steady; no cause keeps the options copy and a steady tone).
- `headline-basis.test.ts`: the withhold pin. A row carrying `mtm_gated_reason: unsmoothed_options_book` plus any degrade cause is still `withheld / options_cash_wallet`, and a degrade key alone never withholds. This passes on the old code by design: it is a pin, not a RED gate.

**RED on the current code (before the fix), verbatim:**
```
FAILED tests/test_mtm_single_key.py::test_structural_mtm_failure_degrades_with_reason
FAILED tests/test_mtm_single_key.py::test_inception_reconciliation_on_mtm_stamps_anchor_race
FAILED tests/test_mtm_single_key.py::test_non_inception_structural_mtm_failure_keeps_coverage_reason
FAILED tests/test_mtm_single_key.py::test_missing_option_row_field_on_mtm_stamps_its_own_reason
FAILED tests/test_mtm_single_key.py::test_degraded_mtm_persists_null_and_reason
FAILED tests/test_mtm_single_key.py::test_sc4_cash_parity_mtm_degraded
FAILED tests/test_mtm_single_key.py::test_mtm_compute_valueerror_degrades
FAILED tests/test_mtm_single_key.py::test_mtm_second_pass_timeout_degrades_loud_not_failed_final
FAILED tests/test_mtm_single_key.py::test_single_key_derive_helper_valueerror_degrades_and_heals
FAILED tests/test_mtm_single_key.py::test_smoothed_persisted_when_mtm_degrades
FAILED tests/test_mtm_single_key.py::test_smoothed_third_pass_insufficient_budget_skips_cash_ships
FAILED tests/test_csv_analytics_runner.py::test_mtm_degrade_reason_survives_finalizer_single_key
FAILED tests/test_stitch_composite_job.py::test_a_stitch_drops_a_stale_single_key_mtm_degrade_reason
13 failed, 282 passed

 × Test 6c — 265 SFH-01: a persisted degrade cause wins the copy and the tone over the options reason
   AssertionError: expected 'Mark-to-market unavailable: this stra…' to be 'Mark-to-market temporarily unavailabl…'
 × 265 SFH-01: a persisted degrade cause rides the gate as `degradeReason`, and the options reason stays the gate reason
   AssertionError: expected { available: false, …(1) } to deeply equal { available: false, …(2) }
```
`test_mtm_degrade_reason_dropped_on_composite_to_single` passes on the old code (the key is simply never carried), so its bite was proven by a neuter after the fix: with `and not _was_composite` removed from the degrade carry in `analytics_runner.py` (byte backup, `cp` + `cmp` to restore) it went `1 failed, 1 passed`; restored, `2 passed`.

**GREEN after the fix:** `pytest tests/test_mtm_single_key.py tests/test_csv_analytics_runner.py tests/test_stitch_composite_job.py` -> `295 passed`. `npx vitest run src/lib/factsheet src/app/factsheet src/__tests__/options-cash-wallet-withhold.census.test.ts src/lib/queries.options-withhold.test.ts` -> `4169 passed, 2 failed`; the two failures are `src/lib/factsheet/compute.conventions.test.ts` fixtures B and C (frozen snapshot mismatch). That file and `compute.ts` are not touched by this round and the snapshot is of numeric output, so it is recorded as a pre-existing, unattributed failure (not measured on a clean tree: no stash or checkout is allowed here). `npm run typecheck` clean. `mypy` on `job_worker.py` and `analytics_runner.py` clean.

## Not fixed

- **WR-02:** no code change, by the orchestrator's disposition (PROD measured 0 rows on 2026-12-06 and every writer now stores counts only).
- IN-01 to IN-06 and L-1 to L-9 are LOW/INFO and stay in REVIEW.md per the TODOS rule.
- `mypy tests/test_sync_trades_store_truth.py` reports one error on its pre-existing `from services.job_worker import Mt5Session` import (line 121, not edited here); CI's mypy scope is the service code.

---

_Fixed: 2026-12-06_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
