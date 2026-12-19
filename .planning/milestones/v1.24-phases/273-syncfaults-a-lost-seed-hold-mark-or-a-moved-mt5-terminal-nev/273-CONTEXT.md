# Phase 273: SYNCFAULTS — a lost seed-hold mark or a moved MT5 terminal never makes the next run skip data - Context

**Gathered:** 2026-12-10
**Status:** Ready for planning (founder ruling on the TODO-02 mechanism recorded 2026-12-10)

<domain>
## Phase Boundary

Two faults that leave stale state behind, both in `analytics-service`:

1. **TODO-02 (`[257-SEEDHOLD-DOUBLE-FAULT]`).** In `run_sync_trades_job` (`services/job_worker.py`) and `load_strategy_seed_hold` (`services/trade_resume.py`). When the provisional `set_strategy_fills_reread_bound` write fails, the run records its seed as `seed_hold_ms` in its own `compute_jobs.metadata` through `set_compute_job_seed_hold` (Phase 257, founder ruling 2026-11-28 "Job's private record (Recommended)"). The next run reads the mark from the latest `done` `sync_trades` row only. The span is lost on a set column with no stored fill once `cron_sync` or `POST /fetch-trades` stores a daily row, in these shapes:
   - (i) a later run's bound write and mark write both fail, so it ends `done` with no mark and hides an earlier mark. These are the two strict arms `[okx-set-C]` and `[bybit-set-C]` marked `RESIDUAL_DOUBLE_FAULT` in `analytics-service/tests/test_seedhold_bound.py`.
   - (ii) a run writes its mark and then ends `failed_final`. The reader reads `done` rows only.
   - (iii) a single run where the bound write and the mark write both fail and no earlier mark exists. The run leaves no record of its seed at all.
2. **VROB-04 (`[230-MT5-REGISTRY-CROSS-PROCESS-STALE]`).** In `services/mt5_client.py`. The per-process registries (`_MT5_TERMINAL_HOLDERS`, `_MT5_TERMINAL_HISTORY_SETTLED`, relaunch debt, scrub owed) are invalidated from the kept lease row (`holder`, `site`) after another process held the terminal, so `mt5_history_wait_due` returns True and the history wait is taken. A two-process test shows it.

In scope: the seed-hold reader and writer and their gate arms; the MT5 registry invalidation and its two-process test; deleting both TODOS entries in the ship PR; PROOF-01 (V-2).

