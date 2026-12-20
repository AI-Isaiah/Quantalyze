---
phase: 300-outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic
plan: 02
subsystem: analytics-service derive (Bybit ccxt writer), test gates
tags: [bybit, nav-marks, freeze, other-venues, p-13, 155.2, mode-parity, full-suite, mypy]

requires:
  - phase: 300-01
    provides: "_realized_era_frozen_at_first_mark, the _combine_* locals, the Bybit derive harnesses and the Fraction oracle"
  - phase: 300-04
    provides: "helper, fallback, log and trailing-mark gates; the regression net on plan 01's code"
provides:
  - "other-venue gates: OKX and Binance argument-identical with stored marks, a discrimination control, MT5 (both modes), sFOX and Deribit never reach the freeze"
  - "the apply-input gate (full flows by day, instants, roll basis, writer terminal, the shared S)"
  - "the key-mode versus strategy-mode exact-equality gate"
  - "one production fix: the freeze fallback WARNING's key (reason=, not token=)"
  - "full-suite and mypy readings for plan 03 to cite"
affects: [300-03, 301-UTAMARK]

actuals:
  tokens: 7300
  tasks: 2
  commits: 4

plan_head_before: b8baeaf07a822d85c817ed26a46105a867b10b0a
plan_head_after: 6f12476d9

tech-stack:
  added: []
  patterns:
    - "Another venue is driven through the same shared patch list with later patches that replace its funding, transfer and bills sources; one derive with the marks visible and one with read_key_marks returning nothing are compared on the real combine's recorded arguments"
    - "A wraps= spy on the Bybit-only helper proves a venue never reached it; a marks-read count typed from the base sha proves no read was placed in front of the venue gate"

key-files:
  created: []
  modified:
    - analytics-service/tests/test_bybit_first_mark_freeze.py
    - analytics-service/services/job_worker.py

key-decisions:
  - "OKX and Binance run in KEY mode on this module's harness, not on test_okx_reach_guard._derive_with_real_combine (a strategy-mode copy of a longer patch list that fixes its OKX transfer-bill source)"
  - "The freeze fallback WARNING keys its cause as reason=, because the production scrubber redacts token="
  - "Mode parity is exact (==); no tolerance was needed"

requirements-completed: [PROOF-01]

coverage:
  - id: D1
    description: "OKX and Binance with stored marks, and a Bybit key with none, call combine_realized_and_funding with the same arguments as the same derive with no mark visible (live wallet, every record, funding row and flow) and never call the freeze; their pre-mark rows still move with the live wallet"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_other_venues_call_the_combine_unchanged_with_stored_marks"
        status: pass
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_other_venues_pre_mark_rows_still_move_with_the_live_wallet"
        status: pass
    human_judgment: false
  - id: D2
    description: "MT5 (key mode and strategy mode), sFOX and Deribit derives finish DONE, store their mark and never reach the Bybit freeze (155.2, P-12 widened)"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_other_venues_native_never_reach_the_freeze"
        status: pass
    human_judgment: false
  - id: D3
    description: "The marks apply still receives every flow by day (S + 1 and S + 2 included), every flow instant, roll_basis returns, writer_terminal None, and the first mark day the freeze cut at"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_the_apply_still_gets_the_full_flows_and_instants"
        status: pass
    human_judgment: false
  - id: D4
    description: "Key mode and strategy mode of one Bybit account store exactly the same csv rows"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_key_mode_and_strategy_mode_store_the_same_rows"
        status: pass
    human_judgment: false
  - id: D5
    description: "The freeze fallback log line survives the production log scrubber, so its closed cause is readable in production"
    requirement: PROOF-01
    verification:
      - kind: integration
        ref: "analytics-service/tests/test_bybit_first_mark_freeze.py#test_the_freeze_log_line_carries_counts_and_an_iso_day_only"
        status: pass
    human_judgment: false
  - id: D6
    description: "Full analytics suite and mypy strict on the phase's code: every remaining failure is named and fails the same at the base sha"
    requirement: PROOF-01
    verification:
      - kind: other
        ref: "pytest -n auto -q: 20 failed (all pre-existing, identical at fe0bba4b5), 23880 passed; mypy --strict: Success"
        status: pass
    human_judgment: true
    rationale: "20 failures remain in the shared environment (quantstats 0.0.81 installed against a 0.0.86 pin, ccxt pin, an xdist-group probe); they are not this phase's, shown identical at the base sha, and the orchestrator decides whether the suite reading is acceptable"

