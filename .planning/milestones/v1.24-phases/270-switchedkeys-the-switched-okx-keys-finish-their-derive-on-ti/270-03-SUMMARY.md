---
phase: 270-switchedkeys-the-switched-okx-keys-finish-their-derive-on-ti
plan: 03
subsystem: analytics-records
tags: [VROB-06, okx, binance, coingecko, btc-close, attribution, records-only]
requires: []
provides:
  - "VROB-06 verdict: market, no defect (public-candle attribution, residuals inside the tripwire)"
  - "Measured CoinGecko-fallback gap against the code comment's 0.05 percent figure"
affects: [ROADMAP Phase 270 wording, REQUIREMENTS VROB-06, TODOS refresh-failure entry]
tech-stack:
  added: []
  patterns: []
key-files:
  created:
    - .planning/phases/270-switchedkeys-the-switched-okx-keys-finish-their-derive-on-ti/270-03-SUMMARY.md
  modified: []
key-decisions:
  - "Verdict: market, no defect; no repair; no PROD write; no new gate relied on"
  - "Residuals are stated against exchange closes (Binance, OKX), not against the stored close, because the stored close mixes two sources"
requirements-completed: [VROB-06]
status: complete
commits: 1
plan_head_before: dad1dbc8183c671fbcf6d5edb35de3683ab8bd36
plan_head_after: "the commit that adds this file (a file cannot carry its own commit hash)"
actuals:
  tokens: 6500
  tasks: 2
  commits: 1
completed: 2026-12-07
---

# Phase 270 Plan 03: VROB-06 attribution of the 2026-12-01..12-04 move Summary

The -23.9% move on the two switched OKX keys (A `5ece5214`, B `dd0876fa`) is BTC's own fall, measured day by day against public Binance and OKX closes. Every per-day residual sits within 0.45 pp of the market, so the verdict is market, no defect. No code, data, tracked file or PROD row changed.

## Sources and method

- **OKX docs read first.** The OKX v5 English docs page was retrieved in full (the fetch RESEARCH recorded as truncated succeeded this time) and the section `#order-book-trading-market-data-get-candlesticks-history` was read before the OKX call. What it states and what was relied on:
  - `GET /api/v5/market/history-candles`, parameters `instId`, `after` ("records earlier than the requested ts"), `before` ("records newer than the requested ts"), `bar`, `limit` (max 300).
  - `bar`: "UTC+8 opening price k-line: [6H/12H/1D/2D/3D/1W/1M/3M]" and "UTC+0 opening price k-line: [6Hutc/12Hutc/1Dutc/2Dutc/3Dutc/1Wutc/1Mutc/3Mutc]". So `1Dutc` is the UTC day and `1D` is not; this plan used `1Dutc`.
  - Response array `[ts,o,h,l,c,vol,volCcy,volCcyQuote,confirm]`: `ts` is the candle's opening time in ms, `c` the close, `confirm` `1` completed, `0` not.
  - With `after` = 12-06 00:00Z and `before` = 11-29 00:00Z the window is exclusive on both sides, which returned the six candles 11-30..12-05 (asserted: six rows, every `ts` a whole UTC day, every `confirm` `1`).
- **Binance** `GET /api/v3/klines`, BTCUSDT `1d`, open time at index 0, close at index 4, close time at index 6 (the same parse as `_fetch_from_binance`). Asserted: six rows, each `closeTime = openTime + 86399999`.
- **CoinGecko** `GET /api/v3/coins/bitcoin/market_chart`, `vs_currency=usd`, `interval=daily`. Booked exactly as `_fetch_from_coingecko` books it: whole-UTC-day points only, the point stamped `D 00:00Z` stored as the close of D-1, the intraday "now" point dropped. Nine whole-day points came back, booked as 11-28..12-06.
- **Read:** 2026-12-07 22:27Z, plain unauthenticated GETs (no key, no project or user identifier), the run's own `days` value is 9 (whole days 11-30 to the run date, plus 2). One attempt each succeeded, so no retry was needed. Raw bodies and the scripts stay in `$SCRATCH/`, outside the repo. Verify one-liners for Binance and OKX were re-run after the read: `binance ok rows=6`, `okx ok rows=6`. The CoinGecko shape check (all six needed stamps present) is the same assertion the analysis script made before computing anything.
- **Inputs from CONTEXT, used as given (PROD side, no PROD access here):** key A and key B daily returns, the stored-close ratios, the account mix, the mark read times, the BTC-unit segment. Nothing in this SUMMARY is a PROD read.

## Task 1: public closes, gaps and the stored-ratio reproduction

### Close-over-close, percent (Binance BTCUSDT `1d`, OKX BTC-USDT `1Dutc`)

