---
phase: 300-outofwindow-a-book-s-out-of-window-flow-untrustworthy-verdic
verified: 2026-12-20T16:00:00Z
status: passed
score: 6/6 must-haves verified
verified_at_sha: fdf556e0d852472a02e4be829a2bd435f1ed0588
drift_subjects:
  - analytics-service/services/job_worker.py
  - analytics-service/tests/test_bybit_first_mark_freeze.py
  - analytics-service/services/allocator_equity_derive.py
  - analytics-service/services/nav_marks_apply.py
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "H-2 / criterion 2 PROD reading: after merge, the Railway analytics deploy, the next nightly derive of id-17-BYBIT-1 and its linked strategy, and the next compose, read id-17's equity_curve row through the Supabase MCP (marker query first)"
    expected: "id-17 no longer carries out_of_window_flow and is_trustworthy is true; stale_mark_carry (Phase 301) and window_truncated (not blocking) may remain. id-17-BYBIT-1's first csv day is 2026-01-23 and its 2026-10-26 seam row sits near -2.7 % (replay band) instead of -82.8 %."
    why_human: "The fix lives in the nightly derive. It cannot run on PROD before merge and deploy, and agents make no PROD writes. The local replay inputs are PROD-derived extracts held in a scratchpad, which this verification could not re-run."
  - test: "H-2 / criterion 3 PROD after-reading: re-read all six books' equity_curve rows after the same compose and compare with the pre-merge reading (id-17: trust false, out_of_window_flow + stale_mark_carry + window_truncated; two books trustworthy with classified_rotation + window_truncated; three trustworthy with none)"
    expected: "Every book that holds neither id-17-BYBIT-1 nor its linked strategy keeps its verdict, reasons and curve points on every day up to the pre-merge reading's last day. Any other difference is attributed to a named cause or reported."
    why_human: "The after-reading exists only after the deploy and the next nightly derive and compose. The before-reading and the census (no key outside id-17-BYBIT-1 can reach the freeze) are in hand; the after-reading is not."
  - test: "H-3: read the linked strategy's csv rows and data_quality_flags after the next derive"
    expected: "Pre-mark rows and the seam row moved by the same cause as the key's. negative_nav_guard may remain, from the single NaN day 2026-01-22 (the account's first day, whose prior capital is not positive); that is the measured outcome, not a defect."
    why_human: "PROD state after a nightly derive."
  - test: "H-4: open id-17's Overview after the compose"
    expected: "It leaves 'rebuilding' and shows the equity chart, factsheet and risk section, provided no other blocking reason remains. stale_mark_carry is not in _BLOCKING_REASONS (checked in the source), so none is expected."
    why_human: "User-visible rendering on PROD."
---

# Phase 300: OUTOFWINDOW Verification Report

**Phase Goal:** The screen book id-17 reads `is_trustworthy` false, caused by `out_of_window_flow`. Find which flow, on which key, falls outside which window and why, then fix the cause so the verdict reflects the book's real history. A fix that only hides or downgrades the reason is not a fix.
**Verified:** 2026-12-20, worktree `quantalyze-300`, branch `phase-300-outofwindow`, HEAD `fdf556e0d852472a02e4be829a2bd435f1ed0588`
**Status:** passed (closed 2026-12-21 on the PROD readings under "Closing readings" below; it was `human_needed` at verification time)
**Re-verification:** No, initial verification

## Verdict in one paragraph

The cause is fixed at its source and not hidden. The Bybit derive used to roll a key's whole realized era back from the live stable-coin wallet on every nightly run. When capital moved into BTC the live anchor shrank, the early levels went negative, `negative_nav_guard` NaN'd those days, the first stored return day slid from 2026-01-23 to 2026-01-26, and the opening deposit of 2026-01-22 counted as out of window. The phase freezes that era at the first stored mark's own wallet (`nav - open_pnl`), which is what `nav_marks_apply` rule 3 already promises. The founder-ruled rule (`replay_key_equity`, 254 and D-13) is byte-identical to base, so nothing was hidden or downgraded. Every code-level truth is verified by me. Criteria 2 and 3 each also demand a PROD reading after the next compose, and that cannot exist before merge, deploy and the nightly run. So the status is `human_needed`, not `passed`. There are no gaps and no blockers.

