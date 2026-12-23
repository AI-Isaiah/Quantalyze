---
phase: 308-truepanels-every-panel-on-a-factsheet-covers-the-record-it-c
verified: 2026-12-23T03:15:00Z
status: gaps_found
score: 1/7 success criteria verified
verified_at_sha: 183397f84b9b8d3ee97f9fc32313836a5305bdf0
drift_subjects:
  - src/lib/factsheet/build-payload.ts
  - src/lib/factsheet/benchmarks.ts
  - src/lib/factsheet/align.ts
  - src/lib/factsheet/joint.ts
  - src/lib/factsheet/comparator-block.ts
  - src/lib/factsheet/composite-read-path.ts
  - src/lib/factsheet/trade-stats.ts
  - src/lib/founder-alert.ts
  - src/app/api/cron/flag-monitor/route.ts
  - src/app/api/cron/reconcile-strategies/route.ts
  - src/app/factsheet/[id]/v2/DistributionPanels.tsx
  - src/app/factsheet/[id]/v2/TradesAndPositionsPanel.tsx
  - scripts/refresh-factsheet-prices.mjs
  - analytics-service/services/analytics_runner.py
  - analytics-service/services/exchange.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/metrics.py
  - analytics-service/services/position_reconstruction.py
  - analytics-service/services/trade_resume.py
  - supabase/migrations/20261223020000_copy_sparse_twin_days.sql
  - supabase/migrations/20261224020000_drop_bybit_funding_rows_stored_as_fills.sql
behavior_unverified: 4
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 1/7
  gaps_closed:
    - "SC3: Deribit is out of scope by a recorded decision (D-08), and the nightly job's duration and rate limits are recorded"
    - "SC7, plan 03: both md5 guards and the rollback were neutered, RED and GREEN recorded"
  gaps_remaining:
    - "SC2: S&P 500 is not refreshed, and the age limit alerts instead of failing"
    - "SC7: the plan 04 record is incomplete, and one of its neuters changes the wrong line"
  regressions: []
gaps:
  - truth: "SC2: the four committed series run through the last complete day before the PR, and a check fails once a file is older than a stated limit"
    status: failed
    reason: "Three of the four files are refreshed. S&P 500 still ends on 2026-05-08 in PR-1; its refresh sits in the held PR-1b (D-05, D-09), which is red and behind PR-1. The age check is a founder alert, not a failing check (D-04), and in PR-1 it leaves S&P 500 out. Nobody has accepted D-04 as a deviation, so that half is open too."
    artifacts:
      - path: "src/lib/factsheet/data/spx-daily.json"
        issue: "On PR-1: 762 rows, last 2026-05-08. On PR-1b: 918 rows, last 2026-12-21"
      - path: "src/app/factsheet/[id]/v2/DistributionPanels.tsx"
        issue: "PR-1b still draws the coverage inside the svg, which PR-1 replaced because it was too small to read"
    missing:
      - "After 155.2 passes: rebuild PR-1b on main with PR-1 merged, keep PR-1's list and its newer gold and US 10Y files, run the refresh script again, get CI green, merge"
      - "A decision on D-04: accept the alert, reword the criterion, or build a check that fails"
  - truth: "SC7: PROOF-01, every gate goes RED with its named arm first, and the edit, the command, the RED line and the GREEN line are in the plan SUMMARY"
    status: partial
    reason: "Every neuter now has its edit, command and RED output. The Python headline-span rule has no valid proof: neuter P1 changed headline_since, a line that is already on main, not _benchmark_since. Some neuters were made on code that has since been replaced. Most of plan 04 lacks the GREEN line and the named arm."
    artifacts:
      - path: ".planning/phases/308-truepanels-every-panel-on-a-factsheet-covers-the-record-it-c/308-04-SUMMARY.md"
        issue: "P1 neuters the wrong line; T2 neuters replaced code; no GREEN line for any Python file or most TypeScript files; 27 of 31 neuters name no failing test"
      - path: ".planning/phases/308-truepanels-every-panel-on-a-factsheet-covers-the-record-it-c/308-01-SUMMARY.md"
        issue: "the DistributionPanels neuter is of the replaced drawing; no GREEN line for the flag-monitor and founder-alert tests"
      - path: ".planning/phases/308-truepanels-every-panel-on-a-factsheet-covers-the-record-it-c/308-02-SUMMARY.md"
        issue: "4a, 4e, 4f and 5c to 5f name no failing test; 4e and 4j neuter replaced code"
    missing:
      - "At PR-4's head: neuter _benchmark_since to None and show beta, alpha and correlation RED"
      - "At PR-4's head: neuter `span ??` in comparator-block.ts and show the joint figures RED"
      - "At PR-1's head: neuter the coverage list under the strip and show CorrelationStrip.coverage RED"
      - "At PR-2's head: neuter the lost-span flags and the stores_fills condition as they stand now"
      - "GREEN lines for the test files that have none, and the failing test's name where only a count is recorded"
