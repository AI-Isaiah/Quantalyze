---
phase: 290-fxrates-the-ecb-euro-fixing-is-stored-every-day-by-its-own-j
plan: 01
subsystem: api
tags: [fx, ecb, frankfurter, fastapi, supabase, httpx, benchmark_prices, proof-01]

requires:
  - phase: 169.2
    provides: the BTC refresh chain (benchmark_refresh, service_error envelope, table read-back) whose shape this route copies
provides:
  - "POST /api/fx-refresh (FX_REFRESH_FAILED, 500 never 503, 85 s deadline) that stores the ECB EXR.D.USD.EUR.SP00.A fixing as benchmark_prices rows with symbol EUR and answers 200 only from a read-back"
  - "services/fx_rates.py: parsers, the ECB then Frankfurter chain, insert-only write, paged read-back, rate_for_day (4-day carry rule)"
  - "tests/fx_fakes.py: FakeFxStore, ecb_csv_body, frankfurter_body, mock_transport, used as is by plans 290-02 and 290-04"
affects: [290-02, 290-03, 290-04, 291-FXCONVERT, 296-BOOKVIEW]

plan_head_before: 4d93c494e30e0e07e02744596b82aebdc452e69d
plan_head_after: b6050f88a72828def83b86cc5ca05c79fafae39a

actuals:
  tokens: 19081
  tasks: 3
  commits: 6

tech-stack:
  added: []
  patterns:
    - "A 200 rests on a table read-back: (a) every returned fixing stored with an equal Decimal, (b) rate_for_day(yesterday) is not None"
    - "One module-level transport seam (_fx_transport) plus an in-memory PostgREST fake with failure-injection hooks"

key-files:
  created:
    - analytics-service/services/fx_rates.py
    - analytics-service/tests/fx_fakes.py
    - analytics-service/tests/test_fx_refresh.py
    - analytics-service/tests/test_fx_sources.py
  modified:
    - analytics-service/routers/cron.py
    - analytics-service/tests/test_limiter_route_coverage.py
    - analytics-service/docs/STATUS_CONTRACT.md
    - src/lib/seam-venue-vocabulary.invariant.test.ts
    - src/lib/wizardErrors.ts

key-decisions:
  - "FX_REFRESH_FAILED is one code for every arm, written as a literal in argument 1 of each of the route's three service_error calls; the detail sentence tells the eight arms apart"
  - "Timeout chain from the 2026-12-20 Railway measurement: ECB 55 s, Frankfurter 10 s, service deadline 85 s (at least ECB + Frankfurter + 15 s), pinned by test_chain_sizing_is_pinned_to_the_railway_measurement"
  - "Only the expected source failures (FxSourceError, httpx.HTTPError, TimeoutError) fall back to Frankfurter; a programming error reaches the route's unexpected arm"

patterns-established:
  - "Insert-only upsert + Decimal read-back equality; a revised ECB value pages until it leaves the 7-day window (operator remedy below)"

requirements-completed: [FX-01]

coverage:
  - id: D1
    description: "POST /api/fx-refresh stores the ECB fixings (symbol EUR, date = fixing date, value as published) and answers 200 only from the table it read back, on the real Easter 2026 calendar"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fx_refresh.py::test_tracer_easter_2026_stores_the_ecb_fixings_and_answers_from_the_table"
        status: pass
    human_judgment: false
  - id: D2
    description: "Frankfurter (providers=ecb) answers when the ECB fails; an empty ECB observation is absent, never 0; a malformed source writes no row"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fx_sources.py"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_fx_refresh.py::test_route_frankfurter_answers_when_the_ecb_times_out"
        status: pass
    human_judgment: false
  - id: D3
    description: "Every failure arm is HTTP 500 FX_REFRESH_FAILED (never 503), captured once, with no URL or rate value in the detail or the logs; the Easter boundary pair (4 days passes, 5 days pages) holds"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fx_refresh.py (Task 3 arms)"
        status: pass
    human_judgment: false
  - id: D4
    description: "The new code has its TypeScript disposition (EXPECTED_EMITTED_CODES, VENUE_WIRE_CODES_WITHOUT_VERDICT), its NO_LIMITER_QUARANTINE row and STATUS_CONTRACT row S-33"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "src/lib/seam-venue-vocabulary.invariant.test.ts; analytics-service/tests/test_limiter_route_coverage.py"
        status: pass
    human_judgment: false

duration: 35min
completed: 2026-12-20
status: complete
---

# Phase 290 Plan 01: FX refresh service route Summary

**`POST /api/fx-refresh` fetches the ECB EUR/USD fixing (Frankfurter `providers=ecb` as the second reader), stores it insert-only as `benchmark_prices` EUR rows exactly as published, and answers 200 only when a table read-back shows every returned fixing stored with its value and a rate for yesterday under the 4-day rule; every other outcome is a 500 `FX_REFRESH_FAILED`, never a 503.**

## Performance

- **Duration:** about 35 min
- **Tasks:** 3 of 3 (Task 1 tracer, Tasks 2 and 3 TDD)
- **Commits (6 measured with `git rev-list --count` from the plan base to `b6050f88a`):** `325b1b776` (Task 1), `5028c8e2c` (Task 2), `130679c0c` (Task 3), `9f17fabe6` (first SUMMARY, docs), `6a2608cd9` (deviation: window + plausibility fix), `b6050f88a` (refactor: typed chunk helper, see the mypy note). The SUMMARY update that adds this deviation is a further docs-only commit made after the count
- **Files:** 4 created, 5 modified (a created or modified `main.py` never reached a commit: it was neutered for T1-D and restored by `cp` + `cmp`)

## Accomplishments

