---
phase: 230-mt5nightly-every-mt5-nightly-derive-ends-done-on-its-first-a
plan: 10
subsystem: MT5 server-clock replay (MT5D-03)
tags: [mt5, clock-replay, capture, prod-read, mt5d-03]
requires:
  - phase: 230-03
    provides: scripts/mt5offset_dry_run.py --days-out, docs/runbooks/mt5-clock-replay.md
  - phase: 230-08
    provides: the shipped phase (#1358)
provides:
  - "The capture and replay run of 2026-12-06 and a per-scope, count-level attribution of 202's MT5 moved values"
affects: []

requirements-completed: []
status: complete
---

# Phase 230 Plan 10: MT5 server-clock capture and replay Summary

**Ran on 2026-12-06. 11 of 11 active MT5 keys were captured, and both services were restarted healthy. Of 202's 159 moved values in the seven scopes, 113 are consistent with the clock switch at count level and every moved day lands in US summer. 25 are left without a named cause, and s8's 21 could not be measured because its strategy no longer exists. Whether MT5D-03 is met with that residual is a founder decision (see "MT5D-03 verdict").**

## Founder override recorded (deviation policy)

D-02 had the coordinator run the capture, never a phase agent. On 2026-12-06 the founder answered "How should 230 close?" with **"Rebuild and run now"**. That covered rebuilding the script, getting it reviewed, running the `railway ssh` capture in the PROD backfill container and restarting both services. The run below was executed by an agent under that ruling. The override is also recorded in `230-CONTEXT.md` and in the ROADMAP Phase 230 section.

## Script provenance and review

- The script reviewed in plan 10's first pass (sha256 `36aa23fe…`, 4083 bytes) was **recovered byte-exact** from the session transcript; it hashed to the hand-off record's value.
- **Write review re-run at the deployed sha `9ca2bbd60`** (both services deployed it; `git diff --stat e45f356f 9ca2bbd60 -- analytics-service` was empty). Against the reviewed sha `8dbe2a60d`, four of the nine step (0) files changed (#1344, #1358, #1374):
  - `mt5_client.py` +36: `Mt5ServerMismatchError`, a fixed-message subclass of `Mt5AccountMismatchError`;
  - `mt5_probe.py` +69/-5: `assert_expected_server` and `mt5_session_server_verdict`, both pure compare-and-raise;
  - `mt5_read.py` +67/-30: the PRE and POST server brackets in `read_mt5_deal_ledger`;
  - `mt5_xlease.py`: one docstring line.
  The section 5 grep found only the two known write sites. Both are reachable only through `mt5_terminal_lease`, which the script never calls: the `cron_runs` insert in `mt5_handover`, and the `.rpc(` call in `mt5_xlease`. `order_check` is reachable only from `run_probe`, and `Mt5Client` has no `order_send`. **No path from the script writes to a broker account or to the database.** The login uses the investor (read-only) password.
- **Offline proof at `9ca2bbd60`** (the plan 10 harness, recovered from the transcript):
  - all proofs (a) to (f) pass, plus a new (d2): a server-bracket refusal records its class only;
  - the contract check prints `capture-contract: OK`;
  - the dry run plus the section 7 arithmetic printed counts on the synthetic set.
  The harness itself had a defect: its mismatch fake built the exception with the wrong signature, so it raised `TypeError` instead. It was fixed, and the script under test was not changed.
- **Leaf review (gsd-code-reviewer), round 1: BLOCKED on one MEDIUM (M1).** structlog is unconfigured in a bare `python3 -c` process, so its `mt5.stage` events print to stdout. That broke the contract that stdout carries only CAPTURE lines, and it put the gateway host:port into the raw capture file. The fix redirects them:
  - `OUT = sys.stdout; sys.stdout = sys.stderr` at module level;
  - `progress()` and the CAPTURE-JSON line write to `OUT`.
  A new harness proof emits a real `mt5.stage` event: it goes red on `36aa23fe` and green on the fix. Eight deliberate breaks, including "stdout swap removed", were each caught.
- **Round 2: `VERDICT: CLEAN (no MEDIUM+)`.** No line on the stderr path carries a password, a login or a raw server name. The LOW findings are recorded in this SUMMARY only:
  - the abort path can wait for the executor join;
  - the connect sits outside the bound;
  - an unleased login can move the terminal under a concurrent job (accepted by design; mitigated by the quiet window);
  - raw deals sit in scratch.
- **The script that ran: sha256 `b6fe136ae0afc815032d25c81793a835c238a661b2afaa8959d3a4de59b2c6f3`, 4333 bytes.** It is in no tracked path.

## Run record (counts and times only)

- **Freeze:** main head `9ca2bbd60`. No open PR had auto-merge set and no main workflow was running. Both services ran a SUCCESS deployment of that head.
- **Marker verdict:** the database marker named PRODUCTION, read alone, before each group of SELECTs.
- **Quiet window, 08:39:21Z.** The kind list was re-read from `job_worker.py`'s dispatch ladder, and all kinds were counted, not only the runbook's six.
  - Result: 2 `poll_positions` running, 0 queued, 0 retry-waiting, 0 live lease holds.
  - **Deviation from "all must be 0":** both running jobs were on OKX keys (attempt 1, created 08:34Z) and cannot touch the MT5 terminal, so the run went ahead.
- **Capture (step 3):** `railway ssh` into the backfill service, 08:39:49Z to 08:43:08Z, ssh exit 0. The fallback was not needed.
  - **11 keys: 11 captured, 0 not captured.** No `Mt5AccountMismatchError`, so step (4) did not apply.
  - stdout held exactly 11 progress lines and 1 JSON line. stderr held the `mt5.stage` lines and no abort or traceback.
  - Local deviation: container stderr was written to a scratch file, not shown in the operator terminal, because it carries the gateway host:port.
  - Nothing was written inside the container; the script ran from `exec` in memory.
- **Restarts (step 5):**
  - before each restart, every kind showed 0 running, 0 queued and 0 retry-waiting, and 0 live holds (08:43:46Z and 08:47:36Z);
  - backfill: shutdown 08:44:04Z, worker start and `Healthz server listening on port 8080` at 08:44:23Z, then claim and watchdog loops every 30 s;
  - API: startup complete 08:48:20Z, boot heal `already_authorized`; `GET /health` returned HTTP 200, `status: ok`, `git_sha` `9ca2bbd60`, worker tick 16 s old, `config_ok: true`.
  The `railway restart` CLI did not return after either restart, but both restarts took effect and were confirmed from the deploy logs.
- **Replay (step 6), at `9ca2bbd60`:**
  - `--legacy-offset-s 7200 --rule us` exited 0: 11 keys, all `rebuild`, none `not measured`;
  - the 10800 control exited 0 and printed the capture-offset mismatch warning, as designed.

## Scope map (step 7)

188's `map.json` and 202's scratch day sets no longer exist. The map was rebuilt by SELECT, with labels in scratch only, using 188-12's rule: strategies with a key, in ascending id order, created before the b0 capture. Today 13 such strategies remain, against 188's 16.

- The surviving labels keep 188's order.
- Each survivor's first stored day equals the first day 188-12 recorded for its label (s1, s2, s3, s4, s5, s6, s7, s9, s10 and s13; s14 is within three days). This holds once recorded s8, s11 and s12 are taken as gone.
- s2 and s9 resolve to keys that replay identically, which agrees with 202's statement that their vanished days are the same days.
- **s8 is not measured.** Its strategy no longer exists or has lost its key. A bounded SELECT for early-November derive jobs on a strategy without a key found none, so its key cannot be named. Its 202 statistics are identical to s5 and s13, but that is not a measurement.

## Per-scope attribution (counts only)

**Comparison level: COUNT LEVEL, the weaker one.** 202's day sets are gone, so the day-set arithmetic of section 7 cannot run.

- M is 202's moved count and R is the replay's `return days changed`.
- "Attributed to the clock switch" is therefore an upper bound (at most R), and "another cause" a lower bound (at least M − R).
- "Predicted but not observed" cannot be determined.
- The 10800 control is listed for context only.

| Scope | Pair | M | R | Attributed to the clock switch | Another named cause | Not attributable | Boundary check against 202's tracked days | Control R (10800) |
|---|---|---|---|---|---|---|---|---|
| s2 | c0 to c1 | 24 | 21 | at most 21 | none named | at least 3 (count level cannot say which) | first 2025-10-30 and last 2026-08-08 both equal 202's; the first precedes the 2025 US fall change (2025-11-02); every moved day in US summer | 6 |
| s5 | c0 to c1 | 21 | 17 | at most 17 | none named | at least 4 | first 2026-03-25 equals 202's; **last 2026-08-08, 202 says 2026-10-01**; every moved day in US summer | 4 |
| s6 | b0 to b1 | 31 | 22 | at most 22 | none named | at least 9 | every moved day in US summer (2026-07-29 to 2026-10-28) | 8 |
| s8 | c0 to c1 | 21 | not measured | none | none | 21 (key cannot be named: strategy gone) | none | none |
| s9 | b0 to b1 | 24 | 21 | at most 21 | none named | at least 3 | every moved day in US summer | 6 |
| s10 | b0 to b1 | 17 | 15 | at most 15 | none named | at least 2 | every moved day in US summer | 4 |
| s13 | c0 to c1 | 21 | 17 | at most 17 | none named | at least 4 | first 2026-03-25 equals 202's; **last 2026-08-08, 202 says 2026-10-01**; every moved day in US summer | 4 |

**Totals:** M 159. Measured scopes: M 138, R 113, residual 25. s8: 21 not measured.

The residual is **not** parked under #1196 TINYBASE or #1205 gap closure. 202's own codepath judge read every candidate commit against the changed-day kinds and entered none as producing one. One unconfirmed lead is the section 7 metric caveat: the dry run folds the deal ledger, while the stored values come from the full derive (anchor, marks, flows epilogue). That lead is named here and not counted.

**s2's 29 vanished winter rows (2025-11-17 to 2025-12-15, exactly 29 calendar days):**
- 29 of 29 are present in the current fold's `target_return_days`, and 29 of 29 in the legacy fold.
- Under the runbook rule, present means the current fold would write them, so their absence from c1 points at a storage-side delete, consistent with #1205 gap closure.
- But 202-REPORT also records them as the same days as s9's stated tiny-base days, which points at #1196 TINYBASE.
- **Weighed, not proven; both leads are named. Never the clock:** 7200 and `us` agree in winter.

## What the replay cannot show (runbook section 8)

- what the worker actually executed (the 7200 and `us` windows are the repo's record of the settings, not a read of Railway variables);
- days after the capture's own ledger;
- that the broker's deal list has not grown since 202's captures (new winter days do not move under 7200 versus `us`).

## MT5D-03 verdict: founder decision needed

- Every replayable moved value was replayed under both clock settings, from a capture this run made. 113 of 159 are consistent with the clock switch at count level, and every moved day is in US summer.
- The plan's own wording admits "not attributable with its reason". ROADMAP SC-3 and REQUIREMENTS MT5D-03 do not: they say each moved value is "attributed to the clock switch or to another named cause".
- The 25 residual values and s8's 21 have no named cause. This plan therefore does **not** mark MT5D-03 complete. The founder decides whether:
  - the count-level record closes SC-3, with the 46 named not attributable;
  - or SC-3 stays open (for example, a follow-up that replays the full derive rather than the fold).

## Closure bookkeeping (for the records PR that closes the phase, once the verdict allows it)

- Delete `### 202-MT5-CLOCK-LEAD-01` from TODOS.md and name it closed in the CHANGELOG entry, with a byte-equal VERSION and package.json bump.
- Fix its pointers in `docs/runbooks/mt5-clock-replay.md` (header and section 1) in the same PR.
