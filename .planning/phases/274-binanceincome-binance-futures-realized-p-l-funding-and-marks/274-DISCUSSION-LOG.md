# Phase 274: BINANCEINCOME - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-07
**Phase:** 274-binanceincome
**Areas discussed:** none asked (every question classified reversible technical; the run is a background phase agent with no founder channel)

## Decided autonomously

[auto] [Method names] — Q: "Which spelling replaces the mixed names?" → Selected: "snake_case (fapiprivate_get_income, fapipublic_get_premiumindex)" (reversible technical — decided autonomously: a rename)
[auto] [Contract test] — Q: "How is 'every implicit ccxt call exists' checked?" → Selected: "AST scan of service and tests, hasattr on real ccxt.async_support classes, planted-name proof" (reversible technical — decided autonomously: a test file)
[auto] [Contract test] — Q: "Which ccxt version?" → Selected: "installed, asserted equal to the requirements.txt pin" (reversible technical — decided autonomously: a test assertion)
[auto] [Realized P&L window] — Q: "Window when since_ms is None?" → Selected: "walk forward from Binance's three-month retention start, paginated like fetch_funding_binance, ceiling raises" (reversible technical — decided autonomously: internal read logic; alternative considered: name fix only, rejected because the derive would get 7 days and at most 1000 rows)
[auto] [Realized P&L window] — Q: "Days older than retention?" → Selected: "never written as zero; existing coverage/terminus machinery, else null; a new user-facing rule stops the phase for the founder" (reversible technical — decided autonomously: follows the standing never-invent rule)
[auto] [Funding window] — Q: "Same window fix for funding?" → Selected: "yes when since_ms is None" (reversible technical — decided autonomously: internal read logic)
[auto] [Fallback] — Q: "Keep the BTC spot fallback?" → Selected: "unchanged (LATENT-01)" (reversible technical — decided autonomously: no change)
[auto] [Marks] — Q: "fetch_mark_prices has no production caller: fix or delete?" → Selected: "fix the name, parse list and object shapes" (reversible technical — decided autonomously: a rename in one function)
[auto] [PROD reading] — Q: "SC-1/SC-5 with 0 Binance keys?" → Selected: "record before and after readings, say plainly nothing moved" (reversible technical — decided autonomously: a recorded reading)
[auto] [Proof] — Q: "PROOF-01?" → Selected: "RED on pre-fix or neutered copy, cp-restore + cmp, GREEN, recorded verbatim" (reversible technical — decided autonomously: test procedure)

## Claude's Discretion

Plan split, file and helper names.

## Deferred Ideas

Deleting fetch_mark_prices; LATENT-01's wallet-collateral and income-fallback-flag halves.
