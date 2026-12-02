# Phase 263: OKXREACHEDGES - Context

**Gathered:** 2026-12-01
**Status:** Ready for planning
**Source:** ROADMAP `### Phase 263`, Phase 262's CONTEXT (D-05, D-06), VERIFICATION (deferred items 1-4), `262-02-SUMMARY.md` (routed limits), `262-REVIEW-FIX.md` (the sparse first-mark limit), the `okx-headline-drop` debug note, and PROD reads taken 2026-12-01 under the PRODUCTION marker (read only). Public repo: no ids, amounts or account numbers here; ordinals, percentages and dates only.

<domain>
## Phase Boundary

The four limits Phase 262 OKXREACHGUARD routed, each fixed or measured and ruled:

1. **Per-key rows (SC-1, a PROD data repair, no code).** The founder's OKX account has 4 keys, each in its own allocator book. Each key's key-mode `csv_daily_returns` rows on 2026-08-02..08-19 still hold the funding-only values the nightly overwrite left (window -0.0913%).
2. **The stitched OKX composite member (SC-2, code).** `_reconstruct_ccxt_member` passes no realized reach to `combine_realized_and_funding`, so an OKX member would be rebuilt from funding-only days before the bills reach, and the composite persist deletes every stored row outside the new payload.
3. **The sparse first mark (SC-3, code).** On OKX, with no bill or funding record on the reach day and no input before the first mark, the first mark's stored row is still deleted. Deadline about 2027-01-27.
4. **Mark refusals on Deribit, sFOX and MT5 (SC-4, measure, then code for any confirmed loss).**

Out of scope: the Feb..Jun 2026 key-versus-strategy base difference (booked as its own follow-up phase, see Deferred); Phase 261's shapes; Phase 259's archive read; Bybit and Binance behaviour (262 measured them).
</domain>

<decisions>
## Implementation Decisions

### SC-1 — per-key rows (founder decision, relayed by the coordinator 2026-12-01)
- **Verbatim coordinator answer:** "SC-1: take option A, rows and USD segment both. That matches the founder's 262 ruling "Rows and chart line (Recommended)", applied to the same account and values. Send me the exact write plan before you run it. After the write, recompute through the product path and report before and after per book."
- Option A as offered: write Phase 262's founder-approved restore table (the 18 values the three OKX strategies hold bit-identically on 2026-08-02..08-19 since 2026-11-28 18:23Z) into all 72 key-mode rows (4 keys x 18 days), and the same 18 points into each key's USD unit segment in its `allocator_equity_derived` `key_inputs:<key>` payload, in ONE guarded transaction with 262's guards: marker query first and inside the block, clock outside 00:00-01:45 UTC, in-flight compute-job check for the 4 keys and their books, exact `float8send` before-capture and match (never default float text; 262's first attempt failed on 15-digit text), ROW_COUNT and post-update bit-equality checks, a rollback file, `updated_at` stamped. 08-20..08-26 stay 0. Then recompute each of the 4 allocator books through the product path, and report before and after per book.
- **Reversibility:** costly. It is a PROD data write; the rollback file restores the captured bytes.
- The exact write plan (SQL, guards, expected counts, rollback) goes to the coordinator BEFORE it runs, and runs only after the coordinator's go. Proof before PROD: the kit runs on a throwaway lane (`scripts/pg-lane/run.sh`), positive run, rollback, and each refusal variant neutered (RED), restored from a byte backup (`cp`, `cmp`), GREEN.
- Evidence for "same values": within the window the 4 keys' stored values equal each other within 4e-9 a day and equal the strategies' pre-restore funding-only values (window -0.0913% everywhere, so the same base); on Sep..Nov the three strategy keys' key rows equal their strategy rows exactly.
- Durability check after the next nightly derive (after 01:45 UTC): the 72 rows and 72 segment points still hold the values.

