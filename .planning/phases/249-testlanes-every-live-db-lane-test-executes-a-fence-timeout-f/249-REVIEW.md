---
phase: 249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f
reviewed: 2026-12-01T00:00:00Z
round: 2
round2_reviewed: 2026-12-01T16:30:00Z
round2_range: 5f7c58181..HEAD (fix commits 60d593d7b, 201cf08e3, fc04868fd, 66196b842, 2f9427f5c)
depth: deep
diff_base: 779b9f4c4
files_reviewed: 15
files_reviewed_list:
  - .github/workflows/ci.yml
  - .github/workflows/contracts.yml
  - package.json
  - src/__tests__/lint-gate-cache-free.test.ts
  - analytics-service/tests/test_compute_jobs_fencing.py
  - scripts/live-db-execution-ledger.mjs
  - scripts/live-db-execution-ledger.txt
  - src/__tests__/live-db-execution-ledger.contract.test.ts
  - src/__tests__/wizard-rpcs-live-db.test.ts
  - supabase/migrations/20261201150000_sanitize_user_finite_ban.sql
  - supabase/migrations/down/20261201150000-rollback.sql
  - supabase/schema/functions/sanitize_user.sql
  - src/__tests__/sanitize-user-finite-ban.test.ts
  - .planning/phases/249-testlanes-every-live-db-lane-test-executes-a-fence-timeout-f/249-0[1-4]-SUMMARY.md (disclosure sweep only)
  - git log 779b9f4c4..HEAD messages (skip-trailer and attribution sweep only)
findings:
  # Round 2 (current). Round 1 counts were: critical 0, high 0, medium 2 (+3 SFH MEDIUM), low_info 12.
  critical: 0
  high: 0  # HIGH-01 fixed in d089dfd57
  medium: 0
  low_info: 10
  warning: 0
  info: 10
  total: 11
  necessity: 0
status: clean
---

# Phase 249: Code Review Report

**Reviewed:** 2026-12-01
**Depth:** deep (cross-file: transport wrapper, ledger gate and reporter, vitest runner hook semantics, sql-body-normalize, GDPR coverage script, SQL corpus setups)
**Files Reviewed:** 13 source files, plus a disclosure sweep of the four SUMMARYs and the branch commit messages
**Status:** issues_found

Severity scale follows the orchestrator brief: CRITICAL / HIGH / MEDIUM are findings; LOW / INFO are recorded here only and are never fixed (CLAUDE.md, "TODOS.md holds open work only", rule (a)). In the role's ID scheme, MEDIUM is `WR-` and LOW/INFO is `IN-`.

## Summary

Scope is LANE-01, LANE-02 and LANE-03 at `779b9f4c4..HEAD`. LANE-04 (plan 05) has no code and no SUMMARY in this range, so it was not reviewed.

**What holds. Each item below was checked, not assumed.**

- **Migration `20261201150000`.**
  - The function statement differs from `20261124120700`'s only in the ban value, the new comment above it, and the reworded `strategy_shares` comment. Checked with `awk` extraction and `diff`.
  - No later migration redefines `sanitize_user`. The four post-`20261124120700` files that mention it are comments only.
  - The `quantalyze.sanitize_in_progress` line is byte-identical. SECURITY DEFINER and `SET search_path = public, pg_catalog` are kept. No ACL statement is needed, because CREATE OR REPLACE keeps the ACL.
  - The self-verify reads only `pg_proc` and `pg_get_functiondef`. It is a strict superset of the predecessor's arms (adds the infinite-ban and finite-ban checks and the exemption check).
  - `lint-migration-data-dependence` reports `0 NEW`.
  - The VAC-04 pragma `74620c9c…` reproduces as the `live` column of `sql-body-normalize --diff-bodies` against `origin/main`'s snapshot.
  - The rollback function statement is byte-identical to `20261124120700`'s. Its verify uses only the catalogue.
  - Removing the coverage-matrix header from the snapshot is safe: `check-gdpr-export-coverage.ts` takes the union across every `*sanitize_user*` migration.
  - No SQL, TS or Python reader keys on the infinite ban value.
