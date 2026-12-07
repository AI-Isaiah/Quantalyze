# Phase 247: SENTRYHELD - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-01
**Phase:** 247-sentryheld
**Areas discussed:** none asked (autonomous smart discuss; every question was a reversible technical choice or fixed by the ROADMAP criteria)

## Throttle key shape (fixed by ROADMAP SC-2)

| Option | Description | Selected |
|--------|-------------|----------|
| Key per stat plus code (TODOS wording) | Up to three events per window on the first failing view | |
| One aggregated capture per view, one page-level key | At most one event per window, first always sent | ✓ |

**Notes:** the ROADMAP criterion is the source of decisions; the TODOS wording would breach it.

## Decided autonomously

[auto] [Holding] — Q: "Reuse scheduleDerivedRowCapture or add a sibling?" → Selected: "Planner's choice in queries.ts, existing callers unchanged" (reversible technical — decided autonomously: local refactor)
[auto] [Throttle] — Q: "Window length?" → Selected: "shouldCaptureNow default (60 s)" (reversible technical — decided autonomously: one constant)
[auto] [Throttle] — Q: "Which error object is captured?" → Selected: "first failed stat's error, all stats and codes in tags" (reversible technical — decided autonomously: event shape only)
[auto] [Tests] — Q: "Where do the gates live?" → Selected: "extend page.stat-errors.test.tsx and add a focused failAnonRead test" (reversible technical — decided autonomously: test files only)
[auto] [Scope] — Q: "Suppress onRequestError's own event?" → Selected: "No" (reversible technical — decided autonomously: nothing touched)

## Deferred Ideas

None.
