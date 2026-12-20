---
phase: 297-dollarread
plan: 03
subsystem: database
tags: [supabase, postgres, sql-gate, mutation-runner, parity, dollar-figures]
requires:
  - phase: 297-02
    provides: "supabase/tests/test_read_strategy_dollar_figures.sql, the 23-arm gate with its persona helpers and pg-lane setup list"
provides:
  - "the PARITY arm (24th and last arm) and the PARITY-TABLE block: 54 literal rows, one per line, in the gate file"
  - "the fixed row format plan 10 parses to run canViewAum against the same rows"
affects: [297-04, 297-10]
tech-stack:
  added: []
  patterns: ["literal truth-table oracle between line markers, never computed from either predicate", "loop-count raise so an empty or truncated table cannot pass"]
key-files:
  created: []
  modified:
    - supabase/tests/test_read_strategy_dollar_figures.sql
key-decisions:
  - "Twin drops the allocator half of the both branch: both / allocator newbie / manager verified is read by no earlier arm, so PARITY is the first to raise and no neuter is needed"
  - "The parity strategy is seeded with c_aum_extra, not c_aum_pub, so SEED's edit needle still occurs exactly once"
status: complete
completed: 2026-12-20
commits: 2
plan_head_before: e6be5f5f4d865379af387387eea9196b431e40a5
plan_head_after: 972efdbed0c69fd16b9418871dcf19a0e034ec6e
actuals:
  tokens: 9000
  tasks: 2
  commits: 2
---

# Phase 297 Plan 03: PARITY arm and the 54-row literal truth table Summary

**The SQL side of "one rule, two languages": a 54-row literal table of every role / allocator status / manager status / is_admin combination, and an arm that runs `read_strategy_dollar_figures` as one persona per row and raises naming every row whose answer differs. Green on the local stack, load-bearing under a table neuter, and held by a twin only PARITY catches.**

## Commits

- `0ebc0b237` Task 1 (tracer): PARITY arm and PARITY-TABLE block, sentinel moved to 24 arms
- `972efdbed` Task 2: PARITY twin, and the parity strategy seeded off SEED's needle

## Task 1 results

Local stack (`scripts/local-stack/run.sh up`, the migration replayed as the one newer-than-dump file), gate run with psql, exit 0:

```
NOTICE:  ALL 24 ARMS EXECUTED (FN-ONE, FN-SECDEF, FN-STABLE, FN-PATH, FN-SHAPE, ACL-PUBLIC, ACL-ANON, ACL-AUTH, ACL-SVC, SEED, OWN-PUB, OWN-DRAFT, ALLOC-PUB, ALLOC-DRAFT, BOTH-PUB, ADMIN-ALLOC, NO-VIEWER, NEG-MANAGER, NEG-UNAPPROVED, NEG-BOTH-HALF, NEG-ADMIN-MANAGER, SAME-EMPTY, BATCH, PARITY): ...
```

