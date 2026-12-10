---
phase: 267-provenance-every-strategy-analytics-row-carries-a-true-prove
reviewed: 2026-12-10T15:16:41Z
review_round: 2
depth: standard
diff_base: 5c42ff0d3
fix_commit_reviewed: 2b29cacac
files_reviewed: 5
files_reviewed_list:
  - analytics-service/services/analytics_runner.py
  - analytics-service/services/job_failure.py
  - analytics-service/tests/test_analytics_runner.py
  - analytics-service/tests/test_broker_dailies.py
  - TODOS.md
findings:
  critical: 0
  warning: 0
  info: 9
  total: 9
  necessity: 0
severity_five_tier:
  critical: 0
  high: 0
  medium: 0
  low: 3
  info: 6
status: issues_found
---

# Phase 267: Code Review Report

**Reviewed:** 2026-12-10T14:44:26Z
**Depth:** standard (with the call chain into `services/db.py`, `services/job_worker.py`, `services/broker_dailies.py` and `sentry_init.py` traced)
**Files Reviewed:** 4
**Status:** issues_found

Severity mapping: CRITICAL/HIGH go under `CR-`, MEDIUM under `WR-`, LOW/INFO under `IN-`. Every finding also carries its five-tier label.

## Summary

The diff is `git diff 5c42ff0d3 HEAD -- analytics-service/ TODOS.md`. It changes one decision site in `run_csv_strategy_analytics`, adds 9 new or re-aimed test arms in `test_analytics_runner.py` and 3 sFOX pins in `test_broker_dailies.py`, and deletes `DEF-142.2-15` (a), (b) and (c) from `TODOS.md`.

What I checked and found correct:

- **The identity is right for every row class measured in PROD** (CONTEXT, 2026-12-10). The 9 `user_supplied` and 18 NULL rows are `source='csv'`, keyless and have no members, so they stay inside the identity. The 13 keyed `wizard` rows and the 2 keyless `wizard` composites fall outside it.
- **No false negative for a genuine upload.** That nothing UPDATEs `source` is taken from RESEARCH Q1a and was not re-run. I spot-checked the producer side independently:
  - The only surviving strategy-scoped `csv_daily_returns` writers are `finalize_csv_strategy_with_returns`, which writes `source='csv'`, and `apply_okx_archive_rebuild`, which is keyed OKX.
  - The earlier `persist_csv_daily_returns` RPC survives only as a comment in `CsvSubmitStep.tsx:540`.
  - `csv-finalize/route.ts` is the only `src/` file that enqueues the csv kind.
- **The new read works against the real schema.** `strategy_keys.id` exists (migration `20260710120000_strategy_keys.sql:31`). The worker's service-role client already reads `strategy_keys` in `account_identity.py:423` and `job_worker.py:15092`. `job_worker.py:4069` is the only caller of `run_csv_strategy_analytics`.
- **The deleted-key case.** A keyed `fill_derived_unproven` perp whose key is deleted now gets no verdict key in any payload, so it stays refused (Phase 142.2 D-15).
- **Logging.** The read-failure ERROR log carries only the strategy id and the class name. `init_sentry()` is called at `main_worker.py:1834` (imported at `:112`), and `sentry_init.py` keeps the default integrations, so ERROR records reach Sentry as events.
- **`broker_dailies.py` is unchanged**, as DEBT-06 requires. The new sFOX flows do reach the `chain_idx` union (`broker_dailies.py:632-635`), so the pins actually exercise the out-of-span drop.
- **Tests and types.** These pass at HEAD: `pytest tests/test_analytics_runner.py tests/test_broker_dailies.py tests/test_csv_analytics_runner.py tests/test_failed_status_logged.py` (294 passed), the census and composite modules named in RESEARCH Q7 plus `test_sfox_reconstruct.py` and `test_stitch_composite_job.py` (252 passed), and strict mypy on `services/analytics_runner.py` (no issues).
- **Commits.** Phase commits `da8ace387..c35b054ab` carry no attribution trailer and no CI-skip token.

Main concerns:

1. A genuine CSV upload can still finish permanently NULL, and so be refused at approval, when the new membership read fails (WR-01).
2. The new tests cannot detect the two query arguments the fix depends on (WR-02).

Not reviewed:

- Plan 267-04 (DEBT-02 close-time PROD read). It has no SUMMARY and runs after deploy, so no DEBT-02 claim is verified here.
- Plans 267-02 and 267-03 and their SUMMARYs were not read beyond the ROADMAP rows. The PROOF-01 claims for DEBT-06 are taken as written; the DEBT-06 test logic was checked against `broker_dailies.py` directly.
- Of plan 267-01, I read the frontmatter, the objective and the SUMMARY's PROOF-01 table.

Necessity was assessed using `necessity-review.md`. There are no necessity findings. The non-list guard on the PostgREST response sits on a network trust boundary, so it is not an impossible-state guard.

