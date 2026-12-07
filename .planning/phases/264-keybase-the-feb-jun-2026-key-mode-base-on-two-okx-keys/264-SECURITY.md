---
phase: 264-keybase-the-feb-jun-2026-key-mode-base-on-two-okx-keys
audited_at_sha: 152f4ec14
reaudited_at_sha: 6fd856c6e
reaudited_on: 2026-12-07
asvs_level: 2
block_on: high
verdict: SECURED
threats_total: 27
threats_closed: 27
threats_open: 0
threats_open_non_blocking: 0
---

# Phase 264 KEYBASE: Security Audit

**Verdict: SECURED (re-audit 2026-12-07 at `6fd856c6e`).** The first audit (head `152f4ec14`) returned OPEN_THREATS: T-264-26 (high) was open on its post-deploy measurement and T-264-07 (medium) on its durability read. Both records now exist and close them, and T-264-27 holds for the new SUMMARYs. No code mitigation was missing in the first audit, and no source changed in this re-audit.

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
| T-264-07 nightly flattens the repair | medium | CLOSED (record, 2026-12-07) | 264-02-SUMMARY "Durability read" (lines 62-89): read after the nightly chain (derives from 00:40Z, `key_inputs` written 00:57Z and 01:15Z, books recomposed 01:45:53Z and 01:45:54Z; read at 08:45Z, marker PRODUCTION). Per key (A and B): 69 rows in window, 69 bit-equal to the before-snapshot, 69 USD points bit-equal; rows still last written 2026-12-06 12:06:18Z, so the nightly did not touch them. Both books 223 points, window return -2.1097%, trustworthy true, no degrade. A second read at 2026-12-06 23:41Z gave the same. The new code writes only the 87 days in the bills reach, so the repaired window is out of its range. The kit's PROD capture copies and rollback were deleted after the read. Judged from the record, no PROD query run here. |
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
| T-264-26 typed pass past the deadline, or a refusal storm | high | CLOSED (record, 2026-12-07) | Code-side bounds unchanged and present (see "Request amplification"; `DAILY_PNL_READ_DEADLINE_S: float = 397.0` still at `analytics-service/services/exchange.py:311`, `okx_transfers` still wired in `job_worker.py`). The declared mitigation, the 264-07 measurement, is recorded in 264-07-SUMMARY: 5 OKX keys, two runs (early 2026-12-06 23:35-23:41Z, nightly 2026-12-07 00:40Z), every key DONE on attempt 1 in 55.3-66.3 s against the 397 s deadline (worst margin 332.5 s, 84%), token none, no `read_incomplete:` row on any OKX key, so no refusal storm and the route is "close the measurement" (no fixer round, no revert). Caveat, not a gap: the typed pass's own request count was not logged and 0 flows fell in the reach, so the per-transfer and refusal paths were not exercised by PROD data. The whole-job duration is the measured bound, as the plan defines it, and the code-side deadline check before every page remains the control. |
| T-264-27 ids or amounts in the 264-07 SUMMARY | medium | CLOSED (re-checked 2026-12-07) | 264-07-SUMMARY, 264-02-SUMMARY (whole files) and the 115 added lines of commit `6fd856c6e` (adds both SUMMARYs and the VERIFICATION edit): 0 hits for full uuids, `/Users/`, `/home/`, `/private/`, `/var/folders`, `/tmp/`, e-mail addresses, 9+ digit runs, `sk-` and private-key shapes, 20+ char hex strings and the username. Only 8-character id prefixes appear (`5bc9e1c6`, `5ece5214`, `6258ec71`, `7df15171`, `dd0876fa`, `cab4217c`, `37fbecf2`) and the merge short sha `0fb06215`, as policy allows. Amounts are durations, counts and a rounded book return, no balances or per-account figures. |
| T-264-SC (x7) installs | low | CLOSED (accept) | `git diff origin/main...HEAD --name-only` shows no manifest or lockfile. Only `analytics-service/{services,tests}` and `.planning` changed. |

## Findings

### Blocking

None. T-264-26 closed on the 264-07 record.

### Open, non-blocking

None. T-264-07 closed on the 264-02 durability read.

### Informational

- **Unmeasured assumption, still unmeasured.** `ARCHIVE_BALCHG_IS_CCY_AMOUNT = True` (`okx_transfer_flows.py:97`) is a tampering-class assumption (a mis-unit would mis-value a coin transfer). It is bounded: it applies only to a switch-coin transfer served by the bills-archive endpoint, and it is disclosed by the per-derive count log. 264-07 did NOT settle it: no funding-trading transfer fell inside the bills reach on any key (264-07-SUMMARY "What this does not measure"), so the derive's count log will show the first one. Not a declared threat-register gap, since T-264-23 is closed by the refusal path and the disclosure.
- **No magnitude cap.** A finite venue `balChg` is booked as a number with no sanity bound. The venue is the system of record and the value is stored only as a number, so this is not a text-injection path. Not raised as a threat.
- **Kit copy at rest.** Closed: the kit and its PROD capture copies were deleted after the durability read (264-02-SUMMARY, Known limits).
- **Measurements are records.** Both closures rest on SUMMARY records of PROD reads; per instruction no PROD query was run in this re-audit.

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

**threats_open:** 0
