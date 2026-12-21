---
phase: 292
status: secured
threats_open: 0
audited_at_sha: 3b1819fdb
asvs_level: 2
block_on: high
---

# Phase 292 KEYHOLDINGS — security audit

Verdict: **SECURED**. 24 mitigate threats and 10 supply-chain (T-292-SC) rows closed; 3 accepted; 0 open at any severity. Plans 09 and 10 are not implemented (blocked on Phase 289's per-key terminal) and their threats (T-292-25..29) must be re-audited when they execute.

Audited by gsd-security-auditor over `git diff 9194cbb16..HEAD -- . ':!.planning'` (executed plans 01-08, 11, 12 and the WR-01 review fix). The per-threat evidence table is the auditor's report; the mitigations are cited by symbol in each plan's `<threat_model>` and SUMMARY.

## Accepted risks

| Threat | Risk | Basis |
|---|---|---|
| T-292-05 | Strategy-side OKX inverse snapshot rows change shape at the next poll. | Figure-neutral: the panel writer's `_LINEAR_USD_SYMBOL` still refuses inverse symbols. PROD held 0 such legs at plan time. Named in the PR-A text. |
| T-292-09 | A USDT or USDC depeg is invisible: the MT5 poll values both 1:1, as the derive does. | FX-05 accepted limit. Named in PR-B's CHANGELOG entry. |
| T-292-16 | A forged poll event could turn a key's exposure into `$0`. | Display only; `allocator.holdings.sync_completed` is denied to non-service callers (migration `20261014120100`). |

## Known limits recorded elsewhere (no threat id)

- The scenario commit's server AUM (`src/app/api/allocator/scenario/commit/route.ts`) still sums departed keys' rows, so `size_at_decision_usd` differs in basis from the live-only card. Recorded in 292-CONTEXT as a known limit: fixing it moves a SQL contract.
- A newer departed reading on the same account can supersede a live sibling's rows in the reader. Routed to Phase 295 (KEY-04).
