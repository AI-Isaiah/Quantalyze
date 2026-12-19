---
phase: 268-allocbook-an-allocator-s-book-is-composed-from-honest-inputs
verified: 2026-12-09T18:30:00Z
status: passed
score: 5/5 must-haves verified
verified_at_sha: 478aed68e1e9b33521398b5998b6e8b12747858b
drift_subjects:
  - src/lib/portfolio-exposure.ts
  - src/lib/okx-cash-cutoff.ts
  - src/lib/departed-history.ts
  - src/app/(dashboard)/allocations/widgets/allocation/AllocationOverTime.tsx
  - src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx
  - src/__tests__/holdings-history-reader-census.test.ts
  - analytics-service/services/job_worker.py
  - analytics-service/services/allocator_positions.py
  - supabase/migrations/down/20261011120000-rollback.sql
behavior_unverified: 0
overrides_applied: 0
---

# Phase 268: ALLOCBOOK Verification Report

**Phase Goal:** The allocator equity job treats departed and stitch-source keys exactly like counted keys, and tells a stitched account's empty writer basis apart from an absent one. The stored `allocator_holdings` history that still counts OKX open profit twice, and the scenario-commit audit sizes built on it, are corrected or withheld. The holdings writer drops its pre-D10 fallback once PROD shows the five-column index. DEBT-01 path: founder ruling 2026-12-07 "Withhold".
**Verified:** 2026-12-09 at HEAD `478aed68e1e9b33521398b5998b6e8b12747858b`
**Status:** passed
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths

| # | Truth (ROADMAP success criterion) | Status | Evidence |
|---|---|---|---|
| 1 | SC-1 (DEBT-01): no reader presents a double-counted OKX level from stored `allocator_holdings` history or audit sizes as measured; a test proves it | VERIFIED | `src/lib/portfolio-exposure.ts:386-392,497-532`: `isPreFixOkxCash` (okx, `isCashHolding`, `asof <= OKX_CASH_DOUBLE_COUNT_LAST_DAY`) withholds the whole day, returned as a `withheld_okx_cash_open_profit` gap, never a weight. `getNetExposureSeries` unchanged and pinned. Widget: withheld-only empty state and a visible caption (WR-02 fix) in `AllocationOverTime.tsx`; band kind in `chart-gaps.tsx`. Standing census `holdings-history-reader-census.test.ts` classifies every `allocator_holdings` reader (TS 9, Py 7, SQL 6), fails on an unclassified one, and requires the series reader to USE the constant in code. Latest-per-key, mark-only and GDPR-export readers are named, non-withholding classes with recorded reasons (CONTEXT: all 5 OKX keys have a poll after the cutoff; mark readers read `mark_price`, not the doubled `total`). Audit half: measured zero (CONTEXT, PROD 2026-12-07, marker first), cited, not re-read. Stored rows untouched, no PROD write, per the ruling. I ran the vitest set (150 passed). |
| 2 | SC-2 (DEBT-08): empty-but-present basis told apart from absent; an all-empty stitched account raises `writer_basis_absent_stitched`; partial case unchanged; test fails first | VERIFIED | `job_worker.py` tracks `empty_basis_keys` at the departed, stitch-source and counted sites (20350, 20426, 20454) and raises the existing absent-stitched counters when every member is empty (`:20699-20707`); non-stitched empty basis on a basis venue raises benign `writer_basis_empty` plus count and counts-only warning (`:20770`, `:21263`, `:21304`, `:21491`). `read_writer_basis` itself is unchanged (already returned `None` vs `({}, {})`; the defect was at its callers, which CONTEXT left to the planner). Partial-empty keeps blocking `key_inputs_mismatch`, pinned. I ran the arms against the pre-phase `job_worker.py` (base `5633b72da`) with HEAD tests: the all-empty arms `[deribit]` and `[mt5]` and both `writer_basis_empty` arms FAIL; all pass on HEAD. Scope note below. |
| 3 | SC-3 (DEBT-09): departed and stitch-source BTC keys are split at interior unpriced days like counted keys, or refused with `key_inputs_mismatch` when they carry holes; test fails first | VERIFIED | Departed branch reads `read_native_key_inputs(departed_payload)` into `unpriced_days_by_key` / `segment_terminals_by_key` (`:20371-20378`), so the existing compose splits it. Stitch source: owned-window hole judgment (CR-01 fix, `_stitch_owned_window`/`_owns_day`) adds to `stitch_source_hole_keys`, blocking `key_inputs_mismatch` for JOINED accounts only (`:20715-20741`); unreadable native fields block by name (`stitch_source_unreadable_keys`, WR-01/M3) and a departed unreadable key is left out under `native_fields_unreadable` with a TS twin (`departed-history.ts`, R2-WR-01) pinned by a shared fixture. Against pre-phase `job_worker.py` these FAIL: departed split arm, joined-source hole arm, owned-window arm, the 3 unreadable-source arms, the 3 unreadable-departed arms, the 3 shared-fixture arms. All pass at HEAD. |
| 4 | SC-4 (DEBT-13): PROD `pg_indexes` reading shows the five-column index, then `persist_allocator_holdings` loses the pre-D10 constant, 42P10 branch and tests; down header says roll the writer back first | VERIFIED | Trigger reading is in 268-CONTEXT.md (2026-12-07, marker first: five-column unique index present, no four-column unique index). Cited, PROD not re-read. `grep HOLDINGS_CONFLICT_TARGET_PRE_D10` over `analytics-service src supabase` finds only the removal pins in the test file (2 lines). `allocator_positions.py` has no `PRE_D10`, `42P10` constant or `APIError`. The down header now reads "THE WRITER MUST BE ROLLED BACK FIRST ... deploy a worker build that upserts on the four-column target ... and only then run it". The applied migration is untouched. Against pre-phase writer and header, 3 arms FAIL (42P10 propagation after one call, no-fallback pin, header pin); all pass at HEAD. |
| 5 | SC-5 (PROOF-01): every gate the requirements rely on goes RED on pre-fix code or a neutered copy, is restored by `cp` and `cmp`, then GREEN, recorded verbatim | VERIFIED | Records exist for every gate. 268-01 SUMMARY: tracer RED plus neuters A-J, W, X, each `identical=True`. 268-02: RED on HEAD, T1 and M1-M7 with RED lines and `RESTORED_CMP_OK`. 268-03: RED on pre-change writer and header, `cmp exit=0`. 268-04: RED on Wave-1 tree plus T1, N1-N4 with `*_RESTORED_CMP_OK`. 268-05: omitted-entry REDs and N1-N6, `cmp-identical`. 268-06: runbook pin neuter, `cmp` identical. REVIEW "fixes applied": CR-01 RED line plus neuter; WR-01 RED lines for 6 arms; R2-WR-01/M1/M2 RED lines; M1/M3 neuter with `cp`/`cmp`. WR-02's RED line was explicitly not re-measured in the REVIEW, so I did it myself (below). No new SQL gate arm was added, so the `RED-UNDER` twin clause does not apply. |

