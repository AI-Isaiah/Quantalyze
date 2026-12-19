---
phase: 272-okxarchive-okx-fills-reads-reach-as-far-back-as-the-account
audited: 2026-12-10
audited_at_sha: bf2d5e235dac6721757c27edd6779ae5d3480fa5
asvs_level: 2
block_on: high
threats_total: 24
threats_closed: 24
threats_open: 0
status: secured
---

# Phase 272: OKXARCHIVE Security Audit

**Verdict: SECURED. 24 of 24 threats are closed: 18 `mitigate` and 6 `accept` (no package installs in plans 01-06).** gsd-security-auditor ran read-only. It found 344 tests passing across the probe, chain, sync-flags and floor-reader suites.

| Threat | Disposition | Evidence | Status |
|---|---|---|---|
| T-272-01 an exhausted `link_expired` read chains again | mitigate | `_UNANSWERED_STOP_CLASSES` leaves out `link_expired`; `test_cooldown_rules[exhausted_link_expired_holds_the_cooldown]` | closed |
| T-272-02 the chain's stop classes drift from the job's | mitigate | `test_cooldown_unanswered_classes_bind_the_job_sets` | closed |
| T-272-03 the walk spends OKX's apply quota | mitigate | `_spend_guard_holds` and `enqueue_key_id = min(usable_ids)`; WALK_CASES W2-W4, W16; `TestConcurrentSiblingSyncs`. Residual: an operator job on another key is not deduplicated. The module docstring and the runbook record this | closed |
| T-272-04 a tampered stored result block | mitigate | `walk_remaining` and `parse_quarter_tags` fail closed (`WalkCursorUnreadable`, stop `walk_cursor_unreadable`); `test_W7_malformed_result_block_fails_closed` | closed |
| T-272-05 the `enqueued` verdict names another mode's row | mitigate | the spend guard holds while any archive job is in flight; W3, W4 | closed |
| T-272-06 `info.walk` overflows the metadata CHECK | mitigate | `WALK_STATES` is a closed set; `test_W13_result_block_fits_the_metadata_bound` | closed |
| T-272-07 the clamp flag on an anon-readable column | mitigate | the `OKX_SYNC_FLAG_KEYS` allowlist carries `True` only; `test_okx_flag_only_true_is_carried` | closed |
| T-272-08 a stale or wrongly cleared flag | mitigate | venue-scoped clear in `job_worker.py`; `TestOkxSyncFlagClearing` | closed |
| T-272-09 the probe writes to PROD or to the venue | mitigate | `ReadOnlySupabase` and `ReadOnlyRecordingExchange`; `test_the_view_refuses_write_methods` | closed |
| T-272-10 the probe's output leaks data | mitigate | `emit_record`, `validate_record` and `assert_sanitized`; `test_a_planted_amount_never_reaches_stdout` | closed |
| T-272-11 a stale or unreviewed probe | mitigate | `deploy_fingerprint()` pinned by a test; the redeploy was pinned to `0bbc3ddfc` | closed |
| T-272-12 the clamp WARNING leaks data | mitigate | two integers and the flag name only; `test_the_clamp_logs_one_warning` | closed |
| T-272-13 the fills floor moves the bills floor | mitigate | `_okx_archive_floor_ms` is its own rule; `test_the_bills_floor_does_not_follow_the_fills_floor` | closed |
| T-272-14 the backfill worker is left broken | mitigate | `272-PROBE-RESULT.md` "worker-restored: yes" (documentary) | closed |
| T-272-15 a stale probe runs on the worker | mitigate | the worker's `IMPORT272` line equals the fingerprint at the commit | closed |
| T-272-16 the pasted record lines leak data | mitigate | only `emit_record` lines appear; a grep found no ids, amounts, symbols or accounts | closed |
| T-272-17 the floor is set from an undecided reading | mitigate | the body is unchanged (founder ruling "Keep 90 days (Recommended)"); `test_the_floor_is_pinned_to_the_probed_edge`; E-N1 RED, then GREEN | closed |
| T-272-18 Railway variables are read | mitigate | the record says none were read; only the start command and deployment status were touched (documentary) | closed |
| T-272-SC x6 package installs | accept | each plan installs no package | closed |

## Observations (non-blocking)

1. The probe record's header carried a run window at minute resolution. It is now trimmed to the run date, per plan 06's "no timestamp finer than a day".
2. The deploy fingerprint is shape-only. The binding to the reviewed code comes from the redeploy being pinned to its commit, and `git diff` shows the probe files unchanged since then.
3. T-272-14, T-272-15 and T-272-18 can be verified only from the recorded evidence.
