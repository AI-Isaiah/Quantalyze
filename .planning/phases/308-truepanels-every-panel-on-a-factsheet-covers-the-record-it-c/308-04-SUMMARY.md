---
phase: 308-truepanels
plan: 04
status: complete
requirements-completed: [PROOF-01]
---

# Phase 308 Plan 04: benchmark figures over the headline's days (PR #1597, HELD until 155.2 passes)

Built and reviewed, not merged. Beta examples on MT5 strategies, measured 2026-12-22: 0.115 to 0.397, 0.174 to 0.227, 0.146 to 0.190, 0.154 to 0.201. No published strategy has a break.

## PROOF-01
Every neuter was made on a byte copy, restored with `cp`, and `cmp` was silent. The rules added in review:

| Neuter | RED line, named arm first |
|---|---|
| `marksCoveredFrom` not read | the first pair of a headline span after a break, beta 0.9625 instead of 0.75, 1 failed, 16 passed |
| the anchor before the covered days dropped | spans the days the marks cover, beta 0.8648 instead of 0.75, 1 failed, 17 passed |
| the pair kept behind a later guard day | is left out when a guard day after the marks began hides which days are covered, 1 failed, 17 passed |
| the last tiny-base day ignored | starts after the last tiny-base day, 1 failed, 18 passed |

The build's own neuters all went RED; 1,118 vitest and 365 pytest tests passed. 17 tests in `test_metrics.py` fail locally with and without the change (local quantstats differs from the pin) and pass in CI.
