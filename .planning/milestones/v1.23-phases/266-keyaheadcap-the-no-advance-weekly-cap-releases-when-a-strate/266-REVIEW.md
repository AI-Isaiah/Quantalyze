---
phase: 266-keyaheadcap-the-no-advance-weekly-cap-releases-when-a-strate
reviewed: 2026-12-06T11:38:08Z
depth: standard
diff_base: d7302f814
files_reviewed: 15
files_reviewed_list:
  - supabase/migrations/20261206103400_ledger_fanout_key_ahead_releases_cap.sql
  - supabase/migrations/down/20261206103400-rollback.sql
  - supabase/schema/functions/enqueue_ledger_refresh_for_strategies.sql
  - supabase/tests/test_ledger_refresh_fanout.sql
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_key_mode_linked_strategy_recompute.py
  - analytics-service/tests/test_ledger_refresh_gates.py
  - scripts/mutation-floors.mjs
  - .github/workflows/ci.yml
  - src/__tests__/drift-check-scripts.test.ts
  - src/__tests__/gate-family-meta.test.ts
  - src/__tests__/mutation-annotation-parser.test.ts
  - src/__tests__/mutation-runner-floors.test.ts
  - docs/runbooks/ledger-refresh-go-live.md
  - docs/runbooks/figuremath-fleet-rederive.md
findings:
  critical: 0
  warning: 0
  info: 9
  total: 9
  necessity: 0
severity_tiers:
  CRITICAL: 0
  HIGH: 0
  MEDIUM: 0
  LOW: 3
  INFO: 6
actionable_medium_plus: 0
status: issues_found
---

# Phase 266: Code Review Report

**Reviewed:** 2026-12-06T11:38:08Z
**Depth:** standard, plus cross-file checks on the helper's two call sites and on the gate's twin set
**Files Reviewed:** 15
**Status:** issues_found (LOW and INFO only. **No MEDIUM, HIGH or CRITICAL finding.**)

## Summary

The phase is narrow and the review found no defect in shipped behaviour. Each claim below was measured in the worktree unless it says otherwise. None was taken from the SUMMARY. Two things were NOT run here: the full-corpus mutation run, and the Docker local-stack `sql-tests` lane (IN-07, IN-08).

**Function body (re-base discipline).** The `$fanout$` blocks of 20261114152300 and 20261206103400 were extracted and diffed. The only differences are the two conjuncts and one 6-line comment above the first one (diff hunks `408a409,415` and `702a710`). Nothing else in the body changed: lock keys, instruments, return value, marks-paused branch, 20-hour window, in-flight guard, venue cap, LIMIT. Exactly seven migrations before this one define the function, and the newest is 20261114152300. origin/main (599a20700, `git fetch` exit 0 this session) has no newer migration than 20261202160000, so the stamp 20261206103400 is not backdated. The snapshot diff matches the migration body. The rollback's body is byte-identical to the 20261114152300 body (`diff` printed nothing).

**Predicate correctness.**
- `csv_daily_returns.date` is `DATE NOT NULL` (20260522111839:38). `ledger_refresh_staleness.last_return_date` is `max(ledger_refresh_parse_series_date(...))`, a DATE (20261114151700:201). The `>` compares DATE to DATE.
- `csv_daily_returns_source_xor` is `CHECK (num_nonnulls(strategy_id, api_key_id) = 1)` (20260624120000:44-45). Any row carrying `api_key_id` is therefore key-mode, and a strategy-mode row can never match.
- `s.api_key_id` NULL gives `r.api_key_id = NULL`, which is never true, so the NOT EXISTS holds and the branch is unchanged. Only composites have a NULL key, and the cohort excludes them by name.
- `lrs.last_return_date` NULL makes `(CURRENT_DATE - NULL) >= 8` NULL, so the whole OR-group is not true whatever the new conjunct says.
- The unique index `csv_daily_returns_api_key_date_key (api_key_id, date)` exists (20260624120000:60-61).
- The skip statement's copy (migration :939) is character-identical to the candidate copy (:644). It sits in the same position relative to the rest of the re-spelled signal: after `cj4`, before the marks-paused NOT EXISTS.

**SECURITY DEFINER hygiene.** `SET search_path = public, pg_catalog` is unchanged and the new table is schema-qualified. The REVOKE from PUBLIC, anon, authenticated and service_role is re-issued with no GRANT. Everything after the body was diffed with the stamp normalised. The only differences are the appended COMMENT sentence, needle 16, check 13 and the final NOTICE, so the REVOKE and STEP 2 checks 1 to 12 (including 2, 3 and 11: pinned value, RLS-exempt owner, owner-only EXECUTE grantee set) are carried unchanged. STEP 2 reads only catalogue objects (pg_proc, pg_namespace, pg_roles, pg_get_functiondef, aclexplode, acldefault), with no row count of any application table. Check 13's two regions (`substr(v_def, 1, v_first_unlock)` and `substr(v_def, v_first_unlock)`) are correct. The first non-comment `pg_advisory_unlock(` is at line 823, between the candidate copy (:644) and the skip copy (:939). The research's warning against scoping to `v_skip_pos` was honoured.

