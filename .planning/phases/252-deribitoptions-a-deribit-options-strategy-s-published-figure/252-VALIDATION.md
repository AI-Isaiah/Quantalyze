---
phase: "252"
slug: "deribitoptions"
# status lifecycle: draft (seeded by plan-phase) → validated (set by validate-phase §6)
status: validated
nyquist_compliant: true
wave_0_complete: true
created: "2026-11-25"
validated: "2026-12-01"
verified_at_sha: 53efb0fe0
---

# Phase 252 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `252-RESEARCH.md` `## Validation Architecture`.
> Audited retroactively by `/gsd-validate-phase 252` on 2026-12-01, after the phase closed (records PR #1448). The file was in State A: seeded at plan time and never filled. 32 tasks across 12 plans, and every one carries an `<automated>` command. No task is a checkpoint. The phase owns no requirement ID (`requirements: []` in every plan); its contract is the six ROADMAP success criteria, which `252-VERIFICATION.md` verifies. No gap was found, so no nyquist auditor was spawned and no test was added.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (TS); pytest + mypy strict (Python, plans 06 to 09 and 11) |
| **Config file** | `vitest.config.ts`; `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` |
| **Quick run command** | `npx vitest run src/lib/factsheet/headline-basis.test.ts src/lib/factsheet/headline-verdict.parity.test.ts src/__tests__/options-cash-wallet-withhold.census.test.ts` (TS); `cd analytics-service && python3 -m pytest tests/test_stitch_composite_job.py tests/test_deribit_options_smoothed_probe.py -q` (Python) |
| **Full suite command** | `npm run typecheck && npm run lint && npm test`; `cd analytics-service && pytest` |
| **Estimated runtime** | quick: 6.4 s TS, 26 s Python; phase subset: vitest about 90 s, pytest about 6 min |

---

## Sampling Rate

- **After every task commit:** the quick run command plus the touched test file
- **After every plan wave:** `npm run typecheck && npm run lint && npx vitest run src/lib src/__tests__`, plus CI mypy strict for any Python touch
- **Before `/gsd-verify-work`:** full suite must be green
- **Max feedback latency:** 60 seconds for the quick command

---

## Audit run (2026-12-01, origin/main 53efb0fe0)

| Layer | Command | Result |
|-------|---------|--------|
| vitest, every TS test file the 32 `<automated>` commands name (50 paths, 55 files once the two directory arguments expand) | `npx vitest run --testTimeout=60000 <files>` | **55 files, 2077 passed**, 0 failed, 0 skipped (87 s) |
| pytest, every Python test file the commands name (31 files) | `python3 -m pytest <31 files> -q -p no:cacheprovider` | **1575 passed**, 0 failed, 0 skipped (353 s) |
| file existence | each path in every `<automated>` command | all present at HEAD |

Quick commands timed on 2026-12-01: the TS quick run took 6.4 s (201 passed) and the Python quick run took 26 s (248 passed). `mypy --strict` was not re-run locally. The CI `python` job runs it on every push, and CI on main at 53efb0fe0 reads 28 success and 2 skipped check runs (`gh api .../commits/53efb0fe0/check-runs`). Plan 05 Task 3's `grep -a -c` checks on `TODOS.md` still hold at HEAD: `DEF-142.2-07` 0, `252-SINGLEKEY-OPTIONS-CASH` 1.

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Task | Test Type | Automated Command (files) | File Exists | Status |
|---------|------|------|-------------|------|-----------|---------------------------|-------------|--------|
| 252-01-01 | 01 | 1 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "an options book measured on the cash wallet is withheld by name": predicate, c... | vitest | `src/lib/factsheet/composite-read-path.headline-basis.test.ts`; `src/lib/factsheet/composite-read-path.test.ts`; `src/lib/factsheet/headline-basis.test.ts`; `src/lib/factsheet/headline-verdict.parity.test.ts` | ✅ | ✅ green |
| 252-01-02 | 01 | 1 | SC (no REQ-ID) | Task 2: The card names the reason, and the negatives, the MT5 shape and the basis carve-out are pinned tabl... | vitest | `src/__tests__/recompute-verdict-census.test.ts`; `src/app/api/og/factsheet/[id]/route.figure-gate.test.tsx`; `src/app/factsheet/[id]/v2/FactsheetView.headline-coverage.test.tsx`; `src/lib/factsheet/composite-read-path.headline-basis.test.ts`; `src/lib/factsheet/headline-basis.test.ts` | ✅ | ✅ green |
| 252-01-03 | 01 | 1 | SC (no REQ-ID) | Task 3: Bump the public factsheet payload cache key to v28 | vitest | `src/__tests__/phase-148-owner-lane-cache-isolation.test.ts`; `src/app/factsheet-share/[token]/page.cache-isolation.test.tsx`; `src/app/factsheet-share/[token]/page.no-cache-reach.test.ts`; `src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx` | ✅ | ✅ green |
| 252-02-01 | 02 | 2 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "the whole full-history factsheet withholds an options book": trailing windows,... | vitest | `src/app/factsheet/[id]/v2/FactsheetView.withheld-renderings.test.tsx`; `src/app/factsheet/[id]/v2/MetricsColumn.headline-bench.test.tsx`; `src/app/factsheet/[id]/v2/MetricsColumn.withheld-panels.test.tsx`; `src/lib/factsheet/build-payload.headline-source.test.ts`; `src/lib/factsheet/build-payload.test.ts` | ✅ | ✅ green |
| 252-02-02 | 02 | 2 | SC (no REQ-ID) | Task 2: The leverage what-if and the mark-to-market toggle copy honour the options cause | vitest | `src/app/factsheet/[id]/v2/FactsheetBody.basis.test.tsx`; `src/app/factsheet/[id]/v2/FactsheetBody.smoothed-killswitch.test.tsx`; `src/app/factsheet/[id]/v2/basis-context.leverage.test.tsx`; `src/app/factsheet/[id]/v2/basis-context.test.tsx` | ✅ | ✅ green |
| 252-02-03 | 02 | 2 | SC (no REQ-ID) | Task 3: A selected range on an options book withholds its figures with the named reason, while the charts s... | vitest | `src/app/factsheet/[id]/v2/FactsheetView.window-kpis.test.tsx`; `src/app/factsheet/[id]/v2/FactsheetView.withheld-renderings.test.tsx`; `src/app/factsheet/[id]/v2/MetricsColumn.headline-bench.test.tsx`; `src/app/factsheet/[id]/v2/MetricsColumn.withheld-panels.test.tsx` | ✅ | ✅ green |
| 252-03-01 | 03 | 2 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "a composed options book's returns response says its figures are withheld": the... | vitest | `src/__tests__/figure-gate-census.test.ts`; `src/__tests__/recompute-verdict-census.test.ts`; `src/app/api/strategies/[id]/returns/route.test.ts`; `src/lib/figure-gate.test.ts` | ✅ | ✅ green |
| 252-03-02 | 03 | 2 | SC (no REQ-ID) | Task 2: A Scenario composer constituent carrying the flag has its own annualized figures withheld, on the d... | vitest | `src/app/(dashboard)/allocations/components/ScenarioComposer.constituent-figure-gate.test.tsx`; `src/app/(dashboard)/allocations/lib/constituent-figure.test.ts`; `src/lib/figure-record-scalars.test.ts` | ✅ | ✅ green |
| 252-03-03 | 03 | 2 | SC (no REQ-ID) | Task 3: A recommendations card for an options book shows no cash-wallet figures, judged on the effective fl... | vitest | `src/__tests__/figure-gate-census.test.ts`; `src/__tests__/recompute-verdict-census.test.ts`; `src/app/(dashboard)/recommendations/page.figure-gate.test.tsx`; `src/app/(dashboard)/recommendations/page.rerun-hold.test.tsx` | ✅ | ✅ green |
| 252-04-01 | 04 | 3 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "a Discovery row for an options book is blank and names why": the ranking alias... | vitest | `src/__tests__/phase-149-my-strategies-parity.test.ts`; `src/__tests__/recompute-verdict-census.test.ts`; `src/app/(dashboard)/strategies/page.table.test.tsx`; `src/lib/queries.options-withhold.test.ts`; `src/lib/queries.test.ts` | ✅ | ✅ green |
| 252-04-02 | 04 | 3 | SC (no REQ-ID) | Task 2: The percentile readers drop a flagged row from every peer set, and book legs carry the marker to th... | vitest | `src/__tests__/recompute-verdict-census.test.ts`; `src/app/(dashboard)/allocations/components/HoldingsTable.figure-gate.test.tsx`; `src/app/(dashboard)/allocations/lib/strategies-row-adapter.test.ts`; `src/lib/figure-record-scalars.test.ts`; `src/lib/queries.figure-record-report.test.ts`; `src/lib/queries.options-withhold.test.ts`; `src/lib/queries.percentile-columns.test.ts` | ✅ | ✅ green |
| 252-04-03 | 04 | 3 | SC (no REQ-ID) | Task 3: The Discovery table and grid render the flagged row with no rank and a named reason | vitest | `src/components/strategy/StrategyGrid.figure-gate.test.tsx`; `src/components/strategy/StrategyTable.options-withhold.test.tsx`; `src/components/strategy/StrategyTable.stale-series.test.tsx`; `src/components/strategy/StrategyTable.test.tsx` | ✅ | ✅ green |
| 252-05-01 | 05 | 4 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "a flagged strategy on Compare shows no figure and says why": page-select alias... | vitest | `src/app/(dashboard)/compare` (dir); `src/components/strategy/CompareTable*`; `src/__tests__/recompute-verdict-census.test.ts`; `src/components/strategy/CompareEquityOverlay.test.tsx`; `src/lib/queries.test.ts` | ✅ | ✅ green |
| 252-05-02 | 05 | 4 | SC (no REQ-ID) | Task 2: The census test pins seam agreement, the Python producer's string, the literal allowlist and the co... | vitest | `src/__tests__/figure-gate-census.test.ts`; `src/__tests__/options-cash-wallet-withhold.census.test.ts`; `src/__tests__/recompute-verdict-census.test.ts` | ✅ | ✅ green |
| 252-05-03 | 05 | 4 | SC (no REQ-ID) | Task 3: Decide DEF-142.2-07 (close and delete, with the census reading recorded) and book the single-key fo... | vitest | `src/__tests__/verify-plan-anchors.test.ts` | ✅ | ✅ green |
| 252-06-01 | 06 | 1 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "one composite measured on a stubbed exchange prints a redacted pass": members... | pytest | `tests/test_deribit_options_smoothed_probe.py` | ✅ | ✅ green |
| 252-06-02 | 06 | 1 | SC (no REQ-ID) | Task 2: Every failure arm, the redaction contract and the source pins that keep the probe read-only and the... | pytest + mypy strict | `tests/test_deribit_options_smoothed_probe.py`; `tests/test_navbreach_anchor_probe.py` | ✅ | ✅ green |
| 252-07-01 | 07 | 1 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "a retention-straddling hole is named by side and retention in the probe's reco... | pytest | `tests/test_deribit_options_smoothed_probe.py`; `tests/test_deribit_txn.py`; `tests/test_navbreach_anchor_probe.py`; `tests/test_smoothed_mtm_core.py` | ✅ | ✅ green |
| 252-07-02 | 07 | 1 | SC (no REQ-ID) | Task 2: The D-09 exercise and expiry refusals each raise their own subclass with a closed row-shape census... | pytest | `tests/test_deribit_assignment.py`; `tests/test_deribit_options_smoothed_probe.py`; `tests/test_navbreach_anchor_probe.py` | ✅ | ✅ green |
| 252-07-03 | 07 | 1 | SC (no REQ-ID) | Task 3: The hole matrix, the consumer pins that prove no degrade reason or stored string moves, and the pha... | pytest + mypy strict | `tests/test_broker_dailies.py`; `tests/test_deribit_account_summary_capture.py`; `tests/test_deribit_assignment.py`; `tests/test_deribit_ingest.py`; `tests/test_deribit_key_mode_options_basis.py`; `tests/test_deribit_nav_twin.py`; `tests/test_deribit_options_smoothed_probe.py`; `tests/test_deribit_txn.py`; `tests/test_navbreach_anchor_probe.py`; `tests/test_smoothed_mtm_core.py`; `tests/test_stitch_composite_job.py` | ✅ | ✅ green |
| 252-08-01 | 08 | 1 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "a measured-shape exercise closes the option": replay close, real smoothed buil... | pytest | `tests/test_deribit_assignment.py`; `tests/test_deribit_options_smoothed_probe.py`; `tests/test_deribit_txn.py`; `tests/test_smoothed_mtm_core.py` | ✅ | ✅ green |
| 252-08-02 | 08 | 1 | SC (no REQ-ID) | Task 2: Every other exercise shape still refuses byte-identically, the cash twins and type sets do not move... | pytest + mypy strict | `tests/test_broker_dailies.py`; `tests/test_deribit_account_summary_capture.py`; `tests/test_deribit_assignment.py`; `tests/test_deribit_ingest.py`; `tests/test_deribit_key_mode_options_basis.py`; `tests/test_deribit_nav_twin.py`; `tests/test_deribit_options_smoothed_probe.py`; `tests/test_deribit_txn.py`; `tests/test_navbreach_anchor_probe.py`; `tests/test_smoothed_mtm_core.py`; `tests/test_stitch_composite_job.py` | ✅ | ✅ green |
| 252-09-01 | 09 | 1 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "an option-active composite whose smoothed build computes stores the smoothed h... | pytest + mypy strict | `tests/test_stitch_composite.py`; `tests/test_stitch_composite_job.py` | ✅ | ✅ green |
| 252-09-02 | 09 | 1 | SC (no REQ-ID) | Task 2: The fail-safe matrix, the exactly-one-marker invariant, the honest smoothed derive, no-option byte... | pytest + mypy strict | `tests/test_composite_headline_parity.py`; `tests/test_deribit_key_mode_options_basis.py`; `tests/test_deribit_options_smoothed_probe.py`; `tests/test_ledger_refresh_composite_nondestructive.py`; `tests/test_mtm_single_key.py`; `tests/test_nav_marks_composite.py`; `tests/test_nav_marks_composite_allocated.py`; `tests/test_probe_composite_claimtime.py`; `tests/test_stamp_io_exhaustive.py`; `tests/test_stitch_composite.py`; `tests/test_stitch_composite_entry_snapshot.py`; `tests/test_stitch_composite_job.py`; `tests/test_stitch_flow_agreement.py` | ✅ | ✅ green |
| 252-10-01 | 10 | 2 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "a promoted composite's stored row becomes a payload that names the smoothed he... | vitest | `src/lib/factsheet/build-payload.headline-agreement.test.ts`; `src/lib/factsheet/composite-read-path.headline-basis.test.ts`; `src/lib/factsheet/composite-read-path.test.ts`; `src/lib/factsheet/headline-basis.test.ts`; `src/lib/factsheet/headline-verdict.parity.test.ts` | ✅ | ✅ green |
| 252-10-02 | 10 | 2 | SC (no REQ-ID) | Task 2: The factsheet opens a promoted composite on the smoothed basis, shows the segment with the UI flag... | vitest | `src/app/factsheet/[id]/v2/FactsheetBody.basis.test.tsx`; `src/app/factsheet/[id]/v2/FactsheetBody.smoothed-killswitch.test.tsx`; `src/app/factsheet/[id]/v2/FactsheetView.withheld-renderings.test.tsx`; `src/app/factsheet/[id]/v2/MetricsColumn.withheld-panels.test.tsx`; `src/app/factsheet/[id]/v2/basis-context.test.tsx` | ✅ | ✅ green |
| 252-10-03 | 10 | 2 | SC (no REQ-ID) | Task 3: Census proof that every surface agrees on a promoted row, the marker's cross-language pin, the cach... | vitest | `src/__tests__/figure-gate-census.test.ts`; `src/__tests__/options-cash-wallet-withhold.census.test.ts`; `src/__tests__/phase-148-owner-lane-cache-isolation.test.ts`; `src/__tests__/recompute-verdict-census.test.ts`; `src/app/factsheet-share/[token]/page.cache-isolation.test.tsx`; `src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx`; `src/lib/figure-record-scalars.test.ts`; `src/lib/queries.test.ts` | ✅ | ✅ green |
| 252-11-01 | 11 | 1 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "an option-active composite stitch crawls each Deribit member once and builds i... | pytest + mypy strict | `tests/test_composite_headline_parity.py`; `tests/test_deribit_key_mode_options_basis.py`; `tests/test_deribit_options_basis_ledger.py`; `tests/test_mtm_single_key.py`; `tests/test_nav_marks_composite.py`; `tests/test_nav_marks_composite_allocated.py`; `tests/test_stitch_composite.py`; `tests/test_stitch_composite_job.py` | ✅ | ✅ green |
| 252-11-02 | 11 | 1 | SC (no REQ-ID) | Task 2: Per-member identity in both extraction modes, release on every path, the allocated-mode equality, P... | pytest + mypy strict | `tests/test_analytics_runner.py`; `tests/test_benchalign.py`; `tests/test_benchmark_since_census.py`; `tests/test_composite_headline_parity.py`; `tests/test_computed_at_stamp_census.py`; `tests/test_computing_started_at_stamp.py`; `tests/test_dailies_writer_no_hole.py`; `tests/test_deribit_key_mode_options_basis.py`; `tests/test_deribit_nav_twin.py`; `tests/test_deribit_options_basis_ledger.py`; `tests/test_deribit_options_smoothed_probe.py`; `tests/test_failed_status_logged.py`; `tests/test_ledger_refresh_composite_nondestructive.py`; `tests/test_ledger_refresh_gates.py`; `tests/test_mtm_single_key.py`; `tests/test_nav_marks_composite.py`; `tests/test_nav_marks_composite_allocated.py`; `tests/test_no_contact_support_copy.py`; `tests/test_probe_composite_claimtime.py`; `tests/test_smoothed_mtm_core.py`; `tests/test_stamp_io_exhaustive.py`; `tests/test_stitch_composite.py`; `tests/test_stitch_composite_entry_snapshot.py`; `tests/test_stitch_composite_job.py`; `tests/test_stitch_flow_agreement.py` | ✅ | ✅ green |
| 252-12-01 | 12 | 1 | SC (no REQ-ID) | Task 1 (tracer): End-to-end "the PROD-shape row through the real share route shows the smoothed segment dis... | vitest | `src/__tests__/smoothed-segment-withheld.test.tsx`; `src/app/factsheet/[id]/v2/FactsheetBody.basis.test.tsx`; `src/app/factsheet/[id]/v2/FactsheetBody.smoothed-killswitch.test.tsx`; `src/app/factsheet/[id]/v2/basis-context.test.tsx`; `src/lib/factsheet/composite-read-path.headline-basis.test.ts`; `src/lib/factsheet/composite-read-path.test.ts` | ✅ | ✅ green |
| 252-12-02 | 12 | 1 | SC (no REQ-ID) | Task 2: The owner factsheet and Compare proofs, and the controls that pin what does not change | vitest | `src/__tests__/smoothed-segment-withheld.test.tsx`; `src/app/(dashboard)/compare/page.test.tsx`; `src/app/factsheet-share/[token]/page.test.tsx` | ✅ | ✅ green |
| 252-12-03 | 12 | 1 | SC (no REQ-ID) | Task 3: Cache-key bump, the payload type docblock, the reader audit and the phase gates | vitest | `src/__tests__/options-cash-wallet-withhold.census.test.ts`; `src/__tests__/phase-148-owner-lane-cache-isolation.test.ts`; `src/__tests__/smoothed-segment-withheld.test.tsx`; `src/app/factsheet-share/[token]/page.cache-isolation.test.tsx`; `src/app/factsheet/[id]/v2/page.public-cache-key.test.tsx` | ✅ | ✅ green |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

Threat references for each plan are in `252-SECURITY.md`.

---

## Wave 0 Requirements

- [x] `src/__tests__/options-cash-wallet-withhold.census.test.ts`
- [x] new cases in `src/lib/factsheet/headline-basis.test.ts` and `src/lib/factsheet/headline-verdict.parity.test.ts`
- [x] `analytics-service/tests/test_deribit_options_smoothed_probe.py` (wave 2)
- [x] `npm ci` in the worktree

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions | Result |
|----------|-------------|------------|-------------------|--------|
| Withheld-reason wording and muted tone on factsheet, share card, Compare, Discovery | SC-3 | user-facing copy (Claude's discretion, founder sees it) | founder visual check after deploy | done: founder confirmed copy and tone 2026-12-01 (`252-VERIFICATION.md`) |
| Evidence composite shows the withheld headline on PROD | SC-3 | needs the deployed build | open the owner factsheet after deploy | done: owner factsheet confirmed in the founder's signed-in browser 2026-12-01 |
| Wave 2 measurement run | ruling (measure first) | needs the keys' credentials in the worker | founder-gated run of the probe | done: PROD probe PASS 2026-11-27 18:36Z, members 3, failed 0 (G252-PROBE-M3) |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 60s (quick commands measured at 6.4 s TS and 26 s Python)
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** approved 2026-12-01 (retroactive `/gsd-validate-phase 252`)

## Validation Audit 2026-12-01

| Metric | Count |
|---|---|
| Gaps found | 0 |
| Resolved | 0 |
| Escalated | 0 |
