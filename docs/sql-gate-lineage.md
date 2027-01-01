# SQL gate integrity — dated lineage (Phases 164.3 → 164.7)

Moved out of `CLAUDE.md` on 2026-09-08. **This file is HISTORY, not instructions.**

`CLAUDE.md` was carrying ~300 lines of dated `CURRENCY` paragraphs — 69% of the file, about
5,500 tokens loaded into every session — of which all but the last were superseded by
construction: each one says some version of *"every paragraph above stays as dated lineage;
this one is the current reading."*

⛔ **Every arm count, file count and run id below is a DATED READING, not a live constant.**
The live values are `export const FILES_FLOOR`, `export const ARMS_FLOOR` and
`export const WAIVED_CEILING` in `scripts/mutation-floors.mjs` (moved there from
`scripts/mutation-runner/run.mjs` on 2026-10-03, Phase 164.9.6 D-10). Read them by SYMBOL.

The `CORRECTION 2026-09-07` paragraph in here is the worked example of why: the prose said
`ARMS_FLOOR` 369 → 380 while the shipped constant was 384. The prose and the constant had
already diverged, inside the very file that warns against restating numbers in prose. That is
the argument for this split, in its own words.

Nothing here was deleted; it is also all in git history.

---

⚠️ `sql-mutation` and `sql-gate-lint` were first observed green on ubuntu on
2026-09-02 (workflow_dispatch run 33620169220 at 89cbef8b, self-test 12/12,
`arms: 30/30/0`, tallies agree — closes `.planning/WINDOWS.md` entry 28);
`plan-anchor-verify` was skipped in that run. ⚠️ CURRENCY 2026-09-03: that
`30/30/0` is the run-33620169220 quote and stays as lineage; so do plan 02's
`45/45/0`, plan 04's `86/86/0`, plan 05's `134/134/0` and plan 06's `163/163/0`
(the last two both confirmed on ubuntu — run 33785233457 at PR #735 head
`f0d19bf7`, 232 s, and run 33794810067 at PR #736 head `ba6fe1e2`, 278 s).
Plan 07's `189/189/0` at `files 17/71` also stays as lineage — and so does its
ubuntu wall clock, run 33804312706 at PR #737 head `4a9f33da`, **458 s**, which
is the one run that reported `per-arm lane time: mean 1.7s` where every other
ubuntu run and every local run measured 1.0 s. Plan 08's `219/219/0` at
`files 23/71` stays as lineage too. ⚠️ CURRENCY 2026-09-04: Phase 164.4 plan 09
then annotated five NEW gate files — the wizard-session tenant-scope index, the
wizard composite fence, the weight-snapshot seed SECDEF trigger, the
csv-finalize auth guard and the resync-retry single-job substrate —
5 + 5 + 4 + 3 + 3 = 20 sections, so the measured corpus is now
`coverage: files 28/71`, `arms: 239/239/0`, `biting: 239`,
`lane-invocations: 239`, tallies agree, `FILES_FLOOR` is pinned at 28 and
`ARMS_FLOOR` at 239, with `pending: 12` idiom files still to go. That batch was
REDUCED from the six files it planned: `test_compute_jobs_error_kind_copy_parity
.sql` is un-baselineable until the pg-lane can host pg_cron, and the founder
chose to retire `[REDUNDER-PGCRON]` by putting pg_cron ON the lane as its own
plan rather than work around it — so that file stays in `pending:` alongside the
four already-deferred ones.
⚠️ CURRENCY 2026-09-04: plan 10 then annotated the LAST FOUR non-mixed idiom
files — the allocator pre-terminus equity flag, the enqueue_compute_job
non-terminal dedupe, the metrics_json_by_basis write shape and the
set_compute_job_progress claim fence — 2 + 2 + 2 + 2 = 8 sections, so the
measured corpus is now `coverage: files 32/71`, `arms: 247/247/0`,
`biting: 247`, `lane-invocations: 247`, tallies agree, `FILES_FLOOR` is pinned
at 32 and `ARMS_FLOOR` at 247, with `pending: 8` idiom files still to go: the
SEVEN ⚠️ mixed files plan 11 takes, plus the pg_cron-deferred one above.
⚠️ The phase's end state is therefore `files 39/71`, NOT the `40/71` of SCOPE
AMENDMENT #2 — that amendment predates plan 09's deferral. Note also that
`lane-blocked:` still names only FOUR files: the deferred fifth is blocked by a
migration in its APPLY LIST rather than by its own text, which `gateNeedsPgCron`
cannot see (TODOS `[REDUNDER-LANEBLOCKED-BLIND]`), so it is reported under
`pending:` and is pinned there as a tripwire.
⚠️ CURRENCY 2026-09-04: plan 11 then annotated the SEVEN ⚠️ mixed files — the
api_keys exchange lock, the strategy-keys publish-integrity delete guard, the
api_keys client-INSERT revoke, the sync-status protected marked refresh, the
wizard-draft update guard, the profiles privileged-column lock and the
wizard-session idempotency fence — 4 + 4 + 3 + 1 + 1 + 1 + 1 = 15 sections, so
the measured corpus is `coverage: files 39/71`, `arms: 262/262/0`,
`biting: 262`, `lane-invocations: 262`, tallies agree, `FILES_FLOOR` pinned at
39 and `ARMS_FLOOR` at 262, with **`pending: 1`** — exactly
`test_compute_jobs_error_kind_copy_parity.sql`, owed to Phase 164.4.1
PGCRON-LANE. That is Phase 164.4's END STATE on today's lane: every idiom gate
file the pg-lane can reach is annotated and proven, and the 32 files outside it
are printed by name on every run (27 `unreachable:` + 4 `lane-blocked:` +
that 1 `pending:`). ⛔ `pending:` is NOT empty and must not be made to look
empty — the parser test pins it as a one-name SET so an attestation of
completeness cannot be shipped ahead of 164.4.1.
⚠️ CURRENCY 2026-09-05: Phase **164.4.1 PGCRON-LANE** is now under way and the
paragraph above is 164.4's dated end state, not the current reading. Plan 01 put
pg_cron ON the pg-lane (`shared_preload_libraries` on the single `pg_ctl -o`
start, +0.009 s/lane); plan 02 then annotated the two files that were blocked in
the two DIFFERENT ways — `test_compute_jobs_error_kind_copy_parity.sql` (3
sections, blocked only through its APPLY LIST) and
`test_derive_allocator_keys_fanout.sql` (7 sections, blocked through its own
text). MEASURED at plan 02: `coverage: files 41/71`, `arms: 272/272/0`,
`biting: 272`, `lane-invocations: 272`, tallies agree, `FILES_FLOOR` 41 and
`ARMS_FLOOR` 272, `WAIVED_CEILING` still 0 (nine arms moves, zero waivers).
⛔ The `pending:` prohibition above is SUPERSEDED and its second clause is no
longer true: `pending:` is now measured EMPTY, deliberately, as CONTEXT decision
D-04's own task, and the parser test's pin is the empty set BESIDE an AIM (`it`
title `pending AIM (D-04)`) that proves the class is still computed by
classifying a stripped copy of a real gate. Do NOT "restore" the one-name pin.
⚠️ **Every `node scripts/mutation-runner/run.mjs` in this interval EXITS 1** with
exactly one defect, `lane-blocked-stale` — pg_cron is available while three
files (`test_reconcile_dropped_enqueue_sweep.sql`,
`test_retention_orphaned_running.sql`,
`test_strategy_analytics_stuck_computing_reaper.sql`) are still classified
`lane-blocked`. That is success criterion 3's tripwire doing its job, not a
regression; it clears when plan 05 lands. A run showing any OTHER defect kind IS
a regression.
✅ **CURRENCY 2026-09-05: THAT INTERVAL IS OVER — plan 05 landed and the full
corpus EXITS 0.** The paragraph above stays as the dated record of plans 01-04.
Measured at `b6b830cf`: `coverage: files 44/71`, `lane-blocked: 0 file(s)`,
`lane-probe: pg_cron AVAILABLE`, `  pending: 0`, `arms: 363/363/0`,
`biting: 363`, `lane-invocations: 363`, tallies agree, `✅ No defects`.
`FILES_FLOOR` is pinned at 44 and `ARMS_FLOOR` at 363 (not the 365 the plan
projected — 324 + 39, read off the run).
⚠️ SUPERSEDED 2026-09-05 by the phase REVIEW (`164.4.1-REVIEW.md`, CR-01/CR-02): `ARMS_FLOOR`
is **361**, not 363. Three arms of `test_reconcile_dropped_enqueue_sweep.sql` were found either
unfalsifiable or mutating the gate's own text where a production mutation reaches them; two were
reclassified as named INVARIANTs (never waived). `FILES_FLOOR` stays 44 and `WAIVED_CEILING`
stays 0. The floor moved DOWN because two arms had never been proven against a production
regression — read `run.mjs` for the live constants, never a number restated in prose.
The last file was
`test_reconcile_dropped_enqueue_sweep.sql`, 39 sections, all 39 biting on the
first proof run. The class was emptied BY ANNOTATION: `parse.mjs`, the probe
fixture and the probe/defect code in `run.mjs` are untouched and SELF-TEST 17/17
still passes, so the tripwire stays live for any future unannotated pg_cron gate.
⚠️ The runner still PRINTS `lane-probe: pg_cron AVAILABLE — lane-blocked class is
STALE` while the class is empty; that sentence is now false-reading and plan 06
corrects it at the source. From here, a run that exits NON-ZERO is a regression.
`WAIVED_CEILING` is still 0, now through TWO founder decisions that both took
the root-cause fix over an exception: plan 08's trust-signal anon-EXECUTE
assertion was resolved by a REORDER putting the precondition ahead of its
dependants (TODOS `[REDUNDER-WAIVER-01]`), and plan 09's resync-retry assertion
(b) by wrapping its INSERT in the exception idiom the SAME FILE already used, so
that a narrowed unique index reports `TEST FAILED (b)` instead of a raw 23505
naming no arm. Read the run's own `coverage:` and `arms:` lines rather than any
number restated in prose.
✅ **CURRENCY 2026-09-05 (Phase 164.4.1 plan 06) — THE PHASE'S CLOSING READING.
Every paragraph above stays as dated lineage; this one is the current state.**
* **HOW pg_cron got onto the lane.** `scripts/pg-lane/run.sh` carries
  `shared_preload_libraries=pg_cron` (with `cron.database_name` and
  `cron.max_running_jobs=0` — the lane schedules nothing, it needs the catalog
  to exist) on its SINGLE `pg_ctl -o` start, and each affected gate's
  `RED-UNDER-SETUP` apply list carries migration
  `20260513094906_enable_pg_cron.sql`. **No migration was edited anywhere in
  this phase.** Cost measured, not assumed: +0.009 s/lane isolated,
  `per-arm lane time: mean 1.1s` at corpus scale.
* **What was annotated: five files, 103 sections** — the four that were
  `lane-blocked:` plus `test_compute_jobs_error_kind_copy_parity.sql`, the
  apply-list-blind fifth that had been sitting in `pending:`.
* **END STATE, read off the run:** `coverage: files 44/71`,
  `lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, `  pending: 0`,
  `arms: 363/363/0`, `biting: 363`, `lane-invocations: 363` (tallies agree),
  `✅ No defects`, **exit 0**. `FILES_FLOOR` 44, `ARMS_FLOOR` 363,
  `WAIVED_CEILING` still **0** — nine files' worth of arms moved, zero waivers
  added. 44 + 0 + 27 + 0 + 0 = 71; the 27 are `unreachable:`
  (`[REDUNDER-NONIDIOM]`, still open and still printed by name every run).
* ⛔ **Both `lane-blocked: 0` and `pending: 0` are pinned as MEASURED EMPTY SETS
  BESIDE AIMs, never as bare empty assertions.** The `pending` pin has
  `it("pending AIM (D-04)…")`, which classifies a stripped copy of a real gate
  to prove the class is still computed; the `lane-blocked` class stays DERIVED
  and its tripwire is proven by SELF-TEST 17/17 on a synthetic corpus. This
  **SUPERSEDES the ⛔ `pending:` is NOT empty sentence above** — do not "restore"
  the old one-name pin, and do not replace either AIM with a bare `toEqual([])`.
* **The tripwire fired and cleared, both observed.** FIRED on the
  pre-annotation tree (`164.4.1-TRIPWIRE-FIRED.log`), and SHA-bound on ubuntu in
  workflow run 33938272686 at `f04ce51b`, whose provisioning step answered
  RESEARCH's open question by measurement: `postgresql-16-cron` comes from
  **noble/universe, not PGDG**, major 16, `.so` and `.control` both present.
  CLEARED locally at plan 05 — exit 0, class empty — with nothing in the
  classifier, the probe fixture or the defect code touched to clear it.
* **Message honesty, plan 06:** the runner used to print "which the pg-lane
  cannot host … (deferred 2026-09-03)" unconditionally and "lane-blocked class
  is STALE" over an EMPTY class. Both were corrected at the source; each arm now
  says what it means for that run, and the grep prefixes ci.yml depends on are
  byte-identical. `[REDUNDER-PGCRON]` and `[REDUNDER-LANEBLOCKED-BLIND]` are
  both closed in `TODOS.md` with their reasoning — the second DELIBERATELY: its
  proposed fix would have classified UNANNOTATED files by a line only ANNOTATED
  files carry, i.e. dead code behind a passing test, so the limit is documented
  and pinned by a hand-built calibration instead.
* ⭐ **MEASURED 2026-09-05 — the SHA-bound ubuntu run of the FINISHED tree
  exists.** workflow_dispatch run **33961609382**, head sha
  **1aa8bb7088e978320041b6a97d187b8247b8fe3d**, `sql-mutation` **success in
  567 s (9.45 min)**. Ubuntu read IDENTICAL to the authoring box:
  `coverage: files 44/71`, `arms: 363/363/0`, `biting: 363`,
  `lane-invocations: 363`, `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`,
  `✅ No defects`, `per-arm lane time: mean 1.1s`; pg_cron came from
  noble/universe at **1.6.2-1**. LEGS: 363 arms + 44 baseline + 44 restore =
  **451 legs**. `sql-mutation`'s `timeout-minutes` therefore **stays 15** by
  applying the rule literally — 9.45 min does not reach the ~10 min trigger,
  and when it is crossed the raise is to 20 ONCE (`ci.yml:933-953` carries this
  derivation). The 445 s of run 33938272686 is the PRE-annotation tree at 262
  arms and must not be read as a figure for this corpus.
  ⚠️ Every arm/file count in this bullet is that run's DATED reading at
  `1aa8bb70`, not a live constant: read `FILES_FLOOR` and `ARMS_FLOOR` off
  `scripts/mutation-runner/run.mjs` itself, since an arm reclassified after
  this date moves the floor without moving this paragraph.
  ⛔ From here, a run that exits NON-ZERO is a regression, not the tripwire.
Read the run's own `coverage:` and `arms:` lines rather than any number
restated in prose.
VAC-04 and VAC-08 have still not run against their real credential; see entries
25 and 26.

⭐ **CURRENCY 2026-09-06 (Phase 164.2 CURATED-COPY plan 07) — the corpus grew by
one gate file.** Every paragraph above stays as dated lineage; this one is the
current reading. Plan 07 added `supabase/tests/test_sync_status_curated_sentence
_survives.sql` — 7 arms proving the runner's curated `computation_error` sentence
SURVIVES the status transition, plus an applied-ness probe — 8 sections, 8 twins,
all 8 biting on the proof run. Read off `node scripts/mutation-runner/run.mjs` at
the final tree, **exit 0**: `coverage: files 45/72`, `arms: 369/369/0`,
`biting: 369`, `lane-invocations: 369` (the two independent tallies AGREE),
`lane-blocked: 0 file(s)`, `lane-probe: pg_cron AVAILABLE`, `  pending: 0`,
`per-arm lane time: mean 1.1s`, `✅ No defects`. 45 annotated + 0 lane-blocked +
27 `unreachable:` + 0 pending = 72. `FILES_FLOOR` moved 44 → **45** and
`ARMS_FLOOR` 361 → **369**; `WAIVED_CEILING` is still **0**. Both floors were
SEPARATED in both directions on real full-corpus lane runs before being pinned —
at +1 each the runner named both regressions and exited 1; at the pinned values,
0 defects. ⚠️ **These are that run's DATED readings, not live constants: read
`FILES_FLOOR` and `ARMS_FLOOR` off the constants themselves in
`scripts/mutation-runner/run.mjs` (cited by SYMBOL, not by line — this file's
earlier line cites drifted the moment the runner grew).** The ubuntu SHA-bound confirmation for THIS corpus has not been taken —
the 567 s / 363-arm figure above is the 164.4.1 tree and must not be read as a
figure for 45 files. ⛔ `sql-tests` is expected RED on the 164.2 PR for exactly
two named arms until the provenance migration reaches shared TEST — see TODOS
`[164.2-TEST-APPLY-PROVENANCE]`; that is a missing apply, not a coupling
regression.
Read the run's own `coverage:` and `arms:` lines rather than any number restated
in prose.

⭐ **CURRENCY 2026-09-07 (Phase 164.7 APPSETTINGS plan 05) — the corpus grew by
one gate file AND by four arms inside two existing ones.** Every paragraph above
stays as dated lineage; this one is the current reading. Plan 02 added
`supabase/tests/test_analytics_service_settings_and_vault_tick.sql` (7 arms — the
two RAISE paths of the Vault/`system_settings` tick asked for BY NAME, the
discriminator that refuses a callable which raises unconditionally, and three
RLS/grant arms). Plan 04 then added arms K and L to EACH ledger gate (row-FALSE
and read-RAISES, beside the existing missing-row arm A) and RE-POINTED all 27
pre-existing edit-kind twins in those two files at the superseding migration
`20260907130000_ledger_refresh_switch_to_system_flags.sql`, every one re-observed
biting AFTER the re-point — a twin left mutating a body that `CREATE OR REPLACE`
overwrites has silently stopped being a test. Read off
`node scripts/mutation-runner/run.mjs` at the final tree, **exit 0**:
`coverage: files 46/73`, `arms: 384/384/0`, `biting: 384`,
`lane-invocations: 384` (the two independent tallies AGREE), `lane-blocked: 0
file(s)`, `lane-probe: pg_cron AVAILABLE`, `  pending: 0`,
`per-arm lane time: mean 1.1s`, `✅ No defects`. 46 annotated + 0 lane-blocked +
27 `unreachable:` + 0 pending = 73. `FILES_FLOOR` moved 45 → **46** and
`ARMS_FLOOR` 369 → **384**; `WAIVED_CEILING` is still **0**.

⚠️ **The two floors are separated in DIFFERENT LAYERS, and this plan MEASURED
that rather than inheriting the earlier paragraphs' wording.** A full-corpus run
with the floors left stale-low at 45/369 on this 46-file tree exits **0** with
`✅ No defects` — `run.mjs`'s gate paths are `annotatedFiles < filesFloor` and
`bitingArms < armsFloor`, so a floor BELOW the corpus is invisible to it by
construction. The stale direction is caught one layer up, by
`src/__tests__/mutation-runner-floors.test.ts`, which failed on that same tree
with `RATCHET STALE: 46 of 73 gate files are now annotated but FILES_FLOOR is
still 45` and the paired ARMS_FLOOR message. At +1 each (47/381) the runner named
both regressions and exited 1; at the pinned values it exits 0. ⛔ So "separated
in both directions" means **the runner for the upper direction and the vitest
ratchet for the lower**. An earlier plan's expectation that `run.mjs` alone
reports a stale ratchet is FALSE, was falsified by measurement here, and is
recorded in `164.7-05-FLOORS.log` with all three runs' exit codes.

⚠️ **New in this phase: `sql-gate-lint` now ALSO runs `scripts/lint-app-guc.mjs`**
— self-test first, then the corpus scan, both pasted verbatim as a developer runs
them. It is a SIBLING of `lint-sql-gates.mjs`, not an eighth rule of it, because
that linter masks comments and string-literal contents while decision D-05
requires this gate to COUNT comments. Its corpus step was RED BY DESIGN at 12
findings across 5 files between plans 01 and 05; plan 05 drove it to **0 findings
with the five annotated files named**, by ANNOTATION — a dated
`-- APP-GUC-LINEAGE:` header AND an agreeing, count-pinned `LINEAGE_ALLOWLIST`
entry, two edits in two files, whose five counts still SUM TO the same 12 sites.
⛔ A red corpus step from here is a regression and is never cleared by widening
the allowlist or relaxing `DETECT_RE`.

⚠️ **CORRECTION 2026-09-07 (Phase 164.5 planning):** the paragraph above originally read `ARMS_FLOOR` 369 → **380** with `arms: 380/380/0`. That was the reading BEFORE 164.7 plan 04 added arms K and L to each ledger gate; the shipped value is **384**, read by symbol from `export const ARMS_FLOOR` in `scripts/mutation-runner/run.mjs`. The prose and the constant had already diverged, which is exactly why this file says to read the constants by SYMBOL and never a number restated in prose. `FILES_FLOOR` is **46** and `WAIVED_CEILING` is still **0**.

⛔ **`sql-tests` and VAC-08 are expected RED on the 164.7 PR** for exactly the
arms named in `TODOS.md` `[164.7-TEST-APPLY-APPSETTINGS]`, until the founder
hand-applies `20260907120000` and `20260907130000` to shared TEST. That is a
missing apply, not a coupling regression.

⚠️ **Every number above is a DATED reading of one macOS box on 2026-09-07** (472
legs = 380 arms + 46 baseline + 46 restore; 531 s and 528 s at mean 1.1 s/arm,
plus one 614 s run contaminated by a busy-wait loop beside it), **not a live
constant.** Read `FILES_FLOOR` and `ARMS_FLOOR` off the constants themselves in
`scripts/mutation-runner/run.mjs`, cited by SYMBOL. No SHA-bound ubuntu run of a
46-file / 380-arm corpus exists; the 567 s and 646 s figures above are the
164.4.1 tree at 363 and 361 arms and must not be read as figures for this one.
`sql-mutation`'s `timeout-minutes` stays **20**, unchanged — the rule's one
permitted raise was taken on 2026-09-05 and 20 is a declared CEILING, so a future
crossing is answered by `[REDUNDER-SUBSET-SPLIT]`, never by raising again.
Read the run's own `coverage:` and `arms:` lines rather than any number restated
in prose.


⚠️ CURRENCY 2026-10-10 (Phase 164.6.6.2.1 BTCUSDVIEW, plan 01): the gate file
`supabase/tests/test_btcusdview_native_balance.sql` (migration 20261010120000: the owner-only
column GRANT on three `api_keys` columns, the `account_balance_usdt_close_date` and
`quantity_unit` columns, the unit CHECK) arrived with five arms, each on a `sql` step, none
waived. A DATED reading of one full `node scripts/mutation-runner/run.mjs` on that branch
alone, no file edited during it: `coverage: files 62/89`, `arms: 615/615/0`, `biting: 615`,
`lane-invocations: 615` plus 62 baseline / 62 restore legs, `unreachable: 27`, `lane-blocked: 0`,
`No defects.`, exit 0. Not a live constant: read `FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-11 (Phase 170.4 ALLOCHOLDINGS, plans 09 and 13): two gate files arrived,
`supabase/tests/test_allocator_holdings_per_key_unique.sql` (migration 20261011120000: the
five-column per-key unique index on `allocator_holdings`, six arms) and
`supabase/tests/test_commit_scenario_batch_fingerprint_unpriced.sql` (migration 20261011120100:
the native-unpriced marker rule in `commit_scenario_batch`'s fingerprint recompute, two arms), each
arm on a `sql` or `edit` step, none waived. A DATED reading of one full
`node scripts/mutation-runner/run.mjs` on that branch, no file edited during it:
`scope: FULL 66/66 annotated files`, `coverage: files 66/93`, `arms: 638/638/0`, `biting: 638`,
`lane-invocations: 638` plus 66 baseline / 66 restore legs, `unreachable: 27`, `lane-blocked: 0`,
`No defects.`, exit 0. Plan 13 re-measured it independently of plan 09 and read the same figures.
Not a live constant: read `FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, plan 01, decisions D-04, D-05, D-12, D-13,
D-15): the gate file `supabase/tests/test_api_keys_history_reconstruct_marker.sql` (migration
20261014120000: the per-key `api_keys.history_reconstructed_at` / `history_reconstruct_attempts`
marker, its column grants and CHECK, `backfill_api_keys_history_reconstructed_at()`, and
`request_allocator_holdings_sync` counting `failed_retry` and a set marker) arrived with
twenty-three arms, C1, B1-B8, A1-A3, K1, F1, D1-D5, R3, R1, R2, R4 (file order; D1-D5 pin the
second migration 20261014120100, D-18: `log_audit_event` refuses the worker-only audit actions to a
non-service_role caller), each on an `edit` or `sql` step, none waived. A DATED reading of one full
`node scripts/mutation-runner/run.mjs` on that branch, no file edited during it:
`scope: FULL 67/67 annotated files`, `coverage: files 67/94`,
`arms: 661/661/0`, `biting: 661`, `lane-invocations: 661` plus 67 baseline / 67 restore legs,
`unreachable: 27`, `lane-blocked: 0`, `No defects.`, exit 0. Not a live constant: read `FILES_FLOOR`
and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-13 (Phase 167.1.2.1 RECONMARKER, PR 1 review round): the same gate file
`supabase/tests/test_api_keys_history_reconstruct_marker.sql` grew from twenty-three to THIRTY arms,
C1, B1-B12, A1-A3, K1, F1, D1-D4, D6, D7, D5, R3, R1, R2, R4, R5 (file order): B9-B12 pin the
backfill's evidence filters (SFH-2 transient-failure rows, WR-01 the 2026-04-24 heal bound, WR-02
the `days_written` shape), D6-D7 pin the O-1 entity-type refusal of `log_audit_event` (and D4 also
asserts service_role still writes both), R5 pins the O-2 marker-authoritative reconstruct gate of
`request_allocator_holdings_sync`. A DATED reading of one full `node scripts/mutation-runner/run.mjs`
on that branch, no file edited during it: `scope: FULL 67/67 annotated files`,
`coverage: files 67/94`, `arms: 668/668/0`, `biting: 668`, `lane-invocations: 668` plus 67 baseline /
67 restore legs, `unreachable: 27`, `lane-blocked: 0`, `No defects.`, exit 0; per-file row
`sections 30 / judged 30 / annotated 30 / waived 0 / biting 30`. It supersedes the 661 reading above
as the latest dated one and is itself not a live constant: read `FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.
Merge order (CR-01) is untouched by this round: after NAVBREACH merges, every pin is re-measured again.

⚠️ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, merge of origin/main, CR-01 / O-3): the merge
order recorded above happened. NAVBREACH (#1020, with FLOWTIMING and TRADESYNC) merged first, so the
census was re-measured on the merged tree instead of added by hand: each branch had counted ONE new
gate file against main's 66 and each said 67, the union is 68 (`test_api_keys_history_reconstruct_marker.sql`
30 arms, `test_strategy_analytics_computed_at_success_only.sql` 5 arms). A DATED reading of one full
`node scripts/mutation-runner/run.mjs`, no file edited during it, exit 0: `scope: FULL 68/68 annotated
files`, `coverage: files 68/95`, `arms: 673/673/0`, `biting: 673`, `lane-invocations: 673` plus 68
baseline / 68 restore legs, `unreachable: 27`, `lane-blocked: 0`, `per-arm lane time: mean 3.2s over
673 arm run(s)`, `No defects.`. The lint corpus reads `scanned 95 file(s)` and
`scripts/baseline-content-drift-check.mjs` compares 128 functions (`COMPARED_FLOOR` 127 -> 128). It
supersedes the 668 reading above as the latest dated one and is itself not a live constant: read
`FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, plan 07): two gate files moved for migration
`20261021120000`, which re-bases `enqueue_refresh_allocator_equity_for_all` so the daily fan-out
reconstructs every OWED key (marker NULL, attempts under 5, nothing in flight) on a book with
snapshots as well as without. (1) NEW gate `supabase/tests/test_refresh_fanout_owed_key_reconstruct.sql`
(plan 04), twelve arms, O1-O10, O6t and G, each on an `edit` or `sql` step, none waived. (2) The
167.1.2 gate `supabase/tests/test_refresh_fanout_zero_snapshot_bootstrap.sql` was REPOINTED to the
new body in the same PR, because `sql-tests` applies every migration and the old file went RED at
arm N4d on any lane that applied it, while `sql-mutation`'s explicit apply list kept it green and
hid that. Its header now holds one machine-checked `CLASS` row per original arm (32): 30 KEEP, one
RE-EXPRESSED (N4d: the done-row guard became a marked-key guard on the `bk` copy; the `bq` and `rk`
marker terms are arm O4's), and one MOVED (N5 -> O1: N5 asserted that a book WITH snapshots is never
sent a reconstruct, the exact inverse of SC-2, so its assertion and twin were removed and O1 holds
the inverse). The status-list finds of N4, N4r and F were re-derived because the lists lost `'done'`.
A DATED reading of one full `node scripts/mutation-runner/run.mjs`, tree committed and frozen, exit
0: `scope: FULL 69/69 annotated files`, `coverage: files 69/96`, `arms: 684/684/0`, `biting: 684`,
`lane-invocations: 684` plus 69 baseline / 69 restore legs, `unreachable: 27`, `lane-blocked: 0`,
`per-arm lane time: mean 2.8s over 684 arm run(s)`, `No defects.`; per-file rows
`test_refresh_fanout_owed_key_reconstruct.sql: sections 11 / judged 12 / annotated 12 / waived 0 /
biting 12` and `test_refresh_fanout_zero_snapshot_bootstrap.sql: sections 26 / judged 31 / annotated
31 / waived 0 / biting 31` (was 27 / 32). The lint corpus reads `scanned 96 file(s)`. It supersedes
the 673 reading above as the latest dated one and is itself not a live constant: read `FILES_FLOOR`
and `ARMS_FLOOR` by SYMBOL. An earlier first full run of the same tree reported one defect, a
`dirty-checkout` (files edited while it ran); it was rerun on a committed tree, which is the run
recorded here.

⚠️ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round, SFH F2 + F3): migration
`20261021120000` (unmerged, edited in place) gained two guarded handlers and the owed-key gate
`supabase/tests/test_refresh_fanout_owed_key_reconstruct.sql` gained five arms, none waived. F3: the
per-book handler of the bootstrap loop rolled back a failing book's attempt increments with the book,
so a book that raised every day never reached the cap; it now counts one attempt on the one key that
was being enqueued, after the rollback (O11 the count, O11i the innocent sibling is not charged, O11g a
count that itself raises is contained to its own book). F2: the capped-key count's handler wrote a
WARNING only; it now writes a `history_reconstruct_capped_trace_failed` cron_runs row (O12), nested and
guarded so a sink that refuses it too never cancels the refresh (O12g). O11 and O12 were seen RED on
the unfixed migration body; O11i, O11g and O12g are regression guards on the new handlers and are
RED only under their own twins. A DATED reading of one full `node scripts/mutation-runner/run.mjs`,
tree committed and frozen, exit 0: `scope: FULL 69/69 annotated files`, `coverage: files 69/96`,
`arms: 689/689/0`, `biting: 689`, `lane-invocations: 689` plus 69 baseline / 69 restore legs,
`unreachable: 27`, `lane-blocked: 0`, `per-arm lane time: mean 2.1s over 689 arm run(s)`, `No defects.`;
per-file rows `test_refresh_fanout_owed_key_reconstruct.sql: sections 13 / judged 17 / annotated 17 /
waived 0 / biting 17` (was 11 / 12) and the 167.1.2 gate unchanged at 26 / 31. The lint corpus still
reads `scanned 96 file(s)`. It supersedes the 684 reading above as the latest dated one and is itself
not a live constant: read `FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER, PR 2 fix round 2, SFH R2-1): migration
`20261021120000` (unmerged, edited in place) narrowed the per-book handler's attempt count and the
owed-key gate `supabase/tests/test_refresh_fanout_owed_key_reconstruct.sql` gained three arms, none
waived. The round-1 handler counted one attempt for ANY error that escaped the per-key handler, so a
deadlock, a lock timeout or an error raised away from the key's enqueue could cap a key that never had a
job, and a key capped without a job has no worker-side Sentry event. The handler now counts only while
`v_boot_in_enqueue` is TRUE (the key's own enqueue section) and only for a SQLSTATE outside class 40,
class 53 and 55P03. O13 (40P01), O13l (55P03) and O13r (53200) each assert the key keeps its seeded
attempts, has no job, and still leaves its `bootstrap_book_skipped` trace row; each was seen RED on the
previous body (5 attempts, expected 4) and GREEN here, with its own edit mutation. The attribution flag
has NO gate arm: the per-key query ends in a blocking Sort, so every predicate runs before the first
row and a later cursor advance can raise system errors only, which the class clauses already exclude;
that limit is recorded in the migration header. A DATED reading of one full
`node scripts/mutation-runner/run.mjs`, tree committed and frozen, exit 0: `scope: FULL 69/69 annotated
files`, `coverage: files 69/96`, `arms: 692/692/0`, `biting: 692`, `lane-invocations: 692` plus 69
baseline / 69 restore legs, `unreachable: 27`, `lane-blocked: 0`, `per-arm lane time: mean 2.3s over 692
arm run(s)`, `No defects.`; per-file rows `test_refresh_fanout_owed_key_reconstruct.sql: sections 14 /
judged 20 / annotated 20 / waived 0 / biting 20` (was 13 / 17) and the 167.1.2 gate unchanged at 26 / 31.
It supersedes the 689 reading above as the latest dated one and is itself not a live constant: read
`FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-14 (Phase 170.6.1 DISCOVERYPHONE, plan 03): the gate file
`supabase/tests/test_get_published_trade_venues.sql` (migration 20261019120000: the published-only
SECURITY DEFINER function `get_published_trade_venues(uuid[])` that names the venue a published
strategy's trades come from) arrived with ten arms, each on a `sql` or `edit` step, none waived.
A DATED reading of one full `node scripts/mutation-runner/run.mjs` on the tree merged with
origin/main (v0.131.4.1), no file edited during it, exit 0, constants then at 68 / 673: `scope: FULL
69/69 annotated files`, `coverage: files 69/96`, `arms: 683/683/0`, `biting: 683`,
`lane-invocations: 683` plus 69 baseline / 69 restore legs, `unreachable: 27`, `lane-blocked: 0`,
`per-arm lane time: mean 2.2s over 683 arm run(s)`, `No defects.`. The lint corpus reads `scanned 96
file(s)` and `scripts/baseline-content-drift-check.mjs` compares 129 functions (`COMPARED_FLOOR` 128
-> 129). The migration stamp was re-picked from 20261016120000 to 20261019120000 at release time
because an in-flight branch held 20261018120000. It supersedes the 673 reading above as the latest
dated one and is itself not a live constant: read `FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT, merge with origin/main): two gate files met
on one corpus, `supabase/tests/test_ops_staleness_check.sql` (migration 20261020120000, fourteen
arms, LANE-ONLY on the pg-net stand-in) and main's
`supabase/tests/test_strategy_analytics_computed_at_success_only.sql` (migration 20261013120000,
five arms). Each branch had raised `FILES_FLOOR` 66 to 67 for its own gate, so git kept the shared
67 without a conflict. A DATED reading of one full `node scripts/mutation-runner/run.mjs` on the
merged tree, no file edited during it, run with the pre-merge constants in place:
`scope: FULL 68/68 annotated files`, `coverage: files 68/95`, `arms: 657/657/0`, `biting: 657`,
`lane-invocations: 657` plus 68 baseline / 68 restore legs, `unreachable: 27`, `lane-blocked: 0`,
`No defects.`, exit 0. `node scripts/lint-sql-gates.mjs` printed `scanned 95 file(s); 0
finding(s)`; `scripts/baseline-content-drift-check.mjs` compared 128 functions (MATCH 124, DRIFT 3,
SNAPSHOT_MISSING 1, the one being `ops_staleness_check/0` until its migration applies to PROD and
the baseline is re-dumped). `ci.yml`'s `SENTINEL_FLOOR` 17 and `ARMS_FLOOR` 299 did not move
(the NAVBREACH gate declares no sentinel). Not a live constant: read `FILES_FLOOR`, `ARMS_FLOOR`
and `COMPARED_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-14 (Phase 164.6.8 OUTAGEALERT plan 08, release merge with origin/main
v0.131.5.1): the branch met main's DISCOVERYPHONE gate
(`supabase/tests/test_get_published_trade_venues.sql`, migration 20261019120000, ten arms) on one
corpus beside `supabase/tests/test_ops_staleness_check.sql` (migration 20261020120000, fourteen
arms). A DATED reading of one full `node scripts/mutation-runner/run.mjs` on the COMMITTED merged
tree, no file edited during it, run with main's constants (69 / 683) in place: `scope: FULL 70/70
annotated files`, `coverage: files 70/97`, `arms: 697/697/0`, `biting: 697`, `lane-invocations:
697` plus 70 baseline / 70 restore legs, `unreachable: 27`, `lane-blocked: 0`, `per-arm lane time:
mean 4.9s over 697 arm run(s)`, `No defects.`, exit 0. `node scripts/lint-sql-gates.mjs` printed
`scanned 97 file(s); 0 finding(s)`; `scripts/baseline-content-drift-check.mjs` compared 130
functions (MATCH 126, DRIFT 3, SNAPSHOT_MISSING 1, the one being `ops_staleness_check/0` until its
migration applies to PROD and the baseline is re-dumped). It supersedes the 657 reading above as
the latest dated one and is itself not a live constant: read `FILES_FLOOR`, `ARMS_FLOOR` and
`COMPARED_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, first merge of origin/main, SUPERSEDED by the later reading below, kept as lineage): the two branches'
new gate files meet. RECONMARKER's owed-key fan-out gate
(`supabase/tests/test_refresh_fanout_owed_key_reconstruct.sql`, migration
`20261021120000_refresh_fanout_owed_key_reconstruct.sql`) and DISCOVERYPHONE's
`supabase/tests/test_get_published_trade_venues.sql` each counted one new annotated file against
main's 68 and said 69, so the union is 70 of 97. M2 was re-stamped from 20261018120000 to
20261021120000 in the same step, so it sorts after DISCOVERYPHONE (20261019120000) and OUTAGEALERT
(20261020120000). A DATED reading of one full `node scripts/mutation-runner/run.mjs` on the committed,
re-stamped tree, no file edited during it, exit 0: `scope: FULL 70/70 annotated files`,
`lane-concurrency: 4`, `coverage: files 70/97`, `arms: 702/702/0`, `biting: 702`,
`lane-invocations: 702` plus 70 baseline / 70 restore legs, `unreachable: 27`, `lane-blocked: 0`,
`per-arm lane time: mean 2.2s over 702 arm run(s)`, `No defects.`; per-file rows unchanged for both
(`test_refresh_fanout_owed_key_reconstruct.sql: sections 14 / judged 20 / annotated 20 / waived 0 /
biting 20`, the 167.1.2 gate 26 / 31). The lint corpus reads `scanned 97 file(s)`; `COMPARED_FLOOR`
stays 129 (M2 redefines a function that already existed). `baseline-content-drift-check.mjs` reads
DRIFT 4 and SNAPSHOT_MISSING 1 until the post-apply re-dump: the extra DRIFT is
`enqueue_refresh_allocator_equity_for_all`, whose snapshot is M2's body while the committed dump still
carries the previous one. It supersedes the 683 reading above as the latest dated one and is itself
not a live constant: read `FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-14 (Phase 167.1.2.1 RECONMARKER PR 2, pre-ship merge of origin/main v0.131.7.0):
main now carries DISCOVERYPHONE's and OUTAGEALERT's gate files (70 annotated of 97, 697 arms), and
this branch adds the owed-key fan-out gate on top. A DATED reading of one full
`node scripts/mutation-runner/run.mjs` on the COMMITTED merge, no file edited during it, run with
main's constants (70 / 697) in place, exit 0: `scope: FULL 71/71 annotated files`,
`lane-concurrency: 4`, `coverage: files 71/98`, `arms: 716/716/0`, `biting: 716`,
`lane-invocations: 716` plus 71 baseline / 71 restore legs, `unreachable: 27`, `lane-blocked: 0`,
`lane-probe: pg_cron AVAILABLE`, `per-arm lane time: mean 1.4s over 716 arm run(s)`,
`No defects.`. Per-file rows: `test_refresh_fanout_owed_key_reconstruct.sql: sections 14 / judged 20 /
annotated 20 / waived 0 / biting 20`, `test_refresh_fanout_zero_snapshot_bootstrap.sql: 26 / 31 / 31 / 0
/ 31`, `test_ops_staleness_check.sql: 14 / 14 / 14 / 0 / 14`, `test_get_published_trade_venues.sql:
10 / 10 / 10 / 0 / 10`. `FILES_FLOOR` 70 -> 71 and `ARMS_FLOOR` 697 -> 716 (+19 net: the owed-key
gate's 20 arms less N5, moved out of the 167.1.2 gate); `WAIVED_CEILING` stays 0. Every dependent
pin was seen RED at main's value first (the ratchet read `RATCHET STALE: 71 of 98 gate files are now
annotated but FILES_FLOOR is still 70`; the parser file read `expected 716 to be 697`, `809 to be
788` and `98 to be 97`; the lint corpus pin read `scanned 98` against 97). `lint-sql-gates` scans 98
files; `COMPARED_FLOOR` stays 130. After the second merge of origin/main (v0.131.7.1, the baseline
re-dump after the PROD apply of OUTAGEALERT's migration, which carries no gate or migration change
so the run above stands) the drift check reads `functions compared 130 - MATCH 126, DRIFT 4,
SNAPSHOT_MISSING 0`, findings 1: `enqueue_refresh_allocator_equity_for_all`, whose snapshot is M2's
body, until M2 applies to PROD and the baseline is re-dumped again; the other three DRIFT rows are
the allowlisted ones. M2's stamp `20261021120000` sorts above
OUTAGEALERT's `20261020120000`, the highest on `origin/main`. It supersedes the 702 reading above as
the latest dated one and is itself not a live constant: read `FILES_FLOOR`, `ARMS_FLOOR` and
`COMPARED_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-15 (Phase 170.6.1.1 ANONKEYID, plan 07, PR-B part 3, merge of origin/main
1cde77edf): one gate file arrived, `supabase/tests/test_strategies_anon_grants.sql` (migration
`20261022120000_strategies_anon_api_key_id_revoke.sql`: anon loses its table-level SELECT, INSERT,
UPDATE and DELETE on `public.strategies` and keeps column SELECT on every column but `api_key_id`;
seven arms, GRANT 1-4, WRITE 1-2 and KEEP 1, every twin a `sql` grant change, none waived). A DATED
reading of one full `node scripts/mutation-runner/run.mjs` on the COMMITTED merge, no file edited
during it, run with main's constants (71 / 716) in place, exit 0: `scope: FULL 72/72 annotated
files`, `lane-concurrency: 4`, `coverage: files 72/99`, `arms: 723/723/0`, `biting: 723`,
`lane-invocations: 723` plus 72 baseline / 72 restore legs, `unreachable: 27`, `lane-blocked: 0`,
`lane-probe: pg_cron AVAILABLE`, `per-arm lane time: mean 2.4s over 723 arm run(s)`,
`No defects.`. Per-file row: `test_strategies_anon_grants.sql: sections 7 / judged 7 / annotated 7 /
waived 0 / biting 7`. `FILES_FLOOR` 71 -> 72 and `ARMS_FLOOR` 716 -> 723; `WAIVED_CEILING` stays 0.
Every dependent pin was seen RED at main's value first (the ratchet read `RATCHET STALE: 72 of 99
gate files are now annotated but FILES_FLOOR is still 71`; the floors file read `expected 723 to be
716`; the parser file read `expected 723 to be 716`, `99 to be 98` and `72 to be 71`; the lint
corpus pin read `scanned 99` against 98). `stepsSeen` stays 809: the gate's twins are `sql` steps,
not file steps. `lint-sql-gates` scans 99 files; `COMPARED_FLOOR` stays 130 and `CORPUS_FLOOR` stays
48 (the migration redefines no function and adds no file to the live-DB lane corpus, which reads 51 files; the tests that pin them passed unmoved);
`NAME_SET_RATCHET` is untouched. The baseline-content-drift check reads `MATCH 127, DRIFT 3`, the
three allowlisted rows, findings 0. The stamp `20261022120000` sorts above `origin/main`'s highest,
`20261021120000`. It supersedes the 716 reading above as the latest dated one and is itself not a
live constant: read `FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, plan 10): THREE gate files arrived, all new,
all annotated with biting twins: `supabase/tests/test_fan_in_failure_cascade.sql` (gate A, 8 arms),
`supabase/tests/test_fan_in_lock_order_race.sql` (gate B, 3 arms, LANE-ONLY: it drives three dblink
backends) and `supabase/tests/test_bridge_outcomes_decision_delete_cascade.sql` (gate C, 6 arms),
17 arms in all, none waived. A DATED reading of one full `node scripts/mutation-runner/run.mjs` on
the COMMITTED, clean phase tree, no file edited during it, exit 0: `scope: FULL 75/75 annotated
files`, `lane-concurrency: 4`, `coverage: files 75/102`, `pending: 0`, `arms: 740/740/0`,
`biting: 740`, `lane-invocations: 740` plus 75 baseline / 75 restore legs (the two tallies agree),
`unreachable: 27`, `lane-blocked: 0`, `lane-probe: pg_cron AVAILABLE`, `per-arm lane time: mean 2.8s
over 740 arm run(s)`, `No defects.`. Wall time 654 s (10 min 54 s) against `sql-mutation`'s declared
20-minute ceiling, on a host whose load average was about 25 on 10 cores, so the figure is an
upper-ish reading and the ceiling is neither raised nor approached. Per-file rows:
`test_fan_in_failure_cascade.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8`,
`test_fan_in_lock_order_race.sql: sections 3 / judged 3 / annotated 3 / waived 0 / biting 3`,
`test_bridge_outcomes_decision_delete_cascade.sql: sections 6 / judged 6 / annotated 6 / waived 0 /
biting 6`. `FILES_FLOOR` 72 -> 75 and `ARMS_FLOOR` 723 -> 740; `WAIVED_CEILING` stays 0.
⚠️ An EARLIER full run on the same tree printed the same coverage and arm tallies but ended
`1 defect(s)`: `wrong-first-failure` on `test_wizard_composite_fence.sql` Part 3a-2b, "the lane
emitted no TEST FAILED at all", at 4.7 s against the file's usual 1.3 s. The file is unchanged by this
phase; three narrowed `--file` runs of it were clean (5/5 biting each) and the second full run was
clean. It is recorded here as a load transient rather than hidden, and the census was taken from the
clean run only.
The anti-skip half moves with it: gate B is the FOURTH sentinel-bearing LANE-ONLY file (after
`test_prod_prober_cadence.sql`, `test_cron_sync_tick.sql` and `test_ops_staleness_check.sql`), so
the `sql-tests` step declares it without checking it against a run. `ci.yml`'s derivation table gained
the three rows and `SENTINEL_FLOOR` 17 -> 20 and `ARMS_FLOOR` 299 -> 316 (+17), read off each file's
own `ALL N ARMS EXECUTED` sentinel; `drift-check-scripts.test.ts` mirrors the pair; the contract
test's verified offset is `sentinelFloor - 4` and `LANE_ONLY_SITES` registers the gate. Every
dependent pin was seen RED at the old value first (the ratchet read `RATCHET STALE: 75 of 102 gate
files are now annotated but FILES_FLOOR is still 72`; the ARMS ratchet read `The corpus declares 740
twin(s) ... ARMS_FLOOR is 723`; the parser file read `expected 740 to be 723`, `840 to be 809`,
`102 to be 99` and `[ ...(75) ] to have a length of 72`; the floors file read `expected 740 to be
723`; the lint corpus pin read `scanned 102` against 99; the drift mirror read `expected 1 to be +0`
against `SENTINEL_FLOOR=17` once `ci.yml` moved; the contract test read `expected 16 to be 17` on the
old offset and then the `LANE_ONLY_SITES` mismatch). `stepsSeen` 809 -> 840 and the needle count
809 -> 840, `lint-sql-gates` scans 102 files. It supersedes the 723 reading above as the latest dated
one and is itself not a live constant: read `FILES_FLOOR`, `ARMS_FLOOR`, `SENTINEL_FLOOR` and the
anti-skip `ARMS_FLOOR` by SYMBOL.
One census the plan did not list moved with them: `COMPARED_FLOOR` in
`scripts/baseline-content-drift-check.mjs` 130 -> 131, a real ADDITION (the migration's new
`public._fan_in_lock_rows(uuid[], boolean)`), found by the plan's final unit run
(`the real corpus now compares 131 function(s) but COMPARED_FLOOR is pinned at 130`) and measured by
`node scripts/baseline-content-drift-check.mjs` (`functions compared 131 — MATCH 123, DRIFT 7,
SNAPSHOT_MISSING 1`; the DRIFT and SNAPSHOT_MISSING rows are the migration's own bodies awaiting the
baseline re-dump after the PROD apply, which this move does not suppress).