## Goal Achievement

### Observable Truths

| # | Truth (ROADMAP success criterion) | Status | Evidence |
|---|---|---|---|
| 1 | SC-1: the flow(s) raising `out_of_window_flow` for id-17 are named by key label, day and amount class; the rule is cited by symbol; both re-measured on PROD at plan time | VERIFIED | 300-CONTEXT.md names id-17-BYBIT-1, the 2026-01-22 deposit ($10k-$100k class, four days before the stored first return day 2026-01-26) and the 2026-01-25 deposit exempted as the opening eve. The rule is `allocator_equity_derive.replay_key_equity`'s `out_of_window_flows` count, raising `DegradeReason.OUT_OF_WINDOW_FLOW`. I confirmed that member is in `_BLOCKING_REASONS` (`allocator_equity_derive.py:182-196`) and that `STALE_MARK_CARRY` is not. PROD re-measure at plan time: 300-RESEARCH.md (read-only) and 300-CONTEXT.md (MCP, marker first). The orchestrator's pre-merge reading of the six books agrees: id-17 `out_of_window_flow`, `stale_mark_carry`, `window_truncated`; the other five trustworthy. Pseudonyms and amount classes only in tracked text. |
| 2a | SC-2 (code): the cause is fixed at its source | VERIFIED | `git diff 689333e21 -- analytics-service/services` is `job_worker.py` only. It adds `_realized_era_frozen_at_first_mark` and a `venue == "bybit"` block before the single ccxt `combine_realized_and_funding` call, feeding it fresh `_combine_*` locals (frozen records, funding, flows, wallet `nav - open_pnl`, `balance_error=False`, `open_unrealized_usd=0.0`). The live `equity`, `external_flows`, `realized`, `funding`, `balance_error` and `_event_flow_instants` are never rebound, which round-2 review confirmed and neuters N5, N16, N17 and N18 gate. `allocator_equity_derive.py`, `nav_marks_apply.py`, `nav_twr.py`, `transforms.py`, `broker_dailies.py`, `exchange.py` and `test_allocator_equity_inception.py` show no diff against the base, so the 254 and D-13 rule is untouched and the ROADMAP's "not a fix" case does not apply. The reason is not suppressed: `test_non_adjacent_pre_window_flow_keeps_out_of_window_flow` still passes, and N13 turns it RED when the count is forced to 0. |
| 2b | SC-2 (PROD): after the next compose id-17's `equity_curve` row no longer carries `out_of_window_flow` | HUMAN | Needs merge, Railway deploy, nightly derive and compose. See H-2. Pre-merge evidence only: the scratchpad replay in 300-03-SUMMARY (before arm: `out_of_window_flow`, `out_of_window_flows: 1`, first return day 2026-01-26; after arm through the shipped helper, combine and apply: no degrade reason, first return day 2026-01-23, seam row -82.84 % to -2.71 %). I could not re-run it because its PROD-derived extracts are not tracked. |
| 3a | SC-3 (by construction): no other book changes verdict or curve except through the named cause | VERIFIED | The freeze needs `venue == "bybit"`, a live derive, and a non-empty `read_key_marks`. The orchestrator's census: no key outside id-17-BYBIT-1 can reach it (the other Bybit keys are disconnected with no marks). Gates: `test_other_venues_call_the_combine_unchanged_with_stored_marks` (OKX and Binance args identical with marks present, plus `[bybit-no-marks]`), `test_other_venues_native_never_reach_the_freeze` (Deribit, sFOX, MT5 key and strategy mode; wraps= spy proves the helper is never called), `test_the_apply_still_gets_the_full_flows_and_instants`, `test_key_mode_and_strategy_mode_store_the_same_rows`. 155.2 and P-12 (widened): the MT5 path never reaches the gated block. The only changed rows are id-17-BYBIT-1's pre-mark and seam rows and the linked strategy's rows and flags, named in the SUMMARYs as the cause being fixed. |
| 3b | SC-3 (PROD): a before and after reading of all six books' `equity_curve` rows | HUMAN | The before-reading is in hand (orchestrator note). The after-reading is not. See H-2. |
| 4 | SC-4: PROOF-01, every relied-on gate goes RED on pre-fix code or a neutered copy with its named arm first, is byte-restored and goes GREEN; neuter, command, RED line and GREEN line recorded | VERIFIED (one advisory) | N0 to N19 are recorded verbatim in 300-03-SUMMARY (edit, command, FAILED line, RED summary, `cp`/`cmp` result, GREEN line), with the N15 non-biting gate fixed and re-proved. N20 (the HR-01 review fix) is recorded verbatim in the test module docstring and in 300-REVIEW.md round 2, not in a plan SUMMARY. Independent re-runs by me are below. |

