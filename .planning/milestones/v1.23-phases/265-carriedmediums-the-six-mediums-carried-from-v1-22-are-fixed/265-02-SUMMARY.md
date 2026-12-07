---
phase: 265-carriedmediums-the-six-mediums-carried-from-v1-22-are-fixed
plan: 02
subsystem: database
tags: [postgres, sql-gate, mutation-runner, swap_account_slot, census-ratchet]
requires:
  - 265-01
provides:
  - "Static arm SWAP-lockset in test_swap_account_slot.sql with its RED-UNDER-M edit twin"
  - "ARMS_FLOOR 1167 -> 1169 and every literal mirror, one census move for both Phase 265 SQL arms"
affects: []
tech-stack:
  added: []
  patterns: ["comment-stripped pg_get_functiondef read (lint R2) anchored on the one id-ordered FOR UPDATE query"]
key-files:
  created: []
  modified:
    - supabase/tests/test_swap_account_slot.sql
    - scripts/mutation-floors.mjs
    - src/__tests__/mutation-runner-floors.test.ts
    - src/__tests__/mutation-annotation-parser.test.ts
    - src/__tests__/gate-family-meta.test.ts
key-decisions:
  - "The arm regex spans IN (p_new_key, p_old_holder) ... OR account_shared_with_api_key_id = p_old_holder ... ORDER BY id ... FOR UPDATE, so the re-point UPDATE's two WHERE occurrences of the clause cannot satisfy it"
status: complete
commits: 2
plan_head_before: a13faa814193f0f9b67a5e01e040f95c95a57325
plan_head_after: b7e6a305f2e1646bf9b4de166eeba29b04fa7f1d
verified_at_sha: b7e6a305f2e1646bf9b4de166eeba29b04fa7f1d
drift_subjects:
  - supabase/tests/test_swap_account_slot.sql
  - scripts/mutation-floors.mjs
metrics:
  completed: 2026-12-06
actuals:
  tokens: 14000
  tasks: 2
  commits: 2
---

# Phase 265 Plan 02: SWAP-lockset arm and the census move Summary

`[225-SWAP-LOCKSET-PIN]` is closed: reverting the `OR account_shared_with_api_key_id = p_old_holder` clause in the swap's FOR UPDATE lock query now turns the gate RED with `SWAP-lockset` named first, and `ARMS_FLOOR` and its mirrors moved once, by measurement, to 1169.

Commits: `5738b2949` (Task 1, tracer) and `b7e6a305f` (Task 2).

## What was built

- Task 1: arm `SWAP-lockset` placed after the last behavioural arm, before the cleanup. It seeds nothing. It reads `regexp_replace(pg_get_functiondef('public.swap_account_slot(uuid,uuid,text,text)'::regprocedure), '--[^\n]*', '', 'g')` and asserts with `!~` one pattern spanning the lock query. The prose `RED-UNDER:` line and the `edit` `RED-UNDER-M` twin (clause to `OR false`, `occurrences: 1`) are in the file. The header sentence about the lock order now states the static pin and that the two-session interleaving is still undriven. The closing PASS notice names the pin. `v_def text;` was added to the DECLARE. No other arm changed.
- Task 2: `ARMS_FLOOR` raised with a dated RAISED/MEASURED block in `scripts/mutation-floors.mjs`; literal mirrors moved with dated CURRENCY notes in the three census tests.

## PROOF-01 evidence (verbatim)

`node scripts/mutation-runner/run.mjs --file supabase/tests/test_swap_account_slot.sql` (the runner mutates a COPY of the migration, the neuter, requires the first `TEST FAILED (...)` to name the arm, restores). Exit 2 by design (diagnostic mode), `No defects in the narrowed scope.`, no `survived`, 25 lines `RED (identity ok)`:

```
  baseline  supabase/tests/test_swap_account_slot.sql — exit 0 (1.6s)
  arm SWAP-lockset             exit   3  RED (identity ok)  (1.5s)
arms: 25/25/0   (executed/annotated/waived)
biting: 25   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 25   (arm lanes actually spawned — tallied inside runLane, independent of the 25 the verdict loop counted; plus 1 baseline / 1 restore leg(s))
  file test_swap_account_slot.sql: sections 25 / judged 25 / annotated 25 / waived 0 / biting 25
```

