---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 07
subsystem: analytics-service MT5 key-mode derive
tags: [fx, eur, btc, mt5, allocator, anchor, price-registry, python]
status: complete

requires:
  - plan: 291-01
    provides: native_price_sources (load_unit_prices, price_input_for, PRICE_READ_ERRORS), price_live_balance_stamped, the price-read census
  - plan: 291-06
    provides: job_worker._EUR_RATES_UNREADABLE_MESSAGE
provides:
  - "job_worker: _unit_prices (a UnitPrices | None) in place of _btc_closes; _mt5_priced_unit; every MT5 key-mode price site fed by one load_unit_prices read"
  - "tests/conftest.py: the registry's BTC read follows services.benchmark.read_btc_closes, so a derive test doubles one name"
affects: [291-08, 291-10, 291-12]
requirements-completed: [FX-02, FX-06]

actuals:
  tokens: 10334          # chars/4 over the realized code diff (41337 chars)
  tasks: 3
  commits: 6             # MEASURED: git rev-list --count ${PLAN_HEAD_BEFORE}..HEAD, incl. the first SUMMARY commit cb2cd50af
plan_head_before: 5b39b97c0fb6963aa6588b10d214db8fedc94e83
plan_head_after: 2a33ccfe679de1e17f68c39176cac27759f68c6e
completed: 2026-12-22
duration: about 50 min from the first scratch file (orientation before it was not timed)

key-files:
  created: []
  modified:
    - analytics-service/services/job_worker.py
    - analytics-service/tests/test_derive_allocator_equity_job.py
    - analytics-service/tests/test_native_price_census.py
    - analytics-service/tests/conftest.py

key-decisions:
  - "A unit is priced only when classification admitted it (it has floors) and the registry has a source for it. An unsupported EUR key stays skipped until 291-12 adds the floors row."
  - "The marked NAV takes the series only when it is BTC, so a EUR mark is still refused native_unit until 291-10."
---

# Phase 291 Plan 07: MT5 key-mode derive on the price registry Summary

The MT5 derive now prices a native account from that unit's own series (BTC closes or ECB
fixings) through one registry read, and a BTC key writes exactly what it wrote before.

**This plan is PR-B and is HELD until 155.2 passes (P-12).** Nothing was pushed and no PR was
opened by this plan.

## DECISION TAKEN (phase agent, 2026-12-22): the clock pin counts seven calls

The recommended option below was accepted: the count in `test_one_clock_per_derive` is 7 and its
docstring says seven. The pin still bites: with the new call passed `_mt5_default_clock` it reads
`1 failed, 78 deselected`; restored from the byte copy (`cmp` clean) it reads
`1 passed, 78 deselected`, and the whole file `79 passed`. The original question follows as lineage.

### The question as raised: one shipped test was red

`tests/test_mt5_server_clock.py::test_one_clock_per_derive` fails:
`AssertionError: 7 offset-carrying calls: [... 'deal_utc_day']`, `assert 7 == 6`
(`1 failed, 1929 passed, 1 skipped, 430 warnings in 56.58s` over the 36 extra files below).

The pin counts the offset-carrying calls inside `run_derive_broker_dailies_job` and expects
exactly six. The plan's read window ("the earliest UTC deal day this derive read minus one
day") cannot be computed without a seventh: `deal_utc_day(..., _mt5_clock)`. The plan and the
pin contradict each other, so the expectation was not edited and the call was not moved out of
the pin's sight.

- **Recommended:** change the pin's count from 6 to 7 (and "six" to "seven" in its docstring).
  The new call passes `_mt5_clock`, so the pin's purpose (one clock per derive) still holds
  and its stray-clock check already covers the new site. One parser of deal time stays.
- Alternative: take the lower bound from the raw deal times with a wider margin and no clock.
  No pin edit, but a second reading of a deal's `time`.
- Alternative: read fixings from a fixed early date. No deal walk, but it drops the CONTEXT
  window ("the key's first return day through the latest completed UTC day").

The first alternative and the third would also change the window asserted by
`test_key_mode_eur_anchor_is_priced_at_the_ecb_fixing`.

## What changed

- One `load_unit_prices` read per derive replaces the BTC-only closes read. Its window runs from
  the day before the first deal to the latest completed UTC day (BTC ignores it).