Format check (plan's second verify command): `rows=54 lines=54 unique=54 admitted=22`. Markers at gate lines 552 (`-- PARITY-TABLE BEGIN`) and 607 (`-- PARITY-TABLE END`). Row order: role (manager, allocator, both), allocator status, manager status, is_admin (false, true). The table was generated once by a throwaway script and pasted as literal rows; the gate computes nothing from it.

The block sits inside a `FROM (VALUES ... ) AS t(prole, palloc, pmgr, padmin, padmitted)` list in the DO block, with the two marker lines at column 0 and nothing but data rows between them. The loop seeds one user per row with `pg_temp.rsd_user` (role, statuses and is_admin set by the separate superuser UPDATE before any role switch), calls the function as that user through `pg_temp.rsd_read` against one published strategy owned by a separate user, compares the row count with `<admitted>`, and appends a description of each mismatch. After the loop it raises `TEST FAILED (PARITY)` unless exactly 54 rows were visited, and again naming every mismatched row.

### PROOF-01 (table neuter, RED, byte restore, GREEN), verbatim

Byte backup of the gate copied to the session scratchpad first.

- Neuter edit: gate line 583, `('allocator', 'verified', 'newbie', false, true),` became `('allocator', 'verified', 'newbie', false, false),` (an admitted row flipped to refused).
- Command: `psql "$DB" -X -v ON_ERROR_STOP=1 -f supabase/tests/test_read_strategy_dollar_figures.sql`
- RED: `psql:supabase/tests/test_read_strategy_dollar_figures.sql:627: ERROR:  TEST FAILED (PARITY): 1 of 54 profile combinations got an answer that differs from the literal table, so the SQL rule and the table (and so canViewAum) have drifted: (allocator, verified, newbie, is_admin=f): table says admitted=f, function answered 1 row(s) (SQLSTATE none)`
- Restore: `cp <backup> supabase/tests/test_read_strategy_dollar_figures.sql; cmp <backup> <gate>` printed `byte-restore cmp OK`.
- GREEN: same command printed `NOTICE:  ALL 24 ARMS EXECUTED (FN-ONE, FN-SECDEF, FN-STAB...`; `git status` then showed only the intended modification.

## Task 2 results

Runner diagnostic, `node scripts/mutation-runner/run.mjs --file supabase/tests/test_read_strategy_dollar_figures.sql`:

```
scope: DIAGNOSTIC supabase/tests/test_read_strategy_dollar_figures.sql
  arm PARITY                   exit   3  RED (identity ok)  (1.0s)
arms: 24/24/0   (executed/annotated/waived)
biting: 24   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 24   (arm lanes actually spawned — tallied inside runLane, independent of the 24 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
No defects in the narrowed scope.
```

(A narrowed `--file` run never exits 0 by design; it exited 2 with the verdict above.) Every one of the 24 arms printed `RED (identity ok)`. `node scripts/lint-sql-gates.mjs`: `lint-sql-gates: scanned 135 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).` `grep -aq 'RED-UNDER-M: {"arm":"PARITY"'` exits 0. `src/__tests__/drift-check-scripts.test.ts` (reads the `ALL N ARMS EXECUTED` sentinel): 1002 passed.

### PARITY's twin

- Kind: `edit` on `supabase/migrations/20261220120000_read_strategy_dollar_figures.sql` (scratch copy on the lane, the repo file is never touched)
- find: `p.role = 'both' AND p.allocator_status = 'verified' AND p.manager_status = 'verified'`
- replace: `p.role = 'both' AND p.manager_status = 'verified'`
- measured `occurrences`: 1
- `neuter`: none needed
- The combination it flips: role both, allocator status newbie, manager status verified, non-admin. The function then admits it, the table says refused. No earlier arm observes it: NEG-BOTH-HALF reads allocator verified with manager pending (still refused after the edit), BOTH-PUB reads both verified. PARITY is last in the file, so it is the first arm to raise only when every earlier arm is green under the edit, and the runner reported `RED (identity ok)`.

## Deviations from Plan

**1. [Rule 1 - Bug] SEED's twin needle matched the new PARITY seed call.** First runner pass reported `occurrence-mismatch SEED ... "'published', c_aum_pub)" occurs 2x ... annotation claims 1x`, because my first draft seeded the parity strategy with `rsd_strategy(u_par_owner, 'published', c_aum_pub)`. Fixed in the same task by seeding it with `c_aum_extra` (the aum value is irrelevant to the parity answer; it only has to be non-null). SEED's annotation was left alone. Commit `972efdbed`.

**2. Parity owner is seeded fresh** (`u_par_owner`, role manager, manager verified) with its own published strategy, rather than reusing plan 02's `u_owner` / `s_pub`. Plan 02 seeded one owner, not two, and a separate seed keeps PARITY independent of the earlier arms' rows. No persona in the table can be the owner.

Header comment of the gate (the arm list and the "appended by plan 03" sentence) was updated to name PARITY; the sentinel moved from 23 to 24 arms.

## Notes for plan 04 and plan 10

- `src/__tests__/mutation-runner-floors.test.ts` stays RED by design until plan 04 moves `FILES_FLOOR` and `ARMS_FLOOR`; this plan adds one more biting arm, so the arm count plan 04 measures is now 24 for this file (measure it, do not trust this line).
- Plan 10 parses the block by line format: `('<role>', '<allocator_status>', '<manager_status>', <is_admin>, <admitted>)`, trailing comma on every line but the last, between a line that is exactly `-- PARITY-TABLE BEGIN` and a line that is exactly `-- PARITY-TABLE END`. The marker text also appears inside comment prose lines in the arm's header; only the lines that are exactly the marker (`grep -anx`) are the block bounds.

## Known Stubs

None.

## Threat Flags

None. The change is a test file only; no endpoint, auth path or schema change.

## Cleanup

Local stack taken down, `--assert-teardown` reported `surviving quantalyze containers -> 0`, `docker ps` empty afterwards. STATE.md and ROADMAP.md untouched. No PROD or TEST access.

## Self-Check: PASSED

- supabase/tests/test_read_strategy_dollar_figures.sql: FOUND
- commits 0ebc0b237, 972efdbed: ancestors of HEAD