| Day | Binance | OKX |
|---|---|---|
| 12-01 | +0.1402% | +0.1248% |
| 12-02 | -1.2756% | -1.2669% |
| 12-03 | -10.3193% | -10.3288% |
| 12-04 | -13.9124% | -13.9172% |
| compounded 12-01..12-04 | -23.6741% | -23.6913% |

The two venues agree to within 0.016 pp on every day and 0.017 pp on the compounded move.

### Source gaps, percent (11-30, 12-04 and 12-05 are the days whose stored close came from the CoinGecko fallback, per CONTEXT)

| Day | CoinGecko-booked vs Binance | OKX vs Binance | CoinGecko gap as a multiple of 0.05% |
|---|---|---|---|
| 11-30 | -0.1024% | +0.0054% | 2.0x |
| 12-04 | -0.2965% | -0.0171% | 5.9x |
| 12-05 | -0.0843% | +0.0004% | 1.7x |

For context, the same gap on the days stored from Binance: 12-01 -0.1064%, 12-02 -0.0752%, 12-03 +0.0613%. The CoinGecko gap is not always one-signed (12-03 is positive), and it is above the roughly 0.05 percent that `_fetch_from_coingecko`'s comment cites (a single-date pairing measured 2026-10-09) on all six days (smallest 0.0613%, 1.2x). The OKX-vs-Binance gap never exceeds 0.02%, so the divergence belongs to CoinGecko's daily point, not to the venues.

### Stored-close ratio reproduced from public data

| Day | Recipe | Reproduced | CONTEXT | Deviation |
|---|---|---|---|---|
| 12-01 | Binance(12-01) / CoinGecko-booked(11-30) | +0.2428% | +0.2428% | 0.0000 pp |
| 12-02 | Binance(12-02) / Binance(12-01) | -1.2756% | -1.2756% | 0.0000 pp |
| 12-03 | Binance(12-03) / Binance(12-02) | -10.3193% | -10.3193% | 0.0000 pp |
| 12-04 | CoinGecko-booked(12-04) / Binance(12-03) | -14.1677% | -14.1677% | 0.0000 pp |

All four reproduce to the fourth decimal (compounded stored closes: -23.8224%). That confirms the source mix CONTEXT names: 12-02 and 12-03 are Binance over Binance, and 12-01 and 12-04 are the two ratios that straddle a CoinGecko close. Limit of this evidence: it shows the stored closes equal these public values on the dates tested, as ratios. It is not a read of the stored rows, which this plan cannot make (no PROD access; RESEARCH A4 is replaced by this reproduction, not by a stored-row read).

## Task 2: per-day attribution

Residual = key daily return minus the exchange close-over-close, in pp. Key A is `5ece5214`, key B `dd0876fa`.

| Day | Key A | Key B | Binance | OKX | Stored ratio | A vs Binance | A vs OKX | B vs Binance | B vs OKX | Cause |
|---|---|---|---|---|---|---|---|---|---|---|
| 12-01 | +0.5643% | +0.5118% | +0.1402% | +0.1248% | +0.2428% | +0.42 | +0.44 | +0.37 | +0.39 | BTC price move (market); residual is the valuation instant |
| 12-02 | -1.1112% | -1.1991% | -1.2756% | -1.2669% | -1.2756% | +0.16 | +0.16 | +0.08 | +0.07 | BTC price move (market); residual is the valuation instant |
| 12-03 | -10.7712% | -10.4440% | -10.3193% | -10.3288% | -10.3193% | -0.45 | -0.44 | -0.12 | -0.12 | BTC price move (market); residual is the valuation instant |
| 12-04 | -14.2687% | -14.3539% | -13.9124% | -13.9172% | -14.1677% | -0.36 | -0.35 | -0.44 | -0.44 | BTC price move (market); residual is the valuation instant |

### Tripwire

For each key and day, the smaller absolute residual of the two exchange columns, against the 1.0 pp bound:

| Day | Key A | Key B |
|---|---|---|
| 12-01 | 0.42 | 0.37 |
| 12-02 | 0.16 | 0.07 |
| 12-03 | 0.44 | 0.12 |
| 12-04 | 0.35 | 0.44 |

The largest is 0.44 pp (key A on 12-03 and key B on 12-04), under half the bound. The tripwire holds, so the verdict below is written. It matches CONTEXT's "up to about 0.45 pp": the largest single cell against any exchange column is 0.45 pp (key A, 12-03, Binance).

### Compounded move, 12-01..12-04

