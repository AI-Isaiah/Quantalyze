# Phase 272: OKXARCHIVE - Research

**Researched:** 2026-12-09
**Domain:** OKX fills read and the archive-fills chain in `analytics-service` (chain predicate, quarter plan, sync-flag carry, a read-only venue probe)
**Confidence:** MEDIUM-HIGH. The code seams, tests and CI invocations were read and run in this session (HIGH). Three things only a live OKX answer can settle are unmeasured and are named as such: how OKX answers a `begin` older than its reach (TODO-03), whether a re-apply spends quota (VROB-01 budget), and which of the two cited apply limits is in force.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**VROB-01 — quarter-walking (founder ruling 2026-12-09, AskUserQuestion: "Build it (Recommended)")**
- Build automatic quarter-walking. Successive chained `fills_apply` reads walk older quarters until the account's derived quarters are all read, and a chain-plus-job arm shows a five-quarter history completing across two reads. The manual `fills_apply` path with a `quarters` override stays available for operators. — **Reversibility:** costly — it changes what the automatic chain spends of OKX's archive apply budget and what the cooldown predicate in `okx_archive_fills_chain.py` means.
- The walk stays inside OKX's archive apply budget (about 12 applies a day per OKX user; `FILLS_MAX_APPLIES_PER_QUARTER = 2` per quarter per job), which the OKXHISTORY daily-returns rebuild shares. A walking step must never let one account's chained reads spend more of that budget in a UTC day than one job already may (4 quarters x 2 applies). Research and the plan measure and pin the exact spacing.
- Measured at discuss time (PROD, read-only, 2026-12-09): the three PROD OKX strategies share one account; their anchors are 2026-02-23, 2026-02-23 and 2026-04-30, and they need 2026 Q1 to Q3, three quarters. No PROD strategy is over the cap today; the walk is for a future longer history.

**TODO-03 — the begin probe (founder ruling 2026-12-09, AskUserQuestion: "Run it, agent does the swap (Recommended)")**
- Run a reviewed, read-only, counts-only probe once on the founder's OKX account (the only OKX account in PROD; at discuss time it held 223 stored fills in the 88-to-93-day band). It sends `fills-history` GETs with `begin` at now minus 94 days, `begin` at the floor, and no `begin`, and records how OKX answers each. GETs only, no archive applies, no writes, output limited to labels, counts and booleans. — **Reversibility:** one-way — a live read against a venue on the founder's credentials.
- The phase agent may change the Railway backfill worker's start command to a temporary wrapper, run the probe once and restore the start command, as Phases 231 and 251 did. Railway variables are never read. The deploy fingerprint is checked before the run and the restore is confirmed after it. The probe's output is reported to the coordinator.
- The floor is then set from the measurement, with a test pinned to the probed edge. The clamp branch logs at WARNING under a log assertion. `okx_fills_reach_clamped` is carried or cleared through the chained `derive_broker_dailies` prestamp the way the Binance sync flags are (`carry_binance_sync_flags`).
- Prior evidence to weigh, not a substitute for the measurement: Phase 264 review WR-02 records that the archive serves about 90 days while the reach is 93.

**VROB-02 — link_expired starts the cooldown (Claude's call, confirmed by the coordinator)**
- Remove `link_expired` from `_UNANSWERED_STOP_CLASSES` in `analytics-service/services/okx_archive_fills_chain.py` and update `test_cooldown_unanswered_classes_bind_the_job_sets` to match. A chain arm in which an exhausted `link_expired` job holds the cooldown is shown RED on the current set. The optional short cooldown for other unanswered failures is NOT built. — **Reversibility:** costly — it changes which failed jobs suppress the next chained read for 14 days.

**AUDT-01 — docstring (Claude's call, confirmed by the coordinator)**
- Rewrite only the docstring of `_okx_archive_floor_day` in `analytics-service/services/job_worker.py` so it names every reader: the OKX write floor, the coin floor, the covered-from check, the archive job seam (`okx_archive_job.py`) and `okx_zero_lead`. It no longer says "Only `okx_zero_lead` reads it". No behaviour change.

**Decided autonomously**
- [Proof] Q: "How is PROOF-01 recorded?" → Selected: "Every gate goes RED on pre-fix code or a neutered copy with its named arm, is restored from a byte backup (cp back, cmp) and goes GREEN; the neuter edit, command, RED line and GREEN line are recorded verbatim in each plan SUMMARY" — it is the roadmap's own success criterion 5 and the repo's testing rule.
- [Probe] Q: "Where does the probe script live and how is its output redacted?" → Selected: "analytics-service/scripts/, modelled on bybitreads_probe.py and derivegaps_probe.py: no arguments, ReadOnlySupabase, a read-only recording exchange with a call ceiling, emit_record with a closed vocabulary, a deploy_fingerprint, and a test pinning read-only on the file's own text" — follows established probe precedent; a script is cheap to change before it runs.

### Claude's Discretion
- Plan split, wave layout and arm names.

### Deferred Ideas (OUT OF SCOPE)
- A short (about 24 h) cooldown for other unanswered archive failures (optional in VROB-02): not built.

Out of scope (CONTEXT `<domain>`): any change to the rebuild modes' contract (`MODES`, `STOP_CLASSES`, Result shape v1), new job kinds, migrations (none are expected), and the 264/270 routed survivors not listed above.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| VROB-01 | An OKX history needing more than `MAX_FILLS_QUARTERS = 4` quarters completes automatically; a chain-plus-job arm shows five quarters across two reads | Walk design in "Architecture Patterns" (cursor = previous done read's `info.over_cap_quarters`, day guard on `updated_at`, `plan_fill_quarters(remaining=...)`); arms W1-W9 |
| VROB-02 | An exhausted `link_expired` job holds the 14-day cooldown; set and binding test updated; chain arm RED on the current set | Exact edit and the RED arm in "VROB-02 exact change" |
| TODO-03 | Floor set from a measured OKX answer; clamp logs at WARNING under a log assertion; `okx_fills_reach_clamped` survives the derive prestamp | Probe design, decision table, the full carry-site list, the WARNING pattern, and the floor-decoupling pitfall (P1) |
| AUDT-01 | `_okx_archive_floor_day` docstring names every reader; no behaviour change | Reader list with file:line; an AST census gate so the docstring cannot drift again |
</phase_requirements>

## Summary

Four small changes and one new capability sit on two modules. VROB-02 and AUDT-01 are one-line and docstring edits with their arms. TODO-03 is a probe script, a WARNING line, and a flag carry that must touch six write sites, not one. VROB-01 is the real design work: today a `done` read with a non-empty `info.over_cap_quarters` starts a 14-day cooldown, and the next read re-derives and re-reads the same newest four quarters, so older quarters are never reached.

The recommended VROB-01 design needs no migration, no new job kind, no metadata on the enqueue and no change to the rebuild contract. The cursor is the previous `done`, `applied`, derived-mode `fills_apply` job's own `info.over_cap_quarters` (already stored in `compute_jobs.metadata.member_progress`), intersected in-claim with the freshly derived quarter set. The chain lets a walk step through the cooldown only when every counting job is `done` and the newest one left quarters over. One new spacing rule, keyed on the UTC date of the last activity (`compute_jobs.updated_at`, maintained by a BEFORE UPDATE trigger) of any `okx_archive_rebuild` job on the account, keeps a day's chained spend at one job's worth (at most 4 x 2 = 8 apply POSTs against the endpoint page's 12 a day) and stands down on any day another archive job (OKXHISTORY, a calibrate) touched the account.

**Primary recommendation:** Build the walk as "derive in-claim, continue from the last done step's `over_cap_quarters`, one step per account per UTC day, hold on any other archive activity that day"; remove `link_expired` from the unanswered set first (so a stuck step holds 14 days); carry `okx_fills_reach_clamped` through a separate OKX allowlist beside the Binance one with an OKX clear gate; keep the bills-archive floor on the old rule if the probe moves the fills floor.

## Architectural Responsibility Map

