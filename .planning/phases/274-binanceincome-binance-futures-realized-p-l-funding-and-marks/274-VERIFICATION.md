---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
verified: 2026-12-10T16:30:00Z
status: passed
score: 8/8 must-haves verified
verified_at_sha: 64de903dc9506df9837374a269507a3f8eb636ce
drift_subjects:
  - analytics-service/services/binance_income.py
  - analytics-service/services/exchange.py
  - analytics-service/services/funding_fetch.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/nav_twr.py
  - analytics-service/routers/cron.py
  - analytics-service/scripts/derivegaps_probe.py
  - analytics-service/tests/test_ccxt_implicit_contract.py
  - analytics-service/tests/_binance_income.py
  - analytics-service/tests/test_binance_income_walk.py
  - analytics-service/tests/test_okx_reach_guard.py
  - analytics-service/tests/test_stitch_composite_job.py
  - analytics-service/tests/test_nav_twr.py
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 6/8
  gaps_closed:
    - "R3-H2: a pre-reach Binance deposit published as +477 percent on every composite build"
    - "R3-H1: a marks gap straddling the old 85-day flow floor booked a pre-floor flow as P&L and froze the row"
    - "F1 / R3-L1: a dead composite member key retried the whole composite to failed_final instead of degrading its own leg (and its SF-M2 follow-up: the predicate now follows OperationFailed, the degrade is logged)"
    - "SF-M1: a years-old unpriceable Binance transfer refused the derive or the member before the clip could drop it"
  gaps_remaining: []
  regressions: []
gaps: []
deferred: []
advisory: []
human_verification:
  - test: "Post-deploy PROD reading (187 criterion 5, ROADMAP SC-3): repeat the read-only Binance key count and derive state after deploy (marker query first)"
    expected: "0 Binance api_keys, 0 key_inputs rows, 0 Binance strategies and strategy_keys, same as the 2026-12-07 and 2026-12-09 readings; the ship record says no PROD number moved and why, and that no end-to-end Binance number is claimed (equity anchor is the spot fetch_balance(), LATENT-01)"
    why_human: "Needs the deployed build and a PROD read through the Supabase MCP; cannot be taken from the codebase before deploy"
---

# Phase 274: BINANCEINCOME Verification Report (re-verification after gap closure)

**Phase Goal:** Binance futures realized P&L and funding reach the derive, and Binance marks read real mark prices, because every implicit ccxt call uses a method the pinned ccxt actually has. Data integrity: it changes published Binance numbers.
**Verified:** 2026-12-10 at HEAD `64de903dc9506df9837374a269507a3f8eb636ce`
**Status:** passed (the post-deploy PROD reading was taken on 2026-12-10; see the last section)
**Re-verification:** Yes, after gap closure (plan 274-08, fixer F SF-M1 and SF-M2)

## Verdict

Every code-level success criterion holds and the four gaps of the previous report are closed in code, each with a test that goes RED when the fix is neutered. I re-ran the neuters myself, from byte backups, instead of relying on the SUMMARY transcripts. The one open item is not a code gap: ROADMAP SC-3 includes 187 criterion 5, the post-deploy PROD reading, which cannot be taken before deploy. Per the decision tree a non-empty human section means `human_needed`, not `passed`. The phase does not fail on it, and the item is a read-only count expected to read 0 Binance keys.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC-1: a contract test fails on any implicit ccxt method the pinned ccxt lacks; mocks carry real names | VERIFIED (regression check) | `tests/test_ccxt_implicit_contract.py` green in a 9-file run at HEAD (6030 passed). `grep -rn "fapiPrivate_\|fapiPublic_\|private_get_v5_market_tickers"` over services, routers and scripts finds nothing. Venv ccxt 4.5.89: `fapiprivate_get_income`, `fapipublic_get_premiumindex` and Bybit `public_get_v5_market_tickers` are True, `fapiPrivate_get_income` is False |
| 2 | SC-2a: a Binance key's realized P&L reaches the derive | VERIFIED | Unchanged from the previous report (walker, 85-day income reach, refusals by name). One plan-08 change touches it: `exchange.py` Binance branch now re-raises `ccxt.OperationFailed` (was `NetworkError`), so Binance -1000/-1001/-1006 "try again" codes reach the outer handler as transient instead of the permanent income-fallback refusal. Neuter to `except ccxt.NetworkError`: `test_a_mid_walk_transient_network_error_is_not_swallowed_into_the_spot_fallback[OperationFailed]` and `[BadResponse]` go RED (2 failed, 320 passed); restored, `cmp` identical |
| 3 | SC-2b: Binance funding reaches the derive | VERIFIED | Unchanged; `tests/test_funding_fetch.py` green in the run above |
| 4 | SC-2c: Binance marks read real mark prices | VERIFIED (stated caveat) | `fetch_mark_prices` uses `fapipublic_get_premiumindex` and Bybit `public_get_v5_market_tickers`; `tests/test_fetch_mark_prices.py` green. Caveat carried: `fetch_mark_prices` has no production caller (CONTEXT [Marks]); the live Binance mark path is `read_marked_equity_usd` through `fetch_positions` |
| 5 | SC-3a: 187 census re-measured on 4.5.89 and recorded; 187 criteria 1 to 4 met | VERIFIED | 274-07-SUMMARY "The 187 record" table, unchanged |
| 6 | SC-3b: 187 criterion 6, never invent data (a pre-reach Binance deposit or withdrawal is never published as P&L) | VERIFIED (was FAILED) | See "Gap closure evidence" below. R3-H1 and R3-H2 closed by fetching flows from history again (`BINANCE_DEPOSIT_TERMINUS_DAYS: int \| None = None`, `nav_twr.py:139`) plus a clip at the earlier of the first P&L day and the first applied mark day, in both the single-key derive and the composite member |
| 7 | SC-3c: 187 criterion 5, post-deploy PROD reading confirms the change | PENDING (human) | Not takeable before deploy; see `human_verification` |
| 8 | SC-4: PROOF-01, each gate RED on pre-fix code or a neutered copy, restored from a byte backup, GREEN, recorded | VERIFIED for plans 01 to 08; WARNING for review-round gates | Plan 08 SUMMARY carries verbatim neuter, command, RED line, `cmp` and GREEN for N32 to N44. The fixer F transcripts for SF-M1 and SF-M2 are only in the fixer hand-back, not in a file on disk; I reproduced the neuters myself (below), so the gates are proven to bite, but the record SC-4 asks for is partial for those two. WARNING, not a gap |

