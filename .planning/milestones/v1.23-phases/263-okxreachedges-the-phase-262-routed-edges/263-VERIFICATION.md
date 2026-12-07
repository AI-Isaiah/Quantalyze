---
phase: 263-okxreachedges-the-phase-262-routed-edges
verified: 2026-12-02T00:00:00Z
status: passed
score: 5/5 must-haves verified (SC-1 verified at the write; its durability read is pending)
verified_at_sha: b178f637c4f39c42d39a4b13ed8c4ecd1690611a
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/services/broker_dailies.py
  - analytics-service/tests/test_okx_composite_reach.py
  - analytics-service/tests/test_okx_sparse_first_mark.py
  - analytics-service/tests/test_nav_mark_before_refusal_venues.py
  - analytics-service/tests/test_nav_marks_reads.py
  - analytics-service/tests/test_job_worker_flipretry.py
  - analytics-service/tests/test_worker_isolation_e2e.py
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "SC-1 durability read after the 2026-12-02 nightly chain (after 01:45 UTC), PROD read only, marker query first (must name PRODUCTION). Read (a) the 72 key-mode csv_daily_returns rows (4 keys x 2026-08-02..08-19) and compare each to the source strategy value bit for bit (float8send), (b) the 28 rows on 2026-08-20..08-26 still 0, (c) the 72 USD segment points (4 key_inputs payloads, segment 0) bit-equal to the csv values."
    expected: "72/72 rows bit-equal to the 3 strategies' value for that day; 28/28 zero rows still 0; 72/72 segment points bit-equal to csv. Window per key stays -2.2756%."
    why_human: "The nightly overwrite is what flattened these rows in the first place. Durability is a property of the 2026-12-02 chain that had not run when the write was made, so no test or read at write time can show it. A PROD read is the only evidence."
---

# Phase 263: OKXREACHEDGES Verification Report

**Phase goal:** The four limits Phase 262 OKXREACHGUARD routed are each fixed or measured and ruled: per-key rows, the stitched OKX composite member, the sparse first mark, and mark refusals on Deribit, sFOX and MT5.
**Verified at:** HEAD `b178f637c4f39c42d39a4b13ed8c4ecd1690611a`, worktree branch `gsd/phase-263-okxreachedges`
**Status:** human_needed. Every code SC is VERIFIED with an independent RED/GREEN reproduction. SC-1's write is verified from the orchestrator's recorded PROD reads; only its post-nightly durability read is open, and that read is the one human item.
**Re-verification:** No, initial verification.

Method note. SUMMARY claims were not taken as evidence. The production diff `1c03232df^..HEAD` (analytics-service plus TODOS.md, 9 files) was read, the three phase test modules and the touched census tests were run, the CI mypy command was run, the full suite was run, and one or more PROOF-01 neuters were reproduced per code SC (table below). The Supabase MCP is not available to this verifier, so PROD was NOT re-read. SC-1 facts below are the orchestrator's recordings of 2026-12-01 13:46Z (all PROD reads under the PRODUCTION marker), reported as given, not independently re-measured.

## Observable Truths

| # | Truth (ROADMAP SC) | Status | Evidence |
|---|---|---|---|
| SC-1 | The per-key rows for 2026-08-02..08-19 carry verified values, or the founder rules otherwise; before and after are reported | VERIFIED at write; durability pending (human item) | See SC-1 section. 72 key-mode rows updated by one guarded transaction to the 3 strategies' bit-identical values; before/after per key and per book reported. Plan 06's SUMMARY is not yet written (orchestrator ran the write). |
| SC-2 | An OKX composite member cannot be rebuilt from funding-only days, test RED on the 262 code | VERIFIED | `realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None` on the member's combine; `_okx_floor` floors the `lt`, `gt` and gap deletes of `run_stitch_composite_job`. `tests/test_okx_composite_reach.py`: 5 passed. Neuter `sc2_floor` (floor expression -> `None`): 3 failed, 2 passed; restored, `cmp` silent, 5 passed. 263-02 SUMMARY records RED on the 262 code and N1..N5. |
| SC-3 | A first mark's stored row survives the reach reaching it with no reach-day record, test RED on the 262 code | VERIFIED | `okx_zero_lead` in `broker_dailies.py` (three gates, lead starts at max(reach, archive floor)), called at the marks-apply seam for `venue == "okx"` (switched and non-switched derive). `tests/test_okx_sparse_first_mark.py`: 18 passed. Neuter `sc3_lead` (call gated off): 4 failed (`[60]`, `[87]`, switched `[False]`, `[True]`), 14 passed; restored, `cmp` silent, 18 passed. |
| SC-4 | Each of Deribit, sFOX, MT5 has a measured verdict on mark loss after a refusal; any confirmed loss is fixed with a test. Founder ruling "Keep refusing (Recommended)": a MAPPED MT5 clock mismatch refuses before any write, that night's mark lost as an accepted cost | VERIFIED | Measured refusal tables with PROD gap counts in 263-04-SUMMARY. Deribit, MT5 (3 post-read sites) and sFOX (5 post-read sites) fixed with early writes; the ruling is honoured (early MT5 write sits below both clock refusals). See SC-4 section. |
| SC-5 | PROOF-01: each gate RED on pre-fix code or a neutered copy, restored from a byte backup (`cp`, `cmp`), GREEN | VERIFIED | Independently reproduced below: 9 neuters, each RED by named arms, each restored with `cp` from a byte backup, `cmp` silent, then GREEN. |

