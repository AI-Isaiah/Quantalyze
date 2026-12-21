---
phase: 292-keyholdings-holdings-shows-every-live-key-s-positions-in-usd
reviewed: 2026-12-21T02:26:07Z
depth: deep
files_reviewed: 45
files_reviewed_list:
  - analytics-service/services/allocator_positions.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/positions.py
  - analytics-service/services/price_rule.py
  - analytics-service/tests/test_allocator_positions.py
  - analytics-service/tests/test_allocator_positions_non_ccxt.py
  - analytics-service/tests/test_job_worker.py
  - analytics-service/tests/test_okx_inverse_positions.py
  - analytics-service/tests/test_price_rule.py
  - e2e/axe-app-wide.spec.ts
  - e2e/helpers/seed-test-project.ts
  - e2e/reflow-sweep-authed.spec.ts
  - "src/app/(dashboard)/allocations/ExposureSection.tsx"
  - "src/app/(dashboard)/allocations/HoldingsTabPanel.exposure-agreement.test.tsx"
  - "src/app/(dashboard)/allocations/HoldingsTabPanel.exposure.test.tsx"
  - "src/app/(dashboard)/allocations/HoldingsTabPanel.per-key-rows.test.tsx"
  - "src/app/(dashboard)/allocations/HoldingsTabPanel.spot-derivative-split.test.tsx"
  - "src/app/(dashboard)/allocations/HoldingsTabPanel.test.tsx"
  - "src/app/(dashboard)/allocations/HoldingsTabPanel.tsx"
  - "src/app/(dashboard)/allocations/components/HoldingsTable.strategy-rows.test.tsx"
  - "src/app/(dashboard)/allocations/components/HoldingsTable.test.tsx"
  - "src/app/(dashboard)/allocations/components/HoldingsTable.tsx"
  - "src/app/(dashboard)/allocations/components/OpenPositionsTable.all-columns.test.tsx"
  - "src/app/(dashboard)/allocations/components/OpenPositionsTable.departed.test.tsx"
  - "src/app/(dashboard)/allocations/components/OpenPositionsTable.tsx"
  - "src/app/(dashboard)/allocations/lib/exposure-snapshot.ts"
  - "src/app/(dashboard)/allocations/lib/history-gate.test.ts"
  - "src/app/(dashboard)/allocations/lib/history-gate.ts"
  - "src/app/(dashboard)/allocations/lib/key-exposure.test.ts"
  - "src/app/(dashboard)/allocations/lib/key-exposure.ts"
  - "src/app/(dashboard)/allocations/lib/key-toggle.ts"
  - "src/app/(dashboard)/allocations/lib/live-holdings-summary.ts"
  - "src/app/(dashboard)/allocations/widgets/positions/ExposureByClass.tsx"
  - "src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.test.tsx"
  - "src/app/(dashboard)/allocations/widgets/positions/KeyExposureTable.tsx"
  - src/lib/holdings-supersession.test.ts
  - src/lib/holdings-supersession.ts
  - src/lib/latest-holdings-per-key.test.ts
  - src/lib/latest-holdings-per-key.ts
  - src/lib/portfolio-exposure.test.ts
  - src/lib/portfolio-exposure.ts
  - src/lib/queries.holdings-per-key.test.ts
  - src/lib/queries.my-allocation.test.ts
  - src/lib/queries.ts
  - src/lib/signed-in-dollar-census.test.ts
findings:
  critical: 0
  warning: 1
  info: 0
  total: 1
  necessity: 0
status: issues_found
---

# Phase 292: Code Review Report

**Reviewed:** 2026-12-21T02:26:07Z
**Depth:** deep
**Files Reviewed:** 45
**Status:** issues_found

## Summary

Scope: `git diff 9194cbb1..HEAD -- . ':!.planning'` on `phase-292-keyholdings`, 45 files. The caller asked for MEDIUM and above only. LOW and Info observations are left out on purpose, so `info: 0` means "not reported", not "none seen". Severity mapping: MEDIUM is a WARNING (`WR-`), and a HIGH or CRITICAL would be a BLOCKER (`CR-`). None was found.

**What was traced, and found sound:**

