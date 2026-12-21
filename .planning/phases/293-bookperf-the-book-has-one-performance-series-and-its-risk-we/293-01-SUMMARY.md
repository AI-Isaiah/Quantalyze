---
phase: 293-bookperf-the-book-has-one-performance-series-and-its-risk-we
plan: 01
subsystem: analytics-service
tags: [allocator-equity, compose, carino-linking, contribution, leg-roster, proof-01]
requires: []
provides:
  - "payload.key_contributions (allocator_equity_derived, kind equity_curve): [{api_key_id, contribution_ytd}] sorted by api_key_id, on every payload"
  - "payload.return_legs: sorted owner ids, on every payload"
affects: [293-03, 293-04, 293-09]
tech-stack:
  added: []
  patterns:
    - "per-day unit terms recorded inside the loop that emits the day's r (PortfolioReturns.day_contributions)"
    - "Carino linking in a pure private helper returning a map or a counted refusal"
key-files:
  created:
    - analytics-service/tests/test_allocator_equity_contributions.py
  modified:
    - analytics-service/services/allocator_equity_compose.py
    - analytics-service/tests/test_allocator_equity_writer_basis.py
decisions:
  - "No per-entry ytd_from is written (planner decision, Rule 2): every entry shares one window, the window is derivable from the same row's returns, and a per-entry copy is bytes that can disagree."
  - "R and K are computed as expm1 / log1p sums of the stored r (same number as the product form, no cancellation when every r is tiny)."
status: complete
commits: 3
plan_head_before: e61700f0818a21afd95619f369972f7f5b980816
plan_head_after: 6aeea1d4691ed3456c157401058cfb2a26430633
actuals:
  tokens: 9300
  tasks: 3
  commits: 3
metrics:
  completed: 2026-12-21
---

# Phase 293 Plan 01: the compose stores linked YTD contributions and the leg roster Summary