- The persisted balance, the anchor, the flow instants and the converter read that series. The
  stored balance date is the price's own day (`rate_day`), so a carried EUR fixing keeps its date.
- A failed EUR read is transient with `_EUR_RATES_UNREADABLE_MESSAGE`; a failed BTC read keeps
  `_MT5_BTC_CLOSES_UNREADABLE_MESSAGE`. Strategy mode stays best-effort.
- No annualisation code, no migration, no package.

## Venue documentation

MQL5 account properties page (read 2026-12-22): `ACCOUNT_EQUITY` is "Account equity in the
deposit currency" and `ACCOUNT_CURRENCY` is "Account currency". A EUR account's equity is
therefore a number of euros.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 RED | 1c4d6ec1f | test(291-07): add the failing EUR MT5 anchor arm and pin the BTC key_inputs payload |
| 1 GREEN | 475ab3175 | feat(291-07): the MT5 derive prices a native unit from the price registry |
| 2 | f05da8bae | test(291-07): pin EUR flows, interior gaps, a missing latest rate and a failed rate read |
| 3 | 69b9de7f7 | test(291-07): the census shows the MT5 derive's price sites routed through the registry |
| docs | cb2cd50af | docs(291-07): plan summary with the PROOF-01 records, the BTC literals and the deviations |
| follow-up | 2a33ccfe6 | test(291-07): pin that a EUR flow with no rate is named, not persisted |