**Score:** 5/5 truths verified (0 present-but-behavior-unverified)

### Independent checks I ran (not taken from SUMMARY)

| Check | Command (from repo root unless noted) | Result |
|---|---|---|
| Vitest, DEBT-01 reader, band, widget, census, departed twin | `npm run test -- src/lib/portfolio-exposure.test.ts <chart-gaps.test.tsx> <widgets/allocation> src/__tests__/holdings-history-reader-census.test.ts src/lib/departed-history.test.ts` | `Test Files 6 passed (6)`, `Tests 150 passed (150)` |
| Pytest, 8 phase files (`analytics-service/`) | `python3 -m pytest tests/test_allocator_equity_{writer_basis,departed,native_unpriced,no_capital_exit}.py tests/test_derive_allocator_equity_job.py tests/test_persist_holdings_conflict_target.py tests/test_allocator_positions.py tests/test_allocator_positions_non_ccxt.py` | `765 passed, 3 warnings` |
| Strict mypy at CI's version (`analytics-service/`) | scratchpad venv `mypy --strict ... services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `mypy 2.4.0`, `Success: no issues found in 151 source files` |
| RED on pre-phase code for DEBT-08/09/13 | `git archive HEAD` copy in the scratchpad, `job_worker.py`, `allocator_positions.py` and the down file replaced with `5633b72da`, HEAD tests | `20 failed, 299 passed`: all DEBT-08, DEBT-09 and DEBT-13 arms listed under SC-2/3/4 (one extra: `test_the_writers_conflict_target_is_the_migrations_unique_index`, failing in my copy only because the copy lacks the applied migration file) |
| Neuter DEBT-01 reader (`r.asof <= "0000-00-00"`) | `npm run test -- src/lib/portfolio-exposure.test.ts src/__tests__/holdings-history-reader-census.test.ts`; restored with `cp`, `cmp` ok, `git status` clean | `Tests 5 failed \| 46 passed (51)`: boundary, venue-case, mixed-runs, all-withheld arms and the census TS-reader arm |
| Neuter WR-02 caption (`{withheldDays > 0 && (` to `{false && (`) | `npm run test -- src/app/(dashboard)/allocations/widgets/allocation`; restored with `cp`, `cmp` ok, `git status` clean | `Tests 1 failed \| 23 passed (24)`: `points present + a withheld span under 5 days: a visible caption names the days and the cutoff, hedged` |
| Debt-marker gate | added lines in `src analytics-service supabase docs` matching `TBD`, `FIXME`, `XXX` | none |
| TODOS closure | grep the four ids in `TODOS.md` | 0 matches (all four deleted) |

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `src/lib/okx-cash-cutoff.ts` | the cutoff constant `"2026-10-28"` with its dated docblock | VERIFIED | Client-safe module; re-exported by `portfolio-exposure.ts` |
| `src/lib/portfolio-exposure.ts` | whole-day withhold, closed gap kinds | VERIFIED | Wired into `getAllocationSeries`; used in code (census-enforced) |
| `src/app/(dashboard)/allocations/widgets/lib/chart-gaps.tsx` | "Withheld" band kind | VERIFIED | Band title and label; arms in `chart-gaps.test.tsx` |
| `.../allocation/AllocationOverTime.tsx` | withheld empty state and caption | VERIFIED | Never prints the zero-notional copy for a withheld-only window |
| `src/__tests__/holdings-history-reader-census.test.ts` | standing reader census | VERIFIED | 13 arms, floors, closed class set, planted-tree arms |
| `analytics-service/services/job_worker.py` | DEBT-08 and DEBT-09 logic | VERIFIED | See SC-2/3 |
| `analytics-service/services/allocator_positions.py` | single upsert, no fallback | VERIFIED | See SC-4 |
| `supabase/migrations/down/20261011120000-rollback.sql` | writer-first header | VERIFIED | See SC-4 |
| `analytics-service/tests/fixtures/departed_anchor_payloads.json`, `src/lib/departed-history.ts` | Python/TS parity for an unreadable departed row | VERIFIED | Parity arms pass on both sides |
| `docs/runbooks/marksource-okx-history-correction.md` | dated CORRECTED note | VERIFIED | 11 insertions, 0 deletions, pin neutered RED then GREEN |

