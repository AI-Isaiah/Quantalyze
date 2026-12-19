---
phase: 267-provenance-every-strategy-analytics-row-carries-a-true-prove
verified: 2026-12-10T16:00:00Z
status: passed
score: 5/5 must-haves verified
verified_at_sha: 0cd253ae1a6f165703292a66bbee2edeedd6c578
drift_subjects:
  - analytics-service/services/analytics_runner.py
  - analytics-service/services/job_failure.py
  - analytics-service/services/broker_dailies.py
  - analytics-service/tests/test_analytics_runner.py
  - analytics-service/tests/test_broker_dailies.py
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "SC-4 / DEBT-02: after the ship PR merges and the Railway analytics service reports a git_sha containing the merge commit, run the read-only PROD count (marker query first, one query per call) of strategy_analytics rows with series_completeness IS NULL, joined to strategies.source, api_key_id, strategy_keys membership, csv_daily_returns row counts and the compute_analytics_from_csv job state. This is plan 267-04, which has no SUMMARY yet."
    expected: "Zero NULL rows, or every remaining NULL row named by the selecting query (counts per class, never by id) with the reason its producer cannot run. The discuss-time reading was 18 NULL rows of 42, all archived keyless source='csv' strategies with zero csv_daily_returns rows, each with a compute_analytics_from_csv job already failed_final / permanent. No backfill UPDATE written. A NULL composite row, if one appears, needs the founder's re-stitch ruling. Founder ruling 2026-12-10: close DEBT-02 by naming them and their reason, with no PROD write."
    why_human: "A live PROD read that can only be taken after deploy; plan 267-04 is by design post-merge and has not run. No in-repo artifact can evidence a PROD row count."
---

# Phase 267: PROVENANCE Verification Report

**Phase Goal:** A strategy's `strategy_analytics` row says truthfully where its series came from and how complete it is. A deleted key never turns a broker-derived series into `user_supplied`, a composite is recognised by its structure rather than by a clearable marker, and an account whose NAV history starts late or ends early is not called gapped. The NULL `series_completeness` rows are then re-produced through their own producers, never a backfill `UPDATE`.
**Verified:** 2026-12-10
**Status:** passed (SC-4 closed by the post-deploy read in plan 267-04, 2026-12-10; see the addendum)
**Re-verification:** No, initial verification

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC-1 (DEBT-05): a recompute after an API key is deleted never stamps `user_supplied` on a broker-derived series; structural check, test fails first | VERIFIED | `analytics_runner.py:1650-1654` defines `_is_csv_upload` as `source == "csv"` AND not keyed; the stamp site (`:2584`) is `_is_csv_upload and _csv_upload_has_no_members`, and `payload["series_completeness"]` is written only under it (`:2632-2639`). The null-`api_key_id` test is gone. I neutered the decision line to `not _is_broker_sourced` on a byte copy: `test_csv_deleted_key_broker_row_omits_series_completeness` went RED (5 failed, 18 passed), restored with `cp` and `cmp`, GREEN. |
| 2 | SC-2 (DEBT-07): a cleared `composite` marker does not stamp `user_supplied`; exclusion rests on structural identity | VERIFIED | The decision no longer reads `_was_composite`. Identity is source leg + keyless leg + a run-time `strategy_keys` membership read (`:1663-1692`). Arms `test_csv_composite_members_present_...`, `test_csv_composite_cascade_marker_cleared_...`, `test_csv_former_composite_keyless_...` went RED under my neuter and pass at HEAD. The cascade arm uses the same input as the deleted-key arm (review IN-03, LOW); the membership leg is separately covered by the members-present arm. |
| 3 | SC-3 (DEBT-06, as CORRECTED by founder ruling 2026-12-10): no production change; pins that late-start and early-end stay `ledger_complete` and an interior hole stays `sampled_gapped`, RED on a neutered copy | VERIFIED | `broker_dailies.py` is unchanged since the phase base (the phase diff stat lists no such file). Three pins exist in `test_broker_dailies.py`. I neutered `nav_gap_days` to reindex over the flow-union span: all three pins went RED (3 failed), restored, `cmp` clean, GREEN. The ROADMAP carries the dated CORRECTED note. |
| 4 | SC-4 (DEBT-02): read-only PROD count shows zero NULL rows or names each with its reason; no backfill UPDATE | HUMAN_NEEDED | Plan 267-04 has a PLAN but no SUMMARY, by design (runs after merge and deploy). Discuss-time reading in CONTEXT: 18 of 42, one class, producer already refused with `failed_final` / `permanent`. No backfill UPDATE exists in the phase diff (grep of the phase diff for `strategy_analytics` writes finds only the pre-existing runner upsert). Not a gap per the founder ruling. |
| 5 | SC-5 (PROOF-01): each gate goes RED on a neutered copy with its named arm, restored from a byte backup, GREEN; edit, command, RED and GREEN recorded verbatim in SUMMARY | VERIFIED (with WARNING) | 267-01-SUMMARY (N1 to N8 table, pre-fix RED runs, `cp`+`cmp` restores) and 267-02-SUMMARY (verbatim neuter diff, commands, RED lines, `CMP_OK`, GREEN `106 passed`) record all four fields. I re-ran two neuters independently (above): both RED, then GREEN. See warning W-1. |

