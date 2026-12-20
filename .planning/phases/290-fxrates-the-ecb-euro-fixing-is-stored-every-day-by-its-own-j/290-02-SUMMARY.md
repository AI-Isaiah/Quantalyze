---
phase: 290-fxrates-the-ecb-euro-fixing-is-stored-every-day-by-its-own-j
plan: 02
subsystem: api
tags: [fx, ecb, benchmark_prices, read-rule, proof-01]

requires:
  - phase: 290-01
    provides: "services/fx_rates.py (FX_MAX_CARRY_DAYS, FxRate, FxFixingsReadError, read_stored_eur_rows, rate_for_day) and tests/fx_fakes.py (FakeFxStore)"
provides:
  - "FX_RATE_MISSING, read_eur_fixings, rates_for_days, read_eur_rates in services/fx_rates.py: the one read rule Phase 291 will use"
  - "tests/test_fx_rates.py: the read-rule oracle on real calendars and the consumer-reader contract (20 tests)"
affects: [291-FXCONVERT, 296-BOOKVIEW]

plan_head_before: e4eff92f16fdda512c0f85f463292581ef2e63d4
plan_head_after: 59a51b0dc17b803a2842ca21d2d7c6cccc8b30fd
actuals:
  tokens: 4300
  tasks: 2
  commits: 4

tech-stack:
  added: []
  patterns:
    - "One rule, two callers: read_eur_rates -> rates_for_days -> rate_for_day, the same function the nightly alarm calls"
    - "A corrupt stored row is a named read failure, never a dropped row"

key-files:
  created:
    - analytics-service/tests/test_fx_rates.py
  modified:
    - analytics-service/services/fx_rates.py

key-decisions:
  - "A stored EUR row whose value is not a finite number above zero raises FxFixingsReadError naming its date (planner rule): dropping it would let that day silently carry an older fixing, which the read rule forbids (never a silent drop). The 290-01 writer and parsers cannot produce such a row, so its presence is corruption."
  - "rates_for_days calls rate_for_day per day (no private pre-sorted helper): a read range plus the 4-day margin is a handful of rows, so the per-call sort costs nothing and there is one copy of the rule."

requirements-completed: [FX-01]

coverage:
  - id: D1
    description: "read_eur_rates returns, for every calendar day in the range, the newest stored EUR fixing at or before it (at most 4 days old) with its fixing date, or None (FX_RATE_MISSING); the read starts 4 days before the range so a range starting on Good Friday still carries Thursday's fixing"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fx_rates.py::test_tracer_range_starting_on_good_friday_carries_from_before_the_range"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_fx_rates.py::test_the_read_reaches_back_four_days_and_asks_for_the_eur_symbol_only"
        status: pass
    human_judgment: false
  - id: D2
    description: "The rule on real calendars: weekend (ages 1, 2), Good Friday to Easter Monday 2026 (ages 1..4), Christmas 2025 (ages 1..4), a 5-day gap is None, a day before the first fixing is None, a later fixing is never used, never a rate of 1.0, dense range"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fx_rates.py (nine pure-rule tests)"
        status: pass
    human_judgment: false
  - id: D3
    description: "The reader keeps USD per 1 EUR as stored (1.0704 reads 1.0704), raises FxFixingsReadError on a failed read, an unconfigured store and a corrupt row, answers an empty table as no fixings, and reads 1,500 rows whole"
    requirement: FX-01
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_fx_rates.py (reader tests)"
        status: pass
    human_judgment: false

duration: 25min
completed: 2026-12-20
status: complete
---

# Phase 290 Plan 02: The EUR read rule Summary

**`read_eur_rates(first_day, last_day)` answers every calendar day with the newest stored ECB fixing at or before it (at most 4 days old, returned with its own fixing date) or `None` (`FX_RATE_MISSING`), reading from 4 days before the range; a failed or corrupt read raises `FxFixingsReadError` and is never an empty series.**

## Performance

