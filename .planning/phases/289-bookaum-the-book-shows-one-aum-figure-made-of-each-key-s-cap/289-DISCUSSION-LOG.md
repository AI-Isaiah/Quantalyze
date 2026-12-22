# Phase 289: BOOKAUM - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-20
**Phase:** 289-bookaum
**Areas discussed:** PR split and the freeze, the per-key terminal, the named basis, per-venue basis, MT5 credit

Smart discuss ran inside a phase agent that may not ask the founder (coordinator brief: "never use AskUserQuestion"). Every hard-to-reverse answer below is the one the binding sources already fix; none is a new founder ruling.

## PR split and the freeze

| Option | Description | Selected |
|--------|-------------|----------|
| Backend PR then UI PR | compose fields first (additive), TS reader second, UI PR held under P-12 | ✓ |
| One PR | moves MT5 figures, so the whole phase would wait for 155.2 | |

**Source:** coordinator brief 2026-12-20 and ROADMAP 289 goal ("The compose change ships before the TypeScript reader").

## The per-key terminal

| Option | Description | Selected |
|--------|-------------|----------|
| Terminals in the compose payload, sum asserted | one run writes curve and breakdown | ✓ |
| UI sums `key_inputs` rows | forbidden by 288 R1 | |
| A new `api_keys` column | needs a migration, and a second writer that can disagree with the curve | |

**Source:** ROADMAP 289 goal; 288 UI-SPEC R1 and §S2 reads.

## The named basis

| Option | Description | Selected |
|--------|-------------|----------|
| Per-terminal basis token plus its day | account equity, or wallet-only | ✓ |
| Change the Bybit anchor to totalEquity here | Phase 301 owns the Bybit anchor | |

**Source:** BAUM-05; coordinator brief ("leave Bybit anchor code to it").

## MT5 credit

| Option | Description | Selected |
|--------|-------------|----------|
| A: store for every MT5 key | founder ruling 2026-12-20, "Yes, store it (Recommended)" | ✓ |
| B: four keys only | | |
| C: store nothing | | |

## Decided autonomously

[auto] [Terminal] — Q: "What happens when the terminal sum disagrees with the curve's last point?" → Selected: "raise a named structural error, counts only" (reversible technical — decided autonomously: a few lines in a pure function, no stored-data change)
[auto] [Terminal] — Q: "What is a key's priced-through date?" → Selected: "the day of the reading its terminal rests on" (reversible technical — decided autonomously: recomputed every night)
[auto] [Terminal] — Q: "Field names" → Selected: "planner's choice, snake_case beside existing keys" (reversible technical — decided autonomously: nothing merged yet)
[auto] [Tests] — Q: "Where do the oracle tests live?" → Selected: "analytics-service pytest fixture books" (reversible technical — decided autonomously: test-only)
[auto] [Gates] — Q: "PROOF-01 neuter" → Selected: "repo rule" (reversible technical — decided autonomously: no choice)

## Claude's Discretion

- How the UI PR is broken into plans.

## Deferred Ideas

- FIND-14 (OKX funding account, Bybit FUND wallet read into stored data): reported to the coordinator; whether a funding wallet counts as AUM is not ruled for OKX and Bybit.
- MT5 credit in AUM: after 155.2, on a founder ruling (F-9).
- Bybit anchor and mark refusal: Phase 301.
