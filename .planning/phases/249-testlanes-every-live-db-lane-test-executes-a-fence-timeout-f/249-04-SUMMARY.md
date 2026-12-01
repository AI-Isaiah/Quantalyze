---
phase: 249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f
plan: 04
subsystem: testing
tags: [live-db-lane, execution-ledger, wizard-rpcs, grant-layer, proof-01, lane-01]
requires: ["249-03"]
provides:
  - "src/__tests__/wizard-rpcs-live-db.test.ts: six create_wizard_strategy seeds call as the service_role admin client; the former mismatch arm pins the GRANT-layer refusal of authenticated"
  - "scripts/live-db-execution-ledger.txt: ENTRY_COUNT = 0, seven entries deleted, dated SHRUNK note"
  - "scripts/live-db-execution-ledger.mjs: ENTRY_CEILING = 0, K3 why text, empty-ledger self-test case (21 cases)"
  - "src/__tests__/live-db-execution-ledger.contract.test.ts: contract at zero with a parseLedger non-vacuity proof"
affects: [249-testlanes]
tech-stack:
  added: []
  patterns: ["invariant arm hosted in an existing arm (no new it, no new skipIf)", "PROOF-01 neuter on a byte backup, cp back, silent cmp"]
key-files:
  created: []
  modified:
    - src/__tests__/wizard-rpcs-live-db.test.ts
    - scripts/live-db-execution-ledger.txt
    - scripts/live-db-execution-ledger.mjs
    - src/__tests__/live-db-execution-ledger.contract.test.ts
key-decisions:
  - "Founder ruling \"Re-seed as service (Recommended)\" (2026-12-01) applied as written: seeds call as service_role, no migration, no grant restored"
  - "The invariant arm loops a matching and a mismatching p_user_id, asserts 42501 plus the GRANT-layer message plus zero api_keys rows written, and is never pointed at admin"
  - "beforeAll throws when a test user or signed-in client is missing, so a failed sign-in cannot pass the file having asserted nothing"
requirements-completed: [LANE-01]
status: complete
commits: 2
plan_head_before: 17a17f7816b4e58f034279484ba47178328e7bc9
plan_head_after: fe0f9cb349e75673bf596da33abca14da7755dd1
actuals:
  tokens: 6200
  tasks: 3
  commits: 2
---

# Phase 249 Plan 04: LANE-01 the live-DB execution ledger reads zero Summary

The six `wizard-rpcs-live-db` arms now seed as `service_role`, the former mismatch arm pins the GRANT-layer refusal of `authenticated`, and the execution ledger and its ceiling both read 0; on the local-stack lane, with plan 03's migration replayed, the gate prints `OK — the failing set is EXACTLY the ledger (0/0).`

`commits: 2` is measured at SUMMARY write time (`git rev-list --count <plan_head_before>..HEAD`); the SUMMARY commit itself follows. Task 3 produced no tracked change (PROOF-01 only touched byte-backed files, all restored `cmp`-identical).

## Tasks

| Task | Name | Commit |
| ---- | ---- | ------ |
| 1 (tracer) | Six service_role seeds, GRANT-layer invariant arm, lane proof (NEW 0, STALE 7) | 1cea3ba4a |
| 2 | Ledger and ceiling to zero, contract and self-test at zero, gate GREEN 0/0 | fe0f9cb34 |
| 3 | PROOF-01 L1..L3 and F1..F4, final GREEN gate, teardown (verification only) | none |

## Verbatim readings

### Call-site census (comments stripped; `create_wizard_strategy` receivers)

- Before (HEAD): `admin=0 owner=7`
- After: `admin=6 owner=1` (the one remaining `ownerClient` call is the invariant arm's, by design)

Collected-arm count did not move: the wizard module is 7 `it.skipIf(!HAS_LIVE_DB)(` arms plus one plain `it(` (8 collected) before and after, and the lane's `517 collected` is the same in every run below. No `it`, no `skipIf` and no ledger line was added; no test was deleted and no assertion was loosened (the invariant arm keeps the old arm's null-data, non-null-error and `42501` assertions and adds the message, the matching-id case and the no-write check).

Static run without a database: `Tests  1 passed | 7 skipped (8)`. `npm run typecheck` exit 0 (after tasks 1 and 2). `npx eslint --no-cache` over the three edited source files printed nothing (no error, no warning).

### Lane up

```
baseline-replay: 3 migration(s) newer than the dump: 20261129090000_okx_legacy_fill_quantity.sql 20261201090000_okx_legacy_fill_fee_sign.sql 20261201150000_sanitize_user_finite_ban.sql
function-denial-probe: EXECUTE refused (42501) and the backend survived
[local-stack] up complete
```