- The service half of FX-01 / SC-1: a refresh job of its own with its own code (`FX_REFRESH_FAILED`), its own deadline and its own read-back verdict, so an FX failure pages as FX and the BTC route, its code `BENCHMARK_REFRESH_FAILED` (still 7 occurrences in `routers/cron.py`) and its 80 s deadline are untouched.
- SC-2 (parse half): an empty ECB observation (the measured 1999-12-31 trailing-comma shape) is absent from the fixings and recorded as an empty day, never 0, never a batch failure; the measured rows 2026-12-18 = 1.0704 and 1999-01-04 = 1.1789 parse to the exact `Decimal` and store unchanged.
- Orientation pinned at the source: every ECB row's `KEY` must equal `EXR.D.USD.EUR.SP00.A`, so the inverse pair or another currency fails the whole source; a bad value (non-numeric, non-finite, non-positive) fails the whole source and no row of that batch is written.
- Frankfurter v2 (`base=EUR`, `quotes=USD`, `providers=ecb`) answers for the same window on any ECB failure (timeout, 503, the measured 200 + 0-byte body, a bad row) and each row is stored under the date Frankfurter returns (a window starting on Good Friday 2026-04-03 stores its 2026-04-02 row under 2026-04-02).
- `rate_for_day` (bisect on sorted fixing dates, at most 4 days old, never a later fixing, never a default) is the one rule the nightly alarm already calls; plan 290-02 adds its full oracle and the consumer reader.
- SC-4 / PROOF-01: 31 neuter records (T1-A..E, T2-A..N, T3-A..L), each RED with its named arm, restored by `cp`, `cmp` silent, GREEN; plus 11 more for the security-review deviation below, and three corrected records (T3-D, T2-H, T3-K).

## Baselines

| Gate | Before (untouched tree, HEAD `4d93c494e`) | After (HEAD `130679c0c`) |
|---|---|---|
| Guard group (20 files) | `564 passed, 20 warnings in 49.65s` | `564 passed, 20 warnings in 48.60s` (re-run after the deviation fix) |
| mypy strict, running-service surface | `Success: no issues found in 152 source files` | `Success: no issues found in 153 source files` |
| vitest (8 files: vocabulary, wizardErrors x2, dialog-envelope, resilient-fetch.wiring, three Python-scanning censuses) | `Test Files 8 passed (8)`, `Tests 564 passed (564)` | `Test Files 8 passed (8)`, `Tests 564 passed (564)` |
| New: `tests/test_fx_refresh.py` + `tests/test_fx_sources.py` | n/a | `37 passed` at Task 3; `51 passed, 16 warnings in 5.91s` after the deviation fix |

The vocabulary arrival: the member-for-member assertion and the disposition assertion both went RED on the new code first (derived set 54 against hand-typed 53, `FX_REFRESH_FAILED` named), then green after the roster row and the `VENUE_WIRE_CODES_WITHOUT_VERDICT` row. `DERIVED_FLOOR` 31 -> 32 (0.6 x 54 = 32.4); the plan's 54 estimate matched the measured count. `npm ci` was skipped on purpose (node_modules already installed in this worktree). The dependency gate `git diff --quiet "$(git merge-base HEAD origin/main)" -- package.json package-lock.json analytics-service/requirements.txt` exits 0.

## Task Commits

1. **Task 1 (tracer): the nightly refresh stores the ECB fixings and answers from the table** - `325b1b776` (feat)
2. **Task 2: Frankfurter fallback, series and value gates** - `5028c8e2c` (feat)
3. **Task 3: every failure arm is a 500 FX_REFRESH_FAILED; STATUS_CONTRACT S-33** - `130679c0c` (test)

Task 3 needed no production-code change: the twelve new arms all passed on first run against the Task 2 commit (the Task 1 and 2 code was written to the Task 3 contract), so each was proven able to fail by its PROOF-01 neuter below.

## Files Created/Modified

- `analytics-service/services/fx_rates.py` - the module (constants, errors, `FxRate`, `SourceFixings`, `parse_ecb_csv`, `parse_frankfurter_json`, the fetchers and chain, `newest_stored_eur_date`, `write_eur_fixings`, `read_stored_eur_rows`, `rate_for_day`, `refresh_eur_fixings`, `_utc_now`, `_fx_transport`)
- `analytics-service/routers/cron.py` - `_FX_REFRESH_DEADLINE_S = 85.0` and `fx_refresh` appended at the end of the file, plus `from services import fx_rates`
- `analytics-service/tests/fx_fakes.py`, `test_fx_refresh.py`, `test_fx_sources.py` - the fake and the two test files
- `analytics-service/tests/test_limiter_route_coverage.py` - `routers.cron.fx_refresh` in `NO_LIMITER_QUARANTINE`
- `analytics-service/docs/STATUS_CONTRACT.md` - section 7 row S-33, heading and tally notes (33 rows)
- `src/lib/seam-venue-vocabulary.invariant.test.ts`, `src/lib/wizardErrors.ts` - the TypeScript arrival pins for `FX_REFRESH_FAILED`

## Railway reach (SC-1: "measured first")

Restated from `290-CONTEXT.md` "Railway egress to the ECB host": measured on 2026-12-20 from inside the running `quantalyze-analytics` PROD container (`railway ssh`, read-only GETs, httpx). This plan did not re-measure and ran nothing against Railway or Supabase.

- 01:05:28Z: ECB `EXR/D.USD.EUR.SP00.A?startPeriod=2026-12-10` ReadTimeout at 30 s; Frankfurter `providers=ecb`, same range, 200 in 0.402 s, 7 rows, 2026-12-18 = 1.0704.
- 01:07:16Z (60 s read timeout): DNS resolves; ECB same URL 200 in 16.959 s (474 bytes); the identical repeat 200 in 0.042 s (server-side cache); `www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml` 200 in 0.073 s.
- 01:10:30Z (90 s read timeout, distinct uncached `startPeriod`s): 2026-11-03 200 in 18.43 s; 2026-10-07 200 in 12.925 s; 2026-12-01 200 in 39.837 s; 1999-01-01 ReadTimeout at 90.124 s; 2026-12-08 200 in 4.208 s. Frankfurter from 2026-11-03 200 in 0.134 s (34 rows); from 1999-01-01 200 in 6.54 s, 7161 rows.
- Conclusion carried into the code: Railway reaches the ECB host but uncached queries take 4-40 s and sometimes exceed 30 s, and Frankfurter is fast, so the fallback is load-bearing. Hence ECB 55 s (at least 45 s), Frankfurter 10 s and a service deadline of 85 s, pinned by one test.

## PROOF-01 records

Method for every record: `cp` the file to a byte backup under the scratchpad (outside the repo), apply the edit, run the command, take the first RED lines, `cp` the backup back, `cmp` (silent means byte-identical), run again. No neuter is in any commit (`git status` clean after each batch). T1-A..T1-C ran when the file held 3 tests, hence the `3 passed` GREEN lines. A "first assertion" line is the first pytest `E` line of the RED run. Verbatim output of the helper:

