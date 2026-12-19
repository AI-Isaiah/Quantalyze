# Phase 279: REDUMP — main stays green between a migration's merge and its baseline re-dump - Context

**Gathered:** 2026-12-09
**Status:** Ready for planning

<domain>
## Phase Boundary

Three CI and re-dump defects, all in the window around a migration's merge to `main`:

- **LEFT-03.** A merge whose migration changes a function body turns `main`'s CI red on the `sql-gate-lint` step "Baseline content-drift gate - committed baseline.sql agrees with the migration chain" (`scripts/baseline-content-drift-check.mjs`). The red lasts until the bot's baseline re-dump commit lands. The window is closed at its root, by a named, scoped verdict that still goes red on real drift.
- **OPSA-03.** A merge whose only migration is DML turns `Supabase Migrate` red. `redump-push` runs `composeAndPush` in `scripts/baseline-redump.mjs`, and `compose` refuses because `baseline.sql` is byte-equal and so is not staged (`staged-missing`).
- **OPSA-04.** A re-dump push that lands while `git push` exits non-zero is reported as "nothing was pushed", or goes red on the third attempt.

Out of scope: widening `CONTENT_DRIFT_ALLOWLIST`; editing `supabase-migrate.yml` to get a deploy out; changing what the content-drift gate compares (function bodies only).

</domain>

<attribution>
## LEFT-03 attribution (measured 2026-12-09 with `gh run view --log-failed` and `git show --name-only`)

In every red run, `sql-gate-lint` failed on the content-drift step, and `frontend` failed because of it. Each red run is the CI run of a migration merge's own push to `main`. The bot's re-dump commit landed 3 to 4 minutes later, and its CI run was green. Each run had exactly one non-allowlisted finding, and it names the function that the merge's migration created or redefined:

| CI run | merge sha | migration | finding | re-dump commit |
|---|---|---|---|---|
| 46136704495 | 416a2efb6 | 20261127220100_api_keys_insert_fence.sql | SNAPSHOT_MISSING enforce_api_keys_insert_writer_fence/0 | 1faea7aba (+6 min) |
| 46155170474 | 9a6e30391 | 20261128120000_compute_job_seed_hold.sql | SNAPSHOT_MISSING set_compute_job_seed_hold/3 | 278cafac3 (+3 min) |
| 46194005714 | 07fd2c9c1 | 20261128210000_deadleftovers_drop.sql | DRIFT first_hop_enqueue_sweep/0 | b0b33a481 (+3 min) |
| 46676075101 | dc3d3dd7c | 20261201150000_sanitize_user_finite_ban.sql | DRIFT sanitize_user/1 | 75943399a (+3 min) |
| 47567289726 | d96d15669 | 20261202160000_ops_staleness_delivery_and_episodes.sql | DRIFT ops_staleness_check/0 | d8ade055e (+4 min) |
| 47648796792 | 7b26ee804 | 20261206103400_ledger_fanout_key_ahead_releases_cap.sql | DRIFT enqueue_ledger_refresh_for_strategies/0 | 6ab299d80 (+3 min) |

**Control.** In the same window, four merges touched `supabase/migrations/` and stayed green: 364abae46, 409eb61a9, 90f5c9ceb and ab428f2a8. None of them changed a file under `supabase/schema/functions/`. 409eb61a9 changed only a rollback file. 90f5c9ceb and ab428f2a8 are DML-only, and ab428f2a8 is the OPSA-03 case.

**Cause, common to all six.** The committed `baseline.sql` is a PROD dump, and PROD cannot carry a migration until that migration has merged and applied. So at the merge sha the dump is behind the chain by construction, for every function the new migration defines. The tree at that sha is fixed. Re-ordering jobs cannot make that sha's run green, because the step reads that tree's `baseline.sql`. The finding is not drift. It is a migration the dump does not carry yet, and the tree already records which migrations the dump carries: `supabase/schema/baseline-carried-migrations.txt`, bound to the dump's bytes by its `baseline-sha256:` line.

</attribution>

<decisions>
## Implementation Decisions

