---
phase: 224-deadleftovers-dead-sql-retired-job-kinds-still-enqueued-and
plan: 02
subsystem: analytics-service
tags: [dead-code, python, typescript-comments, proof-01]
requires: []
provides:
  - "five orphaned Python helpers and one constant group removed with their tests"
  - "holding_price_gap_cases.json kept as the TS-only oracle"
affects: [analytics-service/services, src/lib]
key-files:
  modified:
    - analytics-service/services/holding_equity.py
    - analytics-service/services/closed_sets.py
    - analytics-service/services/dateday.py
    - analytics-service/services/price_rule.py
    - analytics-service/services/okx_opening_balance.py
    - analytics-service/tests/fixtures/holding_price_gap_cases.json
    - src/lib/holding-equity.ts
    - src/lib/holding-price-gap.parity.test.ts
    - src/lib/closed-sets.ts
  deleted:
    - analytics-service/tests/test_holding_price_gap.py
    - analytics-service/tests/test_okx_opening_tolerance.py
decisions:
  - "opening_agrees group deleted (orchestrator OQ2 resolution); read_okx_opening, okx_bills_chain.py and okx_chain_record.py stay"
  - "PRICE_GAP_MAX_DAYS and UNSIZABLE_GAP_HOLDS deleted: no reader left after close_on_or_before and gap_holds_the_day went"
metrics:
  completed: 2026-11-28
  tasks: 2
status: complete
commits: 2
plan_head_before: 6879a682a
plan_head_after: see git log (the SUMMARY commit follows)
actuals:
  tokens: 10500
  tasks: 2
  commits: 2
---

# Phase 224 Plan 02: Dead Python helpers (DEAD-04) Summary

Deleted the crawl's orphaned Python helpers (`is_price_gap_holding`, `perp_quote`, `sort_events_stable`, `close_on_or_before`, `gap_holds_the_day`, and the `opening_agrees` constant group) with their tests, kept the shared price-gap fixture as the TS oracle, and corrected the four TS-side comments that called a deleted function a twin.

## Commits

| Task | Commit | What |
| --- | --- | --- |
| 1 (tracer) | `4bade54a0` | `is_price_gap_holding` + `test_holding_price_gap.py` out; fixture `_comment`, parity-test header and `holding-equity.ts` comments rewritten |
| 2 | `5b0ae1f70` | `perp_quote`, `sort_events_stable` + `_MISSING_TS_SENTINEL`, `close_on_or_before`, `gap_holds_the_day`, `opening_agrees` + `OPENING_TOLERANCE_USD/REL`, plus `PRICE_GAP_MAX_DAYS`, `UNSIZABLE_GAP_HOLDS` and the `bisect_right`/`Sequence`/`date` imports |

## Caller census (re-measured at HEAD, `grep -rnw --include='*.py' <name> .` from `analytics-service/`, `.venv` excluded)

Every hit was the definition, a docstring/comment, or the symbol's own test file. No `scripts/*.py`, no router, no service.

