---
phase: 294-keyremoval
plan: 08
subsystem: testing
tags: [sql-gate, mutation-runner, census, ci-anti-skip, floors, pre-open-checks]

requires:
  - phase: 294-keyremoval plans 01-07
    provides: the two new gate files, the re-based gates, the migration 20261221120000 and its rollback, the snapshots and ratchets
provides:
  - "FILES_FLOOR 109 -> 111 and ARMS_FLOOR 1269 -> 1364 taken from ONE full mutation run (exit 0, WAIVED_CEILING 0)"
  - "every mutation-side census pin (parser, lint, floors, gate-family) moved, each seen RED at its old value"
  - "ci.yml sql-tests SENTINEL_FLOOR 45 -> 47, ARMS_FLOOR 717 -> 811, two derivation rows, dated Re-measured paragraph, drift-check-scripts pin"
  - "a dated lineage paragraph in docs/sql-gate-lineage.md"
  - "a byte-faithful rollback ACL (DELETE on api_keys re-granted to authenticated AND anon)"
  - "the PR1 ready-to-open block for the orchestrator"
affects: [294-09, 294-12]

key-files:
  created: []
  modified:
    - scripts/mutation-floors.mjs
    - src/__tests__/mutation-runner-floors.test.ts
    - src/__tests__/mutation-annotation-parser.test.ts
    - src/__tests__/lint-sql-gates.test.ts
    - src/__tests__/gate-family-meta.test.ts
    - src/__tests__/drift-check-scripts.test.ts
    - .github/workflows/ci.yml
    - docs/sql-gate-lineage.md
    - supabase/migrations/down/20261221120000-rollback.sql

key-decisions:
  - "Floors were set only from the printed lines of ONE full node scripts/mutation-runner/run.mjs run on the merged tree (origin/main c4b74f1c8 plus plans 01-07): files 111/138, arms 1364/1364/0, biting 1364, lane-invocations 1364."
  - "The measured run executed BEFORE the floors moved (floors then 109/1269, below the corpus, so the run could not be gated by the new values). The runner compares with strict less-than (annotatedFiles < filesFloor, bitingArms < armsFloor), so equality at the measured value passes; the CI run on the PR head is the first run under the moved floors."
  - "scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql (plan 03's recorded deviation) is a PR1 file the plan's diff allowlist did not list; treated as PR1 (a lane fixture, no app reader), allowlist amended in the ready-to-open block."

requirements-completed: ["KEY-01", "KEY-02", "KEY-03"]

duration: ~2h20m (dominated by one ~65 min full mutation run on a loaded shared machine)
completed: 2026-12-21
status: complete

actuals:
  tokens: 27000
  tasks: 3
  commits: 8
plan_head_before: c5ed76adb689c5b978714f720d5c30f4bc34dd63
plan_head_after: 0f46ff7ae06b37fdf2b46c2aec43f481fd15540d
commits: 8
---

# Phase 294 Plan 08: census, ci.yml floors and PR1 pre-open checks Summary

**Every census the two new key-lifecycle gates move was set from ONE exit-0 full mutation run (FILES_FLOOR 109 -> 111, ARMS_FLOOR 1269 -> 1364, sql-tests SENTINEL_FLOOR 45 -> 47 and ARMS_FLOOR 717 -> 811), each pin seen RED at its old value first, and PR1 is ready for migration-reviewer and rls-policy-auditor.**

`commits: 8` is `git rev-list --count c5ed76adb..0f46ff7ae` and it includes the four origin/main commits pulled in by the merge. This plan's own commits are four: `1f10a4f1e`, `718718d2a` (merge), `7eaf2c1c0`, `0f46ff7ae`; the SUMMARY commit follows them.

## Base

- `git fetch -q origin`; origin/main = `c4b74f1c89f960445b8dc38b2b8e10861db7f835` (4 commits ahead of the branch: Phase 300 OUTOFWINDOW, Phase 301 UTAMARK probe, two records commits; none touches a migration, gate, floor, census, ci.yml or schema file).
- Merged with `git merge origin/main` (no rebase, no stash): `718718d2a`.
- Newest migration stamp on origin/main: `20261220150000`. PR1's stamp `20261221120000` is above it. No collision.
- PROD ledger tip: NOT read. The Supabase MCP tools were not available to this agent and the CLI is linked to PROD (forbidden here). Bound taken from origin/main. **This is the orchestrator's pre-merge check** (see the ready-to-open block).

