---
phase: 297-dollarread
plan: 02
subsystem: database
tags: [supabase, postgres, sql-gate, mutation-runner, rollback, dollar-figures]
requires:
  - phase: 297-01
    provides: "public.read_strategy_dollar_figures(uuid[]) and the measured pg-lane apply list"
provides:
  - "supabase/tests/test_read_strategy_dollar_figures.sql: the 23-arm PR-1 gate, every arm with a biting RED-UNDER-M twin"
  - "supabase/migrations/down/20261220120000-rollback.sql: the manual rollback, proven against the gate"
affects: [297-03, 297-04, 297-05]
tech-stack:
  added: []
  patterns: ["pg_temp persona/read helpers that record state and raise nothing", "assert on the target id for admit arms, on the whole answer for refuse arms, so BATCH alone names a lost array scope"]
key-files:
  created:
    - supabase/tests/test_read_strategy_dollar_figures.sql
    - supabase/migrations/down/20261220120000-rollback.sql
  modified: []
key-decisions:
  - "One seeded owner (not two): the draft, the published and a third published strategy that sits OUTSIDE every array carry the allocator arms and BATCH"
  - "Admit arms assert on their own target id; refuse arms assert the whole answer is empty. That is what leaves BATCH the first arm to name a function that stopped scoping to its array"
  - "SAME-EMPTY neuters the four NEG arms (GRAMMAR Shape 2) because its twin admits any signed-in caller to every published row"
status: complete
completed: 2026-12-20
commits: 3
plan_head_before: be613af64f1ba29b519d9a0106f0a3c077c6874b
plan_head_after: b05694b29eef6fb6c98878bcf22bf412f5b7c957
actuals:
  tokens: 11800
  tasks: 3
  commits: 3
---

# Phase 297 Plan 02: gate and rollback for the gated dollar-figures read Summary

**A 23-arm SQL gate holding both sides of the owner / approved-allocator rule and the function's posture, every arm seen to bite on the pg-lane and green on the real local stack, plus a manual rollback the gate notices both ways.**

## Commits

- `a6dc1c240` Task 1 (tracer): gate frame, FN-ONE to FN-SHAPE, ACL-PUBLIC to ACL-SVC, SEED, OWN-PUB
- `bca22cdab` Task 2: the remaining twelve behaviour arms
- `b05694b29` Task 3: the rollback

## Task 1 results (pg-lane measure, then local stack)

Runner diagnostic, run on the 11-arm file (`node scripts/mutation-runner/run.mjs --file supabase/tests/test_read_strategy_dollar_figures.sql`):

```
scope: DIAGNOSTIC supabase/tests/test_read_strategy_dollar_figures.sql
arms: 11/11/0   (executed/annotated/waived)
biting: 11   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 11   (arm lanes actually spawned — ... plus 1 baseline / 1 restore leg(s))
No defects in the narrowed scope.
```

Lint: `lint-sql-gates: scanned 135 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`

Local stack (`scripts/local-stack/run.sh up`, the migration replayed as the one newer-than-dump file):
`NOTICE:  ALL 11 ARMS EXECUTED (FN-ONE, FN-SECDEF, FN-STABLE, FN-PATH, FN-SHAPE, ACL-PUBLIC, ACL-ANON, ACL-AUTH, ACL-SVC, SEED, OWN-PUB): ...`

Acceptance greps: `grep -an '^-- RED-UNDER-SETUP'` prints exactly one line (line 88), its JSON ends with `supabase/migrations/20261220120000_read_strategy_dollar_figures.sql`; `grep -anE "SET (LOCAL )?ROLE anon"` prints nothing.

One authoring snag, fixed in the gate: the SEED twin edits the gate file itself, and its needle (`'published', c_aum_pub)`) also matched the annotation line that names it, so the first run reported `occurrence-mismatch ... occurs 2x`. The needle now spells its apostrophes as the JSON escape `'`, so it matches the seed call only (occurrences 1).

## Task 2 results

Runner diagnostic on the final 23-arm file (log of the run that produced these lines):

```
scope: DIAGNOSTIC supabase/tests/test_read_strategy_dollar_figures.sql
arms: 23/23/0   (executed/annotated/waived)
biting: 23   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 23   (arm lanes actually spawned — ... plus 1 baseline / 1 restore leg(s))
No defects in the narrowed scope.
```

Every arm printed `RED (identity ok)`, baseline and restore legs exit 0. WAIVED_CEILING untouched (0 waivers). Local stack: `NOTICE:  ALL 23 ARMS EXECUTED (FN-ONE, ..., SAME-EMPTY, BATCH): ...`. `lint-sql-gates` still 0 findings. `grep -ac "TEST FAILED (NEG-"` prints `4`.

