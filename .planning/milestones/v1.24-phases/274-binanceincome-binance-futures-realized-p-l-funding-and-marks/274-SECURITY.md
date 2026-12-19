---
phase: 274
slug: binanceincome-binance-futures-realized-p-l-funding-and-marks
status: secured
asvs_level: 1
block_on: high
threats_total: 36
threats_closed: 36
threats_open: 0
unregistered_flags: 2
audited_at_sha: 64de903dc
---

# Phase 274 Security Verification

Audit of the threat registers of plans 274-01 to 274-07 against the analytics-service diff `662deaf3e..HEAD` (planning files excluded). ASVS level 1, block on high. Evidence is code and test symbols read at HEAD `2868e305b`, not plan or SUMMARY prose.

Gates run at audit time: the Binance walk, funding, derivegaps probe, `/fetch-trades` and verify-strategy refusal test files, 278 passed. The ccxt contract, exchange, harness, derive dualmode, read-verdict, reach guard, stitch composite, nav_twr, cron router, store-truth, no-hole and raw-5xx files, 6453 passed.

## Verdict: SECURED (threats_open: 0). Re-audited after gap closure at `64de903dc`: 36/36 closed. See the re-audit section at the end; W-1 and W-2 are resolved there.

## Threat verification

| Threat ID | Category | Severity | Disposition | Status | Evidence |
|-----------|----------|----------|-------------|--------|----------|
| T-274-01 | DoS | medium | mitigate | CLOSED | `services/binance_income.py::_read_window_type`: `requests >= cap` raises `BinanceIncomeCeilingExceeded("window_request_cap")`; `monotonic() >= deadline` raises `BinanceIncomeDeadlineReached`; a full page at `lo == hi` raises `one_ms_window_full`. Tests `test_a_spent_request_cap_...`, `test_a_full_one_millisecond_window_...`, `test_the_deadline_stops_window_major_...` in `tests/test_binance_income_walk.py`. |
| T-274-02 | Tampering | high | mitigate | CLOSED | A window completes only on `len(reply) < limit`, counted before the `lo <= t <= hi` filter; a full reply bisects at `mid = (lo + hi) // 2` and never asks which end was kept. `test_order_does_not_change_the_rows` and `_across_density_sizing`. |
| T-274-03 | Tampering | high | mitigate | CLOSED (key differs from plan) | `walk_binance_income` keeps a `seen` set over `_dedupe_key`. The key is the whole row payload, not (`tranId`, `incomeType`) (review SF-M3: a narrower key could collapse two real rows). The only rows a walk can see twice are byte-identical, so double counting is closed. Deviation is documented in the function docstring. `test_a_repeated_row_is_kept_once`. |
| T-274-04 | Info disclosure | low | mitigate | CLOSED | `BinanceIncomeCeilingExceeded._TEXTS`, `BinanceIncomeDeadlineReached` and `BinanceIncomeReplyMalformed` pass static strings; rows ride on `.completed_rows`. Pinned by `test_stop_exception_messages_carry_no_*_and_no_row_data` in `tests/test_binance_income_walk.py`. `FundingFetchCeilingExceeded` is raised with a static message. |
| T-274-05 | Tampering | medium | mitigate | CLOSED | `BinanceIncomeReplyMalformed` is raised when a reply is not a list of dicts. `test_a_reply_that_is_not_a_list_of_dicts_raises`. |
| T-274-06 | Tampering | low | mitigate | CLOSED | `services/exchange.py::fetch_mark_prices` calls `fapipublic_get_premiumindex` and `public_get_v5_market_tickers`. Checked against the installed ccxt 4.5.89: both exist, the old camel Binance spelling does not. Guarded by the repo-wide scan (T-274-21). |
| T-274-07 | Info disclosure | high | mitigate | CLOSED | The walker does not log. The Binance generic handler in `fetch_daily_pnl` logs `type(exc).__name__` plus `scrub_freeform_string(str(exc))`, no `exc_info`. A re-raised `ccxt.NetworkError` reaches the outer handler, which logs `exc_class` plus `scrub_freeform_string(str(e))`, no `exc_info`. `signature` is a denylisted key in `services/redact.py`. Tests: `test_a_failed_walk_logs_no_signature_and_no_traceback` (hex built at runtime as `"ab" * 32`; asserts it is absent from every record and `rec.exc_info is None`), `test_binance_futures_income_warning_scrubs_hmac_signature`. |
| T-274-08 | Tampering | high | mitigate | CLOSED | Rows join `daily_pnl` only after the walk returns (`_binance_records = _binance_income_to_daily_pnl(income)`, then `extend`). `test_a_mid_walk_failure_keeps_no_income_row_beside_the_spot_fallback`. |
| T-274-09 | Tampering / DoS | medium | mitigate | CLOSED | `except ccxt.NetworkError: raise` sits before the generic handler. RateLimitExceeded, DDoSProtection, RequestTimeout and ExchangeNotAvailable all subclass `NetworkError` in ccxt 4.5.89 (checked). `rate_limited` comes from `DAILY_PNL_RATE_LIMIT_CLASSES`. `test_a_mid_walk_rate_limit_is_not_swallowed_into_the_spot_fallback`, `test_a_mid_walk_transient_network_error_...`. |
| T-274-10 | Elevation of privilege | medium | mitigate | CLOSED | `scripts/derivegaps_probe.py`: only the two GET prefixes changed (`fapiprivate_get_`, `fapipublic_get_`). `ReadOnlyRecordingExchange.__getattr__` still refuses any name outside `_READ_METHODS`, `_PLAIN_ATTRS`, `_PURE_HELPERS` and `_GET_PREFIXES`. `test_the_view_resolves_no_write_method` (private_post, create_order, withdraw, transfer, cancel_order) is unchanged and passes (`inner.hits == []`). New `test_the_view_resolves_the_real_binance_futures_names`. |
| T-274-11 | Tampering | high | mitigate | CLOSED | `fetch_funding_binance` reads through `walk_binance_income` (same dedupe). `test_a_repeated_funding_row_is_one_row`. |
| T-274-12 | Tampering | high | mitigate | CLOSED | `except BinanceIncomeCeilingExceeded` maps to `FundingFetchCeilingExceeded` (static message, `from exc`). `TestFundingFetchCeilingExceeded` arms. `funding_truncated` is in `READ_INCOMPLETE_TOKENS`. |
| T-274-13 | Info disclosure | high | mitigate | CLOSED | `fetch_funding_binance` generic handler logs the class name plus `scrub_freeform_string(str(exc))` and re-raises the original. The ceiling log carries `exc.reason`, `strategy_id` and a row count only. `test_a_failed_request_logs_the_class_and_scrubbed_text_never_the_signature` (sig built at runtime). |
| T-274-14 | Tampering | high | mitigate | CLOSED | `services/nav_twr.py`: `BINANCE_DEPOSIT_TERMINUS_DAYS = BINANCE_INCOME_REACH_DAYS` (85), so `flow_retention_floor("binance", ...)` is no longer None. `test_a_deposit_older_than_the_reach_opens_no_row_before_the_reach` (`tests/test_okx_reach_guard.py`). |
| T-274-15 | Tampering | high | mitigate | CLOSED for the declared single-key derive path (see W-1, W-2) | `job_worker.py::_binance_write_floor_day` feeds `_okx_write_floor` for Binance with no marks carve-out; the span block drops days older than the floor. `test_a_stored_row_older_than_the_reach_survives_a_binance_derive`. REVIEW-R3 reproduced no upsert and no delete older than the floor. |
| T-274-16 | DoS | medium | mitigate | CLOSED | `_flow_since_ms` is now non-zero for Binance via `flow_retention_floor`. `test_the_binance_flow_fetch_starts_at_the_income_reach_not_the_epoch`. |
| T-274-17 | Tampering | high | mitigate | CLOSED | `except BinanceIncomeCeilingExceeded` precedes the generic handler; stamps `daily_pnl_truncated_binance`, returns only the whole-window prefix through `_binance_income_to_daily_pnl`, never spot fills. Token is in `READ_INCOMPLETE_TOKENS` and `_DAILY_PNL_REFUSAL_ORDER`, absent from `_TRANSIENT_REFUSAL_TOKENS` (permanent). `routers/cron.py::_fetch_degradation` covers the `daily_pnl_truncated_` prefix. |
| T-274-18 | Tampering | medium | mitigate | CLOSED | Refusal rows take only members of `READ_INCOMPLETE_TOKENS`. The census logs a `Counter` of codes that pass `_OKX_CCY_CODE_RE.fullmatch`, else `blank` or `malformed`. `tests/test_daily_pnl_read_verdict.py` parity matrix includes the new flags. |
| T-274-19 | DoS | medium | mitigate | CLOSED | `except BinanceIncomeDeadlineReached` stamps `daily_pnl_deadline_binance`; `_realized_refusal_token` maps it to transient `read_deadline`. Tests at `test_binance_income_walk.py:940-961` and the dualmode `("binance", "daily_pnl_deadline_binance")` arm. |
| T-274-20 | Tampering | medium | mitigate | CLOSED | One helper, `binance_income_walk_start_ms`, serves `fetch_daily_pnl` and `fetch_funding_binance`. `test_shared_start_realized_and_funding_send_the_same_first_start_time`. |
| T-274-21 | Tampering | high | mitigate | CLOSED | `tests/test_ccxt_implicit_contract.py::test_every_implicit_name_exists_on_the_pinned_ccxt` (AST scan, venue binding, count-pinned allowlist). |
| T-274-22 | Tampering | medium | mitigate | CLOSED | `test_a_planted_wrong_name_is_found_in_every_node_kind`, `test_the_scan_is_not_vacuous`, `test_exactly_one_file_is_excluded`, `test_binding_sends_fapi_names_to_binance_...`. |
| T-274-23 | Repudiation | medium | mitigate | CLOSED | `test_installed_ccxt_is_the_requirements_pin`; `requirements.txt` has `ccxt==4.5.89`, the installed version is 4.5.89. |
| T-274-24 | Tampering | medium | mitigate | CLOSED | `ALLOWLIST` is a count-pinned `Counter` compared with `==`, keyed on (path, name), each entry with a dated reason. `test_allowlist_and_reasons_have_the_same_keys`, `test_the_allowlist_comparison_fails_on_an_unlisted_name_and_on_a_stale_entry`. |
| T-274-25 | Tampering | high | mitigate | CLOSED | `_binance_income_to_daily_pnl` returns None (refuses the whole read) on any nonzero non-stable row, in both the full and the prefix path, stamping `daily_pnl_non_usd_binance`. Named in `daily_pnl_read_verdict`, `routers/cron.py::_fetch_degradation`, `READ_INCOMPLETE_TOKENS` and `_DAILY_PNL_REFUSAL_ORDER`; permanent. Tests: `test_non_usd_a_bnb_commission_refuses_the_read_by_name`, `..._a_blank_asset_...`, `..._a_non_usd_row_in_the_prefix_...`, `test_daily_pnl_non_usd_binance_is_sync_owned`, dualmode `test_binance_non_usd_is_refused_permanently`. |
| T-274-26 | Tampering | high | mitigate | CLOSED | Same census on the realized read, plus the funding twin: `fetch_funding_binance` drops a nonzero blank or non-stable-asset row and refuses under `on_malformed="raise"` (`FundingRowsMalformed`, message is venue plus count only). Zero-income BNB passes (`test_non_usd_a_zero_income_bnb_row_does_not_refuse`). |
| T-274-27 | Tampering | medium | mitigate | CLOSED | `realized_reach_start=... if venue == "okx" else None` at both call sites in `job_worker.py`. `test_binance_passes_no_realized_reach`. |
| T-274-SC | Tampering | low | accept | CLOSED (accepted) | Plans 01-07 each register this as accept (no package installed). The diff touches no `requirements*.txt`, `package.json` or lockfile. Logged below. |