duration: 30min
completed: 2026-12-20
status: complete
---

# Phase 300 Plan 02: Other venues unmoved, apply inputs full, modes equal Summary

**OKX, Binance, MT5, sFOX and Deribit are shown by spy and by argument identity never to reach the Bybit pre-mark freeze, the marks apply still gets the full flows with the same first mark day, and a key and its linked strategy store byte-equal rows; the full suite and mypy found one real defect in plan 01's log line (the scrubber redacted `token=`), fixed here.**

## Performance

- **Duration:** about 30 min
- **Started:** 2026-12-20T13:08Z (approx.)
- **Completed:** 2026-12-20T13:40Z
- **Tasks:** 2
- **Files modified:** 2 (`tests/test_bybit_first_mark_freeze.py`, one line of `services/job_worker.py`)

## Accomplishments

- `test_other_venues_call_the_combine_unchanged_with_stored_marks[okx|binance|bybit-no-marks]`: each arm derives twice (stored marks visible, then `read_key_marks` returning nothing) and requires the real combine's recorded `(args, kwargs)` equal across the two, `account_balance` the live equity (105 000 under the true level), every fixture record and funding row (rows after S included), every flow, the helper spy at `call_count == 0`, and the marks-read counts typed from the code at the base sha (OKX 1, Binance 2; `grep -c read_key_marks` of the base `job_worker.py` is 10 and of HEAD 11, the one added reference being the freeze's own Bybit-gated read). The marks-visible run of each of OKX and Binance is asserted to have applied its marks: its first marked day's row differs from the run that cannot see the marks (a committed assertion, so the two runs cannot agree merely because neither applied anything).
- `test_other_venues_pre_mark_rows_still_move_with_the_live_wallet[okx|binance]`: the control. At 0.7x and 1.3x live wallets the shared pre-mark days differ by far more than 1e-6 (2026-03-06: about 0.00065 against a different value), and at the PROD-shaped wallet the OKX/Binance early days are still NaN'd (first stored day 2026-03-06) while the frozen Bybit key's is 2026-03-03.
- `test_other_venues_native_never_reach_the_freeze[mt5-key-mode|mt5-strategy-mode|sfox|deribit]`: each derive finishes DONE, stores its one mark, and the `wraps=` spy on the helper has `call_count == 0`. This is the 155.2 evidence: no MT5 path reaches the freeze.
- `test_the_apply_still_gets_the_full_flows_and_instants[key-mode|strategy-mode]`: Bybit plus a 300 deposit at S+1 00:05Z and a 200 withdrawal on S+2; the `apply_marks` spy sees `args[1] == {D0: 10000, D3: 100000, S+1: 300, S+2: -200}` (the apply, not the derive, places the S+1 flow), every instant, `roll_basis == "returns"`, `writer_terminal is None`, and `args[2][0].day` equal to the day the helper spy received.
- `test_key_mode_and_strategy_mode_store_the_same_rows[conversion|flow-on-S+1-before-read]`: exact `==` of the stored `{date: daily_return}` dicts.
- The harness gained: `Fixture.transfer_rows()` (deposit/withdrawal split; a negative fixture amount is a withdrawal), an `extra_patches` parameter on both Bybit derive helpers, a `venue` parameter on `seed_marks`, `_derive_other_venue`, and the OKX transfer-bill builder. No existing test's expectation changed.

## Task Commits

1. **Task 1: other venues, native venues, apply inputs** - `406f0a953` (test)
2. **Task 2: key mode equals strategy mode** - `b9e8339ea` (test)
3. **Deviation fix: the freeze fallback log key** - `01d99b5e2` (fix)
4. **Reviewer follow-up: the other-venue gate asserts its marks-visible run applied the marks** - `6f12476d9` (test)

