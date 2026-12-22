---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 01
subsystem: analytics-service
tags: [fx, native-to-usd, price-registry, census, oracle]
status: complete
requires:
  - phase: 290-fxrates
    provides: fx_rates.read_eur_rates (dense, the only home of the 4-day carry), FxRate, FxFixingsReadError
provides:
  - "native_price_sources: PRICE_INPUT_BY_UNIT, PRICE_INPUT_TOKENS, PRICED_NATIVE_UNITS, PRICE_READ_ERRORS, price_input_for, load_unit_prices, and the UnitPrices re-export"
  - "native_to_usd: UnitPrices, PricedBalance, price_live_balance_stamped, the unit guard in UsdSeriesConverter(load_closes, unit='BTC')"
  - "EUR oracle cases read by both runtimes; TypeScript unit guard on convertNativeReturnsToUsd"
  - "test_native_price_census: CENSUS, PENDING_PR_B, floors-vs-registry invariant"
affects: [291-02, 291-07, 291-08, 291-09, 291-10, 291-11, 291-12]
requirements-completed: [FX-02]
plan_head_before: e0641a46555a5b844bc1e4aa63d119e3f4fc1624
plan_head_after: f90539965445b2f85118954c102286ab2eee95cc
actuals:
  tokens: 11450
  tasks: 3
  commits: 3
tech-stack:
  added: []
  patterns:
    - "per-unit price registry: unit code -> loader -> UnitPrices(series, stamp_day)"
    - "AST census keyed by (file, enclosing qualname, name) so it survives line drift"
key-files:
  created:
    - analytics-service/services/native_price_sources.py
    - analytics-service/tests/test_native_price_sources.py
    - analytics-service/tests/test_native_price_census.py
  modified:
    - analytics-service/services/native_to_usd.py
    - analytics-service/tests/test_native_to_usd.py
    - analytics-service/tests/fixtures/native_to_usd_oracle.json
    - src/lib/factsheet/native-to-usd.ts
    - src/lib/factsheet/native-to-usd.test.ts
key-decisions:
  - "UnitPrices lives in native_to_usd (pure) and is re-exported by native_price_sources: the MT5 parity engine's import closure includes native_to_usd and the purity test scans every import, TYPE_CHECKING ones too"
  - "The census counts every Load reference (call or bare callback), not only calls"
  - "The converter drop log reason is now 'no price source' (was 'no BTC price source') because the converter is unit-parameterised; no test pins the text"
---

# Phase 291 Plan 01: FX-02 leaf half Summary

One converter now prices any registered unit from that unit's own daily USD price series: a EUR amount goes from a stored ECB fixing to a stamped USD price through one path, the carry lives only in 290's reader, a failed read raises, and a census fails on any unreviewed price-read site. BTC output is unchanged.

BASE (Task 1 Step 0, `git rev-parse HEAD`): `e0641a46555a5b844bc1e4aa63d119e3f4fc1624`. `verify-plan-anchors.mjs`: 22 claims checked, OK. HEAD baseline of the quick command (`tests/test_native_to_usd.py tests/test_account_unit.py tests/test_price_rule.py tests/test_fx_rates.py`): `151 passed in 13.81s`.

## Commits

| Task | Commit | Subject |
|---|---|---|
| 1 (tracer) | a83d10e59 | feat(291-01): a stored ECB fixing prices a EUR balance through the per-unit registry, stamped with the fixing's own date |
| 2 | b76e87b29 | feat(291-01): the shared oracle prices EUR in both runtimes, and a series is priced only by prices in its own unit |
| 3 | f90539965 | feat(291-01): the strategy-side converter prices only its own unit, and a census fails on any unreviewed price-read site |

## What was built

