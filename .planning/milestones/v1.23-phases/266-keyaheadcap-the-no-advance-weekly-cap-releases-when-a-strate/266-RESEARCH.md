# Phase 266: KEYAHEADCAP - Research

**Researched:** 2026-12-06
**Domain:** forward migration of a live SECURITY DEFINER pg_cron function plus a Python helper mirror, inside this repo's SQL-gate / mutation-runner / census machinery
**Confidence:** HIGH (every mechanic below was read from the worktree this session; the new-arm design was prototyped on a real local pg-lane and shown RED and GREEN)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
- Founder ruling 2026-12-06, verbatim: "Narrow the cap (Recommended)". Only the narrowing of Phase 214's "weekly cap, never exclude" ruling (founder Q1 = A) was ruled on, so that the cap releases when a strategy's key has newer days.
- **What does not change:** no strategy is excluded, and the weekly cap still applies to every strategy whose key has no newer day (idle accounts whose key series is idle too; composites, which are excluded from this fan-out anyway).
- **Reversibility: costly.** Forward migration on a live hourly SECURITY DEFINER function that auto-applies TEST then PROD on merge. Undoing needs another forward migration.
- **Fan-out predicate:** add ONE conjunct to the no-advance OR-branch of the candidate query's cooldown CASE: `AND NOT EXISTS (SELECT 1 FROM public.csv_daily_returns r WHERE r.api_key_id = s.api_key_id AND r.date > lrs.last_return_date)`. Served by unique index `csv_daily_returns_api_key_date_key (api_key_id, date)`. `csv_daily_returns_source_xor` means an `api_key_id` row is always key-mode. A strategy with no key (`s.api_key_id` NULL) matches nothing, so the branch behaves exactly as today.
- Add the same conjunct to the Phase 214 SC-2 skip-count statement (which re-spells the whole no-advance signal after the last unlock), so a key-ahead strategy that loses its slot to the per-venue cap or the per-tick limit is not logged as held by the weekly cap. The skip row's meaning stays "held back ONLY because of the weekly cap".
- The marks-paused branch is left as it is.
- Re-base on the latest definition across all migrations before `CREATE OR REPLACE`; change nothing else. The new file inherits the house discipline of 20261114152300: a VAC-04 `prod-body-ack` measured on the committed snapshot before the snapshot is regenerated; snapshot regenerated with `npm run schema:functions`; the REVOKE re-issued; catalogue-only STEP 2 apply-time checks with no row counts (data-dependence linter); gate needles assembled by concatenation and not repeated in prose (mutation-runner occurrence counting).
- **Key-derive helper:** drop `_enqueue_linked_strategy_recompute`'s no-advance arm (the `series_behind` / age >= 8 / completed-kinds read). Keep the 20-hour cooldown, the marks-paused weekly arm, the in-flight guard, everything else. Rewrite the constants comment ("the two refreshers share one clock") to state the mirrored admission, narrowed, and why the helper no longer needs the no-advance read.
- **Tests (PROOF-01: each new or changed arm must be able to go RED on the pre-fix code):** rewrite `test_a_completed_refresh_that_cannot_move_the_series_gets_the_weekly_window` into the narrowed behaviour (a key derive that runs ahead, with a 30-hour-old completed refresh, now enqueues); keep the marks-paused weekly test and the 20-hour test. In `supabase/tests/test_ledger_refresh_fanout.sql`: NA1..NA4 and SK1/SK2 stay true (fixtures have no newer key-mode rows or gain an explicit statement that they have none); add a "key ahead" arm RED at 20261114152300 plus a skip-count twin; update every census the new arm moves. Update the census in `analytics-service/tests/test_ledger_refresh_gates.py`.
- **Rollout:** no backfill; the tiny-base days 11-26..12-03 stay absent and must never be hand-filled. After the PROD apply read PROD only, marker query first, through the Supabase MCP. Confound: with no fix the cap itself re-admits the three strategies at about 2026-12-09 16:25Z/17:25Z; if the apply lands after that the verification rests on the lane arm plus a read of the live PROD function body, and says so.
- Decided autonomously: predicate = any key-mode `csv_daily_returns` row of the strategy's own `api_key_id` dated after `lrs.last_return_date`; skip count narrowed with the identical conjunct; helper drops the arm; no new helper log line.

### Claude's Discretion
- How the plans are split (likely one plan for the migration, lane arms and snapshot, and one for the helper and its pytest), plus wording of comments and the CHANGELOG.

### Deferred Ideas (OUT OF SCOPE)
- An INFO log line when `_enqueue_linked_strategy_recompute` skips inside its attempt window. Not booked.
- The prober compares max-vs-max without considering stated tiny days on the strategy side. Out of scope.
- Also out of scope per the phase boundary: the staleness view, the composite fan-out, the marks-paused weekly window (Phase 174), the 20-hour cooldown, the in-flight guard, the per-venue cap, the per-tick limit, the tiny-base rule (Phase 188), any backfill.
</user_constraints>

<phase_requirements>
## Phase Requirements

No requirement IDs are mapped (ROADMAP: "Requirements: none mapped (debug-session finding)"). The four success-bearing behaviours the planner must cover are:

| Behaviour | Research support |
|-----------|------------------|
| B1: fan-out admits a no-advance-shaped strategy whose own key has a day newer than its last return date | Splice point 1, arm KA1, section "Exact splice points" |
| B2: the cap still holds when the key is idle or only equal/older (boundary) | Arm KA2, section "New arms" |
| B3: skip row stays truthful for a key-ahead strategy that loses a slot | Arm SK5 (venue-cap design), section "New arms" |
| B4: key-derive helper no longer holds a key-ahead re-derive behind the no-advance arm | Helper edit + rewritten pytest |
</phase_requirements>

## Summary

The change is two tiny code edits (one conjunct spliced into two places of one SQL function body; one block removed from one Python helper), wrapped in a large amount of repo machinery that must move in lock-step. The machinery is what the planner must sequence, and it is almost entirely **TRAP E / C-02 style re-pointing**: the fan-out gate `supabase/tests/test_ledger_refresh_fanout.sql` names the live function definition 44 times in executable twin steps, so a new migration that re-creates the function silently turns every one of those twins into "mutate dead text" (`no-red`) unless all 44 are re-pointed in the same commit as the apply-list entry. I measured that all 44 `find` strings keep their declared `occurrences` when the new file is the old body plus exactly the two conjuncts, provided the new file's prose repeats none of them.

Three findings change the plan shape and are not in CONTEXT. (1) **The fan-out lane does not contain `public.csv_daily_returns`**, and the new body reads it in the candidate query, so without extra apply-list entries every arm of the file would die with 42P01. Three entries fix it (`12-fixture-profiles-is-admin.sql`, `20260522111839_csv_daily_returns.sql`, `20260624120000_csv_daily_returns_per_key_axis.sql`), placed before `20260710120000_strategy_keys.sql`; I ran the unchanged gate on the extended list and it passes 41/41. (2) **The skip-count twin cannot be built with a plain "key-ahead strategy held by the cap" fixture**: a key-ahead strategy is now admitted, gets enqueued and has an in-flight job, so the skip statement's in-flight conjunct would exclude it anyway. The only fixture on which the skip conjunct matters is a key-ahead, cap-shaped strategy that **loses its slot to the per-venue cap**. (3) **STEP 2 cannot needle the new conjunct with a token a gate twin deletes**; the twins must neuter the date comparison while keeping the table token, the house "twin keeps the token" pattern.