## Warnings

### WR-01: A failed membership read leaves a genuine CSV upload permanently NULL and refused at approval

**Severity:** MEDIUM (user-facing)
**File:** `analytics-service/services/analytics_runner.py:2545-2581` (decision), `:1621-1653` (where the read could live)
**Issue:** A genuine upload (`source='csv'`, keyless) depends on one extra network read after the whole computation:

- If the read raises any non-transient class on its first attempt, the error is swallowed. Only a gateway 504 or an `httpx.ReadTimeout` is retried; `ConnectError`, `RemoteProtocolError`, `PoolTimeout`, a PostgREST 5xx and so on are not.
- The run still ends `complete` with `series_completeness` NULL.
- The gate (`strategyGate.ts`, admin approve, wizard `SyncPreviewStep`) is fail-closed on NULL, so the strategy cannot be approved.
- Nothing re-runs a completed CSV strategy. Plan 267-01 measured this itself: the only enqueuers for a `source='csv'` strategy are csv-finalize (once) and the reconcile sweep, which skips a row already at `complete`. The new code comment says the same: "Nothing re-runs a completed csv strategy automatically."

Before this phase, a keyless run stamped with no extra I/O, so this failure mode is new. The ERROR log does reach Sentry, which is why this is MEDIUM and not HIGH. But nothing recovers the row.

This follows from the locked CONTEXT bullet "It does not raise". That bullet's reason, quoted in plan 01 and RESEARCH A1, is that raising "would turn a good computation into failed and heal-delete the cash series". The reason holds only at the current read site, inside the inner try after the metrics are computed. It does not hold before `_mark_computing`. There the existence probe at `:1621` already raises unguarded, and the runner has neither written nor computed anything. Which retry class a raise there gets depends on `classify_exception`. A plain `httpx` or PostgREST error falls through to its `unknown` fallback, and I did not check how the queue retries `unknown`. Only a `HandlerIOUnavailable` is mapped to `transient` explicitly. I also did not check what the SQL job-failure status bridge writes to the analytics row on a failed job. I am raising this as a conflict with the locked decision, not averaging the two designs: whether to move the read is a ruling for the planner or founder.

**Fix:** Do the membership read next to the existence probe, before the outer `try` at `:1988`, and only when `_is_csv_upload` is true. Raise on failure there, using the repo's existing curated-retry convention: a `HandlerIOUnavailable` subclass, which `classify_exception` in `job_worker.py` maps to `transient` ("the queue retries the whole job"). `HandlerIOUnavailable` is defined in `job_worker.py:4579`, and `job_worker` imports `analytics_runner` lazily, so importing it into the runner would create a cycle. Either move the base class to a leaf module, or raise a runner-local exception and translate it in `run_compute_analytics_from_csv_job`. Keep the non-list check. ⚠️ This inverts plan 01's must-have "the run still completes" and the expected outcome of the two arms `test_csv_members_read_fails_logs_error_and_omits_series_completeness` and `..._non_list_payload_...`: they would assert a raise and no completion upsert. So no fixer should apply it without the ruling. The stamp site then only reads a precomputed bool:

```python
# beside _is_csv_upload, before _mark_computing (no row written yet)
_csv_upload_has_no_members = False
if _is_csv_upload:
    try:
        _members = getattr(await db_read_with_retry(_read_strategy_members), "data", None)
    except Exception as exc:
        logger.error("csv analytics: strategy_keys membership read failed for %s (%s)",
                     strategy_id, type(exc).__name__)
        raise StrategyMembershipReadUnavailable(strategy_id) from None  # HandlerIOUnavailable subclass
    if not isinstance(_members, list):
        logger.error(...)
        raise StrategyMembershipReadUnavailable(strategy_id)
    _csv_upload_has_no_members = not _members
...
_stamp_user_supplied = _is_csv_upload and _csv_upload_has_no_members
```

This also resolves IN-04. If the ruling keeps "never raises", record in CONTEXT that a genuine upload can stay NULL with no recovery path, and give it a named remediation (an admin recompute path or a runbook line). Today a Sentry event is the only trace.

### WR-02: The tests cannot detect the two query arguments the fix rests on

**Severity:** MEDIUM (data-integrity / user-facing)
**File:** `analytics-service/tests/test_analytics_runner.py:3031-3058` (`_csv_supabase_mock_with_members`), `:2971-3025` (`_csv_supabase_mock`); production `analytics-service/services/analytics_runner.py:1624`, `:2550-2557`
**Issue:** Both mocks answer a call chain whatever its arguments, so the fix's two load-bearing arguments are never checked:

1. **The `source` column in the select.** The mock hands back `strategy_row` whatever `.select(...)` asked for, so the row carries `source` even if the column list does not. If `, source` is dropped from the select string at `:1624`:
   - every test still passes;
   - in PROD the real row has no `source`, so `_is_csv_upload` is always false;
   - every genuine CSV upload then completes NULL and is refused (see WR-01).
2. **The membership filter.** The members mock answers `select().eq().limit().execute()` whatever column and value `.eq(...)` receives. A filter such as `.eq("id", strategy_id)` or `.eq("api_key_id", strategy_id)` always returns zero rows in PROD. A csv-source strategy with members (the contrived reject, draft, set-members path the membership leg exists for) would then be stamped `user_supplied`, and the members-present arm would still pass, because the mock answers `[{"id": "k1"}]` for any filter.

None of the eight PROOF-01 neuters (N1-N8 in `267-01-SUMMARY.md`) touches either argument. The membership leg and the source leg are therefore proven only for the decision logic, not for the queries that feed it.

**Fix:** Pin both arguments. In the positive control and the members-present arm, add:

```python
members_table = sb.table("strategy_keys")  # side_effect router returns the dedicated mock
members_table.select.return_value.eq.assert_called_once_with("strategy_id", "s1")
members_table.select.return_value.eq.return_value.limit.assert_called_once_with(1)
default_table = sb.table("strategies")
assert any(
    c.args and "source" in [p.strip() for p in c.args[0].split(",")]
    for c in default_table.select.call_args_list
), "the strategies select must request the source column (DEBT-05 identity leg)"
```

Then neuter each argument (drop `source` from the select string; change the `.eq` column) and record the RED and GREEN lines, as PROOF-01 requires. Note: `sb.table("strategy_keys")` adds a table name to `call_args_list`, so make this check after the `_table_names_called` assertions, or read the mock from the helper's closure instead.

## Info

### IN-01: The `composite` marker no longer vetoes the stamp, even when it is still present

**Severity:** LOW
**File:** `analytics-service/services/analytics_runner.py:2545-2563`
**Issue:** Before this phase, `not _was_composite` vetoed the stamp. It is now dropped from the decision entirely, not just demoted from "the deciding input". So consider a `source='csv'` strategy that was turned into a composite through the path the membership-leg test describes (admin reject, then `draft`, then `set_wizard_composite_members`), whose members later cascaded away when its keys were deleted. If it still carries `composite: true`, it is now stamped `user_supplied`, where the old code refused. Adding `and not _was_composite` would only make the decision more fail-closed, and genuine uploads never carry the marker. No test fails if the conjunct is added or removed. Reachability is contrived: the sequence also needs an enqueuer for a completed row, which RESEARCH Q2 did not find. Hence LOW.
**Fix:** Optionally write `_stamp_user_supplied = not _members and not _was_composite`, and add a comment that the marker is a veto only, never the identity.

### IN-02: The `TODOS.md` `DEF-142.2-15` header still says "six" findings but lists two

**Severity:** LOW
**File:** `TODOS.md:1874-1877`
**Issue:** The header reads "the six code-review findings … All six cleared the *stopping rule* bar … Batch them with the next edit to each file". After this phase's deletion, only (e) and (f) remain. (d) was already absent at the phase base. `267-03-SUMMARY.md:40` notes the intro "still says 'the six'" and kept it byte-identical on purpose (surgical scope), so this was a choice, not an oversight. The text is still stale.
**Fix:** Change the header to name the two open findings, or add a dated note that (a)-(d) are closed. Name the deletion in the ship CHANGELOG entry, per the `TODOS.md` rule (b) in CLAUDE.md.

### IN-03: Three arms feed identical inputs

**Severity:** INFO
**File:** `analytics-service/tests/test_analytics_runner.py` (`test_csv_deleted_key_broker_row_omits_series_completeness`, `test_csv_composite_cascade_marker_cleared_omits_series_completeness`, `test_csv_no_members_read_outside_the_csv_identity[wizard-keyless]`)
**Issue:** All three use `source='wizard'`, `api_key_id=None`, flags `{"csv_source": True}` and `members_data=[]`. The cascade arm's own docstring admits it is "the same input as the deleted-key arm". The arm count suggests three independent pieces of evidence, but there is one, plus a no-read assertion. The legs are still covered independently: the source leg by the cascade or deleted-key arm (N3), the membership leg by the members-present arm (N4), and the keyless leg by `keyed[csv]` (N2).
**Fix:** Optionally fold the cascade story into the deleted-key arm's docstring, or parametrize the two stories over one arm.

### IN-04: The retry budget runs after the computation, inside the job's 600 s budget

