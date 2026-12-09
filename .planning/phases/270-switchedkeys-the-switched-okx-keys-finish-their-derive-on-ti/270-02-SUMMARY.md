---
phase: 270-switchedkeys-the-switched-okx-keys-finish-their-derive-on-ti
plan: 02
subsystem: analytics-service / switched OKX derive (tests only)
tags: [okx, unit-switch, late-close, DEBT-03, PROOF-01]
requires: [270-01]
provides:
  - "boundary arms pinning every CONTEXT-locked edge of the late-close fix (anchor, empty store, writer failure and bound, fence, payload, no marker, sentinel, constants, queue model vs baseline.sql)"
  - "PROOF-01 record: N0b and N1-N24 each seen RED under its own node id, restored byte-for-byte, seen GREEN"
affects: [270-03]
key-files:
  created: []
  modified:
    - analytics-service/tests/test_okx_switched_late_close.py
key-decisions:
  - "No production code changed; all neuters temporary and restored by cp + silent cmp"
requirements-completed: [DEBT-03]
status: complete
actuals:
  tokens: 5900
  tasks: 2
  commits: 3
plan_head_before: 181737d0a391461049948f6917e62d5f9d8983cf
plan_head_after: 2d69496d71ada45231d7241405001298735a2a56
completed: 2026-12-09
---

# Phase 270 Plan 02: boundary arms and the PROOF-01 record Summary

**Every boundary CONTEXT locks around the late-close fix is an arm that passes on the fixed code (nine named arms, eleven cases, plus one extra transfer arm), and each arm family was shown RED on pre-fix code or a neutered copy under its own node id; one planned neuter (N24 as specified) did NOT bite and was re-targeted, recorded below.**

`actuals.tokens` is chars/4 over the realized diff (23,624 chars); the `estimate` of 85,000 was far above it because the plan wrote no production code and the proof runs add no repo bytes.

## Commits

| Commit | Message |
|---|---|
| 15fec4b63 | test(270-02): boundary arms (Task 1) |
| 9be1df04d | test(270-02): marker-in-log assertion first, two-run oracle extended to the stored key inputs |
| 2d69496d7 | test(270-02): a held transfer priced at the close the derive's own writer landed |

Task 1's sha is `15fec4b63`. Task 2 makes no commit (the neuters are never committed). The two follow-up commits are arm fixes found by the PROOF-01 runs (see N6 and N24).

## What was built (all in `analytics-service/tests/test_okx_switched_late_close.py`)

Nine arms, eleven cases: `test_anchor`, `test_empty_store`, `test_writer_fails[raises|times_out|programming_error]`, `test_lost_ownership`, `test_defer_failure_reraises`, `test_defer_payload`, `test_no_marker`, `test_sentinel_constants`, `test_queue_model_pins_baseline`. Plus one arm beyond the plan, `test_transfer_writer_lands` (see N24). The module docstring's PROOF-01 table lists N0b and N1-N24 with node ids. The log assertions use the real logger name `quantalyze.analytics.job_worker` (the plan text said `services.job_worker`; the module's `getLogger` call is the authority).

Results on the fixed code: new file + census `27 passed` (Task 1 command, before the extra arm); boundary set `11 passed, 6 deselected`; after the follow-up commits the file is `18 passed`, and the three-file verify command (`tests/test_okx_switched_late_close.py tests/test_okx_unit_switch_derive.py tests/test_benchmark_since_census.py`) reports `73 passed`.

## PROOF-01 record

All commands run from `analytics-service/`. Backups are in `$SCRATCH/` (`job_worker.fixed.py`, `job_worker.prefix.py`, `census.fixed.py`, `baseline.fixed.sql`). For each row: the neuter is applied from the fixed byte backup by one named edit (a script that asserts the old text occurs exactly once), the command is run, the target is restored with `cp $SCRATCH/<backup> <target>`, `cmp` prints nothing (exit 0), and the command is re-run. Unless stated, the command is `python3 -m pytest "<NODE>" -q -p no:cacheprovider --tb=short` (RED run) and the same without `--tb` (GREEN run). `T` = `tests/test_okx_switched_late_close.py`. RED lines are verbatim, cut only where marked `...`.

### N0b: pre-fix `job_worker.py`