### Key Link Verification

| From | To | Via | Status |
|---|---|---|---|
| `getAllocationSeries` | `OKX_CASH_DOUBLE_COUNT_LAST_DAY` | import from `okx-cash-cutoff`, used in `isPreFixOkxCash` | WIRED (census arm goes RED on the neuter) |
| `getAllocationSeries` gaps | `chart-gaps.tsx` band and widget copy | `kind: "withheld_okx_cash_open_profit"` | WIRED (e2e arm: stored rows to rendered Withheld band) |
| `read_writer_basis` result | `empty_basis_keys` | three call sites | WIRED |
| `empty_basis_keys` | `absent_stitched_*` counters and `writer_basis_empty` flag | stitch loop and benign-flag table | WIRED |
| departed row native fields | compose segment split | `read_native_key_inputs(departed_payload)` | WIRED |
| stitch-source holes | `KEY_INPUTS_MISMATCH` | `stitch_source_hole_keys` / `stitch_source_unreadable_keys` in the condition (`:21323-21324`) | WIRED |
| Python `read_native_key_inputs` | TS `departedAnchorOf` | shared fixture `departed_anchor_payloads.json` | WIRED (3 reject paths pinned) |

### Data-Flow Trace (Level 4)

| Artifact | Variable | Source | Real data | Status |
|---|---|---|---|---|
| `AllocationOverTime` | `points`, `gaps` | `getAllocationSeries(userId)` over `fetchHoldings` (a real `allocator_holdings` query, D-11 counted rows) | Yes | FLOWING |
| compose job | `unpriced_days_by_key` for departed and sources | stored `key_inputs` rows | Yes | FLOWING |

### Requirements Coverage

| Requirement | Source Plan | Status | Evidence |
|---|---|---|---|
| DEBT-01 | 268-01, 268-05, 268-06 | SATISFIED | SC-1. Founder "Withhold" ruling recorded in ROADMAP and CONTEXT; no PROD write |
| DEBT-08 | 268-02, 268-06 | SATISFIED | SC-2 |
| DEBT-09 | 268-04, 268-06 | SATISFIED | SC-3 |
| DEBT-13 | 268-03, 268-06 | SATISFIED | SC-4 |

