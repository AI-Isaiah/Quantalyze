---
phase: 301-utamark-the-bybit-uta-wallet-mismatch-mark-refusal-is-traced
plan: 01
subsystem: analytics-service probes (Bybit UTA wallet, read-only)
tags: [bybit, uta, probe, redaction, proof-01, ccxt]

requires:
  - phase: 231-bybitreads
    provides: the probe skeleton (closed vocabulary behind one emitter, fingerprint, run layer)
  - phase: 167.2.1.1.1-navmtm
    provides: the gate being replayed, _read_bybit_uta_mark and _price_wallet_totals
provides:
  - "analytics-service/scripts/utamark_probe.py: the read-only, ratios-only UTA wallet probe (Tasks 1 and 2)"
  - "analytics-service/tests/test_utamark_probe.py: 61 tests, the PROOF-01 gates G1..G6"
affects: [301 fix plans (planned from the probe output), 301-PROBE-RESULT.md (Task 3, main session)]

actuals:
  tokens: 22641   # chars/4 over the two new files (90,566 chars)
  tasks: 2        # Tasks 1 and 2; Task 3 is the main session's
  commits: 4      # measured: rev-list --count plan_head_before..plan_head_after (2 task commits, this SUMMARY, one test-only tidy)
plan_head_before: c0569960984c5ebe77a49ef6476d4b91b93f55e0
plan_head_after: 8d1dc4c19a33ef6ab602582b99333c2f923050de

tech-stack:
  added: []
  patterns:
    - "a memoising GET-only view over ReadOnlyRecordingExchange: first outcome replays, a failure is never retried"
    - "bounded validators (|deviation| <= 10, count <= 99) because assert_sanitized never looks at numbers"
    - "the production gate replayed on one memoised snapshot, with a replay-disagreement tripwire"

key-files:
  created:
    - analytics-service/scripts/utamark_probe.py
    - analytics-service/tests/test_utamark_probe.py
  modified: []

key-decisions:
  - "Plan wins over RESEARCH/PATTERNS where they differ: label field is key, no venue key, _MAX_KEYS 99, select ordered by created_at then id"
  - "Each synthetic verdict row is built as a venue fake and taken through the real snapshot code, so gate_outcome is the gate's own answer"

requirements-completed: []  # PROOF-01 gates for plan 01 are done; the plan's Task 3 and the phase-level ruling are open

# status is NOT complete: Tasks 1 and 2 are done and committed, Task 3 (the one PROD run) is the main session's.
status: partial
completed: 2026-12-20
---

# Phase 301 Plan 01: the read-only UTA wallet probe, Tasks 1 and 2 Summary

**A read-only Bybit UTA probe that replays the live gate on one memoised snapshot and prints, per key, the two readings `uta_wallet_mismatch` compares as one signed deviation plus every Q1 component and a closed verdict token; 61 tests, every gate proven able to fail.**

## Status

Tasks 1 and 2 done and committed on `phase-301-utamark`. **Task 3 (`checkpoint:human-action`, the one PROD run, `301-PROBE-RESULT.md`) is PENDING for the main session** after the tooling PR merges and deploys. This SUMMARY is not `status: complete` for that reason; the phase agent rules on it. The main session appends the Task 3 outcome (`RUN_OK`, the `target:` line, a pointer to `301-PROBE-RESULT.md`).

## Accomplishments

- `analytics-service/scripts/utamark_probe.py` (new): closed vocabulary (46 key-record keys, 20 summary keys, 11 verdicts), bounded validators behind `emit_record`, `UtaReadView`, `take_snapshot` / `measure_key`, `components_from_snapshot`, `uta_verdict`, `revalidate_pasted_record`, run layer, `deploy_fingerprint`, `main`.
- `analytics-service/tests/test_utamark_probe.py` (new): 61 tests (tracer, G1..G6, real-parser pin, run-layer arms).
- Fingerprint at this commit: `utamark 0 1 46 20 11`.
- No file under `analytics-service/services`, `routers`, `models`, no migration, no UI changed (`git diff --quiet <merge-base> HEAD -- analytics-service/services analytics-service/routers analytics-service/models supabase src` exits 0).