**Score:** 6/6 since the 2026-12-21 closing readings. At verification time it was 4/6 truths verified; 2 (2b, 3b) are PROD readings that only exist after merge, deploy and the nightly run. `behavior_unverified`: 0. The invariants here (invariance to the live wallet, placement on S and S+1, fallbacks) are all exercised by behavioral tests that run the real derive, not by symbol presence.

### Independent verification runs

All run by me in the worktree (the neuter and base-sha runs on a scratchpad copy of `analytics-service/`; no source file in the worktree was edited).

| Check | Command | Result |
|---|---|---|
| Phase gates | `.venv/bin/python -m pytest tests/test_bybit_first_mark_freeze.py tests/test_allocator_equity_inception.py -q -p no:cacheprovider` | `107 passed in 9.32s` (53 + 54) |
| mypy strict | `.venv/bin/python -m mypy --strict --follow-imports=silent --config-file=pyproject.toml --cache-dir=/dev/null services/ routers/ models/ main.py main_worker.py main_worker_healthz.py sentry_init.py` | `Success: no issues found in 152 source files` |
| Full suite, once | `.venv/bin/python -m pytest -n auto -q -p no:cacheprovider` | `20 failed, 23885 passed, 108 skipped, 7 xfailed`. The 20 failures are all in `test_metrics.py` (quantstats pin 0.0.81 against 0.0.86, parity mirrors), `test_qstats_gate.py`, `test_ccxt_implicit_contract.py` and `test_xdist_group_is_real.py`. None touches the derive or the freeze. 300-02-SUMMARY records the same 20 at the base sha. |
| Pre-fix tracer (base `job_worker.py` swapped into the copy) | `pytest tests/test_bybit_first_mark_freeze.py -q --tb=no -rf` | First FAILED is `test_out_of_window_flow_is_gone_when_the_live_wallet_converts_after_the_first_mark`, then the `pre_mark_rows_ignore_the_live_wallet` arms. The gate bites on pre-fix code and names the right arm first. |
| N20 neuter (copy; `if dated_after and (not dated_on_s or not (kept_realized or kept_funding)):` replaced by `if not dated_on_s and dated_after:`) | same file | RED `5 failed, 48 passed in 12.06s`: the four `test_a_flows_only_era_with_a_flow_counted_on_s_still_freezes` arms and `test_the_helper_cuts_at_the_first_mark_inclusive[flows-only-flow-on-S-gets-a-zero-record]`. The worktree run above is the GREEN line. This matches the round-2 review's own N20 reading. |

### Required Artifacts

| Artifact | Expected | Status | Details |
|---|---|---|---|
| `analytics-service/services/job_worker.py` | `_FrozenRealizedEra`, `_realized_era_frozen_at_first_mark`, Bybit-gated call before the one combine | VERIFIED | Substantive (about 120 lines of helper plus the call-site block); wired: called from `run_derive_broker_dailies_job` and imported by the tests. Reads real marks, flows and records. |
| `analytics-service/tests/test_bybit_first_mark_freeze.py` | tracer, invariance, placement, helper arms, fallbacks, log gate, trailing-mark gate, cross-venue and mode-parity gates, HR-01 gate; PROOF-01 docstring | VERIFIED | 53 tests, independent `Fraction` oracle, real derive and compose. No wall-clock dependence (`flow_coverage_terminus_day` and `_utc_now` patched). Synthetic values only. |

