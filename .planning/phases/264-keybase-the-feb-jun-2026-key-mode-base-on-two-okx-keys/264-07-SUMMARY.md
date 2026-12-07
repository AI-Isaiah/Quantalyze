---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
plan: 07
subsystem: analytics (post-deploy PROD measurement, no repo code)
tags: [okx, transfers, post-deploy, measurement]
requires: [264-03, 264-05, 264-06]
provides:
  - "the first PROD derives of the transfer-flow code, measured per OKX key, with the route taken"
key-files:
  created: []
  modified: []
decisions:
  - "Route: close the measurement. Every OKX key was DONE with margin, and no key refused."
status: complete
actuals:
  tasks: 2
  commits: 0
---

# Phase 264 Plan 07: post-deploy measurement Summary

The transfer-flow code (#1472, v0.133.140.0, merge `0fb06215`) ran clean on every OKX key in PROD, on two separate runs. Route: close the measurement.

## Precondition

- **Deploy:** `derive_broker_dailies` and `derive_allocator_equity` are claimed only by the backfill worker (`BACKFILL_KINDS` in `analytics-service/main_worker.py`). Railway deployed `0fb06215` to that worker at 2026-12-06 21:40Z (SUCCESS).
  - The API service's build of the same commit failed with no build log, and its records-merge deploy was skipped while main CI was red on a runner fault. The API service claims none of these kinds, so neither failure affects this measurement. A later green merge to main deploys its head there.
- **Marker:** `which_database` named PRODUCTION on every read.

## Per-key table

Two runs were measured.

**Early run, 2026-12-06 23:35-23:41Z** (founder instruction 2026-12-06: "can you do it earlier?" and "I authorize you").
- One key-mode derive per OKX key, enqueued through `enqueue_compute_job` with the cron's call shape and a distinct idempotency key.

**The 2026-12-07 nightly** (cron `derive-allocator-key-dailies`, 00:40Z).

| Key | Early: outcome / seconds | Nightly: outcome / seconds | Token | Flows in the 93-day reach | Margin to 397 s (nightly) |
|---|---|---|---|---|---|
| `5bc9e1c6` | DONE / 55.3 | DONE / 56.1 | none | 0 (the venue returned 0 bills for this key) | 340.9 s (86%) |
| `5ece5214` (A) | DONE / 64.3 | DONE / 64.1 | none | 0 | 332.9 s (84%) |
| `6258ec71` | DONE / 65.0 | DONE / 64.5 | none | 0 | 332.5 s (84%) |
| `7df15171` (D) | DONE / 63.8 | DONE / 63.8 | none | 0 | 333.2 s (84%) |
| `dd0876fa` (B) | DONE / 66.3 | DONE / 63.5 | none | 0 | 333.5 s (84%) |

Further readings:
- All jobs finished on attempt 1.
- No OKX key carries a `read_incomplete:` row.
- Each `key_inputs` payload was rewritten by the run, with `flows` holding 0 entries.
- The worker log for the four keys on one exchange account reads "OKX total: 1310 bills (1309 after dedup)". It aggregated 22 realized days and upserted 87 per-key rows each, with `n_flows=0 skipped_nonfinite_flows=0`.
- Five OKX keys exist: the plan's "four on 2026-12-06" counted the founder's four, and `5bc9e1c6` is an empty key with no bills and no anchor.

## Against the W6 bound

264-03 bounded the typed transfer pass at 15 extra requests on a base of 60 (ratio 1.25), checked against the 397 s read deadline before every page. Measured whole-job durations were 55-66 s, so every key kept at least 84% of the deadline.

## What this does not measure

- **`ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` stays unmeasured.** No funding↔trading transfer fell inside the bills reach on any key, so no archive-served switch-coin transfer was valued. The known transfer, 07-03, is older than the reach. The derive's per-run count log will show the first one.
- **The typed pass's request count was not logged separately.** The whole-job duration is the measured bound.

## Route

The recorded rule (`must_haves.truths`): all DONE with margin closes the measurement. No fixer round, no revert. Security threat T-264-26 (request amplification) is mitigated by this measurement.