## Accepted risks log

| ID | Risk | Rationale | Reviewer |
|----|------|-----------|----------|
| T-274-SC | Supply chain via new installs | The phase installs nothing; no dependency manifest is in the diff. | security auditor, 2026-12-10 |

## Specific checks requested

- **Signature scrub:** present at three sites (Binance generic handler, outer `fetch_daily_pnl` handler, `fetch_funding_binance` handler), each class name plus `scrub_freeform_string`, no `exc_info`. Three tests build the HMAC hex at runtime and assert it is absent from every record.
- **No venue text or asset codes beyond the regex census:** stop exceptions are static and numeral-free; the funding raise message is venue plus count; the census logs regex-matched codes by count; persisted refusals come only from the closed token set.
- **Credential-shaped literals:** a scan of the added lines for 32+ hex runs, `AKIA`, `sk_live`, JWT and PEM headers found nothing.
- **PROD ids and home paths:** no `\/Users\/`, `\/home\/<name>`, user handle, `supabase.co` or `railway.app` string in the diff or in any phase 274 planning file. This checkout has no `supabase/.temp/project-ref`, so a literal ref match was not possible; the pattern checks found nothing.
- **Probe view read-only:** see T-274-10.
- **424 refusals:** `routers/exchange.py::fetch_trades` and `routers/portfolio.py::verify_strategy` raise `VenueTransientHTTPException(424, code=<closed flag token>, detail="Failed to fetch trades from exchange: <tokens>")`. The tokens are flag names the service stamps itself (`daily_pnl_*`), never venue text, and the exception class is not included. The cursor does not advance and nothing is stored (`test_a_refused_or_incomplete_read_is_not_a_successful_sync`); the pre-existing outer `except Exception` still returns the generic 500 body. `verify_strategy` writes the same closed tokens to the verification record. The tokens do name internal flag names to the caller, which is tolerable on a service-key-protected route.

