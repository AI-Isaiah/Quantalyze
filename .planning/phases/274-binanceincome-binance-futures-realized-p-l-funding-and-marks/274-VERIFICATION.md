---
phase: 274-binanceincome-binance-futures-realized-p-l-funding-and-marks
verified: 2026-12-10T00:30:00Z
status: gaps_found
score: 6/8 must-haves verified
verified_at_sha: 2868e305b55c6b8cca1c493cede0110ecbaea03e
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
behavior_unverified: 0
overrides_applied: 0
re_verification: false
gaps:
  - truth: "Never invent data (187 criterion 6, ROADMAP SC-3): a pre-reach Binance deposit or withdrawal is never published as P&L"
    status: failed
    reason: "Plan 274-05 bounds Binance flows at 85 days (BINANCE_DEPOSIT_TERMINUS_DAYS = BINANCE_INCOME_REACH_DAYS) while stored marks can be older. Two paths still book an unfetched flow as a return. R3-H2 (composite member, reproduced by this verifier): a 5000 deposit 95 days back publishes as +477 percent on that day on every composite build, and as 0.95 percent with the floor lifted (the pre-phase behaviour). R3-H1 (single-key derive, a marks gap straddling the floor): the first mark after the gap books a pre-floor flow as P&L and the row then freezes. Review round 3 reproduced both; round 3 is the last round and these survivors are routed, not fixed. The pre-phase code fetched Binance flows from 0, so R3-H2 is a regression this phase introduced."
    artifacts:
      - path: "analytics-service/services/job_worker.py"
        issue: "_reconstruct_ccxt_member (about 15796-15809) fetches flows from flow_retention_floor('binance') = 85 days while _apply_member_marks (about 15199-15227) applies every stored mark before window_end; the composite rewrites its whole series on every build"
      - path: "analytics-service/services/job_worker.py"
        issue: "_binance_write_floor_day (about 6170) bounds by day only; a marks gap whose base mark is older than the flow floor still lets the first in-floor mark carry a pre-floor flow (R3-H1)"
      - path: "analytics-service/services/nav_twr.py"
        issue: "BINANCE_DEPOSIT_TERMINUS_DAYS (line 137) is the 85-day bound both paths depend on"
    missing:
      - "Fetch Binance flows back to the first mark day (or since=0) and clip flows older than the series' first return day before the combine, OR drop/refuse marks-owned days whose base mark is older than the flow fetch's since day in both the derive and the composite member (review R3-H1 fix options a and b)"
      - "A pinned test per path (the one-missed-night derive row; the composite D=95 row) that goes RED on the neutered floor"
      - "A durable owner: neither TODOS.md nor ROADMAP.md names R3-H1/R3-H2 at HEAD"
deferred: []
advisory: []
human_verification:
  - test: "Post-deploy PROD reading (187 criterion 5): repeat the read-only Binance key count and derive state after deploy (marker query first)"
    expected: "0 Binance api_keys, 0 key_inputs rows, 0 Binance strategies and strategy_keys, same as the 2026-12-07 and 2026-12-09 readings; the record says no PROD number moved and why"
    why_human: "Needs the deployed build and a PROD read through the Supabase MCP; cannot be taken from the codebase"
---

# Phase 274: BINANCEINCOME Verification Report

**Phase Goal:** Binance futures realized P&L and funding reach the derive, and Binance marks read real mark prices, because every implicit ccxt call uses a method the pinned ccxt actually has. Data integrity: it changes published Binance numbers.
**Verified:** 2026-12-10 at HEAD `2868e305b55c6b8cca1c493cede0110ecbaea03e`
**Status:** gaps_found
**Re-verification:** No, initial verification

## Verdict

