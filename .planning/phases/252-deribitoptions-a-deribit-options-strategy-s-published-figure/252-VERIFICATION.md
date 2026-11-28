---
phase: 252-deribitoptions
verified: 2026-11-25T20:50:00Z
status: human_needed
score: 6/6 criteria verified for the scope of this run (wave 1 withhold + wave 2 measurement tooling); the PROD and founder-gated halves of SC-3, SC-4 and SC-5 are human_needed items, none is a gap
verified_at_sha: ee599e6c35e68271c9508eeabec8af5ad9a5a568
behavior_unverified: 0
overrides_applied: 0
drift_subjects:
  - src/lib/factsheet/headline-basis.ts
  - src/lib/factsheet/composite-read-path.ts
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
  - analytics-service/scripts/deribit_options_smoothed_probe.py
  - analytics-service/tests/test_deribit_options_smoothed_probe.py
gaps:
  - id: G252-MTM-PROMOTION
    truth: "Wave 2 promotion: once the read-only probe passes (it did, 2026-11-27 18:36Z, verdict pass, 3/3 members), the headline of the evidence composite switches to market-price valuation (the smoothed mark-to-market basis), per the 2026-11-25 founder ruling 'Then measure market-price valuation and switch the headline to it only if it actually works for these keys.' A composite whose smoothed basis does not compute keeps the named withhold."
    status: closed
    closed: "2026-11-28, founder decision 'Close 252, keep withhold (Recommended)': promotion built (v0.133.115.0 #1412, v0.133.119.0 #1425); on PROD the smoothed basis computes for both evidence composites but they fail P4 (chain-broken smoothed series), so the named withhold stays."
    measured: "PROD 2026-11-28 after v0.133.115.0 (merge 28ede757b): both composites re-stitched through enqueue_compute_job; neither promoted; by-basis keys [cash_settlement] only. The cash pass used about 690 s of the 1200 s stitch budget and both jobs ended about 358 s later, which matches the bounded smoothed third-crawl timeout (0.7 of the remainder). Founder decision 2026-11-28 'Fix inside 252 first': build the smoothed ledger from the cash pass's own crawl (Phase 185 retain_raw_rows precedent), no third crawl."
    reason: "The probe pass is recorded, but no code path yet makes the smoothed basis the composite's headline. On PROD the composite smoothed third pass is dark behind SMOOTHED_MTM_ENABLED and has never stored a smoothed_mtm row; the composite stamps mtm_gated_reason unsmoothed_options_book and every surface withholds the headline."
    artifacts:
      - analytics-service/services/job_worker.py (run_stitch_composite_job, smoothed third pass 6b)
      - analytics-service/services/stitch_composite.py (mark_to_market_available, smoothed_mtm_available, MTM_REASON_OPTIONS)
      - src/lib/factsheet/headline-basis.ts (isOptionsCashWalletBook, headlineVerdict)
    missing:
      - "The composite stitch persists the smoothed mark-to-market series and scalars as the composite's headline when every options member's smoothed build computes, and the row says so in a stored marker the read path can check; otherwise the cash headline stays withheld under the existing named reason."
      - "Every surface that honours the wave-1 withhold reads the promoted headline for a promoted row and keeps withholding an unpromoted one."
      - "The composite smoothed pass builds its per-member smoothed ledgers from the raw transaction rows the cash pass already crawled (as key mode does with retain_raw_rows), so the stitch makes no third full crawl and the smoothed basis fits the stitch budget for the evidence composites."
      - "After deploy, the two flagged composites are re-stitched through the product's own job (never a backfill UPDATE), and the moved figures are listed in the CHANGELOG (SC-5)."
  - id: G252-PROBE-M3
    truth: "Wave 2: the smoothed mark-to-market reconstruction computes for every Deribit member of the evidence composite, so the read-only probe reads verdict pass (founder decision 2026-11-26: fix inside 252, keep 252 open until the probe passes)."
    status: closed
    closed: "2026-11-27 18:36Z PROD probe after gap plan 08 (v0.133.107.0, #1400, merge 5413ce580; deployed as 9f0fb9e6a): verdict pass, members 3, failed_members 0."
    reason: "PROD probe 2026-11-26 21:32Z: verdict fail, members 3, failed_members 1. m3 smoothed build-error:LedgerValuationError, detail LedgerValuationError:position, series_days 0. That detail is produced by three smoothed-only raises in services/deribit_txn.py (D-07 daily-mark hole in option_mtm_daily, D-09 exercise refusal in replay_option_positions, D-09 expiry nonzero position in _expiry_close). The probe's closed vocabulary cannot tell them apart, so the root cause is not yet measured. Leading hypothesis, unmeasured: a retention straddler, because m3's 1232-day history is the only one older than the 913-day mark-retention default."
    artifacts:
      - analytics-service/services/deribit_txn.py (option_mtm_daily, replay_option_positions, _expiry_close)
      - analytics-service/services/deribit_ingest.py (_build_smoothed_option_mtm)
      - analytics-service/scripts/deribit_options_smoothed_probe.py
      - analytics-service/scripts/navbreach_anchor_probe.py (LEDGER_ERROR_CLASSES, classify_ledger_error)
    measured: "PROD probe 2026-11-27 12:43Z after v0.133.101.0 (merge 18a664d1c) deployed: verdict fail, members 3, failed_members 1. m3 smoothed build-error:OptionExerciseRowError, refusal_shape kind exercise, change zero, position zero, siblings trade 18 exercise 1 delivery 0 assignment 0 expiry 0 other 0. Root cause: a D-09 exercise row (the long side of an in-the-money expiry) on an instrument with 18 trades and no other close row; the row's post-event position is 0 and its change is 0. Not a retention straddler. Accepting this shape reverses D-09 and needs a founder ruling (question sent via the coordinator 2026-11-27)."
    missing:
      - "Each of the three refusals raises its own LedgerValuationError subclass (so every existing except still catches it), and the probe emits which one fired in closed vocabulary: for a hole, where it falls relative to the instrument's marks (no marks, before the first bar, between bars, after the last bar) and whether the day is older than the retention cutoff; for an exercise or expiry refusal, a closed shape census. No dates, instrument names, amounts or ids reach stdout."
      - "A probe re-run on PROD after deploy names the cause; then either a code fix (if the cause is a defect) or a founder question (if the cause is a straddler, whose remedy narrows the MTM span; or an unmeasured row shape)."