## Rollback ACL (orchestrator note, plan 07 deviation 4)

`supabase/migrations/down/20261221120000-rollback.sql` now has `GRANT DELETE ON public.api_keys TO authenticated, anon;` in one statement, with the header comments rewritten to say anon is re-granted for a byte-faithful rollback (commit `1f10a4f1e`). The lane was free (`docker ps | grep supabase_` empty before and after), so plan 07's lane-one check was re-run on `scripts/local-stack/run.sh up` (loopback DSN asserted):

```
before: authenticated=false anon=false
rollback 20261221120000: the shipped function shapes, ACLs and api_keys columns are back.   COMMIT
after: authenticated=true anon=true service_role=true deleted_at col=0
teardown: run.sh down -> "down complete"; --assert-teardown -> "surviving quantalyze containers -> 0"; docker ps -q -> 0
```

Plan 07's lane two (the tombstone refusal) was not re-run: the guard it exercises is untouched.

## Task 1 (tracer): the mutation-side censuses

### RED at the old values (nothing edited yet, merged tree)

`npx vitest run` over lint-sql-gates, mutation-annotation-parser, mutation-runner-floors, gate-family-meta: 3 files failed, 8 tests failed:

```
lint-sql-gates:            expected 'lint-sql-gates: scanned 138 file(s); …' to match /scanned 136 file/
mutation-annotation-parser: expected 1364 to be 1269   (armsSeen)
                            expected 1422 to be 1372   (needles.length; stepsSeen read the same later)
                            expected 138 to be 136     (filesTotal, two assertions)
mutation-runner-floors:     expected 1364 to be 1269   (totalAnchored)
                            RATCHET STALE: 111 of 138 gate files are now annotated but FILES_FLOOR is still 109.
                            The corpus declares 1364 twin(s) of which 0 are waivers, so a green run bites 1364. ARMS_FLOOR is 1269.
```

The assertions behind the first failure of each test (filesAnnotated 111 vs 109, the 111-entry by-name list, the synthetic FULL/SUBSET logs, the two `KNOWN_THRESHOLD_SITES` keys, `stepsSeen` 1422 vs 1372) were each seen RED in the second and third passes before being set (`expected 111 to be 109`, `expected [ …(111) ] to have a length of 109 but got 111`, `scope: FULL 109/109 annotated files` mismatches in 24 log-literal tests, `a threshold site not in KNOWN_THRESHOLD_SITES ... FILES_FLOOR=111, ARMS_FLOOR=1364`, `expected 1422 to be 1372`).

### The ONE full run (exit 0, nice -n 19, tree clean, on the merged tree)

`node scripts/mutation-runner/run.mjs` printed (full output kept in the scratchpad at `/private/tmp/claude-501/s/552213121432/scratchpad/full-run-294-08.keep.txt`):

```
scope: FULL 111/111 annotated files
lane-concurrency: 4   (gate files in flight at once: min(cap 4, availableParallelism 10) unless overridden; ...)
coverage: files 111/138
unreachable: 27 file(s) raise outside the runner's identity idiom — ...
lane-blocked: 0 file(s) probe pg_extension for pg_cron and are not yet annotated — (none; ...)
lane-probe: pg_cron AVAILABLE — lane-blocked class is empty, as a hosting lane requires
arms: 1364/1364/0   (executed/annotated/waived)
biting: 1364   (executed arms that reddened their OWN arm first — the quantity ARMS_FLOOR bounds)
lane-invocations: 1364   (arm lanes actually spawned — ...; plus 111 baseline / 111 restore leg(s))
  file test_key_lifecycle_recompute.sql: sections 38 / judged 38 / annotated 38 / waived 0 / biting 38
  file test_key_lifecycle_tombstone.sql: sections 56 / judged 56 / annotated 56 / waived 0 / biting 56
  file test_api_keys_account_identity.sql: sections 46 / judged 46 / annotated 46 / waived 0 / biting 46
per-arm lane time: mean 10.7s over 1364 arm run(s)
✅ No defects. Every annotated arm bit its own arm first.
EXIT=0
```