All four IDs appear in PLAN frontmatter and in `.planning/REQUIREMENTS.md` (lines 80, 87, 88, 92); no orphaned requirement maps to Phase 268. The REQUIREMENTS.md traceability rows still read `Pending` (lines 195, 202, 203, 207). The records step updates them; that is not a code gap.

### Anti-Patterns Found

None blocking. No `TBD`/`FIXME`/`XXX` added. No stub, hardcoded-empty or console-only implementation reaches a rendered or composed value in the touched files.

### Behavioral Spot-Checks

See "Independent checks I ran". Step 7b ran named test files, not the full suite. The full workspace suite was not re-run.

### Probe Execution

SKIPPED: the phase declares no probe scripts.

### Human Verification Required

None. A visual look at the Withheld band and the caption in a browser was considered and not made a gate: the goal is that no reader shows these days as measured, and DOM-level arms prove the band kind, the title text and the visible caption (neuter-verified above). See the advisory below.

## Findings and Residuals (non-blocking)

No BLOCKER. All items are WARNING or INFO and none changes the verdict.

1. **WARNING (scope reading, documented):** SC-2/DEBT-08 says "neither case falls back quietly". The phase treats a plain ABSENT basis on a NON-stitched key as the legacy row D-06 kept composing as before (CONTEXT, recorded in the 268-02 SUMMARY "Scope fact"). Absent-stitched already raised `writer_basis_absent_stitched` before this phase. The deleted TODOS entry's own gate was "an empty basis is told apart from an absent one and an all-empty stitched account raises its flag", and both hold with tests that fail first. If the founder meant a flag for an absent non-stitched basis too, that is not delivered and is a decision for them.
2. **INFO (accepted by measurement):** the latest-per-key readers (`latest-holdings-per-key`, `match.py`, `commit_scenario_batch`) are deliberately not date-filtered. The claim that none can show a pre-fix row rests on the dated PROD measurement in CONTEXT (all 5 OKX keys have a poll after 2026-10-29). It is a point-in-time measurement, not a code guard. The audit half is likewise a measured zero. Both are as the founder ruling and the task note stated; I did not re-read PROD.
3. **INFO (cutoff assumption):** the cutoff assumes the #1141 Railway deploy landed before the 2026-10-29 poll; the deploy instant is unmeasured (stated in `okx-cash-cutoff.ts` and the 268-01 SUMMARY). Review IN-08: the whole-day withhold also hides about 102 of 301 rows that were likely never doubled. Founder-ruled and conservative.
4. **INFO (full-suite triage, not re-run in full):** the 268-06 phase gate records 6 to 7 failing vitest tests as environmental or pre-existing, none in a file this phase changed. I re-ran two. `compute.conventions.test.ts` (fixtures B and C) fails by 1 ULP on `skew`, and `src/lib/factsheet` is not in the phase diff. `gdpr-export-coverage-hook.test.ts` fails with `MEASURE_FAIL ... pinned tsx is absent` because this worktree has no `node_modules/.bin/tsx`. Neither was checked against `origin/main`. CI is the authority on them.
5. **INFO (local mypy):** the plan SUMMARYs record mypy 2.0.0 as the local version. I re-ran at the CI version 2.4.0 and it is clean (151 files).
6. **INFO (review leftovers, LOW or INFO, per repo rule not booked):** R3-IN-01 (parity fixture pins 3 of 12 reject paths), R3-IN-02 (stale rationale comment), R3-IN-03 (card sentence passive), R3-IN-04 (anchor gate differs for non-numeric `anchor_usd`, not reachable from this repo's writers), R2-IN-02, R2-IN-04 and R2-IN-05. Round 3 found 0 HIGH and 0 MEDIUM.
7. **Advisory (not blocking):** the review said the band `<title>` is not perceivable and the WR-02 caption fixes that; I did not render it in a browser. Copy against DESIGN.md (passive voice in the caption, "1 days" band title) is review LOW material, not a goal gap.

## Gaps Summary

No gaps. Each ROADMAP success criterion is backed by code in the tree, by tests that pass at HEAD, and by tests that I re-confirmed fail on pre-phase code or a neutered copy. The four requirement IDs are accounted for in the PLAN frontmatter and in REQUIREMENTS.md. The only open items are the ones the ship and records steps own (CHANGELOG entry naming the four deleted TODOS ids, REQUIREMENTS.md traceability rows, STATE and ROADMAP progress).

---

_Verified: 2026-12-09_
_Verifier: Claude (gsd-verifier)_
