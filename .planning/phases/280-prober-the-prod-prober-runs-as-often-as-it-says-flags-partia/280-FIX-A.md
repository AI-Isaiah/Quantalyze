# Phase 280 review fixer round, topic A (prober code)

Fixed 2026-12-08. Two MEDIUMs, one commit each. `docs/runbooks/**`, `STATE.md` and `ROADMAP.md` untouched. `analytics-service/routers/match.py` is byte-identical to HEAD (every neuter restored by `cp` from `p280-fixA2/` and checked with `cmp`, exit 0).

## Commits

- `49cab8823` fix(280): WR-02 read failed for disabled and no_allocators too, so a mid-run kill-switch abort cannot hide failed allocators
- `3540ad940` fix(280): SFH-M1 record the trigger on the prober contact row and name a silent pg_cron dispatch prober-dispatch-silent

## WR-02 (cron-obs reads `failed` for all four healthy statuses)

`judgeCronObs` now calls `bodyFailed` for `ok`, `partial`, `disabled` and `no_allocators`: `failed > 0` is `cron-body-allocator-failed`, an unreadable count is `cron-body-unreadable`. Three comments corrected with a dated `CORRECTED 2026-12-08` note (header, `MATCH_BODY_HEALTHY` doc, the judge), the old text kept as lineage; `run.mjs`'s roster comment updated. IN-01 wording fixed in the same REMEDIES string ("one or more allocators failed ... a partial slice can carry any ratio, including all of them").

Self-test: new red fixture `body-allocator-failed-disabled.json` (red map row), the failed-count scenario gained `disabled` and `no_allocators` with `failed` 1 plus the bare `{"status":"disabled"}` and `{"status":"no_allocators"}` bodies as `cron-body-unreadable`; the healthy scenario's `disabled` body is now the real `_early_return` shape. `SELF_TEST_SCENARIOS` 138 -> 139, wiring pin moved in the same commit.

Decision note: the review's own suggestion kept an unreadable count green for `disabled`; the phase agent's decision (OPSA-05 "any failure") overrides that, so a bare `{"status":"disabled","disabled":true}` from a different endpoint is `cron-body-unreadable` here. `_early_return("disabled", ...)` on the cron endpoint carries the counters, so this does not affect a real tick.

### PROOF-01

Neuter: `scripts/prod-prober/arms/cron-obs.mjs` replaced by `git show HEAD:...` (the pre-fix judge, which reads `failed` for `ok` and `partial` only), backup of the fixed file in `p280-fixA2/cron-obs.fixed.mjs`. Command: `node scripts/prod-prober/run.mjs --self-test`.

RED (exit 1):
```
SELF-TEST FAIL: body-allocator-failed-disabled.json exits 1 (got 0)
SELF-TEST FAIL: disabled with failed 1 raises exactly one cron-body-allocator-failed (got nothing)
SELF-TEST FAIL: no_allocators with failed 1 raises exactly one cron-body-allocator-failed (got nothing)
SELF-TEST FAIL: disabled"… with no failed count raises exactly one cron-body-unreadable (got nothing)
SELF-TEST FAIL: no_alloca… with no failed count raises exactly one cron-body-unreadable (got nothing)
=== SELF-TEST FAILED ===
```
Restored with `cp`, `cmp` exit 0. GREEN: `=== SELF-TEST PASSED: 139/139 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===`.

Key-order pin on the mid-run return (`analytics-service/tests/test_match_router.py`, `_assert_failed_is_fourth_key(list(body))  # the mid-run kill-switch return`, already present from plan 02): neuter swapped `skipped` and `failed` in the `mid_run_kill_switch_state` return dict of `routers/match.py`. Command (from `analytics-service/`): `.venv/bin/python -m pytest tests/test_match_router.py -q -p no:cacheprovider -k kill_switch_flip_mid_run_does_not_write_cursor`.
RED: `FAILED tests/test_match_router.py::TestCronResponseShape::test_cron_batch_kill_switch_flip_mid_run_does_not_write_cursor` / `1 failed, 145 deselected`.
Restored, `cmp` exit 0. GREEN: `1 passed, 145 deselected`. No Python source changed, so no mypy run.

## SFH-M1 (a dead dispatch can no longer hide behind the `schedule:` fallback)

