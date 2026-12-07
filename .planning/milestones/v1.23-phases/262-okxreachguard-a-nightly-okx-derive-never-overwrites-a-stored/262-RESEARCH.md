# Phase 262: OKXREACHGUARD, parts (2) restore and (3) lost mark - Research

**Researched:** 2026-11-28
**Domain:** OKX derive data integrity (Python analytics service, Supabase PROD data, Next.js factsheet disclosure)
**Confidence:** MEDIUM-HIGH (code and PROD reads verified this session; the one open classification, the 2026-08-19 bill, is evidenced but not read bill-by-bill)

Scope: parts (2) and (3) only. Part (1) shipped as PR #1430 (not merged at research time). PROD was read only, through the Supabase CLI link (`supabase db query --linked`, one query per call), because the Supabase MCP tool was not available in this session. The marker query ran first and returned the PRODUCTION marker. No write, no enqueue, no Railway variable read. Strategy and key ids are NOT written here (public repo): they are read at execution time by name (`strategies.name` in the three names, joined to `api_keys.exchange = 'okx'`), shown below as `<AC_ID>`, `<MS_ID>`, `<PP_ID>`.

<user_constraints>
## User Constraints (from 262-CONTEXT.md)

### Locked Decisions
- **2026-11-28, AskUserQuestion, verbatim choice: "Urgent phase now (Recommended)".** The scope as offered to the founder:
  - (1) Stop the nightly overwrite: the guard at the 3 call sites plus a test proving that a stored realized row older than the bills reach survives a derive.
  - (2) Restore 2-26 Aug from the stored daily P&L or the Phase 259 archive, with the 19 Aug transfer booked as a transfer.
  - (3) Save the balance reading before a refusal, and show the gap days to viewers.
- Ship (1) FIRST as its own small PR, to stop the bleeding; (2) and (3) follow.
- The restore (2) is a PROD write: product paths where possible, marker query first, rows before and after reported. With no product path, stop and report the exact write plan before running it. The restore runs only after the (1) fix is DEPLOYED on Railway (not just merged), or the next nightly derive flattens it again.
- D-01 the reach value (part 1), D-02 the call sites (part 1), D-03 the proof (part 1), D-04 PROD timing, D-05 the stitched member stays out of part 1 (see CONTEXT).
- Phase 261 UNITSWITCHEDGES does not take part (3): "The debug session suggested routing (3) to 261 or the marks owner; the founder's ruling puts it here, so 261 does not take it."

### Claude's Discretion
- Test file placement and harness reuse (a private copy of a shared harness is allowed, editing a shared harness is not).
- Plans for parts 2 and 3 are written after part 1 ships, from fresh PROD reads.

### Deferred Ideas (OUT OF SCOPE)
None. Parts 2 and 3 are in this phase. Out of scope: the five Phase 261 UNITSWITCHEDGES shapes (R3-02, R3-04, R3-05, R3-07, SF3-01); Bybit and Binance behaviour; the Phase 259 archive read itself.
</user_constraints>

<phase_requirements>
## Phase Requirements