`node scripts/lint-sql-gates.mjs`: `lint-sql-gates: scanned 138 file(s); 0 finding(s), 0 measure-fail(s), 0 allowlist error(s).`
`node scripts/mutation-runner/run.mjs --parse-only`: `coverage: files 111/138`, `arms: 0/1364/0`, `No static defects`.

Delta against origin/main by `--parse-only` row diff: the only per-file twin counts that moved are recompute +38 (new), tombstone +56 (new), account_identity 45 -> 46. 1269 + 95 = 1364. No other re-based gate changed its annotated count.

### Set

- `scripts/mutation-floors.mjs`: `FILES_FLOOR = 111`, `ARMS_FLOOR = 1364`, each with a dated 294 RAISED + MEASURED comment; `WAIVED_CEILING = 0` unchanged.
- Parser, lint, floors-test pins, the by-name annotated list (both new files added), synthetic log literals (111 files, 1364 arms, biting, lane-invocations, 111 baseline/restore legs, two new per-file rows, account_identity row 46, `mean 10.7s`), and the two `KNOWN_THRESHOLD_SITES` keys, each with a dated CURRENCY comment.

Green after: `4 passed (4) files, 336 passed (336) tests`. Commit `7eaf2c1c0`.

## Task 2: the sql-tests sentinel floors

RED at the old values (`contracts/ci-anti-skip-gate.contract.test.ts`): `expected 47 to be 45` and `the set of files declaring an 'ALL N ARMS EXECUTED' sentinel no longer matches ci.yml's derivation table ... expected [ …(47) ] to deeply equal [ …(45) ]`. Derived with `grep -a -o -m1 'ALL [0-9]* ARMS EXECUTED'` over `supabase/tests`: 47 sentinel files, sum 811 (717 + 38 + 56; no existing sentinel moved).

Set in `.github/workflows/ci.yml`: `SENTINEL_FLOOR=47`, `ARMS_FLOOR=811` (sum comment `... + 19 + 56 + 38`), table rows `test_key_lifecycle_tombstone.sql 56` and `test_key_lifecycle_recompute.sql 38` inside the contiguous block, and a dated "Re-measured 2026-12-21" paragraph above it. Then the contract test read GREEN and `drift-check-scripts.test.ts` read RED as designed (`ci.yml still declares SENTINEL_FLOOR=45 and ARMS_FLOOR=717 at HEAD`: `expected 1 to be +0`), and the pin moved to 47/811 with a CURRENCY note. `gate-family-meta.test.ts` does not pin these (no deviation). `docs/sql-gate-lineage.md` gained a dated paragraph naming both gates, the migration, the arm counts and Task 1's printed figures, ending that it is history, not a live constant.

Green after: `ci-anti-skip-gate.contract + drift-check-scripts + gate-family-meta: 3 files, 1057 tests passed`. `grep -ac 'test_key_lifecycle_' .github/workflows/ci.yml` prints `4` (>= 2). Commit `0f46ff7ae`.

## Task 3: pre-open checks (no files; readings)

| Check | Result |
| --- | --- |
| lint-app-guc self-test / corpus | `self-test OK: 4 finding kinds`; `app-guc: findings 0` |
| lint-sql-gates | `0 finding(s), 0 measure-fail(s), 0 allowlist error(s)` (scanned 138) |
| lint-migration-data-dependence | `83 refusal(s), 83 allowlisted, 0 NEW.` |
| lint-migration-role-switch | `0 refusal(s).` |
| `npm run schema:functions:check` | current (no drift) |
| baseline-content-drift | `baseline-content-drift: findings 0` |
| `npm run typecheck` | `EXIT=0` |
| `npm run lint` | `EXIT=0` (planning hygiene rules OK) |
| Wider vitest set (11 files/dirs from the plan) | first pass: 29 failures, ALL `Test timed out` / spawnSync ETIMEDOUT because tsc and eslint ran concurrently on a shared machine at load ~14. Re-run alone with `--testTimeout=120000` on the 10 files that failed: 9 files green, 826 passed; 1 failed: `ci-apt-bounded R4: scripts/ci-apt.sh --self-test exits 0` hit the test's own 55 s spawn bound. Run directly, `bash scripts/ci-apt.sh --self-test` prints `ci-apt self-test OK` (68 s wall on this loaded machine). Branch does not touch `scripts/ci-apt.sh`. Load-dependent, local-only; CI runs it unloaded. |
| Newest stamp | `origin/main newest=20261220150000 pr1=20261221120000` (PR1 above) |
| PR1-only diff | see below |
| PROD ledger tip | not read (MCP unavailable here; CLI link is PROD and forbidden) |

