# Phase 308 TRUEPANELS - context

Booked 2026-12-23. Source: the 2026-12-22 strategy and silent-failure hunts, re-measured at 46abbb6b2.

## Decisions
- **D-01 (brief):** a correlation below `MIN_PAIRED_OBSERVATIONS` (10) shows no number, in the strip and in the matrix. Each strip row prints its last price day and its pair count.
- **D-02 (brief, 169.5 stands):** no live feed for S&P 500, ETH, GLD and IEF. The committed files are refreshed from the source they came from.
- **D-03 (measured 2026-12-22):** that source is Yahoo Finance daily closes, `close` and not `adjclose`. All 1,112 ETH, 762 S&P, 762 GLD and 762 IEF days in the old files equal today's Yahoo `close` to 4 decimals. For IEF all 762 days differ from `adjclose`, so the files carry no dividend adjustment. That convention is kept.
- **D-04 (agent):** staleness goes to the founder's Sentry channel from the 15-minute flag-monitor cron once a file is more than 35 days old. A unit test on the calendar was rejected: it would turn `main` red on a date nobody changed anything, and block unrelated deploys.
- **D-05 (agent):** the S&P file is refreshed in its own PR. It also feeds the S&P comparator (alpha, beta, the S&P curve and its period returns), which MT5 factsheets show. The brief's exception to P-12 covers correlation cells only. ETH, GLD and IEF feed nothing but the two correlation panels.
- **D-06 (measured):** 155.2 measures cumulative return, last return date, CAGR, Sharpe, max drawdown and gate state (155.2-13-PLAN.md), and no correlation. The ETH, gold and IEF cells on MT5 factsheets may change.
- **D-07 (brief):** beta, alpha and correlation over the headline span, and tiny-base days unpaired, ship in a PR held until 155.2 passes.
- **D-08 (agent):** the nightly fills cover Binance, OKX and Bybit. Deribit is left out: the reconcile cron does not enrol it, and no Deribit strategy exists (PROD, 2026-12-23: one Bybit, three OKX, nine MT5). A first Deribit strategy would need it added.
- **D-09 (coordinator, 2026-12-23):** the S&P 500 refresh waits for 155.2. The open-position count from the venue's own snapshot is approved and booked as Phase 312.

## Out of scope
The 252/365 question and Eclipse's collapsed row: with the founder.
