# Phase 273: SYNCFAULTS - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-10
**Phase:** 273-syncfaults
**Areas discussed:** Seed-hold mechanism (TODO-02)

---

## Seed-hold mechanism (TODO-02)

| Option | Description | Selected |
|--------|-------------|----------|
| Durable hand-off, no hold (Recommended) | The reader takes the newest row carrying a mark across `done` and `failed_final`; a newer mark-less row that did not record its bound never hides it; a mark clears only once a later run records its bound. Likely one additive fenced metadata write (migration). Closes (i) and (ii); research tries to close (iii) through the job's own failure record and a reach-anchor floor, else (iii) is booked. No change to daily-P&L freshness. | ✓ |
| Hold the daily writers | `cron_sync` and `POST /fetch-trades` skip a strategy's daily store while a hold is outstanding. Needs the same marked-row reader to know a hold is outstanding, so closes (i) and (ii) only with it, never (iii). Daily P&L for that strategy stops updating for as long as the bound RPC is down. | |
| Keep the residual booked | Ship VROB-04 alone; the set-C arms stay xfailed. Needs TODO-02 moved out of v1.24. | |

**User's choice:** "Durable hand-off (Recommended)" (founder, 2026-12-10, AskUserQuestion relayed by the coordinator)

## Decided autonomously

[auto] [MT5 registry] — Q: "What invalidates the in-process registries after a cross-process handover?" → Selected: "The kept lease row (`holder`, `site`)" (reversible technical — decided autonomously: in-process state only)
[auto] [MT5 registry] — Q: "Is a migration expected for VROB-04?" → Selected: "No; escalate if research finds one" (reversible technical — decided autonomously: no schema change)
[auto] [Tests] — Q: "Where do the gate arms live?" → Selected: "`test_seedhold_bound.py` and an MT5 test module" (reversible technical — decided autonomously: test files only)
[auto] [Venue docs] — Q: "Which venue docs does the MT5 half read?" → Selected: "The MetaTrader 5 Python API docs" (reversible technical — decided autonomously: research input only)

## Claude's Discretion

Plan count and wave split.

## Deferred Ideas

None.