**Primary recommendation:** Plan 1 = new migration (copy of 20261114152300 with two conjuncts, new STEP 2 check, new stamp) + gate edits (apply list +4, 44 twins re-pointed, arms KA1/KA2/SK5 with twins) + every census + analytics gates pointer move + snapshot regen; Plan 2 = helper arm removal + rewritten pytest (write the test first and watch it go RED on the unmodified helper). Run the three-arm prototype recipe below at execution to prove RED/GREEN.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Hourly stale-strategy admission (candidate query, cooldown CASE) | Database (pg_cron SECURITY DEFINER function) | - | `public.enqueue_ledger_refresh_for_strategies` runs as `ledger_refresh_fanout` at :25 |
| Skip-count audit row | Database (same function, after last unlock) | - | writes `public.cron_runs` row with cause `no_advance_weekly_cap` |
| Key-derive epilogue re-entry | API / Backend (analytics-service worker, `job_worker.py`) | Database (reads `ledger_refresh_staleness`, `compute_jobs`) | helper restates the fan-out admission in Python, called right after a key-mode derive wrote per-key rows |
| Proof the admission is right | Database lane gates (`supabase/tests`) | Python tests (fake supabase) | lane arm for SQL, fake-supabase pytest for the helper |
| Release / deploy | CI auto-apply TEST then PROD (migration), Railway (helper) | - | Railway deploys only after main CI green |

## Standard Stack

No new packages are installed by this phase. Everything runs on tools already in the repo.

### Core
| Tool | Version | Purpose | Why standard |
|------|---------|---------|--------------|
| PostgreSQL pg-lane (`scripts/pg-lane/run.sh`) | PG 16 from `/opt/homebrew/opt/postgresql@16/bin` with `pg_cron.dylib` present | run a gate file against a throwaway cluster | the repo's SQL gate oracle [VERIFIED: `bash scripts/pg-lane/run.sh --print-pgbin` printed that dir; ran the gate locally, exit 0, 2.6 s] |
| Mutation runner `scripts/mutation-runner/run.mjs` | repo script | executes `RED-UNDER-M` twins | the PROOF-01 mechanism [VERIFIED: ran `--file` diagnostic this session] |
| pytest (host Python 3.14.3; CI is 3.12) | from `analytics-service/` only | helper + gates tests | [VERIFIED: 66 passed in ~15 s for the two Python files] |
| mypy strict | host `/opt/homebrew/bin/mypy` | CI type gate | [VERIFIED: `Success: no issues found in 1 source file` on `services/job_worker.py`] |
| vitest | repo | census tests under `src/__tests__` | |
| `tsx scripts/dump-sql-functions.ts` | repo script | function snapshot generator/check | [VERIFIED: `npm run schema:functions:check` printed `SQL function snapshot is current (148 functions).`] |

### Package Legitimacy Audit
No external packages are added. Packages removed due to SLOP: none. Packages flagged SUS: none. (No audit table needed.)

**Installation:** none.

## Architecture Patterns

### Data flow (what the change touches)

```
hourly pg_cron :25 --> enqueue_ledger_refresh_for_strategies()
   |-- flag read (ledger_refresh_enabled)  -- dormant? return 0
   |-- advisory lock
   |-- candidate query: ledger_refresh_staleness lrs JOIN strategies s LEFT JOIN api_keys ak
   |      WHERE is_stale, non-composite, status in (...), key eligible
   |      AND NOT EXISTS (compute_jobs cj within window)   <-- window CASE:
   |            WHEN marks paused >= 3d            -> 7 days
   |            OR (no-advance: series_behind AND age>=8 AND done compute AND done derive
   |                AND [NEW] NOT EXISTS (key-mode csv_daily_returns row newer than lrs.last_return_date))  -> 7 days
   |            ELSE 20 hours
   |      AND failed-attempt cooldown AND in-flight guard
   |      -> venue_rank <= 2 per venue, LIMIT 4 --> enqueue_compute_job(derive_broker_dailies)
   |-- unlock(s), failure instrument row
   '-- skip count: same cohort + whole no-advance signal [NEW same conjunct] + attempt inside week
        + none inside 20h + nothing in flight --> ONE cron_runs row, cause no_advance_weekly_cap

key-mode derive_broker_dailies (worker) --> writes per-key csv_daily_returns
   --> _enqueue_linked_strategy_recompute(api_key_id, per_key_last_day)
        reaches the window check only after last_end < per_key_end   [=> key IS ahead]
        [NEW] no-advance arm removed; 20h cooldown / marks-paused weekly / in-flight guard stay
```

### Recommended file touch list
```
supabase/migrations/<NEW STAMP>_ledger_fanout_key_ahead_releases_cap.sql   NEW (forward migration)
supabase/migrations/down/<NEW STAMP>-rollback.sql                           NEW (house practice, not gated)
supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql         REGENERATED (never by hand)
supabase/tests/test_ledger_refresh_fanout.sql                               apply list, 44 twins, 3 arms, header, sentinel
analytics-service/tests/test_ledger_refresh_gates.py                        pointer, superseded set, window 9
analytics-service/services/job_worker.py                                    helper arm + comment
analytics-service/tests/test_key_mode_linked_strategy_recompute.py          rewrite 1 test, drop/retire 1
scripts/mutation-floors.mjs, src/__tests__/{mutation-runner-floors,mutation-annotation-parser,gate-family-meta,drift-check-scripts}.test.ts, .github/workflows/ci.yml   censuses
docs/runbooks/ledger-refresh-go-live.md, docs/runbooks/figuremath-fleet-rederive.md  restated admission
CHANGELOG.md, VERSION, package.json                                         ship rules in CLAUDE.md
```

### Pattern 1: re-base then splice (the house migration shape)
**What:** copy the dollar-quoted `$fanout$` body of the latest definition byte for byte, change only the enumerated fragments, keep the `$fanout$` and `$verify$` tags (the Python gates find bodies by tag), re-issue the REVOKE, rewrite STEP 2 messages to the new stamp.
**Example (the two splices; prototyped and applied cleanly on a pg-lane):**
```sql
-- candidate query: inside the no-advance OR-group, after the cj4 EXISTS, before the group's closing paren
                           AND NOT EXISTS (SELECT 1 FROM public.csv_daily_returns r WHERE r.api_key_id = s.api_key_id AND r.date > lrs.last_return_date)
                         ) THEN INTERVAL '7 days'
-- skip statement: after the cj4 EXISTS of the signal, before the marks-paused NOT EXISTS
          AND NOT EXISTS (SELECT 1 FROM public.csv_daily_returns r WHERE r.api_key_id = s.api_key_id AND r.date > lrs.last_return_date)
```
Source: prototype run in this session (`scratchpad/proto/new_mig.sql`), conjunct text from CONTEXT.md.

### Anti-Patterns to Avoid
- **Needling the new conjunct with a token a twin deletes.** A twin that rewrites the conjunct to `AND TRUE` removes the needle, STEP 2 aborts the apply, no arm can be first failure, and the runner scores a defect (header rule "DISJOINTNESS" at 20261114152300:137-148). Twins must neuter only the date comparison and keep `FROM public.csv_daily_returns r`.
- **Repeating any gate `find` text in migration prose.** The runner counts occurrences over raw text, comments included (20261114152300:150-157).
- **A skip-count fixture on a strategy that gets enqueued.** It will have a pending job and the skip statement's in-flight conjunct hides it regardless of the new conjunct (arm cannot bite).
- **Sharing a key between the key-ahead fixture and the NA/SK fixtures.** NA1a, NA2, NA4, SK1, SK2, SK4, P-arms all sit on `k_led`; a newer key-mode row on that key would flip all of them.
- **Hand-editing the function snapshot, or `git checkout`/`stash` on uncommitted work** (CONTEXT established patterns; MEMORY testing rule: neuter from a byte backup).

## Don't Hand-Roll

| Problem | Don't build | Use instead | Why |
|---------|-------------|-------------|-----|
| Function snapshot | hand-edit `supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql` | `npm run schema:functions` then `npm run schema:functions:check` | generated, header says "DO NOT EDIT BY HAND" |
| VAC-04 ack hash | `--hash` of a file, or a copy from a gate log | `node scripts/sql-body-normalize.mjs --diff-bodies S S` on the committed snapshot, FIFTH field | pragma binds ack to the exact PROD body |
| Proof an arm bites | eyeballing | `RED-UNDER-M` twin + `node scripts/mutation-runner/run.mjs --file <gate>` | the runner requires the FIRST `TEST FAILED (...)` to name the arm |
| Occurrence recount | guesses | python/grep count of each `find` on the new file's final bytes (script below) | `occurrence-mismatch` is a MEASURE_FAIL |
| Floors/sentinel sums | adding the moves in your head | read from `--parse-only` and the contract tests that re-derive | stale-low and stale-high both fail |

