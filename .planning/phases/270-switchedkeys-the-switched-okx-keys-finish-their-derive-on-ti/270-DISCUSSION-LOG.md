# Phase 270: SWITCHEDKEYS - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-07
**Phase:** 270-switchedkeys
**Areas discussed:** none asked (every question was a reversible technical choice; the phase runs as a background agent with no founder prompt)

## Decided autonomously

[auto] [DEBT-03 fix] — Q: "Wider retry window, or derive ordered after the close?" → Selected: "Derive-ordered: the derive calls the writer, then defers with defer_compute_job until a 06:00Z cutoff" (reversible technical — decided autonomously: worker-only code, no migration; the measured arrival has no bound, so a window only moves the cliff)
[auto] [DEBT-03 fix] — Q: "Change mark_compute_job_failed's backoff?" → Selected: "No" (reversible technical — decided autonomously: shared by every job kind, would be a V-3 migration, and is not needed)
[auto] [DEBT-03 fix] — Q: "Defer interval and cutoff?" → Selected: "15 minutes; 06:00Z after the latest completed day" (reversible technical — decided autonomously: two module constants)
[auto] [DEBT-03 test] — Q: "Where is the RED arm driven?" → Selected: "Through the real dispatch and attempt accounting with a pinned clock" (reversible technical — decided autonomously: test-only)
[auto] [VROB-06] — Q: "Fix or record?" → Selected: "Record the market verdict; no repair" (reversible technical — decided autonomously: the PROD reading shows each day equals the mark-to-mark return of a ~99.7% BTC account in a BTC fall)
[auto] [Finding] — Q: "Fix the refresh's 15-of-30 failure rate here?" → Selected: "No, book it" (reversible technical — decided autonomously: outside the success criteria; the derive-side fix no longer depends on it)

Alternatives considered for DEBT-03: (a) widen the attempt budget for derives (raise `max_attempts`, or a longer backoff) — rejected, still a fixed cliff and the backoff is SQL shared by all kinds; (b) defer only, relying on other writers — rejected, the 01:49Z writer was a `ledger-refresh` compute downstream of the derives (circular), and the 00:05Z refresh fails half the nights; (c) move the derive cron later — rejected, the arrival has no bound.

## Deferred Ideas

- Benchmark refresh fails on 15 of 30 nights (Binance 418, CoinGecko missing the newest point or 429): book at ship.
