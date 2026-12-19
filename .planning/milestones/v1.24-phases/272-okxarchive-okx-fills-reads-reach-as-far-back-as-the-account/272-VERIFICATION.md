---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
verified: 2026-12-10T18:00:00Z
status: passed
score: 5/5 must-haves verified
verified_at_sha: bf2d5e235dac6721757c27edd6779ae5d3480fa5
drift_subjects:
  - analytics-service/services/okx_archive_fills_chain.py
  - analytics-service/services/okx_archive_fills.py
  - analytics-service/services/exchange.py
  - analytics-service/services/job_worker.py
  - analytics-service/services/binance_sync_flags.py
  - analytics-service/services/analytics_runner.py
  - analytics-service/scripts/okxbegin_probe.py
  - analytics-service/tests/test_okx_archive_fills_chain.py
  - analytics-service/tests/test_okx_archive_fills_walk.py
  - analytics-service/tests/test_okx_archive_floor_readers.py
  - analytics-service/tests/test_nullanchor_bound.py
behavior_unverified: 0
overrides_applied: 0
---

# Phase 272: OKXARCHIVE Verification Report

**Phase Goal:** An OKX history longer than four archive quarters completes on its own, and an archive read that exhausts its retries on `link_expired` starts the chain's cooldown. The fills read's `begin` floor comes from a measured OKX answer, and `_okx_archive_floor_day`'s docstring names every reader.
**Verified:** 2026-12-10, worktree HEAD `bf2d5e235dac6721757c27edd6779ae5d3480fa5` (branch `gsd/phase-272-okxarchive`)
**Status:** passed
**Re-verification:** No, initial verification

Plans 01-05 shipped to main in PR #1505. Plan 06 (`bb919ecd6`) adds one test and a comment block. The evidence below comes from the code and from tests I ran, not from the SUMMARYs.

## Goal Achievement

### Observable Truths

