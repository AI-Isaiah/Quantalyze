---
phase: 262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored
plan: 02
subsystem: analytics-service
tags: [okx, restore, prod-write, csv_daily_returns, unit_segments, proof-01]
requires: [262-01]
provides:
  - "2026-08-02..08-19 restored on the three OKX strategies (54 csv rows, 3 USD segments), 08-20..08-26 left at zero"
  - "archive-rebuild docstrings that no longer claim derive parity"
affects: [analytics-service/services/okx_archive_rebuild.py]
tech-stack:
  added: []
  patterns: ["one guarded DO block with a marker guard first", "PROOF-01 neuter from a byte backup on a throwaway cluster"]
key-files:
  created: []
  modified:
    - analytics-service/services/okx_archive_rebuild.py
decisions:
  - "Founder gate 2026-11-28: restore approved as planned, option csv-and-segments, 08-19 booked as a transfer (A1 yes), Momentum Sphinx 08-12 value used (A2 yes), updated_at stamped (A4 yes), per-key rows routed to a follow-up"
  - "Approved table = the regenerated closed-form values; they agree with the founder-presented 3-decimal table on all 18 days (coordinator decision, option a, after the research table missed the regenerated values by up to 4.6e-6 percentage points)"
metrics:
  tasks: 3
status: complete
actuals:
  tasks: 3
  commits: 1
plan_head_before: afe7dfac1b8def62208bfe0bfc9d9c5ac67c9bf7
plan_head_after: 611228fba
---

# Phase 262 Plan 02: restore of August 2026 on the three OKX strategies Summary

The three OKX strategies carry realized rows for 2026-08-02..08-19 again, with the 08-19 transfer booked as a flow: 54 `csv_daily_returns` rows and the same 18 points in each strategy's USD unit segment were rewritten in one guarded PROD transaction, then recomputed through the product's own job. The window now compounds to -2.2756% instead of about -0.09%.

## Gate answer (Task 1)

Recorded verbatim from the coordinator on 2026-11-28: restore "Approve as planned (Recommended)"; scope "Rows and chart line (Recommended)" = `csv-and-segments`; A1 yes (the 08-19 movement is a transfer); A2 yes (Momentum Sphinx's 08-12 value); A4 yes (`updated_at` stamped); per-key rows "Route to follow-up (Recommended)".

## Approved-table decision

Task 2's closed form regenerated all 18 values from stored data. The closure held to 4.9e-17 of the opening level (the plan's tolerance was one cent). The regenerated values missed the research table by up to 4.6e-6 percentage points, over the plan's 1e-6 tolerance, so the script refused and the plan stopped. The coordinator then decided (option a): approved table = regenerated closed-form values; they agree with the founder-presented 3-decimal table on all 18 days. The literals in the closure script were replaced by the 6-decimal regenerated table; the 1e-6 tolerance against them stayed. A2 evidence: with Alpha Centauri's 08-12 amount instead of Momentum Sphinx's the closure misses by 0.031% of the opening level.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 2 (step 1) | 611228fba | docs(262-02): the archive rebuild names that the derive now bounds OKX funding by the bills reach |

Task 2's other work and all of Task 3 touch only the untracked kit, the throwaway lane and PROD data. `commits: 1` is measured from the ledger (`git rev-list --count plan_head_before..HEAD` before this SUMMARY commit); `plan_head_after` is that commit.

The docstring commit changes only docstrings and one comment: the AST with every docstring blanked equals the merge-base's, and the three archive test modules pass (246 passed).

## Deploy evidence (Task 3 preconditions)

- PR #1430 merged as 22e5152fd. Main CI on it was green.
- The analytics API `/health` reported `git_sha` 22e5152fd (ancestor check passed).
- The backfill worker's live deployment was 69e4b4d48, one commit after the merge commit (ancestor check passed, read with the Railway CLI, no variables). A second API deployment of 69e4b4d48 was still queued when the write ran; the serving API deployment was the merge commit, so both serving components descended from it.
- Marker query named PRODUCTION immediately before the write; 0 in-flight compute jobs for the three strategies and their account's OKX keys; UTC time 18:23, outside 00:00-01:45.