### PR1-only diff allowlist result

`git diff --name-only origin/main...HEAD`: 38 non-`.planning` files, 29 under `.planning/`. Against the plan's allowlist regex: **one file outside it**, `scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql`, added by plan 03 (commit `a4a721264`, recorded in `294-03-SUMMARY.md` as a deviation: the lane fixture that reproduces PROD's client ACL on `api_keys`, needed by a gate that acts as a signed-in owner). It is a SQL-lane fixture, not an app reader. Nothing matches `database.types`, `src/app`, `src/components` or `src/lib`. The plan's T-294-25 mitigation (no app reader, no `database.types.ts` in PR1) holds. **Amend the allowlist with that fixture path**, which the ready-to-open block does.

## Deviations from Plan

**1. [Rule 1 - Bug, plan 07 follow-up] Rollback ACL byte-faithful.** Found during: orchestrator note (plan 07 deviation 4). Fix: one GRANT line to `authenticated, anon`, header comments rewritten. Verified on the lane (above). Commit `1f10a4f1e`.

**2. [Rule 3 - Blocking] Allowlist miss for the pg-lane fixture 49.** Found during: Task 3 diff check. Plan 03's recorded fixture, correct to ship in PR1. No code change; the diff-check command's regex needs `scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants\.sql` added.

**3. [Decision] No second full run after the floors moved.** A second ~65 min run on the same SQL bytes would only re-prove equality at the floor (the runner compares with `<`). The first run is the measurement the floors are taken from, as CLAUDE.md requires; CI's `sql-mutation` job is the first run under the moved floors. If the orchestrator wants it before opening, it is `nice -n 19 node scripts/mutation-runner/run.mjs` on a still tree.

**4. [Process] Wide-suite concurrency.** Running tsc and eslint at the same time as the wide vitest set caused 29 timeouts; re-run alone fixed 28, the 29th (ci-apt R4) is a wall-clock bound that this loaded laptop exceeds (see table).

**Total deviations:** 4 (1 bug follow-up, 1 blocking allowlist miss, 2 recorded decisions/observations). **Impact:** none on the contract.

## Authentication Gates

None.

## Known Stubs

None.

## Threat Flags

None. This plan changes floors, pins, ci.yml sentinel counts, a lineage doc and one rollback GRANT line (a manual file off the auto-apply path).

## Ready to open (PR1) — for the orchestrator

**Head:** branch `phase-294-keyremoval` at the SUMMARY commit, merged with origin/main `c4b74f1c8`. Not pushed, no PR opened, no CHANGELOG/VERSION edit by this plan.

**Stamp:** `20261221120000_key_lifecycle_tombstone.sql`. origin/main newest = `20261220150000`. **PROD ledger tip: not read here** — before merging, read it through the Supabase MCP (marker query first: `SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname = current_database();`) and confirm the stamp is above it. If PROD or origin/main now holds a stamp at or above `20261221120000`, route back (rename migration + rollback, every `RED-UNDER-SETUP` / `edit` twin `file`, snapshots via `npm run schema:functions`, re-run plans 01-07 verifies).

**PR1 files (everything outside `.planning/`):**
- `supabase/migrations/20261221120000_key_lifecycle_tombstone.sql`, `supabase/migrations/down/20261221120000-rollback.sql`
- 13 snapshots under `supabase/schema/functions/` (source migration `20261221120000`)
- Gates: new `supabase/tests/test_key_lifecycle_recompute.sql` (38 arms), `test_key_lifecycle_tombstone.sql` (56 arms); re-based `test_api_keys_exchange_not_user_writable.sql`, `test_api_keys_account_identity.sql` (+1 arm), `test_cleanup_orphaned_api_keys_sweep.sql`, `test_api_key_flow_prices.sql`, `test_api_key_nav_marks.sql`, `test_mt5_server_clock_readings.sql`, `test_api_key_delete_atomicity.sql`; lane fixture `scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants.sql`
- Census and pins: `scripts/mutation-floors.mjs`, `scripts/dump-sql-functions.ts` (five snapshot-only `NAME_SET_RATCHET` rows), `scripts/baseline-content-drift-check.mjs` (`COMPARED_FLOOR` 155 -> 160), `.github/workflows/ci.yml`, `docs/sql-gate-lineage.md`, and the TS pins `delete-allocator-api-key-rpc`, `oneaccountonce-delete-sql-exec`, `holdings-history-reader-census`, `audit-coverage`, `legacyretire-runbook-forms`, `strategies-published-sole-writer-guard`, `mutation-runner-floors`, `mutation-annotation-parser`, `lint-sql-gates`, `gate-family-meta`, `drift-check-scripts`
- Allowlist amendment for the diff check: add `scripts/pg-lane/fixtures/49-fixture-api-keys-client-grants\.sql`.

