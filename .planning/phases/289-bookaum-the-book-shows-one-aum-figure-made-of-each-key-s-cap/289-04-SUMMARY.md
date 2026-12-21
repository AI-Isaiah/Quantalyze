---
phase: 289-bookaum-the-book-shows-one-aum-figure-made-of-each-key-s-cap
plan: 04
subsystem: analytics-service / allocator holdings poll (MT5)
tags: [mt5, account_info, credit, raw_payload, diagnostic, proof-01]
status: complete
requires:
  - phase: 287
    provides: FIND-13 (MT5 credit inferred, not measured) and the founder ruling "Yes, store it" of 2026-12-20
provides:
  - "raw_payload.credit on every MT5 allocator_holdings row (float as reported, or null)"
affects: [289 BAUM-02 MT5 equity basis (the measurement it rests on), any post-155.2 credit ruling]
actuals:
  tokens: 2200
  tasks: 2
  commits: 2
plan_head_before: 7b4d6ba08814e3366f562a9135e9863491abbbf7
plan_head_after: 448fc765aa1e44544e5b613c58287719d5e2ceb4
tech-stack:
  added: []
  patterns: ["diagnostic extraction: absent / non-numeric / non-finite reads as None, never 0.0"]
key-files:
  created: []
  modified:
    - analytics-service/services/allocator_positions.py
    - analytics-service/tests/test_allocator_positions_non_ccxt.py
key-decisions:
  - "credit is stored beside currency, equity and balance with the same 'not reported' shape as balance; it feeds no figure and has no reader (CONTEXT F-9)"
requirements-completed: [BAUM-02, PROOF-01]
---

# Phase 289 Plan 04: MT5 credit stored Summary

The MT5 holdings poll now stores `account_info().credit` in each MT5 row's `raw_payload` (float in the deposit currency as reported, `None` when absent, non-numeric or non-finite), changes no figure of the row, and a scan test proves no Python module reads it.

## Commits

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `38d65ca66` | credit extraction in `_fetch_mt5_account_rows`, `"credit": credit` in the raw_payload dict, stored / not-reported x4 / no-figure x3 arms, BTC raw_payload pin extended with `"credit": None` |
| 2 | `448fc765a` | `test_no_reader_reads_the_mt5_credit` (scan of the shared Python surface minus the writer) |

`commits: 2` is the measured `git rev-list --count 7b4d6ba0..HEAD` at SUMMARY write time (the SUMMARY commit follows).

## Venue documents read (fetched 2026-12-20T16:05Z)

- MQL5 Python `account_info`: https://www.mql5.com/en/docs/python_metatrader5/mt5accountinfo_py. "Return info in the form of a named tuple structure (namedtuple). Return None in case of an error." Its `account_info()._asdict()` example lists `balance=99511.4`, `credit=0.0`, `profit=41.82`, `equity=99553.22` (MetaTrader5 package 5.0.29): `credit` is a field of the namedtuple the facade materializes.
- MQL5 account properties: https://www.mql5.com/en/docs/constants/environment_state/accountinformation. `ACCOUNT_CREDIT`: "Account credit in the deposit currency", type `double`. Hence it is stored as reported, never converted (a BTC-deposit account reports credit in BTC).
- Facade check: `Mt5Client.account_info` materializes the whole namedtuple through `_materialize`/`_coerce`; a float passes through unchanged, so `info.get("credit")` receives what the gateway forwards. Whether the `mt5linux` gateway forwards a real value is the post-deploy measurement (VALIDATION manual-only row, RESEARCH A2); if it does not, every row stores null and no code changes.

## Census lines