The read path the phase set out to fix is delivered and well gated: the wrong names are gone, the contract test is in place and bites, realized P&L and funding walk the venue's income endpoint through the real method, and a truncated, slow or non-USD read is refused by name. What is not delivered is the second half of the goal's data-integrity promise, 187 criterion 6 "Never invent data". Plan 274-05's 85-day flow bound, combined with stored marks older than 85 days, makes two paths publish a deposit as a return. One of them (the composite member) is a regression against the pre-phase behaviour, and this verifier reproduced it. Both are latent only because PROD has 0 Binance keys.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC-1: a contract test fails on any implicit ccxt method the pinned ccxt lacks, passes because every call uses one it has; mocks carry real names | VERIFIED | `tests/test_ccxt_implicit_contract.py` (11 arms, count-pinned allowlist, version pin, planted-name self-tests, non-vacuity floor). Run at HEAD in a 7-file set: 5626 passed. `grep -rnE "fapiPrivate_\|fapiPublic_\|private_get_v5_market_tickers" services routers scripts tests` leaves only two prose mentions (the contract test's docstring and a `test_walletoffset_probe` docstring). venv `hasattr(ccxt.async_support.binance, ...)` on 4.5.89 (equals `requirements.txt:33`): `fapiprivate_get_income` True, `fapipublic_get_premiumindex` True, `public_get_v5_market_tickers` True on bybit; the three old spellings False. RED on the pre-phase tree recorded in 274-07-SUMMARY (N0: 41 findings, four production names, 35 mock sites) |
| 2 | SC-2a: a Binance key's realized P&L reaches the derive | VERIFIED | `services/exchange.py:2538` `exchange.fapiprivate_get_income` through `walk_binance_income` (7-day windows, both bounds, bisect on a full reply, order independent), start from the shared 85-day UTC reach; `since_ms=None` (the derive) no longer means the venue's 7-day default. Ceiling and deadline return the whole-window prefix under `daily_pnl_truncated_binance` / `daily_pnl_deadline_binance`, a non-stable asset refuses by name, a `NetworkError` re-raises as a transient fetch error, and the spot fallback is unchanged. Tests RED on pre-fix code (N16), 23-plus walk arms, harness arms; parity matrix 5376 combinations green |
| 3 | SC-2b: Binance funding reaches the derive | VERIFIED | `services/funding_fetch.py:416` same walker, `FUNDING_FEE`, same start helper, ceiling mapped to `FundingFetchCeilingExceeded`, scrubbed failure log, non-USD and malformed rows refused in raise mode. RED on unmodified fetcher (N18), neuters N19, N6f, N20, N8 |
| 4 | SC-2c: Binance marks read real mark prices | VERIFIED (with a stated caveat) | `fetch_mark_prices` calls `exchange.fapipublic_get_premiumindex()` (`exchange.py:4663`) and Bybit `public_get_v5_market_tickers` (`:4693`); tests on `MagicMock(spec=ccxt_async.<venue>)`, RED on the old name (N11a/N11b). **Caveat, stated plainly as CONTEXT [Marks] requires:** `fetch_mark_prices` has no production caller (grep of services, routers, main*.py finds only its definition); the live Binance mark path is `read_marked_equity_usd` through the unified `fetch_positions`. This half is met on a function nothing in production calls |
| 5 | SC-3a: 187 census re-measured on 4.5.89 and recorded; 187 criteria 1-4 met | VERIFIED | 274-07-SUMMARY "The 187 record" table: four production names (the spec listed three; the Bybit tickers call is the fourth), all renamed; before-reading 0 Binance keys (orchestrator MCP readings 2026-12-07 and 2026-12-09); contract test; RED-on-current-code tests (N16, N18); mocks renamed, enforced by the scan over `tests/` |
| 6 | SC-3b: 187 criterion 6, never invent data, an uncomputable day is null | FAILED | See Gaps. Plan-level pieces hold (non-USD refusal N29, truncation prefix N21/N22, no income-plus-spot mixing N9, flow bound against flat-0 inception days N10). Two residual paths publish a pre-reach flow as P&L: R3-H1 and R3-H2 |
| 7 | SC-3c: 187 criterion 5, post-deploy PROD reading confirms the change | PENDING (human) | Not takeable before deploy. Routed to the human verification item in the frontmatter. Expected reading: 0 Binance keys, no PROD number moved |
| 8 | SC-4: PROOF-01, each gate RED on pre-fix code or a neutered copy, restored by `cp` from a byte backup and `cmp`, GREEN, recorded in the plan SUMMARY | VERIFIED for the seven plan gates; WARNING for the review-round gates | Plans 01, 03, 04, 05, 06, 07 carry verbatim neuter, command, RED line, `cmp` and GREEN (N3 to N31, N0, N13). Plan 02 used test-first RED against the unmodified file (no backup needed, none taken). The gates added in review fixes (CR-01, WR-01, WR-01-R, WR-02, WR-03, SF-M1..M5, R2-H1, R2-M1, N2) have no plan SUMMARY and no verbatim transcript; only R2-H1 and CR-01 were neutered and re-run by the reviewers (REVIEW-R2, REVIEW-R3 tables) |

