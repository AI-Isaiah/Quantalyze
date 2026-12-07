# Phase 263: OKXREACHEDGES - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-01
**Phase:** 263-okxreachedges
**Areas discussed:** SC-1 per-key rows (founder, via the coordinator)

---

## SC-1 per-key rows

| Option | Description | Selected |
|--------|-------------|----------|
| A | 262's approved table into all 72 key rows and each key's USD segment, one guarded transaction, then recompute the 4 books | ✓ |
| B | Rows only, no USD segment | |
| C | Leave them; record the books' August as funding-only | |

**User's choice:** "SC-1: take option A, rows and USD segment both." (coordinator, 2026-12-01, matching the founder's 262 ruling "Rows and chart line (Recommended)")
**Notes:** exact write plan to the coordinator before it runs; before and after per book. The Feb..Jun base finding is booked as its own follow-up phase; the founder decides when it starts.

---

## Decided autonomously

[auto] [Tests] — Q: "Where do the new tests go?" → Selected: "New test files per success criterion" (reversible technical — decided autonomously: test layout is local)
[auto] [SC-4] — Q: "Fix shape for a confirmed loss?" → Selected: "262 plan 03's early-write pattern" (reversible technical — decided autonomously: internal code shape)
[auto] [SC-2] — Q: "Bound and preserve, bound only, or degrade?" → Selected: "Bound and preserve" (reversible technical — decided autonomously: no PROD OKX composite exists)
[auto] [Shipping] — Q: "One code PR or several?" → Selected: "One code PR" (reversible technical — decided autonomously: no migration)

## Deferred Ideas

- Feb..Jun 2026 key-versus-strategy base difference: its own follow-up phase.