**Plan metadata:** the docs commit with this SUMMARY follows.

## Gate GREEN lines

- Task 1 verify (`-k "other_venues or full_flows"`): `11 passed, 35 deselected in 5.05s` (3 + 2 + 4 + 2).
- `-k same_rows`: `2 passed, 46 deselected in 6.68s`.
- Whole new file after the fix: `48 passed in 5.74s` (plan 01's 18, plan 04's 17, this plan's 13).
- Mode parity is exact (`==`); no `pytest.approx` and no tolerance anywhere in the new gates. No gate was loosened.

## Harness choice

OKX and Binance run in KEY mode on this module's own harness: the shared `_patches` list plus later patches (later patches win in the `ExitStack`) that supply the venue's funding source, the OKX type-1 transfer bills (`get_and_clear_last_okx_transfer_read`), and a Binance `fetch_ccxt_transfers` that returns deposit and withdrawal rows by kind. `test_okx_reach_guard._derive_with_real_combine` was not used: it is a strategy-mode copy that fixes the OKX bill channel to an empty tuple, so OKX flows could never reach the combine there. `_okx_bills_reach_day` and `_okx_archive_floor_day` are pinned to a literal day, and `services.nav_twr.flow_coverage_terminus_day` to None, as in the Bybit harness; the clock is injected, so no window passes by date.

## PROOF-01 neuter spot-checks (informal; plan 03 records the formal run)

Each edit was applied to `job_worker.py` from a byte backup, the file's gate run, then the backup `cp`'d back and `cmp` silent. The new rows are in the module docstring (N4, N5, N6, N7, N19).

| id | edit | RED |
|----|------|-----|
| N4 | `if venue == "bybit":` (the freeze condition) -> `if True:` | 4 failed, 5 passed: `[okx]` first, `[binance]`, and both controls `[okx]` and `[binance]` |
| N5 | also `external_flows = _freeze_era.external_flows` after the helper returns | both `full_flows` arms RED on the flows-by-day assertion (the apply was handed the cut flows) |
| N6 | one helper call inserted after the shared-tail `if not _nav_mark_written_early:` block | all four native arms RED, `[mt5-key-mode]` first (`mt5-key-mode reached the Bybit freeze`, `assert 1 == 0`) |
| N7 | the freeze condition also requires `is_key_mode` | both `same_rows` arms RED, `[conversion]` first |
| N19 | the fallback WARNING key back to `token=%s` | the log-line gate RED in every worker; the three fallback/log gates RED in a worker where `configure_logging()` has run |

## Full suite and mypy

Command, from `analytics-service/`: `.venv/bin/python -m pytest -n auto -q -p no:cacheprovider` (no coverage flags, no Docker).

First reading (before the fix): `23 failed, 23877 passed, 108 skipped, 7 xfailed, 1317 warnings in 213.66s (0:03:33)`. Three of the 23 were this phase's own plan-04 gates (see the deviation below).

Second reading (after the fix), verbatim: `20 failed, 23880 passed, 108 skipped, 7 xfailed, 1317 warnings in 180.93s (0:03:00)`. The skip count is 108; none of the skips is in `test_bybit_first_mark_freeze.py`.

The 20 remaining failures, none related to this phase:

- `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin`
- `tests/test_metrics.py::test_rank05_quantstats_pin_is_still_0_0_86` (assertion: `'0.0.81' == '0.0.86'`; the shared venv holds quantstats 0.0.81)
- `tests/test_metrics.py::test_q166_parity_every_mirror_matches_live_quantstats[...]` (5 nodes: `serenity_index` x4, `common_sense_ratio-golden_returns_with_nan_days`)
- `tests/test_metrics.py::test_fig03_*` (11 nodes: `live_rolling_alpha_matches_the_mirror`, `live_psr_matches_mirror` x4, `win_rate_is_nan_invariant`, `time_in_market_is_the_unrounded_observed_exposure[fig03_gappy]`, `live_greeks_and_r_squared_on_a_strategy_gap_pair`, `live_sortino_matches_the_skipna_count`, `stored_cvar_keeps_the_repo_floor_index_rule`, `serenity_is_the_historical_tail_not_the_parametric_default`)
- `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false`
- `tests/test_xdist_group_is_real.py::test_shared_db_group_runs_on_one_worker_in_serial_order`

Shown identical at the base sha: the four files were run serially with the phase's `job_worker.py` (`20 failed, 370 passed`) and again with `fe0bba4b5dcebc77a4d00a4dbde866c56d076115:analytics-service/services/job_worker.py` written over it (`20 failed, 370 passed`); the sorted FAILED lists are identical (a `diff` of the two outputs differs only in the timing figures). The phase's file was backed up first and `cp`'d back, `cmp` silent. Cause measured for one node only: `test_rank05_quantstats_pin_is_still_0_0_86` reads `'0.0.81' == '0.0.86'`, the quantstats the shared venv (a symlink to the main checkout's) holds against the repo's pin. The other 19 are shown identical at the base sha and their cause is not measured here; none touches `job_worker.py`. The reading was taken twice; both readings are above.