deferred:
  - truth: "SC4 remainder: the open count equals the venue's (about 2 expected after this phase, the venue has 1)"
    addressed_in: "Phase 312"
    evidence: "Phase 312 SNAPCOUNT success criterion 1: 'For a live ccxt strategy the open count equals the open positions in its venue's latest whole snapshot'"
behavior_unverified_items:
  - truth: "SC3: new fills arrive every night for every live ccxt strategy"
    test: "The last stored fill per strategy and venue, before the merge and after the first 03:30 UTC run with the new code"
    expected: "It moves forward for each of the four live ccxt strategies that traded; the panel names the new day after the next compute"
    why_human: "Needs the live venues, the deployed worker and its environment switch"
  - truth: "SC4: the cause of the 68 open positions is fixed where the positions are built"
    test: "CI green at PR-2's final head, then merge, Railway deploy, one nightly compute, then read the published strategy's open count"
    expected: "About 2, from 68, and no Bybit row with execType Funding left in trades"
    why_human: "Only PROD holds the rows that made 68, and CI at the current head had not finished"
  - truth: "SC5: the 64 days are on PROD and the headline starts on 23 February"
    test: "The dry-run query of PR-3 before and after the apply, then the strategy's stored figures after the next nightly compute"
    expected: "64, true, true before; missing_days 0 after; CAGR about -28.0%, volatility 30.8%, Sharpe -0.91"
    why_human: "A mismatch writes nothing and still counts as applied, so a green apply proves nothing"
  - truth: "SC6: beta, alpha and correlation cover the headline's days"
    test: "After 155.2 passes and PR-4 merges and deploys, open an MT5 factsheet with a break after the next nightly compute"
    expected: "'Measured since ...' beside the benchmark figures and beta near the values in 308-04-SUMMARY"
    why_human: "The PR is held; stored figures change only at the next compute on PROD"
human_verification:
  - test: "SC1 on PROD: open the two published OKX factsheets after PR-1 deploys"
    expected: "Every strip row names its days and last price day; ETH about +0.33 (233 days) and +0.29 (299), gold +0.06 and +0.04; S&P 500 ends May 8, 2026, a dash on one of them"
    why_human: "Appearance and the live payload cache"
---

# Phase 308: TRUEPANELS verification report

**Goal:** every panel on a factsheet covers the record it claims to cover, or says on its face where its data ends.
**Verified:** 2026-12-23
**Status:** gaps_found
**Re-verification:** yes, second pass, after the SUMMARYs and the CONTEXT were extended

**Nothing of this phase is merged.** By explicit instruction it was verified on its branches, by reading the code and the CI results. No test was run here and PROD was not read; PROD readings quoted below come from the phase's own records. No code changed since the first pass. `verified_at_sha` is the head of the records branch, which holds none of the code. The code was read at these heads:

| PR | Head | State | CI at that head |
|---|---|---|---|
| PR-1 #1584, correlations | `fc7ac950a4004fd0bb5b4d641c0e85f799945b2c` | open | 30 of 30 green |
| PR-1b #1587, S&P 500 | `591852a9249543ab5dab6e72256c540a80b3b4f9` | draft, HELD | red: `e2e-seeded`, and `frontend` through it |
| PR-2 #1605, trades | `ee9c8531947a3e31e64a194e35952c230a27dcc4` | open | still running: no failure so far, but `python`, `frontend-test`, `sql-tests` and `sql-mutation` were not finished |
| PR-3 #1588, 64 days | `7745ad66e7bc8bc5e11f040a49134359a7ddbe76` | open | 33 of 33 green |
| PR-4 #1597, benchmark span | `1e5ada6472d663f0041f674ef46fb0358e33a245` | draft, HELD | 30 of 30 green |

PR-2's last finished green CI run was at `3d290d0cc`. Everything after it touches only the funding migration, its rollback, its test and the changelog, so the Python and panel code read here did pass CI. The migration in its present form has not.

## Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | The ten-day floor, and each row's end date and count | VERIFIED on the branch | `pairedCorr` returns NaN below `MIN_PAIRED_OBSERVATIONS` and feeds both the strip and the matrix; the strip lists count and last price day. `CorrelationStrip.coverage.test.tsx` tests nine and ten paired days in the payload and both panels |
| 2 | Four series refreshed, overlap explained, an age check | FAILED | ETH, gold and US 10Y done, S&P 500 not; the age check alerts and does not fail |
| 3 | The panel names the last fill's day; new fills every night | PRESENT, NOT PROVEN | Built, wired, scoped (D-08) and measured. That fills arrive can only be seen on PROD |
| 4 | The cause of 68 against 1 is fixed where positions are built | PRESENT, NOT PROVEN | Code and tests are there; CI at the final head and the PROD count are open |
| 5 | The 64 days copied by a guarded migration | PRESENT, NOT PROVEN | Migration, rollback, dry-run query and before/after are there; nothing is copied yet |
| 6 | Benchmark figures over the headline span | PRESENT, HELD | Both languages done and green in PR-4, which waits for 155.2 |
| 7 | PROOF-01 recorded per gate | PARTIAL, not passed | Plan 03 is complete. Plan 04 is not, and one of its neuters proves nothing about this phase |

**Score: 1/7.** Four more are built and wait for a merge, a hold or PROD.

## What was checked

**Criterion 2, prices.** The files were compared row by row between `origin/main` and the branches.

| File | Stored rows before | Changed | PR-1 ends | PR-1b ends |
|---|---|---|---|---|
| ETH | 1,112 | 0 | 2026-12-21 | 2026-12-21 |
| S&P 500 | 762 | 0 | **2026-05-08** | 2026-12-21 |
| Gold | 762 | 0 | 2026-12-22 | 2026-12-21 |
| US 10Y | 762 | 0 | 2026-12-22 | 2026-12-21 |

Dates ascend and closes are positive in all of them. The two ETH days that differ from the source by 0.0001 are explained in the script, and the stored values stay. No live feed was added.

**Criterion 3, fills.**
- `run_reconcile_strategy_job` reads from the last stored fill of the current venue and stores oldest first. It stores nothing past a lost span. `test_nightly_fills.py` has an arm for each refusal.
- **Scope.** D-08 leaves Deribit out. By its PROD reading the live strategies are one Bybit, three OKX and nine MT5, so the job covers every live ccxt strategy today. A first Deribit strategy would need the job extended.
- **Measurement.** Fourteen days of PROD jobs: OKX 3.9 s at most, Bybit 12.7 s at most, against a 300 s limit. Those jobs read 25 hours and stored nothing. The first run after the deploy reads back to the last stored fill, so it takes longer. The Bybit read has its own 240 s budget and keeps what it completed.
- **Rate limits.** Bybit's limit is quoted from its documentation. For OKX only the client's own throttle is recorded, because the venue's page was cut off.
- The cron at 03:30 UTC takes keys synced within 24 hours. The daily 04:30 UTC tick refreshes that mark on a clean read, about an hour inside the limit.
- `reconcile_strategy` is in the status bridge's side kinds, so a failure does not change a published status.
- `last_fill_at` reaches the panel through the allowlist, the parser and the sentence.
- Storing needs `USE_RAW_TRADE_INGESTION` on in the worker. The code records it as on in PROD; this was not re-read.
- A strategy with no stored fill at its venue, or with a recorded unread span, stores nothing and logs an error until someone starts a sync. The PR says so.

**Criterion 4, positions.** The Bybit reader skips `Funding`, `_reconstruct_positions_inner` filters on the current venue, and the migration removes the stored rows. `test_a_funding_settlement_is_left_out_and_a_delivery_is_stored` and `test_only_the_current_venues_fills_count_and_the_blob_names_the_first_and_last` cover the two causes, and both have a recorded neuter. The expected count is about 2, not 1. The rest is Phase 312.

**Criterion 5, the copy.** One INSERT behind two md5 guards, one for each side. Five changed states write nothing in the test. With either guard neutered, the matching arm goes RED. The nightly derive does not delete the copied days: it touches nothing older than OKX's three-month archive.

**Criterion 6, the span.** `_benchmark_since` limits alpha, beta, correlation, information ratio, Treynor and R-squared in Python. `comparator-block.ts` takes its joint figures from the span's own alignment. Both languages unpair an interval that holds a tiny-base day. Hand-worked blocks give beta 1.4 in both. The correlation strip keeps the whole record and prints its day count.

**Criterion 7, the records.** Each recorded edit was searched for in the file at the PR's head.

| Plan | Neuters | Result |
|---|---|---|
| 01 | 6 | Five match the current code. The coverage one is of the drawing PR-1 replaced. Two test files have no GREEN line |
| 02 | 32 | Most match. 4e and 4j are of replaced code. The look-back and `load_markets` edits are of earlier wording; the look-back has a newer neuter as well. Seven name no failing test |
| 03 | 3 | Complete |
| 04 | 31 | See gap 3 |

