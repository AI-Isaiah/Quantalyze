---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
plan: 02
subsystem: analytics-service / okx archive fills chain and job
tags: [okx, quarter-walk, spend-guard, VROB-01, proof-01]
requires: [272-01]
provides:
  - "an OKX history of more than four archive quarters completes across successive chained reads, one step per account per UTC day"
  - "a per-account per-UTC-day spend guard on every chained archive enqueue"
  - "the chained enqueue names the account's lowest-id connected OKX key, so concurrent sibling-key syncs collapse into one job"
affects: [272-03, 272-05]
key-files:
  created:
    - analytics-service/tests/test_okx_archive_fills_walk.py
  modified:
    - analytics-service/services/okx_archive_fills_chain.py
    - analytics-service/services/okx_archive_fills.py
    - analytics-service/tests/test_okx_archive_fills_chain.py
    - analytics-service/tests/test_okx_archive_fills_job.py
    - analytics-service/tests/test_okx_archive_fills_apply.py
    - docs/runbooks/okxarchivefills-backfill.md
    - docs/runbooks/README.md
key-decisions:
  - "ONE cursor selector, walk_cursor, in the chain module; the job's _prepare calls it over rows read by the same recent_fills_apply_rows query, so chain and job cannot disagree"
  - "No migration, no new job kind, enqueue payload still exactly {mode: fills_apply}, CHAIN_VERDICTS still eight members"
  - "Spend guard reads updated_at (not created_at) of every archive job of the account in a 14-day window and holds on in-flight, updated-today, or unparseable"
requirements: [VROB-01]
status: complete
commits: 3
plan_head_before: 865ffaa1a92a014412748028cf734140a1ccd828
plan_head_after: 4425ab02c9ac970329ddebbbb8ce89381cb5e282
actuals:
  tokens: 22000
  tasks: 3
  commits: 3
---

# Phase 272 Plan 02: the OKX archive quarter walk Summary

A strategy whose history needs more than four archive quarters now completes on its own: a done, applied, derived-mode `fills_apply` read that left quarters in `info.over_cap_quarters` makes the next UTC day's chained read take exactly those quarters, under a per-account per-UTC-day spend guard that keeps a day's chained spend at one job's applies.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 (tracer) | ab6200861 | feat(272-02): OKX archive reads walk older quarters, one step per account per UTC day |
| 2 | 6fa03ad45 | test(272-02): pin the chain's walk, spend guard and canonical enqueue key arm by arm |
| 3 | 4425ab02c | docs(272-02): pin the job's walk plan and result block, retire the quarter-cap known gap |

`commits: 3` above is the measured count of production commits (`git rev-list --count` from the recorded base); this SUMMARY is committed after it. No commit touches `analytics-service/tests/_okx_archive_fills_fakes.py`, `analytics-service/services/okx_archive_job.py` or `analytics-service/services/job_worker.py` (checked with `git show --stat` on each).

## What changed

- Chain (`okx_archive_fills_chain.py`): `recent_fills_apply_rows`, `walk_remaining`, `walk_cursor`, `_spend_guard_holds`, `_key_reads_connected`. `_chain` order: spend guard first (`spend_guard` hold, INFO log, verdict `cooldown`); no counting row enqueues a fresh read; otherwise enqueue only when every counting row is `done` and `walk_cursor` over the same rows is not None, else `walk_not_due` and `cooldown`. The enqueue names the account's lowest-id connected OKX key (the syncing key only when no key reads connected).
- Job (`okx_archive_fills.py`): `plan_fill_quarters(remaining=)`, `WALK_STATES`, `_discover_targets` returns the account key ids, `_prepare` reads the cursor in-claim (derived mode only) and seeds `info.walk`. A finished cursor reaches the existing `nothing_to_read` exit (no key decrypted, no OKX call).
- Measured W13: the largest result block (four quarters, two targets, over-cap and before-anchor spans, `fills_apply`, with `info.walk`) is 4227 octets, 3965 under the 8192-octet metadata bound (the arm requires at least 1024 octets of headroom).
- Docs: the fills module docstring and the cap comments no longer call the quarter cap an open gap; runbook sections 1, 2, 9 and 14 and the runbook index row describe the walk, the spend guard, the operator effects and the four known limits.

## PROOF-01 transcripts

All pytest commands run from `analytics-service`. Chain-module neuters used a byte backup (`cp`) of `services/okx_archive_fills_chain.py` in the session scratchpad; Task 3 neuters used one of `services/okx_archive_fills.py`. Each neuter was applied by an exact-match replace script (each replacement must match once), then `cp` back, then `cmp` (nothing printed, `cmp exit 0`).

### W-R1 - tracer arm RED on the unmodified services

Command: `.venv/bin/python -m pytest tests/test_okx_archive_fills_walk.py -q -p no:cacheprovider`

```
E       KeyError: 'walk'
tests/test_okx_archive_fills_walk.py:192: KeyError
1 failed in 5.19s
```

