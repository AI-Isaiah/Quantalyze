---
phase: 230-mt5nightly-every-mt5-nightly-derive-ends-done-on-its-first-a
plan: 09
subsystem: MT5 nightly evidence (MT5D-02)
tags: [mt5-terminal-lease, nightly-evidence, mt5d-02, prod-read]
requires:
  - phase: 230-08
    provides: the shipped lease (#1358), docs/runbooks/mt5-terminal-lease.md sections 5 and 6
provides:
  - "Nine consecutive passing nights, 2026-11-27 to 2026-12-05, recorded in docs/runbooks/mt5-terminal-lease.md section 6.7"
affects: [230-10]

requirements-completed: [MT5D-02]
status: complete
---

# Phase 230 Plan 09: Seven nights of MT5 derives on their first attempt Summary

**MT5D-02 is met. Nine consecutive nights, 2026-11-27 to 2026-12-05, each passed the runbook's pass rule, and two of them logged a cross-process wait, so the record is discriminating.**

## Lane proof (runbook 6.8, step 0)

Per the plan 09 reading taken by the earlier post-ship session (relayed to this records PR, not re-run
here): the night query ran on the private local-stack lane against the plan's seed and printed
`3|3|2|1|0|1|0|1|0`, the expected row. The "Lane proof PENDING" banner in the runbook is removed by the
records PR that carries this SUMMARY.

## Post-deploy checks (runbook section 5)

- Per the same earlier reading (relayed, not re-run here): (a), (c) and (d) passed.
- (b), the gateway variables compared across the two services, was NOT run: Railway variables are
  off-limits to agents. The substitute evidence is indirect: the lease table holds one job-class row (both
  services' derive and poll sites write the same terminal key, or there would be two), and the API service
  logged waits behind the other process on 2026-11-28 and 2026-12-03 (a wait can only happen if both
  processes contend for one lease row). This is weaker than reading the variables, and is recorded as such.

## Night 1

Night 1 is the first 00:40Z derive after the later of the two deploys and the PROD apply, all on 2026-11-26:

- #1358 merged at 11:07:01Z; the PROD migration apply run succeeded at 11:09:40Z;
- the backfill worker's deploy of the merge commit reported success at 11:07:47Z;
- the API service's deploy of the merge commit failed (11:20:19Z); the API first carried the lease with the
  next main commit, `19ee154a6`, deployed at 11:59:38Z.

So night 1 is **2026-11-27** (00:30 to 01:30Z window).

## Nights (runbook 6.7 format)

The night rows are the earlier plan 09 reading, relayed verbatim.

Window 00:30 to 01:30Z; `waited`, `unavailable` and `lost` are worker+api.

| Date (UTC) | jobs | done_first_attempt | second_attempts | not_done | ledger rows | poll second attempts | lease rows (job / validation) | waited | unavailable | lost |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-27 | 11 | 11 | 0 | 0 | 0 | 0 | 1 / 1 | 0+0 | 0+0 | 0+0 |
| 2026-11-28 | 14 | 14 | 0 | 0 | 0 | 0 | 1 / 1 | 0+1 (max 7763 ms, allocator_holdings) | 0+0 | 0+0 |
| 2026-11-29 | 15 | 15 | 0 | 0 | 0 | 0 | 1 / 1 | 0+0 | 0+0 | 0+0 |
| 2026-11-30 | 17 | 17 | 0 | 0 | 0 | 0 | 1 / 1 | 0+0 | 0+0 | 0+0 |
| 2026-12-01 | 15 | 15 | 0 | 0 | 0 | 0 | 1 / 1 | 0+0 | 0+0 | 0+0 |
| 2026-12-02 | 13 | 13 | 0 | 0 | 0 | 0 | 1 / 1 | 0+0 | 0+0 | 0+0 |
| 2026-12-03 | 15 | 15 | 0 | 0 | 0 | 0 | 1 / 1 | 0+2 (max 25965 ms, allocator_holdings) | 0+0 | 0+0 |
| 2026-12-04 | 13 | 13 | 0 | 0 | 0 | 0 | 1 / 1 | 0+0 | 0+0 | 0+0 |
| 2026-12-05 | 15 | 15 | 0 | 0 | 0 | 0 | 1 / 1 | 0+0 | 0+0 | 0+0 |

The lease columns are the table's state at the reading (2 lease rows in total, 0 live holds), not a
per-night history: the lease table keeps one row per terminal and class, so it cannot show a past night.

## Verdicts

- **Per night, pass rule (6.6):** all nine pass. `jobs` is at least 1, `done_first_attempt` equals `jobs`,
  `second_attempts`, `not_done` and `ledger rows` are 0, each lease class holds at most 1 row, and
  `mt5_xlease_unavailable` is 0 in both services.
- **Consecutive rule:** nine consecutive passing nights, more than the seven required.
- **Discriminating rule:** 3 logged cross-process waits over the nine nights (1 on 2026-11-28, 2 on
  2026-12-03, all in the API service at the `allocator_holdings` site). No wait exceeded the 150000 ms
  Pitfall 6 trigger (largest 25965 ms). The record is discriminating: the lease did serialize real
  contention and the derives still finished on the first attempt.
- **`mt5_xlease_lost`:** 0 on every night.
- **No budget changes:** no retry budget, watchdog threshold or lease constant was raised.
- **MT5D-02: met.**

## Closure bookkeeping (done in the records PR that carries this SUMMARY)

- `[175-NIGHTLY-MT5-DERIVE-CHECK]` is deleted from TODOS.md and named closed in the CHANGELOG entry, with
  a byte-equal VERSION and package.json bump.
- Pointers to the id outside .planning, CHANGELOG.md and TODOS.md: one, a comment in the applied migration
  `supabase/migrations/20261124120000_jobledger_attempt_failures.sql`. Applied migrations are not edited, so
  it stays as lineage.
