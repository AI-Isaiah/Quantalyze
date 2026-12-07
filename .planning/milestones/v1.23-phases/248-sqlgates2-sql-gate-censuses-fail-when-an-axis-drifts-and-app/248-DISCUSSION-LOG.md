# Phase 248: SQLGATES2 - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-01
**Phase:** 248-sqlgates2
**Areas discussed:** SQLG-05 vehicle, SQLG-04 apply-test, shipping

---

## SQLG-05 vehicle

| Option | Description | Selected |
|--------|-------------|----------|
| A' | No new migration. 20260911130000 already carries both corrections. Add the CLI plan reading, a byte pin on 20260907130000 plus a pin that the corrections survive, and a forward-corrections register | ✓ |
| B' | A new migration carrying pointer-only prose plus a catalogue-only DO block | |
| A / B (first round) | A new correction migration, optionally with COMMENT ON FUNCTION. Superseded once 20260911130000 was found to already carry the corrections | |
| C | A docs-only note | |

**User's choice:** A' (main session's call).
**Notes:** Re-measured at HEAD before asking again.

## SQLG-04 apply-test

| Option | Description | Selected |
|--------|-------------|----------|
| (a) | Classify the pushed versions by their TEST ledger rows before the empty-set refusal: seeded, empty or no row means refuse; real SQL means tolerate, printed by name | ✓ |
| (b) | apply-test outputs the versions proven on TEST, and the PROD apply refuses any planned version outside that set. The error texts drop the dispatch-escape remedy | ✓ |

**User's choice:** the founder ruled "Accept (a)+(b) (Recommended)".

## Shipping

| Option | Description | Selected |
|--------|-------------|----------|
| Single PR | All of SQLG-01 to SQLG-05 in one PR | ✓ |
| Two PRs | Gates and apply-test first, then the migration | |

**User's choice:** single PR (no migration ships).

## Decided autonomously
[auto] [SQLG-01] — Q: "Route axis derivation" → Selected: "derive from PUBLIC_ROUTES, resolve to src/app dirs, reasoned exclusions, fail by name" (reversible technical — decided autonomously: test-only)
[auto] [SQLG-01] — Q: "Reader axis" → Selected: "classify every exported queries.ts strategies reader" (reversible technical — decided autonomously: test-only)
[auto] [SQLG-01] — Q: "Lane B pin" → Selected: "by select text" (reversible technical — decided autonomously: test-only)
[auto] [SQLG-02] — Q: "GRANT 5 shape" → Selected: "exists plus denied, edit twin" (reversible technical — decided autonomously: gate-file only)
[auto] [SQLG-03] — Q: "CHECK-definition location" → Selected: "new gate arm" (reversible technical — decided autonomously: gate-file only)
[auto] [SQLG-03] — Q: "Rollback backup" → Selected: "backup table plus count in the down file" (reversible technical — decided autonomously: manual file)
[auto] [SQLG-03] — Q: "Item 5 trigger states" → Selected: "lane arm if reachable" (reversible technical — decided autonomously: gate-file only)
