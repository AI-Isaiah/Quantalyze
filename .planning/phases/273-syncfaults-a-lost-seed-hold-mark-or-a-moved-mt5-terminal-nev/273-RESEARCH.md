# Phase 273: SYNCFAULTS - Research

**Researched:** 2026-12-10
**Domain:** analytics worker `run_sync_trades_job` (seed-hold mark, re-read bound), `compute_jobs.metadata` merge RPCs, and the per-process MT5 terminal registries behind the Phase 230 cross-process lease
**Confidence:** HIGH on the TODO-02 reader, clear signal and arm shapes (prototyped and measured in a scratch copy, see "Measurements"); MEDIUM on the migration SQL (written from the repo's own RPC pattern, not run on Postgres); MEDIUM on VROB-04 (design read from source, not prototyped; one atomicity window named)

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
Phase boundary (CONTEXT `<domain>`), verbatim:

Two faults that leave stale state behind, both in `analytics-service`:

1. **TODO-02 (`[257-SEEDHOLD-DOUBLE-FAULT]`).** In `run_sync_trades_job` (`services/job_worker.py`) and `load_strategy_seed_hold` (`services/trade_resume.py`). When the provisional `set_strategy_fills_reread_bound` write fails, the run records its seed as `seed_hold_ms` in its own `compute_jobs.metadata` through `set_compute_job_seed_hold` (Phase 257, founder ruling 2026-11-28 "Job's private record (Recommended)"). The next run reads the mark from the latest `done` `sync_trades` row only. The span is lost on a set column with no stored fill once `cron_sync` or `POST /fetch-trades` stores a daily row, in these shapes:
   - (i) a later run's bound write and mark write both fail, so it ends `done` with no mark and hides an earlier mark. These are the two strict arms `[okx-set-C]` and `[bybit-set-C]` marked `RESIDUAL_DOUBLE_FAULT` in `analytics-service/tests/test_seedhold_bound.py`.
   - (ii) a run writes its mark and then ends `failed_final`. The reader reads `done` rows only.
   - (iii) a single run where the bound write and the mark write both fail and no earlier mark exists. The run leaves no record of its seed at all.
2. **VROB-04 (`[230-MT5-REGISTRY-CROSS-PROCESS-STALE]`).** In `services/mt5_client.py`. The per-process registries (`_MT5_TERMINAL_HOLDERS`, `_MT5_TERMINAL_HISTORY_SETTLED`, relaunch debt, scrub owed) are invalidated from the kept lease row (`holder`, `site`) after another process held the terminal, so `mt5_history_wait_due` returns True and the history wait is taken. A two-process test shows it.

In scope: the seed-hold reader and writer and their gate arms; the MT5 registry invalidation and its two-process test; deleting both TODOS entries in the ship PR; PROOF-01 (V-2).

Out of scope: `_fetch_raw_trades_okx` (editing it fires `[255-OKX-BEGIN-REACH-PROBE]`'s trigger), the Phase 232 seed rule, `api_keys.last_fetched_trade_timestamp` semantics (forward-only through `advance_sync_cursor`), any new anon-readable `data_quality_flags` key (Phase 255 "No new public key").

Seed-hold mechanism (TODO-02), founder ruling 2026-12-10, verbatim:
- Founder ruling 2026-12-10 (AskUserQuestion, relayed by the coordinator), verbatim choice: **"Durable hand-off (Recommended)"**. The reader takes the newest `sync_trades` row that carries a mark across `done` and `failed_final`; a newer mark-less row whose run did not record its bound never hides it; a mark clears only once a later run records its bound. No hold on the daily writers, so daily-P&L freshness is unchanged. Reversibility: one-way, a clear signal written to `compute_jobs.metadata` likely needs an additive fenced merge RPC (migration); `strategy_fills_reread_bounds` keeps no job id and R6 deletes its row, and `mark_compute_job_done` carries no metadata.
- Case (iii) (one run whose bound and mark writes both fail, with no earlier mark): try to close it through the job's own failure record (written by a different call than the mark write), making the next run floor its seed at the reach anchor (one over-fetching run, never a skipped span). If research shows that cannot hold, book (iii) as a named residual in `TODOS.md` (MEDIUM, data-integrity) and keep its arm xfailed with a named marker.
- Any migration passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding before merge, carries a catalogue-only verify block, and its timestamp sorts after the PROD ledger tip and every open phase's migration.

Decided autonomously (CONTEXT), verbatim:
- [MT5 registry] The kept lease row (`holder`, `site`) as the ROADMAP names it: when the lease row shows another holder or site since this process last recorded the terminal, drop the holder, settled, relaunch-debt and scrub-owed entries for that terminal before `mt5_history_wait_due` is asked. Internal, in-process state only.
- [MT5 registry] No migration expected for VROB-04. The lease row already keeps `holder` and `site` after release. If research finds a migration is needed, that is an escalation.
- [Tests] TODO-02 arms in `analytics-service/tests/test_seedhold_bound.py` (the two set-C arms lose the marker; a new `failed_final`-with-mark arm), VROB-04 in a new or existing MT5 test module with a two-process harness; each arm shown RED first. Test files only.
- [Venue docs] The MetaTrader 5 Python API docs (initialize, login, history_deals_get), per the standing rule for MT5 work. Research input only.

### Claude's Discretion
- Plan count and wave split. Standing rules: one executor per plan, PROOF-01 recorded verbatim in each plan SUMMARY, CI mypy strict at 2.4.0 in every analytics-touching pre-push check.

### Deferred Ideas (OUT OF SCOPE)
None. Discussion stayed within phase scope.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| TODO-02 | A lost seed-hold mark never makes the next run seed past an unread span. Covers a failed mark write (i) and a run that wrote its mark and ended `failed_final` (ii). The two `RESIDUAL_DOUBLE_FAULT` arms (`[okx-set-C]`, `[bybit-set-C]`) turn GREEN with the marker removed; a new `failed_final`-with-mark arm; each RED first. Mechanism ruled "Durable hand-off". | Reader redesign (min over every row carrying the key), a fenced clear RPC (one migration), measured on a scratch prototype: the two set-C arms and a new failed_final arm GREEN, every other arm of the module unchanged. Case (iii) measured as NOT closable through the failure record; book it. |
| VROB-04 | After another process moves the MT5 terminal, this process no longer treats a key as settled and skips the history wait; the kept lease row invalidates the registries; a two-process test shows the wait is taken. | Detection design on the existing lease row (service_role already holds SELECT), placement inside `mt5_terminal_lease`, a subprocess two-process harness, and one conflict to rule on: dropping relaunch debt and scrub-owed is the UNSAFE direction. |
</phase_requirements>

## Summary

**TODO-02.** The two set-C arms fail at HEAD because shape C ends a mark-less run `done`, and the reader takes only the latest `done` row by `claimed_at`, so that row hides run 1's mark. A reader that takes the minimum over EVERY `sync_trades` row of the strategy that carries the key (any status) turns both set-C arms GREEN and breaks nothing else in the module (measured: `72 passed` with the markers ignored, against `70 passed, 2 xfailed` at HEAD). That reader alone is not enough: with no clear signal the mark never leaves, and every later run walks from run 1's walk start (measured on OKX and Bybit: runs 2, 3 and 4 all walk from `1778108400000`). So the clear is mandatory, and the only place the repo can write it is a new service-role-only RPC (Phase 191 REFUSALRACE convention: no Python read-modify-write of `compute_jobs.metadata`). The minimal clear signal is: after a run's provisional `set_strategy_fills_reread_bound` write LANDS, call one fenced RPC that strips `seed_hold_ms` from every `sync_trades` row of that strategy whose mark is at or above a floor the worker computes as `max(0, min(the bound floor it just wrote, the UNCLAMPED smallest mark it consumed))`, plus malformed marks. The floor must NOT be the bound floor alone: if the reader clamps a stale mark at the moving reach anchor (Pitfall 2), a first-sync mark never clears and every run walks from a creeping reach (measured, see "Measurements"). Measured with the unclamped-minimum floor: run 2 walks from run 1's walk start, runs 3 and 4 walk from their own seed, on a set column and on a first sync with the clock moved between runs. One migration is required; its shape is below.

**The ruling's literal reader was also run.** "Newest row carrying a mark across `done` and `failed_final`" passes everything the min reader passes (both set-C arms, the WR-02 arm, the new `failed_final` arm) but fails a `failed_retry`-carrying-mark shape 4 of 4 (an older row with a mark waits in `failed_retry` while a newer row runs). The min over every status is a deliberate widening that closes it (Open Question 2).

**Case (iii) cannot be closed through the failure record, and the part that matters is measured.** Ending the attempt FAILED does record the failure, but the retry (same row, re-claimed) re-derives its seed from the moved daily row and walks past the span: all four arms (OKX and Bybit, set column and first sync) are RED on the verdict `SEEDHOLD-WALK-START` on a prototype that returns FAILED on the triple fault. The remaining alternative, a reader of the append-only `compute_job_attempt_failures` ledger, was reasoned from the source and NOT built: the retry cannot read its own prior error from the row (the claim clears `last_error` and `error_kind`), the ledger is free text with no way to supersede a row, and a `failed_final` row flips the strategy to `failed` in the status bridge, a user-visible change for an internal RPC outage. Recommend booking (iii) as a named MEDIUM data-integrity residual with its arm xfailed under a new strict marker.

**VROB-04.** The lease row cannot give "someone else held since my record" from `holder` and `site` alone, for two reasons established by reading the SQL (not run): `acquire_mt5_terminal_lease` OVERWRITES `holder`, `site` and `acquired_at` on every grant and returns only a boolean (the predecessor is gone the instant this process is granted), and `holder`+`site` equality cannot tell a same-key, same-site second process from nobody. The sound no-migration design is: read the row BEFORE the acquire (service_role holds SELECT, so no migration), treat any refused acquire as proof of a foreign hold, record this process's own `acquired_at` after each grant, and compare the pre-read `acquired_at` against that record. It runs inside `mt5_terminal_lease`, so all seven lease sites get it and it runs before any `mt5_history_wait_due` or login. One window stays: another process acquiring AND releasing entirely between this process's pre-read and its first acquire. Closing it atomically needs the acquire RPC to return the predecessor, which is a migration (escalation, not recommended by default). **Conflict to rule on:** CONTEXT and the ROADMAP say to drop relaunch debt and scrub-owed on a handover. Both are obligations whose stale-true state is the safe direction and whose drop skips a scrub of a client's saved account data and silences an operator page (evidence below). Recommend dropping only the holder and settled entries and pinning that debt and scrub-owed survive.

**Primary recommendation:** plan three plans. (1) TODO-02 migration + SQL gate (`clear_compute_job_seed_hold`, serial migration lane, new function name, the shipped `set_compute_job_seed_hold` and its nine-arm gate untouched). (2) TODO-02 worker: min-over-rows reader, clear call after the provisional bound lands, arms RED first, (iii) booked. (3) VROB-04: peek + own-record + invalidation inside the lease, subprocess two-process harness. Plans 2 and 3 are independent of each other; plan 2 needs plan 1's migration applied only at PROD, not to run its tests (the worker tests fake the RPC).

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Seed-hold mark write (provisional bound failed) | API / Backend (`run_sync_trades_job`) | Database (`set_compute_job_seed_hold`) | Exists since 257; unchanged |
| Seed-hold read (min over rows carrying the key) | API / Backend (`load_strategy_seed_hold`) | Database (`compute_jobs`, service role) | Seed is computed in the worker; the table is service-role only (RLS deny-all) |
| Clear after the bound lands | Database (new fenced RPC) | API / Backend (one call after `_bound_owned`) | The repo forbids Python read-modify-write of `compute_jobs.metadata`, and the rows to clear are other jobs' rows |
| Re-read bound (durable record once landed) | Database (`strategy_fills_reread_bounds`, `set_strategy_fills_reread_bound`) | API / Backend | The existing arbitration R0 to R7; the mark is only the bridge while this write cannot land |
| MT5 handover detection | API / Backend (`mt5_terminal_lease`, `mt5_xlease`) | Database (`mt5_terminal_leases`, read-only SELECT) | The lease is the only code that sees an acquisition; the row is the only cross-process record |
| MT5 registries (holder, settled, debt, owed) | API / Backend (in-process, `mt5_client`) | — | Per-process by design; invalidation, not sharing |

## Standard Stack

No new libraries and no new packages. The work edits the repo's own modules and adds one SQL function. [VERIFIED: no import added in either scratch prototype; `analytics-service/requirements-dev.txt` pins `mypy==2.4.0` (grep this session)]

### Core
| Component | Where | Purpose | Why standard |
|-----------|-------|---------|--------------|
| `load_strategy_seed_hold`, `parse_seed_hold`, `SEED_HOLD_KEY` | `analytics-service/services/trade_resume.py:184-264` | The reader to redesign | Phase 257's reader; `type(value) is int and value >= 0` guard stays |
| seed-term block, `_write_seed_hold`, provisional bound write | `analytics-service/services/job_worker.py:2556-2752` (`run_sync_trades_job`) | Where the mark is read, written and where the clear call goes | The one handler |
| `set_compute_job_seed_hold` | `supabase/migrations/20261128120000_compute_job_seed_hold.sql`, snapshot `supabase/schema/functions/set_compute_job_seed_hold.sql` | Template for the new clear RPC | Fenced single-statement merge, REVOKE from PUBLIC, anon, authenticated; catalogue-only verify |
| `mt5_terminal_lease`, `acquire_terminal_xlease`, `XLeaseBackend` | `analytics-service/services/mt5_concurrency.py:414-619`, `services/mt5_xlease.py` | Where VROB-04's check lives | All seven production lease sites pass through it |
| `mt5_terminal_leases` | `supabase/migrations/20261126140000_mt5_terminal_lease.sql:60-93` | The kept row | `GRANT SELECT ON TABLE public.mt5_terminal_leases TO service_role;` |
| Two-run harness | `analytics-service/tests/test_seedhold_bound.py` (`JobsStore`, `FlakyBounds`, `_run`, `_verdict`) | TODO-02 arms | Exists, drives the real worker |
| Lease fakes | `analytics-service/tests/xlease_fakes.py` (`GrantingXLeaseBackend`, `FakeXLeaseBackend`) | VROB-04 arms | The seam is `services.mt5_xlease.set_xlease_backend_for_tests` |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| New `clear_compute_job_seed_hold` function | `CREATE OR REPLACE` of `set_compute_job_seed_hold` with a new parameter | Replacing the body invalidates the shipped migration's nine-arm gate (its twins edit migration 20261128120000) and a changed signature leaves two overloads for PostgREST to choose between. A new name leaves the shipped migration, its snapshot and its gate untouched. Use the new name. |
| Tombstone key on the clearing run's own row | Delete the key on the rows that carry it | A tombstone makes the reader compare `claimed_at` across rows and resolve a row carrying both keys after re-claims (the WR-02 ordering class). Deleting the key makes "live mark = row still carries the key" and the reader a plain min. Use the delete. |
| End the run FAILED on the triple fault | Book (iii) | Measured not to close it, plus a user-visible `failed` status. Book it. |
| Atomic acquire returning the predecessor (VROB-04) | Pre-read + own-record | Closes the window completely but is a migration in the serial lane plus a change to the `XLeaseBackend` protocol and every fake. Escalation, not default. |

**Installation:** none. **Tooling observed:** Python 3.14.3, pytest 9.0.2, local mypy 2.0.0 while CI pins `mypy==2.4.0`. [VERIFIED: shell this session]

## Package Legitimacy Audit

Not applicable: this phase installs no external packages. Packages removed: none. Packages flagged SUS: none.

## Architecture Patterns

### System Architecture Diagram (TODO-02)

```
queued sync_trades job (claimed: id, claim_token, metadata)
   |
   v
seed = min(column | stored-fill hw | daily hw, stored bound)         [existing]
   |
   v  (only when seed is not None)
HOLD READ  [CHANGED]  rows of this strategy, kind sync_trades, ANY status, whose metadata carries seed_hold_ms
   |      mark = min of the valid values; a malformed value floors the seed at the reach anchor;
   |      a read ERROR still fails the attempt as transient (WR-R2-01, unchanged)
   v
PROVISIONAL set_strategy_fills_reread_bound(unread = seed or reach anchor)
   |
   +-- raised --> hold the daily store, skip the fills read, phase2_failed
   |              write seed_hold_ms on THIS row (set_compute_job_seed_hold, unchanged)
   |              a failed mark write = residual (iii) when no earlier mark exists
   |
   +-- landed (owned) --> [NEW] clear_compute_job_seed_hold(job, token, recorded_ms = the floor just written)
   |                      strips seed_hold_ms from every sync_trades row of the strategy whose mark >= recorded_ms
   |                      (and from malformed marks). A failed clear only over-fetches once more.
   v
Phase-1 store, fills read, epilogue bound write (R4 advance / R6 clear)    [existing]

other writers between runs: cron_sync, POST /fetch-trades store daily rows (move the daily hw)
```

### System Architecture Diagram (VROB-04)

```
mt5_terminal_lease(terminal_key, holder, site)            [all seven production sites]
   |
   v  in-process asyncio lock acquired                    [existing]
   v
acquire_terminal_xlease:
   PRE-READ   SELECT holder, site, acquired_at, owner_token FROM mt5_terminal_leases   [NEW, service_role SELECT]
   poll acquire RPC ... a REFUSED acquire = another token holds it = foreign_seen = True   [NEW, no read needed]
   GRANT      -> POST-READ own acquired_at, remember it per terminal                      [NEW]
   |
   v
foreign = foreign_seen OR (pre-read row exists AND its acquired_at != my remembered acquired_at)
   |       a failed or missing read, or a local-only hold with no table = unknown = foreign (safe direction)
   v
if foreign: drop _MT5_TERMINAL_HOLDERS[tk] and _MT5_TERMINAL_HISTORY_SETTLED[tk]          [NEW]
            (relaunch debt and scrub-owed are NOT dropped, see Open Question 1)
   |
   v
before = mt5_terminal_holder(tk)  ->  body: mt5_history_wait_due(tk, holder) -> login -> read
```

### Recommended Project Structure (touch points)
```
analytics-service/
├── services/trade_resume.py     # load_strategy_seed_hold: min over rows carrying the key
├── services/job_worker.py       # clear call after the provisional bound lands; NEUTER block comments
├── services/mt5_xlease.py       # peek, own-record registry, foreign-since-record verdict
├── services/mt5_concurrency.py  # invalidation inside mt5_terminal_lease, reset hook for the new registry
└── tests/
    ├── test_seedhold_bound.py   # set-C arms lose the marker; failed_final-with-mark arm; (iii) arm under a new strict marker; clear arms
    ├── xlease_fakes.py          # peek on both fakes
    └── test_mt5_two_process.py  # NEW: subprocess two-process harness
supabase/
├── migrations/<ts>_clear_compute_job_seed_hold.sql
├── migrations/down/<ts>-rollback.sql
├── tests/test_clear_compute_job_seed_hold.sql
└── schema/functions/clear_compute_job_seed_hold.sql   # regenerated, never hand-edited
```

### Pattern 1: the reader (prototype-measured)
**What:** one query for the strategy's `sync_trades` rows, keep the rows whose `metadata` carries the key, return the minimum valid value; any invalid value returns the existing malformed shape.
**Prototype (python-side filter; measured GREEN on the two set-C arms):**
```python
result = (
    supabase.table("compute_jobs")
    .select("id, metadata")
    .eq("strategy_id", strategy_id)
    .eq("kind", "sync_trades")
    .execute()
)
marks, bad = [], False
for r in rows(result):
    md = r.get("metadata")
    if not isinstance(md, dict) or SEED_HOLD_KEY not in md:
        continue
    m = parse_seed_hold(md[SEED_HOLD_KEY])
    if m is None:
        bad = True
    else:
        marks.append(m)
if bad:
    return None, f"{strategy_id}: malformed {SEED_HOLD_KEY}", True
return (min(marks) if marks else None), None, False
```
**Production form:** filter server-side so the query does not ship every row's metadata. The repo already filters `metadata->>` paths with `.eq("metadata->>mode", ...)` (`services/okx_archive_fills_chain.py:230`) and uses `.not_.in_(...)`. The jsonb-presence filter to use is `.not_.is_("metadata->seed_hold_ms", "null")` (the `->` form keeps a JSON `null` value visible as a present-but-invalid mark; the `->>` form would hide it). [ASSUMED: postgrest-py 2.33.0 emits `metadata->seed_hold_ms=not.is.null` for that call; the plan's first task must print the built URL or run it against the local-stack lane]. Whatever filter is chosen, `_JobsQuery` in `tests/test_seedhold_bound.py` must implement that exact filter (it has no `not_` today, see Pitfall 6) or every arm is vacuous.
**Statuses:** no status filter. The ruling says "across `done` and `failed_final`". Measured on the prototype with a literal reader (`status in (done, failed_final)`, newest mark by `claimed_at`): the whole module including both set-C arms and the WR-02 arm `test_an_older_rows_retry_mark_outranks_a_newer_done_row` passes (there the marked row ends `done`), and so does the new `failed_final` arm; but a shape where the marked row waits in `failed_retry` while a NEW row B runs first fails 4 of 4 (`SEEDHOLD-WALK-START`, OKX and Bybit, set and first). The schema allows that shape (the in-flight unique index excludes `failed_retry`). A min over every row carrying the key passes all of it (`80 passed`: 72 module arms with markers ignored, 4 `failed_final`, 4 `failed_retry`-row). It is a superset of the ruling and removes every ordering and hiding question; surface it as a deliberate widening of the ruling's letter (Open Question 2) and give the `failed_retry`-row shape its own arm.

### Pattern 2: the clear
**What:** one claim-token-fenced RPC, called once after the provisional bound write returned `True` (owned), only when this run read a live mark (`_hold_ms is not None`, or a malformed one). It strips the key from every `sync_trades` row of the caller's strategy whose mark is at or above `p_recorded_ms`, and from malformed marks.
**Why "at or above a floor" is the right predicate, and which floor:** the run's provisional bound is written at its seed, and the seed was lowered to the smallest mark it read, so every consumed mark is at or above the bound floor and is covered by a durable bound that only moves earlier (R5 LEAST) until a complete run reads through it (R6). With the reach clamp of Pitfall 2 the bound floor can rise ABOVE a consumed mark (a first-sync mark is the reach anchor at write time, and the anchor moves with the clock): that mark is then older than anything the venue can still return, so it is covered too, but a clear keyed on the bound floor would leave it. The clear is therefore keyed on `min(bound floor, unclamped smallest consumed mark)`. Any mark at or above that value is covered either way (at or above the bound floor, or older than the reach and unreachable); a mark BELOW it (written after this run's read by a concurrent attempt) is not covered and is not cleared. [VERIFIED by grep of the R0 to R7 comment table, `supabase/migrations/20261126150000_strategy_fills_reread_bound.sql:22-33`: `-- R5  same key, value, not    LEAST of stored and new (the bound only moves earlier)` and `-- R6  same key, NULL, covers  delete (a complete run read through the stored bound)`; the provisional call passes `p_covers_from = None` (`job_worker.py:2634`), so it can only insert, replace or lower]
**Measured (prototype, real worker through the repo's harness):**
- Set column, OKX and Bybit, clock pinned. Without a clear, runs 2, 3, 4 walk `[1778108400000, 1778108400000, 1778108400000]` (never converges). With the clear, `[1778108400000, 1781910000000, 1781910000000]`.
- First sync and set column, OKX and Bybit, clock advanced 5, 6, 7 days between runs 2, 3, 4, with the reach clamp ON:
  - floor = bound floor only: first-sync arms never clear, OKX walks `[1776510000000, 1776596400000, 1776682800000]` and Bybit `[1753009200000, 1753095600000, 1753182000000]` (each run starts at the moving reach), mark left on the row. 2 of 4 arms RED.
  - floor = `min(bound floor, unclamped consumed min)`: OKX first `[1776510000000, 1783983600000, 1783983600000]`, Bybit first `[1753009200000, 1783983600000, 1783983600000]`, set arms (both venues) `[1778108400000, 1781910000000, 1781910000000]`; every mark cleared. 4 of 4 GREEN.
  - clamp OFF (no clamp at all): all 4 GREEN with the bound floor alone, which is why the 5-day moving-clock arm (not the pinned-clock arm) is the one the plan must require.
**SQL sketch (ASSUMED, not run on Postgres; one statement, a CASE guard because WHERE order is not guaranteed):**
```sql
CREATE FUNCTION public.clear_compute_job_seed_hold(
  p_job_id uuid, p_claim_token uuid, p_recorded_ms bigint
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE v_cleared integer;
BEGIN
  IF p_recorded_ms IS NULL OR p_recorded_ms < 0 THEN
    RAISE EXCEPTION '...' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  WITH me AS (   -- the fence: a live, owning run names the strategy
    SELECT strategy_id FROM public.compute_jobs
     WHERE id = p_job_id AND kind = 'sync_trades' AND status = 'running'
       AND claim_token IS NOT NULL AND claim_token = p_claim_token
  ), tgt AS (    -- deterministic lock order
    SELECT j.id FROM public.compute_jobs j JOIN me ON j.strategy_id = me.strategy_id
     WHERE j.kind = 'sync_trades' AND jsonb_typeof(j.metadata) = 'object'
       AND j.metadata ? 'seed_hold_ms'
       AND CASE WHEN jsonb_typeof(j.metadata->'seed_hold_ms') = 'number'
                THEN (j.metadata->>'seed_hold_ms')::numeric >= p_recorded_ms
                ELSE TRUE END
     ORDER BY j.id FOR UPDATE
  )
  UPDATE public.compute_jobs c SET metadata = c.metadata - 'seed_hold_ms'
    FROM tgt WHERE c.id = tgt.id;
  GET DIAGNOSTICS v_cleared = ROW_COUNT;
  RETURN v_cleared;
END $$;
```
The planner decides the return type (count or boolean) and whether a failed fence is distinguishable; the worker already knows it is owned from the bound write, so a count is enough.

### Anti-Patterns to Avoid
- **A tombstone key on the clearing run's row.** Reintroduces `claimed_at` ordering and the same-row-both-keys ambiguity after a re-claim.
- **Python read-modify-write of `compute_jobs.metadata`.** Phase 191 REFUSALRACE. Every `.table("compute_jobs")` use in the service is a SELECT or an insert of a new row (257-04 SUMMARY grep result); keep it so.
- **Clearing on "a later `done` row exists".** A mark-less `done` row is exactly shape C, the arm that must go GREEN.
- **Dropping relaunch debt or scrub-owed on a handover.** See Open Question 1.
- **Holding the daily writers.** Excluded by the ruling.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Metadata update on a finished row | A PostgREST `.update()` in Python | A single-statement `SECURITY DEFINER` RPC modelled on `set_compute_job_seed_hold` | Lost-update class removed in Phase 191; the gate census pins "no direct update" |
| Cross-process "who held it" | A second lease table or a heartbeat file | The existing `mt5_terminal_leases` row (`acquired_at`) | The row is already the shared record; service_role has SELECT |
| Mark ageing | A TTL or timestamp inside the mark | The clear plus the existing reapers | Retention below is automatic |
| Two "processes" in one pytest process | `importlib.reload` of `mt5_client` | A subprocess per process (precedent `tests/test_mt5_concurrency.py:191`) | Registries are module globals; project rule: never `importlib.reload` in tests |

**Key insight:** the bound table is already the durable record; the mark is only a bridge for the window in which the bound cannot be written. The clear is therefore "the bound landed", not a timer.

## Runtime State Inventory

Not a rename or migration phase. Omitted.

## Common Pitfalls

### Pitfall 1: a reader without a clear never converges
**What goes wrong:** every later run re-reads from the old mark forever (a full over-fetch per run; on Bybit up to the 420 s deadline each time). **Measured:** runs 2, 3 and 4 all walk from `1778108400000` on both venues. **Avoid:** ship the reader and the clear together, and give the clear its own arm (run 3 walks from its own seed). **Warning sign:** the same `since_ms` in consecutive runs' `fetch_raw` calls.

### Pitfall 2: a mark older than the venue's reach
**What goes wrong:** marks live 30 days on `done` rows and 90 days on `failed_final` rows (retention below). OKX's reach is 93 days (`OKX_FILLS_REACH_DAYS: int = 93`), Binance's 85, Bybit's lookback 365 with a 730-day history cap (`BYBIT_EXECUTION_HISTORY_DAYS: int = 730`, refusal `start_too_old`). A mark lowers the seed below the reach, so the walk starts where the venue cannot answer. **Avoid:** clamp the hold term at `_reach_anchor_ms` (`hold = max(mark, _reach_anchor_ms)`), the same reasoning the epilogue uses for `"-infinity"` (`job_worker.py:2998-3005`). [ASSUMED: how the OKX reader behaves for a `since_ms` older than 93 days was not run; the clamp is the safe form either way, and an arm with a mark older than the reach pins it].
**⛔ The clamp interacts with the clear, and this was measured.** The anchor moves with the clock, so a first-sync mark (the anchor at write time) is always below the clamped term on a later run. The clear keyed on the bound floor then never matches it, and every run walks from a creeping reach (OKX `[1776510000000, 1776596400000, 1776682800000]`, mark left on the row). The clear MUST key on the UNCLAMPED smallest consumed mark (`min(bound floor, unclamped min)`, Pattern 2). A pinned-clock arm cannot see this; the plan requires a moving-clock first-sync arm (clock advanced between runs 2, 3 and 4), measured GREEN with the unclamped floor.

### Pitfall 3: ending FAILED to record the double fault
Measured RED (see "Case (iii)"). Also user-visible: a `failed_final` sync row makes the status bridge write `failed` for the strategy unless a strictly later `done` of the same kind supersedes it (`sync_strategy_analytics_status`, branch (b), comments at `supabase/schema/functions/sync_strategy_analytics_status.sql:265-275, 728-744`). The worker already refuses FAILED where numbers are published (`job_worker.py` follow-on enqueue block, `_nothing_published`).

### Pitfall 4: lock order in the clear
The clear locks several rows of one strategy; `mark_compute_job_failed`'s cascade locks descendants in ascending order (`_fan_in_lock_rows`). Take the clear's locks in one `ORDER BY id ... FOR UPDATE` pass (sketch above) so migration-reviewer has no deadlock finding to raise. The row's `updated_at` is bumped by `compute_jobs_set_updated_at_trigger` (`supabase/schema/baseline.sql:17859`); `grep` for any reader of `updated_at` on `done` rows before writing the migration.

### Pitfall 5: the reader on a mocked supabase
Other suites drive `run_sync_trades_job` with `table("compute_jobs")` returning a bare `MagicMock`; `rows(MagicMock)` iterates an empty list, so a new reader chain returns "no mark" there and nothing in those suites changes. [VERIFIED: `tests/test_okxtrades_cursor.py` `_make_supabase` routes only `trades`, `strategy_analytics`, `strategy_fills_reread_bounds`; every other name returns `MagicMock()`]. The new clear RPC is only called when a live mark was read, so those suites never reach it.

### Pitfall 6: `_JobsQuery` must model the new filter
`_JobsQuery` supports `select`, `eq`, `in_`, `order`, `limit` only (`tests/test_seedhold_bound.py:305-349`). A reader using `.not_.is_(...)` needs a `not_` property and `is_` there, and the fake must apply it, or the arms pass without exercising the filter.

### Pitfall 7: the pinned clock
A scratch module outside `tests/test_seedhold_bound.py` does not get its autouse `_pinned_clock`; the first-sync reach anchors then use the real clock and the arms mislead. Import the fixture or keep the new arms in that module. (Hit and corrected during this research.)

### Pitfall 8 (VROB-04): the acquire overwrites its own evidence
`acquire_mt5_terminal_lease` sets `holder`, `site` and (for a new token) `acquired_at` on every grant and returns only a boolean (`supabase/schema/functions/acquire_mt5_terminal_lease.sql`, `ON CONFLICT ... DO UPDATE SET owner_token, holder, site, acquired_at = CASE ...`). Reading the row after the grant shows this process's own values.

### Pitfall 9 (VROB-04): `holder` + `site` equality is not proof
The same key in two processes at the same site (the worker and a replica both deriving key K) has equal `holder` and `site` yet may have recycled the terminal in between (`recycle_terminal_process` stamps `HOLDER_UNKNOWN`, `mt5_client.py` `_note_terminal_holder` docstring). `acquired_at` is distinct per grant (`CASE WHEN l.owner_token IS NOT DISTINCT FROM EXCLUDED.owner_token THEN l.acquired_at ELSE now() END`), so it is the identity to compare; `holder` and `site` stay as the human-readable pair in the log line.

## Code Examples

### The worker call (shape; not yet in the repo)
```python
# after `_bound_owned = await db_execute(lambda: _set_bound(_provisional_unread_ms, None))`
# returned True, and only when this run read a live or malformed mark:
if _bound_owned and _hold_consumed:
    def _clear_hold() -> int:
        res = ctx.supabase.rpc(
            "clear_compute_job_seed_hold",
            {
                "p_job_id": job["id"],
                "p_claim_token": job.get("claim_token"),  # unconditional, as SEED_HOLD_RPC's token is
                # the UNCLAMPED smallest consumed mark, not the clamped bound floor alone (Pitfall 2);
                # 0 when only a malformed mark was seen; never negative (Deribit's seed can be -1)
                "p_recorded_ms": max(0, min(_provisional_unread_ms, _consumed_unclamped_min))
                if _consumed_unclamped_min is not None else 0,
            },
        ).execute()
        return int(res.data or 0)
    try:
        await db_execute(_clear_hold)
    except Exception as exc:  # noqa: BLE001  best-effort: a failed clear only over-fetches once more
        logger.error("sync_trades: could not clear the seed-hold mark for strategy %s (%s)",
                     strategy_id, type(exc).__name__)   # strategy id and exception class only
```
`_hold_consumed` is a flag set where `_hold_ms` and `_hold_read_failed` are computed (`job_worker.py:2589-2613`); it must be initialised beside `_bound_read` (`:2496`) because the hold block only runs when `fills_since_ms is not None`. A run whose seed is `None` (it walks from the reach) does not read marks, so it does not clear them either: a live mark then waits for the next run that has a seed, which reads it, over-fetches once and clears it. That is the safe, lazy direction and costs nothing in the normal path (no mark, no call); reading marks on a `None`-seed run too is a refinement, not a requirement.

**The floor passed to the clear.** In the prototype's `p_recorded_ms`, shown here as the expression the plan should use: `max(0, min(_provisional_unread_ms, _consumed_unclamped_min))` when a valid mark was consumed, and `0` when only a malformed mark was seen (that run's seed was floored at the reach, which covers every reachable instant, so clearing every numeric mark is covered). `_consumed_unclamped_min` is the smallest mark BEFORE any reach clamp. The `max(0, ...)` matters: Deribit's seed can be `-1` (the 255 side observation: the bound parses to `-1` after a reach-0 epilogue), and the clear's `p_recorded_ms < 0` guard (22023) would otherwise raise on every Deribit run that consumed a mark. Give it an arm.