### Key Link Verification

| From | To | Via | Status | Details |
|---|---|---|---|---|
| derive ccxt branch | `_realized_era_frozen_at_first_mark` | `venue == "bybit"` and `read_key_marks` non-empty, first mark via `_marks_in_series_unit(..., None)` | WIRED | Read after the early mark write, so a mark stored this derive is seen. |
| frozen era | `combine_realized_and_funding` | `_combine_realized/_funding/_flows/_balance/_balance_error/_upnl` | WIRED | `full_history` computed once from the full lists (`_combine_full_history`) and shared by both calls. |
| live variables | DQ-02 terminus, marks apply, key_inputs anchor, completion line | `equity`, `external_flows`, `realized`, `funding`, `_event_flow_instants` unchanged | WIRED | Gated by N5, N16, N17 and N18. |
| frozen chain | `apply_marks` rule 3 and rule 10 | wallet `nav - open_pnl`; `placed_flow_instants` moved-in flow | WIRED | Seam row equals the oracle (`test_pre_mark_rows_ignore_the_live_wallet`, `test_flow_on_or_after_the_first_mark_is_placed_as_the_apply_places_it`). |

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|---|---|---|---|---|
| frozen combine inputs | records, funding, flows, first-mark wallet | the derive's own fetched ccxt records and the stored `nav_marks` row | Yes | FLOWING |
| stored csv rows | key-mode and strategy-mode series | real combine plus real apply behind an in-memory supabase | Yes (key mode equals strategy mode, exact) | FLOWING |

### Requirements Coverage

