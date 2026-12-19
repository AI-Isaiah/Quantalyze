# Phase 272: OKXARCHIVE — OKX fills reads reach as far back as the account needs and stop when OKX says stop - Context

**Gathered:** 2026-12-09
**Status:** Ready for planning

<domain>
## Phase Boundary

Four requirements on the OKX fills read and the archive-fills chain, all in `analytics-service`:

- VROB-01: an OKX history that needs more than `MAX_FILLS_QUARTERS = 4` archive quarters completes on its own, with successive chained reads walking older quarters.
- VROB-02: an archive fills read that runs out of retries on `link_expired` starts the chain's 14-day cooldown.
- TODO-03: the fills read's `begin` floor is set from a measured OKX answer (a read-only probe on the founder's OKX account), the clamp logs at WARNING, and `okx_fills_reach_clamped` survives the chained `derive_broker_dailies` prestamp, carried or cleared like the Binance sync flags.
- AUDT-01: the docstring of `_okx_archive_floor_day` names every reader. No behaviour change.

Out of scope: any change to the rebuild modes' contract (`MODES`, `STOP_CLASSES`, Result shape v1), new job kinds, migrations (none are expected), and the 264/270 routed survivors not listed above.

</domain>

<decisions>
## Implementation Decisions

### VROB-01 — quarter-walking (founder ruling 2026-12-09, AskUserQuestion: "Build it (Recommended)")
- Build automatic quarter-walking. Successive chained `fills_apply` reads walk older quarters until the account's derived quarters are all read, and a chain-plus-job arm shows a five-quarter history completing across two reads. The manual `fills_apply` path with a `quarters` override stays available for operators. — **Reversibility:** costly — it changes what the automatic chain spends of OKX's archive apply budget and what the cooldown predicate in `okx_archive_fills_chain.py` means.
- The walk stays inside OKX's archive apply budget (about 12 applies a day per OKX user; `FILLS_MAX_APPLIES_PER_QUARTER = 2` per quarter per job), which the OKXHISTORY daily-returns rebuild shares. A walking step must never let one account's chained reads spend more of that budget in a UTC day than one job already may (4 quarters x 2 applies). Research and the plan measure and pin the exact spacing.
- Measured at discuss time (PROD, read-only, 2026-12-09): the three PROD OKX strategies share one account; their anchors are 2026-02-23, 2026-02-23 and 2026-04-30, and they need 2026 Q1 to Q3, three quarters. No PROD strategy is over the cap today; the walk is for a future longer history.

### TODO-03 — the begin probe (founder ruling 2026-12-09, AskUserQuestion: "Run it, agent does the swap (Recommended)")
- Run a reviewed, read-only, counts-only probe once on the founder's OKX account (the only OKX account in PROD; at discuss time it held 223 stored fills in the 88-to-93-day band). It sends `fills-history` GETs with `begin` at now minus 94 days, `begin` at the floor, and no `begin`, and records how OKX answers each. GETs only, no archive applies, no writes, output limited to labels, counts and booleans. — **Reversibility:** one-way — a live read against a venue on the founder's credentials.
- The phase agent may change the Railway backfill worker's start command to a temporary wrapper, run the probe once and restore the start command, as Phases 231 and 251 did. Railway variables are never read. The deploy fingerprint is checked before the run and the restore is confirmed after it. The probe's output is reported to the coordinator.
- The floor is then set from the measurement, with a test pinned to the probed edge. The clamp branch logs at WARNING under a log assertion. `okx_fills_reach_clamped` is carried or cleared through the chained `derive_broker_dailies` prestamp the way the Binance sync flags are (`carry_binance_sync_flags`).
- Prior evidence to weigh, not a substitute for the measurement: Phase 264 review WR-02 records that the archive serves about 90 days while the reach is 93.
- **Founder ruling 2026-12-10 on the probe result (AskUserQuestion): "Keep 90 days (Recommended)".** — **Reversibility:** costly — it sets the bound every OKX fills read clamps to. The probe ran once on 2026-12-10 (`272-PROBE-RESULT.md`): OKX served 223 fills aged 90 to 92 days that the shipped floor skips (shape A with `begin` at now minus 94 days served all 223 stored band fills; shape B with `begin` at the floor served none of them), and OKX's real edge remains unproven (no stored fill older than the oldest served one went unserved). The per-key verdict was `edge_unproven` on the four informative keys, and the summary `undecided` because one key had no fills. The fills floor stays at now minus three calendar months plus one day (90 days on the run date), pinned by a test to the probed edge; the run is not repeated.

### VROB-02 — link_expired starts the cooldown (Claude's call, confirmed by the coordinator)
- Remove `link_expired` from `_UNANSWERED_STOP_CLASSES` in `analytics-service/services/okx_archive_fills_chain.py` and update `test_cooldown_unanswered_classes_bind_the_job_sets` to match. A chain arm in which an exhausted `link_expired` job holds the cooldown is shown RED on the current set. The optional short cooldown for other unanswered failures is NOT built. — **Reversibility:** costly — it changes which failed jobs suppress the next chained read for 14 days.