`--assert-local-handoff`: `handoff is loopback (API_URL and DB_URL), values not printed`, exit 0. The CLAUDE.md marker query on the private lane returned the stock text `default administrative connection database` (names neither PRODUCTION nor TEST), so PROOF-01's psql writes were allowed.

### gate-unchanged (task 1, ledger still carrying seven lines)

```
[live-db-ledger] executed: 436 test(s) (436 passed, 0 failed), 81 skipped, 517 collected, across 51 file(s)
[live-db-ledger] ledger: 7 entr(y/ies) (see scripts/live-db-execution-ledger.txt)
[live-db-ledger] STALE: 7 ledger entr(y/ies) the run no longer reproduces.
exit=1
```

No `NEW:` block. The seven `arm:` lines under STALE were exactly the six wizard arms and the P916 arm, so the P916 arm passes byte-unchanged on plan 03's migration (the behavioural proof of that fix).

### Self-test and contract (task 2)

```
live-db-execution-ledger self-test OK: 21 cases, red and green both observed.
Tests  6 passed (6)   (live-db-execution-ledger.contract.test.ts)
entries=0 declared=0 ceiling=0
```

### gate-green (task 2) and gate-final (after PROOF-01)

Both identical:

```
[live-db-ledger] executed: 436 test(s) (436 passed, 0 failed), 81 skipped, 517 collected, across 51 file(s)
[live-db-ledger] ledger: 0 entr(y/ies) (see scripts/live-db-execution-ledger.txt)
[live-db-ledger] OK — the failing set is EXACTLY the ledger (0/0). Every corpus file executed; no arm outside the ledger failed; no ledger entry has gone stale.
exit=0
```

## PROOF-01

Counts: `RED_MISSING`/`GREEN_MISSING` 0; `RED_OK` 9; `GREEN_OK` 7; `restore cmp exit=0` 7. Every neuter was `cmp`-checked against its `.post` byte backup first, restored with `cp`, and `cmp`-checked silently again. The four edited files are `cmp`-identical to the `.post` backups at the end.

### L1 - the gate's NEW direction at zero, and P916's behaviour

Change: in the arm `happy path: flips draft (source=wizard, status=draft) to status=pending_review`, the seed call's receiver `admin.rpc(` became `ownerClient.rpc(` (the search text ran from the receiver line through `p_label: "finalize-happy",`). On the lane database the predecessor body `20261124120700_sanitize_user_attempt_failures.sql` was applied (`predecessor apply exit=0`; finite-ban reading `f`).

```
[live-db-ledger] executed: 436 test(s) (434 passed, 2 failed), 81 skipped, 517 collected, across 51 file(s)
[live-db-ledger] ledger: 0 entr(y/ies) (see scripts/live-db-execution-ledger.txt)
[live-db-ledger] NEW: 2 failing arm(s) the ledger does not carry.
      arm:       Migration 120 — sanitize_user hardening > P916: sanitize_user purges auth.refresh_tokens + auth.sessions and anonymizes auth.users
      arm:       finalize_wizard_strategy RPC (Migration 031 / P474) > happy path: flips draft (source=wizard, status=draft) to status=pending_review
[live-db-ledger] FAILED.
exit=1
```

No `STALE:` block. Lines recorded: `RED_OK L1` twice (the finalize arm and the P916 arm). Restore: `restore cmp exit=0`; plan 03's migration re-applied (`plan 03 migration re-apply exit=0`) and the reading `t` printed; GREEN is the final gate run above (`GREEN_OK L1`).

### L2 - the invariant arm bites on a successful call

Change: the invariant arm's `ownerClient.rpc(` became `admin.rpc(`. RED: `Tests  1 failed | 7 passed (8)`, `AssertionError: expected [ { …(2) } ] to be null`, failing test `an authenticated caller is refused create_wizard_strategy at the GRANT layer (42501 permission denied for function), whatever p_user_id names, and nothing is written`. `RED_OK L2`. `restore cmp exit=0`; wizard run `Tests  8 passed (8)`; `GREEN_OK L2`.

### L3 - the message assertion tells the GRANT layer from the body gate

Change: the message regex became `/caller role \(authenticated\) may not write wizard drafts/`. RED: `Tests  1 failed | 7 passed (8)`, `AssertionError: expected 'permission denied for function create…' to match /caller role \(authenticated\) may not…/`, same failing arm. `RED_OK L3`. `restore cmp exit=0`; `Tests  8 passed (8)`; `GREEN_OK L3`.

