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

requirements-completed: [MT5D-03]
status: complete
---

# Phase 230 Plan 10: MT5 server-clock capture and replay Summary

**Ran on 2026-12-06. 11 of 11 active MT5 keys were captured, and both services were restarted healthy. A full replay reproduced 202's moved values exactly in all six measurable scopes, at 202's own 15-significant-digit precision: the full derive, with each side's own worker code, its exact time cut, its exact anchor and the clock in force. Of 202's 159 moved values: 130 are the clock switch; 8 are a change in the equity anchor between the two derives, with float rounding of at most 1e-9; and s8's 21 are not attributable because its strategy no longer exists. s2's 29 vanished winter rows are #1196 TINYBASE, proven by the replay rather than weighed. MT5D-03 is met (founder ruling 2026-12-06, "Keep open, full replay").**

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

### First pass: the deal fold, count level (superseded)

The first pass compared only the deal fold's `return days changed` (R) with 202's count (M), because 202's day sets are gone. R fell short of M by 25 values across the six measured scopes: s2 3, s5 4, s6 9, s9 3, s10 2, s13 4. Shown that a full derive was needed, the founder ruled on 2026-12-06: **"Keep open, full replay"**.

### Second pass: the full derive, replayed as it ran

**What 202 measured.** 202's per-scope lines carry size bands: low is |Δ| ≤ 1e-9, mid is ≤ 1e-6, high is anything larger. Its values were read through a database session that prints float8 at 15 significant digits. That is why 202 calls them "exact at 15 significant digits".

**What the replay does.** For each side of each 202 pair, it runs that side's derive:
- **Code:** the worker code that wrote it, checked out at its commit. c0 and b0 were written by `099a9f166947`; c1 and b1 by `ba3c9012858e`. Railway's deploy statuses show `ba3c9012858e` was deployed for the b1 nightly, and its fold code is identical to the `50594c75034a` deploy.
- **Ledger:** the captured deals, cut at the instant of that derive.
- **Anchor:** the derive's own equity and balance, read from `api_key_nav_marks` (written per derive).
- **Clock:** 7200 for c0 and b0, `us` for c1 and b1.

It then compares the two sides by 202's own rule: days strictly before the base side's last day, a value counted as changed when its 15-significant-digit text differs, and banded by |Δ|.

**Anchor exception, s6 b1:** that side's stored mark disagrees by 2268.82 with the ledger's own cumulative cash at the derive instant (s6 trades actively). The anchor used is the ledger-consistent balance at that instant. For every other side, the mark agrees with the ledger.

**Ablations, to separate the causes:**
- **clock only:** c1's code, cut and anchor, run under 7200 against `us`;
- **inputs only:** both sides under `us`, each with its own code, cut and anchor;
- **code only:** c1's cut, anchor and `us` clock, with c0's code against c1's code.