## Runtime State Inventory

Not a rename/refactor phase. Stored data / live config touched: the function body in PROD and TEST (replaced by the auto-apply), the `supabase_migrations.schema_migrations` ledger row for the new version (written by the apply), the `cron_runs` skip rows (behavioural, no migration). OS-registered state, secrets, build artifacts: none. After the PROD apply the baseline re-dump PR (pre-authorized per MEMORY) regenerates `baseline.sql`, `BASELINE.md` and `baseline-carried-migrations.txt`.

## Common Pitfalls

### Pitfall 1: the lane has no `csv_daily_returns`
**What goes wrong:** the new body references `public.csv_daily_returns` in the candidate query; plpgsql resolves the relation when it plans the FOR query, so every arm dies 42P01, not just the new ones.
**Why:** the fan-out gate's RED-UNDER-SETUP (line 384) lists no creator of that table. [VERIFIED: `grep -ln csv_daily_returns scripts/pg-lane/fixtures/*.sql` hits only 12 and 13 in comments; the gate's setup line has none.]
**How to avoid:** add these entries, in this order, before `supabase/migrations/20260710120000_strategy_keys.sql` (the proven chain from `test_csv_daily_returns_perkey_rls.sql:54`): `scripts/pg-lane/fixtures/12-fixture-profiles-is-admin.sql`, `supabase/migrations/20260522111839_csv_daily_returns.sql`, `supabase/migrations/20260624120000_csv_daily_returns_per_key_axis.sql`; the new migration goes LAST. **Measured:** the unchanged gate on this 25-entry list prints `ALL 41 ARMS EXECUTED`.
**Warning signs:** `relation "public.csv_daily_returns" does not exist` as the first failure; or CREATE POLICY failing 42703 on `is_admin` if fixture 12 is missing.

### Pitfall 2: 44 twin steps point at dead text after the apply-list entry lands
**What goes wrong:** `CREATE OR REPLACE` overwrites the body; a twin editing 20261114152300 mutates text that is replaced before the first assertion, applies cleanly and reports `no-red`.
**How to avoid:** in the SAME commit as the apply-list entry, replace the file name in every edit-kind twin step. [VERIFIED by script: 44 steps (inside 47 `RED-UNDER-M` lines) name `20261114152300_ledger_fanout_no_advance_weekly_cap.sql`; the only other twin file is `20260716130000_strategies_status_private.sql` (arm Q), which must NOT be re-pointed; 13 `sql`-kind steps name no file.] All 44 `occurrences`/`nth` values hold unchanged on a file that is the old body plus the two conjuncts (script output: no differences). The new file's header prose must not spell any `find` text. Recount recipe:
```python
# run from the worktree root after the new migration exists
import re, json
g = open("supabase/tests/test_ledger_refresh_fanout.sql", encoding="utf-8").read()
new = open("supabase/migrations/<NEW>.sql", encoding="utf-8").read()
for m in re.finditer(r'^[ \t]*--[ \t]*RED-UNDER-M: (\{.*\})$', g, re.M):
    d = json.loads(m.group(1))
    for st in d["apply"]:
        if st["kind"] in ("edit", "insert-after") and "<NEW>" in st["file"]:
            assert new.count(st["find"]) == st["occurrences"], (d["arm"], st["find"][:60])
```

### Pitfall 3: STEP 2 vs gate twins (disjointness)
Add ONE new needle, assembled by concatenation: `v_ahead_needle TEXT := 'FROM public.' || 'csv_daily_returns r';`. Two checks, both on the comment-stripped `v_def`: present in `substr(v_def, 1, v_first_unlock)` (candidate query) and present in `substr(v_def, v_first_unlock)` (everything after the first unlock, which holds the skip statement). ⚠️ **Do NOT scope the skip check to "after `v_skip_pos`"**: `v_skip_pos` is the position of the cause literal inside the skip INSERT (old file lines 950-957), which sits AFTER the skip SELECT (885-949), so that scope would miss the skip statement. The twins must neuter only `r.date > lrs.last_return_date` (for example to `r.date > lrs.last_return_date + 36500`), which keeps the needle. Check 7's cron_runs write count stays 3. [VERIFIED: the old STEP 2 block, unchanged, applied cleanly over the new body in the prototype.]

### Pitfall 4: the skip twin needs a slot-losing fixture
See "New arms", SK5. A key-ahead strategy is now admitted, so it is enqueued and in flight, and the skip statement's `cj2` in-flight conjunct (old lines 943-948) excludes it with or without the new conjunct.

### Pitfall 5: `ALL N ARMS EXECUTED` lives in three places in the gate file and in ci.yml and tests
Lines 263 and 1275 are comments, 3169 is the `RAISE NOTICE` roster. CI reads the RAISE NOTICE line (ci.yml:3756), but `drift-check-scripts.test.ts:4830-4832` records that a first-prose mention wins in one reader, so update all three. The roster must name every arm and the count must equal the roster size (ci.yml:3787-3797), and `n_arms <= non-comment RAISE EXCEPTION lines` (ci.yml ~3818).

### Pitfall 6: a new migration stamp must beat the PROD tip and enter the Python windows
Backdated additions are refused at PR time (`.github/migrate-backdated-allowlist.txt` header, `migration-policy.yml`). Newest migration at this checkout and origin/main: `20261202160000_ops_staleness_delivery_and_episodes.sql` [VERIFIED: `git ls-tree origin/main` and `ls`]. There is no `migration-reviewer.md` in the worktree (`.claude/` absent) or in `~/.claude/agents` [VERIFIED: ls]; the only timestamp rule in the repo is the backdated policy. **Convention:** `YYYYMMDDHHMMSS` strictly greater than the max of origin/main's tip and every in-flight branch's newest migration, re-checked just before push (other phases run in parallel, MEMORY). Suggested: `20261206150000_ledger_fanout_key_ahead_releases_cap.sql` [ASSUMED: stamp value; rename before PR if main moved. Renaming after the Python windows and gate twins are written means touching all of them, so do the final `git ls-tree origin/main` check before writing them.]

### Pitfall 7 (edge, not in CONTEXT): permanent key-ahead means the cap never re-arms for that strategy
If a key keeps a key-mode day that the strategy derive never carries into the strategy series (so `lrs.last_return_date` stays behind it), the new conjunct keeps the no-advance branch false and the strategy falls back to the 20-hour cooldown, one derive job per strategy per day, which is the pre-Phase-214 cost for that strategy. Bounded (the 20 h cooldown still applies), and the skip row will not name it. Worth one sentence in the migration header and CHANGELOG; do not add machinery. [ASSUMED: no known live case; the three PROD strategies' key series end 12-04 and the strategy derive writes the key's days through the shared writer, per CONTEXT.]

### Pitfall 8: blast radius direction flips
The 20261114152300 header says the change "can only REMOVE candidates from a tick". This one can only ADD candidates relative to that body (the no-advance branch is narrowed, so fewer strategies get the 7-day window). The new header must say so. PROD effect now: the three MT5 strategies re-enter at the next :25 tick, at most two per venue per tick and LIMIT 4, which is why bd9af788 trailed by an hour in the debug timeline.

## Q1 Re-base facts and exact splice points

**Re-base confirmed at HEAD (54a262045, branch gsd/phase-266-keyaheadcap):** exactly seven migrations contain the function name and the same seven contain a `CREATE OR REPLACE FUNCTION public.enqueue_ledger_refresh_for_strategies`; the newest is `20261114152300_ledger_fanout_no_advance_weekly_cap.sql`; none is newer. [VERIFIED: `grep -al` and `grep -alE` over `supabase/migrations/*.sql`, both printed 20260825130000, 20260907130000, 20260911130000, 20260917120000, 20260924120000, 20261030120000, 20261114152300.] origin/main (fetched) tip is `9ca2bbd60`, no newer migration than 20261202160000.

**Splice points in `supabase/migrations/20261114152300_ledger_fanout_no_advance_weekly_cap.sql` [VERIFIED: Read this session]:**

