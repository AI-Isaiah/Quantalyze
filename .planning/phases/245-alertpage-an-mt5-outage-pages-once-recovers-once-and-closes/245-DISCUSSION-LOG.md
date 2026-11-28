# Phase 245: ALERTPAGE - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-11-28
**Phase:** 245-alertpage
**Areas discussed:** none asked (every question was a reversible technical choice; smart discuss in autonomous mode, phase agent with no founder channel)

## Decided autonomously

[auto] [Sentry credit] — Q: "How is a capture inside the rule's action interval kept from being credited?" → Selected: "per-fingerprint last-credited timestamp, interval constant citing the rule" (reversible technical — decided autonomously: one module, no contract). Alternative considered: retry the email on a relapse regardless of the Sentry credit (TODOS fix option 2); rejected because ALRT-02 says the capture must not be credited.
[auto] [Sentry credit] — Q: "How does the path signal a non-credit?" → Selected: "ERROR log plus startup ERROR when SENTRY_DSN unset in production" (reversible technical — decided autonomously: log text).
[auto] [Episodes] — Q: "How is debt paid outside the heal check settled?" → Selected: "level-triggered check at the top of every heal tick" (reversible technical — decided autonomously: local to the tracker). Alternative: settle from every clear_mt5_relaunch_debt caller.
[auto] [Episodes] — Q: "How is a duplicate RECOVERED prevented?" → Selected: "in-flight source set guarding _durable_recovery_request" (reversible technical — decided autonomously: process-local set).
[auto] [Close budget] — Q: "How does the close fit the probe tick?" → Selected: "budget 2 * _OPEN_PAGE_TIMEOUT_S in PROBE_TICK_BOUND_S" (reversible technical — decided autonomously: one constant and its test). Alternative: always run _finish_recovered from a held task.
[auto] [Loud failures] — Q: "Which handlers move to ERROR?" → Selected: "every paging-path except arm; probe outer TimeoutError feeds note_outage_reading" (reversible technical — decided autonomously: log levels).
[auto] [Proof] — Q: "How are gates proven?" → Selected: "fake-clock pytest, PROOF-01 neuter/restore with cmp" (reversible technical — decided autonomously: tests only).

## Claude's Discretion

Plan split and the drill-reading route (see CONTEXT.md).

## Deferred Ideas

None.