None mapped (urgent data-integrity fix). Success criteria 3 and 4 of the ROADMAP section are the targets: SC-3 (restored rows, the 08-19 step is a flow, headline before and after reported) and SC-4 (a refused derive whose equity read succeeded still stores that day's mark, and a viewer sees the mark-gap days).
</phase_requirements>

## Summary

**Part (2).** There is no working product path to restore 2026-08-02..08-26 today, and the one the roadmap names cannot be calibrated into one. Three independent reasons, all read from code and PROD this session: (a) `apply_okx_archive_rebuild` only inserts days inside a stored `unrecovered_gaps` entry and uses `ON CONFLICT (strategy_id, date) DO NOTHING`, and `rows_for_strategy` skips any day that already has a row, so it can never replace the 25 flattened rows per strategy; (b) the archive job's live-only call is not bounded by the bills reach, so its `live_first_day` is the earliest funding day (about 08-02), and `rows_for_strategy` drops every day `>= live_first_day`, i.e. the whole window; (c) the job's `_live_reference` calls `fetch_all_trades(exchange, since_ms=None)` with no unit-switch resolver, and the three strategies switched to BTC on 2026-11-21, so the live bills reach holds non-USD bills and the job stops `live_anchor_unusable live_realized=non_usd`. Also, `calibrate` reports only `insert_returns {min,max,cumulative}` per target, never per-day values, so "calibrate then UPDATE from its values" cannot work even with (a) to (c) fixed. The archive has a hard clock too: the Q3 reconciliation overlap closes about 2026-12-12.

**But the values are computable today, from stored data, with an exact closure.** The stored `PORTFOLIO` daily P&L rows in `trades` (the founder's "stored daily P&L"), the stored funding, and the 08-19 row treated as a flow roll back from the flat post-transfer equity to the account's opening level to within one cent (opening level reproduced as 100.00001% of the holdings snapshot's own opening level). That is an independent invariant, not a fit. It gives 18 non-zero restored days (08-02..08-19) per strategy; 08-20..08-26 are already 0.0 and correct. Cumulative over the restored window is -2.2756%, replacing a stored funding-only -0.09%.

**Part (3).** The mark can be written right after the equity read: every input of `build_mark_read` for okx, bybit and binance is assigned in the ccxt `else:` branch before any bills read, and nothing the mark needs is computed after a refusal point. The write is currently only reachable at the shared tail, after every realized and funding refusal, after rate-limit and timeout raises too. The fix is a hoist plus one early call. `data_quality_flags.mark_gap_days` is written by the derive and the compute step but read by no `src/` file; the disclosure pattern to copy is the Phase 256 `unit_switch` path (`parseUnitSwitch` into the payload, a note composer in `unit-segments.ts`, a KPI note in `MetricsColumn.tsx`, a payload cache-key bump).

**Primary recommendation:** Part (2) = a hand-written, marker-guarded, single-transaction UPDATE of 54 `csv_daily_returns` rows (18 days x 3 strategies) from the closed-form values below, then the product's own `compute_analytics_from_csv` enqueue per strategy; the coordinator must approve the plan first because there is no product path. Part (3) = hoist `_write_nav_mark_for_this_derive` and call it once right after the equity (and OKX option) read, plus a muted KPI note for `mark_gap_days`.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Restore of flattened daily returns | Database / Storage (`csv_daily_returns`) | API / Backend (recompute job) | Pure data repair; recompute stays the analytics service's job |
| NAV mark on a refused derive | API / Backend (analytics `job_worker.py`) | Database (`api_key_nav_marks`, write-once) | The balance read lives in the derive; storage is write-once per key per closed UTC day |
| Gap-day disclosure | Frontend Server (RSC factsheet payload) | Browser (KPI note render) | `data_quality_flags` is read server-side in `fetch-and-build-payload.ts`; note is a render of the payload |
| Transfer booked as a flow | API / Backend (classifier / flows) | - | Flow vs return is decided before any row is written; the restore plan fixes the classification by closure |

## Standard Stack

No new library, no install. Part (2) is SQL plus the existing `enqueue_compute_job` RPC; part (3) is Python in `analytics-service/services/job_worker.py` and TS in `src/lib/factsheet/` and `src/app/factsheet/[id]/v2/`.

## Package Legitimacy Audit

No external packages are installed by parts (2) and (3). Section not applicable. **Packages removed due to SLOP:** none. **Packages flagged SUS:** none.

## Architecture Patterns

### Part (2): how the product path works, and where it stops

```
operator (orchestrator) --enqueue_compute_job(kind 'okx_archive_rebuild', api_key_id = one key of the account,
                              metadata: mode, quarters, rebuild_strategy_ids, zero_check_strategy_ids, approved_fingerprint)-->
  compute_jobs row --> worker claims --> run_okx_archive_rebuild_job
     _read_job_input -> _check_keys (DB only, D-02) -> _check_account (account/config uid must equal every stored venue_account_id)
     -> subtype census -> request/ingest each quarter file (stateless wait, defers)
     -> _evaluate: _live_reference (live equity, realized, funding, flows)  <-- BLOCKER (c)
                   _reconcile (archive vs live over the overlap window, one cent)
                   rebuild_union (live-only call + archive-prepended call, identity check)
                   _plan_target / rows_for_strategy (rows only for days in a stored gap, no existing row, < live_first_day)  <-- BLOCKERS (a),(b)
                   fingerprint
     calibrate: writes result block to compute_jobs.metadata -> member_progress, nothing else
     apply: re-evaluate, fingerprint must equal approved_fingerprint, then apply_okx_archive_rebuild per target
```

**a) How a job is enqueued.** Through `enqueue_compute_job` called by the runbook's SQL forms in `docs/runbooks/okxhistory-go-live.md` (forms `enqueue-preflight`, `enqueue-calibrate`, `enqueue-apply`), run by the orchestrator with the marker guard first. There is no route or admin UI. The forms are api_key-scoped: `p_strategy_id := NULL`, `p_api_key_id` = one key of the account, `p_idempotency_key := 'okx-archive-calibrate-' || RUN`. They hard-code today's work list (a different one is "a reviewed edit of these forms, never a parameter"), refuse inside 00:00-01:45 UTC, and refuse when a target's key is disconnected or on another venue account. Verbatim input contract from `okx_archive_job.py` (docstring, `Job contract`):

> `mode` (`preflight` | `calibrate` | `apply`), `quarters` (1-4 entries `{"year": int, "quarter": "Q1".."Q4"}`, none the current or a future quarter), `rebuild_strategy_ids`, `zero_check_strategy_ids`, `approved_fingerprint`.

[VERIFIED: analytics-service/services/okx_archive_job.py:36-39] Phase 259 added modes `fills_calibrate` / `fills_apply` on the same kind (trades table only, not daily returns) [CITED: CHANGELOG.md entry 0.133.116.0].

**What calibrate produces and where.** One result object at `compute_jobs.metadata->'member_progress'` (keys, verified on two PROD rows' shapes: `account`, `census`, `d03`, `excluded`, `fingerprint`, `info`, `mode`, `quarters`, `reconcile`, `result_version`, `stop_class`, `strategies`, `subtypes`). Per target it carries only `insert_days`, `insert_ranges`, `insert_returns` (min, max, cumulative), `apply_state`, `gaps_before`, `gaps_after` [VERIFIED: okx_archive_job.py `_evaluate`, the `result["strategies"]` block and `_returns_summary`]. **No per-day returns, no per-day archive aggregates, no per-day flows are reported.**

**Has a job run on PROD for these keys?** `compute_jobs` has 7 rows of kind `okx_archive_rebuild`, all `failed_final`: five bills-mode jobs on 2026-10-20..10-22 (preflight `subtype_map_drift`, then calibrates stopped `quarter_range_mismatch` x2 and `archive_incomplete cause=unchainable_row` x2), and two `fills_calibrate` jobs on 2026-11-28 (51604 handling, then `unproven_inst_type`). Every bills-mode job targeted Q2+Q3 2026. The 2026-10-23 apply that rebuilt 05-07..08-01 is visible only in `series_provenance` (reconstructed ranges recorded 2026-10-23, source `okx_bills_history_archive`, ending 2026-08-01); its job row is gone because `done` rows survive only from 2026-10-29 (retention). **No calibrate result exists for 08-02..08-26 and none can exist while blockers (a)-(c) stand.** Useful by-product: today's `fills_calibrate` parsed all three quarters (Q3: 1010 rows, 2026-07-03..09-30) with a clean subtype census `{1, 2, 11, 12, 173, 174}` (no unknown subtype; subtype 11 x1 and 12 x5 are the transfer bills), so the archive file itself is readable and classifies cleanly.

**Why apply cannot replace PRESENT rows.** Three layers, all verified:
1. `rows_for_strategy`: a day becomes a row only when "covered AND inside a stored gap AND finite AND not already present AND strictly before the first live day" [VERIFIED: okx_archive_rebuild.py docstring of `rows_for_strategy`].
2. The RPC step 11: `ON CONFLICT (strategy_id, date) DO NOTHING` after `INSERT INTO public.csv_daily_returns (strategy_id, date, daily_return)`, and step 10 containment refuses a row outside every stored gap [VERIFIED: supabase/schema/functions/apply_okx_archive_rebuild.sql:`-- ===== 10. Containment`, `-- ===== 11. The rows. D-12`].
3. The compare-and-set (step 9) requires the stored `unrecovered_gaps` to equal `p_expected_gaps`, and the narrowed gaps must equal `p_expected_gaps_after` (step 12) or everything rolls back.
Today `unrecovered_gaps` is `[]` for the two strategies that have a provenance row and the column is NULL for the third (read below), so no day is eligible.

**The three blockers (verified).**
- (a) Present rows: above.
- (b) `live_first_day`: `rebuild_union` runs `combine_realized_and_funding(list(live_realized), list(live_funding), external_flows=..., **core_kwargs)` with no `realized_reach_start`, then `live_first_day = _day_iso(live_returns.index[0])`; `rows_for_strategy` does `if day >= result.live_first_day: continue` [VERIFIED: okx_archive_rebuild.py `rebuild_union` and `rows_for_strategy`]. `_live_reference` feeds it `fetch_funding_okx(exchange, api_key_id, None, ...)`, which reaches earlier than the 93-day bills walk (debug session: funding reaches 08-02; bills reach about 08-27). So `live_first_day` is about 08-02 and every day of the window is skipped. 262-01-SUMMARY "Known limits" names the same inaccuracy.
- (c) Unit switch: `_live_reference` calls `fetch_all_trades(exchange, since_ms=None)` and `fetch_all_trades` takes `unit_switch: UnitSwitchResolver | None = None`, passed "only by `run_derive_broker_dailies_job`" [VERIFIED: services/exchange.py:3896-3910]; `_check_live_realized_flags` raises `_Stop("live_anchor_unusable", "live_realized=non_usd")` on `daily_pnl_non_usd_okx`. PROD `data_quality_flags.unit_switch` on all three strategies reads `{"coin": "BTC", "first_coin_return_day": "2026-11-21", "last_usd_day": "2026-11-20"}` (read this session), so coin bills sit inside the 93-day reach until about 2027-02-21. A job was not run to prove the stop (no enqueue allowed); this is a code-and-flag inference, tag MEDIUM.

**b) Three strategies, one account, four keys.** Handled by design. PROD has 5 OKX keys; four share one venue-account group (the three strategy keys plus one key with no strategy) and one other account has one key. The job is api_key-scoped on ONE key and takes any number of target strategies: `_check_keys` loads each target's key, requires `exchange == 'okx'` and connected, and `_check_account` requires the live `account/config` uid to equal `venue_account_id` of the job key AND every target key. The archive file is account-level, so one file serves all three. The 2026-10-20..22 jobs used the Phoenix key as the job key (any of the account's active keys works), rebuild targets Alpha Centauri and Phoenix, zero-check Momentum Sphinx. The runbook's `okx-universe` fragment numbers them by ordinal, not id.

**d) Stored rows 07-25..09-06 (identical for all three strategies; `daily_return` as %):**