### The two-process harness (shape)
```python
# parent: spawns two children with subprocess.Popen([sys.executable, "-I", child.py], stdin/stdout PIPE)
# child: imports services.mt5_concurrency, services.mt5_client, services.mt5_xlease;
#        installs a sqlite-file-backed XLeaseBackend (acquire / renew / release / peek with the SQL
#        semantics of FakeXLeaseBackend + acquired_at); reads JSON commands on stdin.
# P1: lease(holder=K, site=derive) -> _note_terminal_holder(tk, K); note_mt5_history_settled(tk)
#     report mt5_history_wait_due(tk, K) == False        # premise
# P2: lease(holder=K2 or same K + same site)            # the handover
# P1: lease(holder=K, site=derive) -> inside: report mt5_history_wait_due(tk, K)
#     post-fix: True (wait taken). pre-fix: False -> RED line "MT5-HANDOVER-WAIT: ..."
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Mark read from the latest `done` row by `claimed_at` (257 WR-02) | Min over every row carrying the key; clear by RPC once the bound lands | this phase | Hiding and ordering questions disappear |
| Registries per process, lease serializes only | Registries invalidated from the lease row on a foreign hold | this phase | A skipped history wait after a handover is closed |

**Deprecated/outdated:** the `RESIDUAL_DOUBLE_FAULT` marker's text ("hides any earlier mark", "Permanent") and the NEUTER block lines H1 to H8 in the `test_seedhold_bound.py` module docstring name the `done`-only reader (H3 neuters `.eq("status", "done")`, which no longer exists after the redesign); re-point them in the same plan with a dated intent-change note.

## Measurements (this session; scratch copies of `analytics-service/` outside the repo, nothing committed)

All run from `analytics-service/` with `python3 -m pytest ... -q -p no:cacheprovider`. Venues OKX and Bybit; states `set` (set column, no stored fill) and `first` (first sync). Clock pinned by the module's autouse fixture.

| Measurement | Result |
|-------------|--------|
| HEAD, whole `tests/test_seedhold_bound.py` | `70 passed, 2 xfailed in 17.19s` |
| HEAD, the two set-C arms with `--runxfail` | RED on `SEEDHOLD-WALK-START: okx set C: run 2 walked from since_ms=1781913600000 (walk start 1781910000000), after run 1's walk start 1778108400000` (Bybit twin the same) |
| HEAD, new shape (ii): run 1 writes its mark, ends `failed_final`, a daily row lands | 4 of 4 RED (okx/bybit x set/first) |
| HEAD, shape (iii): run 1's bound writes fail AND the mark write fails, then a daily row lands | 4 of 4 RED (okx/bybit x set/first); the `nullseed` state is GREEN (Phase 232 bootstrap anchor) |
| Prototype reader (min over rows, any status), module run with `--runxfail` | `72 passed` (both set-C arms GREEN, no other arm moved) |
| Prototype reader, shape (ii) | 4 of 4 GREEN |
| Prototype reader WITHOUT a clear, runs 2, 3, 4 | walks `[1778108400000, 1778108400000, 1778108400000]` on both venues (never converges) |
| Prototype reader WITH the clear | walks `[1778108400000, 1781910000000, 1781910000000]` on both venues |
| Prototype that returns FAILED on the triple fault, then the retry (same row re-claimed, RPCs recovered, a daily row moved) | 4 of 4 RED: `SEEDHOLD-WALK-START: okx set F-A retry: run 2 walked from since_ms=1781913600000 (walk start 1781910000000), after run 1's walk start 1778108400000` and three twins |
| Prototype WITH the clear, first sync and set column, clock advanced 5, 6, 7 days, reach clamp ON, floor = bound floor | 2 of 4 RED (both first-sync arms never clear; walks creep with the reach) |
| Same, floor = `min(bound floor, unclamped consumed min)` | 4 of 4 GREEN, every mark cleared |
| LITERAL ruling reader (newest mark across `done` + `failed_final`), module + shape (ii) + a `failed_retry`-carrying-mark shape, markers ignored | module 72 + shape (ii) 4 passed; the `failed_retry` shape 4 of 4 RED (`SEEDHOLD-WALK-START`) |
| MIN reader (any status), same three groups | `80 passed` |
| MT5 baseline `tests/test_mt5_concurrency.py tests/test_mt5_xlease.py tests/test_mt5_handover.py tests/test_mt5_read.py` | `197 passed in 131.90s` |

