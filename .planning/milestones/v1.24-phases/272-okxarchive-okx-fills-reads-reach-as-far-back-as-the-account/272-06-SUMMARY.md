---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
plan: 06
subsystem: analytics-service
tags: [okx, fills-floor, begin-probe, todo-03]
requires:
  - 272-04 (the reviewed okxbegin probe and its verdict map)
  - 272-05 (the bills floor as its own rule)
provides:
  - "the one live OKX begin probe, recorded in 272-PROBE-RESULT.md"
  - "test_the_floor_is_pinned_to_the_probed_edge"
key-files:
  created: []
  modified:
    - analytics-service/services/exchange.py
    - analytics-service/tests/test_nullanchor_bound.py
decisions:
  - "Founder ruling 2026-12-10 (AskUserQuestion): \"Keep 90 days (Recommended)\". The fills floor stays at now minus three calendar months plus one day"
requirements: [TODO-03]
status: complete
commits: 1
metrics:
  completed: 2026-12-10
---

# Phase 272 Plan 06: the OKX begin probe and the floor pinned to its result Summary

## Task 1: the probe run (orchestrator-owned)

Full record: `272-PROBE-RESULT.md`.

- Run date: 2026-12-10 (UTC). OKX docs read date: 2026-12-10.
- Fingerprint at the reviewed commit: `okxbegin 0 1 45 8 8 4`. The worker printed `IMPORT272 okxbegin 0 1 45 8 8 4`. They are equal.
- `probe-exit: 1`
- `worker-restored: yes`. The start command went back to `python -m main_worker` and was redeployed from source at `0bbc3ddfc`. The deployment reached SUCCESS with a normal startup.
- Railway variables were never read.
- Per-key verdicts:
  - k1, k2, k4, k5: `edge_unproven`.
  - k3: `undecided`. It is a quiet key with no fills in any shape.
- Summary verdict: `undecided` (5 eligible, 5 measured, 0 unmeasurable).
- What was measured, the same on all four informative keys:
  - Shape A (`begin` at now minus 94 days) served all 223 stored band fills, aged 90 to 92 whole days.
  - Shape B (`begin` at the floor) served none of them.
  - Shape C (no `begin`) reached a fill 95 days old.
  - `floor_age_days` 90, `calendar_edge_age_days` 91, `edge_after_days` 92, `edge_proven` false.

## Verdict and floor action

The plan's precondition says that an `undecided` summary means no code change. The coordinator brought the result to the founder instead. The founder ruled on 2026-12-10, through AskUserQuestion, "Keep 90 days (Recommended)". The ruling is recorded in CONTEXT and ROADMAP.

The per-key verdict `edge_unproven` maps to "keep" in plan 04's map, so the action is the same:

- The body of `_okx_fills_begin_floor_ms` is unchanged.
- Its `#:` block now records the measurement and the ruling.
- `test_the_floor_is_pinned_to_the_probed_edge` pins it at 2026-12-10T12:00:00Z (`1796904000000`) to `1789128000000` (2026-09-11T12:00:00Z). That is a whole-day age of 90 (the record's `floor_age_days`), which is at most 92 (`edge_after_days`).
- Known cost, accepted by the ruling: the floor skips fills 90 to 92 days old that OKX still serves.

T2 = `bb919ecd6`.

## PROOF-01

E-R1: not applicable. This is a keep verdict, not the calendar move.

E-N1 was run on a byte backup of `services/exchange.py` in the session scratchpad.

- Neuter: dropped `+ 86_400_000` from `_okx_fills_begin_floor_ms`, which shifts the floor one day older.
- Command: `cd analytics-service && .venv/bin/python -m pytest tests/test_nullanchor_bound.py -q -p no:cacheprovider -k probed_edge`
- RED:
  - `FAILED tests/test_nullanchor_bound.py::TestOkxBeginStaysInsideTheDocumentedReach::test_the_floor_is_pinned_to_the_probed_edge`
  - `1 failed, 95 deselected in 5.71s`
- Restore: `cp` back from the backup. `cmp` printed nothing, `cmp-exit:0`.
- GREEN: `1 passed, 95 deselected in 5.77s`

## Task 3

No-op: keep verdict. These files ran green with no edit: archive-fills chain, job, apply and walk; floor-readers; the bills readers (sparse first mark, both transfer-flows files, unit switch); archive apply; job_worker. Result: `647 passed, 1 skipped`. `git log --oneline bb919ecd6..HEAD -- analytics-service/tests` prints nothing.

## Checks

- `-k Okx` on test_nullanchor_bound.py: 46 passed.
- mypy 2.4.0 strict, run with CI's invocation: `Success: no issues found in 151 source files`.
- Plan 05 left off at `1360a8a60`. Since then, `git log` shows no commit to `test_okx_archive_floor_readers.py`, and `_okx_archive_floor_ms` is unchanged.