human_verification:
  - test: "Open the owner factsheet of the Quantum Drift evidence composite on the deployed build (PROD), after the ship deploys. Also open its share card and OG image."
    expected: "The headline strip, Main Metrics and rail show the em dash with the muted sentence 'Headline figures withheld: this strategy trades options, and its returns are measured on the cash wallet, ...'. No cumulative +1636172.7%, no CAGR, no Calmar. The card prints three dashes and the card sentence. No re-derive and no backfill UPDATE is needed: the trigger is already stored on both flagged rows (read-only PROD census 2026-11-25)."
    why_human: "Needs the deployed build and PROD data. The code path is proven by tests against fixtures, not against the live row."
  - test: "Founder visual check of the copy and tone on the factsheet, the share card, Compare, Discovery (table rank cell and grid), Holdings and the Compare overlay note."
    expected: "Wording follows the withheld-headline sentences, names no flag, job or chain-break vocabulary, and is muted (not amber). The Compare overlay note ('<name>: measured on the cash wallet, ... so no curve is drawn.') is a DRAFT owned by this check. The Monthly Returns heatmap (IN-06) still prints cash-wallet monthly cells; the founder decides if that needs a follow-up."
    why_human: "User-facing copy and visual tone."
  - test: "Run the wave-2 probe in the worker against the evidence composite: railway ssh 'cd /app && python -m scripts.deribit_options_smoothed_probe --strategy-id <id>', paste only the lines that start with {\"."
    expected: "A verdict line (pass or fail) with the C1 to C4 and C6 records per member. A pass (smoothed MTM builds, daily marks present, no cash-bucketed option days, reconciles, saw option activity) is the only input to a later MTM promotion plan. A fail keeps the withhold and is recorded."
    why_human: "Needs the keys' credentials inside the worker (founder-gated per CONTEXT). The probe was proven only against a stubbed exchange (59 pytest cases)."
  - test: "At ship time, re-take the PROD census with the marker query first (strategy_analytics rows by data_quality_flags->>mtm_gated_reason, grouped by strategies.status, composite member venues, MT5 member count) and paste the reading into the CHANGELOG entry."
    expected: "Still 2 rows, both private composites, all members Deribit, 0 published, 0 MT5 members. If a published row or an MT5 member appears, SC-5 and the 155.2 freeze rule govern the merge. The ship CHANGELOG must also name the deleted DEF-142.2-07 entry and the new [252-SINGLEKEY-OPTIONS-CASH] entry (TODOS rule (b))."
    why_human: "Ship-time PROD read and the CHANGELOG write belong to the orchestrator and the founder. A reading from 2026-11-25 is already recorded in 252-CONTEXT.md and 252-05-SUMMARY.md."
