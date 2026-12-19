# Phase 268: ALLOCBOOK — an allocator's book is composed from honest inputs, and its stored history never shows a double count as measured - Context

**Gathered:** 2026-12-07
**Status:** Ready for planning

<domain>
## Phase Boundary

Four carried debts on the allocator book, nothing else:

- DEBT-01: the pre-fix OKX cash rows in `allocator_holdings` history (open profit counted twice, before the MARKSOURCE poll fix #1141 merged 2026-10-28T09:00Z) stop being presented as measured by every reader. The scenario-commit audit half is closed by a measured zero.
- DEBT-08: `read_writer_basis` and its compose-job caller tell an empty-but-present writer basis apart from an absent one; neither falls back quietly to the legacy roll.
- DEBT-09: the compose job reads departed and stitch-source BTC keys' interior unpriced days like counted keys.
- DEBT-13: `persist_allocator_holdings` loses `HOLDINGS_CONFLICT_TARGET_PRE_D10`, its 42P10 retry branch and their tests; the down-migration header says the writer is rolled back first.

TODOS entries this phase closes (delete in the ship PR, name in CHANGELOG): `167.2.1.1.1.1-OKX-DOUBLE-COUNT-BEYOND-REBUILD-WINDOW`, `167.1.2.2.1-WRITER-BASIS-EMPTY-READS-LEGACY`, `164.6.6.2.1-STITCH-DEPARTED-HOLE-SPLIT`, `170.4-HOLDINGS-UPSERT-FALLBACK`.

</domain>

<decisions>
## Implementation Decisions

### DEBT-01 path (founder ruling 2026-12-07, "Withhold (Recommended)")
- Keep every stored `allocator_holdings` row as it is. No PROD write, no correction, no deletion. — **Reversibility:** one-way — a rewrite of stored PROD rows cannot be undone from the product, and the stored payload carries no `cashBal` to correct from, so any correction would be an estimate.
- Readers stop presenting the pre-fix OKX cash rows as measured: they are left out of the venue weights and marked as a named gap until they age out of the reader's window. — **Reversibility:** costly — a user-facing chart contract (the Allocation-over-time series and its gap kinds).
- A test proves that no reader shows those rows as a measured level.
- The audit half records the measured zero: PROD holds 0 `match.decision_record` audit rows from OKX-holding allocators (5 rows total), so no scenario-commit audit size carries the double count. Recorded, no code change for it.

### Measured inputs (PROD, read-only, marker named PRODUCTION before each read, 2026-12-07)
- `allocator_holdings` OKX spot cash rows (USDT/USDC/USD) with `asof <= 2026-10-28`: 301 rows, 4 allocators, 4 keys, 2026-05-10..2026-10-28. 199 have a same-day OKX derivative row on the same key (the rows actually doubled). 4 rows are dated 2026-10-28, the fix's merge day, so the cutoff must be decided by the row's write instant, not by `asof` alone, or must take the whole fix day as pre-fix.
- Those rows' `raw_payload` keys are `asset`, `mark_price`, `total` only (no `cashBal`).
- `pg_indexes` on `allocator_holdings`: the five-column UNIQUE index (allocator_id, venue, symbol, asof, api_key_id) is present, no four-column unique index. DEBT-13's trigger is met.

### Readers known at discuss time (the research step re-measures the census)
- `getAllocationSeries` (`src/lib/portfolio-exposure.ts`) keeps cash in venue weights over a 730-day window: it shows the inflated OKX weight. This is the reader DEBT-01 changes.
- `getNetExposureSeries` already excludes cash (ROUTE-08): unaffected, but the test should pin that.
- Other history readers to check: `analytics-service/routers/match.py` (spot holding return series from daily marks), `analytics-service/services/equity_reconstruction.py`, `src/app/(dashboard)/compare/lib/holding-compare-adapter.ts`, the GDPR / audit-log exports.

### Decided autonomously
- [DEBT-08] Q: 'How is an empty-but-present writer basis treated?' → Selected: 'As absent for basis purposes at the three read sites (a basis whose day P&L is empty is not recorded as a basis): an all-empty stitched account then raises the existing writer_basis_absent_stitched; a non-stitched key on a basis venue with an empty basis raises a named non-blocking flag and a counts-only log instead of a silent legacy roll. A stitched account with SOME empty members keeps exactly the outcome it has today (research 2026-12-07: it is refused as blocking key_inputs_mismatch through writer_basis_mismatch); it is not softened' — internal compose-job behaviour plus one new payload flag token; the flag is not rendered by name in src/, so undoing it is local. (Amended after research, 2026-12-07: the first wording 'any member empty counts as absent' would have softened today's blocking refusal of a partial account.)
- [DEBT-08] Q: 'Is a plain absent (pre-D-06) basis on a non-stitched key flagged?' → Selected: 'No: an absent basis on a non-stitched key is the legacy row D-06 kept composing as before; SC-2's neither applies to the empty-but-present case and the stitched all-empty case. The SUMMARY says so' — scope statement, no code.
- [DEBT-01] Q: 'Which cutoff marks a pre-fix row?' → Selected: 'asof <= 2026-10-28 in one named constant. Measured 2026-12-07 (PROD, marker first): the OKX cash rows dated 2026-10-28 were written at about 04:09Z, before the fix merged at 09:00Z; the 2026-10-29 rows were written at about 04:04Z. The Railway deploy instant of #1141 is not measured (only current deployments are listed); the cutoff assumes it landed within the 19 hours between merge and the next poll, and the SUMMARY records that assumption' — one constant.
- [DEBT-01] Q: 'Does the latest-per-key read need a filter?' → Selected: 'No. Measured 2026-12-07: all 5 OKX keys have a poll after 2026-10-29, so no latest-per-key reader (Holdings table, exposure card cash, scenario-commit AUM, match AUM) can show a pre-fix row today' — measurement, no code.
- [DEBT-01] Q: 'Withhold the OKX cash row or the whole day?' → Selected: 'Planner's call guided by research (recommended: withhold the whole asof day for that allocator when a counted OKX cash row on or before the cutoff exists, with a closed gap kind and its own band title, so no misleading partial point is drawn); the widget must not print its zero-notional copy for a withheld-only series' — reader logic and copy, no stored data.
- [DEBT-08] Q: 'Does read_writer_basis itself change shape?' → Selected: 'Planner's call between returning a distinct empty marker and leaving the reader and teaching the caller; the test must fail first on today's code' — a pure function with three call sites.
- [DEBT-09] Q: 'Split or refuse departed and stitch-source keys with holes?' → Selected: 'Departed BTC keys are split at their holes exactly like counted keys (they are composed from flows_by_key like counted keys). A stitch-source BTC key that carries interior holes refuses the book with key_inputs_mismatch, because splitting a joined stitched series is far more invasive' — compose-job internals, no schema.
- [DEBT-13] Q: 'Order of the fallback removal?' → Selected: 'Remove the constant, the 42P10 branch and the fallback-only tests in one change with the rollback header edit. test_persist_holdings_conflict_target.py is trimmed, not deleted: its non-fallback tests (the migration-index pin among them) stay, and a test that a 42P10 now propagates after exactly one call is the red test. The applied migration 20261011120000 is never edited; only the down/ header changes' — the trigger was measured on PROD today.

### Claude's Discretion
- How the withheld rows appear in the Allocation-over-time series (a named gap kind on those days, or dropping only the OKX cash contribution and naming it), as long as no withheld row enters a weight and the gap is named. Copy, if any, follows DESIGN.md.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `isCashHolding` (`src/lib/closed-sets.ts`) is the shared cash predicate.
- `AsofGap` / gap marking in `src/lib/portfolio-exposure.ts` already marks skipped zero-gross days.
- `read_native_key_inputs` (`analytics-service/services/allocator_equity_compose.py`) and the counted-key branch in `run_derive_allocator_equity_job` (`analytics-service/services/job_worker.py`, the `ki_rows` loop) show how unpriced days and segment terminals are read.

### Established Patterns
- Compose degradations are closed `DegradeReason` tokens plus counts-only logs (no ids, no USD in logs).
- Every gate goes RED first on pre-fix code or a neutered copy (PROOF-01, V-2), restored by `cp` back and `cmp`.

### Integration Points
- `persist_allocator_holdings` in `analytics-service/services/allocator_positions.py`; `supabase/migrations/down/20261011120000-rollback.sql` header.
- Stitch basis join in the same job (`stitched_writer_basis`, `absent_stitched_accounts`).

</code_context>

<specifics>
## Specific Ideas

- Analytics changes run strict mypy as in CI. OKX-touching work also reads the OKX API docs (account balance `eq` vs `cashBal`, `upl`).
- No migration is expected. If one appears, V-3 applies.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope

</deferred>
