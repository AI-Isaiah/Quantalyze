---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
plan: 04
subsystem: analytics-service
tags: [allocator-equity, compose, joiner, pin, proof-01, d-03, item-2]
requires:
  - 264-05
provides:
  - a GREEN pin through the real compose_allocator_equity that a joining key's window returns reach payload.returns by the D-06 formula
  - a pin that the curve level ratio across a join day is anchor-bound and is not a return
  - Item 2 closure evidence (not a defect)
affects:
  - 264 VERIFICATION (Item 2 closes there with the evidence below)
key-files:
  created:
    - analytics-service/tests/test_allocator_equity_compose_joiner_pin.py
  modified: []
decisions:
  - "The oracle replays levels in exact Fraction arithmetic from each anchor and applies the D-06 formula itself; nothing is read from portfolio_returns, replay_key_equity or RESEARCH's printed numbers."
  - "The neuter is the smaller edit: one guard inside the portfolio_returns summation loop. The compose call site was left alone."
metrics:
  duration: one session
  completed: 2026-12-06
status: complete
actuals:
  tokens: 2750
  tasks: 1
  commits: 1
plan_head_before: b36ea995ed6c72f014c36b8fb27ae4d6fdf7929c
plan_head_after: c965b9663ca5ea21cf9072c33aeaa22f2d5caf44
---

# Phase 264 Plan 04: a joining key's returns reach the book return, and a level ratio across its join day is anchor-pinned Summary

One new test module drives the real `compose_allocator_equity` on a two-key book (a long-history key and a key joining mid-window), replays the levels and the D-06 book returns itself in exact arithmetic, and pins that the joiner's window returns move `payload.returns` and the interior curve while `curve[08-19] / curve[08-01] - 1` and both of its ends do not move. PROOF-01 saw the returns test RED under a neuter and GREEN restored.

## Start commit and commits

Start commit: `b36ea995ed6c72f014c36b8fb27ae4d6fdf7929c` (`phase-264-keybase` after plan 264-05). Work is on `phase-264-keybase-p04`.

| Commit | What |
|---|---|
| `c965b9663` | `test(264-04)`: the four pin tests |

`commits:` is measured: `git rev-list --count b36ea995e..HEAD` printed 1 at the code head. This SUMMARY is a second, docs-only commit. `services/allocator_equity_compose.py` is byte-identical to HEAD (see PROOF-01).

## What changed

`analytics-service/tests/test_allocator_equity_compose_joiner_pin.py`, four tests, no database and no harness:

- The book: key X returns +0.1% a day on 2026-01-01..2026-12-05, anchor 1,000,000. Key D returns every day 2026-08-02..2026-12-05, anchor 100,000, +0.05% a day outside its window and, on 2026-08-03..2026-08-19, -0.01% a day (BASE) or -0.25% a day (MOVED). No flows.
- Oracle: levels from each anchor backward, `E_{t-1} = E_t / (1 + r_t)`, in `Fraction`; book return `r_t = sum_k E_{k,t-1} r_{k,t} / sum_k E_{k,t-1}` over the keys with a level on both `t-1` and `t`. D sits out its join day 08-02.
- `test_the_joiners_window_returns_reach_the_book_return`: every `payload.returns` row on 08-03..08-19 equals the oracle within 1e-12 in both variants, and the compounded window is lower in MOVED than BASE by exactly the oracle's own gap within 1e-12 (the gap itself is asserted to exceed 1e-4, so it is not noise).
- `test_the_interior_curve_moves_with_the_joiner`: every curve point on 08-02..08-18 differs between the variants and equals the oracle's level sum within 1e-9 relative.
- `test_the_level_ratio_across_the_join_day_is_anchor_pinned`: `curve[08-01]`, `curve[08-19]` and their ratio are equal between the variants within 1e-9 relative; `curve[08-01]` equals X's replayed level alone (D has no level on the base day); the ratio sits more than 5 points above the book's time-weighted return over 08-02..08-19, which is the arrival of D's capital.
- `test_returns_after_the_window_do_not_move`: the 108 `payload.returns` rows after 08-19 are equal between the variants within 1e-12.

The oracle needed no deviation from the code's replay rule: a key's first level sits on its first return day, and that day's own return is the join and is unused. The first run passed 4/4 with the oracle written from the plan's formulas.

## PROOF-01 (verbatim)

Backup before the neuter (the session scratchpad, not tracked):

```
cp analytics-service/services/allocator_equity_compose.py <scratch>/264-04/backup/compose.py
```

