---
phase: 268-allocbook-an-allocator-s-book-is-composed-from-honest-inputs
plan: 03
subsystem: analytics-service / allocator holdings ingestion
tags: [DEBT-13, dead-code-removal, rollback-header, proof-01]
requires: []
provides:
  - persist_allocator_holdings makes one upsert on the per-key target and propagates every error
  - down/ rollback header orders the writer rollback first
affects: []
tech-stack:
  added: []
  patterns: [header pin via read_text(), removed-names arm via hasattr]
key-files:
  created: []
  modified:
    - analytics-service/services/allocator_positions.py
    - analytics-service/tests/test_persist_holdings_conflict_target.py
    - analytics-service/tests/test_allocator_positions_non_ccxt.py
    - analytics-service/tests/test_allocator_positions.py
    - supabase/migrations/down/20261011120000-rollback.sql
decisions:
  - "DEBT-13 per CONTEXT: constant, 42P10 branch and fallback-only tests removed in one change together with the down header edit; the applied migration is untouched."
requirements: [DEBT-13]
status: complete
commits: 2
plan_head_before: c74730caf77ef7b1464d4f0f3d5d49fd06cd2096
plan_head_after: ec8cb68aa42e5bddc45bb9d6d78e56b66a53b1a5
actuals:
  tokens: 6000
  tasks: 2
  commits: 2
---

# Phase 268 Plan 03: DEBT-13 Summary

`persist_allocator_holdings` now upserts once on the five-column per-key target and lets every error, a 42P10 included, propagate after that one call; the manual rollback header orders the writer rollback first without a conditional.

## Trigger reading (cited, not re-read)

268-CONTEXT.md records the 2026-12-07 marker-first PROD `pg_indexes` reading on `allocator_holdings`: the five-column UNIQUE index (allocator_id, venue, symbol, asof, api_key_id) is present and no four-column unique index exists. No PROD or TEST read was made in this plan, and no database was touched.

## Tasks

| Task | Commit | What |
|---|---|---|
| 1 (tracer) | `3934943d3` | Removed the four-column target constant, the 42P10 code constant, the postgrest error import and the retry branch from the writer. Trimmed `test_persist_holdings_conflict_target.py`: dropped the two fallback-only tests, renamed the constants test to `test_the_constant_is_the_per_key_target`, reworded the stale assertion message, dropped the unused `logging` import, kept the migration-index pin, added `test_a_42p10_propagates_after_exactly_one_call` and `test_the_writer_no_longer_carries_the_deploy_window_fallback`. |
| 2 | `ec8cb68aa` | Added `test_the_down_header_says_the_writer_is_rolled_back_first`; replaced only the "THE WRITER" paragraph of `down/20261011120000-rollback.sql`; reworded the stale retry prose in `test_allocator_positions_non_ccxt.py` and `test_allocator_positions.py` (comments and a docstring, no assertion change). |

## PROOF-01 records

Backups of the pre-change writer, test file and down file were kept in the session scratchpad (outside the repo); every restore was `cp` followed by `cmp`.

**Task 1, step 1: new arms RED on the pre-change writer (HEAD `c74730caf`).**
- Edit: added the two arms to the test file only.
- Command: `cd analytics-service && python3 -m pytest tests/test_persist_holdings_conflict_target.py -q -p no:cacheprovider`
- RED:
  ```
  FAILED tests/test_persist_holdings_conflict_target.py::test_a_42p10_propagates_after_exactly_one_call
  FAILED tests/test_persist_holdings_conflict_target.py::test_the_writer_no_longer_carries_the_deploy_window_fallback
  2 failed, 9 passed
  E       Failed: DID NOT RAISE <class 'postgrest.exceptions.APIError'>
  E           AssertionError: HOLDINGS_CONFLICT_TARGET_PRE_D10 is still defined in the writer
  ```
  The 42P10 arm is RED as `DID NOT RAISE`, not `assert 2 == 1`: the pre-change writer swallows the 42P10 with its retry, which succeeds on the second call, so the `pytest.raises` fails before the call-count assertion is reached. Same defect, different first line.