| Capability | Primary Tier | Secondary Tier | Rationale |
|------------|-------------|----------------|-----------|
| Decide whether to enqueue the next archive read (cooldown, day guard, walk step due) | Worker, sync seam (`okx_archive_fills_chain.py`, called from `run_sync_trades_job`) | Database (`compute_jobs` rows) | The chain is a best-effort re-entry on the DONE path of a sync; it reads only `compute_jobs`, `csv_daily_returns`, `trades`, `api_keys` |
| Choose which quarters a read covers (cap, walk cursor) | Worker, job handler (`okx_archive_fills.py`, `plan_fill_quarters` is pure) | Database (previous job's result block) | Targets and quarters are derived in-claim, never carried in metadata (module docstring, "Input") |
| Persist what a read completed | Database (`compute_jobs.metadata.member_progress`, written by `set_compute_job_progress`) | Worker (writes the block) | Already the account-scoped evidence of a read; no new table |
| Spend OKX archive applies | Worker, job handler (`_counted_apply`) | Venue (OKX quota per user ID) | Per-job count persisted before each POST |
| Fills read floor and clamp | Worker, exchange reader (`_fetch_raw_trades_okx`) | Venue | The floor decides what `begin` is sent |
| Sync-time data-quality flag survival | Worker (`binance_sync_flags.py`, derive prestamp, CSV runner) | Database (`strategy_analytics.data_quality_flags`, anon-readable) | Wholesale writers replace the column; an allowlist carries the keys across |
| Venue measurement (probe) | Railway backfill worker (temporary start command), read-only | Founder's OKX read key | Keys decrypt only inside the worker (Phase 186 D-01) |

## Standard Stack

No dependency is added. Everything below is already installed and pinned.

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| ccxt (async) | pinned in `requirements.txt` (4.5.89 per 231-06 SUMMARY) | OKX `private_get_trade_fills_history`, `private_get_account_bills_history_archive` | The reader and the probe's read-only view already resolve implicit GET methods by `private_get_` prefix [CITED: 231-06-SUMMARY.md; VERIFIED: scripts/derivegaps_probe.py `_GET_PREFIXES`] |
| pytest, pytest-asyncio | `pytest<9.2`, `asyncio_mode = auto` | Test runner | [VERIFIED: requirements-dev.txt `pytest<9.2`; pytest.ini `asyncio_mode = auto`] |
| mypy | `mypy==2.4.0` | CI strict type gate | [VERIFIED: requirements-dev.txt:53; `.venv/bin/python -m mypy --version` printed `mypy 2.4.0 (compiled: yes)`] |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Cursor in the previous job's result block | A new table or a column on `api_keys` | Needs a migration (out of scope, "none are expected"); the result block already carries the cursor |
| Cursor in `compute_jobs.metadata` of the NEW job (chain passes `quarters`) | — | Rejected: a `quarters` list puts the job in override mode, where `plan_fill_quarters` sets `over_cap = ()`, so the next step loses its cursor; it also breaks the pinned enqueue-payload arm (`test_enqueued_payload_is_exactly_the_account_free_literal`) and the per-api_key in-flight dedupe drops new metadata |
| Union of "quarters ever read" as the cursor | — | Rejected: the result block names no strategy id, so a target with an older anchor that joins later is not served by quarters read before it existed |

**Installation:** none.

**Version verification:** no package is installed or upgraded, so the registry checks do not apply. CI's pinned mypy and the pytest cap were confirmed locally (above).

## Package Legitimacy Audit

No external package is installed, added or upgraded in this phase. The `gsd-tools package-legitimacy` check was not run because there is nothing to check.

| Package | Registry | Age | Downloads | Source Repo | Verdict | Disposition |
|---------|----------|-----|-----------|-------------|---------|-------------|
| (none) | — | — | — | — | — | — |

**Packages removed due to [SLOP] verdict:** none
**Packages flagged as suspicious [SUS]:** none

## Architecture Patterns

### System Architecture Diagram

```
sync_trades DONE (OKX key, clean fills read)               [job_worker.py seam]
        |
        v
chain_okx_archive_fills(supabase, key_row, strategy_id)    [okx_archive_fills_chain.py]
        |  anchor_in_reach? / fills_reach_anchor?  --> verdict, stop
        |
        |  read compute_jobs for the ACCOUNT's keys:
        |    (a) fills_apply rows in the 14-day window   -> counting rows (done / in flight / permanent stop)
        |    (b) ANY okx_archive_rebuild row active today (UTC) or in flight   [NEW: spend guard]
        v
  (b) non-empty ----------------------------------------> "cooldown"   (one chained job's spend per account-day,
        |                                                                other archive jobs keep their room)
  counting empty ---------------------------------------> enqueue fresh read
  counting all `done` AND newest has non-empty
     info.over_cap_quarters (outcome "applied") --------> enqueue next walk step     [NEW]
  anything else ----------------------------------------> "cooldown"   (VROB-02: exhausted link_expired lands here)
        |
        v   enqueue_compute_job(kind=okx_archive_rebuild, metadata={"mode":"fills_apply"})   [payload UNCHANGED]
        |
        v
run_okx_archive_fills_job(job)                              [okx_archive_fills.py]
   _prepare: targets (account-scoped) -> anchors -> derived quarters D
        |  NEW: remaining = previous done+applied fills_apply job's info.over_cap_quarters (same account, 14 d)
        |  plan_fill_quarters(..., remaining=remaining)  -> read = newest <=4 of (D ∩ remaining), over_cap = the rest
        |  remaining set but D ∩ remaining empty -> info.walk "finished" -> existing nothing_to_read exit
        v
   GET status per quarter -> counted apply (<=2 per quarter, <=4 quarters = <=8 POSTs) -> wait/defer
        v
   download -> bal chain -> map -> reconcile/legacy gates -> write fills (idempotent upsert)
        v
   result block (member_progress): info.outcome "applied", info.over_cap_quarters [...], info.walk "..."
        |
        +-----------------------> read by the next chain call / next job claim as the cursor
```

### Recommended Project Structure
```
analytics-service/
├── services/okx_archive_fills_chain.py   # VROB-02 set edit; walk_remaining(); spend guard; walk-step-due
├── services/okx_archive_fills.py         # plan_fill_quarters(remaining=); _prepare reads the cursor; info.walk
├── services/binance_sync_flags.py        # OKX_SYNC_FLAG_KEYS beside the Binance allowlist
├── services/exchange.py                  # WARNING in the clamp branch; (floor value only if the probe says so)
├── services/job_worker.py                # AUDT-01 docstring; OKX clear gate beside the Binance one
├── services/analytics_runner.py          # DataQualityFlags TypedDict entry for the new key
├── scripts/okxbegin_probe.py             # NEW: the read-only probe (name is the plan's choice)
└── tests/                                # see Validation Architecture
```

### Pattern 1: derive in-claim, never carry (the cursor is the previous result)
**What:** The only persisted evidence a later read can use, account-scoped and already stored, is the previous `done` read's own result block. `set_compute_job_progress` merges `member_progress` into `compute_jobs.metadata` and the claim returns the whole row [VERIFIED: supabase/schema/functions/set_compute_job_progress.sql lines 21-26: `SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('member_progress', p_progress, 'member_progress_at', to_jsonb(now()))`]. The fills result writes `info.over_cap_quarters` as quarter tags and `info.outcome` as `"applied"` for a finished `fills_apply` [VERIFIED: okx_archive_fills.py `_prepare` and `run_okx_archive_fills_job`, quoted: `"over_cap_quarters": [_quarter_tag(y, q) for (y, q) in plan.over_cap],` and `"applied" if prepared.inp.mode == "fills_apply" else "read_complete"`]. A tag is `f"{year}-{quarter}"` [VERIFIED: okx_archive_job.py `_quarter_tag`, `return f"{year}-{quarter}"`].
**When to use:** every derived-mode (no `quarters` override) read.
**Why this and not "quarters ever read":** `over_cap` is relative to the plan that produced it, so it already encodes "what was left of everything this plan needed". A target that joins later with an older anchor is not covered by it, so it is picked up by the next FRESH read after the 14-day cooldown (an accepted, bounded delay; see Pitfall P6).
**Example (sketch, not final code):**
```python
# okx_archive_fills_chain.py (pure, no job-module import: the fills job imports this module)
_TAG_RE = re.compile(r"^(\d{4})-(Q[1-4])$")

def walk_remaining(row: Mapping[str, Any]) -> tuple[tuple[int, str], ...] | None:
    """The quarters a DONE fills_apply read left over, or None when the row is not a walk step in
    progress. Fail-closed: any shape that is not exactly the stored one reads as None."""
    if row.get("status") != "done":
        return None
    meta = row.get("metadata")
    progress = meta.get("member_progress") if isinstance(meta, Mapping) else None
    info = progress.get("info") if isinstance(progress, Mapping) else None
    if not isinstance(info, Mapping) or info.get("outcome") != "applied":
        return None
    tags = info.get("over_cap_quarters")
    if not isinstance(tags, list) or not tags:
        return None
    out = []
    for tag in tags:
        m = _TAG_RE.match(tag) if isinstance(tag, str) else None
        if m is None:
            return None
        out.append((int(m.group(1)), m.group(2)))
    return tuple(out)
```

### Pattern 2: the chain decision (cooldown, spend guard, walk step due)
**What:** After the existing anchor/fill checks and the existing 14-day `fills_apply` read (extended to select `created_at,updated_at,metadata`), the chain applies, in order:
1. **Spend guard (every enqueue).** Hold (`"cooldown"`) when any `okx_archive_rebuild` job of ANY mode on any key of the account is in flight, or has `max(created_at, updated_at)` on today's UTC date. This is one extra read (kind and `api_key_id` in the account's key ids, `updated_at >= today 00:00Z` OR status in flight; the in-flight half can be a second small read or a Python filter over the same rows).
2. **Counting rows** exactly as today (`_counts_toward_cooldown`, with `link_expired` removed).
3. No counting row: enqueue (a fresh read).
4. Counting rows exist: enqueue ONLY when every counting row is `done` and the newest by `created_at` has `walk_remaining(row)` non-empty. Otherwise `"cooldown"`.
**Why `updated_at`, not `created_at + 24h`:** a job lives up to 24 h (`BACKSTOP_AFTER_S`) and can apply late in its life, so two jobs created a day apart can land 16 POSTs in one UTC day. `updated_at` is set by `compute_jobs_set_updated_at_trigger`, a BEFORE UPDATE trigger on every update [VERIFIED: supabase/schema/baseline.sql, `CREATE OR REPLACE TRIGGER "compute_jobs_set_updated_at_trigger" BEFORE UPDATE ON "public"."compute_jobs" FOR EACH ROW EXECUTE FUNCTION "public"."compute_jobs_set_updated_at"()`], and the column exists [VERIFIED: baseline.sql `"updated_at" timestamp with time zone DEFAULT "now"() NOT NULL`]. A next-day step is created strictly after the previous step's last write, so their POSTs cannot share a UTC day.
**Verdicts:** reuse `"cooldown"`. `CHAIN_VERDICTS` stays at eight members and `test_every_verdict_is_produced` is untouched. Log the reason at INFO (`spend_guard`, `walk_not_due`).
**Enqueue payload stays `{"mode": "fills_apply"}`** so `ARCHIVE_ENQUEUE` and `test_enqueued_payload_is_exactly_the_account_free_literal` are unchanged.

### Pattern 3: the job reads the same cursor in-claim
**What:** `plan_fill_quarters` gains a keyword-only `remaining: frozenset[tuple[int, str]] | None = None`. In derived mode only, after `containing` is appended and before the cap, `derived = [yq for yq in derived if yq in remaining]` when `remaining` is not None. Everything after is unchanged: `read = derived[-MAX_FILLS_QUARTERS:]`, `over_cap = derived[: len(derived) - len(read)]`, the reconcile quarter is `containing if containing in read else None`, and the `over_cap` span is computed from `read[0]`. A walk step therefore reads older quarters only, performs no reconcile (`not_performed`), and names the still-older remainder in `info.over_cap_quarters`.
`_prepare` computes `remaining` only when `inp.quarters is None`: one read of `compute_jobs` (kind `okx_archive_rebuild`, `api_key_id in <account key ids>`, `metadata->>mode = fills_apply`, `status = done`, `created_at` inside the 14-day window, newest first, limit 1) fed through `walk_remaining`. The account key ids are already built inside `_discover_targets` (`account_keys`); return them (`_discover_targets` has no caller outside the module, grep of `tests/` found none).
Result: `info.walk` in a closed vocabulary `"fresh" | "continued" | "finished"`. `finished` means a cursor exists but no remaining quarter is still derived; it takes the existing `nothing_to_read` exit (no key decrypted, no OKX call).
**Calibrate:** `fills_calibrate` reads the cursor too (so a calibrate previews the next step) but never produces one (the cursor query is `fills_apply` + `done`, and a calibrate ends `read_complete`).
**Operator effect:** a manual `fills_apply` WITHOUT `quarters` inside 14 days of a walkable step continues the walk instead of re-reading the newest four. Runbook section 14 must say so; the `quarters` override still behaves exactly as before.