**Score:** 7/8 (1 to 6 and 8 verified; 7 awaits deploy). `behavior_unverified`: 0.

### Gap closure evidence (independent, this verifier)

Method: `scripts` outside the repo (scratchpad) backed up the source file with `cp`, applied one neuter, ran the targeted files, restored from the backup and compared with `cmp`. Every cycle ended `cmp identical: True`. `git status` shows only a pre-existing, unrelated modification to `274-SECURITY.md` (not mine, not committed here).

| Gap | Fix in code | Neuter | RED result at HEAD |
|-----|-------------|--------|--------------------|
| R3-H2 composite pre-floor deposit (477 percent row) | `_reconstruct_ccxt_member` clips flows via `_drop_binance_flows_before_the_series` (`job_worker.py` about 16174 to 16205); flows fetched from the epoch | `BINANCE_DEPOSIT_TERMINUS_DAYS = 85` | 8 failed: `test_ccxt_member_binance_deposit_older_than_85_days_is_not_published_as_pnl`, both R3-H1 arms, `test_the_binance_flow_fetch_starts_at_the_epoch`, four `test_nav_twr` constant pins. 418 passed otherwise |
| R3-H1 derive, marks gap across the old floor | derive call sites at about 11486 (row cut) and 11890 (flow clip); clip day = min(first P&L day, first mark day) in `_binance_series_clip_day` | clip day ignores `first_mark_day` | 4 failed: both `TestBinanceMarksGapAcrossTheIncomeReach` arms (five-night gap, one missed night), the composite R3-H2 pin, and the in-place instants test |
| Pre-history deposit must not open the series (RESEARCH section 4) | same helper | clip day returns None | 6 failed: derive clip pin, derive unpriced-pre-series pin, two `TestDropBinanceFlowsBeforeTheSeries` arms, composite pre-history pin, composite unpriced pre-series pin |
| F1 composite dead key degrades only itself | `_is_ccxt_network_error_class` (`job_worker.py:5349`) true only for `ccxt.OperationFailed` subclasses; non-network `daily_pnl_fetch_error` raises `_CcxtMemberDegrade` with a warning log naming venue and class; `read_deadline`-only and network classes still retry | predicate always True | 15 failed (all 15 arms of `test_ccxt_member_non_network_realized_failure_degrades_only_that_member`, 3 venues x 5 classes) |
| SF-M2 retryable `OperationFailed` is transient | predicate and `exchange.py` re-raise widened to `OperationFailed` | `exchange.py` back to `NetworkError` | 2 failed (`[OperationFailed]`, `[BadResponse]`) |
| SF-M1 unpriceable pre-series row | `_drop_binance_flow_rows_before_the_series` cuts raw rows before pricing in the derive (about 11476 to 11499) and the member (about 16149 to 16177) | covered by the clip-day-None neuter above | the two "unpriced pre-series" tests are RED there |