- **LANE-01 ledger.**
  - `ENTRY_COUNT = 0` and `ENTRY_CEILING = 0` agree. The RATCHET STALE and shrink-only arms still bite (F1 and F4 in the SUMMARY).
  - The new `beforeAll` throw in the wizard file reaches the gate. Vitest's runner (`runSuite`) calls `failTask(suite.result, e)` and then `markTasksAsSkipped`, so the file task carries the error. `live-db-execution-reporter.mjs:129-130` turns `testModule.errors()` into `moduleFailures`, and `evaluate` reports `MODULE ERRORS` and exits 1.
- **LANE-03.**
  - No cached ESLint invocation or cache-file reference remains in any tracked workflow, script or package script.
  - The B1 behavioural arm takes its flags from the shipped `scripts.lint`.
- **Disclosure and CLAUDE.md sweep.**
  - No home paths, scratch paths, hosts or project refs in the diff or the SUMMARYs.
  - No skip-trailer token and no AI-attribution trailer in any branch commit message.

**Key concerns.**

1. **The LANE-02 helper's "type only" disclosure claim is false, and its pin cannot see why (MEDIUM).** I measured this with pytest 9.1.1. The original exception text is printed in the failure report by implicit exception chaining.
2. **Three wizard arms still return green having asserted nothing when `discovery_categories` is empty (MEDIUM, latent).** The phase's own `beforeAll` guard closes the user and client source of that same defect, but not this one.

`necessity-review.md` was read and applied (two INFO necessity items). `cicd-review-patterns.md` exists but was not read: the only CI/CD change in scope is the deletion of one cache step and one flag swap, so no CI/CD pattern applies.

## Warnings (MEDIUM)

### WR-01: MEDIUM: `_rpc_retry_timeout` raises `pytest.fail` inside `except`, so pytest prints the original transport error text, and the "type only" pin cannot see it

**File:** `analytics-service/tests/test_compute_jobs_fencing.py:791-799` (helper), `:782` and `:794` (the T-164.9-05-01 claims), `:815` (the pin)

**Issue:** `pytest.fail(...)` is called while the caught exception is still being handled, so the `Failed` it raises carries `__context__ = <the httpx / TransportRetryExhausted exception>`. Even with `pytrace=False`, pytest walks that chain and prints the original exception's `str()` above the failure message. I measured this on a scratch copy of the helper, using the analytics venv's pytest 9.1.1:

```
__________________________________ test_leak ___________________________________
timed out reaching HOSTMARK.example:6543

During handling of the above exception, another exception occurred:
live-DB RPC read timed out; last exception type: ReadTimeout
```

The same text appeared under the default `--tb`, `--tb=line`, `--tb=native`, and in `--junitxml` output. The CI step (`ci.yml`, `run: pytest -n auto --dist loadgroup …`) and `analytics-service/pytest.ini` set no `--tb` option, so CI takes the default path.

On the `TransportRetryExhausted` path, the chain also includes that class's own `from last_exc` cause (`live_db_transport.py:286`), which is the full original message that T-164.9-05-01 built the class to withhold.

- **Regression against the predecessor.** The predecessor called `pytest.skip` after the loop, outside the `except`, so it chained nothing.
- **The pin cannot see the leak.** `test_rpc_retry_timeout_fails_on_a_sustained_read_timeout` asserts only `"lane249.invalid" not in str(ei.value)`. That checks the `Failed` object's own message, never the rendered report, so the pin goes green while the report carries the host.
- **The claims are false.** The docstring (`:782`), the inline comment (`:794`) and plan 01's truth ("A host inside a transport error's text never reaches the public CI log") all say otherwise.
- **Practical exposure is low today, and that does not make the claim true.** The python job runs on a loopback lane, and real httpx timeout messages ("The read operation timed out") rarely name a host.

**Fix:** Move the fail out of the `except` block so no exception is active when `Failed` is raised, and pin the absence of a chain. I verified on a scratch copy that this renders without the original text (0 matches for the marker):

