---
phase: 307-mt5resil-one-slow-mt5-answer-no-longer-freezes-the-worker-bu
verified: 2026-12-23T00:57:27Z
status: passed
score: 7/7 success criteria verified
verified_at_sha: 386545c30e5b77a5a2791adf99bf6cab1a155f68
drift_subjects:
  - analytics-service/services/mt5_client.py
  - analytics-service/services/mt5_concurrency.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/mt5_relogin.py
  - analytics-service/services/mt5_session_episodes.py
  - analytics-service/services/mt5_validation_liveness.py
  - analytics-service/services/mt5_xlease.py
  - analytics-service/services/mt5_read.py
  - analytics-service/services/account_identity.py
  - analytics-service/tests/test_mt5_gateway_silence.py
  - analytics-service/tests/test_mt5_relogin.py
  - analytics-service/tests/test_mt5_derive_branch.py
  - analytics-service/tests/test_mt5_sync_path.py
  - analytics-service/tests/test_mt5_xlease.py
  - analytics-service/tests/test_mt5_validation_liveness.py
  - analytics-service/tests/test_allocator_positions_non_ccxt.py
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 6/7
  gaps_closed:
    - "Criterion 6: a holdings poll with a refused connect writes no sync status again, and the poll's and balance read's call order is pinned"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "After merge and the analytics deploy, read the first nights' MT5 rows in compute_jobs"
    expected: "No failed_final whose last_error is the handler timeout with 'result expired'. A slow night shows WARNING lines about waiting or `mt5_terminal_wait` deferrals, with no attempt spent."
    why_human: "Only PROD has the slow gateway. Not a condition of this verdict."
  - test: "The next time the jobs terminal stops answering, read the session check's log lines"
    expected: "Two unanswered checks in a row, then one recycle, at most 2 an hour."
    why_human: "At the default 250 s budget a check whose initialize used its full 30 s has about 40 s left to wait for the bridge, which is one 30 s probe. Whether the real bridge answers in that time can only be seen on PROD. Not a condition of this verdict."
  - test: "Read one tick's build line for each terminal after the deploy"
    expected: "'mt5 terminal build: <n>' for terminal=jobs and for terminal=validation"
    why_human: "The tests use doubles; the live terminal's build field is seen only there. Not a condition of this verdict."
---

# Phase 307: MT5RESIL Verification Report

**Phase goal:** One slow answer from the shared MT5 terminal costs a wait, never a failed night. No formula and no stored value changes.
**Verified:** 2026-12-23, branch `phase-307-mt5resil` at `386545c30`, compared with base `46abbb6b2`
**Status:** passed
**Re-verification:** Yes. The first pass, at `a4d30e19c`, found one gap in criterion 6.

## Verdict

All seven criteria are met by code and tests. The gap is closed: a holdings poll whose connection is refused fails its job and leaves the key's sync status alone, as before this phase. The only service change since the first pass is that one eight-line guard, and it does not touch the paths behind criteria 1 to 5.

`passed` means the code and tests meet the criteria. The three items under `human_verification` can only be seen on PROD after the held merge.

## Criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Connect inside the lease, off the loop; a connect timeout is named as one | VERIFIED | `_make_mt5_session` builds with `connect_now=False`; the first `login()` connects. The other service construction sites build in a thread under the lease. Tests check the thread, the lease and the message, and that the heal says neither "ABANDONED" nor "budget". |
| 2 | Keep the lease through a silence, read once more, else defer without an attempt | VERIFIED | `mt5_read_through_silence` is used by the derive, the poll and the balance read. `defer_compute_job` gives the attempt back. Each deferral logs a WARNING. Tests: silent login, second silence, bound ending mid-call, deferral payload, too old, unreadable age. |
| 3 | Two timed-out readings recycle, cap of 2 an hour, never into a silent bridge; an answered 0 does not | VERIFIED | `_escalate_ipc_fault`, `_RECYCLE_AFTER_TIMEOUTS = 2`, `IPC_FAULT_RECYCLE_CAP = 2`. Seven `test_307_*` tests, plus the older answered-0 test, which this phase did not change. |
| 4 | Each successful check logs the build; a change is an ERROR | VERIFIED | `log_mt5_terminal_build` is called on the jobs check and in `_probe_blocking`. The jobs test was run; the new validation test, `test_307_the_validation_terminal_logs_its_build_on_each_check`, was read, not run. |
| 5 | First lease-database miss WARNING, second in a row at a site ERROR | VERIFIED | `xlease_miss_level`, used by the acquire, the heal and the liveness probe. The heal's two levels were run; the per-site counter test in `test_mt5_xlease.py` was read, not run. |
| 6 | No timeout: same calls, same order, same values, shown by a test | VERIFIED | See the next section. |
| 7 | PROOF-01 | VERIFIED (records and reading) | Both SUMMARYs list each neuter with the named failing test, and a green run after restore. They now include the lease-unavailable case and the tests added since. I read the assertions against the neuters but did not re-run them, because source edits were out of scope. |

## Criterion 6 in detail

| Run | Calls | Values | Shown by |
|---|---|---|---|
| Daily derive | Same | Same | `_HEALTHY_DERIVE_CALLS` equals the list in `test_mt5_routes_one_backbone`, an older test this phase did not touch. That test also checks the daily returns against hand-written numbers. `mt5_read.py` is unchanged. |
| Holdings poll | Same | Same | The new test pins `initialize, login, account_info` exactly. Untouched tests in `test_mt5_sync_path.py` check the equity row and `sync_status = complete`. |
| Balance read | Same | Same | The same new test pins the calls; an untouched test checks `p_account_balance`. |
| Refused connect, poll and derive | Fails the job, as before | No sync status, no stored series | `test_a_refused_connect_fails_the_job_and_writes_nothing` drives both real handlers. |

I did not run the base commit. That these lists match the old code rests on the untouched older test for the derive, and on reading the diff for the other two: their read functions and the wire calls in `login()` are unchanged.

**The guard.** In the poll's generic error arm, an `OSError` or `EOFError` on an MT5 session that never connected is raised again. It skips the status write and the audit event, and the dispatcher classifies the error as it did when the preflight raised it. An error after a connection was opened still takes the normal arm.

**The identity stamp (D-17).** The poll stamps the key's account identity before it reads. A poll with a refused connect used to end before the stamp; now the stamp runs first. I agree that this does not break criterion 6:

- The value comes from the stored login, not from the terminal.
- The next poll that connects would write the same value, even if its sign-in were then refused.
- It writes no sync status and no figure.

What changes is only when an unstamped key is stamped, or checked for a duplicate account: one poll earlier.

Changes that follow from the decisions and are not counted against criterion 6:

- The poll and the balance read queue for the lease for at most 90 s, then defer (D-05, D-08). A wait that expires is a timeout.
- The session check makes one more call, for the build (criterion 4).

## Notes, no action needed

- If the gateway host is misconfigured (not a private host) or the MT5 package is missing, the poll now writes `sync_status = error` with the fixed text; before, it wrote nothing. The guard covers connection errors only. No MT5 job can run in that state, before or after this phase.
- A check that had to log the house account back in does not log the build; the next successful check does.
- A balance read that reached the gateway and then met a long silence is not deferred. The sync finishes without a balance, as before (D-05).
- The worker's key validation does not wait out a silence. It uses the separate validation gateway, and the plan covers three job sites only.

## Tests run

`tests/test_mt5_gateway_silence.py` and `tests/test_mt5_relogin.py` at the verified commit: **320 passed**, 0 failed, 10 s. The other test files named here were read, not run.

## Advisory (new scope, unevidenced)

None.

## Other checks

- **Requirements:** none are mapped to this phase.
- **Debt markers:** no TBD, FIXME or XXX in the added lines.
- **PROD:** nothing here was judged on PROD. The merge is held on purpose, and that did not count against any criterion.

---

_Verified: 2026-12-23T00:57:27Z_
_Verifier: Claude (gsd-verifier)_
