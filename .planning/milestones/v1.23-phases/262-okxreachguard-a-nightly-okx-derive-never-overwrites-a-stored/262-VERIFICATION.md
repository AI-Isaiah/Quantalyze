---
phase: 262-okxreachguard-a-nightly-okx-derive-never-overwrites-a-stored
verified: 2026-11-28T18:40:00Z
status: passed
score: 5/5 must-haves verified
verified_at_sha: fabbf157993e62ce6095000f7b990b21bf0f9c9e
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/services/unit_switch_series.py
  - analytics-service/services/broker_dailies.py
  - analytics-service/services/okx_archive_rebuild.py
  - analytics-service/tests/test_okx_reach_guard.py
  - analytics-service/tests/test_nav_mark_before_refusal.py
  - src/lib/factsheet/mark-gap-days.ts
  - src/lib/factsheet/fetch-and-build-payload.ts
  - src/lib/factsheet/types.ts
  - src/app/factsheet/[id]/v2/MetricsColumn.tsx
  - src/app/factsheet/[id]/v2/page.tsx
behavior_unverified: 0
overrides_applied: 0
human_verification_resolved: "2026-11-29, both items resolved; see ## Human Verification Results"
---

# Phase 262: OKXREACHGUARD Verification Report

**Phase Goal:** Three defects from the `okx-headline-drop` debug session are fixed: (1) a nightly OKX derive never overwrites a stored day older than the bills reach, (2) the flattened August days are restored, (3) a refused derive keeps its balance reading and viewers see the mark-gap days.
**Verified:** 2026-11-28
**Branch:** `gsd/phase-okx-reach` at the sha above. Plan 01 code is on main via #1430 (`22e5152fd5`); plans 02-04 code is on this branch (PR #1432, open, not merged).
**Status:** passed (2026-11-29, after both human items resolved)
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A derive whose funding reaches further back than the OKX bills reach leaves a stored `csv_daily_returns` row before the reach unchanged, in strategy mode on the non-switched and the switched path | VERIFIED | `_okx_bills_reach_day` at `job_worker.py:6094`. Passed as `realized_reach_start` at the non-switched call (`:11097`, OKX only) and as `bills_from_day` at the switched call (`:11013`). `build_switched_series` bounds USD-side funding by `day_iso < bills_from_day`. `unit_switch_series.py` and `broker_dailies.py` have no diff against main (`22e5152fd5`), and `job_worker.py` carries no reach or `covered_from` change since it, so the branch carries exactly what #1430 shipped. I ran `test_okx_reach_guard.py` and `test_nav_mark_before_refusal.py`: 28 passed. I then replaced the non-switched kwarg with `realized_reach_start=None`: `6 failed, 10 passed`, including the stored-row survival arm. Restored from a byte backup, `cmp` silent, 28 passed. The review-driven first-mark fix (R2-01/R2-02) is also pinned (`TestNightlyFirstMarkRow`, red under the same neuter). |
| 2 | Binance and Bybit derives are unchanged (both pass no reach) | VERIFIED | The kwarg is `... if venue == "okx" else None`. `TestOtherVenuesPassNoReach[bybit]` and `[binance]` pass and go RED when the OKX-only condition is dropped (plan 01 N4, recorded verbatim in the SUMMARY). Venue read windows traced by the review: Bybit realized and funding both 365 days, Binance both from inception. |
| 3 | After the restore, the three OKX strategies carry realized rows for 2026-08-02..08-26 again, the 08-19 step is a flow and not a return, and the headline before and after is reported | VERIFIED (as of 2026-11-28 18:30 UTC) | Read PROD read-only. Marker query returned the PRODUCTION marker first. For each of the three strategies: 18 rows on 08-02..08-19 all stamped with the restore's `updated_at`, 7 rows on 08-20..08-26 all exactly 0, window compound -2.2756 percent (restore SUMMARY claim: -2.2756). 08-03 carries a -3.77 percent loss. The 08-19 return is -0.0074 percent, so no transfer step sits in the return. The USD unit segment holds all 18 points for each strategy and each equals the csv row within 1e-12 (18 of 18 per strategy). Headline now (cumulative, CAGR, Sharpe, max drawdown) equals the SUMMARY's "after" column on all four figures for all three strategies, with `computed_at` after the write. Before and after table is in `262-02-SUMMARY.md`. Not verified here: a stored flow record for 08-19 (the restore wrote returns and segments only; the transfer's absence from the return is the evidence). Durability across the nightly derive: see human verification 1. |
| 4 | A refused derive whose equity read succeeded still stores that day's NAV mark, and a viewer sees the mark-gap days | VERIFIED in code and tests; the viewer-side check is on the human list | Part (3a): the writer `_write_nav_mark_for_this_derive` is hoisted and called once right after the ccxt equity read (`job_worker.py` around `:10495`), the tail call is guarded by `_nav_mark_written_early`. Tests cover realized refusal, funding refusal, bills timeout, rate limit, key-mode refusal, Bybit and Binance, plus one-write-per-derive and retry-after-early-write. Neutering the early call: `7 failed, 5 passed`; flipping the flag so the tail writes twice: `3 failed, 9 passed` (my runs). Restored, `cmp` silent, green. Part (3b): `mark-gap-days.ts` parses the flag at the payload boundary, `fetch-and-build-payload.ts` carries it on the native, composite and USD-view payloads, `MetricsColumn.tsx` renders `metrics-mark-gap-note` or `metrics-mark-gap-unavailable` at both Main metrics mounts, filtered to the selected range (review MD-01). The Python side that writes `mark_gap_days` into the published flags exists in `analytics_runner.py`. Cache key is `factsheet-v2-payload-v32` in `page.tsx` and both key tests. Vitest on the mark-gap files plus the cache-key test: 59 passed. Neutering one `{markGapNote}` mount: 9 of 16 arms RED; neutering the parser's malformed return: 4 of 20 RED; both restored, green. |
| 5 | PROOF-01: each gate goes RED on pre-fix code or a neutered copy with its named arm first, restored from a byte backup and GREEN, recorded verbatim in the plan SUMMARY | VERIFIED | Plans 01, 03 and 04 SUMMARYs and both REVIEW-FIX files record RED at HEAD, each neuter, the `cp` restore with a silent `cmp`, and GREEN. I independently reproduced N1 (plan 01 kwarg), the plan 03 early-call and flag neuters, and two plan 04 neuters. Plan 02's gate is the restore kit: ten refusal variants each neutered and restored on a throwaway cluster, recorded in `262-02-SUMMARY.md`. The kit is untracked by design (a PROD write kit), so I could not re-run it. The recorded PROD readback matches my own read. |

**Score:** 5/5 truths verified. 0 present-but-behavior-unverified.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `analytics-service/services/job_worker.py` | `_okx_bills_reach_day`, reach kwarg, early mark write, first-mark span guard | VERIFIED | All present and wired (see truths 1 and 4) |
| `analytics-service/services/unit_switch_series.py` | USD-side funding bound | VERIFIED | Unchanged since #1430; bound exercised by 4 builder arms plus 1 derive arm |
| `analytics-service/tests/test_okx_reach_guard.py` | real-combine derive arms | VERIFIED | 16 arms, green |
| `analytics-service/tests/test_nav_mark_before_refusal.py` | refusal arms | VERIFIED | 12 arms, green |
| `src/lib/factsheet/mark-gap-days.ts` | parser and composers | VERIFIED | Substantive, imported by `fetch-and-build-payload.ts` and `MetricsColumn.tsx` |
| `src/app/factsheet/[id]/v2/MetricsColumn.tsx` | note at both Main metrics mounts | VERIFIED | Two `{markGapNote}` mounts, range-filtered |
| `analytics-service/services/okx_archive_rebuild.py` | docstrings no longer claim derive parity | VERIFIED | Docstring-only commit `611228fba` (SUMMARY claims an AST-equality check; not re-run) |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| Non-switched OKX derive | `combine_realized_and_funding` | `realized_reach_start` kwarg | WIRED |
| `_book_switched_series` | `build_switched_series` | `bills_from_day=_okx_bills_reach_day(_now_utc)` | WIRED |
| ccxt equity read | `write_nav_mark` | early call, before the OKX unit-segment refusal and later reads | WIRED |
| `data_quality_flags.mark_gap_days` (analytics_runner) | factsheet payload | `markGapPayloadFields` in `fetch-and-build-payload.ts` | WIRED |
| Payload | UI | `payload.markGapDays` / `markGapDaysUnavailable` in `MetricsColumn.tsx` | WIRED |

### Data-Flow Trace (Level 4)

| Artifact | Data variable | Source | Real data | Status |
|----------|---------------|--------|-----------|--------|
| Mark-gap note | `payload.markGapDays` | `strategy_analytics.data_quality_flags.mark_gap_days`, written by `analytics_runner.py` from `apply_marks` | Yes in code. Whether PROD currently holds a non-empty list is not checked here | FLOWING (code); deployed render on human list |
| Restore (PROD) | `csv_daily_returns`, `unit_segments` | one guarded transaction, then product recompute | Yes, read back from PROD | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Reach guard and mark-before-refusal arms | `pytest tests/test_okx_reach_guard.py tests/test_nav_mark_before_refusal.py` (from `analytics-service/`, main checkout venv, `services` imported from this worktree) | 28 passed | PASS |
| Mark-gap factsheet arms | `vitest run mark-gap-days.test.ts FactsheetView.mark-gap.test.tsx page.public-cache-key.test.tsx` | 59 passed | PASS |
| Neuters (4 of them, two languages) | see truths 1, 4 | RED each, restored, `cmp` silent, `git diff --quiet` clean afterward | PASS |

I did not run the full analytics suite, mypy or `npm run lint`. The SUMMARYs record `3701 passed`, `17870 passed`, mypy strict clean and lint exit 0; those are claims I did not re-measure.

### Probe Execution

SKIPPED: the phase declares no `probe-*.sh`.

### Requirements Coverage

No requirement ids are mapped (urgent data-integrity fix from a diagnosed debug session). Nothing orphaned.

### Anti-Patterns Found

Debt-marker scan (TBD, FIXME, XXX) over added lines in `analytics-service/services` and the factsheet source since the phase's planning base: none. No stubs: both new modules are substantive and consumed.

### Deferred Items

| # | Item | Addressed in | Evidence |
|---|------|--------------|----------|
| 1 | Per-key `csv_daily_returns` rows (100 flattened key-mode rows on the account's 4 keys) | Phase 263 | 263 SC-1 and the founder's "Route to follow-up (Recommended)" |
| 2 | Stitched OKX composite member unguarded | Phase 263 | 263 SC-2, CONTEXT D-05, trigger: first OKX composite member |
| 3 | Sparse first-mark case (first mark's row still deleted when the reach day has no record), deadline about 2027-01-27 | Phase 263 | 263 SC-3, `262-REVIEW-FIX.md` |
| 4 | Mark refusals on Deribit, sFOX and MT5 | Phase 263 | 263 SC-4, CONTEXT D-06 |

### Notes (non-blocking, no must-have affected)

- The ROADMAP still shows "1/4 plans complete" and plans 02-04 unticked, although the plans have SUMMARYs. Bookkeeping, to be fixed by the usual phase close.
- `origin/main` is 6 commits ahead of the branch and still carries cache key `factsheet-v2-payload-v31`. Plan 04 took v32. If another PR bumps the key before #1432 merges, re-pick the number.
- `compute.conventions.test.ts` has 2 inline-snapshot failures (last float digit), logged in `deferred-items.md` as pre-existing and independent of this phase. I did not reproduce it on main.
- Per-strategy segment points are 15-digit values, equal to the csv rows within about 1e-15 relative, not bit-equal. Recorded in the 02 SUMMARY; not a defect.
- Truth 3 was true at 18:30 UTC. It is the one claim that time can falsify, hence human verification 1.

### Human Verification Required

#### 1. SC-3 durability across the nightly derive

**Test:** after 01:45 UTC on 2026-11-29 (the derive chain's end), run the marker query first and confirm it names PRODUCTION:

```sql
SELECT shobj_description(oid, 'pg_database') AS which_database
  FROM pg_database WHERE datname = current_database();
```

Then, read only:

```sql
SELECT s.name,
       count(*) FILTER (WHERE c.date BETWEEN '2026-08-02' AND '2026-08-19') AS n18,
       count(*) FILTER (WHERE c.date BETWEEN '2026-08-20' AND '2026-08-26' AND c.daily_return = 0) AS zero7,
       round((100*(exp(sum(ln(1+c.daily_return)) FILTER (WHERE c.date BETWEEN '2026-08-02' AND '2026-08-26'))-1))::numeric, 4) AS window_pct
  FROM csv_daily_returns c JOIN strategies s ON s.id = c.strategy_id
 WHERE c.strategy_id IN (SELECT strategy_id FROM csv_daily_returns
                          WHERE date = '2026-08-03' AND round(daily_return::numeric, 4) = -0.0377)
 GROUP BY s.id, s.name ORDER BY s.name;
```

**Expected:** 3 rows (the three OKX strategies), `n18` 18, `zero7` 7, `window_pct` -2.2756 on each. If the 08-03 filter returns fewer than 3 rows, the 08-03 row itself was overwritten, which is already a failure. Optionally also compare the 18 USD-segment points against the csv rows (equal within 1e-12 at 18:30 UTC today) and the headline cumulative return (0.39, 0.74, 0.38 percent for the three). Any change means the guard did not hold on PROD and the restore must be redone.
**Why human:** the nightly derive has not run since the restore, so durability cannot be observed yet.

#### 2. Plan 04 post-deploy factsheet visual check

**Test and expected:** see the second item in the frontmatter `human_verification` list (factsheet, share page, tear sheet, USD view, range selection, a record with no gap days unchanged).
**Why human:** visual tone and real-data rendering after deploy.

### Gaps Summary

No gaps. All five success criteria are verified in code, tests and (for SC-3) a read-only PROD read made under the PRODUCTION marker. Status is `human_needed` solely because two things cannot be observed yet: whether the restore survives tonight's nightly derive, and how the mark-gap note looks on a deployed page.

---

_Verified: 2026-11-28_
_Verifier: Claude (gsd-verifier)_

## Human Verification Results (2026-11-29)

1. **SC-3 durability: PASSED.** Read 2026-11-29 about 11:15Z, after the nightly derive (`strategy_analytics.computed_at` 2026-11-29 00:11-00:13Z on all three). The marker query named PRODUCTION first. For each of Alpha Centauri, Momentum Sphinx and Phoenix Protocol: 18 rows on 08-02..08-19, all still carrying the restore's 2026-11-28 18:23Z stamp (none overwritten); 7 zero rows on 08-20..08-26; window compounded -2.2756%; 08-03 -3.77%; the 18 USD `unit_segments` points equal csv within 1e-12. Cumulative return 0.47% / 0.84% / 0.51% (one more day of returns since the restore).
2. **Plan 04 visual check: PASSED on what was seen.** The founder delegated it to the coordinator, who checked in the founder's signed-in browser on 2026-11-29 about 11:30Z, on Phoenix Protocol (published; `mark_gap_days` Nov 24-26). Factsheet: one muted grey line (not red, not amber) under the MAIN METRICS heading, "No daily return for 3 days: Nov 24, 2026 – Nov 26, 2026. The next return carries their move, so the cumulative return is exact and volatility and Sharpe use 3 fewer days." Tear sheet (`/factsheet/<id>/tearsheet`): the same line.
   - **Covered by the jsdom arms, not seen in a browser:** the share page (no share link was minted), range-scoping, the USD view, and a record with no gap days rendering unchanged (`FactsheetView.mark-gap.test.tsx`, `mark-gap-days.test.ts`, the payload arms in `fetch-and-build-payload.test.ts`).