```python
def _rpc_retry_timeout(fn):
    try:
        return fn()
    except Exception as exc:  # noqa: BLE001
        last_type = exc.last_exc_type if isinstance(exc, TransportRetryExhausted) else type(exc)
        if not issubclass(last_type, httpx.TimeoutException):
            raise  # not a timeout: the asserted error reaches the test unchanged
    # Outside the except: Failed carries no __context__, so pytest renders the type only.
    pytest.fail(
        f"live-DB RPC read timed out; last exception type: {last_type.__name__}",
        pytrace=False,
    )
```

In both timeout unit arms, add `assert ei.value.__context__ is None and ei.value.__cause__ is None`.

### WR-02: MEDIUM (latent): three wizard arms still `return` green, having asserted nothing, when no `discovery_categories` row exists

**File:** `src/__tests__/wizard-rpcs-live-db.test.ts:302`, `:376`, `:508` (`if (!categoryId) return;`), with `pickCategoryId` at `:159-174`

**Issue:** Phase 249 added a fail-loud `beforeAll` (`:113-120`) because "every arm below returns early when one of these is missing, so a failed createTestUser or signInWithPassword would pass the file having asserted nothing". The same shape survives in three arms:

- "finalize happy path"
- "rejects finalize on someone else's draft"
- "Migration 126: SECURITY DEFINER finalize_wizard_strategy path passes the guard"

`pickCategoryId` returns `null` with only a `console.warn` when the table is empty. The arm then returns before any `expect`, and vitest reports it PASSED.

The live-DB ledger gate counts pass, fail and skip, never assertions. At `ENTRY_COUNT = 0` it would print `OK — the failing set is EXACTLY the ledger (0/0)` while these three arms measure nothing. That cuts against the phase goal ("every live-DB lane test executes").

**Why latent, not live:** the lane replays `discovery_categories` through the refdata allowlist (seeded by `20260405061911_initial_schema.sql:146`). The deleted ledger lines prove two of these arms reached the seed call, which comes after the category check. A future change to the refdata allowlist or the replay would silently disarm all three.

**Fix:** Fail loud instead of returning. Either:

- assert inside each arm: `expect(categoryId, "no discovery_categories row on this database: the finalize arms cannot run").toBeTruthy();`, or
- resolve the category once in `beforeAll` and throw there, next to the existing guard.

Optionally, add `expect.hasAssertions()` at the top of each arm so any future early `return` reds the arm.

## Silent-failure hunter, round 1 (MEDIUM, added by the orchestrator)

### SF-M1: MEDIUM: the ledger gate at ENTRY_COUNT = 0 cannot see arms turning into skips
`scripts/live-db-execution-ledger.mjs` `evaluate` bounds only `executed === 0`, and `ARM_FLOOR` counts collected arms including skipped ones, so a file whose arms flip from passed to skipped (for example the lane no longer supplying the live-DB env) still prints OK at 0/0. Fix: a pinned `EXECUTED_FLOOR` (passed + failed, a few under measured) the gate fails below, with a self-test case and a contract-test ratchet in the existing idiom.

### SF-M2: MEDIUM: green skips remain in the fence file
`analytics-service/tests/test_compute_jobs_fencing.py`: the persistent-backlog precondition `pytest.skip` (about :2990) hides a missing precondition, and the supabase-py import skip (about :721) is not hard-failed in CI while the env skip beside it is. Fix both (fail in CI / fail on the precondition). The three static `@pytest.mark.skip` fence tests (about :1450, :1571, :2004) are a named roster in `test_live_db_reach_roster.py`, outside LANE-02 (fence RPC read timeouts); their re-enablement needs lane runs of tests that may fail, so they are booked at ship as a TODOS entry rather than fixed here, and their reason text is corrected so it does not claim shared-TEST contention.

### SF-M3: MEDIUM (data integrity): the migration neither repairs nor detects pre-existing infinite bans, and sanitize_user cannot heal them
An account erased before the migration keeps `banned_until = 'infinity'` (re-running erasure returns early). PROD held 0 such rows at the 2026-12-01 read-only check, and TEST is data-empty, so the repair is a no-op where measured, but the window between the read and the apply and every other database are unguarded. Fix: one idempotent `UPDATE auth.users SET banned_until = '9999-12-31 00:00:00+00'::timestamptz WHERE banned_until = 'infinity';` outside the function body (the function body stays as ruled).