- `services/native_price_sources.py` (new): the registry `{"BTC": "btc_close", "EUR": "eur_rate"}` (read-only `MappingProxyType`), `price_input_for`, and `load_unit_prices(unit, first_day, last_day)`. BTC reads `read_btc_closes()` once (window ignored) and keeps usable closes, stamp = close day. EUR clamps `first_day` to `last_day`, awaits `read_eur_rates`, keeps only days whose value is an `FxRate` (stamp = `FxRate.fixing_date`), returns `None` when no day has a rate. An unregistered code raises `ValueError` naming the code. Neither branch catches `PRICE_READ_ERRORS`.
- `services/native_to_usd.py`: `UnitPrices`, `PricedBalance(usd, day, rate, rate_day)`, `price_live_balance_stamped` (the exact-day rule of `price_live_balance`, with the price's own stamp: Monday 2026-12-21 prices Sunday the 20th at the Friday 2026-12-18 fixing and stamps 2026-12-18). `price_live_balance` keeps its signature and body apart from the parameter rename. `btc_closes` is renamed `prices` in `_usable_closes`, `convert_native_returns_to_usd`, `convert_native_levels_to_usd`, `price_live_balance` (pure rename; no keyword caller exists, the full suite proves it). The stale "database CHECK" comment is corrected (no CHECK constrains `data_quality_flags.native_unit`; RESEARCH Q7).
- `UsdSeriesConverter(load_closes, unit="BTC")`: a series whose unit differs is dropped and named without reading anything; the loader is awaited only when some series carries the converter's own unit. No caller changed (every construction uses the default).
- Oracle: four hand-computed EUR cases (`eur_weekend_carry_priced`, `eur_good_friday_to_easter_monday_carry_priced`, `eur_five_day_gap_is_absent`, `eur_orientation_is_usd_per_eur`). Both runtimes pass them within 1e-12. No BTC case value changed (`git diff -U0 BASE -- <fixture> | grep -a -c '^-.*"value"'` prints 0).
- TypeScript `convertNativeReturnsToUsd`: third parameter is `prices` with an optional `unit` tag; returns `[]` when `(prices.unit ?? "BTC") !== unit`. Shipped callers pass `BtcCloses` (no tag, read as BTC), so their output is identical.
- `tests/test_native_price_census.py`: AST census of `services/`, `routers/`, `scripts/` and the top-level entry modules (`main.py`, `main_worker*.py`, `sentry_init.py` call none of the seven names), `CENSUS` (37 keyed sites with reason classes), `PENDING_PR_B` (8 sites, ceiling 8), and `test_every_native_unit_with_floors_has_a_price_source`.

## Step 1 census output (Task 3, verbatim from the plan's grep)

```
services/strategy_matching.py:62:        return await read_btc_closes()
services/strategy_matching.py:138:        existing, unconvertible = await UsdSeriesConverter(_best_effort_btc_closes).convert(
services/benchmark.py:556:        return await read_btc_closes()
services/benchmark.py:561:async def read_btc_closes() -> pd.Series | None:
services/mt5_read.py:216:        unit = classify_account_currency(info.get("currency"))
services/account_unit.py:96:def classify_account_currency(raw: object) -> AccountUnit:
services/nav_marks.py:334:            price_live_balance(float(equity), native_unit, btc_closes, marked_at)
services/nav_marks.py:344:            open_priced = price_live_balance(float(open_pnl), native_unit, btc_closes, marked_at)
services/unit_switch_series.py:260:        unit = classify_account_currency(switch.coin)
services/unit_switch_series.py:266:    close_by_day = {ts.date().isoformat(): close for ts, close in _usable_closes(closes).items()}
services/native_price_sources.py:84:        closes = await read_btc_closes()
services/native_price_sources.py:87:        usable = _usable_closes(closes)
services/allocator_positions.py:1268:        unit = classify_account_currency(raw_ccy)
services/allocator_positions.py:1420:            closes = await read_btc_closes()
services/allocator_positions.py:1436:        one_unit = price_live_balance(1.0, unit.code, closes, now)
services/native_to_usd.py:101:def _usable_closes(prices: pd.Series) -> dict[pd.Timestamp, float]:
services/native_to_usd.py:132:    closes = _usable_closes(prices)
services/native_to_usd.py:187:    closes = _usable_closes(prices)
services/native_to_usd.py:222:def price_live_balance(
services/native_to_usd.py:251:    close = _usable_closes(prices).get(day)
services/native_to_usd.py:299:    price = _usable_closes(prices.series).get(day)
services/job_worker.py:1030:        _balance_unit = classify_account_currency(info.get("currency"))
services/job_worker.py:5901:            closes = await read_btc_closes()
services/job_worker.py:5906:            priced = price_live_balance(1.0, "BTC", closes, self._now)
services/job_worker.py:5909:                priced = price_live_balance(1.0, "BTC", await read_btc_closes(), self._now)
services/job_worker.py:6432:    close_by_day = _usable_closes(closes) if closes is not None else {}
services/job_worker.py:6640:    close_by_day = _usable_closes(closes)
services/job_worker.py:10569:                        price_live_balance(equity, unit.code, _btc_closes, _utc_now())
services/job_worker.py:11178:                _mt5_unit = classify_account_currency(_mt5_info.get("currency"))
services/job_worker.py:11341:                    _btc_closes = await read_btc_closes()
services/job_worker.py:11611:                _close_by_day = _usable_closes(_btc_closes) if _btc_closes is not None else {}
services/job_worker.py:12358:                stored_closes = await read_btc_closes()
services/job_worker.py:12367:                ts.date().isoformat(): value for ts, value in _usable_closes(closes).items()
services/job_worker.py:12379:                    _reread = await read_btc_closes()
services/job_worker.py:12386:                        for ts, value in _usable_closes(closes).items()
services/job_worker.py:13591:            _live_priced = price_live_balance(
routers/simulator.py:350:    _usd = UsdSeriesConverter(get_btc_closes)
routers/match.py:1939:            _usd = universe["_usd_converter"] = UsdSeriesConverter(get_btc_closes)
routers/portfolio.py:858:        _usd = UsdSeriesConverter(get_btc_closes)
routers/portfolio.py:1922:    _usd = UsdSeriesConverter(get_btc_closes)
routers/portfolio.py:2223:    _usd = UsdSeriesConverter(get_btc_closes)
routers/portfolio.py:2765:                _usd = UsdSeriesConverter(get_btc_closes)
scripts/mt5offset_dry_run.py:159:        floors = classify_account_currency(currency).floors
scripts/mt5_soak.py:1106:            unit = classify_account_currency(info.get("currency"))
scripts/flowtiming_dry_run.py:187:    resolved = classify_account_currency(unit)
```

The AST census (`CENSUS`) keys these by enclosing function; the pending-pr-b sites are the key-mode and poll sites in `allocator_positions._fetch_mt5_account_rows` (price + read), `job_worker._convert_native_key_to_usd`, `run_derive_broker_dailies_job` (close map + read), its `_persist_account_unit` and `_run_key_mode_compose_epilogue`, and `nav_marks.build_mark_read`.

## PROOF-01 records

Method for every record: byte backup of the touched file to a scratch directory outside the repo, neuter by a small scripted edit, run, restore with `cp`, `cmp` printed `cmp-ok` (no output from `cmp`, then the echo), then GREEN. No git checkout, restore or stash was used. Runner: `python3 -m pytest <files> -q -p no:cacheprovider` from `analytics-service/`; TypeScript: `npx vitest run src/lib/factsheet/native-to-usd.test.ts`.

### Task 1 (tracer)

- **RED before code.** Command `python3 -m pytest tests/test_native_price_sources.py -q -p no:cacheprovider`. Line: `E   ImportError: cannot import name 'native_price_sources' from 'services'`, `1 error in 9.86s`.
- **GREEN.** Same command after the module and twin: `22 passed in 11.60s`. Verify command `tests/test_native_price_sources.py tests/test_native_to_usd.py tests/test_fx_rates.py`: `107 passed in 13.60s`. mypy (CI command): `Success: no issues found in 155 source files`.
- **N1-A** (edit: in `load_unit_prices`, `if unit == "BTC":` becomes `if unit in ("BTC", "EUR"):`, so EUR takes the BTC branch). Command: the file above. RED: `FAILED tests/test_native_price_sources.py::test_eur_balance_is_priced_from_the_stored_fixing_end_to_end` (also `test_christmas_carry_is_three_days_and_priced`, `test_four_day_carry_is_priced_and_five_is_not`, `test_a_failed_eur_read_raises_never_empty`, `test_no_fixing_in_reach_is_none_not_an_empty_series`, `test_window_after_the_latest_day_is_clamped`), `6 failed, 16 passed in 12.28s`. Restored, `cmp-ok`. GREEN: `22 passed`.
- **N1-B** (edit: `PricedBalance(usd=amount * price, ...)` becomes `amount / price`). RED: `FAILED ...::test_eur_balance_is_priced_from_the_stored_fixing_end_to_end`, `...::test_christmas_carry_is_three_days_and_priced`, `...::test_four_day_carry_is_priced_and_five_is_not`, and four `test_btc_stamped_twin_agrees_with_price_live_balance[...]`, `7 failed, 15 passed in 11.65s`. Restored, `cmp-ok`. GREEN: `22 passed`.
- **N1-C** (edit: `stamps[pd.Timestamp(d)] = fx.fixing_date` becomes `= d`, the valuation day). RED: `FAILED ...::test_eur_balance_is_priced_from_the_stored_fixing_end_to_end` (rate_day 2026-12-18 expected), `...::test_christmas_carry_is_three_days_and_priced`, `...::test_four_day_carry_is_priced_and_five_is_not`, `...::test_window_after_the_latest_day_is_clamped`, `4 failed, 18 passed in 12.86s`. Restored, `cmp-ok`. GREEN: `22 passed`.
- **N1-D** (edit: wrap `await read_eur_rates(first_day, last_day)` in `try/except FxFixingsReadError: return None`). RED: `FAILED tests/test_native_price_sources.py::test_a_failed_eur_read_raises_never_empty`, `1 failed, 21 passed in 12.68s`. Restored, `cmp-ok`. GREEN: `22 passed`.

### Task 2

- **TypeScript RED before the guard.** Command `npx vitest run src/lib/factsheet/native-to-usd.test.ts`. Lines: `× a EUR series given untagged (BTC) closes is not priced at all`, `× a BTC series given prices tagged EUR is not priced either`, `AssertionError: expected [ { date: '2027-01-05', …(1) } ] to deeply equal []`, `Tests  2 failed | 35 passed (37)`. The Python oracle and the TypeScript oracle `it.each` were already GREEN on the four EUR cases before any code change (`69 passed`, `33 passed`): the arithmetic needs no change, as RESEARCH Q1 predicted.
- **GREEN.** `Tests  37 passed (37)`; Python `tests/test_native_to_usd.py tests/test_native_price_sources.py`: `91 passed in 11.37s`.
- **N2-A** (edit in `convert_native_returns_to_usd`: `if d not in closes:` becomes `if d not in closes and d in (prev, cur):`, i.e. a missing interior calendar day is treated as covered). Command `python3 -m pytest tests/test_native_to_usd.py -q -p no:cacheprovider`. RED: `FAILED tests/test_native_to_usd.py::test_every_fixture_case_matches_its_hand_computed_literal[eur_five_day_gap_is_absent]` (and the BTC `weekend_gap_with_missing_sunday_close_is_absent`), `2 failed, 67 passed in 11.37s`. Restored, `cmp-ok`. GREEN: `91 passed`.
- **N2-B** (edit in `native-to-usd.ts`: `(1 + r) * (1 + b) - 1` becomes `(1 + r) / (1 + b) - 1`). RED: `× eur_orientation_is_usd_per_eur 0ms`, `FAIL ... > eur_orientation_is_usd_per_eur`, `Tests  17 failed | 20 passed (37)`. Restored, `cmp-ok`. GREEN: `Tests  37 passed (37)`.
- **N2-C** (edit: delete the line `if ((prices.unit ?? "BTC") !== unit) return [];`). RED: `× a EUR series given untagged (BTC) closes is not priced at all`, `× a BTC series given prices tagged EUR is not priced either`, `Tests  2 failed | 35 passed (37)`. Restored, `cmp-ok`. GREEN: `Tests  37 passed (37)`.

### Task 3

- **RED before the guard.** Command `python3 -m pytest tests/test_native_to_usd.py -q -p no:cacheprovider`. Lines: `FAILED tests/test_native_to_usd.py::test_converter_drops_a_non_btc_series_and_never_reads_btc_for_it`, `FAILED ...::test_converter_still_converts_btc_exactly`, `FAILED ...::test_converter_unit_parameter_prices_that_unit_only`, `3 failed, 72 passed in 11.31s` (the loader IS awaited and the EUR series is priced at BTC today).
- **GREEN.** `tests/test_native_price_census.py tests/test_native_to_usd.py tests/test_native_price_sources.py`: `102 passed in 13.08s`; with `tests/test_match_book_join_e2e.py tests/test_match_holding_returns.py tests/test_match_book_join_marker.py`: `143 passed, 2 warnings in 13.80s`.
- **N3-A** (edit in `UsdSeriesConverter.convert`: own-unit selection `== self._unit` becomes `is not None`, and `if unit != self._unit:` becomes `if False:`, so every unit is priced with the one loader). RED: `FAILED ...::test_converter_drops_a_non_btc_series_and_never_reads_btc_for_it`, `...::test_converter_still_converts_btc_exactly`, `...::test_converter_unit_parameter_prices_that_unit_only`, `3 failed, 72 passed in 11.41s`. Restored, `cmp-ok`. GREEN as above.
- **N3-B** (edit: append `async def _scratch_neuter(): from services.benchmark import read_btc_closes; await read_btc_closes()` to `services/mt5_read.py`). Command `python3 -m pytest tests/test_native_price_census.py -q -p no:cacheprovider`. RED: `FAILED tests/test_native_price_census.py::test_census_every_site_is_listed`, `1 failed, 4 passed in 13.10s`. Restored, `cmp-ok`. GREEN: `5 passed`.
- **N3-C** (edit: add `"GBP": UnitFloors(dust_nav=1.0, material_equity=1.0, residual_abs_tol=0.01)` to `_NATIVE_FLOORS` in `services/account_unit.py`). RED: `FAILED tests/test_native_price_census.py::test_every_native_unit_with_floors_has_a_price_source`, `1 failed, 4 passed in 13.17s`. Restored, `cmp-ok`. GREEN: `5 passed`.

Not neutered, and said so: the census `test_census_no_listed_site_vanished` and `test_census_pending_pr_b_only_shrinks` arms are exercised only by the set-equality they assert; no separate RED run was made for them.

## Verification

- `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 155 source files` (re-run after the last edit).
- `npx vitest run src/lib/factsheet/native-to-usd.test.ts`: 37 passed. `npm run typecheck`: clean. `npm run lint`: 0 errors (4 pre-existing warnings in an unrelated file), all planning-hygiene checks OK.
- Full analytics suite `python3 -m pytest -q -p no:cacheprovider`: see "Full-suite reading" below.

## Full-suite reading

Final run on the committed Task 3 state (`f90539965`): `20 failed, 24250 passed, 108 skipped, 7 xfailed in 848.28s (0:14:08)`. All 20 failures are the environment-drift set named under "Out-of-scope failures" (ccxt pin, quantstats pin and mirrors, `test_qstats_gate`, the xdist test); none touches this plan's files. The earlier run on the pre-fix state failed 21: the extra one was `tests/test_mt5_parity_purity.py::test_the_engine_closure_reaches_no_database_gateway_or_network`, caused by this plan and fixed by deviation 1. No keyword caller of the renamed `btc_closes` parameter exists (a `TypeError` would have failed the run).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `UnitPrices` is defined in `native_to_usd`, not `native_price_sources`**
- **Found during:** Task 3 full-suite run.
- **Issue:** the plan has `native_to_usd` import `UnitPrices` from `native_price_sources` under `TYPE_CHECKING`. `tests/test_mt5_parity_purity.py::test_the_engine_closure_reaches_no_database_gateway_or_network` scans every `ast.walk` import (TYPE_CHECKING ones too, and a relative import fails outright), and `native_to_usd` is in the MT5 parity engine's closure, which must reach no database gateway. The plan's import failed it with `a relative import cannot be followed by the scan`; an absolute one would pull `benchmark` and `db` into the closure.
- **Fix:** the frozen dataclass lives in `native_to_usd.py` (pure) and `native_price_sources` imports and re-exports it, so `from services.native_price_sources import UnitPrices` still works for every later plan.
- **Files modified:** `services/native_to_usd.py`, `services/native_price_sources.py`. **Commit:** f90539965.

**2. [Rule 1 - Wording] converter drop-log reason** is `no price source` where it said `no BTC price source`: the converter is now unit-parameterised. No test pins the text; the log keeps its shape (count plus ids), with a second warning for the other-unit group, as the plan specified.

### Out-of-scope failures (not caused by this plan, not fixed)

The local Python environment drifts from the repo pins: installed ccxt 4.5.64 vs pin 4.5.89, installed quantstats 0.0.81 vs pin 0.0.86, and pytest-xdist is absent. These fail with that exact cause, independent of this diff: `test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin`, the `test_metrics.py` quantstats-mirror and `fig03` arms, `test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false`, `test_xdist_group_is_real.py::test_shared_db_group_runs_on_one_worker_in_serial_order` (`unrecognized arguments: -n --dist`).

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None: no new endpoint, auth path, file access or schema change. T-291-01 to T-291-05 are mitigated and proven by N1-A, N1-B, N1-C, N1-D, N2-B, N2-C, N3-A, N3-B, N3-C; T-291-SC: no package installed (node_modules was already present in the worktree; `npm ci` not run).

## Open

- The `pending-pr-b` sites (8) are routed by plans 291-07 to 291-12; each plan that routes one deletes it from `CENSUS` and `PENDING_PR_B` together.
- The `unit_switch_series` guard (RESEARCH Q1 row 11) is PR-B, plan 291-12, by the coordinator's PR split.

## Self-Check: PASSED

Found: `services/native_price_sources.py`, `tests/test_native_price_sources.py`, `tests/test_native_price_census.py`; commits a83d10e59, b76e87b29, f90539965 are ancestors of HEAD.
