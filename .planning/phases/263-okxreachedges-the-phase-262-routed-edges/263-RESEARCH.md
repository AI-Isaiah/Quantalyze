# Phase 263: OKXREACHEDGES - Research

**Researched:** 2026-12-01
**Domain:** analytics-service derive and composite persist (Python, pandas, PostgREST fakes), one PROD data repair (SQL), venue API semantics (Deribit, sFOX, MT5)
**Confidence:** HIGH for SC-2 and SC-3 (code read, design prototyped and executed in this session, then restored byte for byte); MEDIUM-HIGH for SC-1 (code paths verified, no PROD read was possible from this agent); MEDIUM for SC-4 (code and API docs verified, the PROD gap measurement is a plan task)

Public repo: this file carries no PROD ids, amounts, account numbers or home paths. Ordinals, percentages and dates only.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**SC-1 — per-key rows (founder decision, relayed by the coordinator 2026-12-01)**
- **Verbatim coordinator answer:** "SC-1: take option A, rows and USD segment both. That matches the founder's 262 ruling "Rows and chart line (Recommended)", applied to the same account and values. Send me the exact write plan before you run it. After the write, recompute through the product path and report before and after per book."
- Option A as offered: write Phase 262's founder-approved restore table (the 18 values the three OKX strategies hold bit-identically on 2026-08-02..08-19 since 2026-11-28 18:23Z) into all 72 key-mode rows (4 keys x 18 days), and the same 18 points into each key's USD unit segment in its `allocator_equity_derived` `key_inputs:<key>` payload, in ONE guarded transaction with 262's guards: marker query first and inside the block, clock outside 00:00-01:45 UTC, in-flight compute-job check for the 4 keys and their books, exact `float8send` before-capture and match (never default float text; 262's first attempt failed on 15-digit text), ROW_COUNT and post-update bit-equality checks, a rollback file, `updated_at` stamped. 08-20..08-26 stay 0. Then recompute each of the 4 allocator books through the product path, and report before and after per book.
- **Reversibility:** costly. It is a PROD data write; the rollback file restores the captured bytes.
- The exact write plan (SQL, guards, expected counts, rollback) goes to the coordinator BEFORE it runs, and runs only after the coordinator's go. Proof before PROD: the kit runs on a throwaway lane (`scripts/pg-lane/run.sh`), positive run, rollback, and each refusal variant neutered (RED), restored from a byte backup (`cp`, `cmp`), GREEN.
- Evidence for "same values": within the window the 4 keys' stored values equal each other within 4e-9 a day and equal the strategies' pre-restore funding-only values (window -0.0913% everywhere, so the same base); on Sep..Nov the three strategy keys' key rows equal their strategy rows exactly.
- Durability check after the next nightly derive (after 01:45 UTC): the 72 rows and 72 segment points still hold the values.