Not measured: Binance and Deribit arms of (ii) and (iii) (the matrix at HEAD covers them for the mark-written case; the plan should run all four venues), the SQL on a Postgres, mypy 2.4.0 (local is 2.0.0), the VROB-04 design (read from source only).

## Case (iii): can it close through the job's own failure record? Verdict: no, book it

What the row records on failure and what a successor can see, from the source read this session:
- `mark_compute_job_failed(p_job_id, p_error, p_error_kind, p_claim_token)` sets `status` (`failed_retry` below `max_attempts`, `failed_final` at it or for `permanent`), `last_error`, `error_kind`, `next_attempt_at`, and inserts one append-only row into `compute_job_attempt_failures` (`supabase/schema/functions/mark_compute_job_failed.sql`). `error_kind` is checked against `'transient', 'permanent', 'unknown'`; `max_attempts integer DEFAULT 3 NOT NULL` (`supabase/schema/baseline.sql:1964`), backoff 30 s, 2 min, 10 min.
- A same-row retry cannot see its own previous error: `claim_compute_jobs_with_priority` sets `last_error = NULL` and `error_kind = NULL` on every re-claim and keeps `metadata` (`supabase/schema/functions/claim_compute_jobs_with_priority.sql`, the `-- M-1137/M-1138` lines). Only `compute_job_attempt_failures` survives, and it is append-only with no clear.
- A new row after `failed_final` can read the old row's `last_error` for 90 days, but if a retry ended `done` nothing is left but the ledger.
- A `failed_final` sync row flips the strategy to `failed` through `sync_strategy_analytics_status` unless a strictly later `done` of the same kind supersedes it.
- Measured: the retry re-derives its seed from the moved daily row and walks past the span.

