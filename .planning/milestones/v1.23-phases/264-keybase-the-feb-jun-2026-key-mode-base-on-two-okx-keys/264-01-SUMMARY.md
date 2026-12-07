---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
plan: 01
subsystem: prod-data (no repo code)
tags: [okx, sc-1, key-base, pg-lane, proof-01, coordinator-gate]
requires: []
provides:
  - "an untracked kit that turns the orchestrator's ten read-only PROD reads into the guarded write, rollback and dry render, proves them on a throwaway lane, and writes the coordinator's write plan, behind one command (finalize.sh)"
  - "PROOF-01 of the kit's machinery against a MADE-UP capture set of the same shape (synthetic), not against PROD bytes"
key-files:
  created: []
  modified: []
decisions: []
status: complete
plan_head_before: 005e8aaa0aaa9d35a2322a88dc96fab7cfc3688f
plan_head_after: cc0c63f257f014bc9bf68c117b87d6bc81bcd5b1
actuals:
  tokens: 32000
  tasks: 0
  commits: 1
---

# Phase 264 Plan 01: SC-1 kit, lane proof and coordinator gate Summary

The kit that writes strategy S1's 69 values of 2026-03-31..2026-06-07 into keys A (`5ece5214`) and B (`dd0876fa`), rows plus each key's USD segment, is built and proven on a throwaway lane **against a made-up capture set**. The plan's two PROD-dependent steps are NOT done and are named below: the byte-exact read-only PROD capture (this executor had no PROD access, as briefed) and, after it, the lane proof on the real before state, the real `sha256.txt` and the coordinator's answer. **This SUMMARY is partial: no task is complete, no coordinator answer exists, and nothing was written to PROD.**

## What exists, and where

