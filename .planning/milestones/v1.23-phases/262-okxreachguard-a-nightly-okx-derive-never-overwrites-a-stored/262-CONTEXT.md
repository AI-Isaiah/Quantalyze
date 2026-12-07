# Phase 262: OKXREACHGUARD - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning
**Source:** the diagnosed debug session `.planning/debug/okx-headline-drop.md` (copied into this branch), the founder ruling below, and a HEAD re-measure of every code premise on 2026-11-28 at `origin/main` `278cafac3`.

<domain>
## Phase Boundary

Three defects in the OKX strategy derive, all found by the `okx-headline-drop` debug session:

1. **The nightly overwrite (URGENT, ships first as its own small PR).** `combine_realized_and_funding`'s D-02 guard drops funding older than the realized fetch's reach only when the caller passes `realized_reach_start`, and no production caller passes it. OKX funding reaches further back than the 93-day bills walk, so each nightly derive rebuilds the days before the bills reach from funding alone, and the authoritative reconcile overwrites the realized rows earlier derives stored there.
2. **The restore** of 2026-08-02..2026-08-26 on the founder's three OKX strategies, with the 2026-08-19 transfer booked as a flow.
3. **The lost mark**: a refused derive throws away a good equity read, so that day's NAV mark is lost for good; and `data_quality_flags.mark_gap_days` is shown to nobody.

Out of scope: the five Phase 261 UNITSWITCHEDGES shapes (R3-02, R3-04, R3-05, R3-07, SF3-01); Bybit and Binance behaviour (measured below: no change needed); the Phase 259 archive read itself.
</domain>

<decisions>
## Implementation Decisions

### Founder ruling (verbatim)
- **2026-11-28, AskUserQuestion, verbatim choice: "Urgent phase now (Recommended)".** The scope as offered to the founder:
  - (1) Stop the nightly overwrite: the guard at the 3 call sites plus a test proving that a stored realized row older than the bills reach survives a derive.
  - (2) Restore 2–26 Aug from the stored daily P&L or the Phase 259 archive, with the 19 Aug transfer booked as a transfer.
  - (3) Save the balance reading before a refusal, and show the gap days to viewers.
- Ship (1) FIRST as its own small PR, to stop the bleeding; (2) and (3) follow.
- The restore (2) is a PROD write: product paths where possible, marker query first, rows before and after reported. With no product path, stop and report the exact write plan before running it. The restore runs only after the (1) fix is DEPLOYED on Railway (not just merged), or the next nightly derive flattens it again.

