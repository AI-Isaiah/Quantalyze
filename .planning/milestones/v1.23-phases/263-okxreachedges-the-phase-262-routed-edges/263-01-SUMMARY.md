---
phase: 263-okxreachedges-the-phase-262-routed-edges
plan: 01
subsystem: prod-data (no repo code)
tags: [okx, sc-1, prod-capture, pg-lane, proof-01, coordinator-gate]
requires: []
provides:
  - "an untracked, lane-proven guarded write kit for the 72 key-mode rows and 4 USD segments (kept outside the repo)"
  - "the coordinator's go, recorded verbatim"
key-files:
  created: []
  modified: []
decisions:
  - "Coordinator answer 2026-12-01, verbatim: \"Go, as planned. (a) accepted, (b) accepted, (c) accepted. Run between 02:00 and 23:30 UTC, re-check that nothing is in flight right before, and hold your merges during the write and recompute.\""
status: complete
actuals:
  tasks: 2
  commits: 0
---

# Phase 263 Plan 01: SC-1 capture, kit and coordinator gate Summary

Task 1 captured PROD read only (every read under the PRODUCTION marker, `marker_is_prod` = 1 on all), built the guarded write and rollback, and proved them on the throwaway lane. Task 2 sent the exact write plan to the coordinator and recorded the answer. This plan changes no tracked file; the kit lives outside the repo by design (it carries PROD ids).

## Capture (counts and percentages only)

- 3 OKX strategies, bit-equal on all 18 days of 2026-08-02..08-19 (window -2.2756%). 4 OKX keys on one venue account, each the only key of its own allocator book; 3 keys are in a strategy.
- Per key: 18 window rows (window -0.0913% on all 4; the 4 keys agree within 5.97e-9 a day, not the 4e-9 CONTEXT said; the coordinator accepted it as (a)) and 7 zero rows on 08-20..08-26.
- Each key has exactly one `key_inputs` payload, no `returns_stamp`, segment 0 USD carrying the 18 window dates once each.
- 0 jobs in flight at capture. The 2026-12-01 nightly chain ended at 01:45:36 UTC, past the guard's 01:45 edge, so the write re-checks the in-flight count immediately before it runs (accepted as (c)).
- One book (the key with no strategy) runs from 2023 with non-OKX history and degrade reasons `classified_rotation`, `window_truncated`; recomputing it recomputes that history through the product job (accepted as (b)).

## Kit and lane PROOF-01

- `restore.sql`: one transaction; guards in order marker, clock, identity (4), in-flight, counts (100 and 28), source (54 bit-equal), payload shape (4), exact `float8send` before-match with ROW_COUNT 72 and a post-update bit check, zero rows still zero, segment update ROW_COUNT 4 with 3 post-checks. `rollback.sql` restores captured bytes only while all 72 rows and points still hold the written values. Both bound by `sha256.txt`.
- Lane (`scripts/pg-lane/run.sh`, PostgreSQL 16, never PROD): 30 PASS, 0 FAIL. Positive and rollback GREEN; V1..V16 plus V17..V20 and rollback variants RB1..RB4, RB6..RB11, each refused, then RED (exit 3) with its guards neutered layer by layer, then restored with `cp`, `cmp` silent, refused again. RB5 (rollback before any write) cannot go RED: with every layer neutered it changes nothing.
- Dry pass on PROD: a render ending in a deliberate RAISE before the writes passed every guard and wrote nothing; the dry rollback refused as expected (0 of 72 rows held the written value).
- Not driven: the real clock expression inside 00:00-01:45 (V3 proves the arm with a literal clock).

## Deviations

- The window agreement measured 5.97e-9, not the 4e-9 premise; the check threshold was set to 1e-8 and the coordinator accepted it.
- A durable copy of the kit was kept outside the repo (not the scratchpad alone) so the rollback survives until 263-06's durability read.

## Self-Check: PASSED