## Task Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `40899e6720471a3f1b0047ee312fc38a5413a6aa` | probe, tracer, G4 and G5 gates |
| 2 (expansion) | `fde8276673690fc275552cff36333c7b386cb4b9` | verdict table, G1, G2, G3, G6, replay tripwire, run-layer arms, `revalidate_pasted_record` (typed `test`, but it also adds that one script function) |
| 2 (tidy) | `8d1dc4c19a33ef6ab602582b99333c2f923050de` | test only: `bounded(15000.0)` pinned inside the out-of-range arm, as the plan words it |

## Verification

| Check | Result |
|---|---|
| Tracer RED (module missing) | `ModuleNotFoundError: No module named 'scripts.utamark_probe'`, `ERROR tests/test_utamark_probe.py`, `Interrupted: 1 error during collection` |
| Task 1 GREEN | `6 passed in 7.02s` |
| Task 2 GREEN | `61 passed in 20.13s` |
| Scanner set, Task 1 | `466 passed, 1 deselected` (HEAD 460) |
| Scanner set, Task 2 | `521 passed, 1 deselected, 3 warnings in 115.56s` (HEAD 460) |
| mypy strict, the script | `Success: no issues found in 1 source file` |
| mypy strict, CI surface | `Success: no issues found in 152 source files` |
| Fingerprint | `utamark 0 1 46 20 11` |
| `grep -c 'class UtaReadView(ReadOnlyRecordingExchange)'` / `grep -c '_read_bybit_uta_mark(view)'` | 1 / 1 |

## PROOF-01: each gate RED on a neutered byte copy, restored with `cp`, `cmp` clean, GREEN

Every block: the neuter was applied to a byte backup of the committed `scripts/utamark_probe.py` (`$BK/utamark_probe.py`), the RED command was run, the file was restored with `cp "$BK/utamark_probe.py" scripts/utamark_probe.py`, `cmp "$BK/utamark_probe.py" scripts/utamark_probe.py` printed nothing and exited 0, `git status --short` was empty, and the same command went GREEN. RED command, from `analytics-service/`: `"$PY" -m pytest tests/test_utamark_probe.py -q -p no:cacheprovider -k "<expr>"`.

### G4 (pricing)
- Neuter: delete the whole `UtaReadView.fetch_ticker` method.
- `-k "prices or unpriced"`
- First RED: `FAILED tests/test_utamark_probe.py::test_our_wallet_prices_the_non_stable_coin` (`1 failed, 1 passed, 4 deselected in 5.34s`)
- cmp: no output, exit 0. GREEN: `2 passed, 4 deselected in 5.23s`

### G5 (snapshot)
- Neuter: `UtaReadView._once` body replaced by `return await call()` (no memo read or write).
- `-k "once or replay"`
- First RED: `FAILED tests/test_utamark_probe.py::test_each_venue_read_goes_out_once_and_a_failure_replays` (`3 failed, 3 deselected in 6.69s`)
- cmp: no output, exit 0. GREEN: `3 passed, 3 deselected in 6.05s`

### G1 (redaction), `-k planted_amount`
- (a) Neuter: delete `and abs(x) <= DEVIATION_MAX` from `_is_deviation`. First RED: `FAILED tests/test_utamark_probe.py::test_the_emitter_refuses_a_planted_amount_by_path[deviation_rounded]` (`1 failed, 5 passed, 55 deselected in 6.13s`). cmp: no output, exit 0. GREEN: `6 passed, 55 deselected in 5.54s`
- (b) Neuter: delete `and x <= COUNT_MAX` from `_is_count_or_absent`. First RED: `FAILED tests/test_utamark_probe.py::test_the_emitter_refuses_a_planted_amount_by_path[count_int]` (`1 failed, 5 passed, 55 deselected in 5.72s`). cmp: no output, exit 0. GREEN: `6 passed, 55 deselected in 5.29s`
- (c) Neuter: delete `and float(f"{x:.3g}") == x` from `_is_deviation`. First RED: `FAILED tests/test_utamark_probe.py::test_the_emitter_refuses_a_planted_amount_by_path[deviation_unrounded]` (`1 failed, 5 passed, 55 deselected in 5.35s`). cmp: no output, exit 0. GREEN: `6 passed, 55 deselected in 5.27s`
- (d) Neuter: delete the `_check_keys("record", record, want)` call from `validate_record`. First RED: `FAILED tests/test_utamark_probe.py::test_the_emitter_refuses_a_planted_amount_by_path[undeclared_key]` (`1 failed, 5 passed, 55 deselected in 5.34s`). cmp: no output, exit 0. GREEN: `6 passed, 55 deselected in 5.24s`
- (e) Neuter: `"key": _is_str_matching(_LABEL_RE)` replaced by `"key": lambda x: isinstance(x, str)`. First RED: `FAILED tests/test_utamark_probe.py::test_the_emitter_refuses_a_planted_amount_by_path[hostile_label]` (`1 failed, 5 passed, 55 deselected in 5.43s`). cmp: no output, exit 0. GREEN: `6 passed, 55 deselected in 5.23s`
- (f) Neuter: in `run()`'s per-key handler, `print(f"{label} failed: {type(exc).__name__}", file=sys.stderr)` becomes `print(f"{label} failed: {exc}", file=sys.stderr)`. First RED: `FAILED tests/test_utamark_probe.py::test_a_planted_amount_never_reaches_stdout` (`1 failed, 5 passed, 55 deselected in 5.33s`). cmp: no output, exit 0. GREEN: `6 passed, 55 deselected in 5.28s`