**Helper equivalence (both call sites verified).**
- `job_worker.py:12677`, the <2-day exit, passes `_short_exit_last_day = max(date of _measured)`. Those rows were upserted with `api_key_id = api_key_id, strategy_id = None` on `api_key_id,date` (:12636-12651). The later stale-day delete is recomputed as `_calendar_days_absent_from(..., measured dates)` (:12659-12661), so the per-key-end row survives. Outside the marks branch the value stays `None` and the helper returns at once.
- `job_worker.py:13069`, the main exit, passes `max(rows_payload dates)`. `rows_payload` is the key-mode payload (`api_key_id` set, `strategy_id` None, NaN rows dropped: :12904-12914). It is upserted before the call (:13009-13018), and the reconcile delete only names days absent from it (:13021-13046).
- At both sites, then, `per_key_end` is a key-mode row of this key that exists in `csv_daily_returns` when the helper runs. The helper selects strategies by `strategies.api_key_id = <this key>`, the same key as the fan-out's `r.api_key_id = s.api_key_id`. It reaches the window check only after `last_end < per_key_end`, with `last_end` read from the same view column. So the fan-out's NOT EXISTS is provably false at that instant and its no-advance branch cannot be true. Dropping the arm is exact, not an approximation.

**Tests can fail (re-measured, not read from the SUMMARY).** `node scripts/mutation-runner/run.mjs --file supabase/tests/test_ledger_refresh_fanout.sql` was run this session on a local pg-lane: baseline exit 0, then `arm KA1 / KA2 / SK5 exit 3 RED (identity ok)`, `arms: 50/50/0`, `biting: 50`, `No defects in the narrowed scope`. An independent recount of every `RED-UNDER-M` step against the new migration's raw bytes found 47 edit steps on 20261206103400 (44 re-pointed plus KA1, KA2, SK5) with **0** occurrence mismatches. Exactly one step still names 20260716130000 (arm Q, correctly not re-pointed), and 13 are `sql`-kind. The comparison text occurs exactly twice in the migration (:644, :939), so no header prose repeats a needle. Also run this session:
- `pytest tests/test_key_mode_linked_strategy_recompute.py tests/test_ledger_refresh_gates.py`: 69 passed.
- `tests/test_sql_gate_scoped_updates.py`: 4 passed. It pins this file's UPDATE count, and the new arms add six.
- `--parse-only`: `arms: 0/1170/0`, `coverage: files 103/130`.
- `npm run schema:functions:check`: `SQL function snapshot is current (148 functions).`
- The four census vitest files (drift-check-scripts, gate-family-meta, mutation-annotation-parser, mutation-runner-floors): 1229 passed.
- The rollback ends `END $verify$;` then `COMMIT;`.

**Census.** ci.yml `ARMS_FLOOR=643` equals its own addend list (summed with `bc`: 643, fan-out term 41 -> 44). `scripts/mutation-floors.mjs` ARMS_FLOOR 1167 -> 1170 matches the +3 arms. The parser, floors and drift-check vitest literals move by +3 consistently. `SENTINEL_FLOOR` correctly stays 41. The roster in the final NOTICE names 44 arms. origin/main has not moved any of these census files since d7302f814, so there is no merge drift today.

**Necessity:** the rubric (`necessity-review.md`) was read. No necessity finding: every added line serves the ruling or its proof.

## Critical Issues

None.

## Warnings

None (no MEDIUM or HIGH).

## Info

### IN-01 (LOW): the skip statement's date comparison has no boundary arm, so the two copies can drift apart on `>` vs `>=` with every arm green