- `run.mjs`: the contact INSERT template gains `'trigger', '{{TRIGGER}}'`. `contactTrigger(env)` (pure, exported) chooses from the closed list `CONTACT_TRIGGER_TOKENS = pg_cron | schedule | workflow_dispatch | other`: `TRIGGER == "pg_cron"` first, else `GITHUB_EVENT_NAME` of `schedule` or `workflow_dispatch`, else `other`. No environment text reaches the SQL. `recordProberContact` takes `env`; the call site passes the run's `env` (production passes `process.env`). The workflow already passes `TRIGGER` on the probe step and Actions sets `GITHUB_EVENT_NAME`, so `prod-prober.yml` needed no env change.
- `cron-obs.mjs`: new step (6) `judgeDispatchSilent`, defect kind `prober-dispatch-silent` in the cron-obs arm. `dispatchArmed(manifestPath)` reads the committed manifest: ARMED only when it lists an ACTIVE `prod_prober_dispatch` job. Disarmed (today) issues no SQL and logs `cron-obs: prod_prober_dispatch check DISARMED ...`. Armed, it runs one counts-only SELECT over `public.cron_runs` (`cron_name = 'prod_prober'`, `metadata->>'trigger' = 'pg_cron'`, completed in the last 3 h) and fires below 2. A psql failure, an unparsable count or an unreadable manifest is one `measure-fail` naming the job (never zero, never silently disarmed).
- Rosters, all in the same commit: `DEFECT_KINDS`, the cron-obs entry's `kinds:`, red map (`dispatch-silent.json`), `KIND_ASSERTIONS`, `REMEDIES`, `EXPECTED_DEFECT_KINDS` (hand-sorted, between `mt5-terminal-error` and `pyapi06-absent-accepted`), `SELF_TEST_SCENARIOS` 139 -> 142 and its wiring pin. The cron-obs table entry runs against the new armed self-test manifest `fixtures/cron-obs/manifest-dispatch-armed.json` (`greenSeamCalls` 4 -> 5), so the healthy default (3 pg_cron contacts) is the armed-and-healthy green control; `dispatch-silent.json` is armed+silent RED; a hand scenario covers disarmed green (no query, logged), the boundary pair at 2 and 1, zero, and the three measure-fail routes; a second hand scenario covers the trigger vocabulary and byte-equality of the shipped INSERT.
- `prod-prober-wiring.test.ts`: a binding test ties `DISPATCH_CONTACT_CRON_NAME` to `PROD_PROBER_CRON_NAME`, `DISPATCH_TRIGGER` to `CONTACT_TRIGGER_TOKENS`, the contact INSERT's `'trigger'` key to the SELECT's `->>'trigger'` predicate, forbids a whole-`metadata` or `status` read, and ties `DISPATCH_JOB` to the runbook's `cron.schedule('prod_prober_dispatch'` line (read only).
- `.github/workflows/prod-prober.yml` header: dated `CORRECTED 2026-12-08` note after the sentences that called the 10 h 25 m watchdog the alarm for a dead dispatch; those sentences are kept as lineage. No other code comment made that claim (`grep` over the workflow, `scripts/prod-prober/**`, the dispatch migration and the dispatch wiring test).

### PROOF-01

Backups in `p280-fixA2/` (`cron-obs.sfh.mjs`, `run.sfh.mjs`, `wiring.sfh.ts`), each neuter restored with `cp` and `cmp` exit 0.

1. Neuter: `if (contacts < DISPATCH_MIN_CONTACTS)` -> `if (contacts < 0)` in `judgeDispatchSilent` (the check can never fire). Command: `node scripts/prod-prober/run.mjs --self-test`. RED (exit 1):
```
SELF-TEST FAIL: dispatch-silent.json exits 1 (got 0)
SELF-TEST FAIL: armed, one below the floor: exactly prober-dispatch-silent (got nothing)
=== SELF-TEST FAILED ===
```
2. Neuter: `dispatchArmed` returns `true` instead of reading the manifest (always armed). RED (exit 1):
```
SELF-TEST FAIL: the arm issued the TTL read, the fan-out read and the observer read, and skipped only the pg_net join (got 4)
SELF-TEST FAIL: disarmed: green, no defect (got exit 1, prober-dispatch-silent)
SELF-TEST FAIL: exactly three measure-fail defects, one per independent step (got 4: measure-fail, measure-fail, measure-fail, measure-fail)
=== SELF-TEST FAILED ===
```
3. Neuter: `if (e.TRIGGER === "pg_cron") return "other";` in `contactTrigger`. RED (exit 1):
```
SELF-TEST FAIL: contactTrigger({"TRIGGER":"pg_cron","GITHUB_EVENT_NAME":"workflow_dispatch"}) is pg_cron (got other)
SELF-TEST FAIL: a TRIGGER=pg_cron run writes the contact row with trigger pg_cron, byte-identical to the shipped statement (got INSERT INTO public.cron_runs (cron_name, started_at, completed_at, status, error, metadata) VALUES ('prod_prober', now(), now(), 'ok', NULL, jsonb_build_object('schema_version', 1, 'trigger', 'other')) RETURNING 1)
=== SELF-TEST FAILED ===
```
4. Neuter: `DISPATCH_SQL` predicate `c.metadata->>'trigger' = 'pg_cron'` -> `c.metadata->>'trigger' IS NOT NULL` (counts every trigger, the masking bug itself; the fixture runner cannot see SQL, so the vitest binding catches it). Command: `npx vitest run src/__tests__/prod-prober-wiring.test.ts`. RED:
```
FAIL ... DISPATCH_* is bound to the contact row the runner writes and to the job the runbook schedules
AssertionError: expected 'SELECT count(*) AS contacts\n  FROM p…' to contain 'c.metadata->>\'trigger\' = \'pg_cron\''
Tests  1 failed | 133 passed (134)
```

GREEN after restoring all four: `=== SELF-TEST PASSED: 142/142 scenarios, every arm's kinds fired on their own fixtures and nowhere else ===` and `npx vitest run src/__tests__/prod-prober-wiring.test.ts src/__tests__/prod-prober-incident.test.ts src/__tests__/prod-prober-dispatch-wiring.test.ts`: `Test Files 3 passed (3)`, `Tests 168 passed (168)`.

## For the runbook fixer and the phase agent

- The SC-1 measurement must count only `trigger = 'pg_cron'` contacts, matching this check (the other fixer's file).
- The armed check needs 2 completed `pg_cron` contacts in 3 h, so it fires during the first ~2 h after go-live, between the manifest re-capture and the second dispatch contact. The REMEDIES string says so; the runbook should tell the founder to expect it (or capture the manifest after the second dispatch).
- Contacts written before this change carry `metadata` with `schema_version` only, so they never count as `pg_cron` (correct: none were dispatched).
- Unrelated to this round: `src/__tests__/accounttruth-census.test.ts` (e) timed out at 5000 ms on the throwaway local PostgreSQL cluster test while the host was loaded; that test does not read any file touched here.