### G2 (read-only), `-k write`
- (a) Neuter: in `UtaReadView.__getattr__`, `super().__getattr__(name)` becomes `getattr(self._inner, name)`. First RED: `FAILED tests/test_utamark_probe.py::test_the_view_refuses_write_methods[private_post_v5_order_create]` (`6 failed, 2 passed, 53 deselected in 5.10s`). cmp: no output, exit 0. GREEN: `8 passed, 53 deselected in 4.96s`
- (b) Neuter: append one comment line to the module whose text is a database insert call (the `.insert(` form). First RED: `FAILED tests/test_utamark_probe.py::test_the_probe_source_names_no_write_method` (`1 failed, 7 passed, 53 deselected in 5.02s`). cmp: no output, exit 0. GREEN: `8 passed, 53 deselected in 4.96s`

### G3 (verdict table), `-k verdict`
- Neuter: `NEAR_REL: Final[float] = 0.002` becomes `0.05`.
- First RED: `FAILED tests/test_utamark_probe.py::test_the_verdict_table[collateral_ratio_haircut]` (`4 failed, 9 passed, 48 deselected in 8.00s`)
- cmp: no output, exit 0. GREEN: `13 passed, 48 deselected in 7.85s`

### G5 tripwire (replay disagreement), `-k disagreement`
- (a) Neuter: `components_from_snapshot` sets `gate_replay_consistent` to `True` instead of comparing. First RED: `FAILED tests/test_utamark_probe.py::test_a_gate_replay_disagreement_reads_false_and_exits_1` (`1 failed, 60 deselected in 5.30s`). cmp: no output, exit 0. GREEN: `1 passed, 60 deselected in 5.25s`
- (b) Neuter: drop `and summary["gate_replay_inconsistent"] == 0` from `run()`'s exit rule. First RED: `FAILED tests/test_utamark_probe.py::test_a_gate_replay_disagreement_reads_false_and_exits_1` (`1 failed, 60 deselected in 5.33s`). cmp: no output, exit 0. GREEN: `1 passed, 60 deselected in 5.27s`

### G6 (fingerprint), `-k fingerprint`
- Neuter: append one name (`"a_new_summary_name"`) to `SUMMARY_RECORD_KEYS` (the `setdefault` loop gives it a validator, so the module still imports).
- First RED: `FAILED tests/test_utamark_probe.py::test_deploy_fingerprint_is_one_line_and_moves_with_the_vocabulary` (`1 failed, 60 deselected in 5.07s`)
- cmp: no output, exit 0. GREEN: `1 passed, 60 deselected in 5.00s`

## Deviations from Plan

None of Rules 1 to 4. Choices the plan left open, recorded so the reviewer can overrule them:

1. **`take_snapshot` split out of `measure_key`.** `measure_key(view)` is `components_from_snapshot(await take_snapshot(view))`. The G3 verdict table builds each row as a venue fake and takes it through `take_snapshot`, so `gate_outcome` is the gate's own answer. The plan's `measure_key` contract is unchanged.
2. **`usd_value_tracks_tier` prints `field-absent`** (not `false`) when the tiers are not known or a held non-stable coin has no last, because "not measured" is never `false`. The plan wrote it as "tiers known and near(...)".
3. **`non_stable_collateral_off` counts coins with a known-false flag** (the plan's `off` definition), the same set the verdict uses. RESEARCH's table said "not on", which would also count unknown flags.
4. **Summary `verdict_<token>` counts are over measured records only**, so `verdict_unmeasured` counts keys that were measured but unreadable, not ineligible keys.
5. **A record with no held coin is `unmeasured`** (nothing to compare), alongside the plan's "unreadable or empty".
6. The unwrapped attributes of the parent (plain attributes, pure helpers) are told from reads by `inspect.iscoroutinefunction` on the parent's result, so the new file imports no private name and carries no prefix-filter string.
7. Backups for PROOF-01 sat in a fixed session-local directory instead of `mktemp -d` (shell variables do not survive between calls); same `cp` / `cmp` discipline. The directory path is not recorded in any tracked file.

## Private helpers added beyond the plan's artifact list

`take_snapshot`, `_Coin` (with `on` and `off`), `_flag`, `_held_coins`, `Bands`, `_parse_bands`, `_band_map`, `_tier_weight`, `_sum_u`, `_basis_dev`, `_class_flag_on`, `_borrow_present`, `_flags_match_info`, `_codes_join`, `_raw_ratio`, `_show`, `_gate_tolerance`, `_entry_of`, `_result_dict`, `_result_rows`, `_optional_read`, `_last_of`, `_is_count`, `_DEVIATION_KEYS`.

## Notes for the main session (Task 3) and the reviewer

- The tier list is parsed from `result.list[].currency` and `collateralRatioList[]` (`minQty`, `maxQty`, `collateralRatio`; `""` is infinity), the shape RESEARCH quotes from Bybit's page. If the live reply differs, the read still reads `tier_read: ok` but a non-stable coin has no band list, so the tiers read as unknown and the verdict falls to `tier_unread` or `unexplained`; every deciding input is printed.
- The ccxt on the worker is 4.5.89; the local venv is 4.5.85. The summary's `ccxt_version` records which one ran. `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin` is red only locally and was deselected; nothing else was.
- `revalidate_pasted_record(line)` is the check Task 3 step 10 runs on every pasted line.

## Known Stubs

None.

## Threat Flags

None: the script adds no endpoint, auth path or schema; the venue reads are GET only through the view, the database read is one select on `api_keys` through `ReadOnlySupabase`.

## Self-Check: PASSED

- `analytics-service/scripts/utamark_probe.py` and `analytics-service/tests/test_utamark_probe.py` exist and are committed.
- Both task commits are ancestors of HEAD on `phase-301-utamark`.
- Working tree clean after the last restore; `STATE.md` and `ROADMAP.md` untouched.

## Fixer round 1

Findings fixed from `301-REVIEW.md` (MEDIUM and above; IN-01..IN-06 are not touched): CR-01, WR-01 (= SF-H1), SF-H2, SF-M3, SF-M4. Files: `analytics-service/scripts/utamark_probe.py` and `analytics-service/tests/test_utamark_probe.py` only; no `services/` change (the probe calls the gate's own `_drop_bybit_dust_unpriced`). **The fingerprint did not move**: no record key, summary key or verdict token was added, so `deploy_fingerprint()` still prints `utamark 0 1 46 20 11` and the plan's quoted literal stays valid. Tests: 61 became 68 in `tests/test_utamark_probe.py`.

| Finding | Commit |
|---|---|
| CR-01 | `1989a9991` |
| WR-01 / SF-H1 | `aec1f3c22` |
| SF-H2 | `01cd69e72` |
| SF-M3 | `380af1411` |
| SF-M4 | `5ad8a2bd7` |

Each neuter was applied to the fixed file after a byte backup, the RED command was run, the backup was restored with `cp`, `cmp` printed nothing (exit 0), and the same command went GREEN. RED and GREEN command, from `analytics-service/`: `"$PY" -m pytest tests/test_utamark_probe.py -q -p no:cacheprovider -k "<expr>"`.

### CR-01 (`-k open_profit`)
- Test: `test_open_profit_does_not_turn_a_true_haircut_into_unexplained` (a haircut venue with 9,000 of open profit in the USDT coin's equity and usdValue, `totalPerpUPL` 9,000).
- Neuter: in `_sum_uw`, `c.uw` / `c.uw is not None` became `c.u` / `c.u is not None` (the models back on the equity-basis usdValue).
- RED: `E       AssertionError: assert 'haircut_and_index_basis' == 'collateral_ratio_haircut'`, `FAILED tests/test_utamark_probe.py::test_open_profit_does_not_turn_a_true_haircut_into_unexplained`, `1 failed, 61 deselected in 5.29s`
- GREEN: `1 passed, 61 deselected in 5.21s`

### WR-01 / SF-H1 (`-k dust`, `-k pricing_disagreement`)
- Tests: `test_a_dust_sized_unpriced_coin_is_dropped_as_the_gate_drops_it` (haircut venue plus a 0.02 USD coin with no ticker and its collateral off) and `test_a_pricing_disagreement_with_the_gate_reads_false`.
- (a) Neuter: delete the `_drop_bybit_dust_unpriced(unpriced_set, balance)` line from `take_snapshot`. RED: `E       assert True is False` (`our_wallet_unpriced`), `FAILED tests/test_utamark_probe.py::test_a_dust_sized_unpriced_coin_is_dropped_as_the_gate_drops_it`, `1 failed, 63 deselected in 5.51s`. GREEN: `1 passed, 63 deselected in 5.25s`
- (b) Neuter: `all(c.code in bands for c in non_stable if not c.off)` back to `all(c.code in bands for c in non_stable)`. RED: `E       AssertionError: assert 'field-absent' == 0.02` (`tier_haircut_non_stable`), same test, `1 failed`. GREEN: `1 passed, 63 deselected in 5.25s`
- (c) Neuter: the pricing-disagreement branch in `components_from_snapshot` replaced by `if False and (`. RED: `E       AssertionError: assert 'field-absent' is False`, `FAILED tests/test_utamark_probe.py::test_a_pricing_disagreement_with_the_gate_reads_false`, `1 failed, 63 deselected in 5.26s`. GREEN: `1 passed, 63 deselected in 5.24s`

### SF-H2 (`-k "measured_nothing or account_info_failed"`)
- Tests: `test_a_run_that_measured_nothing_exits_1` (the entry has no `totalWalletBalance`) and `test_a_key_whose_account_info_failed_is_unmeasurable_and_the_run_exits_1` (k1's account-info read fails, k2 is healthy, so only the unmeasurable count can fail the run). A key now counts as measured only when its verdict is not `unmeasured` and the replayed gate returned `uta_wallet_mismatch` or a mark; its readings still print. The `unmeasurable_reason` of such a key stays `none` and stderr says `k<n> not measured`. The existing refused-record test now plants its out-of-vocabulary value in `verdict` (it was `gate_outcome`, which now also makes the key unmeasured before the validator sees it); its intent and its expected stderr shape are unchanged.
- Neuter: `measured=measured` became `measured=True` in `run()`.
- RED: `FAILED tests/test_utamark_probe.py::test_a_run_that_measured_nothing_exits_1`, `FAILED tests/test_utamark_probe.py::test_a_key_whose_account_info_failed_is_unmeasurable_and_the_run_exits_1`, `2 failed, 66 deselected in 6.01s`
- GREEN: `2 passed, 66 deselected in 5.78s`

### SF-M3 (`-k unknown_collateral`)
- Test: `test_an_unknown_collateral_flag_is_not_read_as_off` (BTC sent with no flags).
- Neuter: `flags_known = bool(coins)` and `excl = _sum_uw(on_coins) if usd_known else None` (the unknown flag read as off again).
- RED: `E       AssertionError: assert 'collateral_ratio_haircut' == 'unmeasured'`, `FAILED tests/test_utamark_probe.py::test_an_unknown_collateral_flag_is_not_read_as_off`, `1 failed, 66 deselected in 5.56s`
- GREEN: `1 passed, 66 deselected in 5.22s`

### SF-M4 (`-k unreadable_wallet`)
- Test: `test_an_unreadable_wallet_total_is_not_a_zero_wallet` (the balance reply has no `total`).
- Neuter: `totals_read=isinstance(raw_totals, Mapping)` became `totals_read=True` in `take_snapshot`.
- RED: `E       AssertionError: assert 'haircut_and_index_basis' == 'unmeasured'`, `FAILED tests/test_utamark_probe.py::test_an_unreadable_wallet_total_is_not_a_zero_wallet`, `1 failed, 67 deselected in 5.27s`
- GREEN: `1 passed, 67 deselected in 5.21s`

### Verification after the round
- `tests/test_utamark_probe.py`: `68 passed`. Full probe set (utamark, bybit_upnl, bybitreads, derivegaps, ccxt_implicit_contract, the pin test deselected): `359 passed, 1 deselected`.
- `mypy --strict` on the script: `Success: no issues found in 1 source file`; on the test file: the same; on the CI surface (`services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 152 source files`.
- Fingerprint: `utamark 0 1 46 20 11` (unchanged).

## Fixer round 2

Two MEDIUMs from the round-2 silent-failure re-check, both introduced by round 1's `tiers_known` relaxation (`all(c.code in bands for c in non_stable if not c.off)`). Same two files, no `services/` change, **fingerprint unchanged** (`utamark 0 1 46 20 11`). `tests/test_utamark_probe.py`: 68 became 70.

| Finding | Commit |
|---|---|
| R2-SF-M1 | `471369711` |
| R2-SF-M2 | `f4a63e826` |

Both tests use `_spec("exclusion_and_haircut", eth_no_tier=True)`: ETH is off, priced (ticker 3,000) and has no tier row. Same RED/restore/`cmp`/GREEN discipline as round 1; commands from `analytics-service/`: `"$PY" -m pytest tests/test_utamark_probe.py -q -p no:cacheprovider -k "<expr>"`.

### R2-SF-M1 (`-k off_priced_coin`)
- Test: `test_an_off_priced_coin_with_no_tier_row_does_not_lose_the_key_readout` (no exception, `usd_value_tracks_tier` field-absent, the rest of the readout intact).
- Fix: `usd_value_tracks_tier` is read only when `bands_all` (every non-stable coin has a band).
- Neuter: `if usd_known and non_stable and tiers_known and bands_all:` became `if usd_known and non_stable and tiers_known:`.
- RED: `E   KeyError: 'ETH'`, `FAILED tests/test_utamark_probe.py::test_an_off_priced_coin_with_no_tier_row_does_not_lose_the_key_readout`, `1 failed, 68 deselected in 5.63s`
- GREEN: `1 passed, 68 deselected in 5.27s`

### R2-SF-M2 (`-k all_coin_tier`)
- Test: `test_an_off_coin_with_no_tier_row_leaves_the_all_coin_tier_readings_unread` (`tier_haircut_non_stable`, `implied_minus_tier_haircut`, `agrees_tiered_all` field-absent; `agrees_tiered_excluding_off` true and the verdict `exclusion_and_haircut` unchanged).
- Fix: `tier_all` and the tiered non-stable sum (so `tier_haircut_non_stable` and `implied_minus_tier_haircut`) are computed only when `bands_all`.
- Neuter: `if bands_all:` became `if True:` and `if tiers_known and bands_all:` became `if tiers_known:`.
- RED: `E       AssertionError: assert 0.0161 == 'field-absent'`, `FAILED tests/test_utamark_probe.py::test_an_off_coin_with_no_tier_row_leaves_the_all_coin_tier_readings_unread`, `1 failed, 69 deselected in 5.41s`
- GREEN: `1 passed, 69 deselected in 5.28s`

### Consequence for a round-1 test
The dust test asserted `tier_haircut_non_stable == 0.02` for an off dust coin with no tier row; that reading is now field-absent by R2-SF-M2. It now asserts `tier_haircut_non_stable` field-absent and the verdict `exclusion_and_haircut`, which still needs the relaxed `tiers_known`. Re-neutered (the relaxation reverted): RED `E       AssertionError: assert 'tier_unread' == 'exclusion_and_haircut'`, restored with `cp`, `cmp` clean, `1 passed, 69 deselected in 5.23s`.

### Verification after the round
- `tests/test_utamark_probe.py`: `70 passed`. Full probe set (pin test deselected): `361 passed, 1 deselected`.
- `mypy --strict` on the script, the test file and the CI surface: `Success: no issues found in 154 source files`.