### SFH LOW / INFO (recorded only, never fixed)
- non-timeout transport errors interpolated into `pytest.raises` assertion messages (fence file :1380-1389) can render a host; lane is loopback.
- self-verify positive regex matches anywhere in the stripped body (a `/* */` comment or literal); `ILIKE '%''infinity''%'` misses `'+infinity'`; inherited `LIKE` underscores; same shape in the pin's `bansFinite`.
- rollback verify only asserts the finite value is absent.
- P2 reads only `*.yml`, and a `npm run lint -- --cache` line slips past it (IN-04 family).
- dead per-arm null returns after the `beforeAll` throw (IN-09).

## Info (LOW / INFO, recorded only, never fixed)

### IN-01: LOW: stale comment says the helper "only pytest.skips"
**File:** `analytics-service/tests/test_compute_jobs_fencing.py:1275-1277`
**Issue:** The call-site comment still reads "and only pytest.skips on a genuine shared-DB timeout". The helper now fails. The fixture comment at `:752-757` also still describes the shared TEST project.

### IN-02: INFO: the contract test's non-vacuity proof never shows `checkEntry` failing
**File:** `src/__tests__/live-db-execution-ledger.contract.test.ts:130-146`
**Issue:** The synthetic proof shows that `checkEntry` accepts a good line and that `parseLedger` refuses a 3-field line. It never shows `checkEntry` refusing a bad line (unknown kind, wrong destination). Neuter F2 proves `parseLedger` only. The comment says "shown able to fail", which overstates it.

### IN-03: INFO: S0's `not.toContain("down")` cannot fail
**File:** `src/__tests__/sanitize-user-finite-ban.test.ts:131`
**Issue:** `candidates()` filters on `e.isFile()` and `.sql`, so a directory name can never appear in the list. The arm's real content is the `down` directory existence check.