| # | Truth (ROADMAP success criterion) | Status | Evidence |
|---|---|---|---|
| 1 | VROB-01: a history of more than `MAX_FILLS_QUARTERS = 4` quarters completes automatically across chained reads, and a chain-plus-job arm shows five quarters completing across two reads | VERIFIED | `tests/test_okx_archive_fills_walk.py::test_W14_five_quarter_history_completes_across_two_reads` drives the real `chain_okx_archive_fills` and real `dispatch`. Step 1 reads `2025-Q4..2026-Q3` and names `2025-Q3` as over the cap. The same UTC day the chain holds `cooldown`. The next UTC day the chain enqueues and the job reads exactly `2025-Q3` (`info.walk == "continued"`), and the trade for the old quarter is written. Five quarters are read once each (`len(world.downloads) == 5`). A finished walk holds the cooldown. Applies per step stay within `APPLY_BUDGET`. The arm passes at HEAD. |
| 2 | VROB-02: an exhausted `link_expired` starts the cooldown, `link_expired` leaves `_UNANSWERED_STOP_CLASSES`, the binding test matches, and the chain arm is RED on the old set | VERIFIED | `okx_archive_fills_chain.py:116-125`: the set holds `invalid_input`, `job_key_refused`, `live_fetch_failed`, `claim_budget_exceeded`, `fills_write_failed`, `fills_count_not_persisted`, and no `link_expired`. `test_cooldown_unanswered_classes_bind_the_job_sets` asserts `(transient - {"link_expired"}) | {...}` and `"link_expired" in okx_archive_job.TRANSIENT_STOP_CLASSES`, so the job still retries. The arm `exhausted_link_expired_holds_the_cooldown` exists. I re-ran the RED myself with a session-scoped plugin (in the scratchpad, no source edited) that re-adds `link_expired` to the set: `2 failed` (`test_cooldown_rules[exhausted_link_expired_holds_the_cooldown]` and `test_cooldown_unanswered_classes_bind_the_job_sets`). Without the plugin, the same selection passes. |
| 3 | TODO-03: the probe records OKX's answer for `begin` at now-94d, at the floor and with none; the floor is set from it and pinned by a test; the clamp logs WARNING under a log assertion; `okx_fills_reach_clamped` survives the chained derive prestamp | VERIFIED | The probe ran once on 2026-12-10 (`272-PROBE-RESULT.md`). Shapes A, B and C are recorded. Deploy fingerprint before and after matches, `worker-restored: yes`, no Railway variable read. Result: `edge_unproven` on four informative keys, summary `undecided`. A served all 223 stored band fills aged 90 to 92 days, and B served none of them. The founder ruled "Keep 90 days (Recommended)" on 2026-12-10, recorded in the ROADMAP goal text and in CONTEXT. `exchange.py:831-836` keeps the floor at now minus three calendar months plus one day. `test_nullanchor_bound.py::...::test_the_floor_is_pinned_to_the_probed_edge` pins `1796904000000` to `1789128000000` (age 90, at most 92). The clamp branch (`exchange.py:3625-3632`) calls `logger.warning(...)`, and `test_the_clamp_logs_one_warning` plus `test_no_warning_when_the_start_is_in_reach` assert it. The carry goes through `binance_sync_flags.OKX_SYNC_FLAG_KEYS`. `test_derive_broker_dailies_dualmode.py` (prestamp carry) and `test_binancefills_cursor.py` (OKX clear and carry, both directions) pass. |
| 4 | AUDT-01: the `_okx_archive_floor_day` docstring names every reader, no longer says "Only `okx_zero_lead` reads it", no behaviour change | VERIFIED | `job_worker.py:6276-6297` names `okx_zero_lead`, the OKX write floor and coin floor, the covered-from check, and the archive job seam. A grep for the old "Only ... okx_zero_lead" sentence over `services` and `tests` finds nothing. The readers match the code: `job_worker.py:12282` (`okx_zero_lead`), `:12530-12532` (write floor and coin floor), `:13464` (covered-from check), `okx_archive_job.py:103,1760` (job seam). `test_okx_archive_floor_day_docstring_names_every_reader` and the AST census `test_every_reader_of_okx_archive_floor_day_is_named` pass. The day now comes from `exchange._okx_archive_floor_ms`, a separate copy of the same arithmetic. Values are identical at every date, pinned at five hand-typed dates. |
| 5 | PROOF-01: every gate goes RED first on a neutered copy, is restored with `cp` and `cmp`, and goes GREEN, recorded in the plan SUMMARYs | VERIFIED | Summaries 01-05 and `272-REVIEW-FIX.md` carry the neuter edit, the command, the RED line, the `cmp` result and the GREEN line. Plan 06 records E-N1 (dropping `+ 86_400_000` from the floor), `1 failed` then `1 passed`. I independently reproduced RED and GREEN for VROB-02, and the five-quarter and pinned-edge arms pass at HEAD. |

**Score:** 5/5 truths verified, 0 behavior-unverified.

### Requirements Coverage

| Requirement | Status | Evidence |
|---|---|---|
| VROB-01 | SATISFIED | Truth 1. The founder chose "Build it" on 2026-12-09. |
| VROB-02 | SATISFIED | Truth 2. |
| TODO-03 | SATISFIED (floor kept by founder ruling) | Truth 3, see the note below. |
| AUDT-01 | SATISFIED | Truth 4. |

No orphaned requirement: REQUIREMENTS.md maps only these four IDs to Phase 272.

### Required Artifacts and Key Links

| Artifact | Status | Details |
|---|---|---|
| `services/okx_archive_fills_chain.py` (chain, walk cursor, spend guard, cooldown) | VERIFIED, WIRED | Imported by the `sync_trades` DONE path. The walk and cooldown arms drive it end to end. |
| `services/okx_archive_fills.py` (job `_prepare`, `_pinned_walk`, `job_key_refused`) | VERIFIED, WIRED | Driven through `dispatch` in W14. |
| `services/exchange.py` (`_okx_fills_begin_floor_ms`, `_okx_archive_floor_ms`, clamp WARNING) | VERIFIED, WIRED | The floor is used by `fetch_raw_trades`, the chain's write bound and the fills job. |
| `services/binance_sync_flags.py` (`OKX_SYNC_FLAG_KEYS`) | VERIFIED, WIRED | Used by `job_worker.py:173,3541` and by the `analytics_runner.py` carry. |
| `scripts/okxbegin_probe.py` | VERIFIED, already run | The probe ran once and its output is in `272-PROBE-RESULT.md`. The file is pinned read-only by `test_okxbegin_probe.py`. |
| Tests and `docs/runbooks/okxarchivefills-backfill.md` | VERIFIED | The tests below pass. |

