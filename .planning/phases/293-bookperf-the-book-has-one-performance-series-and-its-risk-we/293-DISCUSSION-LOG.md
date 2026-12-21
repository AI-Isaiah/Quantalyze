# Phase 293: BOOKPERF - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-21
**Phase:** 293-bookperf
**Areas discussed:** One series, Contribution YTD, Annualisation, Freshness stamp, Risk weights, Delivery and P-12

The founder could not be asked during the autonomous run. Per the coordinator's brief, the phase agent took its recommended default for every question that needs the founder and recorded each as an assumption in CONTEXT.md.

## One series

| Option | Description | Selected |
|--------|-------------|----------|
| Glance reads the shared FactsheetPayload | one engine, last-day-anchored windows | ✓ |
| Python stores glance scalars | a second stored copy of the same figures | |
| Keep the TS per-key blend, re-weighted | still two engines | |

**Choice:** default taken (assumption). Scenario's live strip stays on its own engine (G3 left to 293).

## Contribution YTD

| Option | Description | Selected |
|--------|-------------|----------|
| Carino linking | log-scaled, exact sum to compounded YTD | ✓ |
| GRAP / Menchero | alternative exact linking methods | |
| Plain sum of daily contributions | does not add up to compounded YTD | |

Departed keys' contribution: Total row prints the full linked sum, plus a drafted caption `Includes {±x.x} pts from keys no longer in your allocation.` (assumption; new copy).

## Annualisation

| Option | Description | Selected |
|--------|-------------|----------|
| Legs = every key in the composed series | departed history included | ✓ |
| Legs = connected roster only | ignores history the series contains | |

BTC-denominated MT5 account: venue rule 252 (shipped) taken as default; 365 by frequency is the alternative. Founder question.

## Freshness stamp

| Option | Description | Selected |
|--------|-------------|----------|
| `derivedCurveComputedAt`, else shipped `NEVER_COMPUTED_STAMP` | no new copy, non-null type kept | ✓ |
| Make `computedAt` nullable | ripples into strategy factsheets | |

## Risk weights

| Option | Description | Selected |
|--------|-------------|----------|
| Terminal capital share; not-available state without terminals | no holdings fallback | ✓ |
| Fall back to holdings weights when terminals absent | silent substitute | |
| Equal weights | invented weights | |

Correlation read as "same key set as the decomposition" (assumption).

## Delivery and P-12

| Option | Description | Selected |
|--------|-------------|----------|
| Backend PR not held; app PRs held until 155.2 | additive field vs displayed MT5 figures | ✓ |
| Hold everything | over-holds a field nothing displays | |

## Decided autonomously

[auto] [One series] — Q: "Where is the glance figure computed?" → Selected: "TypeScript from the shared FactsheetPayload" (reversible technical — decided autonomously: no stored field to migrate)
[auto] [Contribution] — Q: "Which per-key return feeds the contribution?" → Selected: "the compose's USD per-key returns and prior-day levels" (reversible technical — decided autonomously: internal to the compose)
[auto] [Annualisation] — Q: "Where is the leg clock derived?" → Selected: "one exported TS helper used by the factsheet build and AlphaBeta" (reversible technical — decided autonomously: a helper swap)
[auto] [Tests] — Q: "Test layers?" → Selected: "pytest for the compose field and oracle; vitest for parity, clock arms, stamp and weights" (reversible technical — decided autonomously: test-only)
