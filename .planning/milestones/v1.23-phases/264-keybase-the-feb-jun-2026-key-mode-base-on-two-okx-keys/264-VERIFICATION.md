---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
verified: 2026-12-06T00:00:00Z
status: passed
score: 5/5 must-haves verified in code and tests; the two post-ship measurements (the SC-1 durability read and plan 264-07) recorded clean on 2026-12-07
verified_at_sha: 93feea66b02fdbe2adec0ec356da74cf43762d03
drift_subjects:
  - analytics-service/services/okx_transfer_flows.py
  - analytics-service/services/exchange.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/okx_archive_job.py
  - analytics-service/services/allocator_equity_compose.py
  - analytics-service/tests/test_okx_transfer_flows.py
  - analytics-service/tests/test_okx_transfer_flows_derive.py
  - analytics-service/tests/test_okx_transfer_flows_switched.py
  - analytics-service/tests/test_allocator_equity_compose_joiner_pin.py
  - analytics-service/tests/test_okx_archive_apply.py
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "264-02 Task 2, the SC-1 durability read, after the 2026-12-07 nightly chain (after 01:45Z). PROD read only, marker query first (must name PRODUCTION), one statement per call. Read (a) the 138 key-mode csv_daily_returns rows (keys 5ece5214 and dd0876fa, 2026-03-31..06-07) against strategy 13f7b07f's value for the same day, bit for bit (float8send); (b) the 138 USD-segment points in the two key_inputs payloads, bit-equal to those csv values; (c) books cab4217c and 37fbecf2, window 03-31..06-07 compounded payload.returns."
    expected: "138/138 rows bit-equal to the strategy value; 138/138 segment points bit-equal to the csv; window -2.1097% on both books; keys C and D, books 3 and 4, S1/S2 rows untouched. After it passes, delete the kit's PROD capture copies and rollback file (coordinator instruction 2026-12-06)."
    why_human: "Needs the first nightly after the write and a PROD read; this verifier was told not to query PROD. The nightly derive is the only thing that could overwrite the repair (the nightly writes key-mode rows for these keys), so the single-moment readback at 12:06Z does not prove it holds."
  - test: "264-07, the first PROD nightly derive after the code PR is merged and the analytics worker runs the merge commit. PROD reads only, Supabase MCP, marker first. Per OKX key (four keys) read: DONE or the named refusal token, the transfer flows booked in key_inputs.flows over the last 93 days, and the job duration against DAILY_PNL_READ_DEADLINE_S (397 s)."
    expected: "Every key DONE with margin left. One to three keys refusing by closed token, or any key at or past the deadline: a gsd-code-fixer round on the named cause (own PR, re-measured next nightly). All four refusing: revert the merge. Also settles the unmeasured ARCHIVE_BALCHG_IS_CCY_AMOUNT = True assumption (the bills-archive balChg unit on a real transfer bill) and the measured request count of the typed type=1 pass on a real account."
    why_human: "Transfer bills are not stored, so no PROD census is possible before deploy; the first nightly after deploy is the measurement (CONTEXT, planning decisions). Cannot run before the ship."
---

# Phase 264: KEYBASE Verification Report

**Phase Goal (ROADMAP):** On Feb..Jun 2026, the key-mode `csv_daily_returns` rows of two of the founder's four OKX keys are about 1.95x the matching strategy rows, while Sep..Nov they are equal. Diagnose which base is right, and repair the wrong rows with the founder's ruling. Second item: diagnose why the multi-venue book whose OKX key is in no strategy does not move with that key's rows.
**Verified:** 2026-12-06 at `93feea66b02fdbe2adec0ec356da74cf43762d03` (branch `phase-264-keybase`, worktree clean)
**Status:** passed
**Re-verification:** No, initial verification

