# Phase 291: FXCONVERT - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-21
**Phase:** 291-fxconvert
**Areas discussed:** Conversion architecture, Strategy side, Incomplete days, FX-03 euro balances, Shipping and the 155.2 freeze, Past days

The phase ran as a background phase agent with no channel to the founder. Each question below that would have been asked took the recommended option, marked ASSUMPTION in CONTEXT.md and listed in the agent's report.

---

## Conversion architecture

| Option | Description | Selected |
|--------|-------------|----------|
| Generalise the one converter to a per-unit price series | BTC and EUR through one path, one oracle | ✓ |
| A second EUR converter beside the BTC one | Two conventions (Rule 7) | |

| Option | Description | Selected |
|--------|-------------|----------|
| EUR floors = USD numbers read as euros (100 / 100 / 1.00) | Same meaning, EUR within ~10% of USD | ✓ (ASSUMPTION A-1) |
| Floors converted from USD at the day's rate | Floors move daily, a dust verdict flips with FX | |

| Option | Description | Selected |
|--------|-------------|----------|
| Live EUR balance at the latest completed UTC day's rate (read rule) | Same as BTC D-17 | ✓ |
| A live intraday FX quote | A new source, no ECB stamp | |

## Strategy side

| Option | Description | Selected |
|--------|-------------|----------|
| Convert a EUR strategy before every blend (as BTC) | Every Python blend and TS USD view reads BTC closes today; large surface | |
| Book (key mode) converts; strategy-mode EUR stays refused by name, as today | FX-02 is the book; no raw EUR reaches a blend | ✓ (ASSUMPTION A-2, revised after the census) |

## Incomplete days

| Option | Description | Selected |
|--------|-------------|----------|
| Generalise the shipped BTC T1 / I2 mechanism, add an `input` field | Measured mechanism, additive payload | ✓ |
| A new per-day incomplete flag outside the compose | Second mechanism | |

## FX-03 euro balances

| Option | Description | Selected |
|--------|-------------|----------|
| EUR, EURC, EURI at the ECB EUR rate | FX-03 wording; one rate for euros | ✓ |
| The venue's `{asset}/USDT` ticker | Market price, not the EUR rate | |

## Shipping and the 155.2 freeze

| Option | Description | Selected |
|--------|-------------|----------|
| PR-A not held (BTC byte-identical, exchange FX-03), PR-B held (EUR MT5), PR-UI after 289 | The non-MT5 half is not hostage to 155.2 | ✓ (ASSUMPTION A-3) |
| One PR, held | Simpler, everything waits on 155.2 | |

| Option | Description | Selected |
|--------|-------------|----------|
| MT5 holdings poll values a EUR account at the EUR rate (held PR) | No stale "not supported" note | ✓ (ASSUMPTION A-4) |
| Keep the skip note for EUR | Holdings and AUM disagree | |

## Past days

| Option | Description | Selected |
|--------|-------------|----------|
| No mark rewritten; dating is 296's FX-07 | P-7 as ruled | ✓ |

## Decided autonomously

[auto] [Conversion] — Q: "Where does the per-unit price registry live?" → Selected: "a pure leaf next to native_to_usd.py, injected like load_closes" (reversible technical — decided autonomously: internal module)
[auto] [Conversion] — Q: "EUR price series shape" → Selected: "pandas Series keyed by calendar day from read_eur_rates, missing days absent" (reversible technical — decided autonomously: rebuilt each request)
[auto] [Conversion] — Q: "Read window for EUR rates" → Selected: "first return day through latest completed UTC day" (reversible technical — decided autonomously: query window only)
[auto] [Tests] — Q: "Test approach" → Selected: "extend the shared oracle JSON, mixed-book oracle, OKX totalEq no-double-conversion oracle, PROOF-01 neuters" (reversible technical — decided autonomously: tests only)
[auto] [Incomplete] — Q: "Token for the missing input" → Selected: "closed set in the compose module" (reversible technical — decided autonomously: additive field)
[auto] [Shipping] — Q: "Annualisation of a EUR MT5 key" → Selected: "unchanged, 252" (reversible technical — decided autonomously: no code path changes)

## Claude's Discretion

Module, function and token names; plan count and wave order.

## Deferred Ideas

EURR (P-5, later milestone); EUR toggle and TS EUR reader (296); basis-change markers (296); other ECB currencies.
