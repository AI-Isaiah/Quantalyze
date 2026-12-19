---
phase: 285-upkeep-the-held-lint-and-rate-limit-upgrades-ship-or-stay-he
reviewed: 2026-12-09
round: 1
diff_base: 417a270bc
head: 0f464eba5
status: issues_found
findings:
  critical: 0
  warning: 6
  info: 14
---

# Phase 285: Code Review (round 1)

The review ran in three slices:

| Slice | Reviewer | File | Result |
|---|---|---|---|
| LINT-01 (28 React files) | gsd-code-reviewer | `285-REVIEW-lint.md` | 0 critical, 3 warning, 7 info |
| UPKP-03 and UPKP-04 | gsd-code-reviewer | `285-REVIEW-rl.md` | 0 critical, 3 warning, 5 info |
| Whole diff | silent-failure-hunter | this file, below | 0 at MEDIUM or above, 2 LOW |

## Disposition

A user-facing or data-integrity MEDIUM triggers a fixer round, and that round fixes every MEDIUM. Two findings qualify:

- lint WR-01: ConnectKeyStep focus.
- rl WR-02: the reset filter used by the GDPR export refund.

The fixer round therefore covers lint WR-01, WR-02 and WR-03, and rl WR-01 and WR-02.

rl WR-03 is a post-deploy measurement, not a code fix. The orchestrator runs it at ship: one rate-limited PROD route plus a Sentry check after the PR-B deploy.

LOW and INFO findings are recorded here only, per repo policy.

## Silent-failure hunter (LOW only)

- **L1.** ConnectKeyStep: "Stop waiting" gives no acknowledgement after a field is edited mid-wait. This has the same root as lint WR-01, so that fix covers it.
- **L2.** EquityChart: on a standalone mount, the stale-stamp clock is frozen at mount time. It has no live caller (lint IN-03).

Verified clean:

- The compliance gates are still fail-closed.
- The limiter's fail-open behaviour is unchanged: `timeout` is the only fail-open reason.
- All eight fetch-in-effect loaders.

Pre-existing gaps outside the diff were listed: the MatchQueueIndex kill-switch POSTs, the StrategyForm categories read, and ComputeJobsTable's `loadMore` offset. Phase 285 introduced none of them, and none is booked.