### SC-2 — the OKX composite member
- **Bound and preserve.** The OKX member's `combine_realized_and_funding` call passes `realized_reach_start=_okx_bills_reach_day(_now_utc)` (the same helper and expression the single-key derive uses), so no member day before the bills reach is built from funding alone. AND the composite persist (`run_stitch_composite_job`, the upsert plus `_reconcile_full_delete` plus the in-span gap deletes) deletes no stored composite row dated before that reach when an OKX member is present: stored history older than the reach is kept, exactly as 262 keeps a single-key strategy's pre-reach rows.
- Rejected: bound only (turns "fabricated" into "deleted" because the stitch owns its series wholesale); degrade the OKX member (a member older than 93 days would degrade on every derive, and a degraded member's days still leave the composite).
- Trade-off, stated: on a composite with an OKX member, a stored row older than the reach that a shrunk member window would otherwise remove (the F5(a) case) stays. Accepted: the reach makes those days unreadable, so keeping beats deleting.
- The test drives the real stitch persist, with the real combine, an OKX member whose funding reaches before the reach, and a stored composite row before the reach; it asserts that row survives unchanged and no payload day before the reach is funding-only. RED on the 262 code.
- PROD has no OKX composite member (re-measured 2026-12-01: every `strategy_keys` member is Deribit), so nothing on PROD changes when this ships.

### SC-3 — the sparse first mark
- The starting design is 262-REVIEW-FIX's candidate: on OKX the bills walk saw the reach day, so a reach day with no bill and no funding record is a known zero realized day, and the input can carry it so the first mark keeps a base and its stored row is not named in the delete span. The researcher confirms it against the GC1-01 leading-edge rule and may replace it with a narrower rule if this one breaks an existing arm.
- Must stay green: `TestNightlyFirstMarkRow`, `TestMarkedDeriveKeepsTheFirstMarkRow`, and `test_nav_marks_derive_apply.py::test_a_stale_realized_row_inside_the_marked_span_is_deleted` (the gap-row deletion). The new arm is RED on the 262 code.

### SC-4 — mark refusals on Deribit, sFOX and MT5
- Measure first, per venue: a table of every refusal (return before the mark write) between that venue's equity or NAV read and its mark write, each marked reachable or not, and whether the loss is real (a past day cannot be re-marked from a live balance; read each venue's API docs for whether a past day's balance can be re-read).
- Any confirmed loss is fixed the way 262 plan 03 fixed the ccxt venues: write the mark right after the equity read succeeds, once per derive, the tail write skipped when the early one ran. One driven test per reachable refusal site, RED on the 262 code.
- A venue with no confirmed loss gets its measured verdict recorded in the SUMMARY and VERIFICATION, with the evidence.

### Planning decisions (orchestrator, 2026-12-01, after research and plan check)
- **SC-4 MT5 clock gate.** A MAPPED MT5 server whose clock does not match its rule refuses "before any write" (155.1 D-01; Phase 217 overrode it for unmapped servers only), so that night's mark is lost after a good equity read. Asked of the founder through the coordinator on 2026-12-01 with recommendation (A) "keep refusing before any write; record the verdict". **Founder ruling 2026-12-01 (in chat, relayed by the coordinator), verbatim choice: "Keep refusing (Recommended)".** 155.1 D-01 stands: a mapped-server clock mismatch refuses before any write, and that night's mark is lost as an accepted cost. No write moves above the gate.
- **SC-4 same-day retry.** The writer's already-stored-mark check (today OKX only) widens to Deribit and MT5, since the early write creates the same same-day retry case there (and to sFOX with its early write, per the CORRECTED sFOX bullet below).
- **SC-4 sFOX.** No code if the measurement holds: the historical balance endpoint is already crawled, so a skipped mark is recoverable. A PROD sFOX mark gap that coincides with a post-read refusal stops the plan and re-opens the verdict.
- ⛔ **CORRECTED 2026-12-01 (orchestrator, after the plan revision measured it): the sFOX bullet above is wrong, kept as lineage.** "Recoverable" is true of the venue's data, not of the product: nothing re-marks a missed day, and `apply_marks` with a missing sFOX mark returns that day in `mark_gap_days` (one observation lost, cumulative exact), the same loss as Deribit and MT5. So sFOX is a confirmed loss wherever a refusal sits after its equity read, and SC-4's rule applies: an early sFOX mark write with one driven arm per reachable post-read refusal, in its own plan after the MT5 plan.
- **SC-3 coverage.** The founder's OKX accounts are on the switched path (the 256 BTC switch), so the sparse-first-mark fix must be shown to cover the switched derive too: a driven probe arm on the switched path decides it, and the fix extends there if the probe is RED. The composite member's sparse case stays a known limit with trigger "the first OKX composite member".
- **Residual limits** with a trigger (the composite sparse case; the composite headline reading the in-memory series while preserved pre-reach rows sit outside it) are booked in `TODOS.md` in the code PR, MEDIUM, with the trigger.

### Shipping
- One code PR for SC-2, SC-3 and SC-4 (all analytics-service, no migration). SC-1 is a PROD write with no repo change; it can run as soon as its kit is proven and the coordinator says go, independent of the code PR.
- PROOF-01 for every gate: RED on pre-fix code or a neutered copy, restored from a byte backup (`cp` back, `cmp` silent), GREEN, recorded verbatim in the SUMMARY.

### Decided autonomously
- [Tests] Q: "Where do the new tests go?" -> Selected: "New test files per success criterion; a private copy of a shared harness is allowed, editing a shared harness is not (262's rule)" — test layout is local and cheap to move.
- [SC-4] Q: "Fix shape for a confirmed loss?" -> Selected: "262 plan 03's early-write pattern" — internal code shape, no schema or contract.
- [SC-2] Q: "Bound and preserve, bound only, or degrade?" -> Selected: "Bound and preserve" — no PROD OKX composite exists, so the choice changes no stored data and can be revised before the first one.
- [Shipping] Q: "One code PR or several?" -> Selected: "One code PR" — no migration, no URGENT part.

### Claude's Discretion
- Plan split, wave order and harness reuse.
</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `_okx_bills_reach_day(now_utc)` in `analytics-service/services/job_worker.py` (262).
- 262's early mark write: `_write_nav_mark_for_this_derive` and the `_nav_mark_written_early` flag in `job_worker.py`.
- Harnesses: `tests/test_okx_reach_guard.py`, `tests/test_nav_mark_before_refusal.py`, `tests/test_nav_marks_derive_apply.py` (`StrategyDb`, `derive_ccxt_strategy`).
- The throwaway SQL lane `scripts/pg-lane/run.sh` for the SC-1 kit proof.

### Established Patterns
- `_reconstruct_ccxt_member` reads realized through `fetch_all_trades`, which on OKX is the 93-day bills walk, and funding through `fetch_funding_okx` (reaches further back): the same mismatch 262 fixed for single keys.
- `run_stitch_composite_job` upserts the payload, then deletes every row outside its first..last day and every in-span day it does not carry.
- Key-mode unit segments live in `allocator_equity_derived` (`kind = 'key_inputs:<key>'`, `payload.unit_segments.segments[].returns`), strategy-mode ones in `strategy_analytics.unit_segments`.

### Integration Points
- SC-1's recompute: the product path that recomputes an allocator book from its key-mode rows (the researcher names it).
</code_context>

<specifics>
## PROD reading, 2026-12-01 (marker named PRODUCTION; read only)

| key (ordinal) | in a strategy | 08-02..08-19 rows | window | 08-20..08-26 rows at 0 |
|---|---|---|---|---|
| 1 | yes | 18 | -0.0913% | 7 |
| 2 | yes | 18 | -0.0913% | 7 |
| 3 | yes | 18 | -0.0913% | 7 |
| 4 | no | 18 | -0.0913% | 7 |

The three strategies hold 262's restore table on the same days (window -2.2756%, 08-03 -3.77%), bit-identical on all three.
</specifics>

<deferred>
## Deferred Ideas

- **Feb..Jun 2026 key-versus-strategy base difference.** On two of the keys the key-mode rows on Feb..Jun are about 1.95x the matching strategy rows (April: key -4.15% against strategy -2.17%); Sep..Nov they are equal. Confirmed by the coordinator 2026-12-01 as its own follow-up phase, booked with `/gsd-phase add`; the founder decides when it starts.
</deferred>

---

*Phase: 263-okxreachedges*
*Context gathered: 2026-12-01*