### Pattern 4: the carry of `okx_fills_reach_clamped` (TODO-03)
**What:** a separate allowlist, one True-only key, honoured by every function that already serves the Binance keys.
- `services/binance_sync_flags.py`: add `OKX_SYNC_FLAG_KEYS: Final[tuple[str, ...]] = ("okx_fills_reach_clamped",)` and a union tuple; `_valid` treats it as True-only; `carry_binance_sync_flags` and `clear_absent_binance_sync_flags` iterate the union. `BINANCE_SYNC_FLAG_KEYS` stays at nine. This is required, not stylistic: `test_the_fixture_names_exactly_the_nine_allowlisted_keys` asserts `len(BINANCE_SYNC_FLAG_KEYS) == 9`, and `test_the_allowlist_equals_the_set_of_binance_keys_the_producers_write` filters producers with `k.startswith("binance_")` and compares to `set(BINANCE_SYNC_FLAG_KEYS)`, so an `okx_` key inside the Binance tuple turns that test RED [VERIFIED: tests/test_binance_sync_flags.py lines 51-53 and the producer-scan test].
- Write sites that must all carry it (each is a place the column is replaced wholesale):
  1. the derive strategy-mode prestamp `_prestamp_flags.update(carry_binance_sync_flags(...))` [job_worker.py, the `Phase 253 (SC-3, D-08)` block before `_prestamp_dq_flags`];
  2. the derive failed stamp `**read_binance_sync_flags(ctx.supabase, strategy_id)` [job_worker.py, `_derive_failed_flags`];
  3. the CSV rebuild carry `for _binance_key, _binance_value in carry_binance_sync_flags(existing_flags).items()` [analytics_runner.py];
  4. the three runner failure writers `**read_binance_sync_flags(supabase, strategy_id)` [analytics_runner.py, three sites];
  5. the `DataQualityFlags` TypedDict, one `okx_fills_reach_clamped: bool` entry (the carry loops assign with `# type: ignore[literal-required]`, but the TypedDict is the documented shape);
  6. the CLEAR gate in `run_sync_trades_job`: today `clear_absent_binance_sync_flags(existing_flags, public_dq_flags)` runs only under `_binance_read and not phase2_failed and not _fills_read_skipped and not flag_load_failed`. Add an `_okx_read` boolean set where the OKX reach anchor is set (`elif ctx.key_row.get("exchange") == "okx":`) and reset where `_binance_read = False` is reset on the orphan path, and widen the gate to `(_binance_read or _okx_read)`. Without this the key, once carried, is never cleared and a recovered strategy keeps it forever (255 REVIEW-R3 Q3 said exactly this: "If it is carried, then yes: mirror D-09 and clear it on an OKX read that ran and did not raise").
  Sites 1-4 are covered by the function change alone; sites 5 and 6 are explicit edits.
- **Why carry at the prestamp alone is not enough:** the chained `derive_broker_dailies` prestamp is followed seconds later by `run_csv_strategy_analytics`, which rebuilds `data_quality_flags` wholesale and carries only through site 3. The existing derive test proves the prestamp half only; add a CSV-rebuild arm.
- The key is a constant boolean with no symbol, instrument, account or timestamp in its name, on an anon-readable column [CITED: 255-SECURITY.md flag review 3, "CLOSED"]. Not a warning: it is in neither `NAV_TWR_GUARD_KEYS` nor `ALLOCATED_CAPITAL_GUARD_KEYS` (the existing arm `assert not guards & set(BINANCE_SYNC_FLAG_KEYS)` should be extended to the OKX tuple).

### Pattern 5: the clamp WARNING
**What:** inside `if since_ms < begin_floor_ms:` of `_fetch_raw_trades_okx`, before `since_ms = begin_floor_ms`:
```python
logger.warning(
    "OKX fills read: seed %d is older than the begin floor %d; starting at the floor "
    "(okx_fills_reach_clamped)", since_ms, begin_floor_ms,
)
```
`logger` in `services/exchange.py` is `logging.getLogger("quantalyze.analytics")` [VERIFIED: exchange.py:34]. Word it neutrally: a held daily cursor makes the PROD strategies re-walk from the floor on every sync, so it recurs [CITED: CHANGELOG 2026-11-27 entry, "later reads re-walk from the floor"; 255-REVIEW-R3 IN-R3-01]. Log ints only (no venue text, no strategy id: the function does not have one).
**Log assertion pattern in this repo:** `with caplog.at_level(logging.WARNING, logger="quantalyze.analytics"):` then assert on `caplog.records` messages [VERIFIED: tests/test_wealth_returns.py:175 `with caplog.at_level(logging.WARNING, logger="quantalyze.analytics"):`]. Two arms: a clamped seed logs exactly one record containing `okx_fills_reach_clamped`; an in-reach seed and a `None` seed log none. Put them in `tests/test_nullanchor_bound.py` beside `test_the_flag_is_set_only_when_the_clamp_raises_the_start` (it already drives `_fetch_raw_trades_okx` with `REACH_ANCHOR_MS["okx"]`, `NOW_MS - 10 * _DAY_MS` and `None`).

