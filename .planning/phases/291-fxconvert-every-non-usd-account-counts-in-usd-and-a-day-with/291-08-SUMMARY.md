---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 08
subsystem: analytics-service MT5 holdings poll
tags: [fx, eur, btc, mt5, holdings, allocator, price-registry, python]
status: complete

requires:
  - plan: 291-01
    provides: native_price_sources (load_unit_prices, price_input_for, PRICE_READ_ERRORS), price_live_balance_stamped, the price-read census
  - plan: 291-02
    provides: EUR_RATES_UNREADABLE_NOTE, the raw_payload.price_basis shape
provides:
  - "_fetch_mt5_account_rows prices a native unit from the price registry"
  - MT5_EUR_NATIVE_UNPRICED_NOTE
  - "raw_payload.price_basis {unit, rate, fixing_day} on a EUR MT5 account row"
affects: [291-10, 291-12, 292 PR-B]
requirements-completed: [FX-02, FX-03]

actuals:
  tokens: 4642           # chars/4 over the realized diff (18566 chars)
  tasks: 2
  commits: 4             # MEASURED: git rev-list --count ${PLAN_HEAD_BEFORE}..HEAD, before this SUMMARY's own commit
plan_head_before: 3c952f56dda2f12046a85bccf5a947420ad1bc11
plan_head_after: df612e1ca7997c2729105e7f3129f52b7ab4c0cf
completed: 2026-12-22
duration: about 25 min from the commit ledger to this summary (orientation before it was not timed)

key-files:
  created: []
  modified:
    - analytics-service/services/allocator_positions.py
    - analytics-service/tests/test_allocator_positions_non_ccxt.py
    - analytics-service/tests/test_native_price_census.py

key-decisions:
  - "No extra admission gate in the poll: unit.native is set only by a successful classify_account_currency, so a unit is priced only after it is admitted. Without the floors row EUR is still skipped."
  - "Two literal raises for the two read-failure notes, not one conditional expression, so the retry-raise AST gate still examines the arm."
---

# Phase 291 Plan 08: MT5 holdings poll on the price registry Summary

A EUR MT5 account is now one holdings row in USD at the ECB fixing, stamped with the fixing's own
day, or is left out by name in euro words; a BTC account's output is byte-identical to the base
commit.