So FAILED alone does not close (iii); closing it would need a reader of the free-text ledger, a sentinel parse, and a way to supersede an append-only row, plus a user-visible status change. What actually has to fail for (iii) to occur is three writes in ONE run (the provisional bound write, the mark write, AND the epilogue bound write, which repairs a single failure seconds later, 257-RESEARCH Pitfall 1), with no earlier live mark and a set column with no stored fill (or a first sync). The two existing ERROR lines already name it for an operator: `"sync_trades: could not record the re-read bound for strategy %s (%s) before the read; ..."` and `"sync_trades: could not write the seed-hold mark for strategy %s (%s) after the re-read bound write failed; ..."` (`job_worker.py:2679, 2716`).
**Recommendation:** book `[273-SEEDHOLD-TRIPLE-FAULT]` (MEDIUM, data-integrity, owner founder decision, trigger: `set_strategy_fills_reread_bound` and `set_compute_job_seed_hold` both failing for a whole run with no earlier live mark), keep the arm as a strict xfail under a new marker (`RESIDUAL_TRIPLE_FAULT`, `raises=AssertionError`), and reuse the module's `RESIDUAL_DOUBLE_FAULT` constant name only if renamed (its two current parameters lose it). Delete `[257-SEEDHOLD-DOUBLE-FAULT]` from `TODOS.md` in the ship PR and name it in the CHANGELOG entry.