- `is_price_gap_holding`: `services/holding_equity.py:70` (def) and `tests/test_holding_price_gap.py:19,48`.
- `perp_quote`: `services/closed_sets.py:32,351` (docstring, def) and `tests/test_closed_sets.py:6,25,79-115`. TS: only the comment at `src/lib/closed-sets.ts:21`.
- `sort_events_stable`: `services/dateday.py:11,55` and `tests/test_dateday.py:9,18,66-129`. `_MISSING_TS_SENTINEL`: only `dateday.py:39,64,77`.
- `close_on_or_before`: `services/price_rule.py:104` and `tests/test_price_rule.py:24,70-78`.
- `gap_holds_the_day`: `services/price_rule.py:79,146` and `tests/test_price_rule.py:503-508`.
- `opening_agrees`: `services/okx_opening_balance.py:496`, `tests/test_okx_opening_balance.py:600-614`, `tests/test_okx_opening_tolerance.py:32,40`.
- `OPENING_TOLERANCE_USD/REL`: the service's own definition and `opening_agrees`, `test_okx_opening_balance.py:612,622-623`, `test_okx_close_precision.py:148`, `test_okx_opening_tolerance.py`.
- Constants left with no reader after the function deletions: `PRICE_GAP_MAX_DAYS` (only `close_on_or_before`'s default plus docstring), `UNSIZABLE_GAP_HOLDS` (only `gap_holds_the_day` plus its test). `gap_disposition` and `DUST_FLOOR_SHARE` have live callers (`equity_reconstruction.py:744,799`) and stay. The `bisect_right`, `Sequence` and `date` imports of `price_rule.py` left with `close_on_or_before`.

## Kept on purpose (so a verifier walking TODOS finds every item)

- `read_okx_opening`: only producer of `OkxOpeningReading`, the input type of `scripts/okx_chain_record.py`'s `measure_chain`. `okx_bills_chain.py`, `close_agrees` and every other name the three scripts import also stay. After the deletions `import scripts.walletoffset_probe, scripts.derivegaps_probe, scripts.okx_chain_record` prints `scripts import OK`.
- `fetch_bybit_unified_flows` (`services/bybit_unified_flows.py`): stays, `job_worker`'s per-key Bybit derive has called it since Phase 186.
- `TRADE_SIDES_SET`, `POSITION_DIRECTIONS`, `STABLECOINS_LONGEST_FIRST` in `closed_sets.py`: out of scope per the plan.

## PROOF-01 on the kept oracle (T-224-05)

Backup `cp` of `holding_price_gap_cases.json`, then line 9 (`priced_spot`'s `expected_gap`) flipped `false` to `true`:

```
=== RED
     × priced_spot — holdingIsPriceGap is true 9ms
 FAIL  |jsdom| src/lib/holding-price-gap.parity.test.ts > holdingIsPriceGap — shared fixture replay (167.2.1.1.1.1 D-07) > priced_spot — holdingIsPriceGap is true
AssertionError: expected false to be true // Object.is equality
     69|     it(`${c.name} — holdingIsPriceGap is ${c.expected_gap}`, () => {
     70|       expect(holdingIsPriceGap(holdingFor(c))).toBe(c.expected_gap);
 Test Files  1 failed (1)
      Tests  1 failed | 17 passed (18)
```

Restored with `cp` from the byte backup, then `cmp` printed `CMP_OK` (byte-identical). GREEN rerun, `npx vitest run src/lib/holding-price-gap.parity.test.ts src/lib/closed-sets.test.ts`:

```
 Test Files  2 passed (2)
      Tests  67 passed (67)
```

## Verification

- `pytest tests/test_closed_sets.py tests/test_dateday.py tests/test_price_rule.py tests/test_okx_opening_balance.py tests/test_okx_close_precision.py tests/test_okx_chain_record.py tests/test_okx_bills_chain.py`: `349 passed`.
- `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 151 source files`.
- AST unused-import check over every changed Python file: none.
- Full `analytics-service` pytest (`-n0`): 18156 passed, 17 failed + the deselected `test_rank05_quantstats_pin_is_still_0_0_86` (18 across `tests/test_metrics.py` and `tests/test_qstats_gate.py`). All are live-quantstats parity / version-pin tests (`serenity_index`, `psr`, `sortino`, `cvar`, `rank05 pin`) that fail because the symlinked venv carries quantstats 0.0.81 against the pinned 0.0.86. None imports a module this plan touched.
- Acceptance greps: `test_holding_price_gap.py` and `test_okx_opening_tolerance.py` absent; fixture present; `grep -c is_price_gap_holding` over `holding-equity.ts` + parity test prints 0; none of the five deleted `def`s remain; `def read_okx_opening` present.

## Deviations from Plan

**1. [Rule 1 - Bug, stale docstring] `price_rule.py` docstring described a rule with no code behind it.** It cited `equity_reconstruction.CARRY_AGE_CAP_DAYS` and `tests/test_price_rule.py::test_price_gap_max_days_coupled_to_carry_cap`; neither exists anywhere in the repo (grep at HEAD), so the "N = 7 coupling" and "BRIDGERETURNS N = 0 vs N = 7" paragraphs had no live counterpart. Removed both with the constant and replaced the history-carry bullet with a one-line note that the helper and constant were deleted in Phase 224. The `gap_disposition` paragraph now states the unsizable-left-out behaviour directly instead of pointing at the deleted flag.

**2. [Test adjustment] `test_okx_close_precision.py`.** The plan allowed deleting the test that read `OPENING_TOLERANCE_REL`. The test (`test_the_close_bound_and_the_reason_set_are_the_decided_values`) still pins `CLOSE_RESIDUAL_REL_BOUND` and the reason set, so it stays; only the dead constant assertion and its docstring clause went. `test_dust_floor_share_is_the_recorded_decision` likewise kept with only its `UNSIZABLE_GAP_HOLDS` line removed.

**3. [Process] First Task 2 commit was created with only the file deletion staged** (a failed `git add` pathspec on an already `git rm`'d file broke the `&&` chain before the commit ran). Caught immediately, amended the unpushed local commit to include all Task 2 files (`5b0ae1f70`); the working tree was never lost.

**4. [Instruction precedence] Commit trailers.** The harness attribution reminder asked for AI trailers; the dispatch brief and the founder's standing memory (no AI authorship attribution) forbid them, so none are present.

Environment note: the symlinked venv has quantstats 0.0.81 (repo pins 0.0.86); no touched test tripped on it.

## Notes for the phase

- `TODOS.md` line 4586 (the Phase 176 crawl-retirement paragraph) names `opening_agrees` and `OPENING_TOLERANCE_*` as orphaned tooling; it is history prose, not an open entry, and was left untouched (this plan does not own `TODOS.md`). `CHANGELOG.md` entries that mention them are historical.
- The `TODOS.md` / CHANGELOG ship step for DEAD-04 belongs to the phase ship (CLAUDE.md rule (b)).

## Known Stubs

None.

## Threat Flags

None. No new network, auth or schema surface; deletion only.

## Self-Check: PASSED

- Commits `4bade54a0` and `5b0ae1f70` are ancestors of HEAD; both deleted test files are absent; the fixture, `read_okx_opening` and the three probe scripts' imports are present.