## Unregistered flags (WARNING, not counted in threats_open)

SUMMARY `## Threat Flags` for plans 01, 03, 04, 05 and 07 say "None" or point at registered IDs. The items below come from the review rounds and this audit.

| ID | Severity | Item | Disposition |
|----|----------|------|-------------|
| W-1 (R3-H1) | high | A marks gap straddling the 85-day flow floor books a pre-floor flow as P&L on an in-floor day, and the wrong row then freezes. Residual of T-274-14/15: the derive's write floor is day-based. | Routed to a follow-up phase by the orchestrator (REVIEW-R3, "Disposition after three review rounds"). Latent: that note says PROD holds 0 Binance keys (measured 2026-12-07; not re-measured here). |
| W-2 (R3-H2) | high | A Binance composite member with marks older than 85 days publishes a pre-floor deposit as P&L on every composite build. The composite owns and rewrites its whole series, so the derive's stored-row protection does not apply. This is the one path where the T-274-15 "bound keeps the series inside the reach" mitigation does not hold. | Same routing and latency as W-1. |
| W-3 | low | Logs in `_binance_income_to_daily_pnl` interpolate venue-supplied `symbol` and, in the non-finite branch (pre-existing), `income=%r`, unscrubbed and unbounded. Not credentials; log hygiene only. | No action needed at ASVS L1. |

