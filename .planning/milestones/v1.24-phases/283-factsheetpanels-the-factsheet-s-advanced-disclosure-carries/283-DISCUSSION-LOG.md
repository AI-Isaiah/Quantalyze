# Phase 283: FACTSHEETPANELS - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-09
**Phase:** 283-factsheetpanels
**Areas discussed:** Panel content, Gates and say-why, Orphans, BTC gap

Run as a background phase agent (smart discuss, no interactive channel). No founder ruling in ROADMAP or REQUIREMENTS was open for this phase; the governing founder decisions are Phase 196 D-06 (drop now, book a phase) and D-13 (no-repeat rule is opening-view only).

---

## Panel content

| Option | Description | Selected |
|--------|-------------|----------|
| Revive both panels in full, greeks table included, reading the Detailed-metrics source | Faithful to UPKP-02; D-13 permits the repeat inside Advanced | ✓ |
| Drop the greeks table because its figures already show in Detailed metrics | Smaller, but the panel named in UPKP-02 would lose its namesake | |

**Choice:** Claude (no interactive channel), grounded in D-13 and FIGURETRUTH.

## Gates and say-why

| Option | Description | Selected |
|--------|-------------|----------|
| Same record and unit gates as the rest of the page, say-why per absent series | Matches UPKP-02 text | ✓ |

## Orphans

| Option | Description | Selected |
|--------|-------------|----------|
| Use or delete each R3/R4 symbol with its test rows | Matches 196-ORPHANS-01 close rule | ✓ |
| Keep unused tokens for later | Leaves knip entries open | |

## BTC gap

| Option | Description | Selected |
|--------|-------------|----------|
| Overlay from closes, metrics from exactly-one-day returns, fixed at the bridge | Matches VROB-03 and the 169.2 entry's close condition | ✓ |
| Skip every gap everywhere | Tried in 169.2 round 2; made the overlay drift | |

## Decided autonomously

[auto] [Data loading] — Q: "Client lazy fetch or server payload for exposure/turnover?" → Selected: "Server payload, same authorization path" (reversible technical — decided autonomously: one loader; the print-all PDF needs the data at render time)
[auto] [Placement] — Q: "Where inside Advanced?" → Selected: "After the analytical sections, before Detailed metrics, Trades first" (reversible technical — decided autonomously: ordering only)
[auto] [Test approach] — Q: "How are gates proven?" → Selected: "Per-panel record-gate and unit arms plus a FactsheetBody placement test, PROOF-01 per gate" (reversible technical — decided autonomously: tests only)
[auto] [Orphans] — Q: "Keep unused tokens?" → Selected: "Delete unread exports with their test rows" (reversible technical — decided autonomously: git history keeps them)

## Claude's Discretion

Layout and copy within DESIGN.md (settled by the UI-SPEC), window-gesture behaviour (follow neighbouring panels), chart primitive choice.

## Deferred Ideas

None.