### LEFT-03: the close
- The close is a named verdict, for example `awaiting-redump`, derived from the tree only. A DRIFT or SNAPSHOT_MISSING finding is classified `awaiting-redump` when the chain file's `-- source migration:` (in `supabase/schema/functions/<name>.sql`) is a migration that `baseline-carried-migrations.txt` does not list. Every `awaiting-redump` finding is printed by name with its source migration on its own line, and the run ends green with the verdict named. It never comes from an allowlist row, an event name or git history.
- Real drift still goes red. It is a finding whose source migration IS carried, or a SNAPSHOT_ONLY, an `allowlist-*` defect or UNCOMPARABLE, all as today. The verdict does not apply to a function that has a `CONTENT_DRIFT_ALLOWLIST` row (fail closed): an uncarried migration that redefines an allowlisted function stays red, as `allowlist-hash-moved`, exactly as today.
- The verdict needs proof that the dump and the marker belong together. If the marker is absent, unreadable, or bound to a different dump sha, the verdict is unavailable and the run ends in MEASURE_FAIL, not green. Reuse the marker reader in `scripts/check-baseline-currency.mjs` (`--replay-set` logic). Do not write a second parser.
- Masked drift: why a non-allowlisted, uncarried redefinition cannot hide real drift. Every re-dump commit runs this same gate in `compose`, and it must report `findings 0` against its own marker. That certifies the snapshot equals the chain at the carried frontier for every carried, non-allowlisted function. Combined with the marker's sha binding, the only body that can disagree is one a not-yet-carried migration moved. The plan states this argument in the gate's header, and a self-test arm proves a carried-source drift stays red beside an uncarried one.
- A re-dump that never lands is still red, in `Supabase Migrate`: `apply-test`, `apply`, `redump-dump` or `redump-push` fails on that merge's run. The content-drift gate does not try to time-bound the window itself. The plan states this in the gate's header as the named limit.
- This applies on every event (push and pull request), because it is a reading of the tree. A PR that adds a function-changing migration also stops going red on this step. That matches the existing rule that a stale-baseline drift red counts as green, and it ends the need for that rule for this step.
- ADDED 2026-12-09 (review round 1, WR-03): a source counts as uncarried only when its basename exists in the tree's `supabase/migrations/`. A header that names a missing or misspelled migration keeps the row a finding.
- Not widened: `CONTENT_DRIFT_ALLOWLIST` gets no rows, and `FUNCTIONS_FLOOR` and the other ratchets do not move.

### LEFT-03: consumers that read the gate's output
- `judgeDriftLine` in `scripts/baseline-redump.mjs` reads `baseline-content-drift: findings N` and requires 0. `awaiting-redump` findings are not counted in `findings N`. They go on their own `baseline-content-drift: awaiting-redump N` line, so `compose` keeps passing on a main that also holds a newer, not-yet-applied migration, while every carried function must still match. Before this phase, `compose` refused that case with "main holds a migration that has not applied to PROD yet". After it, the re-dump for migration A lands even when migration B is merged but not yet applied, and B's own re-dump follows. Pin that behaviour change in a `composeAndPush` or `judgeDriftLine` arm.
- `predecessorVerdict`'s opt-in `tolerateBaselineDrift` (`scripts/classify-changed-paths.mjs`, used by `scripts/sql-gate-subset.mjs`) stays unchanged. It reads a predecessor's red rows, and after this phase that class stops producing reds. Do not remove it in this phase; it is lineage. ⛔ CORRECTED 2026-12-09 (review round 1, WR-04): the premise above is false. After this phase the tolerated class (a migration awaiting its re-dump) produces no error row, so every DRIFT/SNAPSHOT_MISSING row the tolerance would accept is real drift. The opt-in is therefore dropped at its one call site in `scripts/sql-gate-subset.mjs`, so a predecessor that is red for real drift runs FULL (the fail-safe direction). `toleratedDriftVerdict` stays in place, uncalled. The sentence before this note is kept as lineage.
- The gate's own self-test (41 assertions today) gains arms. At minimum: an uncarried SNAPSHOT_MISSING goes green as `awaiting-redump`; an uncarried DRIFT goes green; a carried DRIFT goes red; an uncarried redefinition of an allowlisted function goes red; a marker bound to another sha is MEASURE_FAIL; and a marker that is absent is MEASURE_FAIL. Today the gate only prints `checks.length` (41) and nothing enforces it. The plan adds a declared `EXPECTED_ASSERTIONS`-style constant to `baseline-content-drift-check.mjs` whose mismatch fails the self-test, and sets it to the new measured total. The marker is loaded lazily, only when a non-allowlisted DRIFT or SNAPSHOT_MISSING row needs classifying, so the existing synthetic `checkRepo` arms in `src/__tests__/baseline-content-drift-allowlist.test.ts` (no marker, no headers) stay valid. Awaiting lines are plain stdout, never `::error`, and no new `FINDING_KINDS` id is added (a vitest pins exactly four). Also grep `src/__tests__/baseline-content-drift-allowlist.test.ts`, `src/__tests__/local-stack-lane-wiring.test.ts`, `src/__tests__/lint-migration-role-switch.test.ts` and `src/__tests__/contracts/ci-docs-path-filter.contract.test.ts` for output-shape pins.

