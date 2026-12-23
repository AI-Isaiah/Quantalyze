---
phase: 307-mt5resil-one-slow-mt5-answer-no-longer-freezes-the-worker-bu
status: resolved
rounds: 3
reviewers: [gsd-code-reviewer, silent-failure-hunter]
open_medium_or_above: 0
---

# Phase 307 review

## Round 1, at 5c26db24f: 1 HIGH, 6 MEDIUM, all fixed in 02050c62a

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | HIGH | A bridge that dropped while the session check waited for it lost the reading | the drop counts as "not answering"; the reading is recorded |
| 2 | MEDIUM | An unanswered connect in the session check never reached ERROR | it feeds the persistence alarm; ERROR after an hour |
| 3 | MEDIUM | A trade sync that never reached the gateway was recorded as synced | raised, and deferred by `run_sync_trades_job` |
| 4 | MEDIUM | A terminal that had just recovered could be restarted | one `session_snapshot` first; an answer cancels the restart |
| 5 | MEDIUM | The balance read queued for the lease without a bound | 90 s, then deferred |
| 6 | MEDIUM | A bound ending during a round trip other than the login freed the lease | every round trip inside its rpyc limit is waited for |
| 7 | MEDIUM | A login could be sent under the next job's lease | the lease is checked again right before the credentials go out |

Not taken from the suggestion for finding 4: probing with a second `initialize()`. On 2026-12-22 every `initialize()` timed out, so that probe would have blocked every restart.

## Round 2, at 02050c62a: 1 MEDIUM, raised by both reviewers, fixed

A trade sync was still recorded as synced when the lease database gave no answer. The exclusion had no reason; it is removed. That error is a kind of "terminal busy", so the existing arm defers the job. Test: `test_a_sync_that_cannot_use_the_terminal_is_deferred[lease-unavailable]`, RED with the exclusion put back.

## Round 3, 02050c62a..632b701fc: independent review of everything after round 2, 1 MEDIUM, fixed

Asked for by the coordinator: the lease-database fix, the refused-connection fix, the identity stamp on a refused poll, and the 3-hour window.

- **Finding (MEDIUM):** past the window only the derive failed without waiting; polls and trade syncs still waited out the silence on each late attempt. Now one limit on the MT5 client, set by all three handlers, applies to all of them.
- **Can a refused or half-open connection write another account's identity on a key? Ruled out.** Login and server come from the key's own decrypted credentials, from one read of one row; nothing in the stamp is read from the terminal. The write needs `venue_account_id IS NULL` on that same row id. The duplicate marker and the slot swap only involve keys of the same owner on the same login, and the database checks the swap again under row locks.
- **Older limit, not from this phase:** a key whose broker server was never captured matches any server, so one owner with the same login number at two brokers could see the second key marked as a duplicate.
- **No path is unbounded, and none defers past the window.** Refused connects of other venues do not reach the new arm.
- My own test run found one more defect in the first version of the window: it also cut the grace for a call still in flight, so a late job no longer restarted a wedged terminal. Fixed in 632b701fc; the three older restart tests caught it.

## Below MEDIUM, recorded only

- If every `initialize()` times out while `session_snapshot` answers, the session check's own hourly alarm resets every second check. The separate outage tracker still pages.
- When less than 30 s of the check's budget is left, the bridge is not asked, but the log line still says it "does not answer".
- The arm "the MT5 read did not end within the job's time limit" has no test of its own.