Line 192 is `assert step1["info"]["walk"] == "fresh"`: every earlier step-1 assertion (enqueued literal payload, four quarters read, `over_cap_quarters == ["2025-Q3"]`, outcome `applied`) passed on the old code, so the world is real and the walk key simply did not exist.

### W-R2 - W18 RED on Task 1's code (enqueues on the syncing key)

Command: `.venv/bin/python -m pytest tests/test_okx_archive_fills_chain.py -q -p no:cacheprovider -k "W18 or W19 or W20"`

```
E       AssertionError: assert ['key-1', 'key-2'] == ['key-1', 'key-1']
E         At index 1 diff: 'key-2' != 'key-1'
E       AssertionError: assert ['key-1', 'key-2'] == ['key-2', 'key-2']
E         At index 0 diff: 'key-1' != 'key-2'
FAILED ...::test_W18_concurrent_sibling_syncs_collapse_to_one_job
FAILED ...::test_W20_a_syncing_key_that_is_not_connected_defers_to_a_connected_sibling
2 failed, 3 passed, 39 deselected
```

The first line is W18's key-list assertion, which precedes the unique-index model assertion: two syncs named two keys, so the index would have kept two jobs. W19 passed on Task 1's code by construction (its syncing key is the canonical one), so W-N9 bites it.

### Chain-module neuters (Task 2)

Command for each: `.venv/bin/python -m pytest tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_walk.py -q -p no:cacheprovider`. Baseline GREEN before the first neuter: `65 passed`.

| Neuter | Edit (old -> new) | RED lines | cmp |
|--------|-------------------|-----------|-----|
| W-N1 | `any(r.get("status") != "done" for r in counting) or walk_cursor(recent) is None` -> `True` | `FAILED ...W1_walk_step_due_next_utc_day`, `FAILED ...W15_an_override_read_between_steps_keeps_the_walk`, `FAILED tests/test_okx_archive_fills_walk.py::test_W14_five_quarter_history_completes_across_two_reads`; `3 failed, 62 passed` | exit 0 |
| W-N2 | guard read `.select("status,updated_at")` -> `.select("status,updated_at,created_at")` and `updated = _instant_ms(row.get("updated_at"))` -> `...row.get("created_at")` | `FAILED ...W2_walk_held_same_utc_day`, `...W2b_day_guard_reads_updated_at_not_created_at`, `...W3_...[okxhistory]`, `...W3_...[fills_calibrate]`, `...W16_a_fresh_read_is_also_held_by_the_spend_guard`; `5 failed, 60 passed` | exit 0 |
| W-N3 | `walk_cursor`: the `or metadata.get("quarters") is not None` candidate condition removed | `FAILED ...W15_an_override_read_between_steps_keeps_the_walk`; `1 failed, 64 passed` | exit 0 |
| W-N4 | `if not isinstance(info, Mapping) or info.get("outcome") != "applied":` -> `if not isinstance(info, Mapping):` | `FAILED ...W7_malformed_result_block_fails_closed[...outcome_read_complete]`, `[...outcome_nothing_to_read]`; `2 failed, 63 passed` | exit 0 |
| W-N8 | `"p_api_key_id": enqueue_key_id,` -> `"p_api_key_id": key_id,` | `FAILED ...test_W18_concurrent_sibling_syncs_collapse_to_one_job`, `...test_W20_...`; `2 failed, 63 passed` | exit 0 |
| W-N9 | `if _key_reads_connected(krow):` -> `if True:` | `FAILED ...W19...[inactive]`, `[disconnected]`, `[revoked]`, `...W20...`; `4 failed, 61 passed` | exit 0 |
| W-N10 | `connected_ids: set[str] = set()` -> `connected_ids: set[str] = {key_id}` | `FAILED ...test_W20_a_syncing_key_that_is_not_connected_defers_to_a_connected_sibling`; `1 failed, 64 passed` | exit 0 |

GREEN lines: after W-N1's restore `65 passed in 5.18s`; after the last chain neuter's restore `65 passed in 5.29s`. For W-N2 to W-N10 the per-neuter GREEN re-run was not repeated; `cmp exit 0` proves the restored file is byte-identical to the backup that measured `65 passed`.

### Fills-module neuters (Task 3)

Command for each: `.venv/bin/python -m pytest tests/test_okx_archive_fills_job.py tests/test_okx_archive_fills_walk.py -q -p no:cacheprovider`. Baseline GREEN before the first neuter: `89 passed` in the job and walk files together (88 job arms plus W14).

