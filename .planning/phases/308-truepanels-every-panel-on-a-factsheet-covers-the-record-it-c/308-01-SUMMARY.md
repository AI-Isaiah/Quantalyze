---
phase: 308-truepanels
plan: 01
status: complete
requirements-completed: [PROOF-01]
---

# Phase 308 Plan 01: correlations (PR #1584; S&P in PR #1587, held)

A correlation needs ten shared days, says how many it has and where its prices end, and ETH, gold and US 10Y run to 21 and 22 December 2026.

## Measured
- 2,636 stored days compared with Yahoo's daily `close`. Two ETH days differ by 0.0001, from rounding.
- Momentum Sphinx: ETH -0.17 to +0.33 (233 days), gold +0.87 to +0.06 (126), US 10Y +0.87 to -0.12 (126), S&P a dash. Phoenix Protocol: ETH -0.12 to +0.29 (299), gold +0.02 to +0.04 (164), US 10Y +0.22 to -0.11 (164).
- MT5: the ETH, gold and US 10Y cells go from a dash to a number. Nothing else moves, and 155.2 does not measure them (D-06).

## PROOF-01
Every neuter was made on a byte copy, restored with `cp`, and `cmp` was silent.

| Neuter | RED line, named arm first |
|---|---|
| the floor `xs.length < MIN_PAIRED_OBSERVATIONS` to `< 0` | `CorrelationStrip.coverage` > the ten-day floor > nine paired days |
| `coverage !== null &&` to `false &&` | `each row's coverage` > every row names its own days, 5 failed |
| `if (stalePrices)` to `if (false && stalePrices)` | overdue factsheet prices alert the founder, 2 failed, 62 passed |
| the once-a-month key to `false` | `factsheet_prices_stale` is sent once a month, 1 failed, 46 passed |
| `last < oldestAllowed` to `false` | `refresh-factsheet-prices.test.ts`, RED |
| `differing.length > 0` to `false` | `refresh-factsheet-prices.test.ts`, RED |

GREEN after the last restore: 222, 165 and 138 tests over the touched files.

## Correction to D-04
The age alert runs in the 15-minute flag-monitor cron, not in the daily benchmark cron.