### Behavioral Spot-Checks and Gates (run by me)

| Check | Command (from `analytics-service/`) | Result |
|---|---|---|
| Phase test files | `.venv/bin/python -m pytest tests/test_okx_archive_fills_chain.py tests/test_okx_archive_fills_job.py tests/test_okx_archive_fills_apply.py tests/test_okx_archive_fills_walk.py tests/test_okx_archive_floor_readers.py tests/test_nullanchor_bound.py tests/test_binance_sync_flags.py tests/test_binancefills_cursor.py tests/test_derive_broker_dailies_dualmode.py tests/test_okxbegin_probe.py -q -p no:cacheprovider` | `763 passed` |
| VROB-02 RED (neutered set via plugin) | the chain file with `-k "link_expired or bind_the_job_sets"` | `2 failed, 85 deselected` |
| VROB-02, five-quarter arm and binding, unneutered | same files with `-k "link_expired or bind_the_job_sets or W14"` | `3 passed` |
| mypy | `.venv/bin/python -m mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 151 source files` |

`tests/test_metrics.py` was not run (known local quantstats version failure, unrelated).

### Probe Execution

The phase's own probe (`scripts/okxbegin_probe.py`) is a live-venue read-only probe. It is not re-run (no PROD access needed, and the founder's ruling says the run is not repeated). Its result is in `272-PROBE-RESULT.md`, and the plan 06 SUMMARY gives the matching fingerprint line.

### Anti-Patterns Found

None blocking. I grepped `TBD|FIXME|XXX` over `okx_archive_fills_chain.py`, `okx_archive_fills.py`, `binance_sync_flags.py` and `scripts/okxbegin_probe.py`, and over the added lines of `exchange.py` and `job_worker.py` (against base `556b64c3b`): no hits. Three review rounds ran, and the final round's code review found no MEDIUM.

### Notes for the Record (not gaps)

1. **TODO-03 floor, measurement versus action.** The roadmap sentence "the floor is set from it" is met as a keep: the probe was `edge_unproven` and the founder ruled to keep 90 days, which the ROADMAP goal text now states. The measurement shows a known cost: OKX served 223 fills aged 90 to 92 days that the floor skips. The pinning test checks the floor value at the run date. The founder accepted this cost. I treat it as the ruled outcome, not a gap. The summary-level probe verdict is `undecided` (exit 1) because one of five keys was quiet. That is expected and recorded.
2. **Residual review survivors.** Round 3 left three MEDIUM survivors from the silent-failure hunt (SFH-R3-M1, M2, M3: a key refusal under an OKX code other than 50119, a silent fallback to the syncing key, a 14-day pass-over of a refused key). They are booked as `[272-ARCHIVE-KEY-REFUSAL-RESIDUALS]` in `TODOS.md` (line 266) under the repo rule. They concern a side path (`job_key_refused`) beyond the four requirements. The 50119 match was exercised against a ccxt-shaped fake, not OKX.
3. **Planning bookkeeping.** The Phase 272 ROADMAP section still reads `Plans: 0 plans` and `TBD`. That is housekeeping for `phase complete`, not a goal gap.
4. **Plan 06 changed no behaviour.** The diff is one test plus a `#:` comment block. The floor function body is unchanged.

## Gaps Summary

No gaps. All five success criteria hold in the code and under tests I ran. The phase goal is achieved.

---

_Verified: 2026-12-10_
_Verifier: Claude (gsd-verifier)_