| Requirement | Source | Status | Evidence |
|---|---|---|---|
| PROOF-01 | all four plans | SATISFIED for this phase (milestone-wide closure belongs to the v1.25 audit) | SC-4 above |
| P-7 (stored marks are not rewritten) | 300-RESEARCH Open Question 5 | SATISFIED | No mark is written or changed by the fix; only derived rows are rewritten, as every night. The CHANGELOG (the orchestrator's) should name the merge date as the date the rule applies. |
| P-12 widened (all MT5-moving changes wait for 155.2) | 300-CONTEXT | SATISFIED | The change is gated on `venue == "bybit"`. MT5 key and strategy mode never reach it (spy gates, N6), and the other venues' combine args are identical (N4). |
| P-13 (v1.25 covers OKX, Bybit, MT5; Deribit and Binance work waits) | 300-CONTEXT | SATISFIED | Bybit-only fix; Binance and Deribit calls argument-identical. |
| ROADMAP "Requirements: none yet" | | n/a | No orphaned requirement ids. |

### Anti-Patterns Found

None blocking. The debt-marker scan of the two changed source files found no `TBD`, `FIXME` or `XXX`. Both new log lines carry a closed token, an ISO day and integer counts only (gated, N12 and N19). Hygiene: no UUID, home path, project ref, JWT-shaped string or `supabase.co` URL in any file this phase changed. Only the 287 pseudonyms and amount classes appear. No skip trailer in the branch history.

### Deferred Items

| Item | Addressed in | Evidence |
|---|---|---|
| The anchor widening (stable-only to all-asset) and `uta_wallet_mismatch` / `stale_mark_carry` | Phase 301 UTAMARK | ROADMAP Phase 301 goal and criteria; 300-CONTEXT.md "Scope after research" routes it there with evidence. After 301 clears the mark refusal, a stable-only anchor would refuse as `wallet_basis_mismatch`, so 301 needs it. |

### Advisories (not gaps, not counted)

1. **N20's record is not in a plan SUMMARY.** SC-4's letter says "recorded verbatim in the plan SUMMARY". N20 (added after 300-03 closed, by the round-1 review fix 4a585560e) lives in the module docstring and 300-REVIEW.md round 2 only. 300-03-SUMMARY says N0 to N19 and the ROADMAP plan-03 line says N0 to N18. The neuter, command, RED line and GREEN line are all present in the review, and I re-ran N20 above (RED `5 failed, 48 passed`, GREEN `107 passed`). Suggest copying that block into 300-03-SUMMARY as an addendum before PROOF-01 is closed at the milestone audit.
2. **Recorded, not fixed (by decision):** `_reconstruct_ccxt_member` (the stitched composite member) keeps the live anchor, so a stitched strategy with a Bybit member that has stored marks would still roll from the live wallet. Today one Bybit key has marks, so no PROD effect. Likewise the day-0 small-positive-base noise class (Pitfall 7) and Bybit's 365-day retention edge, which would drop the 2026-01-22 deposit from about 2027-01-22. The retention edge is the existing class and not caused by the fix.
3. **The first-day `negative_nav_guard` flag** will likely remain on the linked strategy (the one NaN day, 2026-01-22). The fix removes the 23 absent rows and the blocking reason; it does not clear this flag. This is H-3's expectation, not a defect.
4. **Replay unreproducible here.** The before and after replay uses PROD-derived extracts kept in the session scratchpad. The reproduced evidence in this report is the synthetic-fixture gates, which do reproduce the mechanism end to end through the real derive, compose and `replay_key_equity`. The PROD-input reading is the orchestrator's, and H-2 is the check that matters.
5. **Round-1 review found a HIGH (HR-01)**: a flows-only era with a flow counted on S crashed the derive with `AttributeError`. It was fixed at its cause in 4a585560e with a gate and neuter N20, and the round-2 review is clean. I re-ran that fix's gate (above).

### Human Verification Required

See the frontmatter `human_verification` list (H-2 for criterion 2, H-2 for criterion 3, H-3, H-4). Each is a PROD reading through the Supabase MCP after merge, the Railway deploy and the next nightly derive and compose, marker query first.

### Closing readings (2026-12-21, phase close)

**Status: passed.** All four `human_verification` items meet their `expected`. Every PROD read went through the Supabase MCP, read only, one query per call, with the marker query first; it answered PRODUCTION. No PROD write was made. Books and keys are named by the 287 pseudonyms only; no UUID, label or dollar figure is recorded here, because this repository is public.

**Deploy (precondition 1).** Railway built merge `da6c589d0` on both the analytics API service and the backfill worker on 2026-12-20 (deployments created 16:50:09Z, both `SUCCESS`). Later deploys of descendants followed; `da6c589d0` is an ancestor of each (`git merge-base --is-ancestor`). Both services ran `c4b74f1c8` (v0.133.162.9) from about 23:11-23:28Z on 2026-12-20 until 09:27Z on 2026-12-21, so the whole nightly below ran on code that contains the fix. At 2026-12-21T09:32:03Z `/health` answered `git_sha` `c4b74f1c89f960445b8dc38b2b8e10861db7f835`, `config_ok` true. (A deploy of `a57be48e5` was `WAITING` on the API service at that time; it does not affect these readings.)

**Nightly derive and compose (precondition 2), all `compute_jobs` rows `done`, attempt 1, no error:**

| Job | Target | Claimed | Done |
|---|---|---|---|
| `derive_broker_dailies` | the strategy linked to id-17-BYBIT-1 | 2026-12-21 00:12:40Z | 00:25:48Z |
| `compute_analytics_from_csv` | the same strategy (`strategy_analytics.computed_at` 00:26:17Z) | 00:26:05Z | 00:26:17Z |
| `derive_broker_dailies` | id-17-BYBIT-1 (key mode; its `key_inputs` row computed 01:09:45Z) | 00:56:56Z | 01:09:46Z |
| `derive_allocator_equity` | id-17 (last of three that night) | 02:05:02Z | 02:05:05Z (`equity_curve.computed_at` 02:05:05Z) |

**Readings against `expected`:**

| Item | Reading | State |
|---|---|---|
| H-2 / criterion 2 | id-17's `equity_curve` (computed 2026-12-21T02:05:05Z): `is_trustworthy` **true**; `degrade_reasons` `classified_rotation`, `stale_mark_carry`, `window_truncated`. `out_of_window_flow` is gone. `stale_mark_carry` remains as expected (Phase 301; the key's `nav_mark_refusal` row still reads `uta_wallet_mismatch`, first seen 2026-11-30, last seen 2026-12-20). `classified_rotation` is new and is a second, named cause outside this phase: one of id-17's MT5 keys hit a `read_timeout` on 2026-12-21 (its `read_incomplete` row, first seen 2026-12-21), so the compose exited it on its last good day through the departed path (`failing_key_exits`: reason `read_incomplete`, day 2026-12-19; flags gain `failing_key_exited` and `departed_history_included`). A departed key that still overlaps a counted key gets an exit seam (`allocator_equity_compose` `_departure_seams`), and an exit seam's key is rotated out, which raises `CLASSIFIED_ROTATION` (`allocator_equity_derive`). It is not in `_BLOCKING_REASONS`. id-17-BYBIT-1's stored rows: 311 rows, first day **2026-01-23** (was 2026-01-26), last day 2026-11-29, 3 rows before 2026-01-26; the **2026-10-26 seam row is -2.7067 %** (was -82.8 %; the replay band said about -2.71 %); the extreme pre-mark days are gone (min -17.57 %, max +18.78 %); no NaN row. | MET |
| H-2 / criterion 3 | Composes of 2026-12-21 for the other five books, each re-read against the H-1 before-reading (2026-12-20, same marker). Curve hash = `md5` of the `curve` array's text cut at 2026-12-19, the before-reading's last day; it reproduces the before-reading's hash byte for byte on all five. id-4 (01:56:07Z): true, no reason, 236 returns to 2026-12-19, curve hash equal. id-7 (02:01:18Z): true, `classified_rotation` + `window_truncated`, 945, equal. id-20 (01:56:06Z): true, no reason, 136, equal. id-22 (01:55:35Z): true, no reason, 236, equal. id-23 (02:04:31Z): true, `classified_rotation` + `window_truncated`, 656, equal. Each gains exactly one return day (2026-12-20). id-17 holds the key, so its curve before 2026-12-20 changes by the cause being fixed; its other change is the MT5 exit named under criterion 2. | MET |
| H-3 | The linked strategy (derive 00:25:48Z): 311 rows, first day 2026-01-23, last 2026-11-29, seam row 2026-10-26 -2.7067 %, the same 311 days as the key's rows. Day by day the strategy and key rows agree to within 1.4e-16 (199 of 311 rows differ only at that float-rounding level, 0 days on one side only), so they moved by the same cause. `data_quality_flags` still carry `negative_nav_guard` (true), as expected from the one 2026-01-22 day; also `marks_since` 2026-10-26 and `marks_trailing_since` 2026-11-30. | MET |
| H-4 | The founder's signed-in Chrome, new tab, read only, no credential typed, 2026-12-21 about 09:35Z. The Overview of the signed-in book is **not** "rebuilding": it draws the equity curve ("Derived from per-key returns + flows", 6M, updated 8h ago), the factsheet (full history Jun 28, 2023 to Dec 20, 2026, 946 daily observations, factsheet computed Dec 21, 2026, sections Performance, Risk, Style, Terms, Benchmark) and the Risk section (VaR 95, VaR 99, CVaR 95 tiles). The page is id-17's: it carries "Marks paused from Nov 30, 2026" (the Bybit key's refusal start, which only id-17 carries) and a what-is-missing line for one MT5 key's Dec 20 data (the read timeout above); its venues read bybit, deribit and mt5. Screenshots were taken as evidence and kept outside the repository. | MET |

**Observation, not a gap of this phase.** The glance prints YTD TWR +11.46 % while the factsheet prints year-to-date +80.94 % and a cumulative return of several thousand percent over the full history. That is the glance-versus-composed-series class already recorded as 287 FIND-10 and routed to Phase 293 BOOKPERF; it is not caused by this fix.

### Gaps Summary

None. Every code-level truth holds and was re-run by me. The two PROD after-readings that could not exist before the deploy were taken on 2026-12-21 (closing readings above) and meet their expectations.

---

_Verified: 2026-12-20_
_Verifier: Claude (gsd-verifier)_
