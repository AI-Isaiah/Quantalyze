---
phase: 270-switchedkeys-the-switched-okx-keys-finish-their-derive-on-ti
status: SECURED
asvs_level: 1
block_on: high
threats_total: 16
threats_closed: 16
threats_open: 0
audited_head: bfbfc525e
---

# Phase 270 SWITCHEDKEYS: security verification

Audited against `git show HEAD:analytics-service/services/job_worker.py` (the working copy was being neutered by a concurrent verifier; HEAD is the evidence). All `job_worker.py` references below are `analytics-service/services/job_worker.py` at `bfbfc525e`. `supabase/`, `src/` and `scripts/` are unchanged by the phase (`git diff --stat 7c6362819 HEAD` empty for them), so no migration or baseline moved.

## Threat verification

| Threat | Sev | Disp | Mitigation | Evidence | Status |
|---|---|---|---|---|---|
| T-270-01 info disclosure (logs) | medium | mitigate | Logs carry `type(exc).__name__` only; `p_reason` is the closed literal; the sentinel is outside `_UNIT_SWITCH_TRANSIENT_TOKENS` and `_UNIT_SWITCH_DETAIL_TOKENS` | `job_worker.py:_land_latest_switch_close` (error and warning lines), `:_defer_switch_close` (lost-ownership line uses class name); `_SWITCH_CLOSE_PENDING` occurs only at its definition, the return and the call-site compare (grep); `test_okx_switched_late_close.py::test_writer_fails` plus `test_sentinel_constants` | CLOSED |
| T-270-02 tampering (defer fence) | high | mitigate | `p_claim_token: job.get("claim_token")` threaded; `_defer_lost_ownership(exc)` (55006 or RPC message) maps to DEFERRED; any other error re-raised | `job_worker.py:_defer_switch_close`; SQL fence in `20261001120000_compute_job_fence_errcode_55006.sql`; arms `test_lost_ownership`, `test_defer_failure_reraises`, `test_defer_payload` | CLOSED |
| T-270-03 DoS (job parked forever) | high | mitigate | Cutoff `_switch_close_cutoff` = 00:00Z next day + 6 h; 900 s defer below the 3600 s SQL cap (`defer_compute_job` raises above 3600); at or after the cutoff the branch falls through to today's refusal | `job_worker.py:_SWITCH_CLOSE_DEFER_SECONDS`, `:_SWITCH_CLOSE_CUTOFF_AFTER_MIDNIGHT`, branch in `run_derive_broker_dailies_job` (`_utc_now() < _switch_close_cutoff(...)`); `test_never_arrives` (40-iteration cap) | CLOSED |
| T-270-04 DoS (amplified source calls) | medium | mitigate | `days=2`, `asyncio.wait_for(..., 60.0)`, insert-only upsert (`ignore_duplicates=True`, `benchmark.py` write path); one writer call per claim, 900 s apart | `job_worker.py:_land_latest_switch_close`, `_SWITCH_CLOSE_WRITER_TIMEOUT_S`; `benchmark.py` upsert; `test_writer_fails[times_out]`, `test_sentinel_constants`, census row in `test_benchmark_since_census.py` | CLOSED |
| T-270-05 tampering (stale `closes_by_day`) | high | mitigate | Branch sits before the held-transfer loop and `split_daily_pnl_at_switch`; rebinds `closes` and `closes_by_day` after the re-read | `job_worker.py` branch in `run_derive_broker_dailies_job`; `test_transfer`, `test_transfer_writer_lands`, `test_writer_lands`; PROOF-01 N7, N8, N24, N24b seen RED | CLOSED |
| T-270-06 repudiation (no trace of a deferred night) | low | mitigate | One INFO line per defer naming `switch_close_pending` and the job id | `job_worker.py:_defer_switch_close` tail; `test_no_marker` asserts it | CLOSED |
| T-270-07 info disclosure (test view) | medium | mitigate | Marker text asserted absent from log messages, `exc_text`, RPC payloads, upserts and the result; N6 and N18 recorded RED | `test_okx_switched_late_close.py::test_writer_fails`; `270-02-SUMMARY.md` rows N6 (attempt 2), N18 | CLOSED |
| T-270-08 tampering (defer fence and payload arms) | high | mitigate | `test_lost_ownership`, `test_defer_failure_reraises`, `test_defer_payload`; harness fence raises 55006 on a wrong token | harness `okx_switched_late_close_harness.py` queue `defer` fence; summary rows N10, N11, N19, N20 RED then GREEN | CLOSED |
| T-270-09 neutered file reaching a commit | high | mitigate | HEAD `job_worker.py` has no neuter (diff shows only the Phase 270 additions); `supabase/` and `scripts/` diff empty; census diff is the one intended row; summary records `cmp` silent restores | `git diff 7c6362819 HEAD`; `270-02-SUMMARY.md` self-check (cmp silent for all three targets) | CLOSED |
| T-270-10 unrun PROOF-01 record | medium | mitigate | Each row N0b, N1..N24 carries node id, verbatim RED line, `cmp` result and GREEN line; the N6 and N24 misses are recorded honestly with the follow-up commits | `270-02-SUMMARY.md` `## PROOF-01 record` | CLOSED |
| T-270-15 DoS (writer time bound) | medium | mitigate | `asyncio.wait_for` bound; `test_writer_fails[times_out]` asserts under 2 s and a `TimeoutError` WARNING; N17 RED | `job_worker.py:_land_latest_switch_close`; summary row N17 | CLOSED |
| T-270-11 info disclosure (public SUMMARY) | medium | mitigate | 03 SUMMARY holds 8-char key prefixes, percentages, pp, dates, UTC times; grep over all phase `.md` and new test files for `/Use[r]s/`, `/private/t[m]p`, `claude-5[0]1`, the PROD ref, UUIDs and 20-char refs found nothing (only the plan instruction line that names the check) | `270-03-SUMMARY.md` | CLOSED |
| T-270-12 tampering (untrusted JSON) | low | mitigate | Parsed with `json` under `python3 -I`, never executed; shape asserts (six rows, whole-UTC-day stamps, `confirm == 1`) recorded; no code in repo | `270-03-SUMMARY.md` Sources and method (assertion of record; no repo artifact exists to inspect) | CLOSED |
| T-270-13 info disclosure (outbound GETs) | low | mitigate | Plain unauthenticated GETs, public query parameters only | `270-03-SUMMARY.md` Read line (assertion of record) | CLOSED |
| T-270-14 repudiation (verdict over contrary data) | medium | mitigate | 1.0 pp tripwire table printed; largest residual 0.44 pp so the verdict is written, not blocked | `270-03-SUMMARY.md` Tripwire | CLOSED |
| T-270-SC supply chain | low | accept | No package installed by any of the three plans (diff touches only `.py` source/tests and `.planning`); no new dependency file in the diff | `git diff --stat 7c6362819 HEAD -- analytics-service` (five files, no requirements or lock file) | CLOSED |

## Additional checks requested

- **No venue or exception text in logs or job messages:** the three new log sites use `type(exc).__name__`; the defer returns `DispatchResult(outcome=DEFERRED)` with no `error_message`; `test_no_marker` asserts `error_message is None`. The sentinel never reaches `isinstance(str)` classification (checked first at the call site). `_capture_read_failure` (programming errors only) sends the exception to Sentry, an existing pattern pinned by N18, not a log or job message.
- **Claim-token fence on the defer:** present and unconditional (`job.get("claim_token")`), same shape as the circuit-breaker defer; the harness fence rejects a wrong token with 55006.
- **Secrets, PROD ids, home paths:** none in `test_okx_switched_late_close.py`, `okx_switched_late_close_harness.py`, the two edited tests, or the phase `.planning` files.

## Unregistered flags

None. All three SUMMARYs report no threat flags beyond the register.

## Notes (non-blocking, informational)

- T-270-12 and T-270-13 rest on the executor's recorded method; no repo artifact can re-prove them. Accepted at ASVS L1.
- The working copy of `job_worker.py` showed a concurrent modification at audit time (verifier neuter); HEAD content was audited and is clean.