### OPSA-03: DML-only merge
- When the new dump is byte-equal to the committed `baseline.sql` and only the carried-migrations marker moves, `compose` writes a marker-only commit. It does not end on a no-op, because a no-op leaves the marker behind and the local-stack lane keeps replaying the migration (the TODOS entry names this). Research (279-RESEARCH.md) measured that the shared-TEST restore path (`check-baseline-currency.mjs` default mode, `restore-test-from-baseline.sh`) never reads the marker: it compares git commit epochs of `baseline.sql` against `supabase/migrations`. So its `baseline-stale` refusal after a DML-only merge is pre-existing, is manual-dispatch only, is not closed by a marker-only commit, and is out of scope. The plan records this in its SUMMARY as a known limit. The local-stack lane is the one reason for marker-only.
- The marker-only commit stages the marker, VERSION, package.json, CHANGELOG.md and BASELINE.md as the gates need. It never stages `baseline.sql`. `STAGED_PATHS` / `judgeStagedSet` get a named marker-only variant; they do not drop the six-path rule for the full re-dump.
- Its commit title, CHANGELOG entry and BASELINE.md section say what it is: the carried-migrations marker advanced for a data-only migration, with the dump byte-equal. They never say "baseline re-dump". It still passes the skip-token judge and the version-bump mirror.
- The fix stays inside `scripts/baseline-redump.mjs`. `supabase-migrate.yml` is not edited (`redump-push` already runs when `redump-dump` reports `changed == 'true'`).
- Gate: a `composeAndPush` arm with an unchanged `baseline.sql` and a moved marker ends green and prints the marker-only verdict by name. It is RED on today's code (`staged-missing`).

### OPSA-04: push landed, exit non-zero
- After a non-zero push, `composeAndPush` fetches main's tip, and if the tip equals the run's own HEAD (the commit it just composed), it reports pushed (`pushed=true`, the attempt number, a line naming the non-zero exit). It checks this before the existing `fresh === base` (not a race) and moved/retry checks.
- Gate: a self-test arm whose push seam runs the real push and then returns status 1. It is RED on today's code and GREEN after the fix. `EXPECTED_ASSERTIONS` grows by exactly one for this arm.

### Assertion counts (say each plan's expected final number)
- `EXPECTED_ASSERTIONS` in `scripts/baseline-redump.mjs` is 201 today. OPSA-04 adds exactly one, as criterion 3 says. OPSA-03 and the LEFT-03 `judgeDriftLine` arms add their own. Each plan states its expected final value, and the SUMMARY records the measured one. A verifier must not read "grows by one" as the total.

### Plan shape
- OPSA-03 and OPSA-04 both edit `composeAndPush` and the same counter, so they go in ONE plan or in serial waves, never in parallel worktrees.
- LEFT-03 (`baseline-content-drift-check.mjs`) shares the `judgeDriftLine` seam with the re-dump plan. So either LEFT-03 runs in an earlier wave and the re-dump plan owns the `judgeDriftLine` change, or one plan owns both. No two parallel plans edit `scripts/baseline-redump.mjs`.

