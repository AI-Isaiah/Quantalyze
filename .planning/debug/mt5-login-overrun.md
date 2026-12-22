---
status: root_cause_found
trigger: nightly MT5 derives ended failed_final on 2026-12-09, 12-17, 12-18 and 12-21 (Sentry QUANTALYZE-1K, 2S)
created: 2026-12-22
updated: 2026-12-22
---

Read-only investigation by a background agent, 2026-12-21 23:17Z. Its report is a claim to re-measure before a fix is planned. Labels only.

## Cause
- Proven: switching the shared terminal to another account often outlasts our 30 s client limit (`MT5_REQUEST_TIMEOUT_S`). We give up and release the lease while the login still runs in the gateway (typically 33-160 s, worst about 190-370 s). The gateway answers nobody meanwhile, so the next job or the monitor also burns 30 s. Three hits end a job.
- Proven: all 7 QUANTALYZE-1K events fired 30-33 s after the tick started, not 250 s. rpyc's timeout is Python's `TimeoutError`, and `mt5_relogin.py` reports it as the 250 s budget.
- Inferred: the stuck call is `login()`, not `initialize()`. The settle failure has the same background: `_settle_deal_history` has 30 s for three full reads, now about 18-20 s each at 3,138 deals.
- Unknown: why the terminal slowed from about 12-03 and again from 12-15 (same derive: 14-16 s before, 62-130 s now).
- Ruled out: two services sharing the terminal, one broker, weekends, the 12-21 Supabase outage, gateway CPU, memory or redeploy.

## Damage
- A failed night does not fully heal: the next mark covers both days. Permanent flagged gaps: FX-AI_V 12-17, Test 12-08. UC244-35x-MAS 12-20 is expected to be one too.
- A login-stage -10005 counts as a refused sign-in, so a slow terminal can blame a working key (MM2 holdings poll, 12-17 01:05Z).

## Fix direction
1. On a login transport timeout keep the lease, wait (bounded) for the gateway to answer, then log in again to the same account. Open the connection inside the lease. The derive's 100 s outer bound must allow for the wait. Files: `mt5_client.py`, `mt5_read.py`, `job_worker.py`, `allocator_positions.py`, `mt5_concurrency.py`.
2. Settle check: poll `history_deals_total`, then one full read. Confirm that mt5linux 0.1.9 exposes it.
3. QUANTALYZE-1K text: tell a 30 s transport timeout from the 250 s budget.
4. Ops, founder's call: a supervised gateway restart, with evidence captured first. No proof that it helps.

P-12: 1-3 change no formula or stored value. Refilling a gap would move an MT5 figure and is held. FX-AI_V is a 155.2 parity account, so its 12-17 gap may matter to that comparison.

## Corrections and restart preparation (2026-12-22, second read-only agent)
- Account switches slowed from 12-09, not 12-03 (login median about 1.0 s with 0 timeouts on 12-01..12-08). The deal-history read slowed on 12-03 and again from 12-15 (median 5.9 s or more every night since; about 1 s before).
- It comes and goes with no restart: 12-10, 12-12 and 12-16 had 0 login timeouts. One good night after a restart proves nothing; look for 3 nights in a row at 0-1 timeouts and a history read back near 1 s.
- Restart (not redeploy) of `mt5-gateway` has a precedent on 2026-09-15: the terminal came back authorized in about 4 minutes, nobody logged in. The automatic house login is unproven: refused -6 on 12-12 06:52Z and 12-21 00:48Z, recovered by the next tick.
- Quiet window 02:36-03:20Z, avoiding :25-:36.
- Side finding: the prod-prober's MT5 check is blind (`Unauthorized` on `RAILWAY_API_TOKEN`; no prober connection since 12-01) while its workflow reports success.

## Restart 2026-12-22
- Volume backup `before-restart-2026-12-22` at 11:27Z. The last nightly before it was the worst so far: 10 MT5 jobs failed_final (7 holdings polls, 3 derives: MM2, Test, UC244-35x-MAS).
- 11:37Z restart of `mt5-gateway`: the old container stopped, the new one did not start ("setting up OCI Hooks: executing [stacker-hooks precreate]: exit status 2"); a second restart at 11:44Z failed the same way.
- 11:46Z redeploy of the same image and volume (founder approved): failed about 5 times, then started at 11:50:14Z. Gateway down about 11:38-11:51Z.
- Any comparison with the before table starts from the 2026-12-23 00:40Z nightly.
