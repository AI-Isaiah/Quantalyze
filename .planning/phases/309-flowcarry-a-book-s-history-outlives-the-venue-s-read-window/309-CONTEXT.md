# Phase 309: FLOWCARRY — a book's history outlives the venue's read window - Context

**Gathered:** 2026-12-23
**Status:** Ready for execution

<domain>
## Phase Boundary

Three PRs, in this order. PR A: the Bybit write floor, the flow carry, the OKX carve-out and the empty combine. PR B: the Binance anchor, its futures wallet and the composite floor. PR D: the `bridge_outcomes` migration, alone. The logging items and the TypeScript items of the same re-measurement (its PR C and PR E items in the brief: `270-DEFER-TRACE`, `273-SEEDHOLD-CLEAR-FAILURE-CODE`, `272-ARCHIVE-KEY-REFUSAL-RESIDUALS`, the enqueue helper, `196-PDF-ROUTE-RETRY-CLASSES-01`, `166.4.1-SERIES-CURVE-DATETIME`) stay booked and are not in this phase.

No MT5 figure moves, so nothing here is held by the P-12 freeze. Deadline: PR A is live before 2027-01-22.
</domain>

<decisions>
## Implementation Decisions

### Measured on PROD, 2026-12-22 23:34Z (read-only, marker query first)
- 0 Binance keys, 5 OKX, 5 Bybit (one connected).
- The connected Bybit key has rows from 2026-01-23 and one strategy, so both derive modes meet the edge. Its five stored flows start on 2026-01-22.
- Every OKX `key_inputs.flows` is empty. Marks start 2026-10-26 on every OKX and Bybit key.
- No OKX or Bybit key states a `tiny_base_days` or non-empty `dropped_day_pnl`.
- The nightly fan-out enqueues a key-mode derive for every active, connected key, strategy-linked or not. So every key a strategy uses has a `key_inputs` row.

### Decisions (the phase agent's, from the brief)
- **D-01 One floor per venue.** The write floor is the first UTC day the derive reads whole: the OKX archive floor, Binance's income walk day, and for Bybit the day after the wall-clock start of the 365-day walk. Rows and flows share it: a day at or after it is the venue's, a day before it is the stored book's. A frozen return row and the flow it was derived from must stay a pair.
- **D-02 The OKX marks carve-out is dropped.** Phase 264 let a marks-owned day older than the floor be rewritten, and Phase 262 let a stale row there be deleted. Both need the flows of that day, which the venue no longer serves. Such a row was written and reconciled on every night it was inside the window, so nothing is lost by freezing it. This reverses two pinned arms; both are rewritten to the new rule.
- **D-03 The carry is keyed on the flow's OWN day.** `apply_marks` rule 10 counts a flow made before a mark's read on the day before. At the floor that moved copy sits below the floor while the venue still serves the original, so a carry keyed on the stored day would count it twice. Each moved pair is therefore stored with `placed_from`, the day the venue dates the flow, and all its entries are carried together or not at all.
- **D-04 Stored wins below the floor, the venue wins from it on.** On the day before the floor the venue serves part of a day; the stored row holds all of it. Never a mix of the two for one day.
- **D-05 Carried flows reach the stored row and `apply_marks`, never the combine.** In the combine an old flow would open the series on its own day.
- **D-06 Strategy mode reads the same key row.** A mark after unmarked nights is measured from the mark before them, so its base needs a flow that may already be below the floor.
- **D-07 A flow before the key's first stored day is not carried,** except the opening deposit on the day before it. The compose blocks a book on a flow outside the return window. Today such a flow drops out by itself when it ages; carried, it would block the book for ever.
- **D-09 The first mark's row survives its base ageing out (review round 1, both reviewers).** Once nothing in the read precedes the first mark, that day has no return. It is deleted only on a true leading edge, where the store holds no row on or before the floor. The short exit for fewer than two returns follows the same rule and the same floor.
- **D-10 A flow after the last mark is stored apart, as `held_out_flows`.** It is in no level until a later mark. If marks stop for longer than the window, the venue no longer serves it when they resume, and the first new mark would have booked the deposit as a return. A flow from the first mark on that D-07 keeps out of `flows` is stored there too (round 2): the compose must not see it, and the base of the key's first return needs it.
- **D-08 Phase 271 is untouched.** The founder's small OKX funding-to-trading transfer is read from the venue every night until it is about three months old, so nights 1-7 and night 8 still compare the two endpoints' own amounts. After that the last amount the venue served is carried. If 271 finds the constant false, its fix must land before the transfer ages out, or the carried amount keeps the old unit.

### PR B decisions (the phase agent's, from review)
- **D-11 A failed futures read is an error, whatever its code.** `-2015` also answers a temporary ban, and `enableFutures` is the permission to trade, which every accepted key lacks, so nothing tells "no futures wallet" from "could not read it".
- **D-12 A Binance derive without its BTC close or euro rate stops before the combine and names the key.** Bybit freezes the days before its first mark and may go on; Binance has no such freeze.
- **D-13 A composite keeps aged-out rows inside its member's own window only.** A stored row does not name its key, so a departed member's rows inside a remaining window stay; booked as `309-COMPOSITE-REMOVED-MEMBER-ROWS`.

### Known limits, recorded and not fixed
- A tiny-base day is judged against the previous 30 days. At the window's edge those days are not read, so a day left out before can be measured, and its stated P&L leaves the row. No PROD key has such a day. Booked as `[309-TINY-BASE-AT-THE-READ-EDGE]`.
</decisions>

<canonical_refs>
## Canonical References
- `analytics-service/services/job_worker.py`: `run_derive_broker_dailies_job` (floor block, marks apply seam, key-mode epilogue), `run_stitch_composite_job`.
- `analytics-service/services/nav_marks_apply.py` rules 5, 9 and 10; `services/allocator_equity_derive.py::replay_key_equity`.
- Phase 271 `271-CONTEXT.md`: how the transfer amount verdict is read from `key_inputs.flows`.
</canonical_refs>

<deferred>
## Still open on 2026-12-24
All plans are merged. These follow-ons are built on local branches or waiting for a decision, and none is on main.
- **Days between two keys of a composite.** They count as 0% returns today. Built so that they are no returns; the founder decides, because it changes which days count in a figure.
- **Exchange products we do not count.** Built: a key whose trades include them is named. Held until the MT5 freeze (P-12) ends.
- **The status of a transfer.** Built: a cancelled, failed or still pending transfer is no flow. Waits for the founder.
- **An outcome whose day has no data.** Not built. The founder decides which nearby day may stand in.
- **The first nightly run of the new outcome function,** 2026-12-25 at 03:00Z, is read by the coordinator.
</deferred>
