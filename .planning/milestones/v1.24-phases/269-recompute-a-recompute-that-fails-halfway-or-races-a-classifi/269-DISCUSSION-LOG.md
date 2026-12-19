# Phase 269: RECOMPUTE - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-09
**Phase:** 269-recompute
**Areas discussed:** DEBT-10 restore scope, DEBT-10 snapshot storage, DEBT-12 mechanism

Run by a phase agent with no channel to the founder. Hard-to-reverse questions were answered with the agent's recommendation under the roadmap's plan-time delegation; none was a founder ruling.

---

## DEBT-10 — restore scope

| Option | Description | Selected |
|--------|-------------|----------|
| Widen the existing D-15 guard only | Restore on protected marked refreshes, both the terminal stamps and the F3 abort path | ✓ |
| Restore on every hop-2 failure | Would also act on the loud path, where the row is un-published anyway | |
| Snapshot every hop-1 write incl. dailies | Adds `csv_daily_returns`, `allocator_equity_derived`; key-level shared data, beyond the requirement's enumeration | |

**Choice:** guard-only, the three enumerated items. **Notes:** dailies boundary surfaced to the founder in the handback.

---

## DEBT-10 — snapshot storage

| Option | Description | Selected |
|--------|-------------|----------|
| Chain-edge job metadata | Same route `publish_status` already rides; no migration | ✓ (preferred, if research confirms) |
| Service-role side table | Migration under V-3; one-way once applied | fallback |
| Revisit atomicity with the founder | The requirement's escape hatch | not tripped: PROD max 18 KB per series, flags under 1 KB |

---

## DEBT-12 — mechanism

| Option | Description | Selected |
|--------|-------------|----------|
| Distinct idempotency key | Measured: the dedupe ignores the key, so it needs a queue migration anyway | |
| Supersede arm in the queue | Changes the global dedupe invariant | only if measurement requires |
| Worker compare-and-set atomic with the terminal write, plus a guaranteed follow-on | Leaves the queue invariant untouched | ✓ (recommended; final choice at plan time) |

---

## Decided autonomously

[auto] [DEBT-10] — Q: "Which test layer proves the restore?" → Selected: "analytics-service pytest: protected hop-2 failure, abort path, hop-1 retry" (reversible technical — decided autonomously: test files are cheap to change)
[auto] [DEBT-12] — Q: "Which test layer proves the fill?" → Selected: "vitest route test plus a mid-compute worker/integration test; SQL arm only if SQL is added" (reversible technical — decided autonomously: test files are cheap to change)
[auto] [PROOF-01] — Q: "How is each gate shown able to fail?" → Selected: "neuter on a byte backup, RED, cp back, cmp, GREEN, verbatim in SUMMARY" (reversible technical — decided autonomously: process only)
[auto] [Plan split] — Q: "How are plans split?" → Selected: "one plan per requirement in one wave, plus a closing V-4 and gate plan" (reversible technical — decided autonomously: plans are reshaped freely before execution)

## Claude's Discretion

Helper names, metadata keys, log lines; reuse of the existing hop-1 entry read.

## Deferred Ideas

Case 2 refusal; 161.1-D6.