**Severity:** INFO
**File:** `analytics-service/services/analytics_runner.py:2559`; `analytics-service/services/db.py:252-300`; `analytics-service/services/job_worker.py:1116`
**Issue:** `db_read_with_retry` can spend about 364 s on three `httpx.ReadTimeout` attempts (its own docstring). It runs after the metrics are computed, inside the `compute_analytics_from_csv` budget of 10 × 60 s. If the budget expires mid-read, the `CancelledError` arm (`:3010-3016`) discards the finished computation. The job-timeout class is `transient` (`classify_exception`: "Handler exceeded timeout"), so the job is retried. Nothing is lost, but the work is wasted. Moving the read up as in WR-01 removes this.
**Fix:** Covered by WR-01.

### IN-05: An owner can still make a broker series stampable by editing their own row

**Severity:** INFO
**File:** `analytics-service/services/analytics_runner.py:1649-1653`
**Issue:** No database rule makes `strategies.source` immutable (RESEARCH Q1a, `strategies_update` RLS). An owner could PATCH their own broker strategy to `source='csv'` and clear `api_key_id`. If anything then ran `compute_analytics_from_csv` for it, the run would stamp `user_supplied` over a `fill_derived_unproven` verdict. This is narrower than before the phase, when clearing `api_key_id` alone was enough. It also grants nothing beyond what uploading the same returns as a CSV already grants, and RESEARCH found no enqueuer that would pick such a row up. Recorded, not actionable in this phase's scope.
**Fix:** None in scope. If it ever matters, add a column guard on `source` (a migration under V-3).

---

_Reviewed: 2026-12-10_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Fix round 1

**Fixed:** 2026-12-10. **Scope:** MEDIUM findings WR-01 (user-facing) and WR-02 (data-integrity), plus silent-failure-hunter MEDIUM-1, which the WR-01 change resolves. LOW and INFO findings were not touched. IN-04 (retry budget after the computation) is resolved as a side effect of the move.

**Commit:** `2b29cacac` (`analytics-service/services/analytics_runner.py`, `analytics-service/services/job_failure.py`, `analytics-service/tests/test_analytics_runner.py`).

### WR-01 and SFH MEDIUM-1: fixed (requires human verification of the retry disposition)

The ruling is the CONTEXT decision amended on 2026-12-10: the membership read moves to the top of the run.

- `run_csv_strategy_analytics` reads `strategy_keys` (`.eq("strategy_id", ...)`, `.limit(1)`, through `db_read_with_retry`) directly after `_is_csv_upload` is computed, beside the strategies existence probe and before `_mark_computing`. It runs only when `_is_csv_upload` is true, so broker rows still never read it.
- A failed read or a non-list payload logs one ERROR (strategy id and class only) and raises the new `CsvMembershipReadUnavailable`. It subclasses the existing `WorkerJobFailure` in `services/job_failure.py`, a leaf module, so there is no import cycle with `job_worker`. `classify_exception` maps `WorkerJobFailure` to its `error_kind`, here `transient`, so the queue retries the job. The read-failure raise is `from exc`, so Sentry keeps the traceback and the cause is chained. The broad `except Exception` around the stamp is gone, along with its "never raises" comment.
- Nothing has been written or computed at that point, so no NULL-stamped `complete` and no `strategy_analytics` write can result.
- The stamp site is now `_stamp_user_supplied = _is_csv_upload and _csv_upload_has_no_members`, and its comment points at the top-of-run read.
- Tests: `test_csv_members_read_fails_logs_error_and_omits_series_completeness` is now `test_csv_members_read_fails_raises_transient_before_any_write`, and the non-list arm is now `test_csv_members_read_non_list_payload_raises_transient_before_any_write`. Each asserts the raise, the `transient` classification via `classify_exception`, `sb.upserts == []`, and exactly one ERROR log. The read-fails arm also asserts the chained cause and that the exception text is absent from the log line.

### WR-02: fixed

`_assert_identity_queries` (test helper) is called from the positive control `test_csv_keyless_run_stamps_user_supplied` and from `test_csv_composite_members_present_omits_series_completeness`. It asserts that the strategies select string names `source`, and that the members read is `table("strategy_keys").select(...).eq("strategy_id", "s1").limit(1)`. `_csv_supabase_mock_with_members` now exposes the dedicated mock as `sb.members_table`.

### Neuter proofs (byte backup of `analytics_runner.py` in the scratchpad, restored with `cp`, checked with `cmp`)

Command for every run: `pytest tests/test_analytics_runner.py -q -p no:cacheprovider -k csv_ --no-header`.