---

# Phase 252: DERIBITOPTIONS Verification Report

**Phase Goal:** A Deribit strategy that trades options never publishes a headline figure measured against the cash wallet alone. Either its returns are measured mark-to-market in key mode, or its headline is withheld by name when its chain is broken and its figures cannot be trusted.
**Verified:** 2026-11-25
**Status:** human_needed
**Re-verification:** No, initial verification
**Scope (founder ruling 2026-11-25, "Withhold first, then MTM"):** wave 1 (the named withhold) plus wave 2 measurement tooling. The PROD measurement run and any MTM promotion follow the ship, so SC-5's promotion half is pending by design.

**HEAD note:** verified at `ee599e6c3`, one docs-only commit (`252-05-SUMMARY.md` PROD reading) past the `a54033fcd` the caller named. No source file differs between the two.

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | The discuss step records the remedy and why, citing D-05 and the KPI-gate ruling; no criterion applies a numeric plausibility bound | VERIFIED | `252-CONTEXT.md` records the ruling verbatim ("Withhold first, then MTM") and states it EXTENDS D-05 and leaves the KPI-gate ruling unchanged. `headline-basis.ts:154-157` `isOptionsCashWalletBook` takes only the flag blob and compares a string; no figure, balance or threshold input exists anywhere in the verdict path. |
| 2 | A Deribit key-mode options series yields equity-reflecting returns or a named withhold every surface honours; the 0.311 -> 0.1605 -> 0.165 -> 0.528 wallet-shape fixture goes RED on today's code | VERIFIED | Withhold route taken. `headlineVerdict` asks the predicate FIRST (`headline-basis.ts:236`), so it beats `dated` and needs neither a chain break nor an applicable gate. `headline-verdict.parity.test.ts` "252 SC-2" describe builds the wallet-shape series (-0.4839, +0.028, +3.3339 daily returns, from `deribit_option_round_trip.py`), has an anti-vacuity control (same series without the reason gives finite figures), and was reported RED on pre-edit code in `252-01-SUMMARY.md` (7 failed, 14 passed). I did not re-run the RED myself (see PROOF-01 below). GREEN re-run: passes. |
| 3 | Quantum Drift's owner factsheet shows MTM figures or a withheld headline with its named reason, never the cash cumulative, CAGR or Calmar; every surface that reads the series agrees | VERIFIED (code) / human_needed (PROD) | Code: the factsheet read path, KPI strip, Main Metrics, rail, trailing windows, selected range and rolling-chart avg label, OG card, Compare, Discovery table and grid, owner lists, percentile reads, Holdings, recommendations, composer constituents and the returns route all key off one predicate or the one cause. The census `options-cash-wallet-withhold.census.test.ts` (23 tests) pins agreement across `headlineVerdict`, `shapeRowAnalytics`, `recordFromScalars` + `gateAnnualized`, `parseConstituentRecord`, the cross-language string, the literal's four allowed files, and every `strategy_analytics` reader (26 readers: 7 covered, 19 excluded with checked reasons). The live row's rendering is the post-deploy human item. |
| 4 | The DEF-142.2-07 census is re-run on PROD at HEAD (marker first), reading recorded; entry closed and deleted, or rewritten | VERIFIED | Reading recorded in `252-CONTEXT.md` and `252-05-SUMMARY.md` (2026-11-25, marker query named PRODUCTION): 2 Deribit rows carry `twr_chain_broken`, 0 published, 0 stamped `ledger_complete`; 6 rows any venue (4 MT5, all private). `git diff 89a9e3d97..HEAD -- TODOS.md` shows item 7 `DEF-142.2-07` deleted whole and `[252-SINGLEKEY-OPTIONS-CASH]` (0.016) added with owner and trigger. The ship-time re-take is a human item; the CHANGELOG naming of both entries is written at ship. |
| 5 | Every Deribit strategy whose published figures move is re-derived and listed in the CHANGELOG; no MT5 figure moves | VERIFIED (scope) / human_needed (ship) | Nothing is published on this path: the PROD trigger population is 2 private composites, 0 published, 0 MT5 members. No migration, no stored value changes, no `analytics-service` source other than two new probe files. The change is TS read-path only, and the trigger string is producible only by `mark_to_market_available` in `stitch_composite.py` (composite, Deribit option activity). MT5-shaped rows are pinned byte-identical in `headline-basis.test.ts`. CHANGELOG has not been written yet (ship step); the promotion half of the ruling is pending by design. |
| 6 | PROOF-01: each gate RED on pre-fix or neutered copy, restored by cp and cmp, GREEN, recorded verbatim in the SUMMARY; any migration reviewed | VERIFIED (from SUMMARY evidence, not re-run) | Plan SUMMARYs 01-06 and `252-REVIEW-FIX.md` record neuter, FAIL lines, `cmp exit 0` and GREEN for the predicate, verdict order, note arm, card line, strict equality, cache key, leverage, range gate, Compare, overlay, Holdings and rolling avg. The tests carry anti-vacuity controls and table-driven NOT_TRIGGERS. I did not repeat the neuters (this run is edit-nothing). No migration exists (`git diff -- supabase` is empty), so the migration lane does not apply. |