- **Duration:** about 25 min
- **Tasks:** 2 of 2 (Task 1 tracer, Task 2 TDD)
- **Commits (4 measured with `git rev-list --count e4eff92f16fdda512c0f85f463292581ef2e63d4..59a51b0dc17b803a2842ca21d2d7c6cccc8b30fd`):** `81aae58de` (Task 1), `87e609512` (Task 2), `c8f65cb` (first SUMMARY, docs), `59a51b0dc` (removes an unplanned branch, see Decisions); the SUMMARY revision that records this is a further docs-only commit made after the count
- **Files:** 1 created (`tests/test_fx_rates.py`), 1 modified (`services/fx_rates.py`, 59 lines added, none changed; no 290-01 signature touched)

## Accomplishments

- **Read rule (SC-3).** `FX_RATE_MISSING`, `read_eur_fixings`, `rates_for_days` and `read_eur_rates` sit beside the 290-01 code. `read_eur_rates` reads `since = first_day - FX_MAX_CARRY_DAYS`, `until = last_day` through `read_stored_eur_rows` (paged, EUR symbol only), so a range that starts on a weekend or a holiday still carries the fixing from before it. The result is dense: one key per calendar day, every `None` is `FX_RATE_MISSING`.
- **Real calendars as literals.** Saturday 2026-12-19 and Sunday 2026-12-20 read the 2026-12-18 fixing (ages 1, 2); Good Friday 2026-04-03 through Easter Monday 2026-04-06 read Thursday 2026-04-02 (ages 1..4); 2025-12-25..2025-12-28 read 2025-12-24 (ages 1..4); 2026-12-22 (age 4) carries and 2026-12-23 (age 5) is `None`; 2026-12-17 is `None` although a later fixing exists; Sunday never reads Monday's nearer fixing.
- **Orientation.** The measured 2026-12-18 = 1.0704 reads back as 1.0704 (EUR 100 is USD 107.04), also when PostgREST returns it as a string.
- **Named failures.** A DB error, an unconfigured store and a corrupt row (0, negative, NaN) raise `FxFixingsReadError` (the first two with their `__cause__`, the corrupt one naming its date); an EUR table with only BTC rows is `{}` and every day `None`, no exception; 1,500 rows are read whole past the 1000-row page.
- **PROOF-01 (SC-4):** 15 records (T1-A, T2-A..T2-N), each RED with its named arm, restored by `cp`, `cmp` silent, GREEN. Raw outputs below.

## Baselines