GREEN on the real body is the `baseline ... exit 0` line (the unmutated migration passes every arm, including SWAP-lockset). The twin's single occurrence is the lock query's `OR` clause only, so the other two textual occurrences of the clause (the re-point UPDATE's WHERE clauses) stay in the mutated copy and the arm still goes RED: that is the proof the pattern is anchored on the lock query.

Plan 01's file, re-measured (not reused): `arms: 21/21/0`, `biting: 21`, `lane-invocations: 21`, row `test_api_keys_venue_identity_uniq.sql: sections 19 / judged 21 / annotated 21 / waived 0 / biting 21`.

Static lints after Task 1: `lint-sql-gates self-test OK: 7 rules, red+green each.` and `lint-sql-gates: scanned 130 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`

## Census move (measured, not computed)

`node scripts/mutation-runner/run.mjs --parse-only` before editing:

```
coverage: files 103/130
arms: 0/1169/0   (executed/annotated/waived)
✅ No static defects. Every prose marker has a twin and every needle still matches.
```

Pre-edit failures of the four census files (4 failed, 332 passed; gate-family-meta and lint-sql-gates were green because the floor constant had not moved yet):

```
mutation-annotation-parser > R2-W04 / GRAMMAR rule 3b ... REAL CORPUS: AssertionError: expected 1169 to be 1167
mutation-annotation-parser > GRAMMAR rule 3c ... rule 3b's needle half: AssertionError: expected 1305 to be 1304
mutation-runner-floors > corpus re-derivation > counts markers at line start only: AssertionError: expected 1169 to be 1167
mutation-runner-floors > ARMS_FLOOR ratchet > equals the number of NON-WAIVED twins: AssertionError: The corpus declares 1169 twin(s) of which 0 are waivers, so a green run bites 1169. ARMS_FLOOR is 1167. ...
```

Edits: `ARMS_FLOOR` 1167 -> 1169; `totalAnchored`; every synthetic FULL-log literal (arms, biting, lane-invocations, mean line) and the derived offsets (1166 -> 1168, 1168 -> 1170); the two per-file rows (venue_identity_uniq 18/20 -> 19/21, swap_account_slot 24 -> 25); `armsSeen` 1167 -> 1169; `stepsSeen` and `needles.length` 1304 -> 1305 (only the `edit` twin adds a file step); the `ARMS_FLOOR=` label in gate-family-meta. Historical comments were left as lineage.

Post-edit:

```
coverage: files 103/130
arms: 0/1169/0   (executed/annotated/waived)
✅ No static defects. Every prose marker has a twin and every needle still matches.
export const FILES_FLOOR = 103;
export const ARMS_FLOOR = 1169;
export const WAIVED_CEILING = 0;
Test Files  4 passed (4)
      Tests  336 passed (336)
```

`FILES_FLOOR` (103) and `WAIVED_CEILING` (0) unchanged. `npm ci --ignore-scripts` was run once for vitest; `git diff --exit-code package-lock.json package.json` exits 0.

## Deviations from Plan

None. The plan ran as written. Notes, not deviations:
- `lint-sql-gates.test.ts` stayed green and needed no move; no other census test reddened.
- No separate byte-backup neuter was taken: the RED proof is the runner's mutated copy (same method as plan 01), so no tracked file was ever neutered.
- The sentinel/`ARMS EXECUTED` census in ci.yml does not move (neither touched gate file declares a sentinel).

## Known Stubs

None.

## Threat Flags

None. T-265-04 (the revert re-opening a 40P01 deadlock unnoticed) is mitigated by the new arm; T-265-05 by measuring the floor; T-265-SC (no package added) proven by the lockfile diff.

## Open items

- CI `sql-mutation` FULL on the PR head compares 1169 with a real biting count; a floors edit forces FULL.
- The whole phase ships as one PR; plans 01 and 02 together leave the ratchets green, neither ships alone.

## Self-Check: PASSED

- FOUND: commit 5738b2949 and b7e6a305f (ancestors of HEAD)
- FOUND: SWAP-lockset in supabase/tests/test_swap_account_slot.sql (5 mentions); ARMS_FLOOR = 1169 in scripts/mutation-floors.mjs