⚠️ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, round-1 review fixes CR-01 and WR-01): THREE arms
arrived in two existing gate files, none waived: FL4 and FL5 in `supabase/tests/test_fan_in_lock_order_race.sql`
(3 -> 5 arms, still LANE-ONLY: dblink) and OD7 in `supabase/tests/test_bridge_outcomes_decision_delete_cascade.sql`
(6 -> 7). No file joined. A DATED reading of one full `node scripts/mutation-runner/run.mjs` on the
COMMITTED phase tree (untracked REVIEW.md only), no file edited during it, exit 0: `scope: FULL 75/75
annotated files`, `lane-concurrency: 4`, `coverage: files 75/102`, `arms: 743/743/0`, `biting: 743`,
`lane-invocations: 743` plus 75 baseline / 75 restore legs (the two tallies agree), `unreachable: 27`,
`lane-blocked: 0`, `per-arm lane time: mean 1.9s over 743 arm run(s)`, `No defects.` Wall time about 440 s
(7 min 20 s), well inside `sql-mutation`'s declared 20-minute ceiling, which is neither raised nor approached.
Per-file rows: `test_fan_in_lock_order_race.sql: sections 5 / judged 5 / annotated 5 / waived 0 / biting 5`,
`test_bridge_outcomes_decision_delete_cascade.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7`
(and `test_fan_in_failure_cascade.sql` still 8 / 8). `ARMS_FLOOR` 740 -> 743; `FILES_FLOOR` stays 75 and
`WAIVED_CEILING` stays 0.
⚠️ FL4 and FL5 carry DIFFERENT twins on purpose. The runner scores a twin by the FIRST failing arm of the
file, so one shared mutation (a non-recursive closure read) reddened FL4 first and scored FL5 `WRONG-ARM(FL4)`
on the first attempt. FL5's twin now follows only single-parent children, which FL4's single-parent chain
survives. ⚠️ A second lesson, found as a 10-minute hang rather than a verdict: the first FC6 twin (drop the
`done_pending_children` filter from the closure read AND the level UPDATE) made the CASCADE LOOP FOREVER,
because a failed child still matched the seed and was re-failed each pass. The migration's closure read now
also skips every job already in the failed set, so termination no longer leans on the status filter alone.
The anti-skip half moves with it: `ci.yml`'s derivation table rows `test_fan_in_lock_order_race.sql` 3 -> 5
and `test_bridge_outcomes_decision_delete_cascade.sql` 6 -> 7, and `ARMS_FLOOR` 316 -> 319 (`SENTINEL_FLOOR`
stays 20), read off each file's own `ALL N ARMS EXECUTED` sentinel; `drift-check-scripts.test.ts` mirrors the
pair. Every dependent pin was seen RED at the old value first: the parser read `expected 743 to be 740`
(armsSeen) and `847 to be 840` (stepsSeen and the needle count; +6 for the three new twins and +1 because
the FC5 twin now stands both loop exits down); the ARMS ratchet read `The corpus declares 743 twin(s) ...
ARMS_FLOOR is 740`; the contract test read the derived sum 319 against 316, the table row 7 against 6, and
`expected 2 to be 1` on the sentinel-text count, because a second checked file (OD's gate) now prints
`ALL 7 ARMS EXECUTED`. It supersedes the 740 reading above as the latest dated one and is itself not a live
constant: read `FILES_FLOOR`, `ARMS_FLOOR`, `SENTINEL_FLOOR` and the anti-skip `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, round-2 review fixes WR-01 / WR-02 and the RLS audit):
THREE arms arrived in two existing gate files, none waived: FL6 and FL7 in
`supabase/tests/test_fan_in_lock_order_race.sql` (5 -> 7 arms, still LANE-ONLY: dblink) and OD8 in
`supabase/tests/test_bridge_outcomes_decision_delete_cascade.sql` (7 -> 8). No file joined. A DATED reading of
one full `node scripts/mutation-runner/run.mjs` on the COMMITTED tree, exit 0: `scope: FULL 76/76 annotated
files`, `lane-concurrency: 4`, `coverage: files 76/103`, `arms: 755/755/0`, `biting: 755`,
`lane-invocations: 755` plus 76 baseline / 76 restore legs (the two tallies agree), `unreachable: 27`,
`lane-blocked: 0`, `per-arm lane time: mean 1.6s over 755 arm run(s)`, `No defects.` Wall time about 6 minutes,
inside `sql-mutation`'s declared 20-minute ceiling, which is neither raised nor approached. Per-file rows:
`test_fan_in_lock_order_race.sql: sections 7 / judged 7 / annotated 7 / waived 0 / biting 7`,
`test_bridge_outcomes_decision_delete_cascade.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8`
(and `test_fan_in_failure_cascade.sql` still 8 / 8). `ARMS_FLOOR` 752 -> 755; `FILES_FLOOR` stays 76 and
`WAIVED_CEILING` stays 0.
⚠️ The cascade's second pass is gone, and with it three twins' old shape. The failure cascade used to lock a
child committed during its lock wait ON TOP of the deeper rows already held (a 40P01 against a second cascade,
reproduced by FL7 on the tip body before the fix). It now re-reads its closure under the locks and, if it grew,
releases them (a rolled-back subtransaction) and locks the grown closure again in one ascending pass. Three
consequences for the corpus. (1) FL4 and FL5 can no longer be reddened by a closure change alone, because a
closure the cascade does not know is simply never failed and nothing deadlocks; their twins now ALSO let the
level UPDATE take whatever rows it updates (`WHERE c.id = ANY(v_held)` -> `WHERE TRUE`), which reinstates the
per-level lock order, and each was seen to raise 40P01 by hand. (2) FC5 lost the masking second edit (the outer
loop that hid its first edit is gone), which is the -1 in the step count. (3) FL6 and FL7 each have their OWN
twin, again different on purpose: FL6 neuters only the stability test of the re-read (the locked set stays the
first read and the late-born child keeps a failed_final parent); FL7 reinstates the old order (lock the grown
set on top of the rows held). Both are layered with the new `v_failed_reread_anchored` stand-down. The anti-skip
half moves with it: `ci.yml`'s derivation table rows `test_fan_in_lock_order_race.sql` 5 -> 7 and
`test_bridge_outcomes_decision_delete_cascade.sql` 7 -> 8, and `ARMS_FLOOR` 328 -> 331 (`SENTINEL_FLOOR` stays
21), read off each file's own `ALL N ARMS EXECUTED` sentinel; `drift-check-scripts.test.ts` mirrors the pair.
Every dependent pin was seen RED at the old value first: the parser read `expected 755 to be 752` (armsSeen) and
`873 to be 866` (the needle count, and stepsSeen with it); the ARMS ratchet read `The corpus declares 755
twin(s) ... ARMS_FLOOR is 752`; the contract test read the derived sum 331 against 328, the table row 8 against
7, and `expected 1 to be 2` on the sentinel-text count, because the delete-cascade gate no longer prints the
`ALL 7 ARMS EXECUTED` text. It supersedes the 743 reading above as the latest dated one and is itself not a live
constant: read `FILES_FLOOR`, `ARMS_FLOOR`, `SENTINEL_FLOOR` and the anti-skip `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-15 (Phase 164.9.3.1 FANINGRAPH, round-3 review fix SFH M2): ONE arm arrived in an existing gate
file, none waived: FL8 in `supabase/tests/test_fan_in_lock_order_race.sql` (7 -> 8 arms, still LANE-ONLY: dblink).
No file joined. It drives `mark_compute_job_failed`'s bounded lock-phase retry to its 55P03 refusal, which until now
only a text anchor (`v_failed_bound_anchored`) pinned. A DATED reading of one full
`node scripts/mutation-runner/run.mjs` on the COMMITTED tree, exit 0: `scope: FULL 76/76 annotated files`,
`lane-concurrency: 4`, `coverage: files 76/103`, `arms: 756/756/0`, `biting: 756`, `lane-invocations: 756` plus 76
baseline / 76 restore legs (the two tallies agree), `unreachable: 27`, `lane-blocked: 0`,
`per-arm lane time: mean 2.1s over 756 arm run(s)`, `No defects.` Per-file row
`test_fan_in_lock_order_race.sql: sections 8 / judged 8 / annotated 8 / waived 0 / biting 8`. `ARMS_FLOOR` 755 -> 756;
`FILES_FLOOR` stays 76 and `WAIVED_CEILING` stays 0.
⚠️ How FL8 is deterministic, and the one thing it does not claim. The retry needs a descendant to have committed
between the cascade's first read of its closure and its re-read under the locks, ten times in a row; a real enqueue
cannot be timed to do that. So the gate renames the real `_fan_in_lock_rows` to `_fan_in_lock_rows_real` and installs
a wrapper under the old name that calls the REAL helper first and then commits ONE new waiting child of A through an
autonomous `dblink` connection (an INSERT, not an enqueue, so it takes no parent lock the cascade holds). One backend,
no blocker, no wait, no sleep. The function under test, `mark_compute_job_failed`, is the migration's own body. What the
seam does NOT exercise is the lock wait itself: the child appears after the helper returns rather than during a wait,
which the cascade cannot tell apart (FL6 and FL7 are the arms that hold a real lock wait). The seam is restored inside
the arm. It asserts exactly 10 late children, SQLSTATE 55P03 (never 55006), F still `running` with a byte-identical row
image, A byte-identical, every closure row still `done_pending_children` with no error and an untouched `updated_at`,
and no committed status transition. The twin replaces `IF v_attempt > 10 THEN` with `IF FALSE THEN` (layered with the
`v_failed_bound_anchored` stand-down), so the cascade finally finds a stable closure and fails everything. Also seen
RED by hand: the SQLSTATE changed to 55006, and the bound changed to 11.
The same round also changed the worker: `dispatch_tick` now matches SQLSTATE 55P03 from `mark_compute_job_failed`,
logs one ERROR with the original error kind and does not re-mark the job (a re-mark through the catch-all fallback
recorded `error_kind = 'unknown'`); `test_mark_failed_lock_bound_55p03_is_not_re_marked_unknown` pins it.
The anti-skip half moves with it: `ci.yml`'s derivation table row `test_fan_in_lock_order_race.sql` 7 -> 8 and
`ARMS_FLOOR` 331 -> 332 (`SENTINEL_FLOOR` stays 21); `drift-check-scripts.test.ts` mirrors the pair.
Every dependent pin was seen RED at the old value first: the parser read `expected 756 to be 755` (armsSeen) and
`875 to be 873` (stepsSeen and the needle count, +2 for the twin's two file edits); the ARMS ratchet read
`The corpus declares 756 twin(s) ... ARMS_FLOOR is 755`; the contract test read the derived sum 332 against 331 and the
race row as 8 against 7; the synthetic green log read `the per-file rows sum to 755 biting arm(s) but the aggregate
'biting:' line reports 756` until its race row moved. It supersedes the 755 reading above as the latest dated one and is
itself not a live constant: read `FILES_FLOOR`, `ARMS_FLOOR`, `SENTINEL_FLOOR` and the anti-skip `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER, plans 05 to 07): the gate file
`supabase/tests/test_commit_scenario_batch_fingerprint_sameday_empty.sql` (migration 20261027120000:
the D-02 same-day empty rule in `commit_scenario_batch`'s fingerprint recompute) arrived with five
arms, `sameday-empty-dropped`, `sameday-nonempty-kept`, `later-warnings-poll-kept`,
`warnings-empty-kept` and `older-empty-day-kept`, each on an `edit` step of the new migration, none
waived. The unpriced gate `test_commit_scenario_batch_fingerprint_unpriced.sql` was retargeted to
the same migration (decision O-2: its three `edit` fields now name the new body and its apply list
ends with it), with its two arms and its step count unchanged. A DATED reading of one full
`node scripts/mutation-runner/run.mjs` on that branch, no file edited during it:
`scope: FULL 78/78 annotated files`, `coverage: files 78/105`, `arms: 776/776/0`, `biting: 776`,
`lane-invocations: 776` plus 78 baseline / 78 restore legs, `unreachable: 27`, `lane-blocked: 0`,
per-file `sections 5 / judged 5 / annotated 5 / waived 0 / biting 5` for the new gate and
`sections 2 / judged 2 / annotated 2 / waived 0 / biting 2` for the unpriced one, `No defects.`,
exit 0. Every dependent pin was seen RED at the old value first: the parser read
`expected 776 to be 771` (armsSeen), `expected 892 to be 887` (stepsSeen and the needle count),
`expected 105 to be 104` (filesTotal) and `expected 78 to be 77` (filesAnnotated); the ratchets read
`RATCHET STALE: 78 of 105 gate files are now annotated but FILES_FLOOR is still 77` and
`The corpus declares 776 twin(s) ... ARMS_FLOOR is 771`; `node scripts/lint-sql-gates.mjs` printed
`scanned 105 file(s)` against a pin of 104; the synthetic green log's counts followed the run.
Not a live constant: read `FILES_FLOOR` and `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-10-20 (Phase 167.1.2.1.2 HISTORYREADER, review fix WR-01): the same gate file gained
a sixth arm, `sameday-empty-sibling-older`, with its TypeScript twins (Case I2 in
`latest-holdings-per-key.test.ts` and the sibling case in `fingerprint-sameday-empty-parity.test.ts`).
Two keys share one exchange account (a `duplicate` marker); the emptied key's rows and its clean empty
newest poll are dated D, the sibling's only rows D-1. The account's newest day must stay D, so the
sibling's rows drop out. Before the arm, adding `WHEN r.same_day_empty THEN NULL` to `key_day.day` or
filtering `account_newest` to `has_rows` passed every gate. Its twin is the first of those two edits
(`ELSE p.latest_day END AS day`, occurrences 1); the second was also run by hand and reddened the same
arm. The new TypeScript cases were seen RED with the reader's emptied-key reading set to null, while
Case I and the five other arms stayed green. A DATED reading of one full
`node scripts/mutation-runner/run.mjs`, no file edited during it: `scope: FULL 78/78 annotated files`,
`coverage: files 78/105`, `arms: 777/777/0`, `biting: 777`, `lane-invocations: 777` plus 78 baseline /
78 restore legs, `unreachable: 27`, `lane-blocked: 0`, per-file `sections 6 / judged 6 / annotated 6 /
waived 0 / biting 6` for the sameday_empty gate, `No defects.`, exit 0. `ARMS_FLOOR` 776 -> 777
(`FILES_FLOOR` stays 78, `WAIVED_CEILING` stays 0). Every dependent pin was seen RED at the old value
first: the parser read `expected 777 to be 776` (armsSeen) and `expected 893 to be 892` (stepsSeen and
the needle count); the ratchets read `The corpus declares 777 twin(s) ... ARMS_FLOOR is 776` and
`expected 777 to be 776` (totalAnchored); `gate-family-meta` read the new `ARMS_FLOOR=777` as an
unregistered threshold site; the synthetic green log's counts followed the run. Not a live constant:
read `ARMS_FLOOR` by SYMBOL.

⚠️ CURRENCY 2026-12-01 (Phase 248 SQLGATES2, plan 02): twelve twinned arms joined two gate files that
already counted toward `FILES_FLOOR`. `test_strategies_anon_grants.sql` gained `GRANT 5a` (every
`HIDDEN_COLUMN_EXEMPTIONS` entry names a live column) and `GRANT 5b` (no entry is a column anon can
SELECT), 7 -> 9 arms, twins edit the exemption array declaration. `test_strategy_analytics_trade_fetch_provenance.sql`
gained `1b`, `2b`, `3b` (the series_provenance halves of the type, nullability and default arms), `4b`
(the CHECK's `pg_get_constraintdef`), `7` and `7b` (a non-owner and anon read nothing of an unpublished
row, behind the `7-OWN` positive control), `8` and `8b` (an authenticated owner cannot write either
column), `9` and `9b` (the real stamp trigger's states on a computing row), 7 -> 17 arms. Its
`RED-UNDER-SETUP` chain grew from 7 to 29 entries so the pg-lane applies the real
`strategy_analytics_stamp_computing_started_trigger`. A DATED reading, taken on the plan's own tree:
`--parse-only` printed `coverage: files 102/129` and `arms: 0/1140/0` with `No static defects`; the
DIAGNOSTIC `--file` runs printed `arms: 9/9/0`, `biting: 9` (row `sections 8 / judged 9 / annotated 9 /
waived 0 / biting 9`) and `arms: 17/17/0`, `biting: 17`, `lane-invocations: 17` (row `sections 10 / judged
17 / annotated 17 / waived 0 / biting 17`), every arm `RED (identity ok)`; the exit-0 `--subset-from` run
over both files printed `arms: 26/26/0`, `biting: 26`. Per-arm lane time of the chained provenance gate:
mean 3.0 s on the `--file` run (3.9 to 4.2 s for the arms behind the 29-entry chain's role switches and
trigger seeds) and mean 2.5 s on its one-file `--subset-from` run, against about 1.9 s before the chain
grew. `ARMS_FLOOR` 1128 -> 1140 (`FILES_FLOOR` stays 102, `WAIVED_CEILING` stays 0). The vacuity guards
`7-SETUP`, `7-OWN` and `9-SETUP` carry no twin of their own (a twin would move the floors), so each was
seen RED once as the first failure under a scratch-lane `--post-apply` neuter. The manual rollback
`supabase/migrations/down/20261010130000-rollback.sql` now copies and counts both columns into an
access-revoked backup table before any DROP, proven RED three ways and GREEN on the pg-lane. This entry is
history, not a live constant: read `FILES_FLOOR`, `ARMS_FLOOR` and `WAIVED_CEILING` by SYMBOL from
`scripts/mutation-floors.mjs`.

## 2026-12-01 - Phase 248 SQLGATES2, fix round 1 (SFH-2): the apply-test ledger-class CASE gate

New gate `supabase/tests/test_apply_test_ledger_class.sql` runs the identical `CASE` the `Push migrations to
TEST` step uses over a temp table of fixture rows (seeded prefix, local-lane "not executed" sentence, NULL, empty,
blank and NULL-only arrays, real SQL, and a real first statement with a leading comment) and raises on any
misclassification. Five arms (`LEDGER-CLASS 1a`, `1b`, `2a`, `2b`, `3`), each with an `edit` twin on the gate's
own CASE copy. MEASURED: `--parse-only` printed `coverage: files 103/130` and `arms: 0/1145/0` with
`No static defects`; the exit-2-by-design DIAGNOSTIC run of the file printed `arms: 5/5/0`, `biting: 5`,
`lane-invocations: 5` (row `sections 3 / judged 5 / annotated 5 / waived 0 / biting 5`), every arm
`RED (identity ok)`. `FILES_FLOOR` 102 -> 103, `ARMS_FLOOR` 1140 -> 1145 (`WAIVED_CEILING` stays 0). A vitest
pin in `src/__tests__/supabase-migrate-test-first.test.ts` asserts the gate's CASE and the workflow's are the same
text after whitespace normalisation. This entry is history, not a live constant: read `FILES_FLOOR`,
`ARMS_FLOOR` and `WAIVED_CEILING` by SYMBOL from `scripts/mutation-floors.mjs`.

## 2026-12-14 - Phase 285.1 ANONGRANTS, plan 09: the anon dollar-column revoke gate

New gate `supabase/tests/test_anon_dollar_columns_revoke.sql` pins migration
`20261211120000_anon_dollar_columns_revoke.sql`: anon holds no SELECT on `strategies.aum` or on
`strategy_analytics.trade_metrics`, `volume_metrics` and `exposure_metrics` (arms C1 to C4), a real
anon read of a revoked column is refused 42501 naming its table while a neighbour column still reads
(B1, B2), authenticated and service_role keep all four (K1), the lazy-metrics function keeps its
posture (F3), its exposure panel answers an empty object for anon, authenticated and service_role with
series rows seeded (F1), and the equity panel still answers (F2). Ten arms, each with a prose
`RED-UNDER` and a `RED-UNDER-M` twin, and one `RED-UNDER-SETUP`. The two existing anon-grant gates,
`test_strategies_anon_grants.sql` and `test_strategy_analytics_anon_grants.sql`, gained
`HIDDEN_COLUMN_EXEMPTIONS` entries with a reason each (plan 08) and add no arm.

A DATED reading, taken on the merged tree (origin/main `4ca9b6d56`): the exit-0 full
`node scripts/mutation-runner/run.mjs` run on the committed tree (an earlier full run printed the same counts but exited 1 on its
`dirty-checkout` guard, because the floors were being edited while it ran; the lane-time mean is load-dependent) printed `scope: FULL 107/107 annotated files`,
`coverage: files 107/134`, `lane-blocked: 0 file(s)`, `arms: 1225/1225/0`, `biting: 1225`,
`lane-invocations: 1225` (the two independent tallies agree) and `per-arm lane time: mean 4.3s over 1225
arm run(s)`; the new file's row read `sections 10 / judged 10 / annotated 10 / waived 0 / biting 10`.
`FILES_FLOOR` 106 -> 107, `ARMS_FLOOR` 1215 -> 1225 (`WAIVED_CEILING` stays 0). The `sql-tests` anti-skip
floors in `.github/workflows/ci.yml` moved with the file set, `SENTINEL_FLOOR` 42 -> 43 and `ARMS_FLOOR`
663 -> 673, read off the file's own `ALL 10 ARMS EXECUTED` sentinel and re-derived by
`ci-anti-skip-gate.contract.test.ts`. The parser pins in `mutation-annotation-parser.test.ts`
(`armsSeen` 1225, `filesTotal` 134, `filesAnnotated` 107, one more `edit` needle), the `scanned 134 file`
pin in `lint-sql-gates.test.ts` and the two `KNOWN_THRESHOLD_SITES` keys in `gate-family-meta.test.ts`
moved in the same plan, each seen RED at its old value first. This entry is history, not a live
constant: read `FILES_FLOOR`, `ARMS_FLOOR` and `WAIVED_CEILING` by SYMBOL from
`scripts/mutation-floors.mjs`, and the `sql-tests` floors by `grep -n 'SENTINEL_FLOOR=' .github/workflows/ci.yml`.

## 2026-12-20 - Phase 297 DOLLARREAD, plan 04: the gated dollar-figures read gate

New gate `supabase/tests/test_read_strategy_dollar_figures.sql` pins migration
`20261220120000_read_strategy_dollar_figures.sql`: the SECURITY DEFINER batch read
`public.read_strategy_dollar_figures(uuid[])` returns `strategies.aum` and `strategy_analytics.trade_metrics`,
`volume_metrics` and `exposure_metrics` only to a strategy's owner (any status) or to an approved allocator
(published strategies only). Twenty-four arms, each with a prose `RED-UNDER` and a `RED-UNDER-M` twin and one
`RED-UNDER-SETUP`: the function's posture (FN-ONE to FN-SHAPE), its ACL (ACL-PUBLIC to ACL-SVC), the seed, the
admit and refuse arms (OWN-PUB to SAME-EMPTY), BATCH (a lost array scope), and PARITY, which runs the function as
one persona per row of a 54-row literal truth table that the frontend `canViewAum` predicate is later pinned
against.

A DATED reading, taken on the merged tree (origin/main `cb1825722`): the exit-0 full
`node scripts/mutation-runner/run.mjs` run on the committed tree (an earlier full run printed the same counts but
exited 1 on one defect, the restore leg of `test_cron_runs_rls.sql`, a file this phase does not touch, that exited
1 after 4.9s and went green in 0.9s and 2.7s on a standalone rerun of that file; the run that counts is the
second, with no edit during it) printed `scope: FULL 108/108 annotated files`, `coverage: files 108/135`,
`lane-blocked: 0 file(s)`, `arms: 1249/1249/0`, `biting: 1249`, `lane-invocations: 1249` (the two independent
tallies agree) and `per-arm lane time: mean 1.6s over 1249 arm run(s)`; the new file's row read
`sections 24 / judged 24 / annotated 24 / waived 0 / biting 24`. `FILES_FLOOR` 107 -> 108, `ARMS_FLOOR`
1225 -> 1249 (`WAIVED_CEILING` stays 0). The `sql-tests` anti-skip floors in `.github/workflows/ci.yml` moved with
the file set, `SENTINEL_FLOOR` 43 -> 44 and `ARMS_FLOOR` 673 -> 697, read off the file's own
`ALL 24 ARMS EXECUTED` sentinel and re-derived by `ci-anti-skip-gate.contract.test.ts`. The parser pins in
`mutation-annotation-parser.test.ts` (`armsSeen` 1249, `stepsSeen` and `needles.length` 1365, `filesTotal` 135,
`filesAnnotated` 108), the `scanned 135 file` pin in `lint-sql-gates.test.ts`, the synthetic FULL and SUBSET logs
in `mutation-runner-floors.test.ts` and the two `KNOWN_THRESHOLD_SITES` keys in `gate-family-meta.test.ts` moved
in the same plan, each seen RED at its old value first. This entry is history, not a live constant: read
`FILES_FLOOR`, `ARMS_FLOOR` and `WAIVED_CEILING` by SYMBOL from `scripts/mutation-floors.mjs`, and the
`sql-tests` floors by `grep -n 'SENTINEL_FLOOR=' .github/workflows/ci.yml`.

### 2026-12-20 - Phase 297 DOLLARREAD, PR-1 review fix (SFH-M2): one more arm

The same gate gained a 25th arm, `NO-ANALYTICS`: an owner strategy with no `strategy_analytics` row still
answers exactly one row, the `aum` set and the three blobs null. Its twin turns the function's `LEFT JOIN` into a
plain `JOIN`; without the arm that regression would silently drop an owner's `aum` while every seeded strategy
(each carries an analytics row) stayed green. A DATED reading: a full `node scripts/mutation-runner/run.mjs` run on the
committed tree printed `scope: FULL 108/108 annotated files`, `coverage: files 108/135`, `arms: 1250/1250/0`,
`biting: 1250`, `lane-invocations: 1250` (the two independent tallies agree) and the new file's row read
`sections 25 / judged 25 / annotated 25 / waived 0 / biting 25`. `ARMS_FLOOR` 1249 -> 1250 (`FILES_FLOOR` stays 108,
`WAIVED_CEILING` stays 0). The `sql-tests` anti-skip `ARMS_FLOOR` in `.github/workflows/ci.yml` moved 697 -> 698
(`SENTINEL_FLOOR` stays 44), read off the file's own `ALL 25 ARMS EXECUTED` sentinel. The pins moved in the same
commit, each seen RED at its old value first: `armsSeen` 1250, `stepsSeen` and `needles.length` 1366 in
`mutation-annotation-parser.test.ts`; the synthetic logs in `mutation-runner-floors.test.ts`; the `ARMS_FLOOR` key in
`gate-family-meta.test.ts`; `ARMS_FLOOR=698` in `drift-check-scripts.test.ts`. The same round widened `ALLOC-DRAFT`
to every non-published status (`draft`, `private`, `pending_review`, `archived`; no arm added) and corrected the
`ACL-SVC` rationale: a `service_role` caller has no `auth.uid()`, so the function always answers it an empty set by
design, and service-role readers keep reading the tables directly. This entry is history, not a live constant:
read `ARMS_FLOOR` by SYMBOL from `scripts/mutation-floors.mjs`.

## 2026-12-20 - Phase 297 DOLLARREAD, PR-3, plan 16: the authenticated dollar-column revoke gate

New gate `supabase/tests/test_authenticated_dollar_columns_revoke.sql` pins migration
`20261220150000_authenticated_dollar_columns_revoke.sql`: a table-level `REVOKE SELECT` from `authenticated` on
`public.strategies` and `public.strategy_analytics`, then a catalogue-derived column re-grant that leaves out
`strategies.aum` and `strategy_analytics.trade_metrics`, `volume_metrics` and `exposure_metrics`. A signed-in user
who is neither owner nor approved allocator is refused each of the four with 42501, and the owner and approved
allocator read them through `public.read_strategy_dollar_figures(uuid[])`. Nineteen arms, each with a prose
`RED-UNDER` and a `RED-UNDER-M` twin and one `RED-UNDER-SETUP` that lists the PR-3 migration last: the catalogue
arms (CA-*), the seed, the refusal arms (BA-*), the column sweep with its per-table exemption arrays and the
exemption-integrity arms on both tables, the keep arms, and the gated path. The sweep fails on any column added
to either table that nobody granted to `authenticated`, which is the ADD-COLUMN guard.

Three 285.1 gates assumed `authenticated` holds table-level `SELECT` and were rewritten in the same PR, each
keeping its arm count: `test_strategy_analytics_anon_grants.sql` (KEEP 1 reads `authenticated`'s column grant on
`computed_at`, twin a column revoke), `test_anon_dollar_columns_revoke.sql` (K1 reads the four `service_role` rows
only) and `test_strategies_anon_grants.sql` (KEEP 1 pins per-role verbs plus the `api_key_id` column `SELECT`).

A DATED reading, taken on the merged tree (origin/main `78b99a19d`, Phase 290 FXRATES, which touches no migration,
gate, floor or census file): the exit-0 full `node scripts/mutation-runner/run.mjs` run on the committed tree (an
earlier full run, before the floors moved, printed the same counts and also exited 0) printed
`scope: FULL 109/109 annotated files`, `coverage: files 109/136`, `lane-blocked: 0 file(s)`,
`arms: 1269/1269/0`, `biting: 1269`, `lane-invocations: 1269` (the two independent tallies agree) and
`per-arm lane time: mean 1.9s over 1269 arm run(s)`; the new file's row read
`sections 19 / judged 19 / annotated 19 / waived 0 / biting 19`. `FILES_FLOOR` 108 -> 109, `ARMS_FLOOR`
1250 -> 1269 (`WAIVED_CEILING` stays 0). The `sql-tests` anti-skip floors in `.github/workflows/ci.yml` moved with
the file set, `SENTINEL_FLOOR` 44 -> 45 and `ARMS_FLOOR` 698 -> 717, read off the file's own
`ALL 19 ARMS EXECUTED` sentinel and re-derived by `ci-anti-skip-gate.contract.test.ts`. The parser pins in
`mutation-annotation-parser.test.ts` (`armsSeen` 1269, `stepsSeen` and `needles.length` 1372, `filesTotal` 136,
`filesAnnotated` 109), the `scanned 136 file` pin in `lint-sql-gates.test.ts`, the synthetic FULL and SUBSET logs
in `mutation-runner-floors.test.ts`, the two `KNOWN_THRESHOLD_SITES` keys in `gate-family-meta.test.ts` and the
`SENTINEL_FLOOR` / `ARMS_FLOOR` pin in `drift-check-scripts.test.ts` moved in the same plan, each seen RED at its
old value first. This entry is history, not a live constant: read `FILES_FLOOR`, `ARMS_FLOOR` and
`WAIVED_CEILING` by SYMBOL from `scripts/mutation-floors.mjs`, and the `sql-tests` floors by
`grep -n 'SENTINEL_FLOOR=' .github/workflows/ci.yml`.

## 2026-12-21 - Phase 294 KEYREMOVAL, plan 08: the key-lifecycle recompute and tombstone gates

Two new gates pin migration `20261221120000_key_lifecycle_tombstone.sql`, PR1 of the phase.
`supabase/tests/test_key_lifecycle_recompute.sql` pins the recompute side: the private helper
`public._enqueue_lifecycle_recompute(text, uuid)` (fold into an in-flight compose, reuse a sole failed_retry row, raise
`LIFECYCLE_RECOMPUTE_RACED` as 40001 after one retry, never refuse), the two-argument
`public.disconnect_allocator_api_key(uuid, text)`, the reconnect and delete enqueues and the owner-scoped status read
`public.get_allocator_recompute_state`; 38 arms, each with a prose
`RED-UNDER` and a `RED-UNDER-M` twin. `supabase/tests/test_key_lifecycle_tombstone.sql` pins the tombstone side:
`public.delete_allocator_api_key` now wipes the five credential columns and sets `deleted_at` instead of deleting the
row, refuses a strategy-linked key, the sweeps tombstone a history-bearing orphan without enqueuing, `DELETE` on
`public.api_keys` is revoked from `authenticated` and `anon`, and a reconnect of a tombstone is refused (`KEY_DELETED`,
55000); 56 arms with the same twin discipline. One existing gate gained a twin: `test_api_keys_account_identity.sql` 45 -> 46.

A DATED reading, taken on the merged tree (origin/main `c4b74f1c8`, which touches no migration, gate, floor or census
file of this phase): ONE exit-0 full `node scripts/mutation-runner/run.mjs` run printed
`scope: FULL 111/111 annotated files`, `coverage: files 111/138`, `lane-blocked: 0 file(s)`,
`arms: 1364/1364/0`, `biting: 1364`, `lane-invocations: 1364` (the two independent tallies agree) and
`per-arm lane time: mean 10.7s over 1364 arm run(s)` on a loaded shared machine; the two new files' rows read
`sections 38 / judged 38 / annotated 38 / waived 0 / biting 38` and
`sections 56 / judged 56 / annotated 56 / waived 0 / biting 56`. `FILES_FLOOR` 109 -> 111, `ARMS_FLOOR` 1269 -> 1364
(`WAIVED_CEILING` stays 0). The `sql-tests` anti-skip floors in `.github/workflows/ci.yml` moved with the file set,
`SENTINEL_FLOOR` 45 -> 47 and `ARMS_FLOOR` 717 -> 811, read off each file's own `ALL 38 ARMS EXECUTED` and
`ALL 56 ARMS EXECUTED` sentinel and re-derived by `ci-anti-skip-gate.contract.test.ts`. The parser pins in
`mutation-annotation-parser.test.ts` (`armsSeen` 1364, `stepsSeen` and `needles.length` 1422, `filesTotal` 138,
`filesAnnotated` 111), the `scanned 138 file` pin in `lint-sql-gates.test.ts`, the synthetic FULL and SUBSET logs in
`mutation-runner-floors.test.ts`, the two `KNOWN_THRESHOLD_SITES` keys in `gate-family-meta.test.ts` and the
`SENTINEL_FLOOR` / `ARMS_FLOOR` pin in `drift-check-scripts.test.ts` moved in the same plan, each seen RED at its old
value first. This entry is history, not a live constant: read `FILES_FLOOR`, `ARMS_FLOOR` and `WAIVED_CEILING` by SYMBOL
from `scripts/mutation-floors.mjs`, and the `sql-tests` floors by `grep -n 'SENTINEL_FLOOR=' .github/workflows/ci.yml`.

**2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes WR-02, WR-03, SFH-01).** The review of the migration PR added nine
twinned arms and no file: `test_key_lifecycle_tombstone.sql` 56 -> 59 (`KD-SWEEP-CRON-SPARE-STRATEGIES`, `-SK`, `-HOLDINGS`,
layered twins that remove a cron step-4 probe together with its in-loop re-check) and `test_key_lifecycle_recompute.sql`
38 -> 44 (`KR-STATUS-INFLIGHT`, `KR-STATUS-UPDATED`, `FN-LOCK-HELPER`, `KR-RACE-INFLIGHT-ALLOC`, `KR-RACE-INFLIGHT-KEY`,
`KR-RACE-OTHER-UNIQUE`). A DATED reading: ONE exit-0 full `node scripts/mutation-runner/run.mjs` run on the final bytes printed
`scope: FULL 111/111 annotated files`, `coverage: files 111/138`, `arms: 1373/1373/0`, `biting: 1373`,
`lane-invocations: 1373` and `per-arm lane time: mean 7.6s over 1373 arm run(s)`; the two rows read
`sections 44 / judged 44 / annotated 44 / waived 0 / biting 44` and `sections 59 / judged 59 / annotated 59 / waived 0 / biting 59`.
`ARMS_FLOOR` 1364 -> 1373 (`FILES_FLOOR` stays 111, `WAIVED_CEILING` 0); the `sql-tests` anti-skip `ARMS_FLOOR` 811 -> 820
(`SENTINEL_FLOOR` stays 47). Two arm-order lessons are recorded in the gate headers: an arm that reconnects a key must run
after `KR-RECONNECT` and `KR-RECONNECT-FOLD`, or the runner names it first under their twins. This entry is history, not a live constant.

**2026-12-21 (Phase 294 KEYREMOVAL, PR1 review fixes round 2: R2-01, R2-02, R2-03).** The second review round added five
twinned arms and no file: `test_key_lifecycle_tombstone.sql` 59 -> 63 (`KD-SWEEP-CRON-NOHIST-STRATEGIES`, `-SK` and `-HOLDINGS`,
the history-free twins that hold step 3 of the draft cron once the orphan-sweep gate's spared keys carry a history, and
`KD-SWEEP-CRON-RECHECK-LINK`, which holds the in-loop strategy-link re-check with a test-local trigger) and
`test_key_lifecycle_recompute.sql` 44 -> 45 (`KR-STATUS-FINISHED`). A DATED reading: ONE exit-0 full `node scripts/mutation-runner/run.mjs` run on the final bytes printed
`scope: FULL 111/111 annotated files`, `coverage: files 111/138`, `arms: 1378/1378/0`, `biting: 1378`,
`lane-invocations: 1378` and `per-arm lane time: mean 2.9s over 1378 arm run(s)` (a lightly loaded machine; an earlier attempt at a load
average near 90 ran at about 50 s per arm and was stopped); the two rows read
`sections 45 / judged 45 / annotated 45 / waived 0 / biting 45` and `sections 63 / judged 63 / annotated 63 / waived 0 / biting 63`.
`ARMS_FLOOR` 1373 -> 1378 (`FILES_FLOOR` stays 111, `WAIVED_CEILING` 0); the `sql-tests` anti-skip `ARMS_FLOOR` 820 -> 825
(`SENTINEL_FLOOR` stays 47). The run was on the tree at commit `a2a8b6ad3`; the follow-up commit moves comments and one fixture figure only. CI's `sql-mutation` on the PR head runs it again. This entry is history, not a live constant.

**2026-12-22 (Phase 294 KEYREMOVAL, migration 20261222010000_draft_sweep_keeps_key_with_holdings.sql).** One twinned arm and no file:
`test_key_lifecycle_tombstone.sql` 63 -> 64 (`KD-SWEEP-IFUNREF-HOLDINGS`: the draft route's sweep leaves a key that carries
holdings alone). The five other `KD-SWEEP-IFUNREF-*` twins now edit this migration, because it holds the function's newest body.
A DATED reading: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1379/0`; the `--file` run of the gate printed `arms: 64/64/0`, `biting: 64`. `ARMS_FLOOR` 1378 -> 1379
(`FILES_FLOOR` stays 111, `WAIVED_CEILING` 0); the `sql-tests` anti-skip `ARMS_FLOOR` 825 -> 826 (`SENTINEL_FLOOR` stays 47).
The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history, not a live constant.

**2026-12-22 (Phase 304 SENTRYALERTS, migration 20261222180000_ops_staleness_recovery_repost.sql).** Seven twinned arms and no file:
`test_ops_staleness_check.sql` 38 -> 45 (`R1` to `R7`: a refused recovered notice is sent again until one is accepted, and a new
outage pages as before). Every other edit twin of that gate now edits this migration, because it holds the function's newest body.
A DATED reading: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1386/0`; the `--file` run of the gate printed `arms: 45/45/0`, `biting: 45`. `ARMS_FLOOR` 1379 -> 1386
(`FILES_FLOOR` stays 111, `WAIVED_CEILING` 0); the `sql-tests` anti-skip `ARMS_FLOOR` 826 -> 833 (`SENTINEL_FLOOR` stays 47).
The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history, not a live constant.

**2026-12-22 (Phase 303 ERASEBOOK, migration 20261222230000_sanitize_user_erases_derived_book.sql).** Thirteen twinned arms and no file:
`test_key_lifecycle_tombstone.sql` 64 -> 77 (`KD-LIFECYCLE-KEEPS-DERIVED`: a disconnect and a reconnect keep the derived book;
`KD-SANITIZE-DERIVED`, `-FAMILIES`, `-CONTROL`: `sanitize_user` erases every derived row of the subject and no other allocator's;
`KD-ERASED-WRITE-DROPPED`, `-LIVE-NAME`, `-RENAMED`, `-LOCK`, `KD-SANITIZE-REPEAT`: a late worker write for an erased user is dropped under the
profile lock, a live user named `[deleted]` keeps theirs, a rename does not lift it, and a repeat call removes a leftover row; `KD-SANITIZE-SCENARIOS`, `-CONTROL`: the subject's scenarios and share links go;
`KD-ERASED-SCENARIO-DROPPED`: an erased user cannot save a scenario;
`KD-SANITIZE-REPEAT-SCENARIOS`: a repeat call removes a scenario saved after the first).
The `KD-SANITIZE-HOLDINGS` twin now edits this migration, because it holds the function's newest body.
A DATED reading: `--parse-only` printed `coverage: files 111/138`, `arms: 0/1399/0`; the `--file` run of the gate printed `arms: 77/77/0`, `biting: 77`. `ARMS_FLOOR` 1386 -> 1399
(`FILES_FLOOR` stays 111, `WAIVED_CEILING` 0); the `sql-tests` anti-skip `ARMS_FLOOR` 833 -> 846 (`SENTINEL_FLOOR` stays 47).
The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history, not a live constant.

**2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223010000_tighten_direct_database_access.sql).** One new gate file, fourteen twinned arms:
`test_direct_database_access.sql` pins what the two client roles reach when they talk to the database directly. Four server-only functions
are not callable by `anon` or `authenticated` and stay callable by `service_role` (`FN-*`); a new function in schema `public` is not
granted to a client role by default (`DEFAULT-FN`); every SECURITY DEFINER function a client role can call is on the file's own list
(`CENSUS-ANON`, `CENSUS-AUTH`); `position_snapshots` rows go to the strategy's owner only (`PS-*`); an intro request is not directly
updatable, and a signed-in insert names only the route's columns (`CR-*`). New lane fixture `50-fixture-direct-access-columns.sql`.
A DATED reading: `--parse-only` printed `coverage: files 112/139`, `arms: 0/1413/0`; the `--file` run of the gate printed `arms: 14/14/0`, `biting: 14`. `FILES_FLOOR` 111 -> 112, `ARMS_FLOOR` 1399 -> 1413 (`WAIVED_CEILING` 0); the `sql-tests` anti-skip
`SENTINEL_FLOOR` 47 -> 48 and `ARMS_FLOOR` 846 -> 860. The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history,
not a live constant.

**2026-12-23 (Phase 305 ACCESSLOCK, PR-2, migrations 20261223030000 and 20261223040000).** One new gate file and nineteen twinned arms:
`test_profiles_and_strategy_references.sql` (14) pins who reads a profile (`PR-*`) and which strategies a signed-in caller can reference from
`bridge_outcomes` and `portfolio_strategies` (`REF-*`); `test_key_lifecycle_tombstone.sql` 77 -> 82 (`KD-CREDS-*`: a strategy
that stops using its key loses the credential copy on its verifications, and no client role selects it). New lane fixtures
`51-fixture-verification-credentials.sql` and `52-fixture-portfolio-grants.sql`.
A DATED reading: `--parse-only` printed `coverage: files 113/140`, `arms: 0/1432/0`; the `--file` runs printed `arms: 14/14/0` for the new gate and `arms: 82/82/0` for test_key_lifecycle_tombstone.sql. `FILES_FLOOR` 112 -> 113, `ARMS_FLOOR` 1413 -> 1432 (`WAIVED_CEILING` 0); the `sql-tests` anti-skip
`SENTINEL_FLOOR` 48 -> 49 and `ARMS_FLOOR` 860 -> 879. The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history,
not a live constant.

**2026-12-23 (Phase 305 ACCESSLOCK, migration 20261223050000_founder_intro_names_its_kind.sql).** Three twinned arms join
`test_contact_requests_insert_intro_authz.sql` (15 -> 18): the founder's `send_intro_with_decision` is called with a strategy being
replaced (`INTRO-REPLACES`) and without one (`INTRO-ADDS`), and each call must leave one request linked to one decision of
the right kind. `INTRO-CANDIDATE` deletes the match
batch a decision came from: the decision stays, without the link. `ARMS_FLOOR` 1432 -> 1435 (`FILES_FLOOR` stays 113, `WAIVED_CEILING` 0); the `sql-tests` anti-skip `ARMS_FLOOR`
879 -> 882 (`SENTINEL_FLOOR` stays 49). This entry is history, not a live constant.

**2026-12-23 (Phase 294 KEYREMOVAL, migration 20261224052000_cron_sweep_locks_key_first.sql).** One file and nine twinned arms: `test_key_link_race.sql`
(`KR1` to `KR8`, LANE-ONLY on dblink), two real backends over a key removal racing a strategy link. `KR7` is the defect the migration fixes: the nightly
draft sweep hard-deleted a history-free key although a link to it had just committed; its twin puts the shipped step back. `KR8`: the sweep
does not wait for a key in use. `KD-SWEEP-CRON-SHARE-BATCH` (`test_key_lifecycle_tombstone.sql` 82 -> 83): a key whose row an earlier delete of the same
run changed is still swept. The nine
`KD-SWEEP-CRON-*` twins and `KD-SWEEP-NO-ENQUEUE` of `test_key_lifecycle_tombstone.sql` now edit this migration, because it holds the function's newest body.
A DATED reading: `--parse-only` printed `coverage: files 114/141`, `arms: 0/1441/0`; the `--file` runs printed `biting: 8` and `biting: 83`.
`FILES_FLOOR` 113 -> 114, `ARMS_FLOOR` 1432 -> 1441 (`WAIVED_CEILING` 0). The `sql-tests` anti-skip `SENTINEL_FLOOR` 49 -> 50 and `ARMS_FLOOR` 879 -> 888
(the new file is LANE-ONLY and is counted by its declared sentinel).
The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history, not a live constant.

⭐ **2026-12-23 (Phase 294 KEYREMOVAL, migration `20261224055000_draft_sweep_spares_submitted_and_older_key.sql`).** Ten arms join `test_key_lifecycle_tombstone.sql` (83 -> 93) and `KR9` joins `test_key_link_race.sql` (8 -> 9):
`KD-SWEEP-CRON-OLDER-KEY` and `-OLDER-MEMBER` (a key connected before the abandoned draft is kept) and `KD-SWEEP-CRON-SAME-TIME-KEY`
and `-SAME-TIME-MEMBER` (a key created in the draft's own transaction is still swept). The cron-sweep twins and those of `KR6` to `KR8`
now edit this migration, because it holds the function's newest body. `-SUBMITTED` (a strategy that was ever submitted is never swept), `-EDITED`,
`-WINDOW`, `-EDITED-WINDOWS` (30 days since the last edit, key windows included), `-NEW-KEY` (a key added to a composite draft counts) and `-WORKER-WRITE` (a job's write is no edit).
`KR9`: a save of the key windows that is in flight when the sweep reaches the draft keeps it; the twin drops the lock step of the sweep.
A DATED reading: `--parse-only` printed `coverage: files 114/141`, `arms: 0/1452/0`; the `--file` runs printed `biting: 9` and `biting: 93`.
`ARMS_FLOOR` 1441 -> 1452 (`FILES_FLOOR` stays 114, `WAIVED_CEILING` 0). The `sql-tests` anti-skip `ARMS_FLOOR` 888 -> 899.
The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history, not a live constant.
⭐ Merged on top of 20261223050000 (+3 INTRO arms): `ARMS_FLOOR` 1452 -> 1455, `sql-tests` `ARMS_FLOOR` 899 -> 902. This entry is history, not a live constant.

**2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056000_bridge_outcomes_stay_valid_and_owned.sql).** Four twinned arms in
`test_bridge_outcomes_decision_delete_cascade.sql` (8 -> 12): an outcome keeps its deleted voluntary decision instead of raising 23514
(`OD9`), a signed-in caller writes only the nine columns the outcome route sends (`OD10`), an outcome never becomes invalid by its age
(`OD11`), and a measured delta does not follow an outcome to another strategy (`OD12`). A DATED reading: the `--file` run of the gate
printed `arms: 12/12/0`, `biting: 12`. `ARMS_FLOOR` 1455 -> 1459 (`FILES_FLOOR` 114, `WAIVED_CEILING` 0); the `sql-tests` anti-skip
`ARMS_FLOOR` 902 -> 906. The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history, not a live constant.

⭐ **2026-12-23 (Phase 305 ACCESSLOCK, migrations `20261224056010_reviewed_strategy_columns_locked.sql`, `20261224056020_approval_before_strategy_and_share.sql` and `20261224056030_no_client_upload_to_storage.sql`).**
One file and eighteen twinned arms: `test_strategy_owner_limits.sql`. `LOCK-*` and `KEEP-*`: which strategy columns an owner may change while a strategy is published or
in review, that the category cannot be emptied, that the key may be replaced within one exchange account only, and that a draft, an archived strategy and the server stay unaffected. `STORAGE-WRITE` in `test_direct_database_access.sql` (14 -> 15): no policy lets a client write to storage. `MEMBERS`: a user writes no `strategy_keys` row directly. `APPROVE-*`: a strategy
or a share needs an approved account; revoking a share never does. `test_strategy_keys_rls.sql` keeps its arm count: RLS 2c, 3 and 3b became one twinned refusal arm.
Nine older gates seed their user as approved.
A DATED reading: `--parse-only` printed `coverage: files 115/142`, `arms: 0/1478/0`.
`FILES_FLOOR` 114 -> 115, `ARMS_FLOOR` 1459 -> 1478 (`WAIVED_CEILING` 0). The `sql-tests` anti-skip `SENTINEL_FLOOR` 50 -> 51 and `ARMS_FLOOR` 906 -> 925.

⭐ **2026-12-23 (Phase 294 KEYREMOVAL, migration `20261224056200_blocked_draft_does_not_stop_the_sweep.sql`).** Six arms join `test_key_lifecycle_tombstone.sql` (93 -> 99):
`KD-SWEEP-CRON-BLOCKED` (one draft that a foreign key refuses to let go does not keep the drafts of another owner) `-BLOCKED-REPORT` (the
sweep names that draft) `-OWNER-CAP` (one run takes at most 50 drafts of one owner) `-CAP-TURN` (not the same 50 every night) `-KEY-INDEX` (a key is looked up by index) and `-NO-FULL-READ` (the planner uses it). New lane fixture `53-fixture-allocation-events.sql`. The cron-sweep twins and those of `KR6` to `KR9` now edit this migration.
A DATED reading: `--parse-only` printed `coverage: files 115/142`, `arms: 0/1488/0`. `ARMS_FLOOR` 1478 -> 1488 (`FILES_FLOOR` stays 115, `WAIVED_CEILING` 0). The `sql-tests` anti-skip `ARMS_FLOOR` 925 -> 935.
Four more join `test_key_link_race.sql` (9 -> 13): `KR10` (a draft too heavy for the statement timeout is kept and named), `KR11` (no further draft after 4 seconds) `KR12` (slow drafts of one owner do not come first every night) and `KR13` (a late run still tries one draft).
The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history, not a live constant.

⭐ **2026-12-23 (Phase 305 ACCESSLOCK, migration `20261224056040_approval_names_the_review_it_saw.sql`).** Six arms join `test_strategy_owner_limits.sql` (18 -> 24).
`VERSION-*`: an approval finds no row when the strategy was edited, resubmitted or replaced after the review page was opened. `INPUTS-CHANGED` and `KEEP-INPUTS`: which changes make the stored figures out of date.
A DATED reading: `--parse-only` printed `coverage: files 115/142`, `arms: 0/1484/0`. `ARMS_FLOOR` 1478 -> 1484, `sql-tests` `ARMS_FLOOR` 925 -> 931. This entry is history, not a live constant.

**2026-12-23 (Phase 309 FLOWCARRY, migration 20261224056500_outcome_batch_rescores_and_fills_windows.sql).** Two arms, eleven twins, in
`test_bridge_outcome_deltas_derived.sql` (14 -> 16 arms, 33 -> 44 twins): a strategy or voluntary-add outcome fills its 90- and 180-day results
after its 30-day result landed, and a stored result is kept (`W2`), and each allocator with a window that landed gets one
`rescore_allocator` job (`Q1`). A DATED reading: the `--file` run of the gate
printed `arms: 44/44/0`, `biting: 44`. `ARMS_FLOOR` 1494 -> 1505 (`FILES_FLOOR` 115, `WAIVED_CEILING` 0); the `sql-tests` anti-skip
`ARMS_FLOOR` 941 -> 943. The FULL corpus run is CI's `sql-mutation` on the PR. This entry is history, not a live constant.

**2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056600_intro_requests_written_by_the_server.sql).** Ten arms are retired, because the policy they
tested is gone: the server alone writes an intro request now. `test_contact_requests_insert_intro_authz.sql` 18 -> 9 (ten `POL-*` arms go, `POL-GONE`
joins: with the grant back, no row policy admits a client INSERT) and `test_profiles_and_strategy_references.sql` 14 -> 13 (`PR-INTRO-INSERT`).
`CR-INSERT` in `test_direct_database_access.sql` now refuses any client INSERT. A DATED reading: `--parse-only` printed `coverage: files 115/142`,
`arms: 0/1495/0`. `ARMS_FLOOR` 1505 -> 1495 (`FILES_FLOOR` 115, `WAIVED_CEILING` 0); the `sql-tests` anti-skip `ARMS_FLOOR` 943 -> 933. This entry is history, not a live constant.

**2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056700_internal_columns_and_unused_rules.sql).** `test_internal_columns_and_unused_rules.sql` joins (5 arms): the client roles read none of eleven internal columns of
`strategies` and `strategy_analytics` (`COLS-STRATEGY`, `COLS-ANALYTICS`), the server still reads them (`COLS-SERVER`), and two unused access rules stay gone
(`INVITE-UPDATE`, `LEGACY-REQUESTS`). New lane fixture `57-fixture-internal-columns.sql`. A DATED reading: `--parse-only` printed `coverage: files 116/143`,
`arms: 0/1500/0`. `FILES_FLOOR` 115 -> 116, `ARMS_FLOOR` 1495 -> 1500 (`WAIVED_CEILING` 0); the `sql-tests` anti-skip `SENTINEL_FLOOR` 51 -> 52 and `ARMS_FLOOR` 933 -> 938. This entry is history, not a live constant.