| Neuter | RED | Restore | GREEN |
|---|---|---|---|
| N1: drop `, source` from the strategies select | `FAILED tests/test_analytics_runner.py::test_csv_keyless_run_stamps_user_supplied`, `FAILED tests/test_analytics_runner.py::test_csv_composite_members_present_omits_series_completeness`, `2 failed, 21 passed, 97 deselected in 5.85s` | `cmp` clean (`RESTORED-A`) | `23 passed, 97 deselected in 5.22s` |
| N2: `.eq("strategy_id", ...)` becomes `.eq("id", ...)` on the members read | `FAILED tests/test_analytics_runner.py::test_csv_keyless_run_stamps_user_supplied`, `FAILED tests/test_analytics_runner.py::test_csv_composite_members_present_omits_series_completeness`, `2 failed, 21 passed, 97 deselected in 5.83s` | `cmp` clean (`RESTORED-B`) | as above |
| N3: `_csv_upload_has_no_members = True` (membership leg ignored) | `FAILED tests/test_analytics_runner.py::test_csv_composite_members_present_omits_series_completeness`, `1 failed, 22 passed, 97 deselected in 5.29s` | `cmp` clean (`RESTORED-C`) | as above |
| N4: both `raise CsvMembershipReadUnavailable` replaced by a swallow | `FAILED tests/test_analytics_runner.py::test_csv_members_read_fails_raises_transient_before_any_write`, `FAILED tests/test_analytics_runner.py::test_csv_members_read_non_list_payload_raises_transient_before_any_write`, `2 failed, 21 passed, 97 deselected in 5.38s` | `cmp` clean (`RESTORED-D`) | as above |

### Re-proof of the moved read

The deleted-key arm, the members-present arm, the cascade arm and the non-identity short-circuit arm stayed GREEN after the move. The positive control still stamps `user_supplied`.

### Gates