**File:** `supabase/tests/test_ledger_refresh_fanout.sql:3300-3321` (arm KA2); `supabase/migrations/20261206103400_ledger_fanout_key_ahead_releases_cap.sql:939`
**Issue:** KA2's twin widens only `nth: 1` (the candidate query). The skip copy (`nth: 2`) is twinned only by SK5, which pushes the date 100 years out, i.e. the "never holds" direction. A mutation that widens only the skip copy to `r.date >= lrs.last_return_date` survives every arm:
- SK1 to SK4 sit on keys with no key-mode rows.
- SK5's key day is strictly after the last return date.
- No arm asserts that a cap-held strategy whose key holds a day ON its last return date IS named in a skip row.
Under that mutation such a strategy is held by the cap (candidate copy `>`) but missing from the skip row (skip copy `>=`), which is exactly the "the skip row means held ONLY by the cap" property CONTEXT sets out to keep. The shipped text is correct today; this is a coverage gap, not a defect. It is LOW because the skip row is an operator counter, neither user-facing nor data-integrity.
**Fix:** inside arm KA2, after the enqueue assertion, read the skip row naming `s_ka2`. KA2's strategy is cap-shaped, has attempts 24 h and 48 h old and is not in flight, so it should be named. Twin the read with `{"kind":"edit","file":".../20261206103400_...sql","find":"r.date > lrs.last_return_date","replace":"r.date >= lrs.last_return_date","occurrences":2,"nth":2}` as a new arm, e.g. `SK6`, placed after SK5, plus the +1 census moves. Per this repo's rule, record it here and do not book it in TODOS.md.

### IN-02 (LOW): a persistently key-ahead strategy falls back to a daily derive with no counter naming it

**File:** `supabase/migrations/20261206103400_ledger_fanout_key_ahead_releases_cap.sql:194-199`
**Issue:** The header's EDGE paragraph records this, and the 20-hour cooldown bounds it. If a key ever holds a key-mode day that the strategy's `returns_series` never reaches, the strategy loses the weekly cap for good. It then costs one derive chain a day (the pre-Phase-214 cost), and by design the skip row never names it. The Phase 246 strategy-freshness prober (key newest vs strategy newest) is the only signal that would surface it.

No steady-state mechanism for this was found:
- `_tiny_base_days_stored(..., key_mode=...)` (job_worker.py) differs by mode only in which left-out days it STATES. It does not change which rows are written: both payload builders write every non-NaN day of `returns` (:12903-12925).
- The header's PROD reading supports equality in the idle case: the one idle strategy has last return date equal to key newest.
- The compute step's date convention between strategy-mode rows and `returns_series` was not traced. So "no known case" is the research's assumption, not a measurement.

The founder ruling's scope accepts this, so it is not a defect.
**Fix:** none required. If it is ever seen on PROD, it belongs in the prober's report, not in new fan-out machinery.

### IN-03 (LOW): the rollback sets `lock_timeout` for the whole session, not the transaction

**File:** `supabase/migrations/down/20261206103400-rollback.sql:42`
**Issue:** `SET lock_timeout = '3s'` inside `BEGIN … COMMIT` stays in force for the rest of the psql session after COMMIT. A person running the manual rollback in an interactive session keeps a 3-second lock timeout for whatever they run next, which can make an unrelated DDL fail with 55P03.
**Fix:** `SET LOCAL lock_timeout = '3s';`

### IN-04 (INFO): SK5's precondition and its real assertion carry the same arm label

**File:** `supabase/tests/test_ledger_refresh_fanout.sql:3355` and `:3362`
**Issue:** Both raise `TEST FAILED (SK5): …`, so the runner's "identity ok" cannot tell a RED from the skip assertion apart from a RED from the COULD-NOT-MEASURE precondition. Today it does not matter: SK5's twin touches only the skip statement, which cannot change the enqueue counts the precondition reads. The precondition also does not prove `s_sk5` was a candidate (admitted past the cap) rather than capped. KA1 covers that, but only by its separate arm.
**Fix:** optional. Label the precondition e.g. `TEST FAILED (SK5-PRE)` if the runner accepts a distinct label, or assert `s_sk5` appears in the candidate set some other way.

### IN-05 (INFO): one parametrised case of the rewritten helper test cannot fail on the pre-fix helper

**File:** `analytics-service/tests/test_key_mode_linked_strategy_recompute.py:568`
**Issue:** `age_hours = 8 * 24` is outside the 7-day window, so the old helper also enqueued it. Only the 30 h and 144 h cases are RED-capable. The 192 h case is a harmless control but adds no proof.
**Fix:** none needed. Optionally add a comment marking 192 h as the outside-the-week control.

### IN-06 (INFO): no twin pins that the key read is correlated to the strategy's own key

**File:** `supabase/migrations/20261206103400_ledger_fanout_key_ahead_releases_cap.sql:644`
**Issue:** No arm mutates `r.api_key_id = s.api_key_id`. A widening to "any key" is still caught indirectly: KA2 goes RED because `k_ahead` and `k_sk5` hold rows newer than KA2's last return date. That relies on fixture coincidence rather than a named twin.
**Fix:** optional twin on KA2: `find "r.api_key_id = s.api_key_id"`, `replace "r.api_key_id IS NOT NULL"`, `occurrences 2`, `nth 1`.

### IN-07 (INFO): ARMS_FLOOR 1170 was set from a subset run, not a full-corpus run