| Neuter | Edit (old -> new) | RED lines | cmp |
|--------|-------------------|-----------|-----|
| W-N5 | `derived = [yq for yq in derived if yq in remaining]` -> `pass` | `FAILED ...W9_plan_with_a_cursor_reads_the_next_older_quarters`, `...W10_finished_cursor_reads_nothing`, `...W17_the_job_reads_the_cursor_past_an_override_read`, `...test_a_calibrate_writes_the_walk_token_and_is_never_a_cursor`, `FAILED tests/test_okx_archive_fills_walk.py::test_W14_five_quarter_history_completes_across_two_reads`; `5 failed, 84 passed` | exit 0 |
| W-N6 | `walk = "continued" if plan.read else "finished"` -> `... else "fresh"` | `FAILED ...W10_finished_cursor_reads_nothing`, `...test_a_calibrate_writes_the_walk_token_and_is_never_a_cursor`; `2 failed, 87 passed` | exit 0 |
| W-N7 | `if inp.quarters is None and account_key_ids:` -> `if account_key_ids:` | `FAILED ...W11_override_ignores_the_cursor`; `1 failed, 88 passed` | exit 0 |

W-N7 bites because W11 asserts the override read issues NO `compute_jobs` read (the token alone would stay `override`). GREEN after the Task 3 restores: the full four-file run below, `183 passed`.

## Verification results

- `.venv/bin/python -m pytest tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_job.py tests/test_okx_archive_fills_apply.py tests/test_okx_archive_fills_walk.py -q -p no:cacheprovider`: `183 passed in 5.35s`.
- `.venv/bin/python -m pytest tests/test_okx_archive_fills_map.py tests/test_okx_archive_fills_parse.py tests/test_okx_archive_apply.py tests/test_job_worker.py -q -p no:cacheprovider`: `405 passed, 1 skipped, 7 warnings in 8.39s` (the one skip is not in a file this plan touched).
- CI's strict mypy (`.venv/bin/python -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`): `Success: no issues found in 151 source files`.
- mypy strict over the four named test files: the walk, chain and job files are clean. `test_okx_archive_fills_apply.py` reports two errors that exist at the plan base and are on lines this plan did not write (`okx_archive_fills.reconcile_window` and `okx_archive_fills.WRITE_BOUND_MARGIN_MS` read through the module's implicit re-export); fixing the second would weaken a deliberate identity assertion, so they are left and reported.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `patches` annotation in the chain test**
- **Found during:** Task 2 (strict mypy over the named test files)
- **Issue:** `_run_handler`'s `patches = [...]` inferred `list[object]`, so `p.start()` and `p.stop()` were two attr-defined errors on code present at the base.
- **Fix:** `patches: list[Any] = [`. Type annotation only.
- **Files modified:** `analytics-service/tests/test_okx_archive_fills_chain.py`
- **Commit:** 6fa03ad45

**2. [Plan wording] W-R1 and W-R2 first failing lines differ from the expected ones**
- Both were recorded as printed (above). W-R1 failed at the step-1 `info["walk"]` read as expected. W-R2's first line is W18's key-list assertion, which fires before the index-model assertion the plan expected; they express the same fact (two syncs named two keys).

**3. [Design note] the W9 nine-quarter case and the apply-budget arm**
- W12's through-the-handler arm is a class of its own (`TestStepApplyBudget`) placed before `TestBindings`; the constant arm is in `TestBindings` (`test_W12_a_step_spends_at_most_one_jobs_budget_constant`). Both names contain `W12_a_step_spends_at_most_one_jobs_budget`.

No other deviations. No STATE.md or ROADMAP.md edits (orchestrator-owned). No CHANGELOG.md, VERSION, package.json or TODOS.md edits.

## Known limits (recorded in the runbook, not spent on)

The seam between two steps is not bal-chain-checked; a permanent stop on an older quarter holds the walk 14 days; a target that joins mid-walk waits for the next fresh read; after a completed walk the 14-day refresh re-reads the newest four. Residual of the concurrent-sync collapse: an operator-enqueued manual or OKXHISTORY job on another key is not deduped (the runbook's one-job-at-a-time rule owns it).

## Auth gates

None.

## Known Stubs

None.

## Threat Flags

None: no new endpoint, auth path, file access or schema change. T-272-03 to T-272-06 are mitigated by W2, W2b, W3, W4, W16, W12, W14, W18, W19, W20, W7, the tag and connected-rule bindings and W13, each shown able to fail above.

## For the orchestrator's ship entry

CHANGELOG themes: automatic OKX archive quarter walking with a per-account per-UTC-day spend guard and a canonical enqueue key (`### Added`); a `fills_calibrate` (and any other archive job of the account) now holds the chain for its UTC day while still never counting toward the 14-day cooldown (`### Changed`); the okxarchivefills runbook rewrite, sections 1, 2, 9, 14 and the index row (`### Changed`). The `TODOS.md` entry this closes, for the orchestrator to delete in the ship PR: `259-ARCHIVE-QUARTER-CAP` (every in-repo pointer to it is already gone from the services, tests, runbook and runbook index).

## Self-Check: PASSED

- Created and modified files exist (`analytics-service/tests/test_okx_archive_fills_walk.py`, the two service modules, the four test files, the runbook and its index).
- Commits `ab6200861`, `6fa03ad45`, `4425ab02c` are ancestors of HEAD on `wt/272-p02`.
