# Phase 291 deferred items

## From plan 291-05 (found 2026-12-21)

- **The `toFixed` census is RED on the phase branch at `e63032a6b`.** `npx vitest run src/__tests__/display-sign-single-source.test.ts` fails arm R6: `src/lib/dollar-validation.ts  R6: 3 found, pinned 1 (a new instance: move the pin and re-read the sites)`. The file was last changed by plan 291-03 (`6413f1da6`, `0d8e62c9e`); plan 291-05 touches neither it nor the test. The pin lives under `"src/lib/dollar-validation.ts"` in that test. CI's vitest shards will be red until the pin moves (with a re-read of the new call sites), so it needs an owner before PR-A ships.

## From plan 291-09 (found 2026-12-22)

- **A departed Bybit key that is unpriced for want of an ECB fixing is still told "no BTC close".** In `job_worker.py` the `_btc_close_unpriced or _eur_rate_unpriced` arm stamps `anchor_null_reason: "native_unpriced"` and its own comment says that `key_inputs` row carries no native fields, so it has no `native_unit`. `unavailableSentence` reads an absent unit as BTC (UI-SPEC census row 5), so for the euro-leg case the departed card names the wrong price input. Read from the code, not reproduced. The plan 09 EUR arm covers a EUR-denominated MT5 key, whose row does carry `native_unit`. The fix needs the writer to record which input was missing (or a UI-SPEC change), so it belongs with the Bybit derive of plan 291-06, not with this TS copy plan.