| | Move | Distance from Binance (-23.6741%) | Distance from OKX (-23.6913%) |
|---|---|---|---|
| Key A | -23.9261% (CONTEXT: -23.93%) | -0.25 pp | -0.23 pp |
| Key B | -23.8307% (CONTEXT: -23.83%) | -0.16 pp | -0.14 pp |

Each key's four-day move sits 0.14 to 0.25 pp below the market's, small beside a 23.7% fall.

### Valuation-instant residual, as observed

CONTEXT attributes the residual to the marks being the account's live equity read 10-25 minutes after 00:00Z (not the 00:00Z close), with A and B read at different instants of one account. The table is consistent with that and shows two things worth stating plainly:

- **Adjacent-day offsetting holds only in part.** Key A's residuals run +0.42, +0.16, -0.45, -0.36 and key B's +0.37, +0.08, -0.12, -0.44. The sign flips between 12-02 and 12-03, but 12-03 and 12-04 carry the same sign for both keys. The four residuals sum to about -0.23 pp (A) and -0.11 pp (B), matching the compounded distances above, so offsetting removes the larger part of the day-level residuals but leaves a net 0.11 to 0.25 pp. Reported as observed, not as a gate.
- **Not tested at intraday granularity.** This plan read no 1-minute candles, so the valuation-instant reading is CONTEXT's, checked here by size and sign only: the two same-sign negative days (12-03, 12-04) are the steep fall, where a mark read minutes after midnight prices a moving market. Whether it accounts for the last 0.1 to 0.2 pp is not measured here, and does not change the verdict because no residual approaches the tripwire.

### The -23.9% is the USD headline, not BTC units

The ROADMAP's "in BTC units" wording is wrong. The BTC-unit segment over the same days compounds to -0.02% (12-03 -0.0001%, 12-04 -0.0224%, CONTEXT); that small fall is the USDT balance and the 12-04 ETH perpetual position. The account held about 99.7% spot BTC, so the USD headline tracks BTC's fall by construction.

### Source-mix note (not a cause of the headline)

The stored closes of 11-30, 12-04 and 12-05 came from the CoinGecko fallback (CONTEXT). Their measured gaps to Binance are 2.0x, 5.9x and 1.7x the roughly 0.05 percent in `_fetch_from_coingecko`'s comment (table above). The gap moves only the stored-ratio column (key A against the stored ratio is +0.32 pp on 12-01 and -0.10 pp on 12-04, against +0.42 and -0.36 against Binance), never the headline rows, which equal the NAV marks. It is part of the refresh-failure finding in CONTEXT `<deferred>`, which the orchestrator books at ship. This plan does not fix it.

## Verdict

**market, no defect; no repair; no PROD write; no new gate relied on.**

## Notes for the orchestrator

1. **Wording correction, both files.** ROADMAP Phase 270 Goal and REQUIREMENTS VROB-06 say "in BTC units" and should say "the USD headline", with a dated note in BOTH (CLAUDE.md deviation policy). This plan edits neither. The BTC-unit figure to cite is -0.02%.
2. **VROB-06's "(verify at plan time ...)" mark is resolved** by this measurement: the 12-01..12-04 move is measured and attributed, residuals at most 0.44 pp against the nearer exchange close, verdict market.
3. **Book the refresh-failure finding in `TODOS.md` at ship** (CONTEXT `<deferred>`, MEDIUM): the benchmark refresh fails on about half the nights, and the CoinGecko fallback it then relies on differs from Binance by 1.7x to 5.9x the code comment's 0.05 percent on the three measured fallback days (12-04 the largest, -0.2965%). Include the measured gaps from the table above.

Additional observation, not a fourth note: CONTEXT's "adjacent days offset" sentence is only partly borne out (see the valuation-instant section). If the orchestrator quotes that sentence into VERIFICATION, quote the narrower reading above.

## Deviations from Plan

None. The plan ran as written. One difference from RESEARCH is worth recording: the OKX v5 docs page was retrievable this time, so the `1Dutc` / `after` / `before` semantics above are cited from the v5 page itself rather than from the onchain-OS docs.

## Known Stubs

None. No code or data was created.

## Threat Flags

None. No file, endpoint or trust boundary was added. Requests were plain unauthenticated GETs of public price data, the bodies were parsed with `json` under `python3 -I` and never executed (T-270-12, T-270-13). The SUMMARY holds 8-character key prefixes, percentages, pp, dates and UTC times only (T-270-11).

## Self-Check

- `git status --porcelain -- analytics-service src supabase scripts .planning/ROADMAP.md .planning/REQUIREMENTS.md TODOS.md` printed nothing before this commit.
- The four per-day rows are present in the attribution table, in the tripwire table and in the close-over-close tables.
- Scratch outputs live in `$SCRATCH/`, untracked and outside the repo.