Routing gap: REVIEW-R3 says W-1 and W-2 are routed to a follow-up phase, but `TODOS.md` and `.planning/ROADMAP.md` at HEAD contain no entry naming them (a grep for `R3-H` and `R3-M1` found none in either file), and the OKX twin the note says is booked in TODOS.md is not there either. The orchestrator should book them before ship. Both are HIGH and silent on first use, so the founder should confirm that latent-and-routed is acceptable.

## Result

threats_open: 0

## Re-audit after gap closure (plan 274-08 and fixer F), 2026-12-10, HEAD `64de903dc`

Diff `82894494e..HEAD` under analytics-service. Read from code, not SUMMARY prose. Test gate: `test_okx_reach_guard`, `test_stitch_composite_job`, `test_binance_income_walk`, `test_nav_twr`, `test_ccxt_implicit_contract` and `test_derive_broker_dailies_dualmode`, 618 passed. The orchestrator separately ran the full suite on the merged tree: 23377 passed, and CI's strict mypy run is clean on 152 files.

| Threat ID | Category | Severity | Disposition | Status | Evidence |
|---|---|---|---|---|---|
| T-274-28 | Tampering (R3-H1) | high | mitigate | CLOSED | `nav_twr.BINANCE_DEPOSIT_TERMINUS_DAYS = None` (flows fetched from the epoch). `job_worker._binance_series_clip_day` takes the earlier of the first P&L day (realized plus funding) and the first mark day. `_drop_binance_flows_before_the_series` runs at the derive cut site. Pins: `test_nav_twr.py`, `TestBinanceMarksGapAcrossTheIncomeReach`. |
| T-274-29 | Tampering (R3-H2) | high | mitigate | CLOSED | The composite member reads `_first_mark_day` with `_apply_member_marks`' window filter. Raw rows and converted flows are both clipped. Pins in `test_stitch_composite_job.py`. |
| T-274-30 | Tampering (invented flat days, RESEARCH section 4) | high | mitigate | CLOSED | One clip-day definition is used in both paths. Pins: `TestBinanceFlowsAreClippedAtTheSeriesStart`, including on-clip-day kept and no-P&L/no-mark clips nothing. This supersedes T-274-14's bound. |
| T-274-31 | Tampering (stored rows older than the reach) | high | mitigate | CLOSED | `_binance_write_floor_day` is wired as `_okx_write_floor` for Binance and as the span bound. The R2-H1 arm passes. |
| T-274-32 | DoS (flow crawl from the epoch) | low | accept | CLOSED (accepted) | The derive crawl is bounded by `_BROKER_CRAWL_TIMEOUT_S`. The composite member's crawl has no per-crawl bound (pre-existing). |
| T-274-33 | DoS (F1: a dead member key fails the composite) | medium | mitigate | CLOSED | `_is_ccxt_network_error_class` is an `OperationFailed` subclass check. A non-retryable class raises `_CcxtMemberDegrade`; a retryable class retries the job. Both directions were neutered RED in REVIEW-R4. |
| T-274-34 | Info disclosure (degrade and clip logs) | low | mitigate | CLOSED | The logs carry counts, an ISO day, the venue and a regex-validated class name only. The persisted reason is a fixed literal. |
| T-274-35 | Tampering (unverified premise: Binance serves old deposit history) | medium | accept | CLOSED (accepted) | If the premise fails, `fetch_ccxt_transfers` bubbles the error and the derive refuses by error class. It does not mis-book. |

Prior threats whose code changed:
- T-274-07 still holds: the `OperationFailed` re-raise adds no logging.
- T-274-09 is widened: `OperationFailed` is a superset of `NetworkError`, so -1000, -1001 and -1006 also stay transient.
- T-274-14: its mitigation is superseded by T-274-28 to T-274-30.
- T-274-15 is carried by T-274-31.
- T-274-16 was reopened and accepted as T-274-32.
- T-274-27 is untouched.

Accepted risks added:
- T-274-32: about 229 ninety-day windows per kind from the epoch. The derive is bounded; the composite member is bounded only by the stitch job's handler timeout. PROD holds 0 Binance keys.
- T-274-35: the premise is unverified until a real Binance key exists. The failure mode is a named refusal.

Unregistered flags now:
- W-1 and W-2 (R3-H1 and R3-H2) are RESOLVED.
- W-3 (low, log hygiene) is unchanged.
- WR-01 (REVIEW-R4, pre-existing, medium availability) is booked in `TODOS.md` at ship as `[274-EMPTY-COMBINE-MARKS-CRASH]`.
