---
phase: 273-syncfaults-a-lost-seed-hold-mark-or-a-moved-mt5-terminal-nev
plan: 03
subsystem: analytics-service / MT5 terminal lease
tags: [mt5, xlease, cross-process, VROB-04, two-process-test]
requires: []
provides:
  - "XLeaseRow, XLeaseBackend.peek, the own-grant registry and the foreign-hold verdict in services/mt5_xlease.py"
  - "forget_mt5_terminal_holder_and_settled in services/mt5_client.py"
  - "mt5_terminal_lease drops the holder and settled records after a foreign hold"
affects: [services/mt5_concurrency.py]
key-files:
  created:
    - analytics-service/tests/test_mt5_two_process.py
  modified:
    - analytics-service/services/mt5_xlease.py
    - analytics-service/services/mt5_client.py
    - analytics-service/services/mt5_concurrency.py
    - analytics-service/tests/xlease_fakes.py
    - analytics-service/tests/test_mt5_xlease.py
    - analytics-service/tests/test_mt5_xlease_live.py
decisions:
  - "Identity is the kept row's acquired_at, never holder plus site (same-holder arm A2 proves it)."
  - "Own-grant record keyed by the RAW terminal key, not the digest."
  - "Post-grant read lives inside mt5_terminal_lease's try, whose finally releases the hold."
  - "The pre-read is bounded by min(RPC timeout, max(remaining bound, MIN_ATTEMPT)) so a bounded caller is not delayed past its own deadline by a hung SELECT."
requirements: [VROB-04]
requirements-completed: [VROB-04]
status: complete
commits: 4
plan_head_before: 208e3d6209ce7f3e7c5d78af02cfbdff0d453695
plan_head_after: 247947cf39a632b389a47b37799d0f47204457cb
actuals:
  tokens: 13787
  tasks: 3
  commits: 4
duration: ~100min
completed: 2026-12-10
---

# Phase 273 Plan 03: VROB-04 cross-process holder and settled invalidation Summary

After another OS process held the MT5 terminal, this process's next `mt5_terminal_lease` drops ONLY the holder record and the history-settled record for that terminal before the body runs, so `mt5_history_wait_due` is True and the history wait is taken; relaunch debt and scrub owed survive (founder ruling "Two only (Recommended)"). The evidence is `acquired_at` on the kept `mt5_terminal_leases` row. No migration.

## Measurement notes

- `commits: 4` is `git rev-list --count ${PLAN_HEAD_BEFORE}..HEAD` at `plan_head_after`: the fix commit, the live-arm and comment commit, the first SUMMARY commit, and the bounded-caller arm commit. The commit that revises this file follows the measurement.
- `plan_head_before` is the dispatch base (`208e3d620...`). The per-plan ledger file under the worktree's git directory could not be written (the sandbox refuses writes outside the worktree), so the base is the one the dispatch stated and `git merge-base --is-ancestor` verified at the start.
- `actuals.tokens: 13787` is chars/4 over `git diff 208e3d620 -- analytics-service` (55150 characters, working tree at measurement, SUMMARY and planning files excluded), the plan's `estimateTokens` scale, not a harness count. The plan estimated 130000 raw tokens.
- `duration` is approximate: the start time was not recorded at the first call, so about 100 minutes is wall clock from the scratch directory's creation, dominated by serial suite runs (full suite 10 minutes, lease sweep about 3 minutes, run three times).

## Task Commits

1. **Task 1 (tracer): the foreign verdict, the two-registry drop and the two-process test** - `5c9d34dbc` (fix)
2. **Task 2: live peek arm and the CORRECTED comment** - `14854f5b3` (test)
3. **Task 3: PROOF-01 neuters, full suite, mypy** - no commit (nothing to fix; `git status` clean)
4. **Plan metadata** - `d12b2d9dd` (docs, this SUMMARY), then `247947cf3` (test: the bounded-caller arm added after review) and a final SUMMARY revision.

## What changed

