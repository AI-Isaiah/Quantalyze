---
phase: 263-okxreachedges-the-phase-262-routed-edges
plan: 06
subsystem: prod-data (no repo code)
tags: [okx, sc-1, prod-write, recompute, durability]
requires: [263-01]
provides:
  - "72 key-mode csv rows and 72 USD segment points on the founder's four OKX keys hold 262's approved values for 2026-08-02..08-19"
  - "the four allocator books recomputed through the product job, before and after reported"
  - "the durability read after the 2026-12-02 nightly chain"
key-files:
  created: []
  modified: []
decisions:
  - "Run by the orchestrator inline (one leaf worker at a time was already in use), after the coordinator's go recorded in 263-01-SUMMARY.md"
status: complete
actuals:
  tasks: 2
  commits: 0
---

# Phase 263 Plan 06: SC-1 write, recompute and durability Summary

## Precondition

The coordinator's answer was `go` (verbatim in 263-01-SUMMARY.md). The lane proof had 16 V-PASS lines. `shasum -a 256 -c sha256.txt` gave OK for both `restore.sql` and `rollback.sql`. The run was at 2026-12-01 13:46 UTC, outside 00:00-01:45. The marker named PRODUCTION, and 0 jobs were in flight immediately before the write.

## Write and readback (2026-12-01 13:46Z)

`restore.sql` ran once and committed. Its readback for each of the 4 keys: 25 window rows, 18 equal to the source strategy value, 7 zero rows, 18 segment points equal to csv.

Comparison against the pre-write snapshot:
- All 672 key-mode rows of the 4 keys keep the same key set. Exactly the 72 window rows changed. Every other row is identical in value bytes and `updated_at`.
- For each of the 4 `key_inputs` payloads, the md5 with the USD returns path removed equals the pre-write value, and `computed_at` is unchanged.

## Recompute

Four `derive_allocator_equity` jobs were enqueued at 13:47 through `enqueue_compute_job` (the `service_role` claim set in one DO block per book). All four reached `done` by 13:48. The compose wrote neither csv nor `key_inputs`: both snapshots re-read byte-identical.

## Before and after, per book (ordinals)

| Book | Points | Cumulative return (first to last) | Window 08-02..08-19 | Trustworthy | Degrade |
|---|---|---|---|---|---|
| 1 | 218 | +0.1258% -> -2.0633% | -0.0913% -> -2.2756% | true | none |
| 2 | 118 | +3.1114% -> +0.8896% | -0.0916% -> -2.2443% (base: its 08-02 level) | true | none |
| 3 | 1253 | +341.5846% -> +341.5846% | +8.9775% -> +8.9775% | true | classified_rotation, window_truncated |
| 4 | 218 | +0.2046% -> -1.9862% | -0.0913% -> -2.2756% | true | none |

Book 3 belongs to the key that is in no strategy. It is a multi-venue book running from 2023, and its curve did not move with the key's key-mode rows. The coordinator booked this as Phase 264 KEYBASE's second item, so it is not investigated in 263.

## Durability read (2026-12-02 14:30Z, after the nightly chain)

- Chain: `derive_allocator_equity` 10 done. `derive_broker_dailies` 3 done and 1 `failed_final` (key 4, transient). Its last error has the shape "realized read incomplete (daily_pnl_non_usd_okx; unit switch: switch_anchor_unpriced)", which is Phase 256/261 territory. That derive refused, so it wrote nothing.
- For each of the 4 keys: 18 rows bit-equal to the source strategy value, 7 zero rows, 18 USD segment points bit-equal to csv. The write held.
- Books after the chain: book 1 window -2.2756%, book 2 -2.2443%, book 3 +8.9775%, book 4 -2.2756% (not advanced past 2026-12-01 because its derive refused).

## Known limits

- The rollback kit lives outside the repo (the session scratchpad plus a durable copy under the user cache). It is no longer needed after this read and can be deleted.
- Key 4's 2026-12-02 derive refused on the OKX unit-switch anchor. Reported to the coordinator; not a 263 defect.

## Self-Check: PASSED
