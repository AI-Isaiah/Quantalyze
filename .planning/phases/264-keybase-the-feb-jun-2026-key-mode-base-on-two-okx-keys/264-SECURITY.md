---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
audited_at_sha: 152f4ec14
asvs_level: 2
block_on: high
verdict: OPEN_THREATS
threats_total: 27
threats_closed: 25
threats_open: 1
threats_open_non_blocking: 1
---

# Phase 264 KEYBASE: Security Audit

**Verdict: OPEN_THREATS.** One blocking threat (T-264-26, high) is open for a reason that is not a code gap: its declared mitigation is a post-deploy measurement (plan 264-07) that has not run and cannot run before the ship. One medium threat (T-264-07) is open non-blocking on its owed durability read. No code mitigation is missing, and the diff holds no new leak or request-amplification risk.

Scope: `git diff origin/main...HEAD -- analytics-service` at head `152f4ec14` (branch `phase-264-keybase`), plus the tracked text of the phase diff. The ASVS level and `block_on` were not passed in, so the defaults are used (level 2, `block_on: high`). The SC-1 PROD write kit lives outside the repo and was judged from the 264-01 and 264-02 SUMMARY records only. No PROD query was run and no source file was edited. The four new service test files ran green (124 passed) from the main checkout's venv.

## Threat verification

Severity is from each PLAN's register. Dispositions are all `mitigate` except the per-plan `T-264-SC`, which is `accept`.