**Score:** 4/5 truths verified (SC-4 routed to human verification, not failed).

### Warnings

- **W-1 (SC-5 record placement):** The RED/GREEN proof for the review-driven change (read moved before `_mark_computing`, raise of `CsvMembershipReadUnavailable`, pins on the `source` select column and the `strategy_keys` `.eq("strategy_id")` filter) is recorded verbatim in `267-REVIEW.md` "Fix round 1" (neuters N1 to N4 there), not in a plan SUMMARY. `267-01-SUMMARY.md` still describes the superseded design: its N5, N6 and N8 rows name tests that no longer exist (`test_csv_members_read_fails_logs_error_and_omits_series_completeness` and the non-list twin, now `..._raises_transient_before_any_write`) and its key decision says "A read failure never raises", which HEAD contradicts. The proof exists and I reproduced the decision-level neuters, but the SUMMARY is stale against the code. Recommended: append a short "superseded by review round 1" note with the REVIEW neuter table to 267-01-SUMMARY. This does not change the verdict: the record is verbatim and in the phase directory.
- **W-2 (review survivors, not fixed by repo rule):** LOW/INFO items in `267-REVIEW.md` stay open: IN-01 (`composite` marker no longer vetoes), IN-02 (`TODOS.md` header still says "six"), IN-06 (traceback wording; corrected in CONTEXT per the disposition). The round-2 MEDIUM (cause repr in operator-only `last_error`) was dispositioned as accepted; no user-facing exposure.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `analytics-service/services/analytics_runner.py` | Positive CSV-upload identity; top-of-run membership read; stamp only under it | VERIFIED | `_is_csv_upload` at `:1650`, read at `:1663-1692`, stamp at `:2584` and `:2632`. |
| `analytics-service/services/job_failure.py` | `CsvMembershipReadUnavailable(WorkerJobFailure)`, transient | VERIFIED | Class present, `("transient", "strategy_keys membership read unavailable")`; `classify_exception` maps `WorkerJobFailure` via `isinstance` (`job_worker.py:1516`). |
| `analytics-service/tests/test_analytics_runner.py` | Arms for deleted key, members present, cascade, read failure, non-list, short-circuit, query-argument pins | VERIFIED | All named tests present (`:3356`-`:3641`, `_assert_identity_queries` at `:3065`). |
| `analytics-service/tests/test_broker_dailies.py` | Three DEBT-06 pins | VERIFIED | late-start, early-end, out-of-span-plus-interior-hole present and RED under neuter. |
| `analytics-service/services/broker_dailies.py` | Unchanged | VERIFIED | No diff against the phase base. |
| `TODOS.md` | DEF-142.2-15 (a), (b), (c) removed; (e), (f) and DEF-142.2-09 kept | VERIFIED | Phase diff is 12 deletions of exactly (a), (b), (c); `DEF-142.2-09` (line 1862) and the heading (line 1874) remain. DEF-142.2-09 is deliberately left for plan 267-04. |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `run_csv_strategy_analytics` strategies select | stamp decision | `source` column in the select string | WIRED | `:1624` selects `source`; pinned by `_assert_identity_queries` and a neuter RED in review fix round 1. |
| Membership read | stamp decision | `_csv_upload_has_no_members` | WIRED | Read before `_mark_computing`; raise precedes any write; non-list payload fail-closed. |
| `CsvMembershipReadUnavailable` | queue retry | `classify_exception` `WorkerJobFailure` arm | WIRED | `job_worker.py:1516`; leaf module, no import cycle. |