The nightly compose now writes, on every `equity_curve` payload, a top-level `key_contributions` (each owner key's Carino-linked contribution to the book's YTD return, departed keys included) and a top-level `return_legs` (every owner key that carried any day of the book's return). `returns`, `curve`, flags and degrade reasons are byte-identical: the stitched-account payload still hashes to `_FIELDLESS_STITCHED_SHA256` with the two new fields set aside, and the sha was never edited.

## What was built

- `PortfolioReturns.day_contributions` (defaulted `()`, so `PortfolioReturns([], 0, 0, 0)` and every existing caller construct unchanged): per emitted row, the day and its per-unit terms `E_prev * r / denom`, recorded on the branch that appends the row. The undefined-return `continue` and the poison `break` sit ahead of the recording, so an excluded unit never gets a term, and days with no row leave no entry.
- `_link_ytd_contributions` (pure, no I/O): Carino linking with the analytic limit below 1e-12 (series `1 - x/2 + x*x/3`). Returns the owner map or `_LinkRefused(out_of_domain_days)`.
- `compose_allocator_equity`: folds unit terms with `parent.get(unit, unit)` (hole segments fold into their key) summed with `math.fsum`; `return_legs` from the whole record, `key_contributions` from rows dated on or after Jan 1 of the LAST row's year (never the clock). A refusal stores `[]` with one counts-only warning and touches nothing else. Docstring paragraphs added for both fields.
- `tests/test_allocator_equity_contributions.py` (30 tests): independent sum oracle read from `payload["returns"]` alone, exact hand literal (a = 0.10251937963701728, b = 0.05248062036298275, R = 0.155), one-key, all-zero, empty curve, sorted order, carried, joiner, undefined-return, skipped and all-excluded days, departed, hole fold, per-day identity against the D-06 level-and-flow oracle (`_identity_returns`, with flows), extreme R (about 1.3e5 and about -0.9999), refusal helper and compose halves (caplog: no key id, day or amount), and 7 roster arms.
- `tests/test_allocator_equity_writer_basis.py`: `_stable` strips the two new fields; new `test_the_contribution_fields_are_the_only_new_bytes` through the job upsert (`_compose_job`).

## Verification

- `pytest tests/test_allocator_equity_*.py tests/test_aum_*.py tests/test_job_worker*.py tests/test_derive_allocator*.py`: 1173 passed, 1 skipped (pre-existing skip).
- Plan wave gate (8 files): 597 passed.
- CI mypy command: `Success: no issues found in 154 source files`.
- Acceptance greps: `"key_contributions": key_contributions,` 1, `"return_legs": return_legs,` 1, `key_contributions = [` line 1, `_FIELDLESS_STITCHED_SHA256 = "4ab9c409..."` line 1 (unchanged).
- `git status --porcelain -- supabase/migrations` empty (jsonb payload, no migration).

## PROOF-01 records

Method for all six: byte backup of `analytics-service/services/allocator_equity_compose.py` outside the repo, apply the neuter, run, take the first RED lines, `cp` back, `cmp`, re-run GREEN. No neuter is in any commit. Every run was `RED rc=1`.

**N0** (Task 1; byte pin detects a moved stored return)
- Neuter: `value = numer / denom` replaced by `value = numer / denom + 1e-9` (every emitted row).
- Command: `cd analytics-service && python3 -m pytest tests/test_allocator_equity_writer_basis.py -k the_contribution_fields_are_the_only_new_bytes -x -q -rf`
- RED rc=1: `E AssertionError: assert 'aa8c46f6a098...0c850e893db38' == '4ab9c4094ace...fbf190029bccb'` / `FAILED tests/test_allocator_equity_writer_basis.py::test_the_contribution_fields_are_the_only_new_bytes` / `1 failed, 176 deselected`
- `cmp restore: identical`; GREEN: `1 passed, 176 deselected`

**N1** (Task 2; linking neutered)
- Neuter: `scale = _log_ratio(r_t) / link_total` replaced by `scale = 1.0` (plain sum of daily terms).
- Command: `python3 -m pytest tests/test_allocator_equity_contributions.py -x -q -rf`
- RED rc=1: `E AssertionError: assert 0.0006207598239417189 <= (1e-09 * 1.0)` / `FAILED tests/test_allocator_equity_contributions.py::test_a_two_key_book_across_a_year_boundary_stores_contributions_that_sum_to_the_ytd` / `1 failed`. (The hand-literal arm also goes RED under N1: `assert 0.1 == 0.10251937963701728 ± 1.0e-12`, seen in an unfiltered run.)
- `cmp restore: identical`; GREEN: `23 passed` (at the Task 2 file state)

**N2** (Task 2; day's terms normalised by a denominator that also counts the excluded unit's prior level)
- Neuter: `excluded_prev` accumulated in the undefined-return branch and `term / denom` replaced by `term / (denom + excluded_prev)`.
- Command: `python3 -m pytest tests/test_allocator_equity_contributions.py -x -q -rf`
- RED rc=1: `AssertionError: 2026-02-03` / `assert 0.07317073170731707 == 0.1 ± 1.0e-15` / `FAILED tests/test_allocator_equity_contributions.py::test_an_undefined_return_key_day_is_out_of_both_sums` / `1 failed, 8 passed`
- `cmp restore: identical`; GREEN: `23 passed`

**N3** (Task 2; unit fold removed)
- Neuter: `folded.setdefault(parent.get(unit, unit), []).append(term)` replaced by `folded.setdefault(unit, []).append(term)`.
- Command: `python3 -m pytest tests/test_allocator_equity_contributions.py -x -q -rf`
- RED rc=1: `AssertionError: assert ['A', 'B#hole0'] == ['A', 'B']` / `FAILED tests/test_allocator_equity_contributions.py::test_a_hole_segment_is_folded_into_its_key` / `1 failed, 11 passed`
- `cmp restore: identical`; GREEN: `23 passed`

**N4** (Task 2; refusal removed from the helper)
- Neuter: the `bad_days = sum(...)` / `if bad_days: return _LinkRefused(bad_days)` lines deleted.
- Command: `python3 -m pytest tests/test_allocator_equity_contributions.py -x -q -rf`
- RED rc=1: `E ValueError: expected argument value > -1, got -1.0` / `FAILED tests/test_allocator_equity_contributions.py::test_the_linking_helper_refuses_a_window_outside_its_domain[-1.0]` / `1 failed, 13 passed`
- `cmp restore: identical`; GREEN: `23 passed`

**N5** (Task 3; roster only from owners with a non-zero term)
- Neuter: `return_legs = sorted({owner for _day, terms in owner_days for owner in terms})` replaced by the same comprehension with `for owner, _t in terms.items() if _t != 0.0`.
- Command: `python3 -m pytest tests/test_allocator_equity_contributions.py -k roster -x -q -rf`
- RED rc=1: `AssertionError: assert ['a'] == ['a', 'b']` / `FAILED tests/test_allocator_equity_contributions.py::test_roster_names_a_carried_only_key_on_both_lists` / `1 failed, 1 passed, 23 deselected`
- `cmp restore: identical`; GREEN: `7 passed, 23 deselected`

## Deviations from Plan

**1. [Rule 1 - plan/test inconsistency] N0 first RED arm.** As the plan orders the new byte test (sum oracle, then hash), the N0 neuter (`+ 1e-9` on every row) tripped the sum-oracle line first (`1.76e-08 <= 1e-09`), not the hash. Fix: the hash assertion in `test_the_contribution_fields_are_the_only_new_bytes` now runs first, before the contribution arms, so a moved stored return is named as a byte-pin failure. Both assertions remain; the sha is untouched.

**2. [Rule 1 - precision] R computed as `expm1(fsum(log1p(r)))`.** The plan's `R = Π(1 + r_t) - 1` rounds to 0 or about 1e-16 when every r is of order 1e-13 (float product cancellation), and the analytic-limit arm caught it. Same value in exact arithmetic; the log form keeps the tiny-R case accurate. An `OverflowError` from `expm1` is a refusal.

**3. [Test-arm reordering] N2 arm.** In `test_an_undefined_return_key_day_is_out_of_both_sums` the per-day identity loop was moved ahead of the m-alone literal so N2's first RED line is the identity, as the plan names.

**4. Key-arrival order moves contributions by one ulp.** `test_both_lists_are_sorted_whatever_order_the_keys_arrive` compares values at rel 1e-12 (not byte equality): `portfolio_returns` sums units in the order they arrive, so float sums differ in the last bit. Ids and the roster are identical. The stored `returns` carry the same pre-existing ordering sensitivity.

## Known Stubs

None.

## Threat Flags

None. New fields are fractions and ids only; the refusal warning carries only a day count (T-293-01, checked with caplog).

## Flagged assumptions carried to the hand-back

- A2: analytic-limit threshold 1e-12 for `ln(1+x)/x` (series branch exercised by `test_the_linking_helper_reads_the_analytic_limit_near_zero`).
- A4: a new top-level payload key is inert to the 155.2 capture/recapture harness; PR-A recommended NOT held under P-12 (founder's ruling).
- A5: roster = owners with a prior-level term on at least one emitted day (carried-only keys count).
- Carino linking is an [ASSUMPTION, founder to confirm] from CONTEXT.
- The branch was not pushed and no PROD write happened. `ruff check` reports one unrelated pre-existing F401 in `test_allocator_equity_writer_basis.py` (an unused `import logging` far below the edit).

## Self-Check: PASSED

- Created/modified files present: `analytics-service/tests/test_allocator_equity_contributions.py`, `analytics-service/services/allocator_equity_compose.py`, `analytics-service/tests/test_allocator_equity_writer_basis.py`.
- Commits `1b4e65f8f`, `8edf5e53b`, `6aeea1d46` are ancestors of HEAD (`git rev-list --count e61700f08..HEAD` = 3).

## Review fix WR-02

The hole fixture in `analytics-service/tests/test_allocator_equity_contributions.py` now has seven days: key B is priced on days 1-2, has no close on days 3-4, and is priced again on days 5-7, so the re-entered segment `B` has two non-zero return days (6 and 7) after its join day (5). A new arm, `test_a_key_folded_from_two_contributing_segments_carries_both_in_its_contribution`, asserts that `day_contributions` holds non-zero terms for both `B#hole0` (day 2) and `B` (days 6 and 7), none for `B` on its join day, and that B's stored `contribution_ytd` equals a Carino sum written out in the test from the stored `returns` and hand-derived per-day terms (levels rolled back by hand, no call to `_link_ytd_contributions`). No production code changed.

**PROOF-01.** `analytics-service/services/allocator_equity_compose.py` was backed up byte for byte outside the repo before every neuter and restored with `cp`, and `cmp` confirmed it identical each time.

Neuter A, the one the review named, in the 293 fold block:

```
-            folded.setdefault(parent.get(unit, unit), []).append(term)
+            folded[parent.get(unit, unit)] = [term]
```

Command: `python3 -m pytest tests/test_allocator_equity_contributions.py -q`. Result: `31 passed in 11.10s`. It stayed GREEN, and it cannot be otherwise: `folded` is rebuilt for each day, and the units of one key never carry a term on the same day (a hole segment is rotated out at its terminal day, the re-entered segment has no level before its join day), so append and overwrite give the same per-day value. It is an equivalent mutant, so the review's "folding by overwrite" regression is not a regression any test can see. The other two regressions the review named (dropping the re-entry unit's terms, keying the fold on the unit) are observable, and the new arm covers the first one.

Neuter B, dropping the terms of a key's re-entered unit (the owner unit of a hole-split key):

```
         for unit, term in unit_terms:
+            if any(u != p and p == unit for u, p in parent.items()):
+                continue
             folded.setdefault(parent.get(unit, unit), []).append(term)
```

Command: `python3 -m pytest tests/test_allocator_equity_contributions.py -q`. RED (2 failed, 29 passed). The new arm:

```
>       assert got["B"] == pytest.approx(expected_b, rel=1e-9)
E       assert 0.007926606304571046 == 0.026955503957783823 ± 2.7e-11
E         Obtained: 0.007926606304571046
E         Expected: 0.026955503957783823 ± 2.7e-11
FAILED tests/test_allocator_equity_contributions.py::test_a_key_folded_from_two_contributing_segments_carries_both_in_its_contribution
```

The existing `test_a_hole_segment_is_folded_into_its_key` also went RED, on `_assert_sums_to_the_stored_ytd` (`0.019028897653212813 <= 1e-09`), because the re-entered segment's terms are now non-zero. Restored with `cp` from the backup, `cmp` identical, then GREEN:

```
python3 -m pytest tests/test_allocator_equity_contributions.py -q -k two_contributing_segments  ->  1 passed, 30 deselected in 11.52s
python3 -m pytest tests/test_allocator_equity_contributions.py tests/test_allocator_equity_writer_basis.py -q  ->  208 passed in 12.64s
```

mypy as CI runs it (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 154 source files`. CI's mypy does not cover `tests/`.