**This plan is PR-B and is HELD until 155.2 passes (P-12).** Nothing was pushed and no PR was
opened. 292 PR-B (#1560, open when checked) edits the same poll's skip condition: whichever of the
two PR-Bs merges second rebases. This diff does not change the skip condition, `MT5_NON_USD_NOTE`
or anything of 292's.

EUR still needs its `_NATIVE_FLOORS` row (291-12). Until then the poll skips a EUR account as
before, and the arms here admit EUR through a test-only monkeypatch (`_admit_eur`, which 291-12
deletes).

## What changed

- The `if unit.native:` block makes one `load_unit_prices(unit.code, day, day)` read for the latest
  completed UTC day and prices one unit with `price_live_balance_stamped`.
- A EUR row carries `quantity_unit` "EUR", the rate as `mark_price`, and `raw_payload.price_basis`
  `{unit, rate, fixing_day}`. A BTC row has no `price_basis`.
- No price: BTC keeps `MT5_NATIVE_UNPRICED_NOTE`; EUR returns
  `MT5_EUR_NATIVE_UNPRICED_NOTE` (`No ECB fixing from {start} to {day}; left out of holdings.`,
  `{start}` = `{day}` minus `FX_MAX_CARRY_DAYS`), still typed `NativeUnpricedNote`.
- A failed read raises `AllocatorHoldingsSyncTransientError`: `EUR_RATES_UNREADABLE_NOTE` for EUR,
  `MT5_BTC_CLOSES_UNREADABLE_NOTE` for BTC.
- The unused imports (`read_btc_closes`, `BtcClosesReadError`, `price_live_balance`) are removed.

## Venue documentation

MQL5 Account Properties page, read 2026-12-22: `ACCOUNT_EQUITY` is "Account equity in the deposit
currency" and `ACCOUNT_CURRENCY` is "Account currency". A EUR account's equity is therefore a
number of euros.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 RED | ae97891ad | test(291-08): add the failing EUR arm for the MT5 holdings poll |
| 1 GREEN | 7890293b0 | feat(291-08): the MT5 holdings poll prices a native unit from the price registry |
| 2 RED | 949997ac7 | test(291-08): add the failing arms for a EUR account with no fixing |
| 2 GREEN | df612e1ca | feat(291-08): a EUR account with no ECB fixing is left out by name |

**The census is red between 7890293b0 and df612e1ca** (the plan puts the census update in Task 2,
and Task 1's verify does not run it). Carry or squash the four commits together.

## Results

All runs: the shared venv, from `analytics-service/`, `-p no:cacheprovider`, under the shared heavy
lock.

- `node scripts/verify-plan-anchors.mjs` on 291-08-PLAN.md: `claims: 10 checked`,
  `OK: 1 plan file(s), no stale claims.`
- Step 0 baseline (the plan's two files): `228 passed, 1 warning in 15.82s`
- Task 1 RED: `E       assert (1, 61950.0) == (0, 1.0842)`,
  `1 failed, 92 deselected, 1 warning in 14.00s`
- Task 1 GREEN: `229 passed, 1 warning in 15.53s`
- Tracer gate, re-run after the Task 1 commit: `229 passed, 1 warning in 15.47s`
- Task 2 RED (the two plan files and the census): `4 failed, 233 passed, 1 warning in 18.17s`
  (`test_mt5_poll_eur_without_a_fixing_is_left_out_by_name`,
  `test_mt5_eur_unpriced_note_fits_sixty_characters`, `test_census_every_site_is_listed`,
  `test_census_no_listed_site_vanished`). The sixty-character arm failed here only on the missing
  constant name (`AttributeError`), not on a length; N8-G is its assertion-level RED.
- Task 2 GREEN (Task 2's verify files): `237 passed, 1 warning in 17.67s`
- mypy strict, the plan's command: `Success: no issues found in 155 source files`
- Final Python run, 36 files (the plan's verify files, the tests that read this module or walk
  `services/` source, and others matched by the same name and tree searches), `-n 2`:
  `1945 passed, 1 skipped, 510 warnings in 102.41s (0:01:42)`. The one skip is
  `tests/test_mt5_validate.py:722: got empty parameter set for (observation)`, not touched by
  this plan.
- Not run: 11 test files that mention `allocator_positions` as importers or in text only:
  `test_ana_recon_audit`, `test_cron_router`, `test_ingestion_mt5`, `test_job_worker`,
  `test_marksource_cross_curve`, `test_mt5_sync_path`, `test_native_unpriced_marker_reader`,
  `test_okx_inverse_positions`, `test_positions`, `test_upnl_venues`,
  `test_upnl_venues_binance`. A grep of them for `read_btc_closes`, `BtcClosesReadError` and
  `price_live_balance` has no hit. Left to CI.
- The TypeScript tests that read the module's source
  (`holdings-history-reader-census`, `computed-at-reader-census`, `latest-holdings-per-key`,
  `holding-compare-adapter`), vitest: `Test Files  4 passed (4)`, `Tests  303 passed (303)`
- full suite: not run locally (machine load); left to CI on the PR

Acceptance counts: `read_btc_closes()` in non-comment lines of `allocator_positions.py` 0;
`MT5_EUR_NATIVE_UNPRICED_NOTE` 3; the BTC note's literal 1; the tracer test's definition 1.

## BTC byte-identity evidence

A throwaway test (outside the commits, deleted after use) dumped the poll's rows as JSON, the
warning and its type, or the raised type and message, for eight BTC cases: priced, with credit,
negative equity, a non-round float, only an older close, no price source, a NaN close, and a failed
read. The dump was taken twice at `3c952f56d` before any edit (identical) and once on the final
tree. `cmp` of base and final is silent; both are
sha256 `77c19d809e06bcef9ae0e3ada5eec702efd688cbf9c0dbc02d6c4a21cafd0456`.

## PROOF-01 records

Each record: a byte copy of `services/allocator_positions.py` outside the repo, one edit, `cmp`
confirms the edit applied, the run, `cp` back, `cmp` confirms byte equality, the run again. Command:
`lockf -k /tmp/quantalyze-heavy.lock <venv python> -m pytest <args> -q -p no:cacheprovider`.

**N8-A** (read the BTC closes for every native unit: price with
`"BTC", await load_unit_prices("BTC", day, day)`). Args:
`tests/test_allocator_positions_non_ccxt.py tests/test_native_price_census.py -k "eur_account_at_the_ecb_rate or census"`

```
edit applied (cmp differs): True
RED   E       assert (1, 61950.0) == (0, 1.0842)
      E       AssertionError: site count changed (found, listed): {('services/allocator_positions.py', '_fetch_mt5_account_rows', 'load_unit_prices'): (2, 1)}
      2 failed, 4 passed, 95 deselected, 1 warning in 14.74s
restored byte-identical (cmp): True
GREEN 6 passed, 95 deselected, 1 warning in 15.09s
```

The first RED line is (BTC reader await count, mark price): the BTC reader was awaited and the EUR
account was marked at the BTC close.

**N8-B** (`fixing_day` stamped with the valuation day, `day.isoformat()`). Args:
`tests/test_allocator_positions_non_ccxt.py -k eur_account_at_the_ecb_rate`

```
edit applied (cmp differs): True
RED   E         {'price_basis': {'unit': 'EUR', 'rate': 1.0842, 'fixing_day': '2026-12-20'}} != {'price_basis': {'unit': 'EUR', 'rate': 1.0842, 'fixing_day': '2026-12-18'}}
      1 failed, 95 deselected, 1 warning in 12.49s
restored byte-identical (cmp): True
GREEN 1 passed, 95 deselected, 1 warning in 12.49s
```

**N8-C** (the EUR case formatted with `MT5_NATIVE_UNPRICED_NOTE`). Args:
`tests/test_allocator_positions_non_ccxt.py -k eur_without_a_fixing`

```
edit applied (cmp differs): True
RED   E         - No ECB fixing from Dec 16 to Dec 20; left out of holdings.
      E         + No BTC close stored for Dec 20 yet; left out of holdings.
      1 failed, 95 deselected, 1 warning in 12.66s
restored byte-identical (cmp): True
GREEN 1 passed, 95 deselected, 1 warning in 12.93s
```

**N8-D** (`{start}` computed as `day` minus 5 days). Same args.

```
edit applied (cmp differs): True
RED   E         - No ECB fixing from Dec 16 to Dec 20; left out of holdings.
      E         + No ECB fixing from Dec 15 to Dec 20; left out of holdings.
      1 failed, 95 deselected, 1 warning in 12.62s
restored byte-identical (cmp): True
GREEN 1 passed, 95 deselected, 1 warning in 12.49s
```

**N8-E** (a EUR read failure returns the unpriced note instead of raising). Args:
`tests/test_allocator_positions_non_ccxt.py -k eur_read_failure`

```
edit applied (cmp differs): True
RED   E       Failed: DID NOT RAISE AllocatorHoldingsSyncTransientError
      1 failed, 95 deselected, 1 warning in 13.17s
restored byte-identical (cmp): True
GREEN 1 passed, 95 deselected, 1 warning in 12.66s
```

**N8-F** (added: `price_basis` written for every native unit, so the shipped BTC arm is shown to
bite through the retargeted double). Args:
`tests/test_allocator_positions_non_ccxt.py -k prices_a_btc_account_at_the_latest_completed_close`

```
edit applied (cmp differs): True
RED   E         Left contains 1 more item:
      E         {'price_basis': {'fixing_day': '2026-10-08', 'rate': 61950.0, 'unit': 'BTC'}}
      1 failed, 95 deselected, 1 warning in 13.09s
restored byte-identical (cmp): True
GREEN 1 passed, 95 deselected, 1 warning in 12.69s
```

**N8-G** (added after the first summary commit: the EUR note lengthened to "left out of your
holdings."). Args: `tests/test_allocator_positions_non_ccxt.py -k eur_unpriced_note_fits_sixty_characters`

```
edit applied (cmp differs): True
RED   E               AssertionError: No ECB fixing from Jan 26 to Jan 30; left out of your holdings.
      E               assert 63 <= 60
      1 failed, 95 deselected, 1 warning in 13.40s
restored byte-identical (cmp): True
GREEN 1 passed, 95 deselected, 1 warning in 12.83s
```

## Deviations from Plan

**1. [Rule 3 - Blocking] The BTC test double moved to the name the registry reads.**
- **Found during:** Task 1 GREEN.
- **Issue:** `_freeze_clock_and_closes` patched `ap.read_btc_closes`. The poll no longer reads that
  name, so every shipped BTC arm would have lost its double.
- **Fix:** the helper patches `services.benchmark.read_btc_closes` (the conftest fixture from
  291-07 carries it to the registry). One `setattr` and its docstring; no expected value changed.
  `conftest.py` is not edited.
- **Commit:** 7890293b0

**2. The census edit replaces two listed names and lowers the ceiling.** The poll's two
`pending-pr-b` rows became `load_unit_prices` and `price_live_balance_stamped`, both `registry`;
`PENDING_PR_B` went from 3 to 1 (`build_mark_read`, 291-10) and `PENDING_PR_B_CEILING` moved with
it. N8-A shows the count is still enforced.

**3. The EUR read-failure arm was green on arrival.** The plan's Task 1 action already asks for the
EUR read-failure raise, so Task 2's arm for it had no RED of its own; N8-E is its RED.

**4. N8-F and N8-G are extra neuters.**

Also: the `NativeUnpricedNote` docstring and the block's comment were reworded to cover both units.

## TDD Gate Compliance

Both tasks have a `test` commit followed by a `feat` commit. `gsd_run check tdd-red-evidence` on a
pytest JUnit report returned `RED_EVIDENCE_OK` / `target_test_failed` for both targets
(`test_mt5_poll_values_a_eur_account_at_the_ecb_rate`: expected the BTC reader not awaited and mark
1.0842, got one await and 61950.0;
`test_mt5_poll_eur_without_a_fixing_is_left_out_by_name`: expected the EUR note, got the BTC note).
Semantic assessment: each failed on the planned assertion, not on collection or setup.

## Known limits

- The two log lines in the block still say "closes" / "close" for a EUR unit (shipped log text,
  left as it is).
- As for BTC, a EUR account at or below zero equity on a day with no fixing gets the no-fixing note
  and no row, not the floored $0 row.
- Dashboard copy that follows the `native_unpriced` record was not examined by this plan; it
  belongs to the UI plans (CONTEXT R-8: a EUR key never shows the BTC sentence).
- The 60-character pin does not show how the note fits on a phone; that is the founder's UAT.

## Known Stubs

None.

## Self-Check: PASSED

The three modified files exist; commits ae97891ad, 7890293b0, 949997ac7 and df612e1ca are
ancestors of HEAD.