The previous report's reproduction of R3-H2 (a 5000 deposit 95 days back, row 4.7714 at the 85-day floor) is the same fixture class as `test_ccxt_member_binance_deposit_older_than_85_days_is_not_published_as_pnl`. That test goes RED under the 85-day neuter above (the 85-day bound is exactly what produced 477 percent) and GREEN at HEAD, with `flow since == 0` asserted. The plan-08 SUMMARY records the GREEN row as 0.009615 against 4.8173 under the bound, and REVIEW-R4 re-measured the same plus two gap-shaped variants.

Code reading agrees with the tests: `_binance_series_clip_day` is the one definition of the clip day, read by both the raw-row cut and the converted-flow clip, so the two guards cannot disagree. The clip day is never later than the first applied mark S, and the marks apply reads only flows on or after S, so a flow the marks need is never clipped. `_binance_first_mark_day` is initialised to None at the derive's top (`job_worker.py:8248`) so the second guard is safe when no flow rows were read. `_binance_write_floor_day` (R2-H1, stored rows older than the income reach survive) is unchanged and still pinned: neutering it to return `1970-01-01` is the N37 gate in the plan 08 SUMMARY.

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `analytics-service/services/binance_income.py`, `tests/_binance_income.py`, `tests/test_binance_income_walk.py` | VERIFIED | Unchanged walker; R3-M1 named-limit docstring present (`about 950 fills a day`) |
| `services/exchange.py` Binance branch, `fetch_mark_prices` | VERIFIED | real names; re-raise on `OperationFailed` |
| `services/funding_fetch.py` | VERIFIED | on the walker |
| `services/nav_twr.py` | VERIFIED | `BINANCE_DEPOSIT_TERMINUS_DAYS = None`; income-reach import removed; comments corrected |
| `services/job_worker.py` | VERIFIED | `_binance_series_clip_day`, `_drop_binance_flow_rows_before_the_series`, `_drop_binance_flows_before_the_series`, `_is_ccxt_network_error_class`, both call sites each |
| `routers/cron.py`, `scripts/derivegaps_probe.py`, `tests/test_ccxt_implicit_contract.py` | VERIFIED | unchanged since the previous report |

### Key Links

| From | To | Via | Status |
|------|----|-----|--------|
| `fetch_daily_pnl` (Binance) | `walk_binance_income` | `fapiprivate_get_income` | WIRED |
| `fetch_funding_binance` | `walk_binance_income` | same start helper | WIRED |
| single-key derive | flow fetch from epoch, raw-row cut, flow clip | `fetch_ccxt_transfers` then `_drop_binance_flow_rows_before_the_series` then `_drop_binance_flows_before_the_series` | WIRED, each half RED under its neuter |
| composite member | same three steps | `_reconstruct_ccxt_member` | WIRED, each half RED under its neuter |
| composite realized-read failure | member degrade vs transient retry | `_is_ccxt_network_error_class` | WIRED, both directions RED under neuter (always-True above; always-False is pinned by the transient-retry arms per REVIEW-R4) |

### Data-Flow Trace (Level 4)

Realized and funding rows flow from the venue reply through the walker into the combiner. Flows now flow from the epoch through the raw-row cut, the price index, the converter and the clip into the combiner and the marks apply. The clipped list is the one the combine, the marks apply and the DQ-02 evidence read (`instants` filtered in place). Real data flows.

### Behavioral Spot-Checks

| Behavior | Command (from `analytics-service/`) | Result | Status |
|----------|-------------------------------------|--------|--------|
| Phase 274 surfaces, 9 files | `.venv/bin/python -m pytest tests/test_okx_reach_guard.py tests/test_stitch_composite_job.py tests/test_nav_twr.py tests/test_binance_income_walk.py tests/test_ccxt_implicit_contract.py tests/test_funding_fetch.py tests/test_fetch_mark_prices.py tests/test_daily_pnl_read_verdict.py tests/test_exchange_harness.py -q --no-cov -n 4` | 6030 passed | PASS |
| Real ccxt names on 4.5.89 | `hasattr` on `ccxt.async_support.binance` and `bybit` | new names True, old name False | PASS |
| Neuter cycles (six, above) | per-neuter targeted runs | each RED on the named arms, restored, `cmp` identical | PASS |
| Full suite, mypy | not re-run by me, run separately by the orchestrator (REVIEW-R4: 23359 passed, mypy strict 152 files clean at `d838d8a6f`; the later commits touch code and tests, the orchestrator reviewed them) | taken as given | not independently verified |

### Probe Execution

None declared; SKIPPED.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| VDATA-01 | 274-01 to 274-08 | Binance realized P&L, funding and marks through real ccxt methods; contract test; 187 criteria and census met | SATISFIED in code; 187 criterion 5 awaits deploy | `REQUIREMENTS.md` still reads Pending, correct until the post-deploy reading. No orphaned requirement IDs |

