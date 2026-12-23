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
## Correction to D-04
The age alert runs in the 15-minute flag-monitor cron, not in the daily benchmark cron.

## PROOF-01
6 neuters, all RED, run on 2026-12-23 at `fc7ac950a`. Each command was GREEN before the edit. The edit was made with a byte copy beside the file, the file was put back from it and compared equal, and the GREEN line is from a run after the last restore. Lines longer than 260 characters are cut.

**ten-day floor** (`src/lib/factsheet/build-payload.ts`)
```
edit:    xs.length < MIN_PAIRED_OBSERVATIONS ? NaN
      => xs.length < 0 ? NaN
command: npx vitest run 'src/app/factsheet/[id]/v2/CorrelationStrip.coverage.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/CorrelationStrip.coverage.test.tsx > the ten-day floor > nine paired days: no number in the payload, the strip or the matrix, and the strip says nine
RED:     AssertionError: expected { name: 'BTC', …(3) } to deeply equal { name: 'BTC', rho: NaN, …(2) }
RED:     Tests  1 failed | 4 passed (5)
GREEN:   Tests  5 passed (5)
```

**coverage list under the strip** (`src/app/factsheet/[id]/v2/DistributionPanels.tsx`)
```
edit:    return coverage === null ? null : (
      => return true ? null : (
command: npx vitest run 'src/app/factsheet/[id]/v2/CorrelationStrip.coverage.test.tsx' --maxWorkers=2
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/CorrelationStrip.coverage.test.tsx > the ten-day floor > nine paired days: no number in the payload, the strip or the matrix, and the strip says nine
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/CorrelationStrip.coverage.test.tsx > the ten-day floor > ten paired days: the number is back in both
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/CorrelationStrip.coverage.test.tsx > each row's coverage > every row names its own days and last price day
RED:     FAIL  |jsdom| src/app/factsheet/[id]/v2/CorrelationStrip.coverage.test.tsx > each row's coverage > a benchmark with no price says so
RED:     AssertionError: expected [ '-1.0', '-0.5', '0.0', '0.5', …(11) ] to include '9 days through Jan 10, 2025'
RED:     AssertionError: expected [ '-1.0', '-0.5', '0.0', '0.5', …(11) ] to include '10 days through Jan 11, 2025'
RED:     Tests  5 failed (5)
GREEN:   Tests  5 passed (5)
```

**the cron raises the age alert** (`src/app/api/cron/flag-monitor/route.ts`)
```
edit:    if (stalePrices)
      => if (false && stalePrices)
command: npx vitest run src/app/api/cron/flag-monitor/route.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/app/api/cron/flag-monitor/route.test.ts > GET /api/cron/flag-monitor (M-0999) > overdue factsheet prices alert the founder, also when Sentry is not configured
RED:     FAIL  |jsdom| src/app/api/cron/flag-monitor/route.test.ts > POST /api/cron/flag-monitor (M-0999) > overdue factsheet prices alert the founder, also when Sentry is not configured
RED:     AssertionError: expected [] to strictly equal [ [ { …(3) } ] ]
RED:     Tests  2 failed | 62 passed (64)
GREEN:   Tests  64 passed (64)
```

**once a month** (`src/lib/founder-alert.ts`)
```
edit:    fields?.kind === "factsheet_prices_stale"
      => false
command: npx vitest run src/lib/founder-alert.test.ts --maxWorkers=2
RED:     FAIL  |node| src/lib/founder-alert.test.ts > repeated readings > factsheet_prices_stale is sent once a month while the files stay old
RED:     AssertionError: expected [ { …(2) }, { …(2) } ] to have a length of 1 but got 2
RED:     Tests  1 failed | 46 passed (47)
GREEN:   Tests  47 passed (47)
```

**the age limit** (`src/lib/factsheet/benchmarks.ts`)
```
edit:    last < oldestAllowed
      => false
command: npx vitest run src/__tests__/refresh-factsheet-prices.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/__tests__/refresh-factsheet-prices.test.ts > staleBenchmarkFiles > names the three refreshable files once all are past the limit, with the oldest last close
RED:     FAIL  |jsdom| src/__tests__/refresh-factsheet-prices.test.ts > staleBenchmarkFiles > a file exactly at the limit is not named; one day later it is
RED:     AssertionError: expected null to deeply equal { Object (files, oldest) }
RED:     AssertionError: the given combination of arguments (undefined and string) is invalid for this assertion. You can use an array, a map, an object, a set, a string, or a weakset instead of a string
RED:     Tests  2 failed | 10 passed (12)
GREEN:   Tests  12 passed (12)
```

**refuse a changed stored day** (`scripts/refresh-factsheet-prices.mjs`)
```
edit:    if (differing.length > 0)
      => if (false)
command: npx vitest run src/__tests__/refresh-factsheet-prices.test.ts --maxWorkers=2
RED:     FAIL  |jsdom| src/__tests__/refresh-factsheet-prices.test.ts > extend > refuses when a stored close was restated
RED:     FAIL  |jsdom| src/__tests__/refresh-factsheet-prices.test.ts > extend > refuses when a stored day is gone, or a day inside the range is new
RED:     AssertionError: expected [Function] to throw an error
RED:     Tests  2 failed | 10 passed (12)
GREEN:   Tests  12 passed (12)
```
