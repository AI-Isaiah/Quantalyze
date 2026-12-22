---
phase: 291-fxconvert-every-non-usd-account-counts-in-usd-and-a-day-with
plan: 10
subsystem: analytics-service nav marks and allocator compose
tags: [fx, eur, btc, mt5, nav-marks, allocator, price-registry, python]
status: complete

requires:
  - plan: 291-01
    provides: native_price_sources (PRICED_NATIVE_UNITS, PRICE_INPUT_TOKENS, price_input_for), price_live_balance_stamped, the price-read census
  - plan: 291-05
    provides: the TypeScript reader of `unpriced_native_keys[].input`
  - plan: 291-07
    provides: the derive's one `_unit_prices` read and the EUR key_inputs fields
provides:
  - "nav_marks: PRICED_NATIVE_UNITS; build_mark_read(..., unit_prices=); price_day is the price's own day"
  - "allocator_equity_compose: NativeKeyInputs.native_unit; compose_allocator_equity(..., unpriced_input_by_key=); unpriced_native_keys[].input for a non-BTC key"
  - "job_worker: the marks site passes the unit's own series; the compose job collects the price input tokens"
affects: [291-12, PR-UI]
requirements-completed: [FX-02, FX-06]

actuals:
  tokens: 9086           # chars/4 over the realized diff (36342 chars)
  tasks: 3
  commits: 8             # MEASURED: git rev-list --count ${PLAN_HEAD_BEFORE}..HEAD; one is the orchestrator's ROADMAP commit (6db53f466)
plan_head_before: f647dfdf35ed5dc41698c66cae82736cf8c2d456
plan_head_after: 69d2d32a7e92f7f31c3dba80807574b553541e68
completed: 2026-12-22
duration: started 2026-12-22T01:28:46Z, finished after 11:53Z, including a pause at a usage limit; working time was not timed

key-files:
  created: []
  modified:
    - analytics-service/services/nav_marks.py
    - analytics-service/services/job_worker.py
    - analytics-service/services/allocator_equity_compose.py
    - analytics-service/tests/test_nav_marks_reads.py
    - analytics-service/tests/test_nav_marks_writer.py
    - analytics-service/tests/test_allocator_equity_native_unpriced.py
    - analytics-service/tests/test_native_price_census.py

key-decisions:
  - "`input` is written only for a token other than btc_close, and only on an entry the compose already builds. It changes no math, flag or degrade reason."
  - "A native unit is priceable when the price registry has it; the series handed in must be that unit's own (price_live_balance_stamped checks it)."

coverage:
  - id: D1
    description: "A EUR MT5 key's write-once nav mark is priced at the ECB fixing and dated by the fixing"
    requirement: "FX-02"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_nav_marks_reads.py#test_mt5_eur_mark_is_priced_at_the_mark_days_rate_and_stores_its_fixing_day"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_nav_marks_reads.py#test_mt5_eur_key_derive_marks_at_the_ecb_fixing"
        status: pass
    human_judgment: false
  - id: D2
    description: "A EUR key's unpriced entry names eur_rate; a BTC entry is unchanged"
    requirement: "FX-06"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_native_unpriced.py#test_the_compose_job_names_a_eur_keys_input_from_its_stored_row"
        status: pass
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_native_unpriced.py#test_the_compose_job_names_a_departed_eur_keys_input"
        status: pass
    human_judgment: false
  - id: D3
    description: "A missing EUR rate changes that key and that day only and the book stays trustworthy"
    requirement: "FX-06"
    verification:
      - kind: unit
        ref: "analytics-service/tests/test_allocator_equity_native_unpriced.py#test_eur_missing_latest_rate_changes_that_key_and_day_only"
        status: pass
    human_judgment: false
---

# Phase 291 Plan 10: EUR nav marks and the named price input Summary

A EUR MT5 key now gets write-once nav marks priced at the ECB fixing and stamped with the
fixing's own date, and its unpriced entry says `input: "eur_rate"`. BTC marks and BTC entries
are byte-identical to the base commit.