### Task 1 (T1-A to T1-E)

```
=== T1-A ===
file: analytics-service/services/fx_rates.py
edit: '"close_price": float(v)}' -> '"close_price": float(1 / v)}'
command: python3 -m pytest tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: read_back_mismatch
RED line: FAILED tests/test_fx_refresh.py::test_tracer_easter_2026_stores_the_ecb_fixings_and_answers_from_the_table
RED summary: 1 failed, 2 passed, 16 warnings in 5.80s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 3 passed, 16 warnings in 5.73s

=== T1-B ===
file: analytics-service/services/fx_rates.py
edit: '        .select("date")\n        .eq("symbol", FX_SYMBOL)\n        .order("date", desc=True)' -> '        .select("date")\n        .order("date", desc=True)'
command: python3 -m pytest tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_tracer_easter_2026_stores_the_ecb_fixings_and_answers_from_the_table
RED summary: 1 failed, 2 passed, 16 warnings in 5.82s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 3 passed, 16 warnings in 5.75s

=== T1-C ===
file: analytics-service/services/fx_rates.py
edit: '                .eq("symbol", FX_SYMBOL)\n                .gte(' -> '                .gte('
command: python3 -m pytest tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_tracer_easter_2026_stores_the_ecb_fixings_and_answers_from_the_table
RED summary: 1 failed, 2 passed, 16 warnings in 5.77s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 3 passed, 16 warnings in 5.74s

=== T1-D ===
file: analytics-service/main.py
edit: '    if request.url.path == "/health":\n        return await call_next(request)\n\n    # /internal/*' -> '    if request.url.path == "/health" or request.url.path == "/api/fx-refresh":\n        return await call_next(request)\n\n    # /internal/*'
command: python3 -m pytest tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_missing_service_key_is_refused_by_the_middleware
RED line:   first assertion: E       AssertionError: {"symbol":"EUR","through":"2026-04-02","points":1,"source":"ecb"}
RED summary: 1 failed, 2 passed, 16 warnings in 5.79s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 3 passed, 16 warnings in 5.76s

=== T1-E ===
file: analytics-service/routers/cron.py
edit: '        return await asyncio.wait_for(\n            fx_rates.refresh_eur_fixings(today), timeout=_FX_REFRESH_DEADLINE_S\n        )' -> '        return await fx_rates.refresh_eur_fixings(today)'
command: python3 -m pytest tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_refresh_past_its_deadline_answers_500_and_captures
RED line:   first assertion: E       AssertionError: {"symbol":"EUR","through":"2026-04-02","points":1,"source":"ecb"}
RED summary: 1 failed, 2 passed, 16 warnings in 6.75s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 3 passed, 16 warnings in 5.76s
```

### Task 2 (T2-A to T2-N)

Command for all: `python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider`. T2-A's neuter parses the empty value as "0", which the non-positive guard then refuses (so the arm goes RED with `FxSourceError` and not with a stored 0; the stored-0 outcome is excluded by the guard, which T2-B proves can itself be removed and caught).