## TODO-02 plan inputs

### Migration shape and constraints
- **Required: yes.** One additive function, plain `CREATE FUNCTION` (new name, a collision fails loud), `SECURITY DEFINER`, `SET search_path = public, pg_catalog`, fenced on the caller's running row and non-NULL claim token (the `set_compute_job_progress` fence), non-negative `p_recorded_ms` raising SQLSTATE 22023, `REVOKE ALL ... FROM PUBLIC, anon, authenticated` then `GRANT EXECUTE ... TO service_role`, a catalogue-only verify block (pg_proc, proconfig, `has_function_privilege`, `aclexplode`; it reads no table, so it applies on schema-only shared TEST), `SET LOCAL lock_timeout = '3s'`. Template: `supabase/migrations/20261128120000_compute_job_seed_hold.sql` (read in full).
- **Verify block must not be data-dependent:** `scripts/lint-migration-data-dependence.mjs` refuses a new data-reading `DO` guard.
- **Rollback:** `supabase/migrations/down/<ts>-rollback.sql`, manual, `DROP FUNCTION IF EXISTS`, with the ledger-row note the 257 rollback carries (`supabase/migrations/down/20261128120000-rollback.sql`).
- **SQL gate:** `supabase/tests/test_clear_compute_job_seed_hold.sql`, `RED-UNDER` and `RED-UNDER-M` twins on every arm, a single-frame `RAISE` identity per arm, `RED-UNDER-SETUP` apply list as in `supabase/tests/test_compute_job_seed_hold.sql`. Arms: catalogue/ACL; clears marks at or above the floor and keeps marks below; keeps every other metadata key; stale token, NULL token and non-running status clear nothing; non-object metadata untouched; another strategy's rows untouched; another kind's rows untouched; malformed marks cleared; input guard 22023; single-statement shape.
- **Snapshot:** `supabase/schema/functions/clear_compute_job_seed_hold.sql` is generated by `npm run schema:functions` (`-- @generated by scripts/dump-sql-functions.ts`); never hand-edit.
- **Censuses a new annotated gate file moves** (the 257 plan 02 list is the template, but Phase 279 changed the re-dump mechanism, so re-measure rather than copy): `scripts/mutation-floors.mjs` (`FILES_FLOOR`, `ARMS_FLOOR`, `WAIVED_CEILING` stays 0), `src/__tests__/gate-family-meta.test.ts`, `src/__tests__/lint-sql-gates.test.ts`, `src/__tests__/mutation-annotation-parser.test.ts`, `src/__tests__/mutation-runner-floors.test.ts`, `scripts/baseline-content-drift-check.mjs` (functions-compared floor), `scripts/dump-sql-functions.ts` (`NAME_SET_RATCHET` rows). Read the floors by symbol: `grep -nE '^export const (FILES_FLOOR|ARMS_FLOOR|WAIVED_CEILING)' scripts/mutation-floors.mjs`; never restate a number. Since Phase 279 a migration the dump does not carry yet reads as a green `awaiting-redump` row; confirm in `scripts/baseline-content-drift-check.mjs` and CHANGELOG `[0.133.150.0]` before editing any floor for it.
- **Reviews before merge:** migration-reviewer and rls-policy-auditor clean (no MEDIUM+). PROD applies automatically once `apply-test` succeeds (no human stop), so every review precedes the merge.
- **Timestamp.** `origin/main` newest migration is `20261207120000_prod_prober_dispatch.sql` (listed with `git ls-tree` on `origin/main` after `git fetch`). Open PRs (`gh pr list`) are all dependency bumps; `git log --remotes --since=10.days --diff-filter=A -- supabase/migrations` shows no unmerged migration. **Not measured:** the PROD ledger tip, and unpushed migrations in other worktrees. The planner must re-measure both (marker query first, then a PROD read through the MCP, never the CLI link) and pick a timestamp strictly after `max(PROD tip, origin/main tip, every other open phase's migration)`, re-picked from `origin/main` immediately before the single CI run. Phases 267, 269, 275 and 276 are open and could add one.

### Retention (how long a mark survives)
`DELETE FROM compute_jobs WHERE status = 'done' AND created_at < now() - interval '30 days'` (`supabase/migrations/20260515113853_retention_crons_safe.sql:196-199`) and `DELETE FROM compute_jobs WHERE status IN ('failed_final', 'failed_retry') AND COALESCE(next_attempt_at, created_at) < now() - interval '90 days'` (`supabase/migrations/20260515210200_retention_crons_high_hardening.sql:255-257`; `failed_final` sets `next_attempt_at = now()`, so it lives 90 days). Later migrations name both only in comments. [VERIFIED: grep of `supabase/migrations` for the two job names this session]. A `done` row carrying a mark therefore loses it at 30 days: bounded residual, already accepted in 257; state it in the SUMMARY. Orphaned `running` rows are terminalized to `failed_final` by the orphan reaper, which is a way shape (ii) arises without any handler failure.

### Test harness changes (`analytics-service/tests/test_seedhold_bound.py`)
1. Remove `marks=RESIDUAL_DOUBLE_FAULT` from the `okx-set-C` and `bybit-set-C` params (`:536`, `:544`); the arms then run GREEN unmarked (measured). Keep the constant's definition only if the (iii) arm reuses it; otherwise rename (see the verdict section).
2. Hand-off shape `E` (failed_final-with-mark): add a param to `_HANDOFF_PARAMS`, or a sibling test, that runs run 1 (bound RPC persistent, mark written), `jobs.finish("job-run1", "failed_final")`, then run 2; verdict `_verdict(label, r2.out, _run1_walk_ms(venue, state))`. Measured RED at HEAD, GREEN on the prototype, all four okx/bybit x set/first.
3. (iii) arm: run 1 with `jobs.rpc_error` set and `FlakyBounds(PERSISTENT)` (so the provisional, the mark and the epilogue writes all fail), then recovery and a daily row, then run 2; strict xfail under the new marker. Measured RED at HEAD (4 of 4 on okx/bybit set/first).
   2b. `failed_retry`-row arm (new, measured RED under the literal reader, GREEN under the min reader): row A writes its mark and ends `failed_retry`; a new row B runs first with the RPCs recovered and a daily row stored; verdict at A's walk start. Needed whichever reader the founder picks (GREEN, or a strict xfail under the literal fallback).