### Anti-Patterns to Avoid
- **Carrying `quarters` in the enqueue metadata** to drive the walk (override mode loses `over_cap`; breaks the pinned payload).
- **Counting a `fills_calibrate` result as a walk cursor** (the PROD dry run must never move or suppress the backfill; the chain's mode filter is in the QUERY and stays there).
- **A `created_at`-based spacing rule** (a 24 h job can apply late; see Pattern 2).
- **Putting `okx_fills_reach_clamped` inside `BINANCE_SYNC_FLAG_KEYS`** (breaks two pinned tests, and is a misnomer).
- **Editing `supabase-migrate.yml`, adding a waiver, or restating a floor/arm count in prose** (CLAUDE.md rules; read constants by symbol).

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Persisting "which quarters a read completed" | A new table, column or cache | The previous job's `metadata.member_progress.info.over_cap_quarters` | Already written atomically and fenced by the claim token; no migration |
| Probe redaction | A custom printer | `emit_record` + `validate_record` with a closed vocabulary, `assert_sanitized` | The exact pattern of `bybitreads_probe.py` and `derivegaps_probe.py` |
| Probe read-only guarantee | A "be careful" convention | `ReadOnlySupabase` (select only) and `ReadOnlyRecordingExchange` (GET-only, counted, ceiling) | Existing, tested classes; the file's own text is pinned for write names |
| Failure classes in the probe | Reading venue messages | `classify_failure`, `failure_token`, `FAILURE_CLASSES` | A ccxt message can carry a signed URL, an amount or an id |
| Flag survival | A second ad-hoc merge in the derive | The allowlist functions in `binance_sync_flags.py` | One carry for six write sites |
| Quarter arithmetic | Month math in the new code | `_ended_quarters`, `_cut_range`, `quarter_bounds` | The UTC+8 file cut is already modelled |

**Key insight:** every piece of state this phase needs is already stored somewhere that survives the writers that matter; the work is reading it in the right place and adding the one rule (spacing) that the existing cooldown could not express.

## Runtime State Inventory

Not a rename or migration phase; omitted by the research rules. One state fact worth recording: no migration is expected, but `compute_jobs.metadata` has a size bound.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | `compute_jobs.metadata` is limited by `CONSTRAINT "compute_jobs_metadata_size_bounded" CHECK ((("metadata" IS NULL) OR ("octet_length"(("metadata")::"text") <= 8192)))` [VERIFIED: supabase/schema/baseline.sql, compute_jobs table]. The result block lives in it, so `info.walk` must stay tiny and the largest result (4 quarters, several targets, spans) is un-measured against 8192 | Add a size arm (`len(json.dumps(result)) < 8192` with headroom) on the largest existing fixture; code edit only, no data migration |
| Live service config | none new | None |
| OS-registered state | none new | None |
| Secrets/env vars | none read (Railway variables are never read) | None |
| Build artifacts | none | None |

## Common Pitfalls

### P1: a changed fills floor silently moves the bills-archive floor (BLOCKING for TODO-03)
**What goes wrong:** `_okx_archive_floor_day` is computed from `_okx_fills_begin_floor_ms`, so changing the fills floor to a probed value also changes the OKX derive write floor, the coin floor, the covered-from bound, `okx_zero_lead`'s lead start and the archive job's `flow_window_first_day` (see the reader list). The probe measures `fills-history`, never `bills-archive` or `bills-history-archive`. AUDT-01 says "no behaviour change" and the 264/270 survivors are out of scope. Tests patch `services.job_worker._okx_archive_floor_day` directly (for example tests/test_okx_transfer_flows_switched.py, tests/test_job_worker.py:2228), so no existing arm would notice the drift.
**How to avoid:** if the probe's verdict moves the fills floor, move the OLD arithmetic into a second named function (for example `_okx_calendar_floor_ms`) and make `_okx_archive_floor_day` call that, with an arm pinning both functions at hand-typed dates. The chain write bound (`_okx_fills_begin_floor_ms(now_ms) + WRITE_BOUND_MARGIN_MS`) and the job's `_prepare` floor SHOULD follow the fills floor (they define where the archive hands over to `fills-history`). If the probe says "no change", none of this is needed and the phase records the measurement and pins it. A ruling is required only if the founder wants the bills floor moved too (Open Question 1).
**Warning signs:** a diff to `_okx_fills_begin_floor_ms` with no diff to `_okx_archive_floor_day`.

### P2: a walk step stalls on a permanent stop on an older quarter
`verify_bal_chain` raises `too_few_pairs` for a currency with fewer than `MIN_CHAINED_PAIRS` pairs [VERIFIED: okx_archive_classify.py `MIN_CHAINED_PAIRS: Final[int] = 2` and the `too_few_pairs` description in the `verify_bal_chain` docstring]. A thin older quarter (an account that opened mid-quarter) can end a step with a permanent `archive_incomplete`, which counts toward the cooldown and holds the walk 14 days at that step. This is correct fail-closed behaviour, not a bug; record it in the runbook and name it in an arm (a permanent stop on a walk step holds the cooldown).

### P3: the seam between walk steps is not chain-checked
`verify_bal_chain` proves adjacency only among the quarters read together ("every run of ADJACENT requested quarters together, so the Q2 tail -> Q3 head seam is checked too"). A step reads older quarters only, so the seam between the newest quarter of step N+1 and the oldest of step N is not proven. The manual override path has the same property today. Do not add an extra download (it costs an apply); name the limit in the runbook and in `info` text if wanted (Open Question 2).

### P4: the spend guard must also hold when OKXHISTORY ran
The OKXHISTORY rebuild's `_quarter_step` calls `pacer.apply` for every quarter at the start of EVERY claim, and re-applies up to `MAX_REAPPLIES` times; there is no persisted per-job count [VERIFIED: okx_archive_job.py:1008 `answer = await pacer.apply(key_row, year, label)` inside `_quarter_step`, and `MAX_REAPPLIES: Final[int] = 1`, `_MAX_QUARTERS: Final[int] = 4`]. A 4-quarter OKXHISTORY job therefore costs up to 8 POSTs per claim and a multi-claim wait repeats them. It is operator-enqueued only (no code path enqueues modes `preflight/calibrate/apply` automatically: grep of `services/`, `routers/`, `src/`, `supabase/migrations` found only the fills chain as an enqueuer of the kind) [VERIFIED: grep]. So the only safe rule is "do not chain on a UTC day any other archive job of the account touched or has in flight". The exact quota consumed by an idempotent re-apply is unmeasured (see Assumptions A2).

### P5: 12 a day versus 1 per 10 seconds
OKX's own pages disagree (below, "OKX API facts"). Design to the stricter reading (12 a day), which is also the founder's ("about 12 applies a day"). Do not "fix" the spacing to the relaxed reading on the strength of the changelog alone.

### P6: a target that joins mid-walk
Step 2 reads older quarters for all CURRENT targets. A target that appears after step 1 and whose anchor lies in the newest four quarters is not served by step 2. It is served by the next fresh read, which the chain starts after the 14-day cooldown that begins at the walk's last step. Bounded delay, never a wrong value. State it in the runbook.

### P7: a cursor exists but nothing remaining is derived
If a strategy is archived or an anchor moves between steps, `D ∩ remaining` can be empty. The job must take the existing `nothing_to_read` exit with `info.walk = "finished"` rather than fall back to re-reading the newest four (that would spend applies for nothing). The chain then sees a `done` row with no over-cap and holds the 14-day cooldown.

### P8: the in-flight dedupe is per (api_key, kind) across modes
`compute_jobs_one_inflight_per_kind_api_key` is unique on `(api_key_id, kind)` for `pending/running/done_pending_children` [VERIFIED: supabase/schema/baseline.sql, the `CREATE UNIQUE INDEX "compute_jobs_one_inflight_per_kind_api_key"` line]. An operator's OKXHISTORY job in flight on the syncing key makes `enqueue_compute_job` return that row, so the chain's `"enqueued"` can name a job that is not a fills read. The spend guard (in-flight any mode on any account key) makes the chain return `"cooldown"` first, which also removes that false verdict.

### P9: the probe's stored-fill ground truth slides daily
223 stored fills in the 88-to-93-day band was the discuss-time count; the band moves one day per day. The probe must read the band at run time and emit `informative: false` (verdict `undecided`) when the venue answer has no rows in the band.

### P10: two clocks in the chain-plus-job arm
The chain reads `services.exchange._now_ms` (patched by the `clock` fixture in the chain tests) and the job reads `okx_archive_job._wall_ms` and `_utc_today` (patched by `install`). The two-read arm must advance BOTH to the next UTC day for step 2.

### P11: the first probe redeploy may be a no-op
231-02 recorded: "The first wrapper redeploy was a no-op (it reused the old snapshot). A second deploy from source applied the wrapper." and the lesson "a start-command wrapper needs a redeploy from source (pinned with --commit)" [CITED: 231-02-SUMMARY.md deviations and key-decisions]. Check for the `IMPORT...` line in the log before assuming the probe ran. Never `railway ssh`; never read Railway variables.

### P12: do not quote credential-shaped literals in CHANGELOG prose
CLAUDE.md: the push-to-main gitleaks scan sees one squash commit whose diff includes `CHANGELOG.md`. The probe's printed records contain counts and tokens only, but do not paste a venue-looking string into the CHANGELOG entry.

## Code Examples

### VROB-02 exact change
Current set [VERIFIED: okx_archive_fills_chain.py lines 80-89, read this session]:
```python
_UNANSWERED_STOP_CLASSES: Final = frozenset(
    {
        "invalid_input",
        "link_expired",
        "live_fetch_failed",
        "claim_budget_exceeded",
        "fills_write_failed",
        "fills_count_not_persisted",
    }
)
```
New set: the same without `"link_expired"`. `TRANSIENT_STOP_CLASSES` stays as is [VERIFIED: okx_archive_job.py:190-192 `TRANSIENT_STOP_CLASSES: Final[frozenset[str]] = frozenset({"link_expired", "live_fetch_failed", "claim_budget_exceeded"})`], so the job still RETRIES `link_expired`; only the exhausted `failed_final` now counts.
Binding test (`TestCooldownClassBinding.test_cooldown_unanswered_classes_bind_the_job_sets`) currently asserts `chain_module._UNANSWERED_STOP_CLASSES == transient | {"invalid_input"}` [VERIFIED: tests/test_okx_archive_fills_chain.py:556-567]. New assertion: `== (transient - {"link_expired"}) | {"invalid_input"}`, with the docstring saying why (an exhausted dead link is OKX's answer, not a partial write a retry can resume).
RED arm: the existing parametrized arm `exhausted_transient_link_expired_rechains` (a `failed_final` row with `last_error="okx_archive_rebuild: link_expired step=write"` expecting `"enqueued"`) is split out of the five-class loop and becomes `exhausted_link_expired_holds_the_cooldown` expecting `"cooldown"`. On the CURRENT set the chain returns `"enqueued"` for that row, so the new arm is RED with that id; after the edit it is GREEN. The four remaining classes keep `rechains`.
Doc edits in the same plan: the module docstring bullet that lists `link_expired` among the transient classes that do not count; `docs/runbooks/okxarchivefills-backfill.md` section 2 (the class list at the cooldown bullet) and the other passage that lists `claim_budget_exceeded` / `link_expired` as retries (find it with `grep -an link_expired` on the runbook).

### Quarter plan with a cursor (arm values)
Verified this session with the fixtures' clock (`NOW_MS = 1795780800000`, 2026-11-27T12:00Z, floor 2026-08-28T12:00Z):
```
anchor 2025-07-15 -> read ((2025,'Q4'),(2026,'Q1'),(2026,'Q2'),(2026,'Q3')), over_cap ((2025,'Q3'),)
anchor 2025-01-15 -> read ((2025,'Q4'),(2026,'Q1'),(2026,'Q2'),(2026,'Q3')), over_cap ((2025,'Q1'),(2025,'Q2'),(2025,'Q3'))
```
[VERIFIED: ran `plan_fill_quarters` from `.venv/bin/python`]. The five-quarter arm uses anchor `2025-07-15`: step 1 reads the four newest and leaves `2025-Q3`; step 2 (next UTC day, `remaining = {(2025,"Q3")}`) reads `((2025,"Q3"),)` with `over_cap == ()` and writes the fills of that quarter.

### The probe's decision table inputs (see "TODO-03 probe design")

## OKX API facts

Fetched 2026-12-09 from the live pages (curl to a scratch directory, tags stripped) and cross-read with the 259 research.

| Fact | Source |
|------|--------|
| `GET /api/v5/trade/fills-history`: "This endpoint can retrieve data from the last 3 months." "Rate Limit: 10 requests per 2 seconds", rule "User ID". `instType` is required (SPOT, MARGIN, SWAP, FUTURES, OPTION, EVENTS). `after`: "Pagination of data to return records earlier than the requested billId". `begin`: "Filter with a begin timestamp ts. Unix timestamp format in milliseconds". `end`: "Filter with an end timestamp ts". `limit`: "The maximum is 100; The default is 100". | [CITED: okx.com/docs-v5/en/#order-book-trading-trade-get-transaction-details-last-3-months, read 2026-12-09] |
| The page says NOTHING about a `begin` older than three months (answer, error, clamp or empty). It also says nothing about whether "3 months" is calendar months or 90 days. | [CITED: same section; absence of text] ; any claim about how OKX answers an out-of-reach `begin` is `[ASSUMED]` until the probe runs |
| `POST /api/v5/account/bills-history-archive` (apply): "Apply for bill data since 1 February, 2021 except for the current quarter." "Rate Limit: 12 requests per day", rule "User ID". "Check the file link from the "Get bills details (since 2021)" endpoint in 2 hours". | [CITED: okx.com/docs-v5/en/#trading-account-rest-api-apply-bills-details-since-2021, read 2026-12-09] |
| The changelog entry dated 2026-06-11: "Apply bills details (since 2021): rate limit relaxed. The rate limit of POST / Apply bills details (since 2021) has been changed from 12 requests per day to 1 request per 10 seconds per user." The endpoint page still reads 12 per day on 2026-12-09. **The two statements conflict and this research does not pick one.** | [CITED: okx.com/docs-v5/log_en/, 2026-06-11 heading; read 2026-12-09] |
| `GET /api/v5/account/bills-history-archive`: "Rate Limit: 10 requests per 2 seconds". `fileHref`: "The expiration of every link is 5 and a half hours. If you already apply the files for the same quarter, then it don't need to apply again within 30 days." `state`: "finished", "ongoing", "failed": Failed, please apply again. | [CITED: same section, read 2026-12-09] |
| Whether a repeat apply for the same quarter consumes quota is not stated. | `[ASSUMED]` (259 RESEARCH A3 assumed it does; designed to the stricter reading) |

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Newest-four re-read after every cooldown, over-cap quarters reached only by an operator | Chained walk through older quarters, one step per account per UTC day | This phase | The cooldown now means "the walk is complete or stuck", not "a read happened" |
| `link_expired` exhausted job re-chains on the next sync | It holds the 14-day cooldown | This phase (VROB-02) | Stops a daily re-chain that spends up to 8 applies a day for weeks (259 REVIEW M-R2-01) |
| `okx_fills_reach_clamped` wiped within one job chain | Carried across the derive prestamp and the CSV rebuild, cleared by the next clean OKX read | This phase (TODO-03) | The far-edge skip leaves a lasting, operator-readable signal |

**Deprecated/outdated:** the CONTEXT/ROADMAP phrase "12 a day per user ID" is the endpoint page's text; the 2026-06-11 changelog says the limit was relaxed. Unresolved (A1).

## TODO-03 probe design

### Model and files
New `analytics-service/scripts/okxbegin_probe.py` (name is the plan's choice) modelled on `scripts/bybitreads_probe.py` (closed vocabulary, `emit_record`, `validate_record`, `deploy_fingerprint`, exit codes, `main` with no arguments, `logging.disable`) and `scripts/derivegaps_probe.py` (`ReadOnlyRecordingExchange`, `failure_token`, `UNMEASURABLE_REASONS`), with `ReadOnlySupabase` from `scripts/walletoffset_probe.py` and `eligible_key_predicate` from `services.allocator_equity_derive`. Test file `tests/test_okxbegin_probe.py` modelled on `tests/test_bybitreads_probe.py` (it has the arms: tracer, decision table total, call ceiling, record vocabulary, planted-amount-never-printed, the view refuses write methods, `test_the_probe_source_names_no_write_method`, `test_the_write_name_pin_can_fail`, fingerprint moves with the vocabulary, `main` prints the exception type only).
The probe measures the VENUE directly through `private_get_trade_fills_history`, not the repo's reader (the bybitreads precedent: after the reader changes a probe that called it would stop measuring the legacy behaviour). `ReadOnlyRecordingExchange` resolves names starting `private_get_` only [VERIFIED: derivegaps_probe.py `_GET_PREFIXES` includes `"private_get_"`], so no POST (an archive apply) can resolve. The bybit probe keeps one view per section with its own ceiling; do the same here per shape.

### What it sends and measures
Keys: every eligible OKX key (`eligible_key_predicate`), labels `k1..kN`. Per key, three shapes, each a full page walk over `instType` in `SWAP, FUTURES, SPOT, MARGIN` (`_OKX_FILL_INST_TYPES` [VERIFIED: exchange.py:613]) with `limit "100"`, `after=<last billId>` paging (`after` is "records earlier than the requested billId"), and `begin` sent on EVERY page of the two begin shapes (the live reader's H-0666 note: without `begin` OKX falls back to a default window on pages 2+, which is itself a thing the no-`begin` shape measures):
- `A`: `begin` = now − 94 days (ms).
- `B`: `begin` = the floor, taken from the repo's own `_okx_fills_begin_floor_ms(now_ms)` (measuring the shipped floor).
- `C`: no `begin`.
Per shape the record carries only counts, booleans and closed tokens (no id, amount, symbol, or timestamp finer than a day; the run date is the only date):
`answer` in `rows | empty | error`; `failure_class` (`FAILURE_CLASSES`); `state` in `complete | incomplete | failed | call_ceiling`; `rows`; `pages`; `oldest_age_days` (whole days, or `field-absent`); `rows_before_floor` (ts < the floor at run time); `rows_before_calendar_3m` (ts < the exact calendar three-months instant, i.e. floor minus one day); `rows_before_90d`; `age_hist` (counts per whole-day age for ages 85 to 96, as a fixed-format string validated by a regex) .
Run-level fields: `floor_age_days`; `calendar_edge_age_days` (the exact age of the calendar-three-months instant); `rules_distinguishable` (true when the calendar edge age is not 90, so calendar-three-months and 90-days predict different edges); `stored_band_rows` (count of the account's stored OKX fills with age in 88 to 93 days, read through `ReadOnlySupabase`, matched in memory by `exchange_fill_id`); `stored_band_served_A`, `stored_band_served_B`, `stored_band_served_C` (how many of those the venue returned under each shape); `informative` (true only when A returned at least one row aged 88 to 93 days); `run_date`.
The stored band is ground truth for "the venue serves this fill"; it is NOT the verdict input alone (archive-written rows in that band were never served by `fills-history`).
Budget: each walk is about 13 pages for the discuss-time account (about 1,200 fills over the reachable span, 100 per page) plus one empty page per empty instType, so 3 shapes cost on the order of 50 to 60 calls. Set a per-shape view ceiling of about 150 and a per-`instType` page cap of 30; a capped walk is `incomplete` and forces the verdict to `undecided`. The docs give 10 requests per 2 seconds and ccxt's rate limiter paces it, so the worst case is about 90 s.
Exit codes as bybitreads: 0 only when every eligible key is measured, `informative` and no section failed; 1 otherwise. A run with `informative: false` exits 1 ("a quiet window never reads as a pass").

### Decision table (a pure `floor_verdict(...)` function, total over its inputs, tested)
Inputs: the three shape readings, `floor_age_days` (F), `calendar_edge_age_days` (c), `rules_distinguishable`, `informative`. Oldest ages are whole days.

| # | Reading | Verdict token | What it proves | Floor action |
|---|---------|---------------|----------------|--------------|
| 1 | `informative` false, or any shape `state` not `complete`, or a transport failure class (not `BadRequest`/`ExchangeError`) | `undecided` | No evidence | No floor change; re-run on another day. A single `undecided` does not close TODO-03 |
| 2 | A `answer` = `error` (class `BadRequest` or `ExchangeError`) and B `rows` > 0 | `refuses_older_begin` | OKX refuses an out-of-reach `begin`; the clamp is what keeps a retry from erroring | Keep the clamp. Floor must not be earlier than the edge (pin: `floor_age_days <= C oldest_age_days`) |
| 3 | A `answer` = `empty` and B `rows` > 0 | `empties_older_begin` | The worst case in 255 R3-WR-01: an out-of-reach `begin` returns nothing, so an unclamped retry would lose the whole span | The clamp is load-bearing. Floor must be inside the edge. Add a test that the reader never sends a `begin` older than the floor on any page |
| 4 | A rows, `A.rows_before_floor` = 0 and `C.rows_before_floor` = 0 | `edge_inside_floor` | OKX's own edge is no earlier than the floor; the current floor loses nothing at the far edge | Floor unchanged. Pin the edge: `C.oldest_age_days <= F` at the run date, hand-typed |
| 5 | A rows with `A.rows_before_floor` > 0, and `A.oldest_age_days` equals `C.oldest_age_days` (the no-`begin` read reaches the same edge) | `serves_older_than_floor` | OKX serves rows older than the floor and clips an older `begin` to its edge | Move the fills floor to the measured rule: calendar-three-months (drop the `+ 86_400_000`) when `A.oldest_age_days == calendar_edge_age_days` and `rules_distinguishable`; 90 days when it equals 90 and `rules_distinguishable`; otherwise `undecided` (the run date cannot tell the rules apart). Triggers Pitfall P1 (decouple the bills floor). Keep the clamp itself |
| 6 | C `oldest_age_days` is far younger than A and B (a window of a few days) | `no_begin_defaults_to_short_window` | Confirms `begin` must be sent on every page (already pinned by `test_a_retry_seeded_from_a_93_day_bound_sends_the_clamped_begin`) | No floor change; add a note |

Run date matters: from 1 to 30 December the calendar edge is 91 days back, which differs from the 90-day rule, so a December run distinguishes the two rules (`rules_distinguishable` true). Today (2026-12-09) the shipped floor is 90 days old (the calendar edge 91 days, plus one day), so on this date the shipped floor and a 90-day rule coincide and only the edge reading in A and C separates them. [VERIFIED: computed from `_okx_fills_begin_floor_ms` arithmetic: Sep 9 to Dec 9 is 91 days]. Whatever the verdict, one date can only pin one date: the test pinned to the probed edge pins the floor at the hand-typed run date and the rule's other dates stay `[ASSUMED]`; keep the rule that is later (smaller reach) wherever the run cannot distinguish (255 R3-WR-01 option b).

### The run procedure (the founder's ruling authorizes the phase agent to perform it)
Recorded precedents: 231-02 plan Task 3 (steps 1-9), 186-04 plan Task 1 and 184-04. Phase 251 recorded no Railway probe (its probes were scratch scripts against a mocked handler), so cite 231, 186 and 184, not 251.
1. The probe and its tests must be on `main` and deployed first: ship PR 1 (probe plus the other independent work) with `/gsd-ship` then `/land-and-deploy`; record the merge commit, main CI bound to the head SHA, and the deployed commit read-only from Railway. The ship branch must change nothing under `.planning`.
2. Compute the expected fingerprint freshly in a throwaway detached worktree of the deployed commit: `python -c 'import scripts.<probe> as p; print(p.deploy_fingerprint())'` from `analytics-service/`.
3. Keep the current start command in a scratch file outside the repo. Redeploy the backfill worker FROM SOURCE pinned to the merge commit with a temporary `sh -c` command that prints `IMPORT<N> ` plus the fingerprint, starts `python -m scripts.<probe>` in the background, prints `probe-exit: <code>` when it ends, then `exec`s the worker's normal start. Run only between 00:30 and 21:30 UTC.
4. Read the records from the service log (Railway renders each JSON stdout line as attributes; rebuild each record with sorted keys and compact separators; Railway drops a trailing `.0`). Never `railway ssh`.
5. Restore at once after `probe-exit:` appears, or 40 minutes after the wrapper deployment succeeds without it (record `probe-exit: none (restored at deadline)` and stop for a re-run decision). Original start command back, redeploy from source, deployment SUCCESS, log shows normal startup and no `IMPORT<N>` or `probe-exit:` line. Record `worker-restored: yes`. A worker that does not return outranks everything.
6. Report the output to the coordinator (founder ruling). Railway variables are never listed.
The Dockerfile header says one service runs the default CMD (a 2026-08-26 correction), while 231 and 186 name the services `quantalyze-analytics-backfill` and `quantalyze-analytics`: re-measure at run time which service holds the backfill worker's start command (read-only service listing, no variables) before editing anything [CITED: analytics-service/Dockerfile header lines 1-6; 231-RESEARCH.md].

## Recommended arm names

### VROB-02 (plan 01)
- `test_cooldown_rules[exhausted_link_expired_holds_the_cooldown]` expecting `cooldown` (RED on the current set: the chain returns `enqueued`).
- `test_cooldown_unanswered_classes_bind_the_job_sets` with `(transient - {"link_expired"}) | {"invalid_input"}`.

### VROB-01 (plan 02)
Chain arms (`tests/test_okx_archive_fills_chain.py`, using `_World`; add a `gte` to its `_Query` and `updated_at` to `_job_row`):
- `W1_walk_step_due_next_utc_day`: a `done` fills_apply row whose result block has `info.outcome` `applied` and `info.over_cap_quarters` `["2025-Q3"]`, `updated_at` yesterday, none other: verdict `enqueued`.
- `W2_walk_held_same_utc_day`: the same row with `updated_at` today (inside the day, after 00:00Z): `cooldown`, zero enqueues.
- `W3_walk_held_when_another_archive_job_ran_today`: an OKXHISTORY-mode (`calibrate`) row or a `fills_calibrate` row on a SIBLING key with `updated_at` today: `cooldown`.
- `W4_walk_held_when_another_archive_job_is_in_flight`: a `pending` `preflight` row on a sibling key: `cooldown`.
- `W5_nothing_left_holds_the_14_day_cooldown`: a `done` row with `over_cap_quarters` `[]`: `cooldown`.
- `W6_walk_held_when_a_step_stopped_permanently`: a `failed_final` named permanent stop beside the done row: `cooldown`.
- `W7_malformed_result_block_fails_closed`: `member_progress` missing, `info` not a mapping, `over_cap_quarters` not a list of `YYYY-Qn` tags, `outcome` `read_complete`: `cooldown` each (parametrized).
- `W8_calibrate_result_is_never_a_cursor`: a `fills_calibrate` done row with a non-empty `over_cap_quarters`: unchanged cooldown semantics (the mode filter stays in the query).
Job/plan arms (`tests/test_okx_archive_fills_job.py`, `_apply.py`):
- `W9_plan_with_a_cursor_reads_the_next_older_quarters`: `plan_fill_quarters(..., remaining=...)` from a nine-quarter derived set reads four older quarters and leaves the rest; with `remaining=None` the existing arms are byte-identical.
- `W10_finished_cursor_reads_nothing`: `remaining` set, `D ∩ remaining` empty: `info.outcome == "nothing_to_read"`, `info.walk == "finished"`, zero `private_*` calls, no key decrypted.
- `W11_override_ignores_the_cursor`: with `quarters` set, `remaining` is not read and `over_cap == ()`.
- `W12_a_step_spends_at_most_one_jobs_budget`: `world.calls_of(APPLY) <= MAX_FILLS_QUARTERS * FILLS_MAX_APPLIES_PER_QUARTER` on every step, plus a constant arm pinning `MAX_FILLS_QUARTERS * FILLS_MAX_APPLIES_PER_QUARTER == 8` and `<= 12`.
- `W13_result_block_fits_the_metadata_bound`: `len(json.dumps(result)) < 8192` with headroom on the largest fixture, `info.walk` present.
The two-read arm (success criterion 1), `W14_five_quarter_history_completes_across_two_reads`: one `_okx_archive_fills_fakes.install` world with anchor `2025-07-15` (five derived quarters) and a CSV per quarter in `world.csv_by_quarter` (2025Q3, 2025Q4, 2026Q1, 2026Q2, 2026Q3). Step 1: `chain` returns `enqueued`, the job runs, `info.over_cap_quarters == ["2025-Q3"]`. Materialize the done row (`status done`, `member_progress = world.last_result()`, `updated_at` = the step's end) into `world.supabase.tables["compute_jobs"]`. Same UTC day: the chain returns `cooldown`. Advance both clocks one UTC day: the chain returns `enqueued`, the job reads exactly `(2025, "Q3")`, writes its fills, `over_cap_quarters == []`. Assert all five quarters' fills are stored and the apply POSTs of each step are at most 8. RED on the pre-fix code: the second chain call returns `cooldown` for 14 days.

### TODO-03 (plans 03 and 04, then the floor in plan 05)
- `test_the_clamp_logs_one_warning` and `test_no_warning_when_the_start_is_in_reach` (caplog, `quantalyze.analytics`).
- `test_okx_flag_is_carried_with_its_shape` and `test_okx_flag_only_true_is_carried` (`tests/test_binance_sync_flags.py`), `test_okx_key_is_not_a_guard_key`.
- `TestStrategyModeOkxSyncFlagCarry.test_the_okx_flag_survives_the_prestamp`, `..._the_derive_failed_stamp_still_carries_it` (`tests/test_derive_broker_dailies_dualmode.py`, key row exchange `okx`).
- `test_the_csv_rebuild_carries_the_okx_flag` (`tests/test_csv_analytics_runner.py`).
- `test_a_clean_okx_read_clears_the_flag`, `test_a_raised_okx_read_keeps_it`, `test_a_binance_key_never_clears_via_the_okx_gate` (mirror the Binance D-09 arms at `tests/test_binancefills_cursor.py` near line 1128).
- The probe test file (above) and `test_the_floor_is_pinned_to_the_probed_edge` in `tests/test_nullanchor_bound.py` (hand-typed run date, edge age and the epoch ms of both).
### AUDT-01 (plan 03 or its own)
- `test_okx_archive_floor_day_docstring_names_every_reader` (the docstring contains each reader's name and no longer contains "Only `okx_zero_lead` reads it") and `test_every_reader_of_okx_archive_floor_day_is_named` (an AST scan of `services/*.py` for references to `_okx_archive_floor_day`, compared with the documented set, in the style of `test_the_allowlist_equals_the_set_of_binance_keys_the_producers_write`). The second is RED when a new reader appears undocumented.

## Readers of `_okx_archive_floor_day` (AUDT-01)

Definition: `job_worker.py:6259` [VERIFIED: Read, quoted: `def _okx_archive_floor_day(now_utc: datetime) -> str:` and the docstring ending "Only `okx_zero_lead` reads it."]. The function is `exchange_module._okx_fills_begin_floor_ms(int(now_utc.timestamp() * 1000))` rendered as a UTC ISO day. Readers, from `grep -n` of `services/`, `scripts/` and `routers/` this session:

| # | Reader | Location | Role |
|---|--------|----------|------|
| 1 | `okx_zero_lead(returns, funding, _marks_in[0].day, _okx_bills_reach_day(_lead_now), _okx_archive_floor_day(_lead_now))` | `job_worker.py:12252` | the `archive_floor_day` parameter of `broker_dailies.okx_zero_lead` (leads the series with flat days from `max(reach_day, archive_floor_day)`) |
| 2 | `_okx_archive_floor: str \| None = (_okx_archive_floor_day(_utc_now()) if venue == "okx" else None)` | `job_worker.py:12499-12500` | the OKX write floor and the coin floor: `_okx_write_floor = _okx_archive_floor` (line 12502), lowered to `min(_okx_write_floor, _applied_marks.covered_from)` when marks exist (12506); used at 12510 (the segment returns), 13349 and 13361 (the `csv_daily_returns` rows written), 13444-13446 (the span), and as `write_floor=_okx_write_floor, coin_floor=_okx_archive_floor` at 12846 and 13792 (`_unit_segments_payload`) |
| 3 | `if venue == "okx" and _covered_from <= _okx_archive_floor_day(_utc_now()):` | `job_worker.py:13434` | the covered-from check (the span names the day after the first mark when it is on or before the floor) |
| 4 | the import `_okx_archive_floor_day,` | `okx_archive_job.py:103` | binds the name into the archive job module (patching `services.job_worker._okx_archive_floor_day` does NOT reach this binding; tests patch `okx_archive_job._okx_archive_floor_day`, tests/test_okx_archive_apply.py:1668) |
| 5 | `flow_window_first_day=(None if floor is None else max(floor.date().isoformat(), _okx_archive_floor_day(now_utc)))` | `okx_archive_job.py:1760` | the archive job seam: the first day the live transfer bills own |

The docstring rewrite names rows 1-5 (OKX write floor and coin floor, covered-from check, `okx_zero_lead`, the archive job seam) and states that it is the same rule as `_okx_fills_begin_floor_ms`, which is what P1 is about. The phrase "Only `okx_zero_lead` reads it" goes.

## The callers of the fills floor (TODO-03, "every caller")

| Caller | Location | Use |
|--------|----------|-----|
| the clamp | `exchange.py:3604`, `begin_floor_ms = _okx_fills_begin_floor_ms(_now_ms())` in `_fetch_raw_trades_okx` | raises an old seed to the floor, sets `okx_fills_reach_clamped` |
| the chain write bound | `okx_archive_fills_chain.py` `_chain`: `write_bound_ms = _okx_fills_begin_floor_ms(now_ms) + WRITE_BOUND_MARGIN_MS` | anchor in reach test |
| the archive job | `okx_archive_fills.py` `_prepare`: `floor_ms = _okx_fills_begin_floor_ms(now_ms)`, `write_bound_ms = floor_ms + WRITE_BOUND_MARGIN_MS`, and the `floor_ms=` argument of `plan_fill_quarters` | write bound, reconcile quarter, `unreachable` span |
| `_okx_archive_floor_day` | `job_worker.py:6266` | the five readers above |
The sync's first-sync anchor is NOT a caller: it uses `OKX_FILLS_REACH_DAYS = 93` [VERIFIED: exchange.py:818 `OKX_FILLS_REACH_DAYS: int = 93`].

## Apply budget: what each side spends, and where

| Spender | Where | Bound |
|---------|-------|-------|
| Chained / manual fills read | `okx_archive_fills.py`, `_counted_apply`, count persisted before each POST | `MAX_FILLS_QUARTERS` 4 quarters times `FILLS_MAX_APPLIES_PER_QUARTER` 2 = 8 per job [VERIFIED: okx_archive_fills.py:195 `MAX_FILLS_QUARTERS: Final[int] = 4` and :198 `FILLS_MAX_APPLIES_PER_QUARTER: Final[int] = 2`] |
| OKXHISTORY rebuild (`preflight`, `calibrate`, `apply`) | `okx_archive_job.py` `_quarter_step`: an apply at the start of every claim for every quarter, plus up to `MAX_REAPPLIES` = 1 | up to 2 POSTs per quarter per claim, 4 quarters (`_MAX_QUARTERS: Final[int] = 4`), repeated on every re-claim of a waiting job; no persisted per-job cap. Operator-enqueued only |
| The endpoint page's quota | docs | 12 a day per user ID (page) or 1 per 10 s (changelog); unresolved |
So one chained job (8) leaves 4 of 12 for anything else that day: an OKXHISTORY job of four quarters does not fit beside it, hence the spend guard (P4). The pinned spacing is: at most one chained job per account per UTC day, and none on a day another archive job of the account is active.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | 12 a day is the binding apply limit (the page), not 1 per 10 s (the changelog) | Apply budget, P5 | If 1 per 10 s is in force the guard is merely conservative; if neither holds the budget analysis is moot |
| A2 | A repeat apply for an already-applied quarter consumes quota (259 RESEARCH A3, designed to the stricter reading) | Apply budget, P4 | If it does not, OKXHISTORY's repeated per-claim applies cost nothing and the guard over-holds on those days |
| A3 | How OKX answers a `begin` older than its reach (error, empty, clip) | TODO-03 | The reason for the probe; every verdict row depends on it. Until measured the clamp stays |
| A4 | A `done` job row keeps `metadata.member_progress` (the merge is `||` into `metadata`, the runbook's job-result SQL reads it from done rows; not re-read from a PROD row this session) | Pattern 1 | If a completion RPC rewrote `metadata`, the cursor would be empty and the walk would never continue (a loud arm failure on PROD, not a wrong value). Verify once with a read-only PROD query before the walk ships, marker query first |
| A5 | The daily `sync_trades` arrives on each UTC day, so a step is enqueued the day after the previous one | Pattern 2 | A sparser sync only slows the walk |
| A6 | The founder's account has fills aged 88 to 93 days on the probe's run date | Probe | The probe returns `undecided` and is re-run; costs a second worker redeploy |
| A7 | The largest result block with `info.walk` stays under the 8192-octet metadata bound | Runtime State Inventory | A `set_compute_job_progress` write would fail; the arm W13 measures it |
| A8 | The calendar-three-months versus 90-days question can be settled from one run date only when `rules_distinguishable` is true | Probe | A non-distinguishing date keeps the later (smaller) floor |
| A9 | Railway's MCP/CLI can set the start command and deploy from source pinned to a commit (the 231 precedent) | Run procedure | The run cannot happen; the plan's checkpoint says stop and report |

## Open Questions (RESOLVED)

1. **Floor decoupling (needs a ruling only if the probe moves the floor).**
   - What we know: `_okx_archive_floor_day` shares the fills rule; the probe measures `fills-history` only.
   - What's unclear: whether the founder wants the bills floor to follow a fills measurement.
   - Recommendation: keep the bills floor on the OLD rule via a separate function (behaviour unchanged, AUDT-01 honoured), unless the founder rules otherwise. Decide at the probe-result checkpoint, not now.
   - RESOLVED: CONTEXT `### Decided autonomously` [TODO-03]: the bills floor keeps its current rule in its own function (plan 05).
2. **The seam between walk steps is unchecked (P3).** Recommendation: record it in the runbook; do not spend an extra apply to check it.
   - RESOLVED: recorded as a known limit in plan 02's runbook text.
3. **Should the universal spend guard also apply to the first fresh read?** Recommendation: yes (the ruling says "one account's chained reads" per UTC day). It only delays a first read by up to a day when another archive job ran that day.
   - RESOLVED: CONTEXT `### Decided autonomously` [VROB-01] spend guard: yes (plan 02).
4. **Cost of the 14-day refresh.** After a completed walk the chain re-reads the newest four every 14 days when the earliest stored fill is not within two days of the anchor (existing behaviour for sparse accounts). The walk makes each such cycle longer (more steps). Not changed here; named so the founder is not surprised.
   - RESOLVED: named in plan 02's runbook text; behaviour unchanged.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Python 3.12 venv with pytest, mypy | all tests, the CI gates | yes, in the MAIN checkout only: `/Users/helios-mammut/claude-projects/quantalyze/analytics-service/.venv/bin/python` (3.12.13, mypy 2.4.0); the worktree has no `.venv` | 3.12.13 | `make install` in the worktree; or call the main venv's python by absolute path from the worktree's `analytics-service/` |
| System `python3` / `mypy` | — | 3.14.3 / mypy 2.0.0 (NOT the CI pin; the Makefile warns about 3.13/3.14 venvs) | — | Do not use for gates |
| Docker | the CI local-stack lane only | present, NOT to be run (instruction) | — | Offline tests need no DB |
| `uv` | `make lock` | present | — | not needed (no dependency change) |
| Railway MCP / CLI | the probe run | tools are listed for this session; not exercised in research | — | Founder-run if unavailable |
| OKX docs | research | reachable (curl, WebFetch) | read 2026-12-09 | — |

**Missing dependencies with no fallback:** none for building. The probe run needs Railway access and the founder's read-only OKX key inside the worker.
**Missing dependencies with fallback:** the worktree venv (use the main checkout's by absolute path).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | pytest `<9.2` with pytest-asyncio (`asyncio_mode = auto`), pytest-xdist in CI |
| Config file | `analytics-service/pytest.ini` (`testpaths = tests`, `pythonpath = .`) |
| Quick run command | `cd analytics-service && $PY -m pytest tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_job.py tests/test_okx_archive_fills_apply.py -q -p no:cacheprovider` |
| Full suite command | CI runs `pytest -n auto --dist loadgroup --cov=services --cov=routers --cov=main_worker --cov-report=term-missing --cov-fail-under=80` against a private local stack; do not run it here (live-DB modules need the lane). Run the named files below instead |
| Type gate | `$PY -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` (cwd `analytics-service/`; `scripts/` and `tests/` are not in the gate) |

`$PY` is `/Users/helios-mammut/claude-projects/quantalyze/analytics-service/.venv/bin/python`. Measured this session from the worktree's `analytics-service/`: the three OKX archive test files give `148 passed in 6.76s`; mypy gives `Success: no issues found in 151 source files` (8 s, warm cache). pytest runs only from `analytics-service/`; use `grep -a`; never `importlib.reload` in tests (memory rules).

### Phase Requirements to Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| VROB-02 | exhausted `link_expired` holds the cooldown | unit | `$PY -m pytest tests/test_okx_archive_fills_chain.py -q -k "cooldown"` | file yes, arm new (Wave 1) |
| VROB-01 | cursor read, spend guard, walk step due, five quarters over two reads | unit + integration (fakes) | `$PY -m pytest tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_job.py tests/test_okx_archive_fills_apply.py -q` | files yes, arms new |
| VROB-01 | the combined chain-plus-job arm | integration (fakes) | `$PY -m pytest tests/test_okx_archive_fills_walk.py -q` (new file using `tests/_okx_archive_fills_fakes.install`) | new, Wave 0 |
| TODO-03 | clamp WARNING and the floor pin | unit | `$PY -m pytest tests/test_nullanchor_bound.py -q -k "Okx"` | file yes, arms new |
| TODO-03 | flag carry (prestamp, failed stamp, CSV rebuild, clear gate) | unit | `$PY -m pytest tests/test_binance_sync_flags.py tests/test_derive_broker_dailies_dualmode.py tests/test_csv_analytics_runner.py tests/test_binancefills_cursor.py -q` | files yes, arms new |
| TODO-03 | the probe | unit | `$PY -m pytest tests/test_okxbegin_probe.py -q` | new, Wave 0 |
| AUDT-01 | docstring names every reader | unit | `$PY -m pytest tests/test_okx_archive_floor_readers.py -q` | new, Wave 0 |
| all | regression of the readers' consumers | unit | `$PY -m pytest tests/test_okx_sparse_first_mark.py tests/test_okx_transfer_flows_derive.py tests/test_okx_transfer_flows_switched.py tests/test_okx_unit_switch_readers.py tests/test_okx_archive_apply.py -q` | yes |
| CI | type gate | static | the mypy command above | yes |

### Sampling Rate
- **Per task commit:** the quick command plus the file the task touched.
- **Per wave merge:** every file in the table plus mypy.
- **Phase gate:** all of the above green and the PROOF-01 neuters recorded before `/gsd-verify-work`.

### Wave 0 Gaps
- [ ] `tests/test_okx_archive_fills_walk.py`: the five-quarter chain-plus-job arm. It needs a helper that materializes a finished job into `world.supabase.tables["compute_jobs"]` (`status done`, `metadata = {"mode": "fills_apply", "member_progress": world.last_result()}`, `created_at`, `updated_at`) and an `enqueue_compute_job` capture, advancing BOTH clocks (`exchange._now_ms` and `okx_archive_job._wall_ms` / `_utc_today`). Neither fake materializes an enqueued row today; the job fake already serves `compute_jobs` with `eq`, `in_`, `gt`, `gte`, `lt`, order and limit and understands `metadata->>mode`.
- [ ] `tests/test_okx_archive_fills_chain.py`: its `_Query` has no `gte`; add one (three lines) or use `gt` with the previous midnight minus a microsecond; `_job_row` needs `updated_at` and an optional `metadata` result block; `_value` already reads `metadata->>mode`.
- [ ] `tests/test_okxbegin_probe.py` and the script, modelled on `tests/test_bybitreads_probe.py` (it carries its own `_FakeBybit(ccxt_async.bybit)` fake exchange and `_FakeSupabase`).
- [ ] `tests/test_okx_archive_floor_readers.py` (AST census of `_okx_archive_floor_day` references and the docstring).
- [ ] No framework install needed.

### PROOF-01 (every gate RED first)
Procedure from the repo's own records (231-04, 231-06 SUMMARYs): byte backup of the file to the scratchpad (`cp file $SCRATCH/file.bak`), apply the neuter edit, run the named arm and record the RED line verbatim, `cp $SCRATCH/file.bak file && cmp file $SCRATCH/file.bak`, run GREEN. Never `git checkout`, `git restore` or `git stash`. Candidate neuters, one per gate:
- VROB-02: re-add `"link_expired"` to `_UNANSWERED_STOP_CLASSES` -> `exhausted_link_expired_holds_the_cooldown` RED.
- VROB-01: make `_walk_step_due` always False (RED W1 and W14); make the spend guard read `created_at` only (RED W2 variant with a late-updated row); remove the `remaining` filter in `plan_fill_quarters` (RED W9 and W14); drop the `info.walk` stamp or the `nothing_to_read` exit (RED W10).
- TODO-03: delete the `logger.warning` (RED the log arm); drop the OKX tuple from the union (RED the carry arms); drop `_okx_read` from the clear gate (RED the clear arm); in the probe, add a write-looking name (RED `test_the_probe_source_names_no_write_method`) and print a raw value (RED the planted-amount arm).
- AUDT-01: restore "Only `okx_zero_lead` reads it" or delete a reader name from the docstring (RED the docstring arm); add a fake reader reference in a scanned file (RED the census arm).

## Security Domain

`security_enforcement` is absent from `.planning/config.json`, so it is treated as enabled.

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no new auth surface); the probe uses the founder's existing read-only key inside the worker | decrypt only inside the worker, `eligible_key_predicate` |
| V3 Session Management | no | — |
| V4 Access Control | yes | the probe's `ReadOnlySupabase` (select only) and GET-only exchange view; the account check stays `perm` read-only for the archive job |
| V5 Input Validation | yes | `_read_fills_input` closed vocabulary; `walk_remaining` fail-closed parsing of the stored block; the probe's `validate_record` |
| V7 Error Handling and Logging | yes | no venue text, ids, amounts or fine timestamps in any log, result block, `last_error` or probe line; the clamp WARNING logs two integers |
| V8 Data Protection | yes | the flag is a constant boolean on an anon-readable column; the probe output is pasted into a tracked file in a public repo |
| V6 Cryptography | no | — |

### Known Threat Patterns for this stack

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Probe writes to PROD or the venue (an apply POST, an order) | Tampering | `ReadOnlySupabase`; the exchange view resolves `private_get_` names only; a test pins the file's own text for write-method names and the pin is shown able to fail |
| Probe output leaks an id, amount, symbol, address or fine timestamp | Information disclosure | `emit_record` is the only path to stdout, closed vocabulary, whole-day ages, `assert_sanitized`, exception TYPE only on failure |
| Apply quota exhausted by an automatic loop (denial of service against the founder's own OKXHISTORY work) | Denial of service | the VROB-02 cooldown, the per-account-day spend guard, the persisted per-quarter count, the per-job cap |
| A tampered or malformed stored result block steers the walk | Tampering | `walk_remaining` accepts only the exact stored shape and tags matching `^\d{4}-Q[1-4]$`; anything else is "no cursor" and the cooldown holds |
| Temporary start command leaves the worker broken | Denial of service | background probe then `exec` of the normal start, restore verified, `worker-restored: yes`, a deadline (231-02 T-231-04 pattern) |
| A deploy mismatch runs an older probe | Tampering | deploy fingerprint computed fresh at the deployed commit and compared with the worker's printed line |
| Sync flag on an anon-readable column discloses data | Information disclosure | the key is constant `True`, no symbol or account in its name (255-SECURITY, flag review 3) |

## Project Constraints (from CLAUDE.md)

Actionable directives from `./CLAUDE.md`, `~/.claude/CLAUDE.md` and the founder's memory, treated with the authority of locked decisions:
- Banned packages (`react-native-international-phone-number`, `react-native-country-select`): none relevant; no package is added.
- **CHANGELOG discipline:** every ship writes a CHANGELOG entry in the same commit as the `VERSION` bump (4-digit, byte-equal in `VERSION` and `package.json`, never `npm version`); enumerate every commit, group by theme, cross-check. Name the TODOS entries the ship closes. Never write a CI-skip token in a commit message or PR body, even to deny it. Never quote a credential-shaped literal in CHANGELOG prose.
- **TODOS.md holds open work only:** the ship deletes `[259-LINK-EXPIRED-NO-COOLDOWN]`, `[259-ARCHIVE-QUARTER-CAP]` and `[255-OKX-BEGIN-REACH-PROBE]` (the entries this phase closes) in the same PR and names them in the CHANGELOG; fix any pointer to them (`.planning/PROJECT.md` line 96 names `[255-OKX-BEGIN-REACH-PROBE]`; `docs/runbooks/okxarchivefills-backfill.md` names `259-ARCHIVE-QUARTER-CAP` in section 1 and section 14). LOW and Info review survivors are not booked in `TODOS.md`.
- **Ship branch changes nothing under `.planning`** (founder rule; #1020 reverted #1019). `plan-anchor-verify` re-resolves every `file:line` anchor and named symbol a pending PLAN.md asserts, so plans should cite symbols.
- **Testing:** a data-integrity or user-facing gate must be able to fail: neuter, see RED, restore from a byte backup (never `git checkout`, `restore` or `stash` on uncommitted work). Tests encode intent (why), not just behaviour. Always `grep -a`. pytest only from `analytics-service/`. Never `importlib.reload` in tests. CI mypy strict belongs in every analytics-touching brief and pre-push check.
- **Migrations:** none expected; if one appears the migration lint, `migration-reviewer` and `rls-policy-auditor` apply. Never edit `supabase-migrate.yml`.
- **Data safety:** research did no PROD read. PROD reads go through MCP, one query per call, marker query first; this phase's probe is a venue read, not a DB write. Public repo: no secrets, PROD ids, home paths or account numbers in tracked text; never quote a search pattern as proof of absence.
- **Never read Railway variables.** Docker: stop and clean up after any use.
- **No AI authorship attribution:** no `Co-Authored-By` or `Claude-Session` trailers and no "Generated with Claude Code" in commits or PR bodies (founder memory 2026-10-20; it takes precedence over a harness reminder).
- **Subagents:** briefs say to ignore context warnings; the phase agent runs stages inline and spawns only leaf workers; the executor does not dispatch other `gsd-*` agents.
- Design system (`DESIGN.md`) and AGENTS.md Next.js notes: not applicable (no frontend change).

## Plan split and wave layout (Claude's discretion; a recommendation)

| Plan | Wave | Content | Files (conflicts) |
|------|------|---------|-------------------|
| 01 | 1 | VROB-02: set edit, binding test, RED arm, chain docstring, runbook section 2 | `okx_archive_fills_chain.py`, `tests/test_okx_archive_fills_chain.py` |
| 03 | 1 | TODO-03 code: WARNING, OKX allowlist, six carry sites, clear gate, TypedDict; AUDT-01 docstring and its two gates | `exchange.py`, `binance_sync_flags.py`, `job_worker.py` (two separate hunks: the clear gate near the epilogue and the docstring near `_okx_archive_floor_day`), `analytics_runner.py`, tests |
| 04 | 1 | The probe script and its tests (new files only) | `scripts/okxbegin_probe.py`, `tests/test_okxbegin_probe.py` |
| 02 | 2 (after 01, same files) | VROB-01 walk: `walk_remaining`, spend guard, `plan_fill_quarters(remaining=)`, `_prepare`, `info.walk`, the two-read arm, runbook sections 1, 2 and 14, module docstrings (remove "Quarter-walking is not built here") | `okx_archive_fills_chain.py`, `okx_archive_fills.py`, tests, runbook |
| 05 | 3 (after PR 1 is merged and deployed) | Run the probe (checkpoint, phase agent per the founder ruling), apply the verdict to the floor with the pinned test, the P1 decoupling if needed, CHANGELOG, TODOS deletions | `exchange.py`, `job_worker.py`, tests |
Ship PR 1 = plans 01 to 04 (the probe must be deployed before it can run); PR 2 = plan 05. One PR at a time; version digit by meaning; the CHANGELOG entry is written before the push.

## Sources

### Primary (HIGH confidence)
- In-repo files read and run this session: `analytics-service/services/okx_archive_fills_chain.py`, `okx_archive_fills.py`, `okx_archive_job.py`, `exchange.py` (floor, clamp, fills pager), `job_worker.py` (`_okx_archive_floor_day`, carry sites, clear gate, the sync seam), `binance_sync_flags.py`, `analytics_runner.py` (carry and TypedDict), `scripts/bybitreads_probe.py`, `derivegaps_probe.py`, `walletoffset_probe.py` (`ReadOnlySupabase`), tests named above, `supabase/schema/baseline.sql` (compute_jobs table, size constraint, in-flight index, `updated_at` trigger), `supabase/schema/functions/set_compute_job_progress.sql`.
- Commands run: `plan_fill_quarters` on two anchors; the three OKX archive test files (148 passed); CI's mypy command (Success, 151 files).
- OKX official docs, `okx.com/docs-v5/en/` and `okx.com/docs-v5/log_en/`, read 2026-12-09.

### Secondary (MEDIUM confidence)
- `.planning/milestones/v1.23-phases/259-*` (CONTEXT, RESEARCH, REVIEW M-R2-01), `255-*` (REVIEW-R3 R3-WR-01/R3-WR-02, SECURITY), `264-*` (REVIEW WR-02), `.planning/milestones/v1.22-phases/231-*` (plan 02 Task 3, PROBE-RESULT, SUMMARY), `186-*` (plan 04), `docs/runbooks/okxarchivefills-backfill.md`, `CHANGELOG.md` 2026-11-27 entry.
- Phase 270's files are not on this branch and were not needed: `git show 9e2f4ef2c:.../270-REVIEW.md` mentions none of the floor, fills or archive code.

### Tertiary (LOW confidence)
- None used as a basis for a claim. WebSearch results about third-party SDKs were not relied on.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH, nothing new.
- Architecture (walk design): MEDIUM-HIGH, built from read code and verified fixtures; the PROD completion behaviour of `member_progress` on a `done` row (A4) is cited, not re-read.
- Probe design and decision table: MEDIUM; the venue behaviour it measures is exactly the unknown.
- Pitfalls: HIGH for P1-P5 and P7-P10 (read in code), MEDIUM for P2 and P6 (reasoned from the code).

**Research date:** 2026-12-09
**Valid until:** 2026-12-23 for the code seams (fast-moving: phases 273, 281 and others run in parallel and touch `job_worker.py`); re-read `okx_archive_fills_chain.py` and `exchange.py` at the plan commit. The OKX doc facts should be re-read on the day of the probe run.