| Threat | Sev | Status | Evidence |
|---|---|---|---|
| T-264-01 wrong database | critical | CLOSED (record) | Marker guard first in the DO block, `IS DISTINCT FROM` the manifest marker, NULL refuses. 264-01-SUMMARY: V1 and V2 PASS, neuter RED then restored. 264-02 re-ran the marker on every read (PRODUCTION). Kit not in repo, so read from the SUMMARY only. |
| T-264-02 drifted UPDATE | high | CLOSED (record) | 264-01-SUMMARY V4-V12, V16, V18-V20 PASS on the lane. 264-02-SUMMARY readback: 69/69 bit-equal rows per key, `float8send` before-match, out-of-window rows md5-identical to the pre-write snapshot. |
| T-264-03 rows and USD segment inconsistent | high | CLOSED (record) | One DO block, V13-V17 PASS. 264-02 readback: 69/69 segment points per key, payloads identical apart from the USD returns path. |
| T-264-04 race with a derive or compose | high | CLOSED (record) | V3 clock guard and V6/V7/V18 in-flight guards PASS. 264-02 re-checked at 12:03Z (0 jobs in flight, outside 00:00-01:45 UTC) and ran at 12:06Z. |
| T-264-05 ids in tracked text | medium | CLOSED | See "Tracked-text sweep" below. Kit at mode 700 dirs, 600 files outside the checkout (264-01-SUMMARY:29). |
| T-264-06 altered kit or stale state | high | CLOSED (record) | 264-02-SUMMARY:27-37: `shasum -a 256 -c` OK on all three files, dry pass raised only its named exception, marker, in-flight and clock re-checked, pre-write snapshot taken. |
| T-264-07 nightly flattens the repair | medium | OPEN, non-blocking | Before-match and rollback file are recorded. The durability read after the 2026-12-07 01:45Z nightly is owed (264-02 Task 2, VERIFICATION human item 1). The kit's PROD capture copies and rollback must stay until it passes. |
| T-264-08 service-role claim | medium | CLOSED (record) | 264-02-SUMMARY:32: `set_config(..., true)` (transaction-local) inside a marker-guarded DO block. The RPC is the product's own `enqueue_compute_job`. |
| T-264-09 no audit trail | low | CLOSED (record) | Byte-exact before capture and rollback, `updated_at` moved on all 138 rows, readback counts in 264-02-SUMMARY. |
| T-264-10 transfer not booked | high | CLOSED | `analytics-service/services/job_worker.py` derive `elif venue == "okx"` branch (diff hunk at about line 11107) books the type-1 bills. `exchange.py` adds the opt-in typed pass. The verifier reproduced the tracer RED on the pre-fix services. |
| T-264-11 double booking | high | CLOSED | The OKX branch sits ahead of the `else:` that holds `fetch_ccxt_transfers`, so OKX never reads deposit or withdrawal history. The archive rebuild removed `fetch_ccxt_transfers` and `_resolve_ccxt_flow_price_index` (`okx_archive_job.py:88-103`). |
| T-264-12 bad bill booked as flow | high | CLOSED | `analytics-service/services/okx_transfer_flows.py:155-218`: type filter (`type_filter_ignored`), `_FLOW_SUBTYPES` (`unknown_subtype`), sign vs subType and own-side `from`/`to` (`direction_conflict`), `_amount` rejects non-finite, `_CCY_RE` fullmatch, digit-only `ts`, non-empty `billId` (`malformed`). A coin row is held apart from the stable rows and refused on the non-switched path (`job_worker.py` `okx_transfer_non_usd`). |
| T-264-13 partial typed read booked | high | CLOSED | `exchange.py:2194-2243`: a non-complete typed window sets `_okx_stop_inst` and breaks, then the existing `_record_dq_flag("daily_pnl_deadline_okx" / "daily_pnl_truncated_okx")` path runs and the window's rows are never merged. The derive's existing verdict refuses on those flags. |
| T-264-14 values in logs, `last_error`, marker | medium | CLOSED | See "Leak checks" below. |
| T-264-15 DQ-02 band before 264-05 | medium | CLOSED | 264-03, 264-06 and 264-05 are in this one branch and one PR. Option A is in place (see T-264-21). |
| T-264-16 joiner returns dropped | medium | CLOSED | `tests/test_allocator_equity_compose_joiner_pin.py` (4 tests) passed here. The verifier reproduced the neuter as RED (1 failed, 3 passed) and the restore as GREEN. `allocator_equity_compose.py` is byte-identical to `origin/main`. |
| T-264-17 level ratio as return | low | CLOSED | Recorded in the pin's docstring and the 264-04 SUMMARY (VERIFICATION truth 4). |
| T-264-18 wrong price or day | high | CLOSED | `job_worker.py` `_book_switched_series`: valued at `closes_by_day.get(<own UTC day>)` only, never a neighbour's close. |
| T-264-19 other coin or unpriced day booked | high | CLOSED | A coin other than the switch coin refuses `okx_transfer_non_usd`. An unpriced day returns `switch_day_unpriced` or `coin_segment_unpriced` before anything is written. |
| T-264-20 today's coin transfer | medium | CLOSED | `_held_after_close` is taken out of the anchor at `_anchor_price` and left to the next derive. |
| T-264-21 DQ-02 deletes reach-to-floor days | high | CLOSED | `job_worker.py` option A: `_flow_coverage_start_day` and the evidence floor use `_okx_bills_reach_day` for OKX only. The 90-day verdict stays on the floor. The write and span bounds use `_okx_archive_floor_day`. |
| T-264-22 re-pointed terminus arm loses bite | medium | CLOSED (record) | Test-integrity control, judged from the 264-05 SUMMARY (AST diff, census) and the verifier's neuter reproduction. |
| T-264-23 archive `balChg` unit unestablished | high | CLOSED | `okx_transfer_flows.py:206-214` stamps `amount_established`. `job_worker.py` (`_book_switched_series`) returns `okx_transfer_coin_amount_unestablished` (permanent) before anything is valued, and the token is in `READ_INCOMPLETE_TOKENS`. The `ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` assumption is disclosed per derive by a count log (M3). |
| T-264-24 re-pointed arm loses oracle | medium | CLOSED (record) | 264-06 SUMMARY (AST diff with allow-lists, neuters N1-N7 RED then restored byte-identical). |
| T-264-25 OKX arm stops reaching the derive | medium | CLOSED (record) | 264-06 pattern census and `comm` gate, judged from the SUMMARY. |
| T-264-26 typed pass past the deadline, or a refusal storm | high | OPEN, blocking | Code-side bounds are present (see "Request amplification"). The declared mitigation is the plan 264-07 measurement and its route, and 264-07 has no SUMMARY. By design it cannot run before the merge, deploy and first nightly. Treated as OPEN per the fail-closed stance, not as a code gap. |
| T-264-27 ids or amounts in the 264-07 SUMMARY | medium | CLOSED for existing text, re-check owed | The 264-07 SUMMARY does not exist yet. It must pass the uuid, home-path and hygiene greps when written. Existing tracked text is clean (below). |
| T-264-SC (x7) installs | low | CLOSED (accept) | `git diff origin/main...HEAD --name-only` shows no manifest or lockfile. Only `analytics-service/{services,tests}` and `.planning` changed. |

## Findings

### Blocking

**T-264-26 (high, DoS): no code gap, verification pending.** `.planning/phases/264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys/264-07-PLAN.md` must run after deploy: per-key duration against `DAILY_PNL_READ_DEADLINE_S` (397.0 s, `analytics-service/services/exchange.py:311`) and the closed refusal tokens. The recorded route is a fixer round, or a revert if all four keys refuse. Re-run `/gsd-secure-phase` once 264-07-SUMMARY.md exists. The orchestrator may ship the code PR on the strength of the bounds below, since the plan defines the first nightly as the measurement, but the phase should not close on this audit.

### Open, non-blocking

**T-264-07 (medium):** the durability read after the 2026-12-07 01:45Z nightly is owed. Do not delete the kit's PROD capture copies or the rollback file before it passes.

### Informational