```
=== T2-A ===
file: analytics-service/services/fx_rates.py
edit: '        if raw == "":\n            empty_days.add(day)\n            continue\n' -> '        if raw == "":\n            raw = "0"\n'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_ecb_empty_observation - services.fx_rat...
RED line:   first assertion: E               services.fx_rates.FxSourceError: ecb: unusable OBS_VALUE
RED summary: 1 failed, 24 passed, 16 warnings in 5.87s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.70s

=== T2-B ===
file: analytics-service/services/fx_rates.py
edit: 'if not value.is_finite() or value <= 0:\n            raise FxSourceError("ecb: unusable OBS_VALUE")' -> 'if not value.is_finite():\n            raise FxSourceError("ecb: unusable OBS_VALUE")'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[0]
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[-1.08]
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[non_positive_row]
RED line: FAILED tests/test_fx_refresh.py::test_route_bad_batch_writes_nothing - Assert...
RED summary: 4 failed, 21 passed, 16 warnings in 5.80s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.75s

=== T2-C ===
file: analytics-service/services/fx_rates.py
edit: '        except InvalidOperation as exc:\n            raise FxSourceError("ecb: non-numeric OBS_VALUE") from exc' -> '        except InvalidOperation:\n            continue'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[abc]
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 1 failed, 24 passed, 16 warnings in 5.81s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.76s

=== T2-D ===
file: analytics-service/services/fx_rates.py
edit: 'if rec.get("KEY") != ECB_SERIES_KEY:' -> 'if False:'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_ecb_wrong_series[jpy] - Failed: DID NOT...
RED line: FAILED tests/test_fx_sources.py::test_ecb_wrong_series[inverse] - Failed: DID...
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 2 failed, 23 passed, 16 warnings in 5.86s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.83s

=== T2-E ===
file: analytics-service/services/fx_rates.py
edit: 'if item.get("base") != "EUR" or item.get("quote") != "USD":' -> 'if False:'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_parse - Failed: DID NOT RAI...
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 1 failed, 24 passed, 16 warnings in 5.87s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.81s

=== T2-F ===
file: analytics-service/services/fx_rates.py
edit: '    if not text.strip():\n        raise FxSourceError("ecb: no observations")\n AND     if not fixings:\n        raise FxSourceError("ecb: no observations")\n' -> '    if not text.strip():\n        return {}, frozenset()\n AND     if not fixings:\n        return fixings, frozenset(empty_days)\n'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_ecb_empty_body - Failed: DID NOT RAISE ...
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[zero_bytes]
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 2 failed, 23 passed, 16 warnings in 5.85s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.74s

=== T2-G ===
file: analytics-service/services/fx_rates.py
edit: '    return SourceFixings("frankfurter", parse_frankfurter_json(payload), frozenset())' -> '    parsed = parse_frankfurter_json(payload)\n    shifted = {start + (d - min(parsed)): v for d, v in parsed.items()}\n    return SourceFixings("frankfurter", shifted, frozenset())'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: read_back_mismatch
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_weekend_is_stored_under_the_returned_date
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[503] - ...
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[non_positive_row]
RED summary: 6 failed, 19 passed, 16 warnings in 5.85s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.74s

=== T2-H ===
file: analytics-service/services/fx_rates.py
edit: '        logger.warning("fx_rates: ecb attempt failed (%s)", type(ecb_exc).__name__)\n        try:' -> '        logger.warning("fx_rates: ecb attempt failed (%s)", type(ecb_exc).__name__)\n        raise\n        try:'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3460 fx_refresh: refresh raised ReadTimeout
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[503] - ...
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[non_positive_row]
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[timeout]
RED summary: 6 failed, 19 passed, 16 warnings in 5.98s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.80s

=== T2-I ===
file: analytics-service/services/fx_rates.py
edit: 'ECB_TIMEOUT_S: Final = 55.0' -> 'ECB_TIMEOUT_S: Final = 30.0'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_chain_sizing_is_pinned_to_the_railway_measurement
RED line:   first assertion: E       assert 30.0 >= 45.0
RED summary: 1 failed, 24 passed, 16 warnings in 5.78s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.80s

=== T2-J ===
file: analytics-service/services/fx_rates.py
edit: '        "providers": "ecb",\n' -> ''
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_request - AssertionError: a...
RED line:   first assertion: E       AssertionError: assert {'base': 'EUR...uotes': 'USD'} == {'base': 'EUR...uotes': 'USD'}
RED summary: 1 failed, 24 passed, 16 warnings in 5.89s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.81s

=== T2-K ===
file: analytics-service/services/fx_rates.py
edit: '        "quotes": "USD",\n' -> ''
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_request - AssertionError: a...
RED line:   first assertion: E       AssertionError: assert {'base': 'EUR...iders': 'ecb'} == {'base': 'EUR...uotes': 'USD'}
RED summary: 1 failed, 24 passed, 16 warnings in 5.91s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.82s

=== T2-L ===
file: analytics-service/services/fx_rates.py
edit: '        if not value.is_finite() or value <= 0:\n            raise FxSourceError("ecb: unusable OBS_VALUE")' -> '        if not value.is_finite():\n            raise FxSourceError("ecb: unusable OBS_VALUE")\n        if value <= 0:\n            continue'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: newest_over_limit
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[0]
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[-1.08]
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[non_positive_row]
RED summary: 4 failed, 21 passed, 16 warnings in 5.87s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.87s

=== T2-M ===
file: analytics-service/services/fx_rates.py
edit: '    reader = csv.DictReader(io.StringIO(text))\n    header = set(reader.fieldnames or ())' -> '    _rr = csv.reader(io.StringIO(text))\n    next(_rr)\n    header = {"KEY", "TIME_PERIOD", "OBS_VALUE"}\n    reader = ({"KEY": r[0], "TIME_PERIOD": r[6], "OBS_VALUE": r[7]} for r in _rr)'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_ecb_header_by_name - services.fx_rates....
RED line: FAILED tests/test_fx_sources.py::test_ecb_empty_body - IndexError: list index...
RED line:   first assertion: E               services.fx_rates.FxSourceError: ecb: unexpected series
RED summary: 2 failed, 23 passed, 16 warnings in 5.83s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.79s

=== T2-N ===
file: analytics-service/services/fx_rates.py
edit: '            value = Decimal(raw)\n' -> '            value = Decimal(float(raw))\n'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: read_back_mismatch
RED line: FAILED tests/test_fx_sources.py::test_ecb_header_by_name - AssertionError: as...
RED line: FAILED tests/test_fx_sources.py::test_ecb_measured_row - AssertionError: asse...
RED line: FAILED tests/test_fx_sources.py::test_ecb_empty_observation - AssertionError:...
RED summary: 5 failed, 20 passed, 16 warnings in 5.89s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 25 passed, 16 warnings in 5.80s
```