| Splice | Where | Verbatim neighbours |
|---|---|---|
| Candidate query | OR-group spans lines 609-628; the `cj4` derive EXISTS is lines 620-627. Insert the conjunct between line 627 (`                           )`) and line 628 (`                         ) THEN INTERVAL '7 days'`), inside the OR group | line 626 `AND cj4.created_at >= (lrs.last_return_date + 5)::timestamptz`; line 628 `) THEN INTERVAL '7 days'` |
| Skip-count statement | statement is lines 885-949; signal conjuncts 904-921. Insert between line 921 (`              )`, close of the `cj4` EXISTS) and line 922 (`          AND NOT EXISTS (` opening the marks-paused test) | line 920 `AND cj4.created_at >= (lrs.last_return_date + 5)::timestamptz` |

Other anchors: skip INSERT with the cause literal `'no_advance_weekly_cap'` lines 950-957; lock-holding block's first unlock inside the handler line 806 and the success-path unlock line 810; `COMMENT ON FUNCTION` lines 982-1012 (add one sentence); REVOKE lines 1021-1022 (`REVOKE ALL ON FUNCTION public.enqueue_ledger_refresh_for_strategies()\n  FROM PUBLIC, anon, authenticated, service_role;`); STEP 2 is lines 1057-1397.

**STEP 2 items that need new text for a new file:** every `RAISE EXCEPTION 'Migration 20261114152300: ...'` message (lines 1179-1393, the checks numbered 1 to 12 incl. 7b, 7c, 10b-10f) and the closing `RAISE NOTICE 'Migration 20261114152300: ...'` (line 1396) change to the new stamp and wording; header lines 1-209 are rewritten (new decision, scope, blast radius direction, VAC-04 section, disjointness note incl. the new needle). Needles assembled by concatenation (lines 1081-1167) carry over. Add the new needle and two checks (Pitfall 3). Check 7's expected count stays `3` (lines 1257-1260). [VERIFIED by Read.]

## Q2 Snapshot, VAC-04, baseline lane, data-dependence linter

