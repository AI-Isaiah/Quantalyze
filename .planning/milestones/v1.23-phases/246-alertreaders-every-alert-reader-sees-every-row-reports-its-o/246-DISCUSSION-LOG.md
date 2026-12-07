# Phase 246: ALERTREADERS - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-01
**Phase:** 246-alertreaders
**Areas discussed:** Match-engine cron failure rule, Strategy-mode freshness rule

The phase agent cannot ask the founder directly. Both questions went to the main session with a recommendation and PROD readings, and the founder ruled in chat.

---

## Match-engine cron: does a tick that processes nothing count as a failure? (ALRT-08)

| Option | Description | Selected |
|--------|-------------|----------|
| Only real failures | non-2xx, timeout, no response, or a 200 with status total_failure, degraded, kill_switch_unavailable or empty_universe; disabled and no_allocators are not failures; ok/partial with processed:0 is healthy | ✓ |
| Also nothing touched | additionally page an ok/partial tick with processed=0, skipped=0 and failed=0 | |
| Any processed:0 | page every processed:0 tick (would page hourly on PROD today) | |

**User's choice:** "Only real failures (Recommended)"

---

## Strategy-mode freshness rule ([233-STRATEGY-FRESHNESS-UNWATCHED])

| Option | Description | Selected |
|--------|-------------|----------|
| Trails its key >2d | a non-archived strategy with an api key pages freshness-stale when its newest strategy-mode day trails its key's newest key-mode day by more than FRESHNESS_BOUND_DAYS (2); same prober freshness arm; nothing pages twice | ✓ |
| Wall-clock | newest strategy day older than N days while the key is active (would page the 6-day and 53-day private MT5 series, whose keys are equally stale) | |
| Accept the gap | delete the TODOS entry with no check | |

**User's choice:** "Trails its key >2d (Recommended)"

---

## Decided autonomously

[auto] [Delivery] — Q: "How does ops_staleness_check learn its own delivery outcome?" → Selected: "store request ids in the observer row; next tick reads net._http_response; failure written to the observer row" (reversible technical — decided autonomously: one function body, re-applied by the next forward migration)
[auto] [Delivery] — Q: "Who reads a failed-delivery or absent observer row?" → Selected: "a prod-prober arm (failed delivery and cadence)" (reversible technical — decided autonomously: an arm and its fixtures)
[auto] [Scrub reader] — Q: "How does the reader read every row?" → Selected: "every row newer than the last seen (completed_at, id), bounded batch, oldest first" (reversible technical — decided autonomously: process-local state)
[auto] [Scrub reader] — Q: "How is a second same-cause failure kept?" → Selected: "row-identity window key or a window-skipping page variant, research picks" (reversible technical — decided autonomously: window keying in one module)
[auto] [Scrub reader] — Q: "How are read errors made loud?" → Selected: "consecutive-failure counter pages reader_failed; allowlisted handlers move to ERROR" (reversible technical — decided autonomously: log levels and a counter)
[auto] [Paging level] — Q: "What pages for cron_sync?" → Selected: "cohort and account level, once per episode, one recovered notice, bound held in ops_staleness_check" (reversible technical — decided autonomously: a function body and a metadata field)
[auto] [Paging level] — Q: "How does the recovered notice arrive?" → Selected: "optional event field on ProberCadenceAlert" (reversible technical — decided autonomously: an internal route field)
[auto] [Paging level] — Q: "Where does per-key state come from?" → Selected: "md5 8-hex key tags in heartbeat metadata" (reversible technical — decided autonomously: a metadata field)
[auto] [Match-engine cron] — Q: "Where does the run-outcome check live?" → Selected: "cron-obs parses the body status" (reversible technical — decided autonomously: one arm)
[auto] [Strategy freshness] — Q: "Where does the check live?" → Selected: "prober freshness arm" (reversible technical — decided autonomously: one arm)
[auto] [Manifest] — Q: "Does cron-manifest.json change?" → Selected: "only on a new or changed job, re-captured from PROD" (reversible technical — decided autonomously: a captured file)
[auto] [Proof] — Q: "How are gates proven?" → Selected: "PROOF-01 neuter/RED/restore/GREEN per gate" (reversible technical — decided autonomously: tests only)

## Claude's Discretion

Plan split by topic; the migration ships alone in the serial migration lane.

## Deferred Ideas

The prober contact gap observation goes to the main session (main handles it).