- **Unmeasured assumption.** `ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` (`okx_transfer_flows.py:97`) is a tampering-class assumption (a mis-unit would mis-value a coin transfer). It is bounded: it applies only to a switch-coin transfer served by the bills-archive endpoint, and it is disclosed by the per-derive count log. 264-07 settles it.
- **No magnitude cap.** A finite venue `balChg` is booked as a number with no sanity bound. The venue is the system of record and the value is stored only as a number, so this is not a text-injection path. Not raised as a threat.
- **Kit copy at rest.** The kit's durable copy sits under the user's cache directory (mode 700/600) and holds full ids and PROD bytes until the durability read passes. It is untracked, which is the intended T-264-05 control. Delete it after the read, as the coordinator instructed.

## Leak checks (venue key material, logs, markers, stored records)

- **Refusal text.** `OkxTransferBillRefused.__init__` (`okx_transfer_flows.py:127-135`) builds its message from the closed `reason` plus the `subType` only when it matches `[0-9]{1,3}` (`fullmatch`). No amount, `billId`, `ts`, `ccy`, `from`/`to` or `balChg` can enter it.
- **Log lines.** `_refuse` (`:143-148`) logs `reason=%s` only. The unknown-subtype and malformed paths pass through the same grammar. The info count log in `job_worker.py` (`_assumed_basis`) emits an integer count only.
- **Marker, `last_error` and result.** `job_worker.py` calls `_refuse_incomplete_read("okx_transfer_bill_unreadable", _transfer_exc.reason, ...)`. `.reason` is a `Literal` of four identifiers. `_record_read_incomplete` (`job_worker.py:5354`) writes a token only if it is in `READ_INCOMPLETE_TOKENS` and a class only if it matches `_READ_INCOMPLETE_CLASS_RE`. The three new tokens are members of that closed set. The rebuild's `_Stop` details are `live_transfers=<closed reason>`, `live_transfers=non_usd` and `live_transfers=channel_unset`, all literals.
- **Stored payloads.** `key_inputs.flows` entries are `ExternalFlow(day, usd_signed)` and `unit_segments` points are `{date, return}`. Neither holds a `billId`, `ccy`, `from`/`to` or `subType`. The venue's `ccy` is limited by `_CCY_RE` (`[A-Za-z0-9]{1,16}`), compared with the switch coin and never stored. The raw bill rows live only in a task-local `ContextVar` and are drained once; no code path logs or stores them.
- **Existing exception log.** The typed pass reuses `_okx_bills_window_read`, whose error log scrubs through `scrub_freeform_string` and whose label for the typed read is the constant `"type 1"`.
- **Credentials.** No secret, key, passphrase or DB password appears in the added lines. The Keychain note in the SUMMARY records that no value is tracked.

## Request amplification

- The typed pass is opt-in. Only two call sites pass `okx_transfers=True`: the nightly derive (`job_worker.py`, OKX only, via `_okx_transfer_kwargs`) and the archive rebuild's `_live_reference`. Every other caller is byte-identical.
- It adds one request per (window, endpoint) routed, 15 on top of 60 (ratio 1.25; 264-03-SUMMARY "Request cost").
- `_okx_bills_window_read` checks `_monotonic() >= read_deadline` before every page. The typed read is gated on the instType pass having completed. The page caps are `OKX_BILLS_PAGE_CAP` and `OKX_ARCHIVE_PAGE_CAP` (100 each), so one window is bounded.
- It uses the existing backoff helper `_okx_bills_fetch_with_backoff`.
- The derive passes `read_deadline_s=DAILY_PNL_READ_DEADLINE_S` and wraps the call in `asyncio.wait_for(timeout=_BROKER_CRAWL_TIMEOUT_S)`.
- The rebuild passes no deadline, so the walk's own deadline is infinite there. It is bounded by `_within(budget, ..., cap=_BROKER_CRAWL_TIMEOUT_S)`, which uses `asyncio.timeout`. That is the same bound the rebuild's full-history walk had before this phase.
- A cap or deadline stops the walk with the existing DQ flag, so a venue throttle cannot loop.

## Tracked-text sweep (phase diff, `.planning` included)

- Added lines checked for uuids, absolute home-directory and temp-directory paths, e-mail addresses, private-key and `sk-` shapes, the username, the PROD project ref and 9+ digit runs: **0 hits**. The only long hex strings are git commit shas and three kit-file sha256 digests (`264-01-SUMMARY.md`), which are public hashes and reveal no id.
- The only ids are 8-character prefixes (`5ece5214`, `dd0876fa`, `13f7b07f`, `cab4217c`, `37fbecf2`), as the policy allows. No venue account number or email appears.
- `scripts/check-planning-hygiene.ts` printed OK for rules 1, 6 and 7 (13254 tracked files).
- The kit path is written as `${HOME}/.cache/...` and `${SCRATCH}`, never an absolute home path.

**threats_open:** 1