**Score:** 6/6 verified for this run's scope; 0 present-but-behavior-unverified truths.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `src/lib/factsheet/headline-basis.ts` | one trigger owner, cause, phrase table | VERIFIED | `OPTIONS_CASH_WALLET_REASON`, `isOptionsCashWalletReason` (strict `===`), `isOptionsCashWalletBook`, `OPTIONS_CASH_WALLET_CAUSE`, `OPTIONS_CASH_WALLET_PHRASES` (`satisfies Record<Slot,string>`, no flag or job wording). Wired by 8+ production files. |
| `src/__tests__/options-cash-wallet-withhold.census.test.ts` | completeness census and Python/TS pin | VERIFIED | 4 arms, passes. |
| `analytics-service/scripts/deribit_options_smoothed_probe.py` | read-only smoothed-MTM probe | VERIFIED | No `.insert/.update/.upsert/.delete/.rpc`, no `os.environ` read in code, SELECTs plus venue GETs only, key-whitelist emit with float refusal. mypy: no issues. pytest 59/59 (53 at review, plus the SFH-MEDIUM-1 cases: C6 "saw something", cannot pass on no evidence). |
| `TODOS.md` | DEF-142.2-07 deleted, follow-up booked | VERIFIED | See SC-4. |

### Key Link Verification

| From | To | Via | Status |
|------|----|----|--------|
| `headlineVerdict` | factsheet page, OG card | `composite-read-path.ts:1044` `isOptionsCashWalletBook(dqf)` in `readSingleKeyBasisOpts`; `route.tsx:280` on the effective flags | WIRED |
| options cause | KPI strip, Main Metrics, rail, range, rolling avg | `MetricsColumn.tsx` `isHeadlineWithheld` / `isRangeWithheld`, `FactsheetView.tsx` `railAvgWithheld` | WIRED |
| `queries.ts` `effectiveListFlag` | Discovery, owner lists, percentile reads (`:424`, `:1025`, `:1515`) | snapshot-aware effective flags generation | WIRED |
| `recordFromScalars` / `figure_withheld_by` | Compare, composer, Holdings, returns route | `figure-record-scalars.ts:71`, `queries.ts:2175` (`computed_at` now selected for own-capital, SFH-HIGH-1), adapter nulls MTD and Max DD (WR-01) | WIRED |
| public payload cache | key `factsheet-v2-payload-v28` | `page.tsx`, four pins in `page.public-cache-key.test.tsx` | WIRED |

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Status |
|----------|------|--------|--------|
| withhold verdict | `data_quality_flags.mtm_gated_reason` | stored JSONB stamped by `run_stitch_composite_job` via `mark_to_market_available`; census arm 2 pins the TS string to `MTM_REASON_OPTIONS` | FLOWING (trigger stored on both PROD rows per census) |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Verdict, parity, read path, census, figure gate, OG card | `npx vitest run --testTimeout=60000` on 16 files (headline-basis, parity, composite-read-path, build-payload headline, census, recompute-verdict census, figure-gate, figure-record-scalars, queries.options-withhold, og/factsheet) | 16 files, 470 tests passed | PASS |
| Every surface touched | vitest on `src/app/factsheet`, compare, recommendations, `allocations/lib`, HoldingsTable, `src/components/strategy`, `src/app/api/strategies`, `factsheet-share`, `src/lib/queries*` | 298 files, 6039 tests passed (no compute.conventions or RiskTabPanel in these paths) | PASS |
| Types | `npm run typecheck` | exit 0 | PASS |
| Probe | `python3 -m pytest tests/test_deribit_options_smoothed_probe.py` and `python3 -m mypy scripts/deribit_options_smoothed_probe.py` | 59 passed; mypy clean | PASS |

