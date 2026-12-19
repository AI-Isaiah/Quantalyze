# Phase 280: PROBER - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-07
**Phase:** 280-PROBER
**Areas discussed:** OPSA-01 cadence, OPSA-05 threshold

The two founder rulings were asked by the coordinator session (AskUserQuestion) from the phase agent's options, and relayed.

---

## OPSA-01 cadence

| Option | Description | Selected |
|--------|-------------|----------|
| Trigger from PROD pg_cron | PROD's hourly pg_cron calls GitHub's workflow_dispatch API; needs a fine-grained token in PROD Vault and api.github.com allowed | ✓ |
| Re-declare the cadence | Say "best effort, about 3 a day"; to be quiet the ceiling would rise to about 26 h | |
| Railway cron service | Another surface and token; Railway variables are off-limits to agents | |

**User's choice:** Trigger from PROD pg_cron (Recommended). Keep the 10 h 25 m ceiling. Founder creates and stores the token; agents never handle it. Cron row and manifest re-capture through the migration/runbook path; hand PROD writes reported as a plan first.

---

## OPSA-05 threshold

| Option | Description | Selected |
|--------|-------------|----------|
| Any failure, partial and ok | Any `partial` or `ok` run with failed > 0 is a named defect | ✓ |
| Any failure, partial only | Literal SC-3 scope | |
| Same rule as a completed run | processed == 0 or failed > processed | |
| Share threshold or non-paging warning | Founder-set share | |

**User's choice:** Any failure, partial and ok (Recommended).

---

## Decided autonomously

[auto] [OPSA-01] — Q: "Keep GitHub's schedule: trigger beside the pg_cron dispatch?" → Selected: "Keep it as a best-effort fallback" (reversible technical — decided autonomously: a one-line workflow edit)
[auto] [OPSA-01] — Q: "How does a failing dispatch surface?" → Selected: "Contact watchdog backstop; optional named cron-obs step" (reversible technical — decided autonomously: additive prober code)
[auto] [OPSA-02] — Q: "Transport-error tag vocabulary" → Selected: "Small closed set chosen by the planner" (reversible technical — decided autonomously: strings in one arm)
[auto] [OPSA-05] — Q: "Defect kind name" → Selected: "cron-body-allocator-failed" (reversible technical — decided autonomously: a string in one arm and its tests)

## Claude's Discretion

Plan split, test layout, gate SQL test shape.

## Deferred Ideas

Match-engine status derivation change for 0 < failed <= processed.