### Proof (PROOF-01 V-2)
- Every gate this phase relies on goes RED on pre-fix code or a neutered copy, with its named arm first. It is then restored from a byte backup (`cp` back, then `cmp`) and goes GREEN. Each SUMMARY records the neuter edit, the command, the RED line and the GREEN line verbatim. Never `git checkout`, `git restore` or `git stash` on uncommitted work.

### Ship and records
- This phase changes CI gates and the re-dump script only. It adds no migration, so no migration-reviewer or rls-policy-auditor pass is needed.
- The two TODOS entries this phase closes, `[259-REDUMP-DATA-ONLY-RED]` and `[258-PUSH-LANDED-MISREPORT]`, are deleted in the ship PR and named in its CHANGELOG entry. LEFT-03 has no TODOS entry.

### Decided autonomously
- [LEFT-03] Q: "Close by ordering or by a named, scoped verdict?" → Selected: "A named verdict derived from the carried-migrations marker; ordering cannot change the merge sha's own tree" — a verdict in one script is a code change, undone by a revert.
- [LEFT-03] Q: "Should the verdict apply to allowlisted functions?" → Selected: "No, fail closed: they stay red as allowlist-hash-moved" — narrowing or widening it later is a one-line predicate change.
- [LEFT-03] Q: "Push only, or every event?" → Selected: "Every event, because it is a reading of the tree" — an event guard can be added later in the gate if needed.
- [LEFT-03] Q: "Count awaiting-redump in findings N?" → Selected: "No, print a separate awaiting-redump N line" — the output line set is pinned by self-tests, so changing it is local.
- [OPSA-03] Q: "Marker-only commit or a named no-op?" → Selected: "Marker-only commit, so the lane stops replaying the DML migration" — the compose branch can switch to a no-op later without touching any workflow.
- [OPSA-04] Q: "Where does the own-HEAD check sit?" → Selected: "Before the fresh===base and moved checks" — it is a single comparison in composeAndPush.

### Claude's Discretion
- Exact verdict and line names, the marker-only commit title wording, and the self-test arm layout, within the constraints above.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `scripts/sql-body-normalize.mjs` `diffFunctionBodies()` is the single shared normalizer. The gate imports it; no second normalizer.
- `scripts/check-baseline-currency.mjs --replay-set` reads and sha-binds `baseline-carried-migrations.txt` (marker-unreadable, marker-sha-absent, marker-sha-mismatch).
- `supabase/schema/functions/*.sql` each carry a `-- source migration: <basename>` header written by `scripts/dump-sql-functions.ts`.
- `scripts/baseline-redump.mjs`: `markerBasenames`, `judgeStagedSet`, `STAGED_PATHS`, `composeChangelogEntry`, `composeCommitTitle`, `rewriteBaselineMd`, `judgeDriftLine`, `fetchMainTip`, `pushToMain`, and the 4f `composeAndPush` self-test harness with its real-push arm.

### Established Patterns
- Self-tests with a declared assertion count that fails when it shrinks (`EXPECTED_ASSERTIONS`, the content-drift gate's assertion count).
- Output carries names, counts and hashes only, never body text (public repo).
- MEASURE_FAIL uses `::error::` with no `file=` field.

### Integration Points
- `.github/workflows/ci.yml` `sql-gate-lint`: content-drift self-test, then the corpus step (both run verbatim).
- `.github/workflows/supabase-migrate.yml` `redump-push` runs `node scripts/baseline-redump.mjs --self-test`, then `--compose-and-push`. Not edited by this phase.
- `compose` runs `node scripts/baseline-content-drift-check.mjs --self-test` and the corpus run, and reads `findings N` and `functions compared`.

</code_context>

<specifics>
## Specific Ideas

- The ROADMAP's criterion 1 says that widening `CONTENT_DRIFT_ALLOWLIST`, or turning a real drift green, is not a close. The self-test arm "carried-source DRIFT stays red" is the proof of the second half.

</specifics>

<deferred>
## Deferred Ideas

- A pure SNAPSHOT extra (a function that an uncarried migration drops, which the dump still carries) is not a finding today, and stays out of scope.
- Retiring `tolerateBaselineDrift` once this class has stopped producing reds is a later cleanup, not this phase.

</deferred>