Out of scope: `_fetch_raw_trades_okx` (editing it fires `[255-OKX-BEGIN-REACH-PROBE]`'s trigger), the Phase 232 seed rule, `api_keys.last_fetched_trade_timestamp` semantics (forward-only through `advance_sync_cursor`), any new anon-readable `data_quality_flags` key (Phase 255 "No new public key").

</domain>

<decisions>
## Implementation Decisions

### Seed-hold mechanism (TODO-02) — founder ruling 2026-12-10
- Founder ruling 2026-12-10 (AskUserQuestion, relayed by the coordinator), verbatim choice: **"Durable hand-off (Recommended)"**. The reader takes the newest `sync_trades` row that carries a mark across `done` and `failed_final`; a newer mark-less row whose run did not record its bound never hides it; a mark clears only once a later run records its bound. No hold on the daily writers, so daily-P&L freshness is unchanged. — **Reversibility:** one-way — a clear signal written to `compute_jobs.metadata` likely needs an additive fenced merge RPC (migration); `strategy_fills_reread_bounds` keeps no job id and R6 deletes its row, and `mark_compute_job_done` carries no metadata.
- Case (iii) (one run whose bound and mark writes both fail, with no earlier mark): try to close it through the job's own failure record (written by a different call than the mark write), making the next run floor its seed at the reach anchor (one over-fetching run, never a skipped span). If research shows that cannot hold, book (iii) as a named residual in `TODOS.md` (MEDIUM, data-integrity) and keep its arm xfailed with a named marker.
- Any migration passes migration-reviewer and rls-policy-auditor with no MEDIUM+ finding before merge, carries a catalogue-only verify block, and its timestamp sorts after the PROD ledger tip and every open phase's migration.

### Seed-hold reader scope (TODO-02) — founder ruling 2026-12-10 (second question)
- Founder ruling 2026-12-10 (AskUserQuestion, relayed by the coordinator), verbatim choice: **"Every status (Recommended)"**. Take the earliest mark on any `sync_trades` job row for the strategy, whatever its status, and clear it through `clear_compute_job_seed_hold` once a run has recorded its bound. — **Reversibility:** one-way — the clear is a new fenced RPC (migration). This refines the "across `done` and `failed_final`" wording above: research measured the literal reader RED 4/4 on a `failed_retry` row carrying a mark.
- Case (iii) is booked as `[273-SEEDHOLD-TRIPLE-FAULT]` (MEDIUM, data-integrity; the provisional bound write, the mark write and the epilogue bound write all fail in one run), with a strict xfail marker on its arm. Research measured that the job's own failure record cannot close it (the retry re-claims the same row and the claim clears `last_error`/`error_kind`).

### MT5 registries a handover clears (VROB-04) — founder ruling 2026-12-10
- Founder ruling 2026-12-10 (AskUserQuestion, relayed by the coordinator), verbatim choice: **"Two only (Recommended)"**. Clear only the holder record and the settled record. Keep relaunch debt and scrub owed, with a test that pins both survive a handover. — **Reversibility:** costly — relaunch debt and scrub owed are obligations whose stale TRUE is the safe direction (`routers/exchange.py` wizard scrub gate, `services/mt5_outage_alert.py` relaunch-debt page).
- ⛔ CORRECTED 2026-12-10: the Phase Boundary item 2 above and the ROADMAP/REQUIREMENTS wording listed relaunch debt and scrub owed among the registries invalidated; per this ruling they are NOT cleared.
- ⛔ CORRECTED 2026-12-10 (planning): the identity that proves a foreign hold is the kept lease row's `acquired_at` (rewritten on every grant), not `holder`+`site` equality, because the same holder and site can recur from a second process; `holder` and `site` are still read. This replaces the autonomously decided wording below.
- Named limit, not work: the lease is read before it is acquired, so another process that acquires AND releases between that read and this acquire is not seen. Closing it atomically needs the acquire RPC to return the predecessor (a migration); the founder left it as a named limit.

### Decided autonomously
- [MT5 registry] Q: "What invalidates the in-process registries after a cross-process handover?" → Selected: "The kept lease row (`holder`, `site`) as the ROADMAP names it: when the lease row shows another holder or site since this process last recorded the terminal, drop the holder, settled, relaunch-debt and scrub-owed entries for that terminal before `mt5_history_wait_due` is asked" — internal, in-process state only.
- [MT5 registry] Q: "Is a migration expected for VROB-04?" → Selected: "No. The lease row already keeps `holder` and `site` after release. If research finds a migration is needed, that is an escalation" — keeps the serial migration lane out.
- [Tests] Q: "Where do the gate arms live?" → Selected: "TODO-02 arms in `analytics-service/tests/test_seedhold_bound.py` (the two set-C arms lose the marker; a new `failed_final`-with-mark arm), VROB-04 in a new or existing MT5 test module with a two-process harness; each arm shown RED first" — test files only.
- [Venue docs] Q: "Which venue docs does the MT5 half read?" → Selected: "The MetaTrader 5 Python API docs (initialize, login, history_deals_get), per the standing rule for MT5 work" — research input only.

### Claude's Discretion
- Plan count and wave split. Standing rules: one executor per plan, PROOF-01 recorded verbatim in each plan SUMMARY, CI mypy strict at 2.4.0 in every analytics-touching pre-push check.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `load_strategy_seed_hold`, `parse_seed_hold`, `SEED_HOLD_KEY` in `services/trade_resume.py`; the seed-term block and `_write_seed_hold` in `run_sync_trades_job` (`services/job_worker.py`).
- `set_compute_job_seed_hold` (migration `20261128120000`), fenced like `set_compute_job_progress`; `mark_compute_job_done(p_job_id, p_claim_token)` flips status only and carries no metadata.
- `strategy_fills_reread_bounds` keeps no job id and the clear (R6) DELETEs the row, so "a later run recorded its bound" cannot be read back from the bound table after a clean run.
- The two-run harness in `tests/test_seedhold_bound.py` (`JobsStore`, `FlakyBounds`, `_run`, `_verdict`).
- `mt5_history_wait_due`, `mt5_terminal_holder`, the settled record in `services/mt5_client.py`; the Phase 230 lease row.

### Established Patterns
- Fail-safe direction: a malformed or unreadable mark lowers the seed to the reach anchor (one over-fetching run, never a skipped span); a read error fails the attempt as transient before anything is written.
- Job metadata is written only through single-statement, service-role-only merge RPCs (Phase 191 REFUSALRACE).

### Integration Points
- Daily-row writers (257-RESEARCH writer census): the worker's Phase 1 (held on a failed bound write), `cron_sync` (`routers/cron.py`), `POST /fetch-trades` (`routers/exchange.py`).

</code_context>

<specifics>
## Specific Ideas

257-RESEARCH rated "cron and /fetch-trades hold their daily store" (C8) as "Escalation item by CONTEXT, and not self-sufficient": it needs a record to key on.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.

</deferred>