## First attempt refused, and the fix

The first run of `restore.sql` (18:19 UTC) refused with `restore: expected 54 rows updated, got 4` and wrote nothing (the block is atomic; a re-read showed every csv row unchanged).

Root cause: the before-capture was not exact. The PROD session reads with `extra_float_digits = 0`, so `daily_return::text` returned 15 significant digits and only 4 of the 54 rows round-trip. The exact-match WHERE clause matched only those. The lane proof had missed it because its synthetic values were exact.

Fix, approved by the coordinator with the founder's approval unchanged (it tightens the match; values and scope are the same):

1. Exact re-capture with `float8send` hex. It differs from the 15-digit capture by at most 5e-19 absolute.
2. The restore and rollback WHERE clauses compare `float8send` bytes (bit-exact), plus a new post-update assertion in each that 54 rows hold the target value bit for bit. ROW_COUNT 54 and 3 stayed.
3. Lane re-proof with a fixture whose values are not round-trippable at 15 digits (54 of 54), the nine variants, a tenth variant (a before-capture rounded to 15 digits, the exact failure mode), the rollback, and a rehearsal of the exact rendered files on a fixture built from the real before state.

Lesson for any future hand write: capture floats with `float8send` or at `extra_float_digits = 3`, never default text.

## The write and its readback (second run, 2026-11-28 18:23:52Z)

`restore.sql` ran once through the CLI and committed. Readback, per strategy: 25 rows in 08-02..08-26, 18 equal to the restored values, 7 zero rows on 08-20..08-26.

Re-read afterwards (every read had `marker_is_prod` = 1):

| Check | Result |
|---|---|
| csv rows in the window | 75 (3 x 25), 54 bit-equal to the restored values, 54 stamped with a newer `updated_at`, 21 exactly 0 |
| csv rows outside 08-02..08-19 (78 rows, 07-25..09-06) | all 78 identical in value and `updated_at`; same key set, no row inserted or deleted |
| USD segment points (3 strategies) | 18 points changed per strategy, each within 2.6e-15 relative of the restored value; all other points, the coin segment, the key binding and every other key identical; point count and order unchanged |
| csv and segments after the recompute | identical to right after the write |

Known limit of the segment write: the segment points are stored as 15-digit JSON numbers, so they equal the csv values to 2.6e-15 relative, not bit for bit (csv is exact). Within the 1e-12 tolerance the plan's planning read used (25 of 25 equal per strategy); the readback's strict equality counter shows 8 of 25 for that reason, and it is not a defect.

## Recompute (Task 3 step 2)

`enqueue_compute_job(kind compute_analytics_from_csv)` once per strategy through the product RPC. All three jobs reached `done` on the first attempt within about 2 minutes; `computed_at` moved to 18:25 UTC for each, after the 18:23:52 write. `series_provenance` is unchanged (digest equal before and after) for all three. No derive was enqueued.

## Headline before and after (percentages)

| Strategy | Cumulative return | CAGR | Sharpe | Max drawdown | Volatility (after) |
|---|---|---|---|---|---|
| Alpha Centauri | 2.64% to 0.39% | 5.18% to 0.76% | 0.35 to 0.14 | -9.83% to -11.38% | 21.00% |
| Momentum Sphinx | 2.99% to 0.74% | 5.23% to 1.29% | 0.35 to 0.17 | -10.80% to -12.75% | 21.52% |
| Phoenix Protocol | 2.63% to 0.38% | 3.48% to 0.51% | 0.29 to 0.12 | -11.52% to -13.46% | 17.48% |

Volatility before was not captured (the plan listed four headline figures), so only the after value is reported. Cumulative return falls by about 2.2 points per strategy, as expected: the window moves from about -0.09% to -2.28%.

## PROOF-01 (lane outputs, ids removed)

All on a throwaway PostgreSQL 16 cluster from `scripts/pg-lane/run.sh`, never PROD; no cluster or container was left running.