### Twins: kind and measured occurrences

| Arm | Twin | occurrences |
|---|---|---|
| FN-ONE | `sql`: CREATE a second overload `(uuid[], boolean)` | n/a |
| FN-SECDEF | `sql`: ALTER ... SECURITY INVOKER | n/a |
| FN-STABLE | `sql`: ALTER ... VOLATILE | n/a |
| FN-PATH | `sql`: ALTER ... RESET search_path | n/a |
| FN-SHAPE | LAYERED `edit` x2 on the migration: rename `aum` in RETURNS TABLE, re-baseline the verify block's expected string | 1, 1 |
| ACL-PUBLIC / ACL-ANON | `sql`: GRANT EXECUTE ... TO PUBLIC / anon | n/a |
| ACL-AUTH / ACL-SVC | `sql`: REVOKE EXECUTE ... FROM authenticated / service_role | n/a |
| SEED | `edit` on THIS gate file: seeded published `aum` becomes NULL | 1 |
| OWN-PUB | `edit`: `s.user_id = auth.uid()` becomes `false` | 1 |
| OWN-DRAFT | `edit`: owner arm limited to published | 1 |
| ALLOC-PUB | `edit`: allocator status `'verified'` becomes `'verified_never'` | 1 |
| ALLOC-DRAFT | `edit`: `s.status = 'published'` becomes `true` | 1 |
| BOTH-PUB | `edit`: both-branch role becomes `'both_never'` | 1 |
| ADMIN-ALLOC | `edit`: `p.is_admin` becomes `false` | 1 |
| NO-VIEWER | `edit`: `AND auth.uid() IS NOT NULL\n     AND (` becomes `AND (auth.uid() IS NULL OR` | 1 |
| NEG-MANAGER | LAYERED `edit` x2: `'manager'` joins the role list and the approval chain | 1, 1 |
| NEG-UNAPPROVED | `edit`: drop the allocator-status condition | 1 |
| NEG-BOTH-HALF | `edit`: drop the manager half of the both branch | 1 |
| NEG-ADMIN-MANAGER | `edit`: `AND p.role IN ('allocator', 'both')` becomes `AND true` | 1 |
| SAME-EMPTY | `edit`: `s.status = 'published' OR s.user_id = auth.uid()` | 1 |
| BATCH | `edit`: `WHERE s.id = ANY (p_strategy_ids)` becomes `WHERE true` | 1 |

### Neuters, and why

Only SAME-EMPTY uses one (GRAMMAR Shape 2): `NEG-MANAGER`, `NEG-UNAPPROVED`, `NEG-BOTH-HALF`, `NEG-ADMIN-MANAGER`. Its twin lets any signed-in caller read any published strategy, and each of those four arms reads published rows as a non-admitted persona, so each would raise first and pre-empt it. No other arm needed a neuter or a reorder; all were measured, none assumed.

BATCH was designed around a pre-emption trap: the plan's twin ("status-only filter") would also drop the owner's draft and trip OWN-DRAFT first, and a single seeded published strategy would make a lost array scope invisible. So the seed holds a third published strategy that is in no array, the admit arms assert on their own target id, the refuse arms assert the whole answer is empty, and the twin is `WHERE true`. Only BATCH then names a function that stopped scoping to its array.

### Persona notes

One seeded owner (profile role manager, manager verified) owns the published, draft and extra published strategies, instead of the plan's separate second owner. Every allocator persona is a non-owner of all three, so the arms are the same ones the plan lists; nothing is lost and one fewer moving part is seeded. Personas: allocator verified, both verified/verified, admin with role allocator (both statuses newbie), verified manager, allocator pending, both with a pending manager status, admin with role manager.

## Task 3 results

Rollback proof on the local stack, from the plan's verify command:

```
gate green before
psql:supabase/migrations/down/20261220120000-rollback.sql:63: NOTICE:  rollback 20261220120000: read_strategy_dollar_figures dropped.
psql:supabase/tests/test_read_strategy_dollar_figures.sql:519: ERROR:  TEST FAILED (FN-ONE): expected exactly one public.read_strategy_dollar_figures that resolves as (uuid[]), found 0 (resolves: f). ...
psql:supabase/migrations/20261220120000_read_strategy_dollar_figures.sql:195: NOTICE:  migration 20261220120000: read_strategy_dollar_figures installed (catalogue verified: ...
psql:supabase/tests/test_read_strategy_dollar_figures.sql:519: NOTICE:  ALL 23 ARMS EXECUTED (FN-ONE, FN-SECDEF, FN-STABLE, FN-PATH, ...
```

