---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
plan: 02
subsystem: prod-data (no repo code)
tags: [okx, sc-1, prod-write, recompute, durability]
requires: [264-01]
provides:
  - "138 key-mode csv rows and 138 USD segment points on keys A and B hold strategy S1's values for 2026-03-31..06-07"
  - "books cab4217c and 37fbecf2 recomputed through the product job, before and after reported"
key-files:
  created: []
  modified: []
decisions:
  - "Run by the orchestrator inline after the coordinator's go recorded in 264-01-SUMMARY.md"
status: partial
actuals:
  tasks: 1
  commits: 0
---

# Phase 264 Plan 02: SC-1 write, recompute and durability Summary

Task 1 is done. Task 2 (the durability read after the next nightly chain) is owed: resume point "264-02 Task 2, durability read, after 2026-12-07 01:45Z".

## Precondition (2026-12-06 11:54Z)

The coordinator's answer was `go` (verbatim in 264-01-SUMMARY.md). `proof01.txt` carried 25 PASS lines. `shasum -a 256 -c sha256.txt` gave OK for `restore.sql`, `restore_dry.sql` and `rollback.sql`. The run was outside 00:00-01:45 UTC and after the nightly chain (00:40-01:47Z).

## Pre-write snapshot, rehearsal and dry pass

- Snapshot (md5 aggregates of `date|float8send|updated_at|allocator` per key and strategy, payload md5s with and without the USD returns path) for keys A-D, S1, S2 and the four `key_inputs` payloads.
- Role-claim rehearsal: one DO block, marker guard, `set_config('request.jwt.claims', '{"role":"service_role"}', true)`, `auth.role()` checked to be `service_role`. No exception.
- Dry pass: `restore_dry.sql` raised only its named exception, verbatim: `ERROR: P0001: dry pass: every guard passed; nothing was written (restore_dry.sql)`.

## Write and readback (2026-12-06 12:06:18Z)

Re-check at 12:03Z: marker PRODUCTION, 0 jobs in flight. `restore.sql` ran once and committed with no refusal.

Readback, marker 1 on every read:

| Key | Window rows | Bit-equal to S1 | USD segment points bit-equal to csv |
|---|---|---|---|
| A (`5ece5214`) | 69 | 69 | 69 |
| B (`dd0876fa`) | 69 | 69 | 69 |

- S1 and S2 rows, keys C and D rows, and every key A and B row outside the window: md5 identical to the pre-write snapshot (value bytes and `updated_at`).
- The A and B payloads: identical to the snapshot with the USD returns path removed, `computed_at` unchanged. The C and D payloads: identical.

## Recompute (12:07Z)

One DO block per book: marker guard, the `service_role` claim, `PERFORM enqueue_compute_job(p_strategy_id => NULL, p_kind => 'derive_allocator_equity', p_allocator_id => <book>)`. Both jobs reached `done` (12:07:18Z and 12:07:20Z), no error. After the compose, the four `key_inputs` payloads and the key csv rows re-read unchanged.

## Before and after, per book

| Book | Points | Window 03-31..06-07 (compounded `payload.returns`) | Cumulative (curve first to last) | Trustworthy | Degrade |
|---|---|---|---|---|---|
| `cab4217c` | 223 -> 223 | -4.0454% -> -2.1097% | -28.7543% -> -27.3170% | true -> true | none -> none |
| `37fbecf2` | 223 -> 223 | -4.0453% -> -2.1097% | -28.8600% -> -27.4249% | true -> true | none -> none |

Both books now carry S1's window exactly, as single-key books should.

## Owed

- Task 2: the durability read after 2026-12-07 01:45Z (138 rows and 138 points still bit-equal; books unchanged in the window). After it passes, the kit's PROD capture copies and the rollback are deleted (coordinator instruction 2026-12-06).
- The post-deploy nightly read of the transfer-flow fix is plan 264-07.