- **Founder answers 2026-11-28 (AskUserQuestion, relayed by the coordinator), verbatim choices:** restore "Approve as planned (Recommended)" (A1: the 2026-08-19 movement is a transfer, yes; A2: Momentum Sphinx's 08-12 value, yes); scope "Rows and chart line (Recommended)" (csv-and-segments), with `updated_at` stamped (A4: yes); the flattened per-key rows "Route to follow-up (Recommended)".

### D-01 — the reach value (part 1)
- The reach is the bills walk's real first day, the UTC day of `now - OKX_BILLS_REACH_DAYS` (`services/exchange.py`). It is computed with the SAME expression the switched path already passes as `bills_from_day` (CR-02 in `job_worker.py`, `_now_utc.date() - timedelta(days=exchange_module.OKX_BILLS_REACH_DAYS)`). `_now_utc` is read AFTER the bills fetch, so across a UTC midnight it yields the same or a LATER day than the walk's start: the guard then drops at most one extra day of funding, and the reconcile keeps that day's stored row. That errs toward keeping stored history, never toward overwriting it.
- OKX only. Bybit's realized read and funding read both default to 365 days, and Binance reads both from inception (measured at HEAD in `funding_fetch.py` and `exchange.py`), so both pass `None` and are byte-identical.
- `_ccxt_full_history_verdict` keeps reading the unfiltered funding (no change).

### D-02 — the call sites (part 1)
- The non-switched strategy/key derive call of `combine_realized_and_funding` in `run_derive_broker_dailies_job` passes `realized_reach_start` on OKX.
- The stitched-member call (the composite member path that re-imports `combine_realized_and_funding`) has the same funding/bills mismatch on an OKX member; it gets the same guard so a composite cannot be rebuilt from funding-only days either.
- `build_switched_series` (`services/unit_switch_series.py`) already receives `bills_from_day`. Its USD-side funding older than `bills_from_day` is dropped in the funding split loop, beside the existing CR-02 coin-side rule, so BOTH USD-segment runs (the whole USD run and the R2-02 early run) and the `usd_has_history` verdict see the same bounded funding.
- `okx_archive_rebuild.py` (OKXHISTORY / Phase 259) is NOT changed in part 1: it writes only rows that are absent, never the live span, and its live-only call is the identity oracle for its own union. Part 2 decides how the restore uses it.
- Flows need no guard: the OKX flow floor is midnight(now) minus 90 days, later than the 93-day bills reach.

### D-05 — the stitched member stays out of part 1 (2026-11-28, orchestrator, after plan check)
- ⛔ This CORRECTS the D-02 bullet on the stitched member, kept above as lineage. The composite stitch owns its series wholesale and deletes every stored row before its first day, so the same guard there would delete a composite's pre-reach rows instead of keeping them, which is a different outcome needing its own design. PROD has no OKX composite member (measured 2026-11-28: every `strategy_keys` member is Deribit), so nothing is damaged on that path today. It is routed to a later plan of this phase. ⛔ CORRECTED 2026-11-28 (plan check of 02-04): plans 02-04 do not take it; it routes to a follow-up phase booked with `/gsd-phase add`, trigger the first OKX composite member, together with the sparse first-mark case from 262-REVIEW-FIX.md (deadline about 2027-01-27).

### D-06 — part (3) venue scope (2026-11-28, orchestrator, after plan check)
- Plan 03 saves the mark before a refusal on the ccxt venues (OKX, Bybit, Binance), the venues of the diagnosed loss. Deribit, sFOX and MT5 keep their own branches, whose post-mark-read refusals are counted by grep only (7, 5 and 20 statements), not confirmed losses. They route with the D-05 follow-up phase: measure each, and fix any confirmed loss there.

### D-03 — the proof (part 1)
- The test drives the real `run_derive_broker_dailies_job` with the REAL `combine_realized_and_funding` (not a mock), OKX strategy mode, funding older than the reach, realized inside the reach, and a stored `csv_daily_returns` row dated before the reach. It asserts the stored row is unchanged and the reconcile span starts at or after the reach. A second arm does the same through the switched path's builder. PROOF-01: RED with the guard removed, restored from a byte backup, GREEN.

### D-04 — PROD timing (measured 2026-11-28)
- The stored rows 08-20..09-05 are flat (no position open), so the next nights' flattening of the reach day touches already-flat days until the reach passes about 2026-09-05, around 2026-12-07. Part 1 must deploy before then; it ships today.

### Claude's Discretion
- Test file placement and harness reuse (a private copy of a shared harness is allowed, editing a shared harness is not).
- Plans for parts 2 and 3 are written after part 1 ships, from fresh PROD reads.
</decisions>

<canonical_refs>
## Canonical References

- `.planning/debug/okx-headline-drop.md` — the diagnosis, evidence and windows.
- `analytics-service/services/broker_dailies.py` — `combine_realized_and_funding`, the D-02 note.
- `analytics-service/services/job_worker.py` — `run_derive_broker_dailies_job` (the non-switched call, `_book_switched_series` with `bills_from_day`, `_reconcile_hull` and the span delete), the stitched-member call.
- `analytics-service/services/unit_switch_series.py` — `build_switched_series`.
- `analytics-service/services/exchange.py` — `OKX_BILLS_REACH_DAYS`, the OKX bills walk in `fetch_daily_pnl`.
- `analytics-service/tests/test_tradesync_legacy_merge.py` — the combiner-level D-02 tests.
- `analytics-service/tests/test_nav_marks_derive_apply.py` — `StrategyDb`, `derive_ccxt_strategy` (the OKX strategy-mode derive harness).
- OKX v5 API docs, `GET /api/v5/account/bills-archive` ("last 3 months") and `/account/bills` ("last 7 days").
</canonical_refs>

<specifics>
## PROD "before" reading (2026-11-28, marker named PRODUCTION; percentages only)

| strategy | cumulative | CAGR | Sharpe | MDD |
|---|---|---|---|---|
| Alpha Centauri (OKX) | 2.64% | 5.18% | 0.35 | -9.83% |
| Momentum Sphinx | 2.99% | 5.23% | 0.35 | -10.80% |
| Phoenix Protocol | 2.63% | 3.48% | 0.29 | -11.52% |

Stored 08-02..08-19 rows carry funding-only values (all under 0.03% a day); 08-20..09-02 are 0.
</specifics>

<deferred>
## Deferred Ideas

None. Parts 2 and 3 are in this phase and are planned after part 1 ships.
</deferred>

---

*Phase: 262-okxreachguard*
*Context gathered: 2026-11-28*