| Dates | Stored value |
|---|---|
| 07-25..08-01 | 0.0000 (explicit zero rows) |
| 08-02 | 0.0003 |
| 08-03 | 0.0006 |
| 08-04 | -0.0012 |
| 08-05 | 0.0037 |
| 08-06 | -0.0069 |
| 08-07 | -0.0088 |
| 08-08 | -0.0045 |
| 08-09 | -0.0079 |
| 08-10 | 0.0001 |
| 08-11 | 0.0173 |
| 08-12 | -0.0059 |
| 08-13 | -0.0147 |
| 08-14 | -0.0217 |
| 08-15 | -0.0109 |
| 08-16 | -0.0143 |
| 08-17 | -0.0096 |
| 08-18 | -0.0004 |
| 08-19 | -0.0063 |
| 08-20..09-05 | 0.0000 (17 days, flat, no position) |
| 09-06 | -0.0227 |

So 08-02..08-19 (18 days) are funding-only values (all under 0.03% a day); 08-20..08-26 are zero and correct (account flat). 695 `csv_daily_returns` rows exist across the three strategies.

### Part (2) write plan: closed-form restore from stored data (recommended)

**Source and invariant (all read from PROD this session).**
- Realized P&L: stored `trades` rows `symbol = 'PORTFOLIO'`, `order_type = 'daily_pnl'`, `side` buy/sell, `price` = absolute amount (the same record shape `fetch_daily_pnl` emits, `exchange.py` `daily_pnl.append({... "side": "buy" if pnl >= 0 else "sell", "price": abs(pnl) ...})`). In the window these rows exist on 08-02, 08-03, 08-10, 08-12, 08-18, 08-19. The three strategies hold different subsets: Momentum Sphinx holds the superset; two strategies lack 08-18 and 08-19, and the three differ by about 7% of one day's P&L on 08-12 (the Alpha Centauri and Phoenix value is higher than Momentum Sphinx's by about 0.03% of equity).
- Funding: `funding_fees` for Alpha Centauri and Phoenix agree to the cent per day; Momentum Sphinx's table carries hundreds of extra rows per day in 08-01..08-06 and is NOT used. The stored csv funding-only values equal the Alpha Centauri/Phoenix funding.
- Flow: the 08-19 P&L row, booked as a flow, not P&L. Evidence: the holdings snapshots show equity stepping +17.4% between the 08-19 and 08-20 snapshots with no open position (the ETH derivative leg is gone on 08-20, its unrealized P&L was -0.3% of equity on 08-19), then flat to the cent through 09-06; the live realized read treats the bill as `pnl + fee` (it counts every non-type-8 bill), which is how a transfer lands in `PORTFOLIO` as "P&L". The derive session called it "an external deposit or transfer, not P&L" (debug `okx-headline-drop`, Evidence 4).
- Anchor: end-of-day equity on 08-19..09-05 from `allocator_holdings` (USDT row, flat, no BTC, no derivative), independent of bills and marks. The debug session measured the derive's own rolled-back level on 08-20..09-05 within 0.07% of it.
- **Closure check (the independent invariant).** Roll back `nav[t-1] = nav[t] - pnl[t] - flow[t]` from the anchor through every window day using the rows above, with Momentum Sphinx's 08-12 value: the opening level (end of 08-01) comes out at 100.00001% of the holdings snapshot's opening level (the account opened at a round figure, flat, through 08-01). Using the Alpha Centauri/Phoenix 08-12 value instead misses by 0.031%. The closure does not depend on how the 08-19 row is classified (it fixes the level, not the class); the class rests on the no-position evidence above, and on the Q3 archive having only 6 transfer-subtype bills in three quarters (so the classifier's `FLOW` bucket, subtypes 11 and 12, is how the archive would book it).

**Restored values** (daily return as %; 8-decimal fractions to be regenerated by the plan's script from the same inputs at execution time, then re-asserted against this table):

| Date | Restored % | Cumulative % |
|---|---|---|
| 08-02 | -0.032020 | -0.0320 |
| 08-03 | -3.766526 | -3.7973 |
| 08-04 | -0.001414 | -3.7987 |
| 08-05 | 0.004355 | -3.7945 |
| 08-06 | -0.008243 | -3.8024 |
| 08-07 | -0.010489 | -3.8125 |
| 08-08 | -0.005375 | -3.8177 |
| 08-09 | -0.009420 | -3.8268 |
| 08-10 | 1.245679 | -2.6287 |
| 08-11 | 0.020293 | -2.6090 |
| 08-12 | 0.441273 | -2.1792 |
| 08-13 | -0.017174 | -2.1960 |
| 08-14 | -0.025347 | -2.2208 |
| 08-15 | -0.012794 | -2.2333 |
| 08-16 | -0.016744 | -2.2497 |
| 08-17 | -0.011263 | -2.2607 |
| 08-18 | -0.007919 | -2.2684 |
| 08-19 | -0.007367 | -2.2756 |
| 08-20..08-26 | 0.000000 (unchanged) | -2.2756 |

The 08-19 return is funding only: the transfer is the flow. The anchor tolerance (derive level vs holdings level, 0.07%) moves any value by at most that relative amount (for example 08-03 by about 0.003 points). Expected headline effect: each strategy's cumulative return falls by about 2.2 points relative (the window moves from about -0.09% to -2.28%), not by the 5.1 -> 7.2 the debug estimated for 08-02..10-26 (that estimate was 25 days of loss, this one is the 18 non-zero days; reconcile when reporting before/after).

**Write shape (one transaction, one statement; the plan writes it under the runbook's guard conventions):**

```sql
-- file must NOT start with a "--" comment line (the CLI refuses it); render the marker from
-- scripts/prod-prober/cron-manifest.json `database_marker`, never hand-type it (runbook okxhistory-go-live.md).
DO $guard$ BEGIN
  IF (SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname = current_database())
     IS DISTINCT FROM $m$<MARKER FROM MANIFEST>$m$ THEN
    RAISE EXCEPTION 'marker query did not name PRODUCTION; refusing to continue';
  END IF;
END $guard$;

DO $restore$
DECLARE n int;
BEGIN
  -- precondition: 3 strategies x 25 dates present; 08-20..08-26 already 0; 08-02..08-19 still the funding-only values
  --   (any nightly derive that changed them aborts the write, nothing is written)
  IF (SELECT count(*) FROM csv_daily_returns
        WHERE strategy_id = ANY(ARRAY['<AC_ID>','<MS_ID>','<PP_ID>']::uuid[])
          AND date BETWEEN '2026-08-02' AND '2026-08-26') <> 75 THEN
    RAISE EXCEPTION 'restore: expected 75 rows before'; END IF;
  WITH v(d, r) AS (VALUES ('2026-08-02'::date, <r02>), ... 18 rows ...)
  UPDATE csv_daily_returns c SET daily_return = v.r        -- WRITE
    FROM v
   WHERE c.strategy_id = ANY(ARRAY['<AC_ID>','<MS_ID>','<PP_ID>']::uuid[]) AND c.date = v.d;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 54 THEN RAISE EXCEPTION 'restore: expected 54 rows updated, got %', n; END IF;
END $restore$;
```

Counts: **before** 75 rows in the window (25 dates x 3), 54 of them funding-only values; **after** 75 rows, 54 changed, 21 unchanged (08-20..08-26 x 3), no insert, no delete. The BEFORE capture (strategy, date, value as full-precision text) is read first and kept in the scratch directory for rollback (`UPDATE ... SET daily_return = <before>` by the same shape). `csv_daily_returns` has no `updated_at` trigger (debug session), so `updated_at` stays the first-insert time unless the UPDATE also sets it; setting `updated_at = now()` is optional and recommended for auditability (assumption A4).

**Provenance: write nothing.** Do not add a `reconstructed_ranges` entry. The public reader rejects any source other than the pinned one: `if (source !== RECONSTRUCTED_SOURCE) { return malformedReconstructed("an entry carries an unknown source"); }` [VERIFIED: src/lib/factsheet/trade-fetch-provenance.ts:174-183], and the RPC pins `c_source CONSTANT text := 'okx_bills_history_archive'` [VERIFIED: apply_okx_archive_rebuild.sql]. A hand entry would render the page's reconstructed line as "unavailable" or claim an archive rebuild that did not happen. The days were live-derived days originally; restoring their live-equivalent values needs no disclosure beyond the existing one.

**Recompute afterwards (product path).** `enqueue_compute_job(p_kind := 'compute_analytics_from_csv', p_strategy_id := <each>)`, then read each job `done` and read back `strategy_analytics.computed_at`, the headline figures and `series_provenance` (unchanged). This is the runbook's own recommendation after an archive apply: the daily tick does NOT recompute a strategy that synced no new trades [VERIFIED: docs/runbooks/okxhistory-go-live.md, "CORRECTED 2026-10-26" under Step 5]. The derive chain (`derive_broker_dailies` then `compute_analytics_from_csv`, `_JOB_CHAIN` line `"derive_broker_dailies": ("compute_analytics_from_csv",)`) would also recompute but must not be used here: a derive re-reads and rewrites the live span, adds a mark and may refuse.

**Constraints and ordering.**
- Run only after PR #1430's code is deployed on Railway (the `/health` `git_sha` contains the merge) and the analytics queue shows no in-flight job for the three strategies; enqueue and write outside 00:00-01:45 UTC (the daily chain). With the guard live, a nightly derive does not touch rows before the bills reach (about 08-27 now, one day later each night), so the restore holds.
- The 08-19 transfer and flow seam F4: not exercised by this write (no archive math runs). If the archive path is ever used for these days, archive transfer bills are used strictly before `live_flows_from_day` (the OKX flow floor, midnight(now) minus 90 days, about 2026-08-30), so 08-19 is before it and would arrive as a flow [VERIFIED: okx_archive_rebuild.py `rebuild_union`, "F4: an archive transfer bill is used only BEFORE the live flow window opens"].
- This is a hand write on PROD with no product path: per the founder ruling the plan must be reported to the founder and approved before execution; the PROD-write authorization on file does not remove the founder's "report the exact write plan before running it" condition for this phase.

### Part (2) alternatives (not recommended now)

| Option | Verdict |
|---|---|
| (i) calibrate, then scoped UPDATE from calibrate values | Infeasible as stated: calibrate has no gap to plan against (rows present), reports no per-day values, and is blocked by (b) and (c). |
| (ii) delete the 75 rows, set `unrecovered_gaps`, then calibrate and apply | Feasible only after code work for (b) and (c) (reach into the live-only call; an anchor for a unit-switched account, which is Phase 261 territory), leaves a 25-day hole for the 2-3 hour archive wait, and has a hard deadline: the Q3 overlap needs 14 compared days and closes about 2026-12-12 [CITED: docs/runbooks/okxhistory-go-live.md, "Two dates and one rule"]. Gives exact UTC-day values from the archive: use as a CROSS-CHECK of the table above if the founder wants it, not as the primary path. |
| (iii) archive apply with a new replace mode in the RPC | New migration (auto-applies to PROD on merge, reviewers needed), highest cost. No. |

If (ii) is chosen later, the small code plan is: pass the derive's `realized_reach_start` to BOTH `combine_realized_and_funding` calls in `rebuild_union` (so `live_first_day` becomes the reach day), anchor a unit-switched account on a stored USD level instead of today's equity, and add per-day returns and per-day archive flows for planned days to the calibrate result (ratios and dates only) so the 08-19 flow and the max return are visible at the founder gate (a max near +17% would mean the transfer was booked as a return).

### Part (3): the lost mark

**a) Where things are (all in `analytics-service/services/job_worker.py`, `run_derive_broker_dailies_job`, starting line 6491).**

| Step | Location | Note |
|---|---|---|
| Equity read | `fetch_account_equity_and_upnl_usd(ctx.exchange, venue)` at line 10323, inside the ccxt `else:` branch | returns `equity, balance_error, open_unrealized_usd, upnl_unreadable` |
| Mark read time | `_mark_read_at = _utc_now()` at line 10328 | "the instant this equity read finished is the mark's read time" |
| OKX option refusal read | `_okx_option_refusal = await _read_okx_option_refusal_once_per_day(ctx, _mark_read_at)` at line 10352 | "B1: this read MUST stay here, on the open exchange, before the finally: aclose_exchange" |
| Bybit/Binance marked equity | `_read_marked_equity_once_per_day(ctx, venue)` at line 10335-10343 | at most once per key per UTC day |
| First refusal after the equity read | `_read_stored_unit_segments` refusal at line 10358 (OKX), then realized-read refusals (10433, 10449) and funding refusals (10506, 10510, then 11006, 11014) | all `return await _refuse_incomplete_read(...)` |
| `_refuse_incomplete_read` | nested def at line 6776 | writes no series; its docstring says "The run writes nothing for the key"; strategy mode stamps the failed row ERROR-ONLY where published numbers exist |
| Mark writer | nested `async def _write_nav_mark_for_this_derive()` at line 10742, called once at line 10840 | after the exchange is closed and after every refusal |
| Writer module | `services/nav_marks.py`: `build_mark_read`, `mark_day_for`, `write_nav_mark` (write-once per key per closed UTC day, returns the STORED row) | |

**Can the mark be written right after the equity read, before the refusal?** Yes, for the venues that share this branch. [VERIFIED by reading lines 10304-10372, 10742-10840] `build_mark_read(venue, marked_at=_mark_read_at, equity, open_pnl=open_unrealized_usd, balance_error, upnl_unreadable, marked_equity, refusal=_okx_option_refusal, usdt_wallet_usd, native_unit, btc_closes, native_detail)` needs only values assigned in the branch before the first refusal. It needs no bills and no funding. Nothing it needs is computed after the refusal point: the only later step is the noise guard that zeroes `open_unrealized_usd`, and the code comment on the tail call states the mark is built "BEFORE the noise guard below zeroes `open_unrealized_usd` (the mark stores what the venue read, not what the combine trusts)". `marked_at` label rule: `mark_day_for(marked_at)` is "The UTC date of `marked_at` minus one day (D-03, D-11)" and refuses a naive datetime [VERIFIED: nav_marks.py:205-213].

**Venues on this path.** The ccxt `else:` branch serves okx, bybit and binance. `UNIFORM_READ_VENUES = frozenset({"okx", "deribit", "mt5", "sfox"})` and `MARKED_EQUITY_VENUES = frozenset({"bybit", "binance"})` [VERIFIED: nav_marks.py:84,88]; deribit, mt5 and sfox have their own branches with their own refusal sites and are not part of this hoist (their equity reads sit at other lines, and mt5 needs `_mt5_unit` and `_btc_closes`). Recommended scope: the three ccxt venues, identical early call.

**Recommended design (minimal, one hunk plus a hoist).**
1. Move the definition of `_write_nav_mark_for_this_derive` (and the variables it closes over that are not yet declared: it already reads `_mt5_unit`, `account_state`, `_btc_closes`, which are declared at function scope earlier, verify with the planner's grep) above the first refusal site. A nested def referenced before it executes raises `NameError`, so the call site cannot simply move while the def stays at line 10742.
2. Call it once, in the ccxt branch, right after the OKX option-refusal read / marked-equity read (still inside `try:`, exchange still open), and keep its result in `_stored_nav_mark, _nav_mark_refusal`. Set a one-bit flag so the tail call at line 10840 does not write a refusal row twice. `write_nav_mark` is write-once and returns the stored row, so a duplicate call is safe for the mark but `_record_nav_mark_refusal` would double-record.
3. This also fixes the raise paths the debug session did not name: a rate limit (`ccxt.RateLimitExceeded` re-raised after `_stamp_429`) and a bills timeout (`asyncio.TimeoutError`) after the equity read lose the mark exactly like a refusal does.
4. A DB error on the write bubbles (the job retries), as today.

**Existing contracts to re-check, not assume.** `assert_refusal_cost_nothing` (tests/test_nav_marks_derive_apply.py:1312) pins "no csv row written or deleted, no prestamp, no series write, no analytics enqueue" and a single failed stamp; it does not mention `api_key_nav_marks`, but the planner must grep every test that asserts a refused derive writes nothing (including key mode and `test_derive_broker_dailies_dualmode.py`) and decide per test, under the repo's intent-change rule. Key mode: `_refuse_incomplete_read` there marks the key `read_incomplete:<api_key_id>` and enqueues the compose; the mark is a per-key row, so it fits both modes.

**Existing gap days.** The three missing marks (2026-11-24, 11-25, 11-26) cannot be re-read from a live balance. `allocator_holdings` has end-of-day snapshots for them (per the debug session); whether a holdings snapshot is mark grade, and the `source` it would carry, is a founder decision and stays out of this phase unless the founder asks (assumption A6).

**b) `mark_gap_days`: where it is written, who reads it.**
- Writers (all `analytics-service/services/job_worker.py`): the derive's `_key_inputs_payload["mark_gap_days"]` (line 12157) and `_prestamp_flags["mark_gap_days"]` (line 13089), and the compute step's `merged_flags["mark_gap_days"]` (line 16537, popped at 16539 when the series is promoted); the composite union reads members' lists (line 762).
- Readers in `src/`: none (`grep -rn "mark_gap_days\|markGapDays" src` returned no hit).
- **PROD measurement (counts and dates only):** 5 of 42 `strategy_analytics` rows carry a non-empty `mark_gap_days`. The three founder OKX strategies each carry exactly `["2026-11-24", "2026-11-25", "2026-11-26"]`; the other two are private strategies with one day each (2026-11-25).
- **Pattern to copy** (Phase 256 `unit_switch`, shipped): `fetch-and-build-payload.ts` declares the flag in the `dqf` shape (line 492 lists `marks_since`, `unit_switch`, ...) and calls `parseUnitSwitch(dqf?.unit_switch)` (line 1111) into the payload (`types.ts` `unitSwitch?: UnitSwitchView`); `src/lib/factsheet/unit-segments.ts` holds the composers (`unitSwitchKpiNote`, `unitSwitchUnpricedNote`, `unitSwitchSegmentsUnavailableNote`); `MetricsColumn.tsx` renders KPI notes (`HeadlineNote`, `headlineNoteColor`, `headlineNoteGlyph`, `PanelWithheldNote`) and imports `unitSwitchKpiNote`; the payload cache key in `src/app/factsheet/[id]/v2/page.tsx` is bumped on every payload-shape change (latest entry "Bumped v29->v30 (Phase 256 OKXUNITSWITCH, 2026-11-27)", so the next bump is v30->v31). The malformed-record precedent is Phase 210 D-17/D-18 (`unrecoveredGapsUnavailable`, "NOT silence ... NOT a gap sentence"). Recommended shape: a defensive `parseMarkGapDays(dqf?.mark_gap_days)` returning the sorted ISO days or an "unavailable" marker, a payload field `markGapDays`, a composer `markGapNote(days)` beside the unit-switch composers, render in the KPI block of `MetricsColumn.tsx` and the tear sheet, one cache-key bump, tests modeled on `FactsheetView.unrecovered-gap.test.tsx` and `unit-segments.test.ts`.
- **DESIGN.md rules that bind the copy and colour** (read this session): "Declarative, sentence-case captions. State the fact." and "State limitations with the threshold attached. Don't hide a gap - name it and give the number." (DESIGN.md "Copy" section); colours: "**Red** = permanent / negative only ... Never for absence, never for a zero.", "**Amber** = system- or user-recoverable disclosure", "**Muted** = steady-state, honest-empty". A gap day is permanent (it cannot be re-marked), so the note is muted, the same as the existing Dated headline note ("Muted for a Dated note (a broken chain is permanent)" in `MetricsColumn.tsx`). Type: the v2 surface is 12px caption tier with exactly two weights (DESIGN.md 2026-04-29 entry, grep-enforced by `tests/visual/strategy-v2-type-scale.test.ts`); use `text-caption` or the existing `text-fixed-10 italic` panel-note class, not a new size. Draft copy: "No balance reading for 3 days: 24 Nov, 25 Nov, 26 Nov. Their combined move is carried by the next day's return, so volatility and Sharpe count fewer days; cumulative return is unaffected." (the cumulative claim is the debug session's Evidence for NAVMTM D-05; the planner re-verifies it against `nav_marks_apply.py`).
- Which surfaces: `MetricsColumn.tsx` is imported by `FactsheetView.tsx` (the factsheet) and `AllocationDashboardV2.tsx` imports headline helpers; the planner should list every importer before choosing the render sites and treat the OG card as optional (no figure moves there).

**c) Coordination.** Phase 261 UNITSWITCHEDGES does not take part (3) (CONTEXT, ROADMAP). Part (3) edits `job_worker.py` around lines 10300-10360 and 10742-10840 and 261 edits the unit-switch seam in the same function: schedule the two as different waves or rebase, and keep the hoist's diff free of unit-switch lines.

## Don't Hand-Roll

| Problem | Don't build | Use instead | Why |
|---------|-------------|-------------|-----|
| NAV mark row | a second writer or a direct insert into `api_key_nav_marks` | `build_mark_read` then `write_nav_mark` | write-once per key per closed day, returns the stored row, owns refusal tokens |
| Closed-day label | date arithmetic in the derive | `mark_day_for(marked_at)` | one rule for the label (minus one UTC day) |
| Restore recompute | a hand edit of `strategy_analytics` | `enqueue_compute_job` kind `compute_analytics_from_csv` | the product's own guarded path; keeps flags and the series row consistent |
| Marker guard | a hand-typed marker string | the runbook renderer reading `database_marker` from `scripts/prod-prober/cron-manifest.json` | a hand-typed marker drifts; NULL must refuse (`IS DISTINCT FROM`) |
| KPI note | a new banner component | the `HeadlineNote` / `PanelWithheldNote` / composer pattern | DESIGN.md colour and type contracts are pinned by tests |
| Provenance line for the restore | a `reconstructed_ranges` entry with a new source | nothing (leave provenance alone) | reader rejects unknown sources as malformed |

**Key insight:** the repo already has an exact reconciliation invariant for this account (rolled-back opening level equals the holdings opening level), so the restore needs no new machinery and no archive wait; the archive path is the cross-check, not the primary.

## Common Pitfalls

### Pitfall 1: The restore runs before the guard is deployed
**What goes wrong:** the next nightly derive rebuilds the days before the reach from funding alone and flattens the restore again.
**How to avoid:** founder ruling (deployed on Railway, not merged); check `/health` `git_sha` against the merge SHA before the write; the write's precondition block also refuses if the window's rows moved.
**Warning signs:** the precondition count differs from 75 or the 54 funding-only values no longer match.

### Pitfall 2: Trusting the per-strategy stored P&L rows or funding tables
**What goes wrong:** the three strategies hold different `PORTFOLIO` subsets (two lack 08-18 and 08-19), Momentum Sphinx's `funding_fees` has hundreds of extra rows per day for 08-01..08-06, and 08-12 differs between them. Taking one strategy's rows at face value mis-states the window.
**How to avoid:** use the union with the closure check; the plan's script prints the opening level and refuses unless it matches the holdings opening level to the cent.

### Pitfall 3: Booking the 08-19 bill as a return
**What goes wrong:** the +17% step returns (this is the old ~21% headline artefact).
**How to avoid:** the table above has 08-19 at -0.007367%. Assert in the plan's test and in the write precondition that no restored value exceeds 2% in absolute terms apart from 08-03 and 08-10 (the two real P&L days).

### Pitfall 4: Adding a provenance entry for a hand restore
**What goes wrong:** the public header reads "record unavailable" or claims an archive rebuild.
**How to avoid:** write no provenance.

### Pitfall 5: Moving the mark call without moving the def (part 3)
**What goes wrong:** `NameError` at the first refusal, which turns every refused derive into an unclassified crash.
**How to avoid:** hoist the nested def first; add a test where a refusal returns after an equity read and the mark exists.

### Pitfall 6: The early mark double-records a refusal
**What goes wrong:** `_record_nav_mark_refusal` runs at the early call and again at the tail.
**How to avoid:** one-bit flag; the tail call is skipped when the early call ran.

### Pitfall 7: A refused mark is not a failed derive
**What goes wrong:** treating a mark refusal token as a derive failure changes today's retry behaviour.
**How to avoid:** keep the writer's contract ("A read that cannot be trusted stores nothing and sets `_nav_mark_refusal` ... the derive carries on").

### Pitfall 8: Archive path timing
**What goes wrong:** choosing the archive route and discovering after the code plan that Q3's overlap has closed.
**How to avoid:** the 2026-12-12 date is a go/no-go input for any archive-based option.

## Code Examples

```python
# Source: analytics-service/services/nav_marks.py:205-213 (verified)
def mark_day_for(marked_at: datetime) -> date:
    """The UTC date of ``marked_at`` minus one day (D-03, D-11)."""
    ...
    return marked_at.astimezone(timezone.utc).date() - timedelta(days=1)
```

```python
# Source: closed-form restore (this research, scratch script; amounts are read from PROD at run time and never written to tracked text)
# nav_end[08-26] = flat holdings equity; roll back day by day:
#   start = end - (pnl[d] + funding[d]) - flow[d];  return[d] = (pnl[d] + funding[d]) / start
# flow[08-19] = the 08-19 PORTFOLIO row; pnl[08-19] = 0.
# Gate: nav_end[08-01] must equal the holdings opening level to the cent, else refuse.
```

## State of the Art

| Old approach | Current approach | When changed | Impact |
|--------------|------------------|--------------|--------|
| Funding unbounded by the bills reach in the OKX derive | `_okx_bills_reach_day` passed as `realized_reach_start` (non-switched) and `bills_from_day` bound (switched builder) | Phase 262 part 1, PR #1430 (open) | Pre-reach stored rows survive a nightly derive |
| Archive rebuild assumes a USD account | Unit-switched accounts (BTC from 2026-11-21) | Phase 256 | The archive job cannot read a switched account's live realized bills |

## Runtime State Inventory

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | 75 `csv_daily_returns` rows per window across 3 strategies (54 to change); `strategy_analytics` for the three (computed 2026-11-28 about 11:30Z) | Data edit for the 54 rows; recompute job per strategy |
| Live service config | Railway analytics service running the part-1 code (not yet: PR #1430 unmerged) | Confirm deploy before the write |
| OS-registered state | None - verified: no scheduled task names this window | None |
| Secrets/env vars | None touched | None |
| Build artifacts | None | None |

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The 08-19 `PORTFOLIO` row is a transfer, not realized P&L (evidence: no open position, flat equity before and after, archive holds only 6 transfer-subtype bills in 3 quarters; the bill itself was not read) | Part (2) | If it were P&L the restored 08-19 return would be about +17%, but the closure and the flat equity make that implausible; confirm at the founder gate with the archive's 08-19 bill (cross-check, option ii) |
| A2 | Momentum Sphinx's 08-12 value is right and the other two are stale (decided by the closure to the cent) | Part (2) | 0.03% error on 08-12 and downstream days |
| A3 | The archive job stops `live_anchor_unusable live_realized=non_usd` on this account today (inferred from code and the `unit_switch` flag; no job run) | Part (2) | If it does not stop, blocker (c) is moot, but (a) and (b) alone still block |
| A4 | Setting `csv_daily_returns.updated_at = now()` in the restore is wanted | Part (2) | Cosmetic; leave unset if the founder prefers a surgical write |
| A5 | Funding reaches about 08-02 on the 2026-11-28 derive (debug session, Railway log), so `live_first_day` is about 08-02 | Part (2) blocker (b) | If funding reaches later the first few window days could pass the `live_first_day` test, but not the whole window |
| A6 | A holdings snapshot is not mark grade and the 3 missing marks stay gaps | Part (3) | Founder may want them priced from snapshots |
| A7 | Cumulative return is unaffected by missing mark days (NAVMTM D-05 single-return carry) | Part (3) copy | Disclosure sentence would be wrong; verify in `nav_marks_apply.py` |
| A8 | `_mt5_unit`, `account_state`, `_btc_closes` are declared at function scope before the refusal sites, so hoisting the def is safe | Part (3) | If not, add declarations; planner greps |

## Open Questions

1. **Founder approval of the hand write.** What we know: no product path works today. What is unclear: whether the founder prefers the archive route (needs code plan, hole during the wait, 12-12 deadline). Recommendation: approve the closed-form write, keep the archive route as an optional cross-check plan.
2. **Which restored value for the three strategies if they should differ.** Their stored series are identical; the restore writes the same values to all three. Recommendation: same values (one account).
3. **Do the two private strategies with a gap day (2026-11-25) share the part-3 code path?** Not measured. Recommendation: the planner reads their venue before choosing test fixtures.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Supabase CLI (linked to PROD, read via Management API) | PROD reads | yes | 2.84.2 | - |
| Supabase MCP `execute_sql` | coordinator-specified read path | no (not exposed in this session) | - | the CLI form above, one query per call |
| Python analytics test env | part (3) tests | not run (research only) | - | planner confirms in the worktree |
| Railway deploy of part (1) | restore gate | not yet (PR #1430 open) | - | wait for deploy |

**Missing dependencies with no fallback:** the part-1 deploy (blocks the restore).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest (analytics-service, run only from `analytics-service/`), vitest (frontend) |
| Config file | existing (`analytics-service` pytest config, `vitest.config.ts`) |
| Quick run command | `cd analytics-service && python -m pytest tests/test_nav_marks_derive_apply.py -x` ; `npx vitest run src/lib/factsheet/unit-segments.test.ts` |
| Full suite command | `cd analytics-service && python -m pytest` ; `npm test` |

### Phase Requirements to Test Map
| Req | Behavior | Test Type | Automated Command | File Exists? |
|-----|----------|-----------|-------------------|-------------|
| SC-3 | restored values reproduce the opening level to the cent and 08-19 is a flow | unit (pure script) | new test over a synthetic series with the same shape (no real amounts) | Wave 0 |
| SC-3 | write refuses on a wrong marker, a NULL marker, a wrong row count | SQL guard test (neuter and see RED) | marker form `GUARD_TEST=mismatch|null` as in the runbook | form exists |
| SC-4 | a refusal after a successful equity read stores the mark | integration (derive harness `derive_ccxt_strategy`) | `pytest tests/test_nav_marks_derive_apply.py -k refus` plus a new arm | arm Wave 0 |
| SC-4 | rate-limit and timeout after the equity read keep the mark | integration | new arms | Wave 0 |
| SC-4 | KPI note renders days, muted, sentence case; malformed flag renders the unavailable line | component | new `FactsheetView.mark-gap.test.tsx` modeled on `FactsheetView.unrecovered-gap.test.tsx` | Wave 0 |
| SC-5 | PROOF-01 on each gate (neuter, see RED, restore from byte backup, `cmp`, GREEN) | all | recorded verbatim in the plan SUMMARY | - |

### Sampling Rate
- Per task commit: the quick commands. Per wave merge: both full suites plus mypy strict (`Agent gates include mypy`).
- Phase gate: full suites green before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] restore-values test (synthetic series, same closure invariant)
- [ ] part (3) derive arms (refusal, rate-limit, timeout keep the mark; no double refusal record)
- [ ] `FactsheetView.mark-gap.test.tsx`, `parseMarkGapDays` unit test, payload cache-key bump test if one exists
- [ ] grep of every test asserting "a refusal writes nothing" for marks

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | - |
| V3 Session Management | no | - |
| V4 Access Control | yes (PROD write path) | marker guard raising on wrong or NULL marker; reads and writes scoped to three strategy ids |
| V5 Input Validation | yes | the write's row-count and precondition asserts; the note parser tolerates malformed flags |
| V6 Cryptography | no | - |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Hand SQL on the wrong database | Tampering | marker query first, `IS DISTINCT FROM` guard, no `--` first line |
| Unscoped UPDATE | Tampering | strategy-id list plus date list, `ROW_COUNT = 54` assert, single transaction |
| Amounts in tracked text | Information disclosure | percentages and dates only; ids as placeholders; plan scripts read amounts at run time |
| Public disclosure of a malformed flag as silence | Repudiation | explicit "unavailable" line, not an empty render |

## Sources

### Primary (HIGH confidence)
- `analytics-service/services/okx_archive_job.py`, `okx_archive_rebuild.py`, `okx_archive_classify.py`, `job_worker.py`, `nav_marks.py`, `exchange.py`, `broker_dailies.py`, `funding_fetch.py` (read this session, line anchors above)
- `supabase/schema/functions/apply_okx_archive_rebuild.sql`; `docs/runbooks/okxhistory-go-live.md`
- `src/lib/factsheet/trade-fetch-provenance.ts`, `unit-segments.ts`, `fetch-and-build-payload.ts`, `src/app/factsheet/[id]/v2/MetricsColumn.tsx`, `page.tsx`; `DESIGN.md`
- PROD reads, 2026-11-28, marker named PRODUCTION: `strategies`/`api_keys` shape, `csv_daily_returns` window, `strategy_analytics` provenance and flags, `compute_jobs` (kind `okx_archive_rebuild`), `trades` PORTFOLIO rows, `funding_fees`, `allocator_holdings`

### Secondary (MEDIUM confidence)
- `.planning/debug/okx-headline-drop.md` (Railway log claims: funding reach, bill counts)
- `262-01-SUMMARY.md`, `CHANGELOG.md` entries for Phases 259 and 256

### Tertiary (LOW confidence)
- None beyond the assumptions log.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (no new dependency)
- Architecture (part 2 blockers, part 3 hoist): HIGH for (a), (b) and the part-3 code reading; MEDIUM for (c) (inferred, no job run)
- Restore values: MEDIUM-HIGH (exact closure to the cent; flow classification rests on A1)
- Pitfalls: MEDIUM

**Research date:** 2026-11-28
**Valid until:** 2026-12-05 for the restore (the window drifts out of the funding reach, the Q3 overlap closes about 2026-12-12, and the nightly reach reaches 09-05 about 2026-12-07)