### Data-Flow Trace (Level 4)

The stamp is a derived boolean from two real reads (the strategies row and the `strategy_keys` query), not a hardcoded value. FLOWING.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Phase test set (9 modules: runner, broker_dailies, csv runner, job_failure, failed_status_logged, sfox_reconstruct, computed_at census, computation_error provenance census, wealth returns census) | `pytest ... -q -p no:cacheprovider` from `analytics-service/` | `395 passed` | PASS |
| Strict mypy (CI invocation) | `mypy --strict --follow-imports=silent --config-file=pyproject.toml services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 151 source files` | PASS |
| Decision neuter (DEBT-05/07) | decision line to `not _is_broker_sourced` | 5 phase arms RED, then restored (`cmp` clean) and GREEN | PASS |
| DEBT-06 neuter | `nav_gap_days` over flow-union span | 3 pins RED, then restored (`cmp` clean) and GREEN | PASS |

`tests/test_metrics.py` and `tests/test_qstats_gate.py` fail locally because the shared venv carries quantstats 0.0.81 against the pinned 0.0.86. That is environmental, was not run here, and is not counted against the phase.

### Probe Execution

Step 7c: SKIPPED (no probe scripts declared by this phase's plans).

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|------------|-------------|--------|----------|
| DEBT-05 | 267-01 | Deleted key never stamps `user_supplied` | SATISFIED | SC-1 |
| DEBT-07 | 267-01 | Composite exclusion rests on structural identity | SATISFIED | SC-2 |
| DEBT-06 | 267-02 | Interior-only gap count, closed by pins per founder ruling | SATISFIED | SC-3 |
| DEBT-02 | 267-04 | Zero NULL rows or each named with reason | NEEDS HUMAN | SC-4, pending post-deploy read |
| PROOF-01 | all | Gates proven able to fail | SATISFIED for this phase (W-1) | SC-5; milestone-wide, closed at the v1.24 audit |

No orphaned requirements: REQUIREMENTS.md maps DEBT-02, DEBT-05, DEBT-06 and DEBT-07 to Phase 267 and all appear in plan frontmatter.

### Anti-Patterns Found

None blocking. No TBD, FIXME or XXX markers in the phase's production diff; no stubs; no backfill `UPDATE`.

### Human Verification Required

#### 1. SC-4 / DEBT-02 post-deploy PROD read

**Test:** After merge and Railway deploy of the phase PR, execute plan 267-04: marker query first, then a read-only count of `strategy_analytics` rows with `series_completeness IS NULL` by class (source, keyless, membership, `csv_daily_returns` count, compute job state), one query per call through the MCP read path.
**Expected:** Zero NULL rows, or each remaining class named by its selecting query with the reason its producer cannot run (discuss-time: 18 archived keyless `source='csv'` strategies, zero `csv_daily_returns`, producer already `failed_final` / `permanent`). No backfill `UPDATE`. Any NULL row with a runnable producer is re-produced only via the product path and reported; a NULL composite row needs the founder's ruling.
**Why human:** A live PROD reading available only after deploy; plan 267-04 has not run.

### Gaps Summary

No gaps. Code and tests for DEBT-05, DEBT-06 and DEBT-07 exist at HEAD, are wired, pass (395 tests, strict mypy clean) and demonstrably fail under neutered copies, which I re-ran and restored from byte backups. DEBT-02 is the only open item and is pending by design. Two warnings are recorded above (stale SUMMARY text against the review-round-1 design, and open LOW/INFO review survivors).

---

_Verified: 2026-12-10_
_Verifier: Claude (gsd-verifier)_


## Addendum 2026-12-10: SC-4 human verification done (plan 267-04)

The post-deploy read was taken after Railway `/health` reported the merge commit `1dd9bf4b8`. It used the Supabase MCP, with the marker query first; the marker named PRODUCTION. Result: 42 rows, 18 NULL. All 18 are one class: csv, keyless, archived, failed, no dailies, no members. Each one's `compute_analytics_from_csv` job ended `failed_final` / `permanent`. That matches the expected outcome: every remaining NULL row is named by query with the reason its producer cannot run (no input). There was no backfill UPDATE and no PROD write. `TODOS DEF-142.2-09` leaves on PR #1509. SC-4 is VERIFIED, and the phase is 5/5.
