---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 02
subsystem: analytics-service / derive epilogue and allocator equity compose
tags: [aum, aum_basis, aum_reading_day, key_terminals, basis, reading_day, proof-01]
requires: [289-01]
provides:
  - services/aum_basis.py (AUM_BASIS_TOKENS, _BASIS_BY_VENUE, aum_basis_for, aum_reading_day, aum_basis_fields)
  - key_inputs gains the present-only pair aum_basis / aum_reading_day, written by the key-mode derive epilogue from the final anchor
  - read_aum_basis (never raises) and the aum_basis_by_key keyword on compose_allocator_equity
  - key_terminals[].basis and key_terminals[].reading_day filled from the pair (null when the row predates 289, is malformed, or the venue is out of scope)
affects: [289-03, 289-05 to 289-13]
tech-stack:
  added: []
  patterns: [closed token set beside a venue-by-arm table, present-only additive key_inputs pair, never-raising reader with a counts-only warning, static scan with a self-test]
key-files:
  created:
    - analytics-service/services/aum_basis.py
    - analytics-service/tests/test_aum_basis.py
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/services/allocator_equity_compose.py
    - analytics-service/tests/test_nav_marks_compose_roundtrip.py
    - analytics-service/tests/test_allocator_equity_dropped_day_pnl.py
    - analytics-service/tests/test_allocator_equity_terminals.py
key-decisions:
  - "Basis tokens are the closed pair account_equity / wallet_only; venue by arm: OKX and MT5 account_equity on every arm, Bybit and Binance account_equity on a stored mark and wallet_only on the live read, Deribit, sFOX and any other venue write nothing (rulings (a), (c))"
  - "The arm is derived once from the FINAL _anchor_mark in the epilogue, never at the assignment sites"
  - "read_aum_basis reads any malformed pair as not recorded and never raises; the compose job counts the malformed rows and logs the count only"
status: complete
commits: 3
plan_head_before: b38fc5b3070c783bf1666b9eef6353325a10aa73
plan_head_after: c06dc7fb85ab7d49cc36a44fe4d8ac829cc53ac4
actuals:
  tokens: 10000   # chars/4 over the realized diff (39,950 chars), plan_head_before..plan_head_after
  tasks: 3
  commits: 3
completed: 2026-12-20
---

# Phase 289 Plan 02: AUM basis named per key Summary

Each key's persisted anchor now names its basis (account equity, or wallet-only) and the day the reading rests on, in `key_inputs`, and the compose copies both onto that key's `key_terminals` entry; no displayed figure moved.

## What changed

- `services/aum_basis.py` (new, pure): `AUM_BASIS_TOKENS`, the one `_BASIS_BY_VENUE` table (stored-mark arm, live-read arm), `aum_basis_for`, `aum_reading_day`, `aum_basis_fields`. No holdings, position-size or contract-size word appears in it.
- `job_worker.py`, key-mode epilogue: one function-local import and one `_key_inputs_payload.update(aum_basis_fields(...))` directly after the realized-terminal update. `mark_day` comes from the FINAL `_anchor_mark` (after the label-day lookup and the stale-mark block); `realized_terminal_day` is read back from the payload; `live_read_at` is `_mark_read_at`. Nothing near the ladder, `_anchor_basis` or any Bybit line changed.
- `allocator_equity_compose.py`: `read_aum_basis(payload) -> tuple[str, str] | None` beside `read_native_key_inputs` (never raises); the keyword-only `aum_basis_by_key` (validated, `ValueError` on a bad value, the `failing_key_exit_by_key` voice) fills each terminal's `basis` and `reading_day`; the docstring paragraph from 289-01 was updated.
- `job_worker.py`, compose job: `read_aum_basis` import, the `aum_basis_by_key` / `aum_basis_malformed` declarations beside `realized_terminal_by_key`, the read in the per-key `key_inputs` loop, one counts-only warning after the loop, and `aum_basis_by_key=aum_basis_by_key or None` in the `_compose` closure.
- Tests: new `tests/test_aum_basis.py` (46 tests); the two key-set pins updated; one stale 289-01 pin updated (see Deviations).

### Basis table and the venue docs it rests on