- **Snapshot:** `npm run schema:functions` regenerates `supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql` (header: `-- @generated by scripts/dump-sql-functions.ts — DO NOT EDIT BY HAND.`, `-- source migration: 20261114152300_ledger_fanout_no_advance_weekly_cap.sql`; the source line becomes the new file) and `npm run schema:functions:check` must then print `SQL function snapshot is current (148 functions).` [VERIFIED: ran check on the unmodified tree.]
- **VAC-04 ack procedure.** Measure on the COMMITTED snapshot BEFORE regenerating it. Measured this session, unmodified snapshot:
  `node scripts/sql-body-normalize.mjs --diff-bodies supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql`
  printed `MATCH	enqueue_ledger_refresh_for_strategies	0	89213e64d9a7498e9c512407500072ba1105080231b66ce068540ea4ed3473ce	89213e64d9a7498e9c512407500072ba1105080231b66ce068540ea4ed3473ce	0`. The ack is the `live` column (FIFTH field): `-- prod-body-ack: 89213e64d9a7498e9c512407500072ba1105080231b66ce068540ea4ed3473ce` (the old file's `7e59ca...` at its line 106 is for the previous body and must NOT be copied). **Re-measure at execution** (the snapshot may move if another phase lands first). The ack is earned only if VAC-04 on the PR (`scripts/prod-body-drift-check.sh`, in `migration-drift-check.yml`) reports the same hash for PROD; if it differs, PROD drifted out of band: fold the difference in and re-derive, never edit the pragma to match a log (`prod-body-drift-check.sh:57-72`; the old header lines 108-111). No PROD access is needed for this research or for writing the ack.
- **Baseline-carried marker / currency:** `supabase/schema/baseline-carried-migrations.txt` lists all 356 current migrations; I diffed the migrations dir against it and every file is carried, so a new file is simply NOT carried and the local-stack lane replays it automatically (`scripts/check-baseline-currency.mjs --replay-set`, header lines 54-80; CLAUDE.md D-F). **Do not edit the marker or `baseline.sql`/`BASELINE.md` in the feature PR**: they regenerate together in the post-apply re-dump PR (pre-authorized per MEMORY). Expected consequence on the PR: `baseline-content-drift` may report DRIFT for this function until the re-dump (MEMORY: stale-baseline drift red counts as green).
- **Data-dependence linter:** `node scripts/lint-migration-data-dependence.mjs --self-test` then `node scripts/lint-migration-data-dependence.mjs`; currently `corpus 356 migration(s), 439 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW.` [VERIFIED: ran it.] The new STEP 2 DO block reads only `pg_proc`, `pg_namespace`, `pg_roles`, `aclexplode`, `pg_get_functiondef`: add no `SELECT ... FROM public.<table>` and no row-count guard. Expect the line to read 357 / 440 / 83 / 83 / 0 NEW. No pinned census of the corpus size was found (`grep` over src/scripts/docs for the two numbers: none).
- Other static gates to run on the final bytes: `node scripts/lint-sql-gates.mjs --self-test` and `node scripts/lint-sql-gates.mjs` (7 rules; baseline `scanned 130 file(s); 0 finding(s)`), `node scripts/lint-app-guc.mjs` (baseline `app-guc: findings 0`), `node scripts/verify-plan-anchors.mjs --pending` (re-resolves every `file:line` the PLAN.md asserts; cite spans from the FINAL file, not from this document).

## Q3 The gate file: fixtures, arms, twins, census, how to run

**Layout of `supabase/tests/test_ledger_refresh_fanout.sql` (3172 lines) [VERIFIED by Read]:**
- Header 1-262; RED-UNDER-SETUP line **384** (22 entries ending with `20261114152300...`); one `DO $$ ... END $$;` from the DECLARE to line 3170, then `ROLLBACK;`.
- DECLARE block ~lines 440-525: every fixture variable is declared up front (comment: "a missing DECLARE is a 42601 that stops the WHOLE block compiling"). NA ids at 507-513, SK at 515-525.
- Keys seeded lines ~702-715: `k_led` (mt5), `k_led2` and `k_led2b` (deribit), `k_inactive`, `k_revoked`, `k_disc`. Strategies are seeded parked as `'draft'` (lines ~717-761); each arm un-parks with `UPDATE strategies SET status = 'published'`, ticks, asserts, and re-parks. `draft` is excluded by the lifecycle conjunct so parking is invisible.
- Analytics fixtures (893-989) are **INSERT-only** into `strategy_analytics` with `returns_series` of one point dated `CURRENT_DATE - 20`; `analytics-service/tests/test_sql_gate_scoped_updates.py` pins this file's `UPDATE strategy_analytics` count, so the new fixtures must INSERT only. `compute_jobs` rows are inserted with explicit `created_at`.
- Arms: NA1 1804-1843, NA2 1845-1865, NA3 1867-, NA4 1889-, NA5 1911-, NA6 1936-; SK1 2679-2745, SK2 2748-2775, SK3 2777-2806, SK4 2808-2865 (its lane-only trigger on `public.cron_runs` is dropped at lines ~2862-2863 of the arm). Final `RAISE NOTICE 'ALL 41 ARMS EXECUTED (A, B, ... W)'` line 3169.
- RED-UNDER / RED-UNDER-M annotation format (adjacent lines, line-start anchored): `-- RED-UNDER: <prose>` then `-- RED-UNDER-M: {"arm":"NA1","apply":[{"kind":"edit","file":"supabase/migrations/<file>.sql","find":"<needle>","replace":"<text>","occurrences":N,"nth":K}]}` (`nth` only when occurrences > 1). Grammar: `scripts/mutation-runner/GRAMMAR.md`. Quote (arm SK3, line 2787): `RED-UNDER-M: {"arm":"SK3","apply":[{"kind":"edit","file":"supabase/migrations/20261114152300_ledger_fanout_no_advance_weekly_cap.sql","find":"AND ak.disconnected_at IS NULL","replace":"AND TRUE","occurrences":2,"nth":2}]}`.
- How a twin runs: the runner mutates COPIES, applies the RED-UNDER-SETUP list, runs the gate, and requires the FIRST `TEST FAILED (X)` to name that arm (GRAMMAR rule 3), then restores and re-asserts GREEN. Rule 4: a twin may not target `scripts/pg-lane/fixtures/**`.

**Do NA1..NA4, SK1..SK3 fixtures have key-mode `csv_daily_returns` rows?** No: the file contains no `csv_daily_returns` at all [VERIFIED: `grep -an csv_daily_returns supabase/tests/test_ledger_refresh_fanout.sql` returned nothing]. So under the narrowed predicate nothing flips. **Measured:** with the new conjuncts in place and the three extra apply entries, all 41 existing arms still pass. The new `NOT EXISTS` is trivially true for them. Add an explicit sentence in the seed comment that the NA/SK strategies deliberately have no key-mode rows (CONTEXT: "or gain an explicit statement that they have none").

**New arms (designed and prototyped; names are suggestions):**

| Arm | Fixture | Assertion | Twin (applies to the NEW migration) |
|---|---|---|---|
| **KA1** key ahead is admitted | new mt5 key `k_ahead`; strategy `s_ka1` on it, parked; `strategy_analytics` INSERT with `returns_series` dated `CURRENT_DATE - 20`; done compute (1 day old) and done derive (2 days old), so the old body caps it exactly like NA1a/SK1; `csv_daily_returns` INSERT `(api_key_id, allocator_id, date, daily_return)` = `(k_ahead, uid, CURRENT_DATE - 10, 0.001)` | one `derive_broker_dailies` created within the hour for `s_ka1` | edit candidate-query occurrence (nth 1 of 2) of `r.date > lrs.last_return_date` to `r.date > lrs.last_return_date + 36500`, `occurrences` 2 |
| **KA2** key idle/boundary still capped | new mt5 key `k_bound`; `s_ka2` same shape; key rows dated exactly `CURRENT_DATE - 20` (equal to the last return date) and `CURRENT_DATE - 25` | zero jobs | edit candidate-query occurrence `>` to `>=` (`r.date >= lrs.last_return_date`, nth 1, occurrences 2). KA1 stays green under this twin so KA2 is the first failure |
| **SK5** skip row does not name a key-ahead strategy that lost its slot | `s_f1` (return date -22) and `s_f2` (-21) on `k_led` as slot fillers (stale, no jobs, so admitted), plus `s_sk5` on a third mt5 key `k_sk5`: shape of SK1 (-20, done compute 1d, done derive 2d) and a key-mode row at `CURRENT_DATE - 10`. Un-park all three in one tick | `s_sk5` gets 0 jobs (it is rank 3 on the mt5 venue, `venue_rank <= 2` cuts it; assert this precondition by name) and no `no_advance_weekly_cap` row names `s_sk5` (count of rows whose `skipped_targets` contains it is unchanged) | edit the SKIP-statement occurrence (nth 2 of 2) of `r.date > lrs.last_return_date` to `+ 36500`, occurrences 2 |

**Prototype evidence (scratchpad/proto, not committed):** on the new body KA1/KA2/SK5 all pass and the file reaches the final notice; on the unmodified 20261114152300 body (same apply list incl. csv entries) it fails first at `TEST FAILED (KA1): ... produced 0 jobs expected 1`, which is the PROOF-01 RED at the pre-fix code. Neutering the skip conjunct fails at `TEST FAILED (SK5)`; neutering the candidate conjunct fails at KA1; `>` to `>=` fails at KA2; dropping the key scope (`r.api_key_id = s.api_key_id` to `TRUE`) fails at **NA1**, not at a new arm (NA1a would be admitted by KA1's key rows), so that mutation is already attributed to an existing arm and needs no twin. Place KA1/KA2 after NA6 and SK5 after SK3 (before SK4 or after it; SK4 drops its trigger, so both orders are safe). Each needs its own `RED-UNDER:` prose line (47 prose + 47 twins today, so 50 + 50 after).

**Constraints on the fixtures:** every csv row INSERT must carry `allocator_id = api_keys.user_id` (trigger `csv_daily_returns_owner_coherence`, `baseline.sql:17780`) and satisfy `csv_daily_returns_source_xor`; the per-venue cap is per `lrs.exchanges[1]`, so SK5's fillers and loser must all be mt5 [VERIFIED: ordering `PARTITION BY lrs.exchanges[1] ORDER BY lrs.last_return_date ASC NULLS FIRST` at old lines 498-501, `WHERE c.venue_rank <= 2 ... LIMIT 4` 697-701]. The "FOREIGN-CANDIDATE PRECONDITION" read (lines ~640-690) needs no change: it runs before the seed.

**Every census a +3 arm move touches (grep them all, MEMORY):**

| Where | Today | After (+3 arms: KA1, KA2, SK5) |
|---|---|---|
| gate file header prose lines 40-68 style paragraph | "41 arms ... 47 twin sections" | add a dated paragraph: 41 arms -> 44, 47 twin sections -> 50, 44 edit-twin steps re-pointed, apply list +4 |
| gate file `ALL 41 ARMS EXECUTED` at lines **263, 1275, 3169** | 41, roster of 41 names | 44, roster gains `KA1, KA2` after NA6 and `SK5` after SK4 |
| `scripts/mutation-floors.mjs:3619` `export const ARMS_FLOOR = 1167;` (+ dated currency comment block above it) | 1167 | 1170 (FILES_FLOOR 103 unchanged: the file is already annotated; WAIVED_CEILING stays 0) |
| `src/__tests__/mutation-runner-floors.test.ts` | `expect(totalAnchored).toBe(1167)` line 788; synthetic-log literals 2259, 2271, 2283, 2554 (`mean 1.7s over 1167 arm run(s)`), 2605, 2947, 3003, 3025, 3080, 3095, 3128, 3190, 3275, 3292 (derived 1168), 3306, 3497 | 1170 (and 1171 where 1168 is derived); comment there says the synthetic values move with the floor (line 737). Bump with a careful sed, then run the file and let a failure name any miss |
| `src/__tests__/mutation-annotation-parser.test.ts:1145` | `expect(armsSeen).toBe(1167)` | 1170 |
| `src/__tests__/gate-family-meta.test.ts:945` | exact key `"scripts/mutation-floors.mjs :: ARMS_FLOOR=1167"` | `...ARMS_FLOOR=1170` (the long trailing comment is prose; add a dated currency note) |
| `.github/workflows/ci.yml` | table row line 4001 `test_ledger_refresh_fanout.sql                 41`; line 4417 `SENTINEL_FLOOR=41`; line 4418 `ARMS_FLOOR=640     # 16 + 8 + ... + 24 + 41 + 14 ...` | row 44; SENTINEL_FLOOR stays 41 (no file joined); ARMS_FLOOR 643 and the sum expression's `41` becomes `44`; add a dated "Re-measured" paragraph above the table. Table must stay a contiguous equally-indented block (ci.yml comment, ~line 3968-3972); contract test `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts:562-595` re-derives both numbers from the corpus |
| `src/__tests__/drift-check-scripts.test.ts` | line 4821 test title `SENTINEL_FLOOR=41 and ARMS_FLOOR=640`; line 5166 `["-ac", "ARMS_FLOOR=640", ".github/workflows/ci.yml"]`; comment ledger ~5085 | 643 in both, add a dated RAISED line |
| `src/__tests__/mutation-runner-floors.test.ts` ratchet `twins - waivers` | derives from the corpus | no edit; it fails stale-low if ARMS_FLOOR is not moved |

Because ci.yml changes, the PR runs the full workflow. No other test pins the per-file arm count of this gate (`grep -rIn test_ledger_refresh_fanout src scripts` only hits floor-comment prose).

**How to run locally, and how long [VERIFIED this session]:**
- One shot of a gate on a lane (no Docker): extract the apply list from line 384 and run `bash scripts/pg-lane/run.sh --workdir <scratch-dir> --apply <files...> --gate supabase/tests/test_ledger_refresh_fanout.sql`. The unchanged gate: exit 0, `real 2.63 s`, prints `ALL 41 ARMS EXECUTED (...)`. A helper script that does exactly this is at `<scratchpad>` (run it with bash; the shell is zsh and does not word-split `$VAR`).
- Twins: `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ledger_refresh_fanout.sql` (DIAGNOSTIC, narrowed, coverage floors not enforced). Measured today: `arms: 47/47/0`, `biting: 47`, `lane-invocations: 47`, `per-arm lane time: mean 2.5s`, wall time a little over 2 minutes (it exceeded a 120 s tool window; run it in the background). After this phase expect `arms: 50/50/0`.
- Whole-corpus floors check without lanes: `node scripts/mutation-runner/run.mjs --parse-only` (prints `arms: 0/N/0`, expected 1170 after the move).

## Q4 `analytics-service/tests/test_ledger_refresh_gates.py`

[VERIFIED: Read lines 100-200, 300-470, 612-640, 1545-1640, 2320-2372; ran with a temporary pointer move and restored from a byte backup.] A new file that spells `enqueue_ledger_refresh_for_strategies` trips gates 3a and 3b unless these move, in the SAME commit as the migration:
1. `_FANOUT_MIGRATION_NAME` (line 150) -> the new file name.
2. Add `"20261114152300_ledger_fanout_no_advance_weekly_cap.sql"` to `_FANOUT_SUPERSEDED_MIGRATION_NAMES` (lines 171-180 area) with a "Live until 2026-12-.., superseded by <new> (Phase 266). Same rule." comment. Gate 3b asserts the exact set `{original, *superseded, live}`, that every member defines the function with `CREATE OR REPLACE FUNCTION public.<name>`, names no schedule verb, has no `PERFORM public.<name>`, and that `max(expected) == _FANOUT_MIGRATION_NAME` (so the stamp must sort after 20261114152300 and the file must define, not merely mention, the function).
3. A ninth window: `_PHASE_MIGRATION_WINDOW_9_START/_END` (new stamp and stamp+1 second) beside window 8 (lines 392-393), and its tuple in `_PHASE_MIGRATION_WINDOWS` (lines 621-630). Gate 3a scans windows RAW (comments included) for the schedule verbs and for a `PERFORM` on either fan-out, so the new file's prose must contain none of: `cron.schedule`, `cron.unschedule`, `PERFORM public.enqueue_ledger_...`. The window comment should record the three measuring `grep -ac` commands like windows 6-8 (copy the comment's shape, lines 378-392).
4. **Gate 10c (composite)**: the new file must NOT spell `enqueue_ledger_composite_refresh` (the composite function name); the old header handles this by "description, not identifier" (20261114152300 lines 76-79). Keep that, or `test_10c_...` fails with an `extra` hit.
5. Body-region extractors find the body by its `$fanout$` and STEP 2 by `$verify$` tags; keep both tags and keep the body's structure (the prototype passed all 37 tests in this file with only items 1-3 changed, and failed exactly `test_3a` and `test_3b` without them).
No sentinel or count constant needs editing in this file (`_KNOWN_REGIONS` unchanged).

Run: `cd analytics-service && python3 -m pytest tests/test_ledger_refresh_gates.py -q` (12.8 s; 37 tests).

## Q5 The helper and its tests

**Helper [VERIFIED: Read job_worker.py 5440-5700]:** comment block 5460-5466 (contains "so the two refreshers share one clock" at 5465 and the filename `20261114152300...` at 5462) and constants 5467-5496; function `_enqueue_linked_strategy_recompute` 5499-5687. Inside the per-strategy `try`: staleness select at 5578-5588 reads `"last_return_date, stale_reason"`; `stale_reason` extracted 5589; skip if `last_end >= per_key_end` at 5593 (this is what makes the narrowed arm provably false, because the call site passes the per-key rows this derive just wrote: call sites 12691 and 13083); in-flight guard 5597-5608; marks flags read 5613-5629; **the arm to delete is lines 5630-5651** (`if not weekly and stale_reason == "series_behind" and (today - last_end).days >= 8:` through `weekly = set(_LINKED_RECOMPUTE_ATTEMPT_KINDS) <= completed_kinds`); window choice 5653; recent-attempt read 5656-5668; enqueue 5670-5679. Edits: delete the arm; drop `stale_reason` from the select and its extraction (it becomes unused); keep `_LINKED_RECOMPUTE_ATTEMPT_KINDS` (still used at the recent-attempt read) and `today` (still used by the marks test); rewrite the comment 5460-5474 and the docstring sentence at 5524-5525 ("the weekly `_LINKED_RECOMPUTE_WEEKLY_COOLDOWN` where the fan-out applies it") so the weekly window is described as marks-paused only, and say why the arm is gone: the helper reaches this point only after `last_end < per_key_end`, i.e. the key already has a day newer than the strategy's last return date, which is exactly the fan-out conjunct. mypy strict: re-run the CI command after the edit (below).

**Tests [VERIFIED: Read test file 157-270, 495-640]:**
- `test_a_completed_refresh_that_cannot_move_the_series_gets_the_weekly_window` is at lines 568-611 and encodes the old arm: 30h and 6-day-old done pairs HELD, 8-day not; derive-only/old-done/non-series_behind cases enqueue. Rewrite into the narrowed behaviour, name suggestion `test_a_key_derive_that_runs_ahead_is_not_held_by_a_completed_refresh_inside_the_week`: with `db.stale_reason = {"strat-1": "series_behind"}` and both done jobs 30 hours old (and again 6 days old) the helper now enqueues exactly once; a done pair 10 hours old is still held by the 20-hour cooldown (keep a held case so the test is not one-sided).
- Keep as they are: `test_a_strategy_whose_marks_are_paused_three_days_gets_the_weekly_window` (540-565, the marks arm and the 20-hour fallback), `test_a_recent_attempt_holds_the_re_entry_back_and_an_old_one_does_not` (474), the in-flight tests (512, 526).
- `test_an_in_week_series_that_is_not_yet_8_days_old_keeps_the_ordinary_window` (614-636): its premise ("the no-advance arm needs a last return date 8 or more days old") disappears with the arm, it still passes but can no longer fail on any change to the removed logic, so by CLAUDE.md Rule 9 delete it or fold its one valid property into the rewritten test. Recommend delete and say so in the plan.
- The fake: `_Db.stale_reason` (line 169), the `stale_reason` key in the staleness read (line ~240), and `_Read.gte` / `gte_f` (lines 191-193, 253-254) were only exercised by the removed read. Leave them if the rewritten test still sets `stale_reason` (that makes the "series_behind does not hold" case meaningful on the pre-fix code); otherwise remove the dead fake branch. The fake records only table names in `tables_read` (line 218), so no test asserts that the completed-kinds read happens; assert behaviour, not the absence of a read.
- Other restaters: `grep -a` over the repo for `_LINKED_RECOMPUTE`, `share one clock`, `completed_kinds`, `_enqueue_linked_strategy_recompute` found only `job_worker.py`, this test file, a comment at `job_worker.py:1151`, and an unrelated `test_job_worker.py:5349` ("share one clock" about a 429 stamp). `20261114152300` appears in `job_worker.py` only at line 5462. No other test greps the helper's text or constants.
- Run: `cd analytics-service && python3 -m pytest tests/test_key_mode_linked_strategy_recompute.py -q` (the two Python files together: 66 passed in 15 s). PROOF-01 for the helper: write the rewritten test FIRST and run it against the unmodified helper (it must fail on the 30h and 6-day cases), then edit the helper. Do not use `git stash`/`checkout` to get a pre-fix run (MEMORY); the order of work gives RED-first for free, or copy `job_worker.py` to a byte backup before editing.

## Q6 Other places that restate the admission and would go stale

| Place | What it says | Action |
|---|---|---|
| `docs/runbooks/ledger-refresh-go-live.md:700-720` (skip-count section, "The cap: a strategy whose completed refresh cannot move its series gets a 7-day attempt cooldown...") and line 769 area (P1-P4 arms) | the cap's definition | add the narrowing sentence and the new file name; mention that a key-ahead strategy is not capped and never named |
| `docs/runbooks/figuremath-fleet-rederive.md:395-399` | "20 hour attempt cooldown that becomes 7 days under the weekly cap" | one clause: unless the key has newer days |
| `analytics-service/services/job_worker.py:5460-5474, 5524-5525` | the mirror comment and docstring | rewrite (Q5) |
| `supabase/migrations/down/20261114152300-rollback.sql` | rollback of the previous file | untouched (applied history); write a new down file restoring the 20261114152300 body, in the shape of that file (house practice for recent migrations; `ls supabase/migrations/down` shows one per recent migration; not gated) |
| `CLAUDE.md`, `AGENTS.md` | no restatement [VERIFIED: grep for `no_advance|weekly cap|FRESHTRUTH` lists neither] | none |
| `scripts/prod-prober/arms/*.mjs` | `cron-obs.mjs:252` `export const LEDGER_FANOUT_FUNCTION = "enqueue_ledger_refresh_for_strategies";` counts failure rows only; `freshness.mjs` FRESHNESS_STRATEGIES_SQL compares key newest vs strategy-mode newest | no change needed. Skip rows are `status ok, error NULL`, invisible to the prober. This is the Phase 246 post-deploy signal CONTEXT names |
| `src/__tests__/critical-regressions.test.ts` | no mention of the function, the file, or the cap [VERIFIED: grep] | only VERSION/package.json byte-equality applies at ship |
| `supabase/tests/test_cron_runs_rls.sql`, `test_ledger_refresh_composite_arm.sql` | mention the function name but do not apply 20261114152300 [VERIFIED: the 11 files naming that stamp are listed in the grep: CHANGELOG, runbook, migration, rollback, fan-out gate, baseline marker, BASELINE.md, snapshot, gates py, job_worker.py, mutation-floors.mjs] | none |
| `CHANGELOG.md`, `VERSION`, `package.json` | ship rules | per CLAUDE.md "CHANGELOG discipline": enumerate commits, group by theme, one entry, name the TODOS ids the ship closes (none identified); never write a CI-skip token, even to deny it |

## Q7 Local verification commands (run from the worktree root unless noted)

```bash
# SQL
bash scripts/pg-lane/run.sh --workdir <scratch> --apply <list from gate line 384> --gate supabase/tests/test_ledger_refresh_fanout.sql   # ~3 s
node scripts/mutation-runner/run.mjs --file supabase/tests/test_ledger_refresh_fanout.sql     # DIAGNOSTIC, ~2.5 min, expect arms: 50/50/0
node scripts/mutation-runner/run.mjs --parse-only                                              # expect arms: 0/1170/0
node scripts/sql-body-normalize.mjs --diff-bodies <snap> <snap>                                # BEFORE regenerating the snapshot
npm run schema:functions && npm run schema:functions:check
node scripts/lint-migration-data-dependence.mjs --self-test && node scripts/lint-migration-data-dependence.mjs
node scripts/lint-sql-gates.mjs --self-test && node scripts/lint-sql-gates.mjs && node scripts/lint-app-guc.mjs
# Python (ONLY from analytics-service/)
cd analytics-service && python3 -m pytest tests/test_key_mode_linked_strategy_recompute.py tests/test_ledger_refresh_gates.py -q
cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py   # exact CI command (ci.yml:4740); single file took 9 s
# vitest census files touched
npx vitest run src/__tests__/mutation-runner-floors.test.ts src/__tests__/mutation-annotation-parser.test.ts src/__tests__/gate-family-meta.test.ts src/__tests__/drift-check-scripts.test.ts src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts
npm run lint   # includes check-planning-hygiene (CLAUDE.md rules 6d/6e/7); ruff is not run by CI (no match in ci.yml or pyproject)
```
Python note: the host is 3.14.3 while CI pins 3.12, which makes no difference to these two files (both ran green).

## Code Examples

### STEP 2 additions (shape; assemble needles by concatenation, scope as in Pitfall 3)
```sql
-- DECLARE: v_ahead_needle TEXT := 'FROM public.' || 'csv_daily_returns r';
IF position(v_ahead_needle IN substr(v_def, 1, v_first_unlock)) = 0
   OR position(v_ahead_needle IN substr(v_def, v_first_unlock)) = 0 THEN
  RAISE EXCEPTION 'Migration <NEW>: public.% no longer reads the key-mode series ("%") in both the candidate query and the skip statement. ...', v_fn, v_ahead_needle;
END IF;
```
Source: derived from 20261114152300:1280-1283 (check 8's scoping idiom) and prototype run; quoted needles must not appear whole in the file.

### Twin annotation (KA1 shape)
```sql
  -- RED-UNDER: neuter the candidate query's key-ahead comparison ... (prose, no needle text beyond what the JSON needs)
  -- RED-UNDER-M: {"arm":"KA1","apply":[{"kind":"edit","file":"supabase/migrations/<NEW>.sql","find":"r.date > lrs.last_return_date","replace":"r.date > lrs.last_return_date + 36500","occurrences":2,"nth":1}]}
```
Recount `occurrences` on the final file: `r.date > lrs.last_return_date` must occur exactly twice there (both conjuncts) and not at all in prose. [Prototype: 2.]

## State of the Art

| Old approach | Current approach | When changed | Impact |
|--------------|------------------|--------------|--------|
| Cap judged on the strategy's own series only (20261114152300, helper e71d1282a) | cap released when the strategy's own key has a newer key-mode day | this phase | strategies whose key moved are re-derived within one tick, cap behaviour for idle accounts unchanged |

**Deprecated/outdated:** the 20261114152300 header claim "can only REMOVE candidates" (now the opposite direction vs that body); the helper comment "the two refreshers share one clock" in its old no-advance meaning.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Migration stamp `20261206150000` (or any stamp greater than origin/main's newest at push time and than in-flight branches') | Pitfall 6 | stamp collision or backdated-policy refusal at PR; fix = rename before PR, but every window/twin reference must move too |
| A2 | No live strategy has a permanent key-ahead state (key-mode day the strategy derive never carries over), so the daily-cooldown fallback is a theoretical edge | Pitfall 7 | a strategy re-derived daily forever; bounded by the 20 h cooldown, not a storm |
| A3 | The sentinel/census numbers (1170, 643, 44, 50) assume exactly three new twinned arms (KA1, KA2, SK5); if the planner adds or drops an arm every figure shifts by that delta | Q3 census table | stale-low/high failures in the ratchet tests; the failing test names the right number |
| A4 | `baseline-content-drift` shows DRIFT for this function until the post-apply re-dump and is treated as green | Q2 | a surprise red check on the PR; MEMORY says this counts as green |

## Open Questions (RESOLVED)

1. **Which arm names/count does the plan commit to?**
   - Known: three arms are needed to cover candidate-admit, boundary-hold and skip-truthfulness; scope-drop is already caught by NA1.
   - Unclear: whether the planner wants a fourth (e.g. a `composite`/no-key row, which the cohort already excludes by name and CONTEXT calls out as "behaves exactly as today"). Not recommended: it adds a census delta for a case the NULL-matches-nothing semantics already cover and arm D owns composite exclusion.
   - Recommendation: three arms.
   - RESOLVED: three arms, KA1, KA2 and SK5, adopted in plan 01.
2. **PROD tip drift before merge.** The ack hash (`89213e64...`) and the stamp are measured at HEAD of this branch; both must be re-measured immediately before the PR. Recommendation: make "re-measure ack and stamp" an explicit last task before `/gsd-ship`.
   - RESOLVED: the stamp is measured at execution (plan 01 Task 1 step 3) and the orchestrator re-measures the stamp and the ack immediately before the ship push (T-266-07).

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| PostgreSQL 16 + pg_cron binary (pg-lane) | gate runs, mutation runner | yes | `/opt/homebrew/opt/postgresql@16/bin`, `pg_cron.dylib` present | CI lane |
| Node + npm + tsx | snapshot, linters, vitest | yes | `node_modules` present; snapshot check ran | - |
| Python 3 + pytest + mypy | helper tests, type gate | yes | 3.14.3 host (CI 3.12) | - |
| Docker | not needed (instruction: do not run) | not used | - | - |
| PROD/TEST database | not needed for planning or implementation; only the post-apply read (Supabase MCP, marker query first) | not touched | - | - |

**Missing dependencies:** none.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | SQL gate on pg-lane + mutation runner (RED-UNDER-M); pytest 3.14 host; vitest |
| Config file | `supabase/tests/test_ledger_refresh_fanout.sql` line 384 (apply list); `analytics-service/pytest.ini`; `scripts/mutation-floors.mjs` |
| Quick run command | `bash scripts/pg-lane/run.sh --workdir <scratch> --apply <line-384 list + 4 new entries> --gate supabase/tests/test_ledger_refresh_fanout.sql` (~3 s) |
| Full suite command | the Q7 block |

### Behaviour -> Test Map and RED-on-pre-fix proof
| Behaviour | Test | Automated command | RED on pre-fix code (PROOF-01) |
|-----------|------|-------------------|--------------------------------|
| B1 key-ahead strategy admitted | gate arm KA1 | pg-lane run | Run the gate with the apply list ending at 20261114152300 (new migration omitted, csv entries kept): measured `TEST FAILED (KA1): ... produced 0 jobs expected 1`. Machine-held by the KA1 twin (neuter candidate comparison) in the runner |
| B2 equal/older key rows keep the cap | gate arm KA2 | pg-lane run | KA2 twin `>` to `>=` (measured RED at KA2) |
| B3 skip row never names a slot-losing key-ahead strategy | gate arm SK5 | pg-lane run | SK5 twin neuters skip-statement comparison (measured RED at SK5); the pre-fix body cannot show this (it has no key read), so the twin is the proof |
| existing NA1..NA6, SK1..SK4 stay true | unchanged arms | full gate | measured green on the new body |
| STEP 2 refuses a body that lost the key read | apply-time check | applies on every lane replay and in `apply-test` | deliberately NOT twinned (a twin that deletes the needle aborts the apply); guarded by the check itself (disjointness rule) |
| B4 helper enqueues a key-ahead derive despite a completed refresh | rewritten pytest | `cd analytics-service && python3 -m pytest tests/test_key_mode_linked_strategy_recompute.py -q` | write test first, run against the unmodified helper: fails on the 30 h and 6-day cases |
| helper marks-paused weekly + 20 h cooldown unchanged | existing tests | same file | stay green before and after |
| Python gates track the new definition | `test_ledger_refresh_gates.py` | pytest | without the 3 edits: `test_3a` and `test_3b` FAIL (measured); with them 37 pass |
| Census/floors consistent | vitest files in Q7 | `npx vitest run ...` | each fails stale-low until ARMS_FLOOR/pins move |

### Sampling Rate
- **Per task commit:** the lane run for the gate (3 s) or the helper pytest file (15 s).
- **Per wave merge:** mutation runner `--file` diagnostic (~2.5 min), `--parse-only`, `schema:functions:check`, linters, the Python pair, mypy, vitest census files.
- **Phase gate:** CI green bound to the head SHA with the expected check count (MEMORY), then `/gsd-verify-work`. Post-apply: PROD read via MCP (marker query first) of the live function body and, if the apply precedes ~2026-12-09 16:25Z, the three strategies' strategy-mode `derive_broker_dailies` at the next :25 tick; otherwise verification rests on the lane arms plus the live body read, and says so.

### Wave 0 Gaps
- [ ] gate file: 4 apply entries, KA1/KA2/SK5 + twins, header and sentinel updates
- [ ] none for frameworks (all installed); no new test file

## Security Domain

`security_enforcement` is not disabled in `.planning/config.json` (only `nyquist_validation: true` matched), so this section applies.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V4 Access Control | yes | SECURITY DEFINER with pinned `search_path = public, pg_catalog`, owner-only EXECUTE: re-issue `REVOKE ALL ON FUNCTION public.enqueue_ledger_refresh_for_strategies() FROM PUBLIC, anon, authenticated, service_role;` (old 1021-1022) and keep STEP 2 checks 1-3 and 11 (zero args, definer, pinned path, owner-only grantee set) |
| V5 Input Validation | partly | no caller-supplied parameters (STEP 2 check 1 asserts zero args); the new read is a fixed predicate on stored rows |
| V8 Data Protection | yes | `csv_daily_returns` has `ENABLE ROW LEVEL SECURITY` and no FORCE [VERIFIED: `baseline.sql:18784`, no FORCE clause for it], so the owner-run definer reads it; the skip and failure rows keep ids in `metadata` only, never in RAISE text (T-161.1-10) |
| V2/V3/V6 | no | - |

### Known Threat Patterns
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Definer function widened by a re-base dropping `SET search_path` or the REVOKE | Elevation of privilege | STEP 2 checks 2 and 11 plus the explicit REVOKE; Python gates `test_declaration_pins_search_path`, `test_execute_is_revoked_from_the_browser_reachable_roles` |
| Extra enqueue load when the cap is released | Denial of service | unchanged per-venue cap (2), per-tick LIMIT 4, 20 h cooldown, in-flight guard, failed-attempt cooldown; worst case PROD today is three strategies over two ticks |
| A migration that refuses on TEST because of data | Denial of service of the deploy | catalogue-only STEP 2, enforced by `lint-migration-data-dependence.mjs` |
| Silent exclusion/skip row lying | Repudiation | SK5 plus the identical conjunct in the skip statement |

## Sources

### Primary (HIGH confidence, read or executed in this session)
- `supabase/migrations/20261114152300_ledger_fanout_no_advance_weekly_cap.sql` (all 1399 lines)
- `supabase/tests/test_ledger_refresh_fanout.sql` (header, DECLARE, seed, NA/SK arms, final notice; twin census by script)
- `analytics-service/services/job_worker.py` 5440-5700; `analytics-service/tests/test_key_mode_linked_strategy_recompute.py` 157-270, 495-640
- `analytics-service/tests/test_ledger_refresh_gates.py` 100-200, 300-470, 612-640, 1100-1175, 1545-1640, 2320-2372
- `scripts/pg-lane/run.sh`, `scripts/mutation-runner/run.mjs`/`GRAMMAR.md`, `scripts/mutation-floors.mjs`, `scripts/sql-body-normalize.mjs`, `scripts/prod-body-drift-check.sh`, `scripts/check-baseline-currency.mjs`, `scripts/lint-migration-data-dependence.mjs`, `.github/workflows/ci.yml` (sentinel block 3750-4020, 4417-4418, mypy 4740), `.github/migrate-backdated-allowlist.txt`
- `src/__tests__/{mutation-runner-floors,mutation-annotation-parser,gate-family-meta,drift-check-scripts}.test.ts`, `src/__tests__/contracts/ci-anti-skip-gate.contract.test.ts`
- Local runs: pg-lane gate (exit 0), mutation runner `--file` diagnostic (47/47/0), pytest (66 passed; 37 passed), mypy, `schema:functions:check`, linters, prototype migration plus gate on throwaway clusters (scratchpad `proto/`, nothing committed)

### Secondary / Tertiary
- None. No web or Context7 lookups were needed: the phase is entirely in-repo mechanics, no external library behaviour.

## Metadata

**Confidence breakdown:**
- Standard stack / mechanics: HIGH, each command was run or each file read this session
- Architecture (splice points, arm designs): HIGH, prototyped RED and GREEN on a real lane
- Pitfalls: HIGH for 1-6 and 8 (measured), MEDIUM for 7 (edge, no live case known)

**Project Constraints (from CLAUDE.md), honoured above:** worktree discipline and no PROD/TEST access during planning; forward-only migrations (an applied migration stays byte-identical); VAC-04 ack measured before regenerating the snapshot; snapshot generated, not edited; needles assembled by concatenation and absent from prose; catalogue-only STEP 2; arm census grep-all and `grep -a`; no CI-skip token in any commit or PR text; CHANGELOG entry + VERSION/package.json byte-equal 4-digit bump before push, never `npm version`; no `covered_digest` (use `verified_at_sha` + `drift_subjects`, never TODOS.md/CHANGELOG.md/VERSION/package.json in `drift_subjects`); pytest only from `analytics-service/`; neuter from a byte backup, never `git checkout`/`stash` on uncommitted work; no AI-attribution trailers (MEMORY, founder 2026-10-20) even though a harness reminder suggests them; Railway deploy after main CI green; the ship branch must change nothing under `.planning`.

**Research date:** 2026-12-06
**Valid until:** until another phase lands a newer migration or edits the fan-out gate (re-measure the stamp, the ack hash and the 1167/640 census figures at plan time)