**Task 1, step 4: restored pre-change writer RED, then restored finished writer GREEN.**
- Edit: `cp <pre-change writer backup> analytics-service/services/allocator_positions.py` (the finished writer was backed up first).
- Command: same as above.
- RED:
  ```
  FAILED tests/test_persist_holdings_conflict_target.py::test_a_42p10_propagates_after_exactly_one_call
  FAILED tests/test_persist_holdings_conflict_target.py::test_the_writer_no_longer_carries_the_deploy_window_fallback
  2 failed, 7 passed
  ```
- Restore: `cp <finished writer backup> analytics-service/services/allocator_positions.py && cmp <finished writer backup> analytics-service/services/allocator_positions.py` printed nothing, `cmp exit=0`.
- GREEN: `9 passed`.

**Task 2: down-header pin RED on the pre-change header, GREEN on the finished one.**
- Edit: the pin was written first and run on the HEAD header, then (after the header edit) `cp <pre-change down file> supabase/migrations/down/20261011120000-rollback.sql`.
- Command: same pytest file.
- RED (both times):
  ```
  FAILED tests/test_persist_holdings_conflict_target.py::test_the_down_header_says_the_writer_is_rolled_back_first
  1 failed, 9 passed
  E       assert 'THE WRITER MUST BE ROLLED BACK FIRST' in "-- ====...
  ```
- Restore: `cp <finished down backup> supabase/migrations/down/20261011120000-rollback.sql && cmp ...` printed nothing, `cmp exit=0`.
- GREEN: `cd analytics-service && python3 -m pytest tests/test_persist_holdings_conflict_target.py tests/test_allocator_positions.py tests/test_allocator_positions_non_ccxt.py -q -p no:cacheprovider` printed `225 passed`.

## Other gates

- `node scripts/lint-app-guc.mjs`: `app-guc: findings 0`.
- Strict mypy as CI runs it (`mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`, from `analytics-service/`): `Success: no issues found in 151 source files`. Version that ran: **mypy 2.0.0 (compiled)** locally. CI pins 2.4.0, which was not available here; the module change only deletes code, so a newer checker finding is unlikely but unmeasured.
- Acceptance greps: the writer carries 0 occurrences of the pre-D10 constant name, the 42P10 constant name and `APIError`; the down file carries 0 occurrences of the constant name and of the retry phrase; the stale prose phrases are gone from both test files.
- `git diff` on `supabase/migrations/20261011120000_allocator_holdings_per_key_unique.sql` is empty (applied migration byte-unchanged); the down file's diff is the one header paragraph only (5 insertions, 6 deletions).

## Deviations from Plan

None - plan executed as written. One note on measurement, not a deviation: the plan predicted the 42P10 arm to go RED as `assert 2 == 1` or equivalent; it went RED as `DID NOT RAISE` for the reason given above.

## Known Stubs

None.

## Threat Flags

None. T-268-07 mitigated by the CONTEXT trigger reading plus the header order; T-268-08 mitigated by the empty diff on the applied migration.

## Follow-ups for ship time (outside this plan's files)

- `TODOS.md` still carries the open entry for removing the pre-D10 constant and its 42P10 branch (it names the removed constant). Per the repo rule, the ship PR deletes it and names it in the CHANGELOG entry. `CHANGELOG.md` also needs an entry for this removal (the history of the removed names belongs there, not in code comments).
- `.planning/REQUIREMENTS.md` and `.planning/ROADMAP.md` name the removed constant in prose; left to the orchestrator.
- The module docstring at the top of `allocator_positions.py` still describes the pre-D10 four-column unique index in its first paragraph; not touched (outside the plan).

## Self-Check: PASSED

- FOUND: `analytics-service/services/allocator_positions.py`, `analytics-service/tests/test_persist_holdings_conflict_target.py`, `supabase/migrations/down/20261011120000-rollback.sql`
- FOUND commits `3934943d3` and `ec8cb68aa` (ancestors of HEAD).