**Score:** 5/5 truths verified. 0 behavior-unverified code truths: every state-transition or ordering invariant (mark kept after a refusal, one write per derive, delete floors) has a passing behavioral arm that was also driven RED.

## SC-1 detail (PROD data repair, reported not re-measured)

Recorded by the orchestrator at 2026-12-01 13:46Z, PROD reads under the PRODUCTION marker:

- One guarded transaction updated 72 key-mode rows (4 keys x 2026-08-02..08-19) to the 3 strategies' bit-identical values. Window per key -0.0913% -> -2.2756%. The 28 zero rows on 08-20..08-26 unchanged. The other key-mode rows of the 4 keys (672) unchanged in bytes and `updated_at`.
- The 4 `key_inputs` payloads: USD segment points equal csv; with those points removed each payload's md5 is unchanged; `computed_at` unchanged.
- 4 `derive_allocator_equity` jobs finished done. Books:

| Book | Cumulative before -> after | Window before -> after |
|---|---|---|
| 1 | +0.1258% -> -2.0633% | -0.0913% -> -2.2756% |
| 2 | +3.1114% -> +0.8896% | -0.0916% -> -2.2443% |
| 3 | +341.5846% unchanged | +8.9775% unchanged |
| 4 | +0.2046% -> -1.9862% | -0.0913% -> -2.2756% |

Book 3 is a multi-venue book whose curve does not take the key's rows; the coordinator booked it as Phase 264's second item (confirmed present in the ROADMAP Phase 264 entry). It is a recorded, routed finding, not a Phase 263 gap: SC-1 asks for before and after to be reported, and they are.

What this verifier did check in the repo: the founder/coordinator answer and the kit proof are recorded in 263-01-SUMMARY (30 PASS on the throwaway lane, 16+ refusal variants RED then GREEN, coordinator go recorded verbatim). Open items for SC-1: 263-06-SUMMARY.md is not yet written (orchestrator is writing it), and the durability read (human item above).

## SC-4 detail

