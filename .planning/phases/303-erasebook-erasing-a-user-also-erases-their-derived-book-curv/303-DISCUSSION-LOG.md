# Phase 303: ERASEBOOK - Discussion Log

**Date:** 2026-12-22
**Mode:** smart discuss, autonomous. No founder was available; no question was asked. Each hard-to-reverse default is recorded as an ASSUMPTION in 303-CONTEXT.md.

## What is erased

| Question | Options considered | Selected |
|---|---|---|
| Which derived rows go? | every row of the allocator; a list of kinds | every row (assumed default) |
| Which other stored derivatives? | holding-measured Bridge outcomes; also portfolio_analytics and intro snapshots; none beyond those that already go with the keys | none (assumed default; the repo records bridge_outcomes as PRESERVE) |

## Late recompute

| Question | Options considered | Selected |
|---|---|---|
| Ship a fence against a late worker write? | propose only; add a trigger now | propose only (the brief asks for a proposal) |

## Decided autonomously

[auto] [Migration shape] — Q: "Where does the added statement sit?" → Selected: "right after the holdings delete" (reversible technical — decided autonomously: position has no effect)
[auto] [Gate] — Q: "New gate file or existing one?" → Selected: "extend the tombstone gate" (reversible technical — decided autonomously: tests only)
[auto] [Migration checks] — Q: "What does the self-verify assert?" → Selected: "catalogue only" (reversible technical — decided autonomously: matches house style)