**SC-2 — the OKX composite member**
- **Bound and preserve.** The OKX member's `combine_realized_and_funding` call passes `realized_reach_start=_okx_bills_reach_day(_now_utc)` (the same helper and expression the single-key derive uses), so no member day before the bills reach is built from funding alone. AND the composite persist (`run_stitch_composite_job`, the upsert plus `_reconcile_full_delete` plus the in-span gap deletes) deletes no stored composite row dated before that reach when an OKX member is present: stored history older than the reach is kept, exactly as 262 keeps a single-key strategy's pre-reach rows.
- Rejected: bound only (turns "fabricated" into "deleted" because the stitch owns its series wholesale); degrade the OKX member (a member older than 93 days would degrade on every derive, and a degraded member's days still leave the composite).
- Trade-off, stated: on a composite with an OKX member, a stored row older than the reach that a shrunk member window would otherwise remove (the F5(a) case) stays. Accepted: the reach makes those days unreadable, so keeping beats deleting.
- The test drives the real stitch persist, with the real combine, an OKX member whose funding reaches before the reach, and a stored composite row before the reach; it asserts that row survives unchanged and no payload day before the reach is funding-only. RED on the 262 code.
- PROD has no OKX composite member (re-measured 2026-12-01: every `strategy_keys` member is Deribit), so nothing on PROD changes when this ships.

**SC-3 — the sparse first mark**
- The starting design is 262-REVIEW-FIX's candidate: on OKX the bills walk saw the reach day, so a reach day with no bill and no funding record is a known zero realized day, and the input can carry it so the first mark keeps a base and its stored row is not named in the delete span. The researcher confirms it against the GC1-01 leading-edge rule and may replace it with a narrower rule if this one breaks an existing arm.
- Must stay green: `TestNightlyFirstMarkRow`, `TestMarkedDeriveKeepsTheFirstMarkRow`, and `test_nav_marks_derive_apply.py::test_a_stale_realized_row_inside_the_marked_span_is_deleted` (the gap-row deletion). The new arm is RED on the 262 code.

**SC-4 — mark refusals on Deribit, sFOX and MT5**
- Measure first, per venue: a table of every refusal (return before the mark write) between that venue's equity or NAV read and its mark write, each marked reachable or not, and whether the loss is real (a past day cannot be re-marked from a live balance; read each venue's API docs for whether a past day's balance can be re-read).
- Any confirmed loss is fixed the way 262 plan 03 fixed the ccxt venues: write the mark right after the equity read succeeds, once per derive, the tail write skipped when the early one ran. One driven test per reachable refusal site, RED on the 262 code.
- A venue with no confirmed loss gets its measured verdict recorded in the SUMMARY and VERIFICATION, with the evidence.

**Shipping**
- One code PR for SC-2, SC-3 and SC-4 (all analytics-service, no migration). SC-1 is a PROD write with no repo change; it can run as soon as its kit is proven and the coordinator says go, independent of the code PR.
- PROOF-01 for every gate: RED on pre-fix code or a neutered copy, restored from a byte backup (`cp` back, `cmp` silent), GREEN, recorded verbatim in the SUMMARY.

**Decided autonomously (in CONTEXT)**
- [Tests] New test files per success criterion; a private copy of a shared harness is allowed, editing a shared harness is not (262's rule).
- [SC-4] Fix shape for a confirmed loss: 262 plan 03's early-write pattern.
- [SC-2] Bound and preserve (no PROD OKX composite exists, so the choice changes no stored data and can be revised before the first one).
- [Shipping] One code PR.

### Claude's Discretion
- Plan split, wave order and harness reuse.

### Deferred Ideas (OUT OF SCOPE)
- **Feb..Jun 2026 key-versus-strategy base difference.** On two of the keys the key-mode rows on Feb..Jun are about 1.95x the matching strategy rows (April: key -4.15% against strategy -2.17%); Sep..Nov they are equal. Confirmed by the coordinator 2026-12-01 as its own follow-up phase (booked as Phase 264 KEYBASE); the founder decides when it starts.
- Also out of scope (CONTEXT boundary): Phase 261's shapes, Phase 259's archive read, Bybit and Binance behaviour.
</user_constraints>

<phase_requirements>
## Phase Requirements

None mapped (routed limits of Phase 262; ROADMAP `### Phase 263` says "Requirements: none mapped"). The five ROADMAP success criteria are the contract: SC-1 per-key rows, SC-2 composite member, SC-3 sparse first mark, SC-4 per-venue verdicts, SC-5 PROOF-01 (the ROADMAP numbers PROOF-01 as 5; CONTEXT's SC-2..SC-4 map 1:1 to ROADMAP 2..4).
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- `pytest` runs only from `analytics-service/` (`pytest.ini` there: `testpaths = tests`, `pythonpath = .`, `asyncio_mode = auto`) [VERIFIED: analytics-service/pytest.ini]. Use `grep -a` on any log.
- This checkout's Supabase CLI link is PRODUCTION. Before any statement that writes, run the marker query; a NULL or non-PRODUCTION answer stops the work. `current_database()` is `postgres` on both projects and proves nothing [CITED: CLAUDE.md "Which database am I on?"].
- PROD reads and writes are authorized, but the coordinator's instruction for SC-1 is stricter and wins: the exact write plan goes to the coordinator first, and the write runs only after "go". PROD reads go through the Supabase MCP first; CLI fallback one query per call, never chained [CITED: project memory, founder 2026-11-06].
- Public repo with `.planning/` tracked: no secrets, PROD ids, home paths or account numbers in tracked text. The SC-1 kit files that carry ids stay untracked (262's kit was untracked and is gone).
- The SQL gate and test gates must be able to fail (PROOF-01): neuter, see RED, restore from a byte backup (`cp` back, `cmp` silent), GREEN. Never `git checkout`/`restore`/`stash` on uncommitted work.
- Match conventions: dated `# YYYY-MM-DD Phase 263 ...` notes when a census test's intent-bearing line changes (262-03 did this three times).
- CHANGELOG entry for every ship, written before the push in the same commit as the VERSION bump (4-digit string, `VERSION` and `package.json` byte-equal). No skip-CI trailer text anywhere in a commit message, not even to deny it. A ship branch must change nothing under `.planning`. No AI authorship trailers in commits or PR text for this repo (project memory 2026-10-20) even though the session reminder shows attribution lines; the repo rule wins.
- `TODOS.md` holds open work only: a ship deletes the entries it closes and names them in the CHANGELOG. LOW and Info review survivors are not booked there.
- Never dispatch `gsd-*` agents by hand; never use Grok or Codex; ask before any `/simplify`.
- CI mypy strict is part of every analytics-touching check (see Validation Architecture).
- Phase 261 is editing `_read_stored_unit_segments`, `_key_binding`, `_unit_segments_payload`, `_book_switched_series`, `_switched_key_usd` and the strategy-mode prestamp in `services/job_worker.py`. Every hunk proposed below sits outside those (see the hunk map in Architecture Patterns).

## Summary

The four routed limits split cleanly. **SC-1** is a PROD write whose hard parts are (a) which stored fields must move together and (b) the guards. Verified this session: the product path that recomputes an allocator book is the `derive_allocator_equity` compute job (`run_derive_allocator_equity_job`, `job_worker.py:18940`), enqueued with `enqueue_compute_job(p_strategy_id => NULL, p_allocator_id => <book>, p_kind => 'derive_allocator_equity')` (service_role only). It reads the allocator's key-mode `csv_daily_returns` rows and the `key_inputs:<key>` payloads. An OKX key's payload carries **no** `returns_stamp` (`WRITER_BASIS_VENUES = {deribit, mt5}`, so the stamp that would turn a csv-only write into a blocking `key_inputs_mismatch` is not written for OKX), and a nightly key-mode derive carries the older USD segment points forward from the stored record (`_carry_older_points`), not from csv. So the csv write persists on its own (the reach guard keeps the derive off pre-reach days), and the segment write is needed for the chart line and also persists.

**SC-2** is two coupled edits in `run_stitch_composite_job`: pass the reach to the member's combine, and make the three `csv_daily_returns` deletes (lines 16447-16459 and 16476-16483) skip any day before the reach when an OKX member is present. **SC-3**: the CONTEXT starting design (an explicit zero record on the reach day inside the combine) is correct in substance but wrong in placement: evidence-only injection inside `combine_realized_and_funding` turns `TestNonSwitchedDeriveKeepsPreReachRows` RED (measured). The design that keeps every named arm green is a **dense zero lead `[reach, first_mark-1]` injected at the marks-apply seam**, gated on three facts (OKX non-switched, no input day before the first mark, and raw funding older than the reach exists as evidence the account was alive before the walk). Without the evidence gate the three GC1-01 leading-edge arms go RED (measured, 3 failed). **SC-4**: of the 31 return/raise statements 262 counted by grep (Deribit 7, sFOX 5, MT5 19 by this session's count of `return` lines in `:9497-10262`), only a handful are real losses; Deribit has 5 reachable refusal sites plus one dormant config site (all lose the mark; the equity snapshot cannot be re-read), MT5 has 3 clean sites plus 2 clock-gate sites that were refused "before any write" by a recorded decision, and sFOX has no unrecoverable loss because the venue documents a historical balance endpoint the derive itself already crawls.

**Primary recommendation:** Plan as four independent work items in one code PR plus one PROD-write item: SC-2 and SC-3 are small, driven, fully specified below; SC-4 is a per-venue early-write call (Deribit, MT5) plus a recorded verdict (sFOX) and one decision to put to the founder (MT5 clock gate); SC-1 is a kit build, lane proof, write plan to the coordinator, then a gated write.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| OKX member bound by the bills reach | API / Backend (`_reconstruct_ccxt_member` in the worker) | — | The reach is a property of the worker's own fetch window; the combiner already has the kwarg |
| Composite persist preserves pre-reach rows | API / Backend (`run_stitch_composite_job` persist) | Database / Storage (3 PostgREST deletes) | The deletes are issued by the worker; no DB-side change, no migration |
| Sparse first mark keeps its base | API / Backend (marks-apply seam in `run_derive_broker_dailies_job`) | — | The base comes from `apply_marks` inputs the derive builds |
| Mark written before a later refusal | API / Backend (per-venue branch + `_write_nav_mark_for_this_derive`) | Database / Storage (`api_key_nav_marks`, write-once) | The writer already exists; only the call site moves |
| Per-key row and segment repair | Database / Storage (one guarded SQL transaction) | API / Backend (the recompute job) | A data repair, no code path; the recompute is the product's own job |

## Standard Stack

No new libraries. Everything below is already installed and pinned in `analytics-service/requirements*.txt`.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| pandas | repo pin | Series surgery for the zero lead | Already the derive's data type |
| pytest + pytest-asyncio | repo pin (`asyncio_mode = auto`) | All new arms | `analytics-service/pytest.ini` |
| mypy | repo pin | Strict gate | CI command below |
| PostgreSQL 16 (`pg_ctl`, `psql`) | local Homebrew `postgresql@16` | SC-1 kit lane via `scripts/pg-lane/run.sh` | The same lane 262 used |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Dense zero lead at the apply seam (recommended, SC-3) | Explicit zero record inside `combine_realized_and_funding` (CONTEXT starting design) | Measured: unconditional injection in the combiner turns `TestNonSwitchedDeriveKeepsPreReachRows` RED (`assert '2026-08-30' == '2026-09-04'` at `tests/test_okx_reach_guard.py:280`); a marks-gated version needs the stored marks read before the combine, which today happens after it |
| Early mark write on MT5 before the clock gate | Keep the clock gate first (recommended) | The gate comment records "refuses before anything is written" including the nav mark as a decision (155.1 D-01); reopening is the founder's call |

**Installation:** none.

**Version verification:** no package is added or upgraded, so no registry check applies.

## Package Legitimacy Audit

No external packages are installed by this phase. **Packages removed due to SLOP: none. Packages flagged SUS: none.** The `gsd-tools query package-legitimacy` gate was not run because there is nothing to check.

## Architecture Patterns

### System Architecture Diagram

```
SC-2 (composite persist)                         SC-3 (single-key / key derive)
stitch job -> per member -> _reconstruct_ccxt_member          nightly derive_broker_dailies (OKX, non-switched)
   fetch_all_trades (93-day bills walk)                         fetch bills (reach..now) + funding (older)
   fetch_funding_okx (reaches older)                            combine_realized_and_funding(realized_reach_start=reach)  [262, exists]
   combine(..., realized_reach_start=reach) <- NEW              -> returns (starts at first in-reach record)
   -> clip_to_window -> stitch_clipped_series                   read stored marks (first mark S)
   -> rows_payload                                              >>> NEW: okx zero lead [reach, S-1] when
   upsert payload                                                    no input < S AND raw funding < reach exists
   3 deletes, each floored at `reach` when an OKX member        apply_marks -> first mark has a base, row emitted
   is in `venues` <- NEW                                        persist upsert + span delete (S is in the payload, not deleted)

SC-4 (mark early write)                                   SC-1 (PROD write, no code)
venue equity read -> [NEW early write here] ->            read-only PROD preconditions -> lane kit proof -> write plan to coordinator
  crawls / combines / gates that can refuse ->              -> go -> ONE guarded transaction: 72 csv rows + 4 payload USD segments
  tail write (skipped when the early one ran)              -> enqueue derive_allocator_equity per book -> before/after per book
```

### Recommended Project Structure
```
analytics-service/
├── services/job_worker.py            # SC-2 (2 hunks), SC-3 (1 call site), SC-4 (2 early-call sites)
├── services/broker_dailies.py        # SC-3: one pure helper next to combine_realized_and_funding
└── tests/
    ├── test_okx_composite_reach.py       # SC-2 arms (new)
    ├── test_okx_sparse_first_mark.py     # SC-3 arms (new)
    └── test_nav_mark_before_refusal_venues.py   # SC-4 arms (new)
```
Hunk map (Phase 261 stays clear): SC-4 Deribit call after `job_worker.py:7994` (the four equity variable assignments); SC-4 MT5 call before the combine `try` at `:10162`; SC-3 call at `:11551` (just before `apply_marks(`); SC-2 kwarg at `:15115-15126` and the persist at `:16399-16485`. None is inside `:6317-6459`, `:6896-6930`, the switched builders, or the prestamp block `:13093-13121`.

### Pattern 1: SC-2 bound and preserve (design, prescriptive)

**Mapping of members to dates.** `strategy_keys` rows give each member `window_start`/`window_end`; `clip_to_window` clips the member's dense series to the half-open `[window_start, window_end)` (`services/stitch_composite.py:216-229`), `stitch_clipped_series` unions them and raises on a shared day. The stitched series is sparse across inter-member gaps; the persist writes only present days (`rows_payload`, `:16399-16407`).

**Every csv delete in the persist (the complete list, verified by `awk` over `:13791-17082` for `.delete(`):**
1. `_reconcile_full_delete`, first statement: `delete().eq("strategy_id", ...).lt("date", first_day)` (`job_worker.py:16446-16452`).
2. same function, second statement: `.gt("date", last_day)` (`:16453-16459`).
3. `_reconcile_gap_delete`: `.gte("date", first_day).lte("date", last_day).in_("date", days)` for each batch of `_calendar_days_absent_from(first, last, payload_days)` (`:16466-16485`).
The only other `.delete` in the stitch path is `basis_series.persist_basis_series` (`services/basis_series.py:421`), which deletes `strategy_analytics_series` rows, not `csv_daily_returns`. The headline is computed from the in-memory `stitched_cash`, not re-read from csv, so preserved csv rows do not change the composite's published figures; they keep history for later readers.

**Edit 1 (bound).** In `_reconstruct_ccxt_member` pass the same expression the derive uses to the existing combine call at `job_worker.py:15115-15126`:
```python
# 262 D-02 / 263 SC-2: OKX funding reaches further back than the bills walk (OKX_BILLS_REACH_DAYS).
realized_reach_start=_okx_bills_reach_day(_now_utc) if venue == "okx" else None,
```
`_now_utc` is already the member's clock (taken after the fetches, `:15075`); `_okx_bills_reach_day` is module-level (`:6092`). Bybit and Binance pass `None`, as in the derive.

**Edit 2 (preserve).** After the cash pass, `venues` (a list that includes degraded members, appended at `:15471`, `:15488`, `:15532`, `:15648`) says whether an OKX member is present. Compute one floor immediately before the upserts:
```python
_okx_floor = (
    _okx_bills_reach_day(datetime.now(timezone.utc)) if "okx" in venues else None
)
```
The persist clock is later than or equal to each member's clock, so the floor errs toward keeping (the same direction as 262 D-01). Then, with `_okx_floor` threaded into the three deletes:
- `lt` delete: skip it when `_okx_floor` is not None and `first_day <= _okx_floor`; otherwise add `.gte("date", _okx_floor)` so only `[floor, first_day)` is deleted.
- `gt` delete: add `.gte("date", _okx_floor)` (postgrest-py ANDs two filters on one column), so a row after `last_day` but before the floor is kept.
- gap delete: `_gap_days = [d for d in _gap_days if _okx_floor is None or d >= _okx_floor]` before batching.
Rows that the payload carries are upserted, never deleted, whatever their date. A composite with no OKX member keeps the F5(a) wholesale reconcile byte for byte (`_okx_floor is None`).

**Keyed on `venues`, including degraded members:** a degraded OKX member still means the reach limit applies to its stored rows; keeping them is the non-destructive choice. State this in the plan so a reviewer does not read it as an accident.

**Test harness (do not edit shared files).** `tests/test_stitch_composite_job.py` holds the harness to copy privately: `_FakeSupabase`/`_FakeQuery` (`:135-349`), `_member`, `_ctx("okx")`, `_ccxt_fetch_patches` (`:424-486`, patches `fetch_funding_okx` among others), `_deribit_patches` (`:489-575`, used even for an all-ccxt composite because it patches `get_supabase`, `db_execute`, `_allocator_key_preflight`, the benchmark read). Two gaps in that harness drive a private copy: its `_FakeQuery.delete()` records only `(table, eqs)` and ignores `lt/gt/gte/lte/in_` bounds (lines `:157-172` return `self`), and it holds no `csv_daily_returns` state. The new module needs a stateful csv fake whose delete honours `eq`, `lt`, `gt`, `gte`, `lte`, `in_` (`tests/test_nav_marks_derive_apply.py:94-133` `_CsvDelete` handles `eq/gte/lte/in_` but not `lt/gt`, which is why it cannot be reused for the composite persist either). The member's reach clock is `datetime.now(timezone.utc)` directly (no `_utc_now` seam in `_reconstruct_ccxt_member`), so type dates as today minus the literal 93, as `tests/test_okx_reach_guard.py` does.

**Arms to write (all RED on the 262 code):**
- A (bound): OKX member, window opening before the reach, funding at today-113 and today-103, bills from today-85; assert no `rows_payload` day is before today-93 and a stored row at today-103 is byte-unchanged. RED on 262: the payload opens at the oldest funding day (fabricated funding-only days) and overwrites the stored row.
- B (preserve, `lt` delete): same, plus assert a stored row at today-100 survives. Green only with both edits; on a bound-only tree it is RED (the persist deletes below `first_day`), which pins why the CONTEXT rejected "bound only".
- C (preserve, in-span gap delete): Deribit member `[today-130, today-110)` plus OKX member `[today-100, None)`; stored row at today-100 (an in-span gap day before the floor) survives; a stored row at an in-span gap day at or after the floor is still deleted (the delete is not disabled).
- D (regression): a Deribit-only composite still deletes a stored row before its first day (F5(a) unchanged), so the preserve rule is OKX-gated.
- E (`gt` delete): a stored row after `last_day` but before the floor survives (needs an OKX member whose window ends before the reach); or pin the bound with the recording fake.

**PROOF-01 neuters (each alone, byte backup):** N1 delete the new `realized_reach_start=` line -> A RED. N2 force `_okx_floor = None` -> B, C, E RED, A stays GREEN. N3 neuter only the gap-day filter -> C RED. N4 neuter only the `lt` skip -> B RED.

### Pattern 2: SC-3 dense zero lead at the apply seam (design, prescriptive, prototyped)

**Mechanism (verified, `services/nav_marks_apply.py:481-531`):** `pre` is the input days strictly before the first mark day S. With `pre` empty the first mark has no base (`base0 = None`) and no return row; `covered_from = S`. The derive's span names `covered_from` (`job_worker.py:12672-12690`), so S's stored row is deleted. 262's R2-01 fix (`:12680-12685`) steps `covered_from` forward only when `covered_from <= reach`. The sparse case is `covered_from > reach` with no input day before S: before 262 the pre-reach funding supplied `pre`.

**Why not the starting design verbatim.** A zero record inside the combiner on the reach day:
- unconditional (evidence only): measured, `TestNonSwitchedDeriveKeepsPreReachRows` goes RED at `tests/test_okx_reach_guard.py:280` (`assert '2026-08-30' == '2026-09-04'`, the series now opens on the reach day), while the sparse probes pass. That arm pins D-02 (the guard drops by the fetch's reach, the series opens on the first in-reach record).
- gated on the first mark: the stored marks are read at `job_worker.py:11275`, after the combine, so a gate needs a hoisted early read.

**Recommended design.** One pure helper in `services/broker_dailies.py` (beside `combine_realized_and_funding`, so it shares `_funding_iso_day`), called once at the apply seam just before `apply_marks(` (`job_worker.py:11551`):
```python
if venue == "okx" and _unit_switch is None:
    returns = okx_zero_lead(returns, funding, _marks_in[0].day, _okx_bills_reach_day(_utc_now()))
```
`okx_zero_lead(returns, funding_rows, first_mark_day, reach_day)` returns `returns` unchanged unless ALL of:
1. `first_mark_day > reach_day` (S is inside the reach; `<=` is 262's R2 case);
2. no index entry of `returns` is dated before `first_mark_day` (NaN days count, exactly as `apply_marks._input_days` counts them);
3. at least one raw funding row is dated before `reach_day` (via `_funding_iso_day`): the account demonstrably existed before the walk, so the days from the reach on with no bill and no funding were seen by the walk and are flat. This is the evidence gate.
Then it prepends `0.0` rows for every calendar day `reach_day .. first_mark_day-1`, on the index unit of `returns`, keeping `returns.name`. (Dense, not a single reach-day row: with one row, `apply_marks` would name `reach+1 .. S-1` as covered days that no return covers, a hole; dense zeros equal what `gap_fill_daily_returns` produced before 262.)

**Clock: use `_utc_now()`, not `_now_utc`.** The span block (`:12681`) and the tests freeze `_utc_now`; `_now_utc` is the wall clock (`:10705`). Measured: with the evidence gate and `_utc_now()`, `tests/test_tiny_base_reconcile.py` + `test_nav_marks_derive_apply.py` + `test_okx_reach_guard.py` report `67 passed`; with the evidence gate removed the same run reports `3 failed, 64 passed` (`test_key_leading_edge_stale_rows_are_deleted`, `test_strategy_leading_edge_stale_rows_are_deleted`, `test_key_under_two_measured_days_clears_the_marked_era`): this reproduces the 262 reviewer's finding that "no input before the first mark" alone breaks GC1-01, and shows the evidence gate is exactly what separates the two populations (a true leading edge has no pre-reach funding; those fixtures patch funding to `[]`). With `_now_utc` in the helper call those arms pass vacuously (real clock reach is August 2026, S is March 2026, so condition 1 is false), so `_utc_now()` is the choice that keeps the GC1-01 arms load-bearing. In production the two clocks differ by seconds.

**Prototype evidence (applied transiently, then restored by `cp` from a byte backup; `cmp` silent; `git status` empty):**
- RED on the 262 code: first mark at today-60, funding at today-113 only, bills from today-30, a stored row on the first mark day, marks daily: `assert ('strat-1', first) in db.csv` fails (row deleted).
- GREEN with the helper for first marks at today-60, today-90 and today-92 (value `0.0`, the mark-measured step with open profit 0); the no-evidence variant keeps the GC1-01 outcome (row deleted).
- 279 passed across `test_okx_reach_guard`, `test_nav_marks_derive_apply`, `test_tiny_base_reconcile`, `test_okx_unit_switch_derive`, `test_unit_switch_series`, `test_derive_broker_dailies_dualmode`, `test_dailies_writer_no_hole`, `test_nav_mark_before_refusal` (the `_now_utc` variant); 67 passed for the three named-arm files with the `_utc_now()` variant. The executor re-runs the full set.

**Arms to write (new file, all RED on the 262 code except the two guards):** sparse first mark at reach+33/+3/+1 (row survives, value is the mark's own step); evidence absent (GC1-01 outcome kept: row deleted); a funding record ON the reach day (no injection, no change from today); first mark on or before the reach (R2 case unchanged). The probe scaffold is `_sparse(first_back, evidence, record_on_reach)` over `tests/test_okx_reach_guard.py`'s `_derive_with_real_combine`, `_BoundsDb`, `_funding`, `_realized`, `_STORED`, `seed_mark`.

**PROOF-01 neuters:** N1 force the gate call off (`if False and venue == "okx"`) -> sparse arms RED. N2 delete only condition 3 -> the three GC1-01 arms above go RED (already measured). N3 delete only condition 2 -> a record-before-S arm RED (add one: realized days before S, expect no extra zero rows).

**Scope note, switched path.** The call is gated `_unit_switch is None` (non-switched). The switched builder produces an all-USD headline with its own early run; 262 round 3 reviewed that the same `pre`-empty branch applies there. Do not extend without a probe arm; recorded as an open question.

### Pattern 3: SC-4 early write per venue (shape, prescriptive)

The writer `_write_nav_mark_for_this_derive` (`job_worker.py:7747`) and the flag `_nav_mark_written_early` (`:7729`) already exist and sit above the venue chain. The tail call is guarded (`:10873`). A venue call site is two statements (copied from the ccxt branch, `:10492-10493`):
```python
_stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()
_nav_mark_written_early = True
```
It needs the writer's inputs assigned first: `equity`, `balance_error`, `open_unrealized_usd`, `upnl_unreadable` (and per venue `account_state`, `_mt5_unit`, `_btc_closes`), plus `_mark_read_at`.
- **Deribit:** insert after the four assignments at `:7991-7994`, after the blank-read raise at `:7946`. `account_state`, `cash_basis_open_profit_usd/native` and `deribit_native_detail` are already in scope there (imports at `:7873-7885`). `_early_marks`/`_pre_marks` reads that follow (`:8053`, `:8919`) see the own-day row; the `all(_pm.mark_day != _own_day ...)` guard (`:8927`) already tolerates it.
- **MT5:** insert after the BTC-closes block and `_native_unit_key_skip` setup (`:10139-10151`), before the combine `try` at `:10162`. Assign `equity = _mt5_equity`, `balance_error = False`, `open_unrealized_usd = _mt5_equity - _mt5_balance`, `upnl_unreadable = False` immediately before the call (the later assignments at `:10234-10236` and `:10334-10336` stay and are identical).
- **sFOX:** no call (verdict below).
- Census edits: `tests/test_nav_marks_reads.py:477` pins `source.count("await _write_nav_mark_for_this_derive()") == 2` with the comment "A third would be a venue writing its mark twice"; adding Deribit and MT5 sites makes it 4. Change it under 262-03's intent-change rule with a dated note (the three-site edit is intentional, the pin still fails on a fifth). `:473` (`_mark_read_at = _utc_now()` count 4) does not change.

### Anti-Patterns to Avoid
- **Reading `_now_utc` in the SC-3 helper call:** makes the GC1-01 arms vacuous (above).
- **Editing `tests/test_okx_reach_guard.py:280`** to accommodate a combiner-level injection: that arm pins D-02.
- **Moving the MT5 early write above the clock gate** without a founder decision (see Open Questions).
- **Writing the SC-4 early call for sFOX** to "match" the other venues: the venue can re-read the day (below), so the code adds risk for no recovered data.
- **A csv-only SC-1 write:** the chart's USD segment then disagrees with the rows.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Zero-lead date arithmetic | hand-rolled date loops | `pd.date_range(reach, first_mark - 1 day, freq="D").as_unit(returns.index.unit)` | Index unit must match (`[us]` vs `[ns]`) or `apply_marks`'s `_output_index` and concat misbehave |
| Funding day parsing | a second timestamp parser | `broker_dailies._funding_iso_day` | Handles datetime, epoch-ms and ISO strings; the combiner uses it for the same drop |
| Reach day | a new date expression | `_okx_bills_reach_day(now)` | ONE source for the derive, the switched builder and now the member and the persist floor |
| Composite delete bounds | a new reconcile | the existing three statements plus one floor | Keeps F5(a) for non-OKX composites byte-identical |
| Float capture for the SC-1 guard | `daily_return::text` | `float8send(daily_return)` (hex) and `SET LOCAL extra_float_digits = 3` for any text | 262's first attempt failed exactly here: the PROD session reads with `extra_float_digits = 0`, 15 digits, 4 of 54 rows round-tripped [CITED: 262-02-SUMMARY.md] |
| Recomputing a book | a hand SQL rebuild of `equity_curve` | the `derive_allocator_equity` job | The curve, the degrade reasons and the trust verdict come from `compose_allocator_equity` |
| Re-reading a past mark | a live balance relabelled | not possible on Deribit/MT5 (below) | `api_key_nav_marks_label_chk` ties `mark_day` to `marked_at - 1 day` |

**Key insight:** every piece the phase needs already exists as a primitive (the combine kwarg, the reach helper, the writer, the flag, the enqueue RPC). The work is placement, gating and proof, not new machinery.

## SC-1 detail: the PROD repair (no code)

### Facts verified this session
| Question | Answer | Source |
|----------|--------|--------|
| Product path that recomputes a book from key rows | Job kind `derive_allocator_equity`, handler `run_derive_allocator_equity_job` (dispatch at `job_worker.py:20856`), enqueued by `enqueue_compute_job(p_strategy_id => NULL, p_allocator_id => <book>, p_kind => 'derive_allocator_equity')`; the in-code caller is `_enqueue_allocator_compose` (`:5434-5450`) | [VERIFIED: job_worker.py:5434-5450, :18940, :20856; supabase/schema/baseline.sql:4935 signature, :19446 GRANT to service_role] |
| What it reads | api_keys rows, the allocator's `allocator_equity_derived` rows `kind LIKE 'key_inputs:%'` (`:19073-19085`), and every per-key `csv_daily_returns` row via `_load_allocator_daily_returns` (keyset-paged, `:19153-19159`); it writes ONE `(allocator_id, 'equity_curve')` row | [VERIFIED: job_worker.py:19039-19159] |
| Output fields to report before/after | `payload.curve` rows `{date, equity_usd}`, `payload.returns`, `payload.degrade_reasons`, `payload.is_trustworthy`, `payload.version = 2` | [VERIFIED: services/allocator_equity_compose.py:1179-1184; tests/test_nav_marks_compose_roundtrip.py:284-286] |
| Does an OKX key payload carry `returns_stamp`? | No. `WRITER_BASIS_VENUES: Final[frozenset[str]] = frozenset({"deribit", "mt5"})`; the stamp is written only inside the writer-basis block (`if venue in WRITER_BASIS_VENUES and ...`, `:12123-12149`). The compose compares a key's raw csv to the stamp within the stamp's own window at `RETURNS_STAMP_TOL: Final[float] = 1e-12` and blocks the book as `key_inputs_mismatch` on a difference (`:19548-19573`, `:19835-19844`) | [VERIFIED: job_worker.py:471, :12123-12149, :19548-19573; allocator_equity_derive.py:2172, :2192-2227] |
| Does the compose zero-start check apply to OKX keys? | No: `FULL_HISTORY_VENUES: frozenset[str] = frozenset({"deribit", "mt5"})` gets the opening-flow zero-start check; OKX keeps the positional `OUT_OF_WINDOW_FLOW` rule | [VERIFIED: allocator_equity_derive.py:1294; allocator_equity_compose.py:495-500] |
| Does a nightly key-mode derive rebuild the USD segment from the record or from csv? | From the stored record. `_unit_segments_payload` builds fresh points from the derive's own window and `_carry_older_points(stored_usd, usd_points, through=switch.last_usd_day)` prepends the stored points dated before the first fresh point; `_read_stored_unit_segments` reads the key's `key_inputs` payload (`:6896-6918`). csv rows are read only at the R2-03 seed (`len(usd_points) == len(fresh_usd_points)`, i.e. no older point carried: the first switched derive) | [VERIFIED: job_worker.py:6348-6367, :6385-6443, :12107-12110] |
| So is a csv-only write reverted? | No for csv (the reach guard keeps the derive off pre-reach days, and 262's restore on the strategies survived the next nightly derive). A segment-only or csv-only write leaves the other stale; both are needed for option A, and neither is reverted | [VERIFIED by code; 262-02-SUMMARY.md post-check and 262-VERIFICATION.md for the strategy precedent] |
| Segment point shape | `unit_segments.segments[0] = {"unit": "USD", "from_day": ISO, "to_day": <switch.last_usd_day>, "returns": [{"date": "YYYY-MM-DD", "value": <number>}, ...]}`; segment 1 is the coin segment (`unit`, `base_day`, `from_day`, `to_day`, `returns`). `unit_segments.version == 1`; `key_binding` is a sha256 digest | [VERIFIED: job_worker.py:6296-6311, :6459-6489; :6317-6345 `_stored_unit_switch` validation] |
| What `segment_terminals` and `realized_terminal_*` are | `realized_terminal_usd`/`_day` is the writer's realized level on the last NAV day (`realized_terminal_payload`, `allocator_equity_derive.py:1985-2003`); `segment_terminals` (`{utc_day_iso, level_usd}`) is the realized USD level at the end of each priced segment before an interior hole (`job_worker.py:11064-11072`, `:6074-6081`). Both sit at or after the switch (Nov), after the 08-02..08-19 window, and the compose rolls levels BACKWARD from them through the stored returns, so changing the August returns moves only the levels before those days. **No terminal field needs to change.** | [VERIFIED: the cited lines] |
| csv key-row schema | `csv_daily_returns(strategy_id, date, daily_return double precision, created_at, updated_at, id, api_key_id, allocator_id)`; `csv_daily_returns_source_xor` (exactly one of strategy_id/api_key_id); unique index `csv_daily_returns_api_key_date_key (api_key_id, date)`; trigger `csv_daily_returns_owner_coherence` on insert/update where `api_key_id` is not null; **no `updated_at` trigger**, so the kit must stamp it | [VERIFIED: baseline.sql:14628-14638 table, :16790, :17334] |
| compute_jobs columns for the in-flight guard | `api_key_id` set for `derive_broker_dailies` jobs, `allocator_id` for `derive_allocator_equity`, statuses `pending, running, done, done_pending_children, failed_retry, failed_final`; in-flight = `pending, running, done_pending_children, failed_retry` (`_LINKED_RECOMPUTE_INFLIGHT_STATUSES`, `job_worker.py:5470-5475`) | [VERIFIED: baseline.sql compute_jobs DDL; job_worker.py:5470-5475] |

### What 262 plan 02's guarded transaction looked like (and what must be rebuilt)
The kit was untracked and is gone. Rebuild from this description [CITED: 262-02-SUMMARY.md]: ONE `DO` block on PROD run through the CLI; first statement the marker query inside the block (`RAISE` unless it names PRODUCTION); clock guard (UTC time outside 00:00-01:45); identity guard (the 4 key ids resolve, each belongs to the named allocator, venue okx); in-flight guard over `compute_jobs` for the 4 `api_key_id`s and the books' `allocator_id`s; count guard (expected rows in the window and exactly 7 zero rows on 08-20..08-26 per key); capture before values as `float8send` hex; UPDATE joined to the captured bytes (bit-exact) with `updated_at = now()`; assert `GET DIAGNOSTICS ... ROW_COUNT` equals 72, then assert 72 rows hold the target value bit for bit; the segment update in the same block with its own count guard (each of 4 payloads: exactly 18 target dates present exactly once in `segments[0].returns`, `segments[0].unit = 'USD'`); a generated rollback file that restores the captured bytes under the same guards. Proven on `scripts/pg-lane/run.sh` (a throwaway PG16 cluster): positive run, rollback to the exact before state, then each refusal variant (marker mismatch, NULL marker, clock at 00:30, renamed/wrong identity, pending job, 76th/73rd row, non-zero 08-22, drifted before value, drifted segment point, 15-digit rounded capture) run three ways: refused with its own message and nothing changed; guard neutered gives `GATE RED`; neutered file restored by `cp` with silent `cmp`, refused again; then a clean positive rerun GREEN. The lane fixture must hold values NOT round-trippable at 15 digits (262 learned this the hard way) and must include a `key_inputs` payload shaped like the real one (jsonb with `unit_segments`).
Improvements the plan should take, each cheap: copy target values by joining to a strategy row (one source of truth, bit-exact, no text) after asserting the three strategies are bit-equal on the 18 days; `SET LOCAL extra_float_digits = 3` before building the segment JSON so segment points are 17-digit rather than 15 (262's segment points were 2.6e-15 relative off the csv, a recorded known limit [CITED: 262-02-SUMMARY.md]); update the segment array with `jsonb_set` over a rebuilt array rather than text surgery.

### Risks and the read-only PROD preconditions (via the Supabase MCP, marker first, no writes)
1. Marker query first, every time; continue only if it names PRODUCTION [CITED: CLAUDE.md].
2. For each of the 4 keys: `key_inputs:<key>` payload key list (confirm no `returns_stamp`, no `writer_basis`; confirm `unit_segments.segments[0].unit = 'USD'` and exactly the 18 dates once each; `key_binding` present); the 72 csv rows with `float8send(daily_return)`; the 7 zero rows 08-20..08-26; `updated_at` values.
3. The three strategies' 18 values bit-equal (`float8send`) on 08-02..08-19 (the CONTEXT states it; re-measure, a stated premise is a claim).
4. In-flight jobs for the keys and books; the next-nightly timing.
5. **If any payload carries a `returns_stamp`** (not expected for OKX), the plan must rewrite the stamp rows for the window too, or the compose blocks the book as `key_inputs_mismatch`. Stop and report rather than improvising.
6. Compose degrade risk after the write: the compose rolls stored returns backward from the terminals, so the restored returns shift earlier levels. Mitigation in the plan: capture each book's `equity_curve` before (curve, returns count, degrade_reasons, is_trustworthy, computed_at), write, enqueue `derive_allocator_equity` once per book, capture after, and keep the rollback file ready (rollback then re-enqueue restores the old curve). An offline dry replay of the compose on exported inputs before the write is optional; recommend it only if the coordinator asks.
7. One recompute per book through the RPC; allocator-scoped in-flight dedup makes a collision benign (`:5436-5441`).

## Common Pitfalls

### Pitfall 1: SC-3 gate reads the wrong clock
**What goes wrong:** the helper reads `_now_utc` (wall clock); the GC1-01 arms (clock frozen in March 2026) never exercise the gate, so removing the evidence condition goes unnoticed.
**How to avoid:** read `_utc_now()` (the span block's seam, `:12681`) and keep the neuter N2 above in the SUMMARY.
**Warning signs:** neutering the evidence condition leaves `test_tiny_base_reconcile.py` green.

### Pitfall 2: SC-2 preserve rule keyed on members that are in the stitch
**What goes wrong:** a degraded OKX member leaves `clipped` but stays in `venues`; keying the floor on clipped members would delete its stored pre-reach rows.
**How to avoid:** key on `"okx" in venues` and say so.

### Pitfall 3: a "transient" refusal is not a same-day retry
**What goes wrong:** a derive refusal marked transient is retried, but each job has `max_attempts` (default 3, `compute_jobs.max_attempts`) with a short backoff and there is one nightly fan-out per key; a fault that lasts beyond the retry burst is a lost mark exactly like a permanent one. Treat persistent faults as loss, only a single blip as recoverable. [ASSUMED: the backoff schedule for derive jobs; the 30 s then 2 min figures in `job_worker.py:19822` are for the compose job]

### Pitfall 4: the sparse arm passes for the wrong reason
**What goes wrong:** with funding on or after the reach day the combine already gives `pre`; the arm must have raw funding strictly before the reach, no record in `[reach, first_record)`, and a first mark inside the reach, or it is vacuous (it passes on 262 code).
**How to avoid:** assert the 262-code RED first (done in this research: row deleted), keep that RED capture verbatim in the SUMMARY.

### Pitfall 5: bounding creates an honest interior gap in a composite
**What goes wrong:** an OKX member whose window opens before the reach now contributes no days from `window_start` to the reach; if another member ends earlier, the stitched series has a coverage gap there (honest, not zero-filled; the caller gap-fills separately for metrics). Expected; the test should not assert contiguity.
**Related open item:** `[186-COMPOSITE-MEMBER-READ-GAPS]` in `TODOS.md` (the member path lacks Phase 186's truncated-read refusal): a truncated bills walk still silently ends a member early. This phase does not close it; do not delete that entry.

### Pitfall 6: census pins on the writer call count
**What goes wrong:** `tests/test_nav_marks_reads.py:477` fails the moment a venue gains an early call; 262-03 hit exactly this class. Update it deliberately with a dated note and keep it failing on one extra site. Also run `tests/test_job_worker_deribit.py::test_no_per_account_dispatch_flag_source_scan` (a source scan anchored on `'        if venue == "deribit":'`).

### Pitfall 7: float text in the SC-1 kit
See Don't Hand-Roll: `float8send` bytes for every comparison, `extra_float_digits = 3` for any text.

## SC-4: per-venue refusal tables and verdicts

How to read the tables: "Between" is from the venue's equity/NAV read to the tail write at `job_worker.py:10873`. A site is a **loss** only if it is reachable, the equity read was already usable, and the mark could not be built later. Only the mark label rule matters for recovery: `api_key_nav_marks_label_chk CHECK (mark_day = ((marked_at AT TIME ZONE 'UTC')::date - 1))` [VERIFIED: baseline.sql api_key_nav_marks DDL], so a later read cannot be labelled with an earlier day without forging `marked_at`. A lost mark is not lost P&L: the next mark's return covers the gap as ONE observation (D-05, `nav_marks_apply.py:47-58`); what is lost is the per-day observation (granularity) of the refused stretch.

### Deribit (equity read `:7919-7929`, `_mark_read_at` `:7931`, tail write `:10873`)
| Site (file:line) | What | Kind | Reachable | Mark lost? |
|---|---|---|---|---|
| `job_worker.py:7946` | `raise DeribitTransientReadError` when `balance_error` and no native equity | transient | yes | No: no usable equity, `build_mark_read` would refuse `balance_error` anyway |
| `:8020` | `pnl_basis == smoothed_mtm` with the kill-switch off, returns FAILED | permanent | only by config (dark flag); dormant | Yes if reached (equity was readable) |
| `:8186` | `EmptyLedgerRefusal`: equity above `_DERIBIT_EMPTY_LEDGER_FLOOR_USD` and ledger with zero return rows | permanent | yes (broken key, wrong account, mass -32602) | Yes |
| `:8806` | `asyncio.TimeoutError` on the cash-pass crawl (`_BROKER_CRAWL_TIMEOUT_S`) | transient | yes (the v1.11 FLIP class: large accounts crawl for minutes) | Yes if the fault outlasts the retry burst |
| `:8831` | ledger incomplete/unenumerable/`ScopeAuthError` (more than one funded subaccount) | permanent | yes | Yes |
| `:8858` | `LedgerValuationError` | permanent | yes | Yes |
| `:8887` | `NavReconstructionError` (section 5 inception, unmarkable currency) | permanent | yes (PROD has hit the inception gate before; `_record_refusal` already stores the account summary on a `key_capture` row) | Yes |
| implicit | exceptions that propagate without a `raise` statement: `DeribitTransientReadError` from the crawl, unclassified ValueError, DB errors | transient/unknown | yes | Yes if persistent |

Re-readability: **No.** `private/get_account_summary` takes `currency`, `subaccount_id`, `extended` and no timestamp [CITED: docs.deribit.com/api-reference/account-management/private-get_account_summary]. `private/get_transaction_log` entries carry `equity` ("Updated equity value after the transaction") and `balance` ("Cash balance after the transaction") [CITED: docs.deribit.com/api-reference/account-management/private-get_transaction_log], which are event-time figures, not an end-of-day snapshot including open-position moves between events; the documentation states no historical-equity endpoint [CITED: the same page; inference that the last pre-midnight entry approximates end of day is not documented and not equal to a 00:10Z snapshot]. **Verdict: confirmed real loss on five reachable sites (8186, 8806, 8831, 8858, 8887) plus the dormant 8020. Fix: early write.**

### sFOX (history crawl `:9047-9054`, `_mark_read_at` `:9058`, txn crawl `:9062`, tail `:10873`)
| Site | What | Kind | Reachable | Mark lost? |
|---|---|---|---|---|
| `:9084` | timeout of either crawl | transient | yes | recoverable (below); for a timeout of the history crawl no equity was read |
| `:9102` | `SfoxCrawlTruncatedError` | permanent | yes (huge ledgers) | recoverable |
| `:9129` | `SfoxFlowValuationError` (non-USD flow, malformed amount, non-finite NAV point) | permanent | yes | recoverable |
| `:9156` | material equity with fewer than 2 usable NAV days | permanent | yes | recoverable |
| `:9188` | `NavReconstructionError` via `_dispose_broker_nav_error` | permanent | yes | recoverable |
(`:9015` `SFOX_DISABLED` returns before any read.)

Re-readability: **Yes.** The mark's NAV is the last observed `usd_value` of `GET /v1/account/balance/history` (`equity = _sfox_terminal_usd`, `:9207`), and the endpoint serves `usd_value` ("USD valuation of your portfolio as of the timestamp") for past timestamps at 3600 or 86400 second intervals with `start_date`/`end_date` in ms [CITED: docs.sfox.com/rest-api/reporting/get-portfolio-valuation]. The derive already re-crawls the whole history every run. **Verdict: no unrecoverable loss, no code.** Record the verdict with the evidence. Caveats to state: the docs give no retention or price-source statement and no timestamp convention, and the product has no re-mark path (a backfill would have to set `marked_at` to satisfy the label CHECK) [ASSUMED: that a past `usd_value` is immutable and that a later read at the day's closing timestamp equals the 00:10Z mark]. If the founder prefers uniformity over avoiding risk, an early call after the history crawl is possible but would need the NAV parse (`_sfox_rows_to_usd_value_series`, which can raise `SfoxFlowValuationError`) hoisted ahead of the transaction crawl: a restructure of a try block, not recommended.

### MT5 (read `:9460-9475`, `_mark_read_at` `:9479`, tail `:10873`)
Every return from `:9497` to `:9758` sits in an `except` arm of the read `try` (`:9444`): the read failed, so no equity exists and no mark can be built (not a loss). The rest, in order:
| Site | What | Kind | Reachable | Mark lost? |
|---|---|---|---|---|
| `:9872` | clock-reading insert failed | transient | yes (deploy window, grant, CHECK) | Yes, by design: "refuses before anything is written" |
| `:9950` | clock mismatch on a MAPPED server | transient | yes (a DST/rule drift is an incident class, 155.1/217) | Yes, by design (an UNMAPPED server continues, `:9894-9923`) |
| `:9970` | blank account currency | transient | rare | No: no unit, mark would refuse |
| `:9987` | malformed currency | permanent | rare | No |
| `:10025` | unsupported currency (non-key) | permanent | rare | No |
| `:10048` | currency changed vs stored | transient | rare | No by design (two units must not mix in one series; the mark would hit `_MARK_UNIT_MISMATCH`) |
| `:10067`, `:10080` | equity/balance missing, non-numeric or non-finite | permanent | rare | No: no usable equity |
| `:10134` | BTC closes unreadable, key mode | transient | yes | No: a BTC mark needs the close (`native_unpriced`); a retry can mark |
| `:10214` | `Mt5DealClassificationError` (unknown DEAL_TYPE) | permanent | yes | **Yes** (equity and unit are good) |
| `:10223` | `NavReconstructionError` via `_dispose_broker_nav_error` | permanent | yes | **Yes** |
| `:10262` | material equity but fewer than 2 usable days | permanent | yes (any new funded account on its first day) | **Yes** (delays the first mark by days) |

Re-readability: **No.** `account_info()` is "Get info on the current trading account" with no arguments and no past-date parameter [CITED: mql5.com/en/docs/python_metatrader5/mt5accountinfo_py]; `history_deals_get` returns deals, which rebuild the realized balance, not floating P&L (the code's own `reconstruct_mt5_nav_levels` is a realized-NAV roll). **Verdict: confirmed real loss on three reachable sites (10214, 10223, 10262). Fix: early write before the combine `try`.** The two clock sites (9872, 9950) are the explicit design conflict in Open Questions; do not move the write above them without a decision. 262's count of 20 statements was a grep; this table is the verdict.

### Fix shape and arms (SC-4)
Shape: Pattern 3 above. Harnesses to copy privately: Deribit: `tests/test_mtm_single_key.py::_base_patches` (`:253`) as used by `run_deribit` in `tests/test_nav_marks_derive_apply.py:731-860` (`ledger_mock`, `combine_mock`, `state_spy`); refusals driven by `AsyncMock(side_effect=...)` on `build_deribit_native_ledger` (timeout, `LedgerValuationError`), `assert_ledger_complete` (`LedgerCompletenessError`/`ScopeAuthError`), `combine_native_ledger` (`NavReconstructionError`), a report with `total_return_rows == 0` and equity above the floor (EmptyLedger), and a strategy config with `pnl_basis: smoothed_mtm` (kill-switch, one cheap arm). MT5: `run_mt5` scaffolding (`tests/test_nav_marks_derive_apply.py:589-675`, `_FakeMt5Transport`, `tests/test_mt5_derive_branch.py::_build_ctx`) with deals that raise `Mt5DealClassificationError`, a `combine_mt5_deal_ledger` patched to raise `NavReconstructionError`, and a material-equity account with one deal day. The write spy is a function-scoped recorder on `services.job_worker.write_nav_mark`, exactly as `tests/test_nav_mark_before_refusal.py` does (`NOW`, literal mark day, `Run` dataclass, `_derive_okx_like` as the template). One arm per reachable site (Deribit: 8186, 8806, 8831, 8858, 8887, 8020; MT5: 10214, 10223, 10262), each asserting the refusal outcome AND exactly one write, plus a `TestOneWritePerDerive` pair per venue (clean derive writes once; the refused-mark record happens once). **PROOF-01 neuters:** N1 per venue, delete its two early-call statements -> that venue's arms RED, the one-write arms stay GREEN; N2 make the tail guard's condition `True` -> the one-write arms RED.

### Measurement the plan must also run (read-only, PROD, marker first)
The 262 loss on OKX was found by counting missing marks beside refused derives. Do the same per venue and record the numbers in the SUMMARY (counts and dates only):
```sql
-- days with no mark inside each key's marked span, per venue
WITH span AS (
  SELECT api_key_id, venue, min(mark_day) AS first_day, max(mark_day) AS last_day, count(*) AS n
  FROM api_key_nav_marks WHERE venue IN ('deribit','sfox','mt5') GROUP BY 1,2)
SELECT venue, count(*) AS keys,
       sum((last_day - first_day + 1) - n) AS missing_mark_days
FROM span GROUP BY venue;
```
and for each missing day, whether a `derive_broker_dailies` job for that key on the following UTC day ended `failed_final`/`failed_retry` (`compute_jobs.api_key_id`, `status`, `error_kind`, `created_at`), and the count of owner-only `allocator_equity_derived` rows `kind LIKE 'nav_mark_refusal:%'` by token. `TODOS.md` already records a week with 29 refusal log lines (MT5 22, OKX 7) whose tokens were unreadable [CITED: TODOS.md `167.2.1.1.1-REFUSAL-TOKEN-REDACTED`], so a missing-day count is more reliable than the log. Those are mark refusals (the build refusing), a different thing from derive refusals; keep them apart in the SUMMARY.

## Code Examples

### SC-3 helper (prototype, executed in this session; production version lives in `services/broker_dailies.py`)
```python
# Source: prototype from this research, validated against the 262 arms (see Pattern 2)
def okx_zero_lead(returns, funding_rows, first_mark_day, reach_day):
    first, reach = date.fromisoformat(first_mark_day), date.fromisoformat(reach_day)
    if first <= reach:                                    # 262 R2 case, unchanged
        return returns
    if any(ts.date() < first for ts in returns.index):   # an input day exists before S
        return returns
    if not any((_funding_iso_day(r.get("timestamp")) or "9999-12-31") < reach_day
               for r in funding_rows):                    # evidence gate (GC1-01)
        return returns
    lead = pd.date_range(reach, first - timedelta(days=1), freq="D")
    if isinstance(returns.index, pd.DatetimeIndex):
        lead = lead.as_unit(returns.index.unit)
    return pd.concat([pd.Series(0.0, index=lead, dtype="float64", name=returns.name), returns])
```
Type-annotate for mypy strict (`pd.Series`, `Sequence[Mapping[str, Any]]`, `-> pd.Series`).

### SC-2 persist floor (shape)
```python
_okx_floor = _okx_bills_reach_day(datetime.now(timezone.utc)) if "okx" in venues else None
# lt delete:  skip if _okx_floor is not None and first_day <= _okx_floor, else add .gte("date", _okx_floor)
# gt delete:  add .gte("date", _okx_floor) when set
# gap delete: _gap_days = [d for d in _gap_days if _okx_floor is None or d >= _okx_floor]
```

### SC-4 early call (Deribit)
```python
# after the four assignments at job_worker.py:7991-7994
_stored_nav_mark, _nav_mark_refusal = await _write_nav_mark_for_this_derive()
_nav_mark_written_early = True
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Mark written at the shared tail for every venue | ccxt venues write right after the equity read | 262 plan 03, 2026-11-28 | Deribit and MT5 still lose the mark on a later refusal (this phase) |
| OKX input opens at the oldest funding day | input opens at the first in-reach record, `realized_reach_start` bounds funding | 262 plan 01 | Sparse first mark loses its base (SC-3) |
| Composite stitch owns its series wholesale | unchanged | F5(a) | An OKX member would be deleted rather than kept (SC-2) |

**Deprecated/outdated:** none relevant. The Phase 262 kit and its scratch scripts are gone; rebuild, do not look for them.

## Runtime State Inventory

Not a rename/refactor phase, but SC-1 is a data repair, so the state is named explicitly.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | 72 key-mode `csv_daily_returns` rows (4 keys x 18 days) and 4 `allocator_equity_derived` `key_inputs:<key>` payloads' USD segments hold the funding-only values | The guarded SQL transaction (data migration, not a code edit) |
| Live service config | Each of the 4 allocator books' `(allocator_id, 'equity_curve')` row was composed from the flattened values | Enqueue `derive_allocator_equity` once per book after the write |
| OS-registered state | None | None, verified: no scheduler or process embeds these values |
| Secrets/env vars | PROD DB password in the keychain (founder-exported); no change | None |
| Build artifacts | None | None |
Nothing found in OS-registered state, secrets or build artifacts because the repair touches only database rows.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | The 4 OKX key payloads carry no `returns_stamp` (derived from `WRITER_BASIS_VENUES` and the code path, not read from PROD) | SC-1 | A csv write without a stamp rewrite blocks the book as `key_inputs_mismatch`; the precondition read catches it before any write |
| A2 | sFOX `usd_value` for a past timestamp is immutable and equals the 00:10Z mark of that day | SC-4 sFOX | If not, the "recoverable" verdict is weaker; the verdict still holds that no live-only data is lost |
| A3 | Derive job retries burn within minutes, so a fault lasting past the burst loses the night's mark | Pitfall 3 | If retries span hours, a few transient sites are less lossy |
| A4 | Deribit transaction-log `equity` does not reproduce a 00:10Z end-of-day snapshot (docs state only per-transaction update) | SC-4 Deribit | If it did, a backfill could recover Deribit marks and the early write would be less urgent |
| A5 | PROD still has no OKX composite member and the 3 strategies are bit-equal on the 18 days (CONTEXT states both; not re-measured here) | SC-1, SC-2 | A wrong premise changes the write set or the SC-2 urgency; the plan re-measures both |
| A6 | `to_jsonb(float8)` under `extra_float_digits = 3` yields a 17-digit literal that round-trips | SC-1 improvement | The segment guard tolerance would need to stay at 262's 1e-12; measure on the lane |
| A7 | The PROD marker text names "PRODUCTION" literally | SC-1 | Pin the guard to the exact comment text read at plan time |

## Open Questions

1. **MT5 clock-gate sites (`job_worker.py:9872`, `:9950`): move the mark above them?**
   - What we know: both lose a mark with a good equity read; the in-code comment records the gate as "BEFORE every write below (the currency stamps, the nav mark, the dailies)", a deliberate coupling from 155.1 D-01 that 217 narrowed only for UNMAPPED servers. The mark label uses the host clock, not the broker clock, so a mismatch does not corrupt the mark itself.
   - What's unclear: whether the founder still wants "nothing written on mismatch" now that post-S days come only from marks.
   - Recommendation: do not move it in this phase; record the verdict "refused by recorded decision" with the evidence and put one AskUserQuestion to the founder (this is a real decision, a locked 155.1 choice). If reopened, the unit classification and BTC closes read must move ahead of the gate too (the writer needs `_mt5_unit`, `_btc_closes`).
2. **sFOX: confirm "no loss, no code".** Recommendation: record the verdict; ask only if the founder wants uniform early writes.
3. **SC-3 on the switched path and on the composite member.** `_reconstruct_ccxt_member` applies member marks through the same `apply_marks`, so a sparse first mark exists there once SC-2 bounds the member. PROD has neither. Recommendation: do not extend now; book both under the existing trigger (first OKX composite member / first switched sparse case) in the SUMMARY.
4. **The key-mode `<2`-day exit (`job_worker.py:12341-12346`) names `covered_from` without the OKX reach adjustment** that the main path got (`:12680-12685`). With the SC-3 zero lead the `<2` exit is unlikely to be reached on this population; recorded for the reviewer, below MEDIUM, not booked.
5. **Write-plan timing for SC-1:** the nightly chain window is 00:00-01:45 UTC; the plan must name the intended UTC time, and the coordinator's "go" is a hard checkpoint.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python venv with the repo's deps | all pytest and mypy runs | partly: the worktree has no venv; the main checkout's venv interpreter ran every test here by absolute path, importing `services` from the worktree (confirmed by `services.job_worker.__file__`) | repo pin | create a venv in the worktree from `requirements-dev.txt` |
| PostgreSQL 16 (`pg_ctl`, `psql`) | SC-1 kit lane (`scripts/pg-lane/run.sh`) | yes | `postgresql@16` (Homebrew) | none needed |
| Docker | not required (the local-stack lane is not used) | present | — | — |
| Supabase CLI (linked to PROD) | SC-1 reads/write fallback | yes, **linked to PRODUCTION** | — | Supabase MCP (primary for reads) |
| Supabase MCP (PROD, read-only) | SC-1 preconditions, SC-4 measurement | not available to this research agent; available to the main session | — | CLI, one query per call |
| WebFetch/WebSearch | API docs | yes | — | — |

**Missing dependencies with no fallback:** none. **Missing with fallback:** a worktree venv (use the main checkout's interpreter by absolute path and assert `services.__file__` points into the worktree, as 262's fixer did).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest + pytest-asyncio (`asyncio_mode = auto`); mypy strict |
| Config file | `analytics-service/pytest.ini`, `analytics-service/pyproject.toml` |
| Quick run command | from `analytics-service/`: `pytest tests/test_okx_composite_reach.py tests/test_okx_sparse_first_mark.py tests/test_nav_mark_before_refusal_venues.py tests/test_okx_reach_guard.py tests/test_nav_marks_derive_apply.py tests/test_tiny_base_reconcile.py tests/test_nav_mark_before_refusal.py tests/test_nav_marks_reads.py -q` (the 8-file prototype set ran in about 23 s) |
| Full suite command | from `analytics-service/`: `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` [VERIFIED: .github/workflows/ci.yml:4881] |
| Type gate (CI) | from `analytics-service/`: `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` [VERIFIED: .github/workflows/ci.yml:4745] |

### Phase Requirements to Test Map
| Req | Behavior | Test Type | Automated Command | File Exists? |
|-----|----------|-----------|-------------------|-------------|
| SC-2 | no funding-only payload day before the reach; stored pre-reach rows survive all three deletes; non-OKX composite unchanged | driven (real combine, real persist, stateful csv fake) | `pytest tests/test_okx_composite_reach.py -q` | Wave 0 (new) |
| SC-3 | sparse first mark keeps a base and its row; no-evidence leading edge keeps GC1-01; funding on reach day unchanged | driven (real combine) | `pytest tests/test_okx_sparse_first_mark.py tests/test_tiny_base_reconcile.py tests/test_okx_reach_guard.py -q` | Wave 0 (new) + existing |
| SC-4 | one early write and a refusal outcome per reachable site; one write per derive | driven (write spy) | `pytest tests/test_nav_mark_before_refusal_venues.py -q` | Wave 0 (new) |
| SC-1 | kit refuses each variant, writes exactly 72 + 4 on the lane, rolls back exactly | SQL lane | `bash scripts/pg-lane/run.sh --workdir <scratch> --apply <fixture.sql> --gate <gate.sql>` | Wave 0 (new, untracked kit) |
| SC-5 | each gate RED on pre-fix or neutered copy, `cp` restore, silent `cmp`, GREEN | neuter drill | per-gate neuter list in each pattern | recorded in SUMMARY |

### Sampling Rate
- **Per task commit:** the quick command above.
- **Per wave merge:** the quick command plus `test_okx_unit_switch_derive.py`, `test_unit_switch_series.py`, `test_derive_broker_dailies_dualmode.py`, `test_dailies_writer_no_hole.py`, `test_job_worker_deribit.py`, `test_stitch_composite_job.py`, `test_stitch_composite.py`, `test_composite_headline_parity.py`.
- **Phase gate:** full suite and the mypy command green before `/gsd-verify-work`. The local full suite excludes `test_metrics.py` and `test_qstats_gate.py` (local quantstats 0.0.81 differs from the 0.0.86 pin; 262-03 measured 17870 passed that way).

### Wave 0 Gaps
- [ ] `analytics-service/tests/test_okx_composite_reach.py` (SC-2) with a private stateful csv fake honouring `lt/gt/gte/lte/in_/eq`.
- [ ] `analytics-service/tests/test_okx_sparse_first_mark.py` (SC-3).
- [ ] `analytics-service/tests/test_nav_mark_before_refusal_venues.py` (SC-4).
- [ ] The SC-1 lane fixture and gate (untracked; ids never enter the repo).
- [ ] No framework install needed.

## Security Domain

`security_enforcement` is absent from `.planning/config.json`, so it is treated as enabled.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | no auth surface changes |
| V3 Session Management | no | none |
| V4 Access Control | yes (SC-1) | the PROD write runs as the DB owner through the CLI; the recompute RPC is service_role-only (`GRANT ALL ... TO "service_role"`, baseline.sql:19446); the marker query and ownership/identity guards prevent a wrong-project or wrong-owner write |
| V5 Input Validation | yes | ISO-day parsing via `date.fromisoformat`; SQL kit uses captured bytes, no string-built values; dates in the kit are literals checked by the count guard |
| V6 Cryptography | no | none (the `key_binding` digest is untouched) |
| V8 Data Protection / Logging | yes | public repo: no ids, amounts, home paths in tracked text or logs; logs carry counts and tokens only (existing discipline in the branches touched) |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Destructive write on the wrong database | Tampering | marker query first and inside the block, abort on NULL or non-PRODUCTION |
| Partial write leaves rows and segments inconsistent | Tampering | ONE transaction, ROW_COUNT and post-update bit-equality asserts, rollback file |
| Write racing a derive | Tampering | clock window guard and in-flight job guard |
| Secret or id leakage into the public repo | Information disclosure | kit and capture files untracked; SUMMARY carries ordinals and percentages |
| A refused derive leaving no record (mark loss) | Repudiation / availability | the early write (SC-4); a refusal record already exists for refused marks (`_record_nav_mark_refusal`) |
| Deleting history the venue can no longer return | Tampering | SC-2 floor and SC-3 evidence gate |

## Sources

### Primary (HIGH confidence)
- Repo files read this session with line citations: `analytics-service/services/job_worker.py` (derive, stitch, apply seam, branches), `services/broker_dailies.py`, `services/nav_marks_apply.py`, `services/nav_marks.py`, `services/allocator_equity_derive.py`, `services/allocator_equity_compose.py`, `services/stitch_composite.py`, `services/exchange.py`, `supabase/schema/baseline.sql`, `.github/workflows/ci.yml`, `analytics-service/pytest.ini`, and the tests named above.
- Phase 262 artifacts: `262-02-SUMMARY.md`, `262-03-SUMMARY.md`, `262-REVIEW.md` (round 2 and 3), `262-REVIEW-FIX.md`, `262-CONTEXT.md`, `263-CONTEXT.md`, ROADMAP `### Phase 263`.
- Executed probes (SC-3 prototype, combiner-level injection, evidence-gate neuter, both clocks), each restored from a byte backup with silent `cmp` and an empty `git status`.

### Secondary (MEDIUM confidence)
- Deribit docs: https://docs.deribit.com/api-reference/account-management/private-get_account_summary and https://docs.deribit.com/api-reference/account-management/private-get_transaction_log (fetched this session, quoted fields).
- sFOX docs: https://docs.sfox.com/rest-api/reporting/get-portfolio-valuation (fetched).
- MetaTrader5 Python docs: https://www.mql5.com/en/docs/python_metatrader5/mt5accountinfo_py (fetched).

### Tertiary (LOW confidence)
- None used as authority; the two inferences (Deribit transaction-log equity, sFOX immutability) are marked `[ASSUMED]` in the Assumptions Log.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (no new packages)
- Architecture: HIGH for SC-2/SC-3 (read and executed), MEDIUM-HIGH for SC-1 (no PROD read), MEDIUM for SC-4 sFOX/Deribit recoverability (docs, inference marked)
- Pitfalls: HIGH (each from a measured result or a dated 262 finding)

**Research date:** 2026-12-01
**Valid until:** 2026-12-15 (Phase 261 is concurrently editing neighbouring hunks in `job_worker.py`; re-anchor the line numbers above after it merges; cite by symbol)
