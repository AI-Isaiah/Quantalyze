# Phase 271 BALCHG — Discussion Log

**Date:** 2026-12-21
**Mode:** autonomous (`/gsd-autonomous --only 271`), run by a phase agent with no channel to the founder. Questions that need the founder took the recommended default, recorded as assumptions A1-A3 in `271-CONTEXT.md`.

## Measured before any question

The discuss step first measured whether a transfer bill exists in the 93-day reach (PROD via the Supabase MCP after the marker query, Railway logs via RailQL). None does on any of the five OKX keys as of the 2026-12-21 00:40Z nightly. The readings are in `271-CONTEXT.md` under "Measured at discuss time".

## Grey areas and the defaults taken

| # | Question | Default taken | Why |
|---|---|---|---|
| A1 | Which transfer should the founder make? | One small BTC transfer, funding to trading, on the account the four funded keys reach; note the exact amount and UTC time | Only a non-stable coin row reads the constant, and only the switch coin (BTC) avoids a permanent `okx_transfer_non_usd` refusal |
| A2 | Ship a read-only probe script now? | No | The nightly derive already reads both endpoints, and `key_inputs.flows` on night 1-7 against night 8+ is the readout. A probe would be speculative code |
| A3 | Enqueue a fresh derive to re-read? | No | An enqueue is a PROD write. The nightly is the read-only path |

## Stop point

Plan-phase and execute-phase were not run. The only remaining task is waiting for the founder's transfer, and a plan written now would be a plan with no SUMMARY. VROB-05 stays unticked.