- `npm run schema:functions:check`: exit 0 with the rollback present (`SQL function snapshot is current (153 functions).`). `down/` is invisible to `dump-sql-functions.ts`; `prod-body-drift-check.sh` (VAC-04) was not run (it needs PROD) but reads top-level migrations only, per its source.
- `lint-migration-role-switch`: 0 refusals. `pushed-migration-files` + `supabase-migrate-test-first` tests: 58 passed. `migration-policy.yml` excludes `down/**` from its added-file scan.
- Teardown: `run.sh down`, then `run.sh --assert-teardown`: `surviving quantalyze containers -> 0 (measured; docker ps exited 0)`. `docker ps` listed nothing afterwards.

## PROOF-01 (neuter, RED, byte restore, GREEN), verbatim

**A. Gate file neutered on the real local stack** (byte backup copied to the session scratchpad first):

- Neuter edit: `s_pub := pg_temp.rsd_strategy(u_owner, 'published', c_aum_pub);` became `... 'published', NULL);`
- Command: `psql "$DB" -X -v ON_ERROR_STOP=1 -f supabase/tests/test_read_strategy_dollar_figures.sql`
- RED: `psql:supabase/tests/test_read_strategy_dollar_figures.sql:519: ERROR:  TEST FAILED (SEED): 2 of the 3 seeded strategies read back with all four figures non-null, expected 3. ...`
- Restore: `cp <backup> supabase/tests/test_read_strategy_dollar_figures.sql; cmp <backup> <gate>` printed `byte-restore cmp OK (A)`.
- GREEN: same command printed `... ALL 23 ARMS EXECUTED ...`; `git status` showed no change to the gate.

**B. Function body widened on the real local stack** (scratch copy of the migration with `s.user_id = auth.uid()` replaced by `s.status = 'published' OR s.user_id = auth.uid()`, applied after a DROP; the repo migration was never edited):

- RED: `TEST FAILED (NEG-MANAGER): a verified manager who is neither owner nor approved allocator got 2 row(s) (SQLSTATE none, message none), expected none. ...`
- Restore: DROP, re-apply the unmodified migration; `cmp <backup> supabase/migrations/20261220120000_read_strategy_dollar_figures.sql` printed `migration untouched cmp OK (B)`.
- GREEN: `ALL 23 ARMS EXECUTED ...`.

**C. All 23 per-arm twins** run by the mutation runner on throwaway pg-lane copies (the runner mutates scratch copies only and asserts a clean checkout): the `arms: 23/23/0` / `biting: 23` lines above, each arm `RED (identity ok)`, restore leg exit 0 (GREEN).

**D. Rollback**: the FN-ONE RED after the rollback and the sentinel GREEN after the re-apply, pasted under Task 3.

## Deviations from Plan

**1. Single owner instead of a second owner (design choice, not a rule deviation).** See Persona notes. The plan's arms and their persona sets are all present.

**2. BATCH twin is `WHERE true`, not "a status-only filter".** A status-only filter pre-empts OWN-DRAFT (it hides the owner's draft), so it could never be BATCH's first failure. Same intent (remove the array scoping), measured to bite BATCH first.

**3. SEED twin needle uses JSON `'` escapes** (see Task 1 snag).

No Rule 1-3 fixes were needed in the migration or any other file.

## Notes for plan 04 (the censuses this plan deliberately did not move)

Adding the gate file moves the corpus census, as the plan expects. `src/__tests__/mutation-runner-floors.test.ts` is now RED with `RATCHET STALE: 108 of 135 gate files are now annotated but FILES_FLOOR is still 107.` plus the line-start marker count and `ARMS_FLOOR` rows (23 more biting arms). Plan 04 owns raising `FILES_FLOOR` and `ARMS_FLOOR` in `scripts/mutation-floors.mjs` and any sentinel census (`ALL N ARMS EXECUTED` is read by `drift-check-scripts.test.ts`, which stayed green here). Measured at HEAD: `coverage: files 108/135`.

## Known Stubs

None.

## Threat Flags

None. The gate and the rollback add no endpoint, auth path, or trust-boundary schema change.

## Cleanup

Local stack down, `--assert-teardown` reported 0 surviving containers, `docker ps` empty. Docker Desktop itself was already running when this plan started; it was left open.

## Self-Check: PASSED

- supabase/tests/test_read_strategy_dollar_figures.sql: FOUND
- supabase/migrations/down/20261220120000-rollback.sql: FOUND
- commits a6dc1c240, bca22cdab, b05694b29: ancestors of HEAD