### AUDT-01 — docstring (Claude's call, confirmed by the coordinator)
- Rewrite only the docstring of `_okx_archive_floor_day` in `analytics-service/services/job_worker.py` so it names every reader: the OKX write floor, the coin floor, the covered-from check, the archive job seam (`okx_archive_job.py`) and `okx_zero_lead`. It no longer says "Only `okx_zero_lead` reads it". No behaviour change.

### Decided autonomously
- [Proof] Q: "How is PROOF-01 recorded?" → Selected: "Every gate goes RED on pre-fix code or a neutered copy with its named arm, is restored from a byte backup (cp back, cmp) and goes GREEN; the neuter edit, command, RED line and GREEN line are recorded verbatim in each plan SUMMARY" — it is the roadmap's own success criterion 5 and the repo's testing rule.
- [Probe] Q: "Where does the probe script live and how is its output redacted?" → Selected: "analytics-service/scripts/, modelled on bybitreads_probe.py and derivegaps_probe.py: no arguments, ReadOnlySupabase, a read-only recording exchange with a call ceiling, emit_record with a closed vocabulary, a deploy_fingerprint, and a test pinning read-only on the file's own text" — follows established probe precedent; a script is cheap to change before it runs.

- [TODO-03] Q: "If the probe moves the fills floor, does the bills-archive floor (`_okx_archive_floor_day`) move with it?" → Selected: "No. The bills floor keeps its current rule in its own function; only the fills read's floor follows the probe" — keeps every bills reader's behaviour unchanged (AUDT-01 says no behaviour change), and the probe measures fills-history only (RESEARCH Open Question 1).
- [VROB-01] Q: "Does the per-account per-UTC-day spend guard apply to every chained enqueue, including a first fresh read?" → Selected: "Yes. The chain holds with the existing `cooldown` verdict while any `okx_archive_rebuild` job on the account's keys is in flight or was updated on the current UTC day" — the founder ruling requires staying inside the shared apply budget; the cost is at most a one-day delay (RESEARCH Open Question 2).
- [VROB-01] Q: "Does a done read persist the walk cursor?" → Selected: "Measured on PROD 2026-12-09 (read-only, marker query first): the two latest `done` `fills_apply` jobs carry `metadata.member_progress.info.over_cap_quarters` as a JSON array and `quarters` as an array; their metadata is about 4.9 KB of the 8192-octet CHECK" — closes RESEARCH assumption A4.

### Claude's Discretion
- Plan split, wave layout and arm names.

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `analytics-service/services/okx_archive_fills_chain.py`: the chain predicate, `_UNANSWERED_STOP_CLASSES`, `_counts_toward_cooldown`, `COOLDOWN_DAYS = 14`, the 00:00-01:45 UTC daily-chain window deferral.
- `analytics-service/services/okx_archive_fills.py`: `plan_fill_quarters` (pure), `QuarterPlan.over_cap`, `MAX_FILLS_QUARTERS`, `FILLS_MAX_APPLIES_PER_QUARTER`, the persisted per-quarter apply count, the manual `quarters` override.
- `analytics-service/services/exchange.py`: `_okx_fills_begin_floor_ms` and the clamp in `_fetch_raw_trades_okx` that records `okx_fills_reach_clamped`.
- `analytics-service/services/job_worker.py`: `_okx_archive_floor_day` and its readers (in `job_worker.py` and `okx_archive_job.py`), `carry_binance_sync_flags` and the derive prestamp.
- Probe precedent: `analytics-service/scripts/bybitreads_probe.py`, `analytics-service/scripts/derivegaps_probe.py` and their tests.

### Established Patterns
- A data-integrity gate must be shown RED with its named arm, then restored from a byte backup.
- OKX work also reads the OKX API docs (fills-history `begin`/`end`, the bills archive apply and its limits).

### Integration Points
- The `sync_trades` DONE-path seam that calls `chain_okx_archive_fills`.
- Tests: `tests/test_okx_archive_fills_chain.py`, `tests/test_okx_archive_fills_job.py`, `tests/test_okx_archive_fills_apply.py`, `tests/test_nullanchor_bound.py`.

</code_context>

<specifics>
## Specific Ideas

- Phase 259's `259-REVIEW.md` M-R2-01 and SFH N1 are the origin of VROB-02. Phase 255's review round 3 R3-WR-01 and R3-WR-02 are the origin of TODO-03.
- Phases 264 and 270 touched the same OKX archive and bills code; their REVIEW and VERIFICATION were read at discuss time. 264 WR-02 (the archive serves about 90 days) bears on the TODO-03 floor.

</specifics>

<deferred>
## Deferred Ideas

- A short (about 24 h) cooldown for other unanswered archive failures (optional in VROB-02): not built.

</deferred>
