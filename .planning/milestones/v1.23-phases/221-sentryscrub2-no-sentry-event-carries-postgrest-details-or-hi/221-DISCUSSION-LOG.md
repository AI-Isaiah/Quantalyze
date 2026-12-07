# Phase 221: SENTRYSCRUB2 - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-11-26
**Phase:** 221-sentryscrub2
**Areas discussed:** Client channel shape

Run as a background phase agent (`/gsd-autonomous --only 221`), which cannot ask the founder. Hard-to-reverse questions below were settled by the founder-booked ROADMAP goal, or take the recommended answer and are reported to the founder at the end of the run.

---

## Client channel shape

| Option | Description | Selected |
|--------|-------------|----------|
| (a) client `Sentry.init` with the same scrub | ROADMAP goal wording, founder-booked 2026-11-23 | ✓ |
| (b) tags-only server endpoint the browser posts to | never opens a browser channel; contradicts the goal's "client `Sentry.init`" | |

| Option | Description | Selected |
|--------|-------------|----------|
| CSP `connect-src` admits the DSN-derived ingest origin | follows the Supabase-origin pattern; no new route | ✓ |
| `tunnel` same-origin relay route | no CSP change, but a public envelope-forwarding route | |
| leave CSP as is | client events would be blocked by the browser; fails SC-3 in production | |

**User's choice:** not asked (background agent); recommended answers recorded, settled by the ROADMAP goal for (a).
**Notes:** DSN exposure in the client bundle follows from (a); a DSN is a public ingest identifier.

---

## Decided autonomously

[auto] [Scrub placement] — Q: "Where does the details/hint drop live?" → Selected: "one arm in scrubSentryEvent on extra.__serialized__" (reversible technical — decided autonomously: a function-local arm)
[auto] [Scrub placement] — Q: "Drop or redact?" → Selected: "delete the keys, guarded per the Phase 209 contract" (reversible technical — decided autonomously: private helper behaviour)
[auto] [Code layout] — Q: "How does the browser init reach scrubSentryEvent?" → Selected: "move the scrub to a client-safe src/lib module, re-exported from src/instrumentation.ts" (reversible technical — decided autonomously: a file move with a re-export)
[auto] [DSN source] — Q: "Which env var does the browser read?" → Selected: "build-time inline of SENTRY_DSN as NEXT_PUBLIC_SENTRY_DSN, explicit value wins" (reversible technical — decided autonomously: config wiring in one file)
[auto] [Tests] — Q: "How is SC-3 proved?" → Selected: "client init against an in-memory transport, captureToSentry from a use-client module" (reversible technical — decided autonomously: test-only)
[auto] [SCRB-03] — Q: "error_code already logged since #1375; what remains?" → Selected: "add the marker-path gate, prove RED on a neutered copy, change code only if needed" (reversible technical — decided autonomously: test-first)
[auto] [PROOF-01] — Q: "How is RED shown?" → Selected: "neuter in a byte backup, RED, cp back, cmp, GREEN" (reversible technical — decided autonomously: process only)

## Claude's Discretion

- Plan split and wave order (scrub no later than client init).
- Callback log slice length.

## Deferred Ideas

- Source maps, Session Replay, browser tracing.