`npm run lint` was not re-run here (the fix report records 0 errors).

### Probe Execution

The wave-2 probe is a founder-gated production script, not a `probe-*.sh` gate. It is not run here (see Human Verification 3).

### Requirements Coverage

None mapped (ROADMAP: "Requirements: none mapped"). No orphans.

### Anti-Patterns Found

None blocking. No `TBD`, `FIXME` or `XXX` in files changed by the phase, and no added `TODO` or `HACK` lines. No stub returns on wired surfaces.

### Review findings

`252-REVIEW.md` raised two MEDIUMs (WR-01 Holdings MTD and Max DD, WR-02 rolling avg label in a zoom) and the silent-failure pass raised SFH-HIGH-1 (own-capital Holdings could never bind the snapshot) and SFH-MEDIUM-1 (probe could pass on no evidence). `252-REVIEW-FIX.md` and commits `f2e540856`, `c0a3da3ed`, `2354497db`, `f701b9103` fix all four; the code and their tests are present and green. IN-01 to IN-09 are LOW or Info by the repo rule, recorded and not fixed. Worth the founder's attention at the visual check: IN-02 (census arm 4 is per file, and `getFactsheetDetail` fails open but only the tearsheet reads it for identity), IN-03 (the returns route still ships raw `cagr`/`sharpe` JSON for a flagged strategy, consumer withholds), IN-06 (heatmap monthly cells), IN-07 and IN-08 (probe edge-case exit codes; safe direction, no false pass).

### Known local-only failures (not regressions)

`compute.conventions.test.ts` fixtures B and C (Node 25 float) and `RiskTabPanel.book-series.test.tsx` (fails on the base). Neither is on a path this phase changes (`compute.ts` is untouched).

### Human Verification Required

1. **Post-deploy PROD factsheet of the evidence composite** shows the withheld headline, share card and OG image (see frontmatter).
2. **Founder visual check** of copy and tone on all surfaces.
3. **Probe run** in the worker (founder-gated); a pass is the only input to a later MTM promotion, a fail keeps the withhold.
4. **Ship-time PROD census** re-take, and the CHANGELOG entry naming the moved-figure reading (none expected), the deleted `DEF-142.2-07` and the new `[252-SINGLEKEY-OPTIONS-CASH]`.

### Founder decision 2026-11-26 against human item 2 (copy and tone check)

The founder decided that the OG card does NOT get the withheld sentence and that the return and drawdown charts are NOT withheld; both stay as they are. So the share-card and OG-image expectations in human item 1 and the monthly-returns follow-up in item 2 are settled by this decision, not left open. Recorded in `252-CONTEXT.md` and the ROADMAP 252 section.

**Status stays `human_needed`:** the founder still runs the PROD probe (item 3), and the post-deploy factsheet and ship-time census items remain.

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

**Root cause (measured):** m3's smoothed build refuses on a D-09 `exercise` row: zero change, post-event position 0, on an instrument with 18 trades and no delivery, assignment or expiry row. Deribit documents `position` as the updated position size after the transaction, so the row states that the option closed. The retention-straddler hypothesis is disproved. The probe names only the first refusal per member. **Open:** accepting this exact shape reverses D-09 (founder decision 2026-09-26), so it waits on a founder ruling. G252-PROBE-M3 stays `failed` and Phase 252 stays open.

### Probe re-run 2026-11-27 18:36Z (after gap plan 08 shipped): PASS

Founder decision 2026-11-27 (partial reversal of D-09) shipped as gap plan 08. Same authorized launch, `DONE rc=0`:

```
{"basis":"smoothed_mtm","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":2,"member":"m1","member_verdict":"pass","option_activity":"yes","refusal_shape":null,"series_days":704,"top_ordinals":[242,219,264,222,257]}
{"basis":"cash_settlement","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":6,"member":"m1","member_verdict":"contrast","option_activity":"yes","refusal_shape":null,"series_days":704,"top_ordinals":[241,219,240,242,222]}
{"basis":"smoothed_mtm","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":0,"member":"m2","member_verdict":"pass","option_activity":"yes","refusal_shape":null,"series_days":410,"top_ordinals":[39,15,14,53,48]}
{"basis":"cash_settlement","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":0,"member":"m2","member_verdict":"contrast","option_activity":"yes","refusal_shape":null,"series_days":410,"top_ordinals":[39,48,50,53,33]}
{"basis":"smoothed_mtm","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":3,"member":"m3","member_verdict":"pass","option_activity":"yes","refusal_shape":null,"series_days":1232,"top_ordinals":[977,979,980,993,987]}
{"basis":"cash_settlement","bucketed_days":0,"build":"ok","build_error_detail":null,"c3":"pass","c4":"pass","days_over_guard":0,"days_over_half":3,"member":"m3","member_verdict":"contrast","option_activity":"yes","refusal_shape":null,"series_days":1232,"top_ordinals":[977,1167,979,146,980]}
{"failed_members":0,"members":3,"verdict":"pass"}
```

