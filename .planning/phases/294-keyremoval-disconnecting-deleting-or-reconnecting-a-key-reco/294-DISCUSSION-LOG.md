# Phase 294: KEYREMOVAL - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves how they were reached.

**Date:** 2026-12-20
**Phase:** 294-keyremoval
**Mode:** smart discuss, run by the phase agent with no founder prompt (the coordinator's brief forbids AskUserQuestion; a real founder question would stop the run and be reported).

## How the hard-to-reverse questions were answered

Every hard-to-reverse question in CONTEXT.md is answered by a recorded founder ruling or by the milestone research the brief names as binding, not by a new choice:

| Question | Answer | Source |
|----------|--------|--------|
| Delete: erase or keep history? | Tombstone: credentials wiped, row and history kept | P-10, ARCHITECTURE §4.2, PITFALLS R-3 |
| Unknown-identity default after a delete | Kept (excluded), dialog warns and offers the switch | P-10, ARCHITECTURE §4.3 / §12 Q4 |
| Strategy-linked key: refuse or unlink? | Refuse, every role | P-10, FQ-10 |
| Where the recompute is enqueued | Inside the lifecycle RPCs, same transaction, no trigger | ROADMAP 294 goal, ARCHITECTURE §3.2 |
| Race with a running compose | Worker marker re-read (`_markers_rechecked`), no 55006 refusal | ARCHITECTURE §3.3 (named binding in the brief) |
| Dialog labels | `Keep key` / `Disconnect key` / `Retry check` | FQ-15 |

Two technical choices the sources leave open were decided by the phase agent and flagged in CONTEXT.md with their reversibility: the include switch applied in the same transaction as the removal (an optional RPC argument), and a `reconnected_at` stamp for the pending note.

## Decided autonomously

[auto] [Delivery] — Q: "How is the phase split into PRs?" → Selected: "migration PR, then app-backend PR, then UI PR" (reversible technical — decided autonomously: plan grouping only)
[auto] [Gates] — Q: "Where do the KEY-01..03 SQL gates live?" → Selected: "new supabase/tests gate file(s) with RED-UNDER twins" (reversible technical — decided autonomously: test files only)
[auto] [Readers] — Q: "How do readers recognise a tombstone?" → Selected: "a tombstone is also departed; list readers read deleted_at" (reversible technical — decided autonomously: reader code)
[auto] [Errors] — Q: "What names do the new errors carry?" → Selected: "KEY_DELETED, KEY_LINKED_TO_STRATEGY (23503), one queue-race error" (reversible technical — decided autonomously: before the UI maps them)
