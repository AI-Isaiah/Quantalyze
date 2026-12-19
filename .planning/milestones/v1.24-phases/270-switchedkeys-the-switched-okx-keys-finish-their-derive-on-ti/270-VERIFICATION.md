---
phase: 270-switchedkeys-the-switched-okx-keys-finish-their-derive-on-ti
verified: 2026-12-09T00:00:00Z
status: passed
score: 4/4 must-haves verified
verified_at_sha: bfbfc525e44ffed4d89cafd3151bd865030edae8
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/tests/fixtures/okx_switched_late_close_harness.py
  - analytics-service/tests/test_okx_switched_late_close.py
  - analytics-service/tests/test_okx_unit_switch_derive.py
  - analytics-service/tests/test_benchmark_since_census.py
behavior_unverified: 0
overrides_applied: 0
---

# Phase 270: SWITCHEDKEYS Verification Report

**Phase Goal:** A switched OKX key ends its derive `done` on a night when its latest BTC close lands late, and the -23.9% move on the two switched OKX keys (A and B) over 2026-12-01..12-04 is traced to its causes.
**Verified:** 2026-12-09 at `bfbfc525e`
**Status:** passed
**Re-verification:** No, initial verification

PROD and the public venue APIs were not reachable from this verification. SC-1 and SC-3 evidence is labelled "from the record" (CONTEXT, plan 03 SUMMARY). The code claims (SC-2, SC-4) were re-checked here.

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | The time a switched key's latest completed-day BTC close is written is measured and its writer named (DEBT-03) | VERIFIED (from the record) | CONTEXT `### SC-1 measurement`: writer is `services.benchmark.get_benchmark_returns` (cache-miss fresh fetch, upsert), reached by `POST /api/benchmark-refresh` and by any compute's cache miss. Arrivals over 30 nights 2026-11-08..12-07: 15 at 00:05Z, 13 between 00:10Z and 00:28Z, 2 at 01:49Z (latest 2026-12-02 01:49:35Z, after key `dd0876fa` ended `failed_final` at 01:48:51Z). I could not re-read PROD logs. The writer name is confirmed in code: `_land_latest_switch_close` calls `get_benchmark_returns` and the census row pins that one call. |
| 2 | A switched OKX derive whose close lands after the current retry budget still ends `done`; the late-close arm is RED on today's scheduling (DEBT-03) | VERIFIED | Code read in `job_worker.py`: `_SWITCH_CLOSE_DEFER_SECONDS=900`, `_SWITCH_CLOSE_CUTOFF_AFTER_MIDNIGHT=6h`, `_SWITCH_CLOSE_WRITER_TIMEOUT_S=60`, sentinel `_SWITCH_CLOSE_PENDING`, `_switch_close_cutoff`, `_land_latest_switch_close`, `_defer_switch_close`. In `_book_switched_series` the predicate `latest_close_day not in closes_by_day` sits right after `closes_by_day` is built and before the held-transfer loop and `split_daily_pnl_at_switch`. It calls the writer, re-reads, rebinds `closes` and `closes_by_day`, and returns the sentinel only while `_utc_now() < cutoff`. At or after the cutoff it falls through to today's refusal. The call site checks `_booked == _SWITCH_CLOSE_PENDING` before `isinstance(_booked, str)` and before the incomplete-read refusal. The defer calls `defer_compute_job` with `p_claim_token`; lost ownership yields DEFERRED, any other error is re-raised. The sentinel is not in `_UNIT_SWITCH_TRANSIENT_TOKENS`. The empty-store return is unchanged. 15 min x up to 06:00Z is far past the measured 01:49:35Z. `test_late_close` runs the real `dispatch` through a fake queue that restates `baseline.sql` accounting (pinned by `test_queue_model_pins_baseline`). Neuter reproduced below: RED with `status=failed_final attempts=3 ... switch_anchor_unpriced ... assert 'failed_final' == 'done'`. No migration: `git diff dad1dbc81 HEAD -- supabase` is empty. |
| 3 | Each day of the 12-01..12-04 move on keys A and B is traced to a market or account cause, or to a named defect fixed at its root; verdict recorded (VROB-06) | VERIFIED (from the record) | Plan 03 SUMMARY records the day-by-day table against Binance and OKX `1Dutc` closes (read 2026-12-07, public GETs), with the OKX docs read first. Every cell is attributed to a BTC price move (the account held about 99.7% spot BTC). The per-cell residual against the nearer exchange close is at most 0.44 pp, under half the 1.0 pp tripwire. The stored-close ratios reproduce to the fourth decimal (0.0000 pp deviation). The -23.9% is the USD headline: the BTC-unit segment compounds to -0.02%. Verdict: market, no defect, no repair, no PROD write. The CoinGecko-fallback gap is sized (1.7x to 5.9x the 0.05% code comment) and routed to the refresh-failure booking. Limit: the valuation-instant explanation of the last 0.1 to 0.2 pp is not tested at intraday granularity, and SUMMARY says so; it does not change the verdict. No code or data changed. This verification could not re-run the public reads. |
| 4 | PROOF-01 (V-2): every relied-on gate goes RED on pre-fix code or a neutered copy with its named arm first, restored by `cp`/`cmp`, then GREEN; recorded verbatim in the SUMMARY | VERIFIED | Plan 02 SUMMARY records N0b (pre-fix file, sha256 pinned and equal to plan 01's) and N1 to N24 with edit, node id, verbatim RED line, silent `cmp`, GREEN line. It records N24 and N6 as non-bites and names the fixes (commits `2d69496d7`, `9be1df04d`). I reproduced two neuters myself (below). No SQL gate arm was added, so the `RED-UNDER` twin clause does not apply. |

**Score:** 4/4 truths verified (0 present-but-behavior-unverified; SC-2 is behavior-dependent and has behavioral tests, run and neutered).

### Re-verified here (this run)

| Check | Command (from `analytics-service/`) | Result |
|---|---|---|
| Phase tests | `python3 -m pytest tests/test_okx_switched_late_close.py tests/test_okx_unit_switch_derive.py tests/test_benchmark_since_census.py -q -p no:cacheprovider` | `73 passed` |
| Neuter N1 (branch disabled: `if latest_close_day not in closes_by_day:` to `if False and ...`) | `pytest "tests/test_okx_switched_late_close.py::test_late_close" -q -p no:cacheprovider --tb=short` | RED: `AssertionError: test_late_close: the late close ended the night status=failed_final attempts=3 at=2026-12-09T00:42:30+00:00 last_error='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx; unit switch: switch_anchor_unpriced)' claims=[('00:40:00', 'failed'), ('00:40:30', 'failed'), ('00:42:30', 'failed')] (expected done after deferrals)` / `1 failed`. Restored with `cp` from a byte backup; `cmp` silent (exit 0); sha256 equal to the pre-neuter `c03bc7cd...e069`; `1 passed`. |
| Neuter N4 (sentinel check disabled at the call site: `if False and _booked == _SWITCH_CLOSE_PENDING:`) | `pytest "tests/test_okx_switched_late_close.py::test_no_marker" ...` | RED: `DispatchResult(outcome=<DispatchOutcome.FAILED: 'failed'>, error_message='derive_broker_dailies: realized read incomplete (daily_pnl_non_usd_okx)', error_kind='permanent' ...)` / `assert FAILED == DEFERRED`. Restored by `cp`, `cmp` silent, `1 passed`. This is exactly the failure the call-site ordering exists to prevent (a permanent `failed_final`). |
| mypy strict, as CI | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 151 source files` |
| Worktree state | `git status --short` after restores | clean apart from this report |

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `analytics-service/services/job_worker.py` | wait-for-close branch, defer helper, constants, call-site sentinel check | VERIFIED | +135 lines vs the pre-fix base `dad1dbc81`; substantive and wired (reached from `run_derive_broker_dailies_job` through `_book_switched_series`). |
| `analytics-service/tests/fixtures/okx_switched_late_close_harness.py` | private harness (fake queue, closes store, writer stub, drive loop) | VERIFIED | Private copy; the shared `okx_unit_switch_derive_harness.py` is unchanged. |
| `analytics-service/tests/test_okx_switched_late_close.py` | late-close arm and boundary arms | VERIFIED | 18 tests, all pass; node-id selectable. |
| `analytics-service/tests/test_benchmark_since_census.py` | one new `EXPECTED_SINCE_SITES` row | VERIFIED | `N14` neuter in the record; census test in the 73 passed. |
| `analytics-service/tests/test_okx_unit_switch_derive.py` | existing refusal test pinned past the cutoff, writer stubbed | VERIFIED | 18-line edit; passes. |
| Plan 03 SUMMARY | VROB-06 verdict | VERIFIED | Present with tables, tripwire and verdict. |

### Key Link Verification

| From | To | Via | Status |
|---|---|---|---|
| `_book_switched_series` | `_land_latest_switch_close` | `await` inside the missing-close predicate | WIRED |
| `_land_latest_switch_close` | `services.benchmark.get_benchmark_returns` | `since=`, `require_persist=True`, `asyncio.wait_for` 60 s | WIRED (census-pinned) |
| `_book_switched_series` return | call site in `run_derive_broker_dailies_job` | `_booked == _SWITCH_CLOSE_PENDING` checked before `isinstance(_booked, str)` | WIRED |
| `_defer_switch_close` | `defer_compute_job` RPC | `p_job_id`, `p_defer_seconds`, `p_reason`, `p_claim_token`; payload pinned by `test_defer_payload` | WIRED |
| fake queue accounting | `baseline.sql` | restated SQL text asserted present by `test_queue_model_pins_baseline` | WIRED |

### Data-Flow Trace (Level 4)

The rebuilt `closes` and `closes_by_day` feed `split_daily_pnl_at_switch`, the held-transfer loop and the anchor read, so a close the writer lands reaches them. `test_transfer_writer_lands` and `test_writer_lands[at_first_claim]` (two-run oracle on csv rows and stored key inputs) prove it, and neuters N7, N24 and N24b go RED. Status: FLOWING.

### Anti-Patterns

| File | Pattern | Severity | Impact |
|---|---|---|---|
| `job_worker.py` (Phase 270 block) | none: no TBD/FIXME/XXX, no stub | none | n/a |
| test and harness files | none | none | n/a |

### Requirements Coverage

| Requirement | Status | Evidence |
|---|---|---|
| DEBT-03 | SATISFIED | SC-1 from the record; SC-2 verified in code and by tests, RED shown on pre-fix and neutered code. |
| VROB-06 | SATISFIED (from the record) | Verdict recorded in plan 03 SUMMARY: market, no defect. The "in BTC units" wording is wrong; the figure is the USD headline (records fix owed, see below). |
| PROOF-01 (V-2) | SATISFIED for this phase | N0, N0b, N1 to N24 recorded; two re-run here. Milestone-wide closure stays with the v1.24 audit. |

Orphaned requirements: none.

### Review state

`270-REVIEW.md`: 0 CRITICAL, 0 HIGH, 0 MEDIUM from the code reviewer; 2 MEDIUM (SFH-M1, SFH-M2) from the silent-failure hunt, both operator-visibility and neither user-facing nor data-integrity. By the repo review rule no fixer round runs; they are booked as `[270-DEFER-TRACE]`. LOW and INFO stay in the review only. Accepted known limit (LOW-04): a strategy-mode switched derive reads `computing` for up to about 5 h 20 m on a late-close night; the four affected keys are key mode.

Residual test-coverage notes I agree with from the review and did not treat as gaps: the exact 06:00:00Z boundary, a re-read that raises `BtcClosesReadError`, and the writer-not-called-on-time assertion are not pinned (LOW-03); the harness has a UTC-midnight race (LOW-06); the oracle cannot see the widened "today inside the anchor" window (LOW-02). None of them makes a must-have false.

### Human Verification Required

None.

## Post-ship follow-ups (orchestrator ship and records work, not gaps)

1. Delete `TODOS.md` `[261-SWITCH-ANCHOR-CLOSE-LATE]` in the ship PR and name it in the CHANGELOG (V-4 b).
2. Book `[270-DEFER-TRACE]` (SFH-M1, SFH-M2) and the benchmark-refresh failure rate with the sized CoinGecko-fallback gap (CONTEXT `<deferred>`, plan 03 note 3).
3. Correct the "BTC units" wording to "the USD headline" in ROADMAP Phase 270 and REQUIREMENTS VROB-06, with a dated note in both. Also resolve the VROB-06 "verify at plan time" mark: it is resolved by plan 03.
4. Post-ship nightly read: after deploy, read the first nightlies (marker query first, MCP) and confirm every switched key is `done`. On a night the close lands after 00:40Z, a deferral shows only in the analytics service log (`deferred job ... (switch_close_pending)`) and in `updated_at` against the 00:40Z enqueue; `attempts` cannot show it (SFH-M1). No plan made this read blocking, so it does not hold the status.

## Gaps Summary

No gaps. The fix is present, wired through the real dispatch path, bounded by a cutoff, and covered by arms that go RED on pre-fix and neutered code (reproduced here for N1 and N4). The VROB-06 verdict is recorded with its data and its stated limit.

---

_Verified: 2026-12-09_
_Verifier: Claude (gsd-verifier)_