**2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056800_upload_keeps_its_label.sql).** Two arms join `test_get_published_trust_signals.sql` (5 -> 7): a strategy that began as an uploaded file keeps its upload label
when a newer verification row is written (`6`) and when its own row is rewritten (`7`). A DATED reading: `--parse-only` printed `coverage: files 116/143`,
`arms: 0/1502/0`. `ARMS_FLOOR` 1500 -> 1502 (`FILES_FLOOR` 116, `WAIVED_CEILING` 0). The gate has no sentinel, so the `sql-tests` floors do not move. This entry is history, not a live constant.

**2026-12-24 (Phase 305 ACCESSLOCK, migration 20261224056900_intro_request_reads.sql).** One arm, `CR-NOTE`, joins `test_direct_database_access.sql` (15 -> 16): the client roles read only the intro request columns the
app shows them. A DATED reading: `--parse-only` printed `arms: 0/1503/0`. `ARMS_FLOOR` 1502 -> 1503 (`FILES_FLOOR` 116, `WAIVED_CEILING` 0); the `sql-tests`
anti-skip `ARMS_FLOOR` 938 -> 939. This entry is history, not a live constant.

**2026-12-31 (migration 20261224057500_old_composite_failure_superseded.sql).** Three arms join `test_sync_status_marked_refresh_protected.sql`: a composite failure
that ended before the stored figures were computed no longer withholds the page (`Q1`), one that ended after them still does (`Q2`), and the rule reaches no other kind (`Q3`).
A DATED reading: `--parse-only` printed `arms: 0/1506/0`. `ARMS_FLOOR` 1503 -> 1506 (`FILES_FLOOR` 116, `WAIVED_CEILING` 0); the `sql-tests` floor moves 939 -> 942. This entry is history, not a live constant.