| Gate | Result at HEAD `59a51b0dc` |
|---|---|
| `tests/test_fx_rates.py tests/test_fx_refresh.py tests/test_fx_sources.py` | `71 passed, 16 warnings` (20 new + the 51 of plans 290-01's two files) |
| `tests/test_unbounded_select_census.py tests/test_raw_5xx_census.py tests/test_correlation_residue_sites.py` | `281 passed, 4 warnings` |
| mypy strict, CI invocation (`services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`) | `Success: no issues found in 153 source files` (unchanged count: no new source file; the test file is outside mypy's scope) |
| `git diff --quiet e4eff92f1 -- analytics-service/requirements.txt` | exit 0 |

Note: `test_fx_rates.py` holds 18 `def test_` functions, which collect as 20 tests because one is parametrised over three corrupt values.

The tests of Task 2 all passed on first run against the Task 1 code (the 290-01 rule and the Task 1 reader were written to this contract), so each arm was proven able to fail by its PROOF-01 neuter below. Task 2 needed no production-code change.

## Task Commits

1. **Task 1 (tracer): `read_eur_rates` answers each day with its fixing and fixing date, reading back 4 days before the range** - `81aae58de` (feat)
2. **Task 2: the read rule on real weekends, Easter and Christmas; orientation; failed and corrupt reads** - `87e609512` (test)

## Decisions Made

- **Planner rule on corrupt stored rows (recorded as the plan requires).** `read_eur_fixings` raises `FxFixingsReadError(f"benchmark_prices EUR row {date} is not a finite positive rate")` for a stored value that is not a finite number above zero, via `usable_price(float(value))`. It never drops the row: a dropped row lets that day carry an older fixing in silence, which the read rule forbids. Armed by the three corrupt values 0, -1.0704 and NaN and by neuter T2-G.
- `rates_for_days` is the plain comprehension over `rate_for_day` (the plan allowed a pre-sorted helper; none was needed, so there is exactly one copy of the rule and every neuter of `rate_for_day` reaches the reader).

## Deviations from Plan

None - plan executed as written. Notes, neither a deviation: (1) the tracer arm's RED was an `ImportError` on `FX_RATE_MISSING` (collection error) rather than the `AttributeError` the plan guessed, because the test imports the names at module top; (2) my first Task 1 code wrapped `float(value)` in an unplanned `except ValueError` (for a signalling-NaN `Decimal`) that no arm covered and no stored value can reach (`Decimal(str(...))` of what Postgres returns is at worst a quiet NaN or Infinity, which `float()` accepts); advisor review caught it, it was deleted in `59a51b0dc` (its own commit), and the whole 15-record PROOF-01 set below was re-run against the shipped code, so the records match what is committed.

## PROOF-01 records

Method for every record: `cp` the file to a byte backup in the scratchpad (outside the repo), apply the edit with an exact-match, occurs-once assertion, run the command, take the `FAILED tests/` lines and the first pytest `E` line, `cp` the backup back, `cmp` (silent means byte-identical), run again. The helper is a scratchpad script (`proof290_02.py`); its output below is verbatim and unedited, produced against the shipped code at `59a51b0dc`. No neuter is in any commit (`git status` shows only the intended files after the batch; the one uncommitted change during the batch was the branch deletion that became `59a51b0dc`). T2-A also runs `tests/test_fx_refresh.py`, as the plan requires (its `newest_over_limit` arm goes RED too). T2-D edits two return sites in one neuter (both `None` returns of `rate_for_day`). T2-N: only the string-values arm goes RED; the float-valued orientation arm stays GREEN, as the plan expects.

### Task 1 (T1-A)

```
=== T1-A ===
file: analytics-service/services/fx_rates.py
edit: 'since=first_day - timedelta(days=FX_MAX_CARRY_DAYS), until=last_day' -> 'since=first_day, until=last_day'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_tracer_range_starting_on_good_friday_carries_from_before_the_range
RED line: FAILED tests/test_fx_rates.py::test_the_read_reaches_back_four_days_and_asks_for_the_eur_symbol_only
  first assertion: E       assert {datetime.dat...6): None, ...} == {datetime.dat..., 4, 2)), ...}
RED summary: 2 failed, 18 passed in 17.99s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 10.32s
```

### Task 2 (T2-A to T2-N)

```
=== T2-A ===
file: analytics-service/services/fx_rates.py
edit: 'FX_MAX_CARRY_DAYS: Final = 4' -> 'FX_MAX_CARRY_DAYS: Final = 5'
command: python3 -m pytest tests/test_fx_rates.py tests/test_fx_refresh.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_the_read_reaches_back_four_days_and_asks_for_the_eur_symbol_only
RED line: FAILED tests/test_fx_rates.py::test_a_gap_over_four_days_is_missing_never_carried
RED line: FAILED tests/test_fx_rates.py::test_a_missing_day_is_none_and_never_a_rate_of_one
RED line: FAILED tests/test_fx_rates.py::test_rates_for_days_is_dense_and_marks_the_gaps
RED line: FAILED tests/test_fx_refresh.py::test_newest_fixing_over_the_limit_pages_and_the_easter_control_passes
  first assertion: E       AssertionError: assert ('gte', 'date', '2026-03-30') in [('eq', 'symbol', 'EUR'), ('gte', 'date', '2026-03-29'), ('lte', 'date', '2026-04-08'), ('order', 'date', False), ('range', 0, 999)]
RED summary: 5 failed, 33 passed, 16 warnings in 7.64s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 38 passed, 16 warnings in 6.76s

=== T2-B ===
file: analytics-service/services/fx_rates.py
edit: 'FX_MAX_CARRY_DAYS: Final = 4' -> 'FX_MAX_CARRY_DAYS: Final = 3'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_tracer_range_starting_on_good_friday_carries_from_before_the_range
RED line: FAILED tests/test_fx_rates.py::test_the_read_reaches_back_four_days_and_asks_for_the_eur_symbol_only
RED line: FAILED tests/test_fx_rates.py::test_good_friday_to_easter_monday_2026_carries_thursday_up_to_four_days
RED line: FAILED tests/test_fx_rates.py::test_christmas_2025_carries_the_24th_for_ages_one_to_four
RED line: FAILED tests/test_fx_rates.py::test_a_gap_over_four_days_is_missing_never_carried
RED line: FAILED tests/test_fx_rates.py::test_rates_for_days_is_dense_and_marks_the_gaps
  first assertion: E       assert {datetime.dat...6): None, ...} == {datetime.dat..., 4, 2)), ...}
RED summary: 6 failed, 14 passed in 6.40s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 6.39s

=== T2-C ===
file: analytics-service/services/fx_rates.py
edit: '    i = bisect_right(keys, day)\n    if i == 0:\n        return None\n    newest = keys[i - 1]\n    if (day - newest).days > FX_MAX_CARRY_DAYS:\n        return None\n' -> '    if not keys:\n        return None\n    newest = min(keys, key=lambda k: abs((k - day).days))\n    if abs((day - newest).days) > FX_MAX_CARRY_DAYS:\n        return None\n'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_tracer_range_starting_on_good_friday_carries_from_before_the_range
RED line: FAILED tests/test_fx_rates.py::test_good_friday_to_easter_monday_2026_carries_thursday_up_to_four_days
RED line: FAILED tests/test_fx_rates.py::test_christmas_2025_carries_the_24th_for_ages_one_to_four
RED line: FAILED tests/test_fx_rates.py::test_a_day_before_the_first_fixing_is_missing_even_when_a_later_one_exists
RED line: FAILED tests/test_fx_rates.py::test_a_later_fixing_is_never_used_even_when_it_is_nearer
RED line: FAILED tests/test_fx_rates.py::test_a_missing_day_is_none_and_never_a_rate_of_one
RED line: FAILED tests/test_fx_rates.py::test_rates_for_days_is_dense_and_marks_the_gaps
  first assertion: E       assert {datetime.dat..., 4, 7)), ...} == {datetime.dat..., 4, 2)), ...}
RED summary: 7 failed, 13 passed in 6.31s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.66s

=== T2-D ===
file: analytics-service/services/fx_rates.py
edit: ['    if i == 0:\n        return None\n', '    if (day - newest).days > FX_MAX_CARRY_DAYS:\n        return None\n'] -> ['    if i == 0:\n        return FxRate(rate=1.0, fixing_date=day)\n', '    if (day - newest).days > FX_MAX_CARRY_DAYS:\n        return FxRate(rate=1.0, fixing_date=day)\n']
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_a_gap_over_four_days_is_missing_never_carried
RED line: FAILED tests/test_fx_rates.py::test_a_day_before_the_first_fixing_is_missing_even_when_a_later_one_exists
RED line: FAILED tests/test_fx_rates.py::test_a_missing_day_is_none_and_never_a_rate_of_one
RED line: FAILED tests/test_fx_rates.py::test_rates_for_days_is_dense_and_marks_the_gaps
RED line: FAILED tests/test_fx_rates.py::test_an_empty_eur_table_is_no_fixings_not_a_failure
  first assertion: E       assert FxRate(rate=1.0, fixing_date=datetime.date(2026, 12, 23)) is None
RED summary: 5 failed, 15 passed in 5.65s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.59s

=== T2-E ===
file: analytics-service/services/fx_rates.py
edit: '        out[day] = usable\n' -> '        out[day] = 1 / usable\n'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_tracer_range_starting_on_good_friday_carries_from_before_the_range
RED line: FAILED tests/test_fx_rates.py::test_the_rate_is_usd_per_one_eur_exactly_as_stored
RED line: FAILED tests/test_fx_rates.py::test_a_numeric_string_from_postgrest_reads_the_same
  first assertion: E       AssertionError: assert {datetime.dat..., 4, 2)), ...} == {datetime.dat..., 4, 2)), ...}
RED summary: 3 failed, 17 passed in 5.70s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.67s

=== T2-F ===
file: analytics-service/services/fx_rates.py
edit: '    raw = await read_stored_eur_rows(since=since, until=until)\n    out: dict[date, float] = {}' -> '    try:\n        raw = await read_stored_eur_rows(since=since, until=until)\n    except FxFixingsReadError:\n        return {}\n    out: dict[date, float] = {}'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_a_failed_read_raises_and_is_never_an_empty_mapping
RED line: FAILED tests/test_fx_rates.py::test_an_unconfigured_store_is_a_named_read_error
  first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxFixingsReadError'>
RED summary: 2 failed, 18 passed in 5.66s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.61s

=== T2-G ===
file: analytics-service/services/fx_rates.py
edit: '        if usable is None:\n            raise FxFixingsReadError(\n                f"benchmark_prices EUR row {day.isoformat()} is not a finite positive rate"\n            )\n' -> '        if usable is None:\n            continue\n'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_a_corrupt_stored_row_raises_naming_its_date_and_is_never_dropped[0.0]
RED line: FAILED tests/test_fx_rates.py::test_a_corrupt_stored_row_raises_naming_its_date_and_is_never_dropped[-1.0704]
RED line: FAILED tests/test_fx_rates.py::test_a_corrupt_stored_row_raises_naming_its_date_and_is_never_dropped[nan]
  first assertion: E       Failed: DID NOT RAISE <class 'services.fx_rates.FxFixingsReadError'>
RED summary: 3 failed, 17 passed in 5.69s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.62s

=== T2-H ===
file: analytics-service/services/fx_rates.py
edit: '            lambda: paginated_select(\n                supabase.table("benchmark_prices")\n                .select("date, close_price")\n                .eq("symbol", FX_SYMBOL)\n                .gte("date", (since or date.min).isoformat())\n                .lte("date", (until or date.max).isoformat()),\n                order_by=(("date", False),),\n                truncation_hint="benchmark_prices EUR",\n            )\n' -> '            lambda: supabase.table("benchmark_prices")\n            .select("date, close_price")\n            .eq("symbol", FX_SYMBOL)\n            .gte("date", (since or date.min).isoformat())\n            .lte("date", (until or date.max).isoformat())\n            .execute()\n            .data\n'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_more_than_a_thousand_rows_are_read_whole
  first assertion: E       assert 1000 == 1500
RED summary: 1 failed, 19 passed in 5.70s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.59s

=== T2-I ===
file: analytics-service/services/fx_rates.py
edit: '    i = bisect_right(keys, day)\n' -> '    i = __import__("bisect").bisect_left(keys, day)\n'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_tracer_range_starting_on_good_friday_carries_from_before_the_range
RED line: FAILED tests/test_fx_rates.py::test_same_day_returns_that_days_own_fixing - A...
RED line: FAILED tests/test_fx_rates.py::test_good_friday_to_easter_monday_2026_carries_thursday_up_to_four_days
RED line: FAILED tests/test_fx_rates.py::test_christmas_2025_carries_the_24th_for_ages_one_to_four
RED line: FAILED tests/test_fx_rates.py::test_rates_for_days_is_dense_and_marks_the_gaps
RED line: FAILED tests/test_fx_rates.py::test_the_rate_is_usd_per_one_eur_exactly_as_stored
  first assertion: E       assert {datetime.dat..., 4, 2)), ...} == {datetime.dat..., 4, 2)), ...}
RED summary: 6 failed, 14 passed in 5.66s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.62s

=== T2-J ===
file: analytics-service/services/fx_rates.py
edit: 'FX_MAX_CARRY_DAYS: Final = 4' -> 'FX_MAX_CARRY_DAYS: Final = 1'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_tracer_range_starting_on_good_friday_carries_from_before_the_range
RED line: FAILED tests/test_fx_rates.py::test_the_read_reaches_back_four_days_and_asks_for_the_eur_symbol_only
RED line: FAILED tests/test_fx_rates.py::test_a_weekend_carries_fridays_fixing - assert...
RED line: FAILED tests/test_fx_rates.py::test_good_friday_to_easter_monday_2026_carries_thursday_up_to_four_days
RED line: FAILED tests/test_fx_rates.py::test_christmas_2025_carries_the_24th_for_ages_one_to_four
RED line: FAILED tests/test_fx_rates.py::test_a_gap_over_four_days_is_missing_never_carried
RED line: FAILED tests/test_fx_rates.py::test_a_later_fixing_is_never_used_even_when_it_is_nearer
RED line: FAILED tests/test_fx_rates.py::test_rates_for_days_is_dense_and_marks_the_gaps
RED line: FAILED tests/test_fx_rates.py::test_the_rate_is_usd_per_one_eur_exactly_as_stored
  first assertion: E       assert {datetime.dat...6): None, ...} == {datetime.dat..., 4, 2)), ...}
RED summary: 9 failed, 11 passed in 5.74s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.61s

=== T2-K ===
file: analytics-service/services/fx_rates.py
edit: '    return {d: rate_for_day(d, fixings) for d in days}\n' -> '    return {d: r for d in days if (r := rate_for_day(d, fixings)) is not None}\n'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_a_missing_day_is_none_and_never_a_rate_of_one
RED line: FAILED tests/test_fx_rates.py::test_rates_for_days_is_dense_and_marks_the_gaps
RED line: FAILED tests/test_fx_rates.py::test_an_empty_eur_table_is_no_fixings_not_a_failure
  first assertion: E       assert {} == {datetime.dat...12, 18): None}
RED summary: 3 failed, 17 passed in 5.69s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.67s

=== T2-L ===
file: analytics-service/services/fx_rates.py
edit: '    try:\n        supabase = get_supabase()\n    except RuntimeError as exc:\n        raise FxFixingsReadError("benchmark_prices store is not configured") from exc\n' -> '    supabase = get_supabase()\n'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_an_unconfigured_store_is_a_named_read_error
  first assertion: E       RuntimeError: SUPABASE_URL is not set
RED summary: 1 failed, 19 passed in 5.74s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.73s

=== T2-M ===
file: analytics-service/services/fx_rates.py
edit: '        return {\n            date.fromisoformat(str(r["date"])[:10]): Decimal(str(r["close_price"]))' -> '        if not fetched:\n            raise FxFixingsReadError("no EUR row")\n        return {\n            date.fromisoformat(str(r["date"])[:10]): Decimal(str(r["close_price"]))'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_an_empty_eur_table_is_no_fixings_not_a_failure
  first assertion: E               services.fx_rates.FxFixingsReadError: no EUR row
RED summary: 1 failed, 19 passed in 5.68s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.61s

=== T2-N ===
file: analytics-service/services/fx_rates.py
edit: 'Decimal(str(r["close_price"]))' -> 'Decimal(repr(r["close_price"]))'
command: python3 -m pytest tests/test_fx_rates.py -q -p no:cacheprovider
RED rc=1
RED line: FAILED tests/test_fx_rates.py::test_a_numeric_string_from_postgrest_reads_the_same
  first assertion: E           decimal.InvalidOperation: [<class 'decimal.ConversionSyntax'>]
RED summary: 1 failed, 19 passed in 5.75s
cmp restore: identical (cmp silent)
GREEN rc=0
GREEN summary: 20 passed in 5.60s
```

## Known limits and gates not run

- The full Python suite was NOT run (it is CI's `python` job). Claimed here: the three FX test files (71 passed), the three census files (281 passed), mypy strict (153 files). mypy ran here as the local version, not CI's pinned `mypy==2.4.0`; the new code has no `type: ignore`.
- No test was skipped. Nothing was run against Supabase, Railway, the ECB or Frankfurter (no network in tests, no PROD access, no migration, no backfill, no dependency change).
- Two behaviours of the plan's truths have NO arm in this plan (neither is in `<behavior>`, so none was added): the truncated-page read (it is covered only by the generic `except Exception` in `read_stored_eur_rows`, which wraps `PaginatedSelectTruncated` into `FxFixingsReadError`; its behaviour rests on 290-01's code and `paginated_select`'s own tests) and the `ValueError` for a reversed range (`last_day` before `first_day`).
- `read_eur_rates` is not wired into any consumer; Phase 291 (the converter) and Phase 296 (the TypeScript twin) are the callers. There is no TypeScript twin in this plan, by design.

## Known Stubs

None.

## Threat Flags

None: no new network endpoint, auth path or schema; the reader only reads `benchmark_prices` rows with `symbol = 'EUR'` through the existing paged helper.

## Self-Check: PASSED

- FOUND: `analytics-service/services/fx_rates.py`, `analytics-service/tests/test_fx_rates.py`
- FOUND commits: `81aae58de`, `87e609512`, `c8f65cb`, `59a51b0dc` (all ancestors of HEAD)
- `STATE.md`, `state.json` and `ROADMAP.md` untouched (the phase orchestrator owns them); `git diff --name-only e4eff92f1 HEAD` shows only this SUMMARY and the two files above.