**This plan is PR-B and is HELD until 155.2 passes (P-12).** Nothing was pushed and no PR was
opened.

## What changed

- `nav_marks.build_mark_read` takes `unit_prices` (that unit's own series), accepts any unit in
  the price registry, and stores `rate_day` as `price_day`. `write_nav_mark` is not edited.
- The derive's marks site passes `_unit_prices`; 291-07's BTC-only restriction is gone.
- `read_native_key_inputs` returns the row's `native_unit`. The compose job turns it into a
  token at its three `key_inputs` read sites (departed, stitch source, counted) and passes
  `unpriced_input_by_key`. A token outside `PRICE_INPUT_TOKENS` raises.
- No migration, no package.

## Commits

| Task | Commit | Subject |
| ---- | ------ | ------- |
| 1 RED | 2265fcc0d | test(291-10): add failing arms for a EUR key's missing price input |
| 1 GREEN | ac6b01e06 | feat(291-10): a non-BTC key's unpriced entry names its missing input |
| 2 RED | 1a18a8269 | test(291-10): add failing arms for a EUR account's write-once nav mark |
| 2 GREEN | 744b27d93 | feat(291-10): a EUR account's write-once nav mark is priced at the ECB fixing |
| 3 | a116be95f | test(291-10): pin that a missing EUR rate changes that key and that day only |
| docs | 04f772582 | docs(291-10): plan summary with the PROOF-01 records, the BTC evidence and the census size |
| follow-up | 69d2d32a7 | test(291-10): give the compose-job fixtures the unpriced days the derive stores |

Base: `f647dfdf35ed5dc41698c66cae82736cf8c2d456`. These commits, plus the one that finishes this
summary, hold only this plan's files. `6db53f466` (the ROADMAP tick, not made by this executor)
sits between them.

## Results

All Python runs: the shared venv, from `analytics-service/`, `-p no:cacheprovider`, under the
shared heavy lock.

- `node scripts/verify-plan-anchors.mjs` on 291-10-PLAN.md, before and after: `claims: 16 checked`,
  `OK: 1 plan file(s), no stale claims.`
- Step 0 baseline, the plan's three files: `79 passed, 1 warning in 13.28s`
- Task 1 RED: `6 failed, 25 passed, 1 warning in 12.75s`
- Task 1 verify (the plan's four files): `233 passed, 1 warning in 17.79s`
- Task 2 RED: `9 failed, 48 passed, 1 warning in 13.44s`
- Task 2 verify (the plan's six files and the census, `-n 2`):
  `442 passed, 2 skipped, 6 warnings in 23.24s`. Both skips are
  `test_nav_marks_writer_live.py`: `local-stack lane not configured (local dev)`.
- Task 3 arms and census, green on arrival as the plan says: `38 passed, 1 warning in 14.61s`
- 129 test files (those that read a changed module as source, those that walk `services/`,
  and the compose, nav mark and derive files), `-n 2`:
  `7102 passed, 31 skipped, 7 xfailed, 602 warnings in 180.00s (0:03:00)`, and run again with
  `-rsx` for the reasons: `7102 passed, 31 skipped, 7 xfailed, 602 warnings in 208.37s (0:03:28)`.
  The skips, none added or changed by this plan: 25 in `test_compute_jobs_fencing.py`
  (`test Supabase project not configured (local dev)`), 3 there (the booked `P1 TODO`
  ReadTimeout skips), 2 in `test_nav_marks_writer_live.py` (`local-stack lane not configured
  (local dev)`), 1 at `test_mt5_validate.py:722` (empty parameter set). The 7 xfails are in
  `test_seedhold_bound.py`.
- TypeScript tests that read the changed Python sources, 13 files, vitest:
  `Test Files  13 passed (13)`, `Tests  782 passed (782)`
- mypy strict, the plan's command (cache outside the tree):
  `Success: no issues found in 155 source files`
- 27 further test files that name a changed function or module and were not in that set
  (among them `test_bybit_eur_anchor.py`, whose `btc_closes=` goes to a derive test helper, not
  to `build_mark_read`), `-n 2`: `798 passed, 3 skipped, 99 warnings in 31.34s`. The 3 skips:
  `test_flow_price_store_live.py`, `local-stack lane not configured (local dev)`.
- After the fixture correction, `test_allocator_equity_native_unpriced.py`:
  `33 passed, 1 warning in 11.60s`
- full suite: not run locally (machine load); left to CI on the PR

Acceptance counts: `unpriced_input_by_key` in non-comment lines: compose 4, `job_worker` 3;
`PRICED_NATIVE_UNIT` without the S in `nav_marks.py` 0; `PRICED_NATIVE_UNITS` in the writer
test 3; the Task 3 test's definition 1. Fresh-interpreter imports of `nav_marks`,
`allocator_equity_compose`, `native_price_sources`, `job_worker` and `equity_reconstruction`
succeed, so no import cycle.

## Census size

`PENDING_PR_B` 1 before, 0 after; `PENDING_PR_B_CEILING` 0. The one listed site changed from
`price_live_balance` to `price_live_balance_stamped`, still two references, now `registry`.

## BTC byte-identity evidence

1. A throwaway capture, kept outside the commits, dumped as JSON: six `build_mark_read` BTC
   outcomes, the stored marks and `key_inputs` payloads of four BTC derives (key and strategy
   mode, priced and unpriced), five BTC compose shapes and three compose-job BTC shapes
   (wall-clock fields removed). Taken at the base commit before any edit and again on the Task 2
   tree: `cmp` is silent, both sha256
   `e8336f530b812caca3d7fe835eb7b1ff32a93e24a4cfe82733e71e34fb4ef760`. Task 3 changed tests only.
2. No shipped BTC expected value was edited. The writer-basis payload sha pins pass in the
   129-file run.

## PROOF-01 records

Each record: a byte copy outside the repo, one edit, `cmp` confirms it applied, the run, `cp`
back, `cmp` confirms byte equality, the run again. Command:
`lockf -k /tmp/quantalyze-heavy.lock <venv python> -m pytest <file> -k <test> -q -p no:cacheprovider`.

**N10-A** (`entry["input"] = unpriced_input.get(k, "btc_close")`, BTC included), the shipped
`test_an_unpriced_anchor_btc_key_is_composed_through_its_last_priced_day_then_exits`

```
RED   At index 0 diff: {'api_key_id': 'B', 'day': '2026-06-09', 'input': 'btc_close'} != {'api_key_id': 'B', 'day': '2026-06-09'}
      1 failed, 30 deselected, 1 warning in 13.05s
restored byte-identical (cmp): True
GREEN 1 passed, 30 deselected, 1 warning in 12.32s
```

**N10-B** (the `input` write removed), `test_eur_entry_names_its_input`

```
RED   At index 1 diff: {'api_key_id': 'E', 'day': '2026-06-09'} != {'api_key_id': 'E', 'day': '2026-06-09', 'input': 'eur_rate'}
      1 failed, 30 deselected, 1 warning in 12.83s
restored byte-identical (cmp): True
GREEN 1 passed, 30 deselected, 1 warning in 20.38s
```

**N10-C** (the token membership check removed), `test_unknown_input_token_is_refused`

```
RED   E       Failed: DID NOT RAISE ValueError
      1 failed, 30 deselected, 1 warning in 25.27s
restored byte-identical (cmp): True
GREEN 1 passed, 30 deselected, 1 warning in 18.91s
```

**N10-D** (`price_day` from `nav_priced.day.date()`),
`test_mt5_eur_mark_is_priced_at_the_mark_days_rate_and_stores_its_fixing_day`

```
RED   E       AssertionError: assert datetime.date(2026, 12, 20) == datetime.date(2026, 12, 18)
      1 failed, 39 deselected, 1 warning in 13.27s
restored byte-identical (cmp): True
GREEN 1 passed, 39 deselected, 1 warning in 12.35s
```

**N10-E** (in `nav_marks.py`, price under the series' own unit:
`native_unit = unit_prices.unit`), `test_a_eur_account_is_never_priced_with_btc_prices`.
The RED assertion line is trimmed at each `...`.

```
RED   AssertionError: assert MarkRead(... nav_native=5000.0, open_pnl_native=10.0, native_unit='EUR', price_day=datetime.date(2026, 3, 1), ...) == 'native_unpriced'
      1 failed, 39 deselected, 1 warning in 12.42s
restored byte-identical (cmp): True
GREEN 1 passed, 39 deselected, 1 warning in 12.38s
```

**N10-F** (`ignore_duplicates=False`, an upsert that updates), `tests/test_nav_marks_writer.py`.
The P-7 gate is the shipped write-once arm `test_write_nav_mark_returns_the_first_row_both_times`,
with `test_second_writer_keeps_the_first_row_and_uses_it`.

```
RED   FAILED tests/test_nav_marks_writer.py::test_okx_key_mode_writes_one_mark_labelled_the_closed_day
      FAILED tests/test_nav_marks_writer.py::test_second_writer_keeps_the_first_row_and_uses_it
      FAILED tests/test_nav_marks_writer.py::test_write_nav_mark_returns_the_first_row_both_times
      3 failed, 14 passed, 1 warning in 10.75s
restored byte-identical (cmp): True
GREEN 17 passed, 1 warning in 10.36s
```

**N10-G** (the key with a price input is not rotated out, so its level is carried),
`test_eur_missing_latest_rate_changes_that_key_and_day_only`

```
RED   E       KeyError: 'unpriced_native_keys'
      1 failed, 32 deselected, 1 warning in 12.83s
restored byte-identical (cmp): True
GREEN 1 passed, 32 deselected, 1 warning in 11.61s
```

N10-G goes red at the entry assertion, before any level is checked. **N10-G2** (the same carry,
with the entry still listed) shows the level assertion bites:

```
RED   E       assert 213677.9324055666 == 160000.0 ± 1.0e-09
      1 failed, 32 deselected, 1 warning in 10.85s
restored byte-identical (cmp): True
GREEN 1 passed, 32 deselected, 1 warning in 10.00s
```

**N10-H** (a blocking degrade reason added when an entry carries `input`), same test

```
RED   E           AssertionError: ['classified_rotation', 'nonfinite_return', 'window_truncated']
      E           assert False is True
      1 failed, 32 deselected, 1 warning in 10.61s
restored byte-identical (cmp): True
GREEN 1 passed, 32 deselected, 1 warning in 12.03s
```

**N10-I** (the counted-key read site does not record the token),
`test_the_compose_job_names_a_eur_keys_input_from_its_stored_row`

```
RED   At index 0 diff: None != {'E': 'eur_rate'}
      1 failed, 32 deselected, 1 warning in 11.34s
restored byte-identical (cmp): True
GREEN 1 passed, 32 deselected, 1 warning in 21.94s
```

**N10-J** (the departed-key read site does not record it),
`test_the_compose_job_names_a_departed_eur_keys_input`

```
RED   At index 0 diff: None != {'E': 'eur_rate'}
      1 failed, 32 deselected, 1 warning in 13.53s
restored byte-identical (cmp): True
GREEN 1 passed, 32 deselected, 1 warning in 11.17s
```

**N10-K** (the marks site passes a BTC series only, 291-07's restriction),
`test_mt5_eur_key_derive_marks_at_the_ecb_fixing`

```
RED   E       KeyError: ('key-mt5', '2026-10-08')
      1 failed, 39 deselected, 1 warning in 10.93s
restored byte-identical (cmp): True
GREEN 1 passed, 39 deselected, 1 warning in 11.41s
```

**N10-L** (for the census edit: one of the two `price_live_balance_stamped` calls renamed to the
unlisted `price_live_balance`), `tests/test_native_price_census.py`

```
RED   E       AssertionError: unreviewed price-read site(s): ... {('services/nav_marks.py', 'build_mark_read', 'price_live_balance'): 1}
      1 failed, 4 passed, 1 warning in 12.77s
restored byte-identical (cmp): True
GREEN 5 passed, 1 warning in 14.02s
```

## Deviations from Plan

**1. The BTC pure arms need a `UnitPrices`, not only a renamed keyword.** A test helper builds it
from the same closes; expected values are unedited.

**2. The shipped derive refusal arm moved from EUR to GBP**, assertions unchanged, and a new EUR
derive arm was added beside it. The plan's two EUR-refusal arms became: EUR priced (pure and
derive), EUR with BTC prices, and GBP refused (pure and derive).

**3. The census edit is in Task 2's GREEN commit**, so no commit is census-red. It changes one
listed name and lowers the ceiling to 0.

**4. The writer pin test keeps its shipped name** (the plan anchors it by name); its body now pins
the registry set.

**5. Additions beyond the plan's list:** the departed-key compose-job arm, and neuters N10-G2 and
N10-I to N10-L.

**6. The compose-job fixtures were corrected after a throwaway dump of a real derive row.**
291-07's missing-latest-rate arm stores `unpriced_days: []`, with `realized_terminal_day` equal to
`priced_through`; the fixture had listed the missing day. The departed fixture now also names the
day after the hole, as the writer's hole rule does. N10-I and N10-J were run again (the records
above are those runs). Commit 69d2d32a7.

## Plan claims that did not hold

- Task 3: "`PENDING_PR_B` now holds only the strategy and unit-switch sites that 291-12 closes".
  It held only `build_mark_read` and is now empty.
- Task 2 asks to update "the marks-site entries" of the census. There was no marks-site row.
- "Three `read_native_key_inputs` call sites": the compose job has four. The departed pre-pass
  also calls it and discards the result. Of the three the plan means, the stitch-source site
  records a token that no entry uses, because a source key is never listed.
- N10-G as written goes red on the entry list, not on the carried level (N10-G2 covers that).

## TDD Gate Compliance

Tasks 1 and 2 each have a `test` commit followed by a `feat` commit.
`gsd_run check tdd-red-evidence` on a pytest JUnit report returned `RED_EVIDENCE_OK` /
`target_test_failed` for both targets: `test_the_compose_job_names_a_eur_keys_input_from_its_stored_row`
(expected the compose to receive `{'E': 'eur_rate'}`, got None) and
`test_mt5_eur_key_derive_marks_at_the_ecb_fixing` (expected a stored EUR mark, none stored).
Both failed on the planned behaviour, not on collection or setup. Task 3 adds tests only, which
pass on arrival by design; N10-G and N10-H are their RED.

Tracer gate: Task 1's verify is automated only and passed on the Task 1 code before its commit.
It was not re-run as a separate step after the commit; the same four files pass in the 129-file
run.

## For 291-12

- `tests/test_nav_marks_reads.py` imports `_admit_eur` and `_eur_fixings_reader` from
  `test_derive_allocator_equity_job`. 291-12 deletes `_admit_eur` and its file list does not
  name `test_nav_marks_reads.py`; the call there must be removed with it.
- `PENDING_PR_B` is already empty.

## Known limits

- Until 291-12 adds the EUR floors row, a EUR MT5 key that is not admitted gets the mark refusal
  `native_unpriced` instead of `native_unit` (EUR is now a registry unit and no series is read for
  it). By reading the code; no test pins the interim. PR-B carries both plans.
- R-6 / A5 (founder to confirm): a write-once EUR mark priced on a carried fixing keeps that
  fixing, and says so in `price_day`, even after a later derive re-prices the series.
- A Bybit key left out because a leg is unpriced names no input, as before.
- `allocator_equity_compose` now imports the price registry at module level for the token set.
  The compose function itself still does no I/O.

## Known Stubs

None.

## Self-Check: PASSED

The seven modified files and this summary exist; commits 2265fcc0d, ac6b01e06, 1a18a8269,
744b27d93, a116be95f, 04f772582 and 69d2d32a7 are ancestors of HEAD. No commit message carries an
attribution line or a CI skip token.