| Venue | Measured verdict | Fix | Arms |
|---|---|---|---|
| Deribit | Confirmed loss on 5 reachable post-read refusals (empty ledger, cash-pass timeout, ledger incomplete/scope, valuation, NAV reconstruction) plus one dormant kill-switch site | Early write right after the summaries read (`job_worker.py` Deribit branch), tail skipped via `_nav_mark_written_early` | `TestADeribitRefusalKeepsItsMark` (8 cases), `TestOneWritePerDeriveOnDeribit` |
| MT5 | Confirmed loss on 3 reachable post-read sites (`Mt5DealClassificationError`, `NavReconstructionError`, material-equity under 2 days). The 2 clock sites refuse before any write by the founder's ruling | Early write below the kept clock gate, immediately before the combine `try` | `TestAnMt5RefusalKeepsItsMark` incl. `test_a_clock_mismatch_still_writes_nothing`, `TestOneWritePerDeriveOnMt5` |
| sFOX | Confirmed loss (CONTEXT's CORRECTED bullet) on transactions-crawl timeout/truncation, flow parse, material-equity, NAV reconstruction; no loss before a NAV is observed | NAV parse hoisted ahead of the transactions crawl, early write only when `len(_usd_value)`; shared refusal handlers, dispositions unchanged | `TestAnSfoxRefusalKeepsItsMark` (5), `TestNoSfoxMarkWithoutAnObservedNav`, `TestOneWritePerDeriveOnSfox`, same-day retry arms |
| Same-day retry | The stored-mark check widened from OKX to `("okx", "deribit", "mt5", "sfox")` | `job_worker.py` builder-refusal branch | `TestASameDayRetryKeepsTheStoredMark*` |

The founder's MT5 ruling is verifiably honoured in code: the early write sits after the clock-mismatch `return` and an arm pins that nothing is written on a mapped-server mismatch. Neutering that `return` turns the arm RED (below).

## Reproduced runs (this verification)

Run from `analytics-service/` with the repo venv.

| Check | Command | Result |
|---|---|---|
| Phase modules | `pytest tests/test_okx_composite_reach.py tests/test_okx_sparse_first_mark.py tests/test_nav_mark_before_refusal_venues.py` | 57 passed |
| Mark-before-refusal pair | `pytest tests/test_nav_mark_before_refusal_venues.py tests/test_nav_mark_before_refusal.py` | 46 passed |
| mypy (CI command, `--no-incremental` too) | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 150 source files` |
| Full suite (without `test_metrics.py`, `test_qstats_gate.py`) | `pytest tests -n auto --dist loadgroup` | 17893 passed, 1 failed, 104 skipped, 2 xfailed, in 680s |
| The 1 failure | `tests/test_job_worker_flipretry.py::test_ccxt_price_index_hang_is_bounded_transient` | Timing-bound hang test, failed under heavy machine load (other test runs concurrent). Re-run alone the whole file: 14 passed. Not a Phase 263 regression (the test is not among the phase's edits beyond a stand-in field in a different test). Recorded, not hidden. |

### PROOF-01, independently reproduced

Each neuter was applied alone to `services/job_worker.py` after a byte backup, the named module was run (RED), the file restored with `cp`, `cmp` printed nothing, and the module re-run (GREEN). `git status` shows no source change after the last restore.

| Neuter (one change) | SC | RED arms | After restore |
|---|---|---|---|
| composite floor expression -> `None` | SC-2 | `TestOkxMemberKeepsPreReachRows`, `TestGapDeleteIsFlooredAtTheReach`, `TestGtDeleteIsFlooredAtTheReach` (3 failed, 2 passed) | cmp silent, 5 passed |
| `okx_zero_lead` call gated off | SC-3 | `[60]`, `[87]`, switched `[False]`, `[True]` (4 failed, 14 passed) | cmp silent, 18 passed |
| Deribit early call deleted | SC-4 | 8 `TestADeribitRefusalKeepsItsMark` cases (8 failed, 38 passed) | cmp silent, 46 passed |
| MT5 early call deleted | SC-4 | 3 `TestAnMt5RefusalKeepsItsMark` cases (3 failed, 43 passed) | cmp silent, 46 passed |
| sFOX early call deleted | SC-4 | 5 `TestAnSfoxRefusalKeepsItsMark` cases (5 failed, 41 passed) | cmp silent, 46 passed |
| widened same-day check -> `venue == "okx"` | SC-4 | Deribit, MT5 and sFOX untrustworthy-retry arms (3 failed, 43 passed) | cmp silent, 46 passed |
| tail guard `if not _nav_mark_written_early` -> `if True` | SC-4 | 17 arms (one-write-per-derive and retry arms on 3 venues plus 262's own three) | cmp silent, 46 passed |
| MT5 clock-mismatch `return` removed | SC-4 (ruling) | `test_a_clock_mismatch_still_writes_nothing` (1 failed) | cmp silent, 1 passed |

The reviewer's WR-04 concern (same-day retry arms asserting a seeded dict) does not leave the widened check unpinned: the widened-check neuter above reddened three arms, so the condition itself is gated by arms that can fail.

## Required Artifacts

| Artifact | Status | Details |
|---|---|---|
| `analytics-service/services/broker_dailies.py` `okx_zero_lead` | VERIFIED | Substantive (three gates, archive-floor lead start), imported and called in `job_worker.py` |
| `analytics-service/services/job_worker.py` (composite bound + floor, zero-lead call, `_okx_archive_floor_day`, 3 early writes, widened check, sFOX split) | VERIFIED | Read in full diff; wired; neutering each hunk reddens its arms |
| `tests/test_okx_composite_reach.py` | VERIFIED | 5 arms, A-E |
| `tests/test_okx_sparse_first_mark.py` | VERIFIED | 18 arms (driven, pure, switched probe, boundary) |
| `tests/test_nav_mark_before_refusal_venues.py` | VERIFIED | 34 collected cases across Deribit, MT5, sFOX, retry |
| `TODOS.md` entries 0.017, 0.018 | VERIFIED | Both composite residual limits booked MEDIUM with trigger "the first OKX composite member" |

## Key Links

| From | To | Status |
|---|---|---|
| `_reconstruct_ccxt_member` | `combine_realized_and_funding(realized_reach_start=...)` | WIRED (OKX only) |
| `run_stitch_composite_job` persist | `_reconcile_full_delete(floor=_okx_floor)` and gap filter | WIRED |
| marks-apply seam | `okx_zero_lead(..., _okx_bills_reach_day, _okx_archive_floor_day)` | WIRED, both switched and non-switched |
| Deribit/MT5/sFOX early block | `_write_nav_mark_for_this_derive` + `_nav_mark_written_early`, tail guard | WIRED, writer call census pinned (5 sites, `test_nav_marks_reads.py`) |
| span block | `_okx_archive_floor_day` | WIRED |

## Requirements Coverage

None mapped (routed limits of Phase 262). No orphaned requirements.

## Anti-Patterns

No `TBD`, `FIXME`, `XXX`, `TODO` or `HACK` on any added line of `analytics-service/` in the phase's range. No CHANGELOG, VERSION or package.json change in the phase's commits (the CHANGELOG entry is the ship's job).

## Review status

263-REVIEW.md: `status: clean` after round 3. Round-1 WR-01 (MEDIUM, zero lead overwriting an unserved boundary day) was fixed by the archive-floor change and its arms; round-2 R2-01 closed in round 3. Unfixed by repo rule: WR-02 (sFOX refusal precedence), WR-03 (composite in-reach idle-day hole, recommended to extend TODOS 0.017), WR-04 (tautological retry assertions, see above), stale-comment INFO items. WR-03 is worth folding into the TODOS 0.017 text at ship, as the reviewer said; it is not a phase-goal gap because PROD has no OKX composite member.

## Deferred / Routed (not gaps)

- Book 3's unmoved curve: Phase 264 second item (ROADMAP).
- Feb..Jun 2026 key base difference: Phase 264.
- Composite sparse first mark and composite headline vs preserved pre-reach rows: TODOS 0.017 and 0.018, trigger the first OKX composite member.

## Human Verification Required

### 1. SC-1 durability read after the 2026-12-02 nightly chain

**Test:** After 01:45 UTC on 2026-12-02, PROD read only. Run the marker query first and continue only if it names PRODUCTION. Read the 72 key-mode rows (4 keys x 2026-08-02..08-19), the 28 rows on 2026-08-20..08-26, and the 72 USD segment points in the 4 `key_inputs` payloads.
**Expected:** The 72 rows bit-equal to the source strategy value (compare `float8send`), the 28 zeros still 0, the 72 segment points bit-equal to csv.
**Why human:** The nightly overwrite is what flattened the rows originally; whether the repaired values survive it can only be read after that chain has run.

## Gaps Summary

No gaps. All code SCs are verified with reproduced RED/GREEN evidence, the founder's MT5 ruling is honoured and pinned, and the CI mypy command is clean. The phase is `human_needed` solely for the SC-1 durability read, plus two bookkeeping items for the orchestrator: write 263-06-SUMMARY.md, and note the one load-sensitive flipretry failure in the full-suite run (passes alone).

---

_Verified: 2026-12-02_
_Verifier: Claude (gsd-verifier)_

## Human Verification Results (2026-12-02)

1. **SC-1 durability: PASSED.** Read by the orchestrator at 2026-12-02 14:30Z, PROD read-only, with `marker_is_prod` = 1 on every read, after the 2026-12-02 nightly chain (all `derive_allocator_equity` done; `derive_broker_dailies` 3 done and 1 `failed_final`, key 4, a transient unit-switch anchor refusal that wrote nothing, Phase 256/261 territory). For each of the 4 keys: 18 window rows bit-equal to the source strategy value, 7 zero rows on 08-20..08-26, and 18 USD segment points bit-equal to csv. Book windows after the chain are unchanged from the post-write reading (books 1 and 4: -2.2756%; book 2: -2.2443%; book 3: +8.9775%). Detail is in `263-06-SUMMARY.md`.
