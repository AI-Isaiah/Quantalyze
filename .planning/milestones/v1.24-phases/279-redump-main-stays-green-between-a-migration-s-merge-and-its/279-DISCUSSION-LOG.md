# Phase 279: REDUMP - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-09
**Phase:** 279-redump-main-stays-green-between-a-migration-s-merge-and-its
**Areas discussed:** none asked. ROADMAP names no founder ruling for this phase, and every question was a reversible technical one.

## Decided autonomously

[auto] [LEFT-03] — Q: "Close by ordering or by a named, scoped verdict?" → Selected: "A named verdict derived from the carried-migrations marker" (reversible technical — decided autonomously: a code change in one script, undone by a revert)
[auto] [LEFT-03] — Q: "Should the verdict apply to allowlisted functions?" → Selected: "No, fail closed" (reversible technical — decided autonomously: one predicate)
[auto] [LEFT-03] — Q: "Push only, or every event?" → Selected: "Every event; it reads the tree" (reversible technical — decided autonomously: an event guard can be added later)
[auto] [LEFT-03] — Q: "Count awaiting-redump in findings N?" → Selected: "No, a separate line" (reversible technical — decided autonomously: the output shape is local and pinned by self-tests)
[auto] [OPSA-03] — Q: "Marker-only commit or a named no-op?" → Selected: "Marker-only commit" (reversible technical — decided autonomously: the compose branch can switch without touching a workflow)
[auto] [OPSA-04] — Q: "Where does the own-HEAD check sit?" → Selected: "Before the fresh===base and moved checks" (reversible technical — decided autonomously: one comparison)

## Claude's Discretion

Exact verdict names, commit-title wording and self-test arm layout.

## Deferred Ideas

- A function dropped by an uncarried migration but still in the dump is not a finding today.
- Retiring `tolerateBaselineDrift` later.