- **OKX inverse valuation (FX-04).** Checked against the OKX v5 docs, fetched during the review.
  - Get positions says `notionalUsd` is the "Notional value of positions in USD".
  - `upl` is "denominated in the instrument's settlement currency", with inverse `(1/avgPx − 1/markPx) × pos × ctVal`.
  - The doc's inverse notional is `sz × ctVal` (USD face).
  - In the installed ccxt `okx.parse_position`, ccxt overwrites `notional` with `contracts × contractSize / markPx` for an inverse market. `contractSize` is `ctVal`.
  - `_okx_inverse_position` therefore gets these right: `size_usd` (USD face or `notionalUsd`), `size_base` (coin at the row's mark), `unrealized_pnl` (coin `upl` × the same mark), side and unit (`settle`).
  - The new row symbol (`BTC-USD-SWAP`) passes `_HOLDING_SYMBOL_RE`. `_is_linear_usd_symbol` still refuses it, so no strategy-side figure moves.
- **Mixed-key upsert.** An OKX batch where some rows carry `quantity_unit` and others do not is safe. postgrest-py 2.33 sends the union of keys as `columns`, with missing keys defaulting to NULL.
- **Snapshot allow-list.** `POSITION_SNAPSHOT_COLUMNS` matches the `position_snapshots` table exactly.
- **Disposition of an unknown instrument.** `OKX_UNKNOWN_INSTRUMENT_REASON` is permanent, and the other two OKX reasons are retried. This mirrors the Bybit arm. `create_exchange` builds a fresh ccxt instance per job, and okx `fetch_positions` awaits `load_markets()` first.
- **MT5 USDT/USDC (FX-05).** The two-member set is checked before the native branch. `classify_account_currency` marks both codes as non-native. Each account gets one row (quantity = equity, mark 1.0, unit = deposit currency). EURR and DAI keep the named skip.
- **Live-key filter (EXPO-04).**
  - `supersedeHoldings` drops departed keys before `oneKeyPerAccountDay`.
  - The fingerprint rows are still built from every key, before the filter.
  - `apiKeys` comes from `getUserApiKeys`, which returns every owned key with all three liveness columns.
  - The series read selects them through `SERIES_KEY_COLUMNS`.
  - `departedHoldings` and `emptyReadKeyIds` reach the panel through `...phase07` and the `{...payload}` / `{...props}` spreads.
  - No non-test `allocator_holdings` dollar reader bypasses the helper. The others are `compare/lib/holding-compare-adapter.ts` (mark only), count-only reads, and the Scenario commit route. RESEARCH classifies that route, and the composer's book-mode total was already narrowed to contributing keys before this phase.
- **Per-key table (EXPO-01).** The per-key exposure rows reuse `exposureSnapshotFromHoldings` per key. The Total row prints the card's own figures. `emptyReadKeyIds` is index-aligned with `keys`, and only counts at the account's newest reading day.
- **Departed rows enter no total.** The Open Positions footer loop iterates `rows` only. The legacy Holdings table has no total. `bookEquityUsd`, the dust set, the price-gap count and the card all read live rows only.
- **Tests and targeted runs.** The sum-to-card and departed-key tests use hand-typed figures. Targeted runs were green:
  - vitest, 5 files: `holdings-supersession`, `key-exposure`, `OpenPositionsTable.departed`, `HoldingsTabPanel.exposure-agreement` and `portfolio-exposure`, 98 passed.
  - pytest: `test_okx_inverse_positions.py` and `test_price_rule.py`, 49 passed.

**Rulings respected, not reported.** CONTEXT, RESEARCH or the plans rule on each of these:

- the departed-newer-than-live reader supersession (routed to 295);
- the inactive-only departed row with no chip;
- departed keys leaving the charts on every day;
- OKX OPTION and MARGIN rows keeping today's path (RESEARCH A3);
- the toggle default staying on;
- the Scenario commit's `size_at_decision_usd` keeping departed rows.

**Necessity:** the rubric was read. No necessity finding reaches MEDIUM, so `necessity: 0`.

**Key concern:** one money branch, the FUTURES half of the OKX inverse fix, has no test arm. Deleting it would put exactly the coin-in-a-USD-column defect this phase exists to remove back into production with every gate green.

## Warnings

### WR-01: The FUTURES half of the OKX inverse branch has no test, so a regression to coin-as-USD cannot fail any gate (MEDIUM)

**File:** `analytics-service/services/positions.py:134` (also `:526-534`); tests in `analytics-service/tests/test_okx_inverse_positions.py`
**Issue:**

- **The branch.** `_OKX_DERIVATIVE_INST_TYPES = ("SWAP", "FUTURES")` gates the OKX inverse branch (`_normalize_ccxt_position`, lines 526-534). That branch is the only thing keeping ccxt's coin `notional` (`contracts × ctVal / markPx`) and coin `upl` out of `size_usd`, `value_usd` and `unrealized_pnl_usd` for a coin-margined position. FX-04 says such positions are "never as coin amounts in USD columns". The plan and the normalizer's docstring name SWAP and FUTURES together.
- **No coverage.** Every inverse fixture in the phase uses `instType: "SWAP"`: `INST`/`POS`, plus the short, blank-notional, unusable-mark, no-market and holdings-row arms. `grep FUTURES` over `test_okx_inverse_positions.py`, `test_allocator_positions.py` and `test_price_rule.py` returns nothing.
- **What a regression would look like.** Suppose an edit drops `"FUTURES"` from the tuple, or the instType test is narrowed to `== "SWAP"`. An OKX inverse futures position (for example `BTC-USD-251226`, which ccxt also parses as `inverse: True`) would then fall through to the generic path. With the CONTEXT P-3 fixture shape (2 contracts, `ctVal` 100, mark 100,000), it would store `value_usd` 0.002 instead of $200. Its `upl` in BTC would be stored as USD. Every test would stay green.
- **Why it matters.** This is the P-3 class the phase was opened to close, and it is silent. The figure flows into the card, the per-key table and the over-time series.
- **PROOF-01 has no neuter for it.** The 292-01 records (N1-A to N1-N) contain none for the FUTURES member. N1-M only widens the tuple toward OPTION and MARGIN.

The repo rule says a data-integrity gate must be able to fail. Today this half of the branch has no gate at all.

**Fix:** Add one arm through ccxt's real `parse_market` / `parse_position`, as the SWAP tracer does. Use a hand-typed inverse FUTURES instrument and position (`instType: "FUTURES"`, `instId: "BTC-USD-251226"`, `ctType: "inverse"`, `settleCcy: "BTC"`, `ctVal: "100"`, `expTime` set). Assert the same hand-typed oracles: 200 USD face, 0.002 BTC, `upl` × mark, unit `BTC`. Then record the neuter in the plan SUMMARY: drop `"FUTURES"` from the tuple, see the new arm go RED by name, then cp back, cmp and GREEN.

```python
FUT_INST = {**INST, "instType": "FUTURES", "instId": "BTC-USD-251226",
            "alias": "quarter", "expTime": "1798185600000"}
FUT_POS = {**POS, "instType": "FUTURES", "instId": "BTC-USD-251226"}

def test_inverse_futures_notional_is_usd_not_coin() -> None:
    markets, pos = parse_okx(FUT_INST, FUT_POS)
    out = _normalize_ccxt_position(pos, "okx", market=_market_of(markets, pos))
    assert out is not None
    assert out["size_usd"] == pytest.approx(200.0)   # 2 contracts x ctVal 100 USD
    assert out["size_base"] == pytest.approx(0.002)  # 2 x 100 / 100000
    assert out["unrealized_pnl"] == pytest.approx(22.2222, abs=1e-3)
    assert out["quantity_unit"] == "BTC"
```

---

_Reviewed: 2026-12-21T02:26:07Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_

## Fix round 1

**WR-01: fixed** in `99df21e5a` (`test(292): WR-01 an OKX inverse future is valued in USD, not coin`). Test-only change: `test_inverse_futures_notional_is_usd_not_coin` in `analytics-service/tests/test_okx_inverse_positions.py`, a hand-typed inverse FUTURES instrument and position (`BTC-USD-251226`) through ccxt's real `parse_market` / `parse_position`, asserting size_usd 200, size_base 0.002, unrealized P&L 22.2222 USD, unit BTC. No product code changed.

PROOF-01 (neuter: `"FUTURES"` removed from `_OKX_DERIVATIVE_INST_TYPES` in `analytics-service/services/positions.py`):

- RED: `FAILED tests/test_okx_inverse_positions.py::test_inverse_futures_notional_is_usd_not_coin` with `E       assert 0.002 == 200.0 ± 2.0e-04` (`1 failed, 15 deselected`)
- Restore: `cp` from backup, `cmp` printed `CMP_OK`
- GREEN: `16 passed, 1 warning`

Gates: `pytest tests/test_okx_inverse_positions.py` 16 passed; strict mypy over `services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py`: `Success: no issues found in 153 source files`.

## Re-review round 2

**Reviewed:** 2026-12-21. Scope: `git diff 45b43d8e7..HEAD -- . ':!.planning'`, which is the one new arm `test_inverse_futures_notional_is_usd_not_coin` in `analytics-service/tests/test_okx_inverse_positions.py` (`99df21e5a`). No product code changed.
**Verdict: WR-01 CLOSED. New findings at MEDIUM or above: 0** (critical 0, warning 0).

Each WR-01 requirement, checked:

- **It goes through ccxt's real parse path.** The arm calls the file's existing `parse_okx`, which runs `ccxt.okx().parse_market` and `parse_position` on deep copies of the hand-typed rows, then calls the real `_normalize_ccxt_position` with the market ccxt resolved. Measured on this worktree: ccxt parses the instrument as `type: future`, `inverse: True`, symbol `BTC/USD:BTC-261225`, and ccxt's own `notional` is `0.002` (coin). So the arm feeds the exact input the FUTURES member exists to correct.
- **It goes RED when `"FUTURES"` is dropped.** I re-measured this without touching source. At runtime I set `services.positions._OKX_DERIVATIVE_INST_TYPES = ("SWAP",)`, called the test function, and it raised `AssertionError` on the first assert. I then restored the tuple and it passed. The neutered path falls to the generic row, whose `size_usd` is ccxt's coin `notional` (0.002), and that matches the fixer's recorded `assert 0.002 == 200.0`. Narrowing the instType check to `== "SWAP"`, the other regression WR-01 named, takes the same path, so this arm catches it too.
- **Its oracles are independent.** `200.0`, `0.002`, `22.2222` and `"BTC"` are literals typed into the test, each with its arithmetic in a comment. None is computed by `positions.py` or by ccxt.
- **Suite:** `nice -n 10 .venv/bin/python -m pytest tests/test_okx_inverse_positions.py -q -p no:cacheprovider` printed `16 passed, 1 warning`.

The fix adds no new MEDIUM or above. It is test-only and reuses the existing helpers. It builds its fixtures as dict copies (`{**INST, ...}`), so it does not mutate the module-level `INST` / `POS` that other arms share.

_Re-reviewed: 2026-12-21_
_Reviewer: Claude (gsd-code-reviewer)_