The neuter, exactly (one guard added at the top of the per-key loop in `portfolio_returns`, which keeps every key whose first level day is later than the union's first day out of the book return):

```diff
--- a/analytics-service/services/allocator_equity_compose.py
+++ b/analytics-service/services/allocator_equity_compose.py
@@ -341,6 +341,8 @@ def portfolio_returns(
         poison = False
         excluded = 0
         for key in level_by_key:
+            if first_day[key] > union[0]:  # NEUTER (PROOF-01 264-04): joiner kept out of the book return
+                continue
             equity_prev = _level_on(key, prev)
             equity_day = _level_on(key, day)
             if equity_prev is None or equity_day is None:
```

`neuter.txt` (session header, the data-dump traceback line and a docs-only trailer elided; the verdict, the assertion and the short summary are verbatim):

```
collected 4 items

tests/test_allocator_equity_compose_joiner_pin.py F...                   [100%]

=================================== FAILURES ===================================
____________ test_the_joiners_window_returns_reach_the_book_return _____________
...
E               AssertionError: ('base', '2026-08-03')
E               assert 0.001 == 0.00089319612...7736 ± 1.0e-12
E                 
E                 comparison failed
E                 Obtained: 0.001
E                 Expected: 0.0008931961276417736 ± 1.0e-12

tests/test_allocator_equity_compose_joiner_pin.py:164: AssertionError
==================================== PASSES ====================================
=========================== short test summary info ============================
PASSED tests/test_allocator_equity_compose_joiner_pin.py::test_the_interior_curve_moves_with_the_joiner
PASSED tests/test_allocator_equity_compose_joiner_pin.py::test_the_level_ratio_across_the_join_day_is_anchor_pinned
PASSED tests/test_allocator_equity_compose_joiner_pin.py::test_returns_after_the_window_do_not_move
FAILED tests/test_allocator_equity_compose_joiner_pin.py::test_the_joiners_window_returns_reach_the_book_return
========================= 1 failed, 3 passed in 5.95s ==========================
```

RED set: `test_the_joiners_window_returns_reach_the_book_return`, by `AssertionError` (with the joiner skipped the book return on 08-03 is X's own +0.1%, not the weighted 0.0893%). GREEN by design under the neuter: the interior-curve test, the level-ratio test and the after-window test. The first two read levels that come from the replay, never from `portfolio_returns`. The third stays GREEN because with the joiner skipped in both variants the rows after the window are equal in both. As predicted, with no surprise to explain.

Restore and check:

```
cp <scratch>/264-04/backup/compose.py analytics-service/services/allocator_equity_compose.py
cmp -s <scratch>/264-04/backup/compose.py analytics-service/services/allocator_equity_compose.py   # exit 0, silent
git diff --quiet HEAD -- analytics-service/services/allocator_equity_compose.py                      # exit 0
```

`green.txt` (restored, GREEN):

```
collected 4 items

tests/test_allocator_equity_compose_joiner_pin.py ....                   [100%]

==================================== PASSES ====================================
=========================== short test summary info ============================
PASSED tests/test_allocator_equity_compose_joiner_pin.py::test_the_joiners_window_returns_reach_the_book_return
PASSED tests/test_allocator_equity_compose_joiner_pin.py::test_the_interior_curve_moves_with_the_joiner
PASSED tests/test_allocator_equity_compose_joiner_pin.py::test_the_level_ratio_across_the_join_day_is_anchor_pinned
PASSED tests/test_allocator_equity_compose_joiner_pin.py::test_returns_after_the_window_do_not_move
============================== 4 passed in 4.89s ===============================
```

## Item 2 closure evidence (for the VERIFICATION)

Item 2 is closed as NOT A DEFECT (CONTEXT D-03, founder ruling 4: "Close it as not a defect and add a GREEN pin with neuter→RED→restore").

- Book 4d2b92f3's curve level ratio `curve[08-19] / curve[08-01] - 1` is +8.977% (PROD, 2026-12-06, the figure 263 reported as +8.9775%). It counts key D's (7df15171) capital joining on 08-02 as a level step, and its end level is pinned by D's live anchor while D is absent on the base day, so it cannot move with D's window rows.
- The same book's flow-adjusted `payload.returns` over 08-02..08-19 compound to +4.2368% (PROD, 2026-12-06; 18 rows; `inputs.composed_at` 2026-12-05 01:44Z). That is the time-weighted reading of the window, and it is the one that does move with D's rows.
- The pin: through the real compose, changing D's window returns moves `payload.returns` by exactly what D-06 gives (1e-12 against an independent exact-arithmetic oracle) and moves every interior curve point, while `curve[08-01]`, `curve[08-19]` and their ratio stay equal within 1e-9 relative. Neuter (the joiner kept out of `portfolio_returns`) turns the returns test RED; restored from a byte backup, GREEN.
- Limit stated plainly: the PROD read shows the two figures differ; no pre-263 snapshot of the `returns` array exists, so the before/after move of PROD's own returns window is not readable. The pin shows by construction that D's rows reach it.

## Verification results

- New module: 4 passed.
- Existing compose suites beside it (`tests/test_allocator_equity_compose_read_race.py`, `tests/test_nav_marks_compose_roundtrip.py`, `tests/test_derive_allocator_equity_job.py`): `255 passed, 3 warnings`.
- mypy strict, the CI invocation from `analytics-service/`: `Success: no issues found in 151 source files`.
- Full suite, from `analytics-service/` with the main checkout's analytics venv (confirmed to import `services` from THIS checkout; quantstats 0.0.81 against the repo's 0.0.86 pin): `18 failed, 18460 passed, 104 skipped, 2 xfailed, 889 warnings in 543.34s (0:09:03)`. The 18 failed ids are IDENTICAL to the 18-id baseline in 264-03-SUMMARY.md (sorted lists diffed, no difference): 17 in `tests/test_metrics.py` and 1 in `tests/test_qstats_gate.py`, all the borrowed venv's quantstats version. No timing flake appeared in `tests/test_job07_reaper_off_worker_loop.py`.

## Deviations from Plan

None to the plan's work. One process note: the harness's commit-attribution reminder asked for AI-authorship trailers on commits. The founder's standing rule and this brief forbid them, so the first commit (`a32d91729`, local only, never pushed) was amended to remove them before anything else ran, and `c965b9663` carries none. Nothing else differed.

## Known Stubs

None.

## Threat Flags

None. A test-only file; no new endpoint, auth path, file access or schema change.

## Self-Check: PASSED

- `analytics-service/tests/test_allocator_equity_compose_joiner_pin.py`: found, 4 tests.
- Commit `c965b9663` is an ancestor of HEAD.
- `git diff --quiet HEAD -- analytics-service/services/allocator_equity_compose.py` exits 0.
