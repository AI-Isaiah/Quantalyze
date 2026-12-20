# Phase 292: KEYHOLDINGS - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-20
**Phase:** 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
**Areas discussed:** PR split and freeze, live-key filter, departed predicate, toggle, charts on past days, FX-04, FX-05, per-key table

Smart discuss ran inside a phase agent. The coordinator's brief bars AskUserQuestion: founder questions are stopped and reported. No question here needed the founder before planning. The two interpretations of approved copy (the toggle default, the charts on past days) are reversible display logic, recorded in CONTEXT.md, and reported to the coordinator.

---

## Charts on past days (EXPO-04)

| Option | Description | Selected |
|--------|-------------|----------|
| Plain reading | A departed key's rows leave both series on every day | ✓ |
| As of each day | A departed key counts on the days it was live | |
| Curve's history rule | Past rows count only where `departedHistoryInclusion` counts the key's history | |

**Choice:** plain reading. Reported to the coordinator as an interpretation.

## Toggle default (S6 "reachable behind")

| Option | Description | Selected |
|--------|-------------|----------|
| Off, departed predicate | Hidden until the toggle is on; never in a total | ✓ |
| Shipped default (on) | Departed rows visible by default; never in a total | |

**Choice:** off. Reported to the coordinator as an interpretation of approved copy.

## Departed predicate (Rule 7)

| Option | Description | Selected |
|--------|-------------|----------|
| `isLiveKey` | The derive's eligible-key predicate | ✓ |
| `keyNeedsAttention` | Wider: also failing sign-ins | |

## FX-05 scope

| Option | Description | Selected |
|--------|-------------|----------|
| USDT, USDC | The requirement's set | ✓ |
| Whole `USD_FAMILY` | Would add EURR at $1 and DAI | |

## Decided autonomously

[auto] [PR split] — Q: "How many plans and in what order?" → Selected: "planner's choice within the PR split" (reversible technical — decided autonomously: plan grouping only)
[auto] [Tests] — Q: "Where do the FX-04 and FX-05 gates live?" → Selected: "analytics-service pytest through real normalize and poll functions" (reversible technical — decided autonomously: test files only)
[auto] [Tests] — Q: "Where do the EXPO gates live?" → Selected: "vitest beside the helper, agreement test and series" (reversible technical — decided autonomously: test files only)
[auto] [Gates] — Q: "PROOF-01 for each new gate?" → Selected: "byte backup, neuter, RED, cp back, cmp, GREEN" (reversible technical — decided autonomously: repo rule)
[auto] [Helper] — Q: "Name and home of the supersession helper?" → Selected: "planner's choice in src/lib" (reversible technical — decided autonomously: not merged yet)

## Claude's Discretion

- Section order inside the Holdings tab beyond S6's list; plan boundaries in the TypeScript PR.

## Deferred Ideas

- The scenario commit's persisted figure and departed rows; EURR and DAI MT5 accounts; net exposure per underlying.