**Score:** 6/8 (truths 1 to 5 and 8 verified; 6 failed; 7 awaits deploy).

### Independent reproduction of R3-H2 (this verifier, scratch file outside the repo)

Harness: the repo's `tests/test_nav_marks_composite.py::run_ccxt_composite` with `venue="binance"`, a transfer fetch that honours `since`, a Binance member with daily marks from 100 days back and a 5000 deposit on the day 95 days back (NAV +10 a day otherwise).

| Run | flow `since` | row on the deposit day | row on the day before |
|-----|--------------|------------------------|-----------------------|
| HEAD (85-day flow floor) | floor (1789430400000) | **4.7714 (a 477 percent return)** | 0.0096 |
| flow floor lifted (pre-phase behaviour) | 0 | 0.0095 | 0.0096 |

Outcome was `DONE` with no error and no flag: the wrong row is published silently. R3-H1 (derive, marks gap across the floor) was not re-run by me; the review round 3 table reproduces it and the code reading agrees (`_binance_write_floor_day` bounds only by day).

### Required Artifacts

| Artifact | Status | Details |
|----------|--------|---------|
| `analytics-service/services/binance_income.py` | VERIFIED | walker, reach, start helper, three named exceptions; no import of exchange/funding_fetch/nav_twr |
| `analytics-service/tests/_binance_income.py`, `tests/test_binance_income_walk.py` | VERIFIED | window-honouring fake (ascending, descending, shuffled), arms and neuters |
| `services/exchange.py` Binance branch and `fetch_mark_prices` | VERIFIED | real names, wired, no mixed-case name left |
| `services/funding_fetch.py` `fetch_funding_binance` | VERIFIED | on the walker |
| `services/nav_twr.py` `BINANCE_DEPOSIT_TERMINUS_DAYS` | WIRED, but the bound causes the gap | see Gaps |
| `routers/cron.py`, `services/job_worker.py` tokens | VERIFIED | `daily_pnl_truncated_binance`, `daily_pnl_non_usd_binance` in the closed sets and the refusal order, parity matrix |
| `scripts/derivegaps_probe.py` | VERIFIED | `_GET_PREFIXES` lower-case |
| `tests/test_ccxt_implicit_contract.py` | VERIFIED | see truth 1 |

### Key Links

| From | To | Via | Status |
|------|----|-----|--------|
| `fetch_daily_pnl` (Binance) | `walk_binance_income` | `exchange.fapiprivate_get_income` | WIRED |
| `fetch_funding_binance` | `walk_binance_income` | same start helper as realized | WIRED, pinned by `test_shared_start_...` (N8) |
| derive | `fetch_all_trades(since_ms=None)` and `fetch_funding_binance` | `job_worker.py` | WIRED |
| derive and composite | flow fetch bounded at 85 days | `flow_retention_floor('binance')` | WIRED, but marks older than the bound defeat it (R3-H1, R3-H2) |

### Data-Flow Trace (Level 4)

Realized and funding rows originate at the venue reply, flow through the walker's dedupe and sort, the converter's finite/asset checks and into `daily_pnl` once the walk returns (no partial join). Real data flows. The gap is on the derive side: flows are an input to the mark-return arithmetic and are truncated at 85 days.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Contract, walk, funding, harness, reach guard, marks, verdict parity | `.venv/bin/python -m pytest tests/test_ccxt_implicit_contract.py tests/test_binance_income_walk.py tests/test_funding_fetch.py tests/test_exchange_harness.py tests/test_okx_reach_guard.py tests/test_fetch_mark_prices.py tests/test_daily_pnl_read_verdict.py -q --no-cov -n 4` | 5626 passed | PASS |
| Real ccxt names exist on 4.5.89 | `hasattr` on `ccxt.async_support.binance` / `bybit` | new names True, old names False | PASS |
| Composite pre-floor deposit | scratch repro above | 477 percent row at HEAD | FAIL (gap) |
| Full suite, mypy, coverage, vitest | not re-run by me; orchestrator reports 23157 passed, mypy 152 files clean, 95.18 percent, vitest 3/3 | taken as given | not independently verified |

### Probe Execution