**CHANGELOG text the ship must carry** (this repo's vocabulary; every PR1 commit must map to a bullet; the ship's CHANGELOG, VERSION and package.json are the orchestrator's):
- `### Added`: the tombstone delete (`delete_allocator_api_key` keeps the row, wipes the five credential columns, sets `deleted_at`; history stays); the lifecycle recompute (disconnect, delete and reconnect each enqueue the owner's allocator compose in the same transaction through one private helper that folds, reuses a sole failed_retry row, and never refuses); `reconnected_at`; the owner-scoped recompute status read; two gates, `test_key_lifecycle_recompute.sql` (38 arms) and `test_key_lifecycle_tombstone.sql` (56 arms), with floors `FILES_FLOOR` 109 -> 111, `ARMS_FLOOR` 1269 -> 1364, `SENTINEL_FLOOR` 45 -> 47, sql-tests `ARMS_FLOOR` 717 -> 811.
- `### Changed`: the strategy-linked refusal (a key a strategy still references is refused with `23503`, `KEY_LINKED_TO_STRATEGY`); `REVOKE DELETE ON public.api_keys FROM authenticated, anon` (root cause: a direct REST DELETE skipped the tombstone and the refusal; the two compensating deletes run on the service client); the two sweeps (the draft route's `delete_api_key_if_unreferenced` and the cron's `cleanup_abandoned_wizard_drafts`) tombstone a key that has history instead of erasing it, and still hard-delete a key with none; `sanitize_user` deletes the subject's holdings before their keys (D-02-1) so account erasure still works; reconnect of a tombstone is refused with `KEY_DELETED` (55000); disconnect takes an optional history-inclusion argument (DROP + CREATE, one overload).
- `### Tests`: 13 snapshots regenerated, five snapshot-only ratchet rows (cleared by the post-apply re-dump), `COMPARED_FLOOR` 155 -> 160, eight derived VAC-04 acknowledgements, the manual rollback proven on the local stack.
- `### Notes` (name the INTERIM WINDOW, until PR2 and PR3 are live): the shipped delete dialog's history-removal copy and its holdings checkbox become untrue (a delete now keeps history); a tombstone reappears in the Disconnected section with a `Reconnect` button that answers the generic "Reconnect failed" line (55000 is unmapped by the shipped UI); a deleted key stays on the manager's key list as an ordinary card until PR2 filters it, and its Update-password path then errors; the KEY-03 refusal reads as the old holdings sentence until PR3; there is no pending-recompute note until PR3; `database.types.ts` is unchanged (stale `api_key_encrypted: string` is harmless, no reader selects it back).
- `### Notes` (P-12 reading for the founder, CONTEXT [P-12, A7]): no valuation, conversion or annualisation rule moves and nothing is backfilled; an MT5 owner's own removal now recomputes their book through unchanged code, and an MT5 reconnect runs the key derive on demand instead of waiting for the nightly. The phase agent reads this as outside P-12 (155.2 freeze). **The coordinator confirms with the founder before the merge.**

**Phase-agent decisions to surface to the coordinator (plain sentences):**
1. `REVOKE DELETE ON public.api_keys FROM authenticated, anon`: chosen because a direct REST DELETE would skip the tombstone and the strategy-linked refusal; no browser code deletes `api_keys`. The rollback re-grants both roles in one statement.
2. A sweep tombstone enqueues no compose: the cron has no caller identity, KEY-01's contract is the three user lifecycle RPCs, and the 00:40 UTC recompute reads the departure. Reversible by a later migration; pinned by `KD-SWEEP-NO-ENQUEUE`.
3. The pending-note's done-signal is a lifecycle watermark (the compose records the newest lifecycle stamp it read; the note shows while the change's stamp is later), which replaces the bare-`computed_at` mechanism sentence in UI-SPEC S8.4 (CONTEXT [C3, OQ-2]); PR3 builds to it.
4. `LIFECYCLE_RECOMPUTE_RACED` is raised as SQLSTATE `40001` (serialization failure) after one retry of a queue race, rather than refusing the lifecycle action.

**Post-apply (pre-authorized re-dump PR):** after `apply` shows the stamp in PROD's ledger, open and merge on green the re-dump PR that (a) deletes the five snapshot-only `NAME_SET_RATCHET` rows it clears in `scripts/dump-sql-functions.ts` (`_enqueue_lifecycle_recompute`, `_tombstone_api_key`, `_api_key_feeds_strategy`, `_api_key_has_history`, `get_allocator_recompute_state`) and (b) regenerates `supabase/schema/baseline-carried-migrations.txt` in the SAME commit (`supabase/schema/BASELINE.md`, `## Regenerating`).

**Ordering:** PR2 merges only after the PROD apply of PR1 (it adds `deleted_at` to the owner-scoped projection; the column GRANT ships in PR1, the reader in PR2, otherwise 42501 on every user-scoped `api_keys` select).

**Reminders for the shipper:** (1) no commit message or PR body may carry the CI skip trailer, not even to deny it; after the push count workflow runs bound to the head SHA (`gh api "repos/AI-Isaiah/Quantalyze/actions/runs?head_sha=<sha>" -q '.workflow_runs | length'`) and expect the full check set, not just two Vercel checks; (2) PROD auto-applies once `apply-test` succeeds, so migration-reviewer (it also settles the no-explicit-`BEGIN`/`COMMIT` transaction-shape choice recorded in 294-01-PLAN.md) and rls-policy-auditor must both be clean, plus the phase code review, BEFORE the merge; any fix to the migration or a gate re-runs the verifies of plans 01-08; (3) a still-unrun local-only check: a full `sql-mutation` run under the moved floors (see Deviation 3).

The orchestrator then appends, each on its own line:
- `REVIEW: migration-reviewer clean`
- `REVIEW: rls-policy-auditor clean`
- `PR-1: #<number>`
- `PROD-APPLY: <stamp> <ISO date>`

## Self-Check: PASSED

- Created/modified files exist; `294-08-SUMMARY.md` is this file.
- Commits `1f10a4f1e`, `718718d2a`, `7eaf2c1c0`, `0f46ff7ae` are ancestors of HEAD (`git merge-base --is-ancestor`).
- STATE.md and ROADMAP.md not modified; CHANGELOG.md, VERSION and package.json not touched; `git status --short` clean before this file; no stack containers left running.
- Acceptance: Task 1 pastes the RED lines, the full run's `scope/coverage/arms/biting/lane-invocations`, the lint scanned line and the merged sha; every changed census value equals a printed figure. Task 2 pastes the RED lines and values; `grep -ac 'test_key_lifecycle_' .github/workflows/ci.yml` = 4. Task 3 carries the ready-to-open block, each verify's tail, the interim window, the P-12 reading and the four decisions. The PROD ledger tip is the one item NOT measured here.

## Orchestrator record (2026-12-21, after the PR-1 merge)

REVIEW: migration-reviewer clean
REVIEW: rls-policy-auditor clean
PR-1: #1563
PROD-APPLY: 20261221120000 2026-12-21

PR-1 merged as `65c49ca2f` (v0.133.162.14). Supabase Migrate run 50860657535: apply-test, apply and redump all success. The coordinator read PROD afterwards: the marker query says PRODUCTION, the ledger tip is `20261221120000`, neither authenticated nor anon holds DELETE on api_keys, and there is one `delete_allocator_api_key` overload. The re-dump is on main as `90cd312ce` (v0.133.162.15). The full `sql-mutation` run under the moved floors ran in CI on the PR-1 head `ab227c09` (`arms: 1378/1378/0`, `biting: 1378`, `No defects`), which closes reminder (3).