### Anti-Patterns Found

None. The diff since the plan base (`git diff 82894494e HEAD`, source files) adds no `TBD`, `FIXME` or `XXX`, and no debug `print(` (fixer F removed the two plan-08 left in tests). No stubs.

### Known limits (carried as notes, not gaps)

1. **BNB-fee non-USD refusal.** A Binance funding or income row in a non-stable asset is refused by name (`daily_pnl_non_usd_binance`), never converted.
2. **`fetch_mark_prices` has no production caller.** SC-2c is met on a function the live path does not call; the live path is `read_marked_equity_usd` through `fetch_positions`. Deleting it is a CONTEXT deferred idea.
3. **R3-M1.** Accounts whose fills cluster into a few hours reach the derive's 397 s read deadline at about 950 fills a day and are refused by name (`read_deadline`), never short-read. Named in the test docstring and in CONTEXT [Gap closure, R3-M1]. Goes to `TODOS.md` at ship (not booked at HEAD; correct per the TODOS rule that the ship PR carries it).
4. **Unmeasured Binance deposit-history premises (REVIEW-R4 IN-04).** That Binance accepts a 1970 `startTime` and serves deposit and withdrawal history older than 90 days is unverified; no Binance key exists to measure it. If either fails, the derive refuses by the fetch's error class rather than mis-booking. The crawl is about 230 ninety-day windows per kind (T-274-32, accepted). Measure with the first real Binance key.
5. **The OKX twin of R2-H1.** OKX's 90-day flow floor has the same shape; the oldest OKX mark on PROD becomes reachable around 2027-01-24. To be booked in `TODOS.md` in the ship PR.
6. **Pre-existing WR-01.** A ccxt key with stored marks and no P&L in its read window crashes the derive with `AttributeError` (`nav_marks_apply._output_index` yields a string index from the combiner's empty `RangeIndex` series). It reproduces at the phase base, so Phase 274 did not introduce it; booked as a MEDIUM `TODOS.md` entry at ship.

Also carried: REVIEW-R4 IN-01 (CONTEXT bullet says "first realized day", code uses first P&L day), IN-02 (`_binance_write_floor_day`'s flow-floor branch is now unreachable), IN-03 (an aiohttp payload error reaches F1 as `ExchangeError` and degrades the member once). LOW or Info, recorded in the review only.

### Human Verification Required

#### 1. Post-deploy PROD reading (187 criterion 5, ROADMAP SC-3)

**Test:** After deploy, repeat the read-only count of Binance `api_keys`, `key_inputs`, strategies and `strategy_keys` through the Supabase MCP, marker query first.
**Expected:** 0 in each, matching the 2026-12-07 and 2026-12-09 readings. The ship record says no PROD number moved and why, and that no end-to-end Binance number is claimed (LATENT-01).
**Why human:** Needs the deployed build and a PROD read.

### Gaps Summary

None. R3-H1, R3-H2, F1 and SF-M1/SF-M2 are closed in code with biting tests; R3-M1 is a named, booked limit. The phase is blocked from `passed` only by the post-deploy PROD reading, which is a post-ship check by construction. Before ship: book R3-M1, WR-01 and the OKX twin in `TODOS.md`, name the closed ids in the CHANGELOG entry, and record the fixer F RED/GREEN transcripts (SF-M1, SF-M2) somewhere durable if SC-4's "recorded in the plan SUMMARY" is to be read strictly.

---

_Verified: 2026-12-10_
_Verifier: Claude (gsd-verifier)_

## Post-deploy PROD reading (187 criterion 5, ROADMAP SC-3), taken 2026-12-10

How it was taken:
- Ship PR #1504 was merged as `f3fc919263dc7e6a83967e0e4b0ed5d6b4fb7d59` (v0.133.155.0).
- The analytics service's `/health` reported that commit before the reading.
- The reading went through the Supabase MCP. The marker query came first and answered PRODUCTION.
- Every statement was read-only.

| Reading | Value |
|---|---|
| `api_keys` by exchange | deribit 9, mt5 11, bybit 5, okx 5, binance 0 |
| Binance strategies (`strategies.api_key_id`) | 0 |
| Binance `strategy_keys` | 0 |
| Binance `key_inputs:<key>` rows in `allocator_equity_derived` | 0 (27 `key_inputs` rows in all, none for Binance) |

This matches the readings of 2026-12-07 and 2026-12-09. No PROD number moved, because no Binance key exists.

No end-to-end Binance number is claimed. The equity anchor is still the spot `fetch_balance()`, which stays in LATENT-01. The human-verification item above is therefore satisfied, and the status moves from `human_needed` to `passed`.