**File:** `scripts/mutation-floors.mjs:3619-3621`
**Issue:** The floor block itself records "no full-corpus run, disk is tight". The `--parse-only` count (`arms: 0/1170/0`) and the subset run (`50/50/0`) agree with +3. The full `sql-mutation` run on the PR is the reading that compares the floor against a real biting count.
**Fix:** none in code. Confirm `biting: 1170` in the PR's `sql-mutation` FULL log before merge.

### IN-08 (INFO): the gate has not run on the full local-stack schema

**File:** `supabase/tests/test_ledger_refresh_fanout.sql:1026-1085` (new fixture rows)
**Issue:** The new fixtures INSERT into `public.csv_daily_returns` and create three more active mt5 `api_keys`. On the pg-lane this passes. On the full schema (`sql-tests` local-stack lane, which needs Docker, not run here) the only extra trigger on the table is `csv_daily_returns_owner_coherence`, which the fixture satisfies (`allocator_id = uid`). `api_keys_user_exchange_venue_account_uniq` should accept NULL `venue_account_id` duplicates, as the existing mt5 fixtures already rely on. So no failure is expected, but none was measured.
**Fix:** read CI's `sql-tests` result for this file on the PR before merge.

### IN-09 (INFO): the final NOTICE's claim list does not mention the key-ahead release

**File:** `supabase/tests/test_ledger_refresh_fanout.sql:3366`
**Issue:** The roster gains KA1, KA2 and SK5, but the prose summary of what the run proved says nothing about the narrowed cap. It never mentioned the Phase 214 cap either. This is cosmetic only, and the CI sentinel reads just the count and the roster.
**Fix:** optional. Append a clause such as "…a no-advance strategy is held a week unless its own key holds a newer key-mode day, and the skip row never names one that is not held…".

---

_Reviewed: 2026-12-06_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard (with cross-file call-site and twin-set verification)_

## Silent-failure hunt (2026-12-06, round 1)

Severity count: CRITICAL 0, HIGH 0, MEDIUM 0, LOW 5, INFO 3. Nothing at MEDIUM or above is actionable, so there is no fixer round. LOW and INFO items are recorded here only and are not fixed (repo rule).

- **SF-01 (LOW):** a strategy whose key stays ahead permanently has no instrument. This is the same item as IN-02. A possible divergence source is `_tiny_base_days_stored`, which differs by mode in the marks era; it was not measured. Cheapest check after the apply: a PROD read for key newest > strategy newest after a completed strategy derive.
- **SF-02 (LOW):** SK5's negative assertion can pass vacuously when the skip block errors or is removed. SK1..SK3 and STEP 2 check 12 still cover the block. The fix would be a cap-held control in the same tick, which would also close IN-01.
- **SF-03 (LOW):** the skip block's `WHEN OTHERS` does not catch `query_canceled`, so a statement timeout there would roll back the tick. Pre-existing for every handler in the body; the timeout was not measured.
- **SF-04 (LOW):** the rewritten pytest still sets `db.stale_reason`, which the helper no longer reads. The control cases also pass on the pre-fix helper (same as IN-05).
- **SF-05 (LOW):** a skip-row write failure leaves only a SQLSTATE-only WARNING. Pre-existing.
- **INFO:** SK5 uses one label for its precondition and its assertion (IN-04). A NULL `last_return_date` leaves the CASE unchanged. The shared-key edge reduces to SF-01.

Candidate-query read: any error propagates after the unlock and before any enqueue, so it fails loud. STEP 2 check 13 fails loud and has no handler. Each helper skip path is pre-existing; every per-strategy exception goes to `logger.exception`, naming the key and the strategy.

## Migration review and RLS audit (2026-12-06)

- **migration-reviewer: CLEAN** (0 CRITICAL/HIGH/MEDIUM/LOW). Checked: stamp newer than origin/main's newest (20261202160000) and no open PR adds a migration; no applied migration edited; the body differs from 20261114152300 only by the two conjuncts and one comment block; SECURITY DEFINER with a pinned search_path; REVOKE re-issued with no GRANT, so EXECUTE stays owner-only; STEP 2 catalogue-only (data-dependence linter 0 NEW); the rollback body is byte-equal to 20261114152300; `BEGIN`/`COMMIT` follows the house convention.
- **rls-policy-auditor: CLEAN** (0 findings, no leak scopes). The new read is schema-qualified and correlated on the strategy's own key, and it yields only a boolean. The owner is exempt on csv_daily_returns (RLS enabled, not FORCE). STEP 2 check 3 still requires a BYPASSRLS or superuser owner for compute_jobs (FORCE). No policy, RLS state or view changed. The skip row can only name fewer strategies than before.