mypy (CI form plus `--cache-dir=/dev/null`): `Success: no issues found in 152 source files`.

## The analytics diff name list and hunk headers

`git diff --name-only fe0bba4b5dcebc77a4d00a4dbde866c56d076115 -- analytics-service` prints exactly:

```
analytics-service/services/job_worker.py
analytics-service/tests/test_bybit_first_mark_freeze.py
```

`services/job_worker.py` hunk headers against the same base:

```
@@ -316,0 +317 @@ from services.nav_marks_apply import (
@@ -6803,0 +6805,114 @@ def _ccxt_full_history_verdict(
@@ -12284,0 +12400,74 @@ async def run_derive_broker_dailies_job(job: dict[str, Any]) -> DispatchResult:
@@ -12286,10 +12475,5 @@ async def run_derive_broker_dailies_job(job: dict[str, Any]) -> DispatchResult:
```

The four hunks are the `placed_flow_instants` import, the new helper beside `_ccxt_full_history_verdict`, and the call-site block and the combine call inside the ccxt non-switched `else:` arm. Nothing is changed in the MT5, sFOX, Deribit or unit-switch arms: the 155.2 claim holds by construction, and the native-never-reach gate shows it by spy.

## Record A: every read of `returns` or `meta` on the Bybit path between the combine and the csv write

The frozen combine series now ends at S; the apply (rule 6) keeps only the input days before S, so the cut loses nothing the apply would keep. Verdicts, by symbol:

1. DQ-02 terminus (`flow_coverage_terminus_day`, `negative_nav_guard_pre_terminus`, `flow_coverage_gap_evidence`, `apply_flow_coverage_terminus`): reads `returns.index[0]` (unchanged: the cut keeps day 0) and `meta["negative_nav_guard"]`. The guard no longer fires from a shrunk live wallet, which is the fix. `external_flows` passed to the gap-evidence check is the LIVE full list (never rebound, N5 and N18 neuters). Verdict: correct.
2. Unreadable-wedge flag (`meta["unrealized_pnl_unreadable"]`): written from `upnl_unreadable` and the live `balance_error` / `equity` / `DUST_NAV_FLOOR` test, not from the combine's meta. Bybit's `upnl_unreadable` is False. Verdict: unchanged.
3. R2-WR-02 realized terminal (`_ccxt_terminal_usd`): gated on the LIVE `open_unrealized_usd != 0.0`, which is 0.0 for Bybit (wedge 0.0); the frozen call's `_combine_upnl = 0.0` is a separate local. Verdict: gated off, unchanged.
4. `apply_marks` rules 2, 3 and 6: rule 2 (days before S keep their value) and rule 6 (output holds the input days before S, then the mark days) read the frozen returns ending at S; rule 3 (the first mark's base) is the promise the freeze keeps. Verdict: this is the consumer the freeze was written for; the apply's flow, instant, roll-basis and terminal inputs are shown unchanged by `test_the_apply_still_gets_the_full_flows_and_instants`.
5. `_marks_trailing_since`: from `_applied_marks.terminal` and the label day, never the chain. Verdict: unchanged (also pinned by plan 04's trailing-mark gate).
6. `_returns_before_marks = returns`: used only by the closed-mandate tail, which needs `_returns_are_allocated and denominator_config` (allocated Deribit only). Verdict: not reached on Bybit.
7. key_inputs `tiny_base_days` and `dropped_day_pnl`: `_tiny_base_days_stored(meta, returns, ..., key_mode=True)` and `realized_tiny_base_pnl(meta.get("tiny_base_day_pnl"), marks_since)` take realized-era days strictly before `marks_since` only; `dropped_day_pnl_payload` needs `_day_pnl_usd`, which is None on Bybit. Verdict: now describe the realized era through S, which is the span they were always for.
8. Strategy pre-stamp guard flags (`_prestamp_flags` over `NAV_TWR_GUARD_KEYS` and `ALLOCATED_CAPITAL_GUARD_KEYS`, `meta.get`): now describe the frozen realized era through S only. The linked strategy's `data_quality_flags` therefore change by the SAME cause as its key's rows (the `negative_nav_guard` of the shrunk live wallet no longer fires, and `used_heuristic_capital` is False on the frozen call even when the live read failed). That is the fix, not collateral (300-CONTEXT.md "Evidence"); mode parity of the rows is gated by `test_key_mode_and_strategy_mode_store_the_same_rows`, and the flags are read from the same `meta`.
10. `_warn_wallet_base_fallback(..., "key", returns, ...)` in the key-mode apply seam: it sits inside `is_key_mode and venue in WRITER_BASIS_VENUES` (the frozenset `{deribit, mt5}`). Not on the Bybit path; Bybit takes the shared final `else:` that builds `_apply_flows` from the live `external_flows` and passes `writer_terminal=None`.
11. The key-mode block after `realized_tiny_base_pnl(...)` (`_realized_index`, `_merged_rows`, `dropped_day_pnl_payload(returns, ...)`): runs only when a realized-era tiny-base day before `marks_since` is not already held; reads the frozen combine's own `meta["tiny_base_day_pnl"]` and the final `returns`, which come from one combine call, so a named tiny day is a dropped day by construction. Verdict: consistent; the `NavReconstructionError` refusals in it are not newly reachable.
12. `unfloored_returns=returns` in `_unit_segments_payload`: only when `_unit_switch is not None` (the switched OKX path). Not on the Bybit path.
13. The `int(returns.notna().sum()) < 2` short-circuit and its key-mode `_tiny_base_days_stored(...)` (`_stale_days`): count the interpretable rows of the FINAL (marked) series. The freeze can only turn pre-S NaN days into rows, so a key is no more often short-circuited than before. Verdict: unchanged in kind.
14. The reconcile span (`_span_named`, `_span_index_days`, `_reconcile_hull`): built from the final series' index days, `_tiny_base_days_stored(..., key_mode=is_key_mode)` and the applied marks' `covered_from` and terminal. The pre-S days the unfixed derive NaN'd are now present rows, so the hull may widen to include them; a row an earlier derive stored for such a day is overwritten by the upsert, never left stale. Verdict: no stale row can survive.
15. `meta.get("series_completeness")` (MT5-12 verdict seam) and the completion log's `meta.get("used_heuristic_capital")`: the combine's own keys, set by every call of it, valid values. Verdict: unchanged in kind.

## Record B: the composite member this phase does not change

`_reconstruct_ccxt_member` (`services/job_worker.py`, the stitched strategy's ccxt member) has the same live-anchor shape: it reads `fetch_account_equity_and_upnl_usd`, passes `account_balance=equity` and the full `realized`, `funding` and `external_flows` to `combine_realized_and_funding`, and applies its marks by the wallet-base apply. It is NOT changed (300-CONTEXT.md scope is key mode and strategy mode). For the orchestrator to book if a stitched strategy has a Bybit member with stored marks: such a member would still roll its era from the live wallet and could still show a shrunk early series. The blast radius measured by MCP says one Bybit key has marks, and it backs one strategy.

## Decisions Made

- The freeze fallback WARNING keys its closed cause as `reason=%s`. `token=` is a name `services.logging_config` / `services.redact` redact; the other new freeze lines (the INFO line, ints and ISO days) are not touched by the scrubber.
- OKX and Binance run in key mode on this module's harness (see "Harness choice").
- The Bybit-no-marks arm asserts no marks-read count: its base count of 1 is now 2 by the phase's own freeze read, which is the phase's design and not a regression a count should pin.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The freeze fallback WARNING was unreadable in production and 3 plan-04 gates failed in the full suite**
- **Found during:** Task 2 (the full suite)
- **Issue:** plan 01's warning read `(token=%s first_mark_day=%s)`. `configure_logging()` (called by `main.py` and `main_worker.py`) installs a log-record factory that scrubs the rendered line; `token=` is a key it knows, so the line became `(token: [REDACTED] first_mark_day=...)` and the record's `args` were dropped. In production the closed cause named by the fallback was therefore unreadable. In the test suite, any xdist worker that had already run `configure_logging()` made `test_the_freeze_falls_back_to_the_live_call[wallet-dust]`, `[no-realized-era]` and `test_the_freeze_log_line_carries_counts_and_an_iso_day_only` fail (`warnings[0].args == (token, first_day)` read `None`); they passed in isolation, so plan 04 could not see it. Reproduced both ways: with the old key and `configure_logging()` called first, exactly those 3 fail; with the new key, all 5 selected pass.
- **Fix:** `token=%s` -> `reason=%s` in the one `logger.warning` (one line of `job_worker.py`); the log-line gate also asserts `scrub_freeform_string(message) == message` for every freeze line, which fails the old key in any worker, order-independent.
- **Files modified:** `analytics-service/services/job_worker.py`, `analytics-service/tests/test_bybit_first_mark_freeze.py`
- **Verification:** old wording RED (the pure-scrub assertion without the factory, the three gates with it), new wording `48 passed`; mypy Success; the gates of plans 01 and 04 re-run GREEN (whole file).
- **Committed in:** `01d99b5e2`

---

**Total deviations:** 1 auto-fixed (1 Rule 1 bug)
**Impact on plan:** a one-word diagnostic fix in plan 01's log line; no behaviour of any series changed. Plan 01's SUMMARY and plan 04's bound format record `token=%s`; the line is now `reason=%s` (args unchanged: `(token, S)`).

## Issues Encountered

- A first neuter attempt used BSD `sed -i` without an empty suffix and edited nothing (the run was GREEN, the file untouched); redone with a Python edit. The restored file was `cmp`-checked every time.
- 20 failures of the full suite predate this phase: identical at the base sha (see above); the cause of one is measured (the quantstats pin), the rest are not.

## Known Stubs

None.

## Threat Flags

None. No endpoint, schema or file access is added; fixtures are synthetic round amounts on fixed 2026-03 dates (T-300-02); no installs (T-300-SC). The fix narrows a logging key; the freeze lines still carry only an ISO day, integers and a closed token (T-300-01). No home-directory prefix is pasted in this file.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Plan 03 can cite: the neuter rows N4, N5, N6, N7 and N19 above, the full-suite and mypy readings, and Record A and Record B. Its criterion-3 record maps `okx`/`binance` keys to `test_other_venues_call_the_combine_unchanged_with_stored_marks` (GREEN line above) and the Bybit-without-marks keys to its `[bybit-no-marks]` arm; MT5 to the native gate.
- STATE.md and ROADMAP.md were not touched, as instructed.

## Self-Check: PASSED

- `analytics-service/tests/test_bybit_first_mark_freeze.py` exists; `grep -c "services.job_worker._realized_era_frozen_at_first_mark"` is >= 1, `mt5-strategy-mode` >= 1, `_okx_bills_reach_day` >= 1.
- Commits `406f0a953`, `b9e8339ea` and `01d99b5e2` are ancestors of HEAD; `git rev-list --count b8baeaf07..HEAD` was 4 code and test commits before the SUMMARY commits (`9f7b55c23`, `c4593ed8f` and the one that carries this line).
- `git status --porcelain -- analytics-service` printed nothing after the last commit; `job_worker.py` equals the committed fix byte for byte.

---
*Phase: 300-outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic*
*Completed: 2026-12-20*