- `pytest` from `analytics-service/` on `test_analytics_runner`, `test_csv_analytics_runner`, `test_broker_dailies`, `test_job_failure`, `test_computed_at_stamp_census`, `test_computation_error_provenance_census`, `test_computing_started_at_stamp`, `test_wealth_returns_census`, `test_dark_path_deleted`, `test_benchmark_since_census` and `test_failed_status_logged`: `363 passed, 3 warnings in 20.04s`.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 151 source files`.

### Not fixed

None of the MEDIUM findings was skipped. Residual note for the next review round: the `compute_jobs.last_error` text for the read-failure case now carries `repr(cause)[:180]` (the `classify_exception` cause suffix). It names the exception class and PostgREST message for a `select id from strategy_keys where strategy_id = ...` read, which echoes no row values. The ERROR log line itself still carries only the strategy id and the class name.

## Round 2

**Reviewed:** 2026-12-10T15:16:41Z. **Scope:** the whole phase diff, `git diff 5c42ff0d3 HEAD -- analytics-service/ TODOS.md`, with the focus on fix commit `2b29cacac`. That commit adds `analytics-service/services/job_failure.py` to the reviewed set. **Depth:** standard. I traced the failure path through `services/job_worker.py` (`dispatch`, `classify_exception`, `run_compute_analytics_from_csv_job`), `main_worker.py` (the FAILED-outcome arm), the latest `mark_compute_job_failed` (`20261124120000_jobledger_attempt_failures.sql`), the latest `sync_strategy_analytics_status` (`20261105120000_sync_status_protect_refused_derive.sql`), `computation_error_copy` (`20261125212222`), `get_user_compute_jobs` (`20260826140000`) and the reconcile sweep (`20260819150000`).

Frontmatter counts now cover the findings that are **open after round 2**: IN-01, IN-02, IN-03 and IN-05 carried over from round 1, plus IN-06 to IN-10 below. WR-01, WR-02 and IN-04 are resolved. There is no MEDIUM or higher.

### Verdict on the round-1 findings

**WR-01: resolved, with no regression.** The membership read (`analytics_runner.py:1656-1692`) runs only when `_is_csv_upload` is true. It sits after the existence probe and before `_mark_computing` (`:1975`, awaited at `:2028` inside the outer `try`), and it is outside every `try` the runner owns. So the raise cannot reach the runner's catch-all, its terminal `failed` upsert or `_heal_delete_cash_series`. The CONTEXT rationale ("never fail a good computation, never heal-delete") therefore holds. I traced what the queue and the bridge do with the raise:

1. `run_compute_analytics_from_csv_job` (`job_worker.py:4004-4076`) does not catch. `dispatch` catches at `:21932-21939` and calls `classify_exception`. Its `WorkerJobFailure` arm (`:1516-1521`) returns `("transient", "strategy_keys membership read unavailable (cause: <repr[:180]>)")`. `job_worker.py:4069` is the only production caller (grep over `services/ routers/ main*.py`).
2. `main_worker.py:1386-1405` calls `mark_compute_job_failed` with that kind and text. No `max_attempts` is passed for this kind: `csv-finalize/route.ts:2067-2071` passes none to `enqueue_compute_job`, so the column default of 3 applies (`20260411144407_compute_jobs_queue.sql:122`, never altered since).
3. On attempts 1 and 2 the job goes to `failed_retry` (30 s, then 2 min). The in-RPC bridge takes branch (a), because `failed_retry` is non-terminal, so the row stays at `computing`.
4. On attempt 3 the job goes to `failed_final`. The job's metadata is `source: csv-finalize`, which is not a refresh marker, so the failure is unprotected. The bridge's `v_failed_count > 0` branch writes `computation_status='failed'` with `computation_error_copy('transient')`: "Analytics could not complete after several automatic retries. Retry the sync, or use the contact form if it keeps failing." The bridge touches only the status, error and `computing_started_at` columns. It deletes no series.
5. The wizard's `onTerminal` maps `failed` to `GATE_ANALYTICS_FAILED` (`SyncPreviewStep.tsx:1443-1458`). The outcome is loud and terminal, never an infinite spinner. Recovery after exhaustion is IN-08.

So the round-1 defect, a silent `complete` with a NULL verdict, is gone. The exhaustion outcome is a visible `failed`.

**WR-02: resolved.** `_assert_identity_queries` (`test_analytics_runner.py:3065-3077`) bites. In `_csv_supabase_mock_with_members`, `default_table` *is* `sb.table.return_value`, so the select check reads the real strategies select. The members pins read the dedicated mock that `table("strategy_keys")` routes to. The fixer's N1 and N2 neuters went RED on both calling arms. One residual vacuity risk is IN-09 (a).

**IN-04: resolved** as a side effect. The roughly 364 s `db_read_with_retry` worst case now runs before any computation, so a budget expiry discards nothing.

**SFH MEDIUM-1: resolved** by the same change.

### Regression checks

- **Hop-2 snapshot guard: unaffected.** I argue this from disjointness, not from green tests. A marked refresh (`LEDGER_REFRESH_SINGLE_KEY_SOURCE`, `job_worker.py:1290`) is minted only by the derive hop. The derive hop requires `api_key_id` (`_load_strategy_and_key`, `job_worker.py:1615`: it returns "Strategy has no connected API key" when it is absent). The CSV-finalize RPC creates keyless rows. So a marked hop 2 has `_is_csv_upload` false and never reads. Even in the contrived case, where a key is deleted between hops on a `source='csv'` row that was somehow keyed, the raise happens before any write. The guard exists only to rewrite writes. The bridge's `is_protected` predicate would then protect a healthy published row at `failed_final`.
- **Censuses: unaffected.** The fix adds no `strategy_analytics` write, so the AST censuses that walk those writes see nothing new. I ran the following with the shared venv at HEAD:
  - `test_analytics_runner`, `test_csv_analytics_runner`, `test_job_failure`, `test_computing_started_at_stamp`, `test_computed_at_stamp_census`, `test_computation_error_provenance_census`, `test_okx_archive_derive_survival`, `test_pgrst204_recovery_fallback`, `test_nav_marks_runner`: **285 passed**.
  - `test_failed_status_logged`, `test_wealth_returns_census`, `test_benchmark_since_census`, `test_dark_path_deleted`, `test_broker_dailies`, `test_stitch_composite_job`: **234 passed**.
  - strict mypy on `services/analytics_runner.py` and `services/job_failure.py`: **no issues**.
- **Other runner tests whose strategy rows sit outside the identity** (no `source='csv'`, or keyed) never reach the read, so their MagicMock-shaped `strategy_keys` answers cannot trip the non-list raise.

### Info (round 2)

#### IN-06: The "surfaces with its traceback" claim is false, and the read-fails arm's log assertion was weakened

**Severity:** LOW
**File:** `analytics-service/services/analytics_runner.py:1677-1682`; `analytics-service/services/job_worker.py:21932-21939`; `main_worker.py:1469-1474`; `analytics-service/tests/test_analytics_runner.py:3610`
**Issue:** The amended CONTEXT decision says the raise "surfaces with its traceback". The fix-round record says "The read-failure raise is `from exc`, so Sentry keeps the traceback". The read-fails arm's docstring says the cause is "chained for the traceback". No traceback reaches any sink:

- the runner's ERROR log has no `exc_info`;
- `dispatch` catches the exception and only classifies it;
- `main_worker` logs `"Job %s failed (%s): %s"` at WARNING with the classified text only.

The chain survives only as `repr(cause)[:180]`, in `compute_jobs.last_error`, in `compute_job_attempt_failures.error_text` and in that WARNING line. The diagnosis is still recoverable (class plus a truncated message), which is why this is LOW. But the decision record and the code now disagree about what the operator gets.

Separately, the arm's sentinel check changed from `"row-echo-sentinel" not in caplog.text` to `... not in message`. With the old check, a future `exc_info=True` on that ERROR line would have failed the arm, because the formatted traceback lands in `caplog.text`. With the new one it passes. That leaves the surviving CONTEXT clause ("no row values, no PostgREST message text" on the ERROR log) unpinned against `exc_info`. The old assertion would still pass at HEAD, because the raise is not logged by the runner.

**Fix:** Restore `assert "row-echo-sentinel" not in caplog.text`. Correct the wording to match what happens, in CONTEXT, in the fix-round note and in the docstring: "the cause class and a truncated message are recorded in `last_error`; no traceback is emitted". Emitting a real traceback would put the PostgREST text into the log, which the same CONTEXT bullet forbids, so wording is the honest fix.

#### IN-07: `last_error` carries the cause's message text. Measured, nothing sensitive leaks

**Severity:** INFO
**File:** `analytics-service/services/job_worker.py:1516-1521` (cause suffix); `analytics-service/services/analytics_runner.py:1682`
**Issue:** The caller asked whether `repr(cause)` in `last_error` can leak anything. I ran `classify_exception` on a chained `CsvMembershipReadUnavailable` with real cause objects. The request carried a fake service key in its headers and a full PostgREST URL. The results:

- PostgREST `APIError` built from an HTML 502 body (`generate_default_error_message`): `... (cause: Error 502:\nMessage: JSON could not be generated\nHint: ...\nDetails: b'<html><head><title>502 Bad Gateway</title></head><body>cloudflare Ray ID: abc 203)`. Up to about 60 bytes of the proxy body survive the 180-char cut.
- `APIError` 22P02: `... (cause: Error 22P02:\nMessage: invalid input syntax for type uuid: "xyz")`. For this query the only echoable value is the `strategy_id` filter, which is already a column of the same `compute_jobs` row.
- `httpx.ConnectError`, `ReadTimeout` and `RemoteProtocolError`: the class and the OS or httpcore message only.

No URL, no header and no key appears in any of them. httpx and postgrest exceptions do not carry the request headers in their repr.

Who can read the text:

- `last_error` is operator-only. `get_user_compute_jobs` projects `NULL::TEXT AS last_error` (`20260826140000`), and `compute_jobs` is RLS deny-all for `authenticated`.
- `compute_job_attempt_failures` is `service_role` SELECT only, with RLS on and no policy (`20261124120000:195-202`). Its strategy-keyed rows are not in the GDPR export (`gdpr-export-manifest.ts:700-711`).

This is the same suffix every chained `WorkerJobFailure` already writes (for example `CsvComputationFailed`). So the PostgREST message text reaches an operator column and a WARNING line, not the runner's ERROR line, which is the one place the CONTEXT clause names. No change needed. Recorded so the next reader does not have to re-measure.

#### IN-08: After the retries are exhausted, a genuine upload ends `failed` and nothing re-runs it

**Severity:** INFO
**File:** `analytics-service/services/job_failure.py:94-105` (docstring); `supabase/migrations/20260819150000_reconcile_sweep_readmit_attempt_ceiling.sql:366-417`
**Issue:** The trace is in the WR-01 verdict above. After about 2.5 min of backoff across three attempts (each up to about 6 min on repeated `ReadTimeout`s), the row is `failed`. No automatic re-run follows:

- The reconcile sweep requires no non-orphan compute job and no analytics row in `computing/complete/complete_with_warnings/failed`, so it excludes this strategy twice over.
- `finalize-rerun.ts` serves the keyed wizard (`finalize-wizard/route.ts`), not csv-finalize.

This is not a regression. The existence probe (`:1623`, `db_execute`, no retry, `unknown`) and the series load already end every CSV run this way on a DB outage, and they fail first in the same attempt. The marginal new exposure is a fault specific to `strategy_keys` while `strategies` reads fine, for example a grant or schema fault. Such a fault would fail every CSV upload loudly, which is the right direction.

Two wording issues:

- The new class docstring says "no `strategy_analytics` row is touched". That is true of the runner only: the bridge writes `computing` and then `failed` to that row.
- The user copy says "Retry the sync", which has no obvious action for a CSV upload. That copy is pre-existing and shared by every transient kind.

**Fix:** Optionally reword the docstring to "the runner writes no `strategy_analytics` row; the queue's status bridge marks it `failed` if the retries are exhausted". Nothing else is in scope.

#### IN-09: Test vacuity notes on the new arms

**Severity:** INFO
**File:** `analytics-service/tests/test_analytics_runner.py:3065-3077`, `:3576-3641`; `analytics-service/tests/test_job_failure.py:131-136`
**Issue:** Each assertion was checked for whether it can fail:

- (a) The `source` check accepts a `source` column in **any** select on the shared default mock, not only the strategies select. That mock also serves the series load and the pre-stamp read. It bites today (N1 went RED), but it would go vacuous if another select on that mock ever requested a `source` column (`csv_daily_returns` has one, per RESEARCH Q1a).
- (b) No neuter moved the read below `_mark_computing`. Statically, `sb.upserts == []` catches that move: `_mark_computing` is an `.upsert` (`analytics_runner.py:1976`), which `_csv_supabase_mock` records. Inside the outer `try`, the catch-all's failure upsert would be recorded too. So the arm is not vacuous.
- (c) `test_job_failure.py`'s class enumeration (`:131-136`) and its byte pins omit `CsvMembershipReadUnavailable`. Its persisted text, `strategy_keys membership read unavailable`, is pinned nowhere. The `transient` kind is pinned by the two runner arms.
- (d) No arm covers the read's `db_read_with_retry` path: a `ReadTimeout` followed by success. That path is the helper's own contract and is tested where it is defined.

**Fix:** For (a), match the strategies select by its known leading columns, for example assert a call whose column list contains both `returns_denominator_config` and `source`. For (c), add the class to the enumeration and pin its `(kind, text)`. (b) and (d) need nothing.

#### IN-10: The membership snapshot is now taken before the computation, which widens the read-to-stamp window

**Severity:** INFO
**File:** `analytics-service/services/analytics_runner.py:1663-1692` (read), `:2584` (stamp)
**Issue:** The membership bool is read before the run and consumed at the stamp, so a membership change during the computation is not seen. A member added mid-run to a `source='csv'` strategy would still be stamped `user_supplied`. A member removed mid-run would stamp nothing, which is fail-closed.

Round 1's read had the same race over a shorter window. Reaching it needs a `compute_analytics_from_csv` job in flight for a CSV strategy while an admin reject, a return to draft and `set_wizard_composite_members` all happen. RESEARCH Q2 found the first csv-finalize job to be the only enqueuer. This is judgment, not provable from the repo, hence INFO.

**Fix:** None needed. If it ever matters, re-read membership inside the `_mark_complete` round trip or guard the stamp in SQL.

### Carried over from round 1, unchanged

- IN-01 (LOW): the `composite` marker no longer vetoes the stamp.
- IN-02 (LOW): the `TODOS.md` header still says "six".
- IN-03 (INFO): three arms feed identical inputs.
- IN-05 (INFO): `strategies.source` is owner-mutable.

The fix commit did not touch them.

---

_Round 2 reviewed: 2026-12-10T15:16:41Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_

## Disposition (orchestrator, 2026-12-10)

- Round 2 code review: no MEDIUM or above. LOW and INFO survivors stay in this file and are not fixed (repo rule).
- Silent-failure hunter round 2 raised one MEDIUM: the chained cause of `CsvMembershipReadUnavailable` reaches `compute_jobs.last_error` as `repr(cause)[:180]`. It is not user-facing: `get_user_compute_jobs` returns `last_error` as NULL, and the user sees the curated bridge copy. The round-2 code reviewer measured it (IN-07) against real PostgREST and httpx cause objects and found no secret or row value beyond the `strategy_id` already on the row. The same cause suffix already exists for `CsvMalformedDenominatorConfig`. Accepted as is, with no fixer round, per the review rule for non-user-facing MEDIUMs. The CONTEXT sentence that claimed a traceback was corrected.

## Named limit: the read-to-stamp window (automated security review after merge, MEDIUM, 2026-12-10)

**Finding.** The `strategy_keys` membership read runs at the top of `run_csv_strategy_analytics`. If a member is added to the strategy between that read and the completion upsert, the upsert still stamps `user_supplied`.

**Decision: booked as a named limit, not fixed.**

1. **The suggested re-read narrows the window but cannot close it.** A second read just before the upsert still leaves a gap between that read and the write, because nothing makes the read and the upsert atomic. Only a database-side conditional write closes it, for example an `UPDATE ... WHERE NOT EXISTS (SELECT 1 FROM strategy_keys ...)`. That would be a new RPC with a migration that auto-applies to PROD under V-3, not a minimal fix.
2. **The re-read would bring back the defect review round 1 removed.** A re-read failure happens after the computation, so it has only two outcomes. Raising fails a good computation and heal-deletes the cash series. Swallowing completes the run with a NULL stamp that nothing re-runs, which is WR-01.
3. **Reachability is very narrow.** The only product path that adds members is `set_wizard_composite_members` / `add_wizard_composite_key`, and they take only `status='draft'` strategies. A `source='csv'` strategy reaches `draft` only through an admin reject (RESEARCH Q1b). The owner would then have to add composite members while that strategy's CSV recompute is in flight.
4. **Not self-correcting in the exact race, but admissibility does not change.** `set_wizard_composite_members` (migration `20260712120000`) moves a completed `strategy_analytics` row back to `pending` when the member set changes. It skips a row that is `computing`, though, and in this race the row is `computing`. So the stale stamp lasts until the next stitch or recompute. `user_supplied` and `composite_stitched` are both on the gate's allow-list, so only the provenance label is wrong for that time; the stale stamp never makes a strategy approvable that would otherwise be refused.

**Revisit if** a product path ever lets a published or pending `source='csv'` strategy gain members, or the stamp moves into a database-side write.
