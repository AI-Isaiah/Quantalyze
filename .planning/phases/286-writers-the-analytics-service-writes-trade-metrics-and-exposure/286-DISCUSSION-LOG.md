# Phase 286: WRITERS - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-14
**Phase:** 286-writers
**Areas discussed:** Writer placement and scope, ordering and failure, stored value shape, backfill

---

## Writer placement and scope

| Option | Description | Selected |
|--------|-------------|----------|
| Inside `run_csv_strategy_analytics` success path, single-key API strategies with fills | Reuses the retained helpers, no trades-based scalar compute returns | ✓ (recommended, accepted by the phase agent) |
| Also the composite write in `job_worker.py` | Needs a per-member fill merge | |
| A separate job kind | New enqueue surface beside the dark-path gate | |

**Notes:** PROD 2026-12-14: all 4 strategies holding fills or snapshots are single-key and unshared.

## Ordering and failure

| Option | Description | Selected |
|--------|-------------|----------|
| Failure leaves NULL / no series for that compute, with a flag | The panel shows its reason line, never figures older than the scalars beside it | ✓ |
| Failure keeps the last good figures, with a flag | Panel keeps figures; no stale line exists in the 283 UI | |

**User's choice:** "Store nothing (Recommended)" (founder, 2026-12-14)

## Stored value shape

| Option | Description | Selected |
|--------|-------------|----------|
| Turnover denominator: gross-exposure proxy always; fix the 283 copy to name it | Keeps C-0221 / H-0636 | ✓ |
| Turnover denominator: `api_keys.account_balance_usdt` | Matches "percent of NAV" copy; one current number, not a daily NAV; reopens C-0221 for any reader of both series | |
| Proxy always, 283 copy unchanged | Copy says "account balance was unavailable", which is false | |

**User's choice:** "Proxy + fix wording (Recommended)" (founder, 2026-12-14)

## Claude's Discretion

- Plan split and wave layout; helper location.

## Deferred Ideas

- Composite writers; signed-in non-allocator dollar reads (v1.25).

## Decided autonomously

[auto] [Tests] — Q: "How are the writers proven?" → Selected: "pytest arms per record class, RED first per PROOF-01, plus mypy strict" (reversible technical — decided autonomously: test-only)
[auto] [Flags] — Q: "Flag naming" → Selected: "reuse the existing TypedDict keys, add only what is missing" (reversible technical — decided autonomously: internal names)
[auto] [Ordering] — Q: "Series before or after the scalar flip?" → Selected: "before, column outputs in the flip payload" (reversible technical — decided autonomously: code order inside one function)