G252-PROBE-M3 is closed: the smoothed mark-to-market build computes for every member of the evidence composite. Per the 2026-11-25 ruling, this pass is the input to the MTM promotion plan. The headline stays withheld until that plan ships. The other human items in the frontmatter (post-deploy PROD factsheet check, ship-time census) stay open.

### Gaps Summary

No gaps in the scope of this run. Wave 1 is implemented, wired across every surface the ruling names, covered by a census, and green. Wave 2's measurement tooling exists, is read-only and redacted, and is tested against a stub. What remains is founder-gated: the post-deploy confirmation, the copy check, the probe run, the ship-time census and CHANGELOG, and, only if the probe passes, a promotion plan (`/gsd-plan-phase 252 --gaps`).

---

_Verified: 2026-11-25_
_Verifier: Claude (gsd-verifier)_

### Post-deploy PROD reading 2026-11-28 (gap plans 09-10 shipped as v0.133.115.0, #1412, merge 28ede757b): NOT promoted

Marker query first, named PRODUCTION; read-only except the two re-stitch enqueues through `enqueue_compute_job` (the product path `keys/sync` uses), 11:50Z. Main CI on 28ede757b green; the API `/health` reported 28ede757b at 11:42Z; the jobs ran on worker hosts that came up after the deploy. Worker redeploys from later merges (#1417, #1418) restarted both jobs once.

| composite | final job | claimed -> done | cash pass members done | result |
|---|---|---|---|---|
| B | attempt 2 | 12:37:25Z -> 12:54:56Z | 12:48:57Z (about 11.5 min) | cash headline, `unsmoothed_options_book`, by-basis keys `[cash_settlement]` only |
| A | attempt 3 (last) | 12:55:26Z -> 13:12:56Z | 13:06:58Z (about 11.5 min) | same |

No figure moved (the top-level scalars are byte-identical to the 2026-11-08 values) and the headline stays withheld, which is the designed fail-safe state. No `smoothed_mtm` key was stored, so the cause is `smoothed_basis_not_computed`. Timing: the stitch budget is 1200 s; the cash pass used about 690 s, leaving about 510 s, and the smoothed pass gets 0.7 of that (about 357 s). Both jobs ended about 358 s after their cash pass finished, which matches the bounded smoothed-pass timeout degrade. The worker log line naming the cause has been requested via the coordinator; this reading rests on timing until it arrives. G252-MTM-PROMOTION stays open.

### Post-deploy PROD reading 2026-11-28 after gap plan 11 (v0.133.119.0, #1425, merge 6f746f2ee): smoothed basis computes, not promoted

Marker query first, named PRODUCTION. Main CI on 6f746f2ee green; API `/health` reported it at 16:01Z; both re-stitch jobs (enqueued 16:02Z through `enqueue_compute_job`) ran on a worker host first seen after the merge, each on attempt 1 with no restart.

| composite | job claimed -> done | by-basis keys | headline |
|---|---|---|---|
| A | 16:02:11Z -> 16:17:19Z (about 15 min) | `smoothed_mtm`, `cash_settlement` | cash, `unsmoothed_options_book`, no `headline_basis` |
| B | 16:17:19Z -> 16:32:28Z (about 15 min) | `smoothed_mtm`, `cash_settlement` | same |

The crawl reuse works: the smoothed basis now computes inside the stitch budget on both composites (it did not at v0.133.115.0). It did not promote, so the headline stays withheld and no top-level figure moved. Stored smoothed object (both rows, identical series): cumulative return 12713.74 (cash 16361.73), CAGR about 2.4e12 (cash about 5.1e12), max drawdown -0.408 (cash -0.494), Sharpe 8.76 (cash 9.26). The row still carries `twr_chain_broken`, `headline_since` 2025-12-16, `dust_nav_guard` and `tiny_base_guard`, and no pre-retention flag, so the not-promoted cause is most likely P4 (`smoothed_chain_broken`); the worker log line naming the cause was requested via the coordinator.