## Gaps

1. **S&P 500 is not refreshed (criterion 2).** The wait is decided, so this is not a surprise, but the criterion names four files. PR-1b is also not ready to merge as it stands: it was cut from an early PR-1, still draws the coverage inside the chart, carries gold and US 10Y files one day older than PR-1's, and fails `e2e-seeded` on the long-labels desktop fixture.
2. **The age limit alerts, it does not fail (criterion 2). OPEN.** D-04 gives a reason, but nobody has accepted it as a deviation and the ROADMAP still says "a check fails". No override is applied. Until PR-1b merges, the one overdue file is also the one the alert skips.
3. **PROOF-01 is not complete (criterion 7).**
   - **The Python span rule is unproven.** Neuter P1, "scalars on headline", edits the `if _chain_broken else None` that stands just before the `# D-02` comment. That line sets `headline_since` and is already on `main`. The rule this phase adds is `_benchmark_since`, a few lines above it. The recorded RED line agrees: `assert None == '2025-04-12'` is the headline date, not a beta. P1c does prove the span for R-squared. Alpha, beta and correlation have no neuter. The test asserts them against hand-worked values, so the rule probably holds; its proof is what is missing.
   - **The TypeScript span rule was proven on replaced code.** T2 neuters a filter that a later commit removed. The current rule is `span ??` in `comparator-block.ts`. H1's edit was replaced too, but the four review neuters match or closely follow the final alignment code.
   - **Lines are missing.** In plan 04 no Python test file and most TypeScript files have no GREEN line, and 27 of 31 neuters record an assertion or a count but not which test failed. The criterion asks for the named arm first.

## Warnings

- **Withdrawn: the 30 December deadline.** The phase now reports that the strategy which stopped on 1 October is on Bybit, which serves two years. The three OKX strategies' newest fills are from 20 November; OKX's three-month limit reaches those around 19 February.
- **#1601 must not undo the nightly store.** 308-REVIEW says its first version would have skipped the venue read. It is now built on PR-2 and merges after it. Repeat the criterion 3 check after #1601 deploys.
- **PR-2 and account erasure.** The saved funding copies hold order ids that `sanitize_user` clears only from #1602 on, which is open. Approve no erasure between the two. Nothing in the approve route enforces this.
- **PR-4's last fix had no further review round**, as 308-REVIEW says. It has a test, a neuter and green CI.
- **Info:** the job's docstring says 03:30 UTC runs after the night's derives. The go-live runbook puts the strategy derives after the 04:30 tick, so the new fills are read the same morning.

No `TBD`, `FIXME` or `XXX` marker was found in the changed files.

## Checks that settle the open items

| Item | Exact check |
|---|---|
| Criterion 1 on PROD | After PR-1 deploys, open the two published OKX factsheets: a count and end date on every row, ETH about +0.33 and +0.29, gold +0.06 and +0.04, S&P 500 through May 8, 2026 |
| Criterion 2 | A recorded decision on D-04. And after 155.2 passes and PR-1b is rebuilt and merged: the last row of all four files is the last complete day before that merge, and the same factsheets show S&P 500 at about +0.20 (126 days) and +0.18 (164 days) |
| Criterion 3 | Before the merge and after the first 03:30 UTC run on the new worker: `SELECT strategy_id, exchange, max("timestamp") FROM public.trades WHERE is_fill GROUP BY 1, 2`. The maximum moves for every strategy that traded. Then `reconcile_strategy` jobs are done, with no "storing none of it", "unread since" or "needs a sync" error |
| Criterion 4 | `gh pr checks 1605` green at the final head. After the apply and the worker deploy: `SELECT count(*) FROM public.trades WHERE exchange = 'bybit' AND is_fill AND raw_data ->> 'execType' = 'Funding'` reads 0, and after the next compute the published strategy's `trade_metrics ->> 'open_positions'` is about 2 |
| Criterion 5 | The dry-run query in PR-3 reads 64, true, true before the merge and `missing_days` 0 after the PROD apply. After the next nightly compute the headline starts on 23 February with CAGR about -28.0% |
| Criterion 6 | 155.2 is recorded as passed, PR-4 merges with green CI and the worker deploys. After the next nightly compute an MT5 factsheet with a break shows "Measured since ...", and the two published OKX factsheets keep every benchmark figure |
| Criterion 7 | The five items under `missing` for SC7 in the frontmatter are in the SUMMARYs |

## Requirements

| Requirement | Plans | Status |
|---|---|---|
| PROOF-01 | 01 to 04 | Not satisfied for this phase until gap 3 closes |

---

_Verified: 2026-12-23_
_Verifier: Claude (gsd-verifier)_