- `services/mt5_xlease.py`: `XLeaseRow`; `peek` on the `XLeaseBackend` protocol and on `_PostgrestXLeaseBackend` (table SELECT under service_role's existing grant); `_XLEASE_OWN_GRANT` keyed by raw terminal key; one bounded pre-read before the first acquire; the verdict computed after the grant with no await between; `XLeaseHold.foreign_since_record` and `note_own_grant`; one rate-limited WARNING (`mt5_xlease_peek_unknown`, class and site only) and one INFO per foreign verdict (`mt5_xlease_foreign_hold`, site and a closed reason only). `mt5_xlease_waited` and `mt5_xlease_unavailable` are untouched.
- `services/mt5_client.py`: `forget_mt5_terminal_holder_and_settled`, which pops those two registries and nothing else.
- `services/mt5_concurrency.py`: the forget call before `begin_mt5_lease_occupancy`; `await hold.note_own_grant(terminal_key)` is the first statement of the existing `try:`; the 2026-11-25 per-process bullet gets a dated CORRECTED note. The `finally` block is unchanged.
- Tests: `peek` on both fakes (recorded in a separate `peeks` list, `calls` untouched), `SqliteXLeaseBackend` (a lease table in one file shared by two OS processes), `test_mt5_two_process.py` (A1 to A4), `TestForeignHoldVerdict` (11 arms, one added after review), `TestOwnGrantRecord`, `TestForeignHoldThroughTheLease`, and a live peek arm.

## Evidence (verbatim)

Child-import proof (child launched as the test launches it: `sys.executable`, `cwd` at the service root, denylisted environment):

```
CHILD_IMPORT_OK
```

RED on unmodified production code (`red-at-head.txt`, A1 only; the harness existed, production code did not):

```
E           AssertionError: MT5-HANDOVER-WAIT: another OS process held the terminal between this process's two leases, yet its settled record still says K1's history is complete, so the history wait would be skipped (a partial read)
E           assert False is True
E            +  where False = mt5_history_wait_due('two-process-11768e4f68174bc6bbe48cb13c2ab552.example:443', '11111111-1111-4111-8111-111111111111')
FAILED tests/test_mt5_two_process.py::test_a_foreign_holder_in_another_process_makes_the_wait_due
1 failed in 6.13s
```

### PROOF-01 (V-2): neuters, each restored from a byte backup (`cp` back, `cmp` exit 0)

Backups taken after the Task 2 commit: `mt5_xlease.py.bak`, `mt5_client.py.bak`, `mt5_concurrency.py.bak` under `$SCRATCH/273/plan03/`. No `git checkout`, `restore` or `stash` was used.

**V1** (`services/mt5_xlease.py`, the foreign verdict forced to not-foreign)
- Edit: `foreign_since_record=foreign_reason is not None,` -> `foreign_since_record=False,`
- Command: `cd analytics-service && pytest tests/test_mt5_two_process.py -q -p no:cacheprovider`
- RED: `E           AssertionError: MT5-HANDOVER-WAIT: another OS process held the terminal between this process's two leases, yet its settled record still says K1's history is complete, so the history wait would be skipped (a partial read)` (A1), the A2 line `MT5-HANDOVER-WAIT: another OS process held the terminal for the SAME holder at the SAME site, ...`, and A4's premise line; `3 failed, 1 passed`.
- Restore: `cp mt5_xlease.py.bak mt5_xlease.py && cmp ...` -> `cmp_exit=0`.

**V2** (`services/mt5_xlease.py`, the verdict forced to foreign)
- Edit: `foreign_since_record=foreign_reason is not None,` -> `foreign_since_record=True,`
- Same command.
- RED: `E           AssertionError: MT5-HANDOVER-KEPT: no other process held the terminal, yet the settled record was dropped, so every lease would pay the history wait` (A3); `1 failed, 3 passed`.
- Restore: `cmp_exit=0`.

**V3** (`services/mt5_client.py`, the forget function also discards relaunch debt)
- Edit: added `_MT5_TERMINAL_RELAUNCH_DEBT.discard(terminal_key)` after the two pops in `forget_mt5_terminal_holder_and_settled`.
- Command: `pytest tests/test_mt5_two_process.py tests/test_mt5_xlease.py -k "two_process or TestForeignHoldThroughTheLease" -q -p no:cacheprovider`
- RED: `E           AssertionError: MT5-HANDOVER-OBLIGATION: the handover cleared relaunch debt or scrub owed (debt=False scrub_owed=True); founder ruling 'Two only (Recommended)' keeps both, because a stale TRUE is the safe direction` (A4) and `TestForeignHoldThroughTheLease::test_a_foreign_hold_drops_holder_and_settled_and_keeps_the_obligations`; `2 failed, 5 passed, 75 deselected`.
- Restore: `cmp_exit=0`.

**V4** (`services/mt5_concurrency.py`, `await hold.note_own_grant(terminal_key)` moved from inside the `try:` to just before it)
- Edit, before:
  ```
      try:
          # Phase 273 (VROB-04): read this grant's `acquired_at` ... TTL.
          await hold.note_own_grant(terminal_key)
          if waited_s >= _MT5_LEASE_WAIT_LOG_THRESHOLD_S:
  ```
  after:
  ```
      await hold.note_own_grant(terminal_key)
      try:
          # Phase 273 (VROB-04): read this grant's `acquired_at` ... TTL.
          if waited_s >= _MT5_LEASE_WAIT_LOG_THRESHOLD_S:
  ```
- Command: `pytest tests/test_mt5_xlease.py -k TestOwnGrantRecord -q -p no:cacheprovider`
- RED: `E       AssertionError: a cancelled lease left its row held` / `E       assert not True`, `FAILED tests/test_mt5_xlease.py::TestOwnGrantRecord::test_a_cancellation_during_the_post_grant_read_releases_the_granted_token`; `1 failed, 2 passed, 75 deselected`.
- Restore: `cmp_exit=0` (all three service files `cmp` 0 against their backups after the last restore).

**V5** (added after review, `services/mt5_xlease.py`: the pre-read bound for a bounded caller)
- Edit: `if deadline is not None:` -> `if False and deadline is not None:` above the `peek_bound = min(...)` block, so the pre-read falls back to the 15 s RPC timeout.
- Command: `pytest tests/test_mt5_xlease.py -k hung_pre_read -q -p no:cacheprovider`
- RED: `E           asyncio.exceptions.CancelledError` / `E               TimeoutError` (the test's own 5 s `wait_for` fired on a 0.6 s-bounded caller); `1 failed, 78 deselected`.
- Restore: `cmp_exit=0` against `mt5_xlease.py.bak`. GREEN: `1 passed, 78 deselected in 7.34s` before the neuter, and the file is byte-identical to the backup afterwards.

GREEN after the last restore (`green-after-neuters.txt`; V1 to V4 only, taken before V5 and the V5 arm): `82 passed in 121.74s (0:02:01)` for `tests/test_mt5_two_process.py tests/test_mt5_xlease.py`. `git status --porcelain` printed nothing.

### Count lines

- Task 1 GREEN, the four MT5 modules plus the two-process module (`green-t1.txt`, run when only A1 existed): `198 passed in 164.79s (0:02:44)` (HEAD reading was 197 for the four modules).
- Lease-driving sweep (`lease-sweep.txt`, every module matching `mt5_terminal_lease|acquire_terminal_xlease|xlease_fakes`): `1605 passed, 7 skipped, 26 warnings in 160.24s (0:02:40)`.
- Task 2 verify set (`test_mt5_two_process`, `test_mt5_xlease`, `test_live_db_reach_roster`, `test_mt5_xlease_live`): `109 passed, 5 skipped in 166.71s` (the 5 skips are the live module without a lane).
- Full analytics suite (`full-suite.txt`): `18 failed, 18990 passed, 105 skipped, 2 xfailed, 898 warnings in 618.04s (0:10:18)`. All 18 failures are in `tests/test_metrics.py` (17, the `test_fig03_*` family) and `tests/test_qstats_gate.py` (1). Cause: the shared venv has quantstats 0.0.81 while `requirements.txt` pins `quantstats==0.0.86` (the known local-only quantstats pin). None names MT5, the lease or a file this plan touched.
- mypy 2.4.0, CI's invocation: `Success: no issues found in 151 source files` (run after Task 1 and again after the neuters were restored).

### Live arm, first execution

`test_peek_reads_the_kept_row_and_a_new_grant_moves_acquired_at` ran on the local-stack lane (Docker was available): `scripts/local-stack/run.sh up` (baseline loaded, `up complete`), handoff asserted loopback and exported as CI does, `tests/test_mt5_xlease_live.py`: `5 passed, 28 warnings in 28.63s`. It proves the production SELECT under service_role's grant, that a release keeps holder, site and `acquired_at`, and that a new token moves `acquired_at`, on real SQL. Then `run.sh down` ran and `docker ps` showed no containers left. CI's python job is its next execution.

## MetaTrader 5 docs (standing rule for MT5 work)

Read: `initialize`, `login`, `history_deals_get` (python_metatrader5). `login(login, password, server, timeout)` connects to a trading account, default timeout 60 000 ms, raising if the connection is not established in time. `history_deals_get(date_from, date_to, group)` returns the deals in an interval (or by order ticket or position). All three pages were fetched and their text stripped, and the body below each page's "Return Value" heading was searched for history, synchron, download, switch, cache and account wording. `initialize` and `login` carry none of it. `history_deals_get` mentions only "history deals" generically and in its examples. So they say NOTHING about when a newly logged-in account's history becomes complete, nor about whether history read before an account switch is still valid after it. The settle wait rests on the repo's own 164.6.6.3 record (D-15). This plan changes WHEN the wait is taken, not what it is.

## Deviations from Plan

1. **[Commit split] Task 1's commit also carries A2 to A4 and `TestForeignHoldVerdict`, `TestOwnGrantRecord`, `TestForeignHoldThroughTheLease`.** I wrote the Task 2 tests before committing Task 1 and could not split a file hunk without an interactive add. They pass; the Task 2 commit carries the live arm and the CORRECTED comment only. Task 1's RED evidence was measured with A1 alone, before any production change.
2. **[Rule 2 - correctness] The pre-read is bounded by the caller's remaining bound** (`min(RPC timeout, max(remaining, _MT5_XLEASE_MIN_ATTEMPT_S))`), not by the RPC timeout alone. A hung SELECT would otherwise delay a bounded (interactive) caller by up to 15 s past its own deadline. An unbounded caller still gets the full RPC timeout. Unreadable stays foreign. Pinned after review by `test_a_hung_pre_read_never_holds_a_bounded_caller_past_its_own_bound` (commit `247947cf3`), reddened by V5. The post-grant read in `note_own_grant` still uses the full RPC timeout, as the plan specifies: it runs after the grant, inside the lease's `try`, and a cancellation there releases the row.
3. **[Environment] The plan's `python3` is Homebrew 3.14 without the service dependencies; tests ran with the shared venv's Python 3.12** and mypy 2.4.0 ran from the scratch venv with `--python-executable` pointing at it, as the task brief directs. `scripts/local-stack/run.sh` was started for the live arm and stopped.
4. **[Neuter command] V3 ran with a `-k` filter** naming the two-process module and `TestForeignHoldThroughTheLease` rather than the whole module pair; both arms that guard it went RED.
5. **[Check] Every backend double implements `peek`.** A backend without `peek` would not fail, it would read as unknown and so foreign, which a green sweep cannot show. Every `set_xlease_backend_for_tests` call site was enumerated: `conftest.py` (`GrantingXLeaseBackend`), `test_mt5_validation_liveness.py` (two `FakeXLeaseBackend`), `test_mt5_xlease.py` (`FakeXLeaseBackend`, `_ScriptedBackend` with the stub, `_FailFastThenHang(FakeXLeaseBackend)`, and the production `_PostgrestXLeaseBackend` over `_StubRpcClient`), `test_mt5_xlease_live.py` (production backend on the lane), and the two-process module (`SqliteXLeaseBackend`). The lease sweep was rerun with `-o log_cli=true -o log_cli_level=WARNING` (`1605 passed, 7 skipped`) and `could not be read` grepped: 8 hits, 3 of them unrelated text (job_worker's two lines and the validation-liveness open-page record). Of the 5 `mt5_xlease_peek_unknown` lines, 4 are this plan's own peek-failure arms (RuntimeError x3, TimeoutError x1). The fifth is `AttributeError` from the PRE-EXISTING `test_sf_m6_a_non_boolean_answer_is_counted_and_logged_as_a_backend_error`, which drives the production backend over `_StubRpcClient`, a stub with no `.table`: its `peek` raises, reads as unknown, and the test (which expects `XLeaseUnavailable`) is unaffected. Left as is.
6. **[Check] No Python linter is configured** (`pyproject.toml`, `requirements-dev.txt` and `ci.yml` name none; mypy strict is the gate), so none was run. The `# noqa: BLE001` I wrote follows the file's own idiom.
7. No existing assertion changed, so no INTENT CHANGE note exists. The only existing-file edit in `test_mt5_xlease.py` before the new classes is the `_ScriptedBackend.peek` stub.

## Behaviour change to know about

After a foreign hold a successful login in the lease body writes a handover row with `previous_holder = HOLDER_UNKNOWN`, where a stale `before == after` wrote none before (pinned by `test_the_handover_row_after_a_foreign_hold_names_an_unknown_predecessor`).

## Named limit and the assumption-delta decision

- **Named limit (founder, CONTEXT).** Another process that acquires AND releases between this process's pre-read and its own acquire is not seen: the row it read is stale by the time of the grant, and its own grant stamps a fresh `acquired_at` over the evidence. Closing it atomically needs the acquire RPC to return the predecessor, which is a migration the founder left unbuilt. Recorded at `_foreign_reason` and in the CORRECTED note in `mt5_concurrency.py`. It would be forced by a third consumer needing cross-process holder identity or by the window showing in the `mt5_xlease_waited` nights.
- **Assumption-delta decision: `promote`.** The kept lease row's `acquired_at` is the authority on whether cached holder and settled records still describe the terminal; the per-process registries are a cache valid only while the row's latest grant is this process's own. No second "is it still mine" guess exists beside them. The invariant test is the two-process test; A3 pins the other direction.

## Expected cost

When the backfill worker and the API process alternate on one terminal, most leases now pay the history wait, the same holder included. By symbol: `_MT5_HISTORY_WAIT_S` is 30.0 s (the settle budget, `services/mt5_concurrency.py`); a fresh read's outer bound is `mt5_derive_read_bound_s(read_s=40.0, wait_s=30.0, fresh=True)` = 100.0 s against 40.0 s cached; the derive handler's outer budget `_DERIVE_OUTER_BUDGET_S` in `services/job_worker.py` is 900.0 s. So the added worst case is about 60 s per key read against a 900 s budget. These are constants read from the code, not a measured production duration; the actual per-lease wait is the settle loop's own stability time and is UNMEASURED here. This is a trade-off record, not a reason to change the plan.

## Unmeasured

- Production latency of the new `peek` SELECT and the real settle-wait duration after a handover.
- CI's Linux first run of the child-process arms (the child-import proof is darwin only; CI's python job is the cross-platform proof).
- The live arm on CI (it ran once on the local lane).

## Ship hand-over (owned by the ship step)

Delete `[230-MT5-REGISTRY-CROSS-PROCESS-STALE]` from `TODOS.md` in the ship PR and name it in the CHANGELOG entry. The phase's full TODOS checklist and its ship verification lines live in plan 02's "Ship hand-over" section. Its only pointer outside `.planning` and the CHANGELOG, the per-process comment in `mt5_concurrency.py`, now carries the CORRECTED note. This plan touched none of `TODOS.md`, `CHANGELOG.md`, `VERSION`, `package.json`, `STATE.md` or `ROADMAP.md`.

## Threat Flags

None. The only new surface is a service_role SELECT on a table it already holds SELECT on; no new endpoint, auth path or schema change.

## Self-Check: PASSED

- Files: `analytics-service/tests/test_mt5_two_process.py` exists; all six modified files exist.
- Commits: `5c9d34dbc` (fix) and `14854f5b3` (test) are ancestors of HEAD.
- Acceptance greps: `async def peek` 2 in `mt5_xlease.py` and 3 in `xlease_fakes.py`; `def forget_mt5_terminal_holder_and_settled` 1; debt or scrub-owed discard inside the forget function 0; `await hold.note_own_grant(terminal_key)` 1; `importlib.reload` 0 in the two-process test; two-process tests collected 4; `TestForeignHoldVerdict` collected 10 at the time (11 now).