T2-L re-run with the full RED list (the first run's helper printed only four lines; the fourth RED test is `test_route_bad_batch_writes_nothing`):

```
=== T2-L ===
file: analytics-service/services/fx_rates.py
edit: '        if not value.is_finite() or value <= 0:\n            raise FxSourceError("ecb: unusable OBS_VALUE")' -> '        if not value.is_finite():\n            raise FxSourceError("ecb: unusable OBS_VALUE")\n        if value <= 0:\n            continue'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: newest_over_limit
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[0]
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[-1.08]
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[non_positive_row]
RED line: FAILED tests/test_fx_refresh.py::test_route_bad_batch_writes_nothing - Assert...
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 4 failed, 33 passed, 16 warnings in 5.84s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.75s
```

### Task 3 (T3-A to T3-L)

Command for all: `python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider`. T3-B: the RED half of the arm is the 500 expected after the clock moves to 2026-04-08; its positive control (the first POST at 2026-04-07 answering 200) held.

```
=== T3-A ===
file: analytics-service/services/fx_rates.py
edit: 'if stored.get(d) != v)' -> 'if False)'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: newest_over_limit
RED line: FAILED tests/test_fx_refresh.py::test_read_back_mismatch_keeps_the_stored_value_and_pages
RED line: FAILED tests/test_fx_refresh.py::test_a_write_the_table_did_not_keep_is_never_a_200
RED line:   first assertion: E       AssertionError: {"symbol":"EUR","through":"2026-04-02","points":8,"source":"ecb"}
RED summary: 2 failed, 35 passed, 16 warnings in 6.16s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.75s

=== T3-B ===
file: analytics-service/services/fx_rates.py
edit: 'if rate_for_day(yesterday, {d: float(v) for d, v in stored.items()}) is None:' -> 'if False:'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_newest_fixing_over_the_limit_pages_and_the_easter_control_passes
RED line:   first assertion: E       AssertionError: {"symbol":"EUR","through":"2026-04-02","points":8,"source":"ecb"}
RED summary: 1 failed, 36 passed, 16 warnings in 5.85s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.86s

=== T3-C ===
file: analytics-service/services/fx_rates.py
edit: '        raise FxRefreshError(\n            "write_failed",\n            f"FX refresh failed: writing the fixings raised {type(exc).__name__}",\n        ) from exc' -> '        pass'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: read_back_mismatch
RED line: FAILED tests/test_fx_refresh.py::test_write_failed - AssertionError: assert '...
RED line:   first assertion: E       AssertionError: assert 'writing the fixings raised RuntimeError' in 'FX refresh mismatch: 2 of 8 fixings from ecb are not stored with that value (first 2026-04-01)'
RED summary: 1 failed, 36 passed, 16 warnings in 5.93s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.87s

=== T3-D ===
file: analytics-service/routers/cron.py
edit: '        logger.error("fx_refresh: %s", exc.arm)\n        sentry_sdk.capture_exception(exc)\n        raise service_error(\n            500,' -> '        logger.error("fx_refresh: %s", exc.arm)\n        sentry_sdk.capture_exception(exc)\n        raise service_error(\n            503,'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: sources_failed
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: sources_failed
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: store_read_failed
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: write_failed
RED summary: 8 failed, 29 passed, 16 warnings in 6.17s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.82s

=== T3-E ===
file: analytics-service/services/fx_rates.py
edit: '        raise FxFixingsReadError(\n            f"benchmark_prices EUR read raised {type(exc).__name__}"\n        ) from exc' -> '        return {}'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:fx_rates.py:360 fx_rates: reading stored EUR fixings raised RuntimeError
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: read_back_mismatch
RED line: FAILED tests/test_fx_refresh.py::test_read_back_failed_is_told_apart_from_a_failed_newest_read
RED line:   first assertion: E       AssertionError: FX refresh mismatch: 8 of 8 fixings from ecb are not stored with that value (first 2026-03-24)
RED summary: 1 failed, 36 passed, 16 warnings in 5.86s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.83s

=== T3-F ===
file: analytics-service/services/fx_rates.py
edit: '    yesterday = today - timedelta(days=1)\n    if rate_for_day' -> '    yesterday = _utc_now().date() - timedelta(days=1)\n    if rate_for_day'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: newest_over_limit
RED line: FAILED tests/test_fx_refresh.py::test_the_clock_is_read_once_before_the_fetch
RED line:   first assertion: E       AssertionError: {"detail":{"code":"FX_REFRESH_FAILED","dependency":null,"retryable":false,"detail":"FX refresh stale: newest stored EUR fixing 2026-04-02 leaves 2026-04-07 without a rate (limit 4 days)"}}
RED summary: 1 failed, 36 passed, 16 warnings in 5.88s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.86s

=== T3-G ===
file: analytics-service/services/fx_rates.py
edit: '    except Exception as exc:\n        raise FxRefreshError(\n            "store_read_failed",\n            "FX refresh failed: reading the newest stored EUR fixing raised "\n            f"{type(exc).__name__}",\n        ) from exc' -> '    except Exception:\n        newest_before = None'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_store_read_failed_never_asks_the_ecb - ...
RED line:   first assertion: E       AssertionError: {"symbol":"EUR","through":"2026-04-02","points":8,"source":"ecb"}
RED summary: 1 failed, 36 passed, 16 warnings in 5.90s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.94s

=== T3-H ===
file: analytics-service/routers/cron.py
edit: '    except Exception as exc:  # noqa: BLE001 - any failure must page, as a 500\n        logger.error("fx_refresh: refresh raised %s", type(exc).__name__)\n        sentry_sdk.capture_exception(exc)\n        raise service_error(\n            500,\n            "FX_REFRESH_FAILED",\n            retryable=False,\n            detail=f"FX refresh failed: {type(exc).__name__}",\n        ) from None\n' -> ''
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_unexpected_exception_is_a_500_in_the_fx_envelope
RED line:   first assertion: E           json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)
RED summary: 1 failed, 36 passed, 16 warnings in 6.53s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.77s

=== T3-I ===
file: analytics-service/services/fx_rates.py
edit: '        start = today - timedelta(days=FX_FIRST_RUN_DAYS)' -> '        start = today - timedelta(days=FX_REFRESH_LOOKBACK_DAYS)'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_first_run_asks_for_the_last_fourteen_days
RED line:   first assertion: E       AssertionError: assert '2026-04-03' == '2026-03-27'
RED summary: 1 failed, 36 passed, 16 warnings in 5.88s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.83s

=== T3-J ===
file: analytics-service/services/fx_rates.py
edit: '        stored = await read_stored_eur_rows(since=since)' -> '        stored = await read_stored_eur_rows(since=since, until=today - timedelta(days=1))'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: read_back_mismatch
RED line: FAILED tests/test_fx_refresh.py::test_a_fixing_dated_today_counts - Assertion...
RED line:   first assertion: E       AssertionError: {"detail":{"code":"FX_REFRESH_FAILED","dependency":null,"retryable":false,"detail":"FX refresh mismatch: 1 of 8 fixings from ecb are not stored with that value (first 2026-04-02)"}}
RED summary: 1 failed, 36 passed, 16 warnings in 6.19s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.91s

=== T3-K ===
file: analytics-service/services/fx_rates.py
edit: 'if rate_for_day(yesterday, {d: float(v) for d, v in stored.items()}) is None:' -> 'if max(stored) < yesterday:'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: newest_over_limit
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: newest_over_limit
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: newest_over_limit
RED line: ERROR    quantalyze.analytics:cron.py:3442 fx_refresh: newest_over_limit
RED summary: 4 failed, 33 passed, 16 warnings in 5.85s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.98s

=== T3-L ===
file: analytics-service/routers/cron.py
edit: '        logger.error("fx_refresh: refresh raised %s", type(exc).__name__)' -> '        logger.error("fx_refresh: refresh raised %s", exc)'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: ERROR    quantalyze.analytics:cron.py:3460 fx_refresh: refresh raised boom https://example.invalid/secret
RED line: FAILED tests/test_fx_refresh.py::test_unexpected_exception_is_a_500_in_the_fx_envelope
RED line:   first assertion: E           AssertionError: fx_refresh: refresh raised boom https://example.invalid/secret
RED summary: 1 failed, 36 passed, 16 warnings in 5.88s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.84s
```

## Decisions Made

- One `FX_REFRESH_FAILED` code with eight detail sentences, mirroring `BENCHMARK_REFRESH_FAILED`; reasoned `VENUE_WIRE_CODES_WITHOUT_VERDICT` row states the MEASURED reach (no TypeScript caller exists yet; plan 290-03 adds the cron route and restates the reason).
- `refresh_eur_fixings` reads the clock never; the route reads `fx_rates._utc_now()` once and passes `today` in (pinned by `test_the_clock_is_read_once_before_the_fetch`, T3-F).
- Frankfurter failures inside the chain are caught only as `FxSourceError`, `httpx.HTTPError`, `TimeoutError`; `fetch_fixings_chain` chains the Frankfurter error and names both type names.

## Deviations from Plan

### Deviation: security review MEDIUM (window + plausibility)

Requested by the phase orchestrator after a security review flagged a data-integrity MEDIUM in the committed `fx_rates.py` (`fetch_frankfurter_fixings` and the ECB path accepted every date and rate of a third-party payload unfiltered). Fixed in its own commit `6a2608cd9`, no new abstractions:

- **Window guard** `_require_in_window`, called by both fetchers: any row (for the ECB also any empty-observation date) dated before `start - FX_MAX_CARRY_DAYS` days or after today (UTC, the pinnable `_utc_now`; a fixing dated today is real) refuses the WHOLE payload as an `FxSourceError`. The ECB path then falls back to Frankfurter as for its other failures; a bad Frankfurter payload makes the chain fail as `FX_REFRESH_FAILED` (`sources_failed`). Nothing is dropped silently. The lower bound is `start - 4` because Frankfurter legitimately answers a weekend `from` with Friday's row.
- **Plausibility range** `FX_EURUSD_MIN = Decimal("0.5")`, `FX_EURUSD_MAX = Decimal("2.5")`, applied in both parsers (the ECB series has stayed within 0.8252..1.599 since 1999). It REPLACES the earlier `value <= 0` test in the ECB parser (every non-positive value is below the minimum) and replaces `rate <= 0` for Frankfurter. It does not catch inversion (about 0.93 is inside it): the series-key and base/quote checks do, and their records (T2-D, T2-E) are unchanged and still RED/GREEN.
- **Tests** (offline, `tests/test_fx_sources.py`, now with an autouse clock pin): Frankfurter row after today refused (two dates); row before `start - 4` refused; a row at exactly `start - 4` and one dated today accepted; ECB row out of window refused (after today, before window, an empty observation after today); the chain uses Frankfurter when the ECB is out of window and fails as `sources_failed` when both are; 0.4, 3.0, 0.4999 and 2.5001 refused for each source; the bounds 0.5 and 2.5 and the measured real range accepted.
- **Re-recorded PROOF-01**: because the range guard replaced the positivity guard, the original T2-B and T2-L edits no longer apply; they are re-recorded below as `T2-B-rerecord` and `T2-L-rerecord` against the new code (the first-run T2-B and T2-L records above remain true of the Task 2 commit).

Re-run after the fix: guard group `564 passed`, mypy `Success: no issues found in 153 source files`, vitest group `564 passed`, the two FX test files `51 passed`.

```
=== D-A ===
file: analytics-service/services/fx_rates.py
edit: '        if day < lower or day > today:' -> '        if day < lower:'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_row_after_today_refuses_the_payload[tomorrow]
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_row_after_today_refuses_the_payload[later]
RED line: FAILED tests/test_fx_sources.py::test_ecb_row_out_of_window_refuses_the_source[after_today]
RED line: FAILED tests/test_fx_sources.py::test_ecb_row_out_of_window_refuses_the_source[empty_day_after_today]
RED line: FAILED tests/test_fx_sources.py::test_chain_uses_frankfurter_when_the_ecb_answers_out_of_window
RED line: FAILED tests/test_fx_sources.py::test_chain_fails_when_frankfurter_is_out_of_window_too
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 6 failed, 45 passed, 16 warnings in 5.87s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.83s

=== D-B ===
file: analytics-service/services/fx_rates.py
edit: '        if day < lower or day > today:' -> '        if day > today:'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_row_before_the_window_refuses_the_payload
RED line: FAILED tests/test_fx_sources.py::test_ecb_row_out_of_window_refuses_the_source[before_window]
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 2 failed, 49 passed, 16 warnings in 5.93s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.81s

=== D-C ===
file: analytics-service/services/fx_rates.py
edit: '    lower = start - timedelta(days=FX_MAX_CARRY_DAYS)\n' -> '    lower = start - timedelta(days=FX_MAX_CARRY_DAYS - 1)\n'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_row_exactly_four_days_before_start_is_accepted
RED line:   first assertion: E               services.fx_rates.FxSourceError: frankfurter: row outside the requested window
RED summary: 1 failed, 50 passed, 16 warnings in 5.84s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.79s

=== D-D ===
file: analytics-service/services/fx_rates.py
edit: '    _require_in_window([*fixings, *empty_days], start, "ecb")\n' -> ''
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_ecb_row_out_of_window_refuses_the_source[after_today]
RED line: FAILED tests/test_fx_sources.py::test_ecb_row_out_of_window_refuses_the_source[before_window]
RED line: FAILED tests/test_fx_sources.py::test_ecb_row_out_of_window_refuses_the_source[empty_day_after_today]
RED line: FAILED tests/test_fx_sources.py::test_chain_uses_frankfurter_when_the_ecb_answers_out_of_window
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 4 failed, 47 passed, 16 warnings in 5.88s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.86s

=== D-E ===
file: analytics-service/services/fx_rates.py
edit: '    _require_in_window(fixings, start, "frankfurter")\n' -> ''
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_row_after_today_refuses_the_payload[tomorrow]
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_row_after_today_refuses_the_payload[later]
RED line: FAILED tests/test_fx_sources.py::test_frankfurter_row_before_the_window_refuses_the_payload
RED line: FAILED tests/test_fx_sources.py::test_chain_fails_when_frankfurter_is_out_of_window_too
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 4 failed, 47 passed, 16 warnings in 5.91s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.83s

=== D-F ===
file: analytics-service/services/fx_rates.py
edit: 'if not value.is_finite() or not FX_EURUSD_MIN <= value <= FX_EURUSD_MAX:\n            raise FxSourceError("ecb' -> 'if not value.is_finite() or value <= 0:\n            raise FxSourceError("ecb'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[0.4]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[3.0]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[0.4999]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[2.5001]
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 4 failed, 47 passed, 16 warnings in 5.85s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.83s

=== D-G ===
file: analytics-service/services/fx_rates.py
edit: '        if not FX_EURUSD_MIN <= value <= FX_EURUSD_MAX:\n            raise FxSourceError("frankfurter' -> '        if value <= 0:\n            raise FxSourceError("frankfurter'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[0.4]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[3.0]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[0.4999]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[2.5001]
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 4 failed, 47 passed, 16 warnings in 5.97s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.89s

=== D-H ===
file: analytics-service/services/fx_rates.py
edit: 'FX_EURUSD_MIN: Final = Decimal("0.5")' -> 'FX_EURUSD_MIN: Final = Decimal("0.1")'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[0.4]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[0.4999]
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 2 failed, 49 passed, 16 warnings in 6.04s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.83s

=== D-I ===
file: analytics-service/services/fx_rates.py
edit: 'FX_EURUSD_MAX: Final = Decimal("2.5")' -> 'FX_EURUSD_MAX: Final = Decimal("9")'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[3.0]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[2.5001]
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 2 failed, 49 passed, 16 warnings in 6.00s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.82s

=== T2-B-rerecord ===
file: analytics-service/services/fx_rates.py
edit: 'if not value.is_finite() or not FX_EURUSD_MIN <= value <= FX_EURUSD_MAX:\n            raise FxSourceError("ecb: unusable OBS_VALUE")' -> 'if not value.is_finite():\n            raise FxSourceError("ecb: unusable OBS_VALUE")'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[0]
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[-1.08]
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[non_positive_row]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[0.4]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[3.0]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[0.4999]
RED line: FAILED tests/test_fx_sources.py::test_implausible_rate_refuses_each_source[2.5001]
RED line: FAILED tests/test_fx_refresh.py::test_route_bad_batch_writes_nothing - Assert...
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 8 failed, 43 passed, 16 warnings in 5.89s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.79s

=== T2-L-rerecord ===
file: analytics-service/services/fx_rates.py
edit: 'if not value.is_finite() or not FX_EURUSD_MIN <= value <= FX_EURUSD_MAX:\n            raise FxSourceError("ecb: unusable OBS_VALUE")' -> 'if not value.is_finite():\n            raise FxSourceError("ecb: unusable OBS_VALUE")\n        if not FX_EURUSD_MIN <= value <= FX_EURUSD_MAX:\n            continue'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[0]
RED line: FAILED tests/test_fx_sources.py::test_ecb_bad_values_fail_the_whole_source[-1.08]
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[non_positive_row]
RED line: FAILED tests/test_fx_refresh.py::test_route_bad_batch_writes_nothing - Assert...
RED line:   first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxSourceError'>
RED summary: 4 failed, 47 passed, 16 warnings in 5.90s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 51 passed, 16 warnings in 5.89s
```

### Corrected PROOF-01 records (advisor review of this SUMMARY)

The helper's first output for T2-H, T3-D and T3-K showed only captured `ERROR` log lines in its four-line window, and for T3-D the neuter was INVALID: `service_error(503, ...)` without `dependency`, `retryable=True` and `retry_after` is refused by the contract's own `_validate` (`ValueError`), so the route fell to the framework's plain 500 (`JSONDecodeError`) and the `!= 503` assertion was never shown to bite. Re-recorded with the helper filtered to `FAILED tests/` lines (T2-H, T3-K, and T3-D as first run, kept for the record), plus T3-D-503: a neuter that really emits a 503 envelope (`dependency="supabase"`, `retryable=True`, `retry_after=15`), whose first assertion is the status/code assertion on the 503 body.

```
=== T2-H ===
file: analytics-service/services/fx_rates.py
edit: '        logger.warning("fx_rates: ecb attempt failed (%s)", type(ecb_exc).__name__)\n        try:' -> '        logger.warning("fx_rates: ecb attempt failed (%s)", type(ecb_exc).__name__)\n        raise\n        try:'
command: python3 -m pytest tests/test_fx_sources.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[503] - ...
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[non_positive_row]
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[timeout]
RED line: FAILED tests/test_fx_sources.py::test_chain_falls_back_to_frankfurter[zero_bytes]
RED line: FAILED tests/test_fx_sources.py::test_chain_both_sources_failing_names_both_types_and_no_url
RED line: FAILED tests/test_fx_refresh.py::test_route_frankfurter_answers_when_the_ecb_times_out
RED line: FAILED tests/test_fx_refresh.py::test_sources_failed_is_a_500_and_changes_nothing
RED line:   first assertion: E       httpx.HTTPStatusError: Server error '503 Service Unavailable' for url 'https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?format=csvdata&detail=dataonly&startPeriod=2026-12-10'
RED summary: 7 failed, 30 passed, 16 warnings in 6.68s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.74s

=== T3-D ===
file: analytics-service/routers/cron.py
edit: '        logger.error("fx_refresh: %s", exc.arm)\n        sentry_sdk.capture_exception(exc)\n        raise service_error(\n            500,' -> '        logger.error("fx_refresh: %s", exc.arm)\n        sentry_sdk.capture_exception(exc)\n        raise service_error(\n            503,'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_route_bad_batch_writes_nothing - json.d...
RED line: FAILED tests/test_fx_refresh.py::test_sources_failed_is_a_500_and_changes_nothing
RED line: FAILED tests/test_fx_refresh.py::test_store_read_failed_never_asks_the_ecb - ...
RED line: FAILED tests/test_fx_refresh.py::test_write_failed - json.decoder.JSONDecodeE...
RED line: FAILED tests/test_fx_refresh.py::test_read_back_failed_is_told_apart_from_a_failed_newest_read
RED line: FAILED tests/test_fx_refresh.py::test_read_back_mismatch_keeps_the_stored_value_and_pages
RED line: FAILED tests/test_fx_refresh.py::test_a_write_the_table_did_not_keep_is_never_a_200
RED line: FAILED tests/test_fx_refresh.py::test_newest_fixing_over_the_limit_pages_and_the_easter_control_passes
RED line:   first assertion: E           json.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)
RED summary: 8 failed, 29 passed, 16 warnings in 5.97s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.88s

=== T3-K ===
file: analytics-service/services/fx_rates.py
edit: 'if rate_for_day(yesterday, {d: float(v) for d, v in stored.items()}) is None:' -> 'if max(stored) < yesterday:'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_tracer_easter_2026_stores_the_ecb_fixings_and_answers_from_the_table
RED line: FAILED tests/test_fx_refresh.py::test_newest_fixing_over_the_limit_pages_and_the_easter_control_passes
RED line: FAILED tests/test_fx_refresh.py::test_a_weekend_run_with_nothing_new_is_a_200
RED line: FAILED tests/test_fx_refresh.py::test_the_clock_is_read_once_before_the_fetch
RED line:   first assertion: E       AssertionError: {"detail":{"code":"FX_REFRESH_FAILED","dependency":null,"retryable":false,"detail":"FX refresh stale: newest stored EUR fixing 2026-04-02 leaves 2026-04-06 without a rate (limit 4 days)"}}
RED summary: 4 failed, 33 passed, 16 warnings in 5.94s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.85s

=== T3-D-503 ===
file: analytics-service/routers/cron.py
edit: '        raise service_error(\n            500,\n            "FX_REFRESH_FAILED",\n            retryable=False,\n            detail=exc.detail,' -> '        raise service_error(\n            503,\n            "FX_REFRESH_FAILED",\n            dependency="supabase",\n            retryable=True,\n            retry_after=15,\n            detail=exc.detail,'
command: python3 -m pytest tests/test_fx_refresh.py tests/test_fx_sources.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_refresh.py::test_route_bad_batch_writes_nothing - Assert...
RED line: FAILED tests/test_fx_refresh.py::test_sources_failed_is_a_500_and_changes_nothing
RED line: FAILED tests/test_fx_refresh.py::test_store_read_failed_never_asks_the_ecb - ...
RED line: FAILED tests/test_fx_refresh.py::test_write_failed - AssertionError: {"detail...
RED line: FAILED tests/test_fx_refresh.py::test_read_back_failed_is_told_apart_from_a_failed_newest_read
RED line: FAILED tests/test_fx_refresh.py::test_read_back_mismatch_keeps_the_stored_value_and_pages
RED line: FAILED tests/test_fx_refresh.py::test_a_write_the_table_did_not_keep_is_never_a_200
RED line: FAILED tests/test_fx_refresh.py::test_newest_fixing_over_the_limit_pages_and_the_easter_control_passes
RED line:   first assertion: E       AssertionError: {"detail":{"code":"FX_REFRESH_FAILED","dependency":"supabase","retryable":true,"detail":"FX refresh failed: no source answered (ecb FxSourceError, frankfurter HTTPStatusError)"}}
RED summary: 8 failed, 29 passed, 16 warnings in 5.92s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 37 passed, 16 warnings in 5.79s
```

### Other notes that are not deviations

Notes:

- Step 0 `npm ci` skipped (node_modules already installed, per the dispatch instruction).
- Task 3 required no production-code edit (see Task Commits); its RED run was therefore "all 12 new arms pass immediately", with the neuters as the proof they can fail.
- T2-F edits two raise sites (the 0-byte guard and the zero-fixings guard) in one neuter; T2-M uses `csv.reader` positional columns 6 and 7 as the plan says.

## Known limits and gates not run

- The full Python suite (about 24k tests) was NOT run; it is CI's `python` job. This plan claims only: the 20-file guard group (564 passed), the two new test files (37 passed), mypy strict (153 files), and the 8-file vitest group (564 passed). I also ran `tests/_scan_helpers.py`, `test_cash_basis_series_sc4.py`, `test_ccxt_implicit_contract.py`, `test_computing_started_at_stamp.py`, `test_mt5_concurrency.py`, `test_mt5_session_monitor.py`, `test_stamp_io_exhaustive.py`, `test_mt5_shutdown_roster.py` and `test_mt5_parity_purity.py` as a spot check of directory-scanning tests: 286 passed, **1 failed: `tests/test_ccxt_implicit_contract.py::test_installed_ccxt_is_the_requirements_pin`**. That failure compares the installed `ccxt` version with the `requirements.txt` pin, an environment mismatch of this machine unrelated to any file this plan touches (not re-run on the baseline tree; it reads no file this plan changed). `npx eslint` on the two TypeScript files and `tsx scripts/check-route-contract.ts` were clean.
- CI's type gate is `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, which is exactly the command run here; CI pins `mypy==2.4.0` (`requirements-dev.txt`) while this machine ran mypy 2.0.0; because an unused `# type: ignore` could flip to an error under a different version, the one ignore this plan had (on the chunk lambda in `write_eur_fixings`) was removed by binding each chunk through a typed helper function (last commit), so no `type: ignore` remains in `fx_rates.py`. The 2.4.0 run itself was not possible here. `ci.yml` has no ruff step, so ruff was not run.
- No test was skipped.
- Nothing was run against Supabase, Railway or the ECB/Frankfurter hosts (no network in tests, no PROD access, no migration, no backfill).
- A Sentry/Vercel alert rule that pages a human on the FX tag is an operator hand-off (assumption A1, owned by plan 290-03's notes), not claimed here.

## Operator notes

- **Revised ECB value (RESEARCH Pitfall 5).** Writes are insert-only, so if the ECB revises an already-stored fixing the read-back (a) answers the "FX refresh mismatch" 500 every night until that date leaves the 7-day window, then goes silent. Remedy: confirm the ECB's value for that date, delete that single `(symbol='EUR', date)` row as service_role, and let the next run rewrite it. The mismatch detail names the first differing date and the counts, never a value.
- **Deploy skew.** Vercel can ship the cron route (plan 290-03) before Railway ships this service route, which would give one false FX page near 00:20Z (404 then 502). Ship so the Railway deploy lands first or accept the one page. The first nightly run on an empty table fetches `today - 14 d` and is harmless before or after the backfill (insert-only).
- **Backfill is not run by this plan** (plan 290-04 writes the script; running it is a PROD write for the main session after merge and the Railway deploy).

## Threat Flags

None: the new surface is the service-key-gated `POST /api/fx-refresh` already in the plan's threat model (T-290-02), fixed upstream hosts only, no user-supplied URL.

## Self-Check: PASSED

- FOUND: `analytics-service/services/fx_rates.py`, `analytics-service/tests/fx_fakes.py`, `analytics-service/tests/test_fx_refresh.py`, `analytics-service/tests/test_fx_sources.py`
- FOUND commits: `325b1b776`, `5028c8e2c`, `130679c0c` (all ancestors of HEAD)
- `STATE.md`, `state.json` and `ROADMAP.md` untouched (the phase orchestrator owns them).