**2026-12-30 (Phase 305 ACCESSLOCK, migration 20261224058000_sanitize_user_erases_identity_and_text.sql).** One new gate file, `test_sanitize_user_personal_text.sql` (26 twinned arms): one arm per statement
that `sanitize_user` gained, plus `E-RUN`, `E-KEEP`, `E-REPEAT` and `E-FILL`. New lane fixture `54-fixture-sanitize-personal-text.sql`. The `sanitize_user` twins of
`test_key_lifecycle_tombstone.sql` now edit this migration, which holds the newest body. A DATED reading: `--parse-only` printed `coverage: files 117/144`, `arms: 0/1529/0`.
`FILES_FLOOR` 116 -> 117, `ARMS_FLOOR` 1503 -> 1529 (`WAIVED_CEILING` 0); the `sql-tests` anti-skip `SENTINEL_FLOOR` 52 -> 53 and `ARMS_FLOOR` 939 -> 965. This entry is history, not a live constant.

**2026-12-31 (Phase 308 TRUEPANELS, migration 20261224058900_drop_erased_strategy_write.sql).** One new gate file, `test_trades_erased_owner.sql` (4 twinned arms): a trade written for an erased owner is not stored (`TE-INSERT`), an
upsert does not write into an existing row of theirs (`TE-UPSERT`), a write locks its owner's profiles row (`TE-LOCK`), and nobody but its owner may call the trigger function (`TE-ACL`). New lane
fixture `58-fixture-trades-fill-columns.sql`. A DATED reading: `--parse-only` printed `coverage: files 118/145`, `arms: 0/1550/0`. `FILES_FLOOR` 117 -> 118, `ARMS_FLOOR` 1546 -> 1550 (`WAIVED_CEILING` 0); the
`sql-tests` anti-skip `SENTINEL_FLOOR` 53 -> 54 and `ARMS_FLOOR` 982 -> 986. This entry is history, not a live constant.

**2026-12-31 (Phase 308 TRUEPANELS, migration 20261224059200_deletion_request_insert_columns.sql).** One new gate file, `test_deletion_request_insert.sql` (14 twinned arms, all `sql` twins): a signed-in user may insert `user_id` and no other column of `data_deletion_requests`, one arm per column,
for their own account only and with one open request at a time; the server's insert, a new request after an answered one and rows from before the rule stay possible. New lane fixture `59-fixture-deletion-requests.sql`. A DATED reading:
`--parse-only` printed `coverage: files 119/146`, `arms: 0/1564/0`. `FILES_FLOOR` 118 -> 119, `ARMS_FLOOR` 1550 -> 1564 (`WAIVED_CEILING` 0); the `sql-tests` anti-skip `SENTINEL_FLOOR` 54 -> 55 and `ARMS_FLOOR` 986 -> 1000.
This entry is history, not a live constant.