### IN-04: LOW: the P2 workflow predicate only catches `eslint` and a cache flag on the same line
**File:** `src/__tests__/lint-gate-cache-free.test.ts:158-164`
**Issue:** `run: npm run lint -- --cache` (no `eslint` token) or a `\`-continued multi-line `run:` slips past. The `eslintcache` needle catches only the default cache-file name.

### IN-05: LOW: `DEFINITION_RE` resolves only `CREATE OR REPLACE FUNCTION`
**File:** `src/__tests__/sanitize-user-finite-ban.test.ts:47-48`
**Issue:** Two shapes would leave the pin reading `20261201150000` while the real latest body differs:

- a future plain `CREATE FUNCTION` after a DROP;
- a surgical `DO … EXECUTE replace(pg_get_functiondef(...))` patch. This repo has a precedent, the `20260620120000` shim cited in the function's own comment.

Three gates backstop it: S2's source-migration equality (only if the snapshot generator sees the patch), VAC-04, and the P916 live arm.

### IN-06: LOW: the SQL corpus still loads the superseded body as "the REAL sanitize_user"
**File:** `supabase/tests/test_compute_job_attempt_failures.sql:64`, `:105` (RED-UNDER-SETUP), `:1288-1309` (RED-UNDER-M edits target `20261124120700`)
**Issue:** The mutation lane exercises the predecessor body, not the shipped one. This is harmless now: the bodies differ only in the ban value, and no SQL gate asserts the ban. The convention the predecessor followed (append the new re-base to the setup list) was not followed here.

### IN-07: INFO: the wizard comment says the GRANT layer is the only refusal left
**File:** `src/__tests__/wizard-rpcs-live-db.test.ts:237-246`
**Issue:** "The refusal that remains is the GRANT layer" omits the body's role gate (`supabase/schema/functions/create_wizard_strategy.sql:44-48`, 42501 "caller role (%) may not write wizard drafts"). The arm correctly pins the GRANT message (neuter L3 proves it tells the two apart). Only the prose is incomplete.

### IN-08: INFO: necessity, already-defended-elsewhere / impossible-state: the helper's `TransportRetryExhausted` branch is unreachable from every call site
**File:** `analytics-service/tests/test_compute_jobs_fencing.py:792`
**Category:** necessity
**Issue:** All six call sites are `admin.rpc(...).execute()`. `rpc` taints the chain (`live_db_transport.py:361`), and a tainted chain's `execute` is returned raw (`:341-345`), never through `retry_transport`. So `TransportRetryExhausted` cannot arrive here. The plan required the branch, so this rests on judgment: keep it as future-proofing for a read-path caller, or drop it.

### IN-09: LOW: necessity, impossible-state guard: the per-arm null-guard returns are unreachable after the new `beforeAll` throw
**File:** `src/__tests__/wizard-rpcs-live-db.test.ts:186`, `:210`, `:250`, `:300`, `:366-374`, `:442`, `:484`, `:506`, `:577`
**Category:** necessity
**Issue:** Under `HAS_LIVE_DB`, `admin` is always set (`:103`), and `:113-120` throws unless all four users and clients exist. The `if (!admin || !ownerId …) return;` lines guard a state that can no longer occur, and the phase added `!admin` to several of them. Unlike WR-02 they are harmless, but each one is a green-return shape a reader has to re-prove dead.

### IN-10: INFO: stale prose names the infinite ban
**File:** `supabase/tests/test_strategy_shares_rls.sql:2541`, `:2600`, `:2630`, `:2706`; `supabase/migrations/20260827120000_strategy_shares_generation_model.sql:124`
**Issue:** These are comments and RAISE messages ("banned_until = infinity means they can never log in"). No assertion depends on them.

### IN-11: INFO: the same chaining leak exists outside the diff, in `TransportRetryExhausted` itself
**File:** `analytics-service/tests/live_db_transport.py:286` (pre-existing, not in scope)
**Issue:** `raise TransportRetryExhausted(...) from last_exc`. When an exhausted read-path retry propagates uncaught, pytest renders the `__cause__`, which is the original message T-164.9-05-01 withholds from the class's own `str()`. This is the same mechanism as WR-01, one layer down.

### IN-12: INFO: the backstop the finite-ban pin names has its own green return
**File:** `src/__tests__/sanitize-user-rpc.test.ts:285-291` (pre-existing, outside plan 04's edit scope)
**Issue:** `sanitize-user-finite-ban.test.ts:31-34` names the P916 arm as the behavioural backstop. That arm `return`s green when `signInWithPassword` fails. On the lane it signs in (measured in L1), so it is latent, the same class as WR-02.

---

_Reviewed: 2026-12-01_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 2

**Reviewed:** 2026-12-01, after one fixer round (`5f7c58181..HEAD`: `60d593d7b`, `201cf08e3`, `fc04868fd`, `66196b842`, `2f9427f5c`)
**Depth:** deep. Each fix diff was read, re-run where it runs without vitest, and checked against the CI gates that read the files it changed.
**Status:** issues_found (one HIGH, introduced by the SF-M3 fix)

Not run: vitest (node_modules here is a symlink into another checkout) and the lane. The amended migration has **not been replayed on any lane since `2f9427f5c`**. Run directly, at HEAD unless stated:

- `node scripts/live-db-execution-ledger.mjs --self-test`: 23 cases OK.
- `node scripts/extract-reference-inserts.mjs --audit`: **exit 1** at HEAD, OK at `66196b842`.
- `node scripts/lint-migration-data-dependence.mjs`: 0 NEW.
- `npx tsx scripts/dump-sql-functions.ts --check`: snapshot current.
- `npx tsx scripts/check-gdpr-export-coverage.ts`: OK.
- `node scripts/lint-sql-gates.mjs` and `node scripts/lint-app-guc.mjs`: exit 0.
- `node scripts/baseline-content-drift-check.mjs`: exit 1, the expected pre-re-dump `DRIFT sanitize_user/1`. See INFO below.

### Round-1 MEDIUM closure

| ID | Verdict | Evidence |
|---|---|---|
| WR-01 | **CLOSED** | `test_compute_jobs_fencing.py:794-804`: `pytest.fail` now runs after the `except` block. A non-timeout error still re-raises inside the handler. `last_type` is always bound when control reaches the fail. Both timeout unit arms (`:823-824`, `:869-870`) now assert `__context__ is None` and `__cause__ is None`. Under the round-1 shape `__context__` was the caught exception, so the new assertion is one that can fail. No call site (`:1290`, `:1392`, `:1413`, `:1450`, `:3151`, `:3221`) runs inside an enclosing `except`, so no outer exception can chain onto `Failed`. |
| WR-02 | **CLOSED** | `wizard-rpcs-live-db.test.ts:307-309`, `:383-385`, `:517-519`: the three `if (!categoryId) return;` lines now `throw new Error(NO_CATEGORY_MESSAGE)`. A thrown arm is a failed arm, which the ledger reports as NEW at `ENTRY_COUNT = 0`. |
| SF-M1 | **CLOSED** (ratchet half: LOW below) | `live-db-execution-ledger.mjs:165` sets `EXECUTED_FLOOR = 425`. `:447-454` adds the `EXECUTED FLOOR` problem after `executed` is computed (`:421`). `:392` adds `executedFloor` to the `GATE MISCONFIGURED` loop, and `main` (`:662`) passes it in. The self-test RED case (10 collected, 5 passed, 5 skipped) keeps `ARM_FLOOR` satisfied and requires the `EXECUTED FLOOR:` problem by prefix, so neutering the check turns the self-test red. The floor's margin was checked on main's own CI, not only the local run: run `46656068208`, job `frontend-live-db-lane`, printed `executed: 436 test(s) (429 passed, 7 failed), 81 skipped, 517 collected`, which matches the 249-04 lane figure the pin cites. |
| SF-M2 | **CLOSED** for (a) and (b). (c) was accepted as a booked TODOS entry and is not a finding. | (a) `:3006-3012`: the backlog precondition now calls `pytest.fail(..., pytrace=False)`. (b) `:720-725`: a missing supabase-py now fails when `CI=true`, mirroring the env arm. supabase-py is pinned in `requirements.txt:255`, so CI cannot hit that arm by accident. The three static-skip reasons no longer claim live shared-TEST contention. `test_live_db_reach_roster.py` keys on test names and carries its own reasons, so it pins none of the rewritten strings. Only the two `_need_supabase` local-dev skips (`:726`, `:735`) and the three booked static skips remain. |
| SF-M3 | **Substance CLOSED, but the fix reddens two blocking gates.** See HIGH-01. | `20261201150000_sanitize_user_finite_ban.sql:288-290`: the UPDATE sits after the function's closing `$$;` (`:282`) and before the `$verify$` block. The function statement is byte-identical to `66196b842` (extracted with `awk` and diffed). |

**SF-M3 safety checks, as asked:**

- **Role.** `sanitize_user` is `OWNER TO "postgres"` (`baseline.sql:10785`) and runs this same `UPDATE auth.users` on PROD as SECURITY DEFINER. That is evidence the migration role holds UPDATE on `auth.users`. It is an inference, not a measurement of this statement.
- **Triggers.** The repo defines exactly two triggers on `auth.users`, in either quoting form: `on_auth_user_created` (`AFTER INSERT`) and `on_auth_user_email_updated` (`AFTER UPDATE OF email`, `20261119120000:121-122`). A column-list trigger fires only when its column is in the SET list. `SET banned_until` therefore fires neither.
- **Idempotency.** After one run no row equals `'infinity'`, and a re-run matches 0 rows.
- **Locking.** A 0-match update takes no row locks.
- **Value.** It writes the same literal the function body writes.
- **Rollback.** The rollback states that the repair is not reversed. That is correct: writing `'infinity'` back would re-create the defect.

### HIGH

#### HIGH-01: the SF-M3 repair is a top-level `UPDATE auth.users`, which the reference-data audit refuses, so `sql-gate-lint` and the TEST restore both go red

**File:** `supabase/migrations/20261201150000_sanitize_user_finite_ban.sql:288-290`. Consumers: `.github/workflows/ci.yml:1509-1510` and `:1514-1528` (job `sql-gate-lint`), and `.github/workflows/test-restore-from-baseline.yml:682-683` and `:690-700`.

**What.** `node scripts/extract-reference-inserts.mjs --audit` exits 1 at HEAD:

```
extract-reference-inserts: REFUSED 20261201150000_sanitize_user_finite_ban.sql:288 [auth.users]: a top-level UPDATE of auth.users, which an INSERT entry replays, and C5 targets public only — no allowlist line can account for it ...
extract-reference-inserts audit C5 FAILED: 1 unaccounted C5 refusal(s) among the REFUSED lines above (the audit exits 1; it printed no census).
```

The same audit, run on a `git archive` of `66196b842` (the commit before the repair), prints `audit OK: 23 entr(ies) ...` and `C5 OK: ... 0 unaccounted` and exits 0. So the regression is this fix round's.

**Why it is HIGH.**

- `sql-gate-lint` is in the `frontend` aggregator's `needs:` and result loop, has no `if:`, and runs on every non-docs push. The PR cannot go green.
- The identical audit step in `test-restore-from-baseline.yml` would refuse every future TEST restore until it is fixed.
- No allowlist line can clear it. C5 `update:` and `decline:` lines are `public`-only by construction (`extract-reference-inserts.mjs:157-167`). The C3 `auth.users` exception is INSERT-only, because `auth.users` survives the restore's DROP and a replayed UPDATE would mutate live rows on shared TEST.

**Fix.** The extractor offers two ways out: "Move the change out of the migration's top level, or take it to review".

- **Recommended: move it out of the top level.** Wrap the repair in an anonymous block:

  ```sql
  DO $repair$
  BEGIN
    UPDATE auth.users
       SET banned_until = '9999-12-31 00:00:00+00'::timestamptz
     WHERE banned_until = 'infinity';
  END
  $repair$;
  ```

  I applied exactly this to a scratch copy of HEAD's `scripts/` and `supabase/migrations/`:
  - The audit printed `audit OK: 23 entr(ies), 20 file(s), 8 table(s), 24 statement(s)` and `C5 OK: ... 0 unaccounted`. That census is identical to `66196b842`'s.
  - `lint-migration-data-dependence` printed `438 anonymous block(s); 83 refusal(s), 83 allowlisted, 0 NEW`. The new block writes, reads nothing and raises nothing, so it is not a guard.
  - The anonymous-block count is not pinned anywhere (`grep` for `437` and `438` in the lint test, its baseline and `ci.yml` found nothing).
  - The function statement and `sanitize-user-finite-ban.test.ts`'s `functionBody` slice are unaffected, because that slice ends at the function's own closing tag.
  - Behaviour is identical. It also means a TEST restore never replays the repair, which is correct for a one-shot fix on a schema the restore does not drop.
- **The other option, "take it to review".** The only change a review could make is to the extractor's C5 rule, letting a non-`public` UPDATE through. That rule exists to protect shared TEST, so this is the wrong direction for a one-row backfill. Not recommended.

### MEDIUM

None. No other new MEDIUM+ defect was found in the five fix commits.

### LOW / INFO (recorded only, never fixed)

- **LOW (SF-M1 remainder): the contract-test ratchet round 1 asked for was not added.** The fixer's reason, in the doc comment at `live-db-execution-ledger.mjs:160-163`, is that the executed count is a run output and the contract test has no booted stack. That matches the `ARM_FLOOR` precedent. The consequence: as the corpus grows, the floor goes stale-low with nothing to flag it. The self-test red case closes the substance.
- **LOW: stale shared-TEST prose survives in the fence file.**
  - `:1288-1289` still says the helper "only pytest.skips on a genuine shared-DB timeout" (round-1 IN-01, unchanged).
  - The M-1133 comment at `:2957-2960` still describes "CONCURRENT CI runs" on "the shared test project".
  - The `admin` fixture comment at `:760-765` (CL10) still describes the shared project.
- **LOW: the M-1133 failure message misnames one cause.** When the test's own low row vanishes (`if not cur: break`, `:2976-2977`), both flags stay False. The new `pytest.fail` then reports "a persistent normal/high compute_jobs backlog never cleared". The failure is loud, but the message names the wrong cause.
- **LOW: the SF-M3 repair has no gate that can fail.** No text pin asserts that the repair statement exists, and the self-verify reads only the catalogue. A post-check that counts `auth.users` rows would be a data-reading guard, which the house lint refuses, so a text pin in `sanitize-user-finite-ban.test.ts` is the available option. Exposure today is nil: PROD held 0 such rows and TEST is data-empty.
- **INFO: whether the M-1133 arm passes on the lane is unmeasured.** The python job's pytest prints no skip reasons (`ci.yml:4869` has no `-rs`), so whether this arm passed or skipped before the fix is unknown. The `shared_test_db` xdist group serializes every live-DB module (`conftest.py:72-77`), so concurrent runs are no longer a cause. The only way the arm fails now is a due normal/high row that an earlier test left behind, which is a real defect rather than flake. Confirm the arm PASSED on the PR's first python run.
- **INFO: the `TransportRetryExhausted` pin's comment overstates it.** The comment at `:868` says the class's `from last_exc` cause "must not chain through". The fixture raises the class with no cause, so the `__cause__` assertion proves nothing about the class's own chain. The `__context__` assertion carries the proof.
- **INFO: the wizard throws the same message for two causes.** `pickCategoryId` returns null both for an empty table and for a query error (`wizard-rpcs-live-db.test.ts:166-171`). Both now throw "no discovery_categories row". The failure is loud, but the label can be wrong.
- **INFO: the generated snapshot's header refers to a statement it does not contain.** `supabase/schema/functions/sanitize_user.sql:13-16` says "One idempotent UPDATE below, outside the function body". The generated file carries only the function, because the generator copies the migration's header comment. `dump-sql-functions.ts --check` reports the snapshot current.
- **INFO: the `baseline-content-drift-check` DRIFT is the expected pre-re-dump drift, not this round's.** HEAD reports `DRIFT sanitize_user/1` (`snapshot=74620c9c…`), the same body hash round 1 verified as the VAC-04 pragma. The body did not change in this round, and the re-dump after the PROD apply clears it.
- **INFO: a stale CI comment.** The `frontend-live-db-lane` self-test step's comment (`ci.yml:992`) still says "Ten cases". The self-test now runs 23. This predates the round.

---

_Round 2 reviewed: 2026-12-01_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Round 2 fix (orchestrator, 2026-12-01)

- HIGH-01 fixed: the repair `UPDATE auth.users` in `20261201150000_sanitize_user_finite_ban.sql` is wrapped in a `DO $repair$ … $repair$;` block. Re-measured: `extract-reference-inserts audit C5 OK: … 0 unaccounted`; `lint-migration-data-dependence: … 438 anonymous block(s); … 0 NEW`; `SQL function snapshot is current (148 functions)`; `baseline-content-drift` still shows only the expected pre-re-dump `DRIFT sanitize_user/1`. The function body is unchanged. Not replayed on a local lane after the wrap; the PR's `sql-tests` / `frontend-live-db-lane` lanes replay it.

## Pre-merge migration gate (ROADMAP criterion 5)

- migration-reviewer on `20261201150000_sanitize_user_finite_ban.sql`, its rollback and snapshot: 0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW. Clean. Re-base on 20261124120700 confirmed (ban value + comments only); ACL unchanged (last grant 20260827130000); the repair DO block fires no `auth.users` trigger (only `on_auth_user_email_updated`, UPDATE OF email); VAC-04 `live` hash matches the pragma against origin/main.
- rls-policy-auditor on the same files plus the wizard grant invariant: 0 CRITICAL, 0 HIGH, 0 MEDIUM, 0 LOW. Clean. Leak scopes: none. The wizard test's `authenticated` refusal matches Migration B and the latest re-issue in 20261123180000.