- Step 0, untouched tree: `215 passed in 14.27s` (`tests/test_allocator_positions_non_ccxt.py tests/test_allocator_positions.py`), matching the plan's 215.
- Step 3, after the change: `223 passed in 13.93s` (215 + 8 new Task 1 arms). After Task 2: `224 passed in 13.68s`.
- Credit gate: `-k credit` is `9 passed` (stored 1, not-reported 4, no-figure 3, no-reader 1).
- mypy strict (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 152 source files`.
- Acceptance greps: `info.get("credit")` 1, `"credit": credit` 1, `def test_mt5_credit_is_stored` 1, `def test_no_reader_reads_the_mt5_credit` 1.
- HEAD count of readers before writing the Task 2 arm (hand grep of `"credit"` / `'credit'` over `services/ routers/ scripts/ main.py main_worker.py`): 1 line, `services/mt5_parity_report.py:78` `"credit": 3,`. That is the MT5 DEAL_TYPE name table (a deal-type code), not a read of the stored raw_payload field, and it matches neither scan form (`raw_payload`+`credit` on one line, or `["credit"]`). So the reader count is 0, and no pre-existing reader exists. `src/` selects no `raw_payload` outside `src/lib/database.types.ts` and a test file. The only Python reader of the MT5 holdings raw_payload (`services/job_worker.py`, `price_gap`) does not touch credit.

## PROOF-01 records

Method for every neuter: byte backup of `analytics-service/services/allocator_positions.py` in the session scratch directory, edit a working copy in place, run `python3 -m pytest tests/test_allocator_positions_non_ccxt.py -q -p no:cacheprovider -k credit -x` from `analytics-service/`, restore with `cp`, `cmp` (no output, printed `restored-cmp-clean`), then GREEN. No `git checkout`, `restore` or `stash` was used.

**N4-A (field dropped).** Neuter: delete the line `"credit": credit,` from the `_cap_raw_payload({...})` dict.
- RED, first: `E       KeyError: 'credit'` / `FAILED tests/test_allocator_positions_non_ccxt.py::test_mt5_credit_is_stored` / `1 failed, 83 deselected in 12.28s`.
- Restored, `cmp` clean, GREEN: `9 passed, 83 deselected in 10.94s`.

**N4-B (credit leaks into the figure).** Neuter: `equity_usd = max(equity, 0.0)` becomes `equity_usd = max(equity, 0.0) + (credit or 0.0)`.
- RED, first: `E       assert 123706.78 == 123456.78` / `FAILED ...::test_mt5_credit_is_stored` (its value assertion, first in file order) / `1 failed, 83 deselected in 11.23s`.
- Without `-x`, every arm that can see it went RED: `test_mt5_credit_is_stored`, `test_mt5_credit_changes_no_figure[usd]`, `[btc]`, `[non-positive-equity]` (`4 failed, 5 passed`).
- Restored, `cmp` clean, GREEN: `9 passed`.

**N4-C (0.0 for "not reported").** Neuter: both failure branches of the credit extraction set `credit = 0.0` instead of `None`.
- RED, first: `E       assert 0.0 is None` / `FAILED ...::test_mt5_missing_or_malformed_credit_is_not_reported[omitted]` / `1 failed, 1 passed, 83 deselected in 11.24s`.
- Without `-x`: `[omitted]`, `[non-numeric]`, `[nan]`, `[inf]` and `test_mt5_credit_changes_no_figure[usd|btc|non-positive-equity]` RED (`7 failed, 2 passed`); the last three fail on their `rows_without[0]["raw_payload"]["credit"] is None` assertion.
- Restored, `cmp` clean, GREEN: `9 passed`.

**N4-D (extra, the no-reader gate itself).** Neuter: append `_PLANTED = {"raw_payload": {}}["raw_payload"].get("credit")` to `services/job_worker.py` (byte backup, `cp` back, `cmp` clean).
- RED: `E       AssertionError: a module reads the MT5 raw_payload credit: {'.../analytics-service/services/job_worker.py': 1}` / `FAILED ...::test_no_reader_reads_the_mt5_credit` / `1 failed, 91 deselected in 11.62s`.
- Restored, GREEN: `1 passed, 91 deselected in 11.62s`. The test also carries its own scanner self-test (planted line counts 1, comment counts 0, the deal-type `"credit": 3,` counts 0) and an anti-vacuity bound (at least 50 files walked, `services/job_worker.py` and the writer both in the walk).

## Deviations from Plan

None, with two small shape choices inside the plan's latitude:
- The credit block carries its own comment (what, why, F-9) directly above itself instead of one extra sentence appended to the balance comment. Behaviour is identical to the plan's "copy the balance block exactly".
- N4-D was added beyond the plan's N4-A..C to see the no-reader arm itself go RED on a real planted reader.

## Known Stubs

None.

## Threat Flags

None. `raw_payload.credit` is service-written to an owner-scoped row that `src/` never selects; T-289-09 (credit reaching a figure) is covered by N4-B and the no-reader scan, T-289-10 (malformed credit killing the sync) by N4-C and the `[non-numeric]`/`[nan]`/`[inf]` arms.

## Post-deploy measurement (manual, not done here)

After the worker deploys and one MT5 poll runs, read one MT5 row's `raw_payload` through the Supabase MCP (marker query first) to see whether the `mt5linux` gateway forwards a real credit. Nothing consumes it; deciding whether MT5 equity includes credit is a founder ruling after 155.2.

## Self-Check: PASSED

- `analytics-service/services/allocator_positions.py` and `analytics-service/tests/test_allocator_positions_non_ccxt.py`: modified and committed.
- Commits `38d65ca66` and `448fc765a` are ancestors of HEAD.
- STATE.md and ROADMAP.md untouched.