4. Clear arms (new): (a) run 3 walks from its own seed after run 2 landed its bound (the convergence arm; measured); (a2) the MOVING-CLOCK first-sync version: `ex._now_ms` advanced 5, 6, 7 days between runs 2, 3, 4 with the reach clamp on, every mark cleared and runs 3 and 4 walking from their own seed (measured; this is the arm the bound-floor-only clear fails); (b) the clear is NOT called by a run that read no mark (extends `test_a_clean_run_writes_no_seed_hold`); (c) a mark below the recorded floor survives; (d) a failed clear RPC is logged at ERROR (strategy id and exception class only) and the run finishes; (e) an orphan answer (`_bound_owned` False) writes no clear; (f) a malformed mark is cleared once a run lands its bound at the reach anchor (floor `0`); (g) a mark older than the reach is clamped to the anchor; (h) Deribit with a seed of `-1`: the clear floor is `max(0, ...)` and the RPC is never asked for a negative floor. (a2) needs the clock re-pinned per run through `monkeypatch.setattr(ex, "_now_ms", ...)`; the module's autouse `_pinned_clock` only sets one value.
5. `JobsStore` gains `clear_rpc` (fence on the running row's non-NULL equal token, strip the key from every row of the strategy whose mark is `>= p_recorded_ms` or not an int) and `_wire` routes the new RPC name; `_JobsQuery` gains whatever filter the production reader uses (Pitfall 6).
6. Python-to-SQL parity: extend `_PARITY_NAMES` style pin so the new RPC name, its three parameters and the key are read from `supabase/schema/functions/clear_compute_job_seed_hold.sql` (the existing parity arm is the template, `test_seedhold_bound.py` `SNAPSHOT_PATH` block).
7. NEUTER block (docstring): H2 and H3 are stale after the reader changes; re-point them. New neuters for PROOF-01 (V-2), each with cp backup and cmp restore: N1 make the reader return only the newest `done` row's mark (the pre-fix shape): both set-C arms and the failed_final arm go RED with the named verdict; N2 skip the clear call (`if _bound_owned and _hold_consumed:` becomes `if False:`): the convergence arm goes RED; N3 change the clear predicate to clear everything: arm (c) goes RED; N4 remove the reach clamp: arm (g) goes RED.

### Census of suites that encode the `done`-only reader
`grep -rIl "seed_hold|SEED_HOLD|load_strategy_seed_hold"` over `analytics-service src scripts supabase .github docs TODOS.md CHANGELOG.md`: code and tests are `analytics-service/services/trade_resume.py`, `analytics-service/services/job_worker.py`, `analytics-service/tests/test_seedhold_bound.py`; the TS tests (`src/__tests__/mutation-annotation-parser.test.ts`, `mutation-runner-floors.test.ts`, `gate-family-meta.test.ts`, `lint-sql-gates.test.ts`) and `scripts/dump-sql-functions.ts`, `scripts/baseline-content-drift-check.mjs`, `scripts/mutation-floors.mjs` mention it only in currency notes for the SQL gate census. No other Python suite asserts the reader's query shape or status filter. The one parity pin is the RPC-snapshot test inside `test_seedhold_bound.py`. [VERIFIED: grep this session]

## VROB-04 plan inputs

### The registries and who reads them
`_MT5_TERMINAL_HOLDERS: dict[str, str]` (`mt5_client.py:723`), `_MT5_TERMINAL_HISTORY_SETTLED: dict[str, str]` (`:885`), `_MT5_TERMINAL_RELAUNCH_DEBT: set[str]` (`:843`), `_MT5_TERMINAL_SCRUB_OWED: set[str]` (`:984`). `mt5_history_wait_due(terminal_key, holder)` is False only when the holder is real, equals `mt5_terminal_holder(terminal_key)` and equals the settled record (`:941-962`); its only production call is `job_worker.py:9899`, INSIDE `async with mt5_terminal_lease(...)` (`:9881-9885`, `holder=ctx.key_row.get("id")`, `site=SITE_DERIVE`). `_note_terminal_holder` already drops the settled record when the terminal is stamped for a different holder (`:805-806`), so dropping the pair is an existing, tested operation. The lease sites are the closed set in `services/mt5_handover.py:128-143` (`SITE_DERIVE`, `SITE_BALANCE`, `SITE_HOLDINGS`, `SITE_BACKFILL`, `SITE_VALIDATE_WIZARD`, `SITE_VALIDATE_WORKER`, `SITE_HEAL`, `SITE_TERMINAL_SCRUB`, `SITE_VALIDATION_LIVENESS`).

### The lease row (Phase 230)
Table, verbatim: `terminal_digest text PRIMARY KEY, owner_token uuid NULL, holder text NOT NULL, site text NOT NULL, acquired_at timestamptz NOT NULL, expires_at timestamptz NOT NULL` (`supabase/migrations/20261126140000_mt5_terminal_lease.sql:60-66`), `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role; GRANT SELECT ON TABLE public.mt5_terminal_leases TO service_role;` (`:92-93`). Release, verbatim: `SET owner_token = NULL, expires_at = now() WHERE terminal_digest = p_terminal_digest AND owner_token = p_owner_token;` so `holder`, `site` and `acquired_at` stay (`supabase/schema/functions/release_mt5_terminal_lease.sql`, viewed in full). Renew touches only the expiry, verbatim: `UPDATE public.mt5_terminal_leases SET expires_at = now() + make_interval(secs => p_ttl_s) WHERE terminal_digest = p_terminal_digest AND owner_token = p_owner_token;` (`supabase/schema/functions/renew_mt5_terminal_lease.sql:39-42`, Read), so `acquired_at` survives a renew and the identity comparison is not disturbed by the renew loop. Acquire overwrites all three on a new token (Pitfall 8), and every acquisition mints a fresh `uuid4` token (`acquire_terminal_xlease`, `mt5_xlease.py:652-680`), so a process's every grant carries a new `acquired_at`, which is why the own-record is refreshed after each grant. The client has only `acquire`, `renew`, `release` on `XLeaseBackend` (`mt5_xlease.py:208-217`, Read), so there is no read today.

### Design (recommended; no migration)
1. Add `peek(digest) -> LeaseRow | None` to the backend seam (a SELECT of `owner_token, holder, site, acquired_at` through `db_execute`, never raising: an error or a missing table returns "unknown").
2. In the acquire loop, before the first acquire and again on every refused acquire (the existing `refusals` counter already proves a foreign token held the row), read the row. A refusal alone sets `foreign_seen = True`.
3. After the grant, `peek` once more to learn this process's own `acquired_at`, store it per terminal in a new registry in `mt5_xlease.py` (added to `_reset_xlease_state_for_tests`, which `reset_terminal_state_for_tests` already calls, `mt5_concurrency.py:348-371`).
4. `foreign = foreign_seen or (pre-read row present and pre-read acquired_at != my stored own acquired_at) or (the read failed) or (no own record yet and a row exists)`. A local-only hold (`cross_process=False`, the missing-RPC path) has no table to read: treat as unknown = foreign, which re-waits (the safe direction, and cross-process serialization is already absent there).
5. In `mt5_terminal_lease`, right after the grant and BEFORE `before = mt5_terminal_holder(terminal_key)` (`:559`), if `foreign`: `_MT5_TERMINAL_HOLDERS.pop(tk)` and `_MT5_TERMINAL_HISTORY_SETTLED.pop(tk)` through one new function in `mt5_client.py` (the registries are module-private; a function beside `reset_...` keeps the write door single) and one WARNING carrying the two lease literals only (`holder`, `site` are an api_key_id or a closed literal and a closed site; never the key, host, port or digest, the T-153.3-20 rule).
6. **Effect on the handover row:** after the pop, `before` is `None`, so any successful login in the body writes a handover row with `previous_holder = HOLDER_UNKNOWN` (`mt5_concurrency.py:613-619`), where today a stale `before == after` writes none. That is honest ("this process does not know") and the planner should state it. Alternative (not recommended by default): set the holder registry to the lease row's foreign `holder` instead of popping it, which makes the handover row name the real previous holder; it changes recorded rows and needs its own arm.
7. **Granting default backend** (`tests/conftest.py:167-198`, installed for every unit test): `GrantingXLeaseBackend.peek` must return a row consistent with its own last acquire so the roughly 17 lease-driving modules keep today's behaviour; `FakeXLeaseBackend.peek` reads its `rows` and needs an `acquired_at`. Census of backend implementations in tests: `tests/xlease_fakes.py` (2), plus module-local backends in `tests/test_mt5_xlease.py` (49 hits for `XLeaseBackend`/`class .*Backend`), `tests/test_mt5_validation_liveness.py` (4) and `tests/test_mt5_xlease_live.py` (3). Making `peek` optional (`getattr`) is rejected: a missing peek would read as "unknown = foreign" and re-wait in every test that uses a bare backend.
8. **Window left open:** another process acquiring AND releasing between this process's pre-read and its first acquire (a whole hold with no refusal observed). A hold needs at least an acquire RPC, a body and a release RPC inside one RPC round trip of this process, so it is narrow but not zero. Closing it atomically needs `acquire_mt5_terminal_lease` to return the predecessor's `acquired_at`, a migration (a new function name or a drop-and-create, since a return type cannot be replaced) plus a `XLeaseBackend.acquire` contract change. Verdict: escalate only if the founder wants the window closed; the recommended design is strictly better than today and fails safe.

### Open Question 1 (conflict, needs a ruling): do not drop relaunch debt or scrub-owed
CONTEXT says drop all four. Evidence against dropping the last two:
- `mt5_client.py:830-842` and `:984`: debt is cleared only by "a house-verified session snapshot", scrub-owed only after "a scrub that DELETED with `refused == 0` ... and that was then followed by a house-verified relaunch". Both are obligations, so a stale TRUE costs one extra relaunch or scrub, a stale FALSE skips one.
- `routers/exchange.py:1317`: `if mt5_scrub_owed(terminal_key) or mt5_relaunch_debt(terminal_key):` pays the owed scrub before a wizard validation probe; dropping skips it and leaves a client's saved account data on the terminal. `services/ingestion/mt5.py:298` reads both; `services/mt5_relogin.py:2238` and `:2560` gate the heal tick on debt; `services/mt5_outage_alert.py:100` pages on `mt5_relaunch_debt` (`SOURCE_RELAUNCH_DEBT`), so a dropped debt silences the page.
- The failure VROB-04 names is only the skipped history wait, which needs the holder and settled entries dropped.
**Recommendation:** drop `HOLDERS` and `HISTORY_SETTLED` only; add arms that pin debt and scrub-owed SURVIVE a foreign handover; record the divergence from CONTEXT's autonomous decision and from the REQUIREMENTS/ROADMAP sentence in CONTEXT and ROADMAP both (the project's deviation policy: record the reason and the override where decisions are tracked, never just one). If the founder insists on the literal sentence, the safe literal reading is "re-evaluate" (a debt re-asserted), not "clear".