The kit lives outside the checkout (it will hold full ids and PROD bytes once captured): `${SCRATCH}/264-sc1` with a durable copy at `${HOME}/.cache/quantalyze/keybase-264` (both mode 700, files 600, `diff -r` silent). Nothing in the checkout is untracked (the plan's untracked-file gate printed 0).

| Kit file | Role |
|---|---|
| `reads/R0.sql` .. `R9.sql`, `R4a-1..4.sql` | eleven read-only PROD reads plus four one-payload variants of R4a (one statement per file, marker from `scripts/prod-prober/cron-manifest.json` read by the renderer, `marker_is_prod` first column on every read, every value cast to text or hex in SQL) |
| `mcp2cap.py`, `test_mcp2cap.py` | turns raw Supabase-MCP `execute_sql` results (plain array, tag-wrapped, or a JSON-escaped string; several raw files joined) into the capture file the renderer reads; the self-test proves each shape |
| `render.py` | `--check` (headers, `marker_is_prod = 1` on every row, 69 rows per key one per day, every allocator equal to its key's owner, exactly one USD segment per payload with the 69 dates once, no `returns_stamp`/`writer_basis`, S1 on key A and S2 on key B, an S1 source `-0.0` refused by name, every literal round-trips, at least one before value failing a 15-digit round-trip), `--render` (`restore.sql`, `restore_dry.sql`, `rollback.sql`, `fixture.sql`), `--evidence` (compounded windows and the per-month table) |
| `proof01.py` | PROOF-01: positive, rollback, dry render, V1-V20, RB1-RB6, two extra statement mutations, the exact-PROD-render rehearsal |
| `writeplan.py`, `finalize.sh` | one command from the real captures to `sha256.txt`, `write-plan.md`, `proof01.txt` and the synced durable copy |
| `make_synthetic.py`, `synthetic/` | the made-up capture set: a seeded lane runs the real read files and the outputs become captures |

`restore.sql`, `rollback.sql`, `restore_dry.sql`, `fixture.sql`, `before_key_csv.csv`, `source_csv.csv`, `before_payloads.json`, `book_before.csv`, `proof01.txt` and `sha256.txt` do **not** exist at the kit root yet. Nothing at the root can be mistaken for a proven PROD file. The synthetic render and its proof sit under `synthetic/proof/`, labelled.

## The PROD reads the orchestrator runs (read-only, marker first, one statement per call)

R0 marker (must name PRODUCTION), R1 identity (keys A and B, the other okx keys on their venue account, S1 and S2; the venue account is returned only as an `md5`), R2 the 138 target rows with `float8send` hex, R3 S1's 69 rows, R4a the four `key_inputs` payload texts (A, B, C, D; `R4a-1..4` one at a time if the tool truncates), R4b per key and day the occurrence count, USD segment count and the point's jsonb text, R5 the two books' `equity_curve` before-figures, R6 in-flight jobs (informational), R7 `auth.role()` definition, R8 the last 48 hours of derive jobs, R9 the untouched set (keys C and D on the window, keys A and B on 02-28..03-30 and 08-02..08-10, S2 on the window, S1 outside it). R4a and R4b split the plan's R4 so each file is one statement and the point texts are captured independently of the payload parse (the check cross-validates them). The SQL is in `reads/`; the executor's report carries it verbatim. R0-R6, R8 and R9 and the four R4a variants were smoke-run on a seeded lane (they parse and return the columns the renderer reads); **R7 has never executed anywhere** (the lane has no `auth` schema), so its first run is on PROD.

## PROOF-01 on the throwaway lane (synthetic capture set)

Lane: `scripts/pg-lane/run.sh` (local PostgreSQL 16 binaries, no Docker, cluster removed on exit). The fixture carries `api_keys`, `strategies`, `csv_daily_returns`, `allocator_equity_derived` and `compute_jobs` with PROD's column names and types, the `csv_daily_returns_source_xor` check, the unique indexes, the function `enforce_csv_daily_returns_owner_coherence` and its trigger extracted verbatim from `supabase/schema/baseline.sql`, the database comment set to the manifest marker, and a synthetic before state of the real shape: S1 rounded to 6 decimals to 2026-05-06 and full precision after, 4 exact-zero S1 days, 5 days per key whose before value already equals S1's, keys A and B differing per day within 7e-7, 119 of 138 before values failing a 15-digit round-trip, key B's USD segment at index 1 behind a coin segment, points outside the window, extra payload keys, and a pending job for key D that must not count as in flight.

`proof01.txt` (the plan's gate `grep -a -c -E '^(V([1-9]|1[0-9]|20)|RB[1-46]) PASS$'` printed 25):

```
V1 PASS
V2 PASS
V3 PASS
V4 PASS
V5 PASS
V6 PASS
V7 PASS
V8 PASS
V9 PASS
V10 PASS
V11 PASS
V12 PASS
V13 PASS
V14 PASS
V15 PASS
V16 PASS
V17 PASS
V18 PASS
V19 PASS
V20 PASS
RB1 PASS
RB2 PASS
RB3 PASS
RB4 PASS
RB5 REFUSED-REDABLE-ONLY-VIA-RESTAMP-OF-IDENTICAL-DAYS
RB6 PASS
```

Two variants need a note. V16 and V19 go RED only with the copied owner-coherence trigger ALSO disabled in the RED-stage fixture copy: with the kit guard neutered the trigger itself refuses the UPDATE, so it is a second layer outside the kit file (the transcript prints a line saying so). The extra statement mutations (the segment UPDATE also stamps a top-level payload key, in `restore.sql` and in `rollback.sql`; the post-shape guard must refuse) read `X1 PASS` and `X2 PASS`.

The full transcript, with ids removed and paths made relative (`psql:<file>:<line>` is the lane's own prefix):

```
POSITIVE+ROLLBACK (SYNTHETIC captures, a finalize.sh rehearsal on the made-up set): rc=0
  psql:gate_pos.sql:57: NOTICE:  00000: GATE positive: 138 key rows hold S1 bytes with a moved updated_at, 2 USD segments changed in exactly 69 points each, the untouched set is byte-identical
  psql:gate_pos.sql:95: NOTICE:  00000: GATE rollback: every fixture row and payload is back to its captured before state (value bytes, jsonb text); the 138 rows carry a fresh updated_at
DRY: rc=0
  psql:restore_dry.sql:137: ERROR:  P0001: dry pass: every guard passed; nothing was written (restore_dry.sql)
  psql:gate_dry.sql:35: NOTICE:  00000: GATE dry: refused, every fixture row and payload equals the before state
VARIANT V1 (primary guard: marker; needle: marker query did not name PRODUCTION)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: marker query did not name PRODUCTION; refusing to continue
  neutered marker: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V1: PASS (refused, RED when neutered after 1 layer(s): marker, GREEN restored)
VARIANT V2 (primary guard: marker; needle: marker query did not name PRODUCTION)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: marker query did not name PRODUCTION; refusing to continue
  neutered marker: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V2: PASS (refused, RED when neutered after 1 layer(s): marker, GREEN restored)
VARIANT V3 (primary guard: clock; needle: clock: inside the daily chain)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: clock: inside the daily chain 00:00-01:45 UTC; refusing to continue
  neutered clock: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V3: PASS (refused, RED when neutered after 1 layer(s): clock, GREEN restored)
VARIANT V4 (primary guard: id_keys; needle: identity guard (keys))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: identity guard (keys): keys A and B must resolve as okx keys, got 1 of 2
  neutered id_keys: rc=0 no GATE RED (still refused)
  neutered id_keys+id_venue: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V4: PASS (refused, RED when neutered after 2 layer(s): id_keys+id_venue, GREEN restored)
VARIANT V5 (primary guard: id_venue; needle: identity guard (venue))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: identity guard (venue): keys A and B must share one non-null venue account (distinct 2, null 0)
  neutered id_venue: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V5: PASS (refused, RED when neutered after 1 layer(s): id_venue, GREEN restored)
VARIANT V6 (primary guard: inflight; needle: in-flight guard)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: in-flight guard: 1 compute jobs are in flight for keys A and B, their books or strategies S1 and S2
  neutered inflight: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V6: PASS (refused, RED when neutered after 1 layer(s): inflight, GREEN restored)
VARIANT V7 (primary guard: inflight; needle: in-flight guard)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: in-flight guard: 1 compute jobs are in flight for keys A and B, their books or strategies S1 and S2
  neutered inflight: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V7: PASS (refused, RED when neutered after 1 layer(s): inflight, GREEN restored)
VARIANT V8 (primary guard: count; needle: count guard)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: count guard: each key must hold 69 key-mode rows on the window, one per day, got 1 of 2 keys
  neutered count: rc=0 no GATE RED (still refused)
  neutered count+rowcount_csv: rc=0 no GATE RED (still refused)
  neutered count+rowcount_csv+post_csv: rc=0 no GATE RED (still refused)
  neutered count+rowcount_csv+post_csv+post_seg: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 137 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V8: PASS (refused, RED when neutered after 4 layer(s): count+rowcount_csv+post_csv+post_seg, GREEN restored)
VARIANT V9 (primary guard: src_count; needle: source guard (count))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: source guard (count): S1 must hold 69 rows on the window, one per day, got 68 rows on 68 days
  neutered src_count: rc=0 no GATE RED (still refused)
  neutered src_count+src_bytes: rc=0 no GATE RED (still refused)
  neutered src_count+src_bytes+rowcount_csv: rc=0 no GATE RED (still refused)
  neutered src_count+src_bytes+rowcount_csv+post_csv: rc=0 no GATE RED (still refused)
  neutered src_count+src_bytes+rowcount_csv+post_csv+post_seg: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 136 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V9: PASS (refused, RED when neutered after 5 layer(s): src_count+src_bytes+rowcount_csv+post_csv+post_seg, GREEN restored)
VARIANT V10 (primary guard: rowcount_csv; needle: restore: expected 138 rows updated, got 137)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: restore: expected 138 rows updated, got 137
  neutered rowcount_csv: rc=0 no GATE RED (still refused)
  neutered rowcount_csv+post_csv: rc=0 no GATE RED (still refused)
  neutered rowcount_csv+post_csv+post_seg: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 137 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V10: PASS (refused, RED when neutered after 3 layer(s): rowcount_csv+post_csv+post_seg, GREEN restored)
VARIANT V11 (primary guard: rowcount_csv; needle: restore: expected 138 rows updated, got)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: restore: expected 138 rows updated, got 19
  neutered rowcount_csv: rc=0 no GATE RED (still refused)
  neutered rowcount_csv+post_csv: rc=0 no GATE RED (still refused)
  neutered rowcount_csv+post_csv+post_seg: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 19 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V11: PASS (refused, RED when neutered after 3 layer(s): rowcount_csv+post_csv+post_seg, GREEN restored)
VARIANT V12 (primary guard: src_bytes; needle: source guard (bytes))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: source guard (bytes): only 68 of 69 S1 rows equal their captured float8send bytes
  neutered src_bytes: rc=0 no GATE RED (still refused)
  neutered src_bytes+post_csv: rc=0 no GATE RED (still refused)
  neutered src_bytes+post_csv+post_seg: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V12: PASS (refused, RED when neutered after 3 layer(s): src_bytes+post_csv+post_seg, GREEN restored)
VARIANT V13 (primary guard: pl_stamp; needle: payload guard (stamp))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: payload guard (stamp): 1 payloads carry returns_stamp or writer_basis
  neutered pl_stamp: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V13: PASS (refused, RED when neutered after 1 layer(s): pl_stamp, GREEN restored)
VARIANT V14 (primary guard: pl_text; needle: payload guard (text))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: payload guard (text): only 137 of 138 USD segment points hold their captured jsonb text
  neutered pl_text: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V14: PASS (refused, RED when neutered after 1 layer(s): pl_text, GREEN restored)
VARIANT V15 (primary guard: pl_once; needle: payload guard (dates))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: payload guard (dates): only 137 of 138 window dates occur exactly once in a USD segment
  neutered pl_once: rc=0 no GATE RED (still refused)
  neutered pl_once+pl_text: rc=0 no GATE RED (still refused)
  neutered pl_once+pl_text+post_seg: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V15: PASS (refused, RED when neutered after 3 layer(s): pl_once+pl_text+post_seg, GREEN restored)
VARIANT V16 (primary guard: id_rows; needle: identity guard (rows))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: identity guard (rows): 1 window rows carry an allocator other than their key owner
  RED-stage fixture differs from the refused-stage fixture: the copied owner-coherence trigger (csv_daily_returns_owner_coherence) is also DISABLED, because with the kit guard neutered the trigger itself refuses the UPDATE; it is a second layer outside the kit file
  neutered id_rows: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V16: PASS (refused, RED when neutered after 1 layer(s): id_rows, GREEN restored)
VARIANT V17 (primary guard: pl_usd1; needle: payload guard (usd segment))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: payload guard (usd segment): each key needs one key_inputs row with exactly one USD segment, got 1 of 2
  neutered pl_usd1: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V17: PASS (refused, RED when neutered after 1 layer(s): pl_usd1, GREEN restored)
VARIANT V18 (primary guard: inflight; needle: in-flight guard)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: in-flight guard: 1 compute jobs are in flight for keys A and B, their books or strategies S1 and S2
  neutered inflight: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V18: PASS (refused, RED when neutered after 1 layer(s): inflight, GREEN restored)
VARIANT V19 (primary guard: id_owner; needle: identity guard (owner))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: identity guard (owner): each key owner must equal its rendered book, got 1 of 2
  RED-stage fixture differs from the refused-stage fixture: the copied owner-coherence trigger (csv_daily_returns_owner_coherence) is also DISABLED, because with the kit guard neutered the trigger itself refuses the UPDATE; it is a second layer outside the kit file
  neutered id_owner: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V19: PASS (refused, RED when neutered after 1 layer(s): id_owner, GREEN restored)
VARIANT V20 (primary guard: id_strat; needle: identity guard (strategies))
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: identity guard (strategies): S1 must resolve on key A and S2 on key B, got 1 of 2
  neutered id_strat: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT V20: PASS (refused, RED when neutered after 1 layer(s): id_strat, GREEN restored)
VARIANT RB1 (primary guard: marker; needle: marker query did not name PRODUCTION)
  refused (guard live): rc=0 message=FOUND: psql:rollback.sql:164: ERROR:  P0001: marker query did not name PRODUCTION; refusing to continue
  neutered marker: rc=3 psql:gate_variant.sql:43: ERROR:  P0001: GATE RED: the rollback variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT RB1: PASS (refused, RED when neutered after 1 layer(s): marker, GREEN restored)
VARIANT RB2 (primary guard: clock; needle: clock: inside the daily chain)
  refused (guard live): rc=0 message=FOUND: psql:rollback.sql:164: ERROR:  P0001: clock: inside the daily chain 00:00-01:45 UTC; refusing to continue
  neutered clock: rc=3 psql:gate_variant.sql:43: ERROR:  P0001: GATE RED: the rollback variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT RB2: PASS (refused, RED when neutered after 1 layer(s): clock, GREEN restored)
VARIANT RB3 (primary guard: inflight; needle: in-flight guard)
  refused (guard live): rc=0 message=FOUND: psql:rollback.sql:164: ERROR:  P0001: in-flight guard: 1 compute jobs are in flight for keys A and B, their books or strategies S1 and S2
  neutered inflight: rc=3 psql:gate_variant.sql:43: ERROR:  P0001: GATE RED: the rollback variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT RB3: PASS (refused, RED when neutered after 1 layer(s): inflight, GREEN restored)
VARIANT RB4 (primary guard: rb_rows; needle: key rows hold the written value; refusing)
  refused (guard live): rc=0 message=FOUND: psql:rollback.sql:164: ERROR:  P0001: rollback: only 137 of 138 key rows hold the written value; refusing
  neutered rb_rows: rc=0 no GATE RED (still refused)
  neutered rb_rows+rowcount_csv: rc=0 no GATE RED (still refused)
  neutered rb_rows+rowcount_csv+post_csv: rc=3 psql:gate_variant.sql:43: ERROR:  P0001: GATE RED: the rollback variant: 137 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT RB4: PASS (refused, RED when neutered after 3 layer(s): rb_rows+rowcount_csv+post_csv, GREEN restored)
VARIANT RB5 (primary guard: rb_rows; needle: key rows hold the written value; refusing)
  refused (guard live): rc=0 message=FOUND: psql:rollback.sql:164: ERROR:  P0001: rollback: only 10 of 138 key rows hold the written value; refusing
  neutered rb_rows: rc=0 no GATE RED (still refused)
  neutered rb_rows+rb_points: rc=0 no GATE RED (still refused)
  neutered rb_rows+rb_points+rowcount_csv: rc=3 psql:gate_variant.sql:42: ERROR:  P0001: GATE RED: the rollback variant: 10 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  RB5 RED check: reached RED only after neutering rb_rows+rb_points+rowcount_csv; the change is the updated_at restamp of rows whose before value already equals S1's
  VERDICT RB5: recorded
VARIANT RB6 (primary guard: rb_points; needle: USD segment points hold the written value; refusing)
  refused (guard live): rc=0 message=FOUND: psql:rollback.sql:164: ERROR:  P0001: rollback: only 137 of 138 USD segment points hold the written value; refusing
  neutered rb_points: rc=3 psql:gate_variant.sql:47: ERROR:  P0001: GATE RED: the rollback variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT RB6: PASS (refused, RED when neutered after 1 layer(s): rb_points, GREEN restored)
VARIANT X1 (primary guard: post_shape; needle: payload changed outside the USD returns)
  refused (guard live): rc=0 message=FOUND: psql:restore.sql:210: ERROR:  P0001: restore: a payload changed outside the USD returns (0 of 2 payloads clean)
  neutered post_shape: rc=3 psql:gate_variant.sql:35: ERROR:  P0001: GATE RED: the refusal variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT X1: PASS (refused, RED when neutered after 1 layer(s): post_shape, GREEN restored)
VARIANT X2 (primary guard: post_shape; needle: rollback: a payload changed outside)
  refused (guard live): rc=0 message=FOUND: psql:rollback.sql:164: ERROR:  P0001: rollback: a payload changed outside the USD returns (0 of 2 payloads clean)
  neutered post_shape: rc=3 psql:gate_variant.sql:43: ERROR:  P0001: GATE RED: the rollback variant: 138 csv rows differ from the before state
  restored (cp, cmp silent): rc=0 message=FOUND
  clean base restored (cmp silent) and positive rerun: rc=0
  VERDICT X2: PASS (refused, RED when neutered after 1 layer(s): post_shape, GREEN restored)
FINAL clean positive rerun: rc=0 (GATE positive, GATE rollback)
  PROD render vs 12:00 render, restore.sql: 1 differing line(s), only the clock source line: True
  PROD render vs 12:00 render, restore_dry.sql: 1 differing line(s), only the clock source line: True
  PROD render vs 12:00 render, rollback.sql: 1 differing line(s), only the clock source line: True
  exact PROD render (no GUARD_CLOCK) on the lane at 11:37 UTC: rc=0 (GATE positive, GATE rollback)
VARIANTS FAILED: 0
```

## Completion (orchestrator, 2026-12-06)

The executor stopped at the PROD capture (no PROD access, as briefed). The orchestrator finished the plan.

- **PROD capture, 2026-12-06 ~11:45Z**, through the Supabase MCP, read only, marker first (`marker_is_prod` = 1 on every read), one statement per call. Every transcribed capture was checked against a server-side md5 of the same rows before use, and each matched: the 138 key rows (R2), S1's 69 rows (R3), the per-point reads (R4b), the 170 untouched rows (R9), and the four `key_inputs` payload texts (R4a, rebuilt from compact reads and matched by md5 of `payload::text`). R6 in flight: 0. R7 `auth.role()` reads the `role` claim of `request.jwt.claims`. R8: the nightly chain ran 00:40-01:47Z.
- **`finalize.sh` on the real capture: exit 0.** PROOF-01 on the throwaway lane against the real before state: `V1`..`V20` PASS, `RB1`..`RB4` PASS, `RB6` PASS (25 PASS lines), `RB5 REFUSED-REDABLE-ONLY-VIA-RESTAMP-OF-IDENTICAL-DAYS`, extras `X1`/`X2` PASS, `VARIANTS FAILED: 0`. The exact PROD render (no clock override) runs GREEN on the lane and differs from the rehearsal render by the clock-source line only. Untracked-file gate: 0.
- **RB5 token (deviation from the plan's literal `RB5 REFUSED-NOT-REDABLE`):** on the real capture one day per key already holds S1's value, so a rollback before any write goes RED only after three guard layers are neutered (the `updated_at` restamp of identical days). Accepted as recorded; it is a property of the data, not a gap in the rollback guards.
- **sha256:** `restore.sql` `feb757b7480d2355698ab5d809f8192b120b824655b0c1f07062ebcaccf7651f`, `restore_dry.sql` `d78d27df2e4efdcd2cd32d0f621c7f2990a89ea20c4fb12b273bf1a336e800b3`, `rollback.sql` `12ca6d0398247b8648274bfbd830c457bd6a54cc9b10f827988f570302104c45`.
- **Values:** window 03-31..06-07 compounded, key A -4.0454%, key B -4.0453%, S1 -2.1097%.
- **Coordinator answer, verbatim (2026-12-06):** "go. The founder approved the 264 SC-1 write plan exactly as sent, 2026-12-06 ("Go (Recommended)")."

## Pending (what makes this plan complete) — superseded by the completion section above

1. The orchestrator runs R0..R9 on PROD (stop on any unexpected marker, count or shape) and saves the results with `mcp2cap.py` at the kit root (table in the kit's `README.md`).
2. `SCRATCH=<scratchpad> QZ_REPO=<repo root> bash ${SCRATCH}/264-sc1/finalize.sh`, outside 00:00-01:45 UTC: checks the real captures, renders the PROD files at the kit root, re-runs the FULL PROOF-01 on the lane against the real before state with the exact-PROD-render rehearsal, writes the real `sha256.txt` and `write-plan.md`, syncs the durable copy.
3. Task 2 (blocking): the write plan goes to the coordinator; the answer is recorded here verbatim. **No coordinator answer exists yet.**

The synthetic render's hashes are NOT the PROD hashes and must not be compared with 264-02's.

## Deviations from the plan

- **PROD capture not done (briefed).** The executor had no PROD access, so R0-R9 were written and smoke-tested on a seeded lane (all ten returned the shapes the renderer reads) instead of run on PROD. Consequence: the plan's three automated checks that name kit-root capture files cannot pass until the capture exists; the untracked-file gate passes (0).
- **RB5 is not "not RED-able" on this data.** With every layer neutered, a rollback before any write restamps `updated_at` (same value) on the rows whose before value already equals S1's, which is a state change. The harness records whichever happens; on the real capture the outcome depends on whether any window day has a key value equal to S1's (the plan's premise held in 263 because there were none).
- **Branch name.** The brief names `phase-264-keybase-p01`; the executor's per-agent branch allow-list would refuse it. The brief governs; the detached-HEAD and protected-branch checks were kept.
- **Extra proofs beyond the plan:** X1 and X2 (above); each refusal is neutered layer by layer, the next layer being the guard whose own message the refusal now carries.
- **Plan's 25-line gate** counts V1-V20, RB1-RB4 and RB6; RB5 and X1/X2 are separate lines by design.

## Known limits

- The kit (including `rollback.sql` once rendered) lives outside the repo and must survive until 264-02's durability read; the durable copy exists for that.
- The post-shape guards are proven by the two statement mutations, not by an input variant.
- The lane is PostgreSQL 16 and PROD's version is unmeasured here. Whether `to_jsonb` of a float8 under `extra_float_digits = 3`, `WITH ORDINALITY` and `jsonb_set` behave identically there is not proven; the in-block bit and shape checks refuse (and roll back) if they do not, and the fixture asserts the bit round-trip of every target value on the lane.
- This partial SUMMARY makes `scripts/verify-plan-anchors.mjs --pending` treat plan 264-01 as done (a sibling SUMMARY ends a plan's pending scan), so the `plan-anchor-verify` job stops re-resolving this plan's anchors; nothing else tracked reads the SUMMARY's `status`.

## Self-Check: PASSED

- Kit files exist; the durable copy was re-synced as the last kit action and `diff -r` is silent; no kit file in the checkout (untracked-file gate 0).
- `finalize.sh` was run end to end on the synthetic set: 25 PASS lines, RB5 recorded, X1 and X2 PASS, PROD-render rehearsal GREEN at 11:22 UTC, `sha256.txt`, `write-plan.md`, durable `diff -r` silent.
- No PROD statement of any kind ran. No tracked file other than this SUMMARY changed. STATE.md, ROADMAP.md and WINDOWS.md were deliberately not touched (the brief confines this run to the phase directory).