| Scope | Pair | 202 band low/mid/high | Full replay low/mid/high | High-band first..last, replay = 202 | Clock only | Inputs only (no clock) | Code only | Vanished (replay / 202) |
|---|---|---|---|---|---|---|---|---|
| s2 | c0 to c1 | 3/0/21 | **3/0/21** | 2025-10-30..2026-08-08 | 3/0/21 | 0/0/0 | 0/0/0 | 29 / 29 |
| s5 | c0 to c1 | 4/0/17 | **4/0/17** | 2026-03-25..2026-08-08 (202's last changed day 2026-10-01 is a replayed low-band day) | 7/0/17 | 6/0/0 | 0/0/0 | 0 / 0 |
| s6 | b0 to b1 | 9/0/22 | **9/0/22** | 2026-07-29..2026-10-28 | 9/0/22 | 0/0/0 | 0/0/0 | 0 / 0 |
| s8 | c0 to c1 | 0/0/21 | not measured | none | none | none | none | none |
| s9 | b0 to b1 | 3/0/21 | **3/0/21** | 2025-10-30..2026-08-08 | 3/0/21 | 0/0/0 | 0/0/0 | 29 / 29 |
| s10 | b0 to b1 | 2/0/15 | **2/0/15** | 2026-04-06..2026-08-08 | 2/0/15 | 0/0/0 | 0/0/0 | 0 / 0 |
| s13 | c0 to c1 | 4/0/17 | **4/0/17** | 2026-03-25..2026-08-08 (2026-10-01 as for s5) | 7/0/17 | 6/0/0 | 0/0/0 | 0 / 0 |

(s8's 202 band is not in this table's source lines. 202 reports its statistics as identical to s5 and s13.)

### Attribution

| Scope | M | Clock switch | Anchor change between the derives (float rounding, at most 1e-9) | Not attributable | Basis |
|---|---|---|---|---|---|
| s2 | 24 | 24 (21 high, 3 low) | 0 | 0 | no value moves without the clock; the clock alone reproduces all 24 |
| s5 | 21 | 17 (high) | 4 (low: 2026-04-17, 05-12, 05-26, 10-01) | 0 | the 4 low days are in the inputs-only set and in none of the clock-only set |
| s6 | 31 | 31 (22 high, 9 low) | 0 | 0 | as s2 |
| s8 | 21 | 0 | 0 | 21 | the strategy no longer exists, so its key cannot be named; a bounded SELECT found no derive job to resolve it |
| s9 | 24 | 24 (21 high, 3 low) | 0 | 0 | as s2 |
| s10 | 17 | 17 (15 high, 2 low) | 0 | 0 | as s2 |
| s13 | 21 | 17 (high) | 4 (low, same days as s5) | 0 | as s5 |

**Totals:** 159 moved values, of which 130 are the clock switch, 8 are the anchor change and 21 are not attributable (s8, strategy gone). The 25 left over by the first pass split into 17 clock switch and 8 anchor change.

**The low band explained.** The derive anchors each NAV series to the account's live equity on the derive day and rolls it back through every later day's P&L. Two derives that differ in the clock, or in the anchor and the deals after it, compute mathematically equal earlier values through a different chain of float operations. A last-digit difference then shows at the 15th significant digit on a few days. For s2, s6, s9 and s10 the only difference is the clock, because their anchors and ledgers did not change across the pair. For s5 and s13 the anchor moved from one derive to the next (a realized loss settled on 2026-11-04), and it is the anchor that crosses the digit on those 4 days. In 202's vocabulary these are `float_rounding` with `anchor_changed`.

**s2's 29 vanished winter rows (2025-11-17 to 2025-12-15), and s9's 29 in the b0-to-b1 pair:**
- The full replay drops exactly these 29 dates on the c1/b1 side. The code-only ablation drops them too, and the inputs-only replay drops them; the clock-only one does not.
- **They are #1196 TINYBASE**: the c1/b1 worker carries #1196, and its tiny-base rule leaves those days out.
- This replaces the first pass's "weighed, not proven". **Never the clock.**

**The current derive equals the fold.** The current-code fold reproduces today's stored values to 15 significant digits on the months checked. The stored per-month aggregates for s2, s5, s9, s10 and s13 equal the fold to 12 decimals through September 2026. For these scopes, then, the epilogue after the fold (marks, flows) does not change the stored return values; the fold is the part that moves them.

## What the replay cannot show (runbook section 8)

- what the worker actually executed (the 7200 and `us` windows are the repo's record of the settings, not a read of Railway variables);
- days after the capture's own ledger;
- that the broker's deal list has not grown since 202's captures (new winter days do not move under 7200 versus `us`).

## MT5D-03 verdict: met

Every moved value of 202's seven MT5 scopes is attributed: to the clock switch (130), to the change in the equity anchor between the two derives (8), or, for s8 (21), named not attributable with its reason. The full replay reproduces 202's bands, counts and boundary days exactly in all six measurable scopes, and the ablations show which input produces each value. SC-3 holds.

## Closure bookkeeping (done in this records PR)

- `### 202-MT5-CLOCK-LEAD-01` is deleted from TODOS.md and named closed in the CHANGELOG entry, with a byte-equal VERSION and package.json bump.
- Its pointers in `docs/runbooks/mt5-clock-replay.md` (header and section 1) are fixed in the same PR.