### Two-process test (literal)
The registries are module globals, so two in-process "processes" share them and cannot show a stale registry. Use one subprocess per process (precedent: `tests/test_mt5_concurrency.py` runs a fresh subprocess to assert on `sys.modules`, `subprocess.run` at `:191`), `-I` isolated mode, JSON lines over pipes, and a sqlite-file-backed lease backend with the SQL semantics of `FakeXLeaseBackend` plus `acquired_at`. Arms: (1) handover by a different holder; (2) handover by the same holder and same site (identity must be `acquired_at`, so a holder+site comparison would call this "unchanged", which is why the test exists); (3) no handover: P1 leases twice, nobody else, the wait is NOT taken (RED if the fix always invalidates); (4) the peek raises: wait taken; (5) debt and scrub-owed survive the handover. **RED first:** neuter `foreign` to `False` (or remove the pop call): arm 1 and 2 go RED with a named line (`MT5-HANDOVER-WAIT: ...`), restore with `cp` from a byte backup, `cmp`, GREEN. Pre-fix, arm 1 fails because nothing outside the process touches its registries (reasoned from the code, not run: the defect is a missing check).

### MetaTrader 5 Python API documentation (read this session)
- `history_deals_get`: three forms, `history_deals_get(date_from, date_to, group="GROUP")`, `history_deals_get(ticket=TICKET)`, `history_deals_get(position=POSITION)`; "Return None in case of an error." [CITED: https://www.mql5.com/en/docs/python_metatrader5/mt5historydealsget_py]
- `login`: "Connect to a trading account using specified parameters."; "If the password is not set, the password saved in the terminal database is applied automatically."; returns "True in case of a successful connection to the trade account, otherwise – False." [CITED: https://www.mql5.com/en/docs/python_metatrader5/mt5login_py]
- `initialize`: "Establish a connection with the MetaTrader 5 terminal."; login omitted: "If not specified, the last trading account is used."; timeout default 60 000 ms. [CITED: https://www.mql5.com/en/docs/python_metatrader5/mt5initialize_py]
- **The three pages and the overview page say nothing about history availability, a history download, a terminal cache, or what happens to history when the terminal switches accounts.** That is documentation silence, not a finding that history is unaffected. The settle wait (`mt5_history_wait_due`, `_MT5_HISTORY_WAIT_S`) rests on the repo's own Phase 164.6.6.3 record and observation, not on these pages; the research does not claim the vendor documents it.

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest 9.0.2 (Python 3.14.3), async tests via the repo's pytest config; SQL gates via `psql` plus the mutation runner |
| Config file | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` (mypy) |
| Quick run (TODO-02) | `cd analytics-service && python3 -m pytest tests/test_seedhold_bound.py -q -p no:cacheprovider` (HEAD: `70 passed, 2 xfailed in 17.19s`) |
| Quick run (VROB-04) | `cd analytics-service && python3 -m pytest tests/test_mt5_concurrency.py tests/test_mt5_xlease.py tests/test_mt5_handover.py tests/test_mt5_read.py tests/test_mt5_two_process.py -q -p no:cacheprovider` (HEAD, four existing modules: `197 passed in 131.90s`) |
| Type gate (CI, `.github/workflows/ci.yml:4802`) | `cd analytics-service && mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` with `mypy==2.4.0` (local 2.0.0 is not binding; CI is) |
| Full suite | `cd analytics-service && python3 -m pytest -q -p no:cacheprovider` (pytest only from `analytics-service/`; known local-only failures: quantstats pin and missing xdist, see the 257-04 SUMMARY) |
| SQL gate (if the migration is added) | `scripts/local-stack/run.sh up` lane for `sql-tests`; `node scripts/mutation-runner/run.mjs` for the annotated twins; `node scripts/lint-sql-gates.mjs --self-test`; `node scripts/baseline-content-drift-check.mjs`; `npm run schema:functions` then `npx tsx scripts/dump-sql-functions.ts --check` |

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| TODO-02 | `okx-set-C`, `bybit-set-C` GREEN unmarked | unit (real worker, fakes) | `python3 -m pytest tests/test_seedhold_bound.py -q -p no:cacheprovider -k "set-C"` | yes (marker removal) |
| TODO-02 | `failed_final`-with-mark arm | unit | `... -k "TestSeedHoldHandOff and E"` (name chosen by plan) | Wave 0: new |
| TODO-02 | run 3 converges after the clear; clear scope arms (floor, orphan, malformed, reach clamp) | unit | `... -k "TestSeedHoldClear"` | Wave 0: new |
| TODO-02 | (iii) stays RED under its strict marker | unit | `... -k "triple"` | Wave 0: new |
| TODO-02 | the clear RPC's SQL | SQL gate | `psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/test_clear_compute_job_seed_hold.sql` on the local-stack lane | Wave 0: new |
| VROB-04 | wait taken after a foreign hold (two processes) | subprocess two-process | `python3 -m pytest tests/test_mt5_two_process.py -q -p no:cacheprovider` | Wave 0: new |
| VROB-04 | debt and scrub-owed survive; no over-invalidation; peek failure re-waits | unit + subprocess | same | Wave 0: new |

### Sampling Rate
- **Per task commit:** the matching quick run above plus the strict mypy command.
- **Per wave merge:** both quick runs, the existing 24-arm matrix and 16 mechanism pins unchanged, `node scripts/lint-sql-gates.mjs --self-test`.
- **Phase gate:** full analytics suite plus mypy 2.4.0 plus the SQL lane green before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `tests/test_seedhold_bound.py`: `JobsStore.clear_rpc`, `_JobsQuery` filter parity, shape E, (iii) arm, clear arms, parity pin for the new snapshot
- [ ] `tests/xlease_fakes.py`: `peek` on both fakes; `tests/test_mt5_xlease.py`, `test_mt5_validation_liveness.py`, `test_mt5_xlease_live.py`: module-local backends gain `peek`
- [ ] `tests/test_mt5_two_process.py` with the child script
- [ ] `supabase/tests/test_clear_compute_job_seed_hold.sql` and its census edits

### PROOF-01 (V-2) recording
Each plan SUMMARY records verbatim: the neuter edit, the command, the RED line, the restore (`cp` from a byte backup, then `cmp`), and the GREEN line. Never `git checkout`, `git restore` or `git stash` on uncommitted work.

## Security Domain

`security_enforcement` is not set to false in `.planning/config.json`, so this applies.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | No new auth path |
| V3 Session Management | no | — |
| V4 Access Control | yes | The new RPC is service_role-only: `REVOKE ... FROM PUBLIC, anon, authenticated`, catalogue verify block, claim-token fence on the caller's own running row, strategy derived from that row (a caller cannot name another strategy) |
| V5 Input Validation | yes | `p_recorded_ms` non-negative bigint (22023); every stored mark parsed by `parse_seed_hold` (`type(value) is int`, non-negative); the SQL cast sits behind a `jsonb_typeof` CASE so a malformed value cannot abort the clear |
| V6 Cryptography | no | The lease digest is an existing sha256 of the terminal key; nothing new |
| V7 Error handling and logging | yes | Strategy id and exception class only, never exception text or fill content (existing pin `test_a_failed_seed_hold_write_is_logged_and_the_run_finishes`); VROB-04 log carries the closed holder and site literals only, never host, port, key, digest or account |
| V8 Data protection | yes | The mark lives in `compute_jobs` (RLS deny-all, `compute_jobs_deny_all`), never in anon-readable `data_quality_flags` (Phase 255 "No new public key") |

### Known Threat Patterns (inputs for the plan's threat model)
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| T1: a stale or forged claim token clears another run's marks | Tampering | fence on a running row with an equal, non-NULL token (arms for stale, NULL, non-running) |
| T2: the clear removes a mark whose span is NOT covered (data loss: a skipped span) | Tampering / Integrity | clear only marks at or above the floor the run just recorded, only after the bound write returned True (owned), never on an orphan answer; arm (c) and an orphan arm |
| T3: a mark that never clears (full over-fetch every run, Bybit deadline) | Denial of service | the clear itself; a failed clear logs ERROR and over-fetches once; reaper bound 30 and 90 days; reach clamp |
| T4: a malformed mark forces a reach-floor re-read on every run | DoS | the clear removes non-numeric marks once a run lands its bound at the reach anchor |
| T5: a cast error in the clear aborts it for every strategy | DoS | CASE-guarded cast, arm with a string, array, scalar and JSON-null mark |
| T6: the clear locks rows in an order that deadlocks with the fan-in cascade | DoS | one `ORDER BY id ... FOR UPDATE` pass |
| T7: the RPC reachable through PostgREST by anon or authenticated | Elevation of privilege | REVOKE and the verify block, ACL arm with a post-apply GRANT twin |
| T8: the clear's caller supplies a floor that is too high (clears marks it does not cover) | Tampering | the worker passes only `_provisional_unread_ms`, the value it just wrote; the RPC cannot verify it, so the invariant lives in the arm that pins the argument against the bound write's argument |
| T9 (VROB-04): a stale registry skips the history wait after a foreign hold (a partial history read, a permanent "<2 usable daily-return days" stamp, 164.6.6.3 D-15) | Integrity | the invalidation; arms for same holder, different holder, read failure |
| T10 (VROB-04): dropping scrub-owed or relaunch-debt leaves a client's saved account data on the terminal and silences the outage page | Information disclosure / Integrity | do not drop them (Open Question 1); arm pins survival |
| T11 (VROB-04): the pre-read to first-acquire window | Integrity | named residual, closure is the atomic-acquire migration (escalation) |
| T12 (VROB-04): the peek discloses lease contents | Information disclosure | service_role SELECT only, the fields read are the closed literals, nothing is logged beyond them |

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python 3 | all tests | yes | 3.14.3 | — |
| pytest | all tests | yes | 9.0.2 | — |
| mypy | CI type gate | yes (local only) | 2.0.0 (CI pins 2.4.0) | CI is binding; run the CI command, not a local verdict |
| Node | SQL-gate censuses | yes | v25.8.1 | — |
| psql | SQL gate | yes | 18.6 | — |
| Supabase CLI | local lane | yes | 2.84.2 | — |
| Docker | local-stack and pg-lane for the SQL gate | client present (29.9.2); daemon not exercised this session | — | Start only for the migration plan, and stop the stack and clean up when finished (standing rule) |

**Missing dependencies with no fallback:** none found. **Not used this session:** Docker, any PROD or TEST database, any Railway variable.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | postgrest-py 2.33.0 builds `metadata->seed_hold_ms=not.is.null` from `.not_.is_("metadata->seed_hold_ms", "null")` | Pattern 1 | The server-side filter returns every row or none; mitigated by the python-side filter form measured here and by the first task printing the URL |
| A2 | The clear SQL (CASE-guarded cast, single statement with an ordered lock CTE) behaves as sketched | Pattern 2 | A review finding or an error on first apply; mitigated by the SQL gate on the local-stack lane before merge |
| A3 | The OKX reader misbehaves or refuses for a `since_ms` older than its 93-day reach | Pitfall 2 | The reach clamp is wasted but harmless |
| A4 | `updated_at` of finished `compute_jobs` rows has no reader that a bump would confuse | Pitfall 4 | A dashboard shows a changed timestamp; grep before writing the migration |
| A5 | PROD's ledger tip equals `origin/main`'s newest migration `20261207120000` | Timestamp | A migration sorted below the PROD tip applies out of order; re-measure |
| A6 | The VROB-04 detection design (pre-read, refusal proof, own `acquired_at`, `foreign` verdict) closes the skip except for the named window | VROB-04 design | Not prototyped; the two-process harness is its gate |
| A7 | Another process's complete hold inside one RPC round trip is rare in practice | VROB-04 window | The residual is larger than stated; the atomic-acquire escalation closes it |
| A9 | A floor of `0` for a malformed-only read clears only covered marks (the run's seed was floored at the reach anchor, so every reachable mark is covered; a concurrent mark below the reach is unreachable) | Pattern 2 | A mark written concurrently between this run's read and its clear is cleared although its span was not read; the window is one run's read-to-bound interval and the in-flight index allows one running row per strategy, so only a retry of another row could write it |
| A8 | `GrantingXLeaseBackend.peek` can be made consistent with its own last acquire without changing any of the roughly 17 lease-driving modules' assertions | VROB-04 | Some module asserts a handover row that a `before=None` now changes; run the four existing MT5 modules first |

## Open Questions (RESOLVED)

1. **Relaunch debt and scrub-owed on a handover (conflict with CONTEXT, REQUIREMENTS and ROADMAP).** Recommendation: drop `HOLDERS` and `HISTORY_SETTLED` only and pin that the other two survive. Needs the founder's ruling or an explicit recorded override in both CONTEXT and ROADMAP. Evidence above. **RESOLVED 2026-12-10:** founder ruling "Two only (Recommended)" (273-CONTEXT.md): drop holder and settled only; debt and scrub-owed survive, pinned.
2. **Reader scope versus the ruling's letter.** The ruling says "newest row carrying a mark across `done` and `failed_final`". The recommended reader is the minimum over every row carrying the key, any status. Measured: the literal form passes the module, the WR-02 arm (its marked row ends `done`) and the `failed_final` arm, and fails only a shape where the marked row waits in `failed_retry` while a newer row runs (4 of 4 RED); the min form passes all. They agree whenever marks are monotone (each run lowers its seed to the marks it read). State the widening in the plan so it is a decision and not drift. If the founder holds to the literal wording, the fallback is the literal reader plus a booked residual for the `failed_retry` shape, and that arm stays as a strict xfail. **RESOLVED 2026-12-10:** founder ruling "Every status (Recommended)" (273-CONTEXT.md): the min over every status.
3. **Atomic acquire for VROB-04.** Recommend not now. Escalate if the founder wants the pre-read window closed. **RESOLVED 2026-12-10:** the founder left the window as a named limit, not work (273-CONTEXT.md).
4. **Booking text for (iii).** Recommend the id `[273-SEEDHOLD-TRIPLE-FAULT]`; confirm at ship that no code, test, runbook or CLAUDE.md names `[257-SEEDHOLD-DOUBLE-FAULT]` (grep the repo, not only `TODOS.md`; the marker text in `test_seedhold_bound.py` and the rollback file's comment name it today). **RESOLVED 2026-12-10:** booked as `[273-SEEDHOLD-TRIPLE-FAULT]` per the founder (273-CONTEXT.md); the ship writes the entry and deletes the closed ones.
5. **PROD ledger tip and other open phases' migrations** were not measured (Assumption A5). **RESOLVED 2026-12-10:** measured by the orchestrator: PROD tip `20261207120000`, open PR #1508 carries `20261209150000`; plan 273-01 uses `20261210120000`, re-picked at ship.

## Project Constraints (from CLAUDE.md)

- Never install or recommend the two banned packages (`react-native-international-phone-number`, `react-native-country-select`); none involved.
- Supabase CLI here is linked to PRODUCTION: run the marker query (`SELECT shobj_description(oid, 'pg_database') ... FROM pg_database WHERE datname = current_database()`) before any write; PROD reads through the MCP only; this research touched no database.
- Migrations: every merge touching `supabase/migrations/**` applies to TEST first and then to PROD with no human stop; review before merge; verify blocks must not be data-dependent.
- Pin gates, never restate floors: read `FILES_FLOOR`, `ARMS_FLOOR`, `WAIVED_CEILING` by symbol from `scripts/mutation-floors.mjs`; `WAIVED_CEILING` stays 0.
- CHANGELOG entry for every ship, written before the push in the same commit as the VERSION bump (`VERSION` and `package.json` byte-equal); never write the CI skip tokens in a commit message or PR body, even to deny them.
- Ship deletes the `TODOS.md` entries it closes, in the same PR, and names them in the CHANGELOG entry: `[257-SEEDHOLD-DOUBLE-FAULT]` and `[230-MT5-REGISTRY-CROSS-PROCESS-STALE]`. LOW and Info survivors are not booked in `TODOS.md`.
- Verification uses `verified_at_sha` and `drift_subjects`, never `covered_digest` or `covered_files`.
- Public repo with `.planning/` tracked: no secrets, PROD ids, home paths or account numbers in tracked text.
- Memory rules that bind this phase: PROOF-01 neuter with byte backups (never `git checkout/restore/stash` on uncommitted work); `grep -a`; pytest only from `analytics-service/`; never `importlib.reload` in tests; CI mypy strict belongs in every analytics-touching brief and pre-push check; no AI authorship attribution trailers; one executor per plan; Docker cleanup after use.
- `AGENTS.md`: Next.js guidance does not apply (no frontend work).

## Sources

### Primary (HIGH confidence)
Opened with the Read tool, with the ranges used:
- `analytics-service/services/trade_resume.py` (full), `analytics-service/services/job_worker.py:2440-2860, 3925-4001`, `analytics-service/services/mt5_client.py:600-1019`, `analytics-service/services/mt5_concurrency.py:300-650`, `analytics-service/services/mt5_xlease.py:205-216`, `analytics-service/services/mt5_handover.py:124-148`
- `analytics-service/tests/test_seedhold_bound.py` (full)
- `supabase/schema/functions/set_compute_job_seed_hold.sql:8-37`, `supabase/schema/functions/renew_mt5_terminal_lease.sql` (full), `supabase/schema/functions/sync_strategy_analytics_status.sql:262-300, 724-754`, `supabase/migrations/20261126140000_mt5_terminal_lease.sql:56-98`, `supabase/migrations/20260515210200_retention_crons_high_hardening.sql:240-260`
- `.planning/milestones/v1.23-phases/257-*/257-RESEARCH.md:1-200`

Viewed with shell `cat`, `sed -n` or `grep -n` (the content was seen, but the ranges quoted above for these are from the tool's printed line numbers, not a Read call; treat the tag as one step weaker): `analytics-service/services/job_worker.py:2985-3045, 3270-3405, 3860-3905, 9860-9950`, `analytics-service/services/mt5_xlease.py:160-300, 650-844`, `analytics-service/tests/test_okxtrades_cursor.py:117-330`, `analytics-service/tests/xlease_fakes.py:1-140`, `supabase/migrations/20261128120000_compute_job_seed_hold.sql`, `supabase/migrations/down/20261128120000-rollback.sql`, `supabase/tests/test_compute_job_seed_hold.sql` (header and arms 1 to 3), `supabase/migrations/20260515113853_retention_crons_safe.sql:185-215`, `supabase/migrations/20261126150000_strategy_fills_reread_bound.sql` (the R0 to R7 comment table and arm bodies by grep), `supabase/schema/baseline.sql:1964, 17855-17859` (grep output), and the snapshots `supabase/schema/functions/{mark_compute_job_failed,mark_compute_job_done,set_compute_job_progress,claim_compute_jobs_with_priority,acquire_mt5_terminal_lease,release_mt5_terminal_lease,defer_compute_job,record_compute_job_attempt_error}.sql`
- `.planning/milestones/v1.23-phases/257-*/` `257-RESEARCH.md:200-340` (candidate table, C4 hand-off measurement), `257-CONTEXT.md:60-94`, `257-02-SUMMARY.md:1-60`, `257-04-SUMMARY.md` (full)
- `TODOS.md` entries `[257-SEEDHOLD-DOUBLE-FAULT]` (line 276) and `[230-MT5-REGISTRY-CROSS-PROCESS-STALE]` (line 1044)
- Scratch measurements (above), run from copies of `analytics-service/` outside the repository

### Secondary (MEDIUM confidence)
- MetaTrader 5 Python API pages: `history_deals_get`, `login`, `initialize` (cited above); the overview page was fetched and states nothing on history or account switching

### Tertiary (LOW confidence)
- None used. The research-plan and Context7 seams were not used: no external library question arose and the Context7 server requires authentication; the vendor docs were fetched directly.

## Metadata

**Confidence breakdown:**
- TODO-02 reader, clear, arms: HIGH. Prototyped on the real worker through the repo's own harness; every number above is a run.
- TODO-02 migration SQL: MEDIUM. Pattern-derived, not run on Postgres.
- Case (iii) verdict: HIGH for "FAILED does not close it" (measured), MEDIUM for the full list of alternatives (ledger reader reasoned, not built).
- VROB-04: MEDIUM. Read from source; the harness is the gate; one window named.
- Pitfalls: HIGH for 1, 3, 5, 6, 7 (measured or read); MEDIUM for 2, 4.

**Research date:** 2026-12-10
**Valid until:** 2026-12-24 (fast-moving: other v1.24 phases may add migrations and move the censuses; re-measure the migration tip and the floors at plan time)
