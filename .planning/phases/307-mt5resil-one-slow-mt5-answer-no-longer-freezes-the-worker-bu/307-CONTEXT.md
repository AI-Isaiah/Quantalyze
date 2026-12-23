# Phase 307: MT5RESIL - Context

**Gathered:** 2026-12-23
**Status:** Ready for planning
**Source:** coordinator brief of 2026-12-23, the MT5 stability hunt (2026-12-22) and `.planning/debug/mt5-login-overrun.md`. Every claim below was re-read at HEAD `46abbb6b2`.

<domain>
## Phase Boundary

In: hunt plan steps 2, 3, 4, 5 and 8. Out: step 1 (validation gateway update block, the founder's), step 6 (settle check through `history_deals_total`; it feeds the deal read, held until 155.2 passes, booked in `TODOS.md`), step 7 (own gateway image).

No formula and no stored value changes. The PR stays HELD until the coordinator says the Phase 155.2 data capture is done.
</domain>

<decisions>
## Implementation Decisions

### Connect (step 2)
- **D-01** `Mt5Client` can be built without connecting. `job_worker._make_mt5_session` builds it that way, so the connect happens on the first `login()`, which every job already runs through `asyncio.to_thread` inside `mt5_terminal_lease`. The other construction sites (wizard, validation adapter, scrub, liveness probe, heal) already build inside the lease and in a thread; they keep the eager connect.
- **D-02** Every rpyc timeout inside the client raises one typed subclass of `Mt5ClientError`, code 0, message unchanged. The heal labels a connect timeout as a connect timeout. The 250 s text stays for the real budget expiry only.

### Silence (step 3)
- **D-03** On that type, the job keeps its lease, waits until the gateway answers one `last_error()` round trip (or the connect, if there is no connection yet), then runs the SAME read again from the login. One extra read, never a loop of reads.
- **D-04** The wait applies to any timed-out round trip of the read, not only to `login()`: the gateway is equally busy after a timed-out `account_info()`. Exceptions keep their own arms: the tick read (`unmeasured`) and the POST re-read (`_Mt5PostReadVerificationError`).
- **D-05** Bounds. Silence: 600 s (longest measured 530 s plus one 30 s probe, rounded up). Each job also stops at its own time limit: the derive keeps its read bound and `_DERIVE_POST_CRAWL_RESERVE_S` free under 900 s; the holdings poll (180 s limit) uses what is left after one more read; the advisory balance read waits at most 90 s because it holds the interactive lane, and then returns no balance as today. It also queues for the lease for at most 90 s (review round 1).
- **D-06** The outer read bound (40 s) can end while `login()` is still inside its own rpyc bounds. The job then waits for that login to end instead of abandoning the thread and freeing the lease. Review round 1 widened this to any round trip still inside rpyc's own limit, and `login()` checks its lease again just before it sends the credentials.
- **D-07** When the bound runs out: `defer_compute_job`, 20 minutes, no attempt spent, WARNING line and `last_error` reason. No deferral ends later than 3 hours after the job was created; an unreadable `created_at` has no window. Past the window a job does not wait for an answer at all: it fails transient at its first silence, spends its attempts and ends `failed_final`. (Corrected 2026-12-23 after a PROD read: about ten MT5 derives a night share one serial lane and are claimed up to 86 minutes after creation. The first version, 10 minutes and 4 hours with the full silence wait on every late attempt, could have held that lane until about 09:00Z.)
  - A derive created at 00:40Z in a night of total silence: claimed between 00:40Z and 02:06Z; each run waits at most 10 minutes; deferrals every 20 minutes, none ending after 03:40Z; then up to 3 attempts of about 1 to 2 minutes, 30 s and 2 minutes apart. With ten such jobs in the lane the last one ends at about 04:00Z, or about 04:40Z when each also queues behind a holdings poll for the terminal. This is an estimate for a silent gateway, not a ceiling: one that answers slowly but steadily takes longer per attempt (up to about 5 minutes) and still ends before the next run at 00:10Z.
  - Trade syncs (00:10Z) stop waiting at 03:10Z, holdings polls (01:00Z) at 04:00Z.
  - Neighbours, read on PROD 2026-12-23: the next nightly run starts at 00:10Z. There is no 05:30Z job any more: the derives moved to 00:40Z and a compose follows each finished derive. The 02:00Z draft cleanup removes only drafts older than 7 days. `ops_staleness_check` measures a waiting job from its `next_attempt_at` with a 30-minute ceiling, so a 20-minute deferral does not page.
- **D-08** The holdings poll stops queueing for the lease after 90 s and defers. A derive can now hold the terminal for 10 minutes, and an unbounded queue inside a 180 s handler would burn the poll's attempts. `run_sync_trades_job` defers the same way when it never got to use the terminal, because it would otherwise record the key as synced without having reached it (review round 1).
- **D-17** (verification, 2026-12-23) A connect that is refused, not timed out, still fails the job and leaves `api_keys` alone, as it did when the preflight connected. The poll's generic error arm lets it through. One harmless difference: the poll stamps the key's account identity before it connects, so a poll with a refused connect now stamps it too, with the same value the next good poll would write. The stamp step also decides the duplicate marker and the same-account slot swap, so those can now happen on a failed connect too. Nothing in that step is read from the terminal: the login and server come from the key's own decrypted credentials, and the other key is the same owner's, on the same login.

### Recycle (step 4)
- **D-09** Why code 0 was excluded (`test_ESCALATION_never_fires_where_the_recycle_cannot_reach`, Phase 164.6.5): `0` was read as `_raise_last`'s sentinel for "the terminal's answer was unreadable", and a flaky bridge alternating -10005 and 0 recycled the shared terminal every other tick (WR-08). That test drives an ANSWERED 0. Its exclusion stays and the test stays green. What was never covered is a call that got no answer in 30 s, which arrives with the same code.
- **D-10** Two timed-out readings in a row, no measured answer between them, recycle. The existing once-per-run gate and the cap of 2 an hour apply unchanged.
- **D-11** Before the recycle the bridge must answer one round trip inside the heal budget. The recycle travels through that bridge; against a frozen one it cannot act, and its queued credentialed relaunch would run later under another job's lease. No answer: no recycle, no attempt spent, said in the log. If the terminal itself answers `session_snapshot` again, it has recovered and is not recycled (review round 1). A second `initialize()` was rejected as that check: on 2026-12-22 every `initialize()` timed out, so it would never have recycled.
- **D-12** The cost, accepted: a recycle deletes the terminal's deal cache, so the next read of each account downloads its history again and waits for it to settle. That is why one reading is not enough.
- **D-13** Timed-out readings also feed the persistence alarm, which they were exempt from.

### Build (step 5) and lease database (step 8)
- **D-14** The build comes from the existing one-crossing `session_snapshot`, on the jobs terminal and on the validation terminal. A failed build read is a WARNING and never changes the check's verdict. The last build is kept per process; a change is an ERROR. Known limit: a change that lands between the last check of one process and the first of the next is seen only by comparing log lines.
- **D-15** Missed answers of the lease database are counted per site. An answer resets the count.

### Coordination
- **D-16** Phase 306 edits failure reporting in `job_worker.py` and `main_worker.py`. This phase touches `job_worker.py` only in `_make_mt5_session`, `_fetch_mt5_account_balance`, one new defer helper, the balance call of `run_sync_trades_job`, the MT5 read block of `run_derive_broker_dailies_job` and two arms of `run_poll_allocator_positions_job`. `main_worker.py` is not touched.
</decisions>

<canonical_refs>
## Canonical References

- `.planning/debug/mt5-login-overrun.md`
- https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py : "If required, the MetaTrader 5 terminal is launched to establish connection when executing the initialize() call"
- https://www.mql5.com/en/docs/python_metatrader5/mt5login_py : `timeout` in ms; says the call is "forcibly terminated" at the timeout. Not what the gateway did on 2026-12-22 (silent 8 min 50 s).
- https://www.mql5.com/en/docs/python_metatrader5/mt5lasterror_py : `last_error()` returns the last code and text; -10005 is the internal timeout. There is no code 0 in the vendor's list: 0 is always ours.
</canonical_refs>

<deferred>
## Deferred Ideas

- Step 6, held until 155.2 passes.
- A login-stage -10005 still counts as a refused sign-in on the holdings poll, so a slow terminal can blame a working key (one PROD case, 2026-12-17). Not in the brief.
</deferred>