None declared by the plans; SKIPPED.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| VDATA-01 | 274-01 to 274-07 (all list it) | Binance realized P&L, funding and marks through real ccxt methods; contract test; 187 criteria and census met | PARTIAL | Read-path and contract parts satisfied; 187 criterion 6 not met (gap); 187 criterion 5 awaits deploy. REQUIREMENTS.md still reads Pending, correctly. No orphaned requirement IDs for Phase 274 |

### Anti-Patterns Found

None in the phase's changed source. No debt markers (`TBD`, `FIXME`, `XXX`) found by the scan in the source files changed by the phase. No stubs.

### Review findings judged against the criteria

| Finding | Verdict here | Why |
|---------|--------------|-----|
| R3-H2 composite member, pre-floor flow as P&L | BLOCKER (SC-3 / 187 criterion 6) | Reproduced; regression against pre-phase; user-facing published composite |
| R3-H1 derive, marks gap across the floor | BLOCKER (same criterion) | Reproduced by round 3, consistent with the code; silent and frozen |
| R3-M1 density sizing regresses clustered fills (about 950 to 1000 fills a day over the 397 s derive budget) | WARNING | Produces a named, transient-then-permanent refusal, never wrong numbers. Does not fail a criterion. The test docstring's "about 1600 a day" claim is wrong for clustered accounts |
| F1 / R3-L1 composite transient raise erases the error class (a revoked or permission-less member now retries the whole composite to failed_final instead of degrading one leg) | WARNING | Conflicts with the founder rule that a dead key affects only itself; no wrong numbers |
| R3-L2, L3, L4, I1 | INFO | Wording, impossible-state guard, test shape, clock conventions |
| Round 1 and 2 findings | RESOLVED per rounds 2 and 3 (CR-01, WR-02, WR-03, SF-M1 to M5, N2, R2-M1); WR-01 closed by WR-01-R with the R3-M1 caveat | |

### Deferred Items

None. No later phase in the milestone (275 to 285) covers these gaps, so Step 9b defers nothing. The orchestrator's routing decision (3 review rounds spent, data-integrity survivors go to a follow-up phase, per the repo review rule) is a process decision; it is not yet recorded anywhere durable: `TODOS.md` carries no R3-H1/R3-H2 entry and `ROADMAP.md` books no follow-up phase at HEAD, nor the OKX twin of R2-H1 named in the round 3 disposition.

### Human Verification Required

1. **Post-deploy PROD reading (187 criterion 5).** Repeat the read-only count after deploy, marker query first. Expected: 0 Binance keys, 0 Binance key_inputs, 0 Binance strategies and strategy_keys. The SUMMARY or ship record must say no PROD number moved and why, and that no end-to-end Binance number is claimed (equity anchor is the spot `fetch_balance()`, LATENT-01).

### Gaps Summary

One root cause, two paths: Binance flows are fetched only back to the 85-day floor (plan 274-05, a deliberate way to stop an old deposit from opening a series with invented flat days), but stored marks, and the composite's whole-series rewrite, reach further back, so a flow older than the floor is netted against nothing and appears as P&L. The derive's write floor protects the single-key stored-row case (R2-H1, verified closed) but not a marks gap straddling the floor (R3-H1); the composite has no stored-row protection at all (R3-H2).

Options for the owner:
1. Close the gap before the phase completes: a gap-closure plan (`/gsd-plan-phase 274 --gaps`) applying review fix (a) or (b), with the two pinned RED-first tests.
2. Accept it as a routed, latent risk (PROD has 0 Binance keys, measured 2026-12-07 and 2026-12-09; the Binance key must also be older than 85 days with a flow before the floor, and in a composite or with a marks gap). That is the founder's call. If accepted, record it as an `overrides:` entry by the person accepting (not written here because no one has accepted it), and book R3-H1, R3-H2, the OKX twin, R3-M1 and F1 in a roadmap phase before ship so the survivors have an owner. Do not mark VDATA-01 complete on a `passed` verdict without one of the two.

Residual warnings that do not change the status: PROOF-01 transcripts for the review-round gates exist only partially (reviewer neuter runs), `fetch_mark_prices` has no production caller, and the composite-member and OKX-twin follow-ups from CONTEXT are not yet booked.

---

_Verified: 2026-12-10_
_Verifier: Claude (gsd-verifier)_
