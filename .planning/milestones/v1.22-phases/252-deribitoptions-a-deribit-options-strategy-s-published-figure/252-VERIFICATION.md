---
phase: 252-deribitoptions
verified: 2026-12-01T00:00:00Z
status: passed
score: 6/6 success criteria verified in code, tests and PROD rows; G252-SMOOTHED-SEGMENT closed by plan 12 (v0.133.130.0, #1445); both founder items confirmed 2026-12-01 (signed-in visual check, copy and tone); 0 gaps open
verified_at_sha: 1d3843b87cb88d96814bc89c609bebfa55194589
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "6/6 for wave-1 scope, 2 gaps open (G252-PROBE-M3, G252-MTM-PROMOTION)"
  gaps_closed:
    - "G252-PROBE-M3 (probe PASS on PROD 2026-11-27 18:36Z after gap plan 08)"
    - "G252-MTM-PROMOTION (promotion built by plans 09-11; founder decision 2026-11-28 'Close 252, keep withhold (Recommended)': the evidence composites fail P4, the named withhold is their final state)"
  gaps_remaining: []
  regressions: []
closed_gaps:
  - id: G252-SMOOTHED-SEGMENT
    status: closed
    closed: "2026-12-01, gap plan 12 shipped as v0.133.130.0 (#1445, merge 1d3843b87). An unpromoted options composite with a stored smoothed basis has the smoothed segment disabled with the withheld sentence, no smoothed figure in the payload; RED-then-GREEN in smoothed-segment-withheld.test.tsx plus seven neuters. Owner factsheet confirmed in the founder's Chrome 2026-12-01 (flag on); share page and Compare covered by tests, not seen in the browser."
  - id: G252-MTM-PROMOTION
    status: closed
    closed: "2026-11-28, founder decision 'Close 252, keep withhold (Recommended)'. Promotion built (v0.133.115.0 #1412, v0.133.119.0 #1425). On PROD the smoothed basis computes for both evidence composites inside the stitch budget but they do not promote (most likely P4, a chain-broken smoothed series; the cause log line was not obtained, see Known limits), so the named withhold stays."
  - id: G252-PROBE-M3
    status: closed
    closed: "2026-11-27 18:36Z PROD probe after gap plan 08 (v0.133.107.0, #1400): verdict pass, members 3, failed_members 0."
drift_subjects:
  - src/lib/factsheet/headline-basis.ts
  - src/lib/factsheet/composite-read-path.ts
  - src/app/(dashboard)/strategies/new/wizard/steps/SyncPreviewStep.tsx
  - src/lib/factsheet/build-payload.ts
  - src/lib/factsheet/types.ts
  - src/lib/factsheet/fetch-and-build-payload.ts
  - src/app/factsheet/[id]/v2/MetricsColumn.tsx
  - src/app/factsheet/[id]/v2/FactsheetView.tsx
  - src/app/factsheet/[id]/v2/basis-context.tsx
  - src/app/factsheet/[id]/v2/page.tsx
  - src/app/api/og/factsheet/[id]/route.tsx
  - src/app/api/strategies/[id]/returns/route.ts
  - src/app/(dashboard)/compare/page.tsx
  - src/app/(dashboard)/recommendations/page.tsx
  - src/app/(dashboard)/allocations/lib/strategies-row-adapter.ts
  - src/app/(dashboard)/allocations/lib/constituent-figure.ts
  - src/app/(dashboard)/allocations/components/HoldingsTable.tsx
  - src/components/strategy/StrategyTable.tsx
  - src/components/strategy/CompareEquityOverlay.tsx
  - src/components/strategy/annualized-cell.tsx
  - src/lib/figure-gate.ts
  - src/lib/figure-record-scalars.ts
  - src/lib/queries.ts
  - src/lib/types.ts
  - src/__tests__/options-cash-wallet-withhold.census.test.ts
  - analytics-service/services/stitch_composite.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/deribit_ingest.py
  - analytics-service/services/deribit_txn.py
  - analytics-service/services/closed_sets.py
  - analytics-service/scripts/deribit_options_smoothed_probe.py
  - analytics-service/tests/test_deribit_options_smoothed_probe.py
  - analytics-service/tests/test_stitch_composite_job.py
  - analytics-service/tests/test_stitch_composite.py
  - analytics-service/tests/test_composite_headline_parity.py
human_verification:
  # both items resolved 2026-12-01 (addendum at the end); kept for lineage, not open
  - test: "Signed in as the owner, open the factsheet of the Quantum Drift evidence composite on PROD (current deploy, v0.133.119.0 or later), and the same strategy's share card."
    expected: "Headline strip, Main Metrics and rail show the em dash with the muted sentence 'Headline figures withheld: this strategy trades options, and its returns are measured on the cash wallet, ...'. No cumulative +1636172.7%, no CAGR +5.1e12, no Calmar. The 'Cash settlement' view stays withheld under the same sentence. The 'Smoothed mark-to-market' segment is NOT shown (it is hidden unless NEXT_PUBLIC_SMOOTHED_MTM_ENABLED is on in Vercel PROD; if it IS on, the segment is now enabled for these two rows because their smoothed object is stored, and selecting it shows the chain-broken smoothed figures, cumulative 12713.74, so confirm the flag state and that this is acceptable). The share card prints dashes (the card carries no sentence, by the 2026-11-26 decision)."
    why_human: "Needs a signed-in session on PROD and a look at the live row's rendering. The stored PROD rows are read (both still carry unsmoothed_options_book and no headline_basis) and the code path is proven by tests against fixtures, but nobody has seen the rendered page. The Vercel flag value is not readable from the repo."
    result: "confirmed 2026-12-01: re-checked in the founder's signed-in Chrome with the flag on (owner factsheet: smoothed segment disabled with the withheld sentence, strip and rail em dashes only); share page and Compare covered by tests. See the 2026-12-01 addendum."
  - test: "Founder copy and tone check of the withheld sentences on the factsheet, Compare, Discovery (table rank cell and grid), Holdings and the Compare overlay note."
    expected: "Wording follows the withheld-headline sentences, names no flag, job or chain-break vocabulary, and is muted (not amber). The Compare overlay note ('<name>: measured on the cash wallet, ... so no curve is drawn.') is a DRAFT owned by this check."
    why_human: "User-facing copy and visual tone. CONTEXT 'Claude's Discretion' reserves the wording for the founder at the visual check; the 2026-11-26 decision settled only the OG card and the two charts, not this copy."
    result: "confirmed 2026-12-01: the founder delegated the tone check to the coordinator, who accepted the sentences as final. See the 2026-12-01 addendum."
---

# Phase 252: DERIBITOPTIONS Verification Report (re-verification, after gap plans 07-11)

**Phase Goal:** A Deribit strategy that trades options never publishes a headline figure measured against the cash wallet alone. Either its returns are measured on a mark-to-market basis in key mode, or its headline is withheld by name when its chain is broken and its figures cannot be trusted.
**Verified:** 2026-11-28, closed 2026-12-01 (see the addendum at the end)
**Status:** passed
**Re-verification:** Yes. Previous report was `human_needed` with G252-PROBE-M3 and G252-MTM-PROMOTION open; both are now closed.
**Scope:** Plans 01-11 of 11, all shipped (01-06 as v0.133.80.0, 07 as v0.133.101.0, 08 as v0.133.107.0, 09-10 as v0.133.115.0, 11 as v0.133.119.0).

**HEAD note.** The worktree HEAD is `f6d209e94` on `gsd/phase-252-crawl`. Compared with the plan-11 merge on main (`6f746f2ee`), `git diff` over non-planning files differs only in later, unrelated work (the Phase 257 seed-hold migration and its `run_sync_trades_job` hunks, mutation-floor tests, baseline); `stitch_composite.py`, `deribit_ingest.py`, `deribit_txn.py`, every `src/` surface file and every phase-252 hunk of `job_worker.py` (`run_stitch_composite_job`) are identical. So the code verified here is the shipped plan-11 code.

## Goal Achievement

### Observable Truths (ROADMAP success criteria SC-1..6, merged with the dated founder decisions)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | The discuss step records the remedy and why, citing D-05 and the KPI-gate ruling; no criterion applies a numeric plausibility bound | VERIFIED | `252-CONTEXT.md` records the 2026-11-25 ruling verbatim ("Withhold first, then MTM") as EXTENDING D-05. `headline-basis.ts` `isOptionsCashWalletBook` takes only the flag blob and compares a string. The promotion criteria P1-P4 (`smoothed_headline_promotion`, `stitch_composite.py:401`) are structural booleans (computed, retention-bucketed, chain-broken), no magnitude. |
| 2 | A Deribit options series yields equity-reflecting (MTM) returns or carries a named withhold every surface honours; the 0.311 -> 0.1605 -> 0.165 -> 0.528 fixture goes RED on pre-fix code | VERIFIED | Both routes now exist. Withhold route: `headlineVerdict` asks the predicate first; `headline-verdict.parity.test.ts` "252 SC-2" wallet-shape arm with an anti-vacuity control, reported RED on pre-edit code in `252-01-SUMMARY.md`. MTM route: `smoothed_headline_promotion` + step 6c of `run_stitch_composite_job` (`job_worker.py:16140`) store the smoothed scalars/series as the headline with `headline_basis = "smoothed_mtm"` and drop `mtm_gated_reason` in one upsert; a non-passing stitch pops `headline_basis` and re-stamps the reason (`job_worker.py:16420-16435`). I re-ran the composite test files myself (297 passed, see spot-checks). The promoted path is proven by fixtures only: it has never promoted a real PROD row (see Known limits). |
| 3 | Quantum Drift's owner factsheet shows MTM figures or a withheld headline with its named reason, never the cash cumulative/CAGR/Calmar; every surface agrees | VERIFIED (code and PROD rows; live render confirmed by the founder 2026-12-01, see the addendum; was human_needed at the 2026-11-28 report) | PROD rows read 2026-11-28 (post v0.133.115.0 and post v0.133.119.0): both composites carry cash scalars, `unsmoothed_options_book`, no `headline_basis`, by-basis keys `smoothed_mtm` + `cash_settlement`; so the live state is the named withhold. Code: factsheet read path, KPI strip, Main Metrics, rail, windows, range, OG card, Compare, Discovery, owner lists, percentiles, Holdings, recommendations, composer, returns route all key off one predicate; census `options-cash-wallet-withhold.census.test.ts` pins agreement (re-run: passes), including arm 1b (a promoted row) and arm 2b (the `headline_basis`/`smoothed_mtm` cross-language pin). The rendered live page was never looked at: human item 1. |
| 4 | DEF-142.2-07 census re-run on PROD at HEAD (marker first), reading recorded; entry closed/deleted or rewritten | VERIFIED | Reading in `252-CONTEXT.md` and the v0.133.80.0 CHANGELOG entry: 2 Deribit rows with `twr_chain_broken`, 0 published, 0 `ledger_complete`, 6 rows any venue. The ship-time re-take is in the v0.133.115.0 entry (2 rows `unsmoothed_options_book`, 6 members all Deribit, 0 MT5, 0 published). `TODOS.md` has no `DEF-142.2-07`; `[252-SINGLEKEY-OPTIONS-CASH]` (0.016) is present and open (founder decision 2026-11-28 repointed its owner to a follow-up phase, `25b32b39e`). |
| 5 | Every Deribit strategy/book whose published figures move is re-derived and listed in the CHANGELOG; no MT5 figure moves | VERIFIED | Moved published figures: none, by measurement. PROD trigger population is 2 private composites, 0 published, 0 MT5 members. After the two post-deploy re-stitches (through `enqueue_compute_job`, never a backfill UPDATE) the top-level scalars are byte-identical to the pre-deploy values (PROD reading below), so no figure moved. The CHANGELOG entries v0.133.80.0, 115.0 and 119.0 each state "no published figure and no MT5 figure can move" with the census. 155.2 freeze not engaged. |
| 6 | PROOF-01: each gate RED on a neutered copy with its arm named, restored by cp and cmp, GREEN, recorded verbatim; any migration reviewed | VERIFIED (SUMMARY and fix-report evidence, GREEN re-run by me) | Plan SUMMARYs 01-11 and `252-REVIEW-FIX*.md` record the neuters, FAIL lines, `cmp exit 0` and GREEN, including N1-N6 and the WR-01 settlement guard (`252-REVIEW-FIX-GAP3.md`: 2 failed under neuter, 3 passed after restore). I did not repeat the neuters (this run edits nothing in code). I re-ran the gates GREEN. No migration anywhere in the phase (`git diff -- supabase` empty), so the migration lane does not apply. |

**Dated founder decisions, each checked against the code and records:**

| Decision | Status | Evidence |
|---|---|---|
| 2026-11-26 OG card gets no sentence, charts not withheld | VERIFIED honoured | `route.tsx` card prints dashes only; return/drawdown charts have no withhold branch. Recorded in CONTEXT and ROADMAP. |
| 2026-11-26/27 probe FAIL fixed inside 252; measured exercise shape accepted only as change 0 / position present and 0 | VERIFIED | Plan 08 shipped; PROD probe PASS 18:36Z (lines below). Every other exercise shape still refuses by name. |
| 2026-11-27 gap-planning decision: composite smoothed pass flag-independent, criteria P1-P4 | VERIFIED | `smoothed_headline_promotion`, step 6c, no `SMOOTHED_MTM_ENABLED` read on the composite pass. |
| 2026-11-28 "Keep always-on" | VERIFIED | Same code; confirmed by founder. |
| 2026-11-28 "Fix inside 252 first" (no third crawl) | VERIFIED | `member_cash_crawl` retained in the cash pass (`job_worker.py:14211`, `retain_raw_rows` at `:14662`), `reuse_cash_crawl` branch has no fallback to `fetch_deribit_native_account_state`/`build_deribit_native_ledger` (traced in `252-REVIEW-GAP3.md`); PROD: the smoothed basis now computes inside budget on both composites (15 min per job, by-basis keys include `smoothed_mtm`), where at v0.133.115.0 it timed out. |
| 2026-11-28 "Close 252, keep withhold" | VERIFIED honoured | Both PROD composites hold the withhold; CONTEXT, ROADMAP and the closed gap record it. |

**Score:** 6/6 success criteria verified; 0 present-but-behavior-unverified truths. Two founder-only items remain (not gaps).

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `src/lib/factsheet/headline-basis.ts` | one trigger owner, cause, phrase table, promoted-basis marker | VERIFIED | `isOptionsCashWalletBook`, `OPTIONS_CASH_WALLET_PHRASES`, `HEADLINE_BASIS_FLAG`/`HEADLINE_BASIS_SMOOTHED` (`:166-167`), `isSmoothedHeadlineRow`. Wired by the surfaces in drift_subjects. |
| `analytics-service/services/stitch_composite.py` | pure promotion decision, marker constants, closed cause set | VERIFIED | `smoothed_headline_promotion` (`:401`), `SMOOTHED_HEADLINE_NOT_PROMOTED_CAUSES` (3 literals), `HEADLINE_BASIS_FLAG`/`HEADLINE_BASIS_SMOOTHED` (`:390-391`), pinned across languages by census arm 2b. |
| `analytics-service/services/job_worker.py` `run_stitch_composite_job` | crawl reuse, step 6c decision, headline result switch, flag merge, demotion alarm | VERIFIED | Traced above; `_headline_result`/`_headline_metrics` switch at 6c; `merged_flags` promote/pop; WARNING + Sentry on a withdrawn promoted headline. |
| `analytics-service/services/deribit_ingest.py` | `build_deribit_options_basis_ledger(exclude_spot_extraction)`, `retain_raw_rows` | VERIFIED | `retain_raw_rows` at `:2951/:3025`; key mode default unchanged. |
| `analytics-service/scripts/deribit_options_smoothed_probe.py` | read-only, redacted probe | VERIFIED | 59-case test file passes (inside the 297). |
| `src/__tests__/options-cash-wallet-withhold.census.test.ts` | completeness census and cross-language pin | VERIFIED | Passes. |
| `TODOS.md` | DEF-142.2-07 gone; follow-up booked | VERIFIED | See SC-4. |
| `CHANGELOG.md` (on main) | entries 0.133.80.0, 115.0, 119.0 name census, no moved figures, known limits | VERIFIED | All three carry the PROD census and known limits. The branch HEAD lacks the 119.0 entry only because it was squash-merged on main (`git show 6f746f2ee:CHANGELOG.md` has it, read in full). |

### Key Link Verification

| From | To | Via | Status |
|------|----|----|--------|
| cash pass crawl | smoothed ledger | `member_cash_crawl` tuple `(report, account_state, settled_day)` -> `build_deribit_options_basis_ledger` | WIRED, no fallback crawl |
| settlement straddle | job retry / last-attempt degrade | `DeribitTransientReadError` when `_last_settled_option_mark_day()` differs from the stored day | WIRED (3 tests green) |
| `smoothed_headline_promotion` | upsert | step 6c -> `_headline_result` -> `merged_flags` | WIRED |
| promoted row | factsheet | `isSmoothedHeadlineRow` -> `readCompositeFactsheet` -> payload `headlineBasis` -> `BasisProvider initialBasis`; cache key `factsheet-v2-payload-v31` | WIRED |
| options reason | every other surface | one predicate; a promoted row drops the reason so those surfaces read the promoted top-level figures | WIRED (census arm 1b) |

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|----------|------|--------|-----------|--------|
| withheld headline | `data_quality_flags.mtm_gated_reason` | stored by `run_stitch_composite_job`; read on PROD for both rows after the latest re-stitches | yes | FLOWING |
| smoothed by-basis object | `metrics_json_by_basis.smoothed_mtm` | built from the cash crawl's retained rows; PROD rows hold it (cumulative return 12713.74, max drawdown -0.408, Sharpe 8.76) | yes | FLOWING (stored, not headlined) |

### Behavioral Spot-Checks (run by me, 2026-11-28, on the worktree)

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Composite stitch, promotion, parity, probe | `cd analytics-service && .venv/bin/python -m pytest tests/test_stitch_composite_job.py tests/test_stitch_composite.py tests/test_composite_headline_parity.py tests/test_deribit_options_smoothed_probe.py -q -p no:cacheprovider` | `297 passed, 60 warnings in 10.51s` | PASS |
| Types | `.venv/bin/python -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 151 source files` | PASS |
| TS verdict, census, read path | `npx vitest run src/__tests__/options-cash-wallet-withhold.census.test.ts src/lib/factsheet/headline-basis.test.ts src/lib/factsheet/composite-read-path.headline-basis.test.ts --testTimeout=60000` | `Test Files 3 passed (3), Tests 233 passed (233)` | PASS |

Not re-run by me: the full TS suite and lint (earlier reports record 6039 tests and 0 lint errors; `compute.conventions` fixtures B and C fail locally on Node 25, off this phase's paths).

### Probe Execution

The wave-2 probe is a founder-gated production script, not a `probe-*.sh` gate; its PROD runs are the probe evidence and are kept verbatim below. Its pytest cases (59) are inside the 297 above.

### Requirements Coverage

None mapped (ROADMAP: "Requirements: none mapped"). No orphans.

### Anti-Patterns Found

None blocking. Review rounds: wave 1 (`252-REVIEW.md`, fixed WR-01, WR-02, SFH-HIGH-1, SFH-MEDIUM-1), gap plans 07-08 (`252-07-REVIEW.md`, `252-08-REVIEW.md`), gap plans 09-10 (`252-REVIEW-GAP2.md`, three rounds, WR-01, WR-02, SFH-MEDIUM-1, R2-WR-01, SFH-R2-2 fixed, round 3 found 0 MEDIUM+), gap plan 11 (`252-REVIEW-GAP3.md`, round 1 WR-01 settlement straddle fixed in `636dce4d5`, round 2 clean at MEDIUM+; IN-01..IN-06 LOW/Info recorded, not fixed). No `TBD`/`FIXME`/`XXX` introduced by the phase.

### Known limits (recorded, none a gap)

- **The promotion path has never run on real PROD data.** On both evidence composites the smoothed basis computes and is stored, but the headline did not promote. The cause is inferred (most likely P4, `smoothed_chain_broken`: the row keeps `twr_chain_broken`, `headline_since`, `dust_nav_guard`, `tiny_base_guard`, and no pre-retention flag), not read: the worker log line naming it was requested through the coordinator and not obtained. The promote-vs-withhold decision and its fail-safe matrix are proven by fixtures only. The founder accepted this as the final state.
- **Promotion is time-limited by venue mark retention** (WR-02): a promoted headline would return to the named withhold on its own as marks age out (WARNING log plus Sentry report). When that happens is unmeasured; any remedy needs a founder ruling.
- **Whether an in-the-money payout lands on the close day is unmeasured.** The accepted exercise shape (change 0, position 0) closes the option on its UTC day.
- **Peak worker memory with retained raw rows is unmeasured.** Each Deribit member's rows are held from the cash pass into the smoothed pass (released per member, at budget refusal and at step end).
- **The smoothed pass's remaining venue reads (option and index marks)** are unmeasured until the new elapsed-seconds INFO line is read on PROD.
- **08:00 UTC settlement window:** the WR-01 guard closes the wide window; a settlement landing in the few milliseconds between the guard and the options builder's own clock read remains (same as a single-pass build). IN-06: the guard also fires for a perp-only member of an option-active composite (safe direction).
- **Smoothed segment on non-promoted rows:** found by the 2026-12-01 browser check and closed by gap plan 12 (G252-SMOOTHED-SEGMENT, addendum below).
- **The wizard's MTM caveat prints the raw reason value** (`unsmoothed_options_book`), predating plan 12; the wizard also still selects the unused `metrics_json_by_basis` column (LOW, `252-REVIEW-GAP4-R2.md`).
- **`[252-SINGLEKEY-OPTIONS-CASH]` stays open** (single-key Deribit options strategy still headlines on cash; PROD has none; trigger: any published single-key Deribit options strategy).
- IN-02, IN-03 (the returns route still ships raw `cagr`/`sharpe` JSON for a flagged strategy, the consumer withholds), IN-06 (heatmap monthly cells) of the wave-1 review stand as recorded.

### Human Verification Required

1. **Signed-in visual check of the live owner factsheet** of the evidence composite (and its share card) on current PROD, including whether the Vercel smoothed flag is on. See frontmatter.
2. **Founder copy and tone check** of the withheld sentences and the draft Compare overlay note. See frontmatter.

Everything else the earlier report held open is closed: the probe run (PASS 2026-11-27), the ship-time census (recorded in the CHANGELOG and re-read at the 2026-11-28 PROD readings), the CHANGELOG naming of the deleted `DEF-142.2-07` and the new `[252-SINGLEKEY-OPTIONS-CASH]`, and the OG card / chart question (founder decision 2026-11-26). The status stays `human_needed` because these two items need a person looking at the deployed page; neither is a code gap, and if the founder confirms them the phase is `passed` with no further work.

### Gaps Summary

None open. G252-PROBE-M3 closed by plans 07 and 08 and the 2026-11-27 PROD probe pass. G252-MTM-PROMOTION closed by plans 09-11 and the founder decision 2026-11-28: "promotion built; the evidence composites fail P4, the withhold stays".

---

## Evidence retained from earlier runs

### Founder decision 2026-11-26 against the copy and tone check

The founder decided that the OG card does NOT get the withheld sentence and that the return and drawdown charts are NOT withheld; both stay as they are. So the share-card sentence expectation and the monthly-returns follow-up are settled by this decision. Recorded in `252-CONTEXT.md` and the ROADMAP 252 section. The wording of the withheld sentences on the other surfaces is not settled by it (human item 2).

### Probe re-run 2026-11-27 (after gap plan 07 shipped)

Run in the worker against the evidence composite, 12:43Z, `DONE rc=0`. Closed-vocabulary lines only:

```
{"basis":"smoothed_mtm","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":2,"member":"m1","member_verdict":"pass","option_activity":"yes","refusal_shape":null,"series_days":704,"top_ordinals":[242,219,264,222,257]}
{"basis":"cash_settlement","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":6,"member":"m1","member_verdict":"contrast","option_activity":"yes","refusal_shape":null,"series_days":704,"top_ordinals":[241,219,240,242,222]}
{"basis":"smoothed_mtm","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":0,"member":"m2","member_verdict":"pass","option_activity":"yes","refusal_shape":null,"series_days":410,"top_ordinals":[39,15,14,53,48]}
{"basis":"cash_settlement","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":0,"member":"m2","member_verdict":"contrast","option_activity":"yes","refusal_shape":null,"series_days":410,"top_ordinals":[39,48,50,53,33]}
{"basis":"smoothed_mtm","bucketed_days":0,"build":"build-error:OptionExerciseRowError","build_error_detail":"OptionExerciseRowError:position","c3":"not-run","c4":"not-run","days_over_guard":0,"days_over_half":0,"member":"m3","member_verdict":"fail","option_activity":"no","refusal_shape":{"change":"zero","kind":"exercise","position":"zero","siblings":{"assignment":0,"delivery":0,"exercise":1,"expiry":0,"other":0,"trade":18}},"series_days":0,"top_ordinals":[]}
{"basis":"cash_settlement","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":3,"member":"m3","member_verdict":"contrast","option_activity":"yes","refusal_shape":null,"series_days":1232,"top_ordinals":[977,1167,979,146,980]}
{"failed_members":1,"members":3,"verdict":"fail"}
```

**Root cause (measured):** m3's smoothed build refused on a D-09 `exercise` row: zero change, post-event position 0, on an instrument with 18 trades and no delivery, assignment or expiry row. Deribit documents `position` as the updated position size after the transaction. The retention-straddler hypothesis was disproved. The founder accepted exactly this shape (decision 2026-11-27, "Accept measured shape only (Recommended)"); gap plan 08 carried it.

### Probe re-run 2026-11-27 18:36Z (after gap plan 08 shipped): PASS

Same authorized launch, `DONE rc=0`:

```
{"basis":"smoothed_mtm","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":2,"member":"m1","member_verdict":"pass","option_activity":"yes","refusal_shape":null,"series_days":704,"top_ordinals":[242,219,264,222,257]}
{"basis":"cash_settlement","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":6,"member":"m1","member_verdict":"contrast","option_activity":"yes","refusal_shape":null,"series_days":704,"top_ordinals":[241,219,240,242,222]}
{"basis":"smoothed_mtm","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":0,"member":"m2","member_verdict":"pass","option_activity":"yes","refusal_shape":null,"series_days":410,"top_ordinals":[39,15,14,53,48]}
{"basis":"cash_settlement","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":0,"member":"m2","member_verdict":"contrast","option_activity":"yes","refusal_shape":null,"series_days":410,"top_ordinals":[39,48,50,53,33]}
{"basis":"smoothed_mtm","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":3,"member":"m3","member_verdict":"pass","option_activity":"yes","refusal_shape":null,"series_days":1232,"top_ordinals":[977,979,980,993,987]}
{"basis":"cash_settlement","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":3,"member":"m3","member_verdict":"contrast","option_activity":"yes","refusal_shape":null,"series_days":1232,"top_ordinals":[977,1167,979,146,980]}
{"failed_members":0,"members":3,"verdict":"pass"}
```

G252-PROBE-M3 is closed: the smoothed mark-to-market build computes for every member of the evidence composite.

### Post-deploy PROD reading 2026-11-28 (gap plans 09-10 shipped as v0.133.115.0, #1412, merge 28ede757b): NOT promoted

Taken by the orchestrator via the Supabase MCP. Marker query first, named PRODUCTION; read-only except the two re-stitch enqueues through `enqueue_compute_job` (the product path `keys/sync` uses), 11:50Z. Main CI on 28ede757b green; the API `/health` reported 28ede757b at 11:42Z; the jobs ran on worker hosts that came up after the deploy. Worker redeploys from later merges (#1417, #1418) restarted both jobs once.

| composite | final job | claimed -> done | cash pass members done | result |
|---|---|---|---|---|
| B | attempt 2 | 12:37:25Z -> 12:54:56Z | 12:48:57Z (about 11.5 min) | cash headline, `unsmoothed_options_book`, by-basis keys `[cash_settlement]` only |
| A | attempt 3 (last) | 12:55:26Z -> 13:12:56Z | 13:06:58Z (about 11.5 min) | same |

No figure moved (the top-level scalars are byte-identical to the 2026-11-08 values) and the headline stays withheld, which is the designed fail-safe state. No `smoothed_mtm` key was stored, so the cause is `smoothed_basis_not_computed`. Timing: the stitch budget is 1200 s; the cash pass used about 690 s, leaving about 510 s, and the smoothed pass gets 0.7 of that (about 357 s). Both jobs ended about 358 s after their cash pass finished, which matches the bounded smoothed-pass timeout degrade (rests on timing; the log line was not obtained).

### Post-deploy PROD reading 2026-11-28 after gap plan 11 (v0.133.119.0, #1425, merge 6f746f2ee): smoothed basis computes, not promoted

Taken by the orchestrator via the Supabase MCP. Marker query first, named PRODUCTION. Main CI on 6f746f2ee green; API `/health` reported it at 16:01Z; both re-stitch jobs (enqueued 16:02Z through `enqueue_compute_job`) ran on a worker host first seen after the merge, each on attempt 1 with no restart.

| composite | job claimed -> done | by-basis keys | headline |
|---|---|---|---|
| A | 16:02:11Z -> 16:17:19Z (about 15 min) | `smoothed_mtm`, `cash_settlement` | cash, `unsmoothed_options_book`, no `headline_basis` |
| B | 16:17:19Z -> 16:32:28Z (about 15 min) | `smoothed_mtm`, `cash_settlement` | same |

The crawl reuse works: the smoothed basis now computes inside the stitch budget on both composites (it did not at v0.133.115.0). It did not promote, so the headline stays withheld and no top-level figure moved. Stored smoothed object (both rows, identical series): cumulative return 12713.74 (cash 16361.73), CAGR about 2.4e12 (cash about 5.1e12), max drawdown -0.408 (cash -0.494), Sharpe 8.76 (cash 9.26). The row still carries `twr_chain_broken`, `headline_since` 2025-12-16, `dust_nav_guard` and `tiny_base_guard`, and no pre-retention flag, so the not-promoted cause is most likely P4 (`smoothed_chain_broken`).

### Founder decision 2026-11-28, "Close 252, keep withhold (Recommended)"

After gap plan 11 the smoothed basis computes on PROD but the evidence composites fail P4, so the named withhold is their final state. G252-MTM-PROMOTION closes as "promotion built; the evidence composites fail P4, the withhold stays". Recorded in `252-CONTEXT.md` and the ROADMAP 252 section.

---

_Verified: 2026-11-28_
_Verifier: Claude (gsd-verifier)_

## Addendum 2026-12-01: G252-SMOOTHED-SEGMENT closed, both human items confirmed, status passed

- **Founder decision 2026-12-01, "Fix in 252 (Recommended)"**, recorded in `252-CONTEXT.md` and the ROADMAP: the smoothed segment of a composite whose stored smoothed series failed promotion is disabled and carries the withheld sentence on every surface.
- **Gap plan 12 shipped** as v0.133.130.0 (#1445, merge `1d3843b87`). The PR's 30 checks were green on head `3433ba208`. Main's CI on the merge commit: 27 success, 2 skipped, none red. Vercel Production succeeded.
- **Proof.** `src/__tests__/smoothed-segment-withheld.test.tsx` covers the PROD shape and controls C1 to C5. Its main case was RED at the pre-fix gate. PROOF-01 neuters N1 to N7 each went RED by name, recorded verbatim in `252-12-SUMMARY.md`.
- **Review.** The gap-4 review found WR-01, and the silent-failure hunt found SF-01. Both were fixed (`252-REVIEW-FIX-GAP4.md`), and round 2 is clean (`252-REVIEW-GAP4-R2.md`).
- **Human item 1 (visual check).** Re-checked by the coordinator in the founder's signed-in Chrome on 2026-12-01, with the flag on:
  - On the Quantum Drift owner factsheet, "Smoothed mark-to-market" is disabled, and its tooltip and muted paragraph carry the withheld sentence.
  - The headline strip and rail show only em dashes, with no smoothed figure.
  - The share-link page and Compare were not opened in the browser. They are covered by tests: the share route through the real builder and FactsheetBody, and the Compare projection pin.
- **Human item 2 (copy and tone).** The founder delegated the tone check to the coordinator, who accepted the sentence as final on 2026-12-01: "Smoothed mark-to-market unavailable: the smoothed valuation of this strategy's open option positions could not be confirmed across its whole record, so its figures are withheld." The earlier withheld sentences were accepted at the 2026-12-01 cash-view check.
- **Status:** `passed`. The known limits above stay as recorded.