- Positive run: `GATE positive restore: 54 csv rows and 3 segments (54 points) restored, 21 zero rows and every other row unchanged`, then `GATE rollback: fixture back to its before state exactly`.
- Ten refusal variants, each three ways: refused with its own message and the fixture unchanged; guard neutered, giving `GATE RED: the refusal variant changed a fixture row or segment` (exit 3); neutered file restored by `cp`, silent `cmp`, rerun refused again; then a clean positive rerun GREEN. All ten PASS:
  - marker mismatch and NULL marker: `marker query did not name PRODUCTION; refusing to continue`
  - clock at 00:30: `clock: inside the daily chain 00:00-01:45 UTC; refusing to continue`
  - renamed strategy: `identity guard: the ids do not resolve to the three named okx strategies on one venue account`
  - pending job: `in-flight guard: a compute job is in flight for these strategies or their venue account keys`
  - 76th row: `count guard: expected 75 window rows with 21 zero rows on 08-20..08-26, got 76 rows and 22 zero rows`
  - non-zero 08-22 row: the same guard, `got 75 rows and 20 zero rows`
  - one before value drifted: `restore: expected 54 rows updated, got 53`; neutering the row-count check alone is still refused by the new post-update check (`53 of 54 rows hold the restored value bit for bit`), so both layers are neutered for the RED
  - one segment point drifted: `segment guard: 53 of 54 segment points hold their csv value exactly once`
  - before-capture rounded to 15 digits: `restore: expected 54 rows updated, got 0`; same two-layer neuter
- Closure script: deleting the 08-12 Momentum Sphinx amount gave RED (`closure`, miss ratio 4.4e-3); one approved literal changed in the 6th decimal gave RED (`approved_table`, miss 1.4e-6 pp); each restored with `cp` and a silent `cmp`, then GREEN.
- Rehearsal of the exact rendered restore and rollback on a fixture built from the real before state: restore 54 rows and 54 segment points, rollback exactly back.

## Deviations from Plan

**1. [Rule 3 - input availability] Holdings anchor.** Only two of the three strategy keys have holdings rows (the third has none). The anchor used every USDT row present for the one account; they are identical to the cent on 08-20..08-27, with no derivative holding on those days. Accepted by the coordinator.

**2. [Rule 1 - Bug] Before-capture precision.** See "First attempt refused, and the fix". The refusal wrote nothing; the fix tightened the guard and was re-proven before the second run.

**3. Strategies are bit-close, not bit-identical.** The stored funding-only values of the three strategies agree at the research table's 4 decimals and differ by at most 2e-7 percentage points, so the guards compare each strategy's own captured value.

## Routed limits

1. Finding 2: 100 key-mode `csv_daily_returns` rows on the account's 4 OKX keys are flattened (18 funding-only rows per key on 08-02..08-19; two keys do not equal the strategy values). Not written here. A data-integrity item for the coordinator to route; it needs per-key values and a founder decision.
2. The stitched OKX member (`_reconstruct_ccxt_member`, D-05). A recorded routing, not plan 03. PROD holds no OKX composite member; the trigger is the first one.
3. The sparse first-mark case from 262-REVIEW-FIX. A recorded routing with a deadline of 2027-01-27, when the reach reaches the earliest OKX first mark (2026-10-26).
4. Not applicable: `csv-and-segments` was chosen, so the chart's USD line agrees with the headline.
5. The archive rebuild's remaining functional gap (the reach on the live-only call, an anchor for a unit-switched account, per-day calibrate output). Owner: whoever chooses the archive route. This plan only corrected its docstrings.
6. Segment points are 15-digit values (equal to csv within 2.6e-15 relative), and volatility before the write was not captured. Both recorded here, neither needs action.

## Post-check for the verifier

After the next nightly derive (after 01:45 UTC), re-read the csv window and the three USD segments. The 54 rows and 54 segment points must still hold the restored values, because the reach guard is live on the API and worker. A change means the guard did not hold and the restore must be redone.

## Known Stubs

None.

## Threat Flags

None.

## Self-Check: PASSED

The docstring commit exists on the branch, the kit files named above exist, and the readbacks above were taken from PROD after the write.