BASE (the plan's base commit): `5b39b97c0fb6963aa6588b10d214db8fedc94e83`.

## Results

All runs: Python on the repo's pins, from `analytics-service/`, `-p no:cacheprovider`, under the
shared heavy lock.

- `node scripts/verify-plan-anchors.mjs` on 291-07-PLAN.md: `claims: 16 checked`,
  `OK: 1 plan file(s), no stale claims.`
- Baseline at BASE, 22 files (the three Step 0 files plus the other derive and census files):
  `1041 passed, 102 warnings in 61.60s (0:01:01)`
- Task 1 RED (the two new arms): `E       AssertionError: Expected mock to have been awaited once. Awaited 0 times.`,
  `1 failed, 2 passed, 194 deselected, 1 warning in 9.19s` (the 2 passes are the BTC
  byte-identity shapes, which pin BASE).
- Task 1 GREEN, derive and MT5 branch files: `285 passed, 22 warnings in 15.52s`
- Task 2 arms against the BASE `job_worker.py` (byte swap, restored, `cmp` clean):
  `5 failed, 196 deselected, 1 warning in 10.37s`. On the routed file:
  `5 passed, 196 deselected, 1 warning in 10.29s`
- Task 3 census RED: `2 failed, 3 passed, 1 warning in 10.77s`
  (`test_census_every_site_is_listed`, `test_census_no_listed_site_vanished`); GREEN:
  `5 passed, 1 warning in 9.21s`
- Final, the same 22 files: `1048 passed, 102 warnings in 59.76s`
- mypy strict, the plan's command: `Success: no issues found in 155 source files`
- 36 further files that read `job_worker.py` as source or drive a BTC MT5 derive, run after
  the first pass: `1 failed, 1929 passed, 1 skipped, 430 warnings in 56.58s` (the failure is
  the open decision above)
- The derive test file after the follow-up commit: `202 passed, 4 warnings in 19.27s`
- full suite: not run locally (machine load); left to CI on the PR

The 22 files: `test_derive_allocator_equity_job`, `test_mt5_derive_branch`,
`test_native_price_census`, `test_native_price_sources`, `test_mt5_parity_purity`,
`test_allocator_equity_native_unpriced`, `test_nav_marks_reads`, `test_nav_marks_l4_read`,
`test_nav_marks_derive_apply`, `test_nav_marks_compose_roundtrip`,
`test_nav_mark_before_refusal_venues`, `test_aum_venue_oracles`,
`test_allocator_equity_writer_basis`, `test_benchmark_since_census`,
`test_bybitreads_census_pins`, `test_computation_error_provenance_census`,
`test_computed_at_stamp_census`, `test_raw_5xx_census`, `test_unbounded_select_census`,
`test_stamp_io_exhaustive`, `test_mt5_abandon_roster`, `test_mt5_shutdown_roster`.

## Census sizes

`PENDING_PR_B` 8 before, 3 after (`PENDING_PR_B_CEILING` moved with it). Left pending:
the two holdings-poll sites (291-08) and `build_mark_read` (291-10). Five `job_worker` sites
are now `registry`.

## BTC byte-identity evidence

1. `test_key_mode_btc_payload_is_byte_identical[deposit]` and `[hole]` compare the whole
   `key_inputs` payload (minus the wall-clock `anchor_asof`) with exact equality against
   literals recorded at BASE. Both passed before and after the routing.
2. A throwaway capture, outside the repo, dumped every database write of eight BTC derives
   (six key-mode shapes including a failed read, two strategy-mode shapes) with wall-clock
   fields removed. The BASE dump was deterministic across two runs and the dump on the final
   tree is byte-identical to it (`cmp`, sha256 `779301d2ec32a799...`).

The literals:

```json
{
  "deposit": {
    "anchor_null_reason": null, "anchor_usd": 72600.0,
    "aum_basis": "account_equity", "aum_reading_day": "2026-10-07",
    "composed_day_pnl": [
      {"pnl_usd": 0.0, "utc_day_iso": "2026-10-04"}, {"pnl_usd": 0.0, "utc_day_iso": "2026-10-05"},
      {"pnl_usd": 0.0, "utc_day_iso": "2026-10-06"}, {"pnl_usd": 9300.0, "utc_day_iso": "2026-10-07"}
    ],
    "composed_flows": [{"flow_usd": 3300.0, "utc_day_iso": "2026-10-07"}],
    "dropped_day_pnl": [{"pnl_usd": 0.0, "utc_day_iso": "2026-10-04"}],
    "flows": [{"usd_signed": 3300.0, "utc_day_iso": "2026-10-07"}],
    "native_unit": "BTC",
    "nav_mark": {"mark_day": "2026-10-08", "nav_usd": 72600.0, "open_pnl_usd": 0.0,
                 "marked_at": "2026-10-09T10:00:00+00:00"},
    "priced_through": "2026-10-07",
    "realized_terminal_day": "2026-10-07", "realized_terminal_usd": 72600.0,
    "returns_stamp": [
      {"return": 0.0, "utc_day_iso": "2026-10-05"}, {"return": 0.0, "utc_day_iso": "2026-10-06"},
      {"return": 0.15500000000000025, "utc_day_iso": "2026-10-07"}
    ],
    "segment_terminals": [], "unpriced_days": [], "venue": "mt5"
  },
  "hole": {
    "anchor_null_reason": null, "anchor_usd": 69120.0,
    "aum_basis": "account_equity", "aum_reading_day": "2026-10-08",
    "dropped_day_pnl": [{"pnl_usd": 0.0, "utc_day_iso": "2026-10-04"}],
    "flows": [{"usd_signed": 1220.0, "utc_day_iso": "2026-10-05"}],
    "native_unit": "BTC",
    "nav_mark": {"mark_day": "2026-10-08", "nav_usd": 69120.0, "open_pnl_usd": 0.0,
                 "marked_at": "2026-10-09T10:00:00+00:00"},
    "priced_through": "2026-10-08",
    "realized_terminal_day": "2026-10-08", "realized_terminal_usd": 69120.0,
    "segment_terminals": [{"level_usd": 59780.0, "utc_day_iso": "2026-10-05"}],
    "unpriced_days": ["2026-10-06", "2026-10-07"], "venue": "mt5"
  }
}
```

## PROOF-01 records

Each record: a byte copy of `services/job_worker.py`, one edit, the test, `cp` back, `cmp`
(`cmp: restored byte-identical`, `job_worker.py equals HEAD`), then the test again. Command:
`python -m pytest tests/test_derive_allocator_equity_job.py -k <test> -q -p no:cacheprovider`.

**N7-A** (map EUR to the BTC closes at the price read:
`"BTC" if _mt5_priced_unit == "EUR" else _mt5_priced_unit`), test
`test_key_mode_eur_anchor_is_priced_at_the_ecb_fixing`

```
RED   E       AssertionError: Expected mock to not have been awaited. Awaited 1 times.
      1 failed, 196 deselected, 1 warning in 8.84s
GREEN 1 passed, 196 deselected, 1 warning in 8.52s
```

**N7-B** (store `_priced.day.date()` instead of `_priced.rate_day`), same test

```
RED   At index 0 diff: {... 'account_balance_usdt_close_date': '2026-12-20'} != {... 'account_balance_usdt_close_date': '2026-12-18'}
      1 failed, 196 deselected, 1 warning in 9.73s
GREEN 1 passed, 196 deselected, 1 warning in 8.32s
```

**N7-C** (price the anchor with `price_live_balance` on an inline BTC series, 61950.00 on
2026-12-20, so the anchor assertion itself is shown to bite), same test

```
RED   E       assert 3097500000.0 == 54000.0 ± 1.0e-09
      1 failed, 196 deselected, 1 warning in 9.17s
GREEN 1 passed, 196 deselected, 1 warning in 11.84s
```

**N7-D** (read the flow instants from a BTC series), test
`test_key_mode_eur_flow_takes_its_days_carried_rate`

```
RED   At index 0 diff: ('2026-12-19', 61950000.0, 61950000.0) != ('2026-12-19', 1080.0 ± 1.0e-09, 1080.0 ± 1.0e-09)
      1 failed, 200 deselected, 1 warning in 9.05s
GREEN 1 passed, 200 deselected, 1 warning in 8.63s
```

**N7-E** (forward-fill missing days inside `_convert_native_key_to_usd`), tests
`test_key_mode_eur_interior_gap_names_the_days` and (second run)
`test_key_mode_eur_flow_on_a_day_without_a_rate_is_named_and_not_persisted`

```
RED   E       AssertionError: assert [] == ['2026-12-09'... '2026-12-11']
      1 failed, 200 deselected, 1 warning in 10.60s
GREEN 1 passed, 200 deselected, 1 warning in 9.29s

Second run, both gap arms, after the flow arm was added:
RED   E       AssertionError: assert [] == ['2026-12-09'... '2026-12-11']
      E       AssertionError: assert [{'utc_day_is...gned': 530.0}] == []
      2 failed, 200 deselected, 1 warning in 16.40s
GREEN 2 passed, 200 deselected, 1 warning in 18.51s
```

**N7-F** (give a failed EUR read the BTC message), test
`test_key_mode_eur_rate_read_failure_is_transient`

```
RED   - derive_broker_dailies: the stored EUR rates were not readable — retrying
      + derive_broker_dailies: the stored BTC prices were not readable — retrying
      1 failed, 200 deselected, 1 warning in 9.92s
GREEN 1 passed, 200 deselected, 1 warning in 9.14s
```

## Deviations from Plan

**1. [Rule 1 - Bug] The plan's routing condition would have priced a unit that is not admitted.**
- **Found during:** Task 1.
- **Issue:** the key-mode unsupported-currency arm builds a native `AccountUnit` for EUR.
  Gating on `price_input_for(code) is not None` alone, as the plan states, would read ECB rates
  and convert an unsupported EUR key before 291-12, against two shipped pins
  (`test_key_mode_a_non_btc_native_code_is_never_priced_with_btc_closes`,
  `test_key_mode_unsupported_currency_is_skipped_like_a_native_one`).
- **Fix:** `_mt5_priced_unit` is set only inside the successful classification.
- **Commit:** 475ab3175

**2. [Rule 3 - Blocking] A fourth file, `tests/conftest.py`.**
- **Found during:** Task 1 GREEN.
- **Issue:** `native_price_sources` binds `read_btc_closes` at import, so the derive tests'
  double on `services.benchmark.read_btc_closes` no longer reached the derive. 13 shipped BTC
  arms failed:
  - `test_nav_marks_reads`: `test_mt5_btc_account_is_priced_at_the_closed_days_close_in_both_modes`
    `[key-mode]`, `[strategy-mode]`;
    `test_mt5_btc_account_with_no_close_for_the_closed_day_writes_no_mark`
    `[no-price-source-key-mode]`, `[only-an-older-close-key-mode]`
  - `test_nav_marks_derive_apply`: `test_mt5_btc_strategy_series_applies_in_native_units`,
    `test_strategy_rows_roll_back_to_every_stored_mark[mt5_btc]`
  - `test_nav_marks_compose_roundtrip`: `test_mt5_btc_key_mode_compose_reproduces_every_mark`,
    `test_mt5_btc_key_deposit_made_before_the_read_is_priced_and_counted_in_the_mark_day`,
    `test_moved_btc_flow_priced_at_the_mark_day_close`,
    `test_moved_btc_flow_kept_before_its_own_close_lands`
  - `test_mt5_derive_branch`:
    `test_btc_account_derives_a_native_series_end_to_end[priced-at-the-latest-completed-close]`
  - `test_nav_mark_before_refusal_venues`:
    `TestOneWritePerDeriveOnMt5::test_a_clean_derive_writes_the_mark_once[btc]`,
    `TestASameDayRetryKeepsTheStoredMark::test_mt5[good-read]`
- **Fix:** one autouse fixture that delegates the registry's name to the benchmark name. No
  shipped test line was removed or edited. 291-08 and 291-10 are covered by the same fixture.
- **Commit:** 475ab3175

**3. Task 2's code landed with Task 1.** Task 1's rename through the whole branch already routed
the flow instants and the converter, so the Task 2 arms were green on arrival. Their RED was
recorded against the BASE `job_worker.py` instead.

**4. Test additions beyond the plan's list.** `_derive_mt5_key` gained a `now` keyword; the
rate double sits under `read_eur_rates` (on `fx_rates.read_eur_fixings`) so the carry rule in
the tests is the real one; the flow arm records the re-priced `FlowInstant`s, because only the
marked-NAV apply reads them and N7-D would otherwise be unobservable.

**5. A sixth EUR arm and a one-line helper.**
`test_key_mode_eur_flow_on_a_day_without_a_rate_is_named_and_not_persisted` covers the plan's
truth that such a flow is not persisted; the plan's behaviour list had no arm for it. It is a
separate arm because a timed flow inside a holed key withholds the segment terminals (shipped
164.6.6.2.3 behaviour). `_admit_eur` keeps `setitem` and `_NATIVE_FLOORS` on one line, so
291-12's line-based count sees it.

## TDD Gate Compliance

- No RED evidence record was made and `gsd_run check tdd-red-evidence` was not run. The RED
  lines in this summary were read from the pytest output.
- Task 2 has no `test` then `feat` pair: its code landed with Task 1 (deviation 3).
- Task 1's RED commit also carries the two BTC byte-identity shapes, which pass at BASE by
  design.
- Tracer gate: the tracer's verify is automated only. It passed on the Task 1 code
  (`285 passed`) before Task 2 began; no separate re-run was logged.

## Plan claims that did not hold

- `grep -a -v '^\s*#' job_worker.py | grep -a -c '_btc_closes'` cannot print 0: the pattern
  also matches `read_btc_closes` in the Bybit and unit-switch sites the plan leaves alone. It
  prints 6. Counted as a whole word, `_btc_closes` went from 8 lines to 0.
- "`price_input_for(code) is not None`" as the whole routing condition (deviation 1).
- The read window and "every shipped BTC derive test passes" cannot both hold with
  `test_one_clock_per_derive` (the open decision).
- The other acceptance counts hold: `load_unit_prices` 2 lines (at least 1),
  `def test_key_mode_eur_` 6, the tracer's name 1, removed lines in the two shipped derive test
  files against BASE 0.
- Interior gap: the two days without a rate are named, and so is the day after them
  (2026-12-11), which pairs against a missing day. This is the shipped BTC hole rule.

## Known limits

- A EUR derive whose price read and anchor pricing fall on opposite sides of 00:00Z gets a NULL
  `native_unpriced` anchor for that run, because the rate window ends on the day that was
  latest at read time. BTC reads every stored close, so it is unaffected.
- A failed EUR read logs "stored EUR closes unreadable": the shipped log text, kept because a
  shipped test matches it.

## Known Stubs

None.

## Self-Check: PASSED (files and commits)

The four modified files and this summary exist; commits 1c4d6ec1f, 475ab3175, f05da8bae,
69b9de7f7 and 2a33ccfe6 are ancestors of HEAD. The self-check covers files and commits only; the
decision above was taken by the phase agent afterwards.