The pre-fix copy was built with `git show dad1dbc81:analytics-service/services/job_worker.py > $SCRATCH/job_worker.prefix.py` (the parent of plan 01's Task 1 commit `815b28edd`). Its `shasum -a 256` is `6766a94e8b4ff14b318e991fa89eded91d095f6e9d2de78e72e544bb6bf99273`, equal to the value recorded in `270-01-SUMMARY.md`. It was copied over `services/job_worker.py` (fixed backup first); each NODE run alone.

| NODE | RED line | cmp | GREEN |
|---|---|---|---|
| `T::test_writer_lands[at_first_claim]` | `AssertionError: test_writer_lands[(0, 40, 0)]: status=failed_final attempts=3 at=2026-12-09T00:42:30+00:00 last_error='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: switch_anchor_unpriced)' claims=[('00:40:00', 'failed'), ('00:40:30', 'failed'), ('00:42:30', 'failed')]` / `assert 'failed_final' == 'done'` | silent, exit 0 | `1 passed` |
| `T::test_transfer` | `AssertionError: test_transfer: status=failed_final attempts=1 at=2026-12-09T00:40:00+00:00 last_error='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: coin_segment_unpriced)' claims=[('00:40:00', 'failed')]` | silent | `1 passed` |
| `T::test_never_arrives` | `AssertionError: test_never_arrives: status=failed_final attempts=3 at=2026-12-09T00:42:30+00:00 last_error='...switch_anchor_unpriced)' ...` / `assert (3 == 22)` (no deferrals) | silent | `1 passed` |
| `T::test_late_close_strategy` | `AssertionError: test_late_close_strategy: status=failed_final attempts=3 at=2026-12-09T00:42:30+00:00 last_error='...switch_anchor_unpriced)' claims=[('00:40:00', 'failed'), ('00:40:30', 'failed'), ('00:42:30', 'failed')]` / `assert 'failed_final' == 'done'` (the strategy-mode DONE never happens, so the bridge assertions are never reached; N16 proves the bridge arm separately) | silent | `1 passed` |

N0 (`test_late_close` RED on pre-fix code) is in `270-01-SUMMARY.md`.

### N1 to N24

| id | edit | NODE | RED line (verbatim) | cmp | GREEN |
|---|---|---|---|---|---|
| N1 | branch disabled: `if latest_close_day not in closes_by_day:` becomes `if False and ...` | `T::test_late_close` | `AssertionError: test_late_close: the late close ended the night status=failed_final attempts=3 at=2026-12-09T00:42:30+00:00 last_error='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: switch_anchor_unpriced)' ... (expected done after deferrals)` | silent | `1 passed` |
| N2 | `_SWITCH_CLOSE_CUTOFF_AFTER_MIDNIGHT` = `timedelta(days=30)` | `T::test_never_arrives` | `AssertionError: drive: the 40-iteration cap was reached with the row pending at 2026-12-09T10:25:00+00:00 (attempts 0)` | silent | `1 passed` |
| N2 (same neuter) | same edit | `tests/test_okx_unit_switch_derive.py -k test_no_close_for_the_latest_completed_day_refuses_transient` | `assert (DispatchResult(outcome=<DispatchOutcome.DEFERRED: 'deferred'> ...) is not None and <DispatchOutc...D: 'deferred'> == <DispatchOutc...LED: 'failed'>` / `- failed` / `+ deferred`; summary `1 failed, 44 deselected` (1 test run) | silent | `1 passed, 44 deselected` |
| N3 | `await _land_latest_switch_close(...)` replaced with `pass` | `T::test_writer_lands[at_first_claim]` | `AssertionError: test_writer_lands[(0, 40, 0)]: status=failed_final attempts=3 at=2026-12-09T06:12:30+00:00 ... claims=[('00:40:00', 'deferred'), ('00:55:00', 'deferred'), ...` / `assert 'failed_final' == 'done'` (the plan expected "DEFERRED on claim 1"; with no writer the night defers to the cutoff and then fails, which the same assertion catches) | silent | `1 passed` |
| N4 | sentinel check moved below the `isinstance(_booked, str)` branch | `T::test_no_marker` | `AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx)', error_kind='permanent', trade_count=None)` / `assert <DispatchOutc...LED: 'failed'> == <DispatchOutc...D: 'deferred'>` | silent | `1 passed` |
| N5 | broad `except Exception` arm of `_land_latest_switch_close` deleted | `T::test_writer_fails[raises]` | `AssertionError: ('raises', DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='venue-msg-marker-270x7f3a9c', error_kind='unknown', trade_count=None))` / `assert <DispatchOutc...LED: 'failed'> == <DispatchOutc...D: 'deferred'>` | silent | `1 passed` |
| N6 (attempt 1) | WARNING logs `str(exc)` instead of `type(exc).__name__` | `T::test_writer_fails[raises]` | RED, but by the class-name assertion, not the marker one: `AssertionError: ('raises', 'BenchmarkCacheWriteError', [('INFO', 'derive_broker_dailies: nav mark stored ...` / `assert []` | silent | `1 passed` |
| N6 (attempt 2, after commit `9be1df04d` moved the marker-in-log assertion first) | same edit | `T::test_writer_fails[raises]` | `AssertionError: the exception text reached a log record` / `'venue-msg-marker-270x7f3a9c' is contained here:` / `r failed (venue-msg-marker-270x7f3a9c)` | silent | `1 passed` |
| N7 | rebind of `closes` / `closes_by_day` after the re-read replaced with `pass` | `T::test_writer_lands[at_first_claim]` | `AssertionError: the writer is awaited once per claim` / `assert 1 == 2` (the claim deferred, the second claim DONE) | silent | `1 passed` |
| N8 | new branch moved below the held-transfer loop, above `split_daily_pnl_at_switch` | `T::test_transfer` | `AssertionError: test_transfer: status=failed_final attempts=1 at=2026-12-09T00:40:00+00:00 last_error='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: coin_segment_unpriced)' claims=[('00:40:00', 'failed')]` | silent | `1 passed` |
| N9 | call-site check widened to also match `SWITCH_ANCHOR_UNPRICED` | `T::test_anchor` | `AssertionError: drive: the 40-iteration cap was reached with the row pending at 2026-12-09T10:25:00+00:00 (attempts 0)` (RED because every claim defers forever, so the arm's `drive` refuses; the plan expected "DEFERRED, not FAILED", the arm's first failing statement is the drive cap) | silent | `1 passed` |
| N10 | `_defer_lost_ownership(exc)` condition in `_defer_switch_close` replaced with `False` | `T::test_lost_ownership` | `AssertionError: DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='defer_compute_job: job ... preempted by watchdog reclaim', error_kind='unknown', trade_count=None)` / `assert <DispatchOutc...LED: 'failed'> == <DispatchOutc...D: 'deferred'>` | silent | `1 passed` |
| N11 | final re-raise in `_defer_switch_close` replaced with a DEFERRED return | `T::test_defer_failure_reraises` | `Failed: DID NOT RAISE <class 'RuntimeError'>` | silent | `1 passed` |
| N12 | empty-store return replaced with `stored_closes = <empty float64 Series>` (via a local `import pandas as _pd_neuter`, an alias that cannot shadow the module's `pd`) | `T::test_empty_store` | `AssertionError: DispatchResult(outcome=<DispatchOutcome.DEFERRED: 'deferred'> ...)` / `assert <DispatchOutc...D: 'deferred'> == <DispatchOutc...LED: 'failed'>` | silent | `1 passed` |
| N13 | the sentinel's literal `"switch_close_pending"` added to `_UNIT_SWITCH_TRANSIENT_TOKENS` (the symbol `_SWITCH_CLOSE_PENDING` is defined after that frozenset, so the literal is used; same effect) | `T::test_sentinel_constants` | `AssertionError: assert 'switch_close_pending' not in frozenset({'closes_read_failed', 'holdings_read_failed', 'marks_read_failed', 'stored_returns_read_failed', 'switch_anchor_unpriced', 'switch_close_pending'})` | silent | `1 passed` |
| N14 | the `("job_worker.py", "_land_latest_switch_close"): 1` row deleted from `tests/test_benchmark_since_census.py` (backup `$SCRATCH/census.fixed.py`) | command: `python3 -m pytest tests/test_benchmark_since_census.py -q -p no:cacheprovider --tb=short` | `AssertionError: the set of get_benchmark_returns callers that pass since= moved. unexpected=[(('job_worker.py', '_land_latest_switch_close'), 1)], missing=[]. ...` | silent | `10 passed` |
| N15 | `supabase/schema/baseline.sql`: `interval '30 seconds'` to `'31 seconds'` on the `WHEN v_attempts <= 1` line (backup `$SCRATCH/baseline.fixed.sql`) | `T::test_queue_model_pins_baseline` | `AssertionError: baseline.sql no longer contains the restated SQL text: "WHEN v_attempts <= 1 THEN v_next_attempt := now() + interval '30 seconds';"` | silent | `1 passed` |
| N16 | status-bridge condition replaced with `False` | `T::test_late_close_strategy` | `AssertionError: Expected mock to have been awaited once. Awaited 0 times.` | silent | `1 passed` |
| N17 | `asyncio.wait_for` removed, writer awaited directly | `T::test_writer_fails[times_out]` | `AssertionError: the claim took 5.01s; the writer bound did not cut a hang off` / `assert 5.010048459051177 < 2.0` | silent | `1 passed` |
| N18 | `_capture_read_failure(...)` call in `_land_latest_switch_close` deleted | `T::test_writer_fails[programming_error]` | `AssertionError: Expected 'mock' to have been called once. Called 0 times.` | silent | `1 passed` |
| N19 | `p_claim_token` entry deleted from the defer payload | `T::test_defer_payload` | `AssertionError: {'p_defer_seconds': 900, 'p_job_id': 'job-1', 'p_reason': 'switch_close_pending'}` / `Extra items in the right set:` / `'p_claim_token'` | silent | `1 passed` |
| N20 | `p_reason` value replaced with `"pending"` | `T::test_defer_payload` | `AssertionError: {'p_claim_token': 'tok-1', 'p_defer_seconds': 900, 'p_job_id': 'job-1', 'p_reason': 'pending'}` / `assert 'pending' == 'switch_close_pending'` | silent | `1 passed` |
| N21 | `_SWITCH_CLOSE_DEFER_SECONDS` = `10 * 60` | `T::test_sentinel_constants` | `assert 600 == 900` | silent | `1 passed` |
| N22 | `_SWITCH_CLOSE_WRITER_TIMEOUT_S` = `30.0` | `T::test_sentinel_constants` | `assert 30.0 == 60.0` | silent | `1 passed` |
| N23 | `_switch_close_cutoff` offset `timedelta(days=1)` to `timedelta(days=0)` | `T::test_sentinel_constants` | `assert datetime.datetime(2026, 12, 1, 6, 0, tzinfo=datetime.timezone.utc) == datetime.datetime(2026, 12, 2, 6, 0, tzinfo=datetime.timezone.utc)` | silent | `1 passed` |
| N24 (attempt 1, as specified) | after the re-read rebuild of `closes_by_day`, multiply `closes_by_day[latest_close_day]` by 1.001 | `T::test_writer_lands[at_first_claim]` | **DID NOT BITE**: exit 0, `1 passed` (and also `1 passed` on `T::test_transfer`) | silent | `1 passed` |
| N24 (attempt 2) | the same edit | `T::test_transfer_writer_lands` (new arm) | `assert -59809.74999999999 == -59750.0 ± 6.0e-05` / `Obtained: -59809.74999999999` / `Expected: -59750.0 ± 6.0e-05` | silent | `1 passed` |
| N24b | after the same rebuild, `closes = closes * 1.001` (the series the anchor reads) | `T::test_writer_lands[at_first_claim]` | `AssertionError: late rows differ from on-time rows` / `Differing items:` / `{'2026-11-23': 1.8465334257232892e-05} != {'2026-11-23': 1.8483786709501972e-05}` | silent | `1 passed` |

### The N24 non-bite, honestly

The plan's N24 (rescale `closes_by_day[latest_close_day]` on the late path, expect the two-run oracle on `test_writer_lands[at_first_claim]` to go RED) did **not** bite. Cause: `closes_by_day` only prices held transfers and coin bills dated on the latest day (the held-transfer loop and the splitter), and the founder bills carry none, so neither the csv rows nor the stored key inputs depend on it; the anchor reads the `closes` Series. `test_transfer` also stayed green because its DONE claim does not take the late path (its close is already stored). Actions, none of which loosens an arm:

1. The oracle was extended (as the plan's fallback instructs) to also compare the key's stored `key_inputs` payload with the on-time run's, dropping only the two instants that differ by construction (`anchor_asof`, the nav mark's `marked_at`). Commit `9be1df04d`.
2. A new arm, `test_transfer_writer_lands` (a held transfer on the latest day, the writer landing the close at the first claim, so the DONE claim goes through the re-read), was added and N24 as specified now bites on it. Commit `2d69496d7`.
3. N24b records the late-path rescale of `closes` going RED on the original oracle arm.

### N6, honestly

Attempt 1 went RED but through the class-name assertion, not the marker assertion the plan names. The arm was changed (not the neuter) so the marker-in-log assertion runs first; attempt 2 shows it. Commit `9be1df04d`.

## Full suite

`python3 -m pytest tests -q -p no:cacheprovider` (serial, background): `19 failed, 18580 passed, 104 skipped, 2 xfailed, 4038 warnings in 1429.60s (0:23:49)`. This ran at commit `15fec4b63` (before the two follow-up test-only commits; those add one arm and reorder assertions in the plan's own file, and the 18-test file, census and derive file were re-run after: `73 passed`).

The 19 failing ids, re-run against the pre-fix `job_worker.py` (sha256 above, restored with `cmp` silent afterwards): `19 failed, 3 warnings in 7.23s`, the same 19 ids:

- `tests/test_metrics.py::test_rank05_quantstats_pin_is_still_0_0_86`
- `tests/test_metrics.py::test_q166_parity_every_mirror_matches_live_quantstats[serenity_index-benign_mixed]`, `[serenity_index-benign_all_positive]`, `[serenity_index-golden_returns]`, `[serenity_index-golden_returns_with_nan_days]`, `[common_sense_ratio-golden_returns_with_nan_days]`
- `tests/test_metrics.py::test_fig03_live_rolling_alpha_matches_the_mirror`
- `tests/test_metrics.py::test_fig03_live_psr_matches_mirror[benign_mixed]`, `[benign_all_positive]`, `[golden_returns]`, `[golden_returns_with_nan_days]`
- `tests/test_metrics.py::test_fig03_win_rate_is_nan_invariant`
- `tests/test_metrics.py::test_fig03_time_in_market_is_the_unrounded_observed_exposure[fig03_gappy]`
- `tests/test_metrics.py::test_fig03_live_greeks_and_r_squared_on_a_strategy_gap_pair`
- `tests/test_metrics.py::test_fig03_live_sortino_matches_the_skipna_count`
- `tests/test_metrics.py::test_fig03_stored_cvar_keeps_the_repo_floor_index_rule`
- `tests/test_metrics.py::test_fig03_serenity_is_the_historical_tail_not_the_parametric_default`
- `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false`
- `tests/test_xdist_group_is_real.py::test_shared_db_group_runs_on_one_worker_with_the_group_suffix`

Eighteen are the local quantstats-version failures (the baseline Phase 264 recorded); the nineteenth, `test_xdist_group_is_real`, depends on the xdist plugin that this interpreter does not have. All 19 fail identically on pre-fix code, so none is a regression. No other failure.

## mypy

`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` -> `Success: no issues found in 151 source files`.

## End state

`git status --porcelain -- analytics-service/services supabase analytics-service/tests/test_benchmark_since_census.py` prints nothing; `git diff --stat 181737d0a -- supabase analytics-service/services analytics-service/tests/fixtures/okx_unit_switch_derive_harness.py analytics-service/tests/test_benchmark_since_census.py` prints nothing. No neutered state was committed.

## Deviations from Plan

1. **[Rule 1 - arm fix] N6's arm checked the class name before the marker.** Reordered, see above. Commit `9be1df04d`.
2. **[Rule 2 - arm too narrow] N24 as specified did not bite.** Oracle extended to the stored key inputs and a tenth arm added (`test_transfer_writer_lands`), plus the N24b variant. Commits `9be1df04d`, `2d69496d7`.
3. **[Rule 3 - literal] N13** adds the sentinel's literal to the frozenset (the constant is defined after it). Same effect.
4. **Logger name**: the arms use `quantalyze.analytics.job_worker`, the module's real logger (the plan wrote `services.job_worker`).
5. **N3 / N9 RED lines** differ in form from the plan's prose (the arm's `assert 'failed_final' == 'done'` for N3; the drive's 40-iteration cap for N9) but each is the arm's own failure under its own node id.
6. **The full suite ran before the two follow-up test commits**, not after; the touched files were re-run (`73 passed`).

## Known Stubs

None.

## Threat Flags

None. Test-only changes.

## Self-Check: PASSED

- `analytics-service/tests/test_okx_switched_late_close.py` present; commits `15fec4b63`, `9be1df04d`, `2d69496d7` are ancestors of HEAD.
- `services/job_worker.py`, `tests/test_benchmark_since_census.py` and `supabase/schema/baseline.sql` equal their byte backups (cmp silent).