### F1 - RATCHET STALE

Change: `ENTRY_CEILING = 0` became `ENTRY_CEILING = 7`. RED: `Tests  1 failed | 5 passed (6)`, arm `⛔ the ledger is at or under ENTRY_CEILING, and the ceiling is not STALE`, text `RATCHET STALE: the ledger is down to 0 entr(y/ies) but ENTRY_CEILING is still 7, which re-opens 7 slot(s) the ledger already gave up.` `RED_OK F1`. `restore cmp exit=0`; `Tests  6 passed (6)`; `GREEN_OK F1`.

### F2 - the validator can fail

Change: `if (fields.length < 4) {` became `if (fields.length < 3) {`. RED: `Tests  1 failed | 5 passed (6)`, arm `every entry is well-formed and routes to the one campaign destination`. `RED_OK F2`. `restore cmp exit=0`; `Tests  6 passed (6)`; `GREEN_OK F2`.

### F3 - the empty-ledger steady state

Change: `if (ledger.declaredCount === null) {` became `if (!ledger.declaredCount) {` (0 read as missing).

```
  FAIL  GREEN: an EMPTY ledger against a run with zero failures (the steady state since Phase 249)
live-db-execution-ledger self-test FAILED: 1 of 21.
```

Self-test exit 1, and the contract arm `the gate proves it can go RED before anything trusts it going green` RED (`Tests  1 failed | 5 passed (6)`). `RED_OK F3` twice (self-test case, contract arm). `restore cmp exit=0`; self-test `OK: 21 cases`; contract `Tests  6 passed (6)`; `GREEN_OK F3`.

### F4 - shrink-only at the new ceiling

Change: one deleted wizard entry line (taken from the pre-edit ledger backup) appended and `# ENTRY_COUNT = 1`. RED: `Tests  1 failed | 5 passed (6)`, arm `⛔ the ledger is at or under ENTRY_CEILING, and the ceiling is not STALE`, text `the ledger carries 1 entr(y/ies) against ENTRY_CEILING = 0. ⛔ This ledger is SHRINK-ONLY: a new failing arm is FIXED, not ledgered.` `RED_OK F4`. `restore cmp exit=0`; `Tests  6 passed (6)`; `GREEN_OK F4`.

Extra failures beyond the named ones: none in any neuter.

## Teardown

```
[local-stack] down complete
[local-stack] SELF-TEST: surviving quantalyze containers -> 0 (measured; docker ps exited 0)
```

`--assert-teardown` exit 0; `docker ps -a` lists 0 containers. `docker system df` before the boot and after teardown: Images 13 (8.82GB), Containers 0, Local Volumes 0, Build Cache 0, unchanged; no image was removed or pruned. One orphan `api_keys`/`strategies` row pair was written to the private lane database by L2's deliberate successful call; it left with the lane.

## Deviations from Plan

None - plan executed exactly as written. (The plan's expected-count checks were all met: census `admin=6 owner=1`, `STALE 7`/`NEW 0`, 21 self-test cases, 9 `RED_OK`, 7 `GREEN_OK`, 7 `restore cmp exit=0`.)

## Known Stubs

None.

## Ship notes for the orchestrator

Pointers this plan deliberately did not touch (it may not edit TODOS.md, CHANGELOG.md, VERSION, package.json, CLAUDE.md or docs/ci-yml-notes.md):

- `DESTINATION = "[164.9-LIVEDB-LANE-EXECUTION-CENSUS]"` stays in the gate and the contract test as a class label. The ship PR adds a dated `⛔ CORRECTED` note in CLAUDE.md when that TODOS entry is deleted.
- `docs/ci-yml-notes.md` still describes the "18 arms" ledger.
- The TODOS entries `[164.9-LIVEDB-LANE-EXECUTION-CENSUS]` and `[164.4.2-WIZARD-ARMS-SEED-AS-AUTHENTICATED]` are closed by this plan together with plan 03; the ship deletes them in the same PR and names them in the CHANGELOG entry.
- The wizard module's header and the ledger's older header lineage still carry history; only the dated corrections were added.

## Self-Check: PASSED

- `src/__tests__/wizard-rpcs-live-db.test.ts`, `scripts/live-db-execution-ledger.txt`, `scripts/live-db-execution-ledger.mjs`, `src/__tests__/live-db-execution-ledger.contract.test.ts`: present, `cmp`-identical to the post-implementation backups.
- Commits `1cea3ba4a` and `fe0f9cb34`: ancestors of HEAD.
- `git diff --name-only <plan_head_before>` lists exactly the four `files_modified`.
- Lane torn down, 0 containers.