| Venue | Stored mark | Live read | Field the arm reads |
|---|---|---|---|
| OKX | account_equity | account_equity | `totalEq`: "Total account assets denominated in USD" (OKX v5 `GET /api/v5/account/balance`, https://www.okx.com/docs-v5/en/); open profit is the account `upl`, "Unrealized PnL across all open cross-margin positions at the account level, in USD" |
| Bybit | account_equity | wallet_only | mark: `totalEquity`, "Account total equity (USD): sum Asset Equity by USD value of each asset" (Bybit v5 `GET /v5/account/wallet-balance`, https://bybit-exchange.github.io/docs/v5/account/wallet-balance); live: per-coin `walletBalance` and `totalWalletBalance`, "Account wallet balance (USD)", where `totalMarginBalance` is the wallet balance plus `totalPerpUPL`, i.e. open profit is not in the wallet figure |
| MT5 | account_equity | account_equity | `account_info().equity`, MQL5 `ACCOUNT_EQUITY`: "Account equity in the deposit currency" (https://www.mql5.com/en/docs/constants/environment_state/accountinformation); `ACCOUNT_BALANCE` and `ACCOUNT_PROFIT` are separate fields |
| Binance | account_equity | wallet_only | mark: marked equity; live: USDT total, realized only (CONTEXT ruling (c); no Binance doc was part of the plan's list) |

The OKX, Bybit and MQL5 docs were fetched on 2026-12-20 and the quoted field descriptions are verbatim from those pages.

## Census

- Step 0, 59-file derive census on the untouched tree (`pytest $(grep -l 'run_derive_broker_dailies_job' tests/*.py)`): `2606 passed, 1 skipped, 685 warnings in 371.75s (0:06:11)` (the plan's HEAD figure was 2596 passed, 1 skipped; the floor of 2596 holds).
- Step 6, the same 59 files after Task 1's code (source unchanged since): `2606 passed, 1 skipped, 685 warnings in 177.92s (0:02:57)`. The count is the same because the census list is chosen by the string `run_derive_broker_dailies_job`, which the new test file does not contain; the new file's 46 tests run in the other commands below.
- 22-file compose census (`grep -l 'run_derive_allocator_equity_job\|compose_allocator_equity' tests/*.py`), final: `1058 passed, 4 warnings in 24.90s`.
- `tests/test_aum_basis.py tests/test_allocator_equity_dropped_day_pnl.py tests/test_nav_marks_compose_roundtrip.py tests/test_allocator_equity_terminals.py`: no failure (`92 passed` for the first two after Task 2; `112 passed` for aum_basis, roundtrip and terminals after Task 1).
- mypy strict (`services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 153 source files`.
- Full suite once from `analytics-service/` (serial, `pytest -q -p no:cacheprovider`): `20 failed, 23926 passed, 108 skipped, 7 xfailed, 4414 warnings in 915.80s (0:15:15)`. All 20 failures are environment mismatches in files this plan does not touch, none involves a compose, derive, terminal or key_inputs test:
  - `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin` (installed ccxt 4.5.64 against the requirements pin 4.5.89, message printed by the test itself);
  - 17 in `tests/test_metrics.py` and 1 in `tests/test_qstats_gate.py` (`test_rank05_quantstats_pin_is_still_0_0_86`, the quantstats parity and `fig03` live-mirror arms: the local quantstats is not the pinned version);
  - `tests/test_xdist_group_is_real.py::test_shared_db_group_runs_on_one_worker_in_serial_order` (pytest-xdist is not installed locally; CI runs `pytest -n auto`).
  I did not re-run them on the base tree. They are not claimed as passing and not fixed (scope boundary).

## PROOF-01 records

Every neuter was applied to a byte copy kept in the session scratch directory (`aum_basis.bak`, `job_worker.bak`, `compose.bak`, `test_aum_basis.bak`), restored with `cp`, and checked with `cmp` (no output on equality, the shell printed `cmp ok`) and `git diff --quiet` where the file was committed. No git checkout, restore or stash was used. Command, from `analytics-service/`: `python3 -m pytest tests/test_aum_basis.py -q -p no:cacheprovider` (narrowed with `-k` where noted).

| Id | Edit (neuter) | First RED line | After `cp` + `cmp` |
|---|---|---|---|
| N2-A Bybit live named equity | `aum_basis.py`: `"bybit": ("account_equity", "wallet_only"),` became `("account_equity", "account_equity")` | `FAILED tests/test_aum_basis.py::test_basis_table[bybit-live]`, also `[padded-venue]`, `::test_fields_are_both_or_neither`, `::test_basis_through_the_derive[bybit-live]`; `4 failed, 42 passed in 11.59s` | `cmp ok`, tree clean, `46 passed in 12.14s` |
| N2-B arm set too early | `job_worker.py` (epilogue call): `mark_day` passed only when the anchor mark's day equals `mark_day_for(_mark_read_at)`, i.e. the label-day lookup, ignoring the stale-mark assignment | `FAILED tests/test_aum_basis.py::test_basis_through_the_derive[okx-unreadable-older-mark]` with `assert '2026-03-10' == '2026-03-08'` (the pair stays, but its reading day becomes the label day); `1 failed, 10 passed, 35 deselected in 12.25s` (`-k through_the_derive`) | `cmp ok`, tree clean, `11 passed, 35 deselected in 11.98s` |
| N2-C native day ignored | `aum_basis.py`: the `if native_key: return realized_terminal_day` branch of `aum_reading_day` removed | `FAILED tests/test_aum_basis.py::test_basis_through_the_derive[mt5-btc-live]` with `assert '2026-10-08' == '2026-10-06'`, and `::test_reading_day_rule` (`assert '2026-03-10' == '2026-03-05'`); `2 failed, 44 passed in 11.68s` | `cmp ok`, tree clean, `46 passed in 11.27s` |
| N2-D reader raises | `allocator_equity_compose.py`: the `try/except (TypeError, ValueError)` around `_strict_iso_day` in `read_aum_basis` removed | `FAILED tests/test_aum_basis.py::test_a_malformed_basis_reads_as_not_recorded[non-iso-day]` (the job ends `failed`: `derive_allocator_equity: corrupt persisted input — key_inputs aum_reading_day: not an ISO day`), plus the five `test_read_aum_basis_never_raises_on_a_malformed_pair[...]` arms (its last assertion feeds a non-string day); `6 failed, 40 passed in 11.89s` | `cmp ok`, tree clean, `46 passed in 11.37s` |
| N2-E planted holdings word | `aum_basis.py`: a docstring line `Never reads value_usd.` added | `FAILED tests/test_aum_basis.py::test_compose_path_never_reads_holdings[services/aum_basis.py-def aum_basis_for]` with `AssertionError: services/aum_basis.py names 'value_usd'`; `1 failed, 2 passed, 43 deselected in 11.35s` (`-k "never_reads_holdings or planted_read"`) | `cmp ok`, tree clean, `3 passed, 43 deselected in 11.17s` |
| N2-F emptied scan input | `tests/test_aum_basis.py`: `_read_compose_path_file` returns `""` instead of the file text | `FAILED tests/test_aum_basis.py::test_compose_path_never_reads_holdings[services/allocator_equity_compose.py-def compose_allocator_equity]` and `[services/aum_basis.py-def aum_basis_for]`, both on the non-empty assertion (`... read empty: a scan of nothing proves nothing`); `2 failed, 1 passed, 43 deselected in 11.10s` | `cmp ok`, `3 passed, 43 deselected in 10.84s` |

Tracer RED (Task 1, before any source edit), `python3 -m pytest tests/test_aum_basis.py -q -p no:cacheprovider`: `KeyError: 'aum_basis'` in `test_okx_stored_mark_basis_reaches_the_terminal` and `test_okx_live_read_names_the_label_day`; `2 failed, 18 passed in 48.75s`. After Steps 2 to 6: `112 passed in 57.44s` (aum_basis, roundtrip, terminals).

## `job_worker.py` hunk headers

`git diff b38fc5b30 HEAD -- analytics-service/services/job_worker.py` (`46 insertions(+)`, no deletion):

```
@@ -13393,6 +13393,25 @@ async def run_derive_broker_dailies_job(job: dict[str, Any]) -> DispatchResult:   (epilogue, after the realized-terminal update)
@@ -20550,6 +20569,7 @@ async def run_derive_allocator_equity_job(                                       (import block)
@@ -21137,6 +21157,11 @@ async def run_derive_allocator_equity_job(                                      (declarations)
@@ -21352,6 +21377,15 @@ async def run_derive_allocator_equity_job(                                      (per-key key_inputs loop)
@@ -21473,6 +21507,15 @@ async def run_derive_allocator_equity_job(                                      (counts-only warning after the loop)
@@ -22266,6 +22309,9 @@ async def run_derive_allocator_equity_job(                                      (_compose closure call)
```

No hunk touches `_ccxt_full_history_verdict`, `run_derive_broker_dailies_job`'s Bybit realized-era code, `_read_bybit_uta_mark`, `fetch_bybit_stable_wallet_with_status` or the Bybit live-anchor line (Phases 300 and 301); `git diff b38fc5b30 HEAD -- .../job_worker.py` has no changed line naming any of them. Against the merge base with `origin/main` (0b67834ad) `job_worker.py` shows the same `46 insertions(+)` and nothing else; the ship step re-checks the merge (Phases 300 and 301 are in flight).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A 289-01 pin expected `reading_day`/`basis` null through the real derive**
- **Found during:** Task 1 (`112 tests, 1 failed`)
- **Issue:** `test_okx_key_terminal_is_the_curve_last_point_and_the_stored_mark` in `tests/test_allocator_equity_terminals.py` (a file the plan does not list) pinned the pre-289-02 post-deploy state, `reading_day: None, basis: None`, for the OKX key composed after a real derive. That is exactly what this plan changes.
- **Fix:** the expected terminal is now `reading_day: "2026-03-10"`, `basis: "account_equity"` (the stored 03-10 mark), with the docstring saying so. The direct-compose arm `test_terminals_sum_to_curve_last`, which passes no `aum_basis_by_key`, still asserts None and is unchanged.
- **Files modified:** `analytics-service/tests/test_allocator_equity_terminals.py`
- **Commit:** d861b1912

**2. [Plan wording] The `balance_error` null-anchor arm is not re-derived in `test_a_dust_or_failed_read_writes_no_basis`**
- The test covers the OKX dust key and the BTC `native_unpriced` key (both real derives); the Binance `balance_error` key is pinned by the absence assertion added to `test_a_ccxt_key_persists_the_payload_it_always_did`, which keeps its exact key set. The derive helper cannot set `balance_error` without a new fixture.

### Found while writing the arms (not a code defect)

- The `mt5-btc-live` literal was first typed as `2026-10-07`. The BTC fixture's deposit (its last ledger event) is on 10-06, so the realized terminal day is `2026-10-06`; the literal was corrected from the fixture's own deposit date, not from the observed value, and it differs from the label day `2026-10-08`, which is what makes N2-C bite.
- `test_a_legacy_row_composes_with_a_null_basis` compares the composes with `inputs.composed_at` removed from both: it is the run's own clock stamp. Everything else is byte-equal.

### Auth gates

None.

## Findings for the orchestrator (not fixed here)

1. **A departed key's terminal reads basis null.** The compose job reads the pair only in the per-key (live, counted) loop, as the plan names it. A departed key whose end day equals the curve's last day (ruling (f)) has a terminal, and its row's pair is not read, so its basis and reading day are null ("not recorded"). Reading `read_aum_basis(departed_payload)` beside `read_realized_terminal(departed_payload)` in the departed branch (about `job_worker.py:21246`) would fill it. Left out: it is outside the plan's named regions.
2. **A native key composed under T1** (anchor null in its own row, re-anchored by the compose job at its realized level) has no pair in its row, so its terminal basis is null, as the plan's flagged assumption says.
3. **MT5 USD: the stored and the live arm cannot be told apart by day in the fixture.** The frozen clock labels 10-08, which is also the last stored mark's day, so both rows of `test_basis_through_the_derive` read `account_equity` / `2026-10-08`. The arms are not distinguished by basis for MT5 either way (both account_equity), so no assertion is lost.
4. **The Binance stored-mark arm has no derive-level arm** (the plan lists the Binance live read only); it is covered by `test_basis_table[binance-stored]`.
5. **Full-suite environment failures** listed under Census (ccxt pin, quantstats pin and parity, missing pytest-xdist). They are present in this local environment independent of this plan.

## Known Stubs

None. `basis` and `reading_day` are null by contract for a pre-289 row, a malformed pair, an out-of-scope venue and a null-anchor key; that is the documented "not recorded", not a stub.

## Threat Flags

None new. T-289-04 (spoofed basis): one table, one arm derivation from the final anchor, neutered by N2-A and N2-B. T-289-05 (tampered stored pair): closed token set plus strict ISO day, neutered by N2-D. T-289-06: the warning carries a count and the allocator id only (the job's existing logging idiom), never a key id, day, venue or amount; `test_a_malformed_basis_reads_as_not_recorded` asserts the key id is absent.

## Self-Check: PASSED

- Files exist: `analytics-service/services/aum_basis.py`, `analytics-service/tests/test_aum_basis.py`, and the five modified files.
- Commits are ancestors of HEAD: d861b1912, 974b21dbe, c06dc7fb8.
- Acceptance greps: `def aum_basis_for` in `aum_basis.py` = 1; `aum_basis_fields` in `job_worker.py` >= 2; `aum_basis_by_key` in `job_worker.py` >= 3; `def read_aum_basis` in the compose = 1; `"aum_basis", "aum_reading_day"` in the roundtrip test >= 1; `def test_basis_through_the_derive` = 1; `aum_basis` in `test_allocator_equity_dropped_day_pnl.py` >= 1; `def test_compose_path_never_reads_holdings` = 1.
- `STATE.md` and `ROADMAP.md` were not modified.