The ROADMAP entry carries no numbered Success Criteria, so the truths below are derived from the goal and the CONTEXT founder rulings (D-01, D-02, D-03 and the planning decisions). Nothing in this report was taken from a SUMMARY without a code, test or recorded-read check; where a claim could not be re-checked (PROD), it is labelled as read from the record.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | D-01 / SC-1: keys A (`5ece5214`) and B (`dd0876fa`) hold strategy S1 (`13f7b07f`) values on 2026-03-31..06-07 (138 csv rows plus 138 USD-segment points), nothing else changed, books recomputed. | VERIFIED from the record (durability read PENDING) | Not re-read on PROD (instructed). 264-02-SUMMARY records the guarded write at 2026-12-06 12:06Z after the coordinator's `go`, marker PRODUCTION on every read, 0 jobs in flight, dry pass raised only its named exception; readback 69/69 bit-equal rows per key and 69/69 segment points per key; S1/S2, keys C/D and every out-of-window key row md5-identical to the pre-write snapshot; payloads identical apart from the USD returns path. Recompute through `enqueue_compute_job` done 12:07Z, no error. Book windows moved -4.0454% / -4.0453% to -2.1097% (equal to S1's -2.1097% in CONTEXT's PROD table), trustworthy true, no degrade. 264-01 proves the kit's guards on a throwaway lane with 25 PASS lines (V1-V20, RB1-RB4, RB6), RB5 recorded as a data property, X1/X2, PROD-render rehearsal GREEN. The kit lives outside the repo by design, so its proof cannot be re-run here. Founder ruling 2 steps (exact write plan sent, waited for go, recompute with before/after, durability read) are all honoured except the last, which is owed. |
| 2 | D-02: OKX funding/trading transfers are flows on the key path (classifier, derive wiring, rebuild seam). | VERIFIED | `services/okx_transfer_flows.py` classifies type-1 bills (subType 11 in, 12 out from the single source `okx_archive_classify._FLOW_SUBTYPES`), refuses by closed reason (`type_filter_ignored`, `unknown_subtype`, `direction_conflict`, `malformed`), values stables at par (the realized read's `is_stable_value` set). `exchange.py` gains the opt-in typed `type=1` pass with a drained side channel. `job_worker.py` derive has `elif venue == "okx"` (about line 11107) that books transfer bills and REPLACES deposit and withdrawal history (no double count of transfer-then-withdrawal, pinned by D1-D3), refuses a `None` channel and a non-stable coin outside a switch by named tokens (both members of `READ_INCOMPLETE_TOKENS`), values a switch-coin transfer at its UTC day's stored close inside `_book_switched_series`, and moves the OKX DQ-02 terminus to the bills reach (option A). The rebuild seam: `okx_archive_job._live_reference` now calls `fetch_all_trades(..., okx_transfers=True)`, classifies with the same classifier, no longer reads deposit/withdrawal history, and puts the flow seam at the later of the 90-day retention day and the archive floor, so archive flows stay strictly before the live window and no day has two sources (review WR-03; pinned in `test_okx_archive_apply.py`). Key-axis member path: `_reconstruct_ccxt_member` builds composite strategy rows in memory and never key rows (comment at job_worker `NEVER upserted per-key here`), so D-02's "if it builds key rows" clause does not apply; recorded in 264-03 as L4. OKX docs semantics are quoted in 264-03-SUMMARY and the module docstring. |
| 3 | D-02 test is RED on the pre-fix behaviour. | VERIFIED (independently reproduced) | I copied `analytics-service/` to a scratch dir, put the start commit's (`c3ef60536`) `exchange.py`, `job_worker.py` and `okx_archive_job.py` over it and ran the tracer `tests/test_okx_transfer_flows_derive.py::TestKeyModeBooksTransferBills`: `1 failed`, `today-20 return 0.010108157282927322; the no-flow value would be 0.010108157282927322` (stored value equals the no-flow value to the last digit, so it tests the defect, not a harness error). At HEAD the same arm: `1 passed`. The arm drives the real `run_derive_broker_dailies_job` over the real bills walk (`fetch_all_trades` is not replaced for OKX), with a 95000 USDT type-1 transfer-out inside the reach and asserts the day before it carries the pre-transfer base (1000/193930). 264-03 additionally records the whole driven file RED on the pre-fix services (D1-D4 and the refusal arms), and 264-06 records each of the seven guards N1-N7 neutered, RED, restored byte-identical (silent `cmp`), GREEN. |
| 4 | D-03 / Item 2 is closed as not a defect with a GREEN pin proved by neuter, RED, restore. | VERIFIED (independently reproduced) | `tests/test_allocator_equity_compose_joiner_pin.py` (4 tests) drives the real `compose_allocator_equity` with a long-history key and a key joining mid-window, replays levels in exact `Fraction` arithmetic as its own oracle, and pins: joiner window returns reach `payload.returns` (1e-12), interior curve moves, `curve[08-19]/curve[08-01]` and both ends identical across variants (anchor-pinned, and more than 5 points above the book TWR), returns after the window unmoved. `services/allocator_equity_compose.py` is byte-identical to `origin/main` (`git diff --quiet` exits 0), so the pin guards existing behaviour. I re-ran the neuter in the scratch copy (a guard in `portfolio_returns` skipping keys whose first level day is after the union's first day): `1 failed, 3 passed` with `test_the_joiners_window_returns_reach_the_book_return` RED; restored from a byte copy (`cmp` silent): `4 passed`. This matches 264-04's recorded neuter and restore. Closure evidence for the record: level ratio +8.977% (PROD 2026-12-06, 263's "+8.9775%") counts key D's capital joining 08-02 and is anchor-pinned, against a flow-adjusted `payload.returns` window of +4.2368% (PROD 2026-12-06, 18 rows). Stated limit (264-04): no pre-263 snapshot of the returns array exists, so PROD's own before/after move is unreadable; the pin shows by construction that D's rows reach it. |
| 5 | Review round F and the planning decisions hold: SFH3-M1 and R3-WR-01 fixed, the DQ-02 band no longer deletes days, the stable-set decision is implemented. | VERIFIED | Round 4 review (reviewer's own probes, 8 neuters, 6 RED) judged SFH3-M1 and R3-WR-01 fixed in both modes; its one MEDIUM (R4-WR-01, a test gap for the guard ordering the fallback after the carry and the seed) was closed with an arm (`test_the_fallback_waits_for_the_carry_and_the_seed`, key and strategy) at HEAD `93feea66b`, recorded RED under the two guard neuters. Round-4 silent-failure hunt: nothing at MEDIUM or above. Stable set: classifier uses `price_rule.is_stable_value`, USDE/PYUSD/USDB stated in USD with `source_currency` kept (code read, `okx_transfer_flows.py`). |

**Score:** 5/5 truths verified (0 present-but-behavior-unverified). Truth 1 rests on the recorded readbacks and has one owed post-ship read.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `analytics-service/services/okx_transfer_flows.py` | classifier, closed refusals | VERIFIED | 249 lines, substantive, imported by `job_worker.py` and `okx_archive_job.py` |
| `analytics-service/services/exchange.py` | opt-in typed bills pass, drained channel | VERIFIED | `get_and_clear_last_okx_transfer_read` imported and drained in both callers |
| `analytics-service/services/job_worker.py` | derive OKX flow branch, switched valuation, option A | VERIFIED | wired at the derive's flow seam; tokens in `READ_INCOMPLETE_TOKENS` |
| `analytics-service/services/okx_archive_job.py` | rebuild reads transfer bills | VERIFIED | `_live_reference` rewritten; deposit/withdrawal history import removed |
| `analytics-service/tests/test_okx_transfer_flows{,_derive,_switched}.py`, `test_allocator_equity_compose_joiner_pin.py` | RED-on-pre-fix and pin tests | VERIFIED | all pass at HEAD; tracer and pin reproduced RED under neuter |

### Key Link Verification

| From | To | Via | Status |
|------|----|-----|--------|
| derive `elif venue == "okx"` | `okx_transfer_flow_rows` | direct call after draining the channel | WIRED |
| `fetch_daily_pnl` / `fetch_all_trades` `okx_transfers=True` | `_LAST_OKX_TRANSFER_READ` | contextvar side channel, getter drained on the next statement | WIRED |
| rebuild `_live_reference` | same classifier and valuer | `okx_transfer_flow_rows`, `ccxt_rows_to_dated_flows(price_index={})` | WIRED |
| transfer flows | `combine_realized_and_funding` `external_flows` | the existing seam; tracer asserts the earlier day's base | WIRED |

### Data-Flow Trace (Level 4)

The tracer test feeds real bills through the real walk and reads the stored `csv_daily_returns` value the derive writes, so the flow reaches the persisted return. No static or hardcoded fallback on the path. FLOWING (in tests; PROD flow is the 264-07 measurement).

### Behavioral Spot-Checks and Test Results

| Check | Command (from `analytics-service/`, venv python of the main checkout) | Result |
|-------|-----------------------------------------------------------------------|--------|
| Phase files plus the files the phase edited | `pytest tests/test_okx_transfer_flows.py tests/test_okx_transfer_flows_derive.py tests/test_okx_transfer_flows_switched.py tests/test_allocator_equity_compose_joiner_pin.py tests/test_okx_archive_apply.py tests/test_job_worker.py tests/test_derive_broker_dailies_dualmode.py tests/test_okx_unit_switch_{derive,edges,key_mode,readers}.py tests/test_okx_sparse_first_mark.py tests/test_okx_reach_guard.py tests/test_tiny_base_derive_flags.py` | 760 passed, 1 skipped |
| Full suite | `pytest tests -q` | 18 failed, 18507 passed, 104 skipped, 2 xfailed (748.78 s). The 18 failures are the known quantstats baseline (venv 0.0.81 vs pin 0.0.86): 17 in `tests/test_metrics.py`, 1 in `tests/test_qstats_gate.py::test_fig03_cvar_honours_prepare_returns_false`. Nothing else failed. |
| mypy as CI runs it | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | Success: no issues found in 151 source files |
| D-02 pre-fix RED | tracer on the start commit's three service files | 1 failed (assertion shown above); HEAD 1 passed |
| D-03 neuter RED | guard in `portfolio_returns`, scratch copy | 1 failed, 3 passed; restored (`cmp` silent), 4 passed |

No server, probe or PROD access was used. Step 7c (probes): the phase declares none; skipped.

### Requirements Coverage

None mapped (routed finding of Phase 263). No orphaned requirements.

### Anti-Patterns Found

Debt-marker scan (`TBD`, `FIXME`, `XXX`, `TODO`, `HACK`) over every added line of `git diff origin/main...HEAD -- analytics-service`: none. No changed file outside `analytics-service/` and `.planning/`; no migration, as planned. No empty-implementation or stub hits on the new service module.

### Known limits and accepted residuals (recorded, not gaps)

- **Round-4 R4-L2 ships undisclosed.** On a first switched derive whose switch day falls in the band between the 93-day reach and the archive floor, the fallback stores USD segment points (funding-only band figures, the same values `main` writes) that have no csv row behind them and no disclosure naming them. Accepted under the round-F ruling as the alternative to a silently dropped record. R4-L1 (comment and docstring say "every USD day is older than the floor", false in one geometry), R4-IN-01 and SFH4-L1/L2/IN-1/IN-2 are LOW or INFO, kept in 264-REVIEW.md only.
- **`ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` is an unmeasured assumption** for a bills-archive transfer `balChg` (docs plus Phase 179's account-level chain; no live reading of a transfer bill). 264-07 settles it.
- **Known limit L1 (CONTEXT, out of scope):** entities whose deposits land directly in the trading account leave no type-1 bill and, with the replace rule, no deposit-history read catches them.
- **Out of scope, recorded:** compose dollar levels before 07-03 on books 1 and 2 (the 07-03 transfer is not in `key_inputs.flows`, outside today's reach); S2's sparse rows; the BTC-unit stretch 12-01..12-04.
- **264-01 / 264-02 plan files say `status: partial`** in 264-02's frontmatter (Task 2 owed), and ROADMAP.md's Phase 264 entry still reads `Plans: 0 plans` / `TBD`. Bookkeeping to fix at phase close, not a goal gap.

### Human Verification Required

#### 1. SC-1 durability read (264-02 Task 2), after the 2026-12-07 01:45Z nightly

**Test:** PROD read only, marker first. Compare the 138 key-mode rows and 138 USD-segment points to S1's values bit for bit, and re-read the two books' window.
**Expected:** 138/138 and 138/138 bit-equal; both books -2.1097% over 03-31..06-07; untouched set unchanged. Then delete the kit's PROD copies and rollback.
**Why human:** needs the nightly to have run and a PROD read.

#### 2. First PROD nightly after deploy (264-07)

**Test:** per OKX key: DONE or the closed refusal token, transfer flows in `key_inputs.flows` over 93 days, duration against 397 s.
**Expected:** all four keys DONE with margin; otherwise the recorded route (fixer round, or revert on a four-key refusal storm). Also settles the `balChg` unit assumption and the typed pass's real request count.
**Why human:** transfer bills are not stored, so this cannot be measured before the ship.

### Gaps Summary

No gap found. Every must-have that can be established from the code and the tests is established, and the two load-bearing negative checks (D-02 RED on pre-fix behaviour, D-03 pin RED under neuter) were reproduced independently rather than taken from the summaries. The status is `human_needed` and not `passed` only because two post-ship measurements the plans themselves make blocking (the durability read and 264-07; 264-07's plan says the phase does not close without it) have not happened and cannot happen before the ship. Flip to `passed` after both are recorded clean.

---

_Verified: 2026-12-06_
_Verifier: Claude (gsd-verifier)_


## Post-ship measurements (2026-12-07)

The two items this report held as `human_needed` were measured in PROD and recorded clean. The status is now `passed`.

- **SC-1 durability (264-02 Task 2, `264-02-SUMMARY.md`).** Read after the early derive run (2026-12-06 23:41Z, by founder instruction) and again after the 2026-12-07 nightly chain, whose books recomposed at 01:45Z. Both times:
  - 69/69 rows per key bit-equal to S1, and 69/69 USD points bit-equal to the csv;
  - both books trustworthy, no degrade reasons, 223 points, window -2.1097%.
  The kit was deleted afterwards.
- **264-07 (`264-07-SUMMARY.md`).** Every OKX key was DONE on attempt 1 on both runs, in 55-66 s against the 397 s deadline (at least 84% margin). No refusal token, no `read_incomplete` row, 0 flows in the reach. Route: close.
  `ARCHIVE_BALCHG_IS_CCY_AMOUNT` stays unmeasured: no transfer fell inside the reach. That is recorded as a known limit, not a gap.
